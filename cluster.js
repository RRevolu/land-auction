'use strict';
// A host may run several copies of the server at once. Players on different
// copies must still meet, so one copy (the hub) runs every match and the others
// pass their players' messages to it through the database.
const crypto = require('crypto');

const LEASE = 8; // seconds the hub keeps its role without renewing it
const id = () => crypto.randomBytes(8).toString('hex');

module.exports = function createCluster(query, game, me = id()) {
  let hub = null, renewed = 0, running = null, busyUntil = 0;
  const local = new Map(); // sid -> real socket held by this copy
  const remote = new Map(); // sid -> stand-in for a socket held by another copy
  let outbox = [];

  async function init() {
    await query('CREATE TABLE IF NOT EXISTS hub (one int PRIMARY KEY, instance text NOT NULL, until timestamptz NOT NULL)', []);
    await query(`CREATE TABLE IF NOT EXISTS bus (id bigserial PRIMARY KEY, dst text NOT NULL, src text NOT NULL,
      sid text NOT NULL, kind text NOT NULL, data text NOT NULL, at timestamptz NOT NULL DEFAULT now())`, []);
    await query('CREATE INDEX IF NOT EXISTS bus_dst ON bus (dst, id)', []);
    await query("DELETE FROM bus WHERE at < now() - interval '1 minute'", []);
  }

  /** Take or renew the hub role if it is free, and return who holds it. */
  async function elect() {
    const won = await query(`INSERT INTO hub VALUES (1, $1, now() + interval '${LEASE} seconds')
      ON CONFLICT (one) DO UPDATE SET instance = $1, until = now() + interval '${LEASE} seconds'
      WHERE hub.until < now() OR hub.instance = $1 RETURNING instance`, [me]);
    const holder = won[0] ? me : (await query('SELECT instance FROM hub', []))[0].instance;
    renewed = Date.now();
    if (hub && hub !== holder) reset(); // the matches lived on the old hub
    hub = holder;
  }

  /** Drop everyone. Browsers reconnect by themselves within a second. */
  function reset() {
    outbox = [];
    for (const ws of local.values()) ws.close();
    for (const ws of remote.values()) ws.drop();
    remote.clear();
  }

  const post = (dst, sid, kind, data = '') => { outbox.push([dst, me, sid, kind, data]); };

  function standIn(sid, src) {
    const on = { message: [], close: [], error: [] };
    const fire = (type, e) => on[type].forEach(f => f(e));
    return {
      src, readyState: 1,
      addEventListener(type, f) { on[type].push(f); },
      send(data) { if (this.readyState === 1) post(src, sid, 'msg', data); },
      close() { if (this.readyState === 1) { post(src, sid, 'close'); this.drop(); remote.delete(sid); } },
      drop() { if (this.readyState === 1) { this.readyState = 3; fire('close', {}); } },
      receive(data) { fire('message', { data }); },
    };
  }

  function deliver({ src, sid, kind, data }) {
    if (kind === 'open') { const ws = standIn(sid, src); remote.set(sid, ws); game.connect(ws, data); return; }
    const far = remote.get(sid);
    if (far) { if (kind === 'msg') far.receive(data); else { far.drop(); remote.delete(sid); } return; }
    const near = local.get(sid);
    if (near) { if (kind === 'msg') { if (near.readyState === 1) near.send(data); } else near.close(); }
  }

  async function loop() {
    let failures = 0;
    while (local.size || remote.size || outbox.length) {
      try {
        if (Date.now() - renewed > 2000) await elect();
        while (outbox.length) {
          const batch = outbox.slice(0, 50);
          await query(`INSERT INTO bus (dst, src, sid, kind, data) VALUES ${batch.map((_, i) => `($${i * 5 + 1}, $${i * 5 + 2}, $${i * 5 + 3}, $${i * 5 + 4}, $${i * 5 + 5})`).join(', ')}`, batch.flat());
          outbox.splice(0, batch.length);
        }
        const rows = await query('DELETE FROM bus WHERE dst = $1 RETURNING id, src, sid, kind, data', [me]);
        rows.sort((a, b) => Number(a.id) - Number(b.id)).forEach(deliver);
        failures = 0;
      } catch (e) {
        console.error('Cluster step failed:', e.message);
        // Without the database we cannot know we are still the hub.
        if (++failures > 5) { hub = null; reset(); break; }
      }
      const linked = remote.size || (hub !== me && local.size);
      if (linked) busyUntil = Date.now() + 5000;
      await new Promise(r => setTimeout(r, Date.now() < busyUntil ? 250 : 1000));
    }
    if (hub === me) await query('UPDATE hub SET until = now() WHERE instance = $1', [me]).catch(() => {});
    hub = null;
  }

  function run() {
    running ??= loop().catch(e => console.error('Cluster loop:', e.message)).finally(() => { running = null; if (local.size) run(); });
    return running;
  }

  return {
    init, run,
    stats: () => ({ instance: me, hub: hub === me, here: local.size, linked: remote.size }),
    /** Call before accepting a connection, so the hub is known when it opens. */
    async prepare() { if (!hub || Date.now() - renewed > 5000) await elect(); },
    connect(ws, address) {
      const sid = id();
      local.set(sid, ws);
      if (hub === me) game.connect(ws, address);
      else {
        post(hub, sid, 'open', address);
        ws.addEventListener('message', ({ data }) => { if (typeof data === 'string' && data.length <= 2048) post(hub, sid, 'msg', data); });
        ws.addEventListener('close', () => { if (local.has(sid)) post(hub, sid, 'close'); });
      }
      ws.addEventListener('close', () => local.delete(sid));
      return run();
    },
  };
};
