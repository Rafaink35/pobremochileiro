// E6.2.1 (interface): estados da descoberta de atrações, atribuição OSM, links informativos e inclusão no Planejador (sem preço).
import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { AttractionCard, AttractionOutcome, AttractionResults, NO_COUNTRY_FILTER_NOTICE, attractionParams, destinationChoice } from '../AttractionResults.jsx';
import { TripPlan } from '../TripPlan.jsx';
import { createAttractionSearch } from '../../services/attractions/search.js';
import { normalizeElements } from '../../services/attractions/model.js';
import { addAttractionItem } from '../../services/planner/places.js';
import { ALL, CENTER } from '../../services/attractions/__tests__/fixtures.js';

const WHEN = '2026-11-28T12:00:00.000Z';
const text = (h) => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const source = { describe: () => ({ id: 'osm', name: 'OpenStreetMap (Overpass)', license: 'ODbL 1.0', licenseUrl: 'https://opendatacommons.org/licenses/odbl/1-0/', attribution: '© OpenStreetMap contributors', url: 'https://www.openstreetmap.org/copyright' }), search: async () => ({ ...normalizeElements(ALL, { collectedAt: WHEN }), collectedAt: WHEN }) };
const resolver = { resolve: async () => ({ status: 'ok', destination: { ...CENTER, name: 'Paraty', label: 'Paraty', radiusM: 5000 }, candidates: [] }) };
const run = (input = { query: 'Paraty' }) => createAttractionSearch({ source, resolver, now: () => new Date(WHEN) }).search(input);
const outcome = (result, props = {}) => renderToStaticMarkup(<AttractionOutcome result={result} onAdd={() => {}} inPlan={() => false} {...props} />);

describe('lista de atrações (resultado da consulta com fixture)', () => {
  it('mostra nome, categoria, localização, distância, horário em texto da fonte e as ações, por proximidade', async () => {
    const h = outcome({ ...(await run()), demo: true });
    const t = text(h);
    expect(t.indexOf('Casa da Cultura')).toBeLessThan(t.indexOf('Centro Histórico'));
    expect(t.indexOf('Centro Histórico')).toBeLessThan(t.indexOf('Praia do Jabaquara'));
    expect(t).toContain('Museu · Paraty / RJ · 0 m do centro');
    expect(t).toContain('Horário (texto da fonte, não verificado): Mo-Su 09:00-18:00');
    expect(t).toContain('Mostrando 5 de 5 atrações, ordenadas pela proximidade do centro');
    expect(t).toContain('distância não é avaliação nem qualidade');
    expect(t).toContain('Adicionar ao plano');
  });
  it('estado de demonstração fica explícito', async () => {
    expect(text(outcome({ ...(await run()), demo: true }))).toContain('Dados de demonstração: não são resultados reais.');
    expect(text(outcome(await run()))).not.toContain('Dados de demonstração');
  });
  it('atribuição © OpenStreetMap contributors e licença ODbL visíveis, com links para a licença e os direitos autorais', async () => {
    const h = outcome(await run());
    expect(text(h)).toContain('Dados © OpenStreetMap contributors, sob a licença ODbL 1.0');
    expect(h).toContain('href="https://opendatacommons.org/licenses/odbl/1-0/"');
    expect(h).toContain('href="https://www.openstreetmap.org/copyright"');
    expect(text(h)).toContain('dados de 2026-11-28');
  });
  it('links só informativos: site https do local e página do objeto no OpenStreetMap; sem compra, reserva, preço, foto ou avaliação', async () => {
    const h = outcome(await run());
    const t = text(h);
    expect(h).toContain('href="https://casadaculturaparaty.org.br/"');
    expect(t).toContain('Ver informações no site do local (casadaculturaparaty.org.br)');
    expect(h).toContain('href="https://www.openstreetmap.org/node/1"');
    expect(t).toContain('Ver no OpenStreetMap');
    expect(t.replace(/Sem preço, avaliação, foto ou disponibilidade/, '').replace(/distância não é avaliação nem qualidade/, '')).not.toMatch(/Comprar|Reservar|Ver oferta|R\$|★|estrela|avalia/i);
    expect(h).not.toContain('<img');
    expect(h).not.toContain('sponsored');
  });
  it('atração já no plano: botão desabilitado "No plano ✓"', async () => {
    const item = (await run()).items[0];
    const h = renderToStaticMarkup(<AttractionCard item={item} onAdd={() => {}} inPlan={() => true} />);
    expect(text(h)).toContain('No plano ✓');
    expect(h).toMatch(/<button[^>]*disabled[^>]*>\s*No plano/);
  });
  it('site inseguro ou ausente não gera link de site', async () => {
    const item = { ...(await run()).items[0], website: 'http://inseguro.example.com' };
    expect(renderToStaticMarkup(<AttractionCard item={item} />)).not.toContain('inseguro.example.com');
    expect(text(renderToStaticMarkup(<AttractionCard item={{ ...item, website: null }} />))).not.toContain('Ver informações no site do local');
  });
});

describe('estados da tela', () => {
  it('carregando', () => expect(text(outcome({ status: 'loading' }))).toContain('Procurando atrações…'));
  it('nenhuma atração encontrada (resposta válida e vazia): mensagem de que não prova ausência, sem alarme', async () => {
    const empty = await createAttractionSearch({ source: { ...source, search: async () => ({ records: [], rejected: {}, collectedAt: WHEN }) }, resolver, now: () => new Date(WHEN) }).search({ query: 'Paraty' });
    const h = outcome(empty);
    expect(text(h)).toContain('Nenhuma atração encontrada');
    expect(text(h)).toContain('não prova que não existam');
    expect(h).not.toContain('role="alert"');
  });
  it('fonte indisponível: alerta próprio, que NÃO diz "nenhuma atração encontrada"', async () => {
    const failed = await createAttractionSearch({ source: { ...source, search: async () => { throw new Error('x'); } }, resolver, now: () => new Date(WHEN) }).search({ query: 'Paraty' });
    const h = outcome(failed);
    expect(h).toContain('role="alert"');
    expect(text(h)).toContain('não respondeu agora');
    expect(text(h)).not.toContain('Nenhuma atração encontrada');
  });
  it('resposta do cliente com erro de servidor também é "indisponível", nunca vazio', () => {
    const h = outcome({ status: 'unavailable', message: 'A busca de atrações falhou agora. Tente de novo em instantes.', items: null });
    expect(h).toContain('role="alert"');
    expect(text(h)).not.toMatch(/Nenhuma atração/);
  });
  it('desativado: explica que a busca não está ativada, sem alerta de erro', () => {
    const h = outcome({ status: 'disabled', message: 'A busca de atrações ainda não está ativada neste ambiente.', items: null });
    expect(text(h)).toContain('ainda não está ativada neste ambiente');
    expect(h).not.toContain('role="alert"');
  });
  it('cópia anterior (fonte caiu): aviso e a lista', async () => {
    const r = { ...(await run()), status: 'partial', source: { ...(await run()).source, error: 'tempo esgotado' } };
    expect(text(outcome(r))).toContain('mostrando a cópia mais recente (tempo esgotado)');
    expect(text(outcome(r))).toContain('Casa da Cultura');
  });
  it('destino ambíguo: mostra os candidatos com a ação de escolher', () => {
    const h = outcome({ status: 'ambiguous', message: 'Há mais de um lugar chamado "Santa Cruz". Escolha um.', candidates: [{ name: 'Santa Cruz', region: 'RJ', country: 'Brasil', lat: 1, lon: 2 }], items: null }, { onPick: () => {} });
    expect(text(h)).toContain('Escolha um.');
    expect(text(h)).toContain('Procurar atrações aqui');
  });
  it('"Mostrar mais" só aparece quando há mais resultados', async () => {
    const more = await run({ query: 'Paraty', limit: 2 });
    expect(text(outcome(more, { onMore: () => {} }))).toContain('Mostrar mais 30');
    expect(text(outcome(await run(), { onMore: () => {} }))).not.toContain('Mostrar mais');
  });
});

describe('seção na tela Explorar', () => {
  it('só aparece com um termo (3+ letras) e NÃO consulta nada ao renderizar', () => {
    const fetcher = vi.fn();
    expect(renderToStaticMarkup(<AttractionResults query="Pa" fetcher={fetcher} />)).toBe('');
    const h = renderToStaticMarkup(<AttractionResults query="Paraty" fetcher={fetcher} />);
    expect(text(h)).toContain('ATRAÇÕES EM “PARATY”');
    expect(text(h)).toContain('Procurar atrações');
    for (const c of ['Museu', 'Mirante', 'Atração', 'Parque', 'Praia']) expect(text(h)).toContain(c);
    expect(text(h)).not.toContain('Monumento');
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe('no Planejador', () => {
  it('a atração entra em Passeios sem preço, com fonte e atribuição OSM e o link informativo', async () => {
    const draft = addAttractionItem({ items: [] }, (await run()).items[0]).draft;
    const h = renderToStaticMarkup(<TripPlan draft={{ ...draft, days: '1', budget: '' }} setDraft={() => {}} />);
    const t = text(h);
    expect(t).toContain('Passeios');
    expect(h).toContain('value="Casa da Cultura"');
    expect(t).toContain('Fonte: OpenStreetMap (© OpenStreetMap contributors, licença ODbL)');
    expect(t).toContain('Ver informações no OpenStreetMap');
    expect(h).toContain('href="https://www.openstreetmap.org/node/1"');
    expect(t).toContain('Preço indisponível');
    expect(t).toContain('Ainda não há custos calculáveis');
    expect(t).not.toMatch(/Comprar|Reservar|Ver oferta/);
    expect(h).toMatch(/<a [^>]*rel="noopener noreferrer"[^>]*class="plan-reserve"/);
  });
});

describe('aviso de busca sem filtro de país (depende só do escopo devolvido pelo servidor)', () => {
  const SCOPE = (over = {}) => ({ radiusM: 5000, radiusSource: 'fallback', countryFilter: 'none', countryReason: 'sem_bilhete', countryCode: null, ...over });
  it('o texto é exatamente o aprovado', () => expect(NO_COUNTRY_FILTER_NOTICE).toBe('Esta busca não possui filtro de país. Os resultados podem incluir atrações de países vizinhos.'));
  it('aparece quando o servidor informa countryFilter "none" (resultado real, parcial ou vazio)', async () => {
    const r = await run();
    expect(r.scope.countryFilter).toBe('none'); // o orquestrador sem filtro ativo devolve "none"
    expect(text(outcome(r))).toContain(NO_COUNTRY_FILTER_NOTICE);
    expect(text(outcome({ ...r, status: 'partial' }))).toContain(NO_COUNTRY_FILTER_NOTICE);
    expect(text(outcome({ ...r, items: [], message: 'Nenhuma atração encontrada.' }))).toContain(NO_COUNTRY_FILTER_NOTICE);
  });
  it('NÃO aparece quando o servidor informa filtro aplicado', async () => {
    const r = await run();
    expect(text(outcome({ ...r, scope: SCOPE({ countryFilter: 'applied', countryReason: null, countryCode: 'BR' }) }))).not.toContain('filtro de país');
  });
  it('NÃO é inferido: sem escopo na resposta (ou escopo sem o campo) não há aviso', async () => {
    const { scope, ...semEscopo } = await run();
    expect(scope).toBeTruthy();
    expect(text(outcome(semEscopo))).not.toContain('filtro de país');
    expect(text(outcome({ ...semEscopo, scope: {} }))).not.toContain('filtro de país');
    expect(text(outcome({ ...semEscopo, scope: SCOPE({ countryFilter: undefined }) }))).not.toContain('filtro de país');
  });
  it('não aparece em carregando, desativado, indisponível nem na lista de candidatos', () => {
    for (const result of [{ status: 'loading' }, { status: 'disabled', message: 'x', scope: SCOPE() }, { status: 'unavailable', message: 'y', scope: SCOPE() }, { status: 'ambiguous', message: 'z', items: null, candidates: [], scope: SCOPE() }]) {
      expect(text(outcome(result))).not.toContain('filtro de país');
    }
  });
  it('não muda o resto da lista nem a atribuição', async () => {
    const t = text(outcome(await run()));
    expect(t).toContain('Mostrando 5 de 5 atrações');
    expect(t).toContain('Dados © OpenStreetMap contributors');
  });
  it('a interface repassa id e bilhete (nunca cc) ao escolher um destino e ao pedir mais resultados', () => {
    const d = { lat: -25.5, lon: -54.5, name: 'Foz', label: 'Foz, PR', id: 'relation/297473', ticket: 'v1.a.b', regionCode: 'BR-PR', radiusM: 25000, countryCode: 'PY' };
    const p = attractionParams(destinationChoice(d), 'Foz', 'museum,park', 60);
    expect(p).toEqual({ lat: -25.5, lon: -54.5, name: 'Foz', label: 'Foz, PR', id: 'relation/297473', t: 'v1.a.b', rc: 'BR-PR', r: 25000, category: 'museum,park', limit: 60 });
    expect(JSON.stringify(p)).not.toMatch(/PY|"cc"|countryCode/);
    expect(attractionParams({}, 'Foz', 'museum', undefined)).toEqual({ q: 'Foz', category: 'museum', limit: undefined });
  });
  it('nada é consultado ao renderizar', () => {
    const calls = [];
    const html = renderToStaticMarkup(<AttractionResults query="Foz do Iguaçu" fetcher={async (p) => { calls.push(p); return { status: 'ok', items: [] }; }} onAdd={() => {}} inPlan={() => false} />);
    expect(html).toContain('Procurar atrações');
    expect(calls).toHaveLength(0);
  });
});

describe('scope_changed: resposta recuperável da continuação', () => {
  const SC = { status: 'scope_changed', message: 'O escopo desta busca mudou (por exemplo, o bilhete do destino expirou). Reinicie a busca para continuar com os mesmos critérios.', items: null, scope: { countryFilter: 'none', countryReason: 'escopo_alterado' } };
  it('mostra a mensagem e o botão "Reiniciar busca" (sem lista, sem aviso de país, sem alerta de falha)', () => {
    const h = outcome(SC, { onRestart: () => {} });
    const t = text(h);
    expect(t).toContain('Reinicie a busca para continuar com os mesmos critérios.');
    expect(t).toContain('Reiniciar busca');
    expect(t).not.toContain('filtro de país');
    expect(t).not.toContain('Adicionar ao plano');
    expect(h).not.toContain('role="alert"');
  });
  it('sem a ação de reinício não mostra botão (só a mensagem)', () => {
    expect(text(outcome(SC))).not.toContain('Reiniciar busca');
  });
  it('o resultado do servidor (e não a interface) decide: a resposta real do orquestrador vira esta tela', async () => {
    const svc = createAttractionSearch({ source, resolver, now: () => new Date(WHEN), ticketSecret: 'segredo-de-teste-apenas-para-unidade-0123456789' });
    const r = await svc.search({ lat: String(CENTER.lat), lon: String(CENTER.lon), scopeFingerprint: '99999|applied|BR' });
    expect(r.status).toBe('scope_changed');
    expect(text(outcome(r, { onRestart: () => {} }))).toContain('Reiniciar busca');
  });
});
