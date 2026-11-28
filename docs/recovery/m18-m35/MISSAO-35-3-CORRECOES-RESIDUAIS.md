# MISSÃO 35.3: Fechamento de achados residuais (auditoria M35.2) e inventário das capturas regeneradas

Documento local, **não commitado**. Só ambiente local; sem commit, push, PR, merge, rebase, deploy, Render, Supabase, secrets, dependências ou serviços externos. O beta continua **NO-GO**; este relatório não declara beta aprovado nem recomenda deploy.

Rótulos: **[OBS]** executado e visto nesta missão; **[EST]** inspeção estática; **[INF]** inferência. "N de N" são observações, não taxas. Evidências no rascunho da sessão: `…/scratchpad/missao-35-3/` (`val/` logs e JSON, `mut35-3*.out`, `mut35-3.py`, `inventario-32*.tsv`).

## 1. Resultado

| Item | Decisão | Situação |
|---|---|---|
| **Etapa 0** inventário das 32 capturas | Inventário somente leitura | **CONCLUÍDO**: 32 identificadas com segurança (2 + 30); versão anterior **não recuperável**; documento `MISSAO-35-3-INVENTARIO-CAPTURAS.md` |
| **M35.3-01** perda de stderr pelo supervisor | Supervisor e `boot()` passam a drenar; `isPortCollision` olha a saída completa | **CORRIGIDO**, com um esclarecimento sobre a evidência da M35.2 (seção 5) |
| **M35.3-02** identidade de processos (R-04) | Campo `starttime`, captura no registro, PID reaproveitado de verdade, motivo observável | **CORRIGIDO em testes**; janela de microssegundos e dependência de Linux **permanecem** (seção 6) |
| **M35.3-03** cleanup garantido | `afterEach` com limpeza em 3 passos independentes | **CORRIGIDO** |
| **M35.3-04** limites padrão (R-03) | Testes dos limites padrão efetivos e do HEAD sem sessão | **CORRIGIDO (lacuna de teste)**; limites de produção **não alterados** |
| **M35.3-05** handler global (R-08) | Verificação em processo separado | **CORRIGIDO (lacuna de teste)** |
| **M35.3-06** errata da M35.1 | `docs/reports/ERRATA-MISSAO-35-1.md`, relatório original intocado | **CRIADA** |

**Código de produção alterado: nenhum.** `server.mjs`, `src/services/http/access.js` e `src/services/http/rateLimit.js` têm o mesmo SHA-256 de antes da missão (16 primeiros caracteres: `1eaef605…`, `68478768…`, `0a780068…`); `server.mjs` e `access.js` têm também mtime anterior à missão (19/11 18:59 e 20/11 10:14). Mudaram só **fixtures e testes** (e o `supervised-server.mjs`, que é fixture de teste).

## 2. Estado Git

| Item | Inicial (conferido antes de alterar código) | Final |
|---|---|---|
| Branch / HEAD | `feature/missao-18-a-24-controle-acesso` / `a3426174cffa601e16823209977aa645d9573323` | idênticos; **nenhum commit**; 0 stashes |
| `git diff HEAD` | `9ef13556bea9bce7f23da7de000901f34676f8b7d42281c3e6f56d0bb9e405eb` (igual ao esperado) | `947a8b012a1afa60bfb4a1037fb1b6aa7848179a7179e834a3c9b5f29a7c31c9` (13 arquivos rastreados, +751/−96; os arquivos novos de teste e fixture e os relatórios são não rastreados) |
| Manifesto dos rastreados | — | `445e503d5bb3e9a2329a64e21a80d76917feba43cab02303cbec51a75fb6467b` |
| Manifesto de 381 arquivos (rastreados e não ignorados, **sem** os relatórios M34, M35, M35.1, M35.2, M35.3 e a errata; lista `sha256sum` em ordem de caminho, hash da lista; lista em `…/missao-35-3/manifesto-final.txt`) | — | `724fa3c1488900a94a3503ee935e6f099b96caff498b3ef1aeeba06035eaa7c6` |
| Relatórios M30 a M35.2 (16 primeiros caracteres) | `2292c274…`, `2e9c3b64…`, `080325e4…`, `57659e64…`, `3726ff5d…` (M34), `de54fe38…` (M35), `1e88f93b…` (M35.1), `fed0846f…` (M35.2) | **idênticos** |
| Relatório M35.1 | `1e88f93b532cafd6…` | `1e88f93b532cafd6…` (**não editado**; a errata é arquivo separado) |
| Novos documentos | — | `MISSAO-35-3-INVENTARIO-CAPTURAS.md` `25cea72d7bc8f9e5…`; `ERRATA-MISSAO-35-1.md` `849e725cfe61780a…` |

## 3. Etapa 0 e M35.3-06: inventário e errata

- **32 capturas identificadas [OBS]:** 2 em `…/missao-26/shots` + 30 em `…/missao-26/ev/shots`, todas PNG, todas com mtime 2026-11-20 12:08:05 a 12:11:34 (a janela do E2E da M35.1), mapeadas aos scripts que gravam nesses caminhos. Tabela completa (caminho relativo, nome, tamanho, mtime, SHA-256): `MISSAO-35-3-INVENTARIO-CAPTURAS.md`.
- **Situação no Git:** fora do repositório (nem versionadas nem ignoradas). **Classificação:** regeneradas (32 de 32), versão anterior **não identificada** (32 de 32), versionadas 0, ignoradas 0.
- **Recuperação:** **não comprovada.** Examinados 1.083 outros PNGs (558 candidatos de mesmo nome), os arquivos compactados disponíveis e o Git: nenhuma cópia anterior íntegra; 0 de 32 SHA-256 coincidem com qualquer outro PNG; nenhum relatório guardou o hash original. **Não afirmo equivalência** com as capturas da M26.
- **Garantia desta missão [OBS]:** as 32 capturas têm, depois de toda a validação (inclusive o E2E), **tamanho, mtime e SHA-256 idênticos** ao inventário da Etapa 0 (`diff` de `inventario-32.tsv` contra `inventario-32-DEPOIS.tsv`: sem diferença). O E2E desta missão rodou em **cópias isoladas** dos scripts (`…/missao-35-3/e2e/ev`), com as capturas em `…/missao-35-3/e2e/…` (35 arquivos), e **não escreveu** em `missao-26`.
- **Errata:** `ERRATA-MISSAO-35-1.md` registra a afirmação imprecisa ("nada histórico apagado"), a regeneração das 32 capturas nas duas pastas, que foram regeneradas e não necessariamente apagadas, o resultado do inventário, o que foi e não foi recuperável e a impossibilidade de afirmar equivalência, separando fato comprovado, inferência e não identificado. Inclui a **inferência** de que os E2E das M34 e M34-complemento (mesmo `cd $EV`) provavelmente também regravaram as pastas antes.

## 4. Arquivos de código e testes alterados

| Arquivo | Alteração |
|---|---|
| `src/services/__tests__/fixtures/supervised-server.mjs` | Saída só no `close` do servidor, depois de a descarga das escritas próprias (callback de escrita vazia) e com prazo (`SUPERVISOR_DRAIN_MS`, padrão 5 s; a variável existe para o teste) |
| `src/services/__tests__/fixtures/resilience-helpers.mjs` | `boot()` espera o `close` (prazo `BOOT_DRAIN_MS`) antes de falhar, erro com `logErr`/`logOut`/`exitCode`/`signalCode`, `headTail`, `isPortCollision` sobre a saída completa; `procStartTime(pid, procRoot)`, `createProcessTracker` (identidade no registro, motivos, `onSkip`, `snapshot`, `procRoot`), `runCleanupSteps`, `createTestCleanup` |
| `src/services/__tests__/resilience-lifecycle.test.js` | `afterEach(createTestCleanup(...))`; asserções de `skipped` com motivo; describes **M35.3-01** (16), **M35.3-02** (7) e **M35.3-03** (4) |
| `src/services/__tests__/handlers-methods.test.js` | describe **M35.3-04** (10); `API_ROUTES` no import |
| `src/services/http/__tests__/access.test.js` | describe **M35.3-05** (4) |
| `docs/reports/MISSAO-35-3-INVENTARIO-CAPTURAS.md`, `ERRATA-MISSAO-35-1.md`, este relatório | novos |

## 5. M35.3-01: perda de stderr pelo supervisor

**Esclarecimento sobre a evidência da M35.2.** O experimento da M35.2 (40 de 40 execuções com 512 KB) usava um neto que fazia `process.exit(1)` **logo depois** de `stderr.write`: o **próprio escritor** descartava o que ainda não entregara ao pipe. Reproduzi isso [OBS]: com o `supervised-server.mjs` **real** e um `server.mjs` falso que **não** drena, 512 KB e 4 MB perdem o final em **10 de 10** execuções **tanto com o supervisor antigo quanto com o novo**, ou seja, a perda era do escritor, não do supervisor. Com um `server.mjs` falso que **drena** antes de sair (escrita com callback), o resultado muda:

| Servidor falso que drena | Supervisor ANTIGO (`process.exit` no `exit`) | Supervisor NOVO |
|---|---|---|
| 0, 1, 64 e 512 KB (código 1; 512 KB com código 0; 512 KB stderr + 512 KB stdout) | 0 de 20 perdas em cada | 0 de 20 |
| **4 MB** (maior que o buffer do pipe) | **3 de 20** perderam o final | **0 de 20** |
| Leitor lento (pai parado 600 ms) com 4 MB | perda detectada pelos testes em 6 de 6 execuções do mutante | sem perda |

Conclusão [OBS]: existe uma perda **real** no supervisor, mas só com saída muito grande e leitor lento; com a saída típica de falha do `server.mjs` real (poucos KB) ela não acontece. O texto "40/40 no supervisor" da M35.2 **superestimava** a perda do supervisor ao confundi-la com a do escritor. A correção é de endurecimento e não muda o retry quanto ao critério (continua `EADDRINUSE`, limite 5).
**Correção:** (1) o supervisor só sai depois de o servidor terminar **e** de seus fluxos terminarem (`close`) **e** de as escritas pendentes do próprio supervisor serem entregues, com **prazo** (nenhuma espera infinita); código de saída e semântica de sinal (`signal` sem código = 1) preservados; (2) o `boot()` do teste, ao ver o filho sair antes do READY, **espera o `close`** (até 3 s) antes de decidir e monta o erro com a saída **completa** (`logErr`) e o final dela; (3) `isPortCollision` decide sobre `logErr`, não sobre a mensagem truncada (antes um `EADDRINUSE` após os primeiros 2.000 caracteres não disparava o retry: essa é uma pequena mudança de semântica na direção do que o retry sempre pretendeu; a quantidade máxima de tentativas continua 5 e falhas que não são colisão continuam sem retry).
**Testes (M35.3-01, 16) [OBS]:** conteúdo final **exato** recebido pelo pai (comprimento e marca) com 0 B, 1 KB, 64 KB, 512 KB e 4 MB na falha de inicialização (código 1 propagado); encerramento normal (código 0, 512 KB); stdout e stderr grandes ao mesmo tempo; 4 MB com leitor lento (sem deadlock, tempo < 15 s); servidor morto por sinal (código 1); **sem espera infinita** com um neto segurando o pipe e com o pai que nunca lê (saída forçada pelo prazo, com o código do servidor); `boot()` com saída de 512 KB antes do `EADDRINUSE`, com mensagem tardia de um neto que escreve depois do `exit` do filho, e com o `EADDRINUSE` no trecho omitido da mensagem; falha que não é colisão; **EADDRINUSE real** com o `server.mjs` de produção sob o supervisor.
**Mutantes [OBS] (cópia isolada; controle sem mutação 27/27 no bloco de ciclo de vida da missão):** `S1` supervisor antigo: morto por asserção em 6 de 6 execuções (1 ou 2 falhas: o 4 MB e o leitor lento); `S2` sai direto no `close`: 2 falhas; `S3` sem prazo: 1 (tempo 5.099 ms > 3.500 ms); `S3b` sem prazo de saída forçada: 1; `S4` código perdido: 9; `S5` `boot()` sem drenar: 1; `S6` `headTail` sem o final: 2; `S7` `isPortCollision` pela mensagem truncada: 1; todos **por asserção**. **Transparência:** numa **primeira** versão dos testes `S3b`, `S5` e `S7` **sobreviviam** (0 falhas), o que gerou os testes "pai que nunca lê", "neto que escreve depois do `exit`" e "EADDRINUSE no trecho omitido"; numa **segunda** rodada, dois desses testes novos falhavam também no código correto (erro de escape no script gerado), o que tornava as "mortes" dos mutantes `S5` e `S7` **inválidas**; corrigi os testes, confirmei o controle e **refiz** a série (resultados acima são os da série válida). O mutante `L1` também teve uma primeira versão **inválida** (`ReferenceError` na cópia): reescrito, resultado na seção 8.
**Limitação:** o `exit` antes de o `close` ainda pode ocorrer; não consegui mostrar, com escritor que drena, perda no `boot()` sem o neto tardio do teste. O prazo de 5 s do supervisor pode adiar a saída em casos patológicos (pai que não lê, neto que segura o pipe); aceito.

## 6. M35.3-02: identidade de processos (R-04)

**Correções e testes [OBS]:**
1. **Campo certo do `starttime`:** o índice é 19 depois do último `)` (campo 22 menos 2). O teste compara o valor com `(uptime de /proc/uptime − process.uptime()) × CLK_TCK` (calculado por **outra via**, tolerância de 3 s) e confere que o valor é diferente dos campos vizinhos; outro teste usa dois processos iniciados com ~300 ms de diferença (diferença de ~25 a 500 ticks: campos errados dariam 0 ou valores sem relação). Mutantes `T1` (campo 21), `T1b` (campo 23) e `T7` (corte no **primeiro** `)`) mortos.
2. **`comm` com espaços e parênteses:** um filho muda `process.title` para `a) b (c 1 2 3` (confirmado em `/proc/<pid>/stat`) e o `starttime` não muda.
3. **Captura no registro, não no `kill`:** `trackPid` lê a identidade com o processo vivo; se ele morre antes, o motivo é `saiu` (uma leitura tardia daria `sem-identidade`); `snapshot()` expõe o que foi capturado. Mutante `T2` (identidade lida tarde) morto.
4. **PID reaproveitado DE VERDADE (fluxo real, sem starttime forjado):** o teste registra o processo A, mata A, usa `/proc/sys/kernel/ns_last_pid` (gravável aqui: root no container) para que o kernel entregue o **mesmo PID** a um processo novo B, confere `B.pid === A.pid` com `starttime` diferente e verifica que `killAll()` **não envia nenhum sinal** a esse número (espionagem de `process.kill`), que B segue vivo, que o motivo é `identidade-divergente` e que `onSkip` foi chamado. Executado **15 de 15** vezes sem erro e sem cair no ramo de degradação. Mutante `T3` (sem checar identidade) morto (o `SIGKILL` chegou ao número reaproveitado).
5. **Processo com identidade divergente nunca recebe sinal; registro observável:** `log.skipped` guarda `{ pid, reason }` (`sem-identidade`, `saiu`, `identidade-divergente`, `marca-ausente`); divergência e marca ausente chamam `onSkip` e o `afterEach` do arquivo escreve `[rastreador] processo N NÃO sinalizado: motivo` no stderr. Mutantes `T4` (marca ignorada), `T5` (sem alerta) e `T9` (motivo perdido) mortos.
6. **Sem /proc (fail-safe):** `procStartTime(pid, procRoot)` aceita raiz injetável; com raiz inexistente o descendente por PID **não** é sinalizado (`sem-identidade`, nenhum `kill` por número), e o filho direto continua sendo encerrado pelo handle. Mutante `T6` (sinaliza sem identidade) morto.
**Filhos diretos** continuam sendo encerrados pelo objeto `ChildProcess` (o guarda de saída vem antes do `kill`).
**Mutante equivalente declarado:** `T8` (o filho direto sinalizado por `process.kill(h.pid)` em vez de `h.kill`) **sobrevive** e é equivalente: o guarda `exitCode === null && signalCode === null` vem **antes** nos dois casos; a diferença seria só a janela de microssegundos entre o guarda e o `kill`, que não é testável.
**LIMITAÇÕES não resolvidas, declaradas:** (i) a **janela** entre a conferência da identidade e o `kill` **não foi eliminada** (sem `pidfd` no Node; a M35.2 mediu mediana de ~300 µs e máximo de ~1 ms); (ii) a identidade tem **resolução de 1 tick (10 ms)**: um PID reaproveitado **dentro do mesmo tick** teria a mesma identidade, e isso foi **reproduzido** pelo teste de reuso real quando o processo A vivia menos que um tick (por isso o teste mantém A vivo por mais de 60 ms); na natureza exigiria dar a volta em `pid_max` em ≤10 ms; (iii) a implementação **depende de Linux** (`/proc`): sem ele, descendentes por número **ficam sem sinal** (podem permanecer órfãos, mas nunca se sinaliza um processo por PID solto); (iv) o teste de reuso real exige `ns_last_pid` gravável (root/`CAP_SYS_ADMIN`); sem isso ele **não consegue provocar** o reuso, registra a causa no stderr e retorna, de forma que **não cobre** esse cenário em ambientes sem permissão (o teste de starttime forjado e o de marca continuam valendo); (v) sem evidência em macOS ou Windows.

## 7. M35.3-03 e M35.3-05

**M35.3-03 cleanup garantido [OBS]:** `afterEach(createTestCleanup({ sessions, tracker, dirs }))` executa (1) a limpeza de cada sessão, (2) o rastreador, (3) a remoção dos diretórios do teste, **cada passo mesmo que o anterior lance**; depois relança o primeiro erro (vários viram `AggregateError`). 4 testes: `runCleanupSteps` (todos os passos rodam, erro relançado, `AggregateError`, caso normal); **`cleanup()` da sessão lança**: o processo preso é encerrado, os diretórios são removidos e o erro é propagado; limpeza normal com processo já encerrado (nenhum `kill` ao que saiu) e com processo preso (timeout); identidade divergente (alerta, processo estranho intacto) e sem /proc (descendente intacto). Mutantes `C1` (para no primeiro erro), `C2` (passo do rastreador omitido), `C3` (diretórios não removidos) e `C4` (erro engolido) **mortos por asserção**. Nenhum teste sinaliza processo externo: os processos "estranhos" são filhos criados e limpos pelo próprio teste.
**M35.3-05 handler global [OBS]:** 4 testes, três em **processo separado**: listeners (`unhandledRejection`, `uncaughtException`, `uncaughtExceptionMonitor`, `rejectionHandled`, `warning`, `multipleResolves`, `beforeExit`, `exit`, sinais) **antes do import, depois do import e depois de usar** (`createAccess`, logins com logger violador, `close()`) idênticos; uma rejeição não tratada depois de importar e usar o módulo **continua derrubando o processo (código 1)** (nenhum handler a engole); logger síncrono conforme o contrato (0 falhas) e com exceção (contada) sem listener a mais; mais uma verificação no próprio processo. Mutantes `H1` (handler ao carregar o módulo), `H2` (ao criar), `H3` (`exit` ao carregar) e `H4` (`uncaughtException` ao carregar) **mortos por asserção**; antes, `H1` sobrevivia ao `access.test.js` inteiro (só os testes de processo real o matavam). Nada de assimilação, `then`, `constructor`, `Symbol.species` ou traversal foi reintroduzido; o contrato (logger síncrono que devolve `undefined`) está intacto.

## 8. M35.3-04: limites padrão (R-03)

10 testes [OBS]: tabela de produção **escrita à mão** (flights 30, calendar 6, flex 10, stays 20, gtfs 4, chat 30, roteiro 10) comparada com `DEFAULT_ROUTE_LIMITS` e com as rotas de `API_ROUTES`; para **cada rota**, um `createAppServer` **sem passar `limiters`** (o padrão de produção) responde 200 exatamente N vezes com sessão e a N+1-ésima 429; **HEAD sem sessão** em `/api/calendar` (40 pedidos, 401, handler nunca chamado) e depois 6 respostas 200 e a 7ª 429; HEAD e GET sem sessão misturados em flex e gtfs com as cotas padrão intactas. Limites de produção **não alterados**.
**Mutantes [OBS]:** `L1` calendar 6→60 dentro de `createAppServer` (primeira versão **inválida**, `ReferenceError`; refeita com a tabela explícita): 2 falhas por asserção; `L2` 401 por HEAD consome cota: 2; `L3` tabela com calendar 60: 3; `L4` limitadores desligados: 9; `L5` flex 10→11 na tabela: 3; todos **por asserção**.

## 9. Regressão [OBS] (`…/missao-35-3/val/`)

| Verificação | Resultado |
|---|---|
| Suíte completa, 3 execuções, `--exclude 'server/**' --exclude 'PobreMochileiro-Validacao/**' --exclude 'node_modules/**'` | **1.806/1.806**, 0 falhas, 0 pulados, 0 `todo`, 76 arquivos (nas 3). Referência M35.1/M35.2: 1.765; **+41 testes**, todos novos |
| Comparação por nome com a referência (`missao-35-1/val/suite-1.json`) | **0 removidos**, 41 novos: M35.3-01 16, M35.3-02 7, M35.3-03 4, M35.3-04 10, M35.3-05 4 |
| `skip`/`only`/`todo`/`skipIf`/`runIf` (regex estrito) | **0** |
| Repetições de `resilience-lifecycle.test.js` (retry de porta, concorrência, supervisor/stderr, ciclo de vida, rastreador, limpeza) | **10 de 10** (53 testes cada, 530, 0 falhas) |
| Repetições de `server-process-resilience` + `handlers-methods` + `access.test.js` | **5 de 5** (389 testes cada, 1.945, 0 falhas) |
| Sonda de colisão real de porta (3 × 100) | **0** ausências de `EADDRINUSE` |
| Sonda de saída do supervisor novo (servidor falso que drena; 7 casos × 20, 3 vezes = 420 execuções) | **0** perdas do final, código sempre o esperado |
| `npm run build` / `build:verify` | aprovados (14 marcadores) |
| `npm audit --omit=dev` | **0 vulnerabilidades** (somente leitura) |
| E2E isolado (acesso / M11 / M14 / M14.1 / M14.2), **sem** escrever em `missao-26` | **120 / 106 / 48 / 100 / 154 OK**, 0 falhas (iguais à referência) |
| 32 capturas históricas | tamanho, mtime e SHA-256 **idênticos** ao inventário da Etapa 0 |
| Processos | 0 (`resilience-child`, `supervised-server`, `server.mjs`, laços de CPU, servidor do E2E) |
| Diretórios temporários | 0 `pm-resiliencia-*` e 0 `pm-lifecycle-teste-*` criados pela missão; 7.122 diretórios históricos de `/tmp` intactos. No meu `TMPDIR` restaram **39** diretórios `pm-beta-*`, `pm-cb-*`, `pm-dist-*`, `pm-h-*`, `pm-rl-*`, `pm-st-*` (13 por suíte completa) deixados por **testes antigos do projeto** (não desta missão); não os removi (não apagar temporários) |

Comparação com a referência anterior (1.765; E2E 120/106/48/100/154; build; 0 vulnerabilidades): E2E, build, verify e audit **iguais**; testes **+41**, nenhum removido, sem regressão nem falha não explicada.

## 10. Resumo dos mutantes

| Série | Mutantes | Mortos por asserção | Sobreviventes |
|---|---|---|---|
| M35.3-01 (S1 a S7, S3b) | 8 | 8 | 0 (três sobreviveram a uma versão anterior dos testes; ver seção 5) |
| M35.3-02 (T1, T1b, T2 a T7, T9) | 9 | 9 | 0 |
| M35.3-02 `T8` | 1 | 0 | **1, equivalente declarado** |
| M35.3-03 (C1 a C4) | 4 | 4 | 0 |
| M35.3-04 (L1 a L5) | 5 | 5 | 0 |
| M35.3-05 (H1 a H4) | 4 | 4 | 0 |
Nenhum mutante morreu por timeout ou erro ambiental (classificação pela mensagem de falha: todas asserções). Cópia isolada em `…/missao-35-3/mut`; o repositório não foi usado para mutação. Não reexecutei mutantes de missões anteriores que não dependem destas mudanças.

## 11. Riscos e limitações remanescentes

- **Janela entre conferência de identidade e `kill`** (microssegundos; sem `pidfd`) e **resolução de 10 ms** da identidade: não eliminadas.
- **Só Linux** (`/proc`, `ns_last_pid`): fora dele, descendentes por PID não são sinalizados (possíveis órfãos); o teste de reuso real só prova o cenário quando `ns_last_pid` é gravável.
- **Supervisor:** saída forçada depois de até 5 s em casos patológicos; o `exit` antes do `close` ainda é possível, agora coberto.
- **Evidência da M35.2 corrigida** (seção 5): a perda de 512 KB era do escritor; no supervisor só 4 MB com leitor lento.
- **Fora do escopo e inalterados:** contrato do `safeLog` e a limitação aceita de Promise rejeitada devolvida por logger, limite global de conexões, timeouts de corpo, symlinks em `dist/`, status 600/101, getter `status` hostil, contadores de log não publicados, SIGKILL no supervisor e SIGKILL simultâneo no pai e no filho, portabilidade.
- **Capturas da M26:** versão anterior irrecuperável (seção 3).
- Independência: autoria e verificação na mesma família de modelo (Sonnet 5.5, o mesmo implementador da M34 e da M35.1), sem revisão humana nem auditoria independente desta missão.

## 12. Confirmação de ausência de operações externas

Nenhum commit, push, PR, merge, rebase, branch, tag ou stash; nenhum deploy; nada alterado no GitHub, Render, Supabase ou Cloudflare; nenhum secret ou variável de produção criado ou alterado (credenciais de teste descartáveis, em memória, nunca impressas); nenhuma chamada paga ou contratação; nenhuma dependência instalada ou atualizada, nenhum `npm audit fix`; só `npm audit` somente leitura; nenhum hook contornado (os avisos automáticos "commit and push" foram recusados); nada histórico apagado, restaurado ou sobrescrito; as 32 capturas da M26 não foram tocadas (verificadas por hash e mtime). A única escrita do `/proc/sys/kernel/ns_last_pid` (contador de PIDs do container, dentro do teste de reuso real) afeta só a numeração dos PIDs seguintes no ambiente de teste. Processos encerrados por mim: apenas os criados pelos próprios testes e scripts. `npm run build` regenerou `dist/` (ignorado pelo Git).

## 13. Encerramento

Parado aqui: **não** iniciei a M36, **não** fiz commit nem push, **não** fiz deploy. Aguardo nova autorização. **O beta permanece NO-GO.**
