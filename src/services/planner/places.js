// Lugares descobertos na Wikipédia → itens de "Passeios" do Planejador (E6.1). Só consulta: o item entra SEM preço, com o título,
// a fonte e a URL do artigo, e o link é página INFORMATIVA (nunca busca nem oferta). Nada aqui calcula orçamento: o valor, quando a
// pessoa digitar, segue o caminho de sempre (item informado por você → `planSummary` → `computeBudget`).
import { classifyDeclared, LINK_CLASS } from '../links/linkClass.js';
import { addPlanItems } from './plans.js';

const WIKI_HOST = /(^|\.)wikipedia\.org$/;
export const WIKIPEDIA_SOURCE = 'Wikipédia';

/**
 * `{ href, key }` de um artigo da Wikipédia, ou null. `href` é o que se guarda: a URL original quando já é https; http da Wikipédia
 * é promovida a https. `key` é a forma normalizada usada só para achar duplicata (host minúsculo, sem barra final, sem fragmento,
 * escapes de porcentagem uniformes). Outro host, credenciais, porta, esquema que não seja http/https ou página inicial: null.
 */
export function articleUrl(url) {
  if (typeof url !== 'string') return null;
  const raw = url.trim();
  let u;
  try { u = new URL(raw); } catch { return null; }
  if (!['https:', 'http:'].includes(u.protocol) || u.username || u.password || u.port) return null;
  const host = u.hostname.toLowerCase();
  if (!WIKI_HOST.test(host)) return null;
  let path = u.pathname.replace(/\/+$/, '');
  if (!path) return null; // página inicial: não é um artigo
  try { path = encodeURI(decodeURI(path)); } catch { /* escape inválido: mantém como veio */ }
  const key = `https://${host}${path}${u.search}`;
  return { href: u.protocol === 'https:' ? raw : key, key };
}

/** Item de Passeios para um resultado da Wikipédia ({ title, url }), ou null se faltar título ou a URL não for um artigo seguro. */
export function placeItemFromWikipedia(place) {
  const a = articleUrl(place?.url);
  const label = String(place?.title ?? '').trim().slice(0, 120);
  if (!a || !label) return null;
  // Sem `amount`, `status`, moeda nem unidade: não há preço. `urlClass` é a classe DECLARADA por este adaptador (página informativa).
  return { label, amount: '', url: a.href, urlClass: LINK_CLASS.INFORMATIONAL, source: WIKIPEDIA_SOURCE, partner: '', carrier: '' };
}

/** O artigo já está no plano? Compara pela URL normalizada (título igual com URL diferente não é duplicata). */
export function placeInPlan(draft, place) {
  const a = articleUrl(place?.url);
  return Boolean(a) && (draft.items ?? []).some((it) => it.url && articleUrl(it.url)?.key === a.key);
}

/** `{ draft, added, reason }`; `reason`: 'invalid-url' | 'duplicate' quando não entrou. Usa o `addPlanItems` de sempre. */
export function addPlaceItem(draft, place) {
  const item = placeItemFromWikipedia(place);
  if (!item) return { draft, added: false, reason: 'invalid-url' };
  if (placeInPlan(draft, place)) return { draft, added: false, reason: 'duplicate' };
  return { draft: addPlanItems(draft, [item], 'Passeios'), added: true };
}

// --- Atrações do OpenStreetMap (E6.2.1): mesmo caminho do lugar da Wikipédia, sem preço, com a página do objeto original como link informativo.
export const OSM_SOURCE_NAME = 'OpenStreetMap';
const OSM_OBJECT = /^https:\/\/www\.openstreetmap\.org\/(node|way|relation)\/\d+$/;
/** URL de objeto do OpenStreetMap (nó, caminho ou relação) ou null. */
export const osmObjectUrl = (url) => (typeof url === 'string' && OSM_OBJECT.test(url.trim()) ? url.trim() : null);

/** Item de Passeios para uma atração ({ id, name, sources[0].sourceUrl }), ou null sem nome ou sem página de objeto válida. */
export function attractionItemFrom(a) {
  const url = osmObjectUrl(a?.sources?.[0]?.sourceUrl);
  const label = String(a?.name ?? '').trim().slice(0, 120);
  const sourceId = typeof a?.id === 'string' && /^osm:(node|way|relation)\/\d+$/.test(a.id) ? a.id : null;
  if (!url || !label || !sourceId) return null;
  return { label, amount: '', url, urlClass: LINK_CLASS.INFORMATIONAL, source: OSM_SOURCE_NAME, sourceId, partner: '', carrier: '' };
}

/** A atração já está no plano? Pelo identificador do objeto ou pela URL da página dele. */
export function attractionInPlan(draft, a) {
  const item = attractionItemFrom(a);
  return Boolean(item) && (draft.items ?? []).some((it) => (it.sourceId && it.sourceId === item.sourceId) || (it.url && it.url === item.url));
}

/** `{ draft, added, reason }` com `reason` 'invalid' | 'duplicate'. Mesmo `addPlanItems` de sempre. */
export function addAttractionItem(draft, a) {
  const item = attractionItemFrom(a);
  if (!item) return { draft, added: false, reason: 'invalid' };
  if (attractionInPlan(draft, a)) return { draft, added: false, reason: 'duplicate' };
  return { draft: addPlanItems(draft, [item], 'Passeios'), added: true };
}

/** Link informativo de um item de lugar: só com a classe `informational` declarada, fonte conhecida (Wikipédia ou OpenStreetMap) e URL válida. */
export function itemInfoLink(item) {
  if (!item || item.urlClass !== LINK_CLASS.INFORMATIONAL) return null;
  if (item.source === WIKIPEDIA_SOURCE) {
    if (!articleUrl(item.url) || classifyDeclared(item.url, LINK_CLASS.INFORMATIONAL).cls !== LINK_CLASS.INFORMATIONAL) return null;
    return { href: item.url.trim(), label: 'Ver informações na Wikipédia', rel: 'noopener noreferrer' };
  }
  if (item.source === OSM_SOURCE_NAME && osmObjectUrl(item.url)) return { href: item.url.trim(), label: 'Ver informações no OpenStreetMap', rel: 'noopener noreferrer' };
  return null;
}
