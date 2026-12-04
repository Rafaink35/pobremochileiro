// Contato do projeto, enviado no User-Agent das consultas a serviços públicos (Overpass, Nominatim, Wikivoyage).
// Obrigatório: sem contato válido o governador recusa a consulta (nada sai para a rede). Valida para impedir injeção de cabeçalho.
const EMAIL = /^[^\s@<>"'()\\,;:]{1,64}@[A-Za-z0-9.-]{1,120}\.[A-Za-z]{2,24}$/;
const URL_HTTP = /^https?:\/\/[^\s<>"'\\]{4,180}$/i;

/** E-mail ou URL http(s) de contato, sem espaços nem caracteres de controle; devolve o texto limpo ou `null`. */
export function validateContact(value) {
  if (typeof value !== 'string') return null;
  const v = value.trim();
  if (!v || v.length > 200 || /[\u0000-\u001f\u007f]/.test(v)) return null;
  return EMAIL.test(v) || URL_HTTP.test(v) ? v : null;
}

export const userAgentFor = (contact, version = '0.3') => `PobreMochileiro/${version} (${contact})`;
