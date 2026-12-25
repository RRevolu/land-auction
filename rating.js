'use strict';
// Elo rating: beating a stronger player earns more than beating a weaker one.
const START = 1000;
const FLOOR = 100;

const TIERS = [
  [0, 'Tenant'], [950, 'Smallholder'], [1100, 'Surveyor'],
  [1250, 'Landowner'], [1400, 'Baron'], [1600, 'Magnate'],
];

function tier(rating) {
  let i = 0;
  while (i + 1 < TIERS.length && rating >= TIERS[i + 1][0]) i++;
  const next = TIERS[i + 1];
  return { name: TIERS[i][1], from: TIERS[i][0], next: next ? { name: next[1], at: next[0] } : null };
}

/** scoreA is 1 for a win, 0.5 for a draw, 0 for a loss. Returns new ratings. */
function rate(a, b, scoreA) {
  const expected = 1 / (1 + 10 ** ((b.rating - a.rating) / 400));
  const k = p => (p.games < 10 ? 40 : 24); // new players move faster
  let da = Math.round(k(a) * (scoreA - expected));
  let db = Math.round(k(b) * (expected - scoreA));
  if (scoreA === 1) da = Math.max(1, da); // a win always earns something
  if (scoreA === 0) db = Math.max(1, db);
  return [Math.max(FLOOR, a.rating + da), Math.max(FLOOR, b.rating + db)];
}

module.exports = { START, tier, rate };
