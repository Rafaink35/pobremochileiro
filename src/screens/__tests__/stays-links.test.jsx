// Hospedagem: o tipo do REGISTRO (não o da aba) decide os links; resultado, detalhe, planejador e rodapé usam o mesmo resolvedor.
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { PriceLinks } from '../Stays.jsx';
import { StayResults } from '../../components/StayResults.jsx';
import { PlaceDetail } from '../../components/PlaceDetail.jsx';
import { TripPlan } from '../../components/TripPlan.jsx';
import { addStay } from '../../services/planner/stays.js';
import { stayEntryForPlan, stayKindOf, stayLinks } from '../../services/stays/stayLinks.js';

const SRC = [{ provider: 'osm', name: 'OpenStreetMap', originalId: 'n1', attribution: '© OSM', license: 'ODbL', collectedAt: '2026-05-01' }];
const rec = (id, name, kind, website = null) => ({ id, name, kind, city: 'Paraty', region: 'RJ', section: 'noPrice', amenities: {}, pricing: { class: 'unavailable' }, website, sources: SRC, source: SRC[0], lat: -23.2, lon: -44.7 });
const HOSTEL = rec('osm:h1', 'Hostel Casa Velha', 'hostel', 'https://casavelha.example.com.br');
const HOTEL = rec('osm:t1', 'Hotel Mar Azul', 'hotel', 'https://marazul.example.com.br');
const POUSADA = rec('osm:p1', 'Pousada do Sol', 'guest_house');
const CAMP = rec('osm:c1', 'Camping Lua', 'camp_site');
const META = { destination: { label: 'Paraty', radiusM: 5000 }, collectedAt: '2026-11-28', counts: { total: 1, shown: 1 }, sources: [] };

const LINK = /^(Ver informações no site do local|Pesquisar no)/;
const links = (html) => [...html.matchAll(/<a [^>]*href="([^"]+)"[^>]*>([^<]+)<\/a>/g)].map(([, href, label]) => [label, href.replace(/&amp;/g, '&')]).filter(([label]) => LINK.test(label));
const inResults = (r) => links(renderToStaticMarkup(<StayResults meta={META} records={[r]} kindName={{}} onOpen={() => {}} onAdd={() => {}} inPlan={() => false} />));
const inDetail = (r) => links(renderToStaticMarkup(<PlaceDetail kind="camping" place={r} onBack={() => {}} onAddToPlan={() => {}} added={false} />));
// Adicionado pela aba HOTÉIS, como no QA 4.4.
const inPlan = (r, tab = 'hotel') => links(renderToStaticMarkup(<TripPlan draft={{ items: [], stays: [stayEntryForPlan(r, tab)] }} setDraft={() => {}} />));
const labels = (l) => l.map(([x]) => x);

describe('o tipo do registro decide os links, não a aba', () => {
  it('hostel adicionado pela aba Hotéis mantém Hostelworld e Booking.com (e o site), como na lista e no detalhe', () => {
    const expected = ['Ver informações no site do local (casavelha.example.com.br)', 'Pesquisar no Hostelworld (via Google)', 'Pesquisar no Booking.com (via Google)'];
    expect(labels(inResults(HOSTEL))).toEqual(expected);
    expect(labels(inDetail(HOSTEL))).toEqual(expected);
    expect(labels(inPlan(HOSTEL, 'hotel'))).toEqual(expected);
  });
  it('hotel: só Booking.com (e o site) nas três telas', () => {
    const expected = ['Ver informações no site do local (marazul.example.com.br)', 'Pesquisar no Booking.com (via Google)'];
    for (const l of [inResults(HOTEL), inDetail(HOTEL), inPlan(HOTEL, 'hotel')]) expect(labels(l)).toEqual(expected);
  });
  it('pousada adicionada pela aba Hotéis NÃO ganha pesquisa que não existe na lista nem no detalhe', () => {
    for (const l of [inResults(POUSADA), inDetail(POUSADA), inPlan(POUSADA, 'hotel'), inPlan(POUSADA, 'pousada')]) expect(l).toEqual([]);
  });
  it('camping e registro sem site: nenhum link em lugar nenhum', () => {
    for (const l of [inResults(CAMP), inDetail(CAMP), inPlan(CAMP, 'hotel'), inPlan(CAMP, 'camping')]) expect(l).toEqual([]);
  });
  it('os destinos (href) são idênticos nas três telas, gerados pelo mesmo resolvedor', () => {
    for (const r of [HOSTEL, HOTEL, POUSADA, CAMP]) {
      const a = inResults(r); const b = inDetail(r); const c = inPlan(r, 'hotel');
      expect(b).toEqual(a);
      expect(c).toEqual(a);
      expect(a).toEqual(stayLinks(r).map((l) => [l.label, l.href]));
    }
  });
});

describe('entrada do planejador: compatibilidade e tipos', () => {
  it('o id continua com o prefixo da aba (planos salvos e "No planejador ✓" seguem valendo); o tipo é o do registro', () => {
    const e = stayEntryForPlan(HOSTEL, 'hotel');
    expect(e.id).toBe('hotel:osm:h1');
    expect(e.kind).toBe('hostel');
    expect(addStay({ stays: [] }, e).added).toBe(true);
    expect(addStay({ stays: [e] }, stayEntryForPlan(HOSTEL, 'hotel')).added).toBe(false); // sem duplicar
  });
  it('registro sem tipo usa o da aba; trabalho em troca não muda', () => {
    expect(stayKindOf({}, 'hotel')).toBe('hotel');
    expect(stayKindOf({ kind: '' }, 'hostel')).toBe('hostel');
    expect(stayKindOf(null, 'camping')).toBe('camping');
    expect(stayEntryForPlan({ ...HOSTEL, kind: undefined }, 'hotel').kind).toBe('hotel');
    const work = stayEntryForPlan({ id: 'w1', hostName: 'Fazenda', lat: 0, lon: 0, source: { name: 'x', license: 'y' }, startDate: '', endDate: '', expenses: '' }, 'work_exchange');
    expect(work.kind).toBe('work_exchange');
  });
  it('hospedagens antigas salvas (tipo = nome da aba) continuam renderizando, com o rótulo de tipo correto', () => {
    const old = (kind) => ({ ...stayEntryForPlan(HOTEL, 'hotel'), kind, id: `${kind}:x` });
    const html = (kind) => renderToStaticMarkup(<TripPlan draft={{ items: [], stays: [old(kind)] }} setDraft={() => {}} />);
    expect(html('pousada')).toContain('Pousada');
    expect(html('camping')).toContain('Camping');
    expect(() => html('ecovila')).not.toThrow();
  });
  it('rótulo de tipo no planejador para os tipos dos registros', () => {
    const t = (r) => renderToStaticMarkup(<TripPlan draft={{ items: [], stays: [stayEntryForPlan(r, 'hotel')] }} setDraft={() => {}} />).replace(/<[^>]+>/g, ' ');
    expect(t(POUSADA)).toMatch(/Pousada · Paraty/);
    expect(t(CAMP)).toMatch(/Camping · Paraty/);
    expect(t(HOSTEL)).toMatch(/Hostel · Paraty/);
  });
});

describe('rodapé da tela Hospedagem', () => {
  const foot = (tab, place = 'Paraty') => renderToStaticMarkup(<PriceLinks tab={tab} place={place} />);
  const text = (h) => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  it('diz que são pesquisas no parceiro, não ofertas nem reservas confirmadas, e não fala em "ver valores e reservar"', () => {
    const t = text(foot('hotel'));
    expect(t).toContain('pesquisa no Google restrita ao site do parceiro');
    expect(t).toContain('não ofertas nem reservas confirmadas');
    expect(t).not.toMatch(/ver valores e reservar|comprar/i);
  });
  it('hotel: Booking.com; hostel: Hostelworld e Booking.com; pousada: nenhum botão nem aviso', () => {
    expect(labels(links(foot('hotel')))).toEqual(['Pesquisar no Booking.com (via Google)']);
    expect(labels(links(foot('hostel')))).toEqual(['Pesquisar no Hostelworld (via Google)', 'Pesquisar no Booking.com (via Google)']);
    expect(foot('pousada')).toBe('');
  });
  it('nenhum botão com "reservar" ou "comprar"; os links vêm do mesmo resolvedor (Google com site: do parceiro)', () => {
    for (const tab of ['hotel', 'hostel']) {
      for (const [label, href] of links(foot(tab))) {
        expect(label).not.toMatch(/reserv|compr/i);
        expect(href).toMatch(/^https:\/\/www\.google\.com\/search\?q=/);
        expect(decodeURIComponent(href)).toContain('Paraty');
      }
    }
  });
});
