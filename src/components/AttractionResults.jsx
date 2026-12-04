import { useState } from 'react';
import { ExternalLink, MapPin } from 'lucide-react';
import { fetchAttractions } from '../api/attractions.js';
import { ATTRACTION_CATEGORIES, CATEGORY_LABEL } from '../services/attractions/model.js';
import { osmObjectUrl } from '../services/planner/places.js';
import { stayLinks } from '../services/stays/stayLinks.js';

// Aviso exibido SÓ quando o servidor diz que a busca não teve filtro de país (`scope.countryFilter === 'none'`); a interface nunca deduz isso.
export const NO_COUNTRY_FILTER_NOTICE = 'Esta busca não possui filtro de país. Os resultados podem incluir atrações de países vizinhos.';
/** Destino escolhido (candidato ou destino da resposta) → o que se reenvia ao servidor. `id` e `ticket` é que validam país e identificador; país digitado/guardado no cliente nunca é enviado. */
export const destinationChoice = (d) => ({ lat: d.lat, lon: d.lon, name: d.name, label: d.label, id: d.id, ticket: d.ticket, regionCode: d.regionCode, radiusM: d.radiusM });
/** Parâmetros de /api/attractions: por coordenadas (destino já escolhido, com id e bilhete; `sf` = escopo da 1ª página, só em "Mostrar mais") ou pelo termo digitado. */
export const attractionParams = (extra, term, category, limit) => (extra.lat != null
  ? { lat: extra.lat, lon: extra.lon, name: extra.name, label: extra.label, id: extra.id, t: extra.ticket, rc: extra.regionCode, r: extra.radiusM, sf: extra.scopeFingerprint, category, limit }
  : { q: term, category, limit });

const km = (m) => (m < 1000 ? `${m} m` : `${(m / 1000).toFixed(1).replace('.', ',')} km`);
const dateOf = (iso) => (iso ? String(iso).slice(0, 10) : null);

/** Cartão de uma atração: só informação (nome, categoria, local, distância, horário em texto da fonte, links informativos). Sem preço. */
export function AttractionCard({ item: a, onAdd, inPlan }) {
  const added = Boolean(inPlan?.(a));
  const site = stayLinks({ website: a.website }).find((l) => l.kind === 'website'); // site oficial, só https seguro
  const osmUrl = osmObjectUrl(a.sources?.[0]?.sourceUrl);
  return (
    <article className="place-card attraction-card">
      <div>
        <h3>{a.name}</h3>
        <p>
          {CATEGORY_LABEL[a.category] ?? 'Atração'}
          {a.location ? ` · ${a.location}` : ''}
          {a.distanceM != null ? ` · ${km(a.distanceM)} do centro` : ''}
        </p>
        {a.openingHours && <p className="places-note">Horário (texto da fonte, não verificado): {a.openingHours}</p>}
        <div className="place-actions">
          {onAdd && (
            <button className="text-link" onClick={() => onAdd(a)} disabled={added}>{added ? 'No plano ✓' : 'Adicionar ao plano'}</button>
          )}
          {site && <a className="text-link" href={site.href} target="_blank" rel={site.rel}>{site.label} <ExternalLink size={14} aria-hidden="true" /></a>}
          {osmUrl && <a className="text-link" href={osmUrl} target="_blank" rel="noopener noreferrer">Ver no OpenStreetMap <ExternalLink size={14} aria-hidden="true" /></a>}
        </div>
        <small>Fonte: OpenStreetMap{dateOf(a.sources?.[0]?.collectedAt) ? ` · consultado em ${dateOf(a.sources[0].collectedAt)}` : ''}</small>
      </div>
    </article>
  );
}

/** Resultado da consulta já recebido (sem estado): cobre os estados da tela e é o que os testes renderizam. */
export function AttractionOutcome({ result, onPick, onMore, onRestart, loadingMore = false, onAdd, inPlan }) {
  if (!result) return null;
  const { status } = result;
  if (status === 'loading') return <p className="places-note" role="status">Procurando atrações…</p>;
  if (status === 'disabled') return <p className="places-note" role="status">{result.message ?? 'A busca de atrações ainda não está ativada neste ambiente.'}</p>;
  if (status === 'unavailable') return <p className="places-note" role="alert">{result.message ?? 'A fonte de atrações não respondeu agora. Isso não quer dizer que não haja atrações.'}</p>;
  if (status === 'scope_changed') {
    return (
      <div>
        <p className="places-note" role="status">{result.message}</p>
        {onRestart && <p><button type="button" className="btn-outline" onClick={onRestart}>Reiniciar busca</button></p>}
      </div>
    );
  }
  if (!result.items) {
    return (
      <div>
        {result.message && <p className="places-note" role="status">{result.message}</p>}
        {(result.candidates ?? []).length > 0 && (
          <ul className="flex-list">
            {result.candidates.map((c) => (
              <li key={`${c.lat},${c.lon}`}>
                <span><b>{c.name}</b> · {[c.region, c.country].filter(Boolean).join(', ') || c.label}</span>
                {onPick && <button className="btn-outline" onClick={() => onPick(c)}>Procurar atrações aqui</button>}
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }
  const c = result.counts ?? {};
  const src = result.source ?? {};
  return (
    <div>
      {result.demo && <p className="places-note" role="note">Dados de demonstração: não são resultados reais.</p>}
      {result.scope?.countryFilter === 'none' && <p className="places-note" role="note">{NO_COUNTRY_FILTER_NOTICE}</p>}
      {status === 'partial' && <p className="places-note" role="status">A fonte não respondeu agora: mostrando a cópia mais recente{src.error ? ` (${src.error})` : ''}.</p>}
      {result.items.length === 0 && <p className="places-note" role="status">{result.message}</p>}
      {result.items.length > 0 && (
        <p className="places-note" role="status">
          Mostrando <b>{c.shown}</b> de <b>{c.total}</b> atrações, ordenadas pela <b>proximidade do centro</b> do destino (distância não é avaliação nem qualidade).
        </p>
      )}
      <div className="places-grid">
        {result.items.map((a) => <AttractionCard key={a.id} item={a} onAdd={onAdd} inPlan={inPlan} />)}
      </div>
      {c.hasMore && onMore && (
        <p><button type="button" className="btn-outline" onClick={onMore} disabled={loadingMore}>{loadingMore ? 'Carregando…' : `Mostrar mais ${c.pageSize ?? 30}`}</button></p>
      )}
      <div className="data-note" role="note">
        <p>
          Dados © OpenStreetMap contributors, sob a licença{' '}
          <a href={src.licenseUrl ?? 'https://opendatacommons.org/licenses/odbl/1-0/'} target="_blank" rel="noopener noreferrer">ODbL 1.0</a>
          {' '}(<a href={src.url ?? 'https://www.openstreetmap.org/copyright'} target="_blank" rel="noopener noreferrer">direitos autorais</a>)
          {dateOf(src.collectedAt) ? ` · dados de ${dateOf(src.collectedAt)}` : ''}. Sem preço, avaliação, foto ou disponibilidade: o mapa não informa isso.
          Ausência de atração não prova que ela não exista.
        </p>
      </div>
    </div>
  );
}

/** Seção "Atrações em <destino>": só aparece com um termo; a consulta é feita ao clicar (nunca a cada tecla). */
export function AttractionResults({ query, fetcher = fetchAttractions, onAdd, inPlan }) {
  const term = (query ?? '').trim();
  const [selected, setSelected] = useState(() => new Set(ATTRACTION_CATEGORIES));
  const [state, setState] = useState({ result: null, loading: false, destination: null, limit: null });
  if (term.length < 3) return null;

  const toggle = (c) => setSelected((old) => { const n = new Set(old); if (n.has(c)) n.delete(c); else n.add(c); return n.size ? n : old; });
  const run = async (extra = {}, limit) => {
    setState((s) => ({ ...s, loading: true }));
    const cats = [...selected].join(',');
    const params = attractionParams(extra, term, cats, limit);
    const result = await fetcher(params);
    if (result.status === 'aborted') { setState((s) => ({ ...s, loading: false })); return; }
    setState({ result, loading: false, destination: result.destination ?? null, limit: limit ?? null });
  };
  const more = () => {
    const d = state.destination;
    const next = (state.result?.counts?.limit ?? 30) + (state.result?.counts?.pageSize ?? 30);
    // "Mostrar mais" reenvia o escopo da 1ª página: se o servidor não puder mantê-lo (bilhete expirado/inválido), responde scope_changed em vez de buscar outro escopo.
    return d ? run({ ...destinationChoice(d), scopeFingerprint: state.result?.scope?.fingerprint }, next) : run({}, next);
  };

  return (
    <div className="places attractions">
      <p className="eyebrow">ATRAÇÕES EM “{term.toUpperCase()}”</p>
      <div className="filter-row" role="group" aria-label="Categorias de atração">
        {ATTRACTION_CATEGORIES.map((c) => (
          <button key={c} type="button" className={`filter-chip ${selected.has(c) ? 'selected' : ''}`} aria-pressed={selected.has(c)} onClick={() => toggle(c)}>{CATEGORY_LABEL[c]}</button>
        ))}
      </div>
      <p><button type="button" className="btn-primary" onClick={() => run({})} disabled={state.loading}><MapPin size={15} aria-hidden="true" /> {state.loading ? 'Procurando…' : 'Procurar atrações'}</button></p>
      <AttractionOutcome result={state.loading && !state.result ? { status: 'loading' } : state.result} onPick={(c) => run(destinationChoice(c))} onMore={more} onRestart={() => run({})} loadingMore={state.loading} onAdd={onAdd} inPlan={inPlan} />
    </div>
  );
}
