// Orquestrador de ATRAÇÕES: destino → fonte (cache de 24 h com cópia vencida, disjuntor e tempo limite) → deduplicação → distância ao
// centro → ordenação por proximidade → limite. Falha da fonte NUNCA vira "nenhuma atração": é 'unavailable' (ou 'partial', com a
// cópia anterior). Sem fonte configurada, `disabled`, sem nenhuma chamada externa. Mesmo padrão e mesmas peças do Stay Finder.
import { createBreaker, createStaleCache } from '../stays/cache.js';
import { destinationFrom, MIN_RADIUS_M, RESOLVE_STATUS } from '../stays/destination.js';
import { haversineMeters, validateCoordinates } from '../geo.js';
import { parseCategories } from './model.js';
import { groupAttractions, toItem } from './dedupe.js';

export const INITIAL_LIMIT = 30;
export const PAGE_SIZE = 30;
export const MAX_LIMIT = 200;
export const MAX_RADIUS_M = 15_000; // consulta Overpass menor e mais rápida; atrações são locais
const NO_RESULT = 'Nenhuma atração encontrada nas categorias e na área consultadas. Isso não prova que não existam: o OpenStreetMap pode não ter cadastro nesta área.';

const withTimeout = (promise, ms) => {
  let timer;
  const limit = new Promise((_, rej) => { timer = setTimeout(() => rej(Object.assign(new Error('tempo esgotado'), { timeout: true })), ms); });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
};
const BUSY = new Set([429, 502, 503, 504]);
const friendly = (err) => (err?.timeout || err?.name === 'TimeoutError' || err?.name === 'AbortError' ? 'tempo esgotado' : BUSY.has(err?.status) ? 'fonte ocupada ou indisponível' : 'fonte indisponível');
const limitOf = (v) => { const n = Number(v); return Number.isInteger(n) && n >= 1 ? Math.min(n, MAX_LIMIT) : INITIAL_LIMIT; };

/** Serviço desativado (padrão): responde `disabled` e não faz NENHUMA chamada externa (nem geocodificação). */
export function createDisabledAttractionSearch(reason = 'A busca de atrações ainda não está ativada neste ambiente.') {
  return { enabled: false, search: async () => ({ status: 'disabled', message: reason, items: null }) };
}

export function createAttractionSearch({ resolver, source, cache = createStaleCache(), breaker = createBreaker(), now = () => new Date(), timeoutMs = 60_000, resolveTimeoutMs = 25_000 } = {}) {
  async function runSource(destination, categories) {
    const meta = source.describe();
    const base = { id: meta.id, name: meta.name, license: meta.license, licenseUrl: meta.licenseUrl ?? null, attribution: meta.attribution, url: meta.url ?? null };
    const key = `${meta.id}|${destination.lat.toFixed(3)},${destination.lon.toFixed(3)}|${destination.radiusM}|${[...categories].sort().join(',')}`;
    const hit = cache.get(key);
    const fromHit = (status, extra = {}) => ({ ...base, status, records: hit.value.records, rejected: hit.value.rejected, collectedAt: hit.value.collectedAt, fromCache: true, ...extra });
    if (hit?.fresh) return fromHit('ok');
    if (breaker.isOpen(meta.id)) return hit ? fromHit('stale') : { ...base, status: 'failed', error: 'fonte em pausa após falhas seguidas', records: [] };
    const ctrl = new AbortController();
    try {
      const out = await withTimeout(source.search({ destination, categories, signal: ctrl.signal }), timeoutMs);
      if (!Array.isArray(out?.records)) throw Object.assign(new Error('resposta inválida'), { status: 502 });
      cache.set(key, out);
      breaker.success(meta.id);
      return { ...base, status: 'ok', records: out.records, rejected: out.rejected, collectedAt: out.collectedAt, fromCache: false };
    } catch (err) {
      breaker.failure(meta.id);
      return hit ? fromHit('stale', { error: friendly(err) }) : { ...base, status: 'failed', error: friendly(err), records: [] };
    } finally {
      ctrl.abort();
    }
  }

  return {
    enabled: true,
    async search({ query, lat, lon, name, label, countryCode, regionCode, radiusM, categories: rawCategories, limit: rawLimit } = {}) {
      const categories = parseCategories(rawCategories);
      if (!categories) return { status: 'invalid', message: 'Categoria inválida.', items: null };
      let destination;
      const chosen = validateCoordinates(lat, lon);
      if (chosen && !String(query ?? '').trim()) {
        const r = Math.round(Math.min(MAX_RADIUS_M, Math.max(MIN_RADIUS_M, Number(radiusM) || 5000)));
        destination = destinationFrom({ name: String(name ?? label ?? 'Destino escolhido').slice(0, 120), label: String(label ?? name ?? '').slice(0, 200), lat: chosen.lat, lon: chosen.lon, radiusM: r, countryCode: /^[A-Za-z]{2}$/.test(countryCode ?? '') ? countryCode.toUpperCase() : null, regionCode: /^[A-Z]{2}-[A-Z0-9]{1,3}$/.test(regionCode ?? '') ? regionCode : null });
      } else {
        const geoCtrl = new AbortController();
        let res;
        try {
          res = await withTimeout(resolver.resolve(query, { signal: geoCtrl.signal }), resolveTimeoutMs);
        } catch {
          res = { status: RESOLVE_STATUS.UNAVAILABLE, message: 'Não foi possível localizar o destino agora (tempo esgotado).', candidates: [] };
        } finally {
          geoCtrl.abort();
        }
        if (res.status !== RESOLVE_STATUS.OK) return { status: res.status, message: res.message, candidates: res.candidates ?? [], items: null };
        destination = { ...res.destination, radiusM: Math.min(res.destination.radiusM, MAX_RADIUS_M) };
      }

      const result = await runSource(destination, categories);
      const sourceInfo = { id: result.id, name: result.name, license: result.license, licenseUrl: result.licenseUrl, attribution: result.attribution, url: result.url, status: result.status, collectedAt: result.collectedAt ?? null, fromCache: Boolean(result.fromCache), error: result.error ?? null };
      const common = { destination, categories, collectedAt: now().toISOString(), source: sourceInfo };
      if (result.status === 'failed') return { ...common, status: 'unavailable', message: 'A fonte de atrações não respondeu agora. Isso não quer dizer que não haja atrações: tente de novo em alguns minutos.', items: null };

      const center = { lat: destination.lat, lon: destination.lon };
      const items = groupAttractions(result.records)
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
