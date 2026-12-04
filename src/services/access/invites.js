// Convites individuais do beta: credencial por pessoa, verificada com scrypt (sal individual, comparação em tempo constante).
// Nada aqui guarda ou registra a credencial em texto puro: só o verificador (sal + hash) vai para a configuração.
import { createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

export const ID_RE = /^[a-z0-9][a-z0-9_-]{1,23}$/;
export const DEFAULT_KDF = 'scrypt:16384:8:1';
/** Parâmetros aceitos na configuração (lista fechada: evita custo ou memória arbitrários vindos de configuração errada). */
export const KDF_ALLOWED = new Map([
  ['scrypt:16384:8:1', { N: 16384, r: 8, p: 1 }],
  ['scrypt:32768:8:1', { N: 32768, r: 8, p: 1 }],
  ['scrypt:65536:8:1', { N: 65536, r: 8, p: 1 }],
]);
const KEY_BYTES = 32;
const SALT_BYTES = 16;
const TOKEN_BYTES = 20; // 160 bits de entropia na parte secreta
export const MAX_CREDENTIAL_LENGTH = 80;

export const toB64u = (buf) => Buffer.from(buf).toString('base64url');
export const B64U_RE = /^[A-Za-z0-9_-]+$/;

/** Compara dois Buffers em tempo constante (tamanhos diferentes = falso, sem vazar nada além do tamanho). */
export function safeEqual(a, b) {
  return a.length === b.length && timingSafeEqual(a, b);
}

export function deriveKey(credential, salt, kdf = DEFAULT_KDF) {
  const p = KDF_ALLOWED.get(kdf);
  if (!p) return Promise.reject(new Error('kdf não permitido'));
  return new Promise((resolve, reject) => {
    scrypt(String(credential).normalize('NFKC'), salt, KEY_BYTES, { ...p, maxmem: 256 * p.N * p.r }, (err, key) => (err ? reject(err) : resolve(key)));
  });
}

/** `<id>.<segredo>` → { id, credential } ou null. O id é só o prefixo público; a verificação usa a credencial inteira. */
export function parseCredential(raw) {
  if (typeof raw !== 'string') return null;
  const credential = raw.trim();
  if (!credential || credential.length > MAX_CREDENTIAL_LENGTH) return null;
  const dot = credential.indexOf('.');
  if (dot < 1 || dot === credential.length - 1) return null;
  const id = credential.slice(0, dot).toLowerCase();
  if (!ID_RE.test(id)) return null;
  return { id, credential: `${id}${credential.slice(dot)}` };
}

/** Gera um convite novo: devolve a credencial (mostrar UMA vez) e a entrada (verificador) para a configuração. */
export async function createInvite({ id, kdf = DEFAULT_KDF, expires = null, random = randomBytes } = {}) {
  if (typeof id !== 'string' || !ID_RE.test(id)) throw new Error('id inválido: use 2 a 24 caracteres [a-z0-9_-], começando por letra ou número');
  if (!KDF_ALLOWED.has(kdf)) throw new Error('kdf não permitido');
  const credential = `${id}.${toB64u(random(TOKEN_BYTES))}`;
  const salt = random(SALT_BYTES);
  const hash = await deriveKey(credential, salt, kdf);
  const entry = { id, kdf, salt: toB64u(salt), hash: toB64u(hash) };
  if (expires) entry.expires = expires;
  return { credential, entry };
}

/** Confere a credencial contra o verificador de UM convite (entrada já normalizada pela configuração). */
export async function verifyCredential(invite, credential) {
  const key = await deriveKey(credential, invite.salt, invite.kdf);
  return safeEqual(key, invite.hash);
}

/**
 * Qual KDF usar na verificação "de mentira" (convite inexistente, malformado ou inativo), para o tempo não revelar nada:
 * - id que EXISTE na lista (mesmo inativo): o KDF dele (custo idêntico ao de uma tentativa real);
 * - id desconhecido: um dos KDFs em uso, escolhido de forma determinística pelo próprio texto (HMAC com o segredo), de modo que
 *   repetir a mesma tentativa não ajuda a descobrir quem existe. Com um só KDF em uso (o caso normal) é sempre esse.
 */
export function pickDummyKdf({ secret, invites, id, seed }) {
  const known = id ? invites.get(id) : null;
  if (known) return known.kdf;
  const pool = [...new Set([...invites.values()].map((i) => i.kdf))].sort();
  if (pool.length === 0) return DEFAULT_KDF;
  if (pool.length === 1) return pool[0];
  return pool[createHmac('sha256', secret).update(`dummy\0${seed ?? ''}`).digest()[0] % pool.length];
}

const DUMMY_SALT = Buffer.alloc(SALT_BYTES, 7);
/** Mesmo custo de uma verificação, para convite inexistente ou credencial malformada (não revelar existência pelo tempo). */
export async function dummyVerify(credential, kdf = DEFAULT_KDF) {
  await deriveKey(credential, DUMMY_SALT, kdf);
  return false;
}

/** Impressão digital do verificador atual: renovar o convite (novo sal/hash) invalida as sessões antigas dele. */
export function inviteFingerprint(secret, invite) {
  return toB64u(createHmac('sha256', secret).update(`fp\0${invite.id}\0${toB64u(invite.salt)}\0${toB64u(invite.hash)}`).digest().subarray(0, 12));
}
