// Normalização EXPLÍCITA de `addr:country` (E6.2.4.1). Nunca por truncamento: só valores conhecidos de uma tabela fechada
// (América do Sul, região em que o projeto precisa distinguir fronteiras). Valor fora da tabela, ambíguo ou com várias entradas
// (ex.: "BR;PY") fica DESCONHECIDO (null): nenhum código é inventado. Para suportar outro país, acrescente a linha na tabela.
const COUNTRY_NAMES = Object.freeze({
  BR: ['br', 'bra', 'brasil', 'brazil', 'bresil'],
  AR: ['ar', 'arg', 'argentina'],
  PY: ['py', 'pry', 'paraguay', 'paraguai'],
  UY: ['uy', 'ury', 'uruguay', 'uruguai'],
  BO: ['bo', 'bol', 'bolivia'],
  PE: ['pe', 'per', 'peru'],
  CO: ['co', 'col', 'colombia'],
  VE: ['ve', 'ven', 'venezuela'],
  GY: ['gy', 'guy', 'guyana'],
  SR: ['sr', 'sur', 'suriname'],
  GF: ['gf', 'guf', 'french guiana', 'guyane', 'guiana francesa'],
  CL: ['cl', 'chl', 'chile'],
  EC: ['ec', 'ecu', 'ecuador', 'equador'],
});

export const SUPPORTED_COUNTRIES = Object.freeze(Object.keys(COUNTRY_NAMES));

const key = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const LOOKUP = new Map(Object.entries(COUNTRY_NAMES).flatMap(([code, names]) => names.map((n) => [n, code])));

/** `addr:country` → código ISO-2 de um país SUPORTADO, ou `null` (desconhecido). Não corta texto nem adivinha. */
export function normalizeCountryTag(value) {
  if (typeof value !== 'string') return null;
  return LOOKUP.get(key(value)) ?? null;
}
