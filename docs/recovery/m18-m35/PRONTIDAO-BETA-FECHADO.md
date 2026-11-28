# Prontidão para o beta fechado (checkpoint de consolidação, 20/11/2026)

Documento local, **não commitado**, **não publicado**. **Não autoriza** commit, push, deploy, convite nem abertura do beta. Consolida o que já foi produzido nas missões 10 a 35.4; **não reabre auditorias**, não corrige código e não altera nenhum serviço externo. Foi escrito com leitura de arquivos do repositório, do Git local e do remoto (somente leitura) e de um registro de tarefas (Trello, só busca).

Rótulos: **[FATO]** verificado agora ou citado de relatório com evidência; **[PENDÊNCIA]** depende de pessoa, decisão ou ação externa; **[RECOMENDAÇÃO]** sugestão minha, não decisão. "Responsáveis" são papéis; nenhum nome foi decidido.

## 0. Parecer

**NO-GO.** O beta fechado **não deve ser aberto hoje**. O **código** está num patamar defensável (seção 2), mas os bloqueadores do beta fechado **não são de código**: a produção ainda não roda esta versão, o trabalho está só neste container, não há responsáveis nomeados, controlador e contato, nem revisão jurídica, e nada operacional foi validado no ambiente real. O parecer vira **GO COM RESSALVAS** quando os 8 bloqueadores da seção 4 estiverem fechados com evidência (menor caminho na seção 6); vira **GO** só com todos os critérios C-01 a C-17 do projeto atendidos.

## 1. Estado da M36 e do projeto (Etapa 1)

### 1.1 M36: objetivo e escopo original
**[FATO] Não existe definição de M36 em lugar nenhum a que eu tenha acesso.** Procurei: no repositório (nenhum arquivo cita um escopo de M36; todos os relatórios M35 a M35.4 dizem apenas "não iniciei a M36"), no histórico desta sessão (nenhum prompt de M36 foi recebido; em toda a sessão "M36" só aparece como proibição de iniciar) e no Trello (busca "M36": 0 cartões). **Não posso informar o escopo original, o que foi executado dele nem o que está pendente**: nada foi executado sob esse nome. **[PENDÊNCIA]** se a M36 tem escopo definido em outro lugar, preciso que me seja informado. Este checkpoint cobre o que foi pedido nele (consolidação e prontidão).

### 1.2 O que foi executado (missões 10 a 35.4) [FATO, relatórios em `docs/reports/`]
- **M10 a M16:** auditoria de prontidão, hardening do beta fechado, fechamento, governança pré-release, correção F-1 (afiliados desligados), links externos, plano operacional, preservação.
- **M17 a M24:** arquitetura e implementação do **controle de acesso individual** (login com senha `scrypt`, sessão em cookie assinado, revogação, CLI de convites), três ciclos de auditoria e correção.
- **M26 a M35.4:** correções finais e quatro rodadas de auditoria independente (M27, M29, M31, M33, M35, M35.2, M35.4, todas por Opus 5.5; implementador Sonnet 5.5): resiliência do servidor (logger, stdout, EPIPE, arquivos estáticos, métodos HTTP e limitador), contrato síncrono do logger (decisão do dono, opção 2), infraestrutura de testes de processo real (limpeza, retry de porta, filhos órfãos, identidade de processos). Vereditos: M29, M31, M33, M35, M35.2 e M35.4 = **APROVADO COM RESSALVAS** (todos sobre o código, **nunca** sobre deploy ou beta).
- **Ações externas executadas em todo o ciclo:** nenhuma de commit para o remoto, deploy, Render, Supabase ou secrets (confirmado em cada relatório).

### 1.3 Pendente [FATO + PENDÊNCIA]
Tudo o que depende de pessoas e do ambiente real (seções 3 e 4). Em código: nada bloqueante foi deixado aberto pelas auditorias; restam itens baixos e informativos (seção 2).

### 1.4 Alterações e arquivos envolvidos [FATO]
- **Já commitado localmente (não publicado):** `a342617 chore(security): preserve M28 fixes and M29 audit` e os commits anteriores da branch.
- **Não commitado (trabalho das M30 a M35.4):** 13 arquivos rastreados modificados e 17 não rastreados no `git status` (contagem antes de este relatório existir). Produção: `server.mjs`, `src/services/http/access.js` (logger síncrono), documentação `docs/security/CONTROLE-ACESSO-BETA.md`. Testes e fixtures: `access.test.js`, `handlers-methods.test.js`, `server-process-resilience.test.js`, `resilience-lifecycle.test.js`, `resilience-helpers.mjs`, `supervised-server.mjs`, `lifecycle-parent.mjs`, `resilience-child.mjs`. Relatórios: `MISSAO-30` a `MISSAO-35-4`, errata da M35.1 e inventário das capturas.

### 1.5 Testes e evidências disponíveis [FATO, reproduzidos pelo auditor da M35.4 e pela M35.3]
Suíte **1.806/1.806** (76 arquivos, 0 pulados, 0 `todo`), repetida; E2E de acesso e regressões **120 / 106 / 48 / 100 / 154**, 0 falhas; `build` e `build:verify` aprovados; `npm audit --omit=dev`: **0 vulnerabilidades** (completo: 3, só em ferramentas de desenvolvimento). A única falha conhecida na árvore é um teste da pasta local `server/` (ignorada pelo Git, legada, fora da suíte versionada).

### 1.6 Estado do Git [FATO, verificado agora]
- Branch `feature/missao-18-a-24-controle-acesso`, HEAD `a3426174cffa601e16823209977aa645d9573323`, 0 stashes, `git diff HEAD` `947a8b012a1afa60bfb4a1037fb1b6aa7848179a7179e834a3c9b5f29a7c31c9` (sem mudança desde a M35.3).
- **Remoto (somente leitura):** `origin` = `Rafaink35/pobremochileiro` tem só `main` (`9614ea6`, a versão antiga), `claude/brave-faraday-iufng4` (`a89c3a7`) e `claude/funny-knuth-g9fnn4`. `a89c3a7` é ancestral do HEAD e está **62 commits atrás**; `origin/main` está **79 commits atrás**. **Nenhum trabalho das missões 11 a 35.4 está publicado**: ele existe só neste container (mais as alterações não commitadas). O outro repositório de escopo (`rafaeljesus-ship-it/pobremochileiro`) tem só a branch `claude/loving-lovelace-tpyhjt`.

## 2. Consolidação de segurança, M30 a M35.4 (Etapa 2)

**Resumo [FATO]:** nenhuma auditoria desde a M31 reportou achado **Crítico** ou **Alto** aberto. A M33 diz: "Não há achado CRÍTICO, ALTO ou MÉDIO" no escopo da M32; a M35.4: "Não encontrei achado de severidade Alta nem Média" (novo). Os achados das rodadas M27 e M29 foram corrigidos na M28 e na M30 e reauditados (M29 e M31 aprovadas com ressalvas); **não reconferi aqui a severidade original de cada um**, só que nenhum consta aberto nas auditorias seguintes. Os achados abertos são os da tabela abaixo.

| Categoria | Item (origem) | Situação | Bloqueia o beta? | Justificativa |
|---|---|---|---|---|
| **Crítico/Alto** | nenhum aberto | corrigidos e reauditados | **Não** | M33, M35 e M35.4 sem Alta/Crítica; **vale só para o código, não para o ambiente real** |
| **Médio** | R-01: logger injetado que devolve Promise rejeitada derruba o processo (M33-01/M35) | **limitação aceita** pelo dono (contrato síncrono, `undefined`) | **Não** | só quem controla o código chamador a explora; a produção usa `console.log` |
| **Médio** | R-14: sem limite global de conexões (`maxConnections`) (M31/M33/M35) | aberto, documentado | **Não (aceitável com ressalva)** | esgotamento por muitos clientes; beta de 3 a 5 pessoas, 1 instância; **[PENDÊNCIA]** confirmar proteção da borda (Cloudflare/Render) |
| **Médio** | R-15: corpos lentos em métodos permitidos (M33 §H) | aberto, documentado | **Não** | alcança só `chat`/`roteiro`, que ficam **desligados no beta** (404 sem ler o corpo, M33) |
| **Médio (design)** | F-4: restaurar a configuração inteira revive sessões ainda válidas (`CONTROLE-ACESSO-BETA.md` §4) | impossibilidade formal documentada | **Não (aceitável com ressalva)** | mitigação: modo estrito para **uma** instância, TTL curto, procedimento de não restaurar configuração antiga |
| **Baixo** | R-02, R-06: SIGKILL no supervisor / no pai e no filho deixa órfão ou diretório (M34/M35) | limitação declarada, **só infraestrutura de teste** | **Não** | não existe no servidor de produção |
| **Baixo** | R-11: symlink em `dist/` (M29-12/M31-09) | aberto | **Não** | exige escrita no disco do servidor |
| **Baixo** | R-12, R-13: status 600/101 e getter `status` hostil vindos de handler (M29) | aberto | **Não** | exige handler defeituoso; vira 500 ou conexão derrubada |
| **Baixo** | R-16: contadores de falha não publicados (M29-09/M31-15) | aberto, documentado | **Não** | falha de log fica silenciosa; ver monitoramento (seção 3) |
| **Baixo** | R-17: arquivo reescrito durante a leitura (M31-10) | tratado (M30/M32), testes aprovados | **Não** | exige escrita em `dist/` |
| **Baixo** | N-01 a N-07 (M35.4): testes que passam sem cobrir reuso de PID, truncamento silencioso do supervisor, lacunas de teste da limpeza, de `globalMax`, de handler global | abertos, **só testes** | **Não** | nenhum afeta o servidor; recomenda-se tratá-los **depois**, fora do caminho do beta |
| **Informativo** | R-07 (só Linux nos testes), R-09, R-10, R-18, I-01 a I-07, M33-05/06/09, M31-12 (diretórios `pm-*` em `/tmp`: 7.122, ~627 MB) | abertos | **Não** | sem impacto no beta; a limpeza de `/tmp` do container não é do produto |
| **Dependências** | 3 vulnerabilidades (2 críticas `tinypool`, 1 moderada `@vitest/mocker`) **só em desenvolvimento**; `--omit=dev`: 0 | aberto (T-01 pendente de autorização) | **Não** | não chegam à produção |
| **Limitações aceitas** | senha de segredo: filtro não detecta geradores previsíveis (M31-14); restauração de configuração; reuso de PID no mesmo tick; janela de microssegundos do rastreador de teste; só Linux | documentadas | **Não** | todas explicitadas nos relatórios |

**Medidas de mitigação existentes [FATO]:** gate de login **antes de qualquer rota** (falha fechada: 503 com configuração ausente/ inválida, exceto `/healthz`); senha com `scrypt`; cookie de sessão assinado, validade absoluta (12 h padrão), revogação por `sv`/hash/segredo/piso; modo estrito por instância; limite por rota e por cliente com 429 (flights 30, calendar 6, flex 10, gtfs 4, stays 20, chat 30, roteiro 10 por minuto), com a checagem de método (405) **antes** do limitador e 401 que **não** consome cota (testado em M34/M35.1/M35.3); `x-robots-tag: noindex` e `robots.txt`; corpo ≤ 1 MB; rotas de IA, afiliados, Comunidade, Perfil e Chat **desligados** no beta; logs sem segredos e com limite/agregação; guarda de EPIPE; tratamento de erro de handler sem derrubar o processo; sem Supabase real no beta. **O que não está provado:** nada disso foi validado **no ambiente real da Render** (o próprio documento de acesso diz "não validado em ambiente real").

## 3. Prontidão operacional para o beta fechado (Etapa 3)

Base: `docs/release/` (Missões 13 a 16, estado de 16/11) **atualizado pelo que mudou depois**. Fatos novos desde 16/11: o controle de acesso existe e foi auditado (o "S-01 BLOQUEADO" da matriz de gates deixou de ser um problema de código), `noindex` existe (S-02 resolvido em código). **Nada operacional da Render foi feito ou verificado.**

| Requisito | O que é fato | O que está pendente |
|---|---|---|
| **Controle de acesso e autenticação** | código completo, 1.806 testes, 4 auditorias independentes; CLI para convidar, trocar, revogar, encerrar tudo | publicar; cadastrar `BETA_ACCESS_USERS` e `BETA_SESSION_SECRET` na Render (nenhuma credencial real foi gerada); **validar no ambiente real** (domínio próprio e `*.onrender.com` chegam ao mesmo processo; a documentação não validou); decidir modo estrito (1 instância) e TTL |
| **Proteção dos dados dos participantes** | o servidor não persiste dados de participantes além de logs de acesso com identificador `pNN`; favoritos e rascunhos ficam no navegador | decidir o tratamento dos dados (G-06), as miniaturas e cookies da Wikimedia (P-12; não achei referência a "wikimedia" em `src/`, **a confirmar** se já foram removidas), política de retenção (P-05) |
| **Disponibilidade e estabilidade** | `/healthz`; processo resiliente (M28 a M35); Render Free, 1 instância | cold start e "sleep" do plano gratuito **não medidos**; rate limit na Render **não medido** nem aceito formalmente (C-09); sem verificador externo (C-11) |
| **Monitoramento e logs** | logs de acesso com limite e agregação; `logFailures` só em memória | logs, métricas e alertas da Render/Cloudflare **não confirmados** (O-02, O-06); verificador de uptime **não escolhido** (O-05); contagem manual aceita? (O-07) |
| **Recuperação e rollback** | procedimento escrito (`PROCEDIMENTO-ROLLBACK.md`), checklist, ensaio de mesa no papel | **estado atual da produção nunca registrado** (versão antiga com afiliados, lida em 15/11; **voltar a ela reativa os afiliados e remove os cabeçalhos novos**); nenhum ensaio real (C-12); a "versão anterior" é uma suposição até o registro (C-13) |
| **Suporte e responsável operacional** | papéis definidos no plano | **cinco papéis sem nome** (produto, técnico, privacidade, decisão de interrupção, suporte) e sem substitutos; sem canal de suporte (G-01, G-03) |
| **Privacidade e informações legais** | inventário técnico e rascunhos de política e termos, fiéis ao comportamento | política: 16 `PENDENTE` e 12 `JURÍDICO`; termos: 9 e 7; inventário: 7 e 5; **sem controlador, contato, bases legais, parecer jurídico, links no app** (`src/config/beta.js` é o único arquivo de `src` que cita privacidade; não encontrei link de política/termos na interface) |
| **Convite e encerramento** | CLI para convite/troca/revogação/encerramento; roteiro de sessões e critérios de interrupção escritos | lista de 3 a 5 pessoas, consentimento e orientações (B-01, B-02, PR-06, PR-08); critérios de saída por objetivo "A DEFINIR" (B-03); local seguro para a planilha de ocorrências e o registro de convites |

## 4. Matriz de decisão (Etapa 4)

Classes: **BLOQUEADOR** · **NECESSÁRIO ANTES DO BETA** · **ACEITÁVEL COM RESSALVA** · **NÃO NECESSÁRIO AGORA**.

| Item | Status | Bloqueia beta? | Ação necessária |
|---|---|---|---|
| **B1.** Código não publicado: a produção (`origin/main`, 79 commits atrás) serve a versão antiga **com afiliados e sem controle de acesso**; a Render faz deploy a partir do GitHub | PENDENTE (decisão do Diretor) | **BLOQUEADOR** | autorizar commit, push e merge; registrar o SHA aprovado (C-01); deploy controlado e conferência (C-02) |
| **B2.** Trabalho só neste container, parte **não commitado** (M30 a M35.4) | PARCIAL (backup local verificável de missões antigas) | **BLOQUEADOR** (risco de perda; pré-requisito do B1) | commit local autorizado, push, cópia externa do bundle (E-02, E-03) |
| **B3.** Cinco responsáveis sem nome; sem substitutos; sem decisor de interrupção | PENDENTE | **BLOQUEADOR** | o Diretor nomeia (O-01, G-01) |
| **B4.** Sem controlador, canal de contato e suporte | PENDENTE | **BLOQUEADOR** | definir controlador e uma caixa lida diariamente (P-01, P-02, G-02, G-03) |
| **B5.** Política e termos sem revisão jurídica nem links no app | PENDENTE | **BLOQUEADOR** (critério C-06 do projeto) | revisão por pessoa qualificada; publicar; mudança de código para os links (autorização) (P-14, P-15, G-04, G-05). Se o jurídico definir um caminho mais leve para 3 a 5 convidados, **essa decisão é dele**, não minha |
| **B6.** Controle de acesso não validado no ambiente real; credenciais inexistentes | PENDENTE | **BLOQUEADOR** | cadastrar variáveis na Render, validar acesso com credencial de teste e o gate em ambos os domínios, depois emitir as credenciais reais |
| **B7.** Participantes, consentimento e comunicação das limitações | PENDENTE | **BLOQUEADOR** | escolher 3 a 5 pessoas, registrar aceite, aprovar texto e roteiro (PR-06, PR-07, PR-08, B-01) |
| **B8.** Estado da produção não registrado; rollback não ensaiado | PENDENTE | **BLOQUEADOR** | registrar ID/commit do deploy atual **antes** do deploy (O-04, C-13); ensaiar a interrupção (O-08, C-12) |
| Monitoramento mínimo: verificador de uptime, logs da Render confirmados | PENDENTE | **NECESSÁRIO ANTES DO BETA** | escolher ferramenta gratuita; alerta de teste (O-05, O-06, C-11) |
| Rate limit na Render: medir ou aceitar formalmente | PARCIAL | **NECESSÁRIO ANTES DO BETA** | rodar o roteiro `VALIDACAO-RATE-LIMIT-RENDER.md` ou assinar o aceite (O-02, C-09) |
| Pilar "Descobrir" vazio (PR-05) e rótulos de preço | PENDENTE | **NECESSÁRIO ANTES DO BETA** | decidir: comunicar o limite aos participantes ou prover dados com fonte e licença |
| Cookies e miniaturas da Wikimedia (P-12) | PENDENTE | **NECESSÁRIO ANTES DO BETA** | confirmar o estado no código e registrar a decisão |
| Medir cold start e aviso de "sleep" do plano gratuito | NÃO VALIDADO | **NECESSÁRIO ANTES DO BETA** | medir; aquecer o serviço antes de cada sessão; avisar os participantes |
| SHA aprovado e clone limpo (`npm ci`, testes, `build:verify`) no SHA a publicar | PENDENTE (depende de commit) | **NECESSÁRIO ANTES DO BETA** | repetir a validação no SHA aprovado (C-03) |
| Documentos de operação desatualizados (README, PUBLICAR, `hosting-render.md` sem as variáveis `BETA_*`) | PENDENTE | **NECESSÁRIO ANTES DO BETA** (curto) | atualizar com autorização (P-04) |
| Retenção/transferência internacional/idade mínima (P-05, P-08, P-09) | PENDENTE | **NECESSÁRIO ANTES DO BETA** | parecer jurídico junto com B5 |
| R-14 sem limite global de conexões; R-15; R-01 e F-4 | aceitos/documentados | **ACEITÁVEL COM RESSALVA** | registrar o aceite; instância única; modo estrito; TTL 8 a 12 h |
| CSP/HSTS, `http→https`, Google Fonts local, câmbio direto (PR-01, PR-02, O-09, O-10) | PENDENTE | **ACEITÁVEL COM RESSALVA** | decisão registrada; CSP em Report-Only primeiro; confirmar `http→https` de fora |
| Vulnerabilidades só de desenvolvimento (Vitest/Vite) | PENDENTE (T-01) | **ACEITÁVEL COM RESSALVA** | aceite formal ou atualização autorizada depois do beta |
| Achados baixos e informativos N-01 a N-07, R-02 a R-13, I-01 a I-07 | abertos | **NÃO NECESSÁRIO AGORA** | tratar depois do beta, só se houver autorização |
| Contadores publicados de 429 e de falhas (O-07, R-16) | PENDENTE | **NÃO NECESSÁRIO AGORA** | aceitar contagem manual no beta |
| Titularidade e licença do código e da marca (P-11) | PENDENTE | **NÃO NECESSÁRIO AGORA** (para ampliar) | decidir antes de abrir além do beta fechado |
| Nova auditoria de segurança | — | **NÃO NECESSÁRIO** | o ciclo M27 a M35.4 está encerrado; só repetir se o código mudar |

## 5. Estado dos critérios do projeto (`CRITERIOS-AUTORIZACAO-BETA-EXTERNO.md`, C-01 a C-17)
Em 16/11: 0 de 17 atendidos de ponta a ponta. **Hoje [FATO]:** C-03 (build e testes verdes) e C-04/C-05 (afiliados e funcionalidades desligadas, na candidata) **atendidos na candidata**, não na produção; **todos os demais permanecem não atendidos** (C-01, C-02, C-06 a C-16) por dependerem de decisões e de ambiente real. C-17 ("nenhum P0 ou P1 aberto"): em **código**, nenhum achado aberto das auditorias é P0 ou P1; em **governança, privacidade e publicação** há vários P0 (matriz de gates). Portanto o conjunto continua **não atendido**.

## 6. Plano de lançamento mínimo (beta fechado de 3 a 5 participantes) (Etapa 5) [RECOMENDAÇÃO]

### 6.1 Menor caminho até a entrada (ordem sugerida, custo zero)
1. **Hoje, sem ação externa:** nomear os cinco papéis (B3); criar o canal e identificar o controlador (B4); escolher onde ficam a planilha de ocorrências e o registro de convites.
2. **Com autorização do Diretor:** commit local, push, cópia externa do bundle (B2); registrar o estado atual da produção na Render (B8).
3. **Jurídico (paralelo):** revisão e publicação de política e termos, tratamento de dados dos participantes, retenção e cookies (B5).
4. **Missão técnica mínima autorizada:** links de política/termos no app e, se decidido, remoção das miniaturas da Wikimedia; atualizar README, PUBLICAR e `hosting-render.md`.
5. **Publicação controlada:** autorização de merge/deploy, deploy com SHA registrado, conferência (bundle, cabeçalhos, `/api/chat` 404, links sem marcador).
6. **Validação no ambiente real:** variáveis `BETA_*` na Render, `node scripts/beta-access.mjs check`, credencial de teste, gate nos dois domínios; medir cold start e rate limit (ou aceite); verificador de uptime; ensaio de interrupção.
7. **Convites** (seção 6.3).

### 6.2 Critérios de entrada (todos, com evidência)
Os bloqueadores B1 a B8 fechados; os itens "necessários antes do beta" da seção 4 fechados; C-01 a C-17 conferidos e assinados pelo Diretor (bloco de assinatura do documento de critérios); ensaio de interrupção com registro preenchido; suíte, build e E2E repetidos no SHA publicado.

### 6.3 Fluxo de convite
1. O responsável pelo produto aprova a lista (3 a 5 pessoas, perfis variados: celular e computador).
2. A pessoa lê e **aceita por escrito** política e termos (não há sessão sem aceite registrado) e recebe o texto das limitações (sem reserva nem compra, preços rotulados, fontes podem falhar).
3. O técnico emite a credencial com `node scripts/beta-access.mjs user pNN` **na máquina do operador**; a entrada JSON vai para a variável na Render; a senha vai por **canal privado** (nunca grupo ou e-mail aberto) e é apagada do terminal; uma senha por pessoa, nunca reutilizada.
4. Primeiro acesso acompanhado; a pessoa confirma que entra e que sai (`/acesso/sair`).
5. **Revogação:** `remove`/`rotate`/`passwd` por pessoa; encerrar tudo trocando `BETA_SESSION_SECRET` ou definindo o piso. Depois de cada mudança, testar com um cookie guardado. Não restaurar cópias antigas das variáveis.

### 6.4 Cenários de teste
As 10 etapas de `ROTEIRO-TESTE-PARTICIPANTES.md` (primeiro acesso, descoberta, voos, transporte, hospedagem, planejamento, links digitados, salvar e recuperar, mobile, fontes e limitações), mais cenários de **acesso**: senha errada (mensagem genérica), 12 h de validade, sessões simultâneas, saída, revogação durante a sessão, e "convidado que não é o seu" sem credencial (todo `/api/*` retorna 401). Sessões de 40 a 50 min, anotando só o código `Pnn`, data, aparelho e navegador.

### 6.5 Monitoramento
Antes da abertura: checklist completo. **Diário (dias úteis):** `/healthz`, as telas em 390 e 1280 px, 3 destinos na Hospedagem, lista de ocorrências, caixa de contato. **Semanal:** suíte no SHA publicado, revisão dos gatilhos, conferência da tela "Fontes de dados", custos da plataforma (esperado zero). Verificador externo de uptime com alerta ao técnico. Contagem de 429 e de falhas de fontes **manual** (aceite O-07).

### 6.6 Tratamento de incidentes
Decisor de interrupção (Diretor como autoridade final) declara a suspensão e registra hora e gatilho; **preservar evidências antes de mexer** (hash do bundle, respostas de `/healthz` e das rotas, registros do período, capturas sem dados pessoais desnecessários); o técnico suspende pelo painel ou reverte para o deploy **registrado**; o suporte avisa os participantes com o texto modelo; privacidade e jurídico **antes** de qualquer mensagem se houver dado pessoal exposto; linha do tempo, causa, correção, teste de regressão e decisão de retomada. **Atenção:** o gatilho 3 do plano ("requisição a login, Supabase, IA ou widget de afiliado") deve ser lido como "login **do Supabase**": o login do controle de acesso passou a existir e é esperado.

### 6.7 Critérios de interrupção (do plano, `PLANO-OPERACIONAL-BETA.md` §5)
Suspender **imediatamente** se: (1) dado pessoal exposto; (2) isolamento entre clientes quebrado ou cabeçalhos forjados burlando o limite; (3) requisição a Supabase, IA ou afiliado; (4) preço estimado mostrado como confirmado; (5) impossibilidade de montar e guardar um plano por mais de 2 h; (6) serviço central fora por mais de 30 min seguidos ou 3 quedas em 24 h; (7) informação trocada, resultado inventado, licença removida ou exigência de remoção por uma fonte; (8) vulnerabilidade crítica confirmada em produção. **Acrescento [RECOMENDAÇÃO]:** (9) qualquer 200 em `/api/*` ou página protegida sem sessão; (10) credencial exposta ou suspeita de vazamento (revogar e trocar o segredo). Suspender e investigar: 5xx acima de 10% por 30 min; todas as fontes de hospedagem fora por mais de 24 h; custo inesperado.

### 6.8 Critérios para ampliar o beta
Todas as sessões previstas concluídas e ocorrências triadas; **zero** gatilhos de interrupção acionados; nenhuma falha de acesso; roteiro com o resultado por etapa (funcionou, em parte, não funcionou, com fatos); decisões de P-11, rate limit, CSP/HSTS e Vitest tomadas; contadores ou rotina manual aceita; nova revisão dos documentos legais para o novo público; nova autorização escrita do Diretor, com SHA e critérios conferidos.

## 7. Fatos, pendências e recomendações em resumo

- **Fatos:** código auditado e testado; 1.806 testes, E2E 120/106/48/100/154, audit de produção 0; nenhum achado Crítico/Alto/Médio-novo aberto desde a M31; trabalho não publicado (62 e 79 commits à frente do remoto) e parte não commitada; nenhuma mudança em Render, Supabase ou secrets.
- **Pendências (todas humanas ou externas):** M36 sem escopo conhecido; autorizações de commit/push/merge/deploy; nomear responsáveis; controlador, contato e jurídico; participantes e consentimento; validação no ambiente real; monitoramento; ensaio de rollback.
- **Recomendações:** seguir o caminho da seção 6.1 em ordem; começar pelos itens sem custo e sem ação externa; **não** abrir novas rodadas de auditoria de código; tratar os achados baixos só depois do beta.

## 8. Confirmação de ausência de ações externas

Nesta consolidação: nenhum commit, push, merge, rebase, PR, deploy, alteração na Render ou no Supabase, secret criado ou alterado, serviço contratado ou custo gerado; nenhuma correção de código; nenhuma nova auditoria; nenhuma funcionalidade. Foram feitas **leituras**: arquivos do repositório, Git local, `list_branches` do GitHub (somente leitura) e uma busca por cartões no Trello (somente leitura). O relatório é o único arquivo novo desta etapa.

**Parecer: NO-GO.** Parei aqui, sem liberar o beta e sem iniciar nada novo. Aguardo autorização.
