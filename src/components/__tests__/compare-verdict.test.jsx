// Veredito da comparação de planos: "menor total calculado", nunca "o mais barato" garantido; nome dinâmico; nota pela composição.
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ComparePlans } from '../ComparePlans.jsx';
import { comparePlans } from '../../services/planner/plans.js';

const item = (id, category, amount, status) => ({ id, category, label: `${category} ${id}`, amount, ...(status && { status }) });
const draftOf = (a, b, names = ['Praia', 'Serra']) => ({
  days: '1', budget: '', activePlanId: 'p1', activePlanName: names[0], planOrder: ['p1', 'p2'], items: a, stays: [], plans: { p2: { name: names[1], items: b, stays: [] } },
});
const text = (d) => renderToStaticMarkup(<ComparePlans draft={d} onPick={() => {}} />).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const verdict = (t) => t.slice(t.indexOf('Qual plano sai mais barato?'), t.indexOf('Total'));

const PUB = (t, c) => [item('t', 'Transporte', t, 'published'), item('c', 'Comida', c, 'published')];

describe('veredito da comparação', () => {
  it('texto pedido, com o nome do plano dinâmico (não fixa "Plano A")', () => {
    const v = verdict(text(draftOf(PUB('300,00', '100,00'), PUB('500,00', '200,00'))));
    expect(v).toContain('Praia tem o menor total calculado entre as opções comparáveis. Alguns preços publicados podem mudar e precisam ser reconfirmados.');
    expect(v).not.toContain('Plano A');
  });
  it('o nome acompanha o plano de menor total, também quando é o outro plano', () => {
    const v = verdict(text(draftOf(PUB('500,00', '200,00'), PUB('300,00', '100,00'), ['Praia', 'Serra Gaúcha'])));
    expect(v).toContain('Serra Gaúcha tem o menor total calculado entre as opções comparáveis.');
    expect(v).not.toContain('Praia tem o menor');
  });
  it('não afirma "o mais barato", "todos os valores" nem que nenhum plano pode custar menos', () => {
    const t = text(draftOf(PUB('300,00', '100,00'), PUB('500,00', '200,00')));
    expect(t).not.toMatch(/é o mais barato|tem todos os valores|nenhum outro plano pode custar menos|garant(e|ido) o menor/i);
  });
  it('com valores estimados: a nota diz que há estimativa e que o publicado pode mudar', () => {
    const a = [item('t', 'Transporte', '300,00', 'estimate'), item('c', 'Comida', '100,00', 'published')];
    const v = verdict(text(draftOf(a, PUB('500,00', '200,00'))));
    expect(v).toContain('Praia tem o menor total calculado entre as opções comparáveis.');
    expect(v).toContain('Alguns valores são estimados e alguns preços publicados podem mudar: precisam ser reconfirmados.');
  });
  it('só confirmado e informado: não fala em "preços publicados", mas avisa que o total calculado não garante o menor custo na compra', () => {
    const a = [item('t', 'Transporte', '300,00', 'confirmed'), item('c', 'Comida', '100,00')];
    const b = [item('t', 'Transporte', '500,00', 'confirmed'), item('c', 'Comida', '200,00')];
    const v = verdict(text(draftOf(a, b)));
    expect(v).toContain('Praia tem o menor total calculado');
    expect(v).toContain('o total calculado não garante o menor custo na hora da compra');
    expect(v).not.toContain('preços publicados');
  });
  it('com pendência em algum plano: não aponta o menor total; diz que ainda não dá para declarar e que o real é maior ou igual ao parcial', () => {
    const t = text(draftOf(PUB('300,00', '100,00'), [item('t', 'Transporte', '200,00', 'published'), item('c', 'Comida', '')]));
    expect(t).not.toContain('tem o menor total calculado');
    expect(t).toContain('Ainda não dá para declarar o mais barato');
    expect(t).toContain('o custo real dele é maior ou igual ao total parcial');
  });
  it('ordenação e cálculos preservados: o plano apontado é o do menor total entre os completos', () => {
    const d = draftOf(PUB('300,00', '100,00'), PUB('500,00', '200,00'));
    const c = comparePlans(d);
    expect(c.rows.map((r) => r.total)).toEqual([400, 700]);
    expect(c.cheapestId).toBe(c.rows[0].id);
    expect(c.rows.map((r) => [r.published, r.estimated])).toEqual([[true, false], [true, false]]);
  });
});
