// Bilhete de destino (E6.2.4.1): o SERVIDOR assina `id OSM + coordenadas + país + raio do resolvedor + validade`; o cliente só o devolve.
// Assim a interface (ou quem altera a URL) não consegue trocar país, identificador ou coordenadas de um destino resolvido.
//   formato:  v1.<payload em base64url>.<assinatura HMAC-SHA256 em base64url>
//   payload:  serialização canônica `v1|id|lat|lon|PAÍS ou -|raio|validade(ms)`: campos fixos, ordem fixa, coordenadas EXATAS (menor texto que
//             reproduz o mesmo número). Nada é arredondado: a coordenada usada na consulta é exatamente a assinada.
// O segredo vem SEMPRE de fora (variável de ambiente lida em index.js), nunca é embutido no bilhete nem logado. Sem segredo válido
// (ausente ou com menos de 32 caracteres) nenhum bilhete é emitido e nenhum é aceito: o fluxo cai no modo seguro (país desconhecido).
import { createHmac, timingSafeEqual } from 'node:crypto';
import { validateCoordinates } from '../geo.js';
import { CONFIGURED_MAX_RADIUS_M, CONFIGURED_MIN_RADIUS_M, isOsmId } from './geography.js';

export const TICKET_VERSION = 'v1';
export const TICKET_TTL_MS = 24 * 3600_000;
export const MIN_SECRET_LENGTH = 32;
const COUNTRY = /^[A-Z]{2}$/;
const MAX_TICKET_LENGTH = 400;

export const hasUsableSecret = (secret) => typeof secret === 'string' && secret.length >= MIN_SECRET_LENGTH;
const b64 = (buf) => Buffer.from(buf).toString('base64url');
const sign = (secret, payload) => createHmac('sha256', secret).update(payload).digest();
// Texto canônico de um número: o mais curto que o reproduz exatamente (`-0` vira `0`). Sem arredondamento.
const num = (n) => String(Object.is(n, -0) ? 0 : n);

/** Normaliza e valida as afirmações. `null` se algo falta ou é inválido (identificador, coordenadas, país, raio). */
export function normalizeClaims({ id, lat, lon, countryCode, radiusM } = {}) {
  const c = validateCoordinates(lat, lon);
  if (!isOsmId(id) || !c) return null;
  const cc = countryCode === null || countryCode === undefined || countryCode === '' ? null : String(countryCode);
  if (cc !== null && !COUNTRY.test(cc)) return null; // país: duas letras MAIÚSCULAS ou ausente (não normaliza texto do cliente)
  const r = Number(radiusM);
  if (!Number.isInteger(r) || r < CONFIGURED_MIN_RADIUS_M || r > CONFIGURED_MAX_RADIUS_M) return null;
  return { id, lat: c.lat + 0, lon: c.lon + 0, countryCode: cc, radiusM: r }; // `+ 0` troca -0 por 0; o valor não é alterado
}

const canonical = (k, exp) => [TICKET_VERSION, k.id, num(k.lat), num(k.lon), k.countryCode ?? '-', k.radiusM, exp].join('|');

/** Emite um bilhete, ou `null` (segredo ausente/fraco ou afirmações inválidas). `now`: milissegundos. */
export function issueTicket(claims, secret, now = Date.now()) {
  if (!hasUsableSecret(secret)) return null;
  const k = normalizeClaims(claims);
  if (!k || !Number.isFinite(now)) return null;
  const payload = canonical(k, now + TICKET_TTL_MS);
  return `${TICKET_VERSION}.${b64(payload)}.${b64(sign(secret, payload))}`;
}

const fail = (reason) => ({ ok: false, reason });

/**
 * Verifica o bilhete. `expected` (opcional): o que o cliente diz ser o destino (`id`, `lat`, `lon`); se informado, precisa coincidir
 * com o assinado. Devolve `{ ok: true, claims }` ou `{ ok: false, reason }` (no_secret | malformed | version | signature | expired | claims | mismatch).
 */
export function verifyTicket(ticket, secret, { expected = {}, now = Date.now() } = {}) {
  if (!hasUsableSecret(secret)) return fail('no_secret');
  if (typeof ticket !== 'string' || !ticket || ticket.length > MAX_TICKET_LENGTH) return fail('malformed');
  const parts = ticket.split('.');
  if (parts.length !== 3 || parts[0] !== TICKET_VERSION || !parts[1] || !parts[2]) return fail(parts[0] !== TICKET_VERSION ? 'version' : 'malformed');
  if (!/^[A-Za-z0-9_-]+$/.test(parts[1]) || !/^[A-Za-z0-9_-]+$/.test(parts[2])) return fail('malformed');
  let payload;
  let given;
  try {
    payload = Buffer.from(parts[1], 'base64url').toString('utf8');
    given = Buffer.from(parts[2], 'base64url');
  } catch {
    return fail('malformed');
  }
  const want = sign(secret, payload);
  if (given.length !== want.length || !timingSafeEqual(given, want)) return fail('signature'); // comparação em tempo constante
  const f = payload.split('|');
  if (f.length !== 7 || f[0] !== TICKET_VERSION) return fail('claims');
  const exp = Number(f[6]);
  if (!Number.isSafeInteger(exp)) return fail('claims');
  const k = normalizeClaims({ id: f[1], lat: f[2], lon: f[3], countryCode: f[4] === '-' ? null : f[4], radiusM: f[5] });
  if (!k || canonical(k, exp) !== payload) return fail('claims'); // serialização canônica: nada além do esperado
  if (!(now < exp) || exp - now > TICKET_TTL_MS) return fail('expired');
  if (expected.id !== undefined && expected.id !== null && expected.id !== k.id) return fail('mismatch');
  if (expected.lat !== undefined || expected.lon !== undefined) {
    const e = validateCoordinates(expected.lat, expected.lon);
    if (!e || e.lat !== k.lat || e.lon !== k.lon) return fail('mismatch'); // igualdade EXATA: diferença pequena que sumiria no arredondamento não passa
  }
  return { ok: true, claims: k, expiresAt: exp };
}
