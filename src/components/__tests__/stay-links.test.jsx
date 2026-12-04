// Hospedagem: os mesmos links e rótulos honestos nas três telas, sem "reservar", sem botão para URL insegura.
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { StayResults } from '../StayResults.jsx';
import { PlaceDetail } from '../PlaceDetail.jsx';
import { TripPlan } from '../TripPlan.jsx';
import { planSummary, buildStayEntry, addStay } from '../../services/planner/stays.js';

const SITE = 'https://www.marazul.com.br/quartos';
const record = (over = {}) => ({
  id: 'osm:n1', name: 'Hotel Mar Azul', kind: 'hotel', city: 'Paraty', region: 'RJ', section: 'noPrice', amenities: {},
  pricing: { class: 'unavailable' }, website: SITE, sources: [{ provider: 'osm', originalId: 'n1', attribution: 'OSM', license: 'ODbL', collectedAt: '2026-05-01' }], lat: -23.2, lon: -44.7, ...over,
});
const meta = { destination: { label: 'Paraty', radiusM: 5000 }, collectedAt: '2026-11-28', counts: { total: 1, shown: 1 }, sources: [] };
const results = (r) => renderToStaticMarkup(<StayResults meta={meta} records={[r]} kindName={{ hotel: 'Hotel' }} onOpen={() => {}} onAdd={() => {}} inPlan={() => false} />);
const detail = (r) => renderToStaticMarkup(<PlaceDetail kind="camping" place={r} onBack={() => {}} onAddToPlan={() => {}} added={false} />);
const plan = (stay) => renderToStaticMarkup(<TripPlan draft={{ items: [], stays: [stay] }} setDraft={() => {}} />);
const stayEntry = (over = {}) => ({ ...buildStayEntry({ ...record(), source: record().sources[0] }, 'hotel'), ...over });
const text = (h) => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const anchors = (h, re) => (h.match(/<a [^>]*>[^<]*<\/a>/g) ?? []).filter((a) => re.test(a));

describe('rótulos consistentes nas três telas', () => {
  const S = 'Ver informações no site do local (marazul.com.br)';
  const B = 'Pesquisar no Booking.com (via Google)';
  it('Resultados, Detalhe e Planejador mostram o mesmo site e a mesma pesquisa', () => {
    for (const html of [results(record()), detail(record()), plan(stayEntry())]) {
      const t = text(html);
      expect(t, 'site').toContain(S);
      expect(t, 'booking').toContain(B);
      expect(html).toContain(`href="${SITE}"`);
      expect(html).not.toMatch(/Onde reservar|Reservar|Comprar|Reserve /);
    }
  });
  it('Planejador usa "Ver ou pesquisar:" em vez de "Onde reservar:"', () => {
    const t = text(plan(stayEntry()));
    expect(t).toContain('Ver ou pesquisar:');
    expect(t).not.toContain('Onde reservar');
  });
  it('hostel: Hostelworld e Booking.com nas três telas', () => {
    const r = record({ kind: 'hostel' });
    for (const html of [results(r), detail(r), renderToStaticMarkup(<TripPlan draft={{ items: [], stays: [{ ...stayEntry(), kind: 'hostel' }] }} setDraft={() => {}} />)]) {
      expect(text(html)).toContain('Pesquisar no Hostelworld (via Google)');
      expect(text(html)).toContain(B);
    }
  });
});

describe('sem destino seguro, sem botão', () => {
  it('site http, javascript:, malformado ou ausente não vira link; só resta a pesquisa', () => {
    for (const website of ['http://marazul.com.br', 'javascript:alert(1)', 'marazul', '', null]) {
      for (const html of [results(record({ website })), detail(record({ website })), plan(stayEntry({ contact: { website, phone: null, email: null } }))]) {
        expect(anchors(html, /Ver informações no site do local/), String(website)).toHaveLength(0);
        expect(html).not.toMatch(/href="javascript:/i); // no Detalhe o texto inseguro aparece só como texto, nunca como link
        expect(html).not.toContain('href="http://marazul');
      }
    }
  });
  it('camping, sem nome e tipo sem parceiro: sem pesquisa; sem site: nenhum link de hospedagem', () => {
    const camp = record({ kind: 'camp_site', website: null });
    for (const html of [results(camp), detail(camp)]) expect(anchors(html, /Pesquisar no|Ver informações/)).toHaveLength(0);
    expect(plan(stayEntry({ kind: 'camp_site', contact: { website: null } }))).not.toContain('plan-booking');
    expect(plan(stayEntry({ name: 'Local sem nome', contact: { website: null } }))).not.toContain('plan-booking');
  });
  it('Detalhe: site inseguro aparece só como texto explicativo, nunca como link', () => {
    const html = detail(record({ website: 'http://marazul.com.br' }));
    expect(text(html)).toContain('endereço não aberto: só https é aceito');
    expect(html).not.toContain('href="http://marazul.com.br"');
  });
});

describe('preço, compatibilidade e orçamento', () => {
  it('preço ausente continua "Nenhuma fonte informou preço", nunca R$ 0', () => {
    const t = text(results(record()));
    expect(t).toContain('Nenhuma fonte informou preço');
    expect(t).not.toMatch(/R\$\s?0[,\s]/);
  });
  it('hospedagem antiga salva (formato do buildStayEntry, sem novos campos) renderiza sem erro e sem link', () => {
    const old = { id: 'camping:x', kind: 'camp_site', name: 'Camping Velho', city: 'Visconde de Mauá', state: 'RJ', contact: { website: 'http://velho.com.br', phone: null, email: null }, dates: { from: '', to: '' }, transport: { status: 'not_calculated' }, cost: { status: 'unknown', price: null }, source: { name: 'OSM' } };
    expect(() => plan(old)).not.toThrow();
    expect(plan(old)).not.toContain('plan-booking');
    expect(() => plan({ ...old, kind: undefined, contact: { website: null, phone: null, email: null } })).not.toThrow();
  });
  it('o resumo do plano não muda: hospedagem sem valor segue pendente e a soma não ganha zero', () => {
    const entry = buildStayEntry({ ...record(), source: record().sources[0], price: null }, 'hotel');
    const { draft } = addStay({ items: [] }, entry);
    const s = planSummary(draft);
    expect(s.knownTotal).toBe(0);
    expect(s.unknown.some((x) => /Hospedagem/.test(x))).toBe(true);
  });
});
