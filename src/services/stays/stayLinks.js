// Links de uma hospedagem, tipados e rotulados num só lugar (Resultados, Detalhe e Planejador usam este resolvedor).
// Situações do roadmap (4.2): o app só conhece (2) PÁGINA INFORMATIVA do próprio estabelecimento, quando a fonte traz o
// campo `website`, e (3) BUSCA no parceiro, montada por código. NÃO existe oferta específica nem reserva confirmada: nenhum
// rótulo daqui diz "reservar" ou "comprar", e sem URL segura e válida não há link.
import { searchUrl } from '../../data/searchSites.js';
import { LINK_CLASS, classifyDeclared } from '../links/linkClass.js';
import { buildStayEntry } from '../planner/stays.js';

const GOOGLE_HOSTS = Object.freeze(['www.google.com', 'google.com']);
// Mesma regra do planejador antes desta missão: hotel → Booking.com; hostel → Hostelworld e Booking.com. Outros tipos: sem busca.
const SEARCH_SITES = Object.freeze({
  hotel: [['Booking.com', 'booking.com']],
  hostel: [['Hostelworld', 'hostelworld.com'], ['Booking.com', 'booking.com']],
});
const NO_NAME = 'Local sem nome';

/**
 * Tipo do registro que o resolvedor lê: o `kind` que o próprio registro já traz (hotel, hostel, guest_house, camp_site...).
 * Sem ele (registro sem tipo), vale o `fallback`. O tipo da ABA da tela nunca decide os links de um local que a fonte classificou.
 */
export const stayKindOf = (record, fallback = null) => (typeof record?.kind === 'string' && record.kind ? record.kind : fallback);

/**
 * Entrada do planejador para um local do Stay Finder. O id usa o prefixo `${grupo}:${id}` (planos já salvos e "No planejador ✓"
 * seguem valendo), mas o TIPO é o do próprio registro: lista, detalhe e planejador leem os links do mesmo tipo.
 * Trabalho em troca não tem tipo de registro e fica como está.
 */
export function stayEntryForPlan(item, kind) {
  const entry = buildStayEntry(item, kind);
  return kind === 'work_exchange' ? entry : { ...entry, kind: stayKindOf(item, kind) };
}

/** Rótulo do site do próprio local. */
export const websiteLabel = (host) => `Ver informações no site do local (${host.replace(/^www\./, '')})`;
/** Rótulo da busca no parceiro (a busca é uma pesquisa do Google restrita ao site do parceiro). */
export const searchLabel = (partner) => `Pesquisar no ${partner} (via Google)`;

/**
 * `stay`: { name, city, kind, website } ou um item guardado no planejador ({ contact: { website } }).
 * Devolve `[{ cls, kind: 'website'|'search', href, label, host, rel }]`, site primeiro. Lista vazia = nenhum botão.
 */
export function stayLinks(stay) {
  const out = [];
  if (!stay || typeof stay !== 'object') return out;
  const site = classifyDeclared(stay.website ?? stay.contact?.website, LINK_CLASS.INFORMATIONAL);
  if (site.cls === LINK_CLASS.INFORMATIONAL) {
    out.push({ cls: site.cls, kind: 'website', href: site.href, host: site.host, label: websiteLabel(site.host), rel: 'noopener noreferrer' });
  }
  const name = typeof stay.name === 'string' ? stay.name.trim() : '';
  const sites = SEARCH_SITES[stay.kind] ?? [];
  if (name && name !== NO_NAME && sites.length) {
    const query = `${name} ${stay.city ?? ''}`.trim();
    for (const [partner, domain] of sites) {
      const s = classifyDeclared(searchUrl(domain, query), LINK_CLASS.SEARCH, { allowedHosts: GOOGLE_HOSTS, partner });
      if (s.cls === LINK_CLASS.SEARCH) out.push({ cls: s.cls, kind: 'search', href: s.href, host: s.host, partner, label: searchLabel(partner), rel: 'noopener noreferrer' });
    }
  }
  return out;
}
