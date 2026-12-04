// Missão 3F, frente C: integração (chat -> ferramentas -> governador; busca de hospedagem -> disjuntor). Sem rede: fetch falso.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchOsmCampings } from '../../lodging/osmCamping.js';
import { createToolbox } from '../../roteiro/tools.js';
import { createStaySearch } from '../../stays/search.js';
import { createBreaker } from '../../stays/cache.js';
import { createHostGovernor, GovernorRejection } from '../governor.js';
import { governorFor, resetGovernors, allGovernorStats } from '../governors.js';

const T0 = Date.UTC(2026, 11, 2, 12, 0, 0);
const CONTACT = 'beta@exemplo.org';
const env = { OVERPASS_CONTACT: CONTACT, OVERPASS_URL: 'https://overpass.exemplo.org/api/interpreter' };
const okJson = { elements: [{ type: 'node', id: 1, lat: -23, lon: -45, tags: { tourism: 'camp_site', name: 'Camping A' } }] };
const resp = (status, body = okJson) => ({ ok: status < 400, status, headers: new Headers(), json: async () => body });
beforeEach(() => { vi.useFakeTimers({ now: T0 }); resetGovernors(); });
afterEach(() => vi.useRealTimers());

describe('todas as chamadas do chat ao Overpass passam pelo MESMO governador', () => {
  it('search_campings e search_lodging chamam governor.run com client e signal', async () => {
    const run = vi.fn(async (fn, opts) => fn(opts.signal));
    const spy = { run, contact: CONTACT };
    const fetchImpl = vi.fn(async () => resp(200));
    const client = { invite: 'p01', origin: '1.1.1.1' };
    const signal = new AbortController().signal;
    const tb = createToolbox({ env, fetchImpl, client, signal, governor: spy });
    await tb.run('search_campings', { place: 'Paraty' });
    await tb.run('search_lodging', { place: 'Paraty', category: 'hostel' });
    await tb.run('search_lodging', { place: 'Paraty', category: 'hotel' });
    expect(run).toHaveBeenCalledTimes(3);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    for (const [, opts] of run.mock.calls) expect(opts).toMatchObject({ client, signal });
  });
  it('sem governador injetado usa o do processo: nunca duas simultâneas, mesmo entre convites diferentes', async () => {
    let running = 0; let peak = 0;
    const fetchImpl = vi.fn(async () => { running += 1; peak = Math.max(peak, running); await new Promise((r) => setTimeout(r, 300)); running -= 1; return resp(200); });
    const mk = (id) => createToolbox({ env, fetchImpl, client: { invite: id } });
    const all = ['a', 'b', 'c'].map((id) => mk(id).run('search_campings', { place: 'Paraty' }));
    await vi.advanceTimersByTimeAsync(20_000);
    await Promise.all(all);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(peak).toBe(1);
    expect(allGovernorStats()).toHaveLength(1); // um só governador para o host
  });
  it('o mesmo convite não faz duas buscas simultâneas pelo chat: a segunda recebe aviso amigável', async () => {
    const fetchImpl = vi.fn(async () => { await new Promise((r) => setTimeout(r, 500)); return resp(200); });
    const tb = createToolbox({ env, fetchImpl, client: { invite: 'p01' } });
    const a = tb.run('search_campings', { place: 'Paraty' });
    const b = tb.run('search_campings', { place: 'Ubatuba' });
    await vi.advanceTimersByTimeAsync(10_000);
    const [ra, rb] = await Promise.all([a, b]);
    expect(ra.results.length).toBeGreaterThan(0);
    expect(rb.results).toEqual([]);
    expect(rb.note).toMatch(/já há uma consulta sua em andamento/);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
  it('sem contato configurado nenhuma chamada sai', async () => {
    const fetchImpl = vi.fn();
    const tb = createToolbox({ env: { OVERPASS_URL: env.OVERPASS_URL }, fetchImpl, client: { invite: 'p01' } });
    const r = await tb.run('search_campings', { place: 'Paraty' });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(r.results).toEqual([]);
  });
  it('o User-Agent leva o contato; o corpo tem a consulta', async () => {
    const fetchImpl = vi.fn(async () => resp(200));
    const p = createToolbox({ env, fetchImpl, client: { invite: 'p01' } }).run('search_campings', { place: 'Paraty' });
    await vi.advanceTimersByTimeAsync(1000);
    await p;
    const [, init] = fetchImpl.mock.calls[0];
    expect(init.headers['user-agent']).toContain(CONTACT);
    expect(init.headers['user-agent']).toMatch(/^PobreMochileiro\//);
  });
  it('fetch pendurado: estoura o tempo do pedido (sinal), vira erro tratado e libera o governador', async () => {
    vi.useRealTimers(); // AbortSignal.timeout usa o relógio real
    const hung = vi.fn((_, init) => new Promise((_res, rej) => init.signal.addEventListener('abort', () => rej(Object.assign(new Error('timeout'), { name: 'TimeoutError' })))));
    const governor = createHostGovernor({ host: 'h', intervalMs: 1, contact: CONTACT });
    const r = await fetchOsmCampings('Paraty', { fetchImpl: hung, governor, client: { invite: 'p01' }, contact: CONTACT, requestTimeoutMs: 40 });
    expect(r.status).not.toBe('ok');
    expect(typeof r.message).toBe('string');
    expect(governor.stats()).toMatchObject({ queued: 0 });
    const fine = await fetchOsmCampings('Paraty', { fetchImpl: async () => resp(200), governor, client: { invite: 'p01' }, contact: CONTACT });
    expect(fine.status).toBe('ok'); // a vaga do convite foi liberada
  });
  it('cliente desconectou (signal abortado) com a busca na fila: nada é buscado', async () => {
    const fetchImpl = vi.fn(async () => { await new Promise((r) => setTimeout(r, 500)); return resp(200); });
    const first = createToolbox({ env, fetchImpl, client: { invite: 'p01' } }).run('search_campings', { place: 'Paraty' });
    await vi.advanceTimersByTimeAsync(0);
    const ac = new AbortController();
    const second = createToolbox({ env, fetchImpl, client: { invite: 'p02' }, signal: ac.signal }).run('search_campings', { place: 'Ubatuba' });
    await vi.advanceTimersByTimeAsync(0);
    ac.abort();
    await vi.advanceTimersByTimeAsync(10_000);
    await Promise.all([first, second]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});

describe('busca de hospedagem: o disjuntor da busca só conta falha real da fonte', () => {
  const dest = { lat: -23, lon: -45, radiusM: 5000, label: 'X', name: 'X', countryCode: 'BR' };
  const resolver = { resolve: async () => ({ status: 'ok', destination: dest }) };
  function build(searchFn) {
    const breaker = createBreaker({ threshold: 3, cooldownMs: 600_000 });
    const source = {
      describe: () => ({ id: 'osm', name: 'OpenStreetMap', license: 'ODbL', attribution: 'OSM' }),
      supports: () => ({ ok: true }),
      search: searchFn,
    };
    return { breaker, svc: createStaySearch({ resolver, sources: [source], breaker, now: () => new Date(Date.now()) }) };
  }
  const q = (svc, extra = {}) => svc.search({ lat: '-23', lon: '-45', name: 'X', label: 'X', categories: 'camping', ...extra });
  const osm = (r) => r.groups?.flatMap((g) => g.sources ?? [])?.find?.((s) => s.id === 'osm') ?? r.sources?.find?.((s) => s.id === 'osm');

  it('rejeições do governador (fila cheia, convite ocupado, orçamento) e cancelamentos NÃO abrem o disjuntor', async () => {
    const { svc, breaker } = build(async () => { throw new GovernorRejection('queue_full'); });
    for (let i = 0; i < 6; i += 1) await q(svc, { client: { invite: `p${i}` } });
    expect(breaker.snapshot('osm')).toBe('closed');
    const ac = new AbortController(); ac.abort();
    const { svc: s2, breaker: b2 } = build(async () => { throw Object.assign(new Error('abort'), { name: 'AbortError' }); });
    for (let i = 0; i < 6; i += 1) await q(s2, { signal: ac.signal, categories: `camping,hostel`.split(',')[i % 2] });
    expect(b2.snapshot('osm')).toBe('closed');
  });
  it('três falhas 503 reais abrem; depois do resfriamento a prova fecha de volta (meia-abertura)', async () => {
    let fail = true;
    const { svc, breaker } = build(async () => { if (fail) throw Object.assign(new Error('503'), { status: 503 }); return { records: [], collectedAt: new Date().toISOString() }; });
    for (let i = 0; i < 3; i += 1) await q(svc, { lat: String(-23 - i / 100) });
    expect(breaker.snapshot('osm')).toBe('open');
    const r = await q(svc, { lat: '-30' });
    expect(JSON.stringify(r)).toMatch(/pausa/);
    fail = false;
    await vi.advanceTimersByTimeAsync(600_001);
    await q(svc, { lat: '-31' });
    expect(breaker.snapshot('osm')).toBe('closed');
  });
});
