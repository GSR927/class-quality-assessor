// Local server: serves the app and the same /api handlers that run on Vercel.
//   npm run dev    -> Vite dev server with hot reload
//   npm start      -> serves the production build in dist/
// Reads GROQ_API_KEY (and optional ACCESS_CODE, PORT, MOCK_AI) from .env or the environment.
import http from 'node:http';
import { readFileSync, existsSync, statSync, createReadStream } from 'node:fs';
import { join, extname, dirname, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dev = process.argv.includes('--dev');

// Minimal .env loader (no dependency).
const envFile = join(root, '.env');
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
}

const routes = {
  '/api/chat': () => import('../api/chat.js'),
  '/api/transcribe': () => import('../api/transcribe.js'),
  '/api/health': () => import('../api/health.js'),
};

async function handleApi(req, res, pathname) {
  if (process.env.MOCK_AI === '1' && pathname !== '/api/health') {
    const { mockResponse } = await import('./mock-ai.js');
    return sendWeb(res, await mockResponse(pathname, toWebRequest(req)));
  }
  const mod = await routes[pathname]();
  const fn = mod[req.method];
  if (!fn) {
    res.writeHead(405, { 'content-type': 'application/json' });
    return res.end('{"error":{"message":"Method not allowed"}}');
  }
  try {
    const out = await fn(toWebRequest(req));
    await sendWeb(res, out);
  } catch (e) {
    res.writeHead(502, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: { message: `Upstream error: ${e.message}` } }));
  }
}

function toWebRequest(req) {
  const url = `http://${req.headers.host}${req.url}`;
  const init = { method: req.method, headers: req.headers };
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    init.body = Readable.toWeb(req);
    init.duplex = 'half';
  }
  return new Request(url, init);
}

async function sendWeb(res, response) {
  const headers = {};
  response.headers.forEach((v, k) => { headers[k] = v; });
  res.writeHead(response.status, headers);
  res.end(Buffer.from(await response.arrayBuffer()));
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.bin': 'application/octet-stream', '.gz': 'application/gzip',
  '.txt': 'text/plain', '.webmanifest': 'application/manifest+json',
};

function serveStatic(req, res, pathname) {
  const dist = join(root, 'dist');
  let file = normalize(join(dist, decodeURIComponent(pathname)));
  if (!file.startsWith(dist)) { res.writeHead(403); return res.end(); }
  if (!existsSync(file) || statSync(file).isDirectory()) file = join(dist, 'index.html');
  if (!existsSync(file)) {
    res.writeHead(500, { 'content-type': 'text/plain' });
    return res.end('dist/ not found. Run "npm run build" first, or use "npm run dev".');
  }
  res.writeHead(200, { 'content-type': MIME[extname(file)] || 'application/octet-stream' });
  createReadStream(file).pipe(res);
}

let vite = null;
if (dev) {
  const { createServer } = await import('vite');
  vite = await createServer({ root, server: { middlewareMode: true }, appType: 'spa' });
}

const server = http.createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://x');
  if (routes[pathname]) return handleApi(req, res, pathname);
  if (vite) return vite.middlewares(req, res, () => { res.writeHead(404); res.end(); });
  return serveStatic(req, res, pathname);
});

const port = Number(process.env.PORT) || 8787;
server.listen(port, () => {
  const key = process.env.GROQ_API_KEY ? 'set' : 'NOT SET';
  console.log(`Class Quality Assessor running at http://localhost:${port}  (${dev ? 'dev' : 'production build'}, GROQ_API_KEY ${key}${process.env.MOCK_AI === '1' ? ', MOCK AI' : ''})`);
});
