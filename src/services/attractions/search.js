// Orquestrador de ATRAÇÕES: destino → fonte (cache de 24 h com cópia vencida, disjuntor e tempo limite) → deduplicação → distância ao
// centro → ordenação por proximidade → limite. Falha da fonte NUNCA vira "nenhuma atração": é 'unavailable' (ou 'partial', com a
// cópia anterior). Sem fonte configurada, `disabled`, sem nenhuma chamada externa. Mesmo padrão e mesmas peças do Stay Finder.
import { createBreaker, createStaleCache } from '../stays/cache.js';
import { destinationFrom, RESOLVE_STATUS } from '../stays/destination.js';
import { haversineMeters, validateCoordinates } from '../geo.js';
import { parseCategories } from './model.js';
import { groupAttractions, toItem } from './dedupe.js';
import { DESTINATION_RADIUS, FALLBACK_MAX_RADIUS_M, fallbackRadiusByCoords, fallbackRadiusByName, isOsmId, radiusFor } from './geography.js';
import { hasUsableSecret, issueTicket, verifyTicket } from './destinationTicket.js';
import { isSourceFailure, REJECTION_MESSAGES } from '../net/governor.js';

export const INITIAL_LIMIT = 30;
export const PAGE_SIZE = 30;
export const MAX_LIMIT = 200;
export const MAX_RADIUS_M = FALLBACK_MAX_RADIUS_M; // teto do FALLBACK (geography.js): consulta Overpass menor e mais rápida; atrações são locais
const NO_RESULT = 'Nenhuma atração encontrada nas categorias e na área consultadas. Isso não prova que não existam: o OpenStreetMap pode não ter cadastro nesta área.';

const withTimeout = (promise, ms) => {
  let timer;
  const limit = new Promise((_, rej) => { timer = setTimeout(() => rej(Object.assign(new Error('tempo esgotado'), { timeout: true })), ms); });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
};
const BUSY = new Set([429, 502, 503, 504]);
const friendly = (err) => (err?.governor ? (REJECTION_MESSAGES[err.code] ?? 'fonte ocupada') : err?.code === 'country_area_unavailable' ? 'área do país não confirmada pela fonte' : err?.timeout || err?.name === 'TimeoutError' || err?.name === 'AbortError' ? 'tempo esgotado' : BUSY.has(err?.status) ? 'fonte ocupada ou indisponível' : 'fonte indisponível');
const limitOf = (v) => { const n = Number(v); return Number.isInteger(n) && n >= 1 ? Math.min(n, MAX_LIMIT) : INITIAL_LIMIT; };

/** Serviço desativado (padrão): responde `disabled` e não faz NENHUMA chamada externa (nem geocodificação). */
export function createDisabledAttractionSearch(reason = 'A busca de atrações ainda não está ativada neste ambiente.') {
  return { enabled: false, search: async () => ({ status: 'disabled', message: reason, items: null }) };
}

const COUNTRY = /^[A-Z]{2}$/;
const SCOPE_CHANGED = 'O escopo desta busca mudou (por exemplo, o bilhete do destino expirou). Reinicie a busca para continuar com os mesmos critérios.';
const fingerprintOf = (radiusM, filterRequested, countryCode) => `${radiusM}|${filterRequested ? 'applied' : 'none'}|${countryCode ?? '-'}`;

/**
 * `ticketSecret`: segredo do bilhete (variável de ambiente lida em index.js). Ausente/fraco = modo seguro: nenhum bilhete é emitido
 * nem aceito, o país fica DESCONHECIDO (também por nome: sem bilhete a continuação não conseguiria manter o mesmo país), o filtro de
 * país não entra em vigor e o raio é sempre o do fallback.
 * `countryFilterActive`: a fonte consegue filtrar por área do país (instância Overpass com índice de áreas, validada). Desligado por padrão;
 * só vale COM segredo válido.
 * `radiusTable`: tabela explícita de raios por identificador OSM (geography.js).
 * Contrato da fonte: ao receber `countryCode`, `search` só pode devolver `countryConfirmed: true` se a área do país foi realmente resolvida.
 */
export function createAttractionSearch({ resolver, source, cache = createStaleCache(), breaker = createBreaker(), now = () => new Date(), timeoutMs = 60_000, resolveTimeoutMs = 25_000, ticketSecret = null, countryFilterActive = false, radiusTable = DESTINATION_RADIUS } = {}) {
  const secret = hasUsableSecret(ticketSecret) ? ticketSecret : null;
  const filterEnabled = Boolean(countryFilterActive && secret);
  const nowMs = () => now().getTime();
  /** Bilhete para um destino resolvido pelo servidor (ou `null`: sem segredo, sem identificador OSM ou afirmações inválidas). */
  const ticketFor = (d) => (secret && isOsmId(d?.id)
    ? issueTicket({ id: d.id, lat: d.lat, lon: d.lon, countryCode: COUNTRY.test(d.countryCode ?? '') ? d.countryCode : null, radiusM: d.radiusM }, secret, nowMs())
    : null);
  const withTicket = (d) => { const t = ticketFor(d); return t ? { ...d, ticket: t } : d; };

  async function runSource(destination, categories, { countryCode = null, idKey = null, client = null, signal: requestSignal = null } = {}) {
    const meta = source.describe();
    const base = { id: meta.id, name: meta.name, license: meta.license, licenseUrl: meta.licenseUrl ?? null, attribution: meta.attribution, url: meta.url ?? null };
    // Isola por destino (identificador validado ou coordenadas), raio efetivo, modo do filtro de país e categorias.
    const key = `${meta.id}|${idKey ?? `${destination.lat.toFixed(3)},${destination.lon.toFixed(3)}`}|${destination.radiusM}|${countryCode ? `cc:${countryCode}` : 'cc:none'}|${[...categories].sort().join(',')}`;
    // Disjuntor SEPARADO por tipo de consulta: uma instância sem suporte a áreas não pode bloquear as consultas sem filtro (e vice-versa).
    const breakerId = countryCode ? `${meta.id}:country` : meta.id;
    const hit = cache.get(key);
    const fromHit = (status, extra = {}) => ({ ...base, status, records: hit.value.records, rejected: hit.value.rejected, collectedAt: hit.value.collectedAt, countryConfirmed: hit.value.countryConfirmed === true, fromCache: true, ...extra });
    if (hit?.fresh) return fromHit('ok');
    if (breaker.isOpen(breakerId)) return hit ? fromHit('stale') : { ...base, status: 'failed', error: 'fonte em pausa após falhas seguidas', records: [] };
    if (requestSignal?.aborted) { breaker.cancelProbe?.(breakerId); return { ...base, status: 'failed', error: 'consulta cancelada', records: [] }; }
    const ctrl = new AbortController();
    try {
      const opSignal = requestSignal ? AbortSignal.any([ctrl.signal, requestSignal]) : ctrl.signal; // cliente desconectou = cancela a fonte
      const out = await withTimeout(source.search({ destination, categories, signal: opSignal, countryCode, client }), timeoutMs);
      if (!Array.isArray(out?.records)) throw Object.assign(new Error('resposta inválida'), { status: 502 });
      // Filtro pedido e a fonte não confirmou a área: é falha (nunca resultado sem filtro às escondidas, nem "nenhuma atração").
      if (countryCode && out.countryConfirmed !== true) throw Object.assign(new Error('a fonte não confirmou a área do país'), { code: 'country_area_unavailable' });
      cache.set(key, out);
      breaker.success(breakerId);
      return { ...base, status: 'ok', records: out.records, rejected: out.rejected, collectedAt: out.collectedAt, countryConfirmed: out.countryConfirmed === true, fromCache: false };
    } catch (err) {
      // Só falha DA FONTE conta para o disjuntor: recusa local (fila, orçamento, convite ocupado), cancelamento e erro 4xx não contam.
      if (isSourceFailure(err) && !requestSignal?.aborted) breaker.failure(breakerId, { retryAfterMs: err?.retryAfterMs ?? null });
      else breaker.cancelProbe?.(breakerId);
      return hit ? fromHit('stale', { error: friendly(err) }) : { ...base, status: 'failed', error: friendly(err), records: [] };
    } finally {
      ctrl.abort();
    }
  }

  return {
    enabled: true,
    async search({ query, lat, lon, name, label, regionCode, radiusM, id, ticket, scopeFingerprint, categories: rawCategories, limit: rawLimit, client = null, signal = null } = {}) {
      // O parâmetro `countryCode` (cc) do cliente NUNCA é lido: o país só vem do resolvedor (por nome, com segredo) ou de um bilhete assinado.
      const categories = parseCategories(rawCategories);
      if (!categories) return { status: 'invalid', message: 'Categoria inválida.', items: null };
      let destination;
      let identity; // { id, countryCode, trusted, reason }: o que o SERVIDOR sabe com segurança sobre o destino
      let fallbackRadiusM;
      const chosen = validateCoordinates(lat, lon);
      if (chosen && !String(query ?? '').trim()) {
        fallbackRadiusM = fallbackRadiusByCoords(radiusM); // comportamento anterior, intacto
        const v = ticket ? verifyTicket(ticket, secret, { now: nowMs(), expected: { id: id || undefined, lat: chosen.lat, lon: chosen.lon } }) : null;
        identity = v?.ok
          ? { id: v.claims.id, countryCode: v.claims.countryCode, trusted: true }
          : { id: null, countryCode: null, trusted: false, reason: ticket ? 'bilhete_invalido' : 'sem_bilhete' };
        // Com bilhete válido a coordenada usada é a ASSINADA (idêntica à enviada: a verificação exige igualdade exata).
        const at = v?.ok ? { lat: v.claims.lat, lon: v.claims.lon } : chosen;
        destination = destinationFrom({ id: identity.id, name: String(name ?? label ?? 'Destino escolhido').slice(0, 120), label: String(label ?? name ?? '').slice(0, 200), lat: at.lat, lon: at.lon, radiusM: fallbackRadiusM, countryCode: identity.countryCode, regionCode: /^[A-Z]{2}-[A-Z0-9]{1,3}$/.test(regionCode ?? '') ? regionCode : null });
        if (v?.ok) destination.ticket = ticket; // devolvido como veio: o cliente o reenvia em "Mostrar mais"
      } else {
        const geoCtrl = new AbortController();
        let res;
        try {
          res = await withTimeout(resolver.resolve(query, { signal: signal ? AbortSignal.any([geoCtrl.signal, signal]) : geoCtrl.signal, client }), resolveTimeoutMs);
        } catch {
          res = { status: RESOLVE_STATUS.UNAVAILABLE, message: 'Não foi possível localizar o destino agora (tempo esgotado).', candidates: [] };
        } finally {
          geoCtrl.abort();
        }
        if (res.status !== RESOLVE_STATUS.OK) return { status: res.status, message: res.message, candidates: (res.candidates ?? []).map(withTicket), items: null };
        fallbackRadiusM = fallbackRadiusByName(res.destination.radiusM); // comportamento anterior, intacto
        // Só com segredo o país do resolvedor é "validado": é o que permite à continuação ("Mostrar mais", por bilhete) manter o MESMO escopo.
        identity = secret
          ? { id: isOsmId(res.destination.id) ? res.destination.id : null, countryCode: COUNTRY.test(res.destination.countryCode ?? '') ? res.destination.countryCode : null, trusted: true }
          : { id: null, countryCode: null, trusted: false, reason: 'sem_segredo' };
        destination = { ...withTicket(res.destination), radiusM: fallbackRadiusM, countryCode: identity.countryCode };
      }

      // País validado = veio do servidor. Filtro por área só com instância preparada (countryFilterActive), segredo E país validado.
      const countryValidated = identity.trusted && identity.countryCode !== null;
      const filterRequested = filterEnabled && countryValidated;
      // Raio configurado: só com identificador validado E filtro de país pedido (raio maior sem filtro misturaria países).
      const configured = filterRequested && identity.id ? radiusFor(identity.id, radiusTable) : null;
      if (configured) destination = { ...destination, radiusM: configured.radiusM };
      const fingerprint = fingerprintOf(destination.radiusM, filterRequested, countryValidated ? identity.countryCode : null);
      const scope = {
        radiusM: destination.radiusM,
        radiusSource: configured ? 'configured' : 'fallback',
        radiusKey: configured?.key ?? null,
        destinationValidated: identity.trusted,
        countryCode: countryValidated ? identity.countryCode : null,
        countryFilter: 'none', // só vira 'applied' DEPOIS que a fonte confirma a área do país
        countryFilterRequested: filterRequested,
        countryReason: null,
        countryTagExcluded: 0,
        fingerprint,
      };

      // Continuação ("Mostrar mais"): precisa do MESMO escopo da primeira página. Se mudou (bilhete expirado, inválido, segredo trocado),
      // não consulta nada: devolve uma resposta recuperável para o usuário reiniciar a busca.
      if (typeof scopeFingerprint === 'string' && scopeFingerprint !== '' && scopeFingerprint !== fingerprint) {
        return { status: 'scope_changed', message: SCOPE_CHANGED, items: null, destination, categories, collectedAt: now().toISOString(), scope: { ...scope, countryReason: 'escopo_alterado' } };
      }

      const result = await runSource(destination, categories, { countryCode: filterRequested ? identity.countryCode : null, idKey: identity.trusted && identity.id ? `id:${identity.id}` : null, client, signal });
      const confirmed = filterRequested && result.status !== 'failed' && result.countryConfirmed === true;
      scope.countryFilter = confirmed ? 'applied' : 'none';
      scope.countryReason = confirmed ? null : filterRequested ? 'filtro_nao_confirmado' : !identity.trusted ? identity.reason : !countryValidated ? 'sem_pais' : 'filtro_nao_ativado';
      const sourceInfo = { id: result.id, name: result.name, license: result.license, licenseUrl: result.licenseUrl, attribution: result.attribution, url: result.url, status: result.status, collectedAt: result.collectedAt ?? null, fromCache: Boolean(result.fromCache), error: result.error ?? null };
      const common = { destination, categories, collectedAt: now().toISOString(), source: sourceInfo, scope };
      if (result.status === 'failed') return { ...common, status: 'unavailable', message: 'A fonte de atrações não respondeu agora. Isso não quer dizer que não haja atrações: tente de novo em alguns minutos.', items: null };

      const center = { lat: destination.lat, lon: destination.lon };
      // Defesa extra: com país validado, descarta objeto que declara OUTRO país em `addr:country`. Não é o filtro de país (só há tag em parte dos objetos).
      const records = countryValidated ? result.records.filter((r) => !r.countryTag || r.countryTag === identity.countryCode) : result.records;
      scope.countryTagExcluded = result.records.length - records.length;
      const items = groupAttractions(records)
        .map((g) => ({ ...toItem(g), distanceM: Math.round(haversineMeters(center, { lat: g.primary.lat, lon: g.primary.lon })) }))
        .sort((a, b) => a.distanceM - b.distanceM || String(a.name).localeCompare(String(b.name), 'pt-BR') || String(a.id).localeCompare(String(b.id)));
      const limit = limitOf(rawLimit);
      const shown = items.slice(0, limit);
      return {
        ...common,
        status: result.status === 'stale' ? 'partial' : 'ok',
        message: items.length ? null : NO_RESULT,
        items: shown,
        counts: { total: items.length, shown: shown.length, omitted: items.length - shown.length, hasMore: items.length > shown.length, limit, pageSize: PAGE_SIZE, maxLimit: MAX_LIMIT, rejected: result.rejected ?? { no_category: 0, no_name: 0, no_coordinates: 0 }, duplicatesGrouped: items.reduce((n, i) => n + i.duplicatesGrouped, 0) },
        order: 'proximidade ao centro do destino (distância não é avaliação nem qualidade)',
      };
    },
  };
}
