import { useState } from 'react';
import { Plane } from 'lucide-react';
import { fetchCalendar, fetchFlights, UNEXPECTED_RESPONSE } from '../api/flights.js';
import { airlineName } from '../data/airlines.js';
import { linkPresentation } from '../services/links/linkClass.js';
import { flightPlanMeta } from './TripPlan.jsx';

const brl = (n) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const fmtDate = (iso) => (iso ? new Date(iso).toLocaleDateString('pt-BR') : '—');

const monthLabel = (ym) => {
  const [y, m] = ym.split('-').map(Number);
  const name = new Date(y, m - 1, 1).toLocaleDateString('pt-BR', { month: 'short' }).replace('.', '');
  return `${name}/${String(y).slice(2)}`;
};

const EMPTY = { origin: '', destination: '', date: '', returnDate: '', month: '', oneWay: false, adults: '1' };

/** Uma linha de resultado. O botão do link vem da classe do link (busca = "Pesquisar no ..."); link inválido não gera botão. */
export function FlightRow({ flight: f, added, onAdd }) {
  const link = linkPresentation(f.link);
  const priced = Number.isFinite(f.total) && f.total > 0; // preço ausente nunca vira zero
  return (
    <li className="flight-row">
      <span>
        <b>{priced ? brl(f.total) : 'Preço indisponível'}</b>
        {priced && f.passengers > 1 ? ` (${brl(f.price)} por pessoa)` : ''} · {f.airline} · {fmtDate(f.departureAt)}
        {f.returnAt ? ` → ${fmtDate(f.returnAt)}` : ''}
        {f.transfers === 0 ? ' · direto' : ` · ${f.transfers} escala(s)`}
      </span>
      {link && <a className="btn-outline" href={link.href} target="_blank" rel="noopener noreferrer sponsored">{link.label}</a>}
      {onAdd && priced && (
        <button type="button" className="btn-primary" onClick={() => onAdd(f)} disabled={added}>
          {added ? 'No plano ✓' : 'Adicionar ao plano'}
        </button>
      )}
    </li>
  );
}

/**
 * Resultado de uma busca como estado da tela. Resposta inválida da API (HTML, JSON sem `flights`, erro HTTP, rede) vira
 * `status: 'error'` com mensagem, nunca uma lista vazia "bem-sucedida"; só uma resposta válida e vazia vira `done` sem voos.
 * `fetcher` é injetável para teste.
 */
export async function runFlightSearch(form, fetcher = fetchFlights, now = () => new Date().toISOString()) {
  try {
    const data = await fetcher({ ...form, adults: Number(form.adults) });
    if (!Array.isArray(data?.flights)) throw new Error(UNEXPECTED_RESPONSE);
    // Guarda com o resultado o contexto da consulta (momento, moeda devolvida pela fonte, tipo de busca): é ele que vai para o plano.
    return { status: 'done', flights: data.flights, error: '', approximate: data.approximate, currency: data.currency, consultedAt: now(), oneWay: form.oneWay };
  } catch (err) {
    return { status: 'error', flights: [], error: err?.message || UNEXPECTED_RESPONSE };
  }
}

export function FlightsCard({ onUseInPlan }) {
  const [form, setForm] = useState(EMPTY);
  const [state, setState] = useState({ status: 'idle', flights: [], error: '' });
  const [cal, setCal] = useState({ status: 'idle', months: [], error: '' });
  const [added, setAdded] = useState(() => new Set());
  const set = (k) => (e) => {
    const value = e.target.type === 'checkbox' ? e.target.checked : e.target.value.trim();
    setForm((f) => ({ ...f, [k]: value }));
  };

  const submit = async (e) => {
    e.preventDefault();
    if (!form.oneWay && form.date && form.returnDate && form.returnDate < form.date) {
      setState({ status: 'error', flights: [], error: 'A volta precisa ser depois da ida.' });
      return;
    }
    setState({ status: 'loading', flights: [], error: '' });
    setState(await runFlightSearch(form));
  };

  const loadCalendar = async () => {
    if (!/^[A-Za-z]{3}$/.test(form.origin) || !/^[A-Za-z]{3}$/.test(form.destination)) {
      setCal({ status: 'error', months: [], error: 'Preencha origem e destino (códigos de 3 letras).' });
      return;
    }
    setCal({ status: 'loading', months: [], error: '' });
    try {
      const data = await fetchCalendar(form);
      setCal({ status: 'done', months: data.months, error: '' });
    } catch (err) {
      setCal({ status: 'error', months: [], error: err.message });
    }
  };

  const useFlight = (f) => {
    onUseInPlan([{
      label: `Voo ${form.origin.toUpperCase()} → ${form.destination.toUpperCase()} (${fmtDate(f.departureAt)}${f.returnAt ? ` a ${fmtDate(f.returnAt)}` : ''})`,
      amount: f.total.toFixed(2).replace('.', ','),
      url: f.link,
      ...flightPlanMeta({ passengers: f.passengers, oneWay: state.oneWay, hasReturn: Boolean(f.returnAt), currency: state.currency, consultedAt: state.consultedAt }),
      partner: 'Aviasales',
      carrier: airlineName(f.airline),
    }]);
    setAdded((old) => new Set([...old, f.link]));
  };

  const pickMonth = (month) => setForm((f) => ({ ...f, month, date: '', returnDate: '' }));

  return (
    <section className="flights-card">
      <h3>
        <Plane size={18} aria-hidden="true" /> Passagens mais baratas
      </h3>
      <form onSubmit={submit} className="flights-form">
        <div className="trip-type" role="radiogroup" aria-label="Tipo de viagem">
          <label className="check">
            <input type="radio" name="trip" checked={!form.oneWay} onChange={() => setForm((f) => ({ ...f, oneWay: false }))} />
            Ida e volta
          </label>
          <label className="check">
            <input type="radio" name="trip" checked={form.oneWay} onChange={() => setForm((f) => ({ ...f, oneWay: true, returnDate: '' }))} />
            Só ida
          </label>
        </div>
        <label>
          Origem (IATA)
          <input value={form.origin} onChange={set('origin')} placeholder="GRU" maxLength={3} required />
        </label>
        <label>
          Destino (IATA)
          <input value={form.destination} onChange={set('destination')} placeholder="LIS" maxLength={3} required />
        </label>
        <label>
          Dia da ida
          <input type="date" value={form.date} onChange={set('date')} />
        </label>
        <label>
          Dia da volta
          <input type="date" value={form.returnDate} min={form.date || undefined} onChange={set('returnDate')} disabled={form.oneWay} />
        </label>
        <label>
          Ou só o mês
          <input type="month" value={form.month} onChange={set('month')} disabled={Boolean(form.date)} />
        </label>
        <label>
          Passageiros
          <select value={form.adults} onChange={set('adults')}>
            {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <button className="btn-outline" type="submit" disabled={state.status === 'loading'}>
          {state.status === 'loading' ? 'Buscando…' : 'Buscar'}
        </button>
      </form>
      <div className="month-calendar">
        <button type="button" className="btn-outline" onClick={loadCalendar} disabled={cal.status === 'loading'}>
          {cal.status === 'loading' ? 'Procurando…' : 'Ver o melhor mês para viajar'}
        </button>
        {cal.status === 'error' && <p role="alert">{cal.error}</p>}
        {cal.status === 'done' && (
          <>
            <div className="month-grid">
              {cal.months.map((m) => (
                <button
                  type="button"
                  key={m.month}
                  className={`month-cell${m.isBest ? ' best' : ''}`}
                  disabled={m.price == null}
                  onClick={() => pickMonth(m.month)}
                >
                  <span>{monthLabel(m.month)}</span>
                  <b>{m.price == null ? '—' : brl(m.price)}</b>
                  {m.isBest && <em>mais barato</em>}
                </button>
              ))}
            </div>
            <p className="flights-note">
              Menor preço guardado por mês (cache). Toque em um mês para escolhê-lo e depois clique em Buscar.
            </p>
          </>
        )}
      </div>
      {state.status === 'error' && <p role="alert">{state.error}</p>}
      {state.status === 'done' && state.flights.length === 0 && (
        <p>Nenhum preço guardado para essa rota. Tente outras datas, só o mês ou outro destino.</p>
      )}
      {state.approximate && (
        <p>Não há preço guardado para os dias exatos. Mostrando as opções mais baratas do mesmo mês.</p>
      )}
      <ul className="flights-list">
        {state.flights.map((f) => (
          <FlightRow key={f.link} flight={f} added={added.has(f.link)} onAdd={onUseInPlan ? useFlight : null} />
        ))}
      </ul>
      <p className="flights-note">Preços de cache (até 48h), em reais. O site do Aviasales pode mostrar o valor em dólar: use o preço acima como referência e confirme lá antes de comprar.</p>
    </section>
  );
}
