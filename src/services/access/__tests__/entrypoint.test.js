// Testa a ENTRADA REAL (`node server.mjs`), não só o createAppServer: o portão precisa estar ligado e falhar fechado.
import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { FORM, HTML, call, cookiePair, form, newSecret } from './helpers.js';
import { createInvite } from '../invites.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
let child;
afterEach(async () => {
  if (child && child.exitCode === null) {
    child.kill('SIGKILL');
    await new Promise((resolve) => child.once('exit', resolve));
  }
  child = null;
});

const freePort = () =>
  new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });

async function boot(extraEnv) {
  const port = await freePort();
  // Ambiente mínimo e explícito: nada do ambiente real (nem chaves) chega ao processo de teste.
  child = spawn(process.execPath, ['server.mjs'], { cwd: ROOT, env: { PATH: process.env.PATH, PORT: String(port), ...extraEnv }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (out += d));
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`servidor não subiu: ${out}`)), 10_000);
    const poll = setInterval(() => {
      if (out.includes('Pobre Mochileiro em')) {
        clearTimeout(timer);
        clearInterval(poll);
        resolve();
      }
    }, 50);
  });
  return { base: `http://127.0.0.1:${port}`, output: () => out };
}

describe('entrada real do servidor (npm start)', () => {
  it('SEM configuração de acesso: fecha tudo (503), menos /healthz, e avisa no log sem imprimir valores', async () => {
    const s = await boot({});
    expect((await call(s.base, '/healthz')).text).toBe('ok');
    expect((await call(s.base, '/', { headers: HTML })).status).toBe(503);
    expect((await call(s.base, '/acesso')).status).toBe(503);
    expect((await call(s.base, '/api/flights?origin=GRU&destination=LIS')).status).toBe(503);
    expect(s.output()).toMatch(/ATENÇÃO: configuração de acesso ausente ou inválida \(BETA_ACCESS_SECRET ausente\)/);
  });

  it('configuração INVÁLIDA (segredo fraco): também fecha tudo', async () => {
    const s = await boot({ BETA_ACCESS_SECRET: 'curto', BETA_ACCESS_INVITES: '[]' });
    expect((await call(s.base, '/', { headers: HTML })).status).toBe(503);
    expect((await call(s.base, '/healthz')).status).toBe(200);
  });

  it('com configuração válida: bloqueia sem sessão, autentica e deixa a rota real da API responder', async () => {
    const { credential, entry } = await createInvite({ id: 'p01' });
    const secret = newSecret();
    const s = await boot({ BETA_ACCESS_SECRET: secret, BETA_ACCESS_INVITES: JSON.stringify([entry]) });
    expect(s.output()).toMatch(/Acesso ao beta ativo: 1 convite\(s\) ativo\(s\)/);
    expect((await call(s.base, '/', { headers: HTML })).status).toBe(302);
    expect((await call(s.base, '/api/flights?origin=GRU&destination=LIS')).status).toBe(401);
    expect((await call(s.base, '/api/stays?q=Lisboa')).status).toBe(401);
    expect((await call(s.base, '/api/chat', { method: 'POST', body: '{}' })).status).toBe(401);

    const res = await call(s.base, '/acesso/entrar', { method: 'POST', headers: FORM, body: form({ convite: credential }) });
    expect(res.status).toBe(303);
    expect(res.setCookie[0]).toMatch(/Secure/); // Secure por padrão
    const cookie = cookiePair(res);
    expect((await call(s.base, '/acesso/sessao', { headers: { cookie } })).status).toBe(200);
    // passou pelo portão e chegou à função real (sem chave de voos configurada ela responde 503 "não configurados", não 401)
    const api = await call(s.base, '/api/flights?origin=GRU&destination=LIS', { headers: { cookie } });
    expect(api.status).toBe(503);
    expect(api.text).toMatch(/voos não configurados/);
    // o segredo e a credencial nunca aparecem no log do processo
    expect(s.output()).not.toContain(secret);
    expect(s.output()).not.toContain(credential.split('.')[1]);
  });
});
