import { ArrowUpRight, Plus, Trash2 } from 'lucide-react';
import { parseBRL } from '../api/fx.js';
import { partners } from '../data/partners.js';
import { linkPresentation } from '../services/links/linkClass.js';
import { stayLinks } from '../services/stays/stayLinks.js';
import { itemInfoLink } from '../services/planner/places.js';
import { searchGroups, searchUrl } from '../data/searchSites.js';
import { COST_STATUS, planSummary, removeStay, stayNights, TRANSPORT_STATUS, updateStay } from '../services/planner/stays.js';
import { unitLabel } from '../services/trip/price.js';

export const PLAN_CATEGORIES = ['Transporte', 'Hospedagem', 'Comida', 'Passeios', 'Extras'];

const brl = (n) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
// Selo do valor de cada item: mostra de onde veio o número (nada de estimativa passando por preço confirmado).
const STATUS_BADGE = {
  confirmed: ['confirmado', 'confirmed'],
  published: ['publicado, não reconfirmado', 'published'],
  estimate: ['estimativa', 'estimate'],
  stale: ['desatualizado (conta como estimativa)', 'estimate'],
};
function valueBadge(it) {
  if (!String(it.amount ?? '').trim()) return ['Preço indisponível', 'unknown'];
  return STATUS_BADGE[it.status] ?? ['informado por você', 'manual'];
}

const fmtConsulted = (iso) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
};

/**
 * Contexto do preço de um item, só quando ele foi gravado com procedência (unidade ou data da consulta). Itens antigos
 * e itens digitados pela pessoa não têm esses campos e continuam exatamente como eram. Sem valor, não há contexto.
 */
export function priceContext(it) {
  if (!String(it.amount ?? '').trim()) return null;
  if (!it.unitLabel && !it.consultedAt) return null;
  if (it.status === 'manual') return null; // a pessoa digitou o valor: a procedência do cache não vale mais
  const when = it.consultedAt ? fmtConsulted(it.consultedAt) : null;
  return [it.unitLabel, it.currency, it.source ? `Fonte: ${it.source}` : null, when ? `consultado em ${when}` : null].filter(Boolean).join(' · ');
}

/**
 * Metadados do preço de um voo ao entrar no plano. Só entra o que o fluxo de dados comprova: moeda só se a fonte a
 * informou; a unidade só descreve ida/volta quando a busca ou a resposta provam. `consultedAt` é o MOMENTO DA CONSULTA
 * feita por este app, não a data de atualização do preço na fonte. O preço é "publicado, não reconfirmado".
 */
export function flightPlanMeta({ passengers, oneWay, hasReturn, currency, consultedAt } = {}) {
  const n = Number.isInteger(Number(passengers)) && Number(passengers) > 0 ? Number(passengers) : null;
  const trip = oneWay ? 'só ida' : hasReturn ? 'ida e volta' : null;
  const unitLabel = ['total', n ? `para ${n} passageiro${n > 1 ? 's' : ''}` : null, trip ? `(${trip})` : null].filter(Boolean).join(' ');
  const cur = typeof currency === 'string' && /^[A-Za-z]{3}$/.test(currency) ? currency.toUpperCase() : null;
  const when = consultedAt && !Number.isNaN(new Date(consultedAt).getTime()) ? new Date(consultedAt).toISOString() : null;
  return { status: 'published', unitLabel, source: 'Aviasales · cache até 48 h', ...(cur && { currency: cur }), ...(when && { consultedAt: when }) };
}
const newId = () => `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

// Lista de itens da viagem + total contra o limite. Os links "Reservar" vêm de src/data/partners.js.
export function TripPlan({ draft, setDraft }) {
  const items = draft.items || [];
  const setItems = (fn) => setDraft((old) => ({ ...old, items: fn(old.items || []) }));

  const add = (category) => setItems((list) => [...list, { id: newId(), category, label: '', amount: '' }]);
  // Ao ajustar o valor à mão, ele passa a ser "informado por você" (deixa de ser estimativa da descoberta).
  const update = (id, field, value) =>
    setItems((list) => list.map((it) => {
      if (it.id !== id) return it;
      if (field !== 'amount') return { ...it, [field]: value };
      return { ...it, amount: value, status: 'manual', adjusted: it.adjusted || Boolean(it.status && it.status !== 'manual') };
    }));
  const remove = (id) => setItems((list) => list.filter((it) => it.id !== id));

  const summary = planSummary(draft);
  const stays = draft.stays ?? [];
  const setDraftStays = (fn) => setDraft((old) => fn(old));

  const reserveLink = (category) =>
    partners.find((p) => p.category === category && p.url.startsWith('https://'));

  return (
    <section className="trip-plan">
      <h3>Seu plano, item por item</h3>
      <div className="plan-add">
        {PLAN_CATEGORIES.map((c) => (
          <button key={c} type="button" className="btn-outline" onClick={() => add(c)}>
            <Plus size={14} aria-hidden="true" /> {c}
          </button>
        ))}
      </div>

      {items.length === 0 && <p className="flights-note">Adicione os gastos da viagem. Os valores são seus; o app só soma e compara.</p>}

      <ul className="plan-list">
        {items.map((it) => {
          const classified = linkPresentation(it.url); // só busca/oferta/informação reconhecidas viram botão; o rótulo vem da classe
          // Sem link da oferta: se o parceiro informado é um site conhecido (Buser, ClickBus...), oferece a pesquisa nele.
          const known = (it.partner || it.source) && searchGroups.flatMap((g) => g.sites).find((x) => x.name.toLowerCase() === String(it.partner || it.source).trim().toLowerCase());
          const partnerLink = reserveLink(it.category);
          const info = classified ? null : itemInfoLink(it); // lugar da Wikipédia: página informativa, sem "sponsored"
          const link = classified
            ? { url: classified.href, label: classified.label }
            : info
              ? { url: info.href, label: info.label, rel: info.rel }
              : known
              ? { url: searchUrl(known.domain, `${it.label} ${it.carrier ?? ''}`.trim()), label: `Ver no ${known.name}` }
              : partnerLink ? { url: partnerLink.url, label: `Ver no ${partnerLink.name}` } : null;
          return (
            <li key={it.id} className="plan-item">
              <span className="plan-cat">{it.category}</span>
              <input
                aria-label={`Descrição (${it.category})`}
                value={it.label}
                onChange={(e) => update(it.id, 'label', e.target.value)}
                placeholder="Ex.: ônibus Rio → SP"
              />
              <input
                aria-label={`Valor (${it.category})`}
                inputMode="decimal"
                value={it.amount}
                onChange={(e) => update(it.id, 'amount', e.target.value)}
                placeholder="R$ 0,00"
              />
              {(() => {
                const [text, kind] = valueBadge(it);
                return <span className={`plan-badge badge-${kind}`}>{text}{it.adjusted ? ' (ajustado)' : ''}</span>;
              })()}
              {priceContext(it) && <small className="plan-price-meta">{priceContext(it)}</small>}
              {it.urlClass === 'informational' && it.source && (
                <small className="plan-source">
                  Fonte: {it.source}{it.source === 'OpenStreetMap' ? ' (© OpenStreetMap contributors, licença ODbL)' : ''} · só informação sobre o lugar, sem preço nem disponibilidade.
                </small>
              )}
              {String(it.currency ?? '').trim() && it.currency.trim().toUpperCase() !== 'BRL' && (
                <small className="plan-currency">
                  Moeda original: {it.currency.trim().toUpperCase()}. Fora do total: sem cotação para BRL (o câmbio não é aplicado automaticamente).
                </small>
              )}
              {link && (
                <a href={link.url} target="_blank" rel={link.rel ?? 'noopener noreferrer sponsored'} className="plan-reserve">
                  {link.label} <ArrowUpRight size={13} aria-hidden="true" />
                </a>
              )}
              <button type="button" onClick={() => remove(it.id)} aria-label="Remover item" className="plan-remove">
                <Trash2 size={15} aria-hidden="true" />
              </button>
              <div className="plan-meta">
                <label>
                  {it.category === 'Transporte' ? 'Companhia (aérea ou terrestre)' : 'Empresa ou local'}
                  <input value={it.carrier ?? ''} onChange={(e) => update(it.id, 'carrier', e.target.value.slice(0, 60))} placeholder={it.category === 'Transporte' ? 'Ex.: LATAM, Cometa' : 'Ex.: Camping do Zé'} />
                </label>
                <label>
                  Parceiro / site da compra
                  <input value={it.partner ?? it.source ?? ''} onChange={(e) => update(it.id, 'partner', e.target.value.slice(0, 40))} placeholder="Ex.: Aviasales, Buser" />
                </label>
              </div>
            </li>
          );
        })}
      </ul>

      {stays.length > 0 && (
        <div className="plan-stays">
          <h4>Hospedagens guardadas</h4>
          <ul className="plan-list">
            {stays.map((st) => (
              <li key={st.id} className="plan-stay">
                <b>{st.name}</b>
                <span>
                  {{ work_exchange: 'Trabalho em troca', hotel: 'Hotel', hostel: 'Hostel', pousada: 'Pousada', ecovila: 'Ecovila', colaborativa: 'Hospedagem colaborativa', guest_house: 'Pousada', motel: 'Motel', other: 'Tipo não identificado' }[st.kind] ?? 'Camping'}
                  {[st.city, st.state].filter(Boolean).length ? ` · ${[st.city, st.state].filter(Boolean).join(' / ')}` : ''}
                </span>
                <StayBooking st={st} />
                <span>{costLabel(st.cost)}</span>
                <span>
                  {st.transport.status === TRANSPORT_STATUS.CONFIRMED
                    ? 'Transporte confirmado por você'
                    : 'Transporte ainda não calculado'}
                </span>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={st.transport.status === TRANSPORT_STATUS.CONFIRMED}
                    onChange={(e) =>
                      setDraftStays((d) =>
                        updateStay(d, st.id, {
                          transport: { status: e.target.checked ? TRANSPORT_STATUS.CONFIRMED : TRANSPORT_STATUS.NOT_CALCULATED },
                        }),
                      )
                    }
                  />
                  Já resolvi o transporte
                </label>
                <label>
                  De
                  <input type="date" value={st.dates.from} onChange={(e) => setDraftStays((d) => updateStay(d, st.id, { dates: { ...st.dates, from: e.target.value } }))} />
                </label>
                <label>
                  Até
                  <input type="date" value={st.dates.to} onChange={(e) => setDraftStays((d) => updateStay(d, st.id, { dates: { ...st.dates, to: e.target.value } }))} />
                </label>
                <NightsInfo dates={st.dates} />
                <label>
                  Quartos
                  <input inputMode="numeric" value={st.rooms ?? ''} placeholder="Ex.: 1" onChange={(e) => setDraftStays((d) => updateStay(d, st.id, { rooms: e.target.value.replace(/\D/g, '').slice(0, 3) }))} />
                </label>
                <label>
                  Valor total da estadia, informado por você (R$)
                  <input
                    inputMode="decimal"
                    value={st.userPrice?.text ?? ''}
                    placeholder="Opcional"
                    onChange={(e) => setDraftStays((d) => updateStay(d, st.id, { userPrice: userPriceFrom(e.target.value, st.userPrice) }))}
                  />
                </label>
                <LodgingCalc detail={summary.lodging.find((l) => l.id === st.id)} />
                <small>
                  Contato: {[st.contact.website, st.contact.phone, st.contact.email].filter(Boolean).join(' · ') || 'não informado'}
                </small>
                <small>
                  Fonte: {st.source.name}
                  {st.source.verifiedAt ? ` · verificado em ${String(st.source.verifiedAt).slice(0, 10)}` : ' · data de verificação não informada'}
                </small>
                <button type="button" onClick={() => setDraftStays((d) => removeStay(d, st.id))} className="plan-remove" aria-label={`Remover ${st.name}`}>
                  <Trash2 size={15} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <PlanTotal summary={summary} />
    </section>
  );
}

// Valor total da estadia digitado pela pessoa (grupo, uma vez). Texto vazio remove; texto inválido fica guardado mas não conta.
const userPriceFrom = (text, previous) => {
  const t = String(text ?? '').slice(0, 20);
  if (!t.trim()) return null;
  const n = parseBRL(t);
  return { text: t, amount: Number.isFinite(n) ? n : null, currency: 'BRL', enteredAt: previous?.enteredAt ?? new Date().toISOString() };
};

/** Noites da hospedagem, só das datas dela: os dias da viagem não são noites. */
export function NightsInfo({ dates }) {
  const n = stayNights(dates);
  return (
    <small className="stay-nights">
      {n.state === 'ok' && `Noites: ${n.nights} (da entrada à saída)`}
      {n.state === 'invalid' && 'Datas inválidas: a saída precisa ser depois da entrada. Noites sem cálculo.'}
      {n.state === 'missing' && 'Noites: informe entrada e saída (os dias da viagem não contam como noites).'}
    </small>
  );
}

const LINE_STATUS = { confirmed: 'confirmado', published: 'publicado, não reconfirmado', stale: 'desatualizado (conta como estimativa)', estimate: 'estimativa' };
const fmtObserved = (iso) => (iso ? String(iso).slice(0, 10) : null);

/** Como a hospedagem entrou no total: valor, unidade, quantidades usadas, fonte e data; ou por que está pendente. */
export function LodgingCalc({ detail }) {
  if (!detail) return null; // gratuita ou troca de trabalho: não entra no total
  if (detail.amount === null) {
    const reasons = detail.reasons?.length ? detail.reasons : [detail.reason];
    return (
      <div className="stay-calc">
        <small>Fora do total:</small>
        <ul className="plan-pending">
          {reasons.map((r) => <li key={r}><small>{r}</small></li>)}
        </ul>
        {detail.legacyReference && (
          <small>
            Esta hospedagem foi guardada antes de o app registrar unidade e noites do preço. Para incluí-la no total, adicione-a de novo pela tela
            Hospedagem (atualiza o preço da fonte) ou informe abaixo o valor total da estadia. Nada foi alterado automaticamente.
          </small>
        )}
      </div>
    );
  }
  const p = detail.price;
  const u = detail.used;
  const counts = [
    p.unit?.basis === 'person' && `${u.people} pessoa${u.people > 1 ? 's' : ''}`,
    p.unit?.basis === 'room' && `${u.rooms} quarto${u.rooms > 1 ? 's' : ''}`,
    p.unit?.period === 'night' && `${u.nights} noite${u.nights > 1 ? 's' : ''}`,
  ].filter(Boolean);
  const what = detail.basis === 'user' ? `Valor total informado por você: ${brl(p.amount)}` : `${brl(p.amount)} ${unitLabel(p.unit)}${counts.length ? ` × ${counts.join(' × ')}` : ''}`;
  return (
    <small className="stay-calc">
      No total: {what} = <b>{brl(detail.amount)}</b> · {p.currency} · {detail.basis === 'user' ? 'informado por você' : LINE_STATUS[detail.status]}
      {detail.basis === 'source' ? ` · Fonte: ${p.source ?? 'não informada'}${fmtObserved(p.observedAt) ? ` · observado em ${fmtObserved(p.observedAt)}` : ''}` : ''}
    </small>
  );
}

/** Ver ou pesquisar: site do próprio local (página informativa) e pesquisas nos parceiros. Não há oferta nem reserva aqui. */
function StayBooking({ st }) {
  const links = stayLinks(st);
  if (links.length === 0) return null; // sem destino seguro e válido, nenhum botão
  return (
    <span className="plan-booking">
      Ver ou pesquisar:{' '}
      {links.map((l) => (
        <a key={l.href} href={l.href} target="_blank" rel={l.rel}>{l.label}</a>
      ))}
    </span>
  );
}

function costLabel(cost) {
  switch (cost.status) {
    case COST_STATUS.FREE:
      return 'Hospedagem gratuita (segundo a fonte)';
    case COST_STATUS.EXCHANGE:
      return `Hospedagem em troca de trabalho${cost.text ? ` · despesas: ${cost.text}` : ' · despesas adicionais não informadas'}`;
    case COST_STATUS.PAID_REFERENCE:
      if (cost.quote?.unit) return `Paga · valor da fonte ${cost.text ?? brl(cost.price.amount)} (como entra no total: veja abaixo)`;
      return `Paga · valor de referência ${cost.text ?? brl(cost.price.amount)} (unidade e noites não definidas, fora do total)`;
    case COST_STATUS.PAID_UNKNOWN:
      return 'Paga · valor não informado';
    default:
      return `Custo não informado${cost.feeTag ? ` · a fonte marca fee=${cost.feeTag} (observação, não é preço)` : ''}`;
  }
}

// Texto de fechamento pela COMPOSIÇÃO real do total (nunca "todos confirmados" com valor só publicado; nunca "definitivo").
const CLAIM = {
  confirmed: 'Todos os valores são confirmados pela fonte ou informados por você. Ainda é o total do seu plano, não um preço final de compra.',
  published: 'Há valores publicados, ainda não reconfirmados na fonte: confira antes de reservar. Este total não é definitivo.',
  estimated: 'Há estimativas no total: o gasto real pode ser diferente. Este total não é definitivo.',
  incomplete: 'Resultado parcial: há custos sem valor, o custo real será maior ou igual ao mínimo.',
};

function PlanTotal({ summary }) {
  const { essentialMissing = [], limit, unknown, complete, empty, knownTotal, breakdown, contingency, minimumTotal, fit, finalCostClaim, pendingDetails = [], duplicateWarnings = [], calculable } = summary;
  if (empty) return null;
  const cls = limit === null ? '' : fit === 'over' ? ' over' : fit === 'within' ? ' ok' : '';
  const pendingList = !complete && (
    <>
      <small>{unknown.length} item(ns) sem valor ou sem cálculo, fora do total:</small>
      <ul className="plan-pending">
        {pendingDetails.slice(0, 8).map((p) => (
          <li key={p.key}>
            <small>{p.label}:{(p.reasons?.length ?? 0) > 1 ? '' : ` ${p.reason}`}</small>
            {(p.reasons?.length ?? 0) > 1 && (
              <ul>{p.reasons.map((r) => <li key={r}><small>{r}</small></li>)}</ul>
            )}
          </li>
        ))}
      </ul>
    </>
  );
  if (!calculable) {
    // Nada entrou no total: não destacar R$ 0,00 (não é o custo da viagem), só o que falta informar.
    return (
      <div className="plan-total" role="status">
        <strong>Ainda não há custos calculáveis</strong>
        <small>Nenhum valor entrou no total ainda. Isso não quer dizer que a viagem custe zero: veja abaixo o que falta informar.</small>
        {pendingList}
        {essentialMissing.length > 0 && <small>Custos essenciais sem nenhum valor no plano: {essentialMissing.join(', ')}.</small>}
        {limit === null && <small>Defina o orçamento acima para comparar.</small>}
      </div>
    );
  }
  const unconfirmed = breakdown.published > 0 || breakdown.estimate > 0;
  return (
    <div className={`plan-total${cls}`} role="status">
      <span>{complete && essentialMissing.length === 0 ? (unconfirmed ? 'Total do plano (ainda não reconfirmado)' : 'Total do plano') : 'Total parcial (só valores informados)'}</span>
      <strong>{brl(knownTotal)}</strong>
      <dl className="trip-totals">
        <div><dt>Confirmado pela fonte</dt><dd>{brl(breakdown.confirmed)}</dd></div>
        <div><dt>Publicado, não reconfirmado</dt><dd>{brl(breakdown.published)}</dd></div>
        <div><dt>Informado por você</dt><dd>{brl(breakdown.user)}</dd></div>
        <div><dt>Estimado</dt><dd>{brl(breakdown.estimate)}</dd></div>
        <div><dt>Reserva para imprevistos ({contingency.pct}%, sobre o total acima)</dt><dd>{contingency.amount !== null ? brl(contingency.amount) : 'não calculada'}</dd></div>
        <div><dt>Custo mínimo (total + reserva)</dt><dd><b>{brl(minimumTotal)}</b></dd></div>
      </dl>
      <small>{CLAIM[finalCostClaim]}</small>
      {pendingList}
      {duplicateWarnings.map((w) => (
        <small key={w.kind === 'nome' ? w.stayId : 'geral'} role="status" className="plan-duplicate">
          {w.kind === 'nome'
            ? `Possível dupla contagem: o item digitado em Hospedagem (${w.itemLabels.join('; ')}) pode ser a mesma despesa de ${w.stayName}. Os dois estão somados no total; confira e remova um deles se for a mesma estadia.`
            : `Possível dupla contagem: há valor de hospedagem digitado (${w.itemLabels.join('; ')}) e hospedagens guardadas com valor (${w.stayNames.join('; ')}). Se forem a mesma estadia, o total conta duas vezes: confira.`}
        </small>
      ))}
      {essentialMissing.length > 0 && (
        <small>Custos essenciais sem nenhum valor no plano: {essentialMissing.join(', ')}. Sem eles, o total é parcial.</small>
      )}
      {limit === null && <small>Defina o orçamento acima para comparar.</small>}
      {limit !== null && fit === 'over' && <small>O custo mínimo passa do limite em {brl(minimumTotal - limit)}, mesmo sem os itens que faltam.</small>}
      {limit !== null && fit === 'within' && <small>Cabe no seu limite com a reserva. Sobram {brl(limit - minimumTotal)}.</small>}
      {limit !== null && fit === 'within_partial' && <small>Resultado parcial: não dá para afirmar que cabe, porque faltam valores.</small>}
    </div>
  );
}
