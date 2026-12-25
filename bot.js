'use strict';
// The computer opponent for practice. It only uses what a human in its seat
// could see: it never looks at m.bids.
const E = require('./engine');

const rnd = (lo, hi) => lo + Math.floor(Math.random() * (hi - lo + 1));
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

/** How much a plot is worth to a seat: biggest-group growth plus room to grow. */
function worth(board, seat, cell) {
  const before = (E.groups(board, seat)[0] || []).length;
  const b = board.slice();
  b[cell] = seat;
  const mine = E.groups(b, seat);
  const joined = mine.find(g => g.includes(cell)).length;
  const open = E.neighbours(cell).filter(n => board[n] === null).length;
  return (mine[0].length - before) + 0.35 * joined + 0.25 * open;
}

const value = (m, seat, cell) => worth(m.board, seat, cell) + 0.7 * worth(m.board, 1 - seat, cell);

/** Would buying on credit, then selling land to cover it, still leave a bigger territory? */
function worthDebt(m, seat, cell, bid) {
  const before = (E.groups(m.board, seat)[0] || []).length;
  const t = { ...m, board: m.board.slice(), paid: m.paid.slice(), coins: m.coins.slice() };
  t.board[cell] = seat; t.paid[cell] = bid; t.coins[seat] -= bid;
  while (t.coins[seat] < 0) {
    const s = E.bestSale(t, seat);
    if (s === null) return false;
    t.coins[seat] += E.resale(t, s); t.board[s] = null; t.paid[s] = 0;
  }
  return (E.groups(t.board, seat)[0] || []).length > before;
}

/** Turn a plot's worth into coins, given how much land is still to come. */
function price(m, seat, cell) {
  const open = m.board.map((c, i) => (c === null ? i : -1)).filter(i => i >= 0);
  const mean = open.reduce((s, i) => s + value(m, seat, i), 0) / open.length || 1;
  const fair = (m.coins[seat] + 0.4 * (E.credit(m, seat) - m.coins[seat])) / Math.max(1, open.length * 0.55);
  const p = fair * Math.pow(value(m, seat, cell) / mean, 1.5) * (0.65 + Math.random() * 0.8);
  // Never pay more than one coin above what the other side can afford.
  let bid = clamp(Math.round(p), 0, Math.max(0, Math.min(E.credit(m, seat), E.credit(m, 1 - seat) + 1)));
  while (bid > m.coins[seat] && !worthDebt(m, seat, cell, bid)) bid--;
  return bid;
}

function choose(m, seat) {
  const open = m.board.map((c, i) => (c === null ? i : -1)).filter(i => i >= 0);
  const ranked = open.map(i => [value(m, seat, i) + Math.random() * 1.2, i]).sort((a, b) => b[0] - a[0]);
  const cell = ranked[Math.random() < 0.8 ? 0 : rnd(0, Math.min(3, ranked.length - 1))][1];
  const plan = price(m, seat, cell);
  const claim = Math.random() < 0.45 ? plan : clamp(plan + rnd(1, 4) * (Math.random() < 0.6 ? 1 : -1), 0, E.credit(m, seat));
  const offer = plan >= 3 && m.coins[seat] > 0 && Math.random() < 0.18 ? clamp(plan - 1, 1, m.coins[seat]) : 0;
  return { move: { cell, claim, offer }, plan };
}

function answerOffer(m, seat) {
  return m.offer >= price(m, seat, m.cell) * (0.8 + Math.random() * 0.4);
}

function bid(m, seat, plan) {
  if (seat === m.chooser) return { amount: clamp(plan ?? price(m, seat, m.cell), 0, E.credit(m, seat)) };
  const other = 1 - seat;
  const lieRate = (m.bluffs[other] + 1) / (m.claims[other] + 2);
  return { amount: price(m, seat, m.cell), read: Math.random() < clamp(lieRate, 0.15, 0.85) ? 'bluff' : 'truth' };
}

module.exports = { choose, answerOffer, bid, price };
