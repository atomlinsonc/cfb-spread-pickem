# CFB Spread Pick'em

A College Football Playoff bracket challenge, scored by the odds: the less likely the win, the more it pays.

Live at https://cfb-spread-pickem.vercel.app

- Enter a name and pick the winner of all 11 games, first round through the championship.
- A correct pick is worth **25 ÷ the team's chance of winning**, rounded to a whole point. A 50/50 game pays
  50 either way. Texas at 88.7% to beat Boise State pays 28; Boise State at 11.3% pays 221. There is no cap,
  and every round is scored the same way.
- Each game's odds are frozen at **9 AM Eastern on the morning of the game**. Until then the page shows the
  current odds, so the numbers can move.
- Brackets can be changed until the first kickoff. Picks stay hidden from everyone else until then.
- A pick is correct when that team wins that game, whoever the opponent turns out to be.

## How it is put together

| File | What it does |
| --- | --- |
| `index.html` | The whole site: leaderboard, bracket, pick form |
| `api/data.js` | `GET /api/data`: bracket, odds, results and standings |
| `api/brackets.js` | `POST /api/brackets`: save a bracket (closed after the first kickoff) |
| `api/pull.js` | `GET /api/pull`: the scheduled pull of odds and results |
| `api/_lib/config.js` | The season: teams, seeds, games, kickoff times |
| `api/_lib/scoring.js` | Win chances and points |
| `api/_lib/overrides.js` | Manual corrections (normally empty) |
| `vercel.json` | The pull schedule |

Brackets, locked odds and final results are kept as two JSON files in a private Vercel Blob store.
Odds and scores come from ESPN's public scoreboard.

## Where the win chance comes from

The chance is worked out from the two moneylines ESPN lists for the game (DraftKings), with the bookmaker's
margin taken out, and kept to a tenth of a percent:

1. Turn each price into the chance it implies: −1200 is 1200 ÷ 1300 = 92.3%, +750 is 100 ÷ 850 = 11.8%.
2. Those add up to a little over 100%. Divide each by the total: 88.7% and 11.3%.
3. Points are 25 ÷ the chance: 25 ÷ 0.887 = 28 and 25 ÷ 0.113 = 221.

The page shows chances rounded to a whole percent; hover over a game's odds for the exact figures.

If a game has a spread but no moneylines, the chance is estimated from the spread (a 7-point favorite is
about 68%). Moneylines that contradict a spread of 3 or more points are treated as bad data and the spread
is used. A game that is played without any odds ever being posted pays 50 either way.

## Pull schedule

`vercel.json` runs `/api/pull` at 14:00 UTC (9 AM Eastern) on each game day and on the morning after the
championship. Vercel's free plan runs a scheduled job some time within that hour.

Every page load also runs the same catch-up, so a pull that is late or missed fixes itself: the odds are
frozen at the first load after 9 AM Eastern, or from ESPN's closing odds if the game has already started.
`/api/pull` can be opened by hand at any time. It never changes odds that are already locked or a result
that is already recorded.

## Deploying

The Vercel project is connected to this repository. A push to `main` deploys to production. Any other branch
gets a preview deployment, which keeps its own copy of the data and never touches the live brackets.

## Fixing something by hand

Edit `api/_lib/overrides.js`, commit and push. It can set a game's odds (moneylines, or the win chances
outright), set a result, move a kickoff, or drop a name from the leaderboard. Examples are in the file.

## Running it locally

```bash
npm install
```

```bash
npm run dev
```

Opens on http://localhost:4173 with live ESPN data and brackets saved to a local `.data` folder. It never
touches the live site's data.

```bash
node scripts/dev-server.mjs --stage=sat-r1b-live
```

Plays a made-up season up to a named point (see `scripts/season.mjs` for the list), to see how the site
looks mid-playoff or at the end.

```bash
npm test
```

Runs a simulated season against the real server code: odds locks, scoring, standings, ESPN outages.

## Next season

Update `api/_lib/config.js` (teams, seeds, ESPN event ids, kickoffs, `STORAGE_PREFIX`) and the dates in
`vercel.json`.
