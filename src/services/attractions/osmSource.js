// Fonte OpenStreetMap (Overpass) para ATRAÇÕES. Reaproveita o transporte do adaptador de hospedagem (cache, espera entre chamadas,
// recuo exponencial, prazos e User-Agent com contato) trocando só a consulta. UMA consulta consolidada por destino e categorias, em
// série (o adaptador enfileira no limitador): nunca consultas paralelas ao Overpass.
import { createOsmAdapter } from '../datalayer/sources/osm.js';
import { ATTRACTION_CATEGORIES, OSM_SELECTOR, normalizeElements } from './model.js';
import { OSM_SOURCE } from '../lodging/osmCamping.js';
import { validateCoordinates } from '../geo.js';

export const ATTRACTION_OSM_SOURCE = Object.freeze({ id: 'osm', name: 'OpenStreetMap (Overpass)', license: OSM_SOURCE.license, licenseUrl: OSM_SOURCE.licenseUrl, attribution: OSM_SOURCE.attribution, url: OSM_SOURCE.copyrightUrl });

const COUNTRY = /^[A-Z]{2}$/;

/**
 * Consulta Overpass: círculo (centro e raio em metros) com as categorias pedidas, nós, caminhos e relações, com centro das áreas.
 * Com `scope.countryCode` (ISO-2 MAIÚSCULO, validado pelo servidor): restringe cada cláusula à ÁREA do país (fronteira real, não caixa) e
 * emite uma SONDA (`.country out ids;`) para provar que a área existe na instância. Sem a sonda, área vazia daria "nenhuma atração".
 * ATENÇÃO: sintaxe e índice de áreas NÃO validados contra nenhuma instância real (dependência documentada; filtro desligado por padrão).
 */
export function buildAttractionQuery(scope, { timeoutSec = 60 } = {}) {
  const c = validateCoordinates(scope?.lat, scope?.lon);
  const r = Math.round(Number(scope?.radiusM));
  const cats = scope?.categories;
  if (!c || !Number.isFinite(r) || r < 500 || r > 30000) throw new Error('área circular inválida (centro e raio entre 500 e 30000 m)');
  if (!Array.isArray(cats) || !cats.length || !cats.every((x) => ATTRACTION_CATEGORIES.includes(x))) throw new Error('categorias de atração inválidas');
  const byKey = {};
  for (const cat of cats) {
    const [k, v] = OSM_SELECTOR[cat];
    (byKey[k] ??= []).push(v);
  }
  const hasCountry = scope?.countryCode !== undefined && scope?.countryCode !== null;
  if (hasCountry && !COUNTRY.test(scope.countryCode)) throw new Error('código de país inválido (use duas letras maiúsculas)');
  const inArea = hasCountry ? '(area.country)' : '';
  const clauses = Object.entries(byKey).map(([k, vs]) => `  nwr["${k}"~"^(${vs.join('|')})$"](around:${r},${c.lat},${c.lon})${inArea};`);
  const area = hasCountry ? `area["ISO3166-1"="${scope.countryCode}"]["admin_level"="2"]->.country;\n.country out ids;\n` : '';
  return `[out:json][timeout:${Math.min(timeoutSec, 60)}];\n${area}(\n${clauses.join('\n')}\n);\nout center meta;`;
}

/** Adaptador Overpass para atrações. `endpoint` é OBRIGATÓRIO (sem padrão: nenhuma instância pública é assumida). */
export function createAttractionOverpass({ endpoint, ...options } = {}) {
  if (!endpoint) throw new Error('endpoint do Overpass não configurado');
  return createOsmAdapter({ endpoint, buildQueryFn: buildAttractionQuery, ...options });
}

export function createAttractionOsmSource({ adapter, now = () => new Date() } = {}) {
  return {
    id: ATTRACTION_OSM_SOURCE.id,
    describe: () => ({ ...ATTRACTION_OSM_SOURCE }),
    supports: (categories) => (categories.some((c) => ATTRACTION_CATEGORIES.includes(c)) ? { ok: true } : { ok: false, reason: 'categorias sem marcação no OpenStreetMap' }),
    async search({ destination, categories, signal, countryCode = null, client = null }) {
      const { elements } = await adapter.fetch({ kind: 'around', lat: destination.lat, lon: destination.lon, radiusM: destination.radiusM, categories, ...(countryCode && { countryCode }) }, { signal, client });
      // Filtro de país pedido e a área NÃO veio: falha da fonte (nunca "nenhuma atração" e nunca uma busca sem filtro às escondidas).
      if (countryCode && !(Array.isArray(elements) && elements.some((e) => e?.type === 'area'))) {
        throw Object.assign(new Error('a área do país não foi resolvida pela fonte'), { code: 'country_area_unavailable' });
      }
      const collectedAt = now().toISOString();
      const { records, rejected } = normalizeElements(elements, { collectedAt });
      return { records, rejected, collectedAt, ...(countryCode && { countryConfirmed: true }) }; // só chega aqui com a sonda presente
    },
  };
}
