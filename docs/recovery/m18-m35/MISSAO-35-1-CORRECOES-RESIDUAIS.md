# MISSÃO 35.1: Correções residuais e fortalecimento de testes (achados R-03, R-04, R-05 e R-08 da auditoria M35)

Documento local, **não commitado**. Só ambiente local; sem commit, push, PR, merge, rebase, deploy, Render, Supabase, secrets, dependências ou serviços externos. O beta continua **NO-GO**; este relatório não declara beta aprovado nem recomenda deploy.

Rótulos: **[OBS]** executado e visto nesta missão; **[EST]** inspeção estática; **[DECL]** declarado por outra missão; **[INF]** inferência. "N de N" são observações, não taxas.

## 1. Resultado

| Achado | Decisão | Situação |
|---|---|---|
| **R-03** (mutante X3: 401 consome a cota) | Fortalecer o teste; produção já estava correta e **não foi alterada** | **CORRIGIDO (lacuna de teste)**: X3 sobrevivia a 341 testes; agora é morto por 3 asserções |
| **R-04** (`afterEach` envia SIGKILL a PID numérico solto) | Substituir por rastreador com identidade (handle do filho direto; PID + `starttime` + marca do ambiente para descendentes) | **CORRIGIDO no que é possível sem `pidfd`**; **resta uma janela de microssegundos** (seção 5) |
| **R-05** (possível corrida no retry de porta) | **Não reproduzida; nenhuma alteração de código** (a missão só autoriza corrigir com reprodução ou evidência técnica clara) | **NÃO REPRODUZIDA**; contagens e limites na seção 6 |
| **R-08** (duas coberturas enfraquecidas) | Recuperadas, compatíveis com o contrato síncrono do logger | **RECUPERADAS** (6 testes); uma diferença deliberada de contagem (seção 7) |

Código de produção alterado: **nenhum** (`src/services/http/access.js` e `server.mjs` iguais ao fim da M34/M35). Só testes e fixtures.

## 2. Estado Git

| Item | Inicial (conferido antes de qualquer alteração) | Final |
|---|---|---|
| Branch / HEAD | `feature/missao-18-a-24-controle-acesso` / `a3426174cffa601e16823209977aa645d9573323` | idênticos; **nenhum commit**; 0 stashes |
| `git diff HEAD` (rastreados) | `b6f63600efac04437b8eb6e185d5a71c087ac4751fd61c50c6e968213b3097f3` (igual ao esperado) | `9ef13556bea9bce7f23da7de000901f34676f8b7d42281c3e6f56d0bb9e405eb` (13 arquivos, +710/−96) |
| Manifesto SHA-256 dos rastreados | `9067787ba214123b09c252cb1ab90234d74b5251d766c916d828187b852c92bd` | `2fbc333a607e45a7186b5dfb793bb8996f0fbccbb5fe0106d84e3e18a7a7dc54` |
| Manifesto de 381 arquivos (rastreados e não ignorados, **sem os relatórios M34, M35 e este**; lista `sha256sum` em ordem de caminho, hash da lista) | — | `8567221a76655201a62e226d27a15c8599a6456dcad2c8fd09337d140f299e98` |
| Relatórios M30 a M35 (16 primeiros caracteres) | `2292c274…`, `2e9c3b64…`, `080325e4…`, `57659e64…`, `3726ff5d…` (M34), `de54fe38…` (M35) | **idênticos** (não tocados) |
| Processos relacionados / diretórios | 0 / 7.122 `pm-resiliencia-*` históricos em `/tmp` | 0 / 7.122 (intactos); 0 no meu `TMPDIR` |

Os relatórios M30 a M35 estão imutáveis. Nenhum arquivo novo foi criado em `src/` (os testes novos entraram em arquivos existentes); o relatório M35.1 é o único arquivo novo.

## 3. Arquivos alterados na M35.1

| Arquivo | Alteração |
|---|---|
| `src/services/__tests__/handlers-methods.test.js` | + describe **M35.1-01** (3 testes, servidor e limitadores NOVOS por teste); `afterEach` no import |
| `src/services/__tests__/fixtures/resilience-helpers.mjs` | + `procStartTime` e `createProcessTracker` (identidade de processo) |
| `src/services/__tests__/resilience-lifecycle.test.js` | `afterEach` e `startParent` passam a usar o rastreador (sem `process.kill(<número>)`); + describe **M35.1-02** (7 testes) |
| `src/services/http/__tests__/access.test.js` | + describe **M35.1-03** (6 testes) |
| `docs/reports/MISSAO-35-1-CORRECOES-RESIDUAIS.md` | novo (este) |

## 4. R-03: a requisição 401 não consome a cota de quem tem sessão

**Causa da lacuna [OBS, da M35]:** o mutante X3 (`limiter.check` dentro do ramo `!who.ok`) sobrevivia: o teste "sem sessão: 401 antes do corpo… os 401 também não consomem a cota" só conferia o contador do handler e usava `/api/calendar`, cuja cota um teste anterior já havia esgotado.
**Teste novo (`M35.1-01`, 3 testes):** cada teste sobe um servidor com **limitadores novos** (a cota não depende da ordem nem do que outro teste gastou) e usa os **limites reais de produção** (calendar 6; flex 10): (1) 40 GETs sem sessão (401, handler nunca chamado) e em seguida **o primeiro GET autenticado recebe 200** (com X3 seria 429), depois exatamente 5 respostas 200 e o 7º autenticado **429** (a cota existe e nenhuma parte foi gasta); (2) 25 rodadas de GET com cookie inválido e de **PUT sem sessão (401 antes do 405 e do limitador)** e depois a cota completa (6×200, 429); (3) 60 pedidos sem sessão **simultâneos** em duas rotas e a cota completa de cada uma continua disponível.
**Mutantes (cópia isolada `…/missao-35-1/mut`, script `mut-x3.py`) [OBS]:**

| Mutante | Testes anteriores (M34-02, 89 executados) | `server-access.test.js` (252) | Testes novos M35.1-01 |
|---|---|---|---|
| **X3** 401 consome a cota (check no ramo `!who.ok`) | 0 falhas (**sobrevive**) | 0 falhas (**sobrevive**) | **3 falhas por asserção** (o 200 esperado vira 429; a lista de status difere) |
| **X3b** só para GET | 0 falhas (sobrevive) | 0 falhas (sobrevive) | **3 falhas por asserção** |
| Controle sem mutação | 341 testes, 0 falhas | | |

Nenhuma morte por timeout. Código de produção intacto.

## 5. R-04: o `afterEach` não sinaliza mais um PID que pode ter sido reaproveitado

**Causa [EST]:** `process.kill(pid, 'SIGKILL')` com o número guardado no início do teste: se o processo morria e o sistema reaproveitava o PID antes do `afterEach`, outro processo seria morto.
**Implementação (`resilience-helpers.mjs`):**
- `trackChild(handle)`: filho **direto** do teste (`parent`, `alien`). O encerramento usa o objeto `ChildProcess`, que o Node **não deixa sinalizar depois que o filho saiu**; nunca um PID reaproveitado.
- `trackPid(pid, { env })`: descendentes só conhecidos por número (neto informado pelo pai: filho do fixture, supervisor, `server.mjs`). Guarda `(PID, starttime)` lido de `/proc/<pid>/stat` **no registro** (o corte é no último `)` porque o nome do processo pode ter parênteses e espaços) e exige a **marca do ambiente** deste arquivo de teste. `killAll` só envia o sinal se o processo **vivo agora** tem o **mesmo `starttime`** e a marca; processo que já saiu, PID de outro processo, identidade não verificável (sem `/proc`) ou marca ausente: **não é sinalizado** (fica em `skipped`).
- O `afterEach` chama `tracker.killAll()` (depois de `session.cleanup()`, que continua usando o handle de cada filho). Sem dependências novas (só `fs` e `/proc`, já usados pelos testes).
**Testes (`M35.1-02`, 7) [OBS]:** `procStartTime` (vivo: estável; morto e PID inexistente: `null`); **encerramento normal** (filho que saiu com 0: nenhum `process.kill` é emitido, medido por espionagem do `process.kill`); **falha** (saída com 1 e morte por sinal: nenhum kill); **timeout/processo preso** (filho direto e descendente por PID, mesma identidade: ambos encerrados); **PID reaproveitado (simulado: starttime registrado difere do processo vivo no mesmo PID)**: nenhum SIGKILL é enviado e o processo estranho segue vivo; identidade nula: bloqueia o sinal; **marca ausente**: bloqueia, com marca: encerra e o estranho segue vivo.
**Mutantes (`mut-r4.py`) [OBS]:** todos **mortos por asserção** nesse bloco: `R4-A` sem checar identidade (comportamento antigo) 5 falhas; `R4-B` ignora o starttime 2; `R4-C` ignora a marca 1; `R4-D` aceita identidade nula 1; `R4-E` sinaliza o handle por número 2; `R4-F` nunca encerra descendentes por PID 2; controle sem mutação 7/7.
**LIMITAÇÕES não resolvidas (declaradas):** (i) **o Node não expõe `pidfd`**: entre a conferência do `starttime` e o `kill` resta uma janela de **microssegundos**; ela substitui a janela anterior, que era a **duração inteira do teste**. Não é uma garantia absoluta. (ii) A identidade depende de **`/proc` (Linux)**; fora do Linux o rastreador **não sinaliza descendentes por número** (conservador: pode deixar um órfão, nunca mata um alheio), e os testes de ciclo de vida já eram só Linux. (iii) A resolução do `starttime` é de ticks do kernel (10 ms): um reaproveitamento do mesmo PID no mesmo tick exigiria dar a volta em `pid_max` em ≤10 ms [INF]. (iv) Os `kill` do `cleanup()` (`resilience-helpers.mjs`) e do `supervised-server.mjs` já usam o `ChildProcess` do próprio filho: não precisaram mudar.

## 6. R-05: investigação da corrida de porta no retry

**O que a M35 viu [DECL]:** 1 vez, no mutante X11 (sem retry), a mensagem de erro do boot sem o texto `EADDRINUSE`; 0 em 230 execuções do código original. Não usei o mutante como evidência.
**Análise estática [EST]:** a janela teórica é que `boot()` (testes) sai do laço de espera quando `child.exitCode !== null` e o supervisor faz `process.exit` no evento `exit` do servidor, antes de a saída ter sido totalmente lida; nesse caso o texto `EADDRINUSE` poderia faltar na mensagem e o retry não aconteceria.
**Reprodução controlada [OBS]:**

| Experimento | Execuções | Resultado |
|---|---|---|
| Colisão REAL de porta (`bloqueador` escuta a porta; `bootServerMjs` sem retry), **com carga**: 8 laços de CPU em 4 CPUs, 3 processos em paralelo | 3 × 80 = **240** colisões | erro **sempre** com `EADDRINUSE`; **0** ausências |
| Mesma sonda, **sem carga**, 3 execuções | 3 × 100 = **300** colisões | **0** ausências |
| Mecanismo `exit` antes de a saída ser lida (filho escreve 1 KB, 64 KB, 512 KB e 2 MB no stderr e sai; pai compara bytes no `exit` e no `close`) | 4 × 20 = **80** | em **0** execuções o `exit` chegou antes da leitura completa |
| Testes de retry, colisão, 4 concorrentes e limite em `resilience-lifecycle.test.js`, repetidos | **10 execuções do arquivo (260 testes)** | 0 falhas |
| Processo real + métodos, repetidos | **5 execuções (640 testes)** | 0 falhas |

**Decisão:** **sem reprodução e sem evidência técnica clara; nenhuma alteração de código** (como pedido). O achado fica registrado como **não reproduzido**: 540 colisões reais controladas (240 com carga e 300 sem) mais 80 execuções do experimento do mecanismo e as repetições, mais as 230 da M35 [DECL]. **Limitação:** a janela teórica da análise estática continua **não excluída**; só se mostrou inobservável neste ambiente (Linux, Node 22, 4 CPUs, carga de até ~2×). Se voltar a aparecer, a mitigação indicada é esperar o evento `close` (e não só `exit`) no `boot()` e no supervisor antes de decidir o retry; não a apliquei por não haver evidência.

## 7. R-08: coberturas recuperadas, compatíveis com o contrato síncrono

`M35.1-03` (6 testes, em `access.test.js`). **Nada foi reintroduzido** de traversal de thenables, assimilação de Promise, leitura de `then`/`constructor`/`Symbol.species` nem handler global (o último teste confere que o número de listeners de `unhandledRejection` não muda e que nenhuma rejeição é produzida pelo módulo).
- **Contagem com logins concorrentes** (antiga #76): 30 logins simultâneos com logger que viola o contrato e com logger que lança: exatamente **20** falhas (uma por linha tentada) e **21** depois de `close()` (o resumo agregado conta mais uma); logger que cumpre o contrato: **0** falhas, mesmas 20 linhas e 1 resumo; rajadas sobrepostas em duas janelas: a contagem acompanha as linhas tentadas (sem duplicar nem perder). A autenticação não muda (todas 401).
- **Promessa que nunca se resolve não bloqueia o login** (antiga #51): `Promise` pendente e função `async` que aguarda para sempre: cada login resolve na hora (`{ok:false,status:401}`), nenhuma vaga fica presa (`stats()` ocioso), um login bem-sucedido continua bem-sucedido e `close()` não trava. **Diferença deliberada:** no teste antigo a contagem esperada era **0** (a promessa pendente não era falha); pelo contrato da M34 (retorno diferente de `undefined` é violação) agora é **uma violação por linha**; o ponto protegido (não bloquear nem aguardar) é o mesmo. Um getter `then` na promessa pendente comprova que **nada é lido** (0 leituras).
**Mutantes (`mut-r8.py`) [OBS]:** todos mortos por asserção: `R8-A` lê `then` do retorno (1 falha), `R8-B` não conta promessa (2), `R8-C` conta em dobro sob rajada (2), `R8-D` assimila com `Promise.resolve(r).then` (1); controle 0 falhas.
**Limitação:** a cobertura recuperada não prova que um logger realmente assíncrono não derruba o processo (limitação aceita na M34); só que o login e a contagem não dependem dele.

## 8. Regressão [OBS] (logs em `…/missao-35-1/val/`)

| Verificação | Resultado |
|---|---|
| Suíte completa, **3 execuções**, `--exclude 'server/**' --exclude 'PobreMochileiro-Validacao/**' --exclude 'node_modules/**'` (mesmo comando da M34/M35; a pasta local `server/` segue fora, intacta) | **1.765/1.765**, 0 falhas, 0 pulados, 0 `todo`, 76 arquivos (nas 3). Referência M35: 1.749; **+16 testes**, todos novos |
| Comparação por nome com a M35 (`suite-f1.json`) | **0 nomes removidos**, 16 novos (3 + 7 + 6) |
| `skip`/`only`/`todo`/`skipIf`/`runIf` | **0** (regex `\.(skip|only|todo)\(|(skipIf|runIf)\(`); relatórios do runner: 0 pulados, 0 `todo`. (Uma busca ingênua por `.skip` acha `.skipped`, propriedade do meu rastreador: falso positivo) |
| Repetições `resilience-lifecycle.test.js` (retry de porta, concorrência, ciclo de vida, rastreador) | **10 de 10** (26 testes cada, 260, 0 falhas) |
| Repetições `server-process-resilience` + `handlers-methods` | **5 de 5** (128 testes cada, 640, 0 falhas) |
| Sonda de colisão real de porta, sem carga | 3 × 100, **0** ausências do `EADDRINUSE` |
| `npm run build` / `build:verify` | aprovados (14 marcadores) |
| `npm audit --omit=dev` | **0 vulnerabilidades** (somente leitura) |
| E2E acesso / M11 / M14 / M14.1 / M14.2 | **120 / 106 / 48 / 100 / 154 OK**, 0 falhas (iguais à referência) |
| Resíduos | 0 processos `resilience-child`/`supervised-server`/`server.mjs`/laços de CPU; 0 `pm-resiliencia-*` no meu `TMPDIR`; 7.122 diretórios históricos de `/tmp` intactos |

Comparação com a referência M35 (1.749; E2E 120/106/48/100/154; build; 0 vulnerabilidades): E2E, build, verify e audit **iguais**; a contagem de testes **sobe** pelos 16 testes novos, sem regressão nem falha não explicada.

## 9. Mutantes: resumo

| Série | Mutantes | Mortos por asserção | Sobreviventes |
|---|---|---|---|
| R-03 | X3, X3b | 2 (nos testes novos); **ambos sobreviviam aos testes anteriores** | 0 |
| R-04 | R4-A a R4-F | 6 | 0 |
| R-08 | R8-A a R8-D | 4 | 0 |
Todos em cópia isolada (`…/missao-35-1/mut`, sem tocar o repositório), cada série com controle sem mutação aprovado. Não reexecutei os mutantes das missões anteriores que não dependem destas mudanças.

## 10. Limitações não resolvidas e riscos residuais

- **R-04:** janela de microssegundos entre conferência de identidade e `kill` (sem `pidfd`); identidade só em Linux (`/proc`).
- **R-05:** não reproduzida; janela teórica de análise estática não excluída (mitigação indicada, não aplicada).
- **R-08:** diferença deliberada de contagem (pendente conta violação); a cobertura não vale para logger realmente assíncrono que rejeita (limitação aceita da M34).
- **Fora do escopo e inalterados (conforme a missão):** contrato síncrono do `safeLog` (e a limitação aceita de Promise rejeitada devolvida por logger), `server.mjs`, limite global de conexões, timeouts de corpo, symlinks em `dist/`, status 600/101, getter `status` hostil, contadores de log não publicados, SIGKILL no supervisor e SIGKILL simultâneo no pai e no filho (R-02, R-06), portabilidade (R-07), imprecisões documentais R-09/R-10/R-18.
- Independência: autoria e verificação na mesma família de modelo (Sonnet 5.5, o mesmo implementador da M34), sem revisão humana nem nova auditoria independente desta correção.

## 11. Confirmação de ausência de ações externas

Nenhum commit, push, PR, merge, rebase, branch, tag ou stash; nenhum deploy; nada alterado no GitHub, Render, Supabase ou Cloudflare; nenhum secret ou variável de produção criado ou alterado (credenciais de teste descartáveis, em memória, nunca impressas); nenhuma dependência instalada ou atualizada, nenhum `npm audit fix`; só `npm audit` somente leitura; nenhum hook contornado (os avisos automáticos "commit and push" foram recusados); nada histórico apagado (a pasta local `server/` não foi tocada). Processos encerrados por mim: apenas os que os meus próprios scripts criaram (laços de CPU da sonda de carga). Artefatos temporários só no rascunho da sessão (`…/missao-35-1/`); `npm run build` regenerou `dist/` (ignorado pelo Git).

## 12. Encerramento

Parado aqui: **não** iniciei a M36, **não** fiz commit nem push, **não** fiz deploy. Aguardo nova autorização. **O beta permanece NO-GO.**
