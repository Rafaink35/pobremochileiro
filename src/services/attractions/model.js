// Modelo de ATRAÇÃO (E6.2.1), separado do de hospedagem. Fonte única por enquanto: OpenStreetMap (ODbL). Só categorias com marcação
// documentada no OSM: museu, mirante, atração, parque e praia. Campo ausente é DESCONHECIDO: nada de foto, descrição, avaliação,
// preço, horário verificado nem disponibilidade. `fee` é só uma observação da fonte (nunca preço; `fee=no` não garante gratuidade).
import { validateCoordinates } from '../geo.js';
import { OSM_SOURCE } from '../lodging/osmCamping.js';
import { classifyDeclared } from '../links/linkClass.js';
import { normalizeCountryTag } from './countries.js';

export const ATTRACTION_CATEGORIES = Object.freeze(['museum', 'viewpoint', 'attraction', 'park', 'beach']);
export const CATEGORY_LABEL = Object.freeze({ museum: 'Museu', viewpoint: 'Mirante', attraction: 'Atração', park: 'Parque', beach: 'Praia' });
/** Marcação OSM por categoria: [chave, valor]. */
export const OSM_SELECTOR = Object.freeze({
  museum: Object.freeze(['tourism', 'museum']), viewpoint: Object.freeze(['tourism', 'viewpoint']), attraction: Object.freeze(['tourism', 'attraction']),
  park: Object.freeze(['leisure', 'park']), beach: Object.freeze(['natural', 'beach']),
});
// Objeto com mais de uma marcação: vale a mais específica ("atração" é a mais genérica).
const PRECEDENCE = ['museum', 'viewpoint', 'beach', 'park', 'attraction'];

export const categoryOfTags = (tags) => PRECEDENCE.find((c) => tags?.[OSM_SELECTOR[c][0]] === OSM_SELECTOR[c][1]) ?? null;

/** Lista de categorias pedida (vírgulas ou lista) → categorias válidas; vazio = todas; valor desconhecido = null. */
export function parseCategories(input) {
  const list = (Array.isArray(input) ? input : String(input ?? '').split(',')).map((c) => String(c).trim()).filter(Boolean);
  if (!list.length) return [...ATTRACTION_CATEGORIES];
  return list.every((c) => ATTRACTION_CATEGORIES.includes(c)) ? [...new Set(list)] : null;
}

const clean = (v, max = 200) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
const httpsSite = (v) => { const r = classifyDeclared(clean(v, 500), 'informational'); return r.cls === 'informational' ? r.href : null; }; // só https seguro
const WIKIDATA = /^Q\d{1,12}$/;
const WIKIPEDIA = /^[a-z]{2,3}(-[a-z]+)?:.{1,200}$/i;

/**
 * Elemento Overpass → `{ record }` ou `{ record: null, rejected }` (motivo: 'no_category' | 'no_name' | 'no_coordinates').
 * Área (caminho ou relação) usa o centro devolvido pela consulta (`out center`).
 */
export function toAttraction(el, { collectedAt }) {
  const tags = el?.tags ?? {};
  const category = categoryOfTags(tags);
  if (!category) return { record: null, rejected: 'no_category' };
  const name = clean(tags.name, 160);
  if (!name) return { record: null, rejected: 'no_name' };
  const c = validateCoordinates(el.lat ?? el.center?.lat, el.lon ?? el.center?.lon);
  if (!c) return { record: null, rejected: 'no_coordinates' };
  const originalId = `${el.type}/${el.id}`;
  const city = clean(tags['addr:city']) ?? clean(tags['addr:municipality']);
  const region = clean(tags['addr:state']);
  const wikidata = clean(tags.wikidata, 20);
  const wikipedia = clean(tags.wikipedia, 220);
  const [k, v] = OSM_SELECTOR[category];
  return {
    record: {
      id: `osm:${originalId}`, provider: 'osm', sourceId: originalId, name, category, osmTag: `${k}=${v}`,
      lat: c.lat, lon: c.lon, location: [city, region].filter(Boolean).join(' / ') || null, city, region,
      website: httpsSite(tags.website ?? tags['contact:website']),
      wikidata: wikidata && WIKIDATA.test(wikidata) ? wikidata : null,
      wikipedia: wikipedia && WIKIPEDIA.test(wikipedia) ? wikipedia : null,
      countryTag: normalizeCountryTag(tags['addr:country']), // só informação da fonte (defesa extra, não é o filtro de país); desconhecido = null
      openingHours: clean(tags.opening_hours), // texto original da fonte, NÃO verificado
      feeTag: clean(tags.fee, 40)?.toLowerCase() ?? null, // observação: não é preço nem garantia de gratuidade
      sources: [{ ...OSM_SOURCE, originalId, sourceUrl: `https://www.openstreetmap.org/${originalId}`, collectedAt, lastEditedAt: el.timestamp ?? null }],
    },
  };
}

/** Lista de elementos → `{ records, rejected: { no_category, no_name, no_coordinates } }`. */
export function normalizeElements(elements, { collectedAt }) {
  const records = [];
  const rejected = { no_category: 0, no_name: 0, no_coordinates: 0 };
  for (const el of Array.isArray(elements) ? elements : []) {
    if (el?.type === 'area') continue; // sonda da área do país (osmSource.js): não é atração e não conta como rejeitada
    const r = toAttraction(el, { collectedAt });
    if (r.record) records.push(r.record);
    else rejected[r.rejected] += 1;
  }
  return { records, rejected };
}
