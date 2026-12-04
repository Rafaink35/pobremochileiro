// E5.1 (interface): viajantes, quartos, datas/noites, como a hospedagem entrou no total, pendências explicativas e dupla contagem.
// Testes de marcação estática: cada "alteração" recria o rascunho com o mesmo redutor que a tela usa e renderiza de novo.
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { Planner } from '../../screens/Planner.jsx';
import { TripPlan } from '../TripPlan.jsx';
import { buildStayEntry, updateStay } from '../../services/planner/stays.js';
import { classifyStayPrice } from '../../services/stays/price.js';
import { toLegacyRecord } from '../../services/stays/legacy.js';

const NOW = new Date();
const daysAgo = (n) => new Date(NOW.getTime() - n * 86_400_000).toISOString();
const SRC = { name: 'OpenStreetMap', license: 'ODbL' };
const rec = (over = {}, pr) => toLegacyRecord({ id: 'h1', name: 'Hostel Pelô', category: 'hostel', osmKind: 'hostel', city: 'Salvador', region: 'BA', lat: -12.9, lon: -38.5, sources: [{ provider: 'osm', name: 'OpenStreetMap', license: 'ODbL', attribution: 'x', collectedAt: '2026-11-20' }], pricing: pr ?? { ...classifyStayPrice({ status: 'published', amount: 80, currency: 'BRL', unit: { basis: 'person', period: 'night' }, observedAt: daysAgo(10) }, NOW), source: SRC }, ...over }, 'noPrice');
const entry = (over = {}) => ({ ...buildStayEntry(rec(), 'hostel', NOW), ...over });
const text = (h) => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const plan = (draft) => text(renderToStaticMarkup(<TripPlan draft={draft} setDraft={() => {}} />));
const draftWith = (stays, extra = {}) => ({ items: [], stays, days: '4', budget: '', ...extra });
const brl = (n) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/ /g, ' ');
const norm = (t) => t.replace(/ /g, ' ');
const STAY = (over) => entry({ dates: { from: '2026-12-01', to: '2026-12-04' }, ...over });

describe('viajantes no Planejador', () => {
  const planner = (draft) => renderToStaticMarkup(<Planner draft={{ tripName: '', origin: '', days: '3', budget: '', items: [], stays: [], ...draft }} setDraft={() => {}} onSaveDraft={() => {}} onSubmit={() => {}} onNavigate={() => {}} notify={() => {}} />);
  it('mostra o campo "Quantos viajantes?" vazio por padrão (nada presumido) e com o valor salvo quando existe', () => {
    const empty = planner({});
    expect(text(empty)).toContain('Quantos viajantes?');
    expect(empty).toMatch(/Quantos viajantes\?<input inputMode="numeric" placeholder="[^"]+" value=""\/>/);
    expect(planner({ people: '3' })).toMatch(/Quantos viajantes\?<input inputMode="numeric" placeholder="[^"]+" value="3"\/>/);
  });
});

describe('hospedagem no orçamento (marcação)', () => {
  it('sem viajantes informados: fora do total, com o motivo explicado, e sem R$ 0 como valor da hospedagem', () => {
    const t = norm(plan(draftWith([STAY()])));
    expect(t).toContain('Fora do total: quantidade de viajantes não informada');
    expect(t).toContain('Hospedagem: Hostel Pelô: quantidade de viajantes não informada'); // pendência explicativa no painel
    expect(t).not.toMatch(/No total:/);
  });
  it('com viajantes e datas: mostra a conta (valor, unidade, pessoas × noites), fonte, data, moeda e o status', () => {
    const t = norm(plan(draftWith([STAY()], { people: '2' })));
    expect(t).toContain(`No total: ${brl(80)} por pessoa por noite × 2 pessoas × 3 noites = ${brl(480)}`);
    expect(t).toContain('BRL');
    expect(t).toContain('publicado, não reconfirmado');
    expect(t).toContain('Fonte: OpenStreetMap');
    expect(t).toMatch(/observado em \d{4}-\d{2}-\d{2}/);
    expect(t).toContain('Noites: 3 (da entrada à saída)');
  });
  it('alterar viajantes, quartos e datas atualiza o orçamento', () => {
    const quarto = rec({}, { ...classifyStayPrice({ status: 'published', amount: 200, currency: 'BRL', unit: { basis: 'room', period: 'night' }, observedAt: daysAgo(5) }, NOW), source: SRC });
    let d = draftWith([{ ...buildStayEntry(quarto, 'hostel', NOW), dates: { from: '2026-12-01', to: '2026-12-04' } }], { people: '2' });
    expect(plan(d)).toContain('quantidade de quartos não informada');
    d = { ...d, stays: updateStay(d, d.stays[0].id, { rooms: '2' }).stays };
    expect(norm(plan(d))).toContain(`× 2 quartos × 3 noites = ${brl(1200)}`);
    d = { ...d, stays: updateStay(d, d.stays[0].id, { dates: { from: '2026-12-01', to: '2026-12-06' } }).stays };
    expect(norm(plan(d))).toContain(`× 2 quartos × 5 noites = ${brl(2000)}`);
    d = { ...d, stays: updateStay(d, d.stays[0].id, { dates: { from: '2026-12-06', to: '2026-12-01' } }).stays };
    const t = plan(d);
    expect(t).toContain('Datas inválidas: a saída precisa ser depois da entrada');
    expect(t).toContain('Fora do total: datas inválidas');
  });
  it('datas vazias: noites pendentes e aviso de que dias de viagem não são noites', () => {
    const t = plan(draftWith([STAY({ dates: { from: '', to: '' } })], { people: '2', days: '4' }));
    expect(t).toContain('os dias da viagem não contam como noites');
    expect(t).toContain('Fora do total: datas de entrada e saída não informadas');
  });
  it('valor total informado por você: grupo/uma vez, rotulado como informado por você, separado do valor da fonte', () => {
    const d = draftWith([STAY({ userPrice: { text: '500', amount: 500, currency: 'BRL', enteredAt: NOW.toISOString() } })], { people: '4' });
    const t = norm(plan(d));
    expect(t).toContain(`Valor total informado por você: ${brl(500)} = ${brl(500)}`);
    expect(t).toContain('informado por você');
    expect(t).toMatch(/Informado por você\s+R\$\s?500,00/);
    expect(t).toMatch(/Confirmado pela fonte\s+R\$\s?0,00/);
    expect(t).toMatch(/Publicado, não reconfirmado\s+R\$\s?0,00/);
  });
  it('painel separa fonte, você e estimativa; preço desatualizado vai para estimado', () => {
    const stale = rec({}, { ...classifyStayPrice({ status: 'published', amount: 80, currency: 'BRL', unit: { basis: 'person', period: 'night' }, observedAt: daysAgo(400) }, NOW), source: SRC });
    const t = norm(plan(draftWith([{ ...buildStayEntry(stale, 'hostel', NOW), dates: { from: '2026-12-01', to: '2026-12-04' } }], { people: '2' })));
    expect(t).toMatch(/Estimado\s+R\$\s?480,00/);
    expect(t).toContain('desatualizado (conta como estimativa)');
  });
  it('sem preço: "Preço indisponível"/pendência, nunca R$ 0 como valor; unidade desconhecida fica fora do total', () => {
    const noPrice = buildStayEntry(rec({}, { class: 'unavailable' }), 'hostel', NOW);
    const t1 = norm(plan(draftWith([noPrice], { people: '2' })));
    expect(t1).toContain('Fora do total: valor não informado');
    const noUnit = rec({}, { ...classifyStayPrice({ status: 'published', amount: 80, currency: 'BRL', unit: null, observedAt: daysAgo(3) }, NOW), source: SRC });
    const t2 = norm(plan(draftWith([{ ...buildStayEntry(noUnit, 'hostel', NOW), dates: { from: '2026-12-01', to: '2026-12-04' } }], { people: '2' })));
    expect(t2).toContain('unidade do preço não comprovada pela fonte (fora do total)');
    expect(t2).not.toContain('No total:');
  });
  it('plano antigo (sem rooms, userPrice, quote nem people) renderiza como antes, sem erro', () => {
    const old = { id: 'camping:x', kind: 'camp_site', name: 'Camping Velho', city: 'Mauá', state: 'RJ', dates: { from: '', to: '' }, contact: {}, transport: { status: 'not_calculated' }, cost: { status: 'paid_reference', price: { amount: 30, currency: 'BRL' }, text: 'R$ 30,00' }, source: { name: 'OSM' } };
    expect(() => plan({ items: [], stays: [old], days: '3', budget: '' })).not.toThrow();
    const t = norm(plan({ items: [], stays: [old], days: '3', budget: '' }));
    expect(t).toContain('valor de referência R$ 30,00 (unidade e noites não definidas, fora do total)');
    expect(t).toContain('Fora do total: há um valor de referência da fonte (R$ 30,00), mas sem unidade e noites estruturadas');
  });
});

describe('dupla contagem na tela', () => {
  const manual = (label) => ({ id: 'm1', category: 'Hospedagem', label, amount: '500,00' });
  it('item que cita a hospedagem: aviso com os dois lados identificados, sem bloquear nem remover', () => {
    const t = norm(plan({ ...draftWith([STAY()], { people: '2' }), items: [manual('Hostel Pelô 3 noites')] }));
    expect(t).toContain('Possível dupla contagem');
    expect(t).toContain('Hostel Pelô 3 noites');
    expect(t).toContain('Hostel Pelô');
    expect(t).toContain('Os dois estão somados no total');
    expect(t).toMatch(/Publicado, não reconfirmado\s+R\$\s?480,00/);
    expect(t).toMatch(/Informado por você\s+R\$\s?500,00/);
  });
  it('sem relação clara: aviso geral; sem item manual: nenhum aviso', () => {
    expect(plan({ ...draftWith([STAY()], { people: '2' }), items: [manual('Hotel da tia')] })).toContain('há valor de hospedagem digitado');
    expect(plan(draftWith([STAY()], { people: '2' }))).not.toContain('Possível dupla contagem');
  });
});
