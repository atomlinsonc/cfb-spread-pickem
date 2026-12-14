// JSON documents in a private Vercel Blob store, with optimistic concurrency.
// Without a Blob token (local development, the simulation) documents are plain files under .data/.

import { get, put, BlobNotFoundError, BlobPreconditionFailedError } from '@vercel/blob';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { STORAGE_PREFIX } from './config.js';

// Thrown when the document changed between the read and the write; callers re-read and try again
export class ConflictError extends Error {
    constructor() {
        super('Stored data changed since it was read');
        this.name = 'ConflictError';
    }
}

// production, preview and development each keep their own copy of the data
const namespace = () => process.env.VERCEL_ENV || 'development';
const usingBlob = () => Boolean(process.env.BLOB_READ_WRITE_TOKEN);

// get() can hand back a weak ETag (W/"..."), but put's ifMatch compares against the strong form
const strongEtag = etag => (etag ? etag.replace(/^W\//, '') : null);

async function blobRead(pathname) {
    let result;
    try {
        // Bypass the CDN cache so writes show up immediately
        result = await get(pathname, { access: 'private', useCache: false });
    } catch (err) {
        if (err instanceof BlobNotFoundError) return { data: null, etag: null };
        throw err;
    }
    if (!result || !result.stream) return { data: null, etag: null };

    const text = await new Response(result.stream).text();
    return { data: text ? JSON.parse(text) : null, etag: strongEtag(result.blob.etag) };
}

async function blobWrite(pathname, data, etag) {
    try {
        const result = await put(pathname, JSON.stringify(data, null, 2), {
            access: 'private',
            contentType: 'application/json',
            addRandomSuffix: false,
            // A known ETag means "replace exactly that version"; no ETag means "create, and fail if it exists"
            ...(etag ? { ifMatch: etag } : { allowOverwrite: false })
        });
        return strongEtag(result.etag);
    } catch (err) {
        const lostRace = err instanceof BlobPreconditionFailedError
            || /precondition|conflict|already exists/i.test(err.message || '');
        if (lostRace) throw new ConflictError();
        throw err;
    }
}

const localDir = () => path.join(process.env.LOCAL_DATA_DIR || path.join(process.cwd(), '.data'), namespace());
const contentHash = text => createHash('sha1').update(text).digest('hex');

async function fileRead(file) {
    let text;
    try {
        text = await fs.readFile(file, 'utf8');
    } catch (err) {
        if (err.code === 'ENOENT') return { data: null, etag: null };
        throw err;
    }
    return { data: text ? JSON.parse(text) : null, etag: contentHash(text) };
}

// Blob checks ifMatch and writes in one step. Files can't, so writes to a file take turns,
// which makes the compare-then-write below just as indivisible within this process.
const fileQueues = new Map();

function fileWrite(file, data, etag) {
    const write = async () => {
        const current = await fileRead(file);
        if (current.etag !== etag) throw new ConflictError();

        const text = JSON.stringify(data, null, 2);
        await fs.mkdir(path.dirname(file), { recursive: true });
        const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
        await fs.writeFile(tmp, text);
        await fs.rename(tmp, file);
        return contentHash(text);
    };
    const turn = (fileQueues.get(file) || Promise.resolve()).then(write, write);
    fileQueues.set(file, turn.catch(() => {}));
    return turn;
}

function assertConfigured() {
    if (process.env.VERCEL && !usingBlob()) {
        throw new Error('No Blob store is connected to this project (BLOB_READ_WRITE_TOKEN is missing).');
    }
}

// Returns { data, etag }; data is null when the document does not exist yet
export async function readJson(name) {
    assertConfigured();
    return usingBlob()
        ? blobRead(`${STORAGE_PREFIX}/${namespace()}/${name}.json`)
        : fileRead(path.join(localDir(), `${name}.json`));
}

// Writes only if the document is still at `etag` (null = must not exist yet). Returns the new ETag.
export async function writeJson(name, data, etag) {
    assertConfigured();
    return usingBlob()
        ? blobWrite(`${STORAGE_PREFIX}/${namespace()}/${name}.json`, data, etag)
        : fileWrite(path.join(localDir(), `${name}.json`), data, etag);
}
