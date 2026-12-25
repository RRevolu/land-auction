const test = require('node:test'), assert = require('node:assert');
const E = require('../engine'), bot = require('../bot'), R = require('../rating');

test('higher bid wins, pays, and the side bet settles', () => {
  const m = E.newMatch(0);
  assert(E.choose(m, 0, { cell: 12, claim: 6 }));
  assert(E.bid(m, 0, { amount: 4 }));
  assert.equal(E.view(m, 1).myBid, null);
  assert(!JSON.stringify(E.view(m, 1)).includes('"bids"'));
  assert(E.bid(m, 1, { amount: 5, read: 'bluff' }));
  assert.equal(m.board[12], 1);
  assert.deepEqual(m.coins, [28, 27]); // seat 1 pays 5, wins 2 for calling the bluff
});
test('a tie crosses the plot out; a wrong read pays the chooser', () => {
  const m = E.newMatch(0);
  E.choose(m, 0, { cell: 0, claim: 3 }); E.bid(m, 1, { amount: 3, read: 'bluff' }); E.bid(m, 0, { amount: 3 });
  assert.equal(m.board[0], 'x'); assert.deepEqual(m.coins, [32, 28]);
});
test('the side bet never takes more than a player has', () => {
  const m = E.newMatch(0);
  E.choose(m, 0, { cell: 0, claim: 5 }); E.bid(m, 0, { amount: 30 }); E.bid(m, 1, { amount: 0, read: 'bluff' });
  assert.deepEqual(m.coins, [0, 30]);
});
test('accepted offer: chooser gets the plot, the other gets the coins', () => {
  const m = E.newMatch(1);
  E.choose(m, 1, { cell: 7, claim: 9, offer: 3 });
  assert(!E.answerOffer(m, 1, true)); assert(E.answerOffer(m, 0, true));
  assert.equal(m.board[7], 1); assert.deepEqual(m.coins, [33, 27]);
});
test('illegal moves are refused', () => {
  const m = E.newMatch(0);
  for (const bad of [{ cell: 25, claim: 1 }, { cell: 1, claim: 31 }, { cell: 1, claim: -1 }, { cell: 1, claim: 1.5 }, { cell: '1', claim: 1 }, { cell: 1, claim: 1, offer: 99 }]) assert(!E.choose(m, 0, bad));
  assert(!E.choose(m, 1, { cell: 1, claim: 1 }));
  E.choose(m, 0, { cell: 1, claim: 1 });
  assert(!E.bid(m, 1, { amount: 2 })); assert(E.bid(m, 0, { amount: 2 })); assert(!E.bid(m, 0, { amount: 3 }));
});
test('diagonals do not connect; second group then coins break ties', () => {
  const m = E.newMatch(0);
  m.board.fill('x'); m.board[0] = 0; m.board[6] = 0; m.board[24] = 1;
  m.phase = 'reveal'; E.advance(m);
  assert.deepEqual(m.result, { winner: 0, reason: 'second', sizes: [1, 1] });
});
test('4000 computer games end legally and seats are fair', () => {
  const wins = [0, 0]; let draws = 0, rounds = 0;
  for (let g = 0; g < 4000; g++) {
    const m = E.newMatch(0);
    while (m.phase !== 'over') {
      const c = m.chooser, { move, plan } = bot.choose(m, c);
      assert(E.choose(m, c, move));
      if (m.phase === 'offer') assert(E.answerOffer(m, 1 - c, bot.answerOffer(m, 1 - c)));
      if (m.phase === 'bid') { assert(E.bid(m, c, bot.bid(m, c, plan))); assert(E.bid(m, 1 - c, bot.bid(m, 1 - c))); }
      assert.equal(m.coins[0] >= 0 && m.coins[1] >= 0, true);
      E.advance(m);
    }
    assert(m.round <= 25); rounds += m.round;
    m.result.winner === null ? draws++ : wins[m.result.winner]++;
  }
  console.log({ firstPlayerWins: wins[0], secondWins: wins[1], draws, avgRounds: rounds / 4000 });
  assert(Math.abs(wins[0] - wins[1]) < 500);
});
test('ratings: winners gain, upsets gain more', () => {
  const a = { rating: 1000, games: 20 }, b = { rating: 1200, games: 20 };
  assert(R.rate(a, b, 1)[0] - 1000 > R.rate(b, a, 1)[0] - 1200);
  assert.deepEqual(R.rate(a, { ...a }, 0.5), [1000, 1000]);
  assert.equal(R.rate({ rating: 2500, games: 50 }, a, 1)[0], 2501);
});
