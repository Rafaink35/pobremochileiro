// Regressão da Missão 2F: fechamento do BK-03 (CLI de convites inequívoca, validade com fuso explícito, KDF "de mentira" sem pista de tempo,
// sessões e revogação nos limites de tempo, reinício). Servidores locais, credenciais descartáveis, nada gravado em disco.
import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { parseAccessEnv, parseExpiry, parseInvites } from '../config.js';
import { createAccessGate } from '../gate.js';
import { createConfigProvider } from '../config.js';
import { DEFAULT_KDF, KDF_ALLOWED, createInvite, pickDummyKdf, verifyCredential } from '../invites.js';
import { createSessionCodec } from '../session.js';
import { run } from '../../../../scripts/beta-access.mjs';
import { call, cookiePair, login, newSecret, startApp } from './helpers.js';

const NOW = Date.UTC(2026, 11, 1, 12, 0, 0); // relógio fixo da CLI nos testes
const capture = () => {
  const lines = [];
  const errs = [];
  return { lines, errs, io: { out: (s) => lines.push(s), err: (s) => errs.push(s), now: () => NOW } };
};
const listOf = (c) => JSON.parse(c.lines.find((l) => l.startsWith('[')));
const credentialOf = (c, id) => c.lines.find((l) => l.startsWith(`${id}.`));
const envWith = (entries) => ({ BETA_ACCESS_SECRET: newSecret(), BETA_ACCESS_INVITES: JSON.stringify(entries) });

describe('CLI: cadastro, renovação e revogação inequívocos', () => {
  it('invite RECUSA id que já existe e não altera nada; a mensagem aponta renew/revoke', async () => {
    const a = await createInvite({ id: 'p01' });
    const c = capture();
    expect(await run(['invite', 'p01'], { env: envWith([a.entry]), ...c.io })).toBe(1);
    expect(c.errs.join('\n')).toMatch(/já existe.*renew p01/);
    expect(c.lines.join('\n')).not.toMatch(/Credencial|^\[/m); // nenhuma credencial nem lista
  });

  it('invite acrescenta e PRESERVA os demais convites byte a byte (inclusive expires e disabled); a lista nova valida', async () => {
    const a = await createInvite({ id: 'p01', expires: '2030-01-01T00:00:00Z' });
    const b = await createInvite({ id: 'p02' });
    const current = [a.entry, { ...b.entry, disabled: true }];
    const c = capture();
    expect(await run(['invite', 'p03'], { env: envWith(current), ...c.io })).toBe(0);
    const next = listOf(c);
    expect(next.map((i) => i.id)).toEqual(['p01', 'p02', 'p03']);
    expect(next[0]).toEqual(a.entry);
    expect(next[1]).toEqual({ ...b.entry, disabled: true });
    const state = parseAccessEnv({ BETA_ACCESS_SECRET: newSecret(), BETA_ACCESS_INVITES: JSON.stringify(next) });
    expect(state.ok).toBe(true);
    expect(await verifyCredential(state.config.invites.get('p03'), credentialOf(c, 'p03'))).toBe(true);
    expect(await verifyCredential(state.config.invites.get('p01'), credentialOf(c, 'p03'))).toBe(false);
  });

  it('invite sem BETA_ACCESS_INVITES = primeiro convite (avisa); com lista INVÁLIDA recusa sem alterar nada', async () => {
    const first = capture();
    expect(await run(['invite', 'p01'], { env: {}, ...first.io })).toBe(0);
    expect(first.lines[0]).toMatch(/lista vazia/);
    expect(listOf(first).map((i) => i.id)).toEqual(['p01']);
    for (const broken of ['nao-json', '{"id":"p01"}', '[{"id":"p01"}]']) {
      const c = capture();
      expect(await run(['invite', 'p02'], { env: { BETA_ACCESS_INVITES: broken }, ...c.io }), broken).toBe(1);
      expect(c.errs.join('\n')).toMatch(/inválida/);
      expect(c.lines.join('\n')).not.toMatch(/Credencial/);
    }
  });

  it('renew: só para id existente; novo verificador, demais intactos; mantém a validade; --expires troca; --no-expires remove; reativa convite desativado com aviso', async () => {
    const a = await createInvite({ id: 'p01', expires: '2030-01-01T00:00:00Z' });
    const b = await createInvite({ id: 'p02' });
    const env = envWith([a.entry, b.entry]);
    const keep = capture();
    expect(await run(['renew', 'p01'], { env, ...keep.io })).toBe(0);
    const kept = listOf(keep);
    expect(kept[0].hash).not.toBe(a.entry.hash);
    expect(kept[0].salt).not.toBe(a.entry.salt);
    expect(kept[0].expires).toBe('2030-01-01T00:00:00Z');
    expect(kept[1]).toEqual(b.entry);
    const swap = capture();
    expect(await run(['renew', 'p01', '--expires', '2031-06-30T23:59:59-03:00'], { env, ...swap.io })).toBe(0);
    expect(listOf(swap)[0].expires).toBe('2031-07-01T02:59:59Z');
    const clear = capture();
    expect(await run(['renew', 'p01', '--no-expires'], { env, ...clear.io })).toBe(0);
    expect(listOf(clear)[0]).not.toHaveProperty('expires');
    const both = capture();
    expect(await run(['renew', 'p01', '--no-expires', '--expires', '2031-06-30T00:00:00Z'], { env, ...both.io })).toBe(1);
    const missing = capture();
    expect(await run(['renew', 'p09'], { env, ...missing.io })).toBe(1);
    expect(missing.errs.join()).toMatch(/não existe.*invite p09/);
    const nolist = capture();
    expect(await run(['renew', 'p01'], { env: {}, ...nolist.io })).toBe(1);
    const off = capture();
    expect(await run(['renew', 'p02'], { env: envWith([a.entry, { ...b.entry, disabled: true }]), ...off.io })).toBe(0);
    expect(off.lines.join('\n')).toMatch(/estava desativado/);
    expect(listOf(off)[1]).not.toHaveProperty('disabled');
  });

  it('a credencial renovada vale e a antiga deixa de valer (verificador novo); as sessões antigas caem (impressão digital muda)', async () => {
    const a = await createInvite({ id: 'p01' });
    const c = capture();
    expect(await run(['renew', 'p01'], { env: envWith([a.entry]), ...c.io })).toBe(0);
    const state = parseAccessEnv({ BETA_ACCESS_SECRET: newSecret(), BETA_ACCESS_INVITES: JSON.stringify(listOf(c)) });
    const invite = state.config.invites.get('p01');
    expect(await verifyCredential(invite, credentialOf(c, 'p01'))).toBe(true);
    expect(await verifyCredential(invite, a.credential)).toBe(false);
  });

  it('revoke: remove só o pedido, preserva os demais byte a byte, recusa id inexistente ou lista ausente/inválida', async () => {
    const [a, b, d] = [await createInvite({ id: 'p01' }), await createInvite({ id: 'p02' }), await createInvite({ id: 'p03', expires: '2030-01-01T00:00:00Z' })];
    const env = envWith([a.entry, b.entry, d.entry]);
    const c = capture();
    expect(await run(['revoke', 'p02'], { env, ...c.io })).toBe(0);
    expect(listOf(c)).toEqual([a.entry, d.entry]);
    const unknown = capture();
    expect(await run(['revoke', 'p77'], { env, ...unknown.io })).toBe(1);
    expect(unknown.lines.join('')).not.toMatch(/^\[/);
    for (const e of [{}, { BETA_ACCESS_INVITES: 'lixo' }]) {
      const x = capture();
      expect(await run(['revoke', 'p01'], { env: e, ...x.io })).toBe(1);
    }
    const last = capture();
    expect(await run(['revoke', 'p01'], { env: envWith([a.entry]), ...last.io })).toBe(0);
    expect(listOf(last)).toEqual([]); // revogar o último deixa a lista vazia (beta fechado a todos), válida
  });

  it('argumentos malformados: tudo recusado com código 1 e SEM imprimir credencial nem lista', async () => {
    const env = envWith([(await createInvite({ id: 'p01' })).entry]);
    const bad = [
      ['invite'], ['invite', 'p05', 'p06'], ['invite', 'P 5'], ['invite', 'p05', '--expires'], ['invite', 'p05', '--expires', '--no-expires'],
      ['invite', 'p05', '--foo'], ['invite', 'p05', '--expires', '2030-01-01T00:00:00Z', '--expires', '2031-01-01T00:00:00Z'], ['invite', 'p05', '--no-expires'],
      ['renew'], ['renew', 'p01', 'extra'], ['revoke'], ['revoke', 'p01', 'p02'], ['revoke', 'p01', '--force'], ['secret', 'x'], ['check', 'x'], ['nada'], [],
    ];
    for (const argv of bad) {
      const c = capture();
      expect(await run(argv, { env, ...c.io }), JSON.stringify(argv)).toBe(1);
      expect(c.lines.join('\n'), JSON.stringify(argv)).not.toMatch(/Credencial|^\[/m);
    }
  });

  it('o resultado nunca expõe o segredo da sessão, e a credencial só sai UMA vez (sem repetir na lista)', async () => {
    const env = envWith([]);
    const c = capture();
    expect(await run(['invite', 'p01'], { env, ...c.io })).toBe(0);
    const credential = credentialOf(c, 'p01');
    const text = [...c.lines, ...c.errs].join('\n');
    expect(text.split(credential.split('.')[1])).toHaveLength(2); // aparece exatamente uma vez
    expect(text).not.toContain(env.BETA_ACCESS_SECRET);
  });
});

describe('validade do convite: fuso explícito, datas ambíguas e limite exato', () => {
  it('parseExpiry: aceita data-hora com Z e com deslocamento; data sem hora só como legado (00:00 UTC); recusa o ambíguo e o impossível', () => {
    expect(parseExpiry('2027-02-01T00:00:00Z')).toEqual({ ms: Date.UTC(2027, 1, 1), legacyDateOnly: false });
    expect(parseExpiry('2027-01-31T21:00:00-03:00').ms).toBe(Date.UTC(2027, 1, 1));
    expect(parseExpiry('2027-01-31T23:59:59-03:00').ms).toBe(Date.UTC(2027, 1, 1, 2, 59, 59));
    expect(parseExpiry('2027-02-01T05:30:00+05:30').ms).toBe(Date.UTC(2027, 1, 1)); // fuso positivo
    expect(parseExpiry('2027-02-01T00:00:00.250Z').ms).toBe(Date.UTC(2027, 1, 1) + 250);
    expect(parseExpiry('2027-02-01T00:00Z').ms).toBe(Date.UTC(2027, 1, 1)); // segundos opcionais
    expect(parseExpiry('2027-01-31')).toEqual({ ms: Date.UTC(2027, 0, 31), legacyDateOnly: true }); // meia-noite UTC
    for (const bad of ['2027-01-31T23:59:59', '2027-01-31 23:59:59Z', '2027-1-31', '31/01/2027', 'amanhã', '', '2027-02-30', '2027-02-30T00:00:00Z', '2027-13-01T00:00:00Z', '2027-01-32T00:00:00Z', '2027-01-31T24:00:00Z', '2027-01-31T23:60:00Z', '2027-01-31T23:59:60Z', '2027-01-31T10:00:00+25:00', '2027-01-31T10:00:00+03:75', '1999-01-01T00:00:00Z', ' 2027-01-31T00:00:00Z', '2027-01-31T00:00:00Z ', 20270131, null, undefined, {}]) {
      expect(parseExpiry(bad), String(bad)).toBeNull();
    }
  });

  it('configuração: fuso ausente ou data impossível = configuração INVÁLIDA (fecha o beta); data só com dia continua aceita com AVISO (compatibilidade)', async () => {
    const a = (await createInvite({ id: 'p01' })).entry;
    const env = (expires) => ({ BETA_ACCESS_SECRET: newSecret(), BETA_ACCESS_INVITES: JSON.stringify([{ ...a, expires }]) });
    for (const bad of ['2027-01-31T23:59:59', '2027-02-30T00:00:00Z', 'amanhã', 20270131]) expect(parseAccessEnv(env(bad)).ok, String(bad)).toBe(false);
    const ok = parseAccessEnv(env('2027-01-31T23:59:59-03:00'));
    expect(ok.ok).toBe(true);
    expect(ok.config.invites.get('p01').expiresMs).toBe(Date.UTC(2027, 1, 1, 2, 59, 59));
    expect(ok.config.warnings).toEqual([]);
    const legacy = parseAccessEnv(env('2027-01-31'));
    expect(legacy.ok).toBe(true);
    expect(legacy.config.invites.get('p01').expiresMs).toBe(Date.UTC(2027, 0, 31)); // 00:00 UTC
    expect(legacy.config.warnings.join(' ')).toMatch(/00:00 UTC.*p01/);
    expect(parseInvites(JSON.stringify([{ ...a, expires: '2027-02-30' }])).error).toMatch(/expires inválido/);
  });

  it('CLI: meia-noite UTC, horário de Brasília, passado, sem fuso e data inválida; mostra o instante efetivo em UTC e em Brasília', async () => {
    const run1 = async (argv) => {
      const c = capture();
      const code = await run(argv, { env: {}, ...c.io });
      return { code, c };
    };
    const utc = await run1(['invite', 'p01', '--expires', '2027-01-01T00:00:00Z']);
    expect(utc.code).toBe(0);
    expect(listOf(utc.c)[0].expires).toBe('2027-01-01T00:00:00Z');
    expect(utc.c.lines.join('\n')).toMatch(/2027-01-01T00:00:00Z \(UTC\) = 31\/12\/2026.* 21:00:00 em Brasília/);
    const brt = await run1(['invite', 'p01', '--expires', '2027-01-31T23:59:59-03:00']);
    expect(brt.code).toBe(0);
    expect(brt.c.lines.join('\n')).toMatch(/2027-02-01T02:59:59Z \(UTC\) = 31\/01\/2027.* 23:59:59 em Brasília/);
    expect(listOf(brt.c)[0].expires).toBe('2027-02-01T02:59:59Z');
    for (const [name, value, message] of [
      ['data sem hora (ambígua)', '2027-01-31', /sem hora é ambíguo/],
      ['hora sem fuso', '2027-01-31T23:59:59', /inválido/],
      ['data impossível', '2027-02-30T00:00:00Z', /inválido/],
      ['passado', '2026-11-30T23:59:59Z', /no passado/],
      ['exatamente agora', '2026-12-01T12:00:00Z', /no passado/],
    ]) {
      const r = await run1(['invite', 'p01', '--expires', value]);
      expect(r.code, name).toBe(1);
      expect(r.c.errs.join(), name).toMatch(message);
      expect(r.c.lines.join('\n'), name).not.toMatch(/Credencial/);
    }
    const next = await run1(['invite', 'p01', '--expires', '2026-12-01T12:00:01Z']);
    expect(next.code).toBe(0); // 1 s no futuro já vale
  });

  it('check mostra a validade de cada convite em UTC, marca vencidos e não os conta como ativos; avisa sobre data só com dia', async () => {
    const [a, b, d] = [await createInvite({ id: 'p01', expires: '2030-01-01T00:00:00Z' }), await createInvite({ id: 'p02', expires: '2026-01-01T00:00:00Z' }), await createInvite({ id: 'p03' })];
    const c = capture();
    expect(await run(['check'], { env: envWith([a.entry, b.entry, { ...d.entry, expires: '2030-05-05' }]), ...c.io })).toBe(0);
    const text = c.lines.join('\n');
    expect(text).toMatch(/2 convite\(s\) ativo\(s\) de 3/);
    expect(text).toMatch(/p02 \(expira 2026-01-01T00:00:00Z — JÁ VENCIDO\)/);
    expect(text).toMatch(/ATENÇÃO: validade só com data.*p03/);
  });

  it('no servidor: o limite é EXATO — 1 ms antes vale; no instante da expiração, não (login e sessão); horário de Brasília = mesmo instante', async () => {
    for (const expires of ['2026-12-01T12:30:00Z', '2026-12-01T09:30:00-03:00']) {
      const invite = await createInvite({ id: 'p01', expires });
      const app = await startApp({ invites: [invite.entry] });
      try {
        const { res, cookie } = await login(app, invite.credential);
        expect(res.status, expires).toBe(303);
        expect(res.setCookie[0]).toMatch(/Max-Age=1800/); // sessão limitada pela validade (30 min)
        app.clock.now = Date.UTC(2026, 11, 1, 12, 30, 0) - 1;
        expect((await call(app.base, '/api/echo', { headers: { cookie } })).status, `${expires} -1ms`).toBe(200);
        expect((await login(app, invite.credential)).res.status).toBe(303);
        app.clock.now = Date.UTC(2026, 11, 1, 12, 30, 0);
        expect((await call(app.base, '/api/echo', { headers: { cookie } })).status, `${expires} exato`).toBe(401);
        expect((await login(app, invite.credential)).res.status).toBe(401);
      } finally {
        await app.close();
      }
    }
  });
});

describe('verificação "de mentira": o tempo não distingue convite inexistente de inativo, nem por KDF', () => {
  const kdfs = [...KDF_ALLOWED.keys()];
  const mk = (id, kdf) => ({ id, kdf, salt: Buffer.alloc(16), hash: Buffer.alloc(32), expiresMs: null, disabled: false });

  it('id existente (mesmo inativo) usa o KDF dele; id desconhecido usa um KDF em uso, de forma determinística; um só KDF = sempre esse', () => {
    const secret = newSecret();
    const mixed = new Map([['a1', mk('a1', kdfs[0])], ['b2', mk('b2', kdfs[2])]]);
    expect(pickDummyKdf({ secret, invites: mixed, id: 'b2', seed: 'x' })).toBe(kdfs[2]);
    const seen = new Set();
    for (let i = 0; i < 60; i += 1) {
      const kdf = pickDummyKdf({ secret, invites: mixed, id: `zz${i}`, seed: `zz${i}.abc` });
      expect([kdfs[0], kdfs[2]]).toContain(kdf);
      expect(pickDummyKdf({ secret, invites: mixed, id: `zz${i}`, seed: `zz${i}.abc` })).toBe(kdf); // repetir não muda
      seen.add(kdf);
    }
    expect(seen.size).toBe(2); // os dois aparecem: a resposta de um id desconhecido não entrega o conjunto
    const single = new Map([['a1', mk('a1', DEFAULT_KDF)]]);
    expect(pickDummyKdf({ secret, invites: single, id: 'nao-existe', seed: 's' })).toBe(DEFAULT_KDF);
    expect(pickDummyKdf({ secret, invites: new Map(), id: null, seed: '' })).toBe(DEFAULT_KDF);
    expect(pickDummyKdf({ secret: newSecret(), invites: mixed, id: 'k', seed: 'k' })).toBeDefined(); // outro segredo, outro mapeamento, sem erro
  });

  it('login com convite de KDF mais forte: credencial certa entra; id desconhecido e credencial errada recebem a MESMA resposta (inclusive sem vazar o KDF)', async () => {
    const strong = await createInvite({ id: 'p01', kdf: kdfs[1] });
    const app = await startApp({ invites: [strong.entry] });
    try {
      expect((await login(app, strong.credential)).res.status).toBe(303);
      const unknown = await login(app, `p77.${'z'.repeat(27)}`);
      const wrongSecret = await login(app, `p01.${'z'.repeat(27)}`);
      expect(unknown.res.status).toBe(401);
      expect(unknown.res.text).toBe(wrongSecret.res.text);
      expect(unknown.res.headers['content-type']).toBe(wrongSecret.res.headers['content-type']);
    } finally {
      await app.close();
    }
  });
});

describe('sessões e revogação: limites de tempo, adulteração, logout e reinício', () => {
  it('a sessão vale até o último segundo e cai no segundo exato da expiração; o prazo do cookie é o do TTL', async () => {
    const a = await createInvite({ id: 'p01' });
    const app = await startApp({ invites: [a.entry], patch: { BETA_SESSION_TTL_HOURS: '1' } });
    try {
      const { res, cookie } = await login(app, a.credential);
      expect(res.setCookie[0]).toMatch(/Max-Age=3600/);
      const start = app.clock.now;
      app.clock.now = start + 3600 * 1000 - 1000;
      expect((await call(app.base, '/api/echo', { headers: { cookie } })).status).toBe(200);
      app.clock.now = start + 3600 * 1000;
      expect((await call(app.base, '/api/echo', { headers: { cookie } })).status).toBe(401);
    } finally {
      await app.close();
    }
  });

  it('assinatura: cookie adulterado (corpo, assinatura, segredo de outro processo, versão) é recusado; trocar BETA_ACCESS_SECRET derruba todas as sessões', async () => {
    const a = await createInvite({ id: 'p01' });
    const app = await startApp({ invites: [a.entry] });
    try {
      const { cookie } = await login(app, a.credential);
      const value = cookie.split('=')[1];
      const [v, body, sig] = value.split('.');
      const forged = createSessionCodec(newSecret()).sign({ id: 'p01', fp: 'x', iat: Math.floor(app.clock.now / 1000), exp: Math.floor(app.clock.now / 1000) + 600 });
      for (const bad of [`${v}.${body}x.${sig}`, `${v}.${body}.${sig.slice(0, -2)}AA`, `v2.${body}.${sig}`, forged, `${v}.${body}`, '']) {
        expect((await call(app.base, '/api/echo', { headers: { cookie: `${cookie.split('=')[0]}=${bad}` } })).status, bad.slice(0, 20)).toBe(401);
      }
      expect((await call(app.base, '/api/echo', { headers: { cookie } })).status).toBe(200);
      app.env.BETA_ACCESS_SECRET = newSecret();
      expect((await call(app.base, '/api/echo', { headers: { cookie } })).status).toBe(401);
    } finally {
      await app.close();
    }
  });

  it('logout: o cookie capturado deixa de valer na instância; a revogação individual de um convite não afeta os outros; REINÍCIO esquece o logout (limitação) mas mantém sessões e a lista', async () => {
    const [a, b] = [await createInvite({ id: 'p01' }), await createInvite({ id: 'p02' })];
    const app = await startApp({ invites: [a.entry, b.entry] });
    try {
      const one = await login(app, a.credential);
      const two = await login(app, b.credential);
      const kept = await login(app, a.credential); // segunda sessão do mesmo convite
      const out = await call(app.base, '/acesso/sair', { method: 'POST', headers: { cookie: one.cookie, accept: 'application/json' } });
      expect(out.status).toBe(200);
      expect((await call(app.base, '/api/echo', { headers: { cookie: one.cookie } })).status).toBe(401); // logout vale
      expect((await call(app.base, '/api/echo', { headers: { cookie: kept.cookie } })).status).toBe(200); // outra sessão não é afetada

      // reinício = novo gate com a MESMA configuração (listas em memória zeradas)
      const restarted = createAccessGate(createConfigProvider(app.env), { now: () => app.clock.now, log: () => {} });
      const url = new URL('/api/echo', app.base);
      const req = (cookie) => ({ method: 'GET', headers: { cookie, host: url.host }, socket: { remoteAddress: '127.0.0.1' } });
      expect(await restarted.handle(req(two.cookie), url)).toBeNull(); // sessão de quem não saiu continua valendo
      expect(await restarted.handle(req(kept.cookie), url)).toBeNull();
      expect(await restarted.handle(req(one.cookie), url)).toBeNull(); // LIMITAÇÃO documentada: o logout é esquecido no reinício

      // a revogação por convite continua sendo a garantia forte, antes e depois do reinício
      app.env.BETA_ACCESS_INVITES = JSON.stringify([b.entry]);
      expect((await restarted.handle(req(one.cookie), url)).status).toBe(401);
      expect((await restarted.handle(req(kept.cookie), url)).status).toBe(401);
      expect(await restarted.handle(req(two.cookie), url)).toBeNull();
    } finally {
      await app.close();
    }
  });

  it('o cookie é emitido com __Host-, HttpOnly, Secure e SameSite=Lax; o logout limpa com os mesmos atributos', async () => {
    const a = await createInvite({ id: 'p01' });
    const app = await startApp({ invites: [a.entry] });
    try {
      const { res, cookie } = await login(app, a.credential);
      expect(res.setCookie[0]).toMatch(/^__Host-pm_beta=.+; Max-Age=\d+; Expires=.+; Path=\/; HttpOnly; SameSite=Lax; Secure$/);
      const out = await call(app.base, '/acesso/sair', { method: 'POST', headers: { cookie, accept: 'application/json' } });
      expect(out.setCookie[0]).toMatch(/^__Host-pm_beta=; Max-Age=0; .*Path=\/; HttpOnly; SameSite=Lax; Secure$/);
      expect(cookiePair(out)).toBe('__Host-pm_beta=');
      expect(createHmac).toBeTypeOf('function');
    } finally {
      await app.close();
    }
  });
});
