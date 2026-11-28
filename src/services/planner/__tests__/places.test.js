// E6.1: lugar da Wikipédia → item de Passeios sem preço, com link informativo e sem duplicar o mesmo artigo.
import { describe, expect, it } from 'vitest';
import { addPlaceItem, articleUrl, itemInfoLink, placeInPlan, placeItemFromWikipedia } from '../places.js';
import { planSummary } from '../stays.js';

const NOW = new Date('2026-11-28T12:00:00Z');
const URL1 = 'https://pt.wikipedia.org/wiki/Pel%C3%B4urinho';
const place = (over = {}) => ({ id: 1, title: 'Pelourinho', extract: 'Centro histórico.', url: URL1, ...over });

describe('item criado a partir do lugar', () => {
  it('preserva título, fonte e URL; categoria Passeios; sem preço, moeda, unidade nem status', () => {
    const { draft, added } = addPlaceItem({ items: [] }, place());
    expect(added).toBe(true);
    const it = draft.items[0];
    expect(it).toMatchObject({ category: 'Passeios', label: 'Pelourinho', url: URL1, source: 'Wikipédia', urlClass: 'informational' });
    for (const k of ['amount', 'status', 'currency', 'unitLabel', 'consultedAt']) expect(it[k] === undefined || it[k] === '', k).toBe(true);
    expect(it.amount).toBe('');
    expect(it.partner).toBe(''); // não é "parceiro da compra"
  });
  it('não é oferta comercial: nenhuma marca de preço, parceiro ou afiliado', () => {
    const it = placeItemFromWikipedia(place());
    expect(Object.keys(it).sort()).toEqual(['amount', 'carrier', 'label', 'partner', 'source', 'url', 'urlClass']);
  });
  it('título é aparado e limitado; sem título ou sem artigo válido não cria item', () => {
    expect(placeItemFromWikipedia(place({ title: '  Pelourinho  ' })).label).toBe('Pelourinho');
    expect(placeItemFromWikipedia(place({ title: 'x'.repeat(300) })).label).toHaveLength(120);
    for (const bad of [place({ title: '' }), place({ title: '   ' }), place({ url: undefined }), null, undefined]) expect(placeItemFromWikipedia(bad)).toBeNull();
    expect(addPlaceItem({ items: [] }, place({ url: 'https://evil.example/wiki/X' }))).toEqual({ draft: { items: [] }, added: false, reason: 'invalid-url' });
  });
});

describe('URL do artigo e duplicidade', () => {
  it('normaliza barra final, fragmento, host em maiúsculas, http→https e escapes, só para comparar', () => {
    const k = articleUrl(URL1).key;
    for (const v of [`${URL1}/`, `${URL1}#Historia`, 'https://PT.Wikipedia.org/wiki/Pel%C3%B4urinho', 'http://pt.wikipedia.org/wiki/Pel%C3%B4urinho', 'https://pt.wikipedia.org/wiki/Pelôurinho', 'https://pt.wikipedia.org/wiki/Pel%c3%b4urinho']) {
      expect(articleUrl(v)?.key, v).toBe(k);
    }
  });
  it('guarda a URL original quando já é https; promove http da Wikipédia a https', () => {
    expect(articleUrl(`${URL1}/`).href).toBe(`${URL1}/`);
    expect(articleUrl('http://pt.wikipedia.org/wiki/X').href).toBe('https://pt.wikipedia.org/wiki/X');
  });
  it('o mesmo artigo não entra duas vezes, mesmo com outra forma da URL; o aviso é "duplicate"', () => {
    const a = addPlaceItem({ items: [] }, place());
    const b = addPlaceItem(a.draft, place({ url: `${URL1}/#x`, title: 'Outro título' }));
    expect(b).toMatchObject({ added: false, reason: 'duplicate' });
    expect(b.draft.items).toHaveLength(1);
    expect(placeInPlan(a.draft, place())).toBe(true);
  });
  it('títulos iguais com URLs diferentes são lugares diferentes e entram', () => {
    const a = addPlaceItem({ items: [] }, place({ title: 'Santa Cruz', url: 'https://pt.wikipedia.org/wiki/Santa_Cruz_(Rio_de_Janeiro)' }));
    const b = addPlaceItem(a.draft, place({ title: 'Santa Cruz', url: 'https://pt.wikipedia.org/wiki/Santa_Cruz_(Bolívia)' }));
    expect(b.added).toBe(true);
    expect(b.draft.items.map((i) => i.label)).toEqual(['Santa Cruz', 'Santa Cruz']);
  });
  it('item manual antigo, sem URL, nunca conta como duplicata', () => {
    expect(placeInPlan({ items: [{ id: 'm', category: 'Passeios', label: 'Pelourinho', amount: '50,00' }] }, place())).toBe(false);
  });
});

describe('link informativo e segurança', () => {
  const mk = (over) => ({ ...placeItemFromWikipedia(place()), ...over });
  it('rótulo informativo, https, sem "sponsored"', () => {
    expect(itemInfoLink(mk({}))).toEqual({ href: URL1, label: 'Ver informações na Wikipédia', rel: 'noopener noreferrer' });
    expect(itemInfoLink(mk({})).label).not.toMatch(/compr|reserv|oferta|confirmad/i);
  });
  it('link http, javascript:, data:, de outro domínio, com credenciais ou porta não gera ação externa', () => {
    for (const url of ['http://pt.wikipedia.org/wiki/X', 'javascript:alert(1)', 'data:text/html,x', 'https://evil.example/wiki/X', 'https://u:p@pt.wikipedia.org/wiki/X', 'https://pt.wikipedia.org:8443/wiki/X', 'https://pt.wikipedia.org/', '', null, undefined]) {
      expect(itemInfoLink(mk({ url })), String(url)).toBeNull();
    }
  });
  it('só vale com a classe informativa declarada e a fonte Wikipédia (não promove nada por conta própria)', () => {
    expect(itemInfoLink(mk({ urlClass: undefined }))).toBeNull();
    expect(itemInfoLink(mk({ urlClass: 'search' }))).toBeNull();
    expect(itemInfoLink(mk({ urlClass: 'offer' }))).toBeNull();
    expect(itemInfoLink(mk({ source: 'Aviasales' }))).toBeNull();
    expect(itemInfoLink({ category: 'Passeios', label: 'Trilha', amount: '30,00' })).toBeNull(); // item manual antigo
  });
});

describe('preço e orçamento pelo motor existente', () => {
  const base = () => addPlaceItem({ items: [], days: '1' }, place()).draft;
  it('sem preço: pendente (nunca zero) e fora do total', () => {
    const s = planSummary(base(), NOW);
    expect(s.calculable).toBe(false);
    expect(s.knownTotal).toBe(0);
    expect(s.pendingDetails.find((p) => p.label === 'Pelourinho').reason).toBe('valor não informado');
  });
  it('quando a pessoa informa um valor, passa a "informado por você" e entra no total pelo motor', () => {
    const d = base();
    const typed = { ...d, items: d.items.map((i) => ({ ...i, amount: '45,00', status: 'manual' })) }; // o que a tela faz ao digitar
    const s = planSummary(typed, NOW);
    expect(s.breakdown).toEqual({ confirmed: 0, published: 0, user: 45, estimate: 0 });
    expect(s.knownTotal).toBe(45);
    expect(s.byCategory.Passeios).toBe(45);
    expect(s.pendingDetails.some((p) => p.label === 'Pelourinho')).toBe(false);
  });
  it('itens manuais antigos de Passeios continuam somando como antes', () => {
    const s = planSummary({ days: '1', items: [{ id: 'm', category: 'Passeios', label: 'Trilha', amount: '30,00' }] }, NOW);
    expect(s.knownTotal).toBe(30);
    expect(s.breakdown.user).toBe(30);
  });
  it('persiste como JSON (localStorage) sem perder título, fonte nem link', () => {
    const back = JSON.parse(JSON.stringify(base()));
    expect(back.items[0]).toMatchObject({ label: 'Pelourinho', source: 'Wikipédia', url: URL1, urlClass: 'informational' });
    expect(itemInfoLink(back.items[0]).href).toBe(URL1);
  });
});
