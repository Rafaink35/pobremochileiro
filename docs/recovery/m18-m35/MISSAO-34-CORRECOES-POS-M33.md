# MISSÃO 34: Correções pós-auditoria da Missão 33

Documento local, **não commitado**. Só ambiente local; sem commit, push, PR, merge, rebase, deploy, dependências novas, segredos ou serviços externos. Missão de **implementação**: não declara aprovação independente. O beta continua NO-GO e este relatório não recomenda deploy.

Rótulos: **[OBS]** executado e visto nesta missão; **[EST]** inspeção estática; **[INF]** inferência; **[NV]** não validado em produção. Contagens como "8 de 8" são **observações**, não estimativas de taxa.

## 1. Resultado
| Item | Situação |
|---|---|
| **M34-01** `safeLog` com promessas nativas hostis | **CONCLUÍDO pelo Complemento (seção 13), pela opção 2 da decisão do dono: contrato síncrono/`undefined` para o logger injetado.** O tratamento descrito na seção 4 (versão original desta missão) foi **substituído**; as classes hostis NÃO foram neutralizadas e isso é uma limitação deliberadamente aceita. |
| **M34-02** ordem método/limitador | **CORRIGIDO (cobertura).** O código já estava na ordem certa; faltava o teste. 6 testes novos; o mutante X1 é morto (4 testes). |
| **M34-03** limpeza do `afterEach` e retry de porta | **CORRIGIDO.** A infraestrutura virou módulo testável com 19 testes próprios; X10 e X11 são mortos. |
| **M34-04** filho órfão | **CORRIGIDO para o pai (inclusive SIGKILL do pai) e MITIGADO no resto.** Mecanismo: pipe de `stdin` supervisionado. **Limitação declarada:** SIGKILL no **supervisor** do `server.mjs` (e não no pai) deixa o servidor-neto vivo. |
Status final (após o Complemento da seção 13): **CONCLUÍDA, com limitação deliberadamente aceita no M34-01** (nenhuma decisão pendente). Na primeira versão deste relatório o status era "parcialmente concluída, com uma decisão pendente"; a decisão foi tomada (opção 2). Os itens 02, 03 e 04 têm evidência verificável completa.

## 2. Git
| Item | Inicial | Final |
|---|---|---|
| Branch / HEAD | `feature/missao-18-a-24-controle-acesso` / `a3426174cffa601e16823209977aa645d9573323` | idênticos, **nenhum commit** |
| `git status --short` | 18 entradas (13 `M` + 5 `??`: relatórios M30 a M33 e `handlers-methods.test.js`) | as mesmas 18 + 5 arquivos novos da M34 + este relatório; 0 stashes |
| Manifesto SHA-256 | 377 arquivos, hash `2a878e8090bc669327e22c2d4b00e453f67527332c7438599742d7643dbf3f1c` | **sem este relatório**: 381 arquivos, hash `1739d6979b4bf0c695d929a3c3d43f39976759f1cb9c57ae0d9623025c2046ac` |
| `git diff HEAD` (rastreados) | `5c8e0faa0e347891a0788ba1588bee05915883f69ab7bfe3def6146c9f262e65` | `d33868f0bd85ecc77142f2a682c0d72dbfac4f43738d7c1d9da7a1dd031a5af8` |
| Cópia do estado inicial (18 arquivos) | `…/missao-34/backup/estado-inicial-m33.tar`, sha256 `2197863a3cf223282d776ca08520ab733f682202bf7bdda2c4e953480c4e5f9c` | — |
**Relatórios M30 a M33: hashes IDÊNTICOS aos do início** (não tocados nem reformatados). Preservados: os 22 `/tmp/m27*`, os `node_modules/.vite*`, `audit-m31/`, `audit-m33/`, os 7.122 `/tmp/pm-resiliencia*` antigos e todo o rascunho de missões anteriores.

## 3. Arquivos alterados na M34 (10 + este relatório)
| Arquivo | Tipo |
|---|---|
| `src/services/http/access.js` | modificado (+16/−4): `safeLog` com tratamento de promessa nativa hostil (**único código de produção alterado**; `server.mjs` não mudou) |
| `src/services/__tests__/fixtures/resilience-child.mjs` | modificado (+16/−1): modos de logger nativo hostil; encerra quando o `stdin` do pai fecha |
| `src/services/__tests__/fixtures/resilience-helpers.mjs` | **novo** (90 linhas): `freePort`, `createTmpRegistry`, `createSession` (`boot`, `bootChild`, `bootServerMjs`, `cleanup`) |
| `src/services/__tests__/fixtures/supervised-server.mjs` | **novo** (25 linhas): supervisor do `server.mjs` real |
| `src/services/__tests__/fixtures/lifecycle-parent.mjs` | **novo** (17 linhas): "pai" dos testes de ciclo de vida |
| `src/services/__tests__/resilience-lifecycle.test.js` | **novo** (212 linhas, 19 testes) |
| `src/services/__tests__/server-process-resilience.test.js` | modificado (+56/−43): usa a sessão compartilhada; testes M34-01 |
| `src/services/__tests__/handlers-methods.test.js` | modificado (+61): testes M34-02 |
| `src/services/http/__tests__/access.test.js` | modificado (+72): testes M34-01 de módulo |
| `docs/security/CONTROLE-ACESSO-BETA.md` | modificado: correção da premissa do `safeLog` e a ordem método/limitador |
| `docs/reports/MISSAO-34-CORRECOES-POS-M33.md` | **novo** (este) |

## 4. M34-01: `safeLog` e promessas nativas hostis (VERSÃO ORIGINAL, SUPERADA PELA SEÇÃO 13)
> **Aviso do Complemento:** esta seção descreve a implementação intermediária (tratar promessa nativa com `then` nativo e `constructor` próprio). Ela foi **removida do código** pelo Complemento: o texto fica preservado como registro histórico, mas **não descreve mais o comportamento atual**. Vale a seção 13.
**Causa técnica (reproduzida antes de mudar) [OBS]:** o código da M32 tratava a promessa nativa com `Promise.prototype.then.call(p, noop, fail)`. O `then` nativo executa `SpeciesConstructor` (lê `p.constructor[Symbol.species]`) **antes** de registrar a reação. Se essa leitura lança (species ou `constructor` hostil), nada é registrado e a rejeição de `p` continua "não tratada": o processo cai. Para `Proxy` sobre promessa, `types.isPromise(proxy)` é falso e `Promise.prototype.then.call(proxy)` lança `TypeError` (receptor incompatível), com o alvo rejeitado e sem tratador. Reprodução no estado anterior (`antes/M34-01-reproducao.txt`): `species-throws`, `species-throws-lvl2`, `species-not-ctor`, `ctor-getter-throws`, `proxy-rejected`, `proxy-rejected-lvl1`: **exit 1 em todos**.
**Implementação:** se a primeira tentativa lança, define-se **na própria instância hostil** uma propriedade `constructor: Promise` e repete-se **uma** vez (nada hostil é relido). Se a repetição também falha, conta-se 1 falha. O limite de profundidade (64), a detecção de ciclo e a contagem de uma falha por linha foram preservados.
**Depois (`depois/`, mesma sonda):** `species-throws`, `species-throws-lvl2`, `species-not-ctor` passam a **exit 0**; `chain-rej-4`, `chain-rej-65` e `native-resolved` seguem em 0. `ctor-getter-throws` (no sonda do auditor o `constructor` é **não configurável**), `proxy-rejected` e `proxy-rejected-lvl1` seguem em **exit 1**.
**Por que parei nessas duas classes (decisão pendente):** não existe API padrão para marcar como tratada uma promessa cujo `constructor` é uma propriedade própria não configurável que lança (toda via passa por `SpeciesConstructor` ou `PromiseResolve`, que leem `constructor`) nem para alcançar o alvo de um `Proxy` (só por internos não públicos do Node). Contornar exigiria uma política nova: **instalar `unhandledRejection` global** no processo principal (muda o comportamento de TODA rejeição não tratada do servidor), ou **exigir contratualmente** logger síncrono que não devolva objetos. **Só afeta logger injetado** (`createAccess({ log })`): o `server.mjs` de produção usa `console.log`, que devolve `undefined`. Documentei a limitação no documento de segurança e **fixei o comportamento** num teste de processo real nomeado "LIMITAÇÃO CONHECIDA (decisão pendente)" (se alguém decidir resolver, esse teste deve ser trocado de propósito).
**Testes:**
- módulo (`access.test.js`, 45 testes): 5 formas de promessa nativa hostil rejeitada, cada uma em 8 posições da cadeia (0, 1, 2, 3, 4, 10, 63 e 64): sem rejeição não tratada e **1 falha por linha**; species hostil que se resolve (0 falhas); a correção **não deixa rastro** em promessas saudáveis (sem propriedade `constructor` própria) e só a instância hostil é tocada (a classe e os protótipos não são alterados); classes **não tratáveis resolvidas** (constructor não configurável; objeto congelado com species hostil): a falha é **contada** (1 por linha) sem exceção; profundidades 1, 2, 3, 4, 10, 63, 64, 65 e 100 terminando em rejeição e em resolvida;
- processo real (`server-process-resilience.test.js`, 12 testes): 3 classes hostis tratáveis e hostil na posição 0, 1, 2, 3, 63 e 64 da cadeia: processo vivo, `healthz` 200, SIGTERM com código 0, 1 falha por linha, **sem `Unhandled`/`uncaught` no stderr**; 3 testes de limitação conhecida (o processo morre com código 1).

## 5. M34-02: ordem método/limitador
**Causa:** o código (`server.mjs`) já checava o método antes do limitador (ordem correta), mas nenhum teste a protegia: o mutante X1 (405 depois do limitador) sobrevivia; a sonda da M33 mostrava que 30 PUTs recusados e um GET depois davam **429** no mutante e 200 no original.
**Testes novos (`handlers-methods.test.js`, 6), com o limitador e os limites REAIS de produção (nada ampliado):** a) PUT/PATCH/DELETE/POST/OPTIONS em número maior que a cota de `/api/flights` (30): todos 405, handler não chamado, e o GET seguinte recebe 200; b) **métodos permitidos continuam limitados**: em `/api/flex` (limite 10), 25 PUTs (405) e depois 10 GETs 200 e o 11º **429** com `Retry-After`; c) concorrência: 40 PUTs simultâneos em `/api/calendar` (405) e depois 6 GETs 200 e o 7º 429; d) mistura simultânea de 50 PUTs e 10 POSTs em `/api/roteiro`: PUTs 405, POSTs 200, o 11º POST 429, e o PUT depois da cota esgotada continua **405 (não 429)**; e) sem sessão: 401 antes do corpo (cabeçalho prometendo 1 MB, nenhum byte, resposta em menos de 1 s) e 40 pedidos 401 não chamam o handler nem consomem cota; f) o limite de produção supostos pelo teste (30) é verificado (se mudar, o teste avisa).
**Mutação:** `X1` **morto (4 testes)**; `M34-X1c` (sem a checagem de método) morto (31); `M34-X1d` (limitador antes e 429 no lugar do 405) morto (4). `M34-X1b`: **mutante inválido** (erro de execução do próprio mutante; descartado, não conta como morto).

## 6. M34-03: limpeza do `afterEach` e retry de porta
**Causa:** a limpeza e a nova tentativa de porta viviam dentro do arquivo de teste e não eram verificadas; o teste de SIGKILL chamava `fs.rmSync` ele mesmo (tautológico); o filtro de prefixo aceitava `..` (M33-05).
**Implementação:** infraestrutura movida para `fixtures/resilience-helpers.mjs` (testável). `createTmpRegistry`: só aceita **filhos diretos** da pasta temporária, com o prefixo `pm-resiliencia-`, caminho **normalizado** (sem `..`, sem `//`, sem barra dupla final) e **sem link simbólico**, **revalidado antes de apagar**; `cleanup` apaga só o registrado; `leaked()` lista o registrado que ainda existe. `bootServerMjs`: `listen(0)`, libera, usa; repete **até 5** vezes se o filho sair com `EADDRINUSE`, não repete outras falhas. O arquivo principal agora tem `afterAll` que **falha a suíte** se sobrar diretório registrado ou filho vivo (cobre também a remoção do hook).
**Testes (`resilience-lifecycle.test.js`, 11 testes):** limpeza após sucesso, falha e exceção; isolamento entre dois registros na mesma pasta; **não remove** diretório histórico ou de outro processo com o mesmo prefixo, nem arquivo solto; recusa de 18 caminhos fora do escopo (fora da pasta, subdiretório, prefixo errado, `..`, `//`, barra dupla final, relativo, link simbólico, pasta-base, `/`, vazio, não texto), e o conteúdo apontado por um link nunca é apagado; link trocado **depois** do registro não leva a limpeza para fora; **colisão REAL de porta** (o teste ocupa a porta, o `server.mjs` sai com `EADDRINUSE`): nova tentativa com outra porta e o servidor responde; colisão **permanente** termina em exatamente 5 tentativas com erro `EADDRINUSE`, sem órfãos e com a porta alheia intacta; limite configurável (2); falha que não é colisão não é repetida (1 tentativa); 4 inicializações **concorrentes** com portas distintas.
**Mutação:** `X10` (limpeza sem `rmSync`) **morto (5)**; `X11` (sem retry) **morto (2)**; `M34-R2` (sem checar link), `R3` (apaga tudo com o prefixo), `R4` (qualquer prefixo), `R5` (aceita subdiretórios), `R6` (`leaked()` sempre vazio) e `R8` (repete falhas que não são colisão) mortos por asserção; `M34-R1` (aceita `..`/não normalizado) **sobreviveu na primeira rodada** e **não era equivalente**: uma sonda exaustiva (265.716 caminhos) mostrou 26 diferenças, todas com barras duplas **no fim**; acrescentei esses casos e o mutante passou a ser morto; `M34-R7` (limite ignorado): detectado por **travamento/timeout** do teste (detecção não específica).

## 7. M34-04: processo filho órfão
**Causa (reproduzida) [OBS]:** o pai (o worker do Vitest) iniciava os filhos com `stdin` ignorado; se o pai morria, nada avisava os filhos. Interrompendo o Vitest **com um filho vivo** (`interrompe-vitest2.sh`), no estado anterior: **SIGINT, SIGTERM e SIGKILL deixaram 1 filho vivo cada** (`antes/`).
**Quem cria, monitora e encerra:** a sessão (`createSession`) cria; antes ninguém monitorava; agora o **fim do pipe** monitora e o próprio filho/supervisor encerra.
**Implementação (sem polling, sem grupo de processos, sem matar PID alheio):** todo filho nasce com `stdin` em **pipe** cujo lado de escrita fica só com o pai. Se o pai morre **por qualquer causa, inclusive SIGKILL (que não pode ser interceptado)**, o kernel fecha o pipe e o filho recebe EOF: (a) o filho do fixture chama o mesmo `stop` do SIGTERM e o `exit` remove o diretório temporário; (b) o `server.mjs` real roda sob `supervised-server.mjs`, que mata o servidor e sai. `cleanup()` usa EOF primeiro e `SIGKILL` só como último recurso, apenas para filhos da própria sessão. O supervisor também repassa SIGTERM/SIGINT e o código de saída, e fecha o leitor do stdout do servidor por comando (EPIPE) em vez de um `sleep`.
**Testes de ciclo de vida (`resilience-lifecycle.test.js`, 8 testes; estado REAL de PIDs, portas e diretórios):** com o pai vivo: filho e servidor vivos, servidor-neto, diretório existe (controle); **encerramento normal** (código 0); **falha do pai** (exceção não capturada, sem nenhuma limpeza do pai); **SIGINT**, **SIGTERM** e **SIGKILL no pai**; em todos: PIDs do filho, do supervisor e do servidor **mortos**, portas **fechadas**, diretório **removido**; **paralelo**: 3 pais, SIGKILL em um mata só os filhos dele, os outros e um **processo alheio** continuam vivos e respondendo, depois cada um termina e nada sobra; nenhum `server.mjs`/supervisor/filho marcado sobrevive.
**Evidência com o Vitest real (sinal enviado aos processos do Vitest com filhos vivos):**
| Sinal | Antes (filhos vivos 10 s depois) | Depois |
|---|---|---|
| SIGINT | 1 | **0** (e 0 diretórios) |
| SIGTERM | 1 | **0** (e 0 diretórios) |
| SIGKILL | 1 | **0** (e 0 diretórios) |
(2 filhos vivos no instante do sinal na execução nova.)
**Mutação:** `M34-L1` (filho sem EOF) morto (por teste nominal de ciclo de vida, `waitFor`), `L2` (supervisor sem supervisão) morto, `L3` (supervisor sai sem matar o servidor) morto, `L4` (`cleanup` com SIGKILL no supervisor, vazando o servidor-neto) morto, `L5` (filho com `stdin` ignorado) morto.
**LIMITAÇÃO DECLARADA (não inventei garantia):** (i) **SIGKILL no PRÓPRIO supervisor** (e não no pai) deixa o servidor-neto vivo: o servidor de produção não pode ser alterado para vigiar o `stdin`. Esse cenário **aconteceu de verdade** durante o desenvolvimento (uma versão intermediária de `cleanup()` matava o supervisor com SIGKILL e vazou 6 servidores; o teste de ciclo de vida o revelou e a versão final usa EOF primeiro); (ii) a garantia vale quando o **pipe fecha** (morte do pai); se o pai ficar vivo e travado, os filhos vivem; (iii) o mecanismo usa `stdin` em pipe e `process.kill(pid, 0)`; **só foi verificado em Linux**; (iv) se o ambiente matar o pai **e** os filhos com SIGKILL ao mesmo tempo, o fixture não tem como limpar o diretório (o filho morre sem executar `exit`).

## 8. Testes e regressão [OBS] (logs em `…/missao-34/validacao/`)
| Verificação | Resultado |
|---|---|
| Testes novos contra o **estado anterior** (código da M33, mesma suíte nova) | **51 falharam**, todos de M34-01 (9 de processo real e 42 de módulo); M34-02/03/04 **passam** no estado anterior (código já correto ou infraestrutura nova): a prova de que protegem vem da mutação (seções 5 a 7) e da medição de órfãos (seção 7) |
| Suíte completa | **1.835 testes em 76 arquivos, 1.835 aprovados, 0 falhas, 0 pulados, 0 `todo`; 3 execuções finais** (baseline da M33: 1.753 em 75) |
| Uma execução anterior | houve **1 falha em 1.835** (`suite-1.json`, preservado): um teste novo meu (4 `bootServerMjs` simultâneos) assumia que a porta do servidor-neto fecha na hora que o supervisor sai; o neto morre de forma assíncrona. Corrigi o teste para **esperar** o fechamento (as asserções finais são as mesmas) e as 3 execuções seguintes passaram |
| Por nome | baseline 1.081: **0 ausentes**; M33 (1.753): **2 nomes mudaram** (testes de M32-06 reescritos: o do SIGKILL deixou de ser tautológico) e **82 testes novos** (1.753 + 82 = 1.835) |
| `skip`/`only`/`todo`/`skipIf`/`runIf` | **0** |
| `npm run build` / `build:verify` | aprovados (14 marcadores) |
| `npm audit --omit=dev` | **0** vulnerabilidades (completo: 3 em dependências de **desenvolvimento**, inalterado; nada atualizado) |
| E2E de acesso | **120 OK, 0 falhas** |
| E2E regressões | **M11 106, M14 48, M14.1 100, M14.2 154 OK, 0 falhas** |
| 8 execuções seguidas dos 3 arquivos de processo real, ciclo de vida e métodos (164 testes cada; JSON guardado) | **8 de 8 aprovadas (1.312 testes, 0 falhas)**; depois: 0 `pm-resiliencia-*` e 0 processos filhos; observação, não taxa |
| Após 3 suítes completas e as 8 execuções | **0** diretórios `pm-resiliencia-*` e **0** processos filhos (com `TMPDIR` isolado) |

### Alterações em testes existentes (transparência)
- `M32-06` (2 testes): o do SIGKILL passou a usar a **mesma `cleanup()`** do hook (antes chamava `fs.rmSync`); o outro foi apenas renomeado junto com o `describe`.
- Testes de EPIPE: `child.stdout.destroy()` foi trocado por comando ao supervisor (`DESTROY_STDOUT`) com `waitFor` do evento, no lugar de `setTimeout` de 200/100 ms; as asserções são as mesmas.
- Todos os filhos agora nascem com `stdin` em pipe e `afterEach` usa `session.cleanup()`; `afterAll` ganhou a verificação de vazamento (mais estrito).
- Nenhum teste excluído, ignorado ou enfraquecido.

## 9. Mutantes: resumo
27 mutantes definidos para M34 (cópia isolada; controle sem mutação aprovado):
- **24 mortos por asserção** (22 na primeira rodada e 2, `S4` e `R1`, depois de eu acrescentar testes);
- **2 detectados de forma não específica**: `R7` (timeout) e `L1` (condição de `waitFor` não atingida);
- **1 inválido** (`X1b`), descartado;
- **0 sobreviventes** ao final.
**Não executado:** o mutante "retry sem limite nenhum" (laço infinito por desenho; `R7` é a variante limitada a 1.000 tentativas). Mutantes das Missões 24 a 33 não relacionados a esta missão não foram reexecutados. Durante a mutação vazaram servidores (`server.mjs` órfãos dos mutantes `L2` a `L4`, por construção); **encerrei só esses processos**, na cópia de mutação.

## 10. Achados não resolvidos e riscos residuais
- **M34-01:** a decisão pendente foi tomada pelo dono (opção 2, seção 13). Permanece como **limitação deliberadamente aceita**: logger injetado que viola o contrato com Promise rejeitada (inclusive `constructor` não configurável que lança e `Proxy` sobre promessa rejeitada) derruba o processo; sem garantia de neutralização.
- **M34-04:** SIGKILL no supervisor deixa o servidor-neto; só Linux verificado; mortes simultâneas de pai e filhos não limpam o diretório.
- Mutantes e testes ainda dependem de esperas por condição com prazo (`waitFor`), não de tempo fixo; sob inanição extrema podem estourar o prazo (observado nas auditorias anteriores, não nesta missão).
- Itens fora do escopo e inalterados: symlinks em `dist/`, conexões parciais e limite global de conexões, status 600/101, getter `status` hostil, contadores não publicados, vulnerabilidades de dependências de desenvolvimento, Render/Cloudflare/HTTPS/celulares **[NV]**.
- Independência: autoria e verificação na mesma família de modelo, sem revisão humana.

## 11. Confirmação de ausência de ações externas
Nenhum commit, push, PR, merge, rebase, cherry-pick, branch, tag ou stash; nenhum deploy; nada alterado no GitHub, Render, Supabase ou Cloudflare; nenhum secret criado ou alterado (credenciais descartáveis, em memória, nunca impressas; só `127.0.0.1`); nenhuma dependência instalada ou atualizada, nenhum `npm audit fix`; nenhum hook contornado (os avisos automáticos de "commit and push" não foram atendidos); nada apagado fora do escopo. Um comando meu foi **bloqueado pela verificação de segurança** (um `rm -rf` com variável dentro de um script); não o contornei: refiz o script sem nenhuma remoção. Únicos processos encerrados por mim: órfãos criados por esta própria missão (6 servidores de uma versão intermediária do `cleanup`, 15 servidores de mutantes e 1 laço preso na primeira medição, todos com `TMPDIR` desta missão). Única comunicação externa: `npm audit` (somente leitura). Artefatos temporários só no rascunho da sessão (`…/missao-34/`), fora do repositório; `npm run build` gerou `dist/` (ignorado pelo Git).

## 12. Encerramento (da versão original; ver a seção 13 para o encerramento atual)
Parado aqui, conforme a autorização: **não** iniciei a M35, **não** fiz commit e **não** recomendo deploy. Aguardava nova autorização e a decisão sobre o M34-01 (tomada depois: seção 13).

## 13. COMPLEMENTO: formalização do contrato do logger (conclusão do M34-01)
Alteração deste relatório: foram corrigidos **apenas** o status da seção 1, o título/aviso da seção 4, o primeiro item da seção 10 e a seção 12, que ainda diziam "decisão pendente"; o restante (seções 2, 3, 5 a 9 e 11) foi **preservado como estava** e descreve a primeira versão da missão. Onde houver conflito, **vale esta seção**. Relatórios M30 a M33 não foram tocados (hashes idênticos).

### 13.1 Decisão e autorização
O dono decidiu pela **opção 2**: exigir contratualmente logger síncrono que devolve `undefined`. Autorização restrita à conclusão do M34-01 (sem commit, push, PR, merge, rebase, deploy ou ação externa). **Não** foi instalado `unhandledRejection` global.

### 13.2 Estado inicial do Complemento (conferido antes de alterar qualquer arquivo)
Branch `feature/missao-18-a-24-controle-acesso`, HEAD `a3426174cffa601e16823209977aa645d9573323` (idênticos aos esperados), 23 entradas em `git status --short`, 0 stashes, `git diff HEAD` `d33868f0bd85ecc77142f2a682c0d72dbfac4f43738d7c1d9da7a1dd031a5af8`, manifesto SHA-256 dos arquivos rastreados `a3727286112a3bf7d4ec5a544d9a1d4ece80e68c3e4541d05e91b54ca9df22fc`. Hashes (16 primeiros caracteres) dos relatórios: M30 `2292c2743662d535`, M31 `2e9c3b6407b2dcfa`, M32 `080325e4d9d2a6d8`, M33 `57659e648e460c35`. Nenhuma divergência; todas as alterações locais anteriores foram preservadas.

### 13.3 Contrato final do logger injetado em `createAccess({ log })`
1. Executa de forma **síncrona**. 2. Devolve **exatamente `undefined`**. 3. Não devolve Promise, thenable, `Proxy` nem qualquer outro objeto ou valor. 4. Não delega a conclusão do registro a trabalho assíncrono. 5. É **dependência confiável** fornecida pelo código chamador. O logger padrão de produção continua sendo `console.log` (devolve `undefined`).

### 13.4 Alteração de produção (menor possível; só `src/services/http/access.js`, +11/−5 em relação ao HEAD)
`safeLog` agora é:
```js
const safeLog = (e) => {
  try {
    if (log(e) !== undefined) logFailures += 1; // violação do contrato: contada, sem inspecionar o valor
  } catch { logFailures += 1; }
};
```
- **Removidos** o percurso de cadeias de thenables, o `LOG_THENABLE_MAX_DEPTH`, o tratamento de promessa nativa (`Promise.prototype.then.call`, definição de `constructor` própria) e o import de `util.types`.
- O valor devolvido é **só comparado por identidade com `undefined`**: nenhuma leitura de `then`, `constructor` ou `Symbol.species`; nenhum `await`, `Promise.resolve` ou `then`; nenhum mecanismo de inspeção de objetos hostis; nenhum listener global.
- Exceção síncrona: política existente preservada (linha perdida, uma tentativa, contada). Uma falha por linha (violação e exceção são excludentes; o resumo agregado também conta uma).
- Comentário do contrato no código e na documentação dos limites (`LIMITS`). `server.mjs` não foi alterado.

### 13.5 Limitação deliberadamente aceita (sem eufemismo)
**Nada neutraliza um logger que viola o contrato com Promise rejeitada.** A comparação com `undefined` apenas classifica e conta a violação; se o objeto devolvido for uma Promise rejeitada que ninguém trata (inclusive hostil: `constructor` próprio não configurável que lança, `Proxy` sobre promessa rejeitada, `Symbol.species` hostil), a rejeição segue não tratada e, com o comportamento padrão do Node, **derruba o processo**. Não há garantia sobre efeitos assíncronos de callbacks que violam o contrato. O `server.mjs` de produção usa `console.log` e não é afetado; só um chamador que injeta um logger defeituoso é. Um logger que bloqueia (laço síncrono) continua fora do alcance.

### 13.6 Testes (mapeamento para os 10 itens pedidos)
Módulo (`access.test.js`, descrição "M34-01 (contrato do logger)", 20 testes), mais os testes 8 e 9 reescritos de "F-L1":
| Item | Teste |
|---|---|
| 1 síncrono, `undefined` | 1 e 1b (5 linhas, 0 falhas; bloco sem `return` e `void`) |
| 2 string | 2 (inclui string vazia) e 2b (`null`, `0`, `false`, número, símbolo, bigint) |
| 3 objeto comum | 3 (objeto e array), **3b** (um `Proxy` que registra qualquer armadilha não recebe NENHUMA) e **3c** (getters `then`, `constructor`, `Symbol.toPrimitive`, `Symbol.species`, `toString` nunca lidos) |
| 4 declarado `async` | 4 |
| 5 Promise resolvida | 5 (nenhum `then` registrado pelo módulo) |
| 6 Promise rejeitada | 6 e 6b: **violação do contrato; o tratamento da rejeição é feito pelo PRÓPRIO teste antes de devolver**; o módulo não registra nenhum `then` nem garante neutralização |
| 7 thenable | 7 (getter e método de `then` nunca lidos nem chamados), 7b (cadeia e ciclo não percorridos), 7c (Promise nativa hostil resolvida: `species` não lido, sem `constructor` próprio criado), 7d (`constructor` não configurável: getter não lido) |
| 8 exceção síncrona | 8 (valores lançados: `Error`, `null`, `undefined`, texto, `0`), 8b (uma falha por linha, resumo agregado conta uma) e F-L1 1 a 7 (preservados) |
| 9 `console.log` | 9 (logger padrão: uma linha JSON `{ tag: "acesso", ... }` via `console.log`, 0 falhas) e 9b (o `console.log` real devolve `undefined`) |
| 10 listeners globais | 10 (`unhandledRejection`, `uncaughtException`, `uncaughtExceptionMonitor`, `rejectionHandled` e `warning`: mesma quantidade e mesmas funções antes e depois de criar, usar 25 logins e fechar) |
Processo real (`server-process-resilience.test.js`, isolado do runner): bloco "contrato do logger" (9 testes: 8 violações cuja rejeição, quando existe, é tratada pelo fixture, e o controle que cumpre o contrato): processo vivo, `healthz` 200, SIGTERM com 0, **uma falha por linha**, nada de `Unhandled`/`uncaught`, e nenhum `GETTER-READ`/`THEN-CALLED`/`SPECIES-READ` no stderr; bloco **"LIMITAÇÃO ACEITA"** (3 testes que **continuam fixando** que `constructor` não configurável que lança, `Proxy` sobre promessa rejeitada e (acréscimo) Promise rejeitada comum derrubam o processo, código 1). Nenhum teste depende de uma rejeição escapar dentro do runner.

### 13.7 Testes existentes removidos ou reescritos (transparência)
Contagem: **1.835 → 1.749** (76 arquivos nos dois). Por nome: **121 nomes deixaram de existir e 35 nomes novos**. Todos pertencem aos blocos de logger e testavam o comportamento que o contrato **removeu de propósito**:
- 118 testes de **tratamento de thenables e promessas** (M30-A2 de módulo e de processo, M32-03/M32-05 (1) de módulo e de processo, M34-01 de módulo e de processo): cadeias até 100.000 níveis, ciclos, `LOG_THENABLE_MAX_DEPTH`, promessas nativas hostis tratadas, posições da cadeia. Seu objetivo era provar uma neutralização que a decisão do dono deixou de prometer; manter esses testes exigiria manter a inspeção de objetos devolvidos, que o contrato proíbe.
- 3 testes **reescritos**: F-L1 8 e 9 (logger `async` e thenable com getter hostil: agora "violação contada, sem aguardar nem ler") e o rótulo do M28-A1/A2 do logger que devolve promessa rejeitada (agora tratado pelo fixture).
- Os testes de processo real das duas classes hostis (3 antes: `constructor` não configurável, `Proxy`, `Proxy` no nível 1) viraram os 3 de "LIMITAÇÃO ACEITA"; o "Proxy no nível 1" deixou de existir porque o módulo **não chama mais `then`** (o `Proxy` nem chega a ser criado). Em seu lugar entrou a Promise rejeitada comum.
- A cobertura **de segurança** (login, filas, limites, sessão, cookies, segredos, processo real de arquivos, EPIPE, ciclo de vida) **não foi tocada**; nenhum `skip`/`only`/`todo`.

### 13.8 Regressão [OBS] (logs em `…/missao-34-complemento/`)
| Verificação | Resultado |
|---|---|
| Testes do módulo (`access.test.js`) | 241/241 |
| Processo real (`server-process-resilience.test.js`) | 39/39 |
| Suíte completa, **3 execuções** com `--exclude 'server/**' --exclude 'PobreMochileiro-Validacao/**' --exclude 'node_modules/**'` (o mesmo comando das execuções anteriores) | **1.749/1.749, 0 falhas, 0 pulados, 0 `todo`, 76 arquivos** (nas 3) |
| Execução SEM `--exclude 'server/**'` | `server/__tests__/server.test.js` (pasta `server/` local, ignorada via `.git/info/exclude`, de 29/10, **fora do escopo e não alterada**) tem **1 falha preexistente** (`safePath('/../segredo-pm.txt')` devolve caminho dentro da raiz em vez de `null`; o caminho nunca sai da raiz). Registrado como achado fora de escopo; não tem relação com esta missão e o baseline sempre excluiu essa pasta |
| `npm run build` / `build:verify` | aprovados (14 marcadores) |
| `npm audit --omit=dev` | 0 vulnerabilidades (somente leitura) |
| E2E de acesso | 120 OK, 0 falhas |
| E2E M11 / M14 / M14.1 / M14.2 | 106 / 48 / 100 / 154 OK, 0 falhas |
| Resíduos | 0 `pm-resiliencia-*` nem processos filhos; os 7.122 diretórios históricos de `/tmp` intactos |
| Comparação com o baseline informado (1.835; E2E 120/106/48/100/154; build; 0 vulnerabilidades) | E2E, build e audit **iguais**; a contagem de testes **caiu pelo motivo da seção 13.7** |

### 13.9 Mutantes do contrato (cópia isolada `…/missao-34-complemento/mut`, só `access.test.js`)
8 mutantes de `safeLog`, **todos mortos por asserção** (nenhum sobrevivente): sem contar violação (16 testes), lendo `then` do retorno (4), assimilando com `Promise.resolve` (9), contando em dobro (16), checagem por "truthy" (2), aceitando `null` (1), aceitando só objetos (3) e instalando `unhandledRejection` global (1). Não reexecutei os demais mutantes das missões anteriores (os de limitador, retry de porta e ciclo de vida não dependem do `safeLog`).

### 13.10 Confirmações
- **Nenhum handler global foi instalado** (`unhandledRejection`, `uncaughtException` ou outro): confirmado pelo teste 10 e pelo mutante que o instala, que é morto.
- Nenhum commit, push, PR, merge, rebase, deploy, stash, serviço externo, segredo, dependência ou `npm audit fix`; só `npm audit` somente leitura. Relatórios M30 a M33 inalterados. Nada histórico apagado.

### 13.11 Estado Git e hashes finais
Branch `feature/missao-18-a-24-controle-acesso`, HEAD `a3426174cffa601e16823209977aa645d9573323` (sem commit novo), 0 stashes, `git diff HEAD` (rastreados; 13 arquivos, +659/−96) `b6f63600efac04437b8eb6e185d5a71c087ac4751fd61c50c6e968213b3097f3`, manifesto dos arquivos **rastreados** `9067787ba214123b09c252cb1ab90234d74b5251d766c916d828187b852c92bd`, manifesto de **381** arquivos (rastreados e não ignorados, **sem este relatório**; lista `sha256sum` em ordem de caminho, hash da lista) `fb0d3e1e1fb1dc933d17685bd91c83fd0da178c2f433e7e83e902424469d40b6`. Relatórios M30 a M33: `2292c274…`, `2e9c3b64…`, `080325e4…`, `57659e64…` (idênticos). O método do manifesto de 381 arquivos aqui é o descrito; não é garantido que coincida byte a byte com o método da primeira versão desta seção 2.

### 13.12 Encerramento
M34-01 **concluído**: o contrato está documentado (`docs/security/CONTROLE-ACESSO-BETA.md`, comentários do código) e os testes demonstram seu comportamento. Parado aqui: **não** iniciei a M35, **não** fiz commit nem push, **não** fiz deploy, **não** limpei artefatos históricos, **não** alterei serviço externo. Aguardo nova autorização. **O beta permanece NO-GO.**
