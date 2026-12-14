// Points: a correct pick pays by how likely the team was to win. A 50/50 game pays 50 either way; a
// favorite pays less and an underdog pays more, in proportion: points = 25 / chance, rounded to a whole
// point. There is no cap and every round is scored the same way.
//
// The chance comes from the game's moneylines with the bookmaker's margin taken out. When no usable
// moneyline is posted it is estimated from the spread instead.

import { BASE_POINTS } from './config.js';

// Final margins land around the spread with a standard deviation of about 15 points
const SPREAD_SIGMA = 15;
// From this spread up, a moneyline that favors the other team can only be bad data
const CLEAR_SPREAD = 3;
// The two implied chances add up to a little over 1 (the bookmaker's margin). Anything else is bad data.
const MIN_BOOK_TOTAL = 0.98;
const MAX_BOOK_TOTAL = 1.3;

// American odds are never between -100 and +100
const isPrice = n => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) >= 100;

// American odds -> the chance they imply, bookmaker's margin included
const implied = price => (price < 0 ? -price / (100 - price) : 100 / (price + 100));

// Standard normal cumulative distribution (Abramowitz & Stegun 7.1.26, good to about 1e-7)
function normalCdf(x) {
    const t = 1 / (1 + 0.3275911 * Math.abs(x) / Math.SQRT2);
    const poly = ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t;
    const erf = 1 - poly * Math.exp(-x * x / 2);
    return x >= 0 ? (1 + erf) / 2 : (1 - erf) / 2;
}

// Two chances (the first team's, 0 to 1) -> percent with one decimal each, adding up to exactly 100
function asPercents([a, b], first) {
    const tenths = Math.min(999, Math.max(1, Math.round(first * 1000)));
    return { [a]: tenths / 10, [b]: (1000 - tenths) / 10 };
}

const validPercent = n => typeof n === 'number' && n > 0 && n < 100;

// Win chances typed in by hand (percent, adding up to 100), or null if they are not usable
export function givenChance(teams, given) {
    const [a, b] = teams;
    if (!given || !validPercent(given[a]) || !validPercent(given[b])) return null;
    if (Math.abs(given[a] + given[b] - 100) > 0.11) return null;
    return asPercents(teams, given[a] / 100);
}

// Each team's chance of winning in percent, and where it came from ('moneyline' or 'spread').
// teams: the two team keys. favorite/spread/moneyline: the posted line, moneyline keyed by team.
// Returns null when there is nothing to go on.
export function lineChance(teams, { favorite = null, spread = null, moneyline = null }) {
    const [a, b] = teams;
    const hasSpread = typeof spread === 'number' && Number.isFinite(spread) && spread >= 0;

    if (moneyline && isPrice(moneyline[a]) && isPrice(moneyline[b])) {
        const pa = implied(moneyline[a]);
        const pb = implied(moneyline[b]);
        const total = pa + pb;
        const first = pa / total;       // the bookmaker's margin comes out of both sides in proportion
        const favoriteChance = favorite === a ? first : favorite === b ? 1 - first : null;
        const contradictsSpread = hasSpread && spread >= CLEAR_SPREAD && favoriteChance !== null && favoriteChance < 0.5;
        if (total >= MIN_BOOK_TOTAL && total <= MAX_BOOK_TOTAL && !contradictsSpread) {
            return { chance: asPercents(teams, first), chanceFrom: 'moneyline' };
        }
    }

    if (hasSpread) {
        const favoriteChance = spread > 0 && (favorite === a || favorite === b) ? normalCdf(spread / SPREAD_SIGMA) : 0.5;
        return { chance: asPercents(teams, favorite === b ? 1 - favoriteChance : favoriteChance), chanceFrom: 'spread' };
    }
    return null;
}

// What a correct pick pays for a team with this chance (percent) of winning
export function pointsFor(percent) {
    if (!validPercent(percent)) return BASE_POINTS;
    // Whole tenths of a percent keep the arithmetic exact: 25000 / 400 is 62.5, never 62.4999
    return Math.round(BASE_POINTS * 500 / Math.round(percent * 10));
}

// Each side's chance for a game. A posted line carries its own; one stored before chances were kept is
// worked out from what it has; a game that never got a line is a coin flip.
function gameChance(teams, line) {
    const [a, b] = teams;
    const stored = line?.chance;
    if (stored && validPercent(stored[a]) && validPercent(stored[b])) return { [a]: stored[a], [b]: stored[b] };
    return (line && lineChance(teams, line)?.chance) || { [a]: 50, [b]: 50 };
}

// Each side's chance and what it pays, or null while there is nothing to go on.
// A game that finishes without ever getting a line is scored as a coin flip.
export function gameOdds(teams, line, decided) {
    if (!teams[0] || !teams[1]) return null;
    if (!line && !decided) return null;
    const chance = gameChance(teams, line);
    return {
        chance,
        values: { [teams[0]]: pointsFor(chance[teams[0]]), [teams[1]]: pointsFor(chance[teams[1]]) }
    };
}

// Score every bracket against the games played so far and rank them.
// `games` is the list sent to the browser (teams, values, winner per game).
export function scorePlayers(players, games) {
    const eliminated = new Set();
    for (const game of games) {
        if (!game.winner) continue;
        for (const team of game.teams) {
            if (team && team !== game.winner) eliminated.add(team);
        }
    }
    const champion = games.find(g => g.id === 'final')?.winner || null;

    const scored = players.map(player => {
        const results = {};
        let points = 0;
        let correct = 0;
        let alive = 0;

        for (const game of games) {
            const pick = player.picks[game.id];
            if (game.winner) {
                if (pick === game.winner) {
                    const earned = game.values?.[pick] ?? BASE_POINTS;
                    results[game.id] = { status: 'won', points: earned };
                    points += earned;
                    correct += 1;
                } else {
                    results[game.id] = { status: 'lost', points: 0 };
                }
            } else if (eliminated.has(pick)) {
                // The team they picked to win this game is already out
                results[game.id] = { status: 'dead', points: 0 };
            } else {
                results[game.id] = { status: 'pending', points: 0 };
                alive += 1;
            }
        }

        return {
            name: player.name,
            submittedAt: player.submittedAt,
            picks: player.picks,
            results,
            points,
            correct,
            alive,
            champion: player.picks.final,
            championAlive: !eliminated.has(player.picks.final),
            championWon: champion !== null && player.picks.final === champion
        };
    });

    scored.sort((a, b) => b.points - a.points || b.correct - a.correct
        || a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));

    // Equal points share a rank: 1, 2, 2, 4
    scored.forEach((player, i) => {
        player.rank = i > 0 && scored[i - 1].points === player.points ? scored[i - 1].rank : i + 1;
    });
    return scored;
}
