// ESPN's public scoreboard: the source for matchups, kickoff times, betting odds and final scores.

import { GAMES, TEAM_BY_ESPN_ID } from './config.js';
import { runtime } from './runtime.js';

const BASE = 'https://site.api.espn.com/apis/site/v2/sports/football/college-football';
const TIMEOUT_MS = 7000;
const FBS_GROUP = 80;
const MAX_BELIEVABLE_SPREAD = 70;
const MAX_BELIEVABLE_MONEYLINE = 100000;

const ROUND_BY_EVENT_ID = Object.fromEntries(GAMES.map(g => [g.espnId, g.round]));

async function getJson(url) {
    const resp = await runtime.fetch(url, {
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(TIMEOUT_MS)
    });
    if (!resp.ok) throw new Error(`ESPN returned ${resp.status}`);
    return resp.json();
}

function roundFromHeadline(headline) {
    const h = headline.toLowerCase();
    if (!h.includes('college football playoff')) return null;
    if (h.includes('first round')) return 'r1';
    if (h.includes('quarterfinal')) return 'qf';
    if (h.includes('semifinal')) return 'sf';
    if (h.includes('championship')) return 'final';
    return null;
}

// "-18.5" / "+18.5" / "EVEN" -> number, or null when it is not a line
function parseLineValue(value) {
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    if (typeof value !== 'string') return null;
    const text = value.trim();
    if (!text) return null;
    if (/^(even|ev|pk|pick|pick'?em)$/i.test(text)) return 0;
    const n = Number(text.replace(/^\+/, ''));
    return Number.isFinite(n) ? n : null;
}

// "-1200" / "+750" / "EVEN" / 750 -> American odds as a number, or null when it is not a price
function parseMoneyline(value) {
    let price = null;
    if (typeof value === 'number') price = value;
    else if (typeof value === 'string') {
        const text = value.trim();
        if (/^(even|ev)$/i.test(text)) price = 100;
        else if (/^[+-]?\d+(\.\d+)?$/.test(text)) price = Number(text);
    }
    if (price === null || !Number.isFinite(price)) return null;
    // American odds are never between -100 and +100
    const size = Math.abs(price);
    return size >= 100 && size <= MAX_BELIEVABLE_MONEYLINE ? price : null;
}

// Reduce ESPN's odds list to { favoriteEspnId, spread, moneylines, provider, details }.
// spread is always positive; favoriteEspnId is null for a pick'em. moneylines holds both teams' prices
// keyed by ESPN team id, or is null unless both are posted. An entry with moneylines but no spread
// still counts: spread is then null.
export function parseOdds(list, fallbackHomeId, fallbackAwayId) {
    for (const odds of Array.isArray(list) ? list : []) {
        if (!odds) continue;
        const homeId = String(odds.homeTeamOdds?.team?.id ?? odds.homeTeamOdds?.teamId ?? fallbackHomeId ?? '');
        const awayId = String(odds.awayTeamOdds?.team?.id ?? odds.awayTeamOdds?.teamId ?? fallbackAwayId ?? '');
        if (!homeId || !awayId) continue;

        // The home team's line: negative when the home team is favored
        let homeLine = parseLineValue(odds.pointSpread?.home?.close?.line);
        if (homeLine === null) {
            const awayLine = parseLineValue(odds.pointSpread?.away?.close?.line);
            if (awayLine !== null) homeLine = -awayLine;
        }
        if (homeLine === null && typeof odds.spread === 'number' && Number.isFinite(odds.spread)) {
            const size = Math.abs(odds.spread);
            if (size === 0) homeLine = 0;
            else if (odds.homeTeamOdds?.favorite === true) homeLine = -size;
            else if (odds.awayTeamOdds?.favorite === true) homeLine = size;
        }
        if (homeLine !== null && Math.abs(homeLine) > MAX_BELIEVABLE_SPREAD) continue;

        // The scoreboard lists prices as text; the game summary also has them as numbers
        const price = side => parseMoneyline(odds.moneyline?.[side]?.close?.odds)
            ?? parseMoneyline(odds[`${side}TeamOdds`]?.moneyLine);
        const homePrice = price('home');
        const awayPrice = price('away');
        const moneylines = homePrice !== null && awayPrice !== null && homeId !== awayId
            ? { [homeId]: homePrice, [awayId]: awayPrice }
            : null;
        if (homeLine === null && !moneylines) continue;

        return {
            favoriteEspnId: homeLine === null || homeLine === 0 ? null : homeLine < 0 ? homeId : awayId,
            spread: homeLine === null ? null : Math.abs(homeLine),
            moneylines,
            provider: odds.provider?.name || null,
            details: odds.details || null
        };
    }
    return null;
}

// One scoreboard event -> the handful of fields the bracket needs. Returns null for anything that is not
// a playoff game between teams in the field.
export function normalizeEvent(event) {
    const comp = event?.competitions?.[0];
    if (!comp) return null;

    const espnId = String(event.id);
    const headline = (comp.notes || []).map(n => n?.headline || '').join(' ');
    const round = roundFromHeadline(headline) || ROUND_BY_EVENT_ID[espnId] || null;
    if (!round) return null;

    const teams = (comp.competitors || []).map(c => {
        const id = String(c.team?.id ?? c.id ?? '');
        const placeholder = !id || Number(id) < 0;         // ESPN lists undecided slots as team -1 / -2
        const score = Number(c.score);
        return {
            espnId: placeholder ? null : id,
            key: placeholder ? null : TEAM_BY_ESPN_ID[id] || null,
            outsideField: !placeholder && !TEAM_BY_ESPN_ID[id],
            home: c.homeAway === 'home',
            score: Number.isFinite(score) ? score : null,
            winner: c.winner === true
        };
    });
    if (teams.length !== 2 || teams.some(t => t.outsideField)) return null;

    const home = teams.find(t => t.home) || teams[0];
    const away = teams.find(t => t !== home);
    const type = event.status?.type || comp.status?.type || {};
    const state = ['pre', 'in', 'post'].includes(type.state) ? type.state : 'pre';
    const kickoffMs = new Date(event.date || comp.date).getTime();

    return {
        espnId,
        round,
        kickoff: comp.timeValid === false || !Number.isFinite(kickoffMs) ? null : new Date(kickoffMs).toISOString(),
        state,
        // Only a real final counts: postponed and canceled games also sit in the "post" state
        completed: state === 'post' && type.completed === true && /final/i.test(`${type.name || ''} ${type.description || ''}`),
        detail: type.shortDetail || type.detail || type.description || null,
        teams: teams.map(({ key, score, winner }) => ({ key, score, winner })),
        odds: parseOdds(comp.odds, home.espnId, away.espnId),
        tv: (comp.broadcasts || []).flatMap(b => b?.names || []).join('/') || null
    };
}

// Playoff games on one Eastern calendar date (YYYYMMDD)
export async function fetchScoreboard(dateKey) {
    const json = await getJson(`${BASE}/scoreboard?dates=${dateKey}&groups=${FBS_GROUP}`);
    return (json.events || []).map(normalizeEvent).filter(Boolean);
}

// The pregame closing odds for one game. The scoreboard drops odds once a game kicks off;
// the game summary keeps them, which covers a morning pull that never ran.
export async function fetchClosingOdds(espnId) {
    const json = await getJson(`${BASE}/summary?event=${espnId}`);
    const competitors = json.header?.competitions?.[0]?.competitors || [];
    const idOf = side => competitors.find(c => c.homeAway === side)?.id;
    return parseOdds(json.pickcenter, idOf('home'), idOf('away'));
}
