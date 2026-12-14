// GET /api/pull — the scheduled pull (see "crons" in vercel.json).
// Runs at 9 AM Eastern on game days and the morning after the championship: freezes the odds for any game
// being played that day and records results. Safe to open by hand at any time; it never changes odds
// that are already locked or a result that is already recorded.

import { runtime } from './_lib/runtime.js';
import { sync } from './_lib/sync.js';

export default async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');

    try {
        const { games, changes, errors } = await sync({ fresh: true });
        return res.status(200).json({
            ok: errors.length === 0,
            at: new Date(runtime.now()).toISOString(),
            changes,
            warnings: errors,
            games: games.map(game => ({
                id: game.id,
                title: game.title,
                teams: game.teams,
                kickoff: game.kickoff,
                lineLockAt: game.lineLockAt,
                line: game.line,
                chance: game.chance,
                values: game.values,
                status: game.status,
                winner: game.winner
            }))
        });
    } catch (err) {
        console.error('Pull failed:', err);
        return res.status(500).json({ ok: false, error: 'Pull failed. It will be retried on the next page load.' });
    }
}
