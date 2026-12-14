// Everything the page needs in one response: the bracket, lines, results and the leaderboard.

import { BASE_POINTS, LINE_LOCK_HOUR_ET, ROUNDS, SEASON_LABEL, TEAMS } from './config.js';
import { loadPlayers } from './players.js';
import { runtime } from './runtime.js';
import { scorePlayers } from './scoring.js';
import { picksLockTime, sync } from './sync.js';

// Brackets can change until the lock, so re-read them often; afterwards they are fixed
const PLAYERS_MAX_AGE_OPEN_MS = 10 * 1000;
const PLAYERS_MAX_AGE_LOCKED_MS = 5 * 60 * 1000;

const logoUrl = espnId => `https://a.espncdn.com/i/teamlogos/ncaa/500-dark/${espnId}.png`;

const TEAM_INFO = Object.fromEntries(Object.entries(TEAMS).map(([key, team]) => [key, {
    name: team.name,
    abbr: team.abbr,
    seed: team.seed,
    record: team.record,
    color: team.color,
    logo: logoUrl(team.espnId)
}]));

export async function buildPayload({ fresh = false } = {}) {
    const { state, games, errors } = await sync({ fresh });
    const now = runtime.now();
    const lockAt = picksLockTime(state);
    const locked = now >= lockAt;

    const brackets = await loadPlayers({
        maxAgeMs: fresh ? 0 : locked ? PLAYERS_MAX_AGE_LOCKED_MS : PLAYERS_MAX_AGE_OPEN_MS
    });

    return {
        season: SEASON_LABEL,
        basePoints: BASE_POINTS,
        lineLockHourEt: LINE_LOCK_HOUR_ET,
        now: new Date(now).toISOString(),
        picksLockAt: new Date(lockAt).toISOString(),
        locked,
        teams: TEAM_INFO,
        rounds: ROUNDS,
        games,
        // Picks stay hidden until brackets lock, so nobody can copy (or fade) anyone else
        players: locked
            ? scorePlayers(brackets, games)
            : brackets.map(player => ({ name: player.name, submittedAt: player.submittedAt })),
        champion: games.find(game => game.id === 'final')?.winner || null,
        stale: errors.length > 0
    };
}

// When brackets lock, and whether they already have
export async function lockStatus() {
    const { state } = await sync();
    const lockAt = picksLockTime(state);
    return { lockAt, locked: runtime.now() >= lockAt };
}
