'use strict';
// Where players are kept: a Postgres database, or a JSON file in ./data when
// you run the game on your own computer without one.
const fs = require('fs');
const path = require('path');

const FIELDS = ['id', 'key_hash', 'name', 'rating', 'peak', 'games', 'wins', 'losses', 'draws', 'streak', 'best_streak', 'claims', 'bluffs'];

function fileStore(file) {
  let players = {};
  if (fs.existsSync(file)) players = JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const flush = () => {
    fs.writeFileSync(file + '.tmp', JSON.stringify(players));
    fs.renameSync(file + '.tmp', file); // never leaves a half-written file
  };
  const pick = p => Object.fromEntries(FIELDS.map(f => [f, p[f]]));
  const ranked = () => Object.values(players).filter(p => p.games > 0).sort((a, b) => b.rating - a.rating || b.wins - a.wins);
  return {
    kind: 'file',
    async init() {},
    async byKey(hash) { const p = Object.values(players).find(q => q.key_hash === hash); return p ? { ...p } : null; },
    async save(...list) { for (const p of list) players[p.id] = pick(p); flush(); },
    async top(n) { return ranked().slice(0, n); },
    async rank(p) { return p.games ? ranked().filter(q => q.rating > p.rating).length + 1 : null; },
  };
}

/** query(text, params) runs one SQL statement and returns its rows. */
function sqlStore(query) {
  const cols = FIELDS.join(', ');
  const number = r => { for (const f of FIELDS.slice(3)) r[f] = Number(r[f]); return r; };
  return {
    kind: 'postgres',
    async init() {
      await query(`CREATE TABLE IF NOT EXISTS players (
        id text PRIMARY KEY, key_hash text UNIQUE NOT NULL, name text NOT NULL,
        rating int NOT NULL, peak int NOT NULL, games int NOT NULL, wins int NOT NULL,
        losses int NOT NULL, draws int NOT NULL, streak int NOT NULL, best_streak int NOT NULL,
        claims int NOT NULL, bluffs int NOT NULL, updated_at timestamptz NOT NULL DEFAULT now())`, []);
      await query('CREATE INDEX IF NOT EXISTS players_rating ON players (rating DESC)', []);
    },
    async byKey(hash) { const r = await query(`SELECT ${cols} FROM players WHERE key_hash = $1`, [hash]); return r[0] ? number(r[0]) : null; },
    async save(...list) { // one statement, so both players of a match are saved or neither is
      const rows = list.map((_, i) => `(${FIELDS.map((_, j) => '$' + (i * FIELDS.length + j + 1)).join(', ')})`);
      await query(`INSERT INTO players (${cols}) VALUES ${rows.join(', ')} ON CONFLICT (id) DO UPDATE SET
        ${FIELDS.slice(1).map(f => `${f} = EXCLUDED.${f}`).join(', ')}, updated_at = now()`, list.flatMap(p => FIELDS.map(f => p[f])));
    },
    async top(n) { return (await query(`SELECT ${cols} FROM players WHERE games > 0 ORDER BY rating DESC, wins DESC LIMIT $1`, [n])).map(number); },
    async rank(p) {
      if (!p.games) return null;
      return Number((await query('SELECT count(*) AS n FROM players WHERE games > 0 AND rating > $1', [p.rating]))[0].n) + 1;
    },
  };
}

module.exports = { fileStore, sqlStore };
