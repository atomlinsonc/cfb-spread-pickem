// Manual corrections. Normally empty: odds and results come from ESPN automatically.
// Edit, redeploy, and the change applies on the next page load. Team keys are the ones in config.js.
//
// Set or replace a game's locked line. Points come from the win chances, which are worked out from the
// moneylines (or from the spread when no moneylines are given), or can be given outright in percent:
//   r1b: { line: { favorite: 'tex', spread: 20.5, moneyline: { tex: -1600, bois: 900 } } }
//   r1b: { line: { favorite: 'tex', spread: 20.5, chance: { tex: 90, bois: 10 } } }
//   r1b: { line: { favorite: 'tex', spread: 20.5 } }
//   r1b: { line: { favorite: null, spread: 0 } }               a coin flip: 50 points either way
//
//   r1b: { winner: 'tex', scores: { tex: 31, bois: 17 } }      set or replace a result
//   r1b: { kickoff: '2026-12-19T21:00:00Z' }                   move a kickoff (and with it the 9 AM ET odds lock)
export const OVERRIDES = {
};

// Names to drop from the leaderboard (duplicates, test entries). Not case-sensitive.
export const REMOVED_PLAYERS = [
];
