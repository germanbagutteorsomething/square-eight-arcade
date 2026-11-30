// SquareEight engine: iterative-deepening alpha-beta with quiescence, built on chess-core.js.
// Pure module: runs inside a Web Worker (engine.worker.js) or on the main thread as a fallback.
import { Chess } from './chess-core.js';

const VAL = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 };
const MATE = 100000;
const nowMs = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

class Timeout extends Error {}

function evaluate(g) {
  // Static evaluation in centipawns from the side to move's point of view.
  const b = g.b;
  let score = 0, nonPawn = 0;
  for (let i = 0; i < 64; i++) {
    const p = b[i];
    if (!p) continue;
    const white = p < 'a', t = p.toLowerCase();
    const f = i & 7, r = i >> 3, rel = white ? r : 7 - r;
    const cd = Math.abs(f - 3.5) + Math.abs(r - 3.5); // 1..7 distance from centre
    let v = VAL[t];
    if (t !== 'p' && t !== 'k') nonPawn += VAL[t];
    if (t === 'p') v += rel * 7 + ((f === 3 || f === 4) ? rel * 3 : 0) + (rel >= 5 ? rel * 6 : 0);
    else if (t === 'n') v += (4 - cd) * 10;
    else if (t === 'b') v += (4 - cd) * 5;
    else if (t === 'r') v += rel === 6 ? 18 : 0;
    else if (t === 'q') v += (4 - cd) * 2;
    score += white ? v : -v;
  }
  // king safety / activity depends on the game phase
  const endgame = nonPawn < 2400;
  for (const c of ['w', 'b']) {
    const sq = g.ksq[c], f = sq & 7, r = sq >> 3, rel = c === 'w' ? r : 7 - r;
    const cd = Math.abs(f - 3.5) + Math.abs(r - 3.5);
    let v = endgame ? (4 - cd) * 12 : (rel === 0 ? ((f <= 2 || f >= 6) ? 28 : 0) : -rel * 14);
    score += c === 'w' ? v : -v;
  }
  return g.turn === 'w' ? score : -score;
}

function moveOrderScore(m) {
  let s = 0;
  if (m.cap) s += 10 * VAL[m.cap.toLowerCase()] - VAL[m.p.toLowerCase()] + 10000;
  if (m.promo) s += VAL[m.promo] + 9000;
  return s;
}

class Searcher {
  constructor(g, deadline) { this.g = g; this.deadline = deadline; this.nodes = 0; }
  tick() {
    if ((++this.nodes & 1023) === 0 && nowMs() > this.deadline) throw new Timeout();
  }
  quiesce(alpha, beta, ply, qd) {
    this.tick();
    const g = this.g;
    const stand = evaluate(g);
    if (qd >= 6) return stand;
    if (stand >= beta) return stand;
    if (stand > alpha) alpha = stand;
    const moves = g.legal(true).sort((a, b) => moveOrderScore(b) - moveOrderScore(a));
    for (const m of moves) {
      g.make(m);
      const sc = -this.quiesce(-beta, -alpha, ply + 1, qd + 1);
      g.undo(m);
      if (sc >= beta) return sc;
      if (sc > alpha) alpha = sc;
    }
    return alpha;
  }
  search(depth, alpha, beta, ply) {
    this.tick();
    const g = this.g;
    if (g.half >= 100) return 0;
    if (depth <= 0) return this.quiesce(alpha, beta, ply, 0);
    const moves = g.legal();
    if (!moves.length) return g.inCheck() ? -MATE + ply : 0;
    if (g.isInsufficient()) return 0;
    moves.sort((a, b) => moveOrderScore(b) - moveOrderScore(a));
    let best = -Infinity;
    for (const m of moves) {
      g.make(m);
      const sc = -this.search(depth - 1, -beta, -alpha, ply + 1);
      g.undo(m);
      if (sc > best) best = sc;
      if (sc > alpha) alpha = sc;
      if (alpha >= beta) break;
    }
    return best;
  }
}

/**
 * @param {string} fen
 * @param {{depth?:number,timeMs?:number,noise?:number}} opts
 * @returns {{best:string|null,san:string|null,score:number,depth:number,mate:number|null}}
 */
export function think(fen, { depth = 3, timeMs = 800, noise = 0, quick = false } = {}) {
  const g = new Chess(fen);
  const root = g.legal();
  if (!root.length) return { best: null, san: null, score: g.inCheck() ? -MATE : 0, depth: 0, mate: null };
  if (root.length === 1 && quick) {
    const only = root[0];
    return pack(g, only, 0, 1, evalAfter(g, only));
  }
  const deadline = nowMs() + timeMs;
  const s = new Searcher(g, deadline);
  root.sort((a, b) => moveOrderScore(b) - moveOrderScore(a));

  if (noise > 0) {
    // Weaker bots: one full-width pass, then pick among scored moves with random error.
    let scored = [];
    try {
      for (const m of root) {
        g.make(m);
        const sc = -s.search(Math.max(0, depth - 1), -Infinity, Infinity, 1);
        g.undo(m);
        scored.push({ m, sc });
      }
    } catch (e) {
      if (!(e instanceof Timeout)) throw e;
      return fallbackRandom(fen, root);
    }
    let pick = scored[0], pickVal = -Infinity, top = -Infinity;
    for (const x of scored) { if (x.sc > top) top = x.sc; }
    for (const x of scored) {
      const v = x.sc + (Math.random() - 0.5) * 2 * noise;
      if (v > pickVal) { pickVal = v; pick = x; }
    }
    return pack(g, pick.m, top, depth, top);
  }

  let bestMove = root[0], bestScore = 0, doneDepth = 0;
  for (let d = 1; d <= depth; d++) {
    let curBest = null, curScore = -Infinity, alpha = -Infinity;
    try {
      for (const m of root) {
        g.make(m);
        const sc = -s.search(d - 1, -Infinity, -alpha, 1);
        g.undo(m);
        if (sc > curScore) { curScore = sc; curBest = m; }
        if (sc > alpha) alpha = sc;
      }
    } catch (e) {
      if (!(e instanceof Timeout)) throw e;
      // the board is left mid-search: rebuild from FEN for safe SAN output
      return pack(new Chess(fen), reLocate(new Chess(fen), bestMove), bestScore, doneDepth, bestScore);
    }
    bestMove = curBest; bestScore = curScore; doneDepth = d;
    // keep the best move first for the next iteration
    root.splice(root.indexOf(curBest), 1); root.unshift(curBest);
    if (Math.abs(curScore) > MATE - 200) break; // found a forced mate
  }
  return pack(g, bestMove, bestScore, doneDepth, bestScore);
}

function reLocate(fresh, m) { return fresh.legal().find((x) => x.from === m.from && x.to === m.to && x.promo === m.promo); }
function fallbackRandom(fen, root) {
  const fresh = new Chess(fen);
  const m = fresh.legal();
  const pick = m[Math.floor(Math.random() * m.length)];
  return pack(fresh, pick, 0, 0, 0);
}
function evalAfter(g, m) { g.make(m); const v = -evaluate(g); g.undo(m); return v; }
function pack(g, m, score, depth, evalScore) {
  const mate = Math.abs(score) > MATE - 200 ? Math.sign(score) * Math.ceil((MATE - Math.abs(score)) / 2) : null;
  return { best: g.uci(m), san: g.toSan(m), score: evalScore ?? score, depth, mate };
}

// Bot personalities. noise = random centipawn error; depth/time cap strength.
export const BOTS = [
  { id: 'randy',   name: 'Random Randy',     tier: 'Casual',      elo: 300,  depth: 1, noise: 450, timeMs: 150,  blurb: 'Plays almost whatever comes to mind.' },
  { id: 'penny',   name: 'Pawn-Push Penny',  tier: 'Casual',      elo: 600,  depth: 1, noise: 220, timeMs: 150,  blurb: 'Loves shoving pawns forward.' },
  { id: 'ned',     name: 'Knight-Hop Ned',   tier: 'Casual',      elo: 850,  depth: 2, noise: 160, timeMs: 250,  blurb: 'Sees one move ahead, sometimes two.' },
  { id: 'tara',    name: 'Tactical Tara',    tier: 'Club',        elo: 1150, depth: 2, noise: 70,  timeMs: 400,  blurb: 'Spots simple tactics reliably.' },
  { id: 'sam',     name: 'Solid Sam',        tier: 'Club',        elo: 1400, depth: 3, noise: 45,  timeMs: 700,  blurb: 'Rarely hangs a piece.' },
  { id: 'victor',  name: 'Viper Victor',     tier: 'Master',      elo: 1650, depth: 3, noise: 15,  timeMs: 1100, blurb: 'Calculates carefully and punishes errors.' },
  { id: 'mira',    name: 'Master Mira',      tier: 'Master',      elo: 1850, depth: 4, noise: 0,   timeMs: 1600, blurb: 'Deep search, almost no mistakes.' },
  { id: 'gio',     name: 'Grandmaster Gio',  tier: 'Grandmaster', elo: 2000, depth: 5, noise: 0,   timeMs: 3000, blurb: 'The strongest opponent here.' },
];
