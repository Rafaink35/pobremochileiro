import { describe, it, expect } from 'vitest';
import { LINK_CLASS, LINK_REGISTRY, classifyLink, linkLabel, linkPresentation } from '../linkClass.js';

const SEARCH = 'https://www.aviasales.com/search/GIG2712LIS1?currency=brl&marker=123456';
// Registro de teste com as três classes válidas: o registro de produção só conhece a BUSCA do Aviasales.
const TEST_REGISTRY = [
  { id: 'demo', name: 'Demo', hosts: ['demo.example'], rules: [
    { class: LINK_CLASS.OFFER, path: /^\/oferta\/\d+$/ },
    { class: LINK_CLASS.INFORMATIONAL, path: /^\/sobre\/[a-z-]+$/ },
    { class: LINK_CLASS.SEARCH, path: /^\/busca$/ },
  ] },
];

describe('classificação dos quatro tipos de link', () => {
  it('busca do Aviasales é search, em www e no domínio simples, e a URL original (marker e demais parâmetros) é preservada', () => {
    for (const url of [SEARCH, 'https://aviasales.com/search/GIG2712LIS1', 'https://WWW.AVIASALES.COM/search/RIO0101SAO1']) {
      const r = classifyLink(url);
      expect(r.cls).toBe(LINK_CLASS.SEARCH);
      expect(r.href).toBe(url);
      expect(r.partner).toBe('Aviasales');
    }
    expect(classifyLink(SEARCH).href).toContain('marker=123456');
  });
  it('offer e informational só existem quando o registro declara host e caminho; parâmetros e texto nunca promovem a classe', () => {
    expect(classifyLink('https://demo.example/oferta/42', TEST_REGISTRY).cls).toBe('offer');
    expect(classifyLink('https://demo.example/sobre/praia-x', TEST_REGISTRY).cls).toBe('informational');
    expect(classifyLink('https://demo.example/busca', TEST_REGISTRY).cls).toBe('search');
    expect(classifyLink('https://demo.example/busca?offer=confirmed&oferta=42&book=1', TEST_REGISTRY).cls).toBe('search');
    expect(classifyLink('https://demo.example/oferta/abc', TEST_REGISTRY).cls).toBe('invalid');
    // Em produção nenhum caminho do Aviasales vira oferta.
    for (const path of ['/search/GIG1', '/offer/1', '/booking/1', '/flights/GIG-LIS']) {
      expect(classifyLink(`https://www.aviasales.com${path}?offer=confirmed&price=0`).cls).not.toBe(LINK_CLASS.OFFER);
    }
    expect(LINK_REGISTRY.flatMap((p) => p.rules).some((r) => r.class === LINK_CLASS.OFFER)).toBe(false);
  });
  it('URL vazia, malformada, insegura ou fora dos domínios permitidos é invalid', () => {
    const bad = [
      '', '   ', null, undefined, 42, {}, 'não é url', 'www.aviasales.com/search/GIG1',
      'http://www.aviasales.com/search/GIG1', // sem https
      'javascript:alert(1)', 'data:text/html,x', 'ftp://www.aviasales.com/search/GIG1',
      'https://evil.example/search/GIG1', 'https://www.aviasales.com.evil.example/search/GIG1', 'https://evilaviasales.com/search/GIG1',
      'https://x.aviasales.com/search/GIG1', // subdomínio não listado
      'https://user:senha@www.aviasales.com/search/GIG1', 'https://www.aviasales.com:8443/search/GIG1',
      'https://www.aviasales.com/', 'https://www.aviasales.com/search/', 'https://www.aviasales.com/search/GIG1/extra', 'https://www.aviasales.com/outra/GIG1',
      'https://www.aviasales.com/search/GIG 1',
    ];
    for (const u of bad) {
      const r = classifyLink(u);
      expect(r.cls, String(u)).toBe(LINK_CLASS.INVALID);
      expect(r.href).toBeNull();
      expect(linkPresentation(u)).toBeNull();
    }
  });
  it('nunca lança, mesmo com entrada hostil', () => {
    expect(() => classifyLink({ toString() { throw new Error('x'); } })).not.toThrow();
    expect(() => classifyLink('https://[::1')).not.toThrow();
  });
});

describe('rótulos: só offer fala em comprar ou reservar', () => {
  it('busca = "Pesquisar no <parceiro>"; informativo = "Ver informações"; offer é a única com comprar/reservar; inválido = sem rótulo', () => {
    expect(linkLabel(classifyLink(SEARCH))).toBe('Pesquisar no Aviasales');
    expect(linkLabel(classifyLink('https://demo.example/sobre/praia-x', TEST_REGISTRY))).toBe('Ver informações em demo.example');
    expect(linkLabel(classifyLink('https://demo.example/oferta/42', TEST_REGISTRY))).toMatch(/comprar\/reservar em demo\.example/);
    expect(linkLabel(classifyLink('http://x'))).toBeNull();
    const others = [classifyLink(SEARCH), classifyLink('https://demo.example/sobre/praia-x', TEST_REGISTRY), classifyLink('https://demo.example/busca', TEST_REGISTRY)];
    for (const o of others) expect(linkLabel(o)).not.toMatch(/compr|reserv/i);
  });
  it('linkPresentation devolve classe, href e rótulo, ou null (sem botão)', () => {
    expect(linkPresentation(SEARCH)).toMatchObject({ cls: 'search', href: SEARCH, label: 'Pesquisar no Aviasales' });
    expect(linkPresentation('')).toBeNull();
  });
});

describe('classificação declarada pelo adaptador (hospedagem)', () => {
  it('aceita informational e search só com https, sem credenciais nem porta, preservando a URL original', async () => {
    const { classifyDeclared } = await import('../linkClass.js');
    const site = 'https://www.hotel-exemplo.com.br/sobre?utm=1';
    expect(classifyDeclared(site, 'informational')).toMatchObject({ cls: 'informational', href: site, host: 'www.hotel-exemplo.com.br' });
    const g = 'https://www.google.com/search?q=Hotel%20site%3Abooking.com';
    expect(classifyDeclared(g, 'search', { allowedHosts: ['www.google.com'], partner: 'Booking.com' })).toMatchObject({ cls: 'search', href: g, partner: 'Booking.com' });
  });
  it('bloqueia http, javascript:, vazio, malformado, credenciais, porta, host fora da lista e destinos internos', async () => {
    const { classifyDeclared } = await import('../linkClass.js');
    for (const u of ['http://hotel.com.br', 'javascript:alert(1)', 'data:text/html,x', '', '   ', null, undefined, 7, 'hotel.com.br', 'não é url', 'https://u:p@hotel.com.br', 'https://hotel.com.br:8443/', 'https://localhost/', 'https://x.localhost/', 'https://127.0.0.1/', 'https://10.0.0.5/x', 'https://[::1]/', 'https://intranet/', 'https://hotel .com.br']) {
      expect(classifyDeclared(u, 'informational').cls, String(u)).toBe('invalid');
    }
    expect(classifyDeclared('https://evil.example/search', 'search', { allowedHosts: ['www.google.com'] }).cls).toBe('invalid');
  });
  it('nunca promove: offer declarada, classe desconhecida ou invalid são rejeitadas', async () => {
    const { classifyDeclared } = await import('../linkClass.js');
    for (const cls of ['offer', 'invalid', 'qualquer', undefined, null]) expect(classifyDeclared('https://hotel.com.br/', cls).cls, String(cls)).toBe('invalid');
  });
  it('não regride a classificação de voos: busca do Aviasales continua search e offer continua inalcançável em produção', () => {
    expect(classifyLink(SEARCH).cls).toBe('search');
    expect(linkLabel(classifyLink(SEARCH))).toBe('Pesquisar no Aviasales');
    expect(classifyLink('https://www.hotel.com.br/').cls).toBe('invalid'); // a classe declarada não vaza para o registro de voos
    expect(classifyLink('https://www.aviasales.com/offer/1').cls).toBe('invalid');
  });
});
