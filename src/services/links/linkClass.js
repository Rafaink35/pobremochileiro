// Classificação determinística de links de saída. Só código: sem rede, sem IA, sem adivinhar.
//
// Classes (docs: roadmap, seção 6.2):
//   search        página de BUSCA no parceiro: leva a pessoa a pesquisar; não prova oferta nem preço confirmado.
//   offer         oferta ESPECÍFICA (página própria da opção). Só esta classe pode dizer "comprar" ou "reservar".
//   informational página que descreve algo; não é oferta.
//   invalid       URL vazia, malformada, não-https, com credenciais, de domínio fora da lista ou de caminho não reconhecido.
//
// A classe sai SOMENTE de (domínio exato + formato do caminho) declarados no registro abaixo. Texto do rótulo e parâmetros
// da URL (marker, currency, query...) nunca afirmam que existe uma oferta. Hoje o registro só conhece a BUSCA do Aviasales,
// então `offer` e `informational` não são produzidos em produção até que um parceiro seja cadastrado com evidência.
export const LINK_CLASS = Object.freeze({ SEARCH: 'search', OFFER: 'offer', INFORMATIONAL: 'informational', INVALID: 'invalid' });

/**
 * Registro de parceiros. `hosts`: domínios EXATOS (minúsculos). `rules`: { class, path } onde `path` é uma RegExp aplicada
 * ao `pathname` inteiro. A primeira regra que casar decide; nenhuma casou = invalid.
 */
export const LINK_REGISTRY = Object.freeze([
  Object.freeze({
    id: 'aviasales',
    name: 'Aviasales',
    hosts: Object.freeze(['aviasales.com', 'www.aviasales.com']),
    // /search/GIG2712LIS1: busca de rota e data. Não identifica um voo nem garante o preço.
    rules: Object.freeze([Object.freeze({ class: LINK_CLASS.SEARCH, path: /^\/search\/[A-Za-z0-9]+$/ })]),
  }),
]);

const INVALID = Object.freeze({ cls: LINK_CLASS.INVALID, href: null, host: null, partner: null });

/** Classifica uma URL. Nunca lança. Preserva a URL original (inclusive marker e demais parâmetros) em `href`. */
export function classifyLink(url, registry = LINK_REGISTRY) {
  if (typeof url !== 'string') return INVALID;
  const raw = url.trim();
  if (!raw || /\s/.test(raw)) return INVALID;
  let u;
  try { u = new URL(raw); } catch { return INVALID; }
  if (u.protocol !== 'https:') return INVALID; // http, javascript:, data: e afins
  if (u.username || u.password) return INVALID; // credenciais embutidas
  if (u.port) return INVALID; // https exige porta padrão
  const host = u.hostname.toLowerCase();
  const partner = registry.find((p) => p.hosts.includes(host));
  if (!partner) return INVALID;
  const rule = partner.rules.find((r) => r.path.test(u.pathname));
  if (!rule) return INVALID;
  return { cls: rule.class, href: raw, host, partner: partner.name };
}

/** Texto do botão por classe; `null` quando não deve haver botão. Só `offer` fala em comprar/reservar. */
export function linkLabel(info) {
  switch (info?.cls) {
    case LINK_CLASS.SEARCH: return `Pesquisar no ${info.partner}`;
    case LINK_CLASS.OFFER: return `Ver oferta e comprar/reservar em ${info.host}`;
    case LINK_CLASS.INFORMATIONAL: return `Ver informações em ${info.host}`;
    default: return null;
  }
}

/** Atalho para as telas: `{ cls, href, label, host, partner }` ou `null` (sem botão). */
export function linkPresentation(url, registry = LINK_REGISTRY) {
  const info = classifyLink(url, registry);
  const label = linkLabel(info);
  return label ? { ...info, label } : null;
}

// ---------------------------------------------------------------------------------------------------------------------
// Classificação DECLARADA pelo adaptador (roadmap 6.2): o adaptador afirma a classe a partir de evidência da fonte (o campo
// `website` do cadastro; uma busca montada por código) e este código só valida a SEGURANÇA da URL. A classe nunca é inferida
// da URL e nunca é "promovida": só `informational` e `search` são aceitas; `offer` declarada é rejeitada (oferta específica
// exige registro com host e caminho, acima).
const DECLARABLE = Object.freeze([LINK_CLASS.INFORMATIONAL, LINK_CLASS.SEARCH]);
const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;

/**
 * `declaredClass`: 'informational' | 'search'. `allowedHosts` (opcional): se dado, o host precisa estar na lista (usado para
 * buscas geradas por código). Página informativa de terceiros: host público com ponto, sem IP literal nem localhost.
 * Nunca lança. Devolve o mesmo formato de `classifyLink` (`href` é a URL original, sem alteração).
 */
export function classifyDeclared(url, declaredClass, { allowedHosts = null, partner = null } = {}) {
  if (!DECLARABLE.includes(declaredClass) || typeof url !== 'string') return INVALID;
  const raw = url.trim();
  if (!raw || /\s/.test(raw)) return INVALID;
  let u;
  try { u = new URL(raw); } catch { return INVALID; }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return INVALID;
  const host = u.hostname.toLowerCase();
  if (allowedHosts && !allowedHosts.includes(host)) return INVALID;
  if (declaredClass === LINK_CLASS.INFORMATIONAL) {
    if (!host.includes('.') || host === 'localhost' || host.endsWith('.localhost') || IPV4.test(host) || host.startsWith('[')) return INVALID;
  }
  return { cls: declaredClass, href: raw, host, partner };
}
