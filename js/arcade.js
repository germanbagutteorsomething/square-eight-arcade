// Arcade progression: XP, deterministic daily challenges, unlockable cosmetics.
// Everything is stored in localStorage, so it works on static hosting such as GitHub Pages.

const KEY = 'sq8_arcade_v2';

export const GAMES = [
  { id: 'chess', name: 'SquareEight Chess', tag: 'Play · Puzzles · Analysis', blurb: 'Eight bots from casual to master, move-by-move game review, tactics puzzles and a game archive. Runs fully offline.', icon: '♞', ready: true },
  { id: 'ski',   name: 'Cork7 Alpine Ski', tag: '3D freestyle', blurb: 'Park, halfpipe and endless backcountry slopes with spins, grabs and rails.', icon: '⛷', ready: false },
  { id: 'pool',  name: 'Pool 2.0', tag: '8-ball · 9-ball · tricks', blurb: 'Physics billiards with cue spin, bots and trick shots.', icon: '🎱', ready: false },
  { id: 'heist', name: 'Metro Heist 2.0', tag: '3D open city', blurb: 'Rob, outrun the police and upgrade your garage.', icon: '🚓', ready: false },
  { id: 'drift', name: 'Apex Drift 3D', tag: 'Spline racing', blurb: 'Slip-angle drifting on three circuits with a personal-best ghost.', icon: '🏎', ready: false },
];

export const POOLS = {
  chess: [
    { id: 'chess-puz3', title: 'Solve 3 puzzles', metric: 'puzzlesSolved', target: 3, xp: 70 },
    { id: 'chess-win1', title: 'Win 1 chess game', metric: 'chessWins', target: 1, xp: 85 },
    { id: 'chess-puz6', title: 'Solve 6 puzzles', metric: 'puzzlesSolved', target: 6, xp: 110 },
  ],
  ski: [
    { id: 'ski-runs2', title: 'Complete 2 ski runs', metric: 'skiRuns', target: 2, xp: 75 },
    { id: 'ski-12k', title: 'Score 12,000+ in a run', metric: 'skiBest', target: 12000, xp: 95, max: true },
    { id: 'ski-20k', title: 'Score 20,000+ in a run', metric: 'skiBest', target: 20000, xp: 125, max: true },
  ],
  pool: [
    { id: 'pool-sink8', title: 'Sink 8 balls', metric: 'poolSunk', target: 8, xp: 70 },
    { id: 'pool-win1', title: 'Win 1 pool match', metric: 'poolWins', target: 1, xp: 90 },
    { id: 'pool-win2', title: 'Win 2 pool matches', metric: 'poolWins', target: 2, xp: 120 },
  ],
  heist: [
    { id: 'heist-runs2', title: 'Complete 2 heist runs', metric: 'heistRuns', target: 2, xp: 75 },
    { id: 'heist-4500', title: 'Score 4,500+ in a heist', metric: 'heistBest', target: 4500, xp: 95, max: true },
    { id: 'heist-8000', title: 'Score 8,000+ in a heist', metric: 'heistBest', target: 8000, xp: 130, max: true },
  ],
  drift: [
    { id: 'drift-races2', title: 'Finish 2 races', metric: 'driftRaces', target: 2, xp: 75 },
    { id: 'drift-4000', title: 'Bank 4,000+ drift points', metric: 'driftBest', target: 4000, xp: 95, max: true },
    { id: 'drift-7500', title: 'Bank 7,500+ drift points', metric: 'driftBest', target: 7500, xp: 130, max: true },
  ],
};

export const UNLOCKABLES = [
  { id: 'cue-carbon-emerald', xp: 120, name: 'Emerald Carbon Cue', game: 'pool' },
  { id: 'ski-aurora-ice', xp: 100, name: 'Aurora Glacier Suit', game: 'ski' },
  { id: 'board-midnight', xp: 150, name: 'Midnight Obsidian Board', game: 'chess' },
  { id: 'ski-neon-cyber', xp: 180, name: 'Hyper Prism Suit', game: 'ski' },
  { id: 'cue-crimson-ivory', xp: 200, name: 'Crimson Ivory Cue', game: 'pool' },
  { id: 'board-royal', xp: 240, name: 'Royal Emerald & Gold Board', game: 'chess' },
  { id: 'ski-gold-olympian', xp: 280, name: 'Podium Gold Pro Suit', game: 'ski' },
  { id: 'cue-gold-pro', xp: 320, name: 'Championship Gold Cue', game: 'pool' },
].sort((a, b) => a.xp - b.xp);

// ---------- generic persistence ----------
export function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? { ...fallback, ...JSON.parse(raw) } : structuredClone(fallback);
  } catch { return structuredClone(fallback); }
}
export function writeJson(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage full or blocked */ }
}

// ---------- state ----------
const DEFAULT = { xp: 0, totalClaimed: 0, daily: { date: '', counters: {}, claimed: {} }, prefs: {} };
let state = readJson(KEY, DEFAULT);
const listeners = new Set();
export const onChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
const emit = () => listeners.forEach((fn) => fn(state));
const persist = () => { writeJson(KEY, state); emit(); };

export const getState = () => state;
export const getPref = (k, d) => (k in state.prefs ? state.prefs[k] : d);
export function setPref(k, v) { state.prefs[k] = v; persist(); }

export function todayKey(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// FNV-1a 32-bit hash
export function hashSeed(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h >>> 0;
}

export function dailyChallenges(dateKey = todayKey()) {
  return Object.entries(POOLS).map(([game, pool]) => {
    const c = pool[hashSeed(`sq8-daily-${dateKey}-${game}`) % pool.length];
    return { ...c, game };
  });
}

function rollDaily() {
  const k = todayKey();
  if (state.daily.date !== k) state.daily = { date: k, counters: {}, claimed: {} };
}
rollDaily();

export const isUnlocked = (id) => state.xp >= (UNLOCKABLES.find((u) => u.id === id)?.xp ?? Infinity);

export function progressOf(ch) {
  return Math.min(ch.target, state.daily.counters[ch.metric] || 0);
}

// Returns the list of newly claimed challenges and newly unlocked items (for toasts).
function settle(beforeXp) {
  const claimed = [];
  for (const ch of dailyChallenges()) {
    if (state.daily.claimed[ch.id]) continue;
    if ((state.daily.counters[ch.metric] || 0) >= ch.target) {
      state.daily.claimed[ch.id] = true;
      state.xp += ch.xp;
      state.totalClaimed++;
      claimed.push(ch);
    }
  }
  const unlocked = UNLOCKABLES.filter((u) => beforeXp < u.xp && state.xp >= u.xp);
  return { claimed, unlocked };
}

export function addMetric(metric, amount = 1, { max = false } = {}) {
  rollDaily();
  const before = state.xp;
  const cur = state.daily.counters[metric] || 0;
  state.daily.counters[metric] = max ? Math.max(cur, amount) : cur + amount;
  const res = settle(before);
  persist();
  return res;
}

export function addXp(n) {
  rollDaily();
  const before = state.xp;
  state.xp += n;
  const res = settle(before);
  persist();
  return res;
}

export const levelInfo = () => {
  const xp = state.xp, level = Math.floor(Math.sqrt(xp / 50)) + 1;
  const lo = 50 * (level - 1) ** 2, hi = 50 * level ** 2;
  return { level, xp, lo, hi, pct: Math.round(((xp - lo) / (hi - lo)) * 100) };
};

export function resetAll() {
  localStorage.clear();
  state = structuredClone(DEFAULT);
  rollDaily();
  persist();
}
