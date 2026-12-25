# Land Auction

A two-player online bluffing game. Open the page, type a name and click **Find a match**. No account or password.

## Where it runs

- **Page:** the `docs` folder, on GitHub Pages.
- **Game server:** the Neon Function `play`, in the Neon project `land-auction` (Frankfurt).
- **Scores:** the `players` table in the same Neon project.

The database address is a password. Neon hands it to the server by itself, so it is not in this code. Keep it that way.

## Run it on your own computer

Install Node.js 20 or newer, then:

    npm install
    npm start

Open http://localhost:3000 in two different browsers. Scores then go to a local file, not the live database.

## How scores work

- Everyone starts at 1000. Beating a stronger player earns more (an Elo rating).
- Titles: Tenant, Smallholder (950), Surveyor (1100), Landowner (1250), Baron (1400), Magnate (1600).
- Find a match pairs the closest scores first and accepts a wider gap the longer someone waits.
- Friend and practice matches never change scores.

## What to change where

| File | What it holds |
| --- | --- |
| `engine.js` | Rules: board size, starting coins, the truth-or-bluff stake, debt and land sales, how a match is won |
| `rating.js` | Score sizes and titles |
| `play.js` | Move timers, matchmaking, live matches |
| `cluster.js` | Lets several server copies share one queue |
| `bot.js` | The computer opponent |
| `docs/` | Everything players see |

Changes in `docs` go live when you commit them. Raise the `?v=` numbers in `docs/index.html` so browsers fetch the new files. Changes to the other files need a new server upload:

1. `npm test`, then `npm run build:neon && node neon/upload.js 3` (use the next unused release number)
2. Run `dist/upload.sql` in Neon's SQL editor. In `neon/loader.mjs`, set `H` to the printed fingerprint and `R` to the release number. Older releases stay in the table, so you can go back.
3. Deploy `neon/loader.mjs` as the function `play`: `npx neon functions deploy play --src neon/loader.mjs`

## Limits

- Neon allows about 100 open connections per account at a time.
- Someone could open two browsers and lose to themselves to gain score. Add real sign-ins if the leaderboard starts to matter.
- You store player names and match results, so add a short privacy notice before promoting the game. The page also loads its font from cdn.jsdelivr.net.
