// Busca White Label (Travelpayouts): o widget do parceiro monta o formulário uma única vez por página, então os contêineres
// precisam sobreviver à troca de tela, o script só pode ser injetado uma vez, e uma falha de carga precisa aparecer como
// falha (nunca como sucesso simulado). Estes testes usam um DOM de mentira (sem rede, sem navegador): são testes LOCAIS de lógica;
// a validação com o app e o parceiro de verdade é feita à parte (E2E com navegador).
import { describe, it, expect, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { WhiteLabelSearch, createWhiteLabelHost, WL_SCRIPT_SRC } from '../WhiteLabelSearch.jsx';

function el(tag) {
  const node = { tag, id: '', children: [], parent: null, hidden: false, shadowRoot: null };
  node.appendChild = (c) => { if (c.parent) c.parent.children = c.parent.children.filter((x) => x !== c); c.parent = node; node.children.push(c); return c; };
  return node;
}
function fakeDoc() {
  const created = [];
  const doc = { body: el('body'), head: el('head'), createElement: (t) => { const n = el(t); created.push(n); return n; }, created };
  return doc;
}
const fakeTimers = () => {
  let now = 0; const q = [];
  const realNow = Date.now; Date.now = () => now;
  return {
    setTimer: (fn, ms) => { const t = { fn, at: now + ms }; q.push(t); return t; },
    clearTimer: (t) => { const i = q.indexOf(t); if (i >= 0) q.splice(i, 1); },
    advance(ms) { const end = now + ms; for (;;) { q.sort((a, b) => a.at - b.at); if (!q.length || q[0].at > end) break; const t = q.shift(); now = t.at; t.fn(); } now = end; },
    restore() { Date.now = realNow; },
  };
};
const widgetRenders = (doc) => { const search = doc.created.find((n) => n.id === 'tpwl-search'); search.shadowRoot = { querySelector: (s) => (s === 'input' ? {} : null) }; };

describe('contêineres e script (a busca some se forem recriados)', () => {
  it('cria #tpwl-search e #tpwl-tickets UMA vez e os guarda num estacionamento oculto quando a tela não está aberta', () => {
    const doc = fakeDoc(); const h = createWhiteLabelHost(doc); const tela = el('div');
    h.attach(tela);
    const ids = doc.created.map((n) => n.id).filter(Boolean).sort();
    expect(ids).toEqual(['tpwl-parking', 'tpwl-search', 'tpwl-tickets']);
    const wrap = tela.children[0]; expect(wrap.children.map((c) => c.id)).toEqual(['tpwl-search', 'tpwl-tickets']);
    h.detach(); expect(tela.children).toEqual([]); // saiu da tela...
    const parking = doc.created.find((n) => n.id === 'tpwl-parking'); expect(parking.hidden).toBe(true); expect(parking.children[0]).toBe(wrap); // ...mas continua no documento
  });

  it('ao reabrir a tela os MESMOS contêineres voltam (nenhum é recriado) e o script é injetado uma só vez, mesmo com vários ciclos', () => {
    const doc = fakeDoc(); const t = fakeTimers();
    try {
      const h = createWhiteLabelHost(doc, { setTimer: t.setTimer, clearTimer: t.clearTimer }); const telaA = el('div'); const telaB = el('div');
      h.attach(telaA); h.start(); const wrap = telaA.children[0];
      for (let i = 0; i < 4; i += 1) { h.detach(); h.attach(telaB); h.start(); expect(telaB.children[0]).toBe(wrap); h.detach(); h.attach(telaA); h.start(); }
      expect(doc.created.filter((n) => n.tag === 'script')).toHaveLength(1);
      expect(doc.created.filter((n) => n.id === 'tpwl-search')).toHaveLength(1);
      expect(doc.head.children.filter((n) => n.tag === 'script')).toHaveLength(1);
    } finally { t.restore(); }
  });

  it('o script vem do domínio do parceiro (tpwgt.com), é um módulo assíncrono e só leva o identificador público wl_id: nenhum token, marcador ou chave na URL', () => {
    const u = new URL(WL_SCRIPT_SRC);
    expect(u.protocol).toBe('https:'); expect(u.hostname).toBe('tpwgt.com');
    expect([...u.searchParams.keys()]).toEqual(['wl_id']);
    const doc = fakeDoc(); const h = createWhiteLabelHost(doc, { setTimer: () => 0, clearTimer: () => {} }); h.attach(el('div')); h.start();
    const s = doc.created.find((n) => n.tag === 'script');
    expect(s.src).toBe(WL_SCRIPT_SRC); expect(s.type).toBe('module'); expect(s.async).toBe(true);
    expect(s.src).not.toMatch(/token|marker|trs|key|secret|sub_id/i);
  });
});

describe('estado: carregando, pronto ou erro (nunca sucesso simulado)', () => {
  it('formulário apareceu: loading → ready', () => {
    const doc = fakeDoc(); const t = fakeTimers();
    try {
      const h = createWhiteLabelHost(doc, { setTimer: t.setTimer, clearTimer: t.clearTimer }); const seen = []; h.subscribe((s) => seen.push(s));
      h.attach(el('div')); h.start(); expect(h.state).toBe('loading');
      t.advance(900); expect(h.state).toBe('loading'); // script carregado, formulário ainda não desenhado: NÃO é ready
      widgetRenders(doc); t.advance(400); expect(h.state).toBe('ready'); expect(seen).toEqual(['idle', 'loading', 'ready']);
    } finally { t.restore(); }
  });

  it('o script não carrega (rede bloqueada ou serviço fora): erro imediato e sem ficar esperando', () => {
    const doc = fakeDoc(); const t = fakeTimers();
    try {
      const h = createWhiteLabelHost(doc, { setTimer: t.setTimer, clearTimer: t.clearTimer }); h.attach(el('div')); h.start();
      doc.created.find((n) => n.tag === 'script').onerror(); expect(h.state).toBe('error');
      widgetRenders(doc); t.advance(60_000); expect(h.state).toBe('error'); // falha de carga é definitiva: nada de "ready" depois
    } finally { t.restore(); }
  });

  it('o script carrega mas o formulário nunca aparece (domínio não autorizado, serviço fora): erro depois do prazo; se aparecer tarde, volta a ready', () => {
    const doc = fakeDoc(); const t = fakeTimers();
    try {
      const h = createWhiteLabelHost(doc, { timeoutMs: 5_000, setTimer: t.setTimer, clearTimer: t.clearTimer }); h.attach(el('div')); h.start();
      t.advance(4_000); expect(h.state).toBe('loading'); t.advance(2_000); expect(h.state).toBe('error');
      widgetRenders(doc); t.advance(2_500); expect(h.state).toBe('ready');
    } finally { t.restore(); }
  });

  it('assinante recebe o estado atual ao se inscrever e deixa de ser avisado ao cancelar', () => {
    const doc = fakeDoc(); const h = createWhiteLabelHost(doc, { setTimer: () => 0, clearTimer: () => {} }); const fn = vi.fn();
    const off = h.subscribe(fn); expect(fn).toHaveBeenCalledWith('idle'); off(); h.attach(el('div')); h.start(); expect(fn).toHaveBeenCalledTimes(1);
  });
});

describe('texto da tela: busca aberta no parceiro, nunca "oferta confirmada"', () => {
  const html = renderToStaticMarkup(<WhiteLabelSearch host={{ subscribe: (fn) => { fn('loading'); return () => {}; }, attach() {}, detach() {}, start() {} }} />);
  const text = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

  it('diz que os resultados são do site do parceiro, que o valor é de pesquisa e não uma cotação confirmada, e manda confirmar antes de pagar', () => {
    expect(text).toMatch(/Buscar passagens/); expect(text).toMatch(/site do parceiro/); expect(text).toMatch(/não uma cotação confirmada/); expect(text).toMatch(/confirme lá antes de pagar/);
  });
  it('não afirma preço confirmado, melhor oferta, disponibilidade nem promete reserva', () => {
    expect(text).not.toMatch(/\b(oferta confirmada|preço confirmado|melhor preço|disponibilidade confirmada|reserva garantida|comprar agora)\b/i);
  });
  it('enquanto carrega, mostra um aviso de carregamento (role=status) e nenhum alerta de erro', () => {
    expect(html).toMatch(/role="status"/); expect(html).not.toMatch(/role="alert"/);
  });
  it('em erro, mostra um alerta claro (role=alert), diz que nada foi pesquisado e aponta a pesquisa do próprio app', () => {
    const err = renderToStaticMarkup(<WhiteLabelSearch host={{ state: 'error', subscribe: (fn) => { fn('error'); return () => {}; }, attach() {}, detach() {}, start() {} }} />);
    expect(err).toMatch(/role="alert"/); expect(err).toMatch(/Nada foi pesquisado/); expect(err).toMatch(/pesquisa de voos do próprio app/);
  });
});
