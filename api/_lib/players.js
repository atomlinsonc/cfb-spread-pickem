// Submitted brackets: validation and storage (brackets.json).

import { createHash } from 'node:crypto';
import { GAMES } from './config.js';
import { REMOVED_PLAYERS } from './overrides.js';
import { runtime } from './runtime.js';
import { ConflictError, readJson, writeJson } from './store.js';

const BRACKETS_FILE = 'brackets';
const MAX_NAME_LENGTH = 30;
const MAX_PLAYERS = 300;
const MAX_TOTAL_SAVES = 1500;      // keeps a runaway script from eating the storage quota
const MAX_WRITE_ATTEMPTS = 8;

// A problem with what the visitor sent; the message is shown to them as-is
export class InputError extends Error {
    constructor(message, status = 400) {
        super(message);
        this.name = 'InputError';
        this.status = status;
    }
}

let cache = null;   // { book, at }

export function resetPlayerCache() {
    cache = null;
}

const emptyBook = () => ({ version: 1, saves: 0, players: {} });

function toBook(data) {
    return { ...emptyBook(), ...(data || {}), players: { ...(data?.players || {}) } };
}

// Trimmed, single-spaced, 1-30 characters with at least one letter or digit; null if it can't be used
export function cleanName(raw) {
    if (typeof raw !== 'string') return null;
    const name = raw.normalize('NFKC').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!name || name.length > MAX_NAME_LENGTH || !/[\p{L}\p{N}]/u.test(name)) return null;
    return name;
}

// A complete, self-consistent bracket: every game picked, and every pick a team that the earlier picks
// actually put in that game. Returns a clean copy, or null.
export function validatePicks(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const picks = {};
    for (const game of GAMES) {
        const options = game.sides.map(side => side.team || picks[side.from]);
        const pick = raw[game.id];
        if (typeof pick !== 'string' || !options.includes(pick)) return null;
        picks[game.id] = pick;
    }
    return picks;
}

const hashKey = key => createHash('sha256').update(key).digest('hex').slice(0, 32);
const nameId = name => name.toLowerCase();
const removedIds = () => new Set(REMOVED_PLAYERS.map(name => nameId(String(name).trim())));

// All brackets, oldest first
export async function loadPlayers({ maxAgeMs = 0 } = {}) {
    const now = runtime.now();
    if (!cache || Math.abs(now - cache.at) >= maxAgeMs) {
        const { data } = await readJson(BRACKETS_FILE);
        cache = { book: toBook(data), at: now };
    }
    const removed = removedIds();
    return Object.entries(cache.book.players)
        .filter(([id]) => !removed.has(id))
        .map(([, player]) => ({ name: player.name, picks: player.picks, submittedAt: player.submittedAt }))
        .sort((a, b) => (a.submittedAt || '').localeCompare(b.submittedAt || ''));
}

// Save a bracket under a name. The first save claims the name with the browser's edit key; later saves
// under that name must present the same key, so nobody can replace someone else's bracket.
export async function saveBracket({ name: rawName, picks: rawPicks, key }) {
    const name = cleanName(rawName);
    if (!name) throw new InputError(`Enter a name (up to ${MAX_NAME_LENGTH} characters).`);

    const picks = validatePicks(rawPicks);
    if (!picks) throw new InputError('Your bracket is incomplete. Pick a winner for all 11 games.');

    if (typeof key !== 'string' || key.length < 16 || key.length > 100) {
        throw new InputError('Something went wrong. Please refresh the page and try again.');
    }
    const keyHash = hashKey(key);
    const id = nameId(name);

    for (let attempt = 1; ; attempt++) {
        const { data, etag } = await readJson(BRACKETS_FILE);
        const book = toBook(data);
        const existing = book.players[id];

        if (existing && existing.keyHash !== keyHash) {
            throw new InputError(
                `"${existing.name}" is already taken. If that's your bracket, edit it on the device you used `
                + 'to submit it. Otherwise add a last initial.', 409);
        }
        if (!existing && Object.keys(book.players).length >= MAX_PLAYERS) {
            throw new InputError('This pool is full.', 403);
        }
        if (book.saves >= MAX_TOTAL_SAVES) {
            throw new InputError('This pool is not accepting any more changes.', 403);
        }

        const nowIso = new Date(runtime.now()).toISOString();
        book.players[id] = {
            name,
            picks,
            keyHash,
            submittedAt: existing?.submittedAt || nowIso,
            updatedAt: nowIso
        };
        book.saves += 1;

        try {
            await writeJson(BRACKETS_FILE, book, etag);
            cache = { book, at: runtime.now() };
            return { name, updated: Boolean(existing), total: Object.keys(book.players).length };
        } catch (err) {
            if (!(err instanceof ConflictError) || attempt >= MAX_WRITE_ATTEMPTS) throw err;
            // Someone else saved first: wait a random beat, re-read, and try again
            await new Promise(resolve => setTimeout(resolve, 100 * attempt + Math.random() * 300));
        }
    }
}
