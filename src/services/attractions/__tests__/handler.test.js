import { afterEach, describe, expect, it, vi } from 'vitest';
import handler from '../../../../netlify/functions/attractions.mjs';
import { API_ROUTES } from '../../../../server.mjs';

afterEach(() => vi.unstubAllGlobals());
const req = (qs = 'q=Paraty', init = {}) => new Request(`http://localhost/api/attractions?${qs}`, init);

describe('/api/attractions', () => {
  it('está registrada no servidor', () => expect(API_ROUTES['/api/attractions']).toBe('./netlify/functions/attractions.mjs'));
  it('sem configuração responde disabled e não faz chamada externa', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const res = await handler(req('q=Paraty'), { env: {} });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: 'disabled', items: null });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
  it('só aceita GET, exige q ou lat/lon e limita o tamanho da consulta', async () => {
    expect((await handler(req('q=Paraty', { method: 'POST' }), { env: {} })).status).toBe(405);
    expect((await handler(req(''), { env: {} })).status).toBe(400);
    expect((await handler(req(`q=${'x'.repeat(130)}`), { env: {} })).status).toBe(400);
  });
  it('repassa id e bilhete (t) ao serviço e NÃO repassa cc: o país não vem da URL', async () => {
    const seen = [];
    const service = { search: async (a) => { seen.push(a); return { status: 'ok', items: [] }; } };
    await handler(req('lat=-25.5&lon=-54.5&name=Foz&id=relation/297473&t=v1.abc.def&cc=PY&r=25000'), { service, env: {} });
    expect(seen[0]).toMatchObject({ id: 'relation/297473', ticket: 'v1.abc.def', radiusM: '25000' });
    expect(seen[0]).not.toHaveProperty('countryCode');
    expect(JSON.stringify(seen[0])).not.toContain('PY');
  });
  it('categoria inválida vira 400; erro interno não vaza detalhes', async () => {
    expect((await handler(req('q=Paraty&category=historic'), { service: { search: async () => ({ status: 'invalid', message: 'Categoria inválida.', items: null }) }, env: {} })).status).toBe(400);
    const res = await handler(req('q=Paraty'), { service: { search: async () => { throw new Error('segredo interno'); } }, env: {} });
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain('segredo');
  });
});
