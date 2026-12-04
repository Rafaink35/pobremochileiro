// RouteExplorer (hotéis do destino): o tipo do registro é preservado ao adicionar ao planejador, e os links batem com lista e detalhe.
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { routeHotelEntry, routeHotelGroup } from '../RouteExplorer.jsx';
import { StayResults } from '../StayResults.jsx';
import { PlaceDetail } from '../PlaceDetail.jsx';
import { TripPlan } from '../TripPlan.jsx';
import { addStay } from '../../services/planner/stays.js';
import { stayLinks } from '../../services/stays/stayLinks.js';

const SRC = [{ provider: 'osm', name: 'OpenStreetMap', originalId: 'n', attribution: '© OSM', license: 'ODbL', collectedAt: '2026-05-01' }];
const rec = (id, name, kind, website = null) => ({ id, name, kind, city: 'Paraty', region: 'RJ', section: 'noPrice', amenities: {}, pricing: { class: 'unavailable' }, website, sources: SRC, source: SRC[0], lat: -23.2, lon: -44.7 });
const HOSTEL = rec('osm:h1', 'Hostel Casa Velha', 'hostel', 'https://casavelha.example.com.br');
const HOTEL = rec('osm:t1', 'Hotel Mar Azul', 'hotel', 'https://marazul.example.com.br');
const POUSADA = rec('osm:p1', 'Pousada do Sol', 'guest_house');
const META = { destination: { label: 'Paraty', radiusM: 5000 }, collectedAt: '2026-11-28', counts: { total: 1, shown: 1 }, sources: [] };

const LINK = /^(Ver informações no site do local|Pesquisar no)/;
const links = (html) => [...html.matchAll(/<a [^>]*href="([^"]+)"[^>]*>([^<]+)<\/a>/g)].map(([, href, label]) => [label, href.replace(/&amp;/g, '&')]).filter(([label]) => LINK.test(label));
const inResults = (r) => links(renderToStaticMarkup(<StayResults meta={META} records={[r]} kindName={{}} onOpen={() => {}} onAdd={() => {}} inPlan={() => false} />));
const inDetail = (r) => links(renderToStaticMarkup(<PlaceDetail kind="camping" place={r} onBack={() => {}} onAddToPlan={() => {}} added={false} />));
const inPlan = (r) => links(renderToStaticMarkup(<TripPlan draft={{ items: [], stays: [routeHotelEntry(r)] }} setDraft={() => {}} />));
const labels = (l) => l.map(([x]) => x);

describe('RouteExplorer preserva o tipo do registro', () => {
  it('hostel: id com prefixo hostel, tipo hostel, Hostelworld e Booking.com como na lista e no detalhe', () => {
    const e = routeHotelEntry(HOSTEL);
    expect(e).toMatchObject({ id: 'hostel:osm:h1', kind: 'hostel' });
    expect(labels(inPlan(HOSTEL))).toEqual(['Ver informações no site do local (casavelha.example.com.br)', 'Pesquisar no Hostelworld (via Google)', 'Pesquisar no Booking.com (via Google)']);
  });
  it('hotel: id com prefixo hotel, tipo hotel, só Booking.com (e o site)', () => {
    expect(routeHotelEntry(HOTEL)).toMatchObject({ id: 'hotel:osm:t1', kind: 'hotel' });
    expect(labels(inPlan(HOTEL))).toEqual(['Ver informações no site do local (marazul.example.com.br)', 'Pesquisar no Booking.com (via Google)']);
  });
  it('pousada: o id segue o prefixo antigo (hotel:), mas o tipo é guest_house e NÃO ganha pesquisa no Booking', () => {
    expect(routeHotelGroup(POUSADA)).toBe('hotel');
    expect(routeHotelEntry(POUSADA)).toMatchObject({ id: 'hotel:osm:p1', kind: 'guest_house' });
    expect(inPlan(POUSADA)).toEqual([]);
    expect(renderToStaticMarkup(<TripPlan draft={{ items: [], stays: [routeHotelEntry(POUSADA)] }} setDraft={() => {}} />)).toMatch(/Pousada · Paraty/);
  });
  it('os links do planejador são idênticos aos da lista, do detalhe e do resolvedor, para os três tipos', () => {
    for (const r of [HOSTEL, HOTEL, POUSADA]) {
      const a = inResults(r);
      expect(inDetail(r)).toEqual(a);
      expect(inPlan(r)).toEqual(a);
      expect(a).toEqual(stayLinks(r).map((l) => [l.label, l.href]));
    }
  });
});

describe('compatibilidade e fallback seguro', () => {
  it('registro sem tipo usa o grupo do RouteExplorer (hotel) como fallback e não quebra', () => {
    const noKind = { ...HOTEL, kind: undefined };
    const e = routeHotelEntry(noKind);
    expect(e).toMatchObject({ id: 'hotel:osm:t1', kind: 'hotel' });
    expect(() => renderToStaticMarkup(<TripPlan draft={{ items: [], stays: [e] }} setDraft={() => {}} />)).not.toThrow();
  });
  it('o id não muda: o mesmo local não entra duas vezes, nem em planos salvos antes da correção', () => {
    const before = { id: 'hotel:osm:p1', kind: 'hotel', name: 'Pousada do Sol', city: 'Paraty', contact: {}, dates: {}, transport: {}, cost: { status: 'unknown', price: null }, source: { name: 'OSM' } }; // gravado pelo código antigo
    expect(addStay({ stays: [before] }, routeHotelEntry(POUSADA)).added).toBe(false);
    expect(addStay({ stays: [] }, routeHotelEntry(POUSADA)).added).toBe(true);
    const e = routeHotelEntry(HOSTEL);
    expect(addStay({ stays: [e] }, routeHotelEntry(HOSTEL)).added).toBe(false);
  });
  it('plano salvo antes da correção (pousada com tipo hotel) continua renderizando, como antes', () => {
    const before = { ...routeHotelEntry(POUSADA), kind: 'hotel' };
    expect(() => renderToStaticMarkup(<TripPlan draft={{ items: [], stays: [before] }} setDraft={() => {}} />)).not.toThrow();
  });
});
