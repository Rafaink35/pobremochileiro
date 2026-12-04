// Missão 3F, frente B: limite de taxa por convite / origem confiável / rota. Sem rede externa.
import { afterEach, describe, expect, it, vi } from 'vitest';
import http from 'node:http';
import { mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createAppServer } from '../../../../server.mjs';
import { createConfigProvider } from '../config.js';
import { createAccessGate } from '../gate.js';
import { createInvite } from '../invites.js';
import { createRouteLimiter, resolveClient, ROUTE_LIMITS, SEM_ORIGEM } from '../routeLimiter.js';
import staysHandler from '../../../../netlify/functions/stays.mjs';
import attractionsHandler from '../../../../netlify/functions/attractions.mjs';
import { HIGH_LIMITS, call, login, newSecret } from './helpers.js';

const T = Date.UTC(2026, 11, 2, 12, 0, 0);
const inv = (id) => ({ invite: id, origin: '203.0.113.9', originReliable: false });
const drain = (lim, route, who, n, at = T) => Array.from({ length: n }, () => lim.admit(route, who, { now: at }));

describe('RouteLimiter: camada primária por convite', () => {
  it('20 por rajada, o 21º é recusado (limite funcional preservado) com Retry-After', () => {
    const lim = createRouteLimiter();
    const r = drain(lim, 'stays', inv('p01'), 21);
    expect(r.slice(0, 20).every((x) => x.allowed)).toBe(true);
    expect(r[20]).toMatchObject({ allowed: false, layer: 'primaria' });
    expect(r[20].retryAfterSec).toBeGreaterThanOrEqual(1);
    expect(ROUTE_LIMITS.stays.primary).toMatchObject({ perMinute: 20, burst: 20 });
  });
  it('recarrega com o tempo; recusa não consome ficha', () => {
    const lim = createRouteLimiter();
    drain(lim, 'stays', inv('p01'), 30);
    expect(lim.admit('stays', inv('p01'), { now: T + 1000 }).allowed).toBe(false);
    expect(lim.admit('stays', inv('p01'), { now: T + 3100 }).allowed).toBe(true); // 20/min = 1 a cada 3 s
    expect(lim.admit('stays', inv('p01'), { now: T + 3200 }).allowed).toBe(false);
  });
  it('isolamento: um convite esgotado não afeta outro; cada rota tem seu balde', () => {
    const lim = createRouteLimiter();
    drain(lim, 'stays', inv('p01'), 25);
    expect(lim.admit('stays', inv('p01'), { now: T }).allowed).toBe(false);
    expect(lim.admit('stays', inv('p02'), { now: T }).allowed).toBe(true);
    expect(lim.admit('attractions', inv('p01'), { now: T }).allowed).toBe(true);
  });
  it('mudar o endereço de origem NÃO dá balde novo ao mesmo convite (forja de IP inútil)', () => {
    const lim = createRouteLimiter();
    const res = Array.from({ length: 30 }, (_, i) => lim.admit('stays', { invite: 'p01', origin: `198.51.100.${i}`, originReliable: false }, { now: T }));
    expect(res.filter((x) => x.allowed)).toHaveLength(20);
  });
});

describe('RouteLimiter: secundária (origem confiável) e global', () => {
  it('só vale com origem confiável: muitos convites da mesma origem confiável são contidos', () => {
    const lim = createRouteLimiter();
    const res = Array.from({ length: 40 }, (_, i) => lim.admit('stays', { invite: `p${i}`, origin: '203.0.113.7', originReliable: true }, { now: T }));
    expect(res.filter((x) => x.allowed)).toHaveLength(ROUTE_LIMITS.stays.secondary.burst);
    expect(res.find((x) => !x.allowed)).toMatchObject({ layer: 'secundaria' });
  });
  it('sem origem confiável a secundária fica desligada (não pune todos pelo endereço do proxy da hospedagem)', () => {
    const lim = createRouteLimiter();
    const res = Array.from({ length: 40 }, (_, i) => lim.admit('stays', { invite: `p${i}`, origin: '10.0.0.1', originReliable: false }, { now: T }));
    expect(res.filter((x) => x.allowed)).toHaveLength(40);
  });
  it('teto global da rota: muitos convites distintos esbarram no limite do conjunto', () => {
    const lim = createRouteLimiter();
    const res = Array.from({ length: 100 }, (_, i) => lim.admit('stays', inv(`p${i}`), { now: T }));
    expect(res.filter((x) => x.allowed)).toHaveLength(ROUTE_LIMITS.stays.global.burst);
    expect(res.find((x) => !x.allowed)).toMatchObject({ layer: 'global' });
    expect(lim.admit('attractions', inv('pz'), { now: T }).allowed).toBe(true); // outra rota intacta
  });
  it('recusa por uma camada não consome as outras', () => {
    const lim = createRouteLimiter();
    drain(lim, 'stays', inv('p01'), 20);
    const before = drain(lim, 'stays', inv('p01'), 50).filter((x) => x.allowed).length;
    expect(before).toBe(0);
    // 20 fichas globais usadas; as 40 restantes continuam disponíveis para outros
    const others = Array.from({ length: 60 }, (_, i) => lim.admit('stays', inv(`q${i}`), { now: T })).filter((x) => x.allowed).length;
    expect(others).toBe(ROUTE_LIMITS.stays.global.burst - 20);
  });
});

describe('RouteLimiter: fail-closed e memória', () => {
  it('sem identificação alguma: um balde compartilhado "_sem_origem" (previsível)', () => {
    const lim = createRouteLimiter();
    const r = Array.from({ length: 30 }, () => lim.admit('stays', resolveClient({}), { now: T }));
    expect(r.filter((x) => x.allowed)).toHaveLength(20);
    expect(SEM_ORIGEM).toBe('_sem_origem');
    expect(lim.sizes().primary).toBe(1);
  });
  it('rota desconhecida é recusada (config)', () => {
    expect(createRouteLimiter().admit('outra', inv('p01'), { now: T })).toMatchObject({ allowed: false, layer: 'config' });
  });
  it('chaves limitadas (LRU): milhares de convites/origens distintos não crescem sem limite', () => {
    const lim = createRouteLimiter({ maxKeys: 50 });
    for (let i = 0; i < 5000; i += 1) lim.admit('stays', { invite: `x${i}`, origin: `10.${i % 250}.${i % 7}.1`, originReliable: true }, { now: T + i });
    expect(lim.sizes().primary).toBeLessThanOrEqual(50);
    expect(lim.sizes().secondary).toBeLessThanOrEqual(50);
  });
  it('varredura remove baldes já recuperados; HMAC: nada de id/IP nas estruturas', () => {
    const lim = createRouteLimiter();
    for (let i = 0; i < 100; i += 1) lim.admit('stays', inv(`s${i}`), { now: T });
    expect(lim.sizes().primary).toBe(100);
    lim.admit('stays', inv('novo'), { now: T + 10 * 60_000 }); // 10 min depois: todos cheios de novo
    expect(lim.sizes().primary).toBeLessThanOrEqual(2);
    expect(JSON.stringify(lim)).not.toContain('s1');
  });
});

describe('resolveClient e forja de X-Forwarded-For nos handlers', () => {
  it('nunca lê cabeçalhos; usa client do servidor, depois ip da plataforma, depois balde único', () => {
    expect(resolveClient({ client: { invite: 'p01', origin: '1.1.1.1' } })).toMatchObject({ invite: 'p01' });
    expect(resolveClient({ ip: '203.0.113.5' })).toMatchObject({ origin: '203.0.113.5', originReliable: false });
    expect(resolveClient({})).toEqual({ invite: null, origin: null, originReliable: false });
  });
  const service = () => ({ search: vi.fn(async () => ({ status: 'ok', groups: [] })) });
  for (const [name, handler, route] of [['stays', staysHandler, 'stays'], ['attractions', attractionsHandler, 'attractions']]) {
    it(`${name}: rodar x-forwarded-for a cada chamada não burla o limite (mesmo convite)`, async () => {
      const svc = service();
      const codes = [];
      for (let i = 0; i < 30; i += 1) {
        const req = new Request(`http://x/api/${route}?q=Paraty`, { headers: { 'x-forwarded-for': `198.51.100.${i}, 10.0.0.1`, 'x-real-ip': `192.0.2.${i}` } });
        codes.push((await handler(req, { service: svc, now: () => T, client: { invite: 'p01', origin: '10.0.0.1', originReliable: false } })).status);
      }
      expect(codes.filter((c) => c === 200)).toHaveLength(20);
      expect(codes.filter((c) => c === 429)).toHaveLength(10);
    });
  }
  it('sem client do servidor, XFF forjado não separa baldes: todos caem em "_sem_origem"', async () => {
    const svc = service();
    const codes = [];
    for (let i = 0; i < 25; i += 1) {
      const req = new Request('http://x/api/stays?q=Paraty', { headers: { 'x-forwarded-for': `198.51.100.${i}` } });
      codes.push((await staysHandler(req, { service: svc, now: () => T + 5 * 3_600_000 })).status);
    }
    expect(codes.filter((c) => c === 429).length).toBeGreaterThanOrEqual(5);
  });
  it('429 traz Retry-After e JSON; client/signal chegam ao serviço', async () => {
    const svc = service();
    const ac = new AbortController();
    const who = { invite: 'p77', origin: '10.9.9.9', originReliable: false };
    await staysHandler(new Request('http://x/api/stays?q=Rio'), { service: svc, now: () => T + 9 * 3_600_000, client: who, signal: ac.signal });
    expect(svc.search.mock.calls[0][0]).toMatchObject({ client: who, signal: ac.signal });
    for (let i = 0; i < 25; i += 1) await staysHandler(new Request('http://x/api/stays?q=Rio'), { service: svc, now: () => T + 9 * 3_600_000, client: who });
    const res = await staysHandler(new Request('http://x/api/stays?q=Rio'), { service: svc, now: () => T + 9 * 3_600_000, client: who });
    expect(res.status).toBe(429);
    expect(Number(res.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);
  });
});

describe('ponta a ponta: servidor real + portão BK-03 + handler de stays', () => {
  let app;
  let uid = 0;
  afterEach(async () => { await app?.close(); app = null; });

  async function start(patch = {}) {
    const secret = newSecret();
    // o limitador do handler vive no módulo: cada teste usa convites novos para não herdar fichas gastas
    uid += 1;
    const a = await createInvite({ id: `pa${uid}` });
    const b = await createInvite({ id: `pb${uid}` });
    const env = { BETA_ACCESS_SECRET: secret, BETA_ACCESS_INVITES: JSON.stringify([a.entry, b.entry]), BETA_SESSION_TTL_HOURS: '2', ...HIGH_LIMITS, ...patch };
    const dist = await mkdtemp(path.join(os.tmpdir(), 'pm-3f-'));
    await writeFile(path.join(dist, 'index.html'), '<!doctype html><title>x</title>');
    const seen = [];
    const seenHeaders = [];
    const svc = { search: vi.fn(async (args) => { seen.push(args); return { status: 'ok', groups: [] }; }) };
    const access = createAccessGate(createConfigProvider(env), { now: () => Date.now(), log: () => {} });
    const server = createAppServer({
      distDir: dist, routes: { '/api/stays': 'stays' }, access,
      loadHandler: async () => (request, ctx) => { seenHeaders.push(Object.fromEntries(request.headers)); return staysHandler(request, { ...ctx, service: svc, now: () => Date.now() }); },
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    app = { base: `http://127.0.0.1:${server.address().port}`, secret, credA: a.credential, credB: b.credential, svc, seen, seenHeaders, close: () => new Promise((r) => server.close(r)), server };
    return app;
  }

  it('mesmo convite com XFF rotativo: 20 passam e o resto é 429; outro convite segue livre', async () => {
    const s = await start();
    const { cookie } = await login(s, s.credA);
    expect(cookie).toBeTruthy();
    const codes = [];
    for (let i = 0; i < 26; i += 1) codes.push((await call(s.base, '/api/stays?q=Paraty', { headers: { cookie, 'x-forwarded-for': `198.51.100.${i}` } })).status);
    expect(codes.filter((c) => c === 200)).toHaveLength(20);
    expect(codes.filter((c) => c === 429)).toHaveLength(6);
    const other = await login(s, s.credB);
    expect((await call(s.base, '/api/stays?q=Paraty', { headers: { cookie: other.cookie } })).status).toBe(200);
  });
  it('o serviço recebe o convite validado e NUNCA os cabeçalhos de IP do cliente', async () => {
    const s = await start();
    const { cookie } = await login(s, s.credA);
    await call(s.base, '/api/stays?q=Paraty', { headers: { cookie, 'x-forwarded-for': '9.9.9.9', 'x-real-ip': '8.8.8.8', 'cf-connecting-ip': '7.7.7.7' } });
    const args = s.seen.at(-1);
    expect(args.client).toMatchObject({ invite: `pa${uid}`, originReliable: false });
    expect(args.client.origin).not.toMatch(/9\.9\.9\.9|8\.8\.8\.8|7\.7\.7\.7/);
    expect(args.signal).toBeInstanceOf(AbortSignal);
    // o handler real recebe a requisição SEM nenhum cabeçalho de IP do cliente (não há como ler o x-forwarded-for forjado)
    const h = s.seenHeaders.at(-1);
    for (const name of ['x-forwarded-for', 'x-real-ip', 'cf-connecting-ip']) expect(h[name], name).toBeUndefined();
    expect(h.cookie).toBeTruthy(); // e os demais cabeçalhos continuam passando
  });
  it('com proxy confiável configurado a origem vira confiável e vem do XFF pela direita', async () => {
    const s = await start({ BETA_TRUST_PROXY_HOPS: '1', BETA_TRUSTED_PROXIES: '127.0.0.1/32' });
    const { cookie } = await login(s, s.credA, { 'x-forwarded-for': '203.0.113.50' });
    await call(s.base, '/api/stays?q=Paraty', { headers: { cookie, 'x-forwarded-for': '1.2.3.4, 203.0.113.50' } });
    expect(s.seen.at(-1).client).toMatchObject({ invite: `pa${uid}`, originReliable: true });
    expect(s.seen.at(-1).client.origin).toContain('203.0.113.50');
  });
  it('cliente que desconecta aborta o sinal entregue ao serviço', async () => {
    const s = await start();
    const { cookie } = await login(s, s.credA);
    let signal; let started;
    const startedP = new Promise((r) => { started = r; });
    s.svc.search.mockImplementationOnce((args) => new Promise((resolve) => { signal = args.signal; started(); args.signal.addEventListener('abort', () => resolve({ status: 'ok', groups: [] })); }));
    const url = new URL('/api/stays?q=Lento', s.base);
    const req = http.request({ host: url.hostname, port: url.port, path: url.pathname + url.search, agent: false, headers: { cookie } });
    req.on('error', () => {});
    req.end();
    await startedP;
    expect(signal.aborted).toBe(false);
    req.destroy();
    await vi.waitFor(() => expect(signal.aborted).toBe(true), { timeout: 3000 });
  });
});
