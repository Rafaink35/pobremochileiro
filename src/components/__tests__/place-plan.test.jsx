// E6.1 (interface): ação no cartão da Wikipédia e apresentação do item em Passeios.
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { PlaceCard } from '../PlaceResults.jsx';
import { TripPlan } from '../TripPlan.jsx';
import { addPlaceItem } from '../../services/planner/places.js';

const place = { id: 1, title: 'Pelourinho', extract: 'Centro histórico de Salvador.', url: 'https://pt.wikipedia.org/wiki/Pelourinho', image: null };
const text = (h) => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const card = (props = {}) => renderToStaticMarkup(<PlaceCard place={place} onPlan={() => {}} onAdd={() => {}} inPlan={() => false} {...props} />);
const plan = (draft) => renderToStaticMarkup(<TripPlan draft={{ days: '1', budget: '', ...draft }} setDraft={() => {}} />);

describe('cartão do lugar', () => {
  it('mostra "Adicionar ao plano", mantém "Planejar" e o link para a Wikipédia', () => {
    const t = text(card());
    expect(t).toContain('Adicionar ao plano');
    expect(t).toContain('Planejar');
    expect(card()).toContain('href="https://pt.wikipedia.org/wiki/Pelourinho"');
  });
  it('lugar já no plano: botão desabilitado "No plano ✓"', () => {
    const h = card({ inPlan: () => true });
    expect(text(h)).toContain('No plano ✓');
    expect(h).toMatch(/<button[^>]*disabled[^>]*>\s*No plano/);
  });
  it('sem a ação de adicionar (uso antigo), só Planejar e Wikipédia', () => {
    expect(text(card({ onAdd: undefined }))).not.toContain('Adicionar ao plano');
  });
});

describe('item no Planejador', () => {
  const draft = addPlaceItem({ items: [] }, place).draft;
  it('aparece em Passeios com o nome, a fonte e o link informativo; preço indisponível', () => {
    const h = plan(draft);
    const t = text(h);
    expect(t).toContain('Passeios');
    expect(h).toContain('value="Pelourinho"');
    expect(t).toContain('Fonte: Wikipédia');
    expect(h).not.toContain('value="Wikipédia"'); // "Parceiro / site da compra" não vem preenchido: a Wikipédia não é parceiro de compra
    expect(h).toContain('href="https://pt.wikipedia.org/wiki/Pelourinho"');
    expect(t).toContain('Ver informações na Wikipédia');
    expect(t).toContain('Preço indisponível');
    expect(h).toMatch(/<a [^>]*rel="noopener noreferrer"[^>]*class="plan-reserve"/); // não é "sponsored"
  });
  it('nunca usa linguagem de compra, reserva ou oferta, e não mostra R$ 0 como valor do item', () => {
    const t = text(plan(draft));
    expect(t).not.toMatch(/Comprar|Reservar|Ver oferta|Preço confirmado|Reserva realizada/);
    expect(t.slice(0, t.indexOf('Total'))).not.toMatch(/R\$\s?0[,\s]/);
  });
  it('sem valor o painel não calcula nada ("Ainda não há custos calculáveis")', () => {
    expect(text(plan(draft))).toContain('Ainda não há custos calculáveis');
  });
  it('com valor informado depois, aparece "informado por você" e o total passa a existir', () => {
    const typed = { ...draft, items: draft.items.map((i) => ({ ...i, amount: '45,00', status: 'manual' })) };
    const t = text(plan(typed));
    expect(t).toContain('informado por você');
    expect(t).toMatch(/Total parcial[^R]*R\$ 45,00/);
    expect(t).toMatch(/Informado por você\s+R\$\s?45,00/);
  });
  it('link inválido guardado no item (http, javascript:) não gera botão externo', () => {
    for (const url of ['http://pt.wikipedia.org/wiki/X', 'javascript:alert(1)', 'https://evil.example/wiki/X']) {
      const bad = { ...draft, items: draft.items.map((i) => ({ ...i, url })) };
      const h = plan(bad);
      expect(h, url).not.toContain('plan-reserve');
      expect(h).not.toContain('javascript:alert');
    }
  });
  it('item manual antigo de Passeios segue igual: sem link e com "informado por você"', () => {
    const h = plan({ items: [{ id: 'm', category: 'Passeios', label: 'Trilha', amount: '30,00' }] });
    expect(h).not.toContain('plan-reserve');
    expect(text(h)).toContain('informado por você');
  });
});
