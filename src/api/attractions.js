// Cliente da busca de atrações: chama /api/attractions (servidor). Nunca lança. Falha de rede, resposta que não é JSON ou erro de
// servidor viram `unavailable` (nunca "sem resultado"); `disabled` vem do servidor quando a consulta não está ativada.
export async function fetchAttractions(params, { fetchImpl = (...a) => fetch(...a), signal } = {}) {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
  const unavailable = (message) => ({ status: 'unavailable', message, items: null });
  try {
    const res = await fetchImpl(`/api/attractions?${qs}`, { signal, headers: { accept: 'application/json' } });
    if (!/json/i.test(res.headers?.get?.('content-type') ?? '')) return unavailable('O servidor de atrações não está disponível neste ambiente.');
    const body = await res.json().catch(() => null);
    if (res.status === 429) return unavailable('Muitas consultas seguidas. Espere um minuto e tente de novo.');
    if (res.status >= 500 || !body || typeof body !== 'object' || Array.isArray(body)) return unavailable('A busca de atrações falhou agora. Tente de novo em instantes.');
    return body;
  } catch (err) {
    return err?.name === 'AbortError' ? { status: 'aborted', items: null } : unavailable('Sem conexão com o servidor de atrações.');
  }
}
