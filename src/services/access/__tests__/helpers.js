// Utilidades dos testes do acesso ao beta. Nenhuma credencial ou segredo fixo: tudo é gerado em tempo de execução.
import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createAppServer } from '../../../../server.mjs';
import { createConfigProvider } from '../config.js';
import { createAccessGate } from '../gate.js';
import { createInvite } from '../invites.js';

/** Limites ALTOS por padrão nos testes (muitos logins seguidos da mesma origem); cada teste de limite os baixa explicitamente. */
export const HIGH_LIMITS = { BETA_LOGIN_ORIGIN_PER_MINUTE: '600', BETA_LOGIN_ORIGIN_BURST: '100', BETA_LOGIN_GLOBAL_PER_MINUTE: '1200', BETA_LOGIN_GLOBAL_BURST: '600' };

export const newSecret = () => randomBytes(48).toString('base64url');

/** Chamada HTTP crua (sem redirecionamento automático, sem keep-alive) que expõe todos os cabeçalhos, inclusive Set-Cookie. */
export function call(base, reqPath, { method = 'GET', headers = {}, body } = {}) {
  const url = new URL(reqPath, base);
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: url.hostname, port: url.port, path: url.pathname + url.search, method, agent: false, headers: { ...(body ? { 'content-length': Buffer.byteLength(body) } : {}), ...headers } },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, setCookie: res.headers['set-cookie'] ?? [], text: Buffer.concat(chunks).toString('utf8') }));
      },
    );
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

export const FORM = { 'content-type': 'application/x-www-form-urlencoded' };
export const HTML = { accept: 'text/html,application/xhtml+xml' };
export const form = (fields) => new URLSearchParams(fields).toString();
export const cookiePair = (res) => (res.setCookie[0] ?? '').split(';')[0];

/** Sobe um servidor de verdade (createAppServer) com o portão ligado, relógio simulado e registro de logs em memória. */
export async function startApp({ invites, patch = {} } = {}) {
  const secret = newSecret();
  const list = invites ?? [(await createInvite({ id: 'p01' })).entry];
  const env = { BETA_ACCESS_SECRET: secret, BETA_ACCESS_INVITES: JSON.stringify(list), BETA_SESSION_TTL_HOURS: '2', ...HIGH_LIMITS, ...patch };
  const clock = { now: Date.UTC(2026, 11, 1, 12, 0, 0) };
  const logs = [];
  const dist = await mkdtemp(path.join(os.tmpdir(), 'pm-access-'));
  await mkdir(path.join(dist, 'assets'));
  await writeFile(path.join(dist, 'index.html'), '<!doctype html><title>APP-PRIVADO</title>');
  await writeFile(path.join(dist, 'assets', 'app.js'), 'console.log("bundle-privado")');
  const calls = { echo: 0 };
  const handlers = {
    echo: async () => {
      calls.echo += 1;
      return new Response(JSON.stringify({ ok: true }), { headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=900' } });
    },
  };
  const access = createAccessGate(createConfigProvider(env), { now: () => clock.now, log: (evento, fields = {}) => logs.push({ evento, ...fields }) });
  const server = createAppServer({ distDir: dist, routes: { '/api/echo': 'echo' }, loadHandler: async (key) => handlers[key], access });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  return { base, env, secret, clock, logs, calls, close: () => new Promise((resolve) => server.close(resolve)) };
}

/** Faz login (formulário) e devolve { res, cookie }. */
export async function login(app, credential, headers = {}) {
  const res = await call(app.base, '/acesso/entrar', { method: 'POST', headers: { ...FORM, ...headers }, body: form({ convite: credential }) });
  return { res, cookie: cookiePair(res) };
}
