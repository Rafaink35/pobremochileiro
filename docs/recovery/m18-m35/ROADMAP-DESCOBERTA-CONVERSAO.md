# Roadmap: Onda 1, descoberta e conversão (Pobre Mochileiro AI)

Documento de **planejamento técnico e de produto**, local, **não commitado**, revisado em 20/11/2026. **Nada foi implementado, configurado, contratado ou ativado.** Posicionamento: **Mais mundo. Menos boletos.**

**Piloto:** origem **Rio de Janeiro**, sendo **GIG e SDU para voos** (origens distintas) e o **município do Rio para transporte terrestre**; abrangência **Brasil inteiro**; público inicial: viajantes brasileiros que buscam economizar.

**Regra do produto:** a jornada é *descobrir → comparar → consultar preço e condições → consolidar o orçamento → comprar ou reservar por link válido → organizar → acompanhar gastos*. **A conversão para compra é parte central.** Não construímos cópias de Rome2Rio nem de Booking: integramos fontes, parceiros e links.

**Convenções.** **[FATO]** verificado no código ou na documentação do repositório; **[PROPOSTA]** desenho a validar; **[A CONFIRMAR]** depende de parceiro, API, fonte ou decisão e **não é assumido**. **Código preparado não é integração ativa**: nenhuma integração com parceiro é chamada de ativa sem validação **no ambiente e no parceiro real**; hoje nenhuma foi validada nessas condições, e os afiliados permanecem **desligados**.

**O que mudou nesta revisão:** links classificados em oferta específica, busca e página informativa (6.2); destinos como **candidatos** avaliados por critérios, com seleção só depois do relatório de cobertura (3); esforço separado em quatro tipos de trabalho e estimativas só **preliminares** (10.2); GIG e SDU distintos e GTFS sem preço (4.1); perfis de orçamento como regras de seleção (8); alimentação e deslocamento local **omitidos** na Onda 1 (3.4); checklist e gasto realizado explícitos (7 e 8); validade **por fonte** (6.3); modelo de oferta com campos opcionais (6.1); resolvedor de links determinístico (6.4); critérios de aceite adicionais (10.4).

## 1. Arquitetura proposta

Princípio: **camadas finas sobre o que existe**, sem duplicar motor e sem agentes paralelos.

```
Fontes (voos, hospedagem, atrações, base editorial, GTFS)
        │  adaptadores (um por fonte; cada um declara a classe do link e a regra de validade da SUA fonte)
        ▼
Camada de ofertas ── Offer (modelo universal, campos opcionais) ── resolvedor de links determinístico
        │                                                          (lista de permissões; sem IA)
        ├────────► Motor de orçamento ÚNICO (computeBudget) ◄── perfis = regras de SELEÇÃO de itens
        ▼                         │
 Telas (Descubra, Transporte, Hospedagem, Passeios, Meu plano) ◄── Guia (UM agente, só orquestra)
                                  ▼
                  Viagem + checklist de reservas + gasto realizado (local primeiro)
```

- **Dados:** base editorial validada (`base.json` + `npm run kb:validate`) para destinos; preço ao vivo só de fonte consultável (hoje: voos).
- **Ofertas:** módulo novo (proposto `src/services/offers/`) com o modelo da seção 6 e um adaptador por fonte. Reaproveita o modelo de preço de `src/services/trip/price.js`.
- **Conversão:** o **resolvedor de links** é código determinístico com lista de permissões; classifica cada saída (6.2) e valida o destino. Ele **substitui a lógica espalhada** em `outbound.js`, `externalLink.js` e `searchSites.js` **sem enfraquecer as garantias já testadas** (lista de permissão do Aviasales, nenhum marcador por padrão).
- **Orçamento:** `computeBudget` é o único motor; os perfis escolhem **quais itens** entram nele.
- **Guia:** um agente com ferramentas (seção 9). Nunca constrói nem inventa destinos de compra.
- **Persistência:** local primeiro (`localStorage`, **no navegador, sem sincronização automática entre dispositivos**); sincronizar e compartilhar exige Supabase, fora desta onda.
- **Segurança e operação:** tudo atrás do controle de acesso existente; novas rotas reutilizam os limites por rota; **afiliados desligados** (decisão D-01 da Missão 14) até decisão expressa.

## 2. Mapa dos recursos existentes

| Recurso | Estado real [FATO] | Reaproveitamento |
|---|---|---|
| Descoberta (Descubra) | Motor determinístico, interpretador em português sem IA, recomendador, `planFromResult`. **Base vazia** (`base.json` com listas vazias; trava contra dados de teste em produção) | Total; falta dado |
| Início e Explorar | 4 cartões **demonstrativos** sem preço; Explorar também tem busca de lugares | Substituir pelos destinos do piloto depois de E1 |
| Voos | Aviasales Data API via Travelpayouts, preço de **cache de até 48 h**. Link `www.aviasales.com/search/…`, sem marcador: **é uma página de busca**, e o botão hoje se chama **"Comprar no site"** (`FlightsCard`, `RouteExplorer`), o que contradiz a regra de rótulo (corrigir em E2/E3). Lista de **46 cidades**, **16 no Brasil**; o Rio aparece **só como GIG: SDU não está na lista**. Validado com uma resposta real em missão anterior, não reverificado agora | Base da camada de transporte |
| Transporte terrestre | Item "trecho terrestre" **sem preço**; GTFS importável (Rio, SPTrans, ANTT: URLs a configurar no servidor, **nenhum feed validado**); OTP sem URL; busca por Google `site:` em Buser, ClickBus, Quero Passagem, Guichê Virtual; combo ônibus + voo com **valor digitado pela pessoa** | GTFS só para horários e trajetos |
| Hospedagem | Stay Finder: OpenStreetMap, Wikivoyage, Cadastur (CSV opcional), submissões da comunidade; 6 tipos; classes de preço. OSM quase nunca traz preço. **Sem foto, nota, disponibilidade nem link de reserva por local**; "Pesquisar" abre uma busca no Google restrita a Booking.com ou Hostelworld | Adaptar para `Offer` |
| Passeios | **Não existe** módulo; categoria "Passeios" do plano é manual; `activities` da base vazia; Klook é espaço reservado sem URL | Novo adaptador |
| Orçamento | `computeBudget` **único** (Descubra e Planejador). **Sem perfis e sem gasto realizado** | Estender, não reescrever |
| Viagens | Vários planos no navegador; "Salvos" guarda só cartões demonstrativos; sem entidade de viagem, datas ou itinerário | Nova entidade local |
| Guia (Chat e Roteiro com IA) | 1 agente com 10 ferramentas e verificador de valores; **desligado**, IA congelada | Base das ferramentas |
| Afiliados | Código para marcador e Partner Links API, widget de terceiro, `partners.js` (6 parceiros, **todas as URLs vazias**), verificação de site do Omio via Impact. **Nada ativo; nenhuma conta confirmada** | Só estrutura |
| Comunidade, Perfil | Código completo, **desligados**; Supabase nunca validado | Fora da Onda 1 |

## 3. Estratégia de destinos do piloto

### 3.1 Princípio
Os **15 destinos abaixo são candidatos, não uma seleção aprovada.** A seleção definitiva acontece **depois** do levantamento e do **relatório de cobertura** (E1), por decisão do dono do projeto. **Nenhum preço, tempo, disponibilidade ou rota é usado para justificar a escolha**: o que não tiver fonte fica "a levantar".

### 3.2 Critérios objetivos de avaliação
Cada candidato é avaliado nestes seis critérios, **com evidência citada** (fonte e data). Resultado por critério: **atende**, **parcial**, **não atende** ou **sem dado** (não há nota numérica e não há "peso" inventado).

| # | Critério | O que se verifica (evidência exigida) |
|---|---|---|
| C1 | **Cobertura de transporte a partir do Rio** | existem fontes utilizáveis para ao menos um modo (voo consultável por aeroporto, horário de ônibus, rota pública), citadas e datadas |
| C2 | **Fontes utilizáveis para hospedagem** | o Stay Finder (ou outra fonte permitida) devolve estabelecimentos identificáveis no destino; quantos e de que tipos |
| C3 | **Informações verificáveis** | descrição, atrações e (se houver) melhor período com fonte citável |
| C4 | **Diversidade** | o conjunto final cobre regiões e perfis (natureza, praia, cultura, cidade) sem repetição excessiva |
| C5 | **Jornada de compra ou reserva possível** | para o destino há ao menos um destino de link **válido** para transporte e para hospedagem (de qualquer das três classes, com o rótulo correto) |
| C6 | **Qualidade e atualidade dos dados** | datas de consulta e regras de atualização de cada fonte; dados desatualizados ou sem data contam como "parcial" ou "sem dado" |

### 3.3 Candidatos [PROPOSTA]
Coluna "IATA na lista hoje" é **fato do repositório** (a lista atual de cidades de voo). As demais colunas dependem do levantamento.

| # | Destino | UF | Perfil de viagem | IATA na lista hoje |
|---|---|---|---|---|
| 1 | Paraty | RJ | praia, cultura | não |
| 2 | Ilha Grande (Angra dos Reis) | RJ | natureza, praia | não |
| 3 | Arraial do Cabo | RJ | praia | não |
| 4 | Itatiaia / Visconde de Mauá | RJ | natureza | não |
| 5 | Ouro Preto | MG | cultura | não (BH: CNF) |
| 6 | Belo Horizonte | MG | cidade | CNF |
| 7 | São Paulo | SP | cidade, cultura | GRU |
| 8 | Ubatuba | SP | praia, natureza | não |
| 9 | Florianópolis | SC | praia, cidade | FLN |
| 10 | Foz do Iguaçu | PR | natureza | IGU |
| 11 | Salvador | BA | cultura, cidade, praia | SSA |
| 12 | Chapada Diamantina (Lençóis) | BA | natureza | não (SSA fica fora do destino) |
| 13 | Recife / Olinda | PE | cultura, cidade | REC |
| 14 | Fortaleza / Jericoacoara | CE | praia | FOR |
| 15 | Brasília | DF | cidade, cultura | BSB |

Perfis e regiões foram escolhidos pelo critério C4 (diversidade); **nenhum deles já passou nos critérios C1, C2, C3, C5 e C6**. O conjunto pode mudar (entrar, sair, ser substituído) depois do relatório.

### 3.4 Campos por destino

| Campo | Existe no esquema? | Fonte permitida | Observação |
|---|---|---|---|
| id, nome, UF, região, descrição, país, moeda, fuso | sim | editorial | |
| tags de perfil | sim (`tags`) | editorial | |
| coordenadas, aeroporto (IATA), rodoviária principal | **não: extensão proposta** | OSM, fonte oficial | necessário para voo, mapa e ônibus |
| melhor período para visitar | **não: extensão proposta** | **somente com fonte citada** | sem fonte, o campo fica **vazio** |
| transporte, com preço | sim | seção 4 | só com fonte; senão pendente |
| hospedagem, com preço | sim | seção 4 | só com fonte; senão pendente |
| **alimentação diária** | sim (`dailyFood`) | **omitido na Onda 1** | ver abaixo |
| **deslocamento local diário** | sim (`localTransportDaily`) | **omitido na Onda 1** | ver abaixo |
| passeios | sim (vazio) | seção 5 | |
| fontes e data de consulta | sim | cada valor cita uma fonte cadastrada | |
| orçamento total | derivado (`computeBudget`) | nunca digitado à mão | parcial enquanto houver pendência |

**Alimentação e deslocamento local:** na primeira onda **não se inventa custo nem se preenche campo sem metodologia**. Os campos ficam **omitidos** e aparecem como **pendentes**, com orçamento **parcial**. Uma estimativa só entra no futuro com **metodologia documentada, reproduzível e apoiada em fontes**, que explique: (1) a **unidade** considerada; (2) a **quantidade de dias ou utilizações**; (3) o **critério de cálculo**; (4) a **fonte e a data**; (5) as **limitações**. Sem isso, continua pendente.

### 3.5 Status de preço e origem de cada custo
Regras do motor **já implementadas** [FATO]: `confirmed`, `published`, `estimate` (estimativa explicada), `unknown`; preço sem valor, moeda, unidade, fonte ou data **vira `unknown`**; desconhecido **nunca vira zero**.

| Custo | Fonte realista hoje | Status esperado | Lacuna |
|---|---|---|---|
| Voo | consulta ao vivo à API (cache de até 48 h conforme a fonte); **não vai para a base estática** | publicado (cache), com data e hora | duração não vem da fonte atual |
| Ônibus | **sem API aberta**; preço observado no site da empresa **se os termos permitirem**, com data e evidência; ou valor informado pela pessoa; ou API de parceiro [A CONFIRMAR] | publicado, informado ou desconhecido | maior lacuna |
| Hospedagem | preço publicado pelo estabelecimento, com data e fonte; OSM quase nunca tem | publicado ou desconhecido | sem preço, é pendência |
| Alimentação e deslocamento local | **omitidos** (3.4) | pendente | metodologia |
| Passeios | preço publicado pelo prestador, com data | publicado ou desconhecido | |

**Consequência honesta:** muitos destinos terão resultado **parcial** no início ("não dá para afirmar que cabe"). Isso é o comportamento correto.

## 4. Estratégia de transporte e hospedagem

### 4.1 Transporte

**Origens:**
- **Voos:** **GIG e SDU são origens distintas.** Cada opção **identifica de qual aeroporto parte** (código e nome na tela). Quando a **fonte permitir**, as duas origens são **comparadas**; se a fonte não cobrir uma delas, a tela diz isso, sem completar. **Estado atual [FATO]:** a lista de cidades tem **só o GIG para o Rio**; a ampliação da lista (incluindo o SDU e os aeroportos dos destinos) e a cobertura do SDU na fonte de voos **não estão implementadas nem confirmadas** [A CONFIRMAR].
- **Terrestre:** o **município do Rio** é a origem geográfica; **não se confunde com os aeroportos**. Não se assume que a cobertura de ônibus exista: **hoje não existe fonte de preço**.

| Fonte | Tipo | Preço? | Duração? | Link | Estado |
|---|---|---|---|---|---|
| Aviasales Data API (via Travelpayouts) | **API de pesquisa** (cache) | sim, de cache até 48 h | **não informada hoje** (confirmar na resposta real) | página de **busca** do parceiro | funcional; token no servidor |
| Busca por site (Buser, ClickBus, Quero Passagem, Guichê Virtual) | **pesquisa externa** | não | não | **busca** | existe; rotulada como pesquisa |
| **GTFS** (Rio, SPTrans e outros) | dados abertos de **horários e trajetos do transporte público**, por município | **não**: **não é fonte de preço de passagem** (e não cobre ônibus interestadual) | sim (programada) | não | URLs e licenças **não validadas** |
| GTFS/horários ANTT (interestadual) | **[A CONFIRMAR]** se a ANTT publica o conjunto; **mesmo assim traria horários, não preço** | não | possível | não | não validado |
| Busbud, Omio, APIs de ônibus (Buser, ClickBus) | **API pendente** [A CONFIRMAR] | possível | possível | possível | não existem no projeto; exigem aprovação e termos |
| Combinação ônibus + voo | cálculo local | **valor do ônibus digitado pela pessoa** | não | só o voo (busca) | existe |

**Experiência proposta** (tela "Como ir"): linhas com **modo, origem (aeroporto ou município), destino, preço, duração (quando houver), fonte, data da consulta e link**. Regras:
- **Voo com preço:** linha com preço **publicado (cache)**, aeroporto de saída identificado, data e hora da consulta, botão **"Pesquisar este voo no Aviasales"** (o link é de **busca**; o preço lá pode ser outro). **Nunca "Comprar"** enquanto o destino for uma busca.
- **Trecho terrestre sem preço:** linha **"preço não informado"**, botão **"Pesquisar passagens"** (busca); **nunca** como oferta confirmada, **nunca** no ranking de menor preço.
- **Multimodal:** só calcula com valor informado, rotulado "informado por você".
- **Ranking** só entre linhas com preço; as sem preço ficam à parte e **não competem** como se tivessem custo conhecido.

### 4.2 Hospedagem

Tipos: hotéis, hostels, pousadas, apartamentos, campings. **Apartamentos não têm fonte hoje**; entram só com fonte ou parceiro validados [A CONFIRMAR].

**Quatro situações, sempre diferenciadas:**
1. **Estabelecimento identificado:** existe na fonte (nome, tipo, local), **sem** garantia de página, preço ou reserva.
2. **Página informativa:** site ou página que descreve o estabelecimento (o próprio ou o da fonte), **sem** garantia de reserva.
3. **Busca no parceiro:** leva a uma pesquisa de opções; **não é oferta**, não prova preço nem disponibilidade.
4. **Oferta efetivamente reservável:** página própria da oferta, com condições consultáveis (**só quando a fonte ou o parceiro a fornecem e foi validada**).

**Regras:** preço e disponibilidade **só com fonte**; **nunca** prometer reserva direta quando houver só busca; **nunca** afirmar disponibilidade que a fonte não deu (ausência de dado é "não verificada", não "disponível"). O Stay Finder hoje entrega a situação 1 (e a 3 por busca no Google restrita ao site do parceiro); as situações 2 e 4 dependem de dados que as fontes atuais, em geral, não trazem.

| Fonte | Tipo | Preço | Disponibilidade | Reserva |
|---|---|---|---|---|
| OSM, Wikivoyage, Cadastur, comunidade (Stay Finder) | APIs abertas de **descoberta** | raramente | **não** | **não** |
| Booking.com, Hostelworld, Airbnb | hoje **só busca** (Google `site:`) | não | não | **busca** apenas |
| APIs ou programas de afiliados desses parceiros | **pendentes** [A CONFIRMAR] | possível | possível | possível |

## 5. Estratégia de passeios e experiências

**Início com atrações gratuitas ou informativas que tenham fonte e página válida.** Compra só quando houver **destino de compra efetivamente funcional**; **integrações comerciais permanecem pendentes** até validação real.

| Fonte | Tipo | O que dá | Estado |
|---|---|---|---|
| Wikivoyage | texto aberto (já integrado para hospedagem) | atrações e o que fazer, **sem preço**, página informativa | integração existe; falta o adaptador de atração |
| OpenStreetMap (Overpass) | dados abertos | atrações, parques, museus, trilhas; **sem preço** | adaptador de atração novo |
| Cadastur | cadastro oficial | prestadores credenciados (cobertura de categorias a confirmar) | CSV opcional já usado para hospedagem |
| GetYourGuide, Viator, Klook e similares | programas ou APIs de terceiros [A CONFIRMAR] | oferta com preço e página de compra | **nenhum existe**; só o espaço da Klook, sem URL |

**Regras:** nenhum cartão sem URL funcional (como hoje em `activePartners`); atração só é "gratuita" **com fonte**; fase 1 = **consulta** (nome, local, descrição, fonte, **página informativa**); fase 2 = **compra** por link de parceiro, **depois** de ao menos um programa validado de verdade. Ofertas e cartões de parceiros **nunca** são criados sem URL funcional.

## 6. Modelo universal de ofertas

### 6.1 Campos obrigatórios e opcionais

O modelo se apoia no objeto `price` existente, mas **não exige de nenhuma fonte o que ela não fornece**.

**Obrigatórios para apresentar qualquer PREÇO de forma responsável:** **valor, moeda, unidade, fonte e data da consulta** (e o **status do preço**). Sem qualquer um deles, **o preço não é exibido** e o item aparece como "preço não informado".

**Opcionais (apresentados somente quando a fonte fornece):** disponibilidade, condições (bagagem, cancelamento, o que inclui), fotos, avaliações, data de publicação, validade, duração, afiliação.

| Campo | Obrig.? | Regra |
|---|---|---|
| `id`, `kind` (`transport`, `lodging`, `experience`), `name` | sim | |
| `price` { status, valor, moeda, unidade } | **só se houver preço** | nunca 0 para desconhecido |
| `source` { nome, url, licença } | sim | |
| `consultedAt` (data e hora da consulta) | **sim, se houver preço** | |
| `publishedAt` | não | só se a fonte informar |
| `validUntil` / regra de atualização | não | **por fonte** (6.3) |
| `availability` | não | `confirmed`, `unavailable` ou `unknown` (padrão); **ausência de informação = `unknown`**, nunca disponível |
| `conditions[]`, fotos, avaliações | não | só se vierem da fonte |
| `link` { destino, classe, rótulo } | não | sem destino válido, **sem botão** |
| `affiliate` | não | `null` enquanto afiliados estiverem desligados |

### 6.2 Classes de destino do link (e o que cada uma pode dizer)

| Classe | O que é | Rótulo do botão | Pode dizer "comprar" ou "reservar"? |
|---|---|---|---|
| **Oferta específica** | uma opção identificável, com página própria e condições consultáveis | "Ver oferta e comprar/reservar em <domínio>" | **sim** (e só nesta classe) |
| **Busca no parceiro** | leva o usuário a **pesquisar** opções; **não prova** oferta específica nem preço confirmado | "Pesquisar em <parceiro>" | **não** |
| **Página informativa** | descreve um estabelecimento ou atração; **não necessariamente permite** reservar ou comprar | "Ver informações em <domínio>" | **não** |
| (sem destino válido) | | **nenhum botão** | n/a |

Ortogonal à classe, a **origem comercial** do link: **direto** (sem comissão) ou **afiliado** (com marcador, selo "oferta patrocinada" e `rel="sponsored"`). **Afiliado permanece desligado.** Regra: **uma busca nunca é apresentada como oferta reservável**; a classe vem **declarada pelo adaptador a partir de evidência da fonte** (URL própria da oferta fornecida pela fonte) e **nunca é "promovida" automaticamente** de busca para oferta. Em caso de dúvida, vale a classe mais restrita (busca ou informativa).

### 6.3 Validade e atualização por fonte

**Não há validade universal para todos os preços.** Cada adaptador declara a regra de atualização e de cache **da sua fonte** (por exemplo, o voo carrega a informação de **cache de até 48 h**, que **não é generalizada** para hospedagem, ônibus ou passeios). A tela distingue: **data da consulta**, **data de publicação** (quando houver), **validade ou atualização** (quando a fonte informar) e **disponibilidade** (confirmada ou desconhecida). **Estado atual [FATO]:** o motor de viagens e o Stay Finder têm prazos próprios no código (30 dias no motor; 30 e 180 dias no Stay Finder); **esta onda não os estende** a fontes novas; revisar esses padrões é **decisão futura**.

### 6.4 Resolvedor de links (determinístico)

- **Código determinístico com lista de permissões** por parceiro (https, host exato, formato de caminho, parâmetros permitidos); rejeita o que não passa. **Sem rede e sem aprendizado.**
- **A IA nunca inventa, completa nem constrói destinos de compra.** O Guia só **referencia** ofertas já resolvidas pelo código.
- Link de busca é gerado **por código** a partir de um modelo por parceiro, **cujo formato exato precisa ser validado na documentação do parceiro** [A CONFIRMAR]; hoje o app só usa a busca do Google.
- A verificação de "link vivo" fica como rotina manual ou script fora do app; **nenhuma integração é chamada de ativa sem validação no ambiente e no parceiro real.**

## 7. Jornada de conversão

| Passo | Tela | O que acontece | Conversão |
|---|---|---|---|
| 1 | Descubra | pedido ou formulário, com pergunta de esclarecimento quando faltar dado | |
| 2 | Resultado | destinos que cabem, **parcial** ou nenhum, com motivos e fontes | |
| 3 | Como ir | comparação de transporte (4.1), com aeroporto de saída identificado | **Pesquisar voo** (busca); **pesquisar ônibus** (busca) |
| 4 | Onde ficar | situações 1 a 4 da hospedagem, rotuladas | **Pesquisar** ou **ver oferta**, conforme a classe |
| 5 | O que fazer | atrações com página informativa; compra só se houver destino funcional | |
| 6 | Meu orçamento | três perfis lado a lado, com o que está confirmado, estimado e pendente | |
| 7 | **Checklist de reservas** | cada item do plano com seus links e o estado | **Ponto central de conversão** |
| 8 | Minha viagem | itens, datas, valores **realizados** e saldo | |

**Regras do checklist e do gasto realizado:**
- **Clicar em um link não significa que houve compra ou reserva.** **Nenhum clique altera automaticamente o status.**
- **A pessoa registra manualmente** que comprou ou reservou.
- O **valor efetivamente pago é informado pela pessoa**.
- O estado **"aberto" não representa reserva confirmada** (apenas "o link foi aberto"; vale só como lembrete).
- O **gasto realizado é separado do orçamento planejado** (campos e totais distintos; o planejado não é sobrescrito).
- Na persistência local, os dados **ficam no navegador e não são sincronizados automaticamente entre dispositivos** (e se perdem se a pessoa limpar os dados do site; a tela deve avisar).
- Medir cliques de saída exige decisão de privacidade e atualização dos documentos legais **antes** de qualquer contagem; fica fora desta onda.

## 8. Integração do orçamento

**Estado [FATO]:** `computeBudget` é o **único** motor (Descubra e Planejador). Não existem perfis nem gasto realizado.

**Os perfis econômico, custo-benefício e confortável são regras de SELEÇÃO de itens, não motores de cálculo independentes.** Todos chamam `computeBudget`; só muda **quais itens** entram.

| Perfil | Regra de seleção [PROPOSTA] |
|---|---|
| **Econômico** | o item de **menor custo conhecido** por categoria, só entre opções **com preço de fonte** |
| **Confortável** | opções que cumprem os **critérios objetivos de conforto** definidos com os dados que existem (por exemplo, voo sem escala; hospedagem com quarto privado), **sem nota de terceiros** |
| **Custo-benefício** | o **menor custo entre as opções que cumprem critérios mínimos comparáveis de conforto**. **Não é "preço intermediário"** nem a opção do meio da lista. Os critérios mínimos são os mesmos usados no perfil confortável, em nível mínimo, e **só valem se o dado de cada opção existir** |

**Dados insuficientes:** uma opção sem o dado que o critério exige **não é tratada como equivalente às demais**: sai da comparação do perfil e é listada à parte como "não comparável: falta <dado>". Quando faltar informação, o perfil mostra **orçamento parcial** e **lista exatamente o que está pendente**; nada é preenchido por suposição. A definição exata dos critérios mínimos é **decisão futura** do dono do projeto. **Duplicação:** nenhuma; regras novas entram em `budget.js` e `recommender.js`, não em tela.

**Gasto realizado:** campo "valor pago" por item do plano, informado pela pessoa (seção 7), com planejado e realizado **separados** e o saldo entre eles.

## 9. Papel do Guia AI

**Um único agente orquestrador** (o agente de Chat existente é a base). Ele **não calcula preço, não busca por conta própria e não cria destinos de compra**: chama ferramentas e entrega **cartões**; o botão vem do cartão resolvido pelo código, não do texto do modelo.

**Ferramentas:** existem `search_flights`, `search_flex_dates`, `compare_combo`, `search_campings`, `search_lodging`, `list_work_exchange`, `get_fx_rate`, `get_plan`, `propose_plan_items`, `record_user_value`. **A criar** (encapsulando as funções dos módulos): `recommend_destinations`, `get_transport_options`, `get_lodging_offers`, `get_experiences`, `compute_budget(perfil)`, `get_outbound_links` (devolve só links já resolvidos pelo código), `save_trip`.

**Exemplo "Tenho R$ 2.000, cinco dias e saio do Rio":** (1) destinos (resultado, parcial ou nenhum, com fontes); (2) opções reais de transporte e hospedagem; (3) `compute_budget` por perfil, mostrando o que cabe **e o que falta**, sem completar lacunas; (4) cartões com os links, rotulados pela classe; (5) `propose_plan_items` e `save_trip`, **com confirmação da pessoa**.

**Regras:** só valor vindo de ferramenta ou informado pela pessoa; nenhuma compra pelo agente; limites de turnos e diário já existentes; **fallback sem IA** (o Descubra já funciona sem modelo). **Esta onda não ativa IA nem gera chamadas pagas**; o Guia só é ligado depois de validar as etapas anteriores, com **decisão específica de reativação**.

## 10. Roadmap priorizado

### 10.1 Ordem de execução e dependências

Sequência **fixa**; **não antecipar o Guia nem os afiliados** para compensar lacunas de dados ou de conversão.

| # | Entrega | Dependências | Integrações |
|---|---|---|---|
| **E1** | **Base piloto:** levantamento, avaliação dos candidatos pelos critérios C1 a C6, **relatório de cobertura**, seleção pelo dono do projeto e só então carga da base. **Primeiro validar os dados; só depois alimentar a base definitiva** | decisões da seção 11; acesso às fontes | fontes abertas; `kb:validate` |
| **E2** | **Modelo universal de oferta e política de links:** como cada fonte vira oferta e como cada destino de link é classificado (6.2), incluindo corrigir rótulos como "Comprar no site" quando o destino for busca | E1 (para exibir dados reais) | adaptadores |
| **E3** | **Transporte:** comparação de voos (GIG e SDU distintos, quando a fonte permitir) e opções terrestres, **separando preço de pesquisa** | E1, E2 | Aviasales (existente); GTFS (horários, a validar) |
| **E4** | **Hospedagem:** fontes, comparação e acesso a páginas válidas (situações 1 a 4) | E2 | Stay Finder; busca por parceiro |
| **E5** | **Orçamento e checklist:** três perfis, reservas registradas manualmente e gasto realizado | E1 a E4 | `computeBudget` |
| **E6** | **Passeios e experiências:** atrações e links válidos | E2 | fontes abertas |
| **E7** | **Guia AI**, só depois da validação das etapas anteriores e com **decisão específica de reativação** | E1 a E6 | ferramentas do Guia |
| **E8** | **Afiliados**, só após **aprovação dos programas, revisão jurídica, transparência e autorização expressa** | aprovações externas; decisão sobre D-01 | programas de parceiros [A CONFIRMAR] |

### 10.2 Esforço: quatro tipos de trabalho, separados

Os quatro **não se somam** e **nenhum número abaixo é prazo garantido**.

| Tipo de trabalho | Como é tratado |
|---|---|
| **Desenvolvimento técnico** | estimativa **preliminar**, só para E1 a E5 (abaixo); revisada quando o escopo de cada entrega for aprovado |
| **Pesquisa e curadoria editorial** | **sem estimativa**: depende da lista final de destinos e do relatório de cobertura |
| **Validação de fontes e dados** | **sem estimativa**: depende das fontes (licença, termos, formato, atualização) |
| **Manutenção e atualização** | **sem estimativa**: depende da frequência de atualização de cada fonte; precisa de um responsável e de uma rotina, a definir |

**Desenvolvimento técnico, estimativa preliminar** (dias de desenvolvimento, **não** inclui os outros três tipos; **não** é prazo):

| Entrega | Faixa preliminar |
|---|---|
| E1 (extensão do esquema, relatório de cobertura, carga validada) | 4 a 6 dias |
| E2 | 4 a 6 dias |
| E3 | 4 a 5 dias |
| E4 | 4 a 6 dias |
| E5 | 4 a 6 dias |
| E6, E7, E8 | **sem estimativa**: o escopo ainda não está definido (depende de E1 a E5, de decisão de reativação da IA e de aprovações de terceiros) |

### 10.3 Riscos e custos potenciais

**Riscos:** (1) **dado e licença**: sem dado confiável o produto continua "parcial"; (2) **dependência de terceiros** para ônibus, hospedagem e passeios; (3) **preço desatualizado**, tratado **por fonte**; (4) **conversão por busca não gera receita** enquanto afiliados estiverem desligados; (5) **rótulo enganoso**: tratar busca como oferta; (6) **escopo**: antecipar Guia ou afiliados; (7) **manutenção**: dados editoriais envelhecem; (8) **gates do beta** (publicação, responsáveis, jurídico, ambiente real) valem independentemente destas entregas.
**Custos potenciais** (nenhum contratado): tempo editorial e de validação; revisão jurídica para afiliados; uso de IA (tokens) no E7; eventual plano pago de hospedagem; APIs de terceiros que cobrem por uso (**a reconfirmar**). **Hoje todo o custo é zero.**

### 10.4 Critérios de aceite

**Por entrega:**
- **E1:** relatório de cobertura por destino e critério (C1 a C6), com fontes e datas; seleção **aprovada pelo dono** depois do relatório; só então a base definitiva é carregada e passa em `kb:validate --production` (sem fonte de teste); todo preço tem fonte, moeda, unidade e data; campo sem fonte está **omitido**; alimentação e deslocamento local **omitidos**; o Descubra devolve resultados reais **ou parciais** para o Rio, com os estados corretos.
- **E2:** todo botão tem destino que passa no resolvedor; cada link tem classe (6.2) e rótulo compatível; nenhum cartão sem URL; os testes de links existentes seguem verdes.
- **E3:** a tela mostra preço, duração (quando houver), aeroporto ou município de origem, destino, fonte e data; GIG e SDU aparecem separados; trecho sem preço nunca ocupa o ranking de menor preço.
- **E4:** cada oferta indica a situação 1 a 4; preço e disponibilidade só com fonte; busca nunca vira "oferta".
- **E5:** os três perfis usam `computeBudget`; "custo-benefício" aplica o mínimo comparável (e não o preço do meio); opção sem dado sai do perfil e aparece como "não comparável"; clicar no link não altera status; o valor pago é digitado; planejado e realizado são separados.
- **E6:** nenhum cartão sem URL funcional; "gratuito" só com fonte; compra só com destino de compra funcional.
- **E7:** com IA **desligada**, o modo determinístico responde ao exemplo; nenhum destino de compra criado pela IA; nenhuma chamada paga sem decisão.
- **E8:** link de afiliado só renderiza com programa aprovado e configuração ativa; selo "oferta patrocinada"; ordenação independe de patrocínio; documentos legais atualizados; autorização expressa registrada.

**Critérios transversais (todas as entregas):**
1. **Nenhum link de busca é apresentado como oferta específica.**
2. **Nenhum botão de compra ou reserva aparece sem destino válido.**
3. **Nenhum clique altera automaticamente o status de reserva.**
4. **Nenhuma informação desconhecida é convertida em zero.**
5. **Nenhum preço é exibido sem fonte, moeda, unidade e data.**
6. **Nenhuma opção sem preço compete no ranking de menor preço como se tivesse custo conhecido.**
7. **GIG e SDU são identificados separadamente.**
8. **A ausência de dados produz resultado parcial, nunca informação inventada.**
9. **Os links de saída são gerados e validados por código determinístico, não pela IA.**
10. **Nenhuma integração é chamada de ativa sem validação no ambiente e no parceiro real.**

## 11. Decisões futuras e escopo recomendado do E1

**Decisões do dono do projeto (nada foi decidido por este documento):**
1. Lista final dos destinos (**depois** do relatório de cobertura).
2. Confirmar GIG e SDU como origens de voo e a forma de comparação, **se a fonte permitir**.
3. Definição exata dos critérios mínimos de conforto do perfil custo-benefício.
4. Quando e como reconsiderar a decisão de afiliados desligados (D-01), e quais programas tentar.
5. Política de medição de cliques (privacidade).
6. Regra de validade por fonte para fontes novas (hoje o código tem prazos próprios, 6.3).
7. Quem mantém os dados e com que frequência (manutenção).
8. Metodologia de alimentação e deslocamento local, **só se** se decidir incluí-los em onda futura.

**Escopo recomendado para iniciar o E1 [PROPOSTA, não executado]:**
1. Fixar a **rubrica** de avaliação (critérios C1 a C6, resultado atende, parcial, não atende ou sem dado).
2. Fazer o **levantamento documental** dos 15 candidatos: para cada um, fontes de transporte a partir do Rio (voo por aeroporto, horário de ônibus, GTFS), fontes de hospedagem, informações verificáveis e destinos de link possíveis, **com URL, licença e data**; **sem preço, tempo ou rota presumidos**.
3. Produzir o **relatório de cobertura** (um relatório por candidato e um quadro comparativo), no mesmo formato de cobertura que o `kb:validate` já emite.
4. **Apresentar o relatório ao dono do projeto para a seleção definitiva.**
5. **Somente após a aprovação:** estender o esquema (coordenadas, aeroporto, melhor período com fonte) e carregar a base definitiva, validada com `kb:validate --production`.
Os passos 1 a 4 **não alteram código**; o passo 5 **exige autorização separada**.

**Aguardando autorização.** Nada deste documento foi implementado, e o E1 **não** foi iniciado.
