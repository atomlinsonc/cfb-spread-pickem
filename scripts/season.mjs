// A made-up run of the 2026-27 playoff: odds that move, upsets, a missed morning pull, a pick'em, a game
// with a spread but no moneyline and a game that never gets a line. Used by the simulation (npm test) and to preview the site at any stage
// (npm run dev -- --stage=<id>).

// "2026-12-18 09:05" Eastern -> epoch ms (the playoff is always on EST, UTC-5)
export function eastern(text) {
    const [y, mo, d, h, mi] = text.match(/\d+/g).map(Number);
    return Date.UTC(y, mo - 1, d, h + 5, mi);
}

export const BRACKETS = [
    { name: 'Avery', key: 'key-avery-0000000000', picks: {
        r1a: 'byu', r1b: 'tex', r1c: 'tenn', r1d: 'mia',
        qf1: 'uga', qf2: 'tex', qf3: 'nd', qf4: 'utah',
        sf1: 'tex', sf2: 'nd', final: 'tex' } },
    { name: 'Blake', key: 'key-blake-00000000000', picks: {
        r1a: 'iu', r1b: 'bois', r1c: 'iowa', r1d: 'ttu',
        qf1: 'iu', qf2: 'wake', qf3: 'iowa', qf4: 'ttu',
        sf1: 'iu', sf2: 'ttu', final: 'iu' } },
    { name: 'Casey', key: 'key-casey-00000000000', picks: {
        r1a: 'iu', r1b: 'tex', r1c: 'iowa', r1d: 'mia',
        qf1: 'uga', qf2: 'tex', qf3: 'nd', qf4: 'mia',
        sf1: 'uga', sf2: 'mia', final: 'uga' } },
    { name: 'Dana', key: 'key-dana-000000000000', picks: {
        r1a: 'byu', r1b: 'tex', r1c: 'tenn', r1d: 'mia',
        qf1: 'uga', qf2: 'tex', qf3: 'nd', qf4: 'utah',
        sf1: 'tex', sf2: 'nd', final: 'tex' } }
];

// Each step: move the clock to `at`, apply `espn` changes, then load the site.
// pull: true means the scheduled pull runs at that moment; skipSync marks a moment nobody is looking.
export const TIMELINE = [
    { id: 'open', at: '2026-12-14 10:00', espn: e => {
        e.setLine('r1a', 'byu', 1.5, { byu: -125, iu: 105 });
        e.setLine('r1b', 'tex', 18.5, { tex: -1200, bois: 750 });
        e.setLine('r1c', 'tenn', 4, { tenn: -198, iowa: 164 });
        e.setLine('r1d', 'mia', 7, { mia: -265, ttu: 215 });
    } },
    { id: 'thu', at: '2026-12-17 12:00', espn: e => e.setLine('r1b', 'tex', 19.5, { tex: -1400, bois: 800 }) },
    { id: 'fri-early', at: '2026-12-18 08:30' },
    { id: 'fri-lock', at: '2026-12-18 09:05', pull: true },
    { id: 'fri-move', at: '2026-12-18 15:00', espn: e => e.setLine('r1a', 'byu', 3, { byu: -155, iu: 130 }) },
    { id: 'fri-last-call', at: '2026-12-18 19:59' },
    { id: 'fri-kick', at: '2026-12-18 20:01', espn: e => e.kickoff('r1a', { byu: 0, iu: 0 }, '15:00 - 1st') },
    { id: 'fri-live', at: '2026-12-18 21:30', espn: e => e.score('r1a', { byu: 14, iu: 10 }, 'Halftime') },
    { id: 'fri-final', at: '2026-12-18 23:20', espn: e => e.final('r1a', { byu: 24, iu: 27 }) },
    { id: 'sat-lock', at: '2026-12-19 09:05', pull: true, espn: e => {
        e.setLine('r1b', 'tex', 20.5, { tex: -1600, bois: 900 });
        e.setTeams('qf1', 'uga', 'iu');
        e.setLine('qf1', 'uga', 9);                // a spread but no moneyline yet
    } },
    { id: 'sat-r1c-live', at: '2026-12-19 13:30', espn: e => e.kickoff('r1c', { tenn: 10, iowa: 7 }, '4:12 - 2nd') },
    { id: 'sat-r1c-final', at: '2026-12-19 15:20', espn: e => e.final('r1c', { tenn: 17, iowa: 20 }) },
    { id: 'sat-r1b-live', at: '2026-12-19 17:00', espn: e => e.kickoff('r1b', { tex: 21, bois: 3 }, 'Halftime') },
    { id: 'sat-r1b-final', at: '2026-12-19 19:10', espn: e => e.final('r1b', { tex: 38, bois: 10 }) },
    { id: 'sat-night', at: '2026-12-19 23:10', espn: e => e.final('r1d', { mia: 31, ttu: 28 }) },

    // Nobody visits and the morning pull never fires: the Fiesta Bowl line has to come from the closing line
    { id: 'fiesta-posted', at: '2026-12-21 12:00', skipSync: true, espn: e => {
        e.setTeams('qf4', 'utah', 'mia');
        e.setLine('qf4', 'utah', 6.5, { utah: -245, mia: 200 });
    } },
    { id: 'fiesta-live', at: '2026-12-30 21:00', espn: e => e.kickoff('qf4', { utah: 10, mia: 13 }, '8:40 - 3rd') },
    { id: 'fiesta-final', at: '2026-12-30 23:10', espn: e => e.final('qf4', { utah: 20, mia: 23 }) },

    { id: 'ny-lock', at: '2027-01-01 09:05', pull: true, espn: e => {
        e.setTeams('qf3', 'nd', 'iowa');
        e.setLine('qf3', 'nd', 10, { nd: -380, iowa: 300 });
        e.setLine('qf1', null, 0, { uga: -110, iu: -110 });     // a pick'em
        e.setTeams('qf2', 'wake', 'tex');
        e.setLine('qf2', 'tex', 3, { wake: 125, tex: -150 });   // the lower seed is favored
    } },
    { id: 'ny-final', at: '2027-01-02 00:30', espn: e => {
        e.final('qf3', { nd: 30, iowa: 13 });
        e.final('qf1', { uga: 27, iu: 24 });
        e.final('qf2', { wake: 17, tex: 21 });
    } },

    { id: 'orange-lock', at: '2027-01-14 09:05', pull: true, espn: e => {
        e.setTeams('sf1', 'uga', 'tex');
        e.setLine('sf1', 'uga', 2.5, { uga: -135, tex: 114 });
        e.setTeams('sf2', 'nd', 'mia');            // no odds are ever posted for this one
    } },
    { id: 'orange-final', at: '2027-01-14 23:30', espn: e => e.final('sf1', { uga: 20, tex: 23 }) },
    { id: 'sugar-lock', at: '2027-01-15 09:05', pull: true },
    { id: 'sugar-live', at: '2027-01-15 21:00', espn: e => e.kickoff('sf2', { nd: 14, mia: 7 }, 'Halftime') },
    { id: 'sugar-final', at: '2027-01-15 23:30', espn: e => e.final('sf2', { nd: 28, mia: 14 }) },

    { id: 'title-lock', at: '2027-01-25 09:05', pull: true, espn: e => {
        e.setTeams('final', 'nd', 'tex');
        e.setLine('final', 'nd', 1, { tex: -102, nd: -118 });
    } },
    { id: 'title-live', at: '2027-01-25 21:00', espn: e => e.kickoff('final', { nd: 17, tex: 14 }, '2:10 - 3rd') },
    { id: 'champion', at: '2027-01-26 09:05', pull: true, espn: e => e.final('final', { nd: 30, tex: 31 }) }
];
