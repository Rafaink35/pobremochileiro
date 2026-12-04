// Voo → plano: o botão do link diz o que o link é (busca ≠ compra) e o preço entra no plano com procedência.
// Testes de marcação estática e de lógica pura (sem rede, sem navegador).
import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { FlightRow } from '../FlightsCard.jsx';
import { OptionRow } from '../RouteExplorer.jsx';
import { TripPlan, flightPlanMeta, priceContext } from '../TripPlan.jsx';
import { addPlanItems } from '../../services/planner/plans.js';
import { planSummary } from '../../services/planner/stays.js';

const SEARCH = 'https://www.aviasales.com/search/GIG2712LIS1?currency=brl&marker=123456';
const FLIGHT = { price: 1000, total: 2000, passengers: 2, airline: 'TP', departureAt: '2026-12-27T10:00:00Z', returnAt: null, transfers: 0, link: SEARCH };
const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const anchors = (html) => (html.match(/<a [^>]*>/g) ?? []).length;

describe('rótulos nos três componentes', () => {
  it('FlightsCard: link de busca vira "Pesquisar no Aviasales", sem "Comprar", e preserva o href original', () => {
    const html = renderToStaticMarkup(<FlightRow flight={FLIGHT} added={false} onAdd={() => {}} />);
    expect(html).toContain('Pesquisar no Aviasales');
    expect(html).toContain(`href="${SEARCH.replace(/&/g, '&amp;')}"`);
    expect(html).not.toMatch(/Comprar|Reservar/i);
    expect(html).toContain('Adicionar ao plano');
  });
  it('FlightsCard: link inválido não gera botão; preço ausente aparece como indisponível, não como R$ 0, e não pode ser adicionado', () => {
    const bad = renderToStaticMarkup(<FlightRow flight={{ ...FLIGHT, link: 'http://evil.example/x' }} added={false} onAdd={() => {}} />);
    expect(anchors(bad)).toBe(0);
    const noPrice = text(renderToStaticMarkup(<FlightRow flight={{ ...FLIGHT, total: null, price: null }} added={false} onAdd={() => {}} />));
    expect(noPrice).toContain('Preço indisponível');
    expect(noPrice).not.toMatch(/R\$\s?0[,\s]/);
    expect(noPrice).not.toContain('Adicionar ao plano');
  });
  it('RouteExplorer: opção de voo usa o mesmo rótulo; link inválido não gera botão de link', () => {
    const option = { id: 'flight:x', kind: 'flight', title: 'Voo GIG → LIS', modes: ['plane'], price: 2000, detail: 'TP · direto', url: SEARCH, source: 'Aviasales (Travelpayouts) · preço de cache, até 48 h' };
    const props = { origin: { city: 'Rio' }, destination: { city: 'Lisboa' }, onAdd: () => {}, added: false };
    const ok = renderToStaticMarkup(<OptionRow option={option} {...props} />);
    expect(ok).toContain('Pesquisar no Aviasales');
    expect(ok).not.toMatch(/Comprar|Reservar/i);
    const bad = renderToStaticMarkup(<OptionRow option={{ ...option, url: 'javascript:alert(1)' }} {...props} />);
    expect(bad).not.toContain('Pesquisar no');
    expect(bad).not.toContain('javascript:');
  });
  it('TripPlan: item com link de busca mostra "Pesquisar no Aviasales", nunca "Comprar no ..."', () => {
    const html = renderToStaticMarkup(<TripPlan draft={{ items: [{ id: 'a', category: 'Transporte', label: 'Voo', amount: '2.000,00', url: SEARCH, ...flightPlanMeta({ passengers: 2 }) }] }} setDraft={() => {}} />);
    expect(html).toContain('Pesquisar no Aviasales');
    expect(html).not.toMatch(/Comprar no|Reservar/);
  });
  it('TripPlan: URL inválida, http ou de domínio desconhecido não gera botão de link', () => {
    for (const url of ['http://www.aviasales.com/search/GIG1', 'https://example.com/oferta', 'javascript:alert(1)', '']) {
      const html = renderToStaticMarkup(<TripPlan draft={{ items: [{ id: 'a', category: 'Transporte', label: 'Voo', amount: '100,00', url }] }} setDraft={() => {}} />);
      expect(html, url).not.toContain('plan-reserve');
    }
  });
});

describe('metadados do preço do voo no plano', () => {
  it('registra status published, fonte, moeda da fonte, unidade e momento da consulta; nunca marca como confirmado', () => {
    const m = flightPlanMeta({ passengers: 2, oneWay: true, currency: 'BRL', consultedAt: '2026-11-28T15:30:00.000Z' });
    expect(m).toEqual({ status: 'published', unitLabel: 'total para 2 passageiros (só ida)', source: 'Aviasales · cache até 48 h', currency: 'BRL', consultedAt: '2026-11-28T15:30:00.000Z' });
    expect(Object.keys(m)).not.toContain('amount');
  });
  it('unidade só descreve ida/volta quando provada; sem moeda ou data informada, o campo não é inventado', () => {
    expect(flightPlanMeta({ passengers: 1, hasReturn: true }).unitLabel).toBe('total para 1 passageiro (ida e volta)');
    expect(flightPlanMeta({ passengers: 3 }).unitLabel).toBe('total para 3 passageiros');
    expect(flightPlanMeta({}).unitLabel).toBe('total');
    const semFonte = flightPlanMeta({ passengers: 1, currency: 'real', consultedAt: 'ontem' });
    expect(semFonte).not.toHaveProperty('currency');
    expect(semFonte).not.toHaveProperty('consultedAt');
    expect(flightPlanMeta({ currency: 'brl' }).currency).toBe('BRL');
  });
  it('o item gravado pelo addPlanItems mantém os metadados, inclusive depois de salvar e reler (localStorage)', () => {
    const row = { label: 'Voo GIG → LIS', amount: '2.000,00', url: SEARCH, ...flightPlanMeta({ passengers: 2, oneWay: true, currency: 'BRL', consultedAt: '2026-11-28T15:30:00.000Z' }), partner: 'Aviasales', carrier: 'TAP' };
    const draft = addPlanItems({ items: [] }, [row]);
    const reloaded = JSON.parse(JSON.stringify(draft));
    expect(reloaded.items[0]).toMatchObject({ category: 'Transporte', status: 'published', currency: 'BRL', unitLabel: 'total para 2 passageiros (só ida)', source: 'Aviasales · cache até 48 h', consultedAt: '2026-11-28T15:30:00.000Z', partner: 'Aviasales' });
  });
});

describe('apresentação no Planejador', () => {
  const when = '2026-11-28T15:30:00.000Z';
  const flightItem = { id: 'a', category: 'Transporte', label: 'Voo GIG → LIS', amount: '2.000,00', url: SEARCH, ...flightPlanMeta({ passengers: 2, oneWay: true, currency: 'BRL', consultedAt: when }) };
  const render = (items) => text(renderToStaticMarkup(<TripPlan draft={{ items }} setDraft={() => {}} />));

  it('mostra "publicado, não reconfirmado", fonte, data da consulta, unidade e moeda', () => {
    const t = render([flightItem]);
    expect(t).toContain('publicado, não reconfirmado');
    expect(t).toContain('total para 2 passageiros (só ida)');
    expect(t).toContain('BRL');
    expect(t).toContain('Fonte: Aviasales · cache até 48 h');
    expect(t).toContain('consultado em 28/11/2026');
    expect(t).not.toMatch(/reconfirmado e|garantido|confirmado pelo/i);
  });
  it('item sem valor mostra "Preço indisponível", sem R$ 0 nem contexto de preço', () => {
    const t = render([{ ...flightItem, amount: '' }]);
    expect(t).toContain('Preço indisponível');
    expect(t).not.toContain('consultado em');
    expect(priceContext({ ...flightItem, amount: '   ' })).toBeNull();
    expect(planSummary({ items: [{ ...flightItem, amount: '' }] }).knownTotal).toBe(0); // ausente fica fora da soma e pendente
    expect(planSummary({ items: [{ ...flightItem, amount: '' }] }).unknown.length).toBe(1);
  });
  it('plano antigo (sem metadados) continua igual: sem linha de contexto, selo antigo e total inalterado', () => {
    const old = [{ id: 'o1', category: 'Transporte', label: 'Ônibus Rio → SP', amount: '120,00' }, { id: 'o2', category: 'Comida', label: 'Comida', amount: '50,00', status: 'estimate' }];
    const t = render(old);
    expect(t).not.toContain('plan-price-meta');
    expect(t).not.toContain('consultado em');
    expect(t).toContain('informado por você');
    expect(t).toContain('estimativa');
    expect(planSummary({ items: old }).knownTotal).toBe(170);
  });
  it('valor corrigido à mão deixa de exibir a procedência do cache', () => {
    expect(priceContext({ ...flightItem, status: 'manual', adjusted: true })).toBeNull();
  });
});

describe('o orçamento continua saindo do mesmo motor, com os mesmos números', () => {
  it('trocar os metadados não muda totais, mínimo nem pendências do planSummary', () => {
    const base = [{ id: 'a', category: 'Transporte', label: 'Voo', amount: '2.000,00', url: SEARCH }, { id: 'b', category: 'Comida', label: 'Comida', amount: '300,00' }];
    const withMeta = base.map((it) => (it.id === 'a' ? { ...it, ...flightPlanMeta({ passengers: 2, oneWay: true, currency: 'BRL', consultedAt: '2026-11-28T15:30:00.000Z' }) } : it));
    const a = planSummary({ items: base, budget: '5000' });
    const b = planSummary({ items: withMeta, budget: '5000' });
    for (const k of ['knownTotal', 'confirmedTotal', 'estimatedTotal', 'minimumTotal', 'fit', 'unknown', 'complete', 'essentialMissing']) expect(b[k], k).toEqual(a[k]);
    expect(b.knownTotal).toBe(2300);
  });
});
