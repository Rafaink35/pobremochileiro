// Integração do serviço padrão (E6.2.4.1, B6): ATTRACTIONS_TICKET_SECRET é lida do ambiente, emite bilhetes só com segredo válido.
// Só segredos FICTÍCIOS; geocodificador e Overpass são fetch simulado (nenhuma chamada externa).
import { describe, expect, it } from 'vitest';
import { createDefaultAttractionService } from '../index.js';
import { verifyTicket } from '../destinationTicket.js';
import { ALL } from './fixtures.js';

const SECRET = 'segredo-ficticio-do-servico-padrao-0123456789'; // 44 caracteres
const OTHER = 'outro-segredo-ficticio-do-servico-0123456789xyz';
const NOW = new Date('2026-11-29T12:00:00Z');
const BASE_ENV = { ATTRACTIONS_OVERPASS_URL: 'https://overpass.example.test/api/interpreter', GEOCODER_URL: 'https://geocoder.example.test/search' };
const NOMINATIM = [{ osm_type: 'relation', osm_id: 297473, lat: '-25.5477934', lon: '-54.5881966', name: 'Foz do Iguaçu', display_name: 'Foz do Iguaçu, Paraná, Brasil', addresstype: 'city', type: 'administrative',
  boundingbox: ['-25.70', '-25.40', '-54.70', '-54.40'], importance: 0.7, place_rank: 16, address: { country: 'Brasil', country_code: 'br', state: 'Paraná', 'ISO3166-2-lvl4': 'BR-PR' }, namedetails: { name: 'Foz do Iguaçu' } }];

function service(env) {
  const urls = [];
  const res = (body) => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => body });
  const fetchImpl = async (url) => { urls.push(String(url)); return String(url).startsWith('https://geocoder.example.test/') ? res(NOMINATIM) : res({ elements: ALL }); };
  const svc = createDefaultAttractionService({ ...BASE_ENV, ...env }, { fetchImpl, limiter: { run: (fn) => fn() }, sleep: async () => {}, now: () => NOW });
  return { svc, urls };
}

describe('ATTRACTIONS_TICKET_SECRET no serviço padrão', () => {
  it('lê a variável e emite um bilhete verificável com o MESMO segredo (e só com ele)', async () => {
    const { svc, urls } = service({ ATTRACTIONS_TICKET_SECRET: SECRET });
    const r = await svc.search({ query: 'Foz do Iguaçu' });
    expect(r.status).toBe('ok');
    expect(r.destination.ticket).toMatch(/^v1\./);
    const v = verifyTicket(r.destination.ticket, SECRET, { now: NOW.getTime(), expected: { id: 'relation/297473', lat: -25.5477934, lon: -54.5881966 } });
    expect(v).toMatchObject({ ok: true, claims: { id: 'relation/297473', countryCode: 'BR' } });
    expect(verifyTicket(r.destination.ticket, OTHER, { now: NOW.getTime() })).toEqual({ ok: false, reason: 'signature' });
    expect(JSON.stringify(r)).not.toContain(SECRET);
    expect(urls.every((u) => /^https:\/\/(geocoder|overpass)\.example\.test\//.test(u))).toBe(true); // nada fora dos endpoints de teste
    expect(r.scope).toMatchObject({ countryFilter: 'none', countryReason: 'filtro_nao_ativado', countryCode: 'BR', radiusSource: 'fallback' }); // filtro continua desligado
  });
  it('uma variável diferente produz bilhete de outro segredo (prova a leitura do ambiente)', async () => {
    const a = (await service({ ATTRACTIONS_TICKET_SECRET: SECRET }).svc.search({ query: 'Foz do Iguaçu' })).destination.ticket;
    const b = (await service({ ATTRACTIONS_TICKET_SECRET: OTHER }).svc.search({ query: 'Foz do Iguaçu' })).destination.ticket;
    expect(a).not.toBe(b);
    expect(verifyTicket(b, OTHER, { now: NOW.getTime() }).ok).toBe(true);
    expect(verifyTicket(b, SECRET, { now: NOW.getTime() }).ok).toBe(false);
  });
  it('sem segredo, vazio, só espaços ou curto (31 caracteres): nenhum bilhete e escopo seguro', async () => {
    for (const secret of [undefined, '', '   ', 'curto', 'x'.repeat(31)]) {
      const { svc } = service(secret === undefined ? {} : { ATTRACTIONS_TICKET_SECRET: secret });
      const r = await svc.search({ query: 'Foz do Iguaçu' });
      expect(r.status, String(secret)).toBe('ok');
      expect(r.destination.ticket, String(secret)).toBeUndefined();
      expect(r.scope, String(secret)).toMatchObject({ countryFilter: 'none', countryCode: null, countryReason: 'sem_segredo', radiusSource: 'fallback' });
    }
  });
  it('segredo com exatamente 32 caracteres é aceito', async () => {
    const r = await service({ ATTRACTIONS_TICKET_SECRET: 'k'.repeat(32) }).svc.search({ query: 'Foz do Iguaçu' });
    expect(r.destination.ticket).toMatch(/^v1\./);
  });
  it('serviço desativado (sem ATTRACTIONS_OVERPASS_URL) não emite nada nem consulta', async () => {
    const urls = [];
    const svc = createDefaultAttractionService({ ATTRACTIONS_TICKET_SECRET: SECRET }, { fetchImpl: async (u) => { urls.push(u); return {}; } });
    const r = await svc.search({ query: 'Foz do Iguaçu' });
    expect(r.status).toBe('disabled');
    expect(urls).toHaveLength(0);
  });
});
