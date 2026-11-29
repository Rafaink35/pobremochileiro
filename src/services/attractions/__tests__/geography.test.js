// Geografia (E6.2.4.1, etapa 1): fallbacks idênticos aos anteriores, tabela explícita por identificador OSM, entradas inválidas ignoradas.
import { describe, expect, it } from 'vitest';
import { CONFIGURED_MAX_RADIUS_M, CONFIGURED_MIN_RADIUS_M, DESTINATION_RADIUS, FALLBACK_MAX_RADIUS_M, fallbackRadiusByCoords, fallbackRadiusByName, isOsmId, isUsableEntry, radiusFor } from '../geography.js';

const ok = (over = {}) => ({ key: 'x', ids: ['relation/1', 'node/2'], radiusM: 25000, enabled: true, ...over });

describe('fallbacks atuais preservados', () => {
  it('por nome: o raio do resolvedor limitado a 15 km', () => {
    expect(FALLBACK_MAX_RADIUS_M).toBe(15000);
    expect(fallbackRadiusByName(25000)).toBe(15000);
    expect(fallbackRadiusByName(15000)).toBe(15000);
    expect(fallbackRadiusByName(8000)).toBe(8000);
    expect(fallbackRadiusByName(2000)).toBe(2000);
  });
  it('por coordenadas: padrão de 5 km, mínimo de 2 km, teto de 15 km, arredondado', () => {
    expect(fallbackRadiusByCoords(undefined)).toBe(5000);
    expect(fallbackRadiusByCoords('')).toBe(5000);
    expect(fallbackRadiusByCoords('abc')).toBe(5000);
    expect(fallbackRadiusByCoords(null)).toBe(5000);
    expect(fallbackRadiusByCoords('90000')).toBe(15000);
    expect(fallbackRadiusByCoords(1000)).toBe(2000);
    expect(fallbackRadiusByCoords('7500.4')).toBe(7500);
    expect(fallbackRadiusByCoords(25000)).toBe(15000);
  });
});

describe('tabela explícita por identificador OSM', () => {
  it('destino fora da tabela: sem raio configurado (o fluxo usa o fallback)', () => {
    expect(radiusFor('relation/999999', [ok()])).toBeNull();
    expect(radiusFor('relation/999999')).toBeNull();
  });
  it('aceita o identificador de relação E o de nó do mesmo destino', () => {
    expect(radiusFor('relation/1', [ok()])).toEqual({ radiusM: 25000, key: 'x', source: 'configured' });
    expect(radiusFor('node/2', [ok()])).toEqual({ radiusM: 25000, key: 'x', source: 'configured' });
    expect(radiusFor('way/1', [ok()])).toBeNull(); // mesmo número, outro tipo: não casa
  });
  it('só casa pelo identificador exato (nunca por nome)', () => {
    expect(radiusFor('Foz do Iguaçu', [ok()])).toBeNull();
    expect(radiusFor('relation/1 ', [ok()])).toBeNull();
    expect(radiusFor(undefined, [ok()])).toBeNull();
    expect(radiusFor(null, [ok()])).toBeNull();
    expect(radiusFor(1, [ok()])).toBeNull();
  });
  it('valores configurados respeitam o intervalo de 2 a 25 km', () => {
    expect(CONFIGURED_MIN_RADIUS_M).toBe(2000);
    expect(CONFIGURED_MAX_RADIUS_M).toBe(25000);
    expect(radiusFor('relation/1', [ok({ radiusM: 2000 })]).radiusM).toBe(2000);
    expect(radiusFor('relation/1', [ok({ radiusM: 18000 })]).radiusM).toBe(18000);
  });
});

describe('configuração inválida cai no fallback (nunca busca ilimitada)', () => {
  const bad = [
    ['raio acima de 25 km', ok({ radiusM: 25001 })],
    ['raio sem limite', ok({ radiusM: Infinity })],
    ['raio abaixo de 2 km', ok({ radiusM: 1999 })],
    ['raio não inteiro', ok({ radiusM: 15000.5 })],
    ['raio em texto', ok({ radiusM: '25000' })],
    ['raio ausente', ok({ radiusM: undefined })],
    ['raio NaN', ok({ radiusM: NaN })],
    ['raio negativo', ok({ radiusM: -5 })],
    ['sem ids', ok({ ids: [] })],
    ['ids ausentes', ok({ ids: undefined })],
    ['id malformado', ok({ ids: ['Foz'] })],
    ['id com tipo desconhecido', ok({ ids: ['area/1'] })],
    ['id zero', ok({ ids: ['relation/0'] })],
    ['desativada', ok({ enabled: false })],
    ['sem enabled', ok({ enabled: undefined })],
    ['sem chave', ok({ key: '' })],
  ];
  for (const [nome, entry] of bad) {
    it(`entrada inválida (${nome}) é ignorada`, () => {
      expect(isUsableEntry(entry)).toBe(false);
      expect(radiusFor('relation/1', [entry])).toBeNull();
    });
  }
  it('tabela que não é lista, ou com itens nulos, não quebra', () => {
    expect(radiusFor('relation/1', null)).toBeNull();
    expect(radiusFor('relation/1', {})).toBeNull();
    expect(radiusFor('relation/1', [null, undefined, 3, ok()])).toMatchObject({ radiusM: 25000 });
  });
  it('uma entrada inválida não impede outra válida', () => {
    expect(radiusFor('node/2', [ok({ radiusM: 99999 }), ok({ key: 'y' })])).toMatchObject({ key: 'y' });
  });
});

describe('tabela entregue (pendente de confirmação do tipo de ID do Nominatim)', () => {
  it('traz Foz do Iguaçu e Florianópolis com relação E nó, mas DESATIVADOS', () => {
    const byKey = Object.fromEntries(DESTINATION_RADIUS.map((e) => [e.key, e]));
    expect(byKey['foz-do-iguacu'].ids).toEqual(['relation/297473', 'node/2431191386']);
    expect(byKey['florianopolis'].ids).toEqual(['relation/296561', 'node/90200226']);
    for (const e of DESTINATION_RADIUS) { expect(e.ids.every(isOsmId)).toBe(true); expect(e.radiusM).toBe(25000); expect(e.enabled).toBe(false); }
  });
  it('com a tabela entregue nenhum raio de 25 km está em vigor', () => {
    for (const id of ['relation/297473', 'node/2431191386', 'relation/296561', 'node/90200226']) expect(radiusFor(id)).toBeNull();
  });
  it('a tabela é imutável', () => {
    expect(Object.isFrozen(DESTINATION_RADIUS)).toBe(true);
    expect(Object.isFrozen(DESTINATION_RADIUS[0])).toBe(true);
    expect(Object.isFrozen(DESTINATION_RADIUS[0].ids)).toBe(true);
  });
  it('isOsmId aceita só tipo/número', () => {
    expect(isOsmId('relation/297473')).toBe(true);
    expect(isOsmId('node/0')).toBe(false);
    expect(isOsmId('relation/12a')).toBe(false);
    expect(isOsmId('relation/1\n')).toBe(false);
    expect(isOsmId('')).toBe(false);
  });
});
