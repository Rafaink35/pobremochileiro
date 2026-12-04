// Filtro de país (E6.2.4.1, etapa 4): consulta com área do país + sonda; falha de área NUNCA vira "nenhuma atração" nem busca sem filtro.
// Sintaxe e índice de áreas NÃO foram validados contra instância real: aqui só fixtures, sem rede.
import { describe, expect, it } from 'vitest';
import { buildAttractionQuery, createAttractionOsmSource, createAttractionOverpass } from '../osmSource.js';
import { createAttractionSearch } from '../search.js';
import { normalizeElements } from '../model.js';
import { createDefaultAttractionService } from '../index.js';
import { issueTicket } from '../destinationTicket.js';
import { ALL, CENTER } from './fixtures.js';

const NOW = () => new Date('2026-11-29T12:00:00Z');
const SECRET = 'segredo-de-teste-apenas-para-unidade-0123456789'; // fictício
const DEST = { lat: -25.5478, lon: -54.5882, name: 'Foz do Iguaçu', radiusM: 25000, id: 'relation/297473', countryCode: 'BR' };
const GEO = { lat: DEST.lat, lon: DEST.lon, radiusM: DEST.radiusM }; // só geometria: o país é passado à parte
const CATS = ['museum', 'viewpoint', 'attraction', 'park', 'beach'];
const PROBE = { type: 'area', id: 3600059470 };

describe('consulta com área do país', () => {
  it('sem país a consulta é a de antes (sem área e sem sonda)', () => {
    const q = buildAttractionQuery({ ...GEO, categories: CATS });
    expect(q).not.toContain('area');
    expect(q).not.toContain('country');
    expect(buildAttractionQuery({ ...GEO, categories: CATS, countryCode: null })).toBe(q);
    expect(buildAttractionQuery({ ...GEO, categories: CATS, countryCode: undefined })).toBe(q);
  });
  it('com país: seleciona a área pela fronteira (ISO3166-1, nível 2), emite a sonda e restringe TODAS as cláusulas', () => {
    const q = buildAttractionQuery({ ...GEO, categories: CATS, countryCode: 'BR' });
    expect(q).toContain('area["ISO3166-1"="BR"]["admin_level"="2"]->.country;');
    expect(q).toContain('.country out ids;');
    expect(q.indexOf('.country out ids;')).toBeLessThan(q.indexOf('nwr['));
    const clauses = q.split('\n').filter((l) => l.trim().startsWith('nwr['));
    expect(clauses).toHaveLength(3);
    for (const c of clauses) expect(c).toMatch(/\(around:25000,-25\.5478,-54\.5882\)\(area\.country\);$/);
    expect(q.trimEnd().endsWith('out center meta;')).toBe(true);
    expect(q).not.toMatch(/\bbbox\b|\(-?\d+\.\d+,-?\d+\.\d+,-?\d+\.\d+,-?\d+\.\d+\)/); // nunca caixa envolvente
  });
  it('só aceita duas letras MAIÚSCULAS (nada de texto solto na consulta)', () => {
    for (const bad of ['br', 'BRA', 'B', '', 'B1', 'BR"];', 'BR"]->.x;(._;>;);out;//', '  ', 55, {}]) {
      expect(() => buildAttractionQuery({ ...GEO, categories: CATS, countryCode: bad }), String(bad)).toThrow();
    }
  });
  it('os limites de raio e categorias continuam valendo com país', () => {
    expect(() => buildAttractionQuery({ ...GEO, radiusM: 30001, categories: CATS, countryCode: 'BR' })).toThrow();
    expect(() => buildAttractionQuery({ ...GEO, categories: ['historic'], countryCode: 'BR' })).toThrow();
  });
});

const adapterWith = (elements, calls = []) => createAttractionOverpass({
  endpoint: 'https://overpass.example.test/api/interpreter', limiter: { run: (fn) => fn() }, sleep: async () => {}, retries: 0, cache: { get: () => undefined, set: () => {} },
  fetchImpl: async (_url, init) => { calls.push(decodeURIComponent(String(init.body).replace(/^data=/, ''))); return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ elements }) }; },
});

describe('fonte: a sonda prova a área', () => {
  it('com a sonda presente: devolve as atrações (a sonda não vira registro nem rejeição)', async () => {
    const calls = [];
    const out = await createAttractionOsmSource({ adapter: adapterWith([PROBE, ...ALL], calls), now: NOW }).search({ destination: DEST, categories: CATS, countryCode: 'BR' });
    expect(out.records).toHaveLength(5);
    expect(out.rejected).toEqual({ no_category: 0, no_name: 0, no_coordinates: 0 });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain('(area.country)');
  });
  it('sem a sonda a fonte FALHA com código próprio (mesmo que não haja nenhum elemento)', async () => {
    for (const elements of [[], ALL]) {
      await expect(createAttractionOsmSource({ adapter: adapterWith(elements), now: NOW }).search({ destination: DEST, categories: CATS, countryCode: 'BR' })).rejects.toMatchObject({ code: 'country_area_unavailable' });
    }
  });
  it('sem país pedido nada muda: sem sonda é resultado normal', async () => {
    const out = await createAttractionOsmSource({ adapter: adapterWith([]), now: NOW }).search({ destination: DEST, categories: CATS });
    expect(out.records).toEqual([]);
  });
});

describe('orquestrador: falha de área ≠ ausência de atrações', () => {
  const FOZ = { id: 'relation/297473', lat: DEST.lat, lon: DEST.lon };
  const table = [{ key: 'foz', ids: ['relation/297473'], radiusM: 25000, enabled: true }];
  const make = (elements, calls) => createAttractionSearch({
    source: createAttractionOsmSource({ adapter: adapterWith(elements, calls), now: NOW }), now: NOW, ticketSecret: SECRET, radiusTable: table, countryFilterActive: true,
    resolver: { resolve: async () => ({ status: 'ok', candidates: [], destination: { ...DEST, label: 'Foz', regionCode: null } }) },
  });
  it('área não resolvida: status unavailable, sem itens, sem "nenhuma atração" e sem segunda consulta sem filtro', async () => {
    for (const elements of [[], ALL]) {
      const calls = [];
      const r = await make(elements, calls).search({ query: 'Foz' });
      expect(r.status).toBe('unavailable');
      expect(r.items).toBeNull();
      expect(r.message).not.toMatch(/Nenhuma atração encontrada/);
      expect(r.source.error).toBe('área do país não confirmada pela fonte');
      expect(calls).toHaveLength(1); // nenhum fallback silencioso
      expect(calls[0]).toContain('(area.country)');
      expect(r.scope).toMatchObject({ countryFilter: 'none', countryFilterRequested: true, countryReason: 'filtro_nao_confirmado' }); // NUNCA 'applied' sem confirmação
    }
  });
  it('área resolvida e nenhuma atração: aí sim "nenhuma atração", com o filtro aplicado', async () => {
    const r = await make([PROBE], []).search({ query: 'Foz' });
    expect(r.status).toBe('ok');
    expect(r.items).toEqual([]);
    expect(r.message).toMatch(/Nenhuma atração encontrada/);
    expect(r.scope).toMatchObject({ countryFilter: 'applied', countryCode: 'BR', radiusSource: 'configured', radiusM: 25000 });
  });
  it('área resolvida: devolve as atrações e a consulta tem país e raio configurado', async () => {
    const calls = [];
    const r = await make([PROBE, ...ALL], calls).search({ lat: String(FOZ.lat), lon: String(FOZ.lon), id: FOZ.id, ticket: issueTicket({ ...FOZ, countryCode: 'BR', radiusM: 25000 }, SECRET, NOW().getTime()) });
    expect(r.status).toBe('ok');
    expect(r.items).toHaveLength(5);
    expect(calls[0]).toContain('around:25000');
    expect(calls[0]).toContain('"ISO3166-1"="BR"');
  });
  it('país NÃO validado: a consulta nunca carrega área de país (filtro não é aplicado nem anunciado)', async () => {
    const calls = [];
    const r = await make(ALL, calls).search({ lat: String(FOZ.lat), lon: String(FOZ.lon), radiusM: '25000' });
    expect(calls[0]).not.toContain('area');
    expect(r.scope).toMatchObject({ countryFilter: 'none', countryReason: 'sem_bilhete' });
    expect(r.status).toBe('ok');
  });
});

describe('M1: "applied" só com a área confirmada pela fonte', () => {
  const table = [{ key: 'foz', ids: ['relation/297473'], radiusM: 25000, enabled: true }];
  const build = (searchImpl) => createAttractionSearch({
    source: { describe: () => ({ id: 'osm', name: 'OSM', license: 'ODbL 1.0', attribution: 'x' }), search: searchImpl }, now: NOW, ticketSecret: SECRET, radiusTable: table, countryFilterActive: true,
    resolver: { resolve: async () => ({ status: 'ok', candidates: [], destination: { ...DEST, label: 'Foz', regionCode: null } }) },
  });
  const recs = { ...normalizeElements(ALL, { collectedAt: NOW().toISOString() }), collectedAt: NOW().toISOString() };
  it('fonte que devolve resultados SEM confirmar a área (contrato quebrado): unavailable, nunca resultados nem "applied"', async () => {
    const r = await build(async () => recs).search({ query: 'Foz' });
    expect(r.status).toBe('unavailable');
    expect(r.items).toBeNull();
    expect(r.scope).toMatchObject({ countryFilter: 'none', countryFilterRequested: true, countryReason: 'filtro_nao_confirmado' });
  });
  it('confirmação falsa-ish (countryConfirmed diferente de true) também não vale', async () => {
    for (const countryConfirmed of [false, 'true', 1, null, undefined]) {
      const r = await build(async () => ({ ...recs, countryConfirmed })).search({ query: 'Foz' });
      expect(r.status, String(countryConfirmed)).toBe('unavailable');
      expect(r.scope.countryFilter).toBe('none');
    }
  });
  it('fonte que confirma: applied; a mesma resposta em cache continua applied', async () => {
    const svc2 = build(async () => ({ ...recs, countryConfirmed: true }));
    const a = await svc2.search({ query: 'Foz' });
    const b = await svc2.search({ query: 'Foz' });
    expect(a.scope.countryFilter).toBe('applied');
    expect(b.source.fromCache).toBe(true);
    expect(b.scope.countryFilter).toBe('applied');
  });
  it('filtro NÃO pedido: o escopo diz none mesmo que a fonte devolva countryConfirmed', async () => {
    const r = await createAttractionSearch({ source: { describe: () => ({ id: 'osm', name: 'OSM', license: 'x', attribution: 'x' }), search: async () => ({ ...recs, countryConfirmed: true }) }, now: NOW, ticketSecret: SECRET,
      resolver: { resolve: async () => ({ status: 'ok', candidates: [], destination: { ...DEST, label: 'Foz', regionCode: null } }) } }).search({ query: 'Foz' });
    expect(r.scope).toMatchObject({ countryFilter: 'none', countryFilterRequested: false, countryReason: 'filtro_nao_ativado' });
  });
  it('a fonte OSM só confirma com a sonda (e não confirma quando o país não foi pedido)', async () => {
    const withProbe = await createAttractionOsmSource({ adapter: adapterWith([PROBE, ...ALL]), now: NOW }).search({ destination: DEST, categories: CATS, countryCode: 'BR' });
    expect(withProbe.countryConfirmed).toBe(true);
    const plain = await createAttractionOsmSource({ adapter: adapterWith(ALL), now: NOW }).search({ destination: DEST, categories: CATS });
    expect(plain.countryConfirmed).toBeUndefined();
  });
});

describe('isolado e desligado por padrão', () => {
  it('o serviço padrão não tem como ativar o filtro por variável de ambiente (ativação exige decisão de código)', async () => {
    const calls = [];
    const fetchImpl = async (url, init) => { calls.push(String(init?.body ?? url)); return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ elements: ALL }) }; };
    const env = { ATTRACTIONS_OVERPASS_URL: 'https://overpass.example.test/api/interpreter', ATTRACTIONS_TICKET_SECRET: SECRET, ATTRACTIONS_COUNTRY_FILTER: '1' };
    const svc = createDefaultAttractionService(env, { fetchImpl, limiter: { run: (fn) => fn() }, sleep: async () => {} });
    const r = await svc.search({ lat: String(CENTER.lat), lon: String(CENTER.lon), name: 'Paraty' });
    expect(r.scope.countryFilter).toBe('none');
    expect(calls.join('\n')).not.toContain('country');
  });
});
