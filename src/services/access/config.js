// Configuração do acesso ao beta, lida SÓ de variáveis de ambiente. Nunca devolve valores nos motivos de erro
// (os motivos podem ir para log). Configuração ausente ou inválida = acesso FECHADO (o portão responde 503).
import net from 'node:net';
import { B64U_RE, DEFAULT_KDF, ID_RE, KDF_ALLOWED } from './invites.js';

export const ENV_NAMES = Object.freeze([
  'BETA_ACCESS_SECRET',
  'BETA_ACCESS_INVITES',
  'BETA_SESSION_TTL_HOURS',
  'BETA_LOGIN_ORIGIN_PER_MINUTE',
  'BETA_LOGIN_ORIGIN_BURST',
  'BETA_LOGIN_GLOBAL_PER_MINUTE',
  'BETA_LOGIN_GLOBAL_BURST',
  'BETA_TRUST_PROXY_HOPS',
  'BETA_TRUSTED_PROXIES',
  'BETA_COOKIE_INSECURE',
]);
/** Removidas na Missão 2D (bloqueio por convite = vetor de DoS). Se ainda estiverem definidas, são IGNORADAS e o operador é avisado. */
const REMOVED_ENV = Object.freeze(['BETA_LOGIN_MAX_FAILURES', 'BETA_LOGIN_WINDOW_MINUTES', 'BETA_LOGIN_LOCK_MINUTES']);

const MAX_INVITES = 200;
const MAX_TRUSTED_PROXIES = 20;
const MIN_PREFIX = { ipv4: 8, ipv6: 16 }; // faixa mais ampla que isso equivale a "confiar em qualquer um"
const INVITE_KEYS = new Set(['id', 'kdf', 'salt', 'hash', 'expires', 'disabled']);
const fail = (reason) => ({ ok: false, reason });

function int(raw, def, min, max, name) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return { value: def };
  const text = String(raw).trim();
  if (!/^\d{1,6}$/.test(text)) return { error: `${name} deve ser um número inteiro` };
  const n = Number(text);
  if (n < min || n > max) return { error: `${name} fora do intervalo ${min}–${max}` };
  return { value: n };
}

function decodeB64u(text, min, max) {
  if (typeof text !== 'string' || !B64U_RE.test(text)) return null;
  const buf = Buffer.from(text, 'base64url');
  if (buf.length < min || buf.length > max || buf.toString('base64url') !== text) return null;
  return buf;
}

const EXP_DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
const EXP_DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|[+-](\d{2}):(\d{2}))$/;

/**
 * Validade do convite. Formato preferido: data e hora COM fuso explícito (`2027-01-31T23:59:59-03:00` ou `...Z`).
 * `AAAA-MM-DD` (sem hora) continua aceito só por compatibilidade com configurações antigas e vale como 00:00:00 UTC (`legacyDateOnly`).
 * Data e hora SEM fuso são ambíguas (dependeriam do fuso do servidor) e são recusadas. Datas que o JavaScript "corrigiria"
 * (30 de fevereiro viraria 2 de março) também são recusadas. Devolve { ms, legacyDateOnly } ou null.
 */
export function parseExpiry(text) {
  if (typeof text !== 'string') return null;
  const dateOnly = EXP_DATE_ONLY.exec(text);
  const match = dateOnly ?? EXP_DATE_TIME.exec(text);
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const [hour, minute, second] = dateOnly ? [0, 0, 0] : [Number(match[4]), Number(match[5]), Number(match[6] ?? 0)];
  const calendar = new Date(Date.UTC(year, month - 1, day));
  if (year < 2000 || calendar.getUTCFullYear() !== year || calendar.getUTCMonth() !== month - 1 || calendar.getUTCDate() !== day) return null;
  if (hour > 23 || minute > 59 || second > 59) return null;
  if (!dateOnly && match[8] !== 'Z' && (Number(match[9]) > 14 || Number(match[10]) > 59)) return null;
  const ms = Date.parse(dateOnly ? `${text}T00:00:00Z` : text);
  return Number.isFinite(ms) ? { ms, legacyDateOnly: Boolean(dateOnly) } : null;
}

export function parseInvites(raw) {
  let list;
  try {
    list = JSON.parse(raw);
  } catch {
    return { error: 'BETA_ACCESS_INVITES não é JSON válido' };
  }
  if (!Array.isArray(list)) return { error: 'BETA_ACCESS_INVITES deve ser uma lista JSON' };
  if (list.length > MAX_INVITES) return { error: `BETA_ACCESS_INVITES: no máximo ${MAX_INVITES} convites` };
  const invites = new Map();
  const legacyExpires = [];
  for (const [index, item] of list.entries()) {
    const where = `convite #${index + 1}`;
    if (!item || typeof item !== 'object' || Array.isArray(item)) return { error: `${where}: deve ser um objeto` };
    if (Object.keys(item).some((k) => !INVITE_KEYS.has(k))) return { error: `${where}: campo desconhecido` };
    if (typeof item.id !== 'string' || !ID_RE.test(item.id)) return { error: `${where}: id inválido` };
    if (invites.has(item.id)) return { error: `${where}: id repetido` };
    const kdf = item.kdf ?? DEFAULT_KDF;
    if (!KDF_ALLOWED.has(kdf)) return { error: `${where}: kdf não permitido` };
    const salt = decodeB64u(item.salt, 16, 64);
    const hash = decodeB64u(item.hash, 32, 32);
    if (!salt) return { error: `${where}: salt inválido` };
    if (!hash) return { error: `${where}: hash inválido` };
    let expiresMs = null;
    if (item.expires !== undefined) {
      const expiry = parseExpiry(item.expires);
      if (!expiry) return { error: `${where}: expires inválido (use data e hora com fuso, ex.: 2027-01-31T23:59:59-03:00 ou ...Z)` };
      expiresMs = expiry.ms;
      if (expiry.legacyDateOnly) legacyExpires.push(item.id);
    }
    if (item.disabled !== undefined && typeof item.disabled !== 'boolean') return { error: `${where}: disabled deve ser true ou false` };
    invites.set(item.id, { id: item.id, kdf, salt, hash, expiresMs, disabled: item.disabled === true });
  }
  return { invites, legacyExpires };
}

/** `BETA_TRUSTED_PROXIES`: lista de IPs/faixas (CIDR) dos proxies que o operador CONFIRMOU. Faixas amplas demais são recusadas. */
function parseTrustedProxies(raw) {
  const text = String(raw ?? '').trim();
  if (!text) return { matcher: null, count: 0 };
  const items = text.split(',').map((s) => s.trim()).filter(Boolean);
  if (items.length > MAX_TRUSTED_PROXIES) return { error: `BETA_TRUSTED_PROXIES: no máximo ${MAX_TRUSTED_PROXIES} entradas` };
  const list = new net.BlockList();
  for (const [index, item] of items.entries()) {
    const where = `BETA_TRUSTED_PROXIES #${index + 1}`;
    const [address, prefixText, extra] = item.split('/');
    const type = net.isIPv4(address) ? 'ipv4' : net.isIPv6(address) ? 'ipv6' : null;
    if (!type || extra !== undefined) return { error: `${where}: endereço inválido` };
    if (prefixText === undefined) {
      list.addAddress(address, type);
      continue;
    }
    if (!/^\d{1,3}$/.test(prefixText)) return { error: `${where}: prefixo inválido` };
    const prefix = Number(prefixText);
    if (prefix > (type === 'ipv4' ? 32 : 128)) return { error: `${where}: prefixo fora do intervalo` };
    if (prefix < MIN_PREFIX[type]) return { error: `${where}: faixa ampla demais (mínimo /${MIN_PREFIX[type]})` };
    list.addSubnet(address, prefix, type);
  }
  const matcher = (ip) => {
    const type = net.isIPv4(ip) ? 'ipv4' : net.isIPv6(ip) ? 'ipv6' : null;
    return type ? list.check(ip, type) : false;
  };
  return { matcher, count: items.length };
}

/** env → { ok: true, config } ou { ok: false, reason } (reason nunca contém valores de variáveis). */
export function parseAccessEnv(env = {}) {
  const secret = env.BETA_ACCESS_SECRET ?? '';
  if (!secret) return fail('BETA_ACCESS_SECRET ausente');
  if (secret.length < 32) return fail('BETA_ACCESS_SECRET curto demais (mínimo 32 caracteres)');
  if (/[<>\s]/.test(secret) || new Set(secret).size < 10) return fail('BETA_ACCESS_SECRET parece um placeholder ou é fraco');
  if (env.BETA_ACCESS_INVITES === undefined || String(env.BETA_ACCESS_INVITES).trim() === '') return fail('BETA_ACCESS_INVITES ausente (use [] para fechar o beta a todos)');
  const parsed = parseInvites(String(env.BETA_ACCESS_INVITES));
  if (parsed.error) return fail(parsed.error);

  const ttl = int(env.BETA_SESSION_TTL_HOURS, 12, 1, 168, 'BETA_SESSION_TTL_HOURS');
  const originPerMinute = int(env.BETA_LOGIN_ORIGIN_PER_MINUTE, 15, 1, 600, 'BETA_LOGIN_ORIGIN_PER_MINUTE');
  const originBurst = int(env.BETA_LOGIN_ORIGIN_BURST, 10, 1, 100, 'BETA_LOGIN_ORIGIN_BURST');
  const globalPerMinute = int(env.BETA_LOGIN_GLOBAL_PER_MINUTE, 60, 1, 1200, 'BETA_LOGIN_GLOBAL_PER_MINUTE');
  const globalBurst = int(env.BETA_LOGIN_GLOBAL_BURST, 30, 1, 600, 'BETA_LOGIN_GLOBAL_BURST');
  const hops = int(env.BETA_TRUST_PROXY_HOPS, 0, 0, 5, 'BETA_TRUST_PROXY_HOPS');
  for (const r of [ttl, originPerMinute, originBurst, globalPerMinute, globalBurst, hops]) if (r.error) return fail(r.error);
  const proxies = parseTrustedProxies(env.BETA_TRUSTED_PROXIES);
  if (proxies.error) return fail(proxies.error);

  // X-Forwarded-For só é confiável com as DUAS coisas: saltos > 0 e uma lista validada de proxies. Uma sem a outra = ignorado (seguro).
  const warnings = [];
  const trust = hops.value > 0 && proxies.matcher ? { hops: hops.value, isTrusted: proxies.matcher, ranges: proxies.count } : null;
  if (hops.value > 0 && !proxies.matcher) warnings.push('BETA_TRUST_PROXY_HOPS ignorado: informe também BETA_TRUSTED_PROXIES (X-Forwarded-For continua desconsiderado)');
  if (hops.value === 0 && proxies.matcher) warnings.push('BETA_TRUSTED_PROXIES ignorado: BETA_TRUST_PROXY_HOPS é 0 (X-Forwarded-For continua desconsiderado)');
  if (parsed.legacyExpires.length) warnings.push(`validade só com data (vale 00:00 UTC desse dia, não o fim dele) nos convites: ${parsed.legacyExpires.join(', ')}; prefira data e hora com fuso, ex.: 2027-01-31T23:59:59-03:00`);
  const removed = REMOVED_ENV.filter((name) => String(env[name] ?? '').trim() !== '');
  if (removed.length) warnings.push(`variáveis removidas e ignoradas (o bloqueio por convite não existe mais): ${removed.join(', ')}`);

  return {
    ok: true,
    config: {
      secret,
      invites: parsed.invites,
      ttlSec: ttl.value * 3600,
      limits: { originPerMinute: originPerMinute.value, originBurst: originBurst.value, globalPerMinute: globalPerMinute.value, globalBurst: globalBurst.value },
      trustProxyHops: hops.value,
      trust,
      warnings,
      // Secure por padrão; desligar só para testar em HTTP local (BETA_COOKIE_INSECURE=1).
      secureCookie: env.BETA_COOKIE_INSECURE !== '1',
    },
  };
}

/** Provedor que o portão consulta a CADA requisição: reanalisa só quando uma variável mudou (a lista de convites é sempre a atual). */
export function createConfigProvider(env = process.env) {
  let lastKey = null;
  let last = null;
  return () => {
    const key = [...ENV_NAMES, ...REMOVED_ENV].map((n) => String(env[n] ?? '')).join('\u0000');
    if (key !== lastKey) {
      last = parseAccessEnv(env);
      lastKey = key;
    }
    return last;
  };
}
