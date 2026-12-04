# Acesso ao beta fechado (convite individual)

O beta só abre para convidados com credencial **individual**. A proteção roda **no servidor** (`server.mjs` → `src/services/access/`), antes de qualquer página, asset ou `/api/*`. Esconder telas no front-end não faz parte do controle.

Este documento é o manual de operação: configuração inicial, convites, expiração, login/logout, limites, proxy/HTTPS, reinício, health check, diagnóstico e limitações.

## 1. Como funciona
1. A pessoa abre o endereço do app sem sessão → o servidor responde **302 para `/acesso`** (páginas) ou **401 JSON** (assets e APIs). Nada do app é entregue.
2. Em `/acesso` (página gerada pelo servidor, sem JavaScript e sem recursos externos) ela digita o código de convite (`<id>.<segredo>`).
3. O servidor separa o `id`, procura o convite ativo e confere a credencial com **scrypt** (sal individual, comparação em tempo constante). Convite inexistente, credencial errada, convite vencido/desativado e formato inválido têm **a mesma resposta** e o mesmo custo de CPU (inclusive para convites que usem um KDF mais forte).
4. Se confere, emite um cookie de sessão **assinado (HMAC-SHA256)**: `__Host-pm_beta`, `HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/`, com `Max-Age` e `Expires`.
5. **Em toda requisição protegida** o servidor valida a assinatura e o prazo **e consulta a lista de convites carregada**: o convite precisa continuar ativo (não removido, não `disabled`, não vencido) e com o **mesmo verificador** de quando a sessão foi emitida. Por isso **remover, desativar, vencer ou renovar um convite derruba as sessões dele**, sem afetar os demais.
6. `POST /acesso/sair` limpa o cookie e põe a sessão numa lista de encerradas (um cookie capturado antes do logout deixa de valer **naquela instância, até o processo reiniciar**).

### Arquitetura (módulos)
| Arquivo | Papel |
|---|---|
| `server.mjs` | Servidor HTTP. Trata `/healthz`, depois entrega **tudo** ao portão; só o que o portão libera chega a páginas, assets e `/api/*`. Alvo de requisição malformado vira 400 (nunca derruba o processo). |
| `src/services/access/gate.js` | O portão: rotas `/acesso*`, autenticação da sessão, CSRF (`Origin`/`Sec-Fetch-Site`), destino pós-login seguro (`safeNext`), limites e fila de verificação. |
| `src/services/access/invites.js` | Credencial (`<id>.<segredo>`, 160 bits), scrypt, verificação em tempo constante, verificação "de mentira". |
| `src/services/access/session.js` | Cookie assinado, prazo, lista de logouts (memória). |
| `src/services/access/limiter.js` | Baldes de fichas por origem e global, fila scrypt, identificação da origem. |
| `src/services/access/config.js` | Lê e valida **todas** as variáveis `BETA_*`; configuração inválida = portão fechado (503). |
| `src/services/access/page.js` | Páginas HTML do portão. |
| `scripts/beta-access.mjs` | CLI de convites (offline, não grava arquivos, não usa rede). |

## 2. Rotas
| Rota | Acesso | Por quê |
|---|---|---|
| `GET /healthz` | **público** | Liveness: a plataforma checa se o processo vive. Só devolve `ok`. Tratada por `server.mjs` antes do portão (ver seção 11). |
| `GET /acesso` | público | Tela de acesso (ou "você já está dentro"). |
| `POST /acesso/entrar` | público | Autentica. Checagem de origem (CSRF) e limite de tentativas. |
| `POST /acesso/sair` | público | Encerra a sessão (sem sessão, só limpa o cookie). Checagem de origem. |
| `GET /acesso/sessao` | **só com sessão** (401 sem) | Estado da sessão: `{ autenticado, convite, expiraEm }`. Não lista convidados. |
| `/`, páginas do app, `/assets/*`, `/manifest.webmanifest`, `/sw.js`, ícones | **privado** | Sem sessão: 302 (páginas) ou 401 JSON. |
| `/api/*` (todas) | **privado** | 401 JSON antes de a rota ser resolvida (não revela quais rotas existem). Nunca HTML com status de sucesso. |

Qualquer outro caminho é privado. Não existe endpoint que liste convidados ou valide credencial sem autenticação.

## 3. Configuração inicial
Ordem recomendada, em uma máquina sua (nada disso grava arquivo ou usa rede):

1. **Gerar o segredo de assinatura:** `node scripts/beta-access.mjs secret`. Guarde só no cofre do serviço (painel do Render). Nunca no Git, em `.env` versionado ou em chat. Trocar o segredo derruba **todas** as sessões.
2. **Cadastrar o primeiro convite:** `node scripts/beta-access.mjs invite p01` (seção 4). A saída traz a credencial (uma vez) e a **lista completa** para `BETA_ACCESS_INVITES`.
3. **Conferir antes de publicar:** com as variáveis no ambiente da sua máquina, `node scripts/beta-access.mjs check` (mostra contagem, ids, validades, limites e avisos; nunca segredos).
4. **Cadastrar as variáveis no painel do Render** (seção 12) e reiniciar/implantar.
5. **Verificar** (seção 10 e 11): log de inicialização, `/healthz`, `/acesso`, um login de teste.

**Falha fechada:** variável obrigatória ausente ou inválida ⇒ o servidor sobe, mas responde **503** a tudo, exceto `/healthz`, e registra o motivo (sem valores).

### Variáveis de ambiente (só nomes e formatos; nenhum valor real)
| Variável | Obrigatória | Formato | Padrão | Observação |
|---|---|---|---|---|
| `BETA_ACCESS_SECRET` | **sim** | texto aleatório, ≥ 32 caracteres | — | Assina as sessões. Gere com `node scripts/beta-access.mjs secret`. |
| `BETA_ACCESS_INVITES` | **sim** | lista JSON de `{id, kdf, salt, hash, expires?, disabled?}` | — | Uma entrada por convidado. `[]` fecha o beta a todos. **Não edite à mão**: use a CLI. |
| `BETA_SESSION_TTL_HOURS` | não | inteiro 1–168 | 12 | Validade da sessão. Nunca ultrapassa a validade do convite. |
| `BETA_LOGIN_ORIGIN_PER_MINUTE` | não | inteiro 1–600 | 15 | Tentativas de login por minuto **por origem** (recarga contínua). |
| `BETA_LOGIN_ORIGIN_BURST` | não | inteiro 1–100 | 10 | Rajada por origem. |
| `BETA_LOGIN_GLOBAL_PER_MINUTE` | não | inteiro 1–1200 | 60 | Tentativas por minuto no servidor todo (protege a CPU). |
| `BETA_LOGIN_GLOBAL_BURST` | não | inteiro 1–600 | 30 | Rajada global. |
| `BETA_TRUST_PROXY_HOPS` | não | inteiro 0–5 | 0 | 0 = ignora `X-Forwarded-For`. N>0 usa o N-ésimo valor da direita, **mas só junto de `BETA_TRUSTED_PROXIES`**. |
| `BETA_TRUSTED_PROXIES` | não | IPs/faixas CIDR separados por vírgula (máx. 20) | — | Proxies **confirmados** pelo operador. Faixa ampla demais (IPv4 < /8, IPv6 < /16) é recusada e a configuração fica inválida. |
| `BETA_COOKIE_INSECURE` | não | `1` | desligado | **Só** para teste em HTTP local. Remove `Secure` e o prefixo `__Host-`. **Nunca no Render.** |

Variáveis antigas (`BETA_LOGIN_MAX_FAILURES`, `BETA_LOGIN_WINDOW_MINUTES`, `BETA_LOGIN_LOCK_MINUTES`) foram removidas: se ainda existirem, são ignoradas e o servidor avisa no log.

## 4. Convites (CLI `scripts/beta-access.mjs`)
A CLI **não grava arquivos e não usa rede**: só imprime no terminal. `invite`, `renew` e `revoke` **leem a lista atual** de `BETA_ACCESS_INVITES` do ambiente, a **validam por inteiro**, **preservam os demais convites exatamente como estão** e imprimem a **lista completa nova**. Você troca o valor da variável **de uma só vez** (atualização atômica do ponto de vista do servidor: ele nunca vê uma lista pela metade). Se a lista atual estiver inválida, a CLI se recusa a mexer nela.

Para a CLI conhecer a lista, rode-a com a variável no ambiente (sem gravar em arquivo; por exemplo, cole o valor atual na sessão do terminal com `export`/`set`, e limpe o histórico em computador compartilhado).

| Operação | Comando | Regra |
|---|---|---|
| Cadastrar | `invite <id> [--expires DATA]` | **Recusa id que já existe** (aponta `renew`/`revoke`). Sem lista no ambiente = primeiro convite (a CLI avisa). |
| Renovar | `renew <id> [--expires DATA \| --no-expires]` | **Só para id existente.** Gera credencial e verificador novos; mantém a validade anterior, a menos que informe `--expires` (troca) ou `--no-expires` (remove). Convite desativado volta a ficar **ativo** (a CLI avisa). |
| Revogar | `revoke <id>` | **Só para id existente.** Remove a entrada; os demais ficam como estão. Revogar o último deixa `[]` (beta fechado a todos). |
| Conferir | `check` | Valida todas as variáveis; mostra ids, validade de cada convite (marca vencidos), limites e avisos. |

Argumentos malformados (id inválido, opção desconhecida, valor faltando, argumento extra) são recusados com código 1, sem imprimir credencial nem lista. O id usa 2–24 caracteres `[a-z0-9_-]`; use **pseudônimos** (`p01`, `p02`…) e guarde a correspondência com as pessoas fora do repositório.

### Cadastrar
1. `node scripts/beta-access.mjs invite p01 --expires 2027-03-31T23:59:59-03:00` (a validade é opcional; veja "Expiração e fuso").
2. A saída mostra a **validade efetiva**, a **credencial uma única vez** e a **lista completa nova**.
3. Entregue a credencial por canal privado (abaixo). Substitua o valor de `BETA_ACCESS_INVITES` pela lista completa nova e reinicie o serviço (seção 10).

### Renovar (credencial perdida ou vazada)
`node scripts/beta-access.mjs renew p01`. A credencial anterior e as **sessões abertas com ela deixam de valer** quando o servidor subir com a lista nova (o verificador mudou). Os demais convites não são afetados.

### Revogar
`node scripts/beta-access.mjs revoke p01`. Vale para novos logins **e** para sessões já emitidas, assim que o servidor subir com a lista nova. Alternativas: marcar `"disabled": true` na entrada; revogar **todos** com `BETA_ACCESS_INVITES=[]` ou trocando `BETA_ACCESS_SECRET`.

### Expiração e fuso
- **Formato aceito pela CLI:** data **e hora com fuso explícito**: `AAAA-MM-DDTHH:MM:SS-03:00` (Brasília) ou `AAAA-MM-DDTHH:MM:SSZ` (UTC); segundos são opcionais.
- **Recusado (ambíguo):** data sem hora (`2027-01-31`), hora sem fuso (`2027-01-31T23:59:59`), datas impossíveis (`2027-02-30`) e datas no passado (ou exatamente agora).
- A CLI **mostra o instante efetivo** em UTC e em Brasília e grava a data normalizada em UTC (`2027-02-01T02:59:59Z`).
- **Fuso utilizado:** o informado por você; internamente tudo é UTC. O servidor não usa o fuso do processo.
- **Limite exato:** no instante da expiração o convite já **não vale** (`agora >= expiração`); logins novos e sessões abertas são recusados. A sessão emitida nunca passa do vencimento do convite.
- **Compatibilidade:** listas antigas com `expires` só com data (`AAAA-MM-DD`) continuam sendo aceitas e valem como **00:00 UTC desse dia** (ou seja, o convite vence no **início** do dia, 21:00 do dia anterior em Brasília). O servidor e o `check` **avisam** sobre elas. **Migração segura:** rode `renew <id> --expires <data-hora-com-fuso>` para cada convite afetado (isso também troca a credencial), ou edite a entrada para uma data-hora com fuso (a credencial continua a mesma).
- Data-hora **sem** fuso numa lista editada à mão deixa a configuração **inválida** (503 para todos): por isso a CLI é o caminho.

### Entrega segura da credencial
- A credencial aparece **uma única vez**, só em stdout; não é gravada em arquivo, log ou argumento de comando. Se perder, **renove**.
- Entregue por canal privado e individual (mensagem direta cifrada ou pessoalmente), **nunca** em grupo, e-mail aberto, ticket ou repositório. Apague a mensagem depois que a pessoa confirmar o acesso.
- Não cole credenciais, a lista completa, o segredo ou cookies em chats, tickets ou capturas de tela.

## 5. Login e logout
- **Login:** formulário em `/acesso` (ou `POST /acesso/entrar` com JSON). Falhas devolvem sempre a mesma mensagem genérica (401); excesso de tentativas, 429 com `Retry-After`; requisição de outro site, 403.
- **Destino pós-login (`next`):** só caminho local; qualquer dúvida volta para `/`. O fragmento `#rota` não chega ao servidor, então a pessoa volta para `/`.
- **Logout:** `POST /acesso/sair` limpa o cookie e registra a sessão como encerrada **na memória daquela instância**. **Não é persistente e não é replicado entre instâncias**: depois de reiniciar (ou em outra instância), um cookie capturado de uma sessão encerrada volta a valer até o seu prazo, se o convite continuar ativo. A garantia forte de revogação é **remover/desativar/renovar o convite** ou **trocar o segredo**.
- **Revogação por convite:** depende da **configuração carregada** pelo processo; ela consulta o convite a cada requisição, então vale na hora em que o processo tem a lista nova.

## 6. Rate limiting (login)
Em memória, de uma instância; todas as tentativas (certas ou erradas) custam uma ficha; **não existe estado por convite nem bloqueio longo**.
- **Balde por origem:** rajada `BETA_LOGIN_ORIGIN_BURST` (10) e recarga contínua de `BETA_LOGIN_ORIGIN_PER_MINUTE` (15/min). Só limita a própria origem; recupera sozinho em segundos.
- **Balde global:** rajada 30, 60/min. Válvula de CPU: uma origem sozinha não o esgota.
- **Fila de verificação:** no máximo 2 scrypt simultâneos, fila de 8, espera máxima de 3 s; acima disso 429 e as fichas voltam.
- **Origem:** endereço do socket; IPv6 agrupado em /64; IPv4-mapeado normalizado; endereço ausente = um balde compartilhado "sem origem".
- Memória limitada: no máximo 2000 origens (as menos usadas saem primeiro) e limpeza periódica. Chaves = HMAC com sal do processo (nenhum IP ou id é guardado).
- Sessões já abertas e `/healthz` nunca são afetados.
- A credencial tem 160 bits: adivinhá-la não é viável; o limite protege principalmente a CPU. **Alternativa futura** (não implementada): um código de verificação barato embutido na credencial para recusar lixo sem gastar scrypt.

## 7. Proxy e identificação da origem
- **Padrão seguro:** `X-Forwarded-For` é **ignorado**; vale o endereço do socket. Atrás de proxy (ex.: Render), **todos os clientes podem parecer a mesma origem** e dividir o balde por origem. Nesse caso um atacante que mantenha mais de 15 tentativas/min atrapalha o login dos outros enquanto durar a investida; tudo volta em segundos depois. O balde global continua protegendo a CPU.
- **Para usar `X-Forwarded-For`** é preciso **as duas** variáveis: `BETA_TRUST_PROXY_HOPS` (>0) e `BETA_TRUSTED_PROXIES` (IPs/CIDR dos proxies **confirmados**), **e** o par TCP da requisição precisa estar nessa lista. Então vale o valor `HOPS` posições a partir da **direita** (o que o último proxy confiável acrescentou); valores forjados à esquerda não contam. Cabeçalho curto, valor que não é IP ou par não confiável → volta ao socket. Uma variável sozinha é ignorada e o servidor avisa no log.
- **Nunca invente faixas.** Confirme na hospedagem: o endereço que o servidor vê do proxy, quantos saltos acrescentam valores, e como o proxy trata um `X-Forwarded-For` enviado pelo cliente.

## 8. HTTPS e cookies
- O cookie de sessão é `__Host-pm_beta` com `Secure`: o navegador só o guarda em **HTTPS**, sem `Domain`. Por HTTP (fora de `localhost`) o login "parece" aceito mas o cookie não persiste.
- O TLS termina na plataforma; o servidor Node vê HTTP e **não** depende de `X-Forwarded-Proto` para emitir o atributo `Secure`.
- `BETA_COOKIE_INSECURE=1` só em teste local em HTTP; nunca em produção.
- O servidor **não** define HSTS: confirme na hospedagem o redirecionamento de HTTP para HTTPS e o HSTS.
- Com o portão ativo, respostas privadas saem com `Cache-Control: private` e `Vary: Cookie`; se houver CDN na frente, confirme que ela respeita isso.

## 9. Limitações (instância única e outras)
- **Estado em memória, por instância:** baldes de limite, fila de verificação e lista de logouts. Zeram ao reiniciar e **não são compartilhados** entre instâncias (com mais de uma, o limite efetivo multiplica e o logout não vale nas outras). Não há Redis nem banco nesta versão; para várias instâncias seria preciso armazenamento compartilhado. No Render Free (uma instância) é adequado ao beta.
- **Lista de convites e segredo vêm do ambiente do processo:** alterar a variável no painel só tem efeito quando o processo sobe com o valor novo.
- **O app roda no navegador.** Depois de entregue, o pacote JS (sem segredos) e o cache do service worker permitem abrir a interface offline mesmo após a revogação; APIs e novas cargas ficam bloqueadas. O service worker atual (fora do escopo do BK-03) tem defeitos já mapeados.
- **Custo do scrypt:** ~16 MiB e dezenas de milissegundos por tentativa em CPU comum (mais em CPU fraca; convites com KDF mais forte custam mais). Não foi medido no Render Free.
- O tempo de resposta não revela se um id existe: convite inexistente, malformado ou inativo passa por uma verificação "de mentira" com o mesmo KDF de um convite real. Mesmo assim, ids de convite (`p01`…) não são segredo.

## 10. Reinício e recuperação
**Só na memória do processo:** baldes de limite, fila de verificação, lista de logouts.

**Perdido ao reiniciar**
- Contadores e baldes: voltam cheios (não há banimento guardado).
- Lista de logouts: esvaziada. Cookies de sessões encerradas com "Sair" **voltam a valer** até o prazo, se o convite continuar ativo.
- Verificações de login em andamento são interrompidas (a pessoa tenta de novo).

**Continua válido quando o processo volta**
- Sessões: o cookie é assinado com `BETA_ACCESS_SECRET`; com o **mesmo segredo** e a **mesma lista**, quem estava logado continua logado, dentro do prazo.
- Convites: o que estiver na variável no momento da subida é o que vale. Revogações e renovações valem quando o processo sobe com a lista nova.
- Trocar o segredo invalida **todas** as sessões; `BETA_ACCESS_INVITES=[]` fecha o beta a todos.

**Como verificar que o serviço voltou**
1. No log de inicialização: **"Acesso ao beta ativo: N convite(s) ativo(s) …"** (convites, sessão, limites, modo de origem). Se aparecer **"ATENÇÃO: configuração de acesso ausente ou inválida (motivo)"**, o processo está vivo mas **fechado** (503).
2. `GET /healthz` → `200 ok`: **só** prova que o processo está vivo.
3. Prontidão: `/acesso` sem sessão → tela de acesso (200); `/` sem sessão → 302 para `/acesso`. "Beta indisponível" (503) = configuração inválida.
4. Login de teste com um convite de teste seu; `/acesso/sessao` → 200.

**Recuperação de erro de configuração:** leia o `motivo` no log, corrija a variável (valide antes com `check`), reinicie. **Recuperação após queda:** o processo volta com o que está no ambiente; ninguém precisa refazer login enquanto o segredo e o convite não mudarem.

## 11. Health check: liveness × readiness
- **Liveness (processo vivo):** `GET /healthz` → `200 ok`. Fica **antes** do portão, é público e não depende de configuração. É o que o `render.yaml` usa (`healthCheckPath: /healthz`).
- **Portão fechado por configuração inválida:** o processo está vivo, mas **todas** as outras rotas respondem 503. **`/healthz` continua 200.**
- **Readiness (pronto para receber usuários):** **não há endpoint dedicado**. Um health check que só consulte `/healthz` considera saudável um serviço que está fechado para todos. A prontidão se verifica pelos passos da seção 10 (log de inicialização e `/acesso`). Decisão deliberada: `/healthz` não foi alterado para não derrubar/reiniciar o serviço em loop por configuração inválida nem fazer um readiness parecer saudável sem estar; nenhum endpoint novo foi criado.

## 12. Render
`render.yaml` declara `BETA_ACCESS_SECRET` e `BETA_ACCESS_INVITES` com `sync: false` (valor **só no painel**, como as outras chaves). As variáveis opcionais (`BETA_SESSION_TTL_HOURS`, `BETA_LOGIN_*`, `BETA_TRUST_PROXY_HOPS`, `BETA_TRUSTED_PROXIES`) **não** são declaradas: cadastre-as no painel só se precisar. **`BETA_COOKIE_INSECURE` nunca.**

**Antes do deploy (a confirmar no Render; nada disso foi consultado ou inventado aqui)**
1. Cadastrar `BETA_ACCESS_SECRET` e `BETA_ACCESS_INVITES` como valores secretos. **Sem eles o app inteiro responde 503** (comportamento intencional: falha fechada).
2. Qual endereço o servidor vê do proxy (`socket.remoteAddress`), quantos saltos acrescentam `X-Forwarded-For` e qual a faixa dos proxies de entrada, **antes** de preencher `BETA_TRUST_PROXY_HOPS`/`BETA_TRUSTED_PROXIES`. Enquanto isso, deixe os dois ausentes (padrão seguro; origem compartilhada, ver seção 7).
3. Se alterar uma variável reinicia o serviço (a revogação só vale com o processo reiniciado).
4. Redirecionamento HTTP→HTTPS, HSTS e se há CDN/cache na frente.
5. Fuso do processo (não é usado para validade, que é sempre UTC) e comportamento do scrypt/cold start no plano Free.
6. A branch de deploy (`main`) não foi alterada por esta entrega.

## 13. Diagnóstico
**Onde olhar:** logs do serviço (stdout). Cada evento é uma linha JSON com `evento` (prefixo `acesso.`) e horário UTC. **Nenhum log contém credencial, segredo, hash, sal, cookie, endereço IP ou o id tentado.** Só `login_ok` e `logout` trazem o id (pseudonimizado) de quem se autenticou.

| Evento (`acesso.…`) | Significa |
|---|---|
| `configuracao_invalida` (com `motivo`) | variável ausente/inválida; portão fechado (503). O `motivo` nunca traz valores. Registrado uma vez a cada mudança de motivo. |
| `login_ok` | login aceito (id do convite). |
| `login_falhou` | credencial recusada. **Não** diferencia inexistente, errada, vencida ou revogada (de propósito). |
| `login_limitado` (`origem`, `global`, `fila`) | tentativas recusadas com 429. Agregado: no máximo uma linha a cada 10 s. |
| `login_bloqueado_origem` | login vindo de outro site (CSRF) recusado com 403. |
| `logout` | sessão encerrada. |

| Sintoma | Causa provável | O que fazer (sem expor segredos) |
|---|---|---|
| Todas as rotas (menos `/healthz`) dão **503** / "Beta indisponível" | Configuração ausente ou inválida | Leia o `motivo` no log; rode `check` com as mesmas variáveis em sua máquina. Causas típicas: segredo curto (< 32), lista que não é JSON, **id repetido**, `expires` inválido (por exemplo, sem fuso), faixa de proxy ampla demais. Corrija e reinicie. |
| "Convite inválido ou expirado" | Credencial errada (cópia, espaços), convite removido/desativado, **vencido** ou **renovado** (a antiga não vale mais) | Veja `login_falhou`; o `check` lista ids, desativados e vencidos. Em dúvida, `renew <id>` e entregue a credencial nova. |
| Estava logado e foi mandado para `/acesso` | Convite removido, desativado, vencido ou renovado; segredo trocado; sessão expirou (`BETA_SESSION_TTL_HOURS`) | Confira a lista atual e `BETA_ACCESS_SECRET` (sem imprimir). Entrar de novo com credencial válida resolve. |
| O login parece aceito (redireciona), mas volta para a tela de acesso | O cookie `__Host-` + `Secure` só persiste em **HTTPS** | Acesse por **https**. Só teste local: `BETA_COOKIE_INSECURE=1`; nunca em produção. |
| **429 "Muitas tentativas"** | Estouro do limite por origem, global ou fila cheia | Aguarde alguns segundos (`Retry-After`). Não é bloqueio longo nem do convite. |
| 429 para várias pessoas ao mesmo tempo | Atrás de proxy sem proxies confiáveis configurados, todos dividem o balde por origem | Confirme na hospedagem como o proxy monta `X-Forwarded-For` e as faixas **antes** de configurar; veja a seção 7. |
| **403** no login | Requisição de outro site ou sem confirmação de mesma origem | Faça o login pela própria página `/acesso`. |
| Sem resposta / erro de conexão / 502-504 da plataforma | **Falha do processo** (caiu, reiniciando, cold start), não do portão | Veja painel/logs da hospedagem e `GET /healthz`. |

**Falha do processo × bloqueio do portão**
- **Bloqueio do portão:** o servidor **responde** com o status do portão (302 para `/acesso`, 401, 403, 429 com `Retry-After` ou 503). O processo está vivo e `/healthz` responde 200.
- **Falha do processo:** sem resposta ou erro da plataforma; `/healthz` também falha. O portão não está envolvido.
- `/healthz` 200 + 503 nas demais rotas = processo vivo, **beta fechado por configuração**.

**Procedimento seguro:** use `check` e os logs. Não cole credenciais, a lista completa, o segredo ou cookies em chats, tickets ou prints; em relatos use ids pseudonimizados (`p01`).

## 14. Testes
Os testes ficam em `src/services/access/__tests__/`: `gate.test.js`, `units.test.js`, `entrypoint.test.js`, `regression-2c.test.js`, `regression-2d.test.js`, `regression-2f.test.js` (e `helpers.js`, sem testes). Usam servidor local real com relógio simulado e credenciais descartáveis geradas em tempo de execução (nada fixo).

**Resultado da execução final registrada na Missão 2F** (uma única execução da suíte completa; **não** é garantia permanente: reexecute `npx vitest run` para o estado atual):
- **84 arquivos de teste** e **1.217 testes**, todos aprovados (0 reprovados, 0 ignorados, 0 pendentes).
- **1.088** testes anteriores ao BK-03 (78 arquivos) e **129** testes do BK-03 (6 arquivos).
- Dos 129: **13** na regressão da Missão 2C (`regression-2c.test.js`), **29** na da Missão 2D (`regression-2d.test.js`) e **19** na da Missão 2F (`regression-2f.test.js`: CLI de convites, validade com fuso, verificação "de mentira", sessões e reinício); os 68 restantes são `gate.test.js` (40), `units.test.js` (25) e `entrypoint.test.js` (3), que também receberam ajustes nas Missões 2C, 2D e 2F.
- Arquivos de teste e quantidade de testes são contagens diferentes: um arquivo contém vários testes.
- Além da suíte, foi reexecutada a bateria adversarial da Missão 2B (scripts locais fora do repositório): sem falhas novas; só as limitações documentadas (logout em memória).
