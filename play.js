'use strict';
// Matchmaking and live matches. It talks to standard WebSocket objects, so the
// same file runs behind Node (server.js) and as a Neon Function (neon/index.mjs).
const crypto = require('crypto');
const E = require('./engine');
const bot = require('./bot');
const rating = require('./rating');

module.exports = function createGame(store, speed = 1) {
const T = {
  choose: 30000 / speed, offer: 15000 / speed, bid: 20000 / speed,
  reveal: 5500 / speed, sell: 25000 / speed, away: 30000 / speed, bot: 1400 / speed,
};
const MISSES_TO_FORFEIT = 3;

// ---------- players ----------
const online = new Map(); // player id -> { player, ws, match, queuedAt, room, awayTimer }
const hash = key => crypto.createHash('sha256').update(key).digest('hex');
const cleanName = s => String(s ?? '').normalize('NFC').replace(/[\p{C}\p{Z}\s]+/gu, ' ').trim().slice(0, 16).trim();
const send = (s, msg) => { if (s && s.ws && s.ws.readyState === 1) s.ws.send(JSON.stringify(msg)); };
const tag = p => p.id.slice(0, 4);

const publicPlayer = p => ({
  name: p.name, tag: tag(p), rating: p.rating, tier: rating.tier(p.rating).name, games: p.games,
  claims: p.claims, bluffs: p.bluffs,
});

async function sendMe(s) {
  const p = s.player;
  const rank = await store.rank(p);
  send(s, { t: 'me', me: { ...publicPlayer(p), tierInfo: rating.tier(p.rating), peak: p.peak, wins: p.wins, losses: p.losses, draws: p.draws, streak: p.streak, bestStreak: p.best_streak, rank } });
}

const registrations = new Map(); // address -> count this hour
setInterval(() => registrations.clear(), 3600e3).unref();

// ---------- matchmaking ----------
const queue = new Set();
const rooms = new Map(); // invite code -> session waiting there

/** The longer someone waits, the wider the score gap they accept. */
const reach = s => 100 + ((Date.now() - s.queuedAt) / 1000) * 20 * speed;

function leaveQueue(s) {
  queue.delete(s);
  if (s.room) { rooms.delete(s.room); s.room = null; }
}

function matchmake() {
  const waiting = [...queue].sort((a, b) => a.queuedAt - b.queuedAt);
  for (const a of waiting) {
    if (!queue.has(a)) continue;
    let best = null;
    for (const b of waiting) {
      if (b === a || !queue.has(b)) continue;
      const gap = Math.abs(a.player.rating - b.player.rating);
      if (gap <= Math.max(reach(a), reach(b)) && (!best || gap < best.gap)) best = { b, gap };
    }
    if (best) startMatch([a, best.b], 'ranked');
  }
  for (const s of queue) send(s, { t: 'queue', waiting: queue.size, online: online.size });
}
setInterval(matchmake, 1000).unref();

// ---------- matches ----------
function startMatch(seats, mode) {
  if (Math.random() < 0.5) seats.reverse();
  const match = { m: E.newMatch(), seats, mode, misses: [0, 0], timer: null, deadline: 0, botPlan: null, done: false };
  for (const s of seats) if (s) { leaveQueue(s); s.match = match; }
  enter(match);
}

const BOT = { name: 'The Clerk', tag: 'computer', rating: null, tier: 'Computer', games: 0, claims: 0, bluffs: 0 };

function push(match, extra) {
  match.seats.forEach((s, seat) => {
    if (!s) return;
    const them = match.seats[1 - seat];
    send(s, {
      t: 'match', mode: match.mode, ...E.view(match.m, seat),
      them: them ? { ...publicPlayer(them.player), away: !them.ws } : BOT,
      left: Math.max(0, match.deadline - Date.now()), total: match.total,
      ...(extra ? extra[seat] : null),
    });
  });
}

/** Called whenever a phase starts: sets its clock, tells both players, lets the computer act. */
function enter(match) {
  const { m } = match;
  clearTimeout(match.timer);
  match.next = [false, false];
  if (m.phase === 'over') return void end(match);
  match.total = T[m.phase];
  match.deadline = Date.now() + match.total;
  match.timer = setTimeout(() => expire(match), match.total);
  push(match);
  const b = match.seats.indexOf(null);
  if (b >= 0 && m.phase !== 'reveal') setTimeout(() => botMove(match, b, m.round, m.phase), T.bot * (0.7 + Math.random()));
}

function botMove(match, seat, round, phase) {
  const { m } = match;
  if (match.done || m.round !== round || m.phase !== phase) return;
  if (phase === 'choose' && m.chooser === seat) {
    const { move, plan } = bot.choose(m, seat);
    match.botPlan = plan;
    act(match, seat, { t: 'choose', ...move });
  } else if (phase === 'offer' && m.chooser !== seat) act(match, seat, { t: 'answer', accept: bot.answerOffer(m, seat) });
  else if (phase === 'bid') act(match, seat, { t: 'bid', ...bot.bid(m, seat, match.botPlan) });
  else if (phase === 'sell' && m.coins[seat] < 0) {
    act(match, seat, { t: 'sell', cell: E.bestSale(m, seat) });
    if (m.phase === 'sell' && m.round === round) setTimeout(() => botMove(match, seat, round, phase), T.bot);
  }
}

function act(match, seat, msg) {
  const { m } = match, before = m.phase;
  if (msg.t === 'next' && m.phase === 'reveal') { // skip the reveal once everyone has seen it
    match.next[seat] = true;
    if (match.seats.every((s, i) => !s || match.next[i])) { E.advance(m); enter(match); }
    return;
  }
  let ok = false;
  if (msg.t === 'choose') ok = E.choose(m, seat, msg);
  else if (msg.t === 'answer') ok = E.answerOffer(m, seat, msg.accept);
  else if (msg.t === 'bid') ok = E.bid(m, seat, msg);
  else if (msg.t === 'sell') ok = E.sell(m, seat, msg.cell);
  if (!ok) return;
  match.misses[seat] = 0;
  if (m.phase !== before) enter(match); else push(match);
}

/** Time ran out: play the plainest legal move for whoever is late. */
function expire(match) {
  const { m } = match;
  if (match.done) return;
  if (m.phase === 'reveal') { E.advance(m); return enter(match); }
  const other = 1 - m.chooser;
  const late = m.phase === 'choose' ? [m.chooser] : m.phase === 'offer' ? [other] : m.phase === 'sell' ? [0, 1].filter(s => m.coins[s] < 0) : [0, 1].filter(s => m.bids[s] === null);
  for (const s of late) match.misses[s]++;
  const quit = late.filter(s => match.misses[s] >= MISSES_TO_FORFEIT);
  if (quit.length === 2) { m.phase = 'over'; m.result = { winner: null, reason: 'abandoned', sizes: [0, 0] }; return enter(match); }
  if (quit.length === 1) { E.forfeit(m, quit[0], 'idle'); return enter(match); }
  if (m.phase === 'choose') {
    const open = m.board.flatMap((c, i) => (c === null ? [i] : []));
    E.choose(m, m.chooser, { cell: open[Math.floor(Math.random() * open.length)], claim: 0 });
  } else if (m.phase === 'offer') E.answerOffer(m, other, false);
  else if (m.phase === 'sell') for (const s of late) while (m.phase === 'sell' && m.coins[s] < 0) E.sell(m, s, E.bestSale(m, s));
  else for (const s of late) E.bid(m, s, { amount: 0, read: 'truth' });
  enter(match);
}

async function end(match) {
  if (match.done) return;
  match.done = true;
  clearTimeout(match.timer);
  const { m, seats } = match, w = m.result.winner;
  for (const s of seats) if (s) { s.match = null; clearTimeout(s.awayTimer); }
  let extra = null;
  if (match.mode === 'ranked' && m.result.reason !== 'abandoned') {
    const [a, b] = seats.map(s => s.player);
    const old = [a.rating, b.rating];
    const now = rating.rate(a, b, w === null ? 0.5 : w === 0 ? 1 : 0);
    [a, b].forEach((p, i) => {
      p.rating = now[i];
      p.peak = Math.max(p.peak, p.rating);
      p.games++;
      if (w === null) { p.draws++; p.streak = 0; }
      else if (w === i) { p.wins++; p.streak++; p.best_streak = Math.max(p.best_streak, p.streak); }
      else { p.losses++; p.streak = 0; }
      p.claims += m.claims[i];
      p.bluffs += m.bluffs[i];
    });
    extra = [0, 1].map(i => ({ score: { from: old[i], to: now[i], tierFrom: rating.tier(old[i]).name, tierTo: rating.tier(now[i]).name } }));
    try { await store.save(a, b); } catch (e) { console.error('Could not save a result:', e.message); }
  }
  push(match, extra);
  for (const s of seats) {
    if (!s) continue;
    if (!s.ws) drop(s); else sendMe(s).catch(() => {});
  }
}

function drop(s) {
  leaveQueue(s);
  if (online.get(s.player.id) === s) online.delete(s.player.id);
}

const sockets = new Set();

/** Hand over a new connection. address is used only to slow down mass sign-ups. */
function connect(ws, address) {
  sockets.add(ws);
  ws.seen = Date.now();
  let s = null, budget = 30, busy = Promise.resolve();
  ws.addEventListener('error', () => {});
  const refill = setInterval(() => { budget = Math.min(30, budget + 10); }, 1000);

  async function signIn(player, key) {
    const old = online.get(player.id);
    if (old) { // same player again: a reload, a reconnect or a second tab
      if (old.ws && old.ws !== ws) { const o = old.ws; old.ws = null; o.send(JSON.stringify({ t: 'replaced' })); o.close(); }
      s = old;
      s.ws = ws;
      clearTimeout(s.awayTimer);
    } else {
      s = { player, ws, match: null, queuedAt: 0, room: null, awayTimer: null };
      online.set(player.id, s);
    }
    send(s, { t: 'welcome', key });
    await sendMe(s);
    if (s.match) push(s.match);
    else leaveQueue(s);
  }

  async function handle(msg) {
    if (msg.t === 'top') {
      const rows = (await store.top(20)).map(p => ({ ...publicPlayer(p), wins: p.wins, you: !!s && p.id === s.player.id }));
      return ws.send(JSON.stringify({ t: 'top', rows }));
    }
    if (!s) {
      if (msg.t === 'hello' && typeof msg.key === 'string') {
        const player = await store.byKey(hash(msg.key));
        if (!player) return ws.send(JSON.stringify({ t: 'unknown' }));
        // The live copy wins over the stored one.
        return signIn((online.get(player.id) || { player }).player, undefined);
      }
      if (msg.t === 'register') {
        const name = cleanName(msg.name);
        if (name.length < 2) return ws.send(JSON.stringify({ t: 'error', text: 'Use a name of 2 to 16 characters.' }));
        const n = (registrations.get(address) || 0) + 1;
        if (address && n > 40) return ws.send(JSON.stringify({ t: 'error', text: 'Too many new players from this connection. Try again in an hour.' }));
        registrations.set(address, n);
        const key = crypto.randomBytes(24).toString('base64url');
        const player = { id: crypto.randomBytes(8).toString('hex'), key_hash: hash(key), name, rating: rating.START, peak: rating.START, games: 0, wins: 0, losses: 0, draws: 0, streak: 0, best_streak: 0, claims: 0, bluffs: 0 };
        await store.save(player);
        return signIn(player, key);
      }
      return;
    }
    if (s.ws !== ws) return;
    if (s.match) {
      const seat = s.match.seats.indexOf(s);
      if (msg.t === 'resign') { E.forfeit(s.match.m, seat, 'resigned'); return enter(s.match); }
      return act(s.match, seat, msg);
    }
    switch (msg.t) {
      case 'find':
        leaveQueue(s);
        s.queuedAt = Date.now();
        queue.add(s);
        send(s, { t: 'queue', waiting: queue.size, online: online.size });
        return matchmake();
      case 'cancel': leaveQueue(s); return;
      case 'practice': leaveQueue(s); return startMatch([s, null], 'practice');
      case 'invite':
        leaveQueue(s);
        s.room = crypto.randomBytes(5).toString('hex');
        rooms.set(s.room, s);
        return send(s, { t: 'room', code: s.room });
      case 'join': {
        const host = rooms.get(String(msg.code));
        if (host === s) return send(s, { t: 'room', code: s.room });
        if (!host || !host.ws) return send(s, { t: 'noroom' });
        return startMatch([host, s], 'friend');
      }
      case 'rename': {
        const name = cleanName(msg.name);
        if (name.length < 2) return send(s, { t: 'error', text: 'Use a name of 2 to 16 characters.' });
        s.player.name = name;
        await store.save(s.player);
        return sendMe(s);
      }
    }
  }

  ws.addEventListener('message', ({ data }) => {
    ws.seen = Date.now();
    if (typeof data !== 'string' || data.length > 2048) return;
    if (--budget < 0) return ws.close(1008, 'Too many messages');
    let msg;
    try { msg = JSON.parse(data); } catch { return; }
    if (!msg || typeof msg !== 'object' || msg.t === 'beat') return;
    // One message at a time per connection, in order.
    busy = busy.then(() => handle(msg)).catch(e => {
      console.error('Message failed:', e.message);
      if (ws.readyState === 1) ws.send(JSON.stringify({ t: 'error', text: 'Something went wrong on the server. Try again.' }));
    });
  });

  ws.addEventListener('close', () => {
    sockets.delete(ws);
    clearInterval(refill);
    if (!s || s.ws !== ws) return;
    s.ws = null;
    leaveQueue(s);
    if (!s.match) return drop(s);
    const { match } = s, gone = s, seat = match.seats.indexOf(s);
    if (match.mode !== 'practice') push(match);
    s.awayTimer = setTimeout(() => {
      if (gone.match === match && !gone.ws) { E.forfeit(match.m, seat, 'left'); enter(match); }
    }, T.away);
  });
}

// Browsers answer every beat. A connection that stays silent is gone.
setInterval(() => {
  for (const ws of sockets) {
    if (Date.now() - ws.seen > 50000) { ws.close(); continue; }
    if (ws.readyState === 1) ws.send('{"t":"beat"}');
  }
}, 20000).unref();

return { connect, stats: () => ({ online: online.size, waiting: queue.size }) };
};
