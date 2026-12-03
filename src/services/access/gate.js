// Portão de acesso ao beta. Roda ANTES de qualquer página, asset ou /api/*. Só deixa passar quem tem sessão válida.
//
// Rotas públicas (tratadas inteiramente aqui, nunca chegam ao app):
//   GET  /acesso          tela de acesso (ou "você já está dentro")
//   POST /acesso/entrar   autentica com o código de convite individual
//   POST /acesso/sair     encerra a sessão
//   GET  /acesso/sessao   estado da sessão (401 sem sessão)
// (/healthz é público, mas é tratado por server.mjs ANTES do portão: a plataforma precisa dele para saber se o serviço vive.)
// Todo o resto é privado: sem sessão válida → 302 para /acesso (páginas) ou 401 JSON (assets e APIs). Nunca HTML com status 2xx.
import { randomBytes } from 'node:crypto';
import { dummyVerify, inviteFingerprint, parseCredential, pickDummyKdf, safeEqual, verifyCredential } from './invites.js';
import { clientAddress, createLoginLimiter, createVerifyQueue, normalizeOrigin } from './limiter.js';
import { insidePage, loginPage, unavailablePage } from './page.js';
import { buildClearCookie, buildSessionCookie, cookieName, createRevocationList, createSessionCodec, readCookie } from './session.js';

const MAX_LOGIN_BODY = 2048;
const GENERIC_FAIL = 'Convite inválido ou expirado. Confira o código e tente de novo.';
const THROTTLED = 'Muitas tentativas. Espere alguns minutos e tente de novo.';
const FORBIDDEN = 'Requisição não permitida.';

const GATE_HEADERS = {
  'cache-control': 'no-store',
  'x-frame-options': 'DENY',
  'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
};
const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' };
const HTML_HEADERS = { ...GATE_HEADERS, 'content-type': 'text/html; charset=utf-8' };

const json = (status, body, headers = {}) => ({ status, headers: { ...JSON_HEADERS, ...headers }, body: JSON.stringify(body) });
const html = (status, body, headers = {}) => ({ status, headers: { ...HTML_HEADERS, ...headers }, body });
// `Location` só pode ser um caminho local em ASCII imprimível: qualquer outra coisa (que o navegador interpretaria de outro jeito, ou que
// o Node recusaria com ERR_INVALID_CHAR, virando 500) cai em "/". Última barreira, independente de quem chama.
const SAFE_LOCATION = /^\/[\x21-\x7e]*$/;
const redirect = (location, headers = {}) => ({ status: 303, headers: { ...GATE_HEADERS, location: SAFE_LOCATION.test(location) ? location : '/', ...headers }, body: '' });

const NEXT_BASE = 'http://beta.invalid';
const NEXT_MAX_IN = 200;
const NEXT_MAX_OUT = 512;
/**
 * Destino pós-login. Só aceita caminho da própria origem; qualquer dúvida devolve "/".
 * - REJEITA (não "limpa") TAB, CR/LF, espaço, caracteres de controle e barra invertida: o navegador remove TAB/CR/LF antes de interpretar
 *   a URL, então `/<TAB>/evil.example` virava `//evil.example` (outro site) e passava por um teste só com regex.
 * - Quem decide é o MESMO parser WHATWG que o navegador usa (`new URL`): se a origem resultante mudar, rejeita.
 * - Devolve o caminho NORMALIZADO e codificado pelo parser (nunca o texto recebido): sempre ASCII, seguro em cabeçalho, sem 500.
 */
export function safeNext(raw) {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > NEXT_MAX_IN) return '/';
  if (/[\u0000- \u007f\\]/.test(raw)) return '/';
  if (raw[0] !== '/' || raw[1] === '/') return '/';
  let parsed;
  try {
    parsed = new URL(raw, NEXT_BASE);
  } catch {
    return '/';
  }
  if (parsed.origin !== NEXT_BASE) return '/';
  const { pathname } = parsed;
  if (pathname === '/acesso' || pathname.startsWith('/acesso/') || pathname === '/healthz' || pathname.startsWith('/healthz/')) return '/';
  const out = pathname + parsed.search;
  return out.length <= NEXT_MAX_OUT && SAFE_LOCATION.test(out) ? out : '/';
}

/**
 * Defesa contra requisição entre sites (CSRF). O navegador define Sec-Fetch-Site e Origin; página nenhuma consegue forjá-los.
 * - Sec-Fetch-Site presente: só same-origin ou none.
 * - Origin presente: deve ser o próprio host. `Origin: null` só é aceito quando o navegador confirma same-origin
 *   (ele envia "null" em POST de mesma origem sob certas políticas de referrer); sem essa confirmação, recusa.
 * - Sem nenhum dos dois (cliente que não é navegador): aceita; CSRF exige um navegador, que sempre envia pelo menos um.
 */
export function isSameOrigin(req) {
  const { origin, host } = req.headers;
  const site = req.headers['sec-fetch-site'];
  if (site && site !== 'same-origin' && site !== 'none') return false;
  if (origin === undefined) return true;
  if (origin === 'null') return site === 'same-origin';
  if (!host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

async function readLimited(req, max) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > max) return { tooLarge: true };
    chunks.push(chunk);
  }
  return { text: Buffer.concat(chunks).toString('utf8') };
}

function parseLoginBody(req, text) {
  const type = String(req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
  if (type === 'application/json') {
    try {
      const data = JSON.parse(text);
      return data && typeof data === 'object' ? { convite: data.convite, next: data.next, json: true } : null;
    } catch {
      return null;
    }
  }
  if (type === 'application/x-www-form-urlencoded') {
    const params = new URLSearchParams(text);
    return { convite: params.get('convite'), next: params.get('next'), json: false };
  }
  return null;
}

const wantsHtmlNavigation = (req, path) =>
  (req.method === 'GET' || req.method === 'HEAD') &&
  !path.startsWith('/api/') &&
  (String(req.headers.accept ?? '').includes('text/html') || req.headers['sec-fetch-dest'] === 'document');

const defaultLog = (now) => (event, fields = {}) => console.log(JSON.stringify({ t: new Date(now()).toISOString(), evento: `acesso.${event}`, ...fields }));

/**
 * @param provider  () => { ok, config } | { ok:false, reason } — consultado a CADA requisição (lista de convites sempre atual)
 * @param opts      { now, log, random } injetáveis para teste
 */
export function createAccessGate(provider, { now = Date.now, log, random = randomBytes } = {}) {
  const emit = log ?? defaultLog(now);
  const limiter = createLoginLimiter();
  const revoked = createRevocationList();
  const codecs = new Map(); // segredo -> codec (reaproveitado enquanto o segredo não muda)
  const verifier = createVerifyQueue(); // cada verificação custa um scrypt: poucas ao mesmo tempo, com uma fila curta
  let lastUnavailableReason = null;
  // Respostas 429 podem chegar aos milhares num ataque: o log é AGREGADO (no máximo uma linha a cada 10 s, com contadores por camada).
  let throttled = { origem: 0, global: 0, fila: 0 };
  let lastThrottleLog = 0;
  const noteThrottled = (layer) => {
    throttled[layer] += 1;
    const t = now();
    if (t - lastThrottleLog < 10_000) return;
    lastThrottleLog = t;
    emit('login_limitado', { ...throttled });
    throttled = { origem: 0, global: 0, fila: 0 };
  };

  const codecFor = (secret) => {
    let codec = codecs.get(secret);
    if (!codec) {
      codecs.clear();
      codec = createSessionCodec(secret);
      codecs.set(secret, codec);
    }
    return codec;
  };
  const activeInvite = (config, id) => {
    const invite = config.invites.get(id);
    if (!invite || invite.disabled) return null;
    if (invite.expiresMs !== null && now() >= invite.expiresMs) return null;
    return invite;
  };

  /** Sessão válida = assinatura ok + prazo ok + não encerrada + convite AINDA ativo com o mesmo verificador. */
  function authenticate(req, config) {
    const raw = readCookie(req.headers.cookie, cookieName(config.secureCookie));
    if (!raw) return null;
    const session = codecFor(config.secret).verify(raw, Math.floor(now() / 1000));
    if (!session || revoked.has(session.nonce)) return null;
    const invite = activeInvite(config, session.id);
    if (!invite) return null;
    const want = Buffer.from(inviteFingerprint(config.secret, invite));
    if (!safeEqual(Buffer.from(session.fp), want)) return null;
    return { id: invite.id, nonce: session.nonce, exp: session.exp };
  }

  function deny(req, url) {
    if (wantsHtmlNavigation(req, url.pathname)) {
      return { status: 302, headers: { ...GATE_HEADERS, location: `/acesso?next=${encodeURIComponent(safeNext(url.pathname + url.search))}` }, body: '' };
    }
    return json(401, { error: 'acesso_restrito', mensagem: 'Acesso restrito a convidados. Entre pelo endereço /acesso.' });
  }

  function unavailable(req, url, reason) {
    if (reason !== lastUnavailableReason) {
      lastUnavailableReason = reason;
      emit('configuracao_invalida', { motivo: reason });
    }
    return wantsHtmlNavigation(req, url.pathname)
      ? html(503, unavailablePage(), { 'retry-after': '300' })
      : json(503, { error: 'acesso_indisponivel', mensagem: 'O beta está temporariamente fechado.' }, { 'retry-after': '300' });
  }

  async function login(req, config) {
    if (!isSameOrigin(req)) {
      emit('login_bloqueado_origem');
      return json(403, { error: 'requisicao_nao_permitida', mensagem: FORBIDDEN });
    }
    const body = await readLimited(req, MAX_LOGIN_BODY);
    if (body.tooLarge) return json(413, { error: 'corpo_grande_demais' }, { connection: 'close' });
    const parsed = parseLoginBody(req, body.text);
    if (!parsed) return json(415, { error: 'formato_nao_suportado', mensagem: 'Envie o formulário de acesso.' });

    const asJson = parsed.json;
    const fail = (status, message, headers = {}) =>
      asJson ? json(status, { error: status === 429 ? 'muitas_tentativas' : 'convite_invalido', mensagem: message }, headers) : html(status, loginPage({ next: safeNext(parsed.next), message }), headers);

    const credential = parseCredential(typeof parsed.convite === 'string' ? parsed.convite : '');
    // Limites por ORIGEM e global, nunca por convite: o id é público e previsível, e travar por id deixaria qualquer um bloquear um convidado.
    const admission = limiter.admit(clientAddress(req, config.trust), config.limits, now());
    if (!admission.allowed) {
      noteThrottled(admission.layer);
      return fail(429, THROTTLED, { 'retry-after': String(admission.retryAfterSec) });
    }
    if (!(await verifier.acquire())) {
      // CPU ocupada (fila cheia ou espera longa demais): não é culpa da origem, então as fichas voltam.
      limiter.refund(admission);
      noteThrottled('fila');
      return fail(429, THROTTLED, { 'retry-after': '2' });
    }

    const invite = credential ? activeInvite(config, credential.id) : null;
    let ok = false;
    try {
      if (invite) ok = await verifyCredential(invite, credential.credential);
      else {
        const text = credential?.credential ?? String(parsed.convite ?? '').slice(0, 80);
        ok = await dummyVerify(text, pickDummyKdf({ secret: config.secret, invites: config.invites, id: credential?.id, seed: text }));
      }
    } finally {
      verifier.release();
    }
    if (!ok) {
      emit('login_falhou'); // sem id tentado, sem credencial: não distingue convite inexistente de credencial errada
      return fail(401, GENERIC_FAIL);
    }

    const iat = Math.floor(now() / 1000);
    let exp = iat + config.ttlSec;
    if (invite.expiresMs !== null) exp = Math.min(exp, Math.floor(invite.expiresMs / 1000));
    const value = codecFor(config.secret).sign({ id: invite.id, fp: inviteFingerprint(config.secret, invite), iat, exp }, random);
    const cookie = buildSessionCookie({ name: cookieName(config.secureCookie), value, maxAgeSec: exp - iat, nowMs: now(), secure: config.secureCookie });
    emit('login_ok', { convite: invite.id });
    return asJson ? json(200, { ok: true, expiraEm: new Date(exp * 1000).toISOString() }, { 'set-cookie': cookie }) : redirect(safeNext(parsed.next), { 'set-cookie': cookie });
  }

  function logout(req, config) {
    if (!isSameOrigin(req)) return json(403, { error: 'requisicao_nao_permitida', mensagem: FORBIDDEN });
    const session = authenticate(req, config);
    if (session) {
      revoked.add(session.nonce, session.exp, Math.floor(now() / 1000));
      emit('logout', { convite: session.id });
    }
    const clear = buildClearCookie({ name: cookieName(config.secureCookie), secure: config.secureCookie });
    const wantsJson = String(req.headers.accept ?? '').includes('application/json') && !String(req.headers.accept).includes('text/html');
    return wantsJson ? json(200, { ok: true }, { 'set-cookie': clear }) : redirect('/acesso', { 'set-cookie': clear });
  }

  return {
    /**
     * Identidade da requisição para limites e cotas das rotas /api (Missão 3F). Calculada AQUI, no servidor:
     *   invite         id do convite autenticado (cookie assinado, revalidado agora) ou null;
     *   origin         endereço do cliente por `clientAddress` (socket; X-Forwarded-For só com proxy confiável configurado), IPv6 em /64;
     *   originReliable true só quando há proxy confiável configurado (sem isso a origem pode ser o proxy da hospedagem).
     * Nada vem de cabeçalho que o cliente possa escolher.
     */
    identify(req) {
      const state = provider();
      const trust = state.ok ? state.config.trust : null;
      const origin = normalizeOrigin(clientAddress(req, trust));
      const session = state.ok ? authenticate(req, state.config) : null;
      return { invite: session?.id ?? null, origin, originReliable: Boolean(trust) };
    },

    /** Devolve null quando a requisição pode seguir para o app; senão a resposta pronta { status, headers, body }. */
    async handle(req, url) {
      const state = provider();
      if (!state.ok) return unavailable(req, url, state.reason);
      lastUnavailableReason = null;
      const { config } = state;
      const path = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, '') : url.pathname;

      if (path === '/acesso') {
        if (req.method !== 'GET' && req.method !== 'HEAD') return json(405, { error: 'metodo_nao_permitido' }, { allow: 'GET, HEAD' });
        const session = authenticate(req, config);
        return session
          ? html(200, insidePage({ id: session.id, expiresAt: session.exp * 1000 }))
          : html(200, loginPage({ next: safeNext(url.searchParams.get('next')) }));
      }
      if (path === '/acesso/entrar') return req.method === 'POST' ? login(req, config) : json(405, { error: 'metodo_nao_permitido' }, { allow: 'POST' });
      if (path === '/acesso/sair') return req.method === 'POST' ? logout(req, config) : json(405, { error: 'metodo_nao_permitido' }, { allow: 'POST' });
      if (path === '/acesso/sessao') {
        if (req.method !== 'GET' && req.method !== 'HEAD') return json(405, { error: 'metodo_nao_permitido' }, { allow: 'GET, HEAD' });
        const session = authenticate(req, config);
        return session ? json(200, { autenticado: true, convite: session.id, expiraEm: new Date(session.exp * 1000).toISOString() }) : json(401, { error: 'acesso_restrito' });
      }

      return authenticate(req, config) ? null : deny(req, url);
    },
  };
}

/** Resumo para o log de inicialização (sem valores secretos). */
export function describeAccess(state) {
  if (!state.ok) return `ATENÇÃO: configuração de acesso ausente ou inválida (${state.reason}). O servidor responde 503 a tudo, exceto /healthz.`;
  const { config } = state;
  const active = [...config.invites.values()].filter((i) => !i.disabled).length;
  const { limits } = config;
  const origin = config.trust ? `X-Forwarded-For confiável (${config.trust.hops} salto(s), ${config.trust.ranges} faixa(s) de proxy)` : 'origem = endereço do socket (X-Forwarded-For ignorado)';
  const lines = [`Acesso ao beta ativo: ${active} convite(s) ativo(s), sessão de ${config.ttlSec / 3600} h; login: ${limits.originPerMinute}/min por origem (rajada ${limits.originBurst}), ${limits.globalPerMinute}/min global (rajada ${limits.globalBurst}); ${origin}.`];
  for (const warning of config.warnings) lines.push(`ATENÇÃO: ${warning}.`);
  return lines.join('\n');
}
