// "Mostrar mais" (E6.2.4.1, M2): a continuação mantém o MESMO escopo da 1ª página ou devolve scope_changed (recuperável).
// Integração real: handler /api/attractions + orquestrador + bilhete + parâmetros montados como a interface os monta. Só a fonte é simulada. Sem rede.
import { describe, expect, it } from 'vitest';
import handler from '../../../../netlify/functions/attractions.mjs';
import { attractionParams, destinationChoice } from '../../../components/AttractionResults.jsx';
import { createAttractionSearch } from '../search.js';
import { issueTicket } from '../destinationTicket.js';
import { normalizeElements } from '../model.js';
import { ALL } from './fixtures.js';

const SECRET = 'segredo-de-teste-apenas-para-unidade-0123456789'; // fictício
const OTHER_SECRET = 'outro-segredo-de-teste-apenas-0123456789abcdef'; // fictício
const T0 = Date.parse('2026-11-29T12:00:00Z');
const FOZ = { id: 'relation/297473', name: 'Foz do Iguaçu', label: 'Foz do Iguaçu, PR', lat: -25.5477934, lon: -54.5881966, radiusM: 25000, countryCode: 'BR', regionCode: 'BR-PR' };
const TABLE = [{ key: 'foz', ids: ['relation/297473'], radiusM: 25000, enabled: true }];
const CATS = 'museum,viewpoint,attraction,park,beach';

function setup({ secret = SECRET, filter = true } = {}) {
  const ctx = { clock: T0, calls: [], n: 0 };
  const source = {
    describe: () => ({ id: 'osm', name: 'OpenStreetMap (Overpass)', license: 'ODbL 1.0', attribution: '© OpenStreetMap contributors' }),
    search: async (a) => {
      ctx.calls.push({ radiusM: a.destination.radiusM, countryCode: a.countryCode });
      return { ...normalizeElements(ALL, { collectedAt: new Date(ctx.clock).toISOString() }), collectedAt: new Date(ctx.clock).toISOString(), ...(a.countryCode && { countryConfirmed: true }) };
    },
  };
  ctx.service = createAttractionSearch({ source, now: () => new Date(ctx.clock), resolver: { resolve: async () => ({ status: 'ok', candidates: [], destination: { ...FOZ } }) }, ticketSecret: secret, countryFilterActive: filter, radiusTable: TABLE });
  ctx.get = async (params) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
    const res = await handler(new Request(`http://localhost/api/attractions?${qs}`, { headers: { 'x-forwarded-for': `10.1.0.${(ctx.n += 1)}` } }), { service: ctx.service, env: {}, now: () => ctx.clock });
    return res.json();
  };
  ctx.first = () => ctx.get(attractionParams({}, 'Foz do Iguaçu', CATS, undefined));
  // exatamente o que a interface reenvia em "Mostrar mais": destino da resposta + escopo da 1ª página
  ctx.moreParams = (p1, over = {}) => attractionParams({ ...destinationChoice(p1.destination), scopeFingerprint: p1.scope.fingerprint, ...over }, 'Foz do Iguaçu', CATS, 60);
  return ctx;
}
const scopes = (ctx) => [...new Set(ctx.calls.map((c) => `${c.radiusM}|${c.countryCode ?? '-'}`))];

describe('primeira página com filtro aplicado', () => {
  it('país validado, raio configurado e filtro confirmado pela fonte', async () => {
    const c = setup();
    const p1 = await c.first();
    expect(p1.status).toBe('ok');
    expect(p1.scope).toMatchObject({ radiusM: 25000, radiusSource: 'configured', countryFilter: 'applied', countryCode: 'BR', fingerprint: '25000|applied|BR' });
    expect(p1.destination.ticket).toBeTruthy();
    expect(scopes(c)).toEqual(['25000|BR']);
  });
});

describe('segunda página', () => {
  it('com bilhete válido: mesmo destino, país, raio e modo de filtro (sem nova consulta ao Overpass)', async () => {
    const c = setup();
    const p1 = await c.first();
    const p2 = await c.get(c.moreParams(p1));
    expect(p2.status).toBe('ok');
    expect(p2.scope).toMatchObject({ radiusM: 25000, radiusSource: 'configured', countryFilter: 'applied', countryCode: 'BR', fingerprint: p1.scope.fingerprint });
    expect(p2.destination).toMatchObject({ id: p1.destination.id, lat: FOZ.lat, lon: FOZ.lon });
    expect(p2.counts.limit).toBe(60);
    expect(p2.items.map((i) => i.id)).toEqual(p1.items.map((i) => i.id));
    expect(scopes(c)).toEqual(['25000|BR']);
    const p3 = await c.get(c.moreParams(p2)); // a 3ª página também mantém o escopo (o bilhete é devolvido como veio)
    expect(p3.scope.fingerprint).toBe(p1.scope.fingerprint);
  });
  it('com bilhete expirado: scope_changed, sem itens e SEM nova consulta; reiniciar volta ao escopo correto', async () => {
    const c = setup();
    const p1 = await c.first();
    c.clock += 24 * 3600_000 + 1;
    const p2 = await c.get(c.moreParams(p1));
    expect(p2.status).toBe('scope_changed');
    expect(p2.items).toBeNull();
    expect(p2.message).toMatch(/Reinicie a busca/);
    expect(p2.scope).toMatchObject({ countryFilter: 'none', countryReason: 'escopo_alterado' });
    expect(c.calls).toHaveLength(1); // nada foi consultado com outro escopo
    const again = await c.first(); // "Reiniciar busca": nova 1ª página, escopo original
    expect(again.status).toBe('ok');
    expect(again.scope.fingerprint).toBe(p1.scope.fingerprint);
    expect(again.destination.ticket).not.toBe(p1.destination.ticket);
  });
  it('sem segredo: 1ª e 2ª páginas ficam no MESMO escopo seguro (15 km, sem país); nada de filtro nem expansão', async () => {
    const c = setup({ secret: null });
    const p1 = await c.first();
    expect(p1.scope).toMatchObject({ radiusM: 15000, radiusSource: 'fallback', countryFilter: 'none', countryCode: null, countryReason: 'sem_segredo', fingerprint: '15000|none|-' });
    expect(p1.destination.ticket).toBeUndefined();
    const p2 = await c.get(c.moreParams(p1));
    expect(p2.status).toBe('ok');
    expect(p2.scope.fingerprint).toBe(p1.scope.fingerprint);
    expect(p2.items.map((i) => i.id)).toEqual(p1.items.map((i) => i.id));
    expect(scopes(c)).toEqual(['15000|-']);
  });
  it('segredo ausente numa instância que emitiu bilhetes (segredo removido/trocado): scope_changed, não escopo diferente', async () => {
    const c = setup();
    const p1 = await c.first();
    for (const secret of [null, '', 'curto', OTHER_SECRET]) {
      const other = setup({ secret });
      other.calls.length = 0;
      const p2 = await other.get(other.moreParams(p1));
      expect(p2.status, String(secret)).toBe('scope_changed');
      expect(p2.items).toBeNull();
      expect(other.calls, String(secret)).toHaveLength(0);
    }
  });
  it('com bilhete adulterado: scope_changed (país, identificador ou assinatura trocados)', async () => {
    const c = setup();
    const p1 = await c.first();
    const t = p1.destination.ticket;
    const swap = (from, to) => `v1.${Buffer.from(Buffer.from(t.split('.')[1], 'base64url').toString().replace(from, to)).toString('base64url')}.${t.split('.')[2]}`;
    const forged = [
      ['país trocado para PY', { ticket: swap('|BR|', '|PY|') }],
      ['id trocado no bilhete', { ticket: swap('relation/297473', 'relation/1') }],
      ['id trocado na URL', { id: 'relation/1' }],
      ['assinatura de outro segredo', { ticket: issueTicket({ id: FOZ.id, lat: FOZ.lat, lon: FOZ.lon, countryCode: 'BR', radiusM: 25000 }, OTHER_SECRET, T0) }],
      ['bilhete removido', { ticket: undefined }],
      ['lixo', { ticket: 'v1.a.b' }],
    ];
    for (const [nome, over] of forged) {
      const p2 = await c.get(c.moreParams(p1, over));
      expect(p2.status, nome).toBe('scope_changed');
      expect(p2.items, nome).toBeNull();
    }
    expect(c.calls).toHaveLength(1);
    expect(scopes(c)).toEqual(['25000|BR']);
  });
  it('alterar coordenadas, raio (r) ou cc na URL não muda o escopo nem amplia o raio', async () => {
    const c = setup();
    const p1 = await c.first();
    const moved = await c.get(c.moreParams(p1, { lat: p1.destination.lat + 0.000001 }));
    expect(moved.status).toBe('scope_changed'); // coordenada diferente da assinada, por menor que seja
    const wide = await c.get({ ...c.moreParams(p1), r: 90000, cc: 'PY' }); // r e cc extras na URL
    expect(wide.status).toBe('ok');
    expect(wide.scope).toMatchObject({ radiusM: 25000, countryCode: 'BR', fingerprint: p1.scope.fingerprint });
    expect(scopes(c)).toEqual(['25000|BR']);
  });
  it('nunca mistura escopos: em todos os cenários, toda consulta à fonte do mesmo destino usa um único escopo', async () => {
    for (const opts of [{}, { secret: null }, { filter: false }]) {
      const c = setup(opts);
      const p1 = await c.first();
      await c.get(c.moreParams(p1));
      c.clock += 25 * 3600_000;
      await c.get(c.moreParams(p1));
      expect(scopes(c), JSON.stringify(opts)).toHaveLength(1);
    }
  });
});

describe('interface: scope_changed e continuação', () => {
  it('"Mostrar mais" envia o escopo da 1ª página (sf) e a busca inicial não envia', () => {
    const p = attractionParams({ ...destinationChoice({ ...FOZ, ticket: 'v1.a.b' }), scopeFingerprint: '25000|applied|BR' }, 'Foz', CATS, 60);
    expect(p).toMatchObject({ id: FOZ.id, t: 'v1.a.b', sf: '25000|applied|BR', limit: 60 });
    expect(attractionParams(destinationChoice({ ...FOZ, ticket: 'v1.a.b' }), 'Foz', CATS, undefined).sf).toBeUndefined();
  });
});
