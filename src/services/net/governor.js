// Governador de consultas a UM host público (Overpass, Nominatim, Wikivoyage). Compartilhado por TODOS os chamadores do processo
// (Stay Finder, atrações e ferramentas do chat), porque o limite é do serviço de fora, não de cada tela.
//
// Garantias (Missão 3F, frente C):
//   * UMA consulta por vez ao host, com intervalo mínimo entre inícios (`intervalMs`).
//   * Fila máxima de `maxQueue` (3) esperando: a quarta é recusada NA HORA ("queue_full"), sem esperar nem gastar prazo.
//   * No máximo `perClient` (1) consulta por cliente (convite) em andamento OU na fila: a segunda é recusada ("client_busy").
//     Um convidado nunca ocupa mais de uma vaga, então não afeta os demais.
//   * Espera na fila limitada a `queueWaitMs`; estourou, sai da fila sem tocar a fonte ("queue_timeout").
//   * Orçamento DIÁRIO (UTC) de consultas, configurável; esgotado = "budget_exhausted", sem chamada externa.
//   * Contato obrigatório: sem contato válido nada sai ("contact_required").
//   * Disjuntor com meia-abertura (stays/cache.js): só conta falha DA FONTE (`isSourceFailure`); recusa local, cancelamento e erro
//     do usuário não contam. Aberto = "circuit_open".
//   * Cancelamento: se o cliente desconecta (signal), a entrada sai da fila e o orçamento é devolvido; se já está rodando, a requisição
//     recebe o mesmo signal e é abortada.
// Limitações: estado só em memória, de UMA instância (zera ao reiniciar; o orçamento diário também).
import { createBreaker } from '../stays/cache.js';
import { validateContact } from './contact.js';

export class GovernorRejection extends Error {
  constructor(code, { status = 429, retryAfterSec = null, message } = {}) {
    super(message ?? code);
    this.name = 'GovernorRejection';
    this.governor = true;
    this.code = code;
    this.status = status;
    this.retryAfterSec = retryAfterSec;
  }
}

export const REJECTION_MESSAGES = Object.freeze({
  queue_full: 'a fonte está com a fila cheia agora',
  client_busy: 'já há uma consulta sua em andamento à mesma fonte',
  queue_timeout: 'a fonte está ocupada: a vez não chegou a tempo',
  budget_exhausted: 'o limite diário de consultas à fonte foi atingido',
  circuit_open: 'fonte em pausa após falhas seguidas',
  contact_required: 'consultas a fontes públicas desativadas: falta o contato do projeto (OVERPASS_CONTACT)',
  cancelled: 'consulta cancelada',
});

/** Identificador do cliente para quotas: convite autenticado, senão origem confiável, senão um grupo único "sem origem". */
export function clientKey(client) {
  if (typeof client === 'string') return client || '_sem_origem';
  if (client?.invite) return `i:${client.invite}`;
  if (client?.origin) return `o:${client.origin}`;
  return '_sem_origem';
}

/**
 * Esta falha é culpa da FONTE (conta para o disjuntor)? Não conta: rejeição local do governador, cancelamento/abort e erro HTTP 4xx
 * (exceto 408 e 429, que são o serviço pedindo calma). Conta: 5xx, 408, 429, rede, tempo esgotado da requisição enviada.
 */
export function isSourceFailure(err) {
  if (!err) return false;
  if (err.governor) return false;
  if (err.name === 'AbortError' || err.code === 'ABORT_ERR') return false;
  const status = err.status;
  if (Number.isInteger(status) && status >= 400 && status < 500) return status === 408 || status === 429;
  return true;
}

const utcDay = (ms) => new Date(ms).toISOString().slice(0, 10);

export function createHostGovernor({
  host = 'host', intervalMs = 5000, maxQueue = 3, perClient = 1, dailyBudget = 50, queueWaitMs = 20_000,
  contact = null, requireContact = true,
  now = () => Date.now(), setTimer = (...a) => setTimeout(...a), clearTimer = (...a) => clearTimeout(...a), // lazy: respeita timers simulados
  breaker = createBreaker({ now }),
} = {}) {
  const validContact = validateContact(contact);
  const queue = [];
  const clients = new Map(); // chave -> quantidade (na fila + em andamento)
  let active = null;
  let lastStart = -Infinity;
  let pumpTimer = null;
  let day = { key: utcDay(now()), used: 0 };
  const counters = { started: 0, rejected: {}, sourceFailures: 0 };

  const bumpClient = (key, delta) => {
    const n = (clients.get(key) ?? 0) + delta;
    if (n <= 0) clients.delete(key);
    else clients.set(key, n);
  };
  const reject = (code, extra) => {
    counters.rejected[code] = (counters.rejected[code] ?? 0) + 1;
    return new GovernorRejection(code, { message: REJECTION_MESSAGES[code], ...extra });
  };
  const rollDay = () => {
    const key = utcDay(now());
    if (key !== day.key) day = { key, used: 0 };
  };
  const secondsToMidnight = () => {
    const t = new Date(now());
    return Math.max(1, Math.ceil((Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate() + 1) - t.getTime()) / 1000));
  };

  function finishQueued(entry, error) {
    const i = queue.indexOf(entry);
    if (i < 0) return false;
    queue.splice(i, 1);
    clearTimer(entry.waitTimer);
    entry.signal?.removeEventListener('abort', entry.onAbort);
    bumpClient(entry.key, -1);
    day.used = Math.max(0, day.used - 1); // não chegou a consultar a fonte: devolve o orçamento
    breaker.cancelProbe?.(host);
    entry.reject(error);
    return true;
  }

  async function start(entry) {
    clearTimer(entry.waitTimer);
    entry.signal?.removeEventListener('abort', entry.onAbort);
    active = entry;
    lastStart = now();
    counters.started += 1;
    try {
      const value = await entry.fn(entry.signal);
      breaker.success(host);
      entry.resolve(value);
    } catch (err) {
      if (isSourceFailure(err)) {
        counters.sourceFailures += 1;
        breaker.failure(host, { retryAfterMs: err?.retryAfterMs ?? null });
      } else breaker.cancelProbe?.(host);
      entry.reject(err);
    } finally {
      active = null;
      bumpClient(entry.key, -1);
      pump();
    }
  }

  function pump() {
    if (active || pumpTimer || !queue.length) return;
    const wait = lastStart + intervalMs - now();
    if (wait > 0) {
      pumpTimer = setTimer(() => { pumpTimer = null; pump(); }, wait);
      return;
    }
    start(queue.shift());
  }

  return {
    host,
    /**
     * Executa `fn(signal)` quando for a vez. `client` = { invite, origin } ou chave (string). Rejeita com GovernorRejection
     * (sem chamar `fn`) em qualquer recusa. A ordem das checagens é barata → cara: o orçamento só é gasto quando a vaga existe.
     */
    run(fn, { client = null, signal = null } = {}) {
      const key = clientKey(client);
      if (signal?.aborted) return Promise.reject(reject('cancelled', { status: 499 }));
      if (requireContact && !validContact) return Promise.reject(reject('contact_required', { status: 503 }));
      if ((clients.get(key) ?? 0) >= perClient) return Promise.reject(reject('client_busy', { retryAfterSec: Math.ceil(intervalMs / 1000) }));
      if (queue.length >= maxQueue) return Promise.reject(reject('queue_full', { retryAfterSec: Math.ceil(((queue.length + 1) * intervalMs) / 1000) }));
      if (breaker.isOpen(host)) return Promise.reject(reject('circuit_open', { status: 503, retryAfterSec: Math.max(1, Math.ceil(breaker.remainingMs(host) / 1000)) }));
      rollDay();
      if (day.used >= dailyBudget) {
        breaker.cancelProbe?.(host);
        return Promise.reject(reject('budget_exhausted', { retryAfterSec: secondsToMidnight() }));
      }
      day.used += 1;
      bumpClient(key, 1);
      return new Promise((resolve, reject2) => {
        const entry = { fn, key, signal, resolve, reject: reject2, waitTimer: null, onAbort: null };
        entry.onAbort = () => finishQueued(entry, reject('cancelled', { status: 499 }));
        entry.waitTimer = setTimer(() => finishQueued(entry, reject('queue_timeout', { status: 503, retryAfterSec: Math.ceil(intervalMs / 1000) })), queueWaitMs);
        signal?.addEventListener('abort', entry.onAbort, { once: true });
        queue.push(entry);
        pump();
      });
    },
    /** Estado para logs e para um futuro /readyz (sem dados de clientes). */
    stats() {
      rollDay();
      return { host, active: Boolean(active), queued: queue.length, budgetUsed: day.used, budgetLimit: dailyBudget, circuit: breaker.snapshot?.(host) ?? 'closed', contactConfigured: Boolean(validContact), ...counters, rejected: { ...counters.rejected } };
    },
    get contact() { return validContact; },
  };
}
