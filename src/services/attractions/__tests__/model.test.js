import { describe, expect, it } from 'vitest';
import { ATTRACTION_CATEGORIES, categoryOfTags, normalizeElements, parseCategories, toAttraction } from '../model.js';
import { ALL, ATTRACTION, BEACH, MUSEUM, PARK, VIEWPOINT, el } from './fixtures.js';

const WHEN = '2026-11-28T12:00:00.000Z';
const rec = (e) => toAttraction(e, { collectedAt: WHEN }).record;

describe('as cinco categorias iniciais (e só elas)', () => {
  it('museu, mirante, atração, parque e praia viram a categoria certa, com a marcação de origem', () => {
    expect([MUSEUM, VIEWPOINT, ATTRACTION, PARK, BEACH].map((e) => [rec(e).category, rec(e).osmTag])).toEqual([
      ['museum', 'tourism=museum'], ['viewpoint', 'tourism=viewpoint'], ['attraction', 'tourism=attraction'], ['park', 'leisure=park'], ['beach', 'natural=beach'],
    ]);
    expect(ATTRACTION_CATEGORIES).toEqual(['museum', 'viewpoint', 'attraction', 'park', 'beach']);
  });
  it('fora do escopo (historic, gallery, zoo, hotel...) não vira atração', () => {
    for (const t of [{ historic: 'monument', name: 'M' }, { tourism: 'gallery', name: 'G' }, { tourism: 'zoo', name: 'Z' }, { tourism: 'hotel', name: 'H' }, { name: 'sem marcação' }]) {
      expect(toAttraction(el('node', 9, t), { collectedAt: WHEN })).toEqual({ record: null, rejected: 'no_category' });
    }
  });
  it('mais de uma marcação: vale a mais específica (atração é a mais genérica)', () => {
    expect(categoryOfTags({ tourism: 'attraction', leisure: 'park' })).toBe('park');
    expect(categoryOfTags({ tourism: 'attraction', tourism_x: 1, natural: 'beach' })).toBe('beach');
    expect(categoryOfTags({ tourism: 'museum', leisure: 'park' })).toBe('museum');
  });
  it('lista de categorias pedida: vazio = todas; valor desconhecido = inválido', () => {
    expect(parseCategories('')).toEqual(ATTRACTION_CATEGORIES);
    expect(parseCategories('museum,park,park')).toEqual(['museum', 'park']);
    expect(parseCategories('museum,historic')).toBeNull();
  });
});

describe('coordenadas, nome e campos', () => {
  it('nó usa lat/lon; caminho e relação usam o centro da área', () => {
    expect(rec(MUSEUM)).toMatchObject({ lat: -23.2178, lon: -44.7131 });
    expect(rec(ATTRACTION)).toMatchObject({ lat: -23.219, lon: -44.714 });
    expect(rec(PARK).id).toBe('osm:relation/4');
  });
  it('sem nome (ausente ou em branco) não vira atração', () => {
    expect(toAttraction(el('node', 1, { tourism: 'museum' }), { collectedAt: WHEN }).rejected).toBe('no_name');
    expect(toAttraction(el('node', 1, { tourism: 'museum', name: '   ' }), { collectedAt: WHEN }).rejected).toBe('no_name');
  });
  it('coordenadas inválidas ou ausentes não entram no catálogo geográfico', () => {
    for (const pos of [{ lat: 95, lon: 10 }, { lat: 10, lon: 200 }, { lat: 'x', lon: 1 }, {}]) {
      expect(toAttraction(el('node', 1, { tourism: 'museum', name: 'X' }, pos), { collectedAt: WHEN }).rejected, JSON.stringify(pos)).toBe('no_coordinates');
    }
    expect(toAttraction({ type: 'way', id: 1, tags: { tourism: 'museum', name: 'X' } }, { collectedAt: WHEN }).rejected).toBe('no_coordinates');
  });
  it('campos opcionais ausentes ficam desconhecidos (null), sem inventar nada', () => {
    const r = rec(VIEWPOINT);
    expect(r).toMatchObject({ website: null, wikidata: null, wikipedia: null, openingHours: null, feeTag: null, location: null });
    for (const k of ['price', 'prices', 'rating', 'photo', 'image', 'description', 'availability']) expect(r).not.toHaveProperty(k);
  });
  it('campos presentes: site https, Wikidata, horário em texto original e localização', () => {
    expect(rec(MUSEUM)).toMatchObject({ website: 'https://casadaculturaparaty.org.br/', wikidata: 'Q10284179', openingHours: 'Mo-Su 09:00-18:00', location: 'Paraty / RJ', city: 'Paraty', region: 'RJ' });
  });
  it('site que não é https seguro é descartado (http, javascript:, credenciais, IP)', () => {
    for (const website of ['http://x.example.com.br', 'javascript:alert(1)', 'https://u:p@x.example.com.br', 'https://127.0.0.1/x', 'texto']) {
      expect(rec(el('node', 1, { tourism: 'museum', name: 'X', website })).website, website).toBeNull();
    }
    expect(rec(el('node', 1, { tourism: 'museum', name: 'X', 'contact:website': 'https://ok.example.com.br' })).website).toBe('https://ok.example.com.br');
  });
  it('Wikidata e Wikipédia só valem no formato esperado', () => {
    expect(rec(el('node', 1, { tourism: 'museum', name: 'X', wikidata: 'Q42', wikipedia: 'pt:Paraty' }))).toMatchObject({ wikidata: 'Q42', wikipedia: 'pt:Paraty' });
    expect(rec(el('node', 1, { tourism: 'museum', name: 'X', wikidata: 'foo', wikipedia: 'sem-idioma' }))).toMatchObject({ wikidata: null, wikipedia: null });
  });
  it('fee é só observação: fee=yes não é preço e fee=no não garante gratuidade', () => {
    expect(rec(MUSEUM).feeTag).toBe('yes');
    expect(rec(ATTRACTION).feeTag).toBe('no');
    for (const r of [rec(MUSEUM), rec(ATTRACTION)]) for (const k of ['price', 'prices', 'free', 'isFree', 'priceText']) expect(r).not.toHaveProperty(k);
  });
  it('a fonte guarda provedor, licença, atribuição, URL do objeto, id original e data da consulta', () => {
    expect(rec(MUSEUM).sources).toEqual([expect.objectContaining({ provider: 'osm', name: 'OpenStreetMap', license: 'ODbL 1.0', attribution: '© OpenStreetMap contributors', originalId: 'node/1', sourceUrl: 'https://www.openstreetmap.org/node/1', collectedAt: WHEN, lastEditedAt: '2026-10-01T10:00:00Z' })]);
    expect(rec(MUSEUM).sources[0].licenseUrl).toMatch(/opendatacommons\.org\/licenses\/odbl/);
  });
  it('normalizeElements separa aceitos e rejeitados com o motivo e tolera entrada inválida', () => {
    const bad = [el('node', 7, { tourism: 'museum' }), el('node', 8, { tourism: 'zoo', name: 'Z' }), el('node', 9, { tourism: 'museum', name: 'Y' }, { lat: 99, lon: 0 })];
    const { records, rejected } = normalizeElements([...ALL, ...bad], { collectedAt: WHEN });
    expect(records).toHaveLength(5);
    expect(rejected).toEqual({ no_category: 1, no_name: 1, no_coordinates: 1 });
    expect(normalizeElements(null, { collectedAt: WHEN }).records).toEqual([]);
  });
});
