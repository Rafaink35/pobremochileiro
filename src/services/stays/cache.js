// Cache em memória com validade (24 h por padrão) e "sobra" para uso em caso de falha da fonte, e interruptor por fonte.
// Relógio injetável para testar sem esperar.
export function createStaleCache({ ttlMs = 24 * 3600_000, staleMs = 7 * 24 * 3600_000, max = 500, now = () => Date.now() } = {}) {
  const map = new Map();
  return {
    /** { value, at, fresh } enquanto estiver dentro de ttl + staleMs; depois some. */
    get(key) {
      const hit = map.get(key);
      if (!hit) return undefined;
      const age = now() - hit.at;
      if (age > ttlMs + staleMs) {
        map.delete(key);
        return undefined;
      }
      return { value: hit.value, at: hit.at, fresh: age <= ttlMs };
    },
    set(key, value) {
      if (map.size >= max) map.delete(map.keys().next().value);
      map.set(key, { value, at: now() });
    },
    size: () => map.size,
  };
}

/**
 * Disjuntor por fonte, com MEIA-ABERTURA e recuperação controlada.
 *  - `threshold` falhas seguidas da FONTE abrem o disjuntor por `cooldownMs`.
 *  - Passado o resfriamento, UMA consulta de prova passa (meia-aberta); as demais continuam barradas enquanto ela não termina.
 *    Sucesso fecha; falha reabre com o resfriamento DOBRADO (até `maxCooldownMs`). `Retry-After` da fonte é piso do resfriamento.
 *  - Erro do usuário, cancelamento e rejeição local (fila cheia, orçamento) NÃO são falha da fonte: quem chama usa `cancelProbe`
 *    em vez de `failure` (ver `isSourceFailure` em net/governor.js).
 *  - Uma prova que nunca termina libera a vaga sozinha depois de `probeTimeoutMs`.
 */
export function createBreaker({ threshold = 3, cooldownMs = 10 * 60_000, maxCooldownMs = 30 * 60_000, probeTimeoutMs = 120_000, now = () => Date.now() } = {}) {
  const state = new Map();
  const get = (id) => state.get(id) ?? { failures: 0, openUntil: 0, cooldown: cooldownMs, probing: false, probeAt: 0 };
  return {
    isOpen(id) {
      const s = state.get(id);
      if (!s?.openUntil) return false;
      const t = now();
      if (t < s.openUntil) return true;
      if (s.probing && t - s.probeAt < probeTimeoutMs) return true; // a prova já está em andamento
      state.set(id, { ...s, probing: true, probeAt: t });
      return false; // este chamador é a prova
    },
    success(id) {
      state.set(id, { failures: 0, openUntil: 0, cooldown: cooldownMs, probing: false, probeAt: 0 });
    },
    failure(id, { retryAfterMs = null } = {}) {
      const s = get(id);
      const t = now();
      if (s.openUntil && s.probing) { // a prova falhou: reabre com o dobro do tempo
        const cooldown = Math.min(maxCooldownMs, s.cooldown * 2);
        state.set(id, { failures: s.failures + 1, openUntil: t + Math.max(cooldown, retryAfterMs ?? 0), cooldown, probing: false, probeAt: 0 });
        return;
      }
      const failures = s.failures + 1;
      const opens = failures >= threshold;
      state.set(id, { failures, openUntil: opens ? t + Math.max(cooldownMs, retryAfterMs ?? 0) : 0, cooldown: cooldownMs, probing: false, probeAt: 0 });
    },
    /** A consulta de prova não chegou a rodar (cancelada, recusada localmente): devolve a vaga sem contar falha. */
    cancelProbe(id) {
      const s = state.get(id);
      if (s?.probing) state.set(id, { ...s, probing: false, probeAt: 0 });
    },
    /** Milissegundos até o fim do resfriamento (0 se fechado ou meia-aberto). */
    remainingMs(id) {
      const s = state.get(id);
      return s?.openUntil ? Math.max(0, s.openUntil - now()) : 0;
    },
    snapshot(id) {
      const s = state.get(id);
      return !s?.openUntil ? 'closed' : now() < s.openUntil ? 'open' : 'half-open';
    },
  };
}
