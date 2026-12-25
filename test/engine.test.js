const test = require('node:test'), assert = require('node:assert');
const E = require('../engine'), bot = require('../bot'), R = require('../rating');

test('higher bid wins, pays, and the side bet settles', () => {
  const m = E.newMatch(0);
  assert(E.choose(m, 0, { cell: 10, claim: 6 }));
  assert(E.bid(m, 0, { amount: 4 }));
  assert.equal(E.view(m, 1).myBid, null);
  assert(!JSON.stringify(E.view(m, 1)).includes('"bids"'));
  assert(E.bid(m, 1, { amount: 5, read: 'bluff' }));
  assert.equal(m.board[10], 1);
  assert.deepEqual(m.coins, [E.START_COINS - 2, E.START_COINS - 3]); // seat 1 pays 5, wins 2 for calling the bluff
});
test('a tie crosses the plot out; a wrong read pays the chooser', () => {
  const m = E.newMatch(0);
  E.choose(m, 0, { cell: 0, claim: 3 }); E.bid(m, 1, { amount: 3, read: 'bluff' }); E.bid(m, 0, { amount: 3 });
  assert.equal(m.board[0], 'x'); assert.deepEqual(m.coins, [E.START_COINS + 2, E.START_COINS - 2]);
});
test('the side bet only takes coins in hand', () => {
  const m = E.newMatch(0);
  E.choose(m, 0, { cell: 0, claim: 5 }); E.bid(m, 0, { amount: E.START_COINS }); E.bid(m, 1, { amount: 0, read: 'bluff' });
  assert.deepEqual(m.coins, [0, E.START_COINS]);
  const n = E.newMatch(0); n.coins = [0, 5];
  E.choose(n, 0, { cell: 0, claim: 0 }); E.bid(n, 0, { amount: 0 }); E.bid(n, 1, { amount: 1, read: 'truth' });
  assert.deepEqual(n.coins, [0, 4]);
});
test('accepted offer: chooser gets the plot, the other gets the coins', () => {
  const m = E.newMatch(1);
  E.choose(m, 1, { cell: 7, claim: 9, offer: 3 });
  assert(!E.answerOffer(m, 1, true)); assert(E.answerOffer(m, 0, true));
  assert.equal(m.board[7], 1); assert.deepEqual(m.coins, [E.START_COINS + 3, E.START_COINS - 3]); assert.equal(m.paid[7], 3);
});
test('a plot sells for half its price only while in debt, and reopens', () => {
  const m = E.newMatch(0);
  E.choose(m, 0, { cell: 5, claim: 9 }); E.bid(m, 0, { amount: 9 }); E.bid(m, 1, { amount: 0, read: 'truth' });
  assert.equal(m.coins[0], E.START_COINS - 11); assert(!E.sell(m, 0, 5)); E.advance(m);
  const limit = E.credit(m, 0); assert.equal(limit, m.coins[0] + 4);
  E.choose(m, 1, { cell: 6, claim: 0 });
  assert(!E.bid(m, 0, { amount: limit + 1, read: 'truth' })); assert(E.bid(m, 0, { amount: limit, read: 'truth' })); E.bid(m, 1, { amount: 0 });
  assert.equal(m.coins[0], -2); // 4 over, then 2 back for reading the claim right
  E.advance(m); assert.equal(m.phase, 'sell'); assert(!E.sell(m, 1, 5));
  assert(E.sell(m, 0, 5)); assert.equal(m.coins[0], 2); assert.equal(m.board[5], null); assert.equal(m.phase, 'choose');
});
test('illegal moves are refused', () => {
  const m = E.newMatch(0);
  for (const bad of [{ cell: E.CELLS, claim: 1 }, { cell: 1, claim: 99 }, { cell: 1, claim: -1 }, { cell: 1, claim: 1.5 }, { cell: '1', claim: 1 }, { cell: 1, claim: 1, offer: 99 }]) assert(!E.choose(m, 0, bad));
  assert(!E.choose(m, 1, { cell: 1, claim: 1 }));
  E.choose(m, 0, { cell: 1, claim: 1 });
  assert(!E.bid(m, 1, { amount: 2 })); assert(E.bid(m, 0, { amount: 2 })); assert(!E.bid(m, 0, { amount: 3 }));
});
test('diagonals do not connect; second group then coins break ties', () => {
  const m = E.newMatch(0);
  m.board.fill('x'); m.board[0] = 0; m.board[5] = 0; m.board[15] = 1;
  m.phase = 'reveal'; E.advance(m);
  assert.deepEqual(m.result, { winner: 0, reason: 'second', sizes: [1, 1] });
});
test('4000 computer games end legally and seats are fair', () => {
  const wins = [0, 0]; let draws = 0, rounds = 0, sales = 0, debtGames = 0, capped = 0;
  for (let g = 0; g < 4000; g++) {
    const m = E.newMatch(0);
    while (m.phase !== 'over') {
      const c = m.chooser, { move, plan } = bot.choose(m, c);
      assert(E.choose(m, c, move));
      if (m.phase === 'offer') assert(E.answerOffer(m, 1 - c, bot.answerOffer(m, 1 - c)));
      if (m.phase === 'bid') { assert(E.bid(m, c, bot.bid(m, c, plan))); assert(E.bid(m, 1 - c, bot.bid(m, 1 - c))); }
      assert(E.credit(m, 0) >= 0 && E.credit(m, 1) >= 0);
      E.advance(m);
      while (m.phase === 'sell') { const s = m.coins[0] < 0 ? 0 : 1; assert(E.sell(m, s, E.bestSale(m, s))); }
      assert(m.coins[0] >= 0 && m.coins[1] >= 0);
    }
    const sold = m.log.reduce((n, l) => n + (l.sales || []).length, 0);
    sales += sold; if (sold) debtGames++; if (m.round >= E.MAX_ROUNDS) capped++;
    assert(m.round <= E.MAX_ROUNDS); rounds += m.round;
    m.result.winner === null ? draws++ : wins[m.result.winner]++;
  }
  console.log({ firstPlayerWins: wins[0], secondWins: wins[1], draws, avgRounds: rounds / 4000, salesPerGame: sales / 4000, gamesWithDebt: debtGames / 4000, hitRoundLimit: capped / 4000 });
  assert(Math.abs(wins[0] - wins[1]) < 500);
});
test('ratings: winners gain, upsets gain more', () => {
  const a = { rating: 1000, games: 20 }, b = { rating: 1200, games: 20 };
  assert(R.rate(a, b, 1)[0] - 1000 > R.rate(b, a, 1)[0] - 1200);
  assert.deepEqual(R.rate(a, { ...a }, 0.5), [1000, 1000]);
  assert.equal(R.rate({ rating: 2500, games: 50 }, a, 1)[0], 2501);
});
