// GET /api/data — the bracket, lines, results and leaderboard in one response.
// Loading it also brings the stored lines and results up to date (see _lib/sync.js).

import { buildPayload } from './_lib/payload.js';

export default async function handler(req, res) {
    if (req.method !== 'GET') {
        res.setHeader('Allow', 'GET');
        res.setHeader('Cache-Control', 'no-store');
        return res.status(405).json({ error: 'Method not allowed' });
    }

    try {
        const payload = await buildPayload();
        // Once brackets lock the response is the same for everyone and only changes with the games,
        // so let the CDN absorb refreshes during a game instead of reading storage on every request.
        res.setHeader('Cache-Control', payload.locked
            ? 'public, max-age=0, s-maxage=15, stale-while-revalidate=30'
            : 'no-store');
        return res.status(200).json(payload);
    } catch (err) {
        console.error('API error:', err);
        res.setHeader('Cache-Control', 'no-store');
        return res.status(500).json({ error: 'Server error. Please try again.' });
    }
}
