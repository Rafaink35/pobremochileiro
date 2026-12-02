// Regressão da Missão 2C (achados A-01, M-01 e M-02 da revisão 2B). Cada teste reproduz o que a revisão PROVOU, para não voltar.
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createAppServer } from '../../../../server.mjs';
import { safeNext } from '../gate.js';
import { createInvite } from '../invites.js';
import { FORM, HTML, call, form, login, newSecret, startApp } from './helpers.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');

/** Bytes crus num socket TCP (o cliente HTTP do Node não deixa montar alvos como `//[`). Resolve quando a conexão fecha ou no prazo. */
function raw(port, text, maxMs = 1500) {
  return new Promise((resolve) => {
    const sock = net.connect(port, '127.0.0.1');
    const chunks = [];
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      sock.destroy();
      const data = Buffer.concat(chunks).toString('utf8');
      resolve({ data, status: (data.match(/^HTTP\/1\.1 (\d{3})/) ?? [])[1] ?? null });
    };
    sock.on('data', (d) => chunks.push(d));
    sock.on('close', finish);
    sock.on('error', finish);
    sock.on('connect', () => sock.write(text));
    setTimeout(finish, maxMs);
  });
}

const BAD_TARGETS = ['//', '///', '//:', '//[', '//%', 'http://', 'http://[::1', '//a:b', '//a:99999'];
const METHODS = ['GET', 'HEAD', 'POST', 'OPTIONS', 'DELETE'];
const CLOSE = 'Connection: close\r\n\r\n';

const rejections = [];
const onRejection = (reason) => rejections.push(reason);
beforeAll(() => process.on('unhandledRejection', onRejection));
afterAll(() => process.off('unhandledRejection', onRejection));

const cleanups = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()();
});

async function plainServer(overrides = {}) {
  const dist = await mkdtemp(path.join(os.tmpdir(), 'pm-reg-'));
  await mkdir(path.join(dist, 'assets'));
  await writeFile(path.join(dist, 'index.html'), '<!doctype html><title>APP</title>');
  const server = createAppServer({ distDir: dist, routes: { '/api/echo': 'echo' }, loadHandler: async () => async () => new Response('{}', { headers: { 'content-type': 'application/json' } }), ...overrides });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  cleanups.push(() => new Promise((resolve) => server.close(resolve)));
  const { port } = server.address();
  return { port, base: `http://127.0.0.1:${port}` };
}

/** Servidor com portão + convite p01 conhecido (a lista de convites é relida a cada requisição) e uma sessão válida. */
async function gatedApp({ withSession = false } = {}) {
  const app = await startApp();
  cleanups.push(app.close);
  const fresh = await createInvite({ id: 'p01' });
  app.env.BETA_ACCESS_INVITES = JSON.stringify([fresh.entry]);
  const cookie = withSession ? (await login(app, fresh.credential)).cookie : null;
  return { app, fresh, cookie, port: Number(new URL(app.base).port) };
}

describe('A-01 (regressão): alvo de requisição malformado nunca derruba o processo', () => {
  const sweep = async (port, base, label) => {
    for (const target of BAD_TARGETS) {
      for (const method of METHODS) {
        const r = await raw(port, `${method} ${target} HTTP/1.1\r\nHost: x\r\n${CLOSE}`);
        expect(r.status, `${label}: ${method} ${target}`).toBe('400'); // antes: sem resposta e processo encerrado (exit 1)
      }
      expect((await call(base, '/healthz')).status, `${label}: vivo depois de ${target}`).toBe(200);
    }
  };

  it('servidor SEM portão (o do HEAD original): 9 alvos × 5 métodos → 400 e o servidor segue vivo', async () => {
    const s = await plainServer();
    await sweep(s.port, s.base, 'sem portão');
    expect(rejections).toEqual([]);
  });

  it('servidor COM portão: idem (a URL é validada antes de o portão ser consultado)', async () => {
    const { app, port } = await gatedApp();
    await sweep(port, app.base, 'com portão');
    expect(rejections).toEqual([]);
  });

  it('o 400 é uma resposta JSON enxuta, fecha a conexão e não vaza detalhes internos', async () => {
    const s = await plainServer();
    const r = await raw(s.port, `GET // HTTP/1.1\r\nHost: x\r\n\r\n`);
    expect(r.status).toBe('400');
    expect(r.data).toMatch(/connection: close/i);
    expect(r.data).toMatch(/"error":"requisição inválida"/);
    expect(r.data).not.toMatch(/TypeError|Invalid URL|at .*\(.*:\d+:\d+\)/);
  });

  it('Host inválido numa rota de API AUTENTICADA (cai no `new Request`) não derruba o processo', async () => {
    const { app, cookie, port } = await gatedApp({ withSession: true });
    expect(cookie).toMatch(/^__Host-pm_beta=/);
    for (const host of ['a b', 'exemplo.com:abc', '[', 'x/y', 'a@b', '']) {
      const r = await raw(port, `GET /api/echo HTTP/1.1\r\nHost: ${host}\r\nCookie: ${cookie}\r\n${CLOSE}`);
      expect([null, '200', '400', '500'], `Host: ${JSON.stringify(host)}`).toContain(r.status);
    }
    expect((await call(app.base, '/healthz')).status).toBe(200);
    expect(rejections).toEqual([]);
  });

  it('exceção do portão vira 500 (não derruba); erro DEPOIS de a resposta começar encerra a conexão sem lançar de novo', async () => {
    const boom = await plainServer({ access: { handle: async () => { throw new Error('falha-interna'); } } });
    const r1 = await call(boom.base, '/qualquer');
    expect(r1.status).toBe(500);
    expect(r1.text).not.toMatch(/falha-interna/);
    expect((await call(boom.base, '/healthz')).status).toBe(200);

    // o `writeHead` já foi feito quando o corpo lança: antes, o catch tentava `writeHead` de novo (ERR_HTTP_HEADERS_SENT) e o processo caía
    const late = await plainServer({ loadHandler: async () => async () => ({ status: 200, headers: new Headers({ 'content-type': 'text/plain' }), get body() { throw new Error('depois-do-writeHead'); } }) });
    const r2 = await raw(late.port, `GET /api/echo HTTP/1.1\r\nHost: x\r\n${CLOSE}`);
    expect(['200', null]).toContain(r2.status);
    expect((await call(late.base, '/healthz')).status).toBe(200);
    expect(rejections).toEqual([]);
  });
});

describe('A-01 (regressão): a entrada real `node server.mjs`', () => {
  let child;
  afterEach(async () => {
    if (child && child.exitCode === null) {
      child.kill('SIGKILL');
      await new Promise((resolve) => child.once('exit', resolve));
    }
    child = null;
  });
  const boot = async (extraEnv) => {
    const port = await new Promise((resolve) => {
      const srv = net.createServer();
      srv.listen(0, '127.0.0.1', () => {
        const { port: p } = srv.address();
        srv.close(() => resolve(p));
      });
    });
    child = spawn(process.execPath, ['server.mjs'], { cwd: ROOT, env: { PATH: process.env.PATH, PORT: String(port), ...extraEnv }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`não subiu: ${out}`)), 10_000);
      const poll = setInterval(() => {
        if (out.includes('Pobre Mochileiro em')) {
          clearTimeout(timer);
          clearInterval(poll);
          resolve();
        }
      }, 40);
    });
    return { port, base: `http://127.0.0.1:${port}`, output: () => out };
  };

  it.each([
    ['configuração ausente (acesso fechado)', async () => ({})],
    ['configuração válida (portão ativo)', async () => ({ BETA_ACCESS_SECRET: newSecret(), BETA_ACCESS_INVITES: JSON.stringify([(await createInvite({ id: 'p01' })).entry]) })],
  ])('%s: todos os alvos malformados dão 400, o processo continua e não há "Invalid URL" no log', async (_label, makeEnv) => {
    const s = await boot(await makeEnv());
    for (const target of BAD_TARGETS) {
      const r = await raw(s.port, `GET ${target} HTTP/1.1\r\nHost: x\r\n${CLOSE}`);
      expect(r.status, target).toBe('400');
      expect(child.exitCode, `processo vivo após ${target}`).toBeNull();
    }
    expect((await call(s.base, '/healthz')).text).toBe('ok');
    expect(s.output()).not.toMatch(/Invalid URL|TypeError|UnhandledPromiseRejection/);
  });

  it('o ataque não reinicia as defesas: o limite da origem sobrevive aos alvos malformados (o processo não é reiniciado)', async () => {
    const { entry, credential } = await createInvite({ id: 'p01' });
    const s = await boot({ BETA_ACCESS_SECRET: newSecret(), BETA_ACCESS_INVITES: JSON.stringify([entry]), BETA_LOGIN_ORIGIN_BURST: '3', BETA_LOGIN_ORIGIN_PER_MINUTE: '1' });
    const attempt = (c) => call(s.base, '/acesso/entrar', { method: 'POST', headers: FORM, body: form({ convite: c }) });
    for (let i = 0; i < 3; i += 1) expect((await attempt(`p01.${'z'.repeat(27)}`)).status).toBe(401);
    expect((await attempt(credential)).status).toBe(429); // rajada de 3 esgotada, recarga de 1/min
    for (const target of BAD_TARGETS) await raw(s.port, `GET ${target} HTTP/1.1\r\nHost: x\r\n${CLOSE}`);
    expect((await attempt(credential)).status).toBe(429); // antes da 2C: a queda zerava o contador e este login passava (303)
    expect(child.exitCode).toBeNull();
  });
});

describe('M-01 / M-02 (regressão): destino pós-login (`next`)', () => {
  const ORIGIN = 'https://app.example';
  const SAFE_ASCII = /^\/[\x21-\x7e]*$/;
  const sameOriginAscii = (out) => SAFE_ASCII.test(out) && new URL(out, ORIGIN).origin === ORIGIN;

  it('safeNext: legítimos mantidos (normalizados e codificados); hostis viram "/"', () => {
    expect(safeNext('/planejador?x=1')).toBe('/planejador?x=1');
    expect(safeNext('/p%C3%A1gina')).toBe('/p%C3%A1gina');
    expect(safeNext('/página')).toBe('/p%C3%A1gina'); // codificado pelo parser, nunca bytes Latin-1 soltos
    expect(safeNext('/x/../planejador')).toBe('/planejador');
    expect(safeNext('/a#frag')).toBe('/a');
    expect(safeNext('/%09/evil.example')).toBe('/%09/evil.example'); // %09 codificado NÃO é removido pelo navegador: segue sendo caminho do próprio site
    const hostile = ['/\t/evil.example', '/\t\t/evil.example', '/\n/evil.example', '/\r/evil.example', '/\r\n/x', '/ /evil.example', '/\u0000x', '/\u0001x', '/\u007fx', '/\\evil.example', '/a\\b', '//evil.example', '/\\/evil.example', 'https://evil.example', 'http://evil.example/', 'javascript:alert(1)', 'evil.example', 'a/b', '', ' /x', '/acesso', '/acesso/', '/acesso/sair', '/acesso?x=1', '/x/../acesso', '/healthz', '/healthz/x', `/${'a'.repeat(300)}`, null, undefined, 42, {}, []];
    for (const h of hostile) expect(safeNext(h), JSON.stringify(h)).toBe('/');
  });

  it('para QUALQUER caractere (U+0000–U+2FFF e alguns fora do plano básico) o resultado é ASCII seguro e da mesma origem', () => {
    const failures = [];
    const points = [];
    for (let cp = 0; cp <= 0x2fff; cp += 1) if (cp < 0xd800 || cp > 0xdfff) points.push(cp);
    points.push(0x1f600, 0xe0001, 0x10ffff);
    for (const cp of points) {
      const ch = String.fromCodePoint(cp);
      for (const input of [`/${ch}/evil.example`, `/a${ch}b`, `/${ch}${ch}/evil.example`, `${ch}/evil.example`, `/${ch}`, `/x?y=${ch}`]) {
        const out = safeNext(input);
        if (!sameOriginAscii(out)) failures.push(`U+${cp.toString(16)} em ${JSON.stringify(input)} → ${JSON.stringify(out)}`);
      }
    }
    expect(failures.slice(0, 5)).toEqual([]);
    expect(points.length).toBeGreaterThan(12000);
  });

  it('login válido com `next` hostil: SEMPRE 303 + cookie, Location na mesma origem em ASCII, nunca 500; log "login_ok" coerente', async () => {
    const { app, fresh } = await gatedApp();
    const hostile = ['/\t/evil.example', '/\t\t/evil.example', '/\n/evil.example', '/\r/evil.example', '/ /evil.example', '/​x', '/\u0001x', '/日本', '/a b', '/á', '//evil.example', '/\\evil.example', 'https://evil.example/', '/%09/evil.example', '/planejador?x=1', '/p%C3%A1gina'];
    for (const next of hostile) {
      const r = await call(app.base, '/acesso/entrar', { method: 'POST', headers: FORM, body: form({ convite: fresh.credential, next }) });
      expect(r.status, JSON.stringify(next)).toBe(303); // antes: 500 para U+200B, 0x01, CJK e U+2028
      expect(r.setCookie, JSON.stringify(next)).toHaveLength(1); // antes: 500 sem cookie
      const { location } = r.headers;
      expect(SAFE_ASCII.test(location), `Location ${JSON.stringify(location)}`).toBe(true);
      expect(new URL(location, app.base).origin, `origem de ${JSON.stringify(location)}`).toBe(app.base);
    }
    expect(app.logs.filter((l) => l.evento === 'login_ok')).toHaveLength(hostile.length); // um login_ok por cookie emitido (antes havia login_ok sem cookie)
    const ok = await call(app.base, '/acesso/entrar', { method: 'POST', headers: FORM, body: form({ convite: fresh.credential, next: '/planejador?x=1' }) });
    expect(ok.headers.location).toBe('/planejador?x=1'); // controle: o legítimo continua funcionando
  });

  it('GET /acesso?next=hostil: o campo oculto sai seguro; negação de caminho hostil gera `next` codificado e seguro', async () => {
    const { app } = await gatedApp();
    const page = await call(app.base, `/acesso?next=${encodeURIComponent('/\t/evil.example')}`);
    expect(page.status).toBe(200);
    expect(page.text.match(/name="next" value="([^"]*)"/)[1]).toBe('/');
    expect(page.text).not.toMatch(/value="[^"]*[\t\r\n][^"]*"/);
    const denied = await call(app.base, '/%09/evil.example', { headers: HTML });
    expect(denied.status).toBe(302);
    expect(SAFE_ASCII.test(denied.headers.location)).toBe(true);
    expect(new URL(denied.headers.location, app.base).origin).toBe(app.base);
  });

  it('a segurança do Location NÃO depende da CSP `form-action` (que antes era a única barreira, e só no Chromium)', async () => {
    const { app, fresh } = await gatedApp();
    const r = await call(app.base, '/acesso/entrar', { method: 'POST', headers: FORM, body: form({ convite: fresh.credential, next: '/\t/evil.example' }) });
    expect(r.headers.location).toBe('/'); // o valor em si já é seguro, sem contar com a CSP
    expect(r.headers['content-security-policy']).toMatch(/form-action 'self'/); // continua como defesa em profundidade
  });
});
