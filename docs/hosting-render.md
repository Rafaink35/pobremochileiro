# Hospedagem no Render

O app roda como **um serviço Node** (`server.mjs`): serve o site (`dist/`) e as rotas `/api/*` (voos, calendário, datas flexíveis, chat, roteiro).
O Render lê o `render.yaml` da raiz. As funções em `netlify/functions/` continuam as mesmas, então voltar à Netlify é só apontar o domínio de novo.

## Variáveis de ambiente (painel do Render → Environment)

Nunca coloque segredos no GitHub: cadastre-os só no painel do Render (`sync: false` no `render.yaml`).

### Obrigatórias (sem elas, o servidor responde 503 a TUDO, menos `/healthz`)
| Variável | Para quê | Onde é lida |
|---|---|---|
| `BETA_ACCESS_SECRET` | assina e verifica as sessões do beta fechado (HMAC); mínimo 32 caracteres | servidor ([src/services/access/config.js](../src/services/access/config.js)) |
| `BETA_ACCESS_INVITES` | lista JSON dos convites ativos (id + verificador scrypt; nunca a credencial) | servidor (idem) |

Gere e gerencie os dois com `node scripts/beta-access.mjs secret|invite|renew|revoke|check` (nunca à mão). Trocar o segredo invalida **todas** as sessões abertas; trocar a lista (renovar/revogar um convite) invalida só as sessões daquele convite. Veja [docs/beta-access.md](beta-access.md).

### Necessária para Overpass/Nominatim/Wikivoyage (sem ela, só essas três fontes ficam desativadas — o resto do app continua)
| Variável | Para quê | Onde é lida |
|---|---|---|
| `OVERPASS_CONTACT` | e-mail ou URL de contato, obrigatório no User-Agent dessas consultas; sem ele o governador recusa tudo (**503** `contact_required`) | servidor ([src/services/net/governor.js:37,152](../src/services/net/governor.js), [src/services/net/governors.js:37](../src/services/net/governors.js)) |

### Necessária para chat/roteiro com IA (sem ela, essas duas rotas respondem 401 pra qualquer um, logado ou não)
| Variável | Para quê | Onde é lida |
|---|---|---|
| `SUPABASE_URL`, `SUPABASE_ANON_KEY` | o servidor validar o token de login de quem chama `/api/chat` e `/api/roteiro`; sem elas `verifyUser()` sempre retorna nulo ([src/services/roteiro/auth.js:4](../src/services/roteiro/auth.js)), e as duas rotas respondem **401** ("entre na sua conta") pra sempre — não um 503 "não configurado" como as fontes abaixo, e mesmo para quem está de fato logado ([netlify/functions/chat.mjs](../netlify/functions/chat.mjs), [netlify/functions/roteiro.mjs](../netlify/functions/roteiro.mjs)) | servidor |

### Opcionais (cada ausência só desativa/degrada a função correspondente, sem afetar o resto do app — o efeito exato varia por variável, descrito em cada linha)
| Variável | Para quê | Onde é lida |
|---|---|---|
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` | login e banco no navegador (chave **anon**, nunca a `service_role`); sem elas `hasBackend` fica falso e o app roda em modo demonstração — chat, perfil e trabalho em troca mostram um aviso "não configurado" em vez de quebrar; não é 503 ([src/api/supabase.js](../src/api/supabase.js), [src/components/ChatAgent.jsx](../src/components/ChatAgent.jsx), [src/screens/Profile.jsx](../src/screens/Profile.jsx), [src/screens/Stays.jsx](../src/screens/Stays.jsx)) | na **construção** (build): mude e refaça o deploy |
| `TRAVELPAYOUTS_TOKEN`, `TRAVELPAYOUTS_MARKER`, `TRAVELPAYOUTS_TRS` | voos e links de afiliado; sem `TOKEN`/`MARKER`, voos/calendário/datas flexíveis respondem **503** "voos não configurados no servidor" ([netlify/functions/flights.mjs:51](../netlify/functions/flights.mjs)) | servidor |
| `GEMINI_API_KEY`, `GEMINI_MODEL`, `AI_PROVIDER` | só afeta `/api/chat` (Gemini tem prioridade sobre Anthropic se a chave estiver definida, ou se `AI_PROVIDER=gemini`); `/api/roteiro` nunca usa Gemini — é só Anthropic, fixo no código ([netlify/functions/chat.mjs:38-44](../netlify/functions/chat.mjs)) | servidor |
| `ANTHROPIC_API_KEY`, `CHAT_MODEL` | em `/api/chat` é o provedor alternativo ao Gemini: sem nenhum dos dois, **503** "assistente ainda não configurado" ([netlify/functions/chat.mjs:79](../netlify/functions/chat.mjs)); já em `/api/roteiro` é o **único** provedor (não usa `CHAT_MODEL`, e sim `ROTEIRO_MODEL`): sem `ANTHROPIC_API_KEY`, sempre **503**, mesmo com `GEMINI_API_KEY` definida ([netlify/functions/roteiro.mjs:50](../netlify/functions/roteiro.mjs)) | servidor |
| `OVERPASS_DAILY_BUDGET`, `GEOCODER_DAILY_BUDGET`, `WIKIVOYAGE_DAILY_BUDGET` | orçamento diário de consultas a cada fonte (padrão conservador do projeto); sem elas, só os padrões valem — não é erro | servidor |
| `ATTRACTIONS_TICKET_SECRET` | assina o bilhete de destino das Atrações; vazio/curto = modo seguro degradado, não quebrado; não é 503 | servidor |
| `ATTRACTIONS_OVERPASS_URL` | ativa a busca real de atrações (OpenStreetMap); sem ela a função responde `{ status: 'disabled' }` e não chama nada externo — não é 503 ([netlify/functions/attractions.mjs:4](../netlify/functions/attractions.mjs)) | servidor |
| `GTFS_RIO_URL`, `GTFS_SPTRANS_URL`, `GTFS_ANTT_URL` | feeds GTFS brasileiros; sem a variável do feed pedido, essa rota responde **503** `feed "<nome>" não configurado no servidor` ([netlify/functions/gtfs.mjs:20](../netlify/functions/gtfs.mjs)) | servidor |

Veja `.env.example` para a lista completa (inclui ajustes finos do rate limiting de login, proxy confiável etc.).

## Content-Security-Policy

O portão (`/acesso`, 503) e o app autenticado (`index.html`, assets, `/api/*`) têm CSPs **diferentes**, definidas em código, não aqui:
- Portão: `src/services/access/gate.js` (`GATE_HEADERS`) — bem mais restritiva (`default-src 'none'`), porque são só páginas estáticas.
- App: `server.mjs` (`SECURITY_HEADERS`/`APP_CSP`) — permite os hosts externos que o navegador realmente chama (Supabase, Unsplash, Wikipédia, AwesomeAPI); todo o resto passa por `/api/*`, same-origin.

Se um recurso externo novo for adicionado ao frontend (ex.: `VITE_ROUTING_API_BASE_URL` apontando para um OpenTripPlanner externo), o host dele precisa entrar em `connect-src` no `APP_CSP` — a CSP não detecta isso automaticamente.

## Verificação local
`npm run build && npm start` e abra http://localhost:3000. `/healthz` responde `ok`; `/api/flights` responde 503 sem token.
