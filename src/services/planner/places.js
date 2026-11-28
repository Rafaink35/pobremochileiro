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

/** Link informativo de um item de lugar: só se o item declara `informational`, vem da Wikipédia e a URL passa na validação. */
export function itemInfoLink(item) {
  if (!item || item.urlClass !== LINK_CLASS.INFORMATIONAL || item.source !== WIKIPEDIA_SOURCE) return null;
  if (!articleUrl(item.url) || classifyDeclared(item.url, LINK_CLASS.INFORMATIONAL).cls !== LINK_CLASS.INFORMATIONAL) return null;
  return { href: item.url.trim(), label: 'Ver informações na Wikipédia', rel: 'noopener noreferrer' };
}
