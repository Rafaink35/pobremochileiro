# Camada nacional de dados: Fase 2 (modelo, OSM e Cadastur)

Data: 02/11/2026. Complementa `docs/camada-nacional-auditoria.md`.

## Status honesto

| Fonte | Adaptador | Testes (mocks/fixtures) | Execução real | Registros importados |
|---|---|---|---|---|
| OpenStreetMap / Overpass | pronto (UF, região, município, caixa; cache; limite; recuo; endpoint configurável) | sim | **não executada** (rede bloqueada na sessão de desenvolvimento) | **0** |
| Cadastur | pronto para **CSV** (separador detectado; colunas por alias) | sim, com fixture inventada só para teste | **não executada**; formato real e licença **não verificados** | **0** |

**Nenhuma fonte desta fase pode ser chamada de "integrada"** até uma execução real validada (ver "Como validar").

## O que foi criado

- `src/services/datalayer/model.js`: Establishment, PriceObservation, AvailabilityObservation (validação, `null` para desconhecido, proveniência, hash de conteúdo).
- `src/services/datalayer/cache.js`: cache com TTL, limitador de intervalo, recuo exponencial com `Retry-After`.
- `src/services/datalayer/match.js`: vínculos **candidatos** entre fontes diferentes (sem mesclar nem apagar).
- `src/services/datalayer/sources/osm.js` e `cadastur.js`: adaptadores (`fetch`, `normalize`, `validate`; saúde via runner).
- `src/services/datalayer/sync/store.js` (memória e Supabase REST) e `runner.js` (execução, upsert com histórico, saúde).
- `scripts/sync.mjs`: linha de comando (`osm --uf SC`, `osm --region Sul`, `cadastur --file x.csv`, `--dry-run`).
- `supabase/national-layer.sql`: tabelas `establishments`, `establishment_history`, `establishment_links`, `price_observations`, `availability_observations`, `source_sync_runs`, `source_state`, com RLS (leitura pública, **sem** política de escrita).
- `.github/workflows/sync-national-data.yml`: execução agendada (segundas) e manual, fora do app.
- `src/services/datalayer/__tests__/datalayer.test.js`: 35 testes, sem rede.

O app (telas) **ainda não lê** essas tabelas: isso é uma fase seguinte.

## Como validar (você)

1. Supabase > SQL Editor: rodar `supabase/national-layer.sql` (idempotente).
2. GitHub > Settings > Secrets and variables > Actions: criar os segredos `SUPABASE_URL` e `SUPABASE_SERVICE_ROLE_KEY` (a chave de serviço fica **só** aqui) e a variável `OVERPASS_CONTACT` (**obrigatória**: e-mail ou URL de contato do projeto, enviada ao Overpass).
3. Actions > "Sincronizar dados nacionais" > Run workflow com `uf = SC` e `dry_run = true`: confere a conexão com a Overpass sem gravar (e sem receber nenhum segredo). Para gravar é preciso **as duas coisas**: `dry_run = false` no disparo **e** a variável `SYNC_WRITE_ENABLED = true`; sem a variável o disparo falha, sem executar nada.
4. Conferir em `source_sync_runs` e `source_state` o resultado e a saúde.

### Travas do workflow (Missão 3F)

| Variável do repositório | Efeito |
|---|---|
| (nenhuma) | Padrão seguro: o agendamento **não inicia**; o disparo manual roda sempre em **teste** (`--dry-run`). |
| `SYNC_SCHEDULE_ENABLED=true` | Libera o agendamento (segundas, 05:17 UTC). Ele roda em **teste**, salvo se `SYNC_WRITE_ENABLED` também for `true`. |
| `SYNC_WRITE_ENABLED=true` | Único jeito de **gravar** (agendado ou manual com `dry_run=false`). |

- Só o texto exato `true` habilita (`TRUE`, `1`, `yes` não valem).
- As entradas (`uf`, `dry_run`) chegam por variáveis de ambiente e são validadas por `scripts/sync-plan.mjs` (27 UFs conhecidas; qualquer outro texto é recusado sem ser repetido). Nenhum `${{ }}` aparece dentro de `run:`.
- O passo de teste **não recebe segredos**; o de gravação é o único com `SUPABASE_*` e falha cedo se faltar algum (sem imprimir valores).
- `concurrency` (grupo `sync-national-data`, sem cancelar o que está rodando) impede duas execuções ao mesmo tempo.
- `actions/checkout` e `actions/setup-node` estão fixadas por SHA completo da tag `v4.4.0`. Para atualizar, troque o SHA **e** o comentário, conferindo o commit da tag.
- **Estado no GitHub:** editar este arquivo **não** muda se o workflow está habilitado ou desabilitado; isso é uma configuração do repositório (Actions). O agendamento e o `workflow_dispatch` usam o arquivo da **branch padrão** do repositório.
- Testes: `src/services/datalayer/sync/__tests__/sync-workflow.test.js` (sem rede e sem executar o workflow).


## Limites e riscos conhecidos

- A Overpass pública tem política de uso justo: o runner espera 5 s entre consultas e recua em 429/504. UFs grandes podem estourar o tempo; nesse caso, usar `municipio` ou caixa geográfica.
- OSM `last_verified_at` fica vazio de propósito: a data de edição no OSM não prova que o local está aberto (ela vai em `extra.osm_last_edit`).
- Cadastur: sem coordenadas (só município/UF). Categorias sem equivalente (por exemplo "resort") são rejeitadas e contadas.
- Licença ODbL (OSM) exige atribuição e pode exigir compartilhar bases derivadas: revisar antes de divulgar.
- Custos: GitHub Actions (grátis em repositório dentro da cota), Supabase (grátis até o limite do plano; o volume do Brasil inteiro pode chegar a dezenas de milhares de linhas), Overpass pública (grátis, uso moderado).

## Próximas etapas

Fase 3 (Mobility Database, Transitland e GTFS existentes), Fase 4 (ANTT), Fase 5 (painel de saúde na tela Fontes de dados e leitura das tabelas pelo app) e Fase 6 (adaptadores comerciais desligados).
