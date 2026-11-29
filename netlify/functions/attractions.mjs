// Atrações por destino (OpenStreetMap). GET /api/attractions?q=Paraty&category=museum,park[&limit=60]
//   ou, depois de escolher entre candidatos: ?lat=..&lon=..&name=..&label=..&r=5000&id=relation/123&t=<bilhete>&sf=<escopo da 1ª página>&category=...
// `id` e `t` (bilhete assinado pelo servidor) é que validam país e identificador; um `cc` na URL é ignorado.
// DESATIVADA por padrão: sem ATTRACTIONS_OVERPASS_URL responde { status: 'disabled' } e não faz nenhuma chamada externa.
import { createDefaultAttractionService } from '../../src/services/attractions/index.js';

const json = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', ...headers } });

let shared;
const hits = new Map(); // limite por IP: 20 consultas por minuto
const WINDOW_MS = 60_000;
const LIMIT = 20;
function rateLimited(request, now) {
  const ip = (request.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || 'anon';
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= LIMIT) { hits.set(ip, recent); return true; }
  recent.push(now);
  hits.set(ip, recent);
  if (hits.size > 5000) hits.delete(hits.keys().next().value);
  return false;
}

export default async function handler(request, { env = process.env, service, now = () => Date.now() } = {}) {
  if (request.method !== 'GET') return json(405, { error: 'use GET' });
  if (rateLimited(request, now())) return json(429, { error: 'muitas consultas: espere um minuto' }, { 'retry-after': '60' });
  const p = new URL(request.url).searchParams;
  const q = p.get('q');
  if ((q ?? '').length > 120) return json(400, { error: 'consulta longa demais' });
  if (!q && !(p.get('lat') && p.get('lon'))) return json(400, { error: 'informe q (destino) ou lat e lon' });
  const svc = service ?? (shared ??= createDefaultAttractionService(env));
  try {
    const result = await svc.search({ query: q, lat: p.get('lat'), lon: p.get('lon'), name: p.get('name'), label: p.get('label'), id: p.get('id'), ticket: p.get('t'), scopeFingerprint: (p.get('sf') ?? '').slice(0, 80), regionCode: p.get('rc'), radiusM: p.get('r'), categories: p.get('category'), limit: p.get('limit') });
    return json(result.status === 'invalid' ? 400 : 200, result, result.status === 'ok' ? { 'cache-control': 'public, max-age=300' } : {});
  } catch {
    return json(500, { error: 'erro interno na pesquisa de atrações' });
  }
}
