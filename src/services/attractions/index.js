// Montagem do serviço de atrações do servidor. DESATIVADO por padrão: a consulta real só existe se `ATTRACTIONS_OVERPASS_URL` for
// configurada de propósito. Não há instância padrão, nem alternância para outro Overpass, nem uso de OVERPASS_URL (da hospedagem).
// O Overpass público (overpass-api.de) não é para uso comercial: apontá-lo exige reconhecimento explícito (ATTRACTIONS_ACK_PUBLIC_OVERPASS=1).
// ATTRACTIONS_TICKET_SECRET (≥ 32 caracteres) assina o bilhete de destino; ausente = modo seguro (país desconhecido, raio do fallback, nenhum bilhete emitido).
// A localização do destino por NOME exige GEOCODER_URL explícito; sem ele, só coordenadas (lat/lon) funcionam e nada sai para um geocodificador público.
import { createDestinationResolver } from '../stays/destination.js';
import { OVERPASS_POLICY } from '../stays/index.js';
import { createAttractionOsmSource, createAttractionOverpass } from './osmSource.js';
import { createAttractionSearch, createDisabledAttractionSearch } from './search.js';
import { governorFor } from '../net/governors.js';
import { DEFAULT_GEOCODER_URL } from '../stays/destination.js';

const PUBLIC_OVERPASS = /(^|\.)overpass-api\.de$/i;

/** `{ ok, reason }`: a configuração permite consultar? (https, sem credenciais e, se for o Overpass público, com reconhecimento.) */
export function attractionsConfig(env = process.env) {
  const raw = String(env.ATTRACTIONS_OVERPASS_URL ?? '').trim();
  if (!raw) return { ok: false, reason: 'A busca de atrações ainda não está ativada neste ambiente.' };
  let u;
  try { u = new URL(raw); } catch { return { ok: false, reason: 'Configuração da busca de atrações inválida.' }; }
  if (u.protocol !== 'https:' || u.username || u.password) return { ok: false, reason: 'Configuração da busca de atrações inválida (use https, sem credenciais).' };
  if (PUBLIC_OVERPASS.test(u.hostname) && env.ATTRACTIONS_ACK_PUBLIC_OVERPASS !== '1') return { ok: false, reason: 'A busca de atrações não usa o Overpass público sem aprovação explícita.' };
  return { ok: true, endpoint: u.toString() };
}

export function createDefaultAttractionService(env = process.env, { fetchImpl, limiter, sleep, now, searchOptions } = {}) {
  const cfg = attractionsConfig(env);
  if (!cfg.ok) return createDisabledAttractionSearch(cfg.reason);
  const contact = env.OVERPASS_CONTACT || null;
  // Mesmos governadores do Stay Finder quando o host é o mesmo (a cota é do serviço de fora, não da tela); testes injetam `limiter`.
  const base = { ...(fetchImpl && { fetchImpl }), ...(sleep && { sleep }), ...(now && { now }) };
  const geocoder = String(env.GEOCODER_URL ?? '').trim();
  const resolver = geocoder
    ? createDestinationResolver({ endpoint: geocoder, contact: env.GEOCODER_CONTACT || contact, ...base, limiter: limiter ?? governorFor('geocoder', geocoder || DEFAULT_GEOCODER_URL, env) })
    : { resolve: async () => ({ status: 'unavailable', message: 'A localização de destinos por nome não está configurada neste ambiente.', candidates: [] }) };
  const adapter = createAttractionOverpass({
    endpoint: cfg.endpoint, contact, cache: { get: () => undefined, set: () => {} }, retries: OVERPASS_POLICY.retries, baseMs: OVERPASS_POLICY.baseMs,
    requestTimeoutMs: OVERPASS_POLICY.requestTimeoutMs, deadlineMs: OVERPASS_POLICY.deadlineMs, minAttemptMs: OVERPASS_POLICY.minAttemptMs, ...base, limiter: limiter ?? governorFor('overpass', cfg.endpoint, env),
  });
  return createAttractionSearch({ ...(now && { now }), resolver, source: createAttractionOsmSource({ adapter, ...(now && { now }) }), timeoutMs: OVERPASS_POLICY.sourceTimeoutMs, ticketSecret: env.ATTRACTIONS_TICKET_SECRET || null, ...(searchOptions ?? {}) });
}
