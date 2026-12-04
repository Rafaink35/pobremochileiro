// Hospedagens guardadas no rascunho da viagem (campings e work exchange), com custo e transporte
// separados em "conhecido" e "não informado/não calculado". O rascunho é local ao navegador do próprio
// usuário (um dispositivo, sem sincronização) — não é persistência multiusuário.
import { parseBRL } from '../../api/fx.js';
import { computeBudget } from '../trip/budget.js';
import { createPrice, unknownPrice } from '../trip/price.js';

export const COST_STATUS = Object.freeze({
  FREE: 'free', // gratuito segundo a fonte
  EXCHANGE: 'exchange', // hospedagem em troca de trabalho
  PAID_REFERENCE: 'paid_reference', // há valor de referência, mas unidade/noites não estão definidas
  PAID_UNKNOWN: 'paid_unknown', // pago, valor desconhecido
  UNKNOWN: 'unknown',
});

export const TRANSPORT_STATUS = Object.freeze({
  NOT_CALCULATED: 'not_calculated',
  CONFIRMED: 'confirmed', // confirmado pelo próprio usuário
});

// A tag `fee` do OpenStreetMap NÃO define custo: nem gratuito, nem pago. Só um valor explícito (`charge`, com moeda) vira referência;
// sem ele o custo é desconhecido. A tag fica guardada em `feeTag`, só como observação.
function campingCost(c) {
  const feeTag = c.feeTag ?? null;
  const quote = quoteFromPricing(c.pricing);
  if (c.price) return { status: COST_STATUS.PAID_REFERENCE, price: c.price, text: c.chargeText, feeTag, ...(quote && { quote }) };
  return { status: COST_STATUS.UNKNOWN, price: null, ...(c.chargeText && { text: c.chargeText }), feeTag, ...(quote && { quote }) };
}

/**
 * Preço da fonte COMO ELE É, guardado ao adicionar a hospedagem (E5.1). Vem de `place.pricing` (Stay Finder, já classificado):
 * valor, moeda, unidade (null = a fonte não escreveu a unidade), data de observação, classe, fonte e validade. Nada é presumido:
 * sem valor > 0, moeda ou data de observação, não há `quote`. Planos antigos não têm este campo e seguem como estavam.
 */
export function quoteFromPricing(p) {
  if (!p || !['confirmed', 'published', 'stale'].includes(p.class)) return null;
  const amount = Number(p.amount);
  if (!(Number.isFinite(amount) && amount > 0) || !/^[A-Z]{3}$/.test(String(p.currency ?? '')) || !p.observedAt) return null;
  const unit = p.unit && ['person', 'room'].includes(p.unit.basis) && p.unit.period === 'night' ? { basis: p.unit.basis, period: 'night' } : null;
  const s = p.source ?? null;
  return {
    amount, currency: p.currency, unit, observedAt: p.observedAt, class: p.class,
    originalStatus: p.originalStatus ?? (p.class === 'confirmed' ? 'confirmed' : 'published'),
    expiresAt: p.expiresAt ?? null,
    source: s?.name ? { name: s.name, ...(s.license && { license: s.license }), ...(s.url && { url: s.url }) } : null,
  };
}

/** Monta a entrada do planejador a partir de um camping ou de uma oportunidade de work exchange. */
export function buildStayEntry(place, kind, now = new Date()) {
  const isWork = kind === 'work_exchange';
  const base = {
    id: `${kind}:${place.id}`,
    kind,
    name: (isWork ? place.hostName : place.name) ?? 'Local sem nome',
    lat: place.lat,
    lon: place.lon,
    city: place.city ?? null,
    state: place.state ?? null,
    addedAt: now.toISOString(),
    dates: { from: isWork ? place.startDate ?? '' : '', to: isWork ? place.endDate ?? '' : '' },
    contact: isWork
      ? { website: place.externalUrl, phone: null, email: null }
      : { website: place.website, phone: place.phone, email: place.email },
    transport: { status: TRANSPORT_STATUS.NOT_CALCULATED },
    note: '',
  };
  if (isWork) {
    return {
      ...base,
      cost: { status: COST_STATUS.EXCHANGE, price: null, text: place.expenses },
      source: { name: place.source.name, license: place.source.license, verifiedAt: place.approvedAt ?? place.updatedAt },
    };
  }
  const s = place.source;
  return {
    ...base,
    cost: campingCost(place),
    source: { name: `${s.name} (${s.license})`, license: s.license, attribution: s.attribution, url: s.sourceUrl, verifiedAt: s.collectedAt },
  };
}

export function addStay(draft, entry) {
  const stays = draft.stays ?? [];
  if (stays.some((s) => s.id === entry.id)) return { draft, added: false };
  return { draft: { ...draft, stays: [...stays, entry] }, added: true };
}

export const removeStay = (draft, id) => ({ ...draft, stays: (draft.stays ?? []).filter((s) => s.id !== id) });
export const updateStay = (draft, id, patch) => ({
  ...draft,
  stays: (draft.stays ?? []).map((s) => (s.id === id ? { ...s, ...patch } : s)),
});

// ---------------------------------------------------------------------------------------------------------------------
// Quantidades da hospedagem (E5.1). Nada é presumido: pessoas e quartos só valem se a pessoa informou; noites só saem das datas
// de entrada e saída da PRÓPRIA hospedagem (os dias da viagem não são noites).
/** Inteiro >= 1 ou null (vazio, texto, decimal, zero e negativo não valem). */
export function parseCount(v) {
  const t = String(v ?? '').trim();
  if (!/^\d{1,3}$/.test(t)) return null;
  const n = Number(t);
  return n >= 1 ? n : null;
}

const isoDay = (v) => {
  const t = String(v ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) return null;
  const ms = Date.parse(`${t}T00:00:00Z`);
  return Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== t ? null : ms;
};

/** `{ state: 'missing' | 'invalid' | 'ok', nights? }`. Saída igual ou anterior à entrada é inválida: sem cálculo. */
export function stayNights(dates) {
  const from = String(dates?.from ?? '').trim();
  const to = String(dates?.to ?? '').trim();
  if (!from || !to) return { state: 'missing' };
  const a = isoDay(from);
  const b = isoDay(to);
  if (a === null || b === null || b <= a) return { state: 'invalid' };
  return { state: 'ok', nights: Math.round((b - a) / 86_400_000) };
}

const USER_ORIGIN = 'Informado por você';
const moneyText = (amount, currency = 'BRL') => {
  try { return new Intl.NumberFormat('pt-BR', { style: 'currency', currency }).format(amount).replace(/\u00a0/g, ' '); } catch { return `${amount} ${currency}`; }
};
const USER_UNIT = { basis: 'group', period: 'once' };

/** Valor total da estadia digitado pela pessoa (`stay.userPrice`): { text, amount, currency:'BRL', enteredAt }. Só vale se amount > 0. */
export const userStayPrice = (stay) => {
  const up = stay?.userPrice;
  return up && Number.isFinite(up.amount) && up.amount > 0 ? up : null;
};

/**
 * UMA hospedagem paga como linha do motor de orçamento (`computeBudget`). Função pura: o cálculo (pessoas × noites etc.) é do motor,
 * que recebe o contexto da linha em `line.context`. Quantidade desconhecida vai como `undefined` e deixa a linha pendente, com motivo.
 *  - valor digitado pela pessoa: total da estadia (grupo, uma vez), sem multiplicar;
 *  - valor da fonte com unidade comprovada (pessoa/noite ou quarto/noite): o motor multiplica;
 *  - valor da fonte sem unidade, preço indisponível ou incompleto: pendente, fora do total, nunca zero.
 * Vencimento: `validUntil` = a validade já calculada pelo Stay Finder (confirmado 30 dias, publicado 180; ou a data da fonte).
 * Moeda diferente de BRL: o plano não passa câmbio, então o motor deixa pendente (sem cotação).
 */
export function stayLodgingLine(stay, { people } = {}, now = new Date()) {
  const base = { key: `stay-${stay.id}`, category: 'lodging', label: `Hospedagem: ${stay.name}`, essential: false };
  const n = stayNights(stay.dates);
  const context = { people: parseCount(people) ?? undefined, rooms: parseCount(stay.rooms) ?? undefined, nights: n.state === 'ok' ? n.nights : undefined };
  // Pendente com TODOS os motivos ao mesmo tempo (nenhum fica escondido atrás de outro). `reasons` vai junto na linha.
  const pending = (...reasons) => ({ ...base, price: unknownPrice(), reasonIfUnknown: reasons.join('; '), reasons, context });

  const up = userStayPrice(stay);
  if (up) {
    return { ...base, context, price: createPrice({ status: 'confirmed', amount: up.amount, currency: 'BRL', unit: USER_UNIT, origin: { sourceId: 'plano', name: USER_ORIGIN }, collectedAt: up.enteredAt ?? now.toISOString() }) };
  }
  const q = stay.cost?.quote;
  if (!q) {
    // Hospedagem salva antes da E5.1: há valor de referência da fonte, mas sem unidade nem noites estruturadas (não é migrado sozinho).
    const ref = stay.cost?.status === COST_STATUS.PAID_REFERENCE ? stay.cost.price : null;
    if (ref && Number.isFinite(Number(ref.amount))) {
      return { ...pending(`há um valor de referência da fonte (${moneyText(ref.amount, ref.currency)}), mas sem unidade e noites estruturadas: ele não entra no total`), legacyReference: true };
    }
    return pending('valor não informado');
  }
  if (!q.unit) return pending('unidade do preço não comprovada pela fonte (fora do total)');
  const missing = [];
  if (n.state === 'missing') missing.push('datas de entrada e saída não informadas (noites pendentes)');
  if (n.state === 'invalid') missing.push('datas inválidas: a saída precisa ser depois da entrada');
  if (q.unit.basis === 'person' && !context.people) missing.push('quantidade de viajantes não informada');
  if (q.unit.basis === 'room' && !context.rooms) missing.push('quantidade de quartos não informada');
  if (q.currency !== 'BRL') missing.push(`preço em ${q.currency} sem cotação para BRL`);
  if (missing.length) return pending(...missing);
  const price = createPrice({
    status: q.originalStatus === 'confirmed' ? 'confirmed' : 'published', amount: q.amount, currency: q.currency, unit: q.unit,
    origin: { sourceId: 'stay-finder', name: q.source?.name ?? 'Stay Finder' }, collectedAt: q.observedAt, validUntil: q.expiresAt,
  });
  return price.status === 'unknown' ? pending('preço da fonte incompleto') : { ...base, context, price };
}

const norm = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * Possível dupla contagem: hospedagem guardada COM valor no total e item manual de Hospedagem com valor. Só avisa (nunca bloqueia
 * nem apaga): `kind: 'nome'` quando o item cita o nome da hospedagem; `kind: 'geral'` quando há os dois tipos de valor sem relação clara.
 */
export function lodgingDuplicateWarnings(draft, lodging) {
  const items = (draft.items ?? []).filter((it) => it.category === 'Hospedagem' && Number.isFinite(parseBRL(it.amount ?? '')) && parseBRL(it.amount) > 0);
  const counted = (lodging ?? []).filter((l) => l.amount !== null);
  if (!items.length || !counted.length) return [];
  const out = [];
  const used = new Set();
  for (const l of counted) {
    const name = norm(l.name);
    const hit = name ? items.filter((it) => [it.label, it.carrier, it.partner].some((t) => norm(t).includes(name))) : [];
    if (hit.length) { hit.forEach((it) => used.add(it.id)); out.push({ kind: 'nome', stayId: l.id, stayName: l.name, itemIds: hit.map((it) => it.id), itemLabels: hit.map((it) => it.label || 'Hospedagem') }); }
  }
  const rest = items.filter((it) => !used.has(it.id));
  if (rest.length && counted.some((l) => !out.some((w) => w.stayId === l.id))) {
    out.push({ kind: 'geral', stayNames: counted.filter((l) => !out.some((w) => w.stayId === l.id)).map((l) => l.name), itemIds: rest.map((it) => it.id), itemLabels: rest.map((it) => it.label || 'Hospedagem') });
  }
  return out;
}

/** Situação do valor de um item do plano. Sem `status` (ou "manual") = valor digitado por você. */
export const ITEM_STATUS = Object.freeze({ MANUAL: 'manual', CONFIRMED: 'confirmed', PUBLISHED: 'published', ESTIMATE: 'estimate', STALE: 'stale', UNKNOWN: 'unknown' });

const PLAN_UNIT = { basis: 'group', period: 'once' };
const CATEGORY_KEY = { Transporte: 'transport', Hospedagem: 'lodging', Comida: 'food', Passeios: 'activities', Extras: 'other' };
const CATEGORY_LABEL = { transport: 'Transporte', lodging: 'Hospedagem', food: 'Comida', activities: 'Passeios', other: 'Extras' };

// Valor do item como preço do motor de orçamento: estimativa e desatualizado contam como ESTIMADO; o resto como conhecido.
// Moeda do item: sem campo `currency` vale BRL (convenção do plano: o campo de valor é em R$). Com moeda, ela é preservada e o
// motor deixa o item pendente se não houver cotação (nada de câmbio automático).
const itemCurrency = (item) => String(item.currency ?? '').trim().toUpperCase() || 'BRL';

function itemPrice(item, amount, nowIso) {
  const currency = itemCurrency(item);
  const estimated = item.status === ITEM_STATUS.ESTIMATE || item.status === ITEM_STATUS.STALE;
  if (estimated) return createPrice({ status: 'estimate', amount, currency, unit: PLAN_UNIT, note: 'Estimativa vinda da descoberta (não é preço confirmado).' });
  const fromSource = item.status === ITEM_STATUS.PUBLISHED || item.status === ITEM_STATUS.CONFIRMED;
  return createPrice({
    // "publicado" continua publicado para o motor (E5.3): só "confirmado" é tratado como confirmado.
    status: item.status === ITEM_STATUS.PUBLISHED ? 'published' : 'confirmed', amount, currency, unit: PLAN_UNIT, collectedAt: nowIso,
    origin: { sourceId: 'plano', name: fromSource ? 'Descoberta' : 'Informado por você' },
  });
}

/**
 * Resumo do plano, calculado pelo MESMO motor de orçamento da tela Descubra (`computeBudget`): confirmado/informado,
 * estimado, reserva de imprevistos, mínimo e se cabe no limite. Mantém os campos antigos:
 * `knownTotal` = tudo que tem número (confirmado + informado + estimado); `unknown` = o que ficou sem valor.
 */
export function planSummary(draft, now = new Date()) {
  const lines = [];
  for (const [i, it] of (draft.items ?? []).entries()) {
    const label = it.label?.trim() || it.category;
    const n = parseBRL(it.amount ?? '');
    const badCurrency = !/^[A-Z]{3}$/.test(itemCurrency(it));
    lines.push({
      key: `item-${i}`, category: CATEGORY_KEY[it.category] ?? 'other', label, essential: false,
      price: Number.isFinite(n) && !badCurrency ? itemPrice(it, n, now.toISOString()) : unknownPrice(),
      reasonIfUnknown: Number.isFinite(n) && badCurrency ? `moeda inválida (${String(it.currency).slice(0, 12)})` : 'valor não informado',
    });
  }
  for (const s of draft.stays ?? []) {
    if (s.cost.status === COST_STATUS.FREE || s.cost.status === COST_STATUS.EXCHANGE) continue;
    lines.push(stayLodgingLine(s, { people: draft.people }, now)); // o cálculo é do motor: a linha só leva preço e quantidades da própria hospedagem
  }
  for (const s of draft.stays ?? []) {
    if (s.transport.status !== TRANSPORT_STATUS.CONFIRMED) {
      lines.push({ key: `transport-${s.id}`, category: 'transport', label: `Transporte até ${s.name}`, essential: false, price: unknownPrice(), reasonIfUnknown: 'transporte não calculado' });
    }
  }
  const limit = parseBRL(draft.budget ?? '');
  const hasLimit = Number.isFinite(limit) && limit > 0;
  const b = computeBudget(
    { budget: hasLimit ? limit : null, currency: 'BRL', people: 1, rooms: 1, nights: 1, days: 1, legs: 1, lines, requiredCategories: [], contingencyPct: 10 },
    now,
  );
  const unknown = b.pending.map((p) => p.label);

  // Detalhe por hospedagem (E5.1): quanto entrou, com quais quantidades e de onde veio, ou por que está pendente.
  const pendingByKey = new Map(b.pending.map((p) => [p.key, p]));
  const lodging = (draft.stays ?? []).filter((s) => s.cost.status !== COST_STATUS.FREE && s.cost.status !== COST_STATUS.EXCHANGE).map((s) => {
    const l = b.lines.find((x) => x.key === `stay-${s.id}`);
    const known = l.price.status !== 'unknown';
    return {
      id: s.id, name: s.name, amount: l.total.amount, status: l.total.status,
      reason: l.total.status === 'unknown' ? pendingByKey.get(l.key)?.reason ?? l.total.reason : null,
      reasons: l.total.status === 'unknown' ? l.reasons ?? [pendingByKey.get(l.key)?.reason ?? l.total.reason] : [],
      legacyReference: Boolean(l.legacyReference),
      basis: !known ? null : l.price.origin?.name === USER_ORIGIN ? 'user' : 'source',
      price: known ? { amount: l.price.amount, currency: l.price.currency, unit: l.price.unit, source: l.price.origin?.name ?? null, observedAt: l.price.collectedAt, status: l.price.status } : null,
      used: { people: l.context?.people ?? null, rooms: l.context?.rooms ?? null, nights: l.context?.nights ?? null },
      multiplier: l.total.multiplier ?? null,
    };
  });
  // Composição do total (E5.3), sem misturar: confirmado pela fonte, publicado (não reconfirmado), informado por você e estimado.
  const breakdown = { confirmed: 0, published: 0, user: 0, estimate: 0 };
  const byCategory = Object.fromEntries(Object.values(CATEGORY_LABEL).map((c) => [c, 0]));
  for (const l of b.lines) {
    if (l.total.amount === null || l.total.status === 'unknown') continue;
    if (l.total.status === 'confirmed' || l.total.status === 'published') {
      breakdown[l.price.origin?.name === USER_ORIGIN ? 'user' : l.total.status] += l.total.amount;
    } else breakdown.estimate += l.total.amount;
    const cat = CATEGORY_LABEL[l.category];
    if (cat) byCategory[cat] += l.total.amount; // por categoria do plano: reconcilia com o total (inclui hospedagens guardadas)
  }
  for (const k of Object.keys(breakdown)) breakdown[k] = Math.round(breakdown[k] * 100) / 100;
  for (const k of Object.keys(byCategory)) byCategory[k] = Math.round(byCategory[k] * 100) / 100;
  const calculable = b.lines.some((l) => l.total.status !== 'unknown'); // há ao menos um valor no total (R$ 0,00 sem nada calculável não é custo)

  // Custos essenciais sem nenhum valor no plano (transporte, comida e, havendo noites, hospedagem): o resultado é parcial.
  const hasValue = (key) => b.lines.some((l) => l.category === key && l.total.status !== 'unknown');
  const empty = (draft.items ?? []).length + (draft.stays ?? []).length === 0;
  const days = Number(draft.days);
  const stays = draft.stays ?? [];
  const lodgingCovered = hasValue('lodging') || stays.some((s) => s.cost.status === COST_STATUS.FREE || s.cost.status === COST_STATUS.EXCHANGE);
  const transportCovered = hasValue('transport') || stays.some((s) => s.transport.status === TRANSPORT_STATUS.CONFIRMED);
  const essentialMissing = empty ? [] : [
    !transportCovered && 'Transporte',
    !(Number.isFinite(days) && days <= 1) && !lodgingCovered && 'Hospedagem',
    !hasValue('food') && 'Alimentação',
  ].filter(Boolean);
  let fit = b.fit;
  if (essentialMissing.length && fit === 'within') fit = 'within_partial';
  // 'confirmed' só quando TUDO é confirmado/informado; qualquer valor apenas publicado vira 'published' (nunca "confirmado").
  let finalCostClaim = essentialMissing.length ? 'incomplete' : b.finalCostClaim;
  if (finalCostClaim === 'confirmed' && breakdown.published > 0) finalCostClaim = 'published';
  return {
    knownTotal: Math.round((b.knownTotal + b.estimatedTotal) * 100) / 100,
    confirmedTotal: b.knownTotal,
    estimatedTotal: b.estimatedTotal,
    contingency: b.contingency,
    minimumTotal: b.minimumTotal,
    fit,
    finalCostClaim,
    essentialMissing,
    unknown,
    pendingDetails: b.pending.map(({ key, category, label, reason }) => ({ key, category, label, reason, reasons: b.lines.find((x) => x.key === key)?.reasons ?? [reason] })),
    calculable,
    byCategory,
    lodging,
    breakdown,
    duplicateWarnings: lodgingDuplicateWarnings(draft, lodging),
    empty,
    complete: unknown.length === 0, // só valores informados; custos essenciais ausentes ficam em `essentialMissing`
    limit: hasLimit ? limit : null,
  };
}
