// Governadores padrão do servidor: UM por (tipo, host), compartilhados por Stay Finder, atrações e chat.
// Os valores padrão são do PROJETO (conservadores), NÃO a política dos serviços: confirmar a política vigente de cada serviço público
// antes de ampliar o beta (ver docs/stay-finder.md). Tudo configurável por variável de ambiente (inteiros; inválido volta ao padrão).
//   OVERPASS_DAILY_BUDGET   (padrão 50)   consultas por dia (UTC) ao Overpass. Cada consulta lógica conta 1, mesmo com nova tentativa.
//   GEOCODER_DAILY_BUDGET   (padrão 300)  consultas por dia ao Nominatim (o intervalo mínimo de 1,1 s continua valendo).
//   WIKIVOYAGE_DAILY_BUDGET (padrão 300)  consultas por dia ao Wikivoyage.
//   0 = nenhuma consulta (desliga a fonte). OVERPASS_CONTACT (GEOCODER_CONTACT para o geocodificador) é OBRIGATÓRIO.
import { createHostGovernor } from './governor.js';
import { validateContact } from './contact.js';

export const GOVERNOR_DEFAULTS = Object.freeze({
  overpass: Object.freeze({ intervalMs: 5000, maxQueue: 3, perClient: 1, dailyBudget: 50, queueWaitMs: 20_000, budgetVar: 'OVERPASS_DAILY_BUDGET' }),
  geocoder: Object.freeze({ intervalMs: 1100, maxQueue: 3, perClient: 1, dailyBudget: 300, queueWaitMs: 10_000, budgetVar: 'GEOCODER_DAILY_BUDGET' }),
  wikivoyage: Object.freeze({ intervalMs: 1000, maxQueue: 3, perClient: 1, dailyBudget: 300, queueWaitMs: 10_000, budgetVar: 'WIKIVOYAGE_DAILY_BUDGET' }),
});

const registry = new Map();

/** Inteiro entre 0 e 1.000.000; qualquer outra coisa (vazio, texto, negativo, decimal) volta ao padrão. */
export function parseBudget(raw, fallback) {
  const t = String(raw ?? '').trim();
  return /^\d{1,7}$/.test(t) && Number(t) <= 1_000_000 ? Number(t) : fallback;
}

const hostOf = (url) => {
  try { return new URL(String(url)).host.toLowerCase(); } catch { return String(url ?? 'desconhecido').slice(0, 80); }
};

/** Governador compartilhado para (kind, host da URL). `deps` só para testes (relógio, timers, registro próprio). */
export function governorFor(kind, url, env = process.env, deps = {}) {
  const cfg = GOVERNOR_DEFAULTS[kind];
  if (!cfg) throw new Error(`tipo de governador desconhecido: ${kind}`);
  const reg = deps.registry ?? registry;
  const key = `${kind}|${hostOf(url)}`;
  let g = reg.get(key);
  if (!g) {
    const contact = validateContact(kind === 'geocoder' ? env.GEOCODER_CONTACT || env.OVERPASS_CONTACT : env.OVERPASS_CONTACT);
    g = createHostGovernor({ host: key, ...cfg, dailyBudget: parseBudget(env[cfg.budgetVar], cfg.dailyBudget), contact, requireContact: true, ...(deps.now && { now: deps.now }), ...(deps.setTimer && { setTimer: deps.setTimer, clearTimer: deps.clearTimer }) });
    reg.set(key, g);
  }
  return g;
}

export const allGovernorStats = () => [...registry.values()].map((g) => g.stats());
export const resetGovernors = () => registry.clear();
