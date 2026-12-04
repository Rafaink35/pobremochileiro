// Normalização explícita de addr:country (E6.2.4.1, B4): tabela fechada, sem truncamento, desconhecido = null.
import { describe, expect, it } from 'vitest';
import { SUPPORTED_COUNTRIES, normalizeCountryTag } from '../countries.js';
import { normalizeElements } from '../model.js';

describe('normalizeCountryTag', () => {
  it('aceita ISO-2 (qualquer caixa, com espaços), ISO-3 e nomes conhecidos dos países suportados', () => {
    for (const [v, want] of [['BR', 'BR'], ['br', 'BR'], [' PY ', 'PY'], ['BRA', 'BR'], ['Brasil', 'BR'], ['Brazil', 'BR'], ['Brésil', 'BR'], ['Paraguay', 'PY'], ['Paraguai', 'PY'], ['PRY', 'PY'],
      ['Argentina', 'AR'], ['ARG', 'AR'], ['Uruguai', 'UY'], ['Bolívia', 'BO'], ['Perú', 'PE'], ['Colômbia', 'CO'], ['Guyane', 'GF'], ['Guiana Francesa', 'GF'], ['Equador', 'EC'], ['Chile', 'CL']]) {
      expect(normalizeCountryTag(v), v).toBe(want);
    }
  });
  it('NÃO corta texto: nomes e códigos que a tabela não conhece ficam desconhecidos', () => {
    for (const v of ['Brunei', 'Brasilien', 'Bravo', 'Paraguayo', 'PA', 'Panama', 'PR', 'Guiana', 'XX', 'US', 'Portugal', 'B', 'BRAS', 'Brazil;Paraguay', 'BR;PY', 'BR, PY', '', '   ', 'null']) {
      expect(normalizeCountryTag(v), JSON.stringify(v)).toBeNull();
    }
  });
  it('valores que não são texto ficam desconhecidos', () => {
    for (const v of [undefined, null, 5, {}, ['BR'], true]) expect(normalizeCountryTag(v)).toBeNull();
  });
  it('a tabela é fechada e só devolve códigos suportados', () => {
    expect(SUPPORTED_COUNTRIES).toContain('BR');
    expect(SUPPORTED_COUNTRIES).toContain('PY');
    expect(Object.isFrozen(SUPPORTED_COUNTRIES)).toBe(true);
    for (const v of ['Brasil', 'Paraguay', 'Argentina', 'BO', 'chl']) expect(SUPPORTED_COUNTRIES).toContain(normalizeCountryTag(v));
  });
});

describe('addr:country no registro de atração', () => {
  const rec = (c) => normalizeElements([{ type: 'node', id: 1, lat: -25.5, lon: -54.5, tags: { tourism: 'museum', name: 'X', ...(c === undefined ? {} : { 'addr:country': c }) } }], { collectedAt: 'x' }).records[0].countryTag;
  it('normaliza valores conhecidos e preserva "desconhecido" sem inventar código', () => {
    expect(rec('PY')).toBe('PY');
    expect(rec('Paraguay')).toBe('PY');
    expect(rec('Brasil')).toBe('BR');
    expect(rec('Brunei')).toBeNull();
    expect(rec('Paraguay;Brasil')).toBeNull();
    expect(rec(undefined)).toBeNull();
  });
});
