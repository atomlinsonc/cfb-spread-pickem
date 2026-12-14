// A stand-in for ESPN's scoreboard API, shaped like the real responses, for the simulation and for
// previewing the site at any point in the playoff (npm run dev -- --stage=...).

import { GAMES, TEAMS, easternDateKey } from '../api/_lib/config.js';

const HEADLINES = {
    r1: 'College Football Playoff First Round Game',
    qf1: 'College Football Playoff Quarterfinal at the Chick-fil-A Peach Bowl',
    qf2: 'College Football Playoff Quarterfinal at the Rose Bowl Presented by Prudential',
    qf3: 'College Football Playoff Quarterfinal at the Goodyear Cotton Bowl Classic',
    qf4: 'College Football Playoff Quarterfinal at the Vrbo Fiesta Bowl',
    sf1: 'College Football Playoff Semifinal at the Capital One Orange Bowl',
    sf2: 'College Football Playoff Semifinal at the Allstate Sugar Bowl',
    final: 'College Football Playoff National Championship Presented by AT&T'
};

const signed = n => (n > 0 ? `+${n}` : `${n}`);

export function createMockEspn() {
    // One entry per bracket slot: who ESPN currently lists, the game state, and the posted line
    const world = {};
    for (const game of GAMES) {
        world[game.id] = {
            espnId: game.espnId,
            date: game.kickoff,
            headline: HEADLINES[game.id] || HEADLINES[game.round],
            home: game.sides[0].team || null,
            away: game.sides[1].team || null,
            state: 'pre',               // pre | in | post
            completed: false,
            detail: null,
            scores: {},
            line: null,                 // { favorite: teamKey | null, spread | null, moneyline: { teamKey: price } | null }
            tv: game.tv.split('/')
        };
    }

    const api = {
        world,
        down: false,        // true = every request fails
        requests: [],

        setTeams(id, home, away) { Object.assign(world[id], { home, away }); },
        // spread null = no spread posted; moneyline is optional: { tex: -1200, bois: 750 }
        setLine(id, favorite, spread, moneyline = null) { world[id].line = { favorite, spread, moneyline }; },
        clearLine(id) { world[id].line = null; },
        kickoff(id, scores = {}, detail = '1st Quarter') {
            Object.assign(world[id], { state: 'in', scores, detail });
        },
        score(id, scores, detail) {
            Object.assign(world[id], { state: 'in', scores, detail });
        },
        final(id, scores) {
            Object.assign(world[id], { state: 'post', completed: true, scores, detail: 'Final' });
        },

        async fetch(url) {
            api.requests.push(url);
            if (api.down) throw new Error('network down');
            const u = new URL(url);
            let body;
            if (u.pathname.endsWith('/scoreboard')) body = scoreboard(u.searchParams.get('dates'));
            else if (u.pathname.endsWith('/summary')) body = summary(u.searchParams.get('event'));
            else return { ok: false, status: 404, json: async () => ({}) };
            return { ok: true, status: 200, json: async () => structuredClone(body) };
        }
    };

    function competitor(teamKey, homeAway, ev) {
        if (!teamKey) {
            const id = homeAway === 'home' ? '-1' : '-2';
            return { id, homeAway, team: { id, abbreviation: 'TBD', displayName: 'TBD' }, score: '0' };
        }
        const team = TEAMS[teamKey];
        const score = ev.scores[teamKey] ?? 0;
        const other = teamKey === ev.home ? ev.away : ev.home;
        const out = {
            id: team.espnId,
            homeAway,
            team: { id: team.espnId, abbreviation: team.abbr, displayName: team.name },
            score: String(score),
            curatedRank: { current: team.seed },
            records: [{ name: 'overall', type: 'total', summary: team.record }]
        };
        if (ev.completed) out.winner = score > (ev.scores[other] ?? 0);
        return out;
    }

    // ESPN's odds entry; home-team lines are negative when the home team is favored
    function oddsEntry(ev, forSummary) {
        if (!ev.line || !ev.home || !ev.away) return null;
        const { favorite, spread, moneyline } = ev.line;
        const hasSpread = spread !== null && spread !== undefined;
        const homeLine = !hasSpread || spread === 0 || !favorite ? 0 : favorite === ev.home ? -spread : spread;
        const ref = key => (forSummary ? { teamId: TEAMS[key].espnId } : { team: { id: TEAMS[key].espnId } });
        const entry = {
            provider: { id: '100', name: 'DraftKings', priority: 1 },
            overUnder: 51.5,
            homeTeamOdds: { favorite: homeLine < 0, underdog: homeLine > 0, ...ref(ev.home) },
            awayTeamOdds: { favorite: homeLine > 0, underdog: homeLine < 0, ...ref(ev.away) }
        };
        if (hasSpread) {
            entry.details = homeLine === 0 ? 'EVEN' : `${TEAMS[favorite].abbr} -${spread}`;
            entry.spread = homeLine;
            entry.pointSpread = {
                home: { close: { line: homeLine === 0 ? 'EVEN' : signed(homeLine), odds: '-110' } },
                away: { close: { line: homeLine === 0 ? 'EVEN' : signed(-homeLine), odds: '-110' } }
            };
        }
        if (moneyline) {
            // "close" is the current price; "open" is where it started, which the site must not use
            const side = key => ({ close: { odds: signed(moneyline[key]) }, open: { odds: signed(-moneyline[key]) } });
            entry.moneyline = { home: side(ev.home), away: side(ev.away) };
            if (forSummary) {
                entry.homeTeamOdds.moneyLine = moneyline[ev.home];
                entry.awayTeamOdds.moneyLine = moneyline[ev.away];
            }
        }
        return entry;
    }

    function statusType(ev) {
        if (ev.state === 'pre') {
            return { id: '1', name: 'STATUS_SCHEDULED', state: 'pre', completed: false,
                description: 'Scheduled', shortDetail: 'Scheduled' };
        }
        if (ev.state === 'in') {
            return { id: '2', name: 'STATUS_IN_PROGRESS', state: 'in', completed: false,
                description: 'In Progress', shortDetail: ev.detail || 'In Progress' };
        }
        return ev.completed
            ? { id: '3', name: 'STATUS_FINAL', state: 'post', completed: true, description: 'Final', shortDetail: 'Final' }
            : { id: '6', name: 'STATUS_POSTPONED', state: 'post', completed: false,
                description: 'Postponed', shortDetail: 'Postponed' };
    }

    function eventJson(ev) {
        const odds = oddsEntry(ev, false);
        const competition = {
            id: ev.espnId,
            date: ev.date,
            timeValid: true,
            notes: [{ type: 'event', headline: ev.headline }],
            competitors: [competitor(ev.home, 'home', ev), competitor(ev.away, 'away', ev)],
            broadcasts: [{ market: 'national', names: ev.tv }]
        };
        // Like the real scoreboard: odds are only listed until kickoff
        if (odds && ev.state === 'pre') competition.odds = [odds];
        return { id: ev.espnId, date: ev.date, competitions: [competition], status: { type: statusType(ev) } };
    }

    function scoreboard(dateKey) {
        const events = Object.values(world).filter(ev => easternDateKey(ev.date) === dateKey).map(eventJson);
        // A non-playoff bowl on the same day, which the site must ignore
        events.unshift({
            id: '401800000',
            date: `${dateKey.slice(0, 4)}-${dateKey.slice(4, 6)}-${dateKey.slice(6)}T17:00Z`,
            competitions: [{
                id: '401800000',
                notes: [{ type: 'event', headline: 'Some Other Bowl' }],
                competitors: [
                    { id: '2', homeAway: 'home', team: { id: '2', abbreviation: 'AUB', displayName: 'Auburn' }, score: '0' },
                    { id: '97', homeAway: 'away', team: { id: '97', abbreviation: 'LOU', displayName: 'Louisville' }, score: '0' }
                ]
            }],
            status: { type: { name: 'STATUS_SCHEDULED', state: 'pre', completed: false } }
        });
        return { events };
    }

    function summary(espnId) {
        const ev = Object.values(world).find(e => e.espnId === espnId);
        if (!ev) return {};
        const odds = oddsEntry(ev, true);
        return {
            header: {
                competitions: [{
                    competitors: [
                        { id: ev.home ? TEAMS[ev.home].espnId : '-1', homeAway: 'home' },
                        { id: ev.away ? TEAMS[ev.away].espnId : '-2', homeAway: 'away' }
                    ]
                }]
            },
            pickcenter: odds ? [odds] : []
        };
    }

    return api;
}
