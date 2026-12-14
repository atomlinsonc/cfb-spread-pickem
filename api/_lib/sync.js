// Keeps the stored game state current: freezes each game's odds on the morning it is played and records
// results.
//
// What is stored (games.json) is only what must never change afterwards: the locked line (spread,
// moneylines and the win chances worked out from them) and the final result of each game. Everything
// else (current odds before the lock, live scores) is read from ESPN and passed through without being
// saved.
//
// sync() is safe to call at any time and any number of times. The scheduled pull calls it on game-day
// mornings; every page load calls it too, so a pull that never fires is caught up by the next visitor.

import { GAMES, GAME_POOL, TEAM_BY_ESPN_ID, easternDateKey, lineLockTime } from './config.js';
import { OVERRIDES } from './overrides.js';
import { fetchClosingOdds, fetchScoreboard } from './espn.js';
import { runtime } from './runtime.js';
import { gameOdds, givenChance, lineChance } from './scoring.js';
import { ConflictError, readJson, writeJson } from './store.js';

const STATE_FILE = 'games';
const MAX_WRITE_ATTEMPTS = 4;
const MAX_PASSES = 4;       // one per round: a result can set the next round's matchup

// How long one server instance trusts what it already has in memory
const STATE_TTL_MS = 60 * 1000;
const HOT_SCOREBOARD_TTL_MS = 20 * 1000;        // a game is on, or a line is due to lock
const COLD_SCOREBOARD_TTL_MS = 10 * 60 * 1000;  // nothing happening: current lines can be a little old
const STALE_SCOREBOARD_LIMIT_MS = 2 * COLD_SCOREBOARD_TTL_MS;
const MISSING_ODDS_RETRY_MS = 5 * 60 * 1000;

// A game counts as "on" from shortly before kickoff until it goes final
const LIVE_LEAD_MS = 10 * 60 * 1000;
const LIVE_TAIL_MS = 8 * 60 * 60 * 1000;

let stateCache = null;                  // { state, etag, at }
const scoreboardCache = new Map();      // dateKey -> { events, at }
const missingOddsSince = new Map();     // espnId -> time of the last empty answer

export function resetCaches() {
    stateCache = null;
    scoreboardCache.clear();
    missingOddsSince.clear();
}

const iso = t => new Date(t).toISOString();

// Fill in anything missing from the stored document with the schedule in config.js
function withDefaults(data) {
    const games = {};
    for (const game of GAMES) {
        const saved = data?.games?.[game.id] || {};
        games[game.id] = {
            espnId: saved.espnId || game.espnId,
            kickoff: iso(saved.kickoff || game.kickoff),
            line: saved.line || null,
            final: saved.final || null
        };
    }
    return { version: 1, updatedAt: data?.updatedAt || null, games };
}

async function loadState({ fresh }) {
    const now = runtime.now();
    if (!fresh && stateCache && Math.abs(now - stateCache.at) < STATE_TTL_MS) return stateCache;
    const { data, etag } = await readJson(STATE_FILE);
    stateCache = { state: withDefaults(data), etag, at: now };
    return stateCache;
}

// The two teams in a game: seeded directly, or the recorded winners of the games that feed it
export function participants(game, games) {
    return game.sides.map(side => side.team ?? games[side.from]?.final?.winner ?? null);
}

// Which scoreboard dates are worth asking ESPN about, and whether each needs fresh data
function datesToFetch(games, now) {
    const dates = new Map();
    for (const game of GAMES) {
        const g = games[game.id];
        if (g.final) continue;
        const [a, b] = participants(game, games);
        if (!a || !b) continue;                 // matchup not set yet: nothing to learn

        const kickoff = new Date(g.kickoff).getTime();
        const lineDue = !g.line && now >= lineLockTime(kickoff);
        const live = now >= kickoff - LIVE_LEAD_MS && now <= kickoff + LIVE_TAIL_MS;
        const dateKey = easternDateKey(kickoff);
        dates.set(dateKey, dates.get(dateKey) || lineDue || live);
    }
    return dates;
}

async function loadEvents(games, now, fresh) {
    const dates = datesToFetch(games, now);
    const errors = [];

    await Promise.all([...dates].map(async ([dateKey, hot]) => {
        const cached = scoreboardCache.get(dateKey);
        const ttl = hot ? HOT_SCOREBOARD_TTL_MS : COLD_SCOREBOARD_TTL_MS;
        if (!fresh && cached && Math.abs(now - cached.at) < ttl) return;
        try {
            scoreboardCache.set(dateKey, { events: await fetchScoreboard(dateKey), at: now });
        } catch (err) {
            console.warn(`ESPN scoreboard ${dateKey} failed: ${err.message}`);
            errors.push(`ESPN scoreboard ${dateKey}: ${err.message}`);
            // Fall back to what we had, unless it is too old to lock a line or call a result on
            if (cached && Math.abs(now - cached.at) > STALE_SCOREBOARD_LIMIT_MS) scoreboardCache.delete(dateKey);
        }
    }));

    const events = [...dates.keys()].flatMap(dateKey => scoreboardCache.get(dateKey)?.events || []);
    return { events, errors };
}

// The ESPN event for a bracket slot. Events are recognized by the teams in them, so the mapping holds even
// if ESPN's ids change; a slot whose teams are all still "TBD" falls back to the event id on file.
function findEvent(game, events, espnId) {
    const pool = GAME_POOL[game.id];
    const candidates = events.filter(ev =>
        ev.round === game.round && ev.teams.every(t => t.key === null || pool.has(t.key)));
    return candidates.find(ev => ev.teams.some(t => t.key))
        || candidates.find(ev => ev.espnId === espnId)
        || null;
}

const sameTeams = (event, teams) =>
    event.teams.every(t => t.key && teams.includes(t.key)) && event.teams[0].key !== event.teams[1].key;

// ESPN odds -> the line we store, checked against the two teams actually playing:
// { favorite, spread, moneyline, chance, chanceFrom, provider, details }.
// favorite and spread are the point spread (null/0 for a pick'em, null/null when none is posted);
// moneyline and chance are keyed by team; chance is each team's win chance in percent.
function toLine(odds, teams) {
    if (!odds) return null;
    const favorite = odds.favoriteEspnId ? TEAM_BY_ESPN_ID[odds.favoriteEspnId] || null : null;
    if (odds.favoriteEspnId && !teams.includes(favorite)) return null;
    if (odds.spread > 0 && !favorite) return null;

    let moneyline = null;
    if (odds.moneylines) {
        const prices = Object.fromEntries(Object.entries(odds.moneylines)
            .map(([espnId, price]) => [TEAM_BY_ESPN_ID[espnId], price]));
        if (teams.every(team => Number.isFinite(prices[team]))) {
            moneyline = { [teams[0]]: prices[teams[0]], [teams[1]]: prices[teams[1]] };
        }
    }

    const line = { favorite: odds.spread > 0 ? favorite : null, spread: odds.spread ?? null, moneyline };
    const chances = lineChance(teams, line);
    if (!chances) return null;
    return { ...line, ...chances, provider: odds.provider || null, details: odds.details || null };
}

// A line typed into overrides.js -> the line we store, or null if it does not fit this game
function manualLine(input, teams) {
    const [a, b] = teams;
    if (!a || !b) return null;

    const spread = input.spread ?? null;
    if (spread !== null && !(Number.isFinite(spread) && spread >= 0)) return null;
    const favorite = spread > 0 ? input.favorite ?? null : null;
    if (spread > 0 && !teams.includes(favorite)) return null;

    const prices = input.moneyline;
    const moneyline = prices && Number.isFinite(prices[a]) && Number.isFinite(prices[b])
        ? { [a]: prices[a], [b]: prices[b] }
        : null;
    const line = { favorite, spread, moneyline };

    // Win chances given outright are used as they are; otherwise they are worked out like ESPN's
    let chances;
    if (input.chance) {
        const chance = givenChance(teams, input.chance);
        if (!chance) return null;
        chances = { chance, chanceFrom: 'manual' };
    } else {
        chances = lineChance(teams, line);
    }
    if (!chances) return null;
    return { ...line, ...chances, provider: 'Manual', details: null, source: 'manual' };
}

// The parts of a line that decide the scoring
const lineFacts = line => JSON.stringify([line.favorite, line.spread, line.moneyline, line.chance, line.chanceFrom]);

// The teams a stored line was posted for
const lineTeams = line => [line.favorite, ...Object.keys(line.chance || {})].filter(Boolean);

function resultOf(event) {
    if (!event.completed) return null;
    const [x, y] = event.teams;
    const winner = x.winner !== y.winner ? (x.winner ? x : y)
        : x.score > y.score ? x
        : y.score > x.score ? y
        : null;
    if (!winner) return null;
    return { winner: winner.key, scores: { [x.key]: x.score, [y.key]: y.score } };
}

async function closingOdds(espnId, now) {
    const missedAt = missingOddsSince.get(espnId);
    if (missedAt !== undefined && Math.abs(now - missedAt) < MISSING_ODDS_RETRY_MS) return null;
    try {
        const odds = await fetchClosingOdds(espnId);
        if (odds) return odds;
    } catch (err) {
        console.warn(`ESPN summary ${espnId} failed: ${err.message}`);
    }
    missingOddsSince.set(espnId, now);
    return null;
}

// Apply ESPN's data (and any manual overrides) to the stored games. Returns the updated games plus the
// pass-through details that are not stored. Games are handled in bracket order so a result recorded here
// immediately sets the matchup of the game it feeds.
async function reconcile(storedGames, events, now) {
    const games = structuredClone(storedGames);
    const live = {};
    const nowIso = iso(now);

    for (const game of GAMES) {
        const g = games[game.id];
        const override = OVERRIDES[game.id] || {};
        const teams = participants(game, games);
        const ready = Boolean(teams[0] && teams[1]);

        // If an earlier result was corrected, anything recorded for the old matchup no longer applies
        if (g.final && !teams.includes(g.final.winner)) g.final = null;
        if (g.line && lineTeams(g.line).some(team => !teams.includes(team))) g.line = null;

        const event = findEvent(game, events, g.espnId);
        // ESPN's event only counts once it lists exactly the two teams the bracket expects
        const matched = ready && event && sameTeams(event, teams) ? event : null;

        if (event && !g.final) {
            g.espnId = event.espnId;
            if (event.kickoff) g.kickoff = event.kickoff;
        }
        if (override.kickoff) g.kickoff = iso(override.kickoff);

        // Freeze the line once the lock time has passed
        if (!g.line && matched && now >= lineLockTime(g.kickoff)) {
            const pregame = matched.state === 'pre';
            // After kickoff the scoreboard no longer carries the pregame line, so use the closing line
            const odds = pregame ? matched.odds : await closingOdds(matched.espnId, now);
            const line = toLine(odds, teams);
            if (line) g.line = { ...line, source: pregame ? 'morning' : 'closing', lockedAt: nowIso };
        }
        if (override.line) {
            const manual = manualLine(override.line, teams);
            const applied = manual && g.line?.source === 'manual' && lineFacts(g.line) === lineFacts(manual);
            if (manual && !applied) g.line = { ...manual, lockedAt: nowIso };
        }

        // Record the result
        if (!g.final && matched) {
            const result = resultOf(matched);
            if (result) g.final = { ...result, at: nowIso };
        }
        if (override.winner && teams.includes(override.winner)) {
            const scores = override.scores || (g.final?.winner === override.winner ? g.final.scores : null);
            const applied = g.final?.manual && g.final.winner === override.winner
                && JSON.stringify(g.final.scores) === JSON.stringify(scores);
            if (!applied) g.final = { winner: override.winner, scores, at: nowIso, manual: true };
        }

        live[game.id] = {
            state: matched ? matched.state : 'pre',
            detail: matched ? matched.detail : null,
            scores: matched && matched.state !== 'pre'
                ? Object.fromEntries(matched.teams.map(t => [t.key, t.score]))
                : null,
            odds: matched && matched.state === 'pre' ? toLine(matched.odds, teams) : null,
            tv: event?.tv || null
        };
    }

    return { games, live };
}

// "tex -18.5, tex 88.7% to win", "pick'em, even chances", "no spread, tex 88.7% to win"
function describeLine(line) {
    const spread = line.spread === null ? 'no spread' : line.favorite ? `${line.favorite} -${line.spread}` : "pick'em";
    if (!line.chance) return spread;
    const [[a, chanceA], [b, chanceB]] = Object.entries(line.chance);
    const chance = chanceA === chanceB ? 'even chances'
        : chanceA > chanceB ? `${a} ${chanceA}% to win`
        : `${b} ${chanceB}% to win`;
    return `${spread}, ${chance}`;
}

function describeChanges(before, after) {
    const changes = [];
    for (const game of GAMES) {
        const a = before[game.id];
        const b = after[game.id];
        if (JSON.stringify(a.line) !== JSON.stringify(b.line) && b.line) {
            changes.push(`${game.id}: line locked at ${describeLine(b.line)} (${b.line.source})`);
        }
        if (JSON.stringify(a.final) !== JSON.stringify(b.final) && b.final) {
            changes.push(`${game.id}: ${b.final.winner} won`);
        }
        if (a.kickoff !== b.kickoff) changes.push(`${game.id}: kickoff moved to ${b.kickoff}`);
    }
    return changes;
}

// The games as the browser sees them: stored facts first, live ESPN details where nothing is stored yet
function buildView(state, live) {
    return GAMES.map(game => {
        const g = state.games[game.id];
        const lv = live[game.id] || {};
        const teams = participants(game, state.games);
        const line = g.line ? { ...g.line, locked: true }
            : lv.odds ? { ...lv.odds, locked: false }
            : null;
        const odds = gameOdds(teams, line, Boolean(g.final));

        return {
            id: game.id,
            round: game.round,
            title: game.title,
            venue: game.venue,
            city: game.city,
            tv: lv.tv || game.tv,
            kickoff: g.kickoff,
            lineLockAt: iso(lineLockTime(g.kickoff)),
            sides: game.sides,
            teams,
            line,
            // Each team's chance of winning (percent) and what a correct pick on it pays
            chance: odds ? odds.chance : null,
            values: odds ? odds.values : null,
            status: g.final ? 'final' : lv.state === 'in' || lv.state === 'post' ? 'live' : 'pre',
            detail: g.final ? 'Final' : lv.detail || null,
            scores: g.final ? g.final.scores : lv.scores || null,
            winner: g.final?.winner || null
        };
    });
}

// One round trip: read ESPN for the games whose matchups are known, apply it, save what changed.
async function syncOnce({ fresh }) {
    const now = runtime.now();
    let current = await loadState({ fresh });
    const { events, errors } = await loadEvents(current.state.games, now, fresh);

    for (let attempt = 1; ; attempt++) {
        const next = await reconcile(current.state.games, events, now);
        const result = state => ({ state, games: buildView(state, next.live), errors });

        if (JSON.stringify(next.games) === JSON.stringify(current.state.games)) {
            return { ...result(current.state), changes: [], advanced: false };
        }

        try {
            const state = { version: 1, updatedAt: iso(now), games: next.games };
            const etag = await writeJson(STATE_FILE, state, current.etag);
            const changes = describeChanges(current.state.games, next.games);
            const advanced = GAMES.some(game =>
                next.games[game.id].final?.winner !== current.state.games[game.id].final?.winner);
            // Without a new ETag the next request has to re-read before it can write again
            stateCache = { state, etag, at: etag ? now : -Infinity };
            if (changes.length) console.log(`Game state updated: ${changes.join('; ')}`);
            return { ...result(state), changes, advanced };
        } catch (err) {
            if (err instanceof ConflictError && attempt < MAX_WRITE_ATTEMPTS) {
                // Another request saved first: start again from what it wrote
                current = await loadState({ fresh: true });
                continue;
            }
            console.error('Could not save game state:', err);
            errors.push('Game state could not be saved');
            stateCache = null;
            // Show only what is actually stored; the update is retried on the next request
            return { ...result(current.state), changes: [], advanced: false };
        }
    }
}

// Bring the stored state up to date and return the current picture.
// fresh: skip the in-memory caches (the scheduled pull does this).
export async function sync({ fresh = false } = {}) {
    let result = await syncOnce({ fresh });

    // A result recorded just now can complete the matchup of the next game, which was not looked up
    // because its teams were unknown. Go around again so its line is picked up in this same pull.
    for (let pass = 1; pass < MAX_PASSES && result.advanced; pass++) {
        const next = await syncOnce({ fresh: false });
        result = {
            ...next,
            changes: [...result.changes, ...next.changes],
            errors: [...new Set([...result.errors, ...next.errors])]
        };
    }

    const { advanced, ...rest } = result;
    return rest;
}

// Brackets lock when the first game kicks off
export function picksLockTime(state) {
    return Math.min(...GAMES.map(game => new Date(state.games[game.id].kickoff).getTime()));
}
