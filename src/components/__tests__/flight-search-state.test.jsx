// Estado da tela de voos para cada tipo de resposta da API: erro vira mensagem (sem tela branca), vazio legítimo continua "sem resultado".
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { FlightRow, runFlightSearch } from '../FlightsCard.jsx';
import { NETWORK_ERROR, UNEXPECTED_RESPONSE } from '../../api/flights.js';

const form = { origin: 'GIG', destination: 'SSA', date: '2026-12-27', returnDate: '', month: '', oneWay: true, adults: '2' };
const FLIGHT = { price: 450, total: 900, passengers: 2, airline: 'LA', departureAt: '2026-12-27T10:00:00Z', returnAt: null, transfers: 0, link: 'https://www.aviasales.com/search/GIG2712SSA2' };
const res = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const htmlRes = (status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => { throw new SyntaxError('<'); } });
const stub = (r) => vi.stubGlobal('fetch', vi.fn(async () => r));
afterEach(() => vi.unstubAllGlobals());
const NOW = () => '2026-11-28T15:30:00.000Z';

describe('runFlightSearch: do pedido ao estado da tela', () => {
  it('resposta válida com voos: done, com o contexto da consulta e a lista utilizável pelo cartão', async () => {
    stub(res({ approximate: false, currency: 'BRL', flights: [FLIGHT] }));
    const s = await runFlightSearch(form, undefined, NOW);
    expect(s).toMatchObject({ status: 'done', flights: [FLIGHT], currency: 'BRL', consultedAt: NOW(), oneWay: true, error: '' });
    expect(() => s.flights.map((f) => renderToStaticMarkup(<FlightRow flight={f} added={false} onAdd={() => {}} />))).not.toThrow();
  });
  it('estado legítimo sem resultados: done com lista vazia (a tela mostra "Nenhum preço guardado"), sem erro', async () => {
    stub(res({ approximate: false, currency: 'BRL', flights: [] }));
    const s = await runFlightSearch(form);
    expect(s.status).toBe('done');
    expect(s.flights).toEqual([]);
    expect(s.error).toBe('');
  });
  it('HTML com status 200, JSON sem flights e flights inválido: estado de erro com mensagem e lista vazia (nada de tela branca)', async () => {
    for (const r of [htmlRes(200), res({}), res({ flights: null }), res({ flights: 'x' }), res({ flights: [null] }), res([])]) {
      stub(r);
      const s = await runFlightSearch(form);
      expect(s).toMatchObject({ status: 'error', flights: [], error: UNEXPECTED_RESPONSE });
      expect(Array.isArray(s.flights)).toBe(true); // o cartão faz flights.map/length: sempre lista
    }
  });
  it('HTTP 5xx, 4xx e falha de rede: erro com mensagem, nunca "sem resultado"', async () => {
    stub(res({ error: 'voos não configurados no servidor' }, 503));
    expect(await runFlightSearch(form)).toMatchObject({ status: 'error', flights: [], error: 'voos não configurados no servidor' });
    stub(htmlRes(502));
    expect((await runFlightSearch(form)).error).toMatch(/HTTP 502/);
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    expect(await runFlightSearch(form)).toMatchObject({ status: 'error', flights: [], error: NETWORK_ERROR });
  });
  it('mesmo com um fetcher que devolve lixo (defesa em profundidade) o estado é de erro', async () => {
    for (const bad of [undefined, null, {}, { flights: undefined }, { flights: {} }]) {
      expect(await runFlightSearch(form, async () => bad)).toMatchObject({ status: 'error', flights: [] });
    }
    expect(await runFlightSearch(form, async () => { throw new Error('boom'); })).toMatchObject({ status: 'error', error: 'boom' });
  });
  it('uma nova tentativa depois do erro funciona (o estado não fica preso)', async () => {
    stub(htmlRes(200));
    expect((await runFlightSearch(form)).status).toBe('error');
    stub(res({ currency: 'BRL', flights: [FLIGHT] }));
    expect((await runFlightSearch(form)).status).toBe('done');
  });
});
