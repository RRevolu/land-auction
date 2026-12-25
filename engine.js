'use strict';
// The rules of Land Auction. No networking, no timers: every function takes a
// match state and changes it. Seats are 0 and 1. Board cells hold null (open),
// 0 or 1 (owner), or 'x' (crossed out after a tie).

const SIZE = 4;
const CELLS = SIZE * SIZE;
const START_COINS = 20;
const READ_STAKE = 2;
const MAX_ROUNDS = 24; // sold plots go back on the map, so a match needs an end

function newMatch(first = Math.random() < 0.5 ? 0 : 1) {
  return {
    board: Array(CELLS).fill(null),
    paid: Array(CELLS).fill(0), // what each plot cost its owner
    coins: [START_COINS, START_COINS],
    chooser: first,
    round: 1,
    phase: 'choose', // choose -> (offer) -> bid -> reveal -> (sell) -> choose ... -> over
    cell: null, claim: null, offer: 0,
    bids: [null, null], read: null,
    last: null, log: [], result: null,
    claims: [0, 0], bluffs: [0, 0],
  };
}

function neighbours(i) {
  const r = Math.floor(i / SIZE), c = i % SIZE, out = [];
  if (r > 0) out.push(i - SIZE);
  if (r < SIZE - 1) out.push(i + SIZE);
  if (c > 0) out.push(i - 1);
  if (c < SIZE - 1) out.push(i + 1);
  return out;
}

/** All connected groups of a seat, largest first, each an array of cells. */
function groups(board, seat) {
  const seen = new Set(), out = [];
  for (let i = 0; i < CELLS; i++) {
    if (board[i] !== seat || seen.has(i)) continue;
    const group = [], stack = [i];
    seen.add(i);
    while (stack.length) {
      const j = stack.pop();
      group.push(j);
      for (const n of neighbours(j)) if (board[n] === seat && !seen.has(n)) { seen.add(n); stack.push(n); }
    }
    out.push(group);
  }
  return out.sort((a, b) => b.length - a.length);
}

/** A plot sells for half its price, rounded down. */
const resale = (m, cell) => Math.floor(m.paid[cell] / 2);
const landValue = (m, seat) => m.board.reduce((sum, o, i) => (o === seat ? sum + resale(m, i) : sum), 0);
/** The most a seat can bid: its coins plus what its land would sell for. */
const credit = (m, seat) => m.coins[seat] + landValue(m, seat);

const isInt = (n, lo, hi) => Number.isInteger(n) && n >= lo && n <= hi;

/** Chooser puts a plot up. offer = 0 means no deal is proposed. */
function choose(m, seat, { cell, claim, offer = 0 }) {
  if (m.phase !== 'choose' || seat !== m.chooser) return false;
  if (!isInt(cell, 0, CELLS - 1) || m.board[cell] !== null) return false;
  if (!isInt(claim, 0, credit(m, seat)) || !isInt(offer, 0, m.coins[seat])) return false;
  Object.assign(m, { cell, claim, offer, bids: [null, null], read: null });
  m.phase = offer > 0 ? 'offer' : 'bid';
  return true;
}

function answerOffer(m, seat, accept) {
  if (m.phase !== 'offer' || seat === m.chooser || typeof accept !== 'boolean') return false;
  if (!accept) { m.phase = 'bid'; return true; }
  m.coins[m.chooser] -= m.offer;
  m.coins[seat] += m.offer;
  m.board[m.cell] = m.chooser;
  m.paid[m.cell] = m.offer;
  reveal(m, { kind: 'deal', winner: m.chooser, offer: m.offer });
  return true;
}

/** read: 'truth' or 'bluff', required from the player who is not the chooser. */
function bid(m, seat, { amount, read }) {
  if (m.phase !== 'bid' || m.bids[seat] !== null) return false;
  if (!isInt(amount, 0, credit(m, seat))) return false;
  if (seat !== m.chooser) {
    if (read !== 'truth' && read !== 'bluff') return false;
    m.read = read;
  }
  m.bids[seat] = amount;
  if (m.bids[0] !== null && m.bids[1] !== null) resolve(m);
  return true;
}

function resolve(m) {
  const [a, b] = m.bids, ch = m.chooser, op = 1 - ch;
  const winner = a === b ? null : a > b ? 0 : 1;
  if (winner === null) m.board[m.cell] = 'x';
  else { m.board[m.cell] = winner; m.paid[m.cell] = m.bids[winner]; m.coins[winner] -= m.bids[winner]; }
  // The side bet is settled after the plot is paid for; only from
  // coins in hand, so debt is always a player's own choice to overbid.
  const honest = m.bids[ch] === m.claim;
  const readRight = (m.read === 'truth') === honest;
  const from = readRight ? ch : op, to = 1 - from;
  const paid = Math.min(READ_STAKE, Math.max(0, m.coins[from]));
  m.coins[from] -= paid;
  m.coins[to] += paid;
  m.claims[ch]++;
  if (!honest) m.bluffs[ch]++;
  reveal(m, { kind: 'auction', winner, bids: [a, b], claim: m.claim, read: m.read, honest, readRight, paid, refused: m.offer });
}

function reveal(m, info) {
  m.last = { round: m.round, chooser: m.chooser, cell: m.cell, ...info };
  m.log.push(m.last);
  m.phase = 'reveal';
}

/** Move on from the reveal to the next round, or to the end of the match. */
function advance(m) {
  if (m.phase !== 'reveal' && m.phase !== 'sell') return false;
  if (m.coins[0] < 0 || m.coins[1] < 0) { m.phase = 'sell'; return true; }
  if (!m.board.includes(null) || (credit(m, 0) === 0 && credit(m, 1) === 0) || m.round >= MAX_ROUNDS) { finish(m); return true; }
  Object.assign(m, { chooser: 1 - m.chooser, round: m.round + 1, phase: 'choose', cell: null, claim: null, offer: 0, bids: [null, null], read: null });
  return true;
}

/** A seat in debt sells one of its plots. The plot is open to buy again. */
function sell(m, seat, cell) {
  if (m.phase !== 'sell' || m.coins[seat] >= 0) return false;
  if (!isInt(cell, 0, CELLS - 1) || m.board[cell] !== seat || resale(m, cell) === 0) return false;
  const price = resale(m, cell);
  m.coins[seat] += price;
  m.board[cell] = null;
  m.paid[cell] = 0;
  m.last.sales = [...(m.last.sales || []), { seat, cell, price }];
  if (m.coins[0] >= 0 && m.coins[1] >= 0) advance(m);
  return true;
}

/** The sale that costs a seat the least land, for the computer and for late players. */
function bestSale(m, seat) {
  let best = null;
  for (let i = 0; i < CELLS; i++) {
    if (m.board[i] !== seat || resale(m, i) === 0) continue;
    const b = m.board.slice();
    b[i] = null;
    const left = (groups(b, seat)[0] || []).length, clears = m.coins[seat] + resale(m, i) >= 0 ? 1 : 0;
    const score = left * 100 + clears * 50 - resale(m, i);
    if (!best || score > best.score) best = { cell: i, score };
  }
  return best && best.cell;
}

function finish(m) {
  const sizes = [0, 1].map(s => groups(m.board, s).map(g => g.length));
  let winner = null, reason = 'draw';
  for (let i = 0; winner === null && i < Math.max(sizes[0].length, sizes[1].length); i++) {
    const a = sizes[0][i] || 0, b = sizes[1][i] || 0;
    if (a !== b) { winner = a > b ? 0 : 1; reason = i === 0 ? 'land' : 'second'; }
  }
  if (winner === null && m.coins[0] !== m.coins[1]) { winner = m.coins[0] > m.coins[1] ? 0 : 1; reason = 'coins'; }
  m.phase = 'over';
  m.result = { winner, reason, sizes: sizes.map(s => s[0] || 0) };
}

function forfeit(m, seat, reason) {
  if (m.phase === 'over') return;
  m.phase = 'over';
  m.result = { winner: 1 - seat, reason, sizes: [0, 1].map(s => (groups(m.board, s)[0] || []).length) };
}

/** What one seat may see. The other player's sealed bid never leaves here. */
function view(m, seat) {
  return {
    you: seat, board: m.board, coins: m.coins, chooser: m.chooser, round: m.round, phase: m.phase,
    cell: m.cell, claim: m.claim, offer: m.offer,
    locked: [m.bids[0] !== null, m.bids[1] !== null],
    myBid: m.bids[seat], myRead: seat === m.chooser ? null : m.read,
    groups: [groups(m.board, 0)[0] || [], groups(m.board, 1)[0] || []],
    size: SIZE, maxRounds: MAX_ROUNDS, credit: [credit(m, 0), credit(m, 1)],
    resale: m.board.map((o, i) => (o === 0 || o === 1 ? resale(m, i) : 0)),
    last: m.last, log: m.log, result: m.result,
  };
}

module.exports = { SIZE, CELLS, START_COINS, READ_STAKE, MAX_ROUNDS, newMatch, neighbours, groups, choose, answerOffer, bid, sell, bestSale, credit, resale, advance, forfeit, view };
