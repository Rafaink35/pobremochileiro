// Disjuntor (E6.2.4.1, B5): falha de área (consulta com filtro de país) não bloqueia consultas OSM sem filtro, e vice-versa.
import { describe, expect, it } from 'vitest';
import { createAttractionSearch } from '../search.js';
import { normalizeElements } from '../model.js';
import { ALL } from './fixtures.js';

const SECRET = 'segredo-de-teste-apenas-para-unidade-0123456789'; // fictício
const NOW = () => new Date('2026-11-29T12:00:00Z');
const DEST = { id: 'relation/297473', name: 'Foz', label: 'Foz', lat: -25.5477934, lon: -54.5881966, radiusM: 5000, countryCode: 'BR' };
const ok = (countryCode) => ({ ...normalizeElements(ALL, { collectedAt: NOW().toISOString() }), collectedAt: NOW().toISOString(), ...(countryCode && { countryConfirmed: true }) });

/** `fail(countryCode)` decide se aquela consulta falha. */
function setup(fail) {
  const calls = [];
  const source = {
    describe: () => ({ id: 'osm', name: 'OpenStreetMap (Overpass)', license: 'ODbL 1.0', attribution: '© OpenStreetMap contributors' }),
    search: async (a) => {
      calls.push(a.countryCode ? 'filtrada' : 'sem filtro');
      const err = fail(a.countryCode);
      if (err) throw err;
      return ok(a.countryCode);
    },
  };
  const svc = createAttractionSearch({ source, now: NOW, ticketSecret: SECRET, countryFilterActive: true, resolver: { resolve: async () => ({ status: 'ok', candidates: [], destination: { ...DEST } }) } });
  // por nome (com segredo) = país validado = consulta FILTRADA; por coordenadas sem bilhete = consulta SEM filtro. Categorias distintas evitam o cache.
  const cats = ['museum', 'viewpoint', 'attraction', 'park', 'beach'];
  let i = 0;
  return {
    calls,
    filtered: () => svc.search({ query: 'Foz', categories: [cats[(i += 1) % 5]] }),
    unfiltered: () => svc.search({ lat: String(DEST.lat), lon: String(DEST.lon), categories: [cats[(i += 1) % 5]] }),
  };
}
const areaFailure = () => Object.assign(new Error('área'), { code: 'country_area_unavailable' });

describe('falha de área não bloqueia a consulta sem filtro', () => {
  it('3 falhas de área abrem só o disjuntor da consulta filtrada; a sem filtro continua funcionando', async () => {
    const s = setup((cc) => (cc ? areaFailure() : null));
    for (let n = 0; n < 3; n += 1) expect((await s.filtered()).status).toBe('unavailable');
    expect(s.calls).toEqual(['filtrada', 'filtrada', 'filtrada']);
    const paused = await s.filtered(); // disjuntor da consulta filtrada aberto: não chama a fonte
    expect(paused.status).toBe('unavailable');
    expect(paused.source.error).toBe('fonte em pausa após falhas seguidas');
    expect(s.calls).toHaveLength(3);
    const open = await s.unfiltered(); // a sem filtro NÃO foi bloqueada
    expect(open.status).toBe('ok');
    expect(open.items.length).toBeGreaterThan(0);
    expect(s.calls.at(-1)).toBe('sem filtro');
  });
  it('a falha de área nunca vira "nenhuma atração" nem resultado sem filtro', async () => {
    const s = setup((cc) => (cc ? areaFailure() : null));
    const r = await s.filtered();
    expect(r.status).toBe('unavailable');
    expect(r.items).toBeNull();
    expect(r.scope.countryFilter).toBe('none');
    expect(s.calls).toEqual(['filtrada']); // nenhuma segunda consulta sem filtro
  });
});

describe('falha da consulta sem filtro não bloqueia a filtrada', () => {
  it('3 falhas sem filtro abrem só o disjuntor sem filtro; a filtrada continua sendo tentada', async () => {
    const s = setup((cc) => (cc ? null : Object.assign(new Error('503'), { status: 503 })));
    for (let n = 0; n < 3; n += 1) expect((await s.unfiltered()).status).toBe('unavailable');
    const paused = await s.unfiltered();
    expect(paused.source.error).toBe('fonte em pausa após falhas seguidas');
    expect(s.calls).toHaveLength(3);
    const filtered = await s.filtered();
    expect(filtered.status).toBe('ok');
    expect(filtered.scope.countryFilter).toBe('applied');
    expect(s.calls.at(-1)).toBe('filtrada');
  });
});

describe('sucesso reabre só o disjuntor do seu tipo', () => {
  it('uma consulta filtrada bem-sucedida zera as falhas da filtrada, sem mexer na sem filtro', async () => {
    let areaDown = true;
    const s = setup((cc) => (cc && areaDown ? areaFailure() : cc ? null : Object.assign(new Error('503'), { status: 503 })));
    expect((await s.filtered()).status).toBe('unavailable');
    expect((await s.filtered()).status).toBe('unavailable');
    areaDown = false;
    expect((await s.filtered()).status).toBe('ok');
    for (let n = 0; n < 3; n += 1) await s.unfiltered();
    expect((await s.unfiltered()).source.error).toBe('fonte em pausa após falhas seguidas');
    expect((await s.filtered()).status).toBe('ok'); // continua livre
  });
});
