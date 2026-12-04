// Limitação de tentativas de login, EM MEMÓRIA e de UMA instância. Desenho (Missão 2D, achado M-03 da revisão 2B):
//
//   * NUNCA por convite. O id do convite é público e previsível (p01, p02…); travar por id deixava qualquer pessoa bloquear um convidado
//     com cinco requisições. A credencial tem 160 bits: adivinhá-la não é o risco, e o limite existe para proteger a CPU do scrypt.
//   * Balde de fichas POR ORIGEM (rajada + recarga contínua): só limita a própria origem, recupera sozinho, sem estado "bloqueado",
//     sem escalonamento e sem bloqueio longo ou permanente.
//   * Balde GLOBAL (rajada + recarga contínua): válvula de CPU. Como cada origem só pode gastar uma fração dele, uma origem sozinha
//     não o esgota; e ele recarrega continuamente, então a recuperação é de segundos, não de minutos.
//   * Fila de verificação (2 simultâneas + fila curta): logins legítimos simultâneos esperam em vez de levar 429.
//   * Origem = endereço do SOCKET. X-Forwarded-For só vale quando o operador configura os saltos E o par TCP está numa lista de proxies
//     confiáveis (validada na configuração). Nunca depende de um endereço que o cliente possa escolher livremente.
//   * Memória limitada: no máximo `maxKeys` origens (as menos usadas saem primeiro) e varredura periódica dos baldes já cheios.
//     As chaves são HMAC com sal aleatório do processo: nenhum IP nem id aparece nas estruturas (e nada se correlaciona após reinício).
// Limitações: o estado zera ao reiniciar e não é compartilhado entre instâncias; atrás de um proxy que faça todos os clientes
// parecerem a mesma origem, o limite por origem é, na prática, compartilhado por todos.
import { createHmac, randomBytes } from 'node:crypto';
import net from 'node:net';

const MINUTE = 60_000;
const SWEEP_EVERY_MS = 30_000;
export const ORIGEM_DESCONHECIDA = '_sem_origem';

/** Tira colchetes, zona de escopo e o prefixo IPv4-mapeado (::ffff:a.b.c.d). */
function stripMapped(ip) {
  if (typeof ip !== 'string') return null;
  const s = ip.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/%.*$/, '');
  if (!s) return null;
  const mapped = s.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/);
  return mapped ? mapped[1] : s;
}

function expandIPv6(ip) {
  let s = ip;
  const v4 = s.match(/(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (v4) {
    const hi = ((Number(v4[1]) << 8) | Number(v4[2])).toString(16);
    const lo = ((Number(v4[3]) << 8) | Number(v4[4])).toString(16);
    s = `${s.slice(0, s.length - v4[0].length)}${hi}:${lo}`;
  }
  const [a, b] = s.split('::');
  const left = a ? a.split(':') : [];
  const right = b ? b.split(':') : [];
  const all = b === undefined ? left : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
  return all.map((g) => g.padStart(4, '0'));
}

/** Origem para fins de limite: IPv4 inteiro; IPv6 agrupado no prefixo /64 (quem recebe um /64 inteiro troca de endereço à vontade). */
export function normalizeOrigin(raw) {
  const ip = stripMapped(raw);
  if (!ip) return null;
  if (net.isIPv4(ip)) return ip;
  if (net.isIPv6(ip)) return `${expandIPv6(ip).slice(0, 4).join(':')}::/64`;
  return null;
}

/**
 * Origem do cliente. `trust` = null (padrão: ignora X-Forwarded-For) ou { hops, isTrusted(ip) }:
 * o cabeçalho só é lido se o PAR TCP for um proxy confiável; então usa o valor `hops` posições a partir da direita (o que o último
 * proxy confiável acrescentou). Cabeçalho curto demais, valor que não é IP ou par não confiável → volta ao endereço do socket.
 */
export function clientAddress(req, trust = null) {
  const peer = stripMapped(req.socket?.remoteAddress);
  if (trust && trust.hops > 0 && peer && trust.isTrusted(peer)) {
    const parts = String(req.headers['x-forwarded-for'] ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length >= trust.hops) {
      const candidate = stripMapped(parts[parts.length - trust.hops]);
      if (candidate && net.isIP(candidate)) return candidate;
    }
  }
  return peer;
}

export function createLoginLimiter({ maxKeys = 2000 } = {}) {
  const salt = randomBytes(16);
  const origins = new Map(); // chave -> { tokens, t, burst }
  const global = { tokens: null, t: 0, burst: 0 };
  let lastSweep = 0;

  const perMs = (perMinute) => perMinute / MINUTE;
  function refill(bucket, now, perMinute, burst) {
    if (bucket.tokens === null) bucket.tokens = burst;
    else bucket.tokens = Math.min(burst, bucket.tokens + Math.max(0, now - bucket.t) * perMs(perMinute));
    bucket.t = now;
    bucket.burst = burst;
  }
  const waitSec = (bucket, perMinute) => Math.max(1, Math.ceil((1 - bucket.tokens) / perMs(perMinute) / 1000));

  function touch(key, now, limits) {
    let bucket = origins.get(key);
    if (bucket) origins.delete(key); // renova a posição: as origens menos usadas saem primeiro
    else {
      if (origins.size >= maxKeys) origins.delete(origins.keys().next().value);
      bucket = { tokens: null, t: now, burst: limits.originBurst };
    }
    origins.set(key, bucket);
    refill(bucket, now, limits.originPerMinute, limits.originBurst);
    return bucket;
  }

  /** Baldes que já voltaram a ficar cheios são idênticos a um balde novo: podem sair. */
  function sweep(now, limits) {
    for (const [key, bucket] of origins) {
      const projected = Math.min(bucket.burst, bucket.tokens + Math.max(0, now - bucket.t) * perMs(limits.originPerMinute));
      if (projected >= bucket.burst) origins.delete(key);
    }
  }

  return {
    originKey: (ip) => createHmac('sha256', salt).update(normalizeOrigin(ip) ?? ORIGEM_DESCONHECIDA).digest('hex').slice(0, 16),

    /**
     * Admissão ANTES de gastar CPU. Origem primeiro (uma origem em excesso não gasta ficha global), depois o balde global.
     * Todas as tentativas custam uma ficha, certas ou erradas: não há estado por convite nem por credencial.
     */
    admit(ip, limits, now) {
      if (now - lastSweep >= SWEEP_EVERY_MS) {
        lastSweep = now;
        sweep(now, limits);
      }
      const key = this.originKey(ip);
      const origin = touch(key, now, limits);
      if (origin.tokens < 1) return { allowed: false, layer: 'origem', retryAfterSec: waitSec(origin, limits.originPerMinute) };
      refill(global, now, limits.globalPerMinute, limits.globalBurst);
      if (global.tokens < 1) return { allowed: false, layer: 'global', retryAfterSec: waitSec(global, limits.globalPerMinute) };
      origin.tokens -= 1;
      global.tokens -= 1;
      return { allowed: true, key };
    },

    /** Devolve as fichas de uma admissão que NÃO chegou a gastar CPU (fila cheia). */
    refund(admission) {
      if (!admission?.allowed) return;
      const origin = origins.get(admission.key);
      if (origin) origin.tokens = Math.min(origin.burst, origin.tokens + 1);
      if (global.tokens !== null) global.tokens = Math.min(global.burst, global.tokens + 1);
    },

    keys: () => [...origins.keys()],
    get size() {
      return origins.size;
    },
  };
}

/**
 * Fila de verificações (cada uma custa um scrypt): `concurrency` ao mesmo tempo, até `maxQueue` esperando por no máximo `maxWaitMs`.
 * acquire() → true quando ganhou a vaga (e DEVE chamar release()); false se a fila está cheia ou a espera estourou.
 */
export function createVerifyQueue({ concurrency = 2, maxQueue = 8, maxWaitMs = 3000, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  let active = 0;
  const waiting = [];
  const dispatch = () => {
    while (active < concurrency && waiting.length) {
      const next = waiting.shift();
      clearTimer(next.timer);
      active += 1;
      next.resolve(true);
    }
  };
  return {
    acquire() {
      if (active < concurrency) {
        active += 1;
        return Promise.resolve(true);
      }
      if (waiting.length >= maxQueue) return Promise.resolve(false);
      return new Promise((resolve) => {
        const entry = { resolve, timer: null };
        entry.timer = setTimer(() => {
          const index = waiting.indexOf(entry);
          if (index >= 0) waiting.splice(index, 1);
          resolve(false);
        }, maxWaitMs);
        waiting.push(entry);
      });
    },
    release() {
      active = Math.max(0, active - 1);
      dispatch();
    },
    get active() {
      return active;
    },
    get queued() {
      return waiting.length;
    },
  };
}
