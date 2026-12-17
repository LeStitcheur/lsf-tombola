// Serveur de développement : mêmes pages, même API et mêmes en-têtes qu'en ligne.
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import api from '../api/raffles.js';

const PUBLIC = fileURLToPath(new URL('../public', import.meta.url));
const config = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url)));
const headers = Object.fromEntries(config.headers[0].headers.map(({ key, value }) => [key, value]));
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
};

const port = Number(process.env.PORT ?? 4173);
createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${port}`);
  if (url.pathname.startsWith('/api/raffles')) {
    const body = ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(await req.toArray());
    const { authorization = '' } = req.headers;
    const response = await api.fetch(new Request(url, { method: req.method, headers: { authorization }, body }));
    res.writeHead(response.status, { ...headers, ...Object.fromEntries(response.headers) });
    return res.end(await response.text());
  }
  const page = url.pathname === '/' ? '/index.html' : url.pathname.startsWith('/t/') ? '/raffle.html' : url.pathname;
  const file = normalize(join(PUBLIC, page));
  try {
    if (!file.startsWith(PUBLIC + sep)) throw new Error('hors du dossier public');
    const body = await readFile(file);
    res.writeHead(200, { ...headers, 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(body);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Page introuvable.');
  }
}).listen(port, '127.0.0.1', () => console.log(`LSF Tombola : http://localhost:${port}`));
