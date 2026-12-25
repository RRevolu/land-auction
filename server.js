'use strict';
// Runs the whole game, pages included, on one computer: npm start
const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');
const { fileStore, sqlStore } = require('./store');
const createGame = require('./play');

const PORT = Number(process.env.PORT) || 3000;

function database() {
  if (!process.env.DATABASE_URL) return fileStore(process.env.DATA_FILE || path.join(__dirname, 'data', 'players.json'));
  const { Pool } = require('pg');
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 5 });
  pool.on('error', err => console.error('Database connection dropped:', err.message));
  return sqlStore(async (text, params) => (await pool.query(text, params)).rows);
}
const store = database();
const game = createGame(store, Number(process.env.SPEED) || 1); // tests run the clocks faster

const FILES = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  '/config.js': ['config.js', 'text/javascript; charset=utf-8'],
  '/game.js': ['game.js', 'text/javascript; charset=utf-8'],
  '/icon.svg': ['icon.svg', 'image/svg+xml'],
};
const server = http.createServer((req, res) => {
  const url = req.url.split('?')[0];
  if (url === '/health') { res.writeHead(200); return res.end('ok'); }
  const f = FILES[url];
  if (!f || (req.method !== 'GET' && req.method !== 'HEAD')) { res.writeHead(404); return res.end('Not found'); }
  res.writeHead(200, {
    'Content-Type': f[1],
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'self'; font-src https://cdn.jsdelivr.net; style-src 'self' 'unsafe-inline'; connect-src 'self' ws: wss:; frame-ancestors 'self'",
  });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(path.join(__dirname, 'docs', f[0])).pipe(res);
});

const wss = new WebSocketServer({ server, path: '/play', maxPayload: 2048 });
wss.on('connection', (ws, req) => game.connect(ws, String(req.headers['x-forwarded-for'] || req.socket.remoteAddress).split(',')[0].trim()));

store.init().then(() => server.listen(PORT, () => console.log(`Land Auction is running on http://localhost:${PORT} (scores kept in ${store.kind})`)))
  .catch(e => { console.error('Could not open the database:', e.message); process.exit(1); });
