// npm run dev — the site on http://localhost:4173 with the API running locally. Never touches the live data.
//
//   npm run dev                         real ESPN data and the real clock; brackets go in .data/
//   npm run dev -- --stage=sat-night    a made-up season frozen at that moment (ids are in scripts/season.mjs)
//   npm run dev -- --port=5000

import http from 'node:http';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const args = Object.fromEntries(process.argv.slice(2).map(arg => {
    const [name, value = 'true'] = arg.replace(/^--/, '').split('=');
    return [name, value];
}));
const port = Number(args.port || process.env.PORT || 4173);
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

// Local runs always use files, even if a Blob token happens to be in the environment
delete process.env.BLOB_READ_WRITE_TOKEN;
delete process.env.VERCEL;
delete process.env.VERCEL_ENV;
if (args.stage) process.env.LOCAL_DATA_DIR = await fs.mkdtemp(path.join(os.tmpdir(), 'cfb-dev-'));
else process.env.LOCAL_DATA_DIR ||= path.join(root, '.data');

if (args.stage) await playSeason(args.stage);

const handlers = {
    '/api/data': (await import('../api/data.js')).default,
    '/api/brackets': (await import('../api/brackets.js')).default,
    '/api/pull': (await import('../api/pull.js')).default
};

async function playSeason(stage) {
    const { runtime } = await import('../api/_lib/runtime.js');
    const { GAMES } = await import('../api/_lib/config.js');
    const { saveBracket } = await import('../api/_lib/players.js');
    const { sync } = await import('../api/_lib/sync.js');
    const { createMockEspn } = await import('./mock-espn.mjs');
    const { BRACKETS, TIMELINE, eastern } = await import('./season.mjs');

    const last = TIMELINE.findIndex(step => step.id === stage);
    if (last < 0) {
        console.error(`Unknown stage "${stage}". Stages: ${TIMELINE.map(s => s.id).join(', ')}`);
        process.exit(1);
    }

    // A few extra brackets with repeatable "random" picks, so the leaderboard looks like a real pool
    let seed = 20261218;
    const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    const extras = ['Jordan', 'Riley', 'Sam', 'Taylor', 'Morgan'].map(name => {
        const picks = {};
        for (const game of GAMES) {
            const options = game.sides.map(side => side.team || picks[side.from]);
            picks[game.id] = options[random() < 0.6 ? 0 : 1];
        }
        return { name, key: `key-${name.toLowerCase()}-0000000000000`, picks };
    });

    const espn = createMockEspn();
    let clock = 0;
    runtime.now = () => clock;
    runtime.fetch = url => espn.fetch(url);

    for (const step of TIMELINE.slice(0, last + 1)) {
        clock = eastern(step.at);
        step.espn?.(espn);
        if (step.id === 'open') {
            for (const bracket of [...BRACKETS, ...extras]) await saveBracket(bracket);
        }
        if (!step.skipSync) await sync({ fresh: true });
    }
    console.log(`Made-up season, frozen at "${stage}" (${TIMELINE[last].at} ET)`);
}

async function readBody(req) {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const text = Buffer.concat(chunks).toString('utf8');
    if (!text) return undefined;
    try { return JSON.parse(text); } catch { return text; }
}

const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host}`);

    try {
        const handler = handlers[url.pathname];
        if (handler) {
            // The same request/response helpers Vercel gives a function
            req.body = await readBody(req);
            res.status = code => { res.statusCode = code; return res; };
            res.json = value => {
                res.setHeader('Content-Type', 'application/json; charset=utf-8');
                res.end(JSON.stringify(value));
                return res;
            };
            await handler(req, res);
            return;
        }

        if (url.pathname === '/' || url.pathname === '/index.html') {
            res.setHeader('Content-Type', 'text/html; charset=utf-8');
            res.setHeader('Cache-Control', 'no-store');
            res.end(await fs.readFile(path.join(root, 'index.html')));
            return;
        }

        res.statusCode = 404;
        res.end('Not found');
    } catch (err) {
        console.error(err);
        res.statusCode = 500;
        res.end('Server error');
    }
});

server.listen(port, () => console.log(`CFB Spread Pick'em running at http://localhost:${port}`));
