// E5.3: confiabilidade do orçamento. Composição (confirmado / publicado / informado / estimado), comparação por categoria que reconcilia,
// plano sem custo calculável, todos os motivos pendentes da hospedagem, hospedagem antiga e moeda dos itens.
import { describe, expect, it } from 'vitest';
import { buildStayEntry, planSummary } from '../stays.js';
import { comparePlans, CATEGORIES } from '../plans.js';
import { classifyStayPrice } from '../../stays/price.js';
import { toLegacyRecord } from '../../stays/legacy.js';

const NOW = new Date('2026-11-28T12:00:00Z');
const item = (id, category, amount, extra = {}) => ({ id, category, label: `${category} ${id}`, amount, ...extra });
const sum = (d) => planSummary({ days: '1', budget: '', ...d }, NOW); // days=1: sem noites, hospedagem não é essencial
const cents = (n) => Math.round(n * 100);

const pricing = (amount, basis) => ({ ...classifyStayPrice({ status: 'published', amount, currency: 'BRL', unit: { basis, period: 'night' }, observedAt: '2026-11-20T00:00:00Z' }, NOW), source: { name: 'OpenStreetMap' } });
const stay = (id, basis, amount, extra = {}) => ({
  ...buildStayEntry(toLegacyRecord({ id, name: `Local ${id}`, category: 'hostel', osmKind: 'hostel', city: 'X', region: 'BA', lat: 0, lon: 0, sources: [{ provider: 'osm', name: 'OpenStreetMap', license: 'ODbL', attribution: 'x', collectedAt: '2026-11-20' }], pricing: pricing(amount, basis) }, 'noPrice'), 'hostel', NOW),
  transport: { status: 'confirmed' }, dates: { from: '2026-12-01', to: '2026-12-04' }, ...extra,
});

describe('1-2. confirmado, publicado, informado e estimado não se misturam', () => {
  it('plano com preço confirmado e publicado: cada um na sua faixa, e o fechamento nunca é "confirmado"', () => {
    const s = sum({ items: [item('a', 'Transporte', '200,00', { status: 'published' }), item('b', 'Comida', '100,00', { status: 'confirmed' }), item('c', 'Passeios', '50,00')] });
    expect(s.breakdown).toEqual({ confirmed: 100, published: 200, user: 50, estimate: 0 });
    expect(s.knownTotal).toBe(350);
    expect(s.confirmedTotal).toBe(350); // campo antigo (confirmado + publicado + informado) intacto
    expect(s.finalCostClaim).toBe('published');
  });
  it('plano com apenas preços publicados: claim "published"', () => {
    const s = sum({ items: [item('a', 'Transporte', '200,00', { status: 'published' }), item('b', 'Comida', '90,00', { status: 'published' })] });
    expect(s.breakdown).toEqual({ confirmed: 0, published: 290, user: 0, estimate: 0 });
    expect(s.finalCostClaim).toBe('published');
    expect(s.complete).toBe(true);
  });
  it('só confirmado e informado: claim "confirmed"; com estimativa: "estimated"; com pendência: "incomplete"', () => {
    expect(sum({ items: [item('a', 'Transporte', '10,00', { status: 'confirmed' }), item('b', 'Comida', '5,00')] }).finalCostClaim).toBe('confirmed');
    expect(sum({ items: [item('a', 'Transporte', '10,00', { status: 'published' }), item('b', 'Comida', '5,00', { status: 'estimate' })] }).finalCostClaim).toBe('estimated');
    expect(sum({ items: [item('a', 'Transporte', '10,00', { status: 'published' }), item('b', 'Comida', '')] }).finalCostClaim).toBe('incomplete');
  });
  it('hospedagem publicada pela fonte entra como publicada, e o valor informado pelo usuário como informado', () => {
    const e = stay('a', 'person', 80);
    const s = sum({ items: [item('t', 'Transporte', '100,00'), item('c', 'Comida', '50,00')], stays: [e], people: '2', days: '4' });
    expect(s.breakdown).toEqual({ confirmed: 0, published: 480, user: 150, estimate: 0 });
  });
});

describe('3. plano sem custos calculáveis', () => {
  it('todos os itens pendentes: nada calculável, total 0 só como soma vazia, pendências mantidas', () => {
    const s = sum({ items: [item('a', 'Transporte', ''), item('b', 'Comida', '   ')], stays: [stay('x', 'person', 80, { dates: { from: '', to: '' } })] });
    expect(s.calculable).toBe(false);
    expect(s.knownTotal).toBe(0);
    expect(s.unknown.length).toBeGreaterThanOrEqual(3);
    expect(s.pendingDetails.length).toBe(s.unknown.length);
  });
  it('um único valor conhecido já torna o plano calculável, e um R$ 0,00 informado pelo usuário também (valor explícito)', () => {
    expect(sum({ items: [item('a', 'Comida', '10,00')] }).calculable).toBe(true);
    expect(sum({ items: [item('a', 'Comida', '0')] }).calculable).toBe(true);
    expect(sum({ items: [] }).calculable).toBe(false);
  });
});

describe('6. hospedagem: todos os motivos pendentes de uma vez', () => {
  it('pessoa/noite sem datas e sem viajantes: os dois motivos', () => {
    const s = sum({ items: [], stays: [stay('a', 'person', 80, { dates: { from: '', to: '' } })], days: '4' });
    expect(s.lodging[0].reasons).toEqual(['datas de entrada e saída não informadas (noites pendentes)', 'quantidade de viajantes não informada']);
    expect(s.pendingDetails.find((p) => p.key === 'stay-hostel:a').reasons).toHaveLength(2);
  });
  it('quarto/noite sem datas, sem quartos e (EUR) sem cotação: os três, sem esconder nenhum', () => {
    const e = stay('a', 'room', 200, { dates: { from: '', to: '' } });
    e.cost.quote = { ...e.cost.quote, currency: 'EUR' };
    expect(sum({ items: [], stays: [e], days: '4' }).lodging[0].reasons).toEqual(['datas de entrada e saída não informadas (noites pendentes)', 'quantidade de quartos não informada', 'preço em EUR sem cotação para BRL']);
  });
  it('resolver um motivo não esconde o outro; resolvidos todos, a linha entra no total', () => {
    const e = stay('a', 'person', 80);
    expect(sum({ items: [], stays: [e], days: '4' }).lodging[0].reasons).toEqual(['quantidade de viajantes não informada']);
    expect(sum({ items: [], stays: [e], days: '4', people: '2' }).lodging[0]).toMatchObject({ amount: 480, reasons: [] });
  });
});

describe('7. hospedagem antiga com valor de referência', () => {
  const old = { id: 'camping:x', kind: 'camp_site', name: 'Camping Antigo', dates: { from: '', to: '' }, contact: {}, transport: { status: 'confirmed' }, cost: { status: 'paid_reference', price: { amount: 30, currency: 'BRL' }, text: 'R$ 30,00 por pessoa por noite' }, source: { name: 'OSM' } };
  it('explica o valor de referência, que ele não entra no total e marca a hospedagem como antiga; nada é migrado', () => {
    const before = JSON.stringify(old);
    const s = sum({ items: [], stays: [old], people: '2', days: '4' });
    expect(s.lodging[0]).toMatchObject({ amount: null, legacyReference: true });
    expect(s.lodging[0].reasons[0]).toBe('há um valor de referência da fonte (R$ 30,00), mas sem unidade e noites estruturadas: ele não entra no total');
    expect(s.knownTotal).toBe(0);
    expect(JSON.stringify(old)).toBe(before);
  });
  it('sem valor de referência continua "valor não informado" (sem a marca de antiga)', () => {
    const none = { ...old, cost: { status: 'unknown', price: null } };
    expect(sum({ items: [], stays: [none] }).lodging[0]).toMatchObject({ reasons: ['valor não informado'], legacyReference: false });
  });
});

describe('8-9. moeda dos itens', () => {
  it('BRL: sem campo de moeda, com "BRL" ou "brl" somam normalmente', () => {
    const s = sum({ items: [item('a', 'Transporte', '100,00'), item('b', 'Comida', '50,00', { currency: 'BRL' }), item('c', 'Passeios', '25,00', { currency: 'brl' })] });
    expect(s.knownTotal).toBe(175);
  });
  it('EUR sem câmbio: pendente (nunca somado como BRL), com o motivo e a moeda original preservada no item', () => {
    const eur = item('a', 'Transporte', '200,00', { currency: 'EUR', status: 'published' });
    const s = sum({ items: [eur, item('b', 'Comida', '50,00')] });
    expect(s.knownTotal).toBe(50);
    expect(s.pendingDetails.find((p) => p.key === 'item-0').reason).toBe('preço em EUR sem cotação para BRL');
    expect(eur.currency).toBe('EUR');
    expect(s.essentialMissing).toContain('Transporte'); // EUR pendente não conta como transporte coberto
  });
  it('moeda inválida: pendente com motivo próprio; estimativa em EUR também fica pendente', () => {
    const s = sum({ items: [item('a', 'Transporte', '10,00', { currency: 'real' }), item('b', 'Comida', '10,00', { currency: 'USD', status: 'estimate' })] });
    expect(s.knownTotal).toBe(0);
    expect(s.pendingDetails.map((p) => p.reason)).toEqual(expect.arrayContaining(['moeda inválida (real)', 'preço em USD sem cotação para BRL']));
  });
});

describe('4-5. comparação de planos com hospedagem', () => {
  const plan = (items, stays) => ({ items, stays });
  const draftOf = (a, b) => ({
    days: '4', budget: '6000', people: '2', activePlanId: 'p1', activePlanName: 'Plano A', planOrder: ['p1', 'p2'], items: a.items, stays: a.stays, plans: { p2: { name: 'Plano B', items: b.items, stays: b.stays } },
  });
  const A = plan([item('t', 'Transporte', '900,00'), item('c', 'Comida', '600,00')], [stay('a', 'person', 80)]); // hospedagem 480
  const B = plan([item('t', 'Transporte', '700,00'), item('c', 'Comida', '500,00'), item('x', 'Qualquer', '40,00')], [stay('b', 'room', 200, { rooms: '2' })]); // hospedagem 1200
  it('a linha Hospedagem reflete o que entrou no orçamento e as categorias somam o total de cada plano', () => {
    const c = comparePlans(draftOf(A, B));
    const [a, b] = c.rows;
    expect(a.byCategory.Hospedagem).toBe(480);
    expect(b.byCategory.Hospedagem).toBe(1200);
    for (const r of c.rows) expect(cents(CATEGORIES.reduce((t, k) => t + r.byCategory[k], 0))).toBe(cents(r.total));
    expect(a.total).toBe(1980);
    expect(b.total).toBe(2440); // 700 + 500 + 40 (categoria desconhecida vai para Extras) + 1200
    expect(b.byCategory.Extras).toBe(40);
  });
  it('mostra reserva e custo com reserva, e o saldo contra o orçamento nas duas bases', () => {
    const [a] = comparePlans(draftOf(A, B)).rows;
    expect(a.reserve).toBe(198);
    expect(a.minimumTotal).toBe(2178);
    expect(a.leftoverWithReserve).toBe(6000 - 2178);
  });
  it('plano sem nenhum valor calculável não vira "menor total parcial"', () => {
    const empty = plan([item('t', 'Transporte', '')], []);
    const c = comparePlans(draftOf(empty, plan([item('t', 'Transporte', '100,00')], [])));
    expect(c.rows[0].calculable).toBe(false);
    expect(c.lowestPartialId).toBe(c.rows[1].id);
  });
});

describe('10. regressão dos planos antigos', () => {
  it('itens antigos (sem moeda, com e sem status) somam exatamente como antes', () => {
    const items = [item('a', 'Transporte', '120,00'), item('b', 'Comida', '50,00', { status: 'estimate' }), item('c', 'Passeios', '30,00', { status: 'confirmed' }), item('d', 'Extras', '1.000,50')];
    const s = planSummary({ items, days: '1' }, NOW);
    expect(s.knownTotal).toBe(1200.5);
    expect(s.confirmedTotal).toBe(1150.5);
    expect(s.estimatedTotal).toBe(50);
    expect(s.contingency.amount).toBe(120.05);
  });
  it('plano sem nenhum campo novo (people, rooms, quote) abre e calcula sem erro', () => {
    expect(() => planSummary({ items: [item('a', 'Comida', '10,00')], stays: [{ id: 's', name: 'X', kind: 'hotel', dates: {}, contact: {}, transport: {}, cost: { status: 'unknown', price: null }, source: {} }] }, NOW)).not.toThrow();
    expect(() => comparePlans({ items: [], stays: [], days: '3' })).not.toThrow();
  });
});
