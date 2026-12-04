// E6.2.1: atração do OpenStreetMap → item de Passeios sem preço; o fluxo da Wikipédia (E6.1) segue igual.
import { describe, expect, it } from 'vitest';
import { addAttractionItem, addPlaceItem, attractionInPlan, attractionItemFrom, itemInfoLink, osmObjectUrl } from '../places.js';
import { planSummary } from '../stays.js';
import { toAttraction } from '../../attractions/model.js';
import { MUSEUM, PARK } from '../../attractions/__tests__/fixtures.js';

const NOW = new Date('2026-11-28T12:00:00Z');
const att = (e) => toAttraction(e, { collectedAt: '2026-11-28T12:00:00Z' }).record;

describe('atração → item de Passeios', () => {
  it('preserva nome, fonte OpenStreetMap, identificador e a página do objeto original; sem preço', () => {
    const { draft, added } = addAttractionItem({ items: [] }, att(MUSEUM));
    expect(added).toBe(true);
    expect(draft.items[0]).toMatchObject({ category: 'Passeios', label: 'Casa da Cultura', source: 'OpenStreetMap', sourceId: 'osm:node/1', url: 'https://www.openstreetmap.org/node/1', urlClass: 'informational', amount: '', partner: '' });
    for (const k of ['status', 'currency', 'unitLabel', 'consultedAt']) expect(draft.items[0]).not.toHaveProperty(k);
  });
  it('é página informativa: rótulo informativo, https, sem "sponsored" e sem linguagem de compra', () => {
    const it = attractionItemFrom(att(MUSEUM));
    expect(itemInfoLink(it)).toEqual({ href: 'https://www.openstreetmap.org/node/1', label: 'Ver informações no OpenStreetMap', rel: 'noopener noreferrer' });
    expect(itemInfoLink(it).label).not.toMatch(/compr|reserv|oferta/i);
  });
  it('a mesma atração não entra duas vezes (id ou URL); atrações diferentes entram', () => {
    const a = addAttractionItem({ items: [] }, att(MUSEUM));
    expect(addAttractionItem(a.draft, att(MUSEUM))).toMatchObject({ added: false, reason: 'duplicate' });
    expect(attractionInPlan(a.draft, att(MUSEUM))).toBe(true);
    const b = addAttractionItem(a.draft, att(PARK));
    expect(b.added).toBe(true);
    expect(b.draft.items).toHaveLength(2);
  });
  it('sem página de origem válida (ou sem id/nome) não cria item', () => {
    const base = att(MUSEUM);
    for (const bad of [{ ...base, sources: [{ sourceUrl: 'http://www.openstreetmap.org/node/1' }] }, { ...base, sources: [{ sourceUrl: 'https://evil.example/node/1' }] }, { ...base, sources: [] }, { ...base, id: 'x' }, { ...base, name: '  ' }, null]) {
      expect(addAttractionItem({ items: [] }, bad)).toMatchObject({ added: false, reason: 'invalid' });
    }
    expect(osmObjectUrl('https://www.openstreetmap.org/relation/12')).toBe('https://www.openstreetmap.org/relation/12');
    expect(osmObjectUrl('https://www.openstreetmap.org/user/x')).toBeNull();
  });
  it('link inválido guardado no item (http, javascript:, outro domínio, fonte trocada) não gera ação externa', () => {
    const it = attractionItemFrom(att(MUSEUM));
    for (const url of ['http://www.openstreetmap.org/node/1', 'javascript:alert(1)', 'https://evil.example/node/1', 'https://www.openstreetmap.org/']) expect(itemInfoLink({ ...it, url }), url).toBeNull();
    expect(itemInfoLink({ ...it, urlClass: undefined })).toBeNull();
    expect(itemInfoLink({ ...it, source: 'Outra' })).toBeNull();
  });
  it('sem preço: pendente (nunca zero); com valor informado depois, entra pelo motor como "informado por você"', () => {
    const d = addAttractionItem({ items: [], days: '1' }, att(MUSEUM)).draft;
    const s0 = planSummary(d, NOW);
    expect(s0.calculable).toBe(false);
    expect(s0.pendingDetails.find((p) => p.label === 'Casa da Cultura').reason).toBe('valor não informado');
    const typed = { ...d, items: d.items.map((i) => ({ ...i, amount: '25,00', status: 'manual' })) };
    const s1 = planSummary(typed, NOW);
    expect(s1.breakdown).toEqual({ confirmed: 0, published: 0, user: 25, estimate: 0 });
    expect(s1.byCategory.Passeios).toBe(25);
  });
  it('persiste como JSON sem perder nada', () => {
    const back = JSON.parse(JSON.stringify(addAttractionItem({ items: [] }, att(MUSEUM)).draft));
    expect(back.items[0]).toMatchObject({ source: 'OpenStreetMap', sourceId: 'osm:node/1', url: 'https://www.openstreetmap.org/node/1' });
    expect(itemInfoLink(back.items[0]).href).toBe('https://www.openstreetmap.org/node/1');
  });
});

describe('a E6.1 (Wikipédia) continua igual', () => {
  const wiki = { id: 1, title: 'Pelourinho', url: 'https://pt.wikipedia.org/wiki/Pelourinho' };
  it('lugar da Wikipédia segue entrando com link da Wikipédia e não colide com atrações', () => {
    const a = addPlaceItem({ items: [] }, wiki);
    expect(itemInfoLink(a.draft.items[0]).label).toBe('Ver informações na Wikipédia');
    const b = addAttractionItem(a.draft, att(MUSEUM));
    expect(b.draft.items.map((i) => i.source)).toEqual(['Wikipédia', 'OpenStreetMap']);
    expect(addPlaceItem(b.draft, wiki)).toMatchObject({ added: false, reason: 'duplicate' });
  });
});
