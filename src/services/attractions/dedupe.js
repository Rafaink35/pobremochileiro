// Deduplicação de atrações pelo motor central (`dedupe/engine.js`), com regras próprias: (1) mesmo Wikidata (qualquer categoria);
// (2) mesma categoria + nome normalizado idêntico + até 150 m (regra de nome do motor). Site e telefone NÃO ligam atrações (um site
// pode servir a várias). Nome parecido só vira "possível duplicata" (aparece, nunca some). Os campos exibidos vêm do registro principal;
// as demais ocorrências ficam só em `sources`, cada uma com a sua licença e atribuição (nunca campos misturados entre fontes).
import { cluster, LEGACY_RULE_SET } from '../dedupe/engine.js';

export const ATTRACTION_RULE_SET = Object.freeze({ ...LEGACY_RULE_SET, id: 'attractions-1', siteMeters: -1, phoneMeters: -1 });

const completeness = (r) => ['website', 'openingHours', 'wikidata', 'wikipedia', 'location'].filter((f) => r[f]).length;
const pickPrimary = (members) => [...members].sort((a, b) => completeness(b) - completeness(a) || String(a.id).localeCompare(String(b.id)))[0];

/** Registros → grupos `{ primary, members, reasons, possibleDuplicateIds }`. */
export function groupAttractions(records) {
  const groups = cluster(records, ATTRACTION_RULE_SET);
  // Mesmo Wikidata liga grupos (união transitiva), seja qual for a categoria.
  const parent = groups.map((_, i) => i);
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const byQ = new Map();
  const extra = new Map();
  groups.forEach((g, i) => {
    for (const m of g.members) {
      if (!m.wikidata) continue;
      if (!byQ.has(m.wikidata)) byQ.set(m.wikidata, i);
      else {
        const a = find(byQ.get(m.wikidata));
        const b = find(i);
        if (a !== b) { parent[b] = a; extra.set(a, [...(extra.get(a) ?? []), ...(extra.get(b) ?? []), { rule: 'A-WIKIDATA', text: `mesmo Wikidata (${m.wikidata})` }]); }
      }
    }
  });
  const merged = new Map();
  groups.forEach((g, i) => {
    const root = find(i);
    const cur = merged.get(root) ?? { members: [], reasons: [], possibleDuplicateIds: [] };
    cur.members.push(...g.members);
    cur.reasons.push(...g.reasons, ...(i === root ? extra.get(root) ?? [] : []));
    cur.possibleDuplicateIds.push(...g.possibleDuplicateIds);
    merged.set(root, cur);
  });
  return [...merged.values()].map((g) => {
    const ids = new Set(g.members.map((m) => m.id));
    return { primary: pickPrimary(g.members), members: g.members, reasons: g.reasons, possibleDuplicateIds: [...new Set(g.possibleDuplicateIds)].filter((id) => !ids.has(id)) };
  });
}

/** Grupo → item exibido: campos do principal; `sources` = todas as ocorrências, cada uma com sua licença e atribuição. */
export function toItem(group) {
  const { primary, members } = group;
  const seen = new Set();
  const sources = members.flatMap((m) => m.sources).filter((s) => !seen.has(`${s.provider}:${s.originalId}`) && seen.add(`${s.provider}:${s.originalId}`));
  return { ...primary, sources, memberIds: members.map((m) => m.id), duplicatesGrouped: members.length - 1, groupReasons: group.reasons.map((r) => r.text), possibleDuplicateIds: group.possibleDuplicateIds };
}
