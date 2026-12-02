import { describe, expect, it } from 'vitest';
import { createConfigProvider, parseAccessEnv } from '../config.js';
import { DEFAULT_KDF, createInvite, dummyVerify, inviteFingerprint, parseCredential, verifyCredential } from '../invites.js';
import { clientAddress, createLoginLimiter, createVerifyQueue, normalizeOrigin } from '../limiter.js';
import { escapeHtml, loginPage } from '../page.js';
import { buildClearCookie, buildSessionCookie, cookieName, createRevocationList, createSessionCodec, readCookie } from '../session.js';
import { isSameOrigin, safeNext } from '../gate.js';
import { run } from '../../../../scripts/beta-access.mjs';
import { newSecret } from './helpers.js';

const LIMITS = { maxFailures: 3, windowMs: 60_000, lockMs: 120_000, globalPerMinute: 100 };

describe('convites: criação e verificação (scrypt, sal individual)', () => {
  it('gera credencial "<id>.<segredo>" e um verificador que NÃO contém a credencial', async () => {
    const { credential, entry } = await createInvite({ id: 'p07' });
    expect(credential).toMatch(/^p07\.[A-Za-z0-9_-]{27}$/); // 20 bytes aleatórios
    expect(entry).toMatchObject({ id: 'p07', kdf: DEFAULT_KDF });
    expect(JSON.stringify(entry)).not.toContain(credential.split('.')[1]);
    expect(Buffer.from(entry.hash, 'base64url')).toHaveLength(32);
    expect(Buffer.from(entry.salt, 'base64url').length).toBeGreaterThanOrEqual(16);
  });

  it('o sal é individual: dois convites com o mesmo id têm sal e hash diferentes', async () => {
    const a = await createInvite({ id: 'p01' });
    const b = await createInvite({ id: 'p01' });
    expect(a.entry.salt).not.toBe(b.entry.salt);
    expect(a.entry.hash).not.toBe(b.entry.hash);
    expect(a.credential).not.toBe(b.credential);
  });

  it('verifica a credencial certa e recusa a errada (inclusive uma só letra diferente)', async () => {
    const { credential, entry } = await createInvite({ id: 'p02' });
    const state = parseAccessEnv({ BETA_ACCESS_SECRET: newSecret(), BETA_ACCESS_INVITES: JSON.stringify([entry]) });
    const invite = state.config.invites.get('p02');
    expect(await verifyCredential(invite, credential)).toBe(true);
    expect(await verifyCredential(invite, `${credential.slice(0, -1)}${credential.endsWith('a') ? 'b' : 'a'}`)).toBe(false);
    expect(await verifyCredential(invite, 'p02.outra')).toBe(false);
    expect(await dummyVerify(credential)).toBe(false);
  });

  it('rejeita id e kdf inválidos', async () => {
    await expect(createInvite({ id: 'Ab' })).rejects.toThrow(/id inválido/);
    await expect(createInvite({ id: 'x' })).rejects.toThrow(/id inválido/);
    await expect(createInvite({ id: 'p01', kdf: 'scrypt:2:8:1' })).rejects.toThrow(/kdf/);
  });

  it('parseCredential aceita só o formato esperado', () => {
    expect(parseCredential('p01.abc')).toEqual({ id: 'p01', credential: 'p01.abc' });
    expect(parseCredential('  P01.abc ')).toEqual({ id: 'p01', credential: 'p01.abc' });
    for (const bad of ['', 'semponto', '.abc', 'p01.', 'p 1.abc', 'a.b', 'x'.repeat(81), null, undefined, 42, { a: 1 }]) expect(parseCredential(bad)).toBeNull();
  });

  it('a impressão digital muda quando o verificador muda (renovação)', async () => {
    const secret = newSecret();
    const mk = async () => parseAccessEnv({ BETA_ACCESS_SECRET: secret, BETA_ACCESS_INVITES: JSON.stringify([(await createInvite({ id: 'p01' })).entry]) }).config.invites.get('p01');
    const [x, y] = [await mk(), await mk()];
    expect(inviteFingerprint(secret, x)).toBe(inviteFingerprint(secret, x));
    expect(inviteFingerprint(secret, x)).not.toBe(inviteFingerprint(secret, y));
    expect(inviteFingerprint(newSecret(), x)).not.toBe(inviteFingerprint(secret, x));
  });
});

describe('configuração: valida tudo e nunca devolve valores nos motivos', () => {
  const secret = newSecret();
  const base = async (over = {}) => ({ BETA_ACCESS_SECRET: secret, BETA_ACCESS_INVITES: JSON.stringify([(await createInvite({ id: 'p01' })).entry]), ...over });

  it('configuração válida: padrões e normalização', async () => {
    const state = parseAccessEnv(await base());
    expect(state.ok).toBe(true);
    expect(state.config).toMatchObject({ ttlSec: 12 * 3600, trustProxyHops: 0, trust: null, warnings: [], secureCookie: true });
    expect(state.config.limits).toEqual({ originPerMinute: 15, originBurst: 10, globalPerMinute: 60, globalBurst: 30 });
    expect(parseAccessEnv(await base({ BETA_COOKIE_INSECURE: '1' })).config.secureCookie).toBe(false);
    expect(parseAccessEnv(await base({ BETA_ACCESS_INVITES: '[]' })).ok).toBe(true); // fecha o beta a todos
  });

  it('segredo ausente, curto, placeholder ou fraco → fechado', async () => {
    for (const BETA_ACCESS_SECRET of [undefined, '', 'curto', 'a'.repeat(40), '<gere-um-segredo-forte-com-48-bytes>', `${newSecret()} com espaço`]) {
      const state = parseAccessEnv(await base({ BETA_ACCESS_SECRET }));
      expect(state.ok, String(BETA_ACCESS_SECRET)).toBe(false);
    }
  });

  it('lista de convites inválida → fechado, com motivo claro e sem vazar valores', async () => {
    const good = JSON.parse((await base()).BETA_ACCESS_INVITES)[0];
    const cases = {
      'não é JSON': 'nao-json',
      'não é lista': '{"id":"p01"}',
      'ausente': undefined,
      'campo desconhecido': JSON.stringify([{ ...good, senha: 'x' }]),
      'id inválido': JSON.stringify([{ ...good, id: 'P 1' }]),
      'id repetido': JSON.stringify([good, good]),
      'kdf não permitido': JSON.stringify([{ ...good, kdf: 'scrypt:2:1:1' }]),
      'salt curto': JSON.stringify([{ ...good, salt: 'abc' }]),
      'hash com tamanho errado': JSON.stringify([{ ...good, hash: 'AAAA' }]),
      'expires inválido': JSON.stringify([{ ...good, expires: 'amanhã' }]),
      'disabled não booleano': JSON.stringify([{ ...good, disabled: 'sim' }]),
      'item não é objeto': JSON.stringify(['p01']),
    };
    for (const [name, value] of Object.entries(cases)) {
      const state = parseAccessEnv(await base({ BETA_ACCESS_INVITES: value }));
      expect(state.ok, name).toBe(false);
      expect(state.reason, name).not.toContain(secret);
      expect(state.reason, name).not.toContain(good.hash);
      expect(state.reason, name).not.toContain(good.salt);
    }
  });

  it('parâmetros numéricos fora do intervalo → fechado', async () => {
    for (const patch of [{ BETA_SESSION_TTL_HOURS: '0' }, { BETA_SESSION_TTL_HOURS: '999' }, { BETA_SESSION_TTL_HOURS: 'abc' }, { BETA_LOGIN_ORIGIN_PER_MINUTE: '0' }, { BETA_LOGIN_ORIGIN_BURST: '101' }, { BETA_LOGIN_GLOBAL_PER_MINUTE: '-1' }, { BETA_LOGIN_GLOBAL_BURST: '0' }, { BETA_TRUST_PROXY_HOPS: '9' }]) {
      expect(parseAccessEnv(await base(patch)).ok, JSON.stringify(patch)).toBe(false);
    }
  });

  it('o provedor relê a lista quando ela muda e reaproveita a análise quando não muda', async () => {
    const env = await base();
    const provider = createConfigProvider(env);
    const first = provider();
    expect(provider()).toBe(first);
    env.BETA_ACCESS_INVITES = '[]';
    const second = provider();
    expect(second).not.toBe(first);
    expect(second.config.invites.size).toBe(0);
  });
});

describe('sessão assinada', () => {
  const secret = newSecret();
  const codec = createSessionCodec(secret);
  const NOW = 1_800_000_000;

  it('ida e volta; recusa expirada, futura demais, vida longa demais e formato inválido', () => {
    const ok = codec.sign({ id: 'p01', fp: 'fp', iat: NOW, exp: NOW + 3600 });
    expect(codec.verify(ok, NOW + 10)).toMatchObject({ id: 'p01', fp: 'fp', exp: NOW + 3600 });
    expect(codec.verify(ok, NOW + 3600)).toBeNull(); // no instante do vencimento já não vale
    expect(codec.verify(codec.sign({ id: 'p01', fp: 'fp', iat: NOW + 600, exp: NOW + 4000 }), NOW)).toBeNull(); // emitida "no futuro"
    expect(codec.verify(codec.sign({ id: 'p01', fp: 'fp', iat: NOW, exp: NOW + 8 * 24 * 3600 }), NOW + 1)).toBeNull(); // > 7 dias
    expect(codec.verify(codec.sign({ id: 'P 1', fp: 'fp', iat: NOW, exp: NOW + 60 }), NOW + 1)).toBeNull();
    for (const bad of [undefined, null, 42, '', 'v1', 'v2.a.b', 'x'.repeat(700)]) expect(codec.verify(bad, NOW)).toBeNull();
  });

  it('dois cookies do mesmo convite têm nonces diferentes e um segredo diferente não valida', () => {
    const a = codec.sign({ id: 'p01', fp: 'fp', iat: NOW, exp: NOW + 600 });
    const b = codec.sign({ id: 'p01', fp: 'fp', iat: NOW, exp: NOW + 600 });
    expect(codec.verify(a, NOW + 1).nonce).not.toBe(codec.verify(b, NOW + 1).nonce);
    expect(createSessionCodec(newSecret()).verify(a, NOW + 1)).toBeNull();
  });

  it('cookies: nome, leitura e atributos', () => {
    expect(cookieName(true)).toBe('__Host-pm_beta');
    expect(cookieName(false)).toBe('pm_beta');
    expect(readCookie('a=1; __Host-pm_beta=xyz; b=2', '__Host-pm_beta')).toBe('xyz');
    expect(readCookie('a=1', 'x')).toBeNull();
    expect(readCookie(undefined, 'x')).toBeNull();
    const set = buildSessionCookie({ name: 'n', value: 'v', maxAgeSec: 60, nowMs: 0, secure: true });
    expect(set).toBe('n=v; Max-Age=60; Expires=Thu, 01 Jan 1970 00:01:00 GMT; Path=/; HttpOnly; SameSite=Lax; Secure');
    expect(buildClearCookie({ name: 'n', secure: false })).toBe('n=; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Path=/; HttpOnly; SameSite=Lax');
  });

  it('lista de logout é limitada em tamanho e esquece o que já venceu', () => {
    const list = createRevocationList({ max: 3 });
    list.add('a', 100, 0);
    list.add('b', 100, 0);
    list.add('c', 100, 0);
    list.add('d', 100, 0);
    expect(list.size).toBe(3);
    expect(list.has('a')).toBe(false); // o mais antigo saiu
    expect(list.has('d')).toBe(true);
    list.add('e', 500, 200); // tudo que venceu até t=200 é esquecido
    expect(list.has('d')).toBe(false);
    expect(list.has('e')).toBe(true);
  });
});

describe('limitador de tentativas (balde de fichas por origem + global; sem estado por convite)', () => {
  const LIM = { originPerMinute: 6, originBurst: 3, globalPerMinute: 60, globalBurst: 30 };

  it('rajada por origem e depois uma ficha a cada 10 s; insistir não piora nada (sem escalonamento nem bloqueio)', () => {
    const limiter = createLoginLimiter();
    const ip = '203.0.113.7';
    expect([0, 1, 2].map((t) => limiter.admit(ip, LIM, t).allowed)).toEqual([true, true, true]);
    const blocked = limiter.admit(ip, LIM, 3);
    expect(blocked).toMatchObject({ allowed: false, layer: 'origem', retryAfterSec: 10 });
    for (let t = 1000; t < 9000; t += 1000) expect(limiter.admit(ip, LIM, t).allowed).toBe(false);
    expect(limiter.admit(ip, LIM, 10_100).allowed).toBe(true); // o tempo devolve a ficha
    expect(limiter.admit('198.51.100.9', LIM, 3).allowed).toBe(true); // outra origem nunca é afetada
  });

  it('origem em excesso não gasta ficha global; o balde global recarrega continuamente', () => {
    const limiter = createLoginLimiter();
    const lim = { ...LIM, originBurst: 100, originPerMinute: 600, globalBurst: 2, globalPerMinute: 60 };
    expect(limiter.admit('192.0.2.1', lim, 0).allowed).toBe(true);
    expect(limiter.admit('192.0.2.2', lim, 1).allowed).toBe(true);
    expect(limiter.admit('192.0.2.3', lim, 2)).toMatchObject({ allowed: false, layer: 'global' });
    expect(limiter.admit('192.0.2.3', lim, 1_100).allowed).toBe(true); // 60/min = uma ficha por segundo
  });

  it('chaves são HMAC com sal por processo (nunca o endereço) e a origem ignora X-Forwarded-For sem proxy confiável', () => {
    const a = createLoginLimiter();
    const b = createLoginLimiter();
    expect(a.originKey('203.0.113.7')).toMatch(/^[0-9a-f]{16}$/);
    expect(a.originKey('203.0.113.7')).not.toContain('203');
    expect(a.originKey('203.0.113.7')).not.toBe(b.originKey('203.0.113.7')); // sal por processo: nada se correlaciona entre reinícios
    const req = (xff, remote = '::ffff:10.1.2.3') => ({ headers: xff ? { 'x-forwarded-for': xff } : {}, socket: { remoteAddress: remote } });
    const trust = (hops, ranges = ['10.1.2.3']) => ({ hops, isTrusted: (ip) => ranges.includes(ip) });
    expect(clientAddress(req('1.1.1.1, 2.2.2.2'), null)).toBe('10.1.2.3');
    expect(clientAddress(req('1.1.1.1, 2.2.2.2'), trust(1))).toBe('2.2.2.2'); // o que o último proxy confiável acrescentou
    expect(clientAddress(req('1.1.1.1, 2.2.2.2'), trust(2))).toBe('1.1.1.1');
    expect(clientAddress(req('1.1.1.1'), trust(3))).toBe('10.1.2.3'); // cabeçalho curto demais: não confia
    expect(clientAddress(req('1.1.1.1, 2.2.2.2'), trust(1, ['192.0.2.9']))).toBe('10.1.2.3'); // par TCP que não é proxy confiável: ignora
    expect(clientAddress(req('lixo'), trust(1))).toBe('10.1.2.3'); // valor que não é IP: ignora
    expect(clientAddress(req(undefined), trust(1))).toBe('10.1.2.3');
    expect(clientAddress(req('1.1.1.1', null), trust(1))).toBeNull(); // sem endereço de origem: nada a confiar
  });

  it('IPv6 é agrupado no prefixo /64 e IPv4-mapeado vira IPv4', () => {
    expect(normalizeOrigin('2001:db8:1:2:aaaa:bbbb:cccc:dddd')).toBe(normalizeOrigin('2001:db8:1:2::1'));
    expect(normalizeOrigin('2001:db8:1:2::1')).not.toBe(normalizeOrigin('2001:db8:1:3::1'));
    expect(normalizeOrigin('::ffff:192.0.2.1')).toBe('192.0.2.1');
    expect(normalizeOrigin('[2001:db8::1]')).toBe('2001:0db8:0000:0000::/64');
    for (const bad of [undefined, null, '', 'lixo', '999.1.1.1']) expect(normalizeOrigin(bad)).toBeNull();
  });

  it('fila de verificação: 2 simultâneas, fila limitada e devolução de vaga', async () => {
    const q = createVerifyQueue({ concurrency: 2, maxQueue: 1, maxWaitMs: 50 });
    expect(await q.acquire()).toBe(true);
    expect(await q.acquire()).toBe(true);
    const waiting = q.acquire(); // fila: 1
    expect(q.queued).toBe(1);
    expect(await q.acquire()).toBe(false); // fila cheia
    q.release();
    expect(await waiting).toBe(true); // a vaga devolvida vai para quem esperava
    expect(q.active).toBe(2);
    const late = q.acquire();
    expect(await late).toBe(false); // espera máxima estourada
    expect(q.queued).toBe(0);
  });
});

describe('páginas e utilidades do portão', () => {
  it('a página escapa HTML do "next" e da mensagem', () => {
    const page = loginPage({ next: '/x"><script>alert(1)</script>', message: '<b>oi</b>' });
    expect(page).not.toMatch(/<script>alert/);
    expect(page).not.toMatch(/<b>oi<\/b>/);
    expect(escapeHtml(`<>&"'`)).toBe('&lt;&gt;&amp;&quot;&#39;');
    expect(page).not.toMatch(/https?:\/\//); // nenhum recurso externo
  });

  it('safeNext e isSameOrigin', () => {
    expect(safeNext('/planejador?a=1')).toBe('/planejador?a=1');
    for (const bad of [undefined, null, '', '//x', 'http://x', '/acesso', '/acesso/entrar', '/healthz', 'a/b', '/a\\b', `/${'a'.repeat(300)}`]) expect(safeNext(bad)).toBe('/');
    const r = (headers) => ({ headers });
    expect(isSameOrigin(r({ origin: 'http://h:1', host: 'h:1' }))).toBe(true);
    expect(isSameOrigin(r({ origin: 'http://outro:1', host: 'h:1' }))).toBe(false);
    expect(isSameOrigin(r({ origin: 'null', host: 'h:1' }))).toBe(false); // "null" sozinho não prova nada
    expect(isSameOrigin(r({ origin: 'null', host: 'h:1', 'sec-fetch-site': 'cross-site' }))).toBe(false);
    expect(isSameOrigin(r({ origin: 'null', host: 'h:1', 'sec-fetch-site': 'same-origin' }))).toBe(true); // o navegador confirma mesma origem
    expect(isSameOrigin(r({ origin: 'http://outro:1', host: 'h:1', 'sec-fetch-site': 'same-origin' }))).toBe(false); // Origin errado vence
    expect(isSameOrigin(r({ origin: 'http://h:1', host: 'h:1', 'sec-fetch-site': 'cross-site' }))).toBe(false);
    expect(isSameOrigin(r({ origin: 'lixo', host: 'h:1' }))).toBe(false);
    expect(isSameOrigin(r({ host: 'h:1' }))).toBe(true);
    expect(isSameOrigin(r({ host: 'h:1', 'sec-fetch-site': 'cross-site' }))).toBe(false);
    expect(isSameOrigin(r({ host: 'h:1', 'sec-fetch-site': 'same-site' }))).toBe(false);
    expect(isSameOrigin(r({ host: 'h:1', 'sec-fetch-site': 'same-origin' }))).toBe(true);
  });
});

describe('ferramenta scripts/beta-access.mjs (sem gravar nada, sem rede)', () => {
  const capture = () => {
    const lines = [];
    const errs = [];
    return { lines, errs, io: { out: (s) => lines.push(s), err: (s) => errs.push(s) } };
  };

  it('secret gera um segredo que a configuração aceita', async () => {
    const c = capture();
    expect(await run(['secret'], { ...c.io })).toBe(0);
    expect(c.lines[0].length).toBeGreaterThanOrEqual(64);
    expect(parseAccessEnv({ BETA_ACCESS_SECRET: c.lines[0], BETA_ACCESS_INVITES: '[]' }).ok).toBe(true);
  });

  it('invite imprime a credencial uma vez e a lista completa nova, que valida; --expires com fuso é aceito e validado', async () => {
    const c = capture();
    expect(await run(['invite', 'p05', '--expires', '2027-01-31T23:59:59-03:00'], { ...c.io })).toBe(0);
    const credential = c.lines.find((l) => /^p05\./.test(l));
    const list = JSON.parse(c.lines.find((l) => l.startsWith('[')));
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: 'p05', expires: '2027-02-01T02:59:59Z' });
    expect(JSON.stringify(list)).not.toContain(credential.split('.')[1]);
    const state = parseAccessEnv({ BETA_ACCESS_SECRET: newSecret(), BETA_ACCESS_INVITES: JSON.stringify(list) });
    expect(await verifyCredential(state.config.invites.get('p05'), credential)).toBe(true);
    const bad = capture();
    expect(await run(['invite', 'P 5'], { ...bad.io })).toBe(1);
    expect(await run(['invite', 'p05', '--expires', 'amanhã'], { ...bad.io })).toBe(1);
  });

  it('revoke remove só o convite pedido; check resume sem mostrar segredos', async () => {
    const [a, b] = [await createInvite({ id: 'p01' }), await createInvite({ id: 'p02' })];
    const env = { BETA_ACCESS_SECRET: newSecret(), BETA_ACCESS_INVITES: JSON.stringify([a.entry, b.entry]) };
    const c = capture();
    expect(await run(['revoke', 'p01'], { env, ...c.io })).toBe(0);
    expect(JSON.parse(c.lines.find((l) => l.startsWith('['))).map((i) => i.id)).toEqual(['p02']);
    const none = capture();
    expect(await run(['revoke', 'p99'], { env, ...none.io })).toBe(1);
    const chk = capture();
    expect(await run(['check'], { env, ...chk.io })).toBe(0);
    const text = chk.lines.join('\n');
    expect(text).toMatch(/2 convite\(s\) ativo\(s\)/);
    expect(text).not.toContain(env.BETA_ACCESS_SECRET);
    expect(text).not.toContain(a.entry.hash);
    const broken = capture();
    expect(await run(['check'], { env: {}, ...broken.io })).toBe(1);
    expect(broken.errs.join()).toMatch(/INVÁLIDA/);
    const usage = capture();
    expect(await run(['nada'], { ...usage.io })).toBe(1);
    expect(usage.errs.join()).toMatch(/Uso:/);
  });
});
