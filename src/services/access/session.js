// Sessão do beta: cookie assinado (HMAC-SHA256) sem estado no servidor. A validade real também depende de o convite
// continuar ativo e com o mesmo verificador (ver gate.js): remover/renovar o convite derruba as sessões dele.
import { createHmac, randomBytes } from 'node:crypto';
import { ID_RE, safeEqual, toB64u } from './invites.js';

const VERSION = 'v1';
const MAX_LIFETIME_SEC = 7 * 24 * 3600;
const CLOCK_SKEW_SEC = 60;

const mac = (secret, text) => createHmac('sha256', secret).update(text).digest();

export function createSessionCodec(secret) {
  return {
    /** payload: { id, fp, iat, exp } (segundos). Devolve o valor do cookie. */
    sign({ id, fp, iat, exp }, random = randomBytes) {
      const body = toB64u(JSON.stringify({ v: 1, i: id, k: fp, n: toB64u(random(12)), iat, exp }));
      return `${VERSION}.${body}.${toB64u(mac(secret, `${VERSION}.${body}`))}`;
    },
    /** Valida formato, assinatura (tempo constante) e prazo. Devolve { id, fp, nonce, iat, exp } ou null. */
    verify(value, nowSec) {
      if (typeof value !== 'string' || value.length > 600) return null;
      const parts = value.split('.');
      if (parts.length !== 3 || parts[0] !== VERSION) return null;
      let given;
      try {
        given = Buffer.from(parts[2], 'base64url');
      } catch {
        return null;
      }
      if (!safeEqual(given, mac(secret, `${VERSION}.${parts[1]}`))) return null;
      let p;
      try {
        p = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
      } catch {
        return null;
      }
      if (!p || p.v !== 1 || typeof p.i !== 'string' || !ID_RE.test(p.i) || typeof p.k !== 'string' || typeof p.n !== 'string') return null;
      if (!Number.isInteger(p.iat) || !Number.isInteger(p.exp) || p.exp <= p.iat || p.exp - p.iat > MAX_LIFETIME_SEC) return null;
      if (nowSec >= p.exp || p.iat > nowSec + CLOCK_SKEW_SEC) return null;
      return { id: p.i, fp: p.k, nonce: p.n, iat: p.iat, exp: p.exp };
    },
  };
}

/** `__Host-` exige Secure + Path=/ + sem Domain: o navegador recusa o cookie se alguém tentar afrouxar. */
export const cookieName = (secure) => (secure ? '__Host-pm_beta' : 'pm_beta');

export function readCookie(header, name) {
  if (typeof header !== 'string') return null;
  for (const piece of header.split(';')) {
    const eq = piece.indexOf('=');
    if (eq < 0) continue;
    if (piece.slice(0, eq).trim() === name) return piece.slice(eq + 1).trim();
  }
  return null;
}

export function buildSessionCookie({ name, value, maxAgeSec, nowMs, secure }) {
  const expires = new Date(nowMs + maxAgeSec * 1000).toUTCString();
  return `${name}=${value}; Max-Age=${maxAgeSec}; Expires=${expires}; Path=/; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;
}

export function buildClearCookie({ name, secure }) {
  return `${name}=; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Path=/; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;
}

/** Sessões encerradas por logout (em memória, por instância). Limitação documentada: some ao reiniciar. */
export function createRevocationList({ max = 5000 } = {}) {
  const revoked = new Map(); // nonce -> exp (s)
  return {
    add(nonce, expSec, nowSec) {
      for (const [n, exp] of revoked) if (exp <= nowSec) revoked.delete(n);
      if (revoked.size >= max) revoked.delete(revoked.keys().next().value);
      revoked.set(nonce, expSec);
    },
    has: (nonce) => revoked.has(nonce),
    get size() {
      return revoked.size;
    },
  };
}
