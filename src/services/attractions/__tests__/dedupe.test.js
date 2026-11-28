import { describe, expect, it } from 'vitest';
import { groupAttractions, toItem } from '../dedupe.js';
import { toAttraction } from '../model.js';
import { el } from './fixtures.js';

const rec = (type, id, t, pos) => toAttraction(el(type, id, t, pos), { collectedAt: '2026-11-28T12:00:00Z' }).record;
const P = { lat: -23.2178, lon: -44.7131 };
const near = (m) => ({ lat: P.lat + m / 111_320, lon: P.lon }); // ~m metros ao norte

describe('deduplicação de atrações', () => {
  it('mesmo Wikidata liga os registros, mesmo longe e em categorias diferentes', () => {
    const a = rec('node', 1, { tourism: 'museum', name: 'Casa da Cultura', wikidata: 'Q1' }, P);
    const b = rec('way', 2, { tourism: 'attraction', name: 'Outro nome', wikidata: 'Q1' }, { lat: -23.30, lon: -44.60 });
    const g = groupAttractions([a, b]);
    expect(g).toHaveLength(1);
    expect(g[0].members).toHaveLength(2);
    expect(g[0].reasons.map((r) => r.text)).toContain('mesmo Wikidata (Q1)');
  });
  it('mesmo nome, mesma categoria e até 150 m: um grupo (o museu como nó e como edifício)', () => {
    const a = rec('node', 1, { tourism: 'museum', name: 'Museu do Ouro' }, P);
    const b = rec('way', 2, { tourism: 'museum', name: 'Museu do Ouro' }, near(100));
    const g = groupAttractions([a, b]);
    expect(g).toHaveLength(1);
    expect(g[0].reasons[0].text).toMatch(/^mesmo nome a \d+ m$/);
  });
  it('mesmo nome a mais de 150 m ou em locais diferentes: atrações distintas', () => {
    const a = rec('node', 1, { tourism: 'viewpoint', name: 'Mirante da Cruz' }, P);
    expect(groupAttractions([a, rec('node', 2, { tourism: 'viewpoint', name: 'Mirante da Cruz' }, near(200))])).toHaveLength(2);
    expect(groupAttractions([a, rec('node', 3, { tourism: 'viewpoint', name: 'Mirante da Cruz' }, { lat: -22.9, lon: -43.2 })])).toHaveLength(2);
  });
  it('categorias diferentes com o mesmo nome e perto não são fundidas', () => {
    const a = rec('node', 1, { tourism: 'museum', name: 'Casarão' }, P);
    const b = rec('node', 2, { tourism: 'attraction', name: 'Casarão' }, near(20));
    expect(groupAttractions([a, b])).toHaveLength(2);
  });
  it('nomes parecidos não fundem: no máximo viram "possível duplicata"', () => {
    const a = rec('node', 1, { tourism: 'attraction', name: 'Igreja de Santa Rita' }, P);
    const b = rec('node', 2, { tourism: 'attraction', name: 'Igreja de Santa Rita de Cássia' }, near(50));
    const g = groupAttractions([a, b]);
    expect(g).toHaveLength(2);
    expect(g.some((x) => x.possibleDuplicateIds.length > 0)).toBe(true);
  });
  it('o mesmo site NÃO liga atrações diferentes (um site pode servir a várias)', () => {
    const a = rec('node', 1, { tourism: 'attraction', name: 'Forte A', website: 'https://prefeitura.example.gov.br' }, P);
    const b = rec('node', 2, { tourism: 'attraction', name: 'Forte B', website: 'https://prefeitura.example.gov.br' }, near(60));
    expect(groupAttractions([a, b])).toHaveLength(2);
  });
  it('o grupo mostra os campos do registro mais completo e preserva a fonte de cada ocorrência', () => {
    const a = rec('node', 1, { tourism: 'museum', name: 'Museu X' }, P);
    const b = rec('way', 2, { tourism: 'museum', name: 'Museu X', website: 'https://museux.example.org.br', opening_hours: '09-17' }, near(40));
    const item = toItem(groupAttractions([a, b])[0]);
    expect(item.id).toBe('osm:way/2');
    expect(item.website).toBe('https://museux.example.org.br');
    expect(item.duplicatesGrouped).toBe(1);
    expect(item.sources.map((s) => s.originalId).sort()).toEqual(['node/1', 'way/2']);
    expect(item.sources.every((s) => s.license === 'ODbL 1.0' && s.attribution === '© OpenStreetMap contributors')).toBe(true);
    expect(item.memberIds.sort()).toEqual(['osm:node/1', 'osm:way/2']);
  });
  it('sem duplicatas, tudo continua separado e entra em qualquer ordem', () => {
    const rs = [rec('node', 1, { tourism: 'museum', name: 'A' }, P), rec('node', 2, { leisure: 'park', name: 'B' }, near(1000)), rec('node', 3, { leisure: 'park', name: 'C' }, near(2000))];
    expect(groupAttractions(rs)).toHaveLength(3);
    expect(groupAttractions([...rs].reverse())).toHaveLength(3);
  });
});
