// E5.1: hospedagem no orçamento pelo MESMO motor. Procedência preservada, quantidades da própria hospedagem, nada presumido.
import { describe, expect, it } from 'vitest';
import { addStay, buildStayEntry, lodgingDuplicateWarnings, parseCount, planSummary, quoteFromPricing, stayLodgingLine, stayNights, updateStay } from '../stays.js';
import { classifyStayPrice } from '../../stays/price.js';
import { toLegacyRecord } from '../../stays/legacy.js';

const NOW = new Date('2026-11-28T12:00:00Z');
const SRC = { name: 'OpenStreetMap', license: 'ODbL', url: 'https://www.openstreetmap.org/node/1' };
const pricing = (over = {}, status = 'published') => ({ ...classifyStayPrice({ status, amount: 80, currency: 'BRL', unit: { basis: 'person', period: 'night' }, observedAt: '2026-11-01T00:00:00Z', ...over }, NOW), source: SRC });
const place = (id, name, pr) => toLegacyRecord({ id, name, category: 'hostel', osmKind: 'hostel', city: 'Paraty', region: 'RJ', lat: -23.2, lon: -44.7, website: null, sources: [{ provider: 'osm', name: 'OpenStreetMap', license: 'ODbL', attribution: 'x', collectedAt: '2026-11-20' }], pricing: pr ?? classifyStayPrice(null, NOW) }, 'noPrice');
const stay = (id, pr, extra = {}) => ({ ...buildStayEntry(place(id, `Local ${id}`, pr), 'hostel', NOW), dates: { from: '2026-12-01', to: '2026-12-04' }, ...extra }); // 3 noites
const sum = (stays, over = {}) => planSummary({ items: [], stays, people: '2', budget: '', ...over }, NOW);
const row = (s, id) => s.lodging.find((l) => l.id === `hostel:${id}`);

describe('Bloco 1: procedência e quantidades', () => {
  it('guarda valor, moeda, unidade, data de observação, classe, fonte e validade que vieram da fonte', () => {
    const e = stay('a', pricing());
    expect(e.cost.quote).toMatchObject({ amount: 80, currency: 'BRL', unit: { basis: 'person', period: 'night' }, observedAt: '2026-11-01T00:00:00.000Z', class: 'published', originalStatus: 'published', source: { name: 'OpenStreetMap', license: 'ODbL' } });
    expect(e.cost.quote.expiresAt).toBe('2027-04-30T00:00:00.000Z'); // publicado: 180 dias
    expect(e.cost.price).toEqual({ amount: 80, currency: 'BRL' }); // campo antigo preservado
  });
  it('preço desatualizado guarda a classe stale e o status original; indisponível e sem unidade não inventam nada', () => {
    const stale = stay('b', pricing({ observedAt: '2026-01-01T00:00:00Z' }));
    expect(stale.cost.quote).toMatchObject({ class: 'stale', originalStatus: 'published' });
    expect(stay('c', undefined).cost.quote).toBeUndefined();
    expect(stay('d', pricing({ unit: null })).cost.quote.unit).toBeNull();
    expect(quoteFromPricing(null)).toBeNull();
    expect(quoteFromPricing({ class: 'published', amount: 0, currency: 'BRL', observedAt: 'x' })).toBeNull();
    expect(quoteFromPricing({ class: 'published', amount: 5, currency: 'real', observedAt: 'x' })).toBeNull();
    expect(quoteFromPricing({ class: 'published', amount: 5, currency: 'BRL', observedAt: null })).toBeNull();
  });
  it('quantidades: pessoas/quartos só valem como inteiro >= 1; noites só das datas, com datas ausentes e inválidas separadas', () => {
    for (const v of [2, '2', ' 3 ', '12']) expect(parseCount(v)).toBeGreaterThanOrEqual(2);
    for (const v of ['', null, undefined, '0', '-1', '1,5', '1.5', 'dois', 0, NaN, '1000']) expect(parseCount(v), String(v)).toBeNull();
    expect(stayNights({ from: '2026-12-01', to: '2026-12-04' })).toEqual({ state: 'ok', nights: 3 });
    expect(stayNights({ from: '2026-12-31', to: '2027-01-01' })).toEqual({ state: 'ok', nights: 1 });
    for (const d of [{}, undefined, { from: '2026-12-01', to: '' }, { from: '', to: '2026-12-04' }]) expect(stayNights(d).state).toBe('missing');
    for (const d of [{ from: '2026-12-04', to: '2026-12-01' }, { from: '2026-12-01', to: '2026-12-01' }, { from: '2026-02-30', to: '2026-03-02' }, { from: 'x', to: 'y' }]) expect(stayNights(d).state, JSON.stringify(d)).toBe('invalid');
  });
  it('planos antigos (sem quote, rooms, userPrice nem people) abrem e ficam como antes: pendentes, fora do total', () => {
    const old = { id: 'camping:x', kind: 'camp_site', name: 'Camping Velho', dates: { from: '', to: '' }, contact: {}, transport: { status: 'not_calculated' }, cost: { status: 'paid_reference', price: { amount: 30, currency: 'BRL' }, text: 'R$ 30' }, source: { name: 'OSM' } };
    const s = planSummary({ items: [], stays: [old] }, NOW);
    expect(s.knownTotal).toBe(0);
    expect(s.lodging[0]).toMatchObject({ amount: null, status: 'unknown', legacyReference: true });
    expect(s.lodging[0].reason).toMatch(/valor de referência da fonte \(R\$ 30,00\), mas sem unidade e noites estruturadas/);
    expect(() => planSummary({ items: [{ id: 'i', category: 'Hospedagem', label: 'x', amount: '100,00' }], stays: [old], people: undefined }, NOW)).not.toThrow();
  });
  it('addStay e updateStay preservam o resto da entrada ao gravar quartos e valor próprio', () => {
    const e = stay('a', pricing());
    const { draft } = addStay({ stays: [] }, e);
    const next = updateStay(draft, e.id, { rooms: '2', userPrice: { text: '500', amount: 500, currency: 'BRL', enteredAt: NOW.toISOString() } });
    expect(next.stays[0]).toMatchObject({ rooms: '2', cost: e.cost, name: e.name, userPrice: { amount: 500 } });
  });
});

describe('Bloco 2: cálculo pelo motor', () => {
  it('pessoa/noite: valor × pessoas × noites, com o preço da fonte rotulado "publicado"', () => {
    const s = sum([stay('a', pricing())]);
    expect(s.confirmedTotal).toBe(480);
    expect(row(s, 'a')).toMatchObject({ amount: 480, status: 'published', basis: 'source', used: { people: 2, rooms: null, nights: 3 }, multiplier: 6, price: { amount: 80, currency: 'BRL', source: 'OpenStreetMap', observedAt: '2026-11-01T00:00:00.000Z' } });
    expect(s.breakdown).toEqual({ confirmed: 0, published: 480, user: 0, estimate: 0 });
  });
  it('quarto/noite: valor × quartos × noites; sem quartos informados fica pendente (não assume pessoas/2)', () => {
    const room = pricing({ amount: 200, unit: { basis: 'room', period: 'night' } });
    expect(row(sum([stay('a', room, { rooms: '2' })]), 'a').amount).toBe(1200);
    const noRooms = sum([stay('a', room)], { people: '4' });
    expect(row(noRooms, 'a')).toMatchObject({ amount: null, reasons: ['quantidade de quartos não informada'] });
    expect(noRooms.knownTotal).toBe(0);
  });
  it('grupo/uma vez: só o valor total digitado pela pessoa, sem multiplicar, e separado do valor da fonte', () => {
    const e = stay('a', pricing(), { userPrice: { text: '500', amount: 500, currency: 'BRL', enteredAt: NOW.toISOString() } });
    const s = sum([e], { people: '4' });
    expect(row(s, 'a')).toMatchObject({ amount: 500, basis: 'user', multiplier: 1 });
    expect(s.breakdown).toEqual({ confirmed: 0, published: 0, user: 500, estimate: 0 });
    expect(e.cost.quote.amount).toBe(80); // o valor publicado pela fonte continua guardado
    expect(stayLodgingLine({ ...e, userPrice: { amount: 0 } }, { people: 2 }, NOW).price.origin.name).toBe('OpenStreetMap'); // valor zero não vale como valor próprio
  });
  it('falta de pessoas, de datas ou datas invertidas: pendente com motivo próprio, nunca zero', () => {
    expect(row(sum([stay('a', pricing())], { people: '' }), 'a')).toMatchObject({ amount: null, reasons: ['quantidade de viajantes não informada'] });
    expect(row(sum([stay('a', pricing(), { dates: { from: '', to: '' } })]), 'a').reason).toMatch(/datas de entrada e saída não informadas/);
    expect(row(sum([stay('a', pricing(), { dates: { from: '2026-12-04', to: '2026-12-01' } })]), 'a').reason).toMatch(/datas inválidas/);
    expect(sum([stay('a', pricing(), { dates: { from: '', to: '' } })]).knownTotal).toBe(0);
  });
  it('unidade desconhecida: fora do total, pendente; preço indisponível: pendente (nunca R$ 0)', () => {
    const noUnit = sum([stay('a', pricing({ unit: null }))]);
    expect(row(noUnit, 'a')).toMatchObject({ amount: null, reason: 'unidade do preço não comprovada pela fonte (fora do total)' });
    const none = sum([stay('b', undefined)]);
    expect(row(none, 'b')).toMatchObject({ amount: null, status: 'unknown', reason: 'valor não informado' });
    expect(none.knownTotal + none.estimatedTotal).toBe(0);
  });
  it('preço vencido não conta como publicado/confirmado: entra como estimativa', () => {
    const s = sum([stay('a', pricing({ observedAt: '2026-01-01T00:00:00Z' }))]);
    expect(row(s, 'a')).toMatchObject({ amount: 480, status: 'stale' });
    expect(s.breakdown).toEqual({ confirmed: 0, published: 0, user: 0, estimate: 480 });
    expect(s.confirmedTotal).toBe(0);
  });
  it('validade: confirmado vale 30 dias, publicado 180; confirmado com 40 dias fica desatualizado', () => {
    const old40 = (status) => pricing({ observedAt: '2026-10-19T00:00:00Z' }, status); // 40 dias antes de 28/11
    expect(row(sum([stay('a', old40('published'))]), 'a').status).toBe('published');
    expect(row(sum([stay('b', old40('confirmed'))]), 'b').status).toBe('stale');
  });
  it('moeda diferente de BRL sem câmbio: pendente (sem cotação), sem conversão automática', () => {
    const eur = sum([stay('a', pricing({ currency: 'EUR' }))]);
    expect(row(eur, 'a')).toMatchObject({ amount: null, reason: 'preço em EUR sem cotação para BRL' });
    expect(eur.knownTotal).toBe(0);
  });
  it('duas hospedagens: cada uma usa as próprias noites e quartos, e o total soma as duas', () => {
    const room = (a) => pricing({ amount: a, unit: { basis: 'room', period: 'night' } });
    const a = stay('a', room(100), { rooms: '1', dates: { from: '2026-12-01', to: '2026-12-03' } }); // 2 noites
    const b = stay('b', room(100), { rooms: '2', dates: { from: '2026-12-03', to: '2026-12-08' } }); // 5 noites
    const s = sum([a, b]);
    expect([row(s, 'a').amount, row(s, 'b').amount]).toEqual([200, 1000]);
    expect(s.confirmedTotal).toBe(1200);
  });
  it('o resumo antigo não muda: hospedagem sem dados nem quantidade segue pendente e os demais itens somam igual', () => {
    const s = planSummary({ items: [{ id: 'i', category: 'Comida', label: 'x', amount: '100,00' }], stays: [{ ...stay('a', undefined), dates: { from: '', to: '' } }] }, NOW);
    expect(s.knownTotal).toBe(100);
    expect(s.unknown.some((u) => /Hospedagem/.test(u))).toBe(true);
  });
});

describe('Bloco 2: dupla contagem (aviso, sem bloquear)', () => {
  const item = (label, amount = '500,00') => ({ id: `i-${label}`, category: 'Hospedagem', label, amount });
  it('mesmo nome no item manual: aviso "nome" identificando os dois lados; os valores continuam somados', () => {
    const e = stay('a', pricing());
    const s = planSummary({ items: [item('Local a (3 noites)')], stays: [e], people: '2' }, NOW);
    expect(s.duplicateWarnings).toHaveLength(1);
    expect(s.duplicateWarnings[0]).toMatchObject({ kind: 'nome', stayName: 'Local a', itemLabels: ['Local a (3 noites)'] });
    expect(s.confirmedTotal).toBe(480 + 500); // não apaga nem desconta em silêncio
  });
  it('item manual sem relação clara: aviso "geral"; sem valor num dos lados ou sem item: nenhum aviso', () => {
    const e = stay('a', pricing());
    expect(planSummary({ items: [item('Pousada da vovó')], stays: [e], people: '2' }, NOW).duplicateWarnings[0].kind).toBe('geral');
    expect(planSummary({ items: [item('Local a', '')], stays: [e], people: '2' }, NOW).duplicateWarnings).toEqual([]);
    expect(planSummary({ items: [item('Local a')], stays: [stay('b', undefined)] }, NOW).duplicateWarnings).toEqual([]);
    expect(planSummary({ items: [], stays: [e], people: '2' }, NOW).duplicateWarnings).toEqual([]);
    expect(lodgingDuplicateWarnings({ items: [item('x')] }, [])).toEqual([]);
  });
});
