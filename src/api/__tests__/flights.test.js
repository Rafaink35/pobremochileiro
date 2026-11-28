import { afterEach, describe, expect, it, vi } from 'vitest';
import { NETWORK_ERROR, UNEXPECTED_RESPONSE, fetchCalendar, fetchFlights } from '../flights.js';

const q = { origin: 'GIG', destination: 'SSA', adults: 1 };
const json = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const html = (status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => { throw new SyntaxError('Unexpected token <'); } });
const stub = (res) => vi.stubGlobal('fetch', vi.fn(async () => res));
afterEach(() => vi.unstubAllGlobals());

const FLIGHT = { price: 450, total: 450, passengers: 1, airline: 'LA', departureAt: '2026-12-27T10:00:00Z', returnAt: null, transfers: 0, link: 'https://www.aviasales.com/search/GIG2712SSA1' };

describe('fetchFlights: resposta válida', () => {
  it('HTTP 200 com JSON válido devolve os voos e os demais campos', async () => {
    stub(json({ approximate: false, currency: 'BRL', flights: [FLIGHT] }));
    const data = await fetchFlights(q);
    expect(data.flights).toEqual([FLIGHT]);
    expect(data.currency).toBe('BRL');
  });
  it('lista vazia numa resposta VÁLIDA é "sem resultado", não erro', async () => {
    stub(json({ approximate: false, currency: 'BRL', flights: [] }));
    await expect(fetchFlights(q)).resolves.toMatchObject({ flights: [] });
  });
});

describe('fetchFlights: resposta inválida nunca vira "nenhum voo"', () => {
  it('HTTP 200 com HTML (servidor sem a API, página de erro) é erro', async () => {
    stub(html(200));
    await expect(fetchFlights(q)).rejects.toThrow(UNEXPECTED_RESPONSE);
  });
  it('HTTP 200 com JSON sem a propriedade flights é erro', async () => {
    for (const body of [{}, { currency: 'BRL' }, { error: 'x' }]) {
      stub(json(body));
      await expect(fetchFlights(q), JSON.stringify(body)).rejects.toThrow(UNEXPECTED_RESPONSE);
    }
  });
  it('flights nulo, de tipo errado ou com itens que não são objetos é erro', async () => {
    for (const flights of [null, 'x', 5, {}, true, [null], [1], ['a'], [[]], [FLIGHT, null]]) {
      stub(json({ flights }));
      await expect(fetchFlights(q), JSON.stringify(flights)).rejects.toThrow(UNEXPECTED_RESPONSE);
    }
  });
  it('corpo JSON que não é objeto (null, lista, texto, número) é erro', async () => {
    for (const body of [null, [], 'ok', 42]) {
      stub(json(body));
      await expect(fetchFlights(q), JSON.stringify(body)).rejects.toThrow(UNEXPECTED_RESPONSE);
    }
  });
  it('HTTP 4xx/5xx: usa a mensagem do servidor quando há; sem ela, informa o status; erro de servidor não vira "sem voos"', async () => {
    stub(json({ error: 'voos não configurados no servidor' }, 503));
    await expect(fetchFlights(q)).rejects.toThrow('voos não configurados no servidor');
    stub(json({ error: 'use códigos IATA de 3 letras' }, 400));
    await expect(fetchFlights(q)).rejects.toThrow('use códigos IATA de 3 letras');
    stub(html(502));
    await expect(fetchFlights(q)).rejects.toThrow(/HTTP 502/);
    stub(json({ flights: [FLIGHT] }, 500)); // status de erro vale mais que um corpo que pareça bom
    await expect(fetchFlights(q)).rejects.toThrow(/HTTP 500/);
    stub(json({ error: '   ' }, 500));
    await expect(fetchFlights(q)).rejects.toThrow(/HTTP 500/);
  });
  it('falha de rede vira mensagem compreensível', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    await expect(fetchFlights(q)).rejects.toThrow(NETWORK_ERROR);
  });
});

describe('fetchCalendar (mesma proteção; o cartão de voos também consome `months`)', () => {
  const month = { month: '2026-12', price: 400, isBest: true };
  it('válido devolve os meses', async () => {
    stub(json({ months: [month] }));
    expect((await fetchCalendar(q)).months).toEqual([month]);
  });
  it('HTML, sem months, months inválido, item sem month, HTTP 5xx e rede são erros', async () => {
    stub(html(200)); await expect(fetchCalendar(q)).rejects.toThrow(UNEXPECTED_RESPONSE);
    for (const body of [{}, { months: null }, { months: 'x' }, { months: [null] }, { months: [{ price: 1 }] }, { months: [{ month: 202612 }] }]) {
      stub(json(body)); await expect(fetchCalendar(q), JSON.stringify(body)).rejects.toThrow(UNEXPECTED_RESPONSE);
    }
    stub(json({ error: 'serviço de voos indisponível' }, 502)); await expect(fetchCalendar(q)).rejects.toThrow('serviço de voos indisponível');
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('x'); }));
    await expect(fetchCalendar(q)).rejects.toThrow(NETWORK_ERROR);
  });
});
