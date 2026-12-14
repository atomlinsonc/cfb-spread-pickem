// The 2026-27 College Football Playoff: field, bracket, schedule and scoring settings.
// Everything season-specific lives in this file.

export const SEASON_LABEL = '2026-27';

// What a correct pick pays in a 50/50 game. Every other pick is scaled by the team's chance of winning:
// points = BASE_POINTS / 2 / chance, so an 88.7% favorite pays 28 and its 11.3% underdog pays 221.
// Every round is scored the same way. The details are in scoring.js.
export const BASE_POINTS = 50;

// Each game's odds are frozen at this hour (Eastern) on the day it is played.
// vercel.json schedules the pull for the matching UTC hour.
export const LINE_LOCK_HOUR_ET = 9;

// The playoff runs December to January, so Eastern time is always EST (UTC-5).
const EASTERN_UTC_OFFSET_HOURS = 5;

// Namespace for stored data, so next season starts from a clean slate.
export const STORAGE_PREFIX = 'cfb-bracket-2026';

export const TEAMS = {
    uga:  { name: 'Georgia',     abbr: 'UGA',  seed: 1,  espnId: '61',   record: '12-1', color: '#ba0c2f' },
    utah: { name: 'Utah',        abbr: 'UTAH', seed: 2,  espnId: '254',  record: '13-0', color: '#be0000' },
    nd:   { name: 'Notre Dame',  abbr: 'ND',   seed: 3,  espnId: '87',   record: '11-1', color: '#c99700' },
    wake: { name: 'Wake Forest', abbr: 'WAKE', seed: 4,  espnId: '154',  record: '12-1', color: '#9e7e38' },
    tex:  { name: 'Texas',       abbr: 'TEX',  seed: 5,  espnId: '251',  record: '10-3', color: '#bf5700' },
    tenn: { name: 'Tennessee',   abbr: 'TENN', seed: 6,  espnId: '2633', record: '10-2', color: '#ff8200' },
    mia:  { name: 'Miami',       abbr: 'MIA',  seed: 7,  espnId: '2390', record: '11-2', color: '#f47321' },
    byu:  { name: 'BYU',         abbr: 'BYU',  seed: 8,  espnId: '252',  record: '10-2', color: '#0062b8' },
    iu:   { name: 'Indiana',     abbr: 'IU',   seed: 9,  espnId: '84',   record: '11-2', color: '#990000' },
    ttu:  { name: 'Texas Tech',  abbr: 'TTU',  seed: 10, espnId: '2641', record: '11-2', color: '#cc0000' },
    iowa: { name: 'Iowa',        abbr: 'IOWA', seed: 11, espnId: '2294', record: '10-2', color: '#ffcd00' },
    bois: { name: 'Boise State', abbr: 'BOIS', seed: 12, espnId: '68',   record: '11-2', color: '#0033a0' }
};

export const ROUNDS = [
    { id: 'r1',    name: 'First Round',   dates: 'Dec 18-19' },
    { id: 'qf',    name: 'Quarterfinals', dates: 'Dec 30 - Jan 1' },
    { id: 'sf',    name: 'Semifinals',    dates: 'Jan 14-15' },
    { id: 'final', name: 'Championship',  dates: 'Jan 25' }
];

// Bracket order, top to bottom. Each side is either a seeded team or the winner of an earlier game.
// Later games must come after the games that feed them.
// espnId and kickoff are starting values; the sync keeps them current from ESPN.
export const GAMES = [
    { id: 'r1a', round: 'r1', title: 'First Round', espnId: '401874295', kickoff: '2026-12-19T01:00:00Z',
      venue: 'LaVell Edwards Stadium', city: 'Provo, UT', tv: 'ESPN',
      sides: [{ team: 'byu' }, { team: 'iu' }] },
    { id: 'r1b', round: 'r1', title: 'First Round', espnId: '401874297', kickoff: '2026-12-19T20:30:00Z',
      venue: 'DKR-Texas Memorial Stadium', city: 'Austin, TX', tv: 'TNT',
      sides: [{ team: 'tex' }, { team: 'bois' }] },
    { id: 'r1c', round: 'r1', title: 'First Round', espnId: '401874296', kickoff: '2026-12-19T17:00:00Z',
      venue: 'Neyland Stadium', city: 'Knoxville, TN', tv: 'ABC/ESPN',
      sides: [{ team: 'tenn' }, { team: 'iowa' }] },
    { id: 'r1d', round: 'r1', title: 'First Round', espnId: '401874298', kickoff: '2026-12-20T00:30:00Z',
      venue: 'Hard Rock Stadium', city: 'Miami Gardens, FL', tv: 'TNT',
      sides: [{ team: 'mia' }, { team: 'ttu' }] },

    { id: 'qf1', round: 'qf', title: 'Peach Bowl', espnId: '401874342', kickoff: '2027-01-01T21:00:00Z',
      venue: 'Mercedes-Benz Stadium', city: 'Atlanta, GA', tv: 'ABC/ESPN',
      sides: [{ team: 'uga' }, { from: 'r1a' }] },
    { id: 'qf2', round: 'qf', title: 'Rose Bowl', espnId: '401874321', kickoff: '2027-01-02T01:00:00Z',
      venue: 'Rose Bowl', city: 'Pasadena, CA', tv: 'ESPN',
      sides: [{ team: 'wake' }, { from: 'r1b' }] },
    { id: 'qf3', round: 'qf', title: 'Cotton Bowl', espnId: '401874320', kickoff: '2027-01-01T17:00:00Z',
      venue: 'AT&T Stadium', city: 'Arlington, TX', tv: 'TNT',
      sides: [{ team: 'nd' }, { from: 'r1c' }] },
    { id: 'qf4', round: 'qf', title: 'Fiesta Bowl', espnId: '401874299', kickoff: '2026-12-31T00:30:00Z',
      venue: 'State Farm Stadium', city: 'Glendale, AZ', tv: 'TNT',
      sides: [{ team: 'utah' }, { from: 'r1d' }] },

    { id: 'sf1', round: 'sf', title: 'Orange Bowl', espnId: '401874300', kickoff: '2027-01-15T00:30:00Z',
      venue: 'Hard Rock Stadium', city: 'Miami Gardens, FL', tv: 'TNT',
      sides: [{ from: 'qf1' }, { from: 'qf2' }] },
    { id: 'sf2', round: 'sf', title: 'Sugar Bowl', espnId: '401874301', kickoff: '2027-01-16T00:30:00Z',
      venue: 'Caesars Superdome', city: 'New Orleans, LA', tv: 'ABC/ESPN',
      sides: [{ from: 'qf3' }, { from: 'qf4' }] },

    { id: 'final', round: 'final', title: 'National Championship', espnId: '401874322', kickoff: '2027-01-26T00:30:00Z',
      venue: 'Allegiant Stadium', city: 'Las Vegas, NV', tv: 'ABC/ESPN',
      sides: [{ from: 'sf1' }, { from: 'sf2' }] }
];

export const GAME_BY_ID = Object.fromEntries(GAMES.map(g => [g.id, g]));
export const TEAM_BY_ESPN_ID = Object.fromEntries(Object.entries(TEAMS).map(([key, t]) => [t.espnId, key]));

// Every team that could end up playing in a game (its seeded teams plus anyone who can advance into it)
export const GAME_POOL = {};
for (const game of GAMES) {
    GAME_POOL[game.id] = new Set(game.sides.flatMap(s => (s.team ? [s.team] : [...GAME_POOL[s.from]])));
}

const toMs = t => (typeof t === 'number' ? t : new Date(t).getTime());

// Shift a UTC instant so its UTC fields read as Eastern wall-clock time
const asEastern = t => new Date(toMs(t) - EASTERN_UTC_OFFSET_HOURS * 3600e3);

// The Eastern calendar date of a kickoff as YYYYMMDD, which is how ESPN buckets its scoreboard
export function easternDateKey(kickoff) {
    const et = asEastern(kickoff);
    const pad = n => String(n).padStart(2, '0');
    return `${et.getUTCFullYear()}${pad(et.getUTCMonth() + 1)}${pad(et.getUTCDate())}`;
}

// When a game's line is frozen: LINE_LOCK_HOUR_ET on the Eastern day of the game, never later than kickoff
export function lineLockTime(kickoff) {
    const kickoffMs = toMs(kickoff);
    const et = asEastern(kickoffMs);
    const lock = Date.UTC(et.getUTCFullYear(), et.getUTCMonth(), et.getUTCDate(),
        LINE_LOCK_HOUR_ET + EASTERN_UTC_OFFSET_HOURS);
    return Math.min(lock, kickoffMs);
}
