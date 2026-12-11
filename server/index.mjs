// Tiny standalone server: serves ./dist (if present) plus /api/flights/*. `node server/index.mjs` (PORT env, default 8787).
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDefaultApi } from './create-default.mjs';

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.wasm': 'application/wasm', '.task': 'application/octet-stream', '.tflite': 'application/octet-stream', '.ico': 'image/x-icon', '.webp': 'image/webp', '.txt': 'text/plain' };
const DIST = fileURLToPath(new URL('../dist/', import.meta.url));
const flights = createDefaultApi();

const server = createServer(async (req, res) => {
  const path = (req.url || '/').split('?')[0];
  if (path.startsWith('/api/')) return flights.handle(req, res);
  let file = normalize(join(DIST, decodeURIComponent(path)));
  if (!file.startsWith(DIST)) { res.writeHead(403); return res.end(); }
  try {
    if ((await stat(file)).isDirectory()) file = join(file, 'index.html');
    const buf = await readFile(file);
    res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream' });
    res.end(buf);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('Not found (is ./dist built? run `npm run build`)');
  }
});
const port = Number(process.env.PORT) || 8787;
server.listen(port, () => console.log(`[sky-game] http://localhost:${port}  (API: /api/flights/nearby, /api/flights/health)`));
