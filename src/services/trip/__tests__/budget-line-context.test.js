import { describe, expect, it } from 'vitest';
import { computeBudget } from '../budget.js';
import { createPrice } from '../price.js';

const NOW = new Date('2026-11-28T12:00:00Z');
const price = (unit, amount = 100) => createPrice({ status: 'published', amount, currency: 'BRL', unit, origin: { name: 'Teste' }, collectedAt: '2026-11-20T00:00:00Z' });
const trip = { budget: 5000, currency: 'BRL', people: 2, rooms: 1, nights: 3, days: 4, legs: 2, contingencyPct: 10 };

describe('computeBudget: contexto opcional por linha (extensão aditiva)', () => {
  const lines = [
    { key: 'a', category: 'lodging', label: 'A', price: price({ basis: 'person', period: 'night' }) },
    { key: 'b', category: 'transport', label: 'B', price: price({ basis: 'group', period: 'once' }, 300) },
    { key: 'c', category: 'food', label: 'C', price: price({ basis: 'person', period: 'day' }, 50) },
  ];
  it('sem line.context o resultado é idêntico ao anterior (e `context: undefined` não muda nada)', () => {
    const a = computeBudget({ ...trip, lines }, NOW);
    const b = computeBudget({ ...trip, lines: lines.map((l) => ({ ...l, context: undefined })) }, NOW);
    expect(b).toEqual(a);
    expect(a.knownTotal).toBe(2 * 3 * 100 + 300 + 2 * 4 * 50); // 600 + 300 + 400
    expect(a.lines.every((l) => !('context' in l) || l.context === undefined)).toBe(true);
  });
  it('contexto que repete o geral dá o mesmo total', () => {
    const a = computeBudget({ ...trip, lines }, NOW);
    const b = computeBudget({ ...trip, lines: lines.map((l) => ({ ...l, context: { people: 2, rooms: 1, nights: 3, days: 4 } })) }, NOW);
    expect(b.knownTotal).toBe(a.knownTotal);
  });
  it('duas linhas com noites diferentes usam cada uma as suas', () => {
    const night = price({ basis: 'room', period: 'night' }, 100);
    const r = computeBudget({ ...trip, lines: [
      { key: 'h1', category: 'lodging', label: 'H1', price: night, context: { rooms: 1, nights: 2 } },
      { key: 'h2', category: 'lodging', label: 'H2', price: night, context: { rooms: 2, nights: 5 } },
    ] }, NOW);
    expect(r.lines.map((l) => l.total.amount)).toEqual([200, 1000]);
    expect(r.knownTotal).toBe(1200);
  });
  it('quantidade desconhecida no contexto da linha NÃO herda o valor geral: a linha fica pendente com motivo', () => {
    const r = computeBudget({ ...trip, lines: [
      { key: 'h', category: 'lodging', label: 'H', price: price({ basis: 'person', period: 'night' }), context: { people: undefined, nights: 3 } },
      { key: 'g', category: 'lodging', label: 'G', price: price({ basis: 'person', period: 'night' }), context: { people: 2, nights: undefined } },
    ] }, NOW);
    expect(r.knownTotal).toBe(0);
    expect(r.pending.filter((p) => ['h', 'g'].includes(p.key)).map((p) => p.reason)).toEqual(['número de pessoas não informado', 'número de noites não informado ou zero']);
  });
  it('contexto vale só para a própria linha: as outras seguem o geral', () => {
    const r = computeBudget({ ...trip, lines: [
      { key: 'h', category: 'lodging', label: 'H', price: price({ basis: 'person', period: 'night' }), context: { nights: 1 } },
      { key: 'f', category: 'food', label: 'F', price: price({ basis: 'person', period: 'day' }, 10) },
    ] }, NOW);
    expect(r.lines.map((l) => l.total.amount)).toEqual([200, 80]);
  });
});
