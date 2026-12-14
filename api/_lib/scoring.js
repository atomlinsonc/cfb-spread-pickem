// Points: a correct pick is worth 50 minus the spread, from the point of view of the team you picked.
// Favorites pay less than 50, underdogs pay more, a pick'em pays 50 either way.

import { BASE_POINTS } from './config.js';

export function pickValue(line, team) {
    if (!line || line.favorite === null || line.spread === 0) return BASE_POINTS;
    return team === line.favorite
        ? Math.max(0, BASE_POINTS - line.spread)
        : BASE_POINTS + line.spread;
}

// What each side of a game pays, or null while there is no line to go on.
// A game that finishes without ever getting a line is scored as a pick'em.
export function gameValues(teams, line, decided) {
    if (!teams[0] || !teams[1]) return null;
    if (!line && !decided) return null;
    return {
        [teams[0]]: pickValue(line, teams[0]),
        [teams[1]]: pickValue(line, teams[1])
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
