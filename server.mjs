// Servidor Node simples para hospedar o app fora da Netlify (ex.: Render): serve a pasta `dist` e roteia /api/* para as
// MESMAS funções usadas na Netlify (netlify/functions/*.mjs, que usam Request/Response padrão). Assim o código é portátil:
// dá para voltar à Netlify sem mudar nada, e este arquivo não é usado lá.
import http from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Readable } from 'node:stream';
import { createConfigProvider } from './src/services/access/config.js';
import { createAccessGate, describeAccess } from './src/services/access/gate.js';
import { normalizeOrigin } from './src/services/access/limiter.js';
import { validateContact } from './src/services/net/contact.js';

const MAX_BODY_BYTES = 1_000_000;
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp',
  '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
};
// Cabeçalhos que dizem "quem é o cliente" mas que o PRÓPRIO cliente pode escrever. Saem antes do handler: a identidade das rotas /api vem
// de `access.identify(req)` (convite autenticado + endereço pelo `clientAddress` do BK-03), nunca daqui.
const CLIENT_IP_HEADERS = ['x-forwarded-for', 'x-real-ip', 'forwarded', 'true-client-ip', 'cf-connecting-ip', 'x-client-ip', 'x-cluster-client-ip'];
// CSP do APP (depois do portão: index.html, assets, /api/*). A do portão (login/503) é mais restritiva e vive em
// src/services/access/gate.js — GATE_HEADERS; esta aqui NUNCA a substitui, só preenche onde o portão deixa passar
// (server.mjs aplica SECURITY_HEADERS primeiro e os headers da resposta depois, então os do portão sempre vencem).
// Sem 'unsafe-inline' em script-src e sem 'unsafe-eval': o build do Vite gera só <script type="module" src=...>
// (nenhum script inline, nenhum eval em produção — só em dev, que não usa este servidor). style-src precisa de
// 'unsafe-inline' porque componentes React definem `style={{ backgroundImage: ... }}` (atributo style, não <style>),
// ex.: src/components/DestinationCard.jsx e src/screens/Detail.jsx.
// Hosts externos, só os REALMENTE chamados pelo navegador (tudo o mais passa por /api/*, same-origin):
//   https://*.supabase.co            login/dados (src/api/supabase.js) e fotos de posts (src/hooks/usePosts.js, Storage)
//   https://images.unsplash.com      fotos de destino (src/components/DestinationCard.jsx, src/screens/Detail.jsx)
//   https://upload.wikimedia.org     miniaturas da Wikipédia (src/api/places.js)
//   https://pt.wikipedia.org         busca de lugares na Wikipédia (src/api/places.js)
//   https://economia.awesomeapi.com.br  cotação de câmbio (src/api/fx.js)
// LIMITAÇÃO CONHECIDA: se VITE_ROUTING_API_BASE_URL (OpenTripPlanner, src/services/transport/providerRegistry.js)
// for configurada com um host externo, esse host também precisa entrar em connect-src — hoje a variável não está
// definida no render.yaml, então o provedor fica inativo e nenhuma chamada sai para fora.
const APP_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: https://images.unsplash.com https://upload.wikimedia.org https://*.supabase.co",
  "font-src 'self'",
  "connect-src 'self' https://*.supabase.co https://economia.awesomeapi.com.br https://pt.wikipedia.org",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'", // clickjacking: equivalente ao X-Frame-Options abaixo, suportado por navegadores mais novos
].join('; ');
const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'x-frame-options': 'DENY', // clickjacking para navegadores sem suporte a frame-ancestors
  'content-security-policy': APP_CSP,
};

const HERE = path.dirname(fileURLToPath(import.meta.url));

/** Rotas de API -> módulo da função (carregado sob demanda, para não exigir chaves de quem não usa a rota). */
export const API_ROUTES = {
  '/api/flights': './netlify/functions/flights.mjs',
  '/api/calendar': './netlify/functions/calendar.mjs',
  '/api/flex': './netlify/functions/flex.mjs',
  '/api/roteiro': './netlify/functions/roteiro.mjs',
  '/api/chat': './netlify/functions/chat.mjs',
  '/api/gtfs': './netlify/functions/gtfs.mjs',
  '/api/stays': './netlify/functions/stays.mjs',
  '/api/attractions': './netlify/functions/attractions.mjs',
};

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw Object.assign(new Error('corpo grande demais'), { status: 413 });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function fileFor(distDir, urlPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  const candidate = path.normalize(path.join(distDir, decoded));
  if (candidate !== distDir && !candidate.startsWith(distDir + path.sep)) return null; // bloqueia ../
  try {
    const s = await stat(candidate);
    if (s.isFile()) return { file: candidate, size: s.size };
  } catch {
    // não existe
  }
  return null;
}

export function createAppServer({ distDir = path.join(HERE, 'dist'), routes = API_ROUTES, loadHandler = (rel) => import(pathToFileURL(path.join(HERE, rel)).href).then((m) => m.default), access = null } = {}) {
  // `access` = portão de acesso ao beta (src/services/access). A entrada real (abaixo) SEMPRE o passa; sem ele (testes/ferramentas) nada é barrado.
  const root = path.resolve(distDir);
  // Com o portão ativo, nada que sai daqui pode ficar em cache compartilhado (CDN/proxy): serviria o app a quem não entrou.
  const privatize = (headers) =>
    access ? { ...headers, 'cache-control': String(headers['cache-control'] ?? 'no-cache').replace(/\bpublic\b/g, 'private'), vary: 'Cookie' } : headers;
  return http.createServer(async (req, res) => {
    const send = (status, body, headers = {}) => {
      res.writeHead(status, { ...SECURITY_HEADERS, ...headers });
      res.end(body);
    };
    try {
      // O alvo da requisição vem do cliente e pode ser inválido (ex.: `//`, `http://`, `//[`): tem de virar 400 e NUNCA derrubar o processo.
      // (Antes, este `new URL` ficava fora do `try`: a rejeição não tratada encerrava o Node com código 1.)
      let url;
      try {
        url = new URL(req.url, 'http://localhost');
      } catch {
        return send(400, JSON.stringify({ error: 'requisição inválida' }), { 'content-type': 'application/json', connection: 'close' });
      }
      if (url.pathname === '/healthz') return send(200, 'ok', { 'content-type': 'text/plain' }); // público de propósito: a plataforma checa a saúde sem sessão

      if (access) {
        const verdict = await access.handle(req, url); // null = sessão válida, segue; senão resposta pronta (acesso, 302, 401, 429, 503…)
        if (verdict) {
          res.writeHead(verdict.status, { ...SECURITY_HEADERS, ...verdict.headers });
          return res.end(req.method === 'HEAD' ? undefined : verdict.body);
        }
      }

      if (url.pathname.startsWith('/api/')) {
        const rel = routes[url.pathname];
        if (!rel) return send(404, JSON.stringify({ error: 'rota não encontrada' }), { 'content-type': 'application/json' });
        const handler = await loadHandler(rel);
        const hasBody = !['GET', 'HEAD'].includes(req.method);
        const body = hasBody ? await readBody(req) : undefined;
        const client = access?.identify ? access.identify(req) : { invite: null, origin: normalizeOrigin(req.socket?.remoteAddress), originReliable: false };
        const headers = { ...req.headers };
        for (const h of CLIENT_IP_HEADERS) delete headers[h];
        const aborter = new AbortController(); // o cliente desconectou antes do fim da resposta: cancela as consultas externas em curso
        res.on('close', () => { if (!res.writableFinished) aborter.abort(); });
        const request = new Request(`http://${req.headers.host ?? 'localhost'}${req.url}`, { method: req.method, headers, body, signal: aborter.signal });
        const response = await handler(request, { client, signal: aborter.signal });
        res.writeHead(response.status, { ...SECURITY_HEADERS, ...privatize(Object.fromEntries(response.headers)) });
        if (!response.body) return res.end();
        const stream = Readable.fromWeb(response.body);
        req.on('close', () => stream.destroy()); // cliente saiu: para de gerar
        stream.on('error', () => res.end());
        return stream.pipe(res);
      }

      if (!['GET', 'HEAD'].includes(req.method)) return send(405, 'método não permitido', { allow: 'GET, HEAD' });
      const asked = url.pathname === '/' ? '/index.html' : url.pathname;
      let found = await fileFor(root, asked);
      let spaFallback = false;
      if (!found && !path.extname(asked)) {
        found = await fileFor(root, '/index.html'); // rotas do app (hash) e URLs sem extensão
        spaFallback = true;
      }
      if (!found) return send(404, 'não encontrado', { 'content-type': 'text/plain; charset=utf-8' });
      const ext = path.extname(found.file).toLowerCase();
      const immutable = found.file.includes(`${path.sep}assets${path.sep}`);
      res.writeHead(
        200,
        privatize({
          ...SECURITY_HEADERS,
          'content-type': TYPES[ext] ?? 'application/octet-stream',
          'content-length': found.size,
          'cache-control': immutable && !spaFallback ? 'public, max-age=31536000, immutable' : 'no-cache',
        }),
      );
      if (req.method === 'HEAD') return res.end();
      return createReadStream(found.file).pipe(res);
    } catch (err) {
      if (res.headersSent || res.writableEnded) return res.destroy(); // a resposta já começou: não dá para trocar o status; encerra a conexão sem lançar de novo
      const status = err.status ?? 500;
      // 413: o corpo não foi lido até o fim; fecha a conexão para não travar a próxima requisição no mesmo socket.
      return send(status, JSON.stringify({ error: status === 413 ? 'corpo grande demais' : 'erro interno' }), { 'content-type': 'application/json', ...(status === 413 && { connection: 'close' }) });
    }
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 3000;
  // Beta fechado: o portão é SEMPRE ligado na entrada real. Configuração ausente/inválida = 503 em tudo (menos /healthz).
  const accessConfig = createConfigProvider(process.env);
  console.log(describeAccess(accessConfig()));
  if (!validateContact(process.env.OVERPASS_CONTACT)) console.warn('ATENÇÃO: OVERPASS_CONTACT ausente ou inválido (e-mail ou URL de contato): as consultas ao Overpass, Nominatim e Wikivoyage ficam DESATIVADAS até configurar. Veja docs/stay-finder.md.');
  createAppServer({ access: createAccessGate(accessConfig) }).listen(port, '0.0.0.0', () => console.log(`Pobre Mochileiro em http://0.0.0.0:${port}`));
}
