import { comparePlans, CATEGORIES } from '../services/planner/plans.js';

const brl = (n) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

/**
 * Segunda frase do veredito, pela composição dos planos comparados. O menor total CALCULADO não garante o menor custo na compra:
 * preço publicado pode mudar e estimativa pode errar.
 */
function verdictNote(rows) {
  if (rows.some((r) => r.estimated)) return 'Alguns valores são estimados e alguns preços publicados podem mudar: precisam ser reconfirmados.';
  if (rows.some((r) => r.published)) return 'Alguns preços publicados podem mudar e precisam ser reconfirmados.';
  return 'Os valores são confirmados ou informados por você, mas o total calculado não garante o menor custo na hora da compra.';
}

/** Tabela lado a lado. Só aponta o menor total calculado quando nenhum plano pode custar menos (ver comparePlans). */
export function ComparePlans({ draft, onPick }) {
  const c = comparePlans(draft);
  const filled = c.rows.filter((r) => !r.empty);
  if (c.rows.length < 2) return <p className="flights-note">Crie um segundo plano (botão "Novo plano" ou "Duplicar") para comparar qual sai mais barato.</p>;
  if (filled.length < 2) return <p className="flights-note">Coloque itens em pelo menos dois planos para comparar.</p>;
  return (
    <section className="compare-plans">
      <h3>Qual plano sai mais barato?</h3>
      {c.cheapestId ? (
        <p role="status" className="compare-verdict ok">
          <b>{c.rows.find((r) => r.id === c.cheapestId).name}</b> tem o menor total calculado entre as opções comparáveis.{' '}
          {verdictNote(filled)}
        </p>
      ) : (
        <p role="status" className="compare-verdict">
          Ainda não dá para declarar o mais barato: há plano com valor faltando, e o custo real dele é maior ou igual ao total parcial.
          {c.lowestPartialId && <> O menor total parcial é o de <b>{c.rows.find((r) => r.id === c.lowestPartialId).name}</b>.</>}
        </p>
      )}
      <div className="compare-scroll">
        <table className="compare-table">
          <thead>
            <tr>
              <th scope="col">&nbsp;</th>
              {c.rows.map((r) => (
                <th key={r.id} scope="col" className={r.id === c.cheapestId ? 'best' : ''}>
                  {r.name}{r.active ? ' (ativo)' : ''}{r.id === c.cheapestId ? ' ★' : ''}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr><th scope="row">{c.rows.every((r) => r.complete || r.empty) ? 'Total (sem reserva)' : 'Total, sem reserva (parcial se houver faltas)'}</th>{c.rows.map((r) => <td key={r.id}><b>{r.empty ? '—' : r.calculable ? brl(r.total) : 'sem custo calculável'}</b></td>)}</tr>
            <tr><th scope="row">Situação</th>{c.rows.map((r) => <td key={r.id}>{r.empty ? 'vazio' : r.complete ? 'completo' : `faltam ${r.unknown.length} valor(es)`}</td>)}</tr>
            {CATEGORIES.map((cat) => (
              <tr key={cat}><th scope="row">{cat}</th>{c.rows.map((r) => <td key={r.id}>{r.byCategory[cat] > 0 ? brl(r.byCategory[cat]) : '—'}</td>)}</tr>
            ))}
            <tr><th scope="row">Reserva para imprevistos</th>{c.rows.map((r) => <td key={r.id}>{r.empty || !r.calculable || r.reserve === null ? '—' : brl(r.reserve)}</td>)}</tr>
            <tr><th scope="row">Custo com reserva</th>{c.rows.map((r) => <td key={r.id}>{r.empty || !r.calculable ? '—' : brl(r.minimumTotal)}</td>)}</tr>
            <tr><th scope="row">Por dia</th>{c.rows.map((r) => <td key={r.id}>{r.perDay ? brl(r.perDay) : '—'}</td>)}</tr>
            <tr>
              <th scope="row">Contra o orçamento (total, sem reserva)</th>
              {c.rows.map((r) => (
                <td key={r.id}>
                  {r.empty || r.limit === null ? '—' : r.overLimit ? `passa em ${brl(-r.leftover)}` : r.complete ? `sobram ${brl(r.leftover)}` : `até agora sobram ${brl(r.leftover)}`}
                </td>
              ))}
            </tr>
            <tr>
              <th scope="row">Contra o orçamento (custo com reserva)</th>
              {c.rows.map((r) => (
                <td key={r.id}>
                  {r.empty || r.limit === null || !r.calculable ? '—' : r.overLimitWithReserve ? `passa em ${brl(-r.leftoverWithReserve)}` : r.complete ? `sobram ${brl(r.leftoverWithReserve)}` : `até agora sobram ${brl(r.leftoverWithReserve)}`}
                </td>
              ))}
            </tr>
            <tr><th scope="row">Itens / hospedagens</th>{c.rows.map((r) => <td key={r.id}>{r.itemCount} / {r.stayCount}</td>)}</tr>
            <tr><th scope="row">&nbsp;</th>{c.rows.map((r) => <td key={r.id}>{!r.active && <button type="button" className="btn-outline" onClick={() => onPick(r.id)}>Abrir este plano</button>}</td>)}</tr>
          </tbody>
        </table>
      </div>
      <p className="flights-note">
        Só entram valores que você informou ou adicionou de uma fonte; o que está pendente fica fora do total e aparece como valor faltando.
        As hospedagens guardadas entram na linha Hospedagem quando têm preço da fonte (ou total informado por você), viajantes, quartos e datas.
        O <b>Total</b> é a soma dos valores incluídos, <b>sem</b> reserva, e as categorias somam esse total. O <b>custo com reserva</b> soma ainda a
        reserva para imprevistos (10% do total) e é o que o painel do plano usa para dizer se cabe no orçamento. Valores publicados não foram
        reconfirmados na fonte e podem mudar.
      </p>
    </section>
  );
}
