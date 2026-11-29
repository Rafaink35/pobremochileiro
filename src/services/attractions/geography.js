// Geografia do catálogo de atrações: raio de busca. Dois conceitos separados:
//   1. FALLBACK: o comportamento que já existia (por nome: o raio do resolvedor limitado a 15 km; por coordenadas: o raio pedido,
//      com padrão de 5 km, entre 2 e 15 km). Continua valendo para QUALQUER destino sem correspondência confiável.
//   2. RAIO CONFIGURADO: tabela EXPLÍCITA por identificador OSM (`tipo/número`). Nunca por nome nem por heurística. Só vale quando o
//      identificador foi validado pelo servidor (bilhete assinado ou resolução própria) e a entrada da tabela é válida e ativa.
// Entrada inválida ou desativada é ignorada: o destino cai no fallback atual, nunca em busca sem limite.
import { MIN_RADIUS_M } from '../stays/destination.js';

/** Teto do FALLBACK (era `MAX_RADIUS_M` de search.js): consulta Overpass menor e mais rápida; atrações são locais. */
export const FALLBACK_MAX_RADIUS_M = 15_000;
export const FALLBACK_COORDS_DEFAULT_M = 5_000;
export const CONFIGURED_MIN_RADIUS_M = MIN_RADIUS_M; // 2 km
export const CONFIGURED_MAX_RADIUS_M = 25_000;

const OSM_ID = /^(node|way|relation)\/[1-9]\d{0,17}$/;
export const isOsmId = (v) => typeof v === 'string' && OSM_ID.test(v);

/** Fallback por NOME: o raio do resolvedor, limitado a 15 km (exatamente o comportamento anterior). */
export const fallbackRadiusByName = (resolverRadiusM) => Math.min(resolverRadiusM, FALLBACK_MAX_RADIUS_M);

/** Fallback por COORDENADAS: o raio pedido (padrão 5 km) entre 2 e 15 km (exatamente o comportamento anterior). */
export const fallbackRadiusByCoords = (requestedM) => Math.round(Math.min(FALLBACK_MAX_RADIUS_M, Math.max(MIN_RADIUS_M, Number(requestedM) || FALLBACK_COORDS_DEFAULT_M)));

/**
 * Tabela explícita de raios. `ids`: TODOS os identificadores com que o resolvedor pode devolver o destino (relação do limite
 * administrativo e nó do lugar), pois o Nominatim pode devolver qualquer um. `enabled`: só entra em vigor com `true`.
 *
 * PENDENTE (E6.2.4.1): os IDs abaixo vêm do extrato OSM local (relação `boundary=administrative`, nível 8, e nó `place=city`; Wikidata
 * Q202316 e Q132997). Ainda NÃO foi confirmado qual tipo o Nominatim devolve para cada destino. Enquanto isso, `enabled: false`.
 */
export const DESTINATION_RADIUS = Object.freeze([
  Object.freeze({ key: 'foz-do-iguacu', ids: Object.freeze(['relation/297473', 'node/2431191386']), radiusM: 25_000, enabled: false, reason: 'Cataratas do Iguaçu a ~22 km do centro' }),
  Object.freeze({ key: 'florianopolis', ids: Object.freeze(['relation/296561', 'node/90200226']), radiusM: 25_000, enabled: false, reason: 'ilha longa: praias a ~21 km do centro' }),
]);

/** Entrada válida: chave, lista não vazia de IDs OSM válidos, raio inteiro entre 2 km e 25 km e `enabled === true`. */
export function isUsableEntry(e) {
  return Boolean(e) && typeof e === 'object' && e.enabled === true && typeof e.key === 'string' && e.key.length > 0
    && Array.isArray(e.ids) && e.ids.length > 0 && e.ids.every(isOsmId)
    && Number.isInteger(e.radiusM) && e.radiusM >= CONFIGURED_MIN_RADIUS_M && e.radiusM <= CONFIGURED_MAX_RADIUS_M;
}

/**
 * Raio configurado para um identificador OSM JÁ VALIDADO, ou `null` (use o fallback do fluxo). Compara só o identificador
 * exato; `null` também para identificador malformado, tabela inválida ou entrada inválida/desativada.
 */
export function radiusFor(id, table = DESTINATION_RADIUS) {
  if (!isOsmId(id) || !Array.isArray(table)) return null;
  const entry = table.find((e) => isUsableEntry(e) && e.ids.includes(id));
  return entry ? { radiusM: entry.radiusM, key: entry.key, source: 'configured' } : null;
}
