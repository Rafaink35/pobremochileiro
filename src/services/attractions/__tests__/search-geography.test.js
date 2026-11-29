// Integração de destino, raio e país (E6.2.4.1, etapa 3): fallbacks exatos, raio configurado só com bilhete válido, cc do cliente
// ignorado, país desconhecido sem expansão, isolamento de cache, defesa por addr:country. Sem rede.
import { describe, expect, it } from 'vitest';
import { createAttractionSearch } from '../search.js';
import { issueTicket, verifyTicket } from '../destinationTicket.js';
import { normalizeElements } from '../model.js';
import { ALL, CENTER, el } from './fixtures.js';

const SECRET = 'segredo-de-teste-apenas-para-unidade-0123456789'; // fictício, só para testes
const NOW = () => new Date('2026-11-29T12:00:00Z');
const FOZ = { id: 'relation/297473', lat: -25.5478, lon: -54.5882 };
const TABLE = [{ key: 'foz', ids: ['relation/297473', 'node/2431191386'], radiusM: 25000, enabled: true }];
const records = (extra = []) => ({ ...normalizeElements([...ALL, ...extra], { collectedAt: NOW().toISOString() }), collectedAt: NOW().toISOString() });
const makeSource = (recs = records) => {
  const calls = [];
  return { calls, describe: () => ({ id: 'osm', name: 'OpenStreetMap (Overpass)', license: 'ODbL 1.0', attribution: '© OpenStreetMap contributors' }), search: async (a) => { calls.push({ radiusM: a.destination.radiusM, countryCode: a.countryCode, id: a.destination.id }); return { ...recs(), ...(a.countryCode && { countryConfirmed: true }) }; } }; // a fonte de teste confirma a área quando o país é pedido
};
const resolverOf = (dest) => ({ resolve: async () => ({ status: 'ok', destination: dest, candidates: [] }) });
const fozDest = (over = {}) => ({ id: FOZ.id, name: 'Foz do Iguaçu', label: 'Foz do Iguaçu, PR, Brasil', lat: FOZ.lat, lon: FOZ.lon, radiusM: 25000, countryCode: 'BR', regionCode: 'BR-PR', ...over });
const svc = (source, extra = {}) => createAttractionSearch({ source, now: NOW, resolver: resolverOf(fozDest()), ticketSecret: SECRET, radiusTable: TABLE, ...extra });
const goodTicket = (over = {}) => issueTicket({ ...FOZ, countryCode: 'BR', radiusM: 25000, ...over }, SECRET, NOW().getTime());

describe('fallbacks atuais (sem correspondência confiável)', () => {
  it('por nome, destino fora da tabela: o raio do resolvedor limitado a 15 km', async () => {
    const s = makeSource();
    const r = await svc(s, { resolver: resolverOf(fozDest({ id: 'relation/1', radiusM: 25000 })), countryFilterActive: true }).search({ query: 'Foz' });
    expect(s.calls[0].radiusM).toBe(15000);
    expect(r.scope).toMatchObject({ radiusM: 15000, radiusSource: 'fallback', radiusKey: null });
    const s2 = makeSource();
    await svc(s2, { resolver: resolverOf(fozDest({ id: 'relation/1', radiusM: 8000 })) }).search({ query: 'Foz' });
    expect(s2.calls[0].radiusM).toBe(8000);
  });
  it('por coordenadas, sem bilhete: padrão 5 km, mínimo 2 km, teto 15 km', async () => {
    for (const [r, want] of [[undefined, 5000], ['90000', 15000], ['1000', 2000], ['7500', 7500]]) {
      const s = makeSource();
      await svc(s).search({ lat: String(FOZ.lat), lon: String(FOZ.lon), radiusM: r });
      expect(s.calls[0].radiusM, String(r)).toBe(want);
    }
  });
  it('com tabela vazia ou entrada inválida o destino continua no fallback', async () => {
    for (const table of [[], [{ key: 'x', ids: ['relation/297473'], radiusM: 999999, enabled: true }], [{ key: 'x', ids: ['relation/297473'], radiusM: 25000, enabled: false }]]) {
      const s = makeSource();
      const r = await svc(s, { radiusTable: table, countryFilterActive: true }).search({ query: 'Foz' });
      expect(s.calls[0].radiusM).toBe(15000);
      expect(r.scope.radiusSource).toBe('fallback');
    }
  });
  it('a tabela ENTREGUE está desativada: Foz continua em 15 km', async () => {
    const s = makeSource();
    const r = await createAttractionSearch({ source: s, now: NOW, resolver: resolverOf(fozDest()), ticketSecret: SECRET, countryFilterActive: true }).search({ query: 'Foz' });
    expect(s.calls[0].radiusM).toBe(15000);
    expect(r.scope.radiusSource).toBe('fallback');
  });
});

describe('raio configurado: só com identificador validado e filtro de país em vigor', () => {
  it('por nome (resolvedor é confiável) com filtro ativo: 25 km, país BR aplicado', async () => {
    const s = makeSource();
    const r = await svc(s, { countryFilterActive: true }).search({ query: 'Foz do Iguaçu' });
    expect(s.calls[0]).toMatchObject({ radiusM: 25000, countryCode: 'BR', id: 'relation/297473' });
    expect(r.scope).toMatchObject({ radiusM: 25000, radiusSource: 'configured', radiusKey: 'foz', countryFilter: 'applied', countryCode: 'BR', countryReason: null, destinationValidated: true });
  });
  it('o identificador de NÓ do mesmo destino também casa', async () => {
    const s = makeSource();
    await svc(s, { countryFilterActive: true, resolver: resolverOf(fozDest({ id: 'node/2431191386' })) }).search({ query: 'Foz do Iguaçu' });
    expect(s.calls[0].radiusM).toBe(25000);
  });
  it('por coordenadas com bilhete válido: 25 km (o r da URL é ignorado)', async () => {
    const s = makeSource();
    const r = await svc(s, { countryFilterActive: true }).search({ lat: String(FOZ.lat), lon: String(FOZ.lon), id: FOZ.id, ticket: goodTicket(), radiusM: '3000' });
    expect(s.calls[0].radiusM).toBe(25000);
    expect(r.scope).toMatchObject({ radiusSource: 'configured', countryFilter: 'applied', destinationValidated: true });
    expect(r.destination.ticket).toBe(goodTicket()); // devolvido para o "Mostrar mais"
  });
  it('SEM filtro de país em vigor o raio NÃO expande, mesmo com bilhete e tabela válidos', async () => {
    const s = makeSource();
    const r = await svc(s, { countryFilterActive: false }).search({ lat: String(FOZ.lat), lon: String(FOZ.lon), id: FOZ.id, ticket: goodTicket(), radiusM: '25000' });
    expect(s.calls[0]).toMatchObject({ radiusM: 15000, countryCode: null });
    expect(r.scope).toMatchObject({ radiusSource: 'fallback', countryFilter: 'none', countryReason: 'filtro_nao_ativado', countryCode: 'BR', destinationValidated: true });
  });
});

describe('o cliente não adultera país, identificador nem raio', () => {
  const base = { lat: String(FOZ.lat), lon: String(FOZ.lon), radiusM: '25000' };
  const run = (extra, opts = {}) => { const s = makeSource(); return svc(s, { countryFilterActive: true, ...opts }).search({ ...base, ...extra }).then((r) => ({ r, s })); };
  it('cc na URL é ignorado (não vira país nem filtro)', async () => {
    const { r, s } = await run({ countryCode: 'PY', cc: 'PY' });
    expect(r.destination.countryCode).toBeNull();
    expect(r.scope).toMatchObject({ countryCode: null, countryFilter: 'none', countryReason: 'sem_bilhete', destinationValidated: false });
    expect(s.calls[0]).toMatchObject({ countryCode: null, radiusM: 15000 });
  });
  it('id sem bilhete não ativa o raio configurado', async () => {
    const { r, s } = await run({ id: FOZ.id });
    expect(s.calls[0].radiusM).toBe(15000);
    expect(r.destination.id).toBeNull();
    expect(r.scope.radiusSource).toBe('fallback');
  });
  it('bilhete adulterado (país, id, coordenadas, outro segredo, expirado, lixo) cai no modo seguro', async () => {
    const t = goodTicket();
    const swap = (from, to) => `v1.${Buffer.from(Buffer.from(t.split('.')[1], 'base64url').toString().replace(from, to)).toString('base64url')}.${t.split('.')[2]}`;
    const cases = [
      ['país trocado', { ticket: swap('|BR|', '|PY|'), id: FOZ.id }],
      ['id da URL diferente', { ticket: t, id: 'relation/1' }],
      ['coordenadas da URL diferentes', { ticket: t, id: FOZ.id, lat: '-25.5', lon: '-54.5' }],
      ['outro segredo', { ticket: issueTicket({ ...FOZ, countryCode: 'BR', radiusM: 25000 }, 'outro-segredo-de-teste-apenas-0123456789abcdef', NOW().getTime()), id: FOZ.id }],
      ['expirado', { ticket: issueTicket({ ...FOZ, countryCode: 'BR', radiusM: 25000 }, SECRET, NOW().getTime() - 25 * 3600_000), id: FOZ.id }],
      ['lixo', { ticket: 'v1.xxx.yyy', id: FOZ.id }],
    ];
    for (const [nome, extra] of cases) {
      const { r, s } = await run(extra);
      expect(r.scope, nome).toMatchObject({ countryCode: null, countryFilter: 'none', countryReason: 'bilhete_invalido', destinationValidated: false, radiusSource: 'fallback' });
      expect(r.destination.countryCode, nome).toBeNull();
      expect(r.destination.ticket, nome).toBeUndefined();
      expect(s.calls[0], nome).toMatchObject({ radiusM: 15000, countryCode: null });
    }
  });
  it('sem segredo configurado: nenhum bilhete é emitido nem aceito, país desconhecido e raio do fallback (modo seguro)', async () => {
    const s = makeSource();
    const noSecret = createAttractionSearch({ source: s, now: NOW, resolver: resolverOf(fozDest()), radiusTable: TABLE, countryFilterActive: true });
    const byName = await noSecret.search({ query: 'Foz' });
    expect(byName.destination.ticket).toBeUndefined();
    expect(byName.destination.countryCode).toBeNull();
    expect(byName.scope).toMatchObject({ radiusM: 15000, radiusSource: 'fallback', countryFilter: 'none', countryReason: 'sem_segredo', countryCode: null, destinationValidated: false });
    const byCoords = await noSecret.search({ ...base, id: FOZ.id, ticket: goodTicket() });
    expect(byCoords.scope).toMatchObject({ countryFilter: 'none', countryReason: 'bilhete_invalido', radiusSource: 'fallback', countryCode: null });
    expect(s.calls.map((c) => [c.radiusM, c.countryCode])).toEqual([[15000, null]]); // a 2ª busca reutiliza a cópia: mesmo escopo (15 km, sem país)
    const weak = createAttractionSearch({ source: makeSource(), now: NOW, resolver: resolverOf(fozDest()), ticketSecret: 'curto', countryFilterActive: true, radiusTable: TABLE });
    const w = await weak.search({ query: 'Foz' });
    expect(w.destination.ticket).toBeUndefined();
    expect(w.scope).toMatchObject({ countryFilter: 'none', radiusSource: 'fallback' });
  });
});

describe('país desconhecido: sem expansão e sinalizado', () => {
  it('destino resolvido sem país: filtro "none", motivo sem_pais, raio do fallback', async () => {
    const s = makeSource();
    const r = await svc(s, { countryFilterActive: true, resolver: resolverOf(fozDest({ countryCode: null })) }).search({ query: 'Foz' });
    expect(r.scope).toMatchObject({ countryFilter: 'none', countryReason: 'sem_pais', countryCode: null, radiusSource: 'fallback', radiusM: 15000 });
    expect(s.calls[0]).toMatchObject({ countryCode: null, radiusM: 15000 });
  });
  it('coordenadas digitadas (sem id) também ficam sem país', async () => {
    const s = makeSource();
    const r = await svc(s, { countryFilterActive: true, resolver: resolverOf(fozDest({ id: null, countryCode: null, radiusM: 5000 })) }).search({ query: '-25.5, -54.5' });
    expect(r.scope).toMatchObject({ countryFilter: 'none', countryReason: 'sem_pais' });
  });
  it('a resposta NUNCA diz "applied" quando o filtro não foi aplicado', async () => {
    for (const opts of [{ countryFilterActive: false }, { countryFilterActive: true, resolver: resolverOf(fozDest({ countryCode: null })) }]) {
      const s = makeSource();
      const r = await svc(s, opts).search({ query: 'Foz' });
      expect(r.scope.countryFilter).toBe('none');
      expect(s.calls[0].countryCode).toBeNull();
    }
  });
});

describe('bilhetes emitidos pelo servidor', () => {
  it('destino e candidatos resolvidos recebem bilhete verificável', async () => {
    const s = makeSource();
    const r = await svc(s).search({ query: 'Foz' });
    const v = verifyTicket(r.destination.ticket, SECRET, { now: NOW().getTime(), expected: { id: FOZ.id, lat: FOZ.lat, lon: FOZ.lon } });
    expect(v).toMatchObject({ ok: true, claims: { id: FOZ.id, countryCode: 'BR', radiusM: 25000 } });
    const amb = createAttractionSearch({ source: s, now: NOW, ticketSecret: SECRET, resolver: { resolve: async () => ({ status: 'ambiguous', message: 'm', candidates: [fozDest(), { ...fozDest({ id: 'node/9', countryCode: 'PY' }), name: 'Outro' }, { name: 'sem id', lat: 1, lon: 1, radiusM: 5000 }] }) } });
    const a = await amb.search({ query: 'Foz' });
    expect(a.candidates[0].ticket).toBeTruthy();
    expect(verifyTicket(a.candidates[1].ticket, SECRET, { now: NOW().getTime() }).claims.countryCode).toBe('PY');
    expect(a.candidates[2].ticket).toBeUndefined();
  });
  it('o ticket nunca carrega o segredo', async () => {
    const r = await svc(makeSource()).search({ query: 'Foz' });
    expect(JSON.stringify(r)).not.toContain(SECRET);
  });
});

describe('cache do orquestrador isola destino, raio, país e categorias', () => {
  it('mesmas condições reutilizam; país, modo, raio ou categorias diferentes não', async () => {
    const s = makeSource();
    const sv = svc(s, { countryFilterActive: true });
    const coords = { lat: String(FOZ.lat), lon: String(FOZ.lon) };
    await sv.search({ ...coords, id: FOZ.id, ticket: goodTicket() });
    await sv.search({ ...coords, id: FOZ.id, ticket: goodTicket() });
    expect(s.calls).toHaveLength(1); // igual: cache
    await sv.search({ ...coords, radiusM: '5000' }); // sem bilhete: país "none", raio 5 km
    expect(s.calls).toHaveLength(2);
    await sv.search({ ...coords, id: FOZ.id, ticket: goodTicket(), categories: 'museum' });
    expect(s.calls).toHaveLength(3);
    await sv.search({ ...coords, id: FOZ.id, ticket: goodTicket({ countryCode: 'PY' }) }); // outro país assinado
    expect(s.calls).toHaveLength(4);
    expect(s.calls.map((c) => c.countryCode)).toEqual(['BR', null, 'BR', 'PY']);
  });
  it('filtro aplicado e filtro não aplicado não compartilham cópia', async () => {
    const s = makeSource();
    await svc(s, { countryFilterActive: true }).search({ query: 'Foz' });
    await svc(s, { countryFilterActive: false }).search({ query: 'Foz' });
    expect(s.calls.map((c) => c.countryCode)).toEqual(['BR', null]);
  });
});

describe('defesa extra por addr:country (não é o filtro de país)', () => {
  const py = el('node', 90, { tourism: 'attraction', name: 'Plaza San Antonio', 'addr:country': 'PY' }, { lat: FOZ.lat, lon: FOZ.lon });
  const br = el('node', 91, { tourism: 'attraction', name: 'Marco das Três Fronteiras', 'addr:country': 'br' }, { lat: FOZ.lat, lon: FOZ.lon });
  const none = el('node', 92, { tourism: 'attraction', name: 'Sem tag de país' }, { lat: FOZ.lat, lon: FOZ.lon });
  const src = () => makeSource(() => records([py, br, none]));
  const names = (r) => r.items.map((i) => i.name);
  it('normaliza a tag em maiúsculas', () => {
    const { records: rs } = normalizeElements([py, br, none], { collectedAt: 'x' });
    expect(rs.map((r) => r.countryTag)).toEqual(['PY', 'BR', null]);
  });
  it('com país validado, descarta objeto de outro país e mantém o que não tem tag', async () => {
    const r = await svc(src(), { countryFilterActive: false }).search({ query: 'Foz', limit: 200 });
    expect(names(r)).not.toContain('Plaza San Antonio');
    expect(names(r)).toEqual(expect.arrayContaining(['Marco das Três Fronteiras', 'Sem tag de país']));
    expect(r.scope).toMatchObject({ countryTagExcluded: 1, countryFilter: 'none' }); // continua sem filtro de país: só a tag foi usada
  });
  it('sem país validado, nada é descartado', async () => {
    const r = await svc(src()).search({ lat: String(FOZ.lat), lon: String(FOZ.lon), limit: 200 });
    expect(names(r)).toContain('Plaza San Antonio');
    expect(r.scope.countryTagExcluded).toBe(0);
  });
});

describe('normalizador ignora a sonda de área', () => {
  it('elemento type "area" não vira registro nem rejeição', () => {
    const out = normalizeElements([{ type: 'area', id: 3600059470 }, ...ALL], { collectedAt: 'x' });
    expect(out.records).toHaveLength(5);
    expect(out.rejected).toEqual({ no_category: 0, no_name: 0, no_coordinates: 0 });
  });
});

describe('o fluxo atual não mudou', () => {
  it('Paraty: nome e coordenadas continuam funcionando como antes (itens, contagem e ordem)', async () => {
    const s = makeSource();
    const sv = createAttractionSearch({ source: s, now: NOW, resolver: resolverOf({ id: null, name: 'Paraty', label: 'Paraty, RJ', lat: CENTER.lat, lon: CENTER.lon, radiusM: 5000, countryCode: 'BR' }) });
    const byName = await sv.search({ query: 'Paraty' });
    expect(byName.items.map((i) => i.name)).toEqual(['Casa da Cultura', 'Centro Histórico', 'Parque da Cidade', 'Mirante do Morro', 'Praia do Jabaquara']);
    expect(byName.counts.total).toBe(5);
    expect(byName.scope).toMatchObject({ radiusM: 5000, radiusSource: 'fallback', countryFilter: 'none' });
    const byCoords = await sv.search({ lat: String(CENTER.lat), lon: String(CENTER.lon), name: 'Paraty' });
    expect(byCoords.items).toHaveLength(5);
    expect(byCoords.destination.radiusM).toBe(5000);
  });
});
