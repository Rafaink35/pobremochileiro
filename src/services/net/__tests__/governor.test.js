// Missão 3F, frente C: governador por host. Relógio e timers SIMULADOS, nenhuma rede.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHostGovernor, GovernorRejection, clientKey, isSourceFailure } from '../governor.js';
import { validateContact } from '../contact.js';
import { createBreaker } from '../../stays/cache.js';
import { GOVERNOR_DEFAULTS, governorFor, parseBudget, allGovernorStats, resetGovernors } from '../governors.js';

const T0 = Date.UTC(2026, 11, 2, 12, 0, 0);
beforeEach(() => { vi.useFakeTimers({ now: T0 }); resetGovernors(); });
afterEach(() => vi.useRealTimers());

const CONTACT = 'beta@exemplo.org';
const make = (o = {}) => createHostGovernor({ host: 't', intervalMs: 1000, contact: CONTACT, ...o });
const ms = (n) => vi.advanceTimersByTimeAsync(n);
/** Tarefa que só termina quando `release()` é chamado; registra início e a quantidade simultânea. */
function blocker(state = { running: 0, peak: 0, started: [] }) {
  let release;
  const gate = new Promise((r) => { release = r; });
  const fn = async () => { state.running += 1; state.peak = Math.max(state.peak, state.running); state.started.push(Date.now() - T0); await gate; state.running -= 1; return 'ok'; };
  return { fn, release, state };
}
const failWith = (status, extra = {}) => () => Promise.reject(Object.assign(new Error(`HTTP ${status}`), { status, ...extra }));
const settle = async (p) => { const r = await p.then((v) => ({ v }), (e) => ({ e })); return r; };
/** Roda uma tarefa e avança o relógio o suficiente para o intervalo mínimo e a tarefa. */
async function once(g, fn, opts) { const p = settle(g.run(fn, opts)); await ms(1100); return p; }

describe('execução serial com intervalo mínimo', () => {
  it('nunca duas consultas ao mesmo tempo e respeita o intervalo entre inícios', async () => {
    const g = make();
    const s = { running: 0, peak: 0, started: [] };
    const jobs = ['a', 'b', 'c'].map((c) => { const b = blocker(s); const p = settle(g.run(b.fn, { client: `c-${c}` })); return { b, p }; });
    await ms(0);
    expect(s.running).toBe(1);
    for (const j of jobs) { j.b.release(); await ms(1000); }
    await Promise.all(jobs.map((j) => j.p));
    expect(s.peak).toBe(1);
    expect(s.started).toHaveLength(3);
    expect(s.started[1] - s.started[0]).toBeGreaterThanOrEqual(1000);
    expect(s.started[2] - s.started[1]).toBeGreaterThanOrEqual(1000);
  });
});

describe('fila máxima de três', () => {
  it('a quarta espera recusada NA HORA (queue_full), sem chamar a função e sem esperar', async () => {
    const g = make();
    const running = blocker();
    const first = settle(g.run(running.fn, { client: 'c1' }));
    await ms(0);
    const queued = ['c2', 'c3', 'c4'].map((c) => settle(g.run(async () => c, { client: c })));
    expect(g.stats().queued).toBe(3);
    const fn5 = vi.fn();
    const r5 = await settle(g.run(fn5, { client: 'c5' }));
    expect(r5.e).toBeInstanceOf(GovernorRejection);
    expect(r5.e).toMatchObject({ code: 'queue_full', status: 429 });
    expect(r5.e.retryAfterSec).toBeGreaterThan(0);
    expect(fn5).not.toHaveBeenCalled();
    expect(g.stats().queued).toBe(3);
    running.release();
    await ms(5000);
    expect((await Promise.all(queued)).map((r) => r.v)).toEqual(['c2', 'c3', 'c4']);
    expect((await first).v).toBe('ok');
  });
});

describe('uma consulta simultânea por convite', () => {
  it('a segunda consulta do mesmo convite (rodando ou na fila) é recusada; outro convite segue', async () => {
    const g = make();
    const b = blocker();
    const a1 = settle(g.run(b.fn, { client: { invite: 'p01' } }));
    await ms(0);
    const fn = vi.fn();
    const again = await settle(g.run(fn, { client: { invite: 'p01' } }));
    expect(again.e).toMatchObject({ code: 'client_busy', status: 429 });
    expect(fn).not.toHaveBeenCalled();
    const other = settle(g.run(async () => 'p02-ok', { client: { invite: 'p02' } }));
    b.release();
    await ms(2500);
    expect((await other).v).toBe('p02-ok');
    expect((await a1).v).toBe('ok');
    expect((await settle(g.run(async () => 'depois', { client: { invite: 'p01' } }).then((v) => v))).v ?? 'x').toBeDefined();
  });
  it('um convidado que tenta 20 consultas ocupa UMA vaga e não impede os outros', async () => {
    const g = make();
    const b = blocker();
    const attempts = Array.from({ length: 20 }, () => settle(g.run(b.fn, { client: { invite: 'abusivo' } })));
    await ms(0);
    const rejected = (await Promise.all(attempts.slice(1))).filter((r) => r.e?.code === 'client_busy');
    expect(rejected).toHaveLength(19);
    expect(g.stats().queued).toBe(0);
    const vizinho = settle(g.run(async () => 'ok-vizinho', { client: { invite: 'p02' } }));
    b.release();
    await ms(3000);
    expect((await vizinho).v).toBe('ok-vizinho');
  });
  it('sem identificação cai num grupo único "sem origem" (previsível)', () => {
    expect(clientKey(null)).toBe('_sem_origem');
    expect(clientKey({})).toBe('_sem_origem');
    expect(clientKey({ invite: 'p01', origin: '1.2.3.4' })).toBe('i:p01');
    expect(clientKey({ origin: '1.2.3.4' })).toBe('o:1.2.3.4');
    expect(clientKey('chave')).toBe('chave');
  });
});

describe('espera na fila e cancelamento', () => {
  it('estourou o tempo na fila: sai sem tocar a fonte, devolve o orçamento e NÃO conta falha da fonte', async () => {
    const g = make({ queueWaitMs: 500 });
    const b = blocker();
    const first = settle(g.run(b.fn, { client: 'c1' }));
    await ms(0);
    const fn = vi.fn();
    const waiting = settle(g.run(fn, { client: 'c2' }));
    expect(g.stats().budgetUsed).toBe(2);
    await ms(600);
    const r = await waiting;
    expect(r.e).toMatchObject({ code: 'queue_timeout', status: 503 });
    expect(fn).not.toHaveBeenCalled();
    expect(g.stats()).toMatchObject({ queued: 0, budgetUsed: 1, circuit: 'closed', sourceFailures: 0 });
    b.release();
    await first;
  });
  it('cliente desconectou com a consulta NA FILA: não executa, libera a vaga e o orçamento', async () => {
    const g = make();
    const b = blocker();
    const first = settle(g.run(b.fn, { client: 'c1' }));
    await ms(0);
    const ac = new AbortController();
    const fn = vi.fn();
    const queued = settle(g.run(fn, { client: { invite: 'p07' }, signal: ac.signal }));
    expect(g.stats().queued).toBe(1);
    ac.abort();
    expect((await queued).e).toMatchObject({ code: 'cancelled' });
    expect(g.stats()).toMatchObject({ queued: 0, budgetUsed: 1 });
    b.release();
    await ms(3000);
    await first;
    expect(fn).not.toHaveBeenCalled();
    expect((await once(g, async () => 'livre', { client: { invite: 'p07' } })).v).toBe('livre'); // a vaga do convite foi liberada
  });
  it('sinal já cancelado: recusa sem entrar na fila; consulta EM ANDAMENTO recebe o sinal e é abortada', async () => {
    const g = make();
    const pre = new AbortController(); pre.abort();
    expect((await settle(g.run(vi.fn(), { signal: pre.signal }))).e).toMatchObject({ code: 'cancelled' });
    const ac = new AbortController();
    let seen;
    const p = settle(g.run((sig) => new Promise((_, rej) => { seen = sig; sig.addEventListener('abort', () => rej(Object.assign(new Error('abortada'), { name: 'AbortError' }))); }), { signal: ac.signal }));
    await ms(0);
    ac.abort();
    const r = await p;
    expect(seen).toBe(ac.signal);
    expect(r.e.name).toBe('AbortError');
    expect(g.stats()).toMatchObject({ circuit: 'closed', sourceFailures: 0 }); // cancelar não é falha da fonte
  });
});

describe('orçamento diário', () => {
  it('esgotado: budget_exhausted sem chamar; volta no dia seguinte (UTC); 0 desliga', async () => {
    const g = make({ dailyBudget: 2 });
    expect((await once(g, async () => 1)).v).toBe(1);
    expect((await once(g, async () => 2)).v).toBe(2);
    const fn = vi.fn();
    const r = await settle(g.run(fn));
    expect(r.e).toMatchObject({ code: 'budget_exhausted', status: 429 });
    expect(r.e.retryAfterSec).toBeGreaterThan(0);
    expect(r.e.retryAfterSec).toBeLessThanOrEqual(86_400);
    expect(fn).not.toHaveBeenCalled();
    vi.setSystemTime(Date.UTC(2026, 11, 3, 0, 0, 5));
    expect((await once(g, async () => 3)).v).toBe(3);
    expect((await settle(make({ dailyBudget: 0 }).run(fn))).e.code).toBe('budget_exhausted');
  });
  it('configuração por variável: inteiro válido vale, o resto volta ao padrão conservador', () => {
    expect(parseBudget('25', 50)).toBe(25);
    expect(parseBudget('0', 50)).toBe(0);
    for (const bad of ['', undefined, '-1', '1.5', 'abc', '1e3', '99999999', ' ']) expect(parseBudget(bad, 50), String(bad)).toBe(50);
    expect(GOVERNOR_DEFAULTS.overpass.maxQueue).toBe(3);
    expect(GOVERNOR_DEFAULTS.overpass.perClient).toBe(1);
    expect(GOVERNOR_DEFAULTS.overpass.dailyBudget).toBeLessThanOrEqual(100);
  });
});

describe('contato obrigatório', () => {
  it('sem contato válido nada sai (contact_required) e a função nunca é chamada', async () => {
    for (const contact of [undefined, null, '', '   ', 'sem arroba', 'a@b', 'x@y.z\r\nHost: evil', 'javascript:alert(1)', 'ftp://x.y/z', 'a b@c.com', 'a'.repeat(300) + '@c.com']) {
      const fn = vi.fn();
      const r = await settle(createHostGovernor({ host: 'h', contact }).run(fn));
      expect(r.e, String(contact)).toMatchObject({ code: 'contact_required', status: 503 });
      expect(fn).not.toHaveBeenCalled();
    }
  });
  it('e-mail ou URL http(s) válidos passam; cabeçalho nunca recebe quebra de linha', () => {
    expect(validateContact('beta@exemplo.org')).toBe('beta@exemplo.org');
    expect(validateContact(' https://exemplo.org/contato ')).toBe('https://exemplo.org/contato');
    expect(validateContact('a@b.co\n')).toBe('a@b.co'); // o espaço final é aparado; nunca sobra caractere de controle
    expect(validateContact('a@b.co\nX-Evil: 1')).toBeNull();
  });
  it('o contato vem do ambiente (geocodificador usa GEOCODER_CONTACT antes de OVERPASS_CONTACT)', () => {
    const reg = new Map();
    expect(governorFor('overpass', 'https://o.example/x', { OVERPASS_CONTACT: CONTACT }, { registry: reg }).contact).toBe(CONTACT);
    expect(governorFor('geocoder', 'https://g.example/x', { OVERPASS_CONTACT: CONTACT, GEOCODER_CONTACT: 'g@exemplo.org' }, { registry: reg }).contact).toBe('g@exemplo.org');
    expect(governorFor('overpass', 'https://sem.example/x', {}, { registry: reg }).contact).toBeNull();
  });
});

describe('disjuntor: só falha da FONTE conta', () => {
  it('três falhas 5xx abrem; o pedido seguinte é circuit_open sem chamar a fonte', async () => {
    const g = make();
    for (let i = 0; i < 3; i += 1) expect((await once(g, failWith(503))).e.status).toBe(503);
    expect(g.stats()).toMatchObject({ circuit: 'open', sourceFailures: 3 });
    const fn = vi.fn();
    const r = await settle(g.run(fn));
    expect(r.e).toMatchObject({ code: 'circuit_open', status: 503 });
    expect(r.e.retryAfterSec).toBeGreaterThan(500);
    expect(fn).not.toHaveBeenCalled();
  });
  it('erros do usuário (4xx), cancelamento, recusas locais e abort NÃO contam', async () => {
    const g = make({ dailyBudget: 1000 });
    for (const status of [400, 401, 403, 404, 422]) await once(g, failWith(status));
    await once(g, () => Promise.reject(Object.assign(new Error('abort'), { name: 'AbortError' })));
    await once(g, () => Promise.reject(new GovernorRejection('queue_full')));
    expect(g.stats()).toMatchObject({ circuit: 'closed', sourceFailures: 0 });
    expect([400, 404, 422].map((s) => isSourceFailure({ status: s }))).toEqual([false, false, false]);
    expect([408, 429, 500, 502, 503, 504].every((s) => isSourceFailure({ status: s }))).toBe(true);
    expect(isSourceFailure(new Error('ECONNRESET'))).toBe(true); // rede
    expect(isSourceFailure(Object.assign(new Error('t'), { name: 'TimeoutError' }))).toBe(true);
    expect(isSourceFailure(null)).toBe(false);
  });
  it('429 da fonte conta, e o Retry-After vira piso do resfriamento', async () => {
    const g = make();
    for (let i = 0; i < 3; i += 1) await once(g, failWith(429, { retryAfterMs: 20 * 60_000 }));
    const r = await settle(g.run(vi.fn()));
    expect(r.e.code).toBe('circuit_open');
    expect(r.e.retryAfterSec).toBeGreaterThan(19 * 60);
  });
  it('rejeições locais (fila cheia, convite ocupado, orçamento) nunca abrem o disjuntor', async () => {
    const g = make({ dailyBudget: 6 });
    const b = blocker();
    const first = settle(g.run(b.fn, { client: 'c1' }));
    await ms(0);
    const pend = [];
    for (let i = 0; i < 30; i += 1) pend.push(settle(g.run(vi.fn(), { client: 'c1' }))); // client_busy
    for (let i = 2; i < 12; i += 1) pend.push(settle(g.run(async () => i, { client: `c${i}` }))); // fila cheia e orçamento
    expect(g.stats().circuit).toBe('closed');
    b.release();
    await ms(20_000);
    const res = await Promise.all(pend);
    expect(res.some((r) => ['client_busy', 'queue_full', 'budget_exhausted'].includes(r.e?.code))).toBe(true);
    await first;
    expect(g.stats()).toMatchObject({ circuit: 'closed', sourceFailures: 0 });
  });
});

describe('meia-abertura e recuperação controlada', () => {
  const open = async (g) => { for (let i = 0; i < 3; i += 1) await once(g, failWith(503)); };
  it('depois do resfriamento passa UMA prova; as demais continuam barradas; sucesso fecha', async () => {
    const g = make();
    await open(g);
    await ms(10 * 60_000 + 1000);
    const probe = blocker();
    const p = settle(g.run(probe.fn, { client: 'c1' }));
    await ms(0);
    expect((await settle(g.run(vi.fn(), { client: 'c2' }))).e).toMatchObject({ code: 'circuit_open' }); // a prova está em andamento
    probe.release();
    expect((await p).v).toBe('ok');
    expect(g.stats().circuit).toBe('closed');
    expect((await once(g, async () => 'normal', { client: 'c3' })).v).toBe('normal');
  });
  it('a prova falha: reabre com o resfriamento DOBRADO', async () => {
    const g = make();
    await open(g);
    await ms(10 * 60_000 + 1000);
    expect((await once(g, failWith(503))).e.status).toBe(503);
    const r = await settle(g.run(vi.fn()));
    expect(r.e.code).toBe('circuit_open');
    expect(r.e.retryAfterSec).toBeGreaterThan(19 * 60);
    expect(r.e.retryAfterSec).toBeLessThanOrEqual(20 * 60);
    await ms(20 * 60_000 + 1000); // e a próxima prova volta a ser possível
    expect((await once(g, async () => 'voltou')).v).toBe('voltou');
  });
  it('prova abortada pelo cliente não conta falha e não deixa o disjuntor travado', async () => {
    const g = make();
    await open(g);
    await ms(10 * 60_000 + 1000);
    const ac = new AbortController();
    const p = settle(g.run((sig) => new Promise((_, rej) => sig.addEventListener('abort', () => rej(Object.assign(new Error('x'), { name: 'AbortError' })))), { client: 'c1', signal: ac.signal }));
    await ms(0);
    ac.abort();
    expect((await p).e.name).toBe('AbortError');
    expect((await once(g, async () => 'prova-2', { client: 'c2' })).v).toBe('prova-2');
    expect(g.stats().circuit).toBe('closed');
  });
  it('breaker: prova que nunca termina libera a vaga sozinha (probeTimeoutMs)', () => {
    let t = 0;
    const b = createBreaker({ threshold: 1, cooldownMs: 1000, probeTimeoutMs: 5000, now: () => t });
    b.failure('x');
    expect(b.isOpen('x')).toBe(true);
    t = 1500;
    expect(b.isOpen('x')).toBe(false); // esta é a prova
    expect(b.isOpen('x')).toBe(true);
    t = 7000;
    expect(b.isOpen('x')).toBe(false); // a prova anterior sumiu: nova prova
    expect(b.snapshot('x')).toBe('half-open');
    b.success('x');
    expect(b.snapshot('x')).toBe('closed');
  });
});

describe('registro: um governador por (tipo, host), compartilhado', () => {
  it('mesmo host = mesma instância; host ou tipo diferente = outra', () => {
    const reg = new Map();
    const a = governorFor('overpass', 'https://overpass-api.de/api/interpreter', { OVERPASS_CONTACT: CONTACT }, { registry: reg });
    expect(governorFor('overpass', 'https://overpass-api.de/outro/caminho', { OVERPASS_CONTACT: CONTACT }, { registry: reg })).toBe(a);
    expect(governorFor('overpass', 'https://outro.example/api', { OVERPASS_CONTACT: CONTACT }, { registry: reg })).not.toBe(a);
    expect(governorFor('geocoder', 'https://overpass-api.de/x', { OVERPASS_CONTACT: CONTACT }, { registry: reg })).not.toBe(a);
    expect(() => governorFor('desconhecido', 'https://x.y', {})).toThrow();
  });
  it('o orçamento diário vem do ambiente e as estatísticas não expõem clientes', () => {
    resetGovernors();
    governorFor('overpass', 'https://o.example/x', { OVERPASS_CONTACT: CONTACT, OVERPASS_DAILY_BUDGET: '7' });
    const [s] = allGovernorStats();
    expect(s).toMatchObject({ budgetLimit: 7, contactConfigured: true, circuit: 'closed' });
    expect(JSON.stringify(s)).not.toContain(CONTACT);
  });
});
