// Limite de consultas por ROTA (/api/stays, /api/attractions), em memória e de UMA instância. Substitui o antigo limite por
// `x-forwarded-for` bruto, que o cliente controlava (trocar o primeiro valor dava um contador novo a cada requisição).
//
// Três camadas, todas por balde de fichas (rajada + recarga contínua), todas obrigatórias (basta uma estar vazia para recusar):
//   1. PRIMÁRIA  = convite autenticado (id validado pelo portão BK-03; o cliente não consegue forjar). Sem convite (dev/testes), o
//                  endereço de origem; sem nada confiável, UM balde compartilhado "_sem_origem" (fail-closed e previsível).
//   2. SECUNDÁRIA = endereço de origem, SÓ quando é confiável (BETA_TRUST_PROXY_HOPS + BETA_TRUSTED_PROXIES): detecta um convite
//                  vazado usado de muitos lugares ou rotação de convites. Sem proxy confiável configurado a origem pode ser o proxy da
//                  hospedagem (todos iguais), então esta camada fica DESLIGADA em vez de punir todos pelo mesmo endereço.
//   3. GLOBAL    = teto da rota inteira (válvula para o conjunto).
// Nada consome ficha se alguma camada recusa. Memória limitada: no máximo `maxKeys` chaves por camada (as menos usadas saem
// primeiro) e varredura periódica de baldes já cheios. As chaves são HMAC com sal do processo: nenhum id nem IP fica nas estruturas.
import { createHmac, randomBytes } from 'node:crypto';
import { normalizeOrigin } from './limiter.js';

const MINUTE = 60_000;
const SWEEP_EVERY_MS = 30_000;
export const SEM_ORIGEM = '_sem_origem';

/** Limites padrão (por minuto / rajada). A primária preserva o limite que já existia: 20 consultas por minuto. */
export const ROUTE_LIMITS = Object.freeze({
  stays: Object.freeze({ primary: { perMinute: 20, burst: 20 }, secondary: { perMinute: 60, burst: 30 }, global: { perMinute: 120, burst: 60 } }),
  attractions: Object.freeze({ primary: { perMinute: 20, burst: 20 }, secondary: { perMinute: 40, burst: 20 }, global: { perMinute: 60, burst: 30 } }),
});

export function createRouteLimiter({ maxKeys = 2000, now: clock = () => Date.now() } = {}) {
  const salt = randomBytes(16);
  const layers = { primary: new Map(), secondary: new Map() };
  const globals = new Map(); // rota -> balde (poucas rotas)
  let lastSweep = 0;
  const hash = (text) => createHmac('sha256', salt).update(String(text)).digest('hex').slice(0, 16);
  const perMs = (perMinute) => perMinute / MINUTE;
  const refill = (b, t, { perMinute, burst }) => {
    b.tokens = b.tokens === null ? burst : Math.min(burst, b.tokens + Math.max(0, t - b.t) * perMs(perMinute));
    b.t = t;
    b.burst = burst;
  };
  const waitSec = (b, perMinute) => Math.max(1, Math.ceil((1 - b.tokens) / perMs(perMinute) / 1000));

  function touch(map, key, t, limit) {
    let b = map.get(key);
    if (b) map.delete(key); // renova a posição: as menos usadas saem primeiro
    else {
      if (map.size >= maxKeys) map.delete(map.keys().next().value);
      b = { tokens: null, t, burst: limit.burst };
    }
    map.set(key, b);
    refill(b, t, limit);
    return b;
  }
  function sweep(t, route) {
    const limits = ROUTE_LIMITS[route];
    for (const [name, map] of Object.entries(layers)) {
      const limit = limits?.[name];
      if (!limit) continue;
      for (const [key, b] of map) if (Math.min(b.burst, b.tokens + Math.max(0, t - b.t) * perMs(limit.perMinute)) >= b.burst) map.delete(key);
    }
  }

  return {
    /**
     * @param route    'stays' | 'attractions' (ou um nome com `limits` explícito)
     * @param client   { invite, origin, originReliable } vindo do servidor (nunca de cabeçalho do cliente)
     * @returns { allowed:true } | { allowed:false, layer, retryAfterSec }
     */
    admit(route, client, { limits = ROUTE_LIMITS[route], now: at = null } = {}) {
      const t = at ?? clock();
      if (!limits) return { allowed: false, layer: 'config', retryAfterSec: 60 }; // rota sem limite definido: fail-closed
      if (t - lastSweep >= SWEEP_EVERY_MS) { lastSweep = t; sweep(t, route); }
      const origin = client?.origin ? normalizeOrigin(client.origin) ?? String(client.origin) : null;
      const primaryId = client?.invite ? `i:${client.invite}` : origin ? `o:${origin}` : SEM_ORIGEM;
      const secondaryId = client?.invite && client?.originReliable && origin ? `o:${origin}` : null;

      const pBucket = touch(layers.primary, hash(`${route}|${primaryId}`), t, limits.primary);
      if (pBucket.tokens < 1) return { allowed: false, layer: 'primaria', retryAfterSec: waitSec(pBucket, limits.primary.perMinute) };
      const sBucket = secondaryId ? touch(layers.secondary, hash(`${route}|${secondaryId}`), t, limits.secondary) : null;
      if (sBucket && sBucket.tokens < 1) return { allowed: false, layer: 'secundaria', retryAfterSec: waitSec(sBucket, limits.secondary.perMinute) };
      let g = globals.get(route);
      if (!g) { g = { tokens: null, t, burst: limits.global.burst }; globals.set(route, g); }
      refill(g, t, limits.global);
      if (g.tokens < 1) return { allowed: false, layer: 'global', retryAfterSec: waitSec(g, limits.global.perMinute) };
      pBucket.tokens -= 1;
      if (sBucket) sBucket.tokens -= 1;
      g.tokens -= 1;
      return { allowed: true };
    },
    sizes: () => ({ primary: layers.primary.size, secondary: layers.secondary.size }),
  };
}

/**
 * Identidade para o limite, a partir do que o SERVIDOR entregou ao handler (`client`) ou, na Netlify, do IP da plataforma
 * (`context.ip`). NUNCA lê `x-forwarded-for` nem outro cabeçalho: sem nenhuma das duas fontes, tudo cai no balde compartilhado.
 */
export function resolveClient({ client = null, ip = null } = {}) {
  if (client && (client.invite || client.origin)) return client;
  if (typeof ip === 'string' && ip) return { invite: null, origin: normalizeOrigin(ip), originReliable: false };
  return { invite: null, origin: null, originReliable: false };
}

/** Resposta 429 padronizada (JSON em português) a partir de um veredito recusado. */
export function limitedResponse(verdict, json) {
  return json(429, { error: 'muitas consultas: espere um instante e tente de novo', retryAfterSec: verdict.retryAfterSec }, { 'retry-after': String(verdict.retryAfterSec) });
}
