// Regressão da Missão 2D: mitigação de DoS no login (achado M-03 da revisão 2B). Servidores locais, credenciais descartáveis.
// Modelo novo: balde de fichas POR ORIGEM + balde GLOBAL + fila de verificação; nada por convite; recuperação contínua; origem validada.
import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createConfigProvider, parseAccessEnv } from '../config.js';
import { createAccessGate, describeAccess } from '../gate.js';
import { createInvite } from '../invites.js';
import { createLoginLimiter, normalizeOrigin } from '../limiter.js';
import { FORM, HIGH_LIMITS, call, form, login, newSecret, startApp } from './helpers.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const PROXY = { BETA_TRUST_PROXY_HOPS: '1', BETA_TRUSTED_PROXIES: '127.0.0.1' }; // o par TCP dos testes é 127.0.0.1: origens distintas via X-Forwarded-For
const from = (ip) => ({ 'x-forwarded-for': ip });
const wrong = (id = 'p01') => `${id}.${'z'.repeat(27)}`;

let A;
let B;
beforeAll(async () => {
  A = await createInvite({ id: 'p01' });
  B = await createInvite({ id: 'p02' });
});

const cleanups = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()();
});
async function appWith(patch = {}) {
  const app = await startApp({ invites: [A.entry, B.entry], patch });
  cleanups.push(app.close);
  return app;
}
const shape = (r) => ({ status: r.status, type: r.headers['content-type'], cache: r.headers['cache-control'], retry: r.headers['retry-after'], text: r.text, cookies: r.setCookie.length });

describe('1–2. uma origem excedendo o limite × outra origem autenticando', () => {
  it('a origem que estoura a rajada leva 429 com Retry-After; insistir NÃO prolonga; outra origem entra (as duas credenciais)', async () => {
    const app = await appWith({ ...PROXY, BETA_LOGIN_ORIGIN_BURST: '4', BETA_LOGIN_ORIGIN_PER_MINUTE: '6' });
    for (let i = 0; i < 4; i += 1) expect((await login(app, wrong(), from('203.0.113.7'))).res.status).toBe(401);
    const first = await login(app, wrong(), from('203.0.113.7'));
    expect(first.res.status).toBe(429);
    expect(first.res.headers['retry-after']).toBe('10');
    for (let i = 0; i < 30; i += 1) app.clock.now += 100; // 3 s de insistência (30 tentativas)
    for (let i = 0; i < 30; i += 1) expect((await login(app, wrong(), from('203.0.113.7'))).res.status).toBe(429);
    // outra origem não é afetada, com qualquer convite
    expect((await login(app, A.credential, from('198.51.100.20'))).res.status).toBe(303);
    expect((await login(app, B.credential, from('198.51.100.21'))).res.status).toBe(303);
    // a insistência não escalonou nada: esperar o tempo de UMA ficha basta
    app.clock.now += 10_100;
    expect((await login(app, A.credential, from('203.0.113.7'))).res.status).toBe(303);
  });
});

describe('3–4. atacante contra convite conhecido × convidado legítimo', () => {
  it('200 falhas no p01 vindas de uma origem NÃO impedem o p01 legítimo, em nenhum momento do ataque', async () => {
    const app = await appWith({ ...PROXY, BETA_LOGIN_ORIGIN_BURST: '5', BETA_LOGIN_ORIGIN_PER_MINUTE: '15' });
    const legitStatuses = [];
    for (let i = 0; i < 200; i += 1) {
      await login(app, wrong('p01'), from('203.0.113.7')); // o atacante martela o convite conhecido
      app.clock.now += 200;
      if (i % 40 === 0) legitStatuses.push((await login(app, A.credential, from(`198.51.100.${i / 40 + 1}`))).res.status);
    }
    expect(legitStatuses).toEqual([303, 303, 303, 303, 303]);
  });

  it('depois que o ataque termina o atacante também volta sozinho (sem bloqueio longo): bastam segundos', async () => {
    const app = await appWith({ ...PROXY, BETA_LOGIN_ORIGIN_BURST: '3', BETA_LOGIN_ORIGIN_PER_MINUTE: '6' });
    for (let i = 0; i < 50; i += 1) await login(app, wrong('p01'), from('203.0.113.7'));
    expect((await login(app, A.credential, from('203.0.113.7'))).res.status).toBe(429);
    app.clock.now += 10_100; // uma ficha
    expect((await login(app, A.credential, from('203.0.113.7'))).res.status).toBe(303);
  });

  it('o convidado legítimo que errou antes (a própria origem, algumas vezes) autentica em seguida', async () => {
    const app = await appWith(); // limites padrão (rajada 10): a origem do socket é uma só
    const defaults = parseAccessEnv(JSON.parse(JSON.stringify({ ...app.env, ...Object.fromEntries(Object.keys(HIGH_LIMITS).map((k) => [k, undefined])) }))).config.limits;
    expect(defaults.originBurst).toBe(10);
    await app.close();
    cleanups.pop();
    const fresh = await startApp({ invites: [A.entry, B.entry], patch: { BETA_LOGIN_ORIGIN_BURST: '10', BETA_LOGIN_ORIGIN_PER_MINUTE: '15' } });
    cleanups.push(fresh.close);
    for (let i = 0; i < 4; i += 1) expect((await login(fresh, wrong('p01'))).res.status).toBe(401); // erros de digitação
    expect((await login(fresh, A.credential)).res.status).toBe(303);
  });
});

describe('5. tentativas distribuídas entre origens', () => {
  it('muitas origens, cada uma dentro do seu limite: o balde GLOBAL segura o total (igual para qualquer id) e depois recupera sozinho', async () => {
    const app = await appWith({ ...PROXY, BETA_LOGIN_GLOBAL_BURST: '10', BETA_LOGIN_GLOBAL_PER_MINUTE: '60' });
    const codes = [];
    for (let i = 0; i < 40; i += 1) codes.push((await login(app, `q${String(i).padStart(2, '0')}x.${'a'.repeat(27)}`, from(`192.0.2.${i + 1}`))).res.status);
    expect(codes.filter((c) => c === 401)).toHaveLength(10);
    expect(codes.filter((c) => c === 429)).toHaveLength(30);
    app.clock.now += 3_000; // 60/min = uma ficha por segundo
    expect((await login(app, A.credential, from('192.0.2.250'))).res.status).toBe(303);
  });

  it('o total de verificações admitidas é limitado por (rajada + recarga × tempo), mesmo com 200 origens a toda velocidade', () => {
    const limiter = createLoginLimiter();
    const lim = { originPerMinute: 15, originBurst: 10, globalPerMinute: 60, globalBurst: 30 };
    let admitted = 0;
    for (let t = 0; t < 60_000; t += 5) {
      for (let o = 0; o < 4; o += 1) if (limiter.admit(`10.0.${(t / 5 + o) % 200}.1`, lim, t).allowed) admitted += 1;
    }
    expect(admitted).toBeLessThanOrEqual(30 + 60 + 1); // rajada global + 1 minuto de recarga
    expect(admitted).toBeGreaterThan(60); // mas o limite não é um bloqueio: usa a capacidade
  });
});

describe('6. tentativas simultâneas', () => {
  it('40 em paralelo da mesma origem: só a rajada (10) é admitida, o resto leva 429; ninguém quebra o servidor', async () => {
    const app = await appWith({ BETA_LOGIN_ORIGIN_BURST: '10', BETA_LOGIN_ORIGIN_PER_MINUTE: '6' });
    const results = await Promise.all(Array.from({ length: 40 }, () => login(app, wrong('p01'))));
    const codes = results.map((r) => r.res.status);
    expect(codes.filter((c) => c === 401).length).toBeLessThanOrEqual(10);
    expect(codes.filter((c) => c === 429).length).toBeGreaterThanOrEqual(30);
    expect(codes.every((c) => c === 401 || c === 429)).toBe(true);
    expect((await call(app.base, '/healthz')).status).toBe(200);
  });

  it('logins legítimos simultâneos de origens diferentes esperam na fila e TODOS entram', async () => {
    const app = await appWith(PROXY);
    const results = await Promise.all(Array.from({ length: 6 }, (_, i) => login(app, i % 2 ? B.credential : A.credential, from(`198.51.100.${i + 1}`))));
    expect(results.map((r) => r.res.status)).toEqual([303, 303, 303, 303, 303, 303]);
  });

  it('fila cheia devolve 429 SEM gastar a ficha da origem: a nova tentativa passa', async () => {
    const app = await appWith({ ...PROXY, BETA_LOGIN_ORIGIN_BURST: '1', BETA_LOGIN_ORIGIN_PER_MINUTE: '1' });
    const results = await Promise.all(Array.from({ length: 14 }, (_, i) => login(app, A.credential, from(`198.51.100.${i + 1}`))));
    const rejected = results.map((r, i) => ({ r, i })).filter(({ r }) => r.res.status === 429);
    expect(results.every(({ res }) => res.status === 303 || res.status === 429)).toBe(true);
    for (const { i } of rejected) expect((await login(app, A.credential, from(`198.51.100.${i + 1}`))).res.status).toBe(303); // a ficha voltou
  });
});

describe('7. expiração e limpeza dos registros', () => {
  it('baldes ociosos voltam a ficar cheios e são varridos; a memória tem teto mesmo com 10.000 origens', () => {
    const lim = { originPerMinute: 15, originBurst: 10, globalPerMinute: 6000, globalBurst: 6000 };
    const limiter = createLoginLimiter({ maxKeys: 100 });
    for (let i = 0; i < 10_000; i += 1) limiter.admit(`10.${(i >> 8) & 255}.${i & 255}.1`, lim, i);
    expect(limiter.size).toBeLessThanOrEqual(100); // teto: as origens menos usadas saem primeiro
    const sweeper = createLoginLimiter();
    for (let i = 0; i < 50; i += 1) sweeper.admit(`192.0.2.${i}`, lim, 0);
    expect(sweeper.size).toBe(50);
    sweeper.admit('203.0.113.1', lim, 3_600_000); // 1 h depois: a varredura periódica remove os baldes já cheios
    expect(sweeper.size).toBe(1);
  });

  it('um balde esvaziado volta a ter a rajada inteira depois de ocioso (estado expirado = estado novo)', () => {
    const lim = { originPerMinute: 15, originBurst: 5, globalPerMinute: 6000, globalBurst: 6000 };
    const limiter = createLoginLimiter();
    for (let i = 0; i < 5; i += 1) expect(limiter.admit('203.0.113.7', lim, i).allowed).toBe(true);
    expect(limiter.admit('203.0.113.7', lim, 6).allowed).toBe(false);
    const later = 120_000;
    expect([0, 1, 2, 3, 4].map((i) => limiter.admit('203.0.113.7', lim, later + i).allowed)).toEqual([true, true, true, true, true]);
  });

  it('as chaves guardadas são HMAC (hex de 16): nenhuma contém IP, id ou credencial', () => {
    const lim = { originPerMinute: 15, originBurst: 10, globalPerMinute: 60, globalBurst: 30 };
    const limiter = createLoginLimiter();
    for (const ip of ['203.0.113.7', '2001:db8::1', '::ffff:192.0.2.1']) limiter.admit(ip, lim, 0);
    for (const key of limiter.keys()) expect(key).toMatch(/^[0-9a-f]{16}$/);
    expect(limiter.keys().join('')).not.toMatch(/203|2001|192/);
  });
});

describe('fichas: devolução e isolamento entre baldes (unidade, determinístico)', () => {
  it('uma origem em excesso NÃO gasta ficha global: as outras origens continuam tendo a capacidade global inteira', () => {
    const limiter = createLoginLimiter();
    const lim = { originPerMinute: 1, originBurst: 1, globalPerMinute: 1, globalBurst: 3 };
    expect(limiter.admit('203.0.113.7', lim, 0).allowed).toBe(true); // 1 ficha global gasta
    for (let i = 1; i <= 50; i += 1) expect(limiter.admit('203.0.113.7', lim, i).layer).toBe('origem'); // 50 recusas da origem em excesso
    expect(limiter.admit('198.51.100.1', lim, 60).allowed).toBe(true); // global restante: 2
    expect(limiter.admit('198.51.100.2', lim, 61).allowed).toBe(true);
    expect(limiter.admit('198.51.100.3', lim, 62)).toMatchObject({ allowed: false, layer: 'global' }); // e só agora o global acaba
  });

  it('refund devolve as DUAS fichas (origem e global), sem passar da rajada', () => {
    const limiter = createLoginLimiter();
    const lim = { originPerMinute: 1, originBurst: 1, globalPerMinute: 1, globalBurst: 1 };
    const admission = limiter.admit('203.0.113.7', lim, 0);
    expect(admission.allowed).toBe(true);
    expect(limiter.admit('203.0.113.7', lim, 1).allowed).toBe(false); // sem a devolução, esperaria 1 min
    limiter.refund(admission);
    expect(limiter.admit('203.0.113.7', lim, 2).allowed).toBe(true); // a ficha voltou (origem e global)
    limiter.refund(admission);
    limiter.refund(admission); // devolver de novo não passa da rajada
    expect(limiter.admit('203.0.113.7', lim, 3).allowed).toBe(true);
    expect(limiter.admit('203.0.113.7', lim, 4).allowed).toBe(false);
    limiter.refund({ allowed: false }); // admissão recusada: nada a devolver (não pode lançar)
  });
});

describe('8. reinicialização do processo', () => {
  it('instância nova do portão = baldes cheios (comportamento previsível, sem banimentos guardados)', async () => {
    const env = { BETA_ACCESS_SECRET: newSecret(), BETA_ACCESS_INVITES: JSON.stringify([A.entry]), BETA_LOGIN_ORIGIN_BURST: '2', BETA_LOGIN_ORIGIN_PER_MINUTE: '1' };
    const now = () => Date.UTC(2026, 11, 1);
    const attempt = async (gate, convite) => (await gate.handle(fakeReq({ convite }), new URL('/acesso/entrar', 'http://x'))).status;
    const before = createAccessGate(createConfigProvider(env), { now, log: () => {} });
    expect([await attempt(before, wrong()), await attempt(before, wrong()), await attempt(before, wrong())]).toEqual([401, 401, 429]);
    const after = createAccessGate(createConfigProvider(env), { now, log: () => {} }); // "reinício"
    expect(await attempt(after, A.credential)).toBe(303);
  });

  it('processo REAL: esgotar a origem, matar e subir de novo → limites recomeçam do zero', async () => {
    const env = { BETA_ACCESS_SECRET: newSecret(), BETA_ACCESS_INVITES: JSON.stringify([A.entry]), BETA_LOGIN_ORIGIN_BURST: '2', BETA_LOGIN_ORIGIN_PER_MINUTE: '1' };
    const run = async () => {
      const port = await new Promise((resolve) => {
        const srv = net.createServer();
        srv.listen(0, '127.0.0.1', () => {
          const { port: p } = srv.address();
          srv.close(() => resolve(p));
        });
      });
      const child = spawn(process.execPath, ['server.mjs'], { cwd: ROOT, env: { PATH: process.env.PATH, PORT: String(port), ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '';
      child.stdout.on('data', (d) => (out += d));
      await new Promise((resolve) => {
        const poll = setInterval(() => {
          if (out.includes('Pobre Mochileiro em')) {
            clearInterval(poll);
            resolve();
          }
        }, 40);
      });
      cleanups.push(async () => {
        if (child.exitCode === null && child.signalCode === null) {
          child.kill('SIGKILL');
          await new Promise((resolve) => child.once('exit', resolve));
        }
      });
      return { child, base: `http://127.0.0.1:${port}` };
    };
    const attempt = (base, c) => call(base, '/acesso/entrar', { method: 'POST', headers: FORM, body: form({ convite: c }) });
    const one = await run();
    expect([(await attempt(one.base, wrong())).status, (await attempt(one.base, wrong())).status, (await attempt(one.base, wrong())).status]).toEqual([401, 401, 429]);
    one.child.kill('SIGKILL');
    await new Promise((resolve) => one.child.once('exit', resolve));
    const two = await run();
    expect((await attempt(two.base, A.credential)).status).toBe(303); // estado novo, previsível
  });
});

describe('9–10. X-Forwarded-For falsificado; endereço de origem ausente ou incomum', () => {
  it('padrão: rodar o X-Forwarded-For não cria origens novas (uma origem só: o socket)', async () => {
    const app = await appWith({ BETA_LOGIN_ORIGIN_BURST: '3' });
    const codes = [];
    for (let i = 0; i < 8; i += 1) codes.push((await login(app, wrong(`w${i}w`), from(`10.0.${i}.1`))).res.status);
    expect(codes).toEqual([401, 401, 401, 429, 429, 429, 429, 429]);
  });

  it('com proxy confiável: o valor falsificado À ESQUERDA não vale (conta o que o proxy acrescentou, à direita); lixo e par não confiável são ignorados', async () => {
    const app = await appWith({ ...PROXY, BETA_LOGIN_ORIGIN_BURST: '3' });
    const real = '203.0.113.9';
    const codes = [];
    for (let i = 0; i < 5; i += 1) codes.push((await login(app, wrong(`s${i}s`), from(`198.51.100.${i}, ${real}`))).res.status); // o atacante inventa o prefixo
    expect(codes).toEqual([401, 401, 401, 429, 429]);
    const junk = await appWith({ ...PROXY, BETA_LOGIN_ORIGIN_BURST: '2' });
    const j = [];
    for (let i = 0; i < 4; i += 1) j.push((await login(junk, wrong(`j${i}j`), from(`isto-nao-e-ip-${i}`))).res.status);
    expect(j).toEqual([401, 401, 429, 429]); // lixo → cai no endereço do socket
    const untrusted = await appWith({ BETA_TRUST_PROXY_HOPS: '1', BETA_TRUSTED_PROXIES: '10.9.0.0/16', BETA_LOGIN_ORIGIN_BURST: '2' });
    const u = [];
    for (let i = 0; i < 4; i += 1) u.push((await login(untrusted, wrong(`u${i}u`), from(`10.1.1.${i}`))).res.status);
    expect(u).toEqual([401, 401, 429, 429]); // o par TCP (127.0.0.1) não é proxy confiável: cabeçalho ignorado
  });

  it('sem endereço de origem (socket sem remoteAddress): não quebra, vai para o balde "sem origem" e é limitado igual', async () => {
    const env = { BETA_ACCESS_SECRET: newSecret(), BETA_ACCESS_INVITES: JSON.stringify([A.entry]), BETA_LOGIN_ORIGIN_BURST: '2', BETA_LOGIN_ORIGIN_PER_MINUTE: '1' };
    const gate = createAccessGate(createConfigProvider(env), { now: () => Date.UTC(2026, 11, 1), log: () => {} });
    const statuses = [];
    for (let i = 0; i < 4; i += 1) statuses.push((await gate.handle(fakeReq({ convite: wrong(`n${i}n`) }, { socket: {} }), new URL('/acesso/entrar', 'http://x'))).status);
    expect(statuses).toEqual([401, 401, 429, 429]);
    const noSocket = await gate.handle(fakeReq({ convite: wrong() }, { socket: null }), new URL('/acesso/entrar', 'http://x'));
    expect(noSocket.status).toBe(429); // mesma origem desconhecida
  });

  it('IPv4-mapeado e IPv4 contam como a MESMA origem; IPv6 do mesmo /64 também', () => {
    expect(normalizeOrigin('::ffff:203.0.113.7')).toBe(normalizeOrigin('203.0.113.7'));
    const lim = { originPerMinute: 15, originBurst: 2, globalPerMinute: 6000, globalBurst: 6000 };
    const limiter = createLoginLimiter();
    expect(limiter.admit('2001:db8:aa:bb::1', lim, 0).allowed).toBe(true);
    expect(limiter.admit('2001:db8:aa:bb:ffff:ffff:ffff:ffff', lim, 1).allowed).toBe(true);
    expect(limiter.admit('2001:db8:aa:bb:1234::9', lim, 2).allowed).toBe(false); // rodar endereços dentro do /64 não ajuda
    expect(limiter.admit('2001:db8:aa:cc::1', lim, 3).allowed).toBe(true); // outro /64 é outra origem
  });
});

describe('11. credencial inexistente × inválida', () => {
  it('respostas IDÊNTICAS (401 e também 429), seja o convite inexistente, malformado ou existente com token errado', async () => {
    const app = await appWith({ ...PROXY, BETA_LOGIN_ORIGIN_BURST: '3', BETA_LOGIN_ORIGIN_PER_MINUTE: '6' });
    const json = (credencial) => call(app.base, '/acesso/entrar', { method: 'POST', headers: { 'content-type': 'application/json', ...from('203.0.113.7') }, body: JSON.stringify({ convite: credencial }) });
    const ok401 = [await json(`zz99.${'a'.repeat(27)}`), await json(`p01.${'a'.repeat(27)}`), await json('semponto')];
    for (const r of ok401) expect(shape(r)).toEqual(shape(ok401[0]));
    expect(ok401[0].status).toBe(401);
    const blocked = [await json(`zz99.${'a'.repeat(27)}`), await json(`p01.${'a'.repeat(27)}`), await json('semponto'), await json(A.credential)];
    for (const r of blocked) expect(shape(r)).toEqual(shape(blocked[0])); // inclusive a credencial CERTA: o limite não olha a credencial
    expect(blocked[0].status).toBe(429);
    expect(blocked[0].text).not.toMatch(/p01|zz99|existe|inexistente/);
  });
});

describe('12. limites globais sem bloqueio permanente do beta', () => {
  it('20 ciclos de "esgotar o balde global e esperar" terminam SEMPRE com login admitido; o Retry-After nunca passa de poucos segundos', async () => {
    const app = await appWith({ ...PROXY, BETA_LOGIN_GLOBAL_BURST: '3', BETA_LOGIN_GLOBAL_PER_MINUTE: '60' });
    let maxRetry = 0;
    for (let cycle = 0; cycle < 20; cycle += 1) {
      for (let i = 0; i < 6; i += 1) {
        const r = await login(app, wrong(`c${cycle % 10}${i}x`), from(`192.0.2.${i + 1}`));
        if (r.res.status === 429) maxRetry = Math.max(maxRetry, Number(r.res.headers['retry-after']));
      }
      app.clock.now += 5_000;
      expect((await login(app, A.credential, from('192.0.2.200'))).res.status, `ciclo ${cycle}`).toBe(303);
    }
    expect(maxRetry).toBeLessThanOrEqual(2); // 60/min = uma ficha por segundo
  }, 30_000);

  it('sessões já abertas e /healthz seguem funcionando com o balde global esgotado', async () => {
    const app = await appWith({ ...PROXY, BETA_LOGIN_GLOBAL_BURST: '2', BETA_LOGIN_GLOBAL_PER_MINUTE: '6' });
    const { cookie } = await login(app, A.credential, from('198.51.100.1'));
    for (let i = 0; i < 6; i += 1) await login(app, wrong(`g${i}x`), from(`192.0.2.${i + 1}`));
    expect((await login(app, B.credential, from('198.51.100.2'))).res.status).toBe(429); // login novo: espera
    expect((await call(app.base, '/api/echo', { headers: { cookie } })).status).toBe(200);
    expect((await call(app.base, '/acesso/sessao', { headers: { cookie } })).status).toBe(200);
    expect((await call(app.base, '/healthz')).status).toBe(200);
  });
});

describe('13. a proteção contra força bruta continua efetiva', () => {
  it('uma origem a toda velocidade: no máximo rajada + recarga verificações por minuto (10.000 tentativas simuladas)', () => {
    const limiter = createLoginLimiter();
    const lim = { originPerMinute: 15, originBurst: 10, globalPerMinute: 60, globalBurst: 30 };
    let admitted = 0;
    for (let t = 0; t < 60_000; t += 6) if (limiter.admit('203.0.113.7', lim, t).allowed) admitted += 1;
    expect(admitted).toBeLessThanOrEqual(10 + 15 + 1);
    expect(admitted).toBeGreaterThanOrEqual(10);
  });

  it('com limites padrão, 100 tentativas em sequência de uma origem: ≤ rajada+1 chegam à verificação; credencial errada nunca vira sessão', async () => {
    const app = await appWith({ BETA_LOGIN_ORIGIN_BURST: '10', BETA_LOGIN_ORIGIN_PER_MINUTE: '15' });
    const codes = [];
    for (let i = 0; i < 100; i += 1) codes.push((await login(app, wrong('p01'))).res);
    expect(codes.filter((r) => r.status === 401).length).toBeLessThanOrEqual(11);
    expect(codes.filter((r) => r.status === 429).length).toBeGreaterThanOrEqual(89);
    expect(codes.every((r) => r.setCookie.length === 0)).toBe(true);
  });

  it('o limite nunca troca uma credencial errada por uma sessão (e a correta ainda precisa passar pelo scrypt)', async () => {
    const app = await appWith({ BETA_LOGIN_ORIGIN_BURST: '50' });
    const r = await login(app, `p01.${A.credential.split('.')[1].slice(0, -1)}${A.credential.endsWith('a') ? 'b' : 'a'}`);
    expect(r.res.status).toBe(401);
    expect(r.res.setCookie).toHaveLength(0);
  });
});

describe('14. nenhuma credencial, segredo, endereço ou id tentado nos registros', () => {
  it('ataque + sucesso + inundação: os logs não contêm credenciais, segredo, cookie, IP nem ids tentados; os 429 são AGREGADOS', async () => {
    const app = await appWith({ ...PROXY, BETA_LOGIN_ORIGIN_BURST: '3', BETA_LOGIN_ORIGIN_PER_MINUTE: '6' });
    const { cookie } = await login(app, A.credential, from('198.51.100.1'));
    for (let i = 0; i < 12; i += 1) await login(app, wrong(`atk${i}`), from('203.0.113.7'));
    let throttled = 0;
    for (let i = 0; i < 200; i += 1) {
      const r = await login(app, wrong('p01'), from('203.0.113.7'));
      if (r.res.status === 429) throttled += 1;
    }
    app.clock.now += 11_000; // passa a janela de 10 s do agregado e recarrega uma ficha
    await login(app, wrong('p01'), from('203.0.113.7')); // consome a ficha recarregada (admitida)
    const last = await login(app, wrong('p01'), from('203.0.113.7')); // este leva 429 e descarrega o agregado
    expect(last.res.status).toBe(429);
    throttled += 1;
    const dump = JSON.stringify(app.logs);
    for (const secret of [A.credential, A.credential.split('.')[1], app.secret, cookie.split('=')[1], A.entry.hash, A.entry.salt, '203.0.113.7', '198.51.100.1', 'atk3', 'z'.repeat(27)]) expect(dump).not.toContain(secret);
    const limited = app.logs.filter((l) => l.evento === 'login_limitado');
    expect(limited.length).toBeLessThanOrEqual(4); // não uma linha por requisição
    const total = limited.reduce((sum, l) => sum + l.origem + l.global + l.fila, 0);
    expect(total).toBeGreaterThanOrEqual(throttled - 1); // e os contadores batem com o que foi limitado
    expect(limited.every((l) => Object.keys(l).sort().join() === 'evento,fila,global,origem')).toBe(true);
  });
});

describe('configuração: proxies confiáveis validados e variáveis removidas', () => {
  const base = async (over = {}) => ({ BETA_ACCESS_SECRET: newSecret(), BETA_ACCESS_INVITES: JSON.stringify([(await createInvite({ id: 'p01' })).entry]), ...over });

  it('faixas amplas demais, endereços inválidos e listas enormes fecham a configuração (sem vazar valores)', async () => {
    for (const BETA_TRUSTED_PROXIES of ['0.0.0.0/0', '10.0.0.0/7', '::/0', '2001::/15', '10.0.0.1/33', '10.0.0.1/x', 'lixo', '10.0.0.1/8/9', Array.from({ length: 21 }, (_, i) => `10.0.0.${i}`).join(',')]) {
      const state = parseAccessEnv(await base({ BETA_TRUST_PROXY_HOPS: '1', BETA_TRUSTED_PROXIES }));
      expect(state.ok, BETA_TRUSTED_PROXIES.slice(0, 30)).toBe(false);
      expect(state.reason).not.toContain(BETA_TRUSTED_PROXIES.slice(0, 12));
    }
    const okState = parseAccessEnv(await base({ BETA_TRUST_PROXY_HOPS: '2', BETA_TRUSTED_PROXIES: '10.0.0.0/8, 172.16.0.5, 2001:db8::/32' }));
    expect(okState.ok).toBe(true);
    expect(okState.config.trust).toMatchObject({ hops: 2, ranges: 3 });
    expect(okState.config.trust.isTrusted('10.20.30.40')).toBe(true);
    expect(okState.config.trust.isTrusted('172.16.0.5')).toBe(true);
    expect(okState.config.trust.isTrusted('172.16.0.6')).toBe(false);
    expect(okState.config.trust.isTrusted('2001:db8::7')).toBe(true);
  });

  it('saltos sem lista (ou lista sem saltos) = cabeçalho ignorado + aviso no log de início; variáveis removidas são ignoradas com aviso', async () => {
    const noList = parseAccessEnv(await base({ BETA_TRUST_PROXY_HOPS: '1' }));
    expect(noList.ok).toBe(true);
    expect(noList.config.trust).toBeNull();
    expect(noList.config.warnings.join()).toMatch(/BETA_TRUST_PROXY_HOPS ignorado/);
    const noHops = parseAccessEnv(await base({ BETA_TRUSTED_PROXIES: '10.0.0.0/8' }));
    expect(noHops.config.trust).toBeNull();
    expect(noHops.config.warnings.join()).toMatch(/BETA_TRUSTED_PROXIES ignorado/);
    const removed = parseAccessEnv(await base({ BETA_LOGIN_MAX_FAILURES: '1', BETA_LOGIN_LOCK_MINUTES: '999' }));
    expect(removed.ok).toBe(true);
    expect(removed.config.warnings.join()).toMatch(/BETA_LOGIN_MAX_FAILURES, BETA_LOGIN_LOCK_MINUTES/);
    const text = describeAccess(noList);
    expect(text).toMatch(/Acesso ao beta ativo: 1 convite\(s\) ativo\(s\)/);
    expect(text).toMatch(/ATENÇÃO: BETA_TRUST_PROXY_HOPS ignorado/);
    expect(text).toMatch(/origem = endereço do socket/);
  });
});

/** Requisição falsa (fluxo de bytes + cabeçalhos) para exercitar o portão sem rede, inclusive sem endereço de origem. */
function fakeReq({ convite }, { socket = { remoteAddress: '203.0.113.7' } } = {}) {
  const body = form({ convite });
  return Object.assign(Readable.from([Buffer.from(body)]), { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', host: 'x' }, socket });
}
