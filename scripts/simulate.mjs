// npm test — plays a whole made-up playoff against the real API handlers with a fake clock and a fake
// ESPN, and checks the odds locks, win chances, the bracket deadline, hidden picks and every point total
// along the way.

import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

delete process.env.BLOB_READ_WRITE_TOKEN;
delete process.env.VERCEL;
delete process.env.VERCEL_ENV;
process.env.LOCAL_DATA_DIR = await fs.mkdtemp(path.join(os.tmpdir(), 'cfb-sim-'));

const { runtime } = await import('../api/_lib/runtime.js');
const { OVERRIDES, REMOVED_PLAYERS } = await import('../api/_lib/overrides.js');
const { resetCaches } = await import('../api/_lib/sync.js');
const { resetPlayerCache, cleanName, validatePicks } = await import('../api/_lib/players.js');
const { parseOdds } = await import('../api/_lib/espn.js');
const { gameOdds, givenChance, lineChance, pointsFor } = await import('../api/_lib/scoring.js');
const { default: dataHandler } = await import('../api/data.js');
const { default: bracketsHandler } = await import('../api/brackets.js');
const { default: pullHandler } = await import('../api/pull.js');
const { createMockEspn } = await import('./mock-espn.mjs');
const { BRACKETS, TIMELINE, eastern } = await import('./season.mjs');

let passed = 0;
const failures = [];
function check(label, condition, detail) {
    if (condition) { passed += 1; return; }
    failures.push(label);
    console.error(`  FAIL  ${label}${detail !== undefined ? `\n        got: ${JSON.stringify(detail)}` : ''}`);
}
const eq = (label, actual, expected) =>
    check(label, JSON.stringify(actual) === JSON.stringify(expected), actual);

async function call(handler, { method = 'GET', body } = {}) {
    const out = { status: 200, headers: {}, body: null };
    const res = {
        setHeader(name, value) { out.headers[name.toLowerCase()] = value; },
        status(code) { out.status = code; return res; },
        json(value) { out.body = JSON.parse(JSON.stringify(value)); return res; }
    };
    await handler({ method, body, headers: {} }, res);
    return out;
}
const getData = async () => (await call(dataHandler)).body;
const post = body => call(bracketsHandler, { method: 'POST', body });
const stateFile = name => path.join(process.env.LOCAL_DATA_DIR, 'development', `${name}.json`);
const readState = async name => JSON.parse(await fs.readFile(stateFile(name), 'utf8'));
const exists = file => fs.access(file).then(() => true, () => false);

const game = (data, id) => data.games.find(g => g.id === id);
const player = (data, name) => data.players.find(p => p.name === name);
const lineOf = g => g.line && { favorite: g.line.favorite, spread: g.line.spread, locked: g.line.locked };
// Each side's win chance (percent) and what a correct pick on it pays
const oddsOf = g => [g.chance, g.values];

// ─── Unit checks ───────────────────────────────────────────────────────────

eq('odds: home favorite from point spread lines',
    parseOdds([{ provider: { name: 'DraftKings' }, details: 'TEX -18.5', spread: -18.5,
        homeTeamOdds: { favorite: true, team: { id: '251' } }, awayTeamOdds: { favorite: false, team: { id: '68' } },
        pointSpread: { home: { close: { line: '-18.5' } }, away: { close: { line: '+18.5' } } } }]),
    { favoriteEspnId: '251', spread: 18.5, moneylines: null, provider: 'DraftKings', details: 'TEX -18.5' });
eq('odds: away favorite',
    parseOdds([{ homeTeamOdds: { team: { id: '154' } }, awayTeamOdds: { team: { id: '251' } },
        pointSpread: { home: { close: { line: '+3' } }, away: { close: { line: '-3' } } } }]).favoriteEspnId, '251');
eq('odds: falls back to spread + favorite flags',
    parseOdds([{ spread: -7, homeTeamOdds: { favorite: false, teamId: '2390' }, awayTeamOdds: { favorite: true, teamId: '2641' } }]),
    { favoriteEspnId: '2641', spread: 7, moneylines: null, provider: null, details: null });
eq('odds: only the away line present',
    parseOdds([{ homeTeamOdds: { teamId: '1' }, awayTeamOdds: { teamId: '2' }, pointSpread: { away: { close: { line: '+4.5' } } } }]),
    { favoriteEspnId: '1', spread: 4.5, moneylines: null, provider: null, details: null });
eq('odds: pick\'em',
    parseOdds([{ homeTeamOdds: { teamId: '1' }, awayTeamOdds: { teamId: '2' }, pointSpread: { home: { close: { line: 'EVEN' } } } }]),
    { favoriteEspnId: null, spread: 0, moneylines: null, provider: null, details: null });
eq('odds: nothing usable', parseOdds([{ provider: { name: 'x' }, overUnder: 50 }], '1', '2'), null);
eq('odds: ambiguous spread without a favorite is ignored',
    parseOdds([{ spread: -6, homeTeamOdds: { teamId: '1' }, awayTeamOdds: { teamId: '2' } }]), null);
eq('odds: empty list', parseOdds(undefined, '1', '2'), null);

// Moneylines, as the scoreboard lists them (text, with the opening price alongside)
const texBoise = prices => ({ homeTeamOdds: { team: { id: '251' } }, awayTeamOdds: { team: { id: '68' } },
    pointSpread: { home: { close: { line: '-18.5' } } }, moneyline: prices });
eq('moneyline: closing prices from the scoreboard',
    parseOdds([texBoise({ home: { close: { odds: '-1200' }, open: { odds: '-1650' } }, away: { close: { odds: '+750' }, open: { odds: '+950' } } })]).moneylines,
    { 251: -1200, 68: 750 });
eq('moneyline: numbers from the game summary',
    parseOdds([{ spread: -18.5, homeTeamOdds: { favorite: true, teamId: '251', moneyLine: -1200 },
        awayTeamOdds: { favorite: false, teamId: '68', moneyLine: 750 } }]),
    { favoriteEspnId: '251', spread: 18.5, moneylines: { 251: -1200, 68: 750 }, provider: null, details: null });
eq('moneyline: EVEN is +100',
    parseOdds([texBoise({ home: { close: { odds: '-120' } }, away: { close: { odds: 'EVEN' } } })]).moneylines, { 251: -120, 68: 100 });
eq('moneyline: one price missing means no moneyline',
    parseOdds([texBoise({ home: { close: { odds: '-1200' } } })]).moneylines, null);
eq('moneyline: only an opening price means no moneyline',
    parseOdds([texBoise({ home: { open: { odds: '-1200' } }, away: { open: { odds: '+750' } } })]).moneylines, null);
eq('moneyline: text that is not a price is ignored',
    parseOdds([texBoise({ home: { close: { odds: 'OFF' } }, away: { close: { odds: '+750' } } })]).moneylines, null);
eq('moneyline: a price between -100 and +100 is ignored',
    parseOdds([texBoise({ home: { close: { odds: '-12' } }, away: { close: { odds: '+750' } } })]).moneylines, null);
eq('moneyline: an absurd price is ignored',
    parseOdds([texBoise({ home: { close: { odds: '-9000000' } }, away: { close: { odds: '+750' } } })]).moneylines, null);
eq('moneyline: counts even without a spread',
    parseOdds([{ homeTeamOdds: { team: { id: '252' } }, awayTeamOdds: { team: { id: '84' } },
        moneyline: { home: { close: { odds: '-125' } }, away: { close: { odds: '+105' } } } }]),
    { favoriteEspnId: null, spread: null, moneylines: { 252: -125, 84: 105 }, provider: null, details: null });
eq('odds: an unbelievable spread is skipped even with a moneyline',
    parseOdds([{ homeTeamOdds: { teamId: '1' }, awayTeamOdds: { teamId: '2' }, pointSpread: { home: { close: { line: '-185' } } },
        moneyline: { home: { close: { odds: '-125' } }, away: { close: { odds: '+105' } } } }]), null);

// Win chances: the moneylines with the bookmaker's margin taken out, in percent
eq('chance: from the moneylines',
    lineChance(['byu', 'iu'], { favorite: 'byu', spread: 1.5, moneyline: { byu: -125, iu: 105 } }),
    { chance: { byu: 53.2, iu: 46.8 }, chanceFrom: 'moneyline' });
eq('chance: a heavy favorite',
    lineChance(['tex', 'bois'], { favorite: 'tex', spread: 18.5, moneyline: { tex: -1200, bois: 750 } }).chance, { tex: 88.7, bois: 11.3 });
eq('chance: the underdog listed first',
    lineChance(['wake', 'tex'], { favorite: 'tex', spread: 3, moneyline: { wake: 125, tex: -150 } }).chance, { wake: 42.6, tex: 57.4 });
eq('chance: equal prices are a coin flip',
    lineChance(['uga', 'iu'], { favorite: null, spread: 0, moneyline: { uga: -110, iu: -110 } }).chance, { uga: 50, iu: 50 });
eq('chance: moneylines alone are enough',
    lineChance(['byu', 'iu'], { moneyline: { byu: -125, iu: 105 } }), { chance: { byu: 53.2, iu: 46.8 }, chanceFrom: 'moneyline' });
eq('chance: estimated from the spread when there is no moneyline',
    lineChance(['tex', 'bois'], { favorite: 'tex', spread: 18.5, moneyline: null }), { chance: { tex: 89.1, bois: 10.9 }, chanceFrom: 'spread' });
eq('chance: spread estimate with the favorite listed second',
    lineChance(['wake', 'tex'], { favorite: 'tex', spread: 3 }).chance, { wake: 42.1, tex: 57.9 });
eq('chance: a pick\'em spread is a coin flip',
    lineChance(['uga', 'iu'], { favorite: null, spread: 0 }), { chance: { uga: 50, iu: 50 }, chanceFrom: 'spread' });
eq('chance: a moneyline pointing the other way from a clear spread is not believed',
    lineChance(['tex', 'bois'], { favorite: 'tex', spread: 18.5, moneyline: { tex: 750, bois: -1200 } }),
    { chance: { tex: 89.1, bois: 10.9 }, chanceFrom: 'spread' });
eq('chance: near a pick\'em the moneyline wins a disagreement with the spread',
    lineChance(['byu', 'iu'], { favorite: 'byu', spread: 1, moneyline: { byu: 100, iu: -120 } }).chanceFrom, 'moneyline');
eq('chance: prices no bookmaker would post together are not believed',
    lineChance(['byu', 'iu'], { favorite: 'byu', spread: 1.5, moneyline: { byu: 105, iu: 150 } }).chanceFrom, 'spread');
eq('chance: nothing to go on', lineChance(['byu', 'iu'], { favorite: null, spread: null, moneyline: null }), null);
{
    let bad = null;
    for (const fav of [-101, -110, -150, -333, -1200, -5000, -100000]) {
        for (const dog of [-105, 100, 120, 290, 750, 3000, 100000]) {
            const odds = lineChance(['a', 'b'], { moneyline: { a: fav, b: dog } });
            if (!odds) continue;
            const { a, b } = odds.chance;
            const fine = a > 0 && b > 0 && Math.round((a + b) * 10) === 1000 && Number.isInteger(Math.round(a * 10))
                && Math.abs(a * 10 - Math.round(a * 10)) < 1e-9;
            if (!fine) bad = [fav, dog, odds];
        }
    }
    eq('chance: always one decimal, above zero, adding up to 100', bad, null);
}
eq('chance: typed in by hand', givenChance(['tex', 'bois'], { tex: 90, bois: 10 }), { tex: 90, bois: 10 });
eq('chance: typed in by hand must add up to 100', givenChance(['tex', 'bois'], { tex: 90, bois: 20 }), null);
eq('chance: typed in by hand must name both teams', givenChance(['tex', 'bois'], { tex: 90, uga: 10 }), null);

// Points: 25 / chance, in whole points
eq('points: a coin flip pays 50', pointsFor(50), 50);
eq('points: favorite and underdog', [pointsFor(88.7), pointsFor(11.3)], [28, 221]);
eq('points: half a point rounds up', [pointsFor(40), pointsFor(8)], [63, 313]);
eq('points: no cap on a long shot', [pointsFor(1), pointsFor(0.1)], [2500, 25000]);
eq('points: a near-certain favorite still pays', pointsFor(99.9), 25);
{
    const all = Array.from({ length: 999 }, (_, i) => pointsFor((i + 1) / 10));
    check('points: always a whole number', all.every(Number.isInteger));
    check('points: the less likely the team, the more it pays', all.every((v, i) => i === 0 || v <= all[i - 1]));
}
eq('game: odds and points together',
    gameOdds(['tex', 'bois'], { favorite: 'tex', spread: 18.5, chance: { tex: 88.7, bois: 11.3 } }, false),
    { chance: { tex: 88.7, bois: 11.3 }, values: { tex: 28, bois: 221 } });
eq('game: a line saved before chances were kept is scored from its spread',
    gameOdds(['tenn', 'iowa'], { favorite: 'tenn', spread: 4 }, false), { chance: { tenn: 60.5, iowa: 39.5 }, values: { tenn: 41, iowa: 63 } });
eq('game: no line and not played yet', gameOdds(['tex', 'bois'], null, false), null);
eq('game: played without a line is a coin flip', gameOdds(['nd', 'mia'], null, true), { chance: { nd: 50, mia: 50 }, values: { nd: 50, mia: 50 } });
eq('game: matchup not set', gameOdds(['uga', null], null, false), null);

eq('name: trimmed and single-spaced', cleanName('  Avery   T. '), 'Avery T.');
eq('name: empty rejected', cleanName('   '), null);
eq('name: too long rejected', cleanName('x'.repeat(31)), null);
eq('name: punctuation only rejected', cleanName('!!!'), null);
eq('name: non-string rejected', cleanName({ a: 1 }), null);
eq('picks: complete bracket accepted', validatePicks(BRACKETS[0].picks), BRACKETS[0].picks);
eq('picks: missing game rejected', validatePicks({ ...BRACKETS[0].picks, final: undefined }), null);
eq('picks: team that did not advance rejected', validatePicks({ ...BRACKETS[0].picks, qf1: 'iu' }), null);
eq('picks: champion who lost the semifinal rejected', validatePicks({ ...BRACKETS[0].picks, final: 'uga' }), null);
eq('picks: unknown team rejected', validatePicks({ ...BRACKETS[0].picks, r1a: 'bama' }), null);
eq('picks: array rejected', validatePicks([]), null);

// ─── The season ────────────────────────────────────────────────────────────

const espn = createMockEspn();
let clock = 0;
runtime.now = () => clock;
runtime.fetch = url => espn.fetch(url);

const checks = {
    async open(data) {
        eq('open: not locked', data.locked, false);
        eq('open: brackets lock at first kickoff', data.picksLockAt, '2026-12-19T01:00:00.000Z');
        eq('open: BYU line is current, not locked', lineOf(game(data, 'r1a')), { favorite: 'byu', spread: 1.5, locked: false });
        eq('open: BYU/Indiana chances and points', oddsOf(game(data, 'r1a')), [{ byu: 53.2, iu: 46.8 }, { byu: 47, iu: 53 }]);
        eq('open: Texas/Boise chances and points', oddsOf(game(data, 'r1b')), [{ tex: 88.7, bois: 11.3 }, { tex: 28, bois: 221 }]);
        eq('open: the moneylines behind them are passed along',
            [game(data, 'r1b').line.moneyline, game(data, 'r1b').line.chanceFrom], [{ tex: -1200, bois: 750 }, 'moneyline']);
        eq('open: line lock time is 9 AM ET on game day', game(data, 'r1b').lineLockAt, '2026-12-19T14:00:00.000Z');
        eq('open: quarterfinal waits on the first round', game(data, 'qf1').teams, ['uga', null]);
        eq('open: no chance or value without a matchup', oddsOf(game(data, 'qf1')), [null, null]);
        eq('open: semifinal has no teams', game(data, 'sf1').teams, [null, null]);
        eq('open: nobody yet', data.players, []);
        eq('open: nothing stored until there is something to store', await exists(stateFile('games')), false);
        eq('open: responses are not cached while brackets are open',
            (await call(dataHandler)).headers['cache-control'], 'no-store');

        const [avery, blake, casey, dana] = BRACKETS;
        eq('submit: GET is refused', (await call(bracketsHandler)).status, 405);
        eq('submit: empty body', (await post(undefined)).status, 400);
        eq('submit: text that is not JSON', (await post('not json')).status, 400);
        // Vercel parses the body when it is read, and throws there if the JSON is malformed
        const malformed = { status: 200 };
        await bracketsHandler(
            { method: 'POST', headers: {}, get body() { throw new Error('Invalid JSON'); } },
            { setHeader() {}, status(code) { malformed.status = code; return this; }, json() { return this; } });
        eq('submit: malformed JSON', malformed.status, 400);
        eq('submit: no name', (await post({ ...avery, name: ' ' })).status, 400);
        eq('submit: incomplete bracket', (await post({ ...avery, picks: { r1a: 'byu' } })).status, 400);
        eq('submit: inconsistent bracket', (await post({ ...avery, picks: { ...avery.picks, qf1: 'iu' } })).status, 400);
        eq('submit: missing edit key', (await post({ name: 'Avery', picks: avery.picks })).status, 400);
        eq('submit: nothing saved by bad requests', await exists(stateFile('brackets')), false);

        const first = await post({ ...avery, picks: { ...avery.picks, final: 'nd' } });
        eq('submit: first save ok', [first.status, first.body.ok, first.body.updated, first.body.total], [200, true, false, 1]);
        eq('submit: response lists the entrant without picks', first.body.data.players.map(p => Object.keys(p)), [['name', 'submittedAt']]);

        const stolen = await post({ name: 'avery', key: 'someone-elses-key-000', picks: blake.picks });
        eq('submit: same name from another device is refused', stolen.status, 409);
        check('submit: refusal explains why', /already taken/.test(stolen.body.error), stolen.body);

        const update = await post({ ...avery, name: '  AVERY ' });
        eq('submit: owner can update', [update.status, update.body.updated, update.body.total], [200, true, 1]);
        eq('submit: stored picks are the update', (await readState('brackets')).players.avery.picks, avery.picks);
        eq('submit: same entry whatever the capitalization', (await readState('brackets')).players.avery.name, 'AVERY');
        await post(avery);
        check('submit: edit key is stored hashed', !(JSON.stringify(await readState('brackets'))).includes(avery.key));

        const together = await Promise.all([blake, casey, dana].map(b => post(b)));
        eq('submit: simultaneous saves all succeed', together.map(r => r.status), [200, 200, 200]);
        eq('submit: none of them overwrote another', Object.keys((await readState('brackets')).players).sort(),
            ['avery', 'blake', 'casey', 'dana']);

        const after = await getData();
        eq('open: four entrants', after.players.length, 4);
        check('open: picks stay hidden', after.players.every(p => p.picks === undefined && p.points === undefined), after.players);
    },

    thu(data) {
        eq('thu: line moved, still not locked', lineOf(game(data, 'r1b')), { favorite: 'tex', spread: 19.5, locked: false });
        eq('thu: chances and points follow the odds', oddsOf(game(data, 'r1b')), [{ tex: 89.4, bois: 10.6 }, { tex: 28, bois: 236 }]);
    },

    'fri-early'(data) {
        eq('fri 8:30: before 9 AM nothing locks', game(data, 'r1a').line.locked, false);
    },

    async 'fri-lock'(pull) {
        eq('fri 9:05 pull: ok', pull.ok, true);
        check('fri 9:05 pull: reports the lock', pull.changes.includes('r1a: line locked at byu -1.5, byu 53.2% to win (morning)'), pull.changes);
        eq('fri 9:05 pull: only Friday\'s game locked', pull.games.filter(g => g.line?.locked).map(g => g.id), ['r1a']);
        const data = await getData();
        eq('fri: locked line', lineOf(game(data, 'r1a')), { favorite: 'byu', spread: 1.5, locked: true });
        eq('fri: lock source', game(data, 'r1a').line.source, 'morning');
        eq('fri: Saturday lines still open', ['r1b', 'r1c', 'r1d'].map(id => game(data, id).line.locked), [false, false, false]);
        const saved = (await readState('games')).games.r1a.line;
        eq('fri: stored with its moneylines and chances', [saved.spread, saved.moneyline, saved.chance, saved.chanceFrom],
            [1.5, { byu: -125, iu: 105 }, { byu: 53.2, iu: 46.8 }, 'moneyline']);
    },

    'fri-move'(data) {
        eq('fri 3 PM: the locked line ignores later movement', lineOf(game(data, 'r1a')), { favorite: 'byu', spread: 1.5, locked: true });
        eq('fri 3 PM: chances and points unchanged', oddsOf(game(data, 'r1a')), [{ byu: 53.2, iu: 46.8 }, { byu: 47, iu: 53 }]);
    },

    async 'fri-last-call'(data) {
        eq('fri 7:59 PM: still open', data.locked, false);
        eq('fri 7:59 PM: edits still accepted', (await post(BRACKETS[3])).status, 200);
    },

    async 'fri-kick'(data) {
        eq('kickoff: locked', data.locked, true);
        const late = await post({ name: 'Latecomer', key: 'key-late-000000000000', picks: BRACKETS[0].picks });
        eq('kickoff: new brackets refused', [late.status, /locked/.test(late.body.error)], [403, true]);
        eq('kickoff: edits refused', (await post(BRACKETS[0])).status, 403);
        eq('kickoff: picks revealed', player(data, 'Blake').picks, BRACKETS[1].picks);
        eq('kickoff: everyone at zero', data.players.map(p => p.points), [0, 0, 0, 0]);
        eq('kickoff: zero ties share rank 1', data.players.map(p => p.rank), [1, 1, 1, 1]);
        eq('kickoff: game is live', [game(data, 'r1a').status, game(data, 'r1a').detail], ['live', '15:00 - 1st']);
        check('kickoff: responses now cacheable', /s-maxage=15/.test((await call(dataHandler)).headers['cache-control']));
        check('kickoff: edit keys never leave the server', !JSON.stringify(data).includes('keyHash'));
    },

    'fri-live'(data) {
        eq('fri live: score passes through', game(data, 'r1a').scores, { byu: 14, iu: 10 });
        eq('fri live: no winner yet', game(data, 'r1a').winner, null);
        eq('fri live: pick is pending', player(data, 'Blake').results.r1a.status, 'pending');
    },

    async 'fri-final'(data) {
        eq('fri final: Indiana wins', [game(data, 'r1a').status, game(data, 'r1a').winner], ['final', 'iu']);
        eq('fri final: final score', game(data, 'r1a').scores, { byu: 24, iu: 27 });
        eq('fri final: the 46.8% underdog pays 53', player(data, 'Blake').results.r1a, { status: 'won', points: 53 });
        eq('fri final: favorite backers get nothing', player(data, 'Avery').results.r1a, { status: 'lost', points: 0 });
        eq('fri final: Indiana advances', game(data, 'qf1').teams, ['uga', 'iu']);
        eq('fri final: leaders', data.players.map(p => [p.name, p.points, p.rank]),
            [['Blake', 53, 1], ['Casey', 53, 1], ['Avery', 0, 3], ['Dana', 0, 3]]);
        eq('fri final: a pick on a team that has not played yet is pending', player(data, 'Avery').results.qf1.status, 'pending');
        eq('fri final: stored', (await readState('games')).games.r1a.final.winner, 'iu');
    },

    async 'sat-lock'(pull) {
        eq('sat pull: three lines locked', pull.changes.filter(c => /line locked/.test(c)).length, 3);
        const data = await getData();
        eq('sat: Texas locked at the morning number', lineOf(game(data, 'r1b')), { favorite: 'tex', spread: 20.5, locked: true });
        eq('sat: Texas at the morning odds', oddsOf(game(data, 'r1b')), [{ tex: 90.4, bois: 9.6 }, { tex: 28, bois: 260 }]);
        eq('sat: Tennessee', oddsOf(game(data, 'r1c')), [{ tenn: 63.7, iowa: 36.3 }, { tenn: 39, iowa: 69 }]);
        eq('sat: Miami', oddsOf(game(data, 'r1d')), [{ mia: 69.6, ttu: 30.4 }, { mia: 36, ttu: 82 }]);
        eq('sat: quarterfinal line shows but is not locked', lineOf(game(data, 'qf1')), { favorite: 'uga', spread: 9, locked: false });
        eq('sat: with no moneyline posted the chance is estimated from the spread',
            [game(data, 'qf1').line.moneyline, game(data, 'qf1').line.chanceFrom, ...oddsOf(game(data, 'qf1'))],
            [null, 'spread', { uga: 72.6, iu: 27.4 }, { uga: 34, iu: 91 }]);
    },

    'sat-r1c-live'(data) {
        eq('sat: noon game live', [game(data, 'r1c').status, game(data, 'r1c').scores], ['live', { tenn: 10, iowa: 7 }]);
    },
    'sat-r1c-final'(data) {
        eq('sat: Iowa upset', game(data, 'r1c').winner, 'iowa');
        eq('sat: Tennessee is out, picks through them are dead', player(data, 'Avery').results.r1c.status, 'lost');
    },
    'sat-r1b-live'(data) {
        eq('sat: Texas live', game(data, 'r1b').status, 'live');
    },
    'sat-r1b-final'(data) {
        eq('sat: the 90.4% favorite pays 28', player(data, 'Avery').results.r1b, { status: 'won', points: 28 });
        eq('sat: Texas advances to the Rose Bowl', game(data, 'qf2').teams, ['wake', 'tex']);
    },
    'sat-night'(data) {
        eq('first round done: points', data.players.map(p => [p.name, p.points, p.correct]),
            [['Casey', 186, 4], ['Blake', 122, 2], ['Avery', 64, 2], ['Dana', 64, 2]]);
        eq('first round done: ranks', data.players.map(p => p.rank), [1, 2, 3, 3]);
        eq('first round done: Blake\'s Texas Tech pick is dead', player(data, 'Blake').results.qf4.status, 'dead');
        eq('first round done: Blake\'s Indiana pick is alive', player(data, 'Blake').results.qf1.status, 'pending');
        // Still standing for Blake: Indiana (QF, SF, title), Wake Forest (QF), Iowa (QF)
        eq('first round done: Blake alive count', player(data, 'Blake').alive, 5);
        eq('first round done: champion status', [player(data, 'Blake').championAlive, player(data, 'Avery').championAlive], [true, true]);
        eq('first round done: Fiesta matchup set', game(data, 'qf4').teams, ['utah', 'mia']);
    },

    async 'fiesta-live'(data) {
        eq('missed pull: line recovered from the closing line', lineOf(game(data, 'qf4')), { favorite: 'utah', spread: 6.5, locked: true });
        eq('missed pull: marked as closing', game(data, 'qf4').line.source, 'closing');
        eq('missed pull: closing moneylines too', game(data, 'qf4').line.moneyline, { utah: -245, mia: 200 });
        eq('missed pull: chances and points', oddsOf(game(data, 'qf4')), [{ utah: 68.1, mia: 31.9 }, { utah: 37, mia: 78 }]);
        eq('missed pull: game live', game(data, 'qf4').status, 'live');
    },
    'fiesta-final'(data) {
        eq('fiesta: Miami upset pays 78', player(data, 'Casey').results.qf4, { status: 'won', points: 78 });
        eq('fiesta: Utah backers lose', player(data, 'Avery').results.qf4.status, 'lost');
    },

    async 'ny-lock'(pull) {
        eq('new year pull: three lines locked', pull.changes.filter(c => /line locked/.test(c)).length, 3);
        const data = await getData();
        eq('new year: pick\'em', [lineOf(game(data, 'qf1')), ...oddsOf(game(data, 'qf1'))],
            [{ favorite: null, spread: 0, locked: true }, { uga: 50, iu: 50 }, { uga: 50, iu: 50 }]);
        eq('new year: lower seed favored', [lineOf(game(data, 'qf2')), ...oddsOf(game(data, 'qf2'))],
            [{ favorite: 'tex', spread: 3, locked: true }, { wake: 42.6, tex: 57.4 }, { wake: 59, tex: 44 }]);
        eq('new year: Notre Dame -10', oddsOf(game(data, 'qf3')), [{ nd: 76, iowa: 24 }, { nd: 33, iowa: 104 }]);
    },
    'ny-final'(data) {
        eq('quarterfinals done: points', data.players.map(p => [p.name, p.points, p.correct]),
            [['Casey', 391, 8], ['Avery', 191, 5], ['Dana', 191, 5], ['Blake', 122, 2]]);
        eq('quarterfinals done: semifinals set', [game(data, 'sf1').teams, game(data, 'sf2').teams], [['uga', 'tex'], ['nd', 'mia']]);
        eq('quarterfinals done: Blake has nothing left', [player(data, 'Blake').alive, player(data, 'Blake').championAlive], [0, false]);
    },

    async 'orange-lock'(pull) {
        const data = await getData();
        eq('orange: locked', lineOf(game(data, 'sf1')), { favorite: 'uga', spread: 2.5, locked: true });
        eq('orange: chances and points', oddsOf(game(data, 'sf1')), [{ uga: 55.1, tex: 44.9 }, { uga: 45, tex: 56 }]);
        eq('orange: Sugar Bowl has no line and is not due yet', game(data, 'sf2').line, null);
        eq('orange pull: one lock', pull.changes.filter(c => /line locked/.test(c)).length, 1);
    },
    'orange-final'(data) {
        eq('orange: Texas upset pays 56', player(data, 'Avery').results.sf1, { status: 'won', points: 56 });
        eq('orange: title game waits on the Sugar Bowl', game(data, 'final').teams, ['tex', null]);
    },
    async 'sugar-lock'(pull) {
        eq('sugar pull: nothing to lock without a line', pull.changes, []);
        const data = await getData();
        eq('sugar: still no line', [game(data, 'sf2').line, ...oddsOf(game(data, 'sf2'))], [null, null, null]);
    },
    async 'sugar-live'(data) {
        eq('sugar live: no line anywhere', game(data, 'sf2').line, null);
        const before = espn.requests.filter(u => u.includes('/summary')).length;
        await getData(); await getData(); await call(pullHandler);
        const after = espn.requests.filter(u => u.includes('/summary')).length;
        eq('sugar live: a missing line is not re-requested on every load', after - before, 0);
    },
    'sugar-final'(data) {
        eq('sugar: no odds ever posted, scored as a coin flip', oddsOf(game(data, 'sf2')), [{ nd: 50, mia: 50 }, { nd: 50, mia: 50 }]);
        eq('sugar: Notre Dame backers get 50', player(data, 'Avery').results.sf2, { status: 'won', points: 50 });
        eq('sugar: title game set', game(data, 'final').teams, ['tex', 'nd']);
    },

    async 'title-lock'() {
        const data = await getData();
        eq('title: locked', lineOf(game(data, 'final')), { favorite: 'nd', spread: 1, locked: true });
        eq('title: chances and points', oddsOf(game(data, 'final')), [{ tex: 48.3, nd: 51.7 }, { tex: 52, nd: 48 }]);
        eq('title: no champion yet', data.champion, null);
    },
    'title-live'(data) {
        eq('title live', [game(data, 'final').status, game(data, 'final').scores], ['live', { nd: 17, tex: 14 }]);
    },

    async champion(pull) {
        check('after the championship: result recorded', pull.changes.includes('final: tex won'), pull.changes);
        const data = await getData();
        eq('final: champion', data.champion, 'tex');
        eq('final: standings', data.players.map(p => [p.rank, p.name, p.points, p.correct]),
            [[1, 'Casey', 391, 8], [2, 'Avery', 349, 8], [2, 'Dana', 349, 8], [4, 'Blake', 122, 2]]);
        eq('final: champion flags', data.players.map(p => p.championWon), [false, true, true, false]);
        eq('final: nothing pending', data.players.map(p => p.alive), [0, 0, 0, 0]);
        eq('final: every game final', data.games.every(g => g.status === 'final' && g.winner), true);

        // Avery by hand: Texas 28, Miami 36, Georgia 50, Texas 44, Notre Dame 33, Texas 56, Notre Dame 50, Texas 52
        eq('final: Avery by hand', 28 + 36 + 50 + 44 + 33 + 56 + 50 + 52, player(data, 'Avery').points);
        // Casey by hand: Indiana 53, Texas 28, Iowa 69, Miami 36, Georgia 50, Texas 44, Notre Dame 33, Miami 78
        eq('final: Casey by hand', 53 + 28 + 69 + 36 + 50 + 44 + 33 + 78, player(data, 'Casey').points);
        check('final: every total and every pick is in whole points', data.players.every(p =>
            Number.isInteger(p.points) && Object.values(p.results).every(r => Number.isInteger(r.points))), data.players.map(p => p.points));
        check('final: every game pays whole points', data.games.every(g => Object.values(g.values).every(Number.isInteger)));

        const stored = await readState('games');
        const requests = espn.requests.length;
        const again = (await call(pullHandler)).body;
        eq('idempotent: a repeat pull changes nothing', again.changes, []);
        eq('idempotent: stored state untouched', (await readState('games')).updatedAt, stored.updatedAt);
        eq('idempotent: with every game final ESPN is not called at all', espn.requests.length, requests);
    }
};

console.log('Playing the season...');
for (const step of TIMELINE) {
    clock = eastern(step.at);
    step.espn?.(espn);
    if (step.skipSync) continue;
    const result = step.pull ? (await call(pullHandler)).body : await getData();
    await checks[step.id]?.(result);
}
check('every step has run', TIMELINE.every(s => s.skipSync || checks[s.id]), TIMELINE.filter(s => !s.skipSync && !checks[s.id]).map(s => s.id));

// ─── Failure modes ─────────────────────────────────────────────────────────

async function freshWorld() {
    process.env.LOCAL_DATA_DIR = await fs.mkdtemp(path.join(os.tmpdir(), 'cfb-sim-'));
    resetCaches();
    resetPlayerCache();
    const world = createMockEspn();
    world.setLine('r1a', 'byu', 1.5, { byu: -125, iu: 105 });
    world.setLine('r1b', 'tex', 18.5, { tex: -1200, bois: 750 });
    world.setLine('r1c', 'tenn', 4, { tenn: -198, iowa: 164 });
    world.setLine('r1d', 'mia', 7, { mia: -265, ttu: 215 });
    runtime.fetch = url => world.fetch(url);
    return world;
}

{
    console.log('ESPN outage...');
    const world = await freshWorld();
    clock = eastern('2026-12-18 09:05');
    world.down = true;
    const during = await call(dataHandler);
    eq('outage: page still loads', [during.status, during.body.stale], [200, true]);
    eq('outage: no line is invented', game(during.body, 'r1a').line, null);
    const pull = (await call(pullHandler)).body;
    eq('outage: pull reports the problem', [pull.ok, pull.warnings.length > 0, pull.changes], [false, true, []]);

    world.down = false;
    clock = eastern('2026-12-18 09:20');
    const recovered = await getData();
    eq('outage: line locks as soon as ESPN is back', lineOf(game(recovered, 'r1a')), { favorite: 'byu', spread: 1.5, locked: true });
    eq('outage: cleared', recovered.stale, false);

    // Locked lines and results survive a later outage
    world.down = true;
    resetCaches();
    clock = eastern('2026-12-18 12:00');
    const later = await getData();
    eq('outage: stored line still served', lineOf(game(later, 'r1a')), { favorite: 'byu', spread: 1.5, locked: true });
}

{
    console.log('Unexpected ESPN data...');
    const world = await freshWorld();
    clock = eastern('2026-12-18 23:30');
    world.final('r1a', { byu: 24, iu: 27 });
    await getData();

    // ESPN lists the wrong team in the quarterfinal: do not lock a line or take a result from it
    world.setTeams('qf1', 'uga', 'byu');
    world.setLine('qf1', 'uga', 12);
    clock = eastern('2027-01-01 09:05');
    world.final('r1b', { tex: 38, bois: 10 });
    world.final('r1c', { tenn: 17, iowa: 20 });
    world.final('r1d', { mia: 31, ttu: 28 });
    await call(pullHandler);
    let data = await getData();
    eq('mismatch: bracket still expects Indiana', game(data, 'qf1').teams, ['uga', 'iu']);
    eq('mismatch: no line taken from the wrong matchup', game(data, 'qf1').line, null);

    // A postponed game is not a result
    world.setTeams('qf1', 'uga', 'iu');
    world.setLine('qf1', 'uga', 9);
    Object.assign(world.world.qf1, { state: 'post', completed: false, scores: {} });
    clock = eastern('2027-01-01 18:00');
    data = await getData();
    eq('postponed: no winner', game(data, 'qf1').winner, null);

    // A tie score with no winner flag is not a result either
    Object.assign(world.world.qf1, { state: 'post', completed: true, scores: { uga: 20, iu: 20 } });
    clock = eastern('2027-01-01 18:10');
    data = await getData();
    eq('tied final: no winner', game(data, 'qf1').winner, null);
}

{
    console.log('ESPN moves the semifinals...');
    const world = await freshWorld();
    clock = eastern('2027-01-02 02:00');
    for (const [id, scores] of [['r1a', { byu: 24, iu: 27 }], ['r1b', { tex: 38, bois: 10 }],
        ['r1c', { tenn: 17, iowa: 20 }], ['r1d', { mia: 31, ttu: 28 }]]) world.final(id, scores);
    await getData();
    world.setTeams('qf1', 'uga', 'iu'); world.setTeams('qf2', 'wake', 'tex');
    world.setTeams('qf3', 'nd', 'iowa'); world.setTeams('qf4', 'utah', 'mia');
    for (const [id, scores] of [['qf1', { uga: 27, iu: 24 }], ['qf2', { wake: 17, tex: 21 }],
        ['qf3', { nd: 30, iowa: 13 }], ['qf4', { utah: 20, mia: 23 }]]) world.final(id, scores);
    clock = eastern('2027-01-02 02:05');
    await call(pullHandler);

    // ESPN puts the Georgia/Texas semifinal in the event we expected the other semifinal to use
    world.setTeams('sf2', 'uga', 'tex'); world.setLine('sf2', 'uga', 2.5);
    world.setTeams('sf1', 'nd', 'mia'); world.setLine('sf1', 'nd', 4);
    clock = eastern('2027-01-15 09:05');
    await call(pullHandler);
    const data = await getData();
    eq('swapped semis: each slot follows its teams', [lineOf(game(data, 'sf1')), lineOf(game(data, 'sf2'))],
        [{ favorite: 'uga', spread: 2.5, locked: true }, { favorite: 'nd', spread: 4, locked: true }]);
    eq('swapped semis: kickoffs follow too', [game(data, 'sf1').kickoff, game(data, 'sf2').kickoff],
        ['2027-01-16T00:30:00.000Z', '2027-01-15T00:30:00.000Z']);
}

{
    console.log('Nobody visits between rounds...');
    const world = await freshWorld();
    // The first round is over and ESPN lists the Fiesta Bowl matchup, but not one page load in between:
    // the game-day pull has to record the results and lock that day's line in the same run
    for (const [id, scores] of [['r1a', { byu: 24, iu: 27 }], ['r1b', { tex: 38, bois: 10 }],
        ['r1c', { tenn: 17, iowa: 20 }], ['r1d', { mia: 31, ttu: 28 }]]) world.final(id, scores);
    world.setTeams('qf4', 'utah', 'mia');
    world.setLine('qf4', 'utah', 6.5);
    clock = eastern('2026-12-30 09:05');
    const pull = (await call(pullHandler)).body;
    const fiesta = pull.games.find(g => g.id === 'qf4');
    eq('one pull: the result and the next line together', [fiesta.teams, lineOf(fiesta)],
        [['utah', 'mia'], { favorite: 'utah', spread: 6.5, locked: true }]);
    check('one pull: reports both changes',
        pull.changes.some(c => c === 'r1d: mia won') && pull.changes.some(c => c === 'qf4: line locked at utah -6.5, utah 66.8% to win (morning)'),
        pull.changes);
    eq('one pull: all of it is saved', [(await readState('games')).games.r1d.final.winner, (await readState('games')).games.qf4.line.spread], ['mia', 6.5]);
    const before = world.requests.length;
    eq('one pull: a second pull has nothing left to do', (await call(pullHandler)).body.changes, []);
    check('one pull: other quarterfinals wait for their own morning',
        ['qf1', 'qf2', 'qf3'].every(id => !pull.games.find(g => g.id === id).line?.locked), pull.games.map(g => [g.id, g.line?.locked]));
    check('one pull: the second pull asked ESPN again (fresh)', world.requests.length > before, world.requests.length - before);
}

{
    console.log('Odds that are missing a piece...');
    const world = await freshWorld();
    world.setLine('r1a', null, null, { byu: -125, iu: 105 });           // moneylines but no spread
    world.setLine('r1b', 'tex', 18.5, { tex: 750, bois: -1200 });       // moneylines that contradict the spread
    world.setLine('r1c', 'tenn', 4);                                     // a spread but no moneylines
    // A line locked by an earlier version of the site, which kept only the spread
    await fs.mkdir(path.dirname(stateFile('games')), { recursive: true });
    await fs.writeFile(stateFile('games'), JSON.stringify({ version: 1, updatedAt: '2026-12-19T14:05:00.000Z', games: {
        r1d: { line: { favorite: 'mia', spread: 7, provider: 'DraftKings', details: 'MIA -7', source: 'morning', lockedAt: '2026-12-19T14:05:00.000Z' } }
    } }));
    clock = eastern('2026-12-19 09:05');
    const pull = (await call(pullHandler)).body;
    const at = id => pull.games.find(g => g.id === id);
    eq('no spread: the moneylines alone lock', [lineOf(at('r1a')), ...oddsOf(at('r1a'))],
        [{ favorite: null, spread: null, locked: true }, { byu: 53.2, iu: 46.8 }, { byu: 47, iu: 53 }]);
    check('no spread: reported', pull.changes.includes('r1a: line locked at no spread, byu 53.2% to win (morning)'), pull.changes);
    eq('contradiction: the spread is believed over the moneylines', [at('r1b').line.chanceFrom, ...oddsOf(at('r1b'))],
        ['spread', { tex: 89.1, bois: 10.9 }, { tex: 28, bois: 229 }]);
    eq('no moneylines: estimated from the spread', [at('r1c').line.chanceFrom, ...oddsOf(at('r1c'))],
        ['spread', { tenn: 60.5, iowa: 39.5 }, { tenn: 41, iowa: 63 }]);
    eq('older line: still locked, scored from its spread', [lineOf(at('r1d')), ...oddsOf(at('r1d'))],
        [{ favorite: 'mia', spread: 7, locked: true }, { mia: 68, ttu: 32 }, { mia: 37, ttu: 78 }]);
}

{
    console.log('Manual overrides...');
    const world = await freshWorld();
    clock = eastern('2026-12-18 19:00');
    for (const b of BRACKETS) await post(b);
    OVERRIDES.r1b = { line: { favorite: 'tex', spread: 20.5 } };
    OVERRIDES.r1a = { winner: 'byu', scores: { byu: 30, iu: 3 } };
    OVERRIDES.qf1 = { line: { favorite: null, spread: 0 } };
    REMOVED_PLAYERS.push('DANA');
    clock = eastern('2026-12-19 02:00');
    let data = await getData();
    eq('override: line applies before its lock time', [lineOf(game(data, 'r1b')), game(data, 'r1b').line.source],
        [{ favorite: 'tex', spread: 20.5, locked: true }, 'manual']);
    eq('override: a spread on its own is turned into chances', [game(data, 'r1b').line.chanceFrom, ...oddsOf(game(data, 'r1b'))],
        ['spread', { tex: 91.4, bois: 8.6 }, { tex: 27, bois: 291 }]);
    eq('override: result applies', [game(data, 'r1a').winner, game(data, 'r1a').scores], ['byu', { byu: 30, iu: 3 }]);
    eq('override: removed player is gone', data.players.map(p => p.name).sort(), ['Avery', 'Blake', 'Casey']);
    eq('override: points follow', player(data, 'Avery').results.r1a, { status: 'won', points: 47 });
    eq('override: a coin flip set for the next game', [game(data, 'qf1').teams, ...oddsOf(game(data, 'qf1'))],
        [['uga', 'byu'], { uga: 50, byu: 50 }, { uga: 50, byu: 50 }]);
    const stored = (await readState('games')).updatedAt;
    clock = eastern('2026-12-19 02:10');
    await call(pullHandler);
    eq('override: applied once, not rewritten every time', (await readState('games')).updatedAt, stored);

    // Correcting the result moves the downstream matchup with it
    OVERRIDES.r1a = { winner: 'iu' };
    delete OVERRIDES.qf1;
    clock = eastern('2026-12-19 02:20');
    data = await getData();
    eq('override: corrected winner', [game(data, 'r1a').winner, game(data, 'qf1').teams], ['iu', ['uga', 'iu']]);
    eq('override: a line recorded for the old matchup is dropped', game(data, 'qf1').line, null);
    OVERRIDES.r1b = { line: { favorite: 'uga', spread: 3 } };
    clock = eastern('2026-12-19 02:30');
    data = await getData();
    eq('override: a favorite that is not in the game is ignored', lineOf(game(data, 'r1b')), { favorite: 'tex', spread: 20.5, locked: true });

    OVERRIDES.r1b = { line: { favorite: 'tex', spread: 20.5, moneyline: { tex: -1600, bois: 900 } } };
    clock = eastern('2026-12-19 02:40');
    data = await getData();
    eq('override: moneylines given', [game(data, 'r1b').line.chanceFrom, ...oddsOf(game(data, 'r1b'))],
        ['moneyline', { tex: 90.4, bois: 9.6 }, { tex: 28, bois: 260 }]);
    OVERRIDES.r1b = { line: { favorite: 'tex', spread: 20.5, chance: { tex: 90, bois: 10 } } };
    clock = eastern('2026-12-19 02:50');
    data = await getData();
    eq('override: chances given outright', [game(data, 'r1b').line.chanceFrom, ...oddsOf(game(data, 'r1b'))],
        ['manual', { tex: 90, bois: 10 }, { tex: 28, bois: 250 }]);
    OVERRIDES.r1b = { line: { favorite: 'tex', spread: 20.5, chance: { tex: 90, bois: 20 } } };
    clock = eastern('2026-12-19 03:00');
    data = await getData();
    eq('override: chances that do not add up to 100 are ignored', oddsOf(game(data, 'r1b')), [{ tex: 90, bois: 10 }, { tex: 28, bois: 250 }]);
    delete OVERRIDES.r1a; delete OVERRIDES.r1b; REMOVED_PLAYERS.length = 0;
}

console.log(`\n${passed} checks passed, ${failures.length} failed`);
if (failures.length) {
    console.error(failures.map(f => `  - ${f}`).join('\n'));
    process.exit(1);
}
