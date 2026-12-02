import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createSessionCodec } from '../session.js';
import { createInvite } from '../invites.js';
import { FORM, HTML, call, cookiePair, form, login, newSecret, startApp } from './helpers.js';

let A; // convite p01
let B; // convite p02
beforeAll(async () => {
  A = await createInvite({ id: 'p01' });
  B = await createInvite({ id: 'p02' });
});

let app;
const start = async (opts = {}) => {
  app = await startApp({ invites: [A.entry, B.entry], ...opts });
  return app;
};
afterEach(async () => {
  if (app) await app.close();
  app = null;
});

describe('1–2. sem sessão: páginas e APIs privadas são bloqueadas no servidor', () => {
  beforeEach(() => start());

  it('página privada: redireciona ao acesso e NÃO entrega o app', async () => {
    for (const p of ['/', '/planejador', '/rota/qualquer']) {
      const res = await call(app.base, p, { headers: HTML });
      expect(res.status).toBe(302);
      expect(res.headers.location).toMatch(/^\/acesso\?next=/);
      expect(res.text).not.toMatch(/APP-PRIVADO/);
    }
    expect((await call(app.base, '/', { method: 'HEAD', headers: HTML })).status).toBe(302);
  });

  it('assets, manifesto e arquivos inexistentes: 401 JSON (nada do bundle, e sem revelar o que existe)', async () => {
    for (const p of ['/assets/app.js', '/index.html', '/manifest.webmanifest', '/sw.js', '/nao-existe.png']) {
      const res = await call(app.base, p);
      expect(res.status, p).toBe(401);
      expect(res.headers['content-type']).toMatch(/json/);
      expect(res.text).not.toMatch(/bundle-privado|APP-PRIVADO/);
    }
  });

  it('API privada: 401 JSON, a função NUNCA é chamada, qualquer método e mesmo pedindo HTML', async () => {
    for (const [method, p, headers] of [['GET', '/api/echo', {}], ['POST', '/api/echo', {}], ['GET', '/api/echo?x=1', HTML], ['GET', '/api/inexistente', {}], ['DELETE', '/api/echo', {}]]) {
      const res = await call(app.base, p, { method, headers, body: method === 'POST' ? '{}' : undefined });
      expect(res.status, `${method} ${p}`).toBe(401);
      expect(res.headers['content-type']).toMatch(/json/);
      expect(JSON.parse(res.text).error).toBe('acesso_restrito');
    }
    expect(app.calls.echo).toBe(0);
  });
});

describe('3–6. login e sessão', () => {
  beforeEach(() => start());

  it('login com credencial válida (formulário): 303, cookie e acesso ao app e à API', async () => {
    const { res, cookie } = await login(app, A.credential);
    expect(res.status).toBe(303);
    expect(res.headers.location).toBe('/');
    expect(cookie).toMatch(/^__Host-pm_beta=v1\./);
    const page = await call(app.base, '/', { headers: { ...HTML, cookie } });
    expect(page.status).toBe(200);
    expect(page.text).toMatch(/APP-PRIVADO/);
    const api = await call(app.base, '/api/echo', { headers: { cookie } });
    expect(api.status).toBe(200);
    expect(JSON.parse(api.text)).toEqual({ ok: true });
    expect(app.calls.echo).toBe(1);
  });

  it('login com credencial válida (JSON) e caixa diferente no identificador', async () => {
    const res = await call(app.base, '/acesso/entrar', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ convite: A.credential.replace(/^p01/, 'P01') }) });
    expect(res.status).toBe(200);
    expect(JSON.parse(res.text).ok).toBe(true);
    expect(res.setCookie).toHaveLength(1);
  });

  it('credencial inválida: 401, sem cookie, e a tela volta com a mensagem genérica', async () => {
    const { res } = await login(app, `p01.${'x'.repeat(27)}`);
    expect(res.status).toBe(401);
    expect(res.setCookie).toHaveLength(0);
    expect(res.text).toMatch(/Convite inválido ou expirado/);
  });

  it('a resposta NÃO revela se o convite existe: inexistente, token errado, malformada e vazia são idênticas', async () => {
    const shape = async (body) => {
      const r = await call(app.base, '/acesso/entrar', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      return { status: r.status, text: r.text, cookies: r.setCookie.length, cache: r.headers['cache-control'] };
    };
    const results = [
      await shape({ convite: `zz99.${'a'.repeat(27)}` }), // convite que não existe
      await shape({ convite: `p01.${'a'.repeat(27)}` }), // convite que existe, token errado
      await shape({ convite: 'semponto' }), // malformada
      await shape({ convite: '' }), // vazia
      await shape({}), // sem o campo
    ];
    for (const r of results) expect(r).toEqual(results[0]);
    expect(results[0].status).toBe(401);
    expect(results[0].text).not.toMatch(/existe|inexistente|p01|zz99/);
  });

  it('sessão válida: /acesso/sessao informa o convite (sem listar convidados) e /acesso mostra "já está dentro"', async () => {
    const { cookie } = await login(app, A.credential);
    const s = await call(app.base, '/acesso/sessao', { headers: { cookie } });
    expect(s.status).toBe(200);
    const body = JSON.parse(s.text);
    expect(body).toMatchObject({ autenticado: true, convite: 'p01' });
    expect(JSON.stringify(body)).not.toMatch(/p02/);
    expect((await call(app.base, '/acesso', { headers: { cookie } })).text).toMatch(/Você já está dentro/);
  });
});

describe('7–8. expiração e adulteração', () => {
  beforeEach(() => start());

  it('sessão expirada (2 h): volta a ser bloqueada', async () => {
    const { cookie } = await login(app, A.credential);
    expect((await call(app.base, '/api/echo', { headers: { cookie } })).status).toBe(200);
    app.clock.now += 2 * 3600 * 1000 + 1000;
    expect((await call(app.base, '/api/echo', { headers: { cookie } })).status).toBe(401);
    expect((await call(app.base, '/', { headers: { ...HTML, cookie } })).status).toBe(302);
    expect((await call(app.base, '/acesso/sessao', { headers: { cookie } })).status).toBe(401);
  });

  it('assinatura adulterada, payload trocado, outro segredo e lixo são recusados', async () => {
    const { cookie } = await login(app, A.credential);
    const [name, value] = [cookie.split('=')[0], cookie.slice(cookie.indexOf('=') + 1)];
    const [v, body, sig] = value.split('.');
    const flip = (s) => (s[0] === 'A' ? 'B' : 'A') + s.slice(1); // primeiro caractere: altera de fato os bytes
    const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, 'base64url')), i: 'p02' })).toString('base64url');
    const nowSec = Math.floor(app.clock.now / 1000);
    const otherSecret = createSessionCodec(newSecret()).sign({ id: 'p01', fp: 'x', iat: nowSec, exp: nowSec + 3600 });
    const bad = [`${v}.${body}.${flip(sig)}`, `${v}.${forged}.${sig}`, otherSecret, 'v1.abc.def', 'lixo', `${v}.${body}`, `${v}.${body}.${sig}.extra`];
    for (const candidate of bad) {
      const res = await call(app.base, '/api/echo', { headers: { cookie: `${name}=${candidate}` } });
      expect(res.status, candidate.slice(0, 24)).toBe(401);
    }
    expect((await call(app.base, '/api/echo', { headers: { cookie: cookie } })).status).toBe(200); // o original continua válido
  });
});

describe('9. logout', () => {
  beforeEach(() => start());

  it('limpa o cookie e a sessão capturada deixa de valer', async () => {
    const { cookie } = await login(app, A.credential);
    const out = await call(app.base, '/acesso/sair', { method: 'POST', headers: { ...FORM, cookie }, body: '' });
    expect(out.status).toBe(303);
    expect(out.setCookie[0]).toMatch(/Max-Age=0/);
    expect(out.setCookie[0]).toMatch(/Expires=Thu, 01 Jan 1970/);
    // reaproveitar o cookie antigo (capturado) não funciona
    expect((await call(app.base, '/api/echo', { headers: { cookie } })).status).toBe(401);
    expect((await call(app.base, '/acesso/sessao', { headers: { cookie } })).status).toBe(401);
    // e um novo login continua possível
    const again = await login(app, A.credential);
    expect((await call(app.base, '/api/echo', { headers: { cookie: again.cookie } })).status).toBe(200);
  });

  it('logout sem sessão não falha; GET no logout é recusado', async () => {
    expect((await call(app.base, '/acesso/sair', { method: 'POST', headers: FORM, body: '' })).status).toBe(303);
    expect((await call(app.base, '/acesso/sair')).status).toBe(405);
  });
});

describe('10–12. revogação individual', () => {
  beforeEach(() => start());
  const only = (...invites) => JSON.stringify(invites.map((i) => i.entry));

  it('convite removido da lista: login deixa de funcionar (mensagem genérica)', async () => {
    expect((await login(app, A.credential)).res.status).toBe(303);
    app.env.BETA_ACCESS_INVITES = only(B);
    const { res } = await login(app, A.credential);
    expect(res.status).toBe(401);
    expect(res.setCookie).toHaveLength(0);
  });

  it('sessão emitida antes continua válida até o convite ser revogado — e deixa de valer na hora, sem esperar o cookie vencer', async () => {
    const { cookie } = await login(app, A.credential);
    expect((await call(app.base, '/api/echo', { headers: { cookie } })).status).toBe(200);
    app.env.BETA_ACCESS_INVITES = only(B); // revogação
    expect((await call(app.base, '/api/echo', { headers: { cookie } })).status).toBe(401);
    expect((await call(app.base, '/', { headers: { ...HTML, cookie } })).status).toBe(302);
    expect((await call(app.base, '/acesso/sessao', { headers: { cookie } })).status).toBe(401);
  });

  it('revogar A não afeta B (nem a sessão de B, nem novos logins de B)', async () => {
    const a = await login(app, A.credential);
    const b = await login(app, B.credential);
    app.env.BETA_ACCESS_INVITES = only(B);
    expect((await call(app.base, '/api/echo', { headers: { cookie: a.cookie } })).status).toBe(401);
    expect((await call(app.base, '/api/echo', { headers: { cookie: b.cookie } })).status).toBe(200);
    expect((await login(app, B.credential)).res.status).toBe(303);
  });

  it('desativar (disabled:true) revoga como remover', async () => {
    const { cookie } = await login(app, A.credential);
    app.env.BETA_ACCESS_INVITES = JSON.stringify([{ ...A.entry, disabled: true }, B.entry]);
    expect((await call(app.base, '/api/echo', { headers: { cookie } })).status).toBe(401);
    expect((await login(app, A.credential)).res.status).toBe(401);
  });

  it('convite com data de validade vencida deixa de valer; a sessão nunca passa da validade do convite', async () => {
    const soon = new Date(app.clock.now + 30 * 60 * 1000).toISOString();
    app.env.BETA_ACCESS_INVITES = JSON.stringify([{ ...A.entry, expires: soon }, B.entry]);
    const { res, cookie } = await login(app, A.credential);
    expect(res.status).toBe(303);
    expect(res.setCookie[0]).toMatch(/Max-Age=1800/); // limitada pelo convite (2 h de sessão → 30 min)
    app.clock.now += 31 * 60 * 1000;
    expect((await call(app.base, '/api/echo', { headers: { cookie } })).status).toBe(401);
    expect((await login(app, A.credential)).res.status).toBe(401);
  });

  it('renovar o convite (novo verificador para o mesmo id) invalida credencial e sessões antigas', async () => {
    const old = await login(app, A.credential);
    const renewed = await createInvite({ id: 'p01' });
    app.env.BETA_ACCESS_INVITES = JSON.stringify([renewed.entry, B.entry]);
    expect((await call(app.base, '/api/echo', { headers: { cookie: old.cookie } })).status).toBe(401);
    expect((await login(app, A.credential)).res.status).toBe(401);
    const fresh = await login(app, renewed.credential);
    expect(fresh.res.status).toBe(303);
    expect((await call(app.base, '/api/echo', { headers: { cookie: fresh.cookie } })).status).toBe(200);
  });

  it('lista vazia fecha o beta a todos', async () => {
    const { cookie } = await login(app, A.credential);
    app.env.BETA_ACCESS_INVITES = '[]';
    expect((await call(app.base, '/api/echo', { headers: { cookie } })).status).toBe(401);
    expect((await login(app, B.credential)).res.status).toBe(401);
  });
});

describe('13. tentativas repetidas (limites por origem e globais; sem bloqueio por convite)', () => {
  const PROXY = { BETA_TRUST_PROXY_HOPS: '1', BETA_TRUSTED_PROXIES: '127.0.0.1' }; // o par TCP dos testes é 127.0.0.1: origens distintas via X-Forwarded-For
  const from = (ip) => ({ 'x-forwarded-for': ip });
  const wrong = (id = 'p01') => `${id}.${'z'.repeat(27)}`;

  it('a origem que estoura a rajada recebe 429 + Retry-After; outra origem autentica normalmente; a própria origem volta sozinha', async () => {
    await start({ patch: { ...PROXY, BETA_LOGIN_ORIGIN_BURST: '3', BETA_LOGIN_ORIGIN_PER_MINUTE: '6' } });
    for (let i = 0; i < 3; i += 1) expect((await login(app, wrong(), from('203.0.113.7'))).res.status).toBe(401);
    const limited = await login(app, wrong(), from('203.0.113.7'));
    expect(limited.res.status).toBe(429);
    expect(limited.res.headers['retry-after']).toBe('10'); // 6/min = uma ficha a cada 10 s
    expect(limited.res.setCookie).toHaveLength(0);
    expect(limited.res.text).toMatch(/Muitas tentativas/);
    expect((await login(app, A.credential, from('198.51.100.20'))).res.status).toBe(303); // outra origem não é afetada
    app.clock.now += 10_100;
    expect((await login(app, A.credential, from('203.0.113.7'))).res.status).toBe(303); // sem bloqueio: o tempo devolve a ficha
  });

  it('as falhas de um atacante num convite CONHECIDO não impedem o convidado legítimo (não existe bloqueio por convite)', async () => {
    await start({ patch: { ...PROXY, BETA_LOGIN_ORIGIN_BURST: '5' } });
    for (let i = 0; i < 20; i += 1) await login(app, wrong('p01'), from('203.0.113.7')); // o atacante martela o p01
    expect((await login(app, A.credential, from('198.51.100.20'))).res.status).toBe(303);
    expect((await login(app, B.credential, from('198.51.100.21'))).res.status).toBe(303);
  });

  it('freio global: ids inexistentes de várias origens esgotam a rajada global, igual para qualquer id; recupera sozinho em segundos', async () => {
    await start({ patch: { ...PROXY, BETA_LOGIN_GLOBAL_BURST: '4', BETA_LOGIN_GLOBAL_PER_MINUTE: '60' } });
    const statuses = [];
    for (let i = 0; i < 6; i += 1) statuses.push((await login(app, `q${i}x.${'a'.repeat(27)}`, from(`192.0.2.${i + 1}`))).res.status);
    expect(statuses).toEqual([401, 401, 401, 401, 429, 429]);
    app.clock.now += 2_000; // 60/min = uma ficha por segundo
    expect((await login(app, A.credential, from('192.0.2.200'))).res.status).toBe(303);
  });

  it('X-Forwarded-For é ignorado por padrão; só vale com saltos E lista de proxies confiáveis E o par TCP nessa lista', async () => {
    const hammer = async () => {
      const codes = [];
      for (let i = 0; i < 4; i += 1) codes.push((await login(app, wrong(`u${i}u`), from(`10.0.0.${i}`))).res.status);
      return codes;
    };
    await start({ patch: { BETA_LOGIN_ORIGIN_BURST: '3' } }); // padrão: ignora o cabeçalho → uma única origem (o socket)
    expect(await hammer()).toEqual([401, 401, 401, 429]);
    await app.close();
    await start({ patch: { ...PROXY, BETA_LOGIN_ORIGIN_BURST: '3' } }); // confiável: cada valor do cabeçalho é uma origem
    expect(await hammer()).toEqual([401, 401, 401, 401]);
    await app.close();
    await start({ patch: { BETA_TRUST_PROXY_HOPS: '1', BETA_LOGIN_ORIGIN_BURST: '3' } }); // saltos SEM lista: ignorado
    expect(await hammer()).toEqual([401, 401, 401, 429]);
    await app.close();
    await start({ patch: { BETA_TRUST_PROXY_HOPS: '1', BETA_TRUSTED_PROXIES: '10.9.0.0/16', BETA_LOGIN_ORIGIN_BURST: '3' } }); // par TCP fora da lista: ignorado
    expect(await hammer()).toEqual([401, 401, 401, 429]);
  });
});

describe('14. atributos de segurança do cookie', () => {
  it('HttpOnly, Secure, SameSite=Lax, Path=/, expiração explícita e prefixo __Host-', async () => {
    await start();
    const { res } = await login(app, A.credential);
    const c = res.setCookie[0];
    expect(c).toMatch(/^__Host-pm_beta=v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+;/);
    expect(c).toMatch(/; HttpOnly/);
    expect(c).toMatch(/; Secure/);
    expect(c).toMatch(/; SameSite=Lax/);
    expect(c).toMatch(/; Path=\//);
    expect(c).toMatch(/; Max-Age=7200/);
    expect(c).toMatch(/; Expires=\w{3}, \d{2} \w{3} \d{4}/);
    expect(c).not.toMatch(/Domain=/i);
    expect(c).not.toMatch(new RegExp(A.credential.split('.')[1])); // a credencial nunca vai no cookie
  });

  it('o cookie que limpa a sessão tem os mesmos atributos de segurança', async () => {
    await start();
    const { cookie } = await login(app, A.credential);
    const out = await call(app.base, '/acesso/sair', { method: 'POST', headers: { ...FORM, cookie }, body: '' });
    expect(out.setCookie[0]).toMatch(/HttpOnly/);
    expect(out.setCookie[0]).toMatch(/Secure/);
    expect(out.setCookie[0]).toMatch(/SameSite=Lax/);
    expect(out.setCookie[0]).toMatch(/Path=\//);
  });

  it('só em teste local (BETA_COOKIE_INSECURE=1) o Secure e o prefixo saem', async () => {
    await start({ patch: { BETA_COOKIE_INSECURE: '1' } });
    const { res, cookie } = await login(app, A.credential);
    expect(res.setCookie[0]).toMatch(/^pm_beta=/);
    expect(res.setCookie[0]).not.toMatch(/Secure/);
    expect(res.setCookie[0]).toMatch(/HttpOnly/);
    expect((await call(app.base, '/api/echo', { headers: { cookie } })).status).toBe(200);
  });
});

describe('15. rotas públicas mínimas', () => {
  beforeEach(() => start());

  it('/healthz responde sem sessão (a plataforma precisa dele)', async () => {
    const res = await call(app.base, '/healthz');
    expect(res.status).toBe(200);
    expect(res.text).toBe('ok');
  });

  it('/acesso carrega sem sessão, é uma página do servidor (não do app) e vem protegida e sem cache', async () => {
    const res = await call(app.base, '/acesso');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/html/);
    expect(res.text).toMatch(/action="\/acesso\/entrar"/);
    expect(res.text).not.toMatch(/APP-PRIVADO|<script/);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(res.headers['content-security-policy']).toMatch(/frame-ancestors 'none'/);
    expect(res.headers['content-security-policy']).toMatch(/form-action 'self'/);
    expect(res.setCookie).toHaveLength(0);
  });

  it('POST /acesso/entrar é alcançável sem sessão; /acesso/sessao sem sessão é 401; métodos errados dão 405', async () => {
    expect((await login(app, `p01.${'a'.repeat(27)}`)).res.status).toBe(401);
    expect((await call(app.base, '/acesso/sessao')).status).toBe(401);
    expect((await call(app.base, '/acesso/entrar')).status).toBe(405);
    expect((await call(app.base, '/acesso', { method: 'POST', headers: FORM, body: '' })).status).toBe(405);
  });

  it('não existe endpoint público que liste convidados ou valide credencial por GET', async () => {
    for (const p of ['/acesso/convites', '/acesso/lista', '/acesso/validar?convite=p01', '/acesso/entrar?convite=p01.x']) {
      const res = await call(app.base, p);
      expect([401, 405]).toContain(res.status);
    }
  });

  it('o redirecionamento do login só vai para caminho local (sem redirecionamento aberto)', async () => {
    const go = async (next) => (await call(app.base, '/acesso/entrar', { method: 'POST', headers: FORM, body: form({ convite: A.credential, next }) })).headers.location;
    expect(await go('/planejador?x=1')).toBe('/planejador?x=1');
    for (const evil of ['//evil.example', 'https://evil.example', '/\\evil.example', '/acesso', '/acesso/sair', 'javascript:alert(1)', '/a\r\nset-cookie: x=1']) expect(await go(evil)).toBe('/');
  });
});

describe('proteção contra requisição entre sites (CSRF)', () => {
  beforeEach(() => start());

  it('login e logout vindos de outra origem são recusados e não emitem cookie', async () => {
    const evil = await call(app.base, '/acesso/entrar', { method: 'POST', headers: { ...FORM, origin: 'https://evil.example' }, body: form({ convite: A.credential }) });
    expect(evil.status).toBe(403);
    expect(evil.setCookie).toHaveLength(0);
    const site = await call(app.base, '/acesso/entrar', { method: 'POST', headers: { ...FORM, 'sec-fetch-site': 'cross-site' }, body: form({ convite: A.credential }) });
    expect(site.status).toBe(403);
    const nul = await call(app.base, '/acesso/entrar', { method: 'POST', headers: { ...FORM, origin: 'null' }, body: form({ convite: A.credential }) });
    expect(nul.status).toBe(403);
    const { cookie } = await login(app, A.credential);
    const out = await call(app.base, '/acesso/sair', { method: 'POST', headers: { ...FORM, cookie, origin: 'https://evil.example' }, body: '' });
    expect(out.status).toBe(403);
    expect((await call(app.base, '/api/echo', { headers: { cookie } })).status).toBe(200); // a sessão não foi encerrada
  });

  it('tela de acesso não impõe política de referrer que faça o navegador enviar "Origin: null" no próprio formulário', async () => {
    const page = await call(app.base, '/acesso');
    expect(page.text).not.toMatch(/name="referrer"/i);
    const sameOriginNull = await call(app.base, '/acesso/entrar', { method: 'POST', headers: { ...FORM, origin: 'null', 'sec-fetch-site': 'same-origin' }, body: form({ convite: A.credential }) });
    expect(sameOriginNull.status).toBe(303); // confirmado por Sec-Fetch-Site
  });

  it('a mesma origem é aceita', async () => {
    const res = await call(app.base, '/acesso/entrar', { method: 'POST', headers: { ...FORM, origin: app.base, 'sec-fetch-site': 'same-origin' }, body: form({ convite: A.credential }) });
    expect(res.status).toBe(303);
  });

  it('corpo grande demais e formato não suportado são recusados', async () => {
    expect((await call(app.base, '/acesso/entrar', { method: 'POST', headers: FORM, body: form({ convite: 'x'.repeat(5000) }) })).status).toBe(413);
    expect((await call(app.base, '/acesso/entrar', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: 'p01.x' })).status).toBe(415);
    expect((await call(app.base, '/acesso/entrar', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{nao-json' })).status).toBe(415);
  });
});

describe('16. APIs privadas nunca devolvem o HTML do app como sucesso', () => {
  beforeEach(() => start());

  it('sem sessão: nenhuma rota /api/* responde 2xx nem HTML', async () => {
    for (const p of ['/api/echo', '/api/inexistente', '/api/', '/api/echo/x', '/api%2Fecho', '/api/..%2findex.html', '/api//echo']) {
      const res = await call(app.base, p, { headers: { accept: 'application/json' } });
      expect(res.status, p).toBeGreaterThanOrEqual(400);
      expect(res.headers['content-type'] ?? '', p).not.toMatch(/html/);
      expect(res.text, p).not.toMatch(/APP-PRIVADO/);
    }
  });

  it('com sessão: a API devolve JSON; rota inexistente é 404 JSON (não o index.html)', async () => {
    const { cookie } = await login(app, A.credential);
    const ok = await call(app.base, '/api/echo', { headers: { cookie } });
    expect(ok.headers['content-type']).toMatch(/json/);
    const missing = await call(app.base, '/api/inexistente', { headers: { cookie } });
    expect(missing.status).toBe(404);
    expect(missing.headers['content-type']).toMatch(/json/);
    expect(missing.text).not.toMatch(/APP-PRIVADO/);
  });
});

describe('cache privado e configuração', () => {
  it('com o portão ativo nada é "public": assets e APIs ficam privados e variam por cookie', async () => {
    await start();
    const { cookie } = await login(app, A.credential);
    const asset = await call(app.base, '/assets/app.js', { headers: { cookie } });
    expect(asset.status).toBe(200);
    expect(asset.headers['cache-control']).toMatch(/private/);
    expect(asset.headers['cache-control']).not.toMatch(/public/);
    expect(asset.headers.vary).toMatch(/Cookie/i);
    const api = await call(app.base, '/api/echo', { headers: { cookie } });
    expect(api.headers['cache-control']).toBe('private, max-age=900');
  });

  it('configuração ausente ou inválida FECHA tudo (503), menos /healthz', async () => {
    for (const patch of [{ BETA_ACCESS_SECRET: '' }, { BETA_ACCESS_SECRET: 'curto' }, { BETA_ACCESS_INVITES: 'nao-json' }, { BETA_ACCESS_INVITES: '' }]) {
      await start({ patch });
      expect((await call(app.base, '/healthz')).status).toBe(200);
      expect((await call(app.base, '/', { headers: HTML })).status).toBe(503);
      expect((await call(app.base, '/api/echo')).status).toBe(503);
      expect((await call(app.base, '/acesso')).status).toBe(503);
      expect((await call(app.base, '/acesso/entrar', { method: 'POST', headers: FORM, body: form({ convite: A.credential }) })).status).toBe(503);
      expect(app.calls.echo).toBe(0);
      await app.close();
      app = null;
    }
  });

  it('nenhum log contém credencial, segredo, cookie ou verificador', async () => {
    await start();
    const { cookie } = await login(app, A.credential);
    await login(app, `p01.${'w'.repeat(27)}`);
    await login(app, 'lixo-qualquer-senha');
    await call(app.base, '/acesso/sair', { method: 'POST', headers: { ...FORM, cookie }, body: '' });
    const dump = JSON.stringify(app.logs);
    for (const secret of [A.credential, A.credential.split('.')[1], app.secret, cookie.split('=')[1], A.entry.hash, A.entry.salt, 'lixo-qualquer-senha', 'w'.repeat(27)]) expect(dump).not.toContain(secret);
    expect(app.logs.map((l) => l.evento)).toEqual(expect.arrayContaining(['login_ok', 'login_falhou', 'logout']));
    expect(app.logs.find((l) => l.evento === 'login_falhou')).toEqual({ evento: 'login_falhou' }); // sem id tentado
  });
});
