// Consulta: transporte Overpass reaproveitado (uma consulta, em série), cache, falha, timeout, vazio, resposta inválida e DESATIVADO por padrão.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { attractionsConfig, createDefaultAttractionService } from '../index.js';
import { buildAttractionQuery, createAttractionOsmSource, createAttractionOverpass } from '../osmSource.js';
import { createAttractionSearch, createDisabledAttractionSearch } from '../search.js';
import { createStaleCache } from '../../stays/cache.js';
import { ALL, BEACH, CENTER, MUSEUM, PARK, VIEWPOINT, el } from './fixtures.js';
import { normalizeElements } from '../model.js';

afterEach(() => vi.unstubAllGlobals());
const NOW = () => new Date('2026-11-28T12:00:00Z');
const DEST = { lat: CENTER.lat, lon: CENTER.lon, name: 'Paraty', label: 'Paraty, RJ', radiusM: 5000 };
const sourceOf = (impl) => ({ calls: 0, describe: () => ({ id: 'osm', name: 'OpenStreetMap (Overpass)', license: 'ODbL 1.0', licenseUrl: 'https://opendatacommons.org/licenses/odbl/1-0/', attribution: '© OpenStreetMap contributors', url: 'https://www.openstreetmap.org/copyright' }), async search(a) { this.calls += 1; return impl(a); } });
const okSource = (elements = ALL) => sourceOf(async () => ({ ...normalizeElements(elements, { collectedAt: NOW().toISOString() }), collectedAt: NOW().toISOString() }));
const svc = (source, extra = {}) => createAttractionSearch({ source, now: NOW, resolver: { resolve: async () => ({ status: 'ok', destination: DEST, candidates: [] }) }, ...extra });

describe('consulta Overpass consolidada', () => {
  it('UMA consulta com as cinco categorias (nós, caminhos e relações, centro das áreas), raio e centro do destino', () => {
    const q = buildAttractionQuery({ ...DEST, categories: ['museum', 'viewpoint', 'attraction', 'park', 'beach'] });
    expect(q).toMatch(/^\[out:json\]\[timeout:60\];/);
    expect(q).toContain('nwr["tourism"~"^(museum|viewpoint|attraction)$"](around:5000,-23.2178,-44.7131);');
    expect(q).toContain('nwr["leisure"~"^(park)$"](around:5000,-23.2178,-44.7131);');
    expect(q).toContain('nwr["natural"~"^(beach)$"](around:5000,-23.2178,-44.7131);');
    expect(q.trimEnd().endsWith('out center meta;')).toBe(true);
    expect(buildAttractionQuery({ ...DEST, categories: ['beach'] })).not.toContain('tourism');
  });
  it('rejeita área ou categorias inválidas (sem montar consulta com entrada solta)', () => {
    expect(() => buildAttractionQuery({ ...DEST, radiusM: 10, categories: ['museum'] })).toThrow();
    expect(() => buildAttractionQuery({ ...DEST, lat: 'x', categories: ['museum'] })).toThrow();
    expect(() => buildAttractionQuery({ ...DEST, categories: ['historic'] })).toThrow();
    expect(() => buildAttractionQuery({ ...DEST, categories: [] })).toThrow();
    expect(() => buildAttractionQuery({ ...DEST, categories: ['museum"]; drop'] })).toThrow();
  });
  it('o adaptador reaproveitado faz uma única requisição POST ao endpoint configurado, com User-Agent de contato', async () => {
    const calls = [];
    const fetchImpl = async (url, init) => { calls.push({ url, init }); return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ elements: ALL }) }; };
    const adapter = createAttractionOverpass({ endpoint: 'https://overpass.example.test/api/interpreter', contact: 'contato@example.test', fetchImpl, limiter: { run: (fn) => fn() }, sleep: async () => {}, retries: 0, cache: { get: () => undefined, set: () => {} } });
    const out = await createAttractionOsmSource({ adapter, now: NOW }).search({ destination: DEST, categories: ['museum', 'park'] });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://overpass.example.test/api/interpreter');
    expect(calls[0].init.method).toBe('POST');
    expect(decodeURIComponent(calls[0].init.body)).toContain('nwr["tourism"~"^(museum)$"]');
    expect(calls[0].init.headers['user-agent']).toContain('contato@example.test');
    expect(out.records).toHaveLength(5);
  });
  it('sem endpoint não há adaptador (nenhuma instância pública é assumida)', () => {
    expect(() => createAttractionOverpass({})).toThrow(/não configurado/);
  });
});

describe('serviço de busca', () => {
  it('ordena por proximidade ao centro, com distância em metros, e traz a fonte e a atribuição', async () => {
    const r = await svc(okSource()).search({ query: 'Paraty' });
    expect(r.status).toBe('ok');
    expect(r.items.map((i) => i.name)).toEqual(['Casa da Cultura', 'Centro Histórico', 'Parque da Cidade', 'Mirante do Morro', 'Praia do Jabaquara']);
    const d = r.items.map((i) => i.distanceM);
    expect([...d].sort((a, b) => a - b)).toEqual(d);
    expect(r.items[0].distanceM).toBe(0);
    expect(r.source).toMatchObject({ attribution: '© OpenStreetMap contributors', license: 'ODbL 1.0', status: 'ok' });
    expect(r.counts).toMatchObject({ total: 5, shown: 5, hasMore: false });
  });
  it('limite e "mostrar mais": só o limite pedido volta, com o contador do que falta', async () => {
    const r = await svc(okSource()).search({ query: 'Paraty', limit: 2 });
    expect(r.items).toHaveLength(2);
    expect(r.counts).toMatchObject({ total: 5, shown: 2, omitted: 3, hasMore: true });
  });
  it('categoria inválida é rejeitada sem consultar a fonte', async () => {
    const s = okSource();
    expect((await svc(s).search({ query: 'Paraty', categories: 'historic' })).status).toBe('invalid');
    expect(s.calls).toBe(0);
  });
  it('cache válido: a segunda consulta igual não vai à fonte', async () => {
    const s = okSource();
    const service = svc(s);
    await service.search({ query: 'Paraty' });
    const second = await service.search({ query: 'Paraty' });
    expect(s.calls).toBe(1);
    expect(second.source.fromCache).toBe(true);
  });
  it('resposta vazia VÁLIDA: status ok, lista vazia e a mensagem de que isso não prova ausência', async () => {
    const r = await svc(okSource([])).search({ query: 'Paraty' });
    expect(r).toMatchObject({ status: 'ok', items: [] });
    expect(r.message).toMatch(/não prova que não existam/);
  });
  it('fonte indisponível NUNCA vira "nenhuma atração": status unavailable, sem lista', async () => {
    const r = await svc(sourceOf(async () => { throw Object.assign(new Error('x'), { status: 503 }); })).search({ query: 'Paraty' });
    expect(r.status).toBe('unavailable');
    expect(r.items).toBeNull();
    expect(r.message).toMatch(/não quer dizer que não haja atrações/);
    expect(r.source.error).toBe('fonte ocupada ou indisponível');
  });
  it('timeout da fonte: unavailable ("tempo esgotado")', async () => {
    const r = await svc(sourceOf(() => new Promise(() => {})), { timeoutMs: 20 }).search({ query: 'Paraty' });
    expect(r).toMatchObject({ status: 'unavailable' });
    expect(r.source.error).toBe('tempo esgotado');
  });
  it('resposta inválida da fonte (sem lista de registros) é falha, não vazio', async () => {
    for (const bad of [null, {}, { records: 'x' }]) {
      expect((await svc(sourceOf(async () => bad)).search({ query: 'Paraty' })).status, JSON.stringify(bad)).toBe('unavailable');
    }
  });
  it('fonte cai depois de ter cache vencido: mostra a cópia anterior como "partial", com o motivo', async () => {
    let t = 0;
    const cache = createStaleCache({ now: () => t });
    let fail = false;
    const s = sourceOf(async () => { if (fail) throw new Error('fora'); return { ...normalizeElements(ALL, { collectedAt: NOW().toISOString() }), collectedAt: NOW().toISOString() }; });
    const service = svc(s, { cache });
    await service.search({ query: 'Paraty' });
    t = 25 * 3600_000; fail = true; // cache vencido (24 h), mas ainda dentro da sobra
    const r = await service.search({ query: 'Paraty' });
    expect(r.status).toBe('partial');
    expect(r.items).toHaveLength(5);
    expect(r.source).toMatchObject({ status: 'stale', error: 'fonte indisponível' });
  });
  it('destino ambíguo ou não localizado devolve os candidatos, sem consultar a fonte', async () => {
    const s = okSource();
    const resolver = { resolve: async () => ({ status: 'ambiguous', message: 'Escolha um.', candidates: [{ name: 'Santa Cruz', lat: 1, lon: 2 }] }) };
    const r = await createAttractionSearch({ source: s, resolver, now: NOW }).search({ query: 'Santa Cruz' });
    expect(r).toMatchObject({ status: 'ambiguous', items: null });
    expect(r.candidates).toHaveLength(1);
    expect(s.calls).toBe(0);
  });
  it('coordenadas escolhidas dispensam o resolvedor; o raio é limitado a 15 km', async () => {
    const resolver = { resolve: vi.fn() };
    const s = sourceOf(async ({ destination }) => ({ records: [], rejected: {}, collectedAt: NOW().toISOString(), radius: destination.radiusM }));
    const r = await createAttractionSearch({ source: s, resolver, now: NOW }).search({ lat: '-23.2', lon: '-44.7', radiusM: '90000', name: 'Paraty' });
    expect(resolver.resolve).not.toHaveBeenCalled();
    expect(r.destination.radiusM).toBe(15000);
  });
});

describe('desativado por padrão: nenhuma chamada externa', () => {
  it('sem ATTRACTIONS_OVERPASS_URL o serviço responde "disabled" e não chama fetch nenhum (nem geocodificador)', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const service = createDefaultAttractionService({});
    expect(service.enabled).toBe(false);
    for (const input of [{ query: 'Paraty' }, { lat: '-23.2', lon: '-44.7' }]) expect(await service.search(input)).toMatchObject({ status: 'disabled', items: null });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
  it('OVERPASS_URL e GEOCODER_URL da hospedagem NÃO ativam as atrações', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const service = createDefaultAttractionService({ OVERPASS_URL: 'https://overpass.example.test/api', GEOCODER_URL: 'https://geo.example.test/search' });
    expect((await service.search({ query: 'Paraty' })).status).toBe('disabled');
    expect(fetchSpy).not.toHaveBeenCalled();
  });
  it('configuração inválida (http, credenciais, texto) fica desativada; o Overpass público exige reconhecimento explícito', () => {
    for (const url of ['http://overpass.example.test/api', 'https://u:p@overpass.example.test/api', 'não é url', '   ']) expect(attractionsConfig({ ATTRACTIONS_OVERPASS_URL: url }).ok, url).toBe(false);
    expect(attractionsConfig({ ATTRACTIONS_OVERPASS_URL: 'https://overpass-api.de/api/interpreter' })).toMatchObject({ ok: false });
    expect(attractionsConfig({ ATTRACTIONS_OVERPASS_URL: 'https://z.overpass-api.de/api/interpreter' }).ok).toBe(false);
    expect(attractionsConfig({ ATTRACTIONS_OVERPASS_URL: 'https://overpass-api.de/api/interpreter', ATTRACTIONS_ACK_PUBLIC_OVERPASS: '1' }).ok).toBe(true);
    expect(attractionsConfig({ ATTRACTIONS_OVERPASS_URL: 'https://overpass.interno.example/api/interpreter' }).ok).toBe(true);
  });
  it('configurado só com o Overpass: busca por NOME não usa geocodificador público (mensagem de que não está configurado); por coordenadas funciona', async () => {
    const calls = [];
    const fetchImpl = async (url) => { calls.push(String(url)); return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ elements: [MUSEUM, VIEWPOINT, PARK, BEACH] }) }; };
    const service = createDefaultAttractionService({ ATTRACTIONS_OVERPASS_URL: 'https://overpass.interno.example/api/interpreter' }, { fetchImpl, limiter: { run: (fn) => fn() }, sleep: async () => {}, now: NOW });
    expect(service.enabled).toBe(true);
    const byName = await service.search({ query: 'Paraty' });
    expect(byName).toMatchObject({ status: 'unavailable', items: null });
    expect(byName.message).toMatch(/não está configurada/);
    expect(calls).toEqual([]);
    const byCoords = await service.search({ lat: '-23.2178', lon: '-44.7131', name: 'Paraty' });
    expect(byCoords.status).toBe('ok');
    expect(byCoords.items.length).toBe(4);
    expect(calls).toEqual(['https://overpass.interno.example/api/interpreter']); // só o endpoint configurado
  });
  it('o serviço desativado tem mensagem própria e nenhuma dependência', async () => {
    expect(await createDisabledAttractionSearch('x').search()).toEqual({ status: 'disabled', message: 'x', items: null });
  });
});
