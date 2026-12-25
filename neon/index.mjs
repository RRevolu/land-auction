// The game server as a Neon Function. Neon supplies DATABASE_URL by itself.
import { upgradeWebSocket, waitUntil } from '@neon/functions';
import createGame from '../play.js';
import { sqlStore } from '../store.js';
import createCluster from '../cluster.js';

// One SQL statement over Neon's HTTPS endpoint, so no database driver is needed.
const db = process.env.DATABASE_URL;
const endpoint = 'https://' + new URL(db).hostname.replace(/^[^.]+\./, 'api.') + '/sql';
async function query(text, params) {
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Neon-Connection-String': db, 'Neon-Raw-Text-Output': 'true', 'Neon-Array-Mode': 'false' },
    body: JSON.stringify({ query: text, params: params.map(String) }),
  });
  const out = await res.json();
  if (!res.ok) throw new Error(out.message || `Database answered ${res.status}`);
  return out.rows;
}

const store = sqlStore(query);
const game = createGame(store);
const cluster = createCluster(query, game);
const init = async () => { await store.init(); await cluster.init(); };
let ready = null;

export default {
  async fetch(request) {
    if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') {
      return Response.json({ game: 'Land Auction', ...game.stats(), ...cluster.stats() });
    }
    try { await (ready ??= init()); await cluster.prepare(); } catch (e) { ready = null; console.error('Database not ready:', e.message); return new Response('Try again', { status: 503 }); }
    const { socket, response } = upgradeWebSocket(request);
    // Stay awake while other copies still rely on this one.
    waitUntil(cluster.connect(socket, (request.headers.get('x-forwarded-for') || '').split(',')[0].trim()));
    return response;
  },
};
