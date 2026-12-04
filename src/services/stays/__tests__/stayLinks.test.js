import { describe, expect, it } from 'vitest';
import { searchLabel, stayLinks, websiteLabel } from '../stayLinks.js';

const base = { name: 'Hotel Mar Azul', city: 'Paraty', kind: 'hotel' };
const kinds = (l) => l.map((x) => x.kind);

describe('site informativo do próprio estabelecimento', () => {
  it('https válido: link informativo com o domínio no rótulo, href intacto e sem "sponsored"', () => {
    const l = stayLinks({ ...base, website: 'https://www.marazul.com.br/quartos?ref=osm' });
    expect(l[0]).toMatchObject({ cls: 'informational', kind: 'website', href: 'https://www.marazul.com.br/quartos?ref=osm', host: 'www.marazul.com.br', label: 'Ver informações no site do local (marazul.com.br)', rel: 'noopener noreferrer' });
  });
  it('http, javascript:, malformado, vazio e ausente: nenhum botão de site', () => {
    for (const website of ['http://marazul.com.br', 'javascript:alert(1)', 'marazul', '', '   ', null, undefined, 'https://user:pw@marazul.com.br', 'https://127.0.0.1/x']) {
      expect(kinds(stayLinks({ ...base, website })), String(website)).not.toContain('website');
    }
  });
  it('lê o site também de um item guardado no planejador (contact.website)', () => {
    expect(stayLinks({ ...base, contact: { website: 'https://marazul.com.br' } })[0].kind).toBe('website');
  });
});

describe('pesquisa no parceiro (montada por código)', () => {
  it('hotel: Booking.com; hostel: Hostelworld e Booking.com; rótulos "(via Google)"', () => {
    const hotel = stayLinks(base);
    expect(hotel.map((l) => l.label)).toEqual(['Pesquisar no Booking.com (via Google)']);
    const hostel = stayLinks({ ...base, kind: 'hostel' });
    expect(hostel.map((l) => l.label)).toEqual(['Pesquisar no Hostelworld (via Google)', 'Pesquisar no Booking.com (via Google)']);
    expect(hotel[0]).toMatchObject({ cls: 'search', kind: 'search', host: 'www.google.com' });
    expect(decodeURIComponent(hotel[0].href)).toContain('Hotel Mar Azul Paraty site:booking.com');
    expect(hostel[0].href).toContain(encodeURIComponent('site:hostelworld.com'));
    expect(searchLabel('Booking.com')).toBe('Pesquisar no Booking.com (via Google)');
    expect(websiteLabel('www.x.com')).toBe('Ver informações no site do local (x.com)');
  });
  it('sem nome real (ausente ou "Local sem nome"), ou tipo sem parceiro (camping, pousada): sem pesquisa', () => {
    for (const name of [undefined, '', '   ', 'Local sem nome']) expect(kinds(stayLinks({ ...base, name }))).toEqual([]);
    for (const kind of ['camp_site', 'guest_house', 'motel', undefined]) expect(kinds(stayLinks({ ...base, kind }))).toEqual([]);
  });
  it('site vem antes da pesquisa; sem nenhum destino seguro, lista vazia', () => {
    expect(kinds(stayLinks({ ...base, website: 'https://marazul.com.br' }))).toEqual(['website', 'search']);
    expect(stayLinks({ name: 'x', kind: 'camp_site' })).toEqual([]);
    expect(stayLinks(null)).toEqual([]);
    expect(stayLinks('x')).toEqual([]);
  });
  it('nenhum rótulo diz comprar ou reservar, e nenhum link é classificado como oferta', () => {
    const all = stayLinks({ ...base, kind: 'hostel', website: 'https://marazul.com.br' });
    for (const l of all) {
      expect(l.label).not.toMatch(/compr|reserv/i);
      expect(l.cls).not.toBe('offer');
    }
  });
});
