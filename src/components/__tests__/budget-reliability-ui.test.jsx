// E5.3 (interface): fechamento pela composição, plano sem custo calculável, todas as pendências, hospedagem antiga, moeda e comparação.
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { TripPlan } from '../TripPlan.jsx';
import { ComparePlans } from '../ComparePlans.jsx';
import { buildStayEntry } from '../../services/planner/stays.js';
import { comparePlans } from '../../services/planner/plans.js';
import { classifyStayPrice } from '../../services/stays/price.js';
import { toLegacyRecord } from '../../services/stays/legacy.js';

const NOW = new Date();
const daysAgo = (n) => new Date(NOW.getTime() - n * 86_400_000).toISOString();
const text = (h) => h.replace(/<[^>]+>/g, ' ').replace(/ /g, ' ').replace(/\s+/g, ' ');
const item = (id, category, amount, extra = {}) => ({ id, category, label: `${category} ${id}`, amount, ...extra });
const plan = (draft) => text(renderToStaticMarkup(<TripPlan draft={{ days: '1', budget: '', ...draft }} setDraft={() => {}} />));
const stay = (id, basis, amount, extra = {}) => ({
  ...buildStayEntry(toLegacyRecord({ id, name: `Local ${id}`, category: 'hostel', osmKind: 'hostel', city: 'X', region: 'BA', lat: 0, lon: 0, sources: [{ provider: 'osm', name: 'OpenStreetMap', license: 'ODbL', attribution: 'x', collectedAt: '2026-11-20' }], pricing: { ...classifyStayPrice({ status: 'published', amount, currency: 'BRL', unit: { basis, period: 'night' }, observedAt: daysAgo(5) }, NOW), source: { name: 'OpenStreetMap' } } }, 'noPrice'), 'hostel', NOW),
  transport: { status: 'confirmed' }, dates: { from: '2026-12-01', to: '2026-12-04' }, ...extra,
});

describe('fechamento pela composição real do total', () => {
  it('com qualquer valor apenas publicado: não diz "todos confirmados", diz que não foi reconfirmado e que o total não é definitivo', () => {
    const t = plan({ items: [item('a', 'Transporte', '200,00', { status: 'published' }), item('b', 'Comida', '100,00', { status: 'confirmed' })] });
    expect(t).toContain('Há valores publicados, ainda não reconfirmados na fonte');
    expect(t).toContain('Este total não é definitivo');
    expect(t).not.toMatch(/Todos os valores são confirmados/);
    expect(t).toMatch(/Confirmado pela fonte R\$ 100,00/);
    expect(t).toMatch(/Publicado, não reconfirmado R\$ 200,00/);
    expect(t).toContain('Total do plano (ainda não reconfirmado)');
  });
  it('só confirmado e informado: texto "confirmados pela fonte ou informados por você", sem chamar de preço final', () => {
    const t = plan({ items: [item('a', 'Transporte', '200,00', { status: 'confirmed' }), item('b', 'Comida', '100,00')] });
    expect(t).toContain('Todos os valores são confirmados pela fonte ou informados por você');
    expect(t).toContain('não um preço final de compra');
    expect(t).not.toMatch(/não é definitivo|publicados/);
  });
  it('com estimativa: avisa que o gasto real pode ser diferente e que não é definitivo', () => {
    const t = plan({ items: [item('a', 'Transporte', '200,00', { status: 'estimate' }), item('b', 'Comida', '100,00')] });
    expect(t).toContain('Há estimativas no total');
    expect(t).toContain('Este total não é definitivo');
  });
  it('o texto de reserva diz sobre o quê incide e o custo mínimo diz que é total + reserva', () => {
    const t = plan({ items: [item('a', 'Transporte', '200,00'), item('b', 'Comida', '100,00')] });
    expect(t).toContain('Reserva para imprevistos (10%, sobre o total acima)');
    expect(t).toContain('Custo mínimo (total + reserva)');
  });
});

describe('plano sem custos calculáveis', () => {
  const draft = { items: [item('a', 'Transporte', ''), item('b', 'Comida', '')], stays: [stay('x', 'person', 80, { dates: { from: '', to: '' } })], days: '4' };
  it('não destaca R$ 0,00: mostra "Ainda não há custos calculáveis", que não é custo zero, e mantém a lista de pendências', () => {
    const t = plan(draft);
    expect(t).toContain('Ainda não há custos calculáveis');
    expect(t).toContain('Isso não quer dizer que a viagem custe zero');
    expect(t).toContain('sem valor ou sem cálculo, fora do total');
    const panel = t.slice(t.indexOf('Ainda não há custos calculáveis'));
    expect(panel).not.toMatch(/R\$\s?0,00/);
    expect(panel).not.toContain('Total parcial');
    expect(panel).not.toContain('Custo mínimo');
  });
});

describe('todas as pendências da hospedagem e hospedagem antiga', () => {
  it('lista todos os motivos de uma vez, no cartão e no painel', () => {
    const t = plan({ items: [], stays: [stay('a', 'room', 200, { dates: { from: '', to: '' } })], days: '4' });
    expect(t).toContain('datas de entrada e saída não informadas (noites pendentes)');
    expect(t).toContain('quantidade de quartos não informada');
    expect(t.match(/quantidade de quartos não informada/g).length).toBeGreaterThanOrEqual(2); // cartão e painel
  });
  it('hospedagem antiga: explica o valor de referência, por que não entra, e como atualizar (sem migrar sozinha)', () => {
    const old = { id: 'camping:x', kind: 'camp_site', name: 'Camping Antigo', city: 'M', state: 'RJ', dates: { from: '', to: '' }, contact: {}, transport: { status: 'confirmed' }, cost: { status: 'paid_reference', price: { amount: 30, currency: 'BRL' }, text: 'R$ 30,00 por pessoa por noite' }, source: { name: 'OSM' } };
    const t = plan({ items: [], stays: [old], days: '4' });
    expect(t).toContain('há um valor de referência da fonte (R$ 30,00), mas sem unidade e noites estruturadas: ele não entra no total');
    expect(t).toContain('adicione-a de novo pela tela Hospedagem');
    expect(t).toContain('informe abaixo o valor total da estadia');
    expect(t).toContain('Nada foi alterado automaticamente');
    expect(t).not.toContain('Fora do total: valor não informado');
  });
});

describe('moeda dos itens', () => {
  it('item em EUR: mostra a moeda original, fica fora do total e entra na lista de pendências', () => {
    const t = plan({ items: [item('a', 'Transporte', '200,00', { currency: 'EUR', status: 'published' }), item('b', 'Comida', '50,00')] });
    expect(t).toContain('Moeda original: EUR. Fora do total: sem cotação para BRL');
    expect(t).toContain('Transporte a: preço em EUR sem cotação para BRL');
    expect(t).toMatch(/Total parcial \(só valores informados\) R\$ 50,00/);
  });
  it('item em BRL ou sem moeda não mostra aviso de moeda', () => {
    expect(plan({ items: [item('a', 'Comida', '50,00', { currency: 'BRL' }), item('b', 'Transporte', '10,00')] })).not.toContain('Moeda original');
  });
});

describe('comparação de planos', () => {
  const A = { items: [item('t', 'Transporte', '900,00'), item('c', 'Comida', '600,00')], stays: [stay('a', 'person', 80)] };
  const B = { items: [item('t', 'Transporte', '700,00'), item('c', 'Comida', '500,00')], stays: [stay('b', 'room', 200, { rooms: '2' })] };
  const draft = { days: '4', budget: '6000', people: '2', activePlanId: 'p1', activePlanName: 'Plano A', planOrder: ['p1', 'p2'], items: A.items, stays: A.stays, plans: { p2: { name: 'Plano B', items: B.items, stays: B.stays } } };
  const html = renderToStaticMarkup(<ComparePlans draft={draft} onPick={() => {}} />);
  const t = text(html);
  it('a linha Hospedagem mostra os valores incluídos e as categorias somam o total (sem reserva)', () => {
    expect(t).toMatch(/Hospedagem R\$ 480,00 R\$ 1\.200,00/);
    expect(t).toMatch(/Total \(sem reserva\) R\$ 1\.980,00 R\$ 2\.400,00/);
    const c = comparePlans(draft);
    expect(c.rows.map((r) => r.total)).toEqual([1980, 2400]);
  });
  it('mostra reserva, custo com reserva e as duas bases contra o orçamento', () => {
    expect(t).toContain('Reserva para imprevistos R$ 198,00 R$ 240,00');
    expect(t).toContain('Custo com reserva R$ 2.178,00 R$ 2.640,00');
    expect(t).toContain('Contra o orçamento (total, sem reserva)');
    expect(t).toContain('Contra o orçamento (custo com reserva)');
  });
  it('a nota explica o que entra, que o total é sem reserva, o que é o custo com reserva e que publicado não foi reconfirmado', () => {
    expect(t).toContain('O Total é a soma dos valores incluídos, sem reserva');
    expect(t).toContain('custo com reserva soma ainda a reserva para imprevistos');
    expect(t).toContain('Valores publicados não foram reconfirmados');
    expect(t).not.toContain('Hospedagem paga sem noites definidas fica de fora');
  });
});
