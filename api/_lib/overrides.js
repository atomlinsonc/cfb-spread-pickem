// Manual corrections. Normally empty: lines and results come from ESPN automatically.
// Edit, redeploy, and the change applies on the next page load. Team keys are the ones in config.js.
//
//   r1b: { line: { favorite: 'tex', spread: 20.5 } }           set or replace a game's locked line
//   r1b: { line: { favorite: null, spread: 0 } }               score a game as a pick'em (50 points either way)
//   r1b: { winner: 'tex', scores: { tex: 31, bois: 17 } }      set or replace a result
//   r1b: { kickoff: '2026-12-19T21:00:00Z' }                   move a kickoff (and with it the 9 AM ET line lock)
export const OVERRIDES = {
};

// Names to drop from the leaderboard (duplicates, test entries). Not case-sensitive.
export const REMOVED_PLAYERS = [
];
