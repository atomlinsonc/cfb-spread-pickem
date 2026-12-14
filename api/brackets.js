// POST /api/brackets — save a bracket: { name, picks, key }.
// Open until the first game kicks off; after that every bracket is final.

import { buildPayload, lockStatus } from './_lib/payload.js';
import { InputError, saveBracket } from './_lib/players.js';

export default async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');

    if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST');
        return res.status(405).json({ error: 'Method not allowed' });
    }

    try {
        let body;
        try {
            body = req.body;        // Vercel parses the JSON on access, and throws if it is malformed
            if (typeof body === 'string') body = JSON.parse(body);
        } catch {
            body = null;
        }
        if (!body || typeof body !== 'object') throw new InputError('Nothing to save.');

        const { locked } = await lockStatus();
        if (locked) throw new InputError('Brackets are locked. The playoff has started.', 403);

        const saved = await saveBracket(body);
        return res.status(200).json({ ok: true, ...saved, data: await buildPayload() });
    } catch (err) {
        if (err instanceof InputError) return res.status(err.status).json({ error: err.message });
        console.error('API error:', err);
        return res.status(500).json({ error: 'Server error. Please try again.' });
    }
}
