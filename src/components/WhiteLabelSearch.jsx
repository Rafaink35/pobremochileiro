import { useEffect, useRef, useState } from 'react';
import { Plane } from 'lucide-react';

// White Label Web (Travelpayouts), tipo Widget. O wl_id é público: identifica o widget do
// projeto pobremochileiro.com.br e só funciona nesse domínio. Não há token nem segredo aqui.
export const WL_SCRIPT_SRC = 'https://tpwgt.com/wl_web/main.js?wl_id=23972';
export const WL_LOAD_TIMEOUT_MS = 15_000;
const POLL_MS = 300;

/**
 * O script do parceiro monta o formulário UMA ÚNICA VEZ por página: se os contêineres forem destruídos e recriados
 * (trocar de aba do Planejador e voltar), ele não monta de novo e a busca some. Por isso os contêineres
 * (#tpwl-search e #tpwl-tickets) são criados uma só vez, ficam num "estacionamento" oculto quando a tela não está
 * aberta e são apenas MOVIDOS para a tela quando ela volta. O script é injetado uma só vez.
 * Estado: 'idle' | 'loading' | 'ready' | 'error'. `ready` só quando o formulário realmente apareceu: se o script
 * não carregar (rede, bloqueio) ou carregar sem desenhar o formulário (domínio não autorizado, serviço fora),
 * o estado é 'error', nunca um sucesso simulado.
 */
export function createWhiteLabelHost(doc, { src = WL_SCRIPT_SRC, timeoutMs = WL_LOAD_TIMEOUT_MS, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  let wrap = null; let search = null; let parking = null; let script = null;
  let state = 'idle'; let startedAt = 0; let timer = null;
  const listeners = new Set();
  const set = (next) => { if (state !== next) { state = next; listeners.forEach((fn) => fn(state)); } };
  const elements = () => {
    if (wrap) return;
    wrap = doc.createElement('div');
    search = doc.createElement('div'); search.id = 'tpwl-search';
    const tickets = doc.createElement('div'); tickets.id = 'tpwl-tickets';
    wrap.appendChild(search); wrap.appendChild(tickets);
    parking = doc.createElement('div'); parking.id = 'tpwl-parking'; parking.hidden = true;
    doc.body.appendChild(parking); parking.appendChild(wrap);
  };
  const rendered = () => Boolean(search && search.shadowRoot && search.shadowRoot.querySelector('input'));
  let failed = false; // o script nem carregou (rede/bloqueio): não há o que esperar
  const poll = () => {
    timer = null;
    if (failed) return;
    if (rendered()) { set('ready'); return; }
    if (state !== 'error' && Date.now() - startedAt >= timeoutMs) set('error'); // estourou o prazo sem formulário
    timer = setTimer(poll, state === 'error' ? 2_000 : POLL_MS); // depois do erro continua olhando devagar: se o formulário aparecer tarde, volta a 'ready'
  };
  return {
    get state() { return state; },
    subscribe(fn) { listeners.add(fn); fn(state); return () => listeners.delete(fn); },
    /** Coloca os contêineres dentro de `placeholder` (a tela aberta). */
    attach(placeholder) { elements(); placeholder.appendChild(wrap); },
    /** Tira os contêineres da tela sem destruí-los (o widget continua vivo, fora da vista). */
    detach() { if (wrap && parking) parking.appendChild(wrap); },
    /** Injeta o script do parceiro uma única vez e passa a observar se o formulário apareceu. */
    start() {
      elements();
      if (script) { if (state === 'idle') set('loading'); return; }
      script = doc.createElement('script');
      script.type = 'module'; script.async = true; script.src = src;
      script.onerror = () => { failed = true; if (timer) clearTimer(timer); timer = null; set('error'); };
      startedAt = Date.now(); set('loading');
      doc.head.appendChild(script);
      timer = setTimer(poll, POLL_MS);
    },
  };
}

let defaultHost = null;
/** Instância única da página (criada só no navegador, na primeira vez que a busca é aberta). */
export const getWhiteLabelHost = () => (defaultHost ??= createWhiteLabelHost(document));

export function WhiteLabelSearch({ host }) {
  const placeholder = useRef(null);
  const [state, setState] = useState(host?.state === 'idle' ? 'loading' : (host?.state ?? 'loading'));
  useEffect(() => {
    const h = host ?? getWhiteLabelHost();
    const off = h.subscribe(setState);
    h.attach(placeholder.current);
    h.start();
    return () => { off(); h.detach(); };
  }, [host]);

  return (
    <section className="wl-search">
      <h3>
        <Plane size={18} aria-hidden="true" /> Buscar passagens
      </h3>
      <div ref={placeholder} />
      {state === 'loading' && <p className="flights-note" role="status">Carregando a busca do parceiro…</p>}
      {state === 'error' && (
        <p className="flights-note" role="alert">
          A busca de passagens do parceiro não carregou (rede bloqueada, serviço fora do ar ou domínio não autorizado). Nada foi pesquisado.
          A pesquisa de voos do próprio app, logo abaixo, continua disponível.
        </p>
      )}
      <p className="flights-note">
        Esta busca abre os resultados no site do parceiro (Travelpayouts/Aviasales): os valores são de pesquisa, em reais e de cache, e
        não uma cotação confirmada pelo Pobre Mochileiro. A compra termina no site do parceiro, onde a moeda pode aparecer
        diferente: confirme lá antes de pagar.
      </p>
    </section>
  );
}
