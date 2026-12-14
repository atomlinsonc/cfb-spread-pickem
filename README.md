# CFB Spread Pick'em

A College Football Playoff bracket challenge, scored against the spread.

Live at https://cfb-spread-pickem.vercel.app

- Enter a name and pick the winner of all 11 games, first round through the championship.
- A correct pick is worth **50 minus the spread**: with Texas −20.5, Texas pays 29.5 and Boise State pays 70.5.
  A pick'em pays 50 either way. A favorite of 50 or more would pay 0.
- Each game's line is frozen at **9 AM Eastern on the morning of the game**. Until then the page shows the
  current line, so the numbers can move.
- Brackets can be changed until the first kickoff. Picks stay hidden from everyone else until then.
- A pick is correct when that team wins that game, whoever the opponent turns out to be.

## How it is put together

| File | What it does |
| --- | --- |
| `index.html` | The whole site: leaderboard, bracket, pick form |
| `api/data.js` | `GET /api/data`: bracket, lines, results and standings |
| `api/brackets.js` | `POST /api/brackets`: save a bracket (closed after the first kickoff) |
| `api/pull.js` | `GET /api/pull`: the scheduled pull of lines and results |
| `api/_lib/config.js` | The season: teams, seeds, games, kickoff times |
| `api/_lib/overrides.js` | Manual corrections (normally empty) |
| `vercel.json` | The pull schedule |

Brackets, locked lines and final results are kept as two JSON files in a private Vercel Blob store.
Lines and scores come from ESPN's public scoreboard.

## Pull schedule

`vercel.json` runs `/api/pull` at 14:00 UTC (9 AM Eastern) on each game day and on the morning after the
championship. Vercel's free plan runs a scheduled job some time within that hour.

Every page load also runs the same catch-up, so a pull that is late or missed fixes itself: the line is
frozen at the first load after 9 AM Eastern, or from ESPN's closing line if the game has already started.
`/api/pull` can be opened by hand at any time. It never changes a line that is already locked or a result
that is already recorded.

## Deploying

The Vercel project is connected to this repository. A push to `main` deploys to production. Any other branch
gets a preview deployment, which keeps its own copy of the data and never touches the live brackets.

## Fixing something by hand

Edit `api/_lib/overrides.js`, commit and push. It can set a game's line, set a result, move a kickoff, or drop
a name from the leaderboard. Examples are in the file.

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

Runs a simulated season against the real server code: line locks, scoring, standings, ESPN outages.

## Next season

Update `api/_lib/config.js` (teams, seeds, ESPN event ids, kickoffs, `STORAGE_PREFIX`) and the dates in
`vercel.json`.
