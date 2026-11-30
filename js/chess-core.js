// SquareEight chess core: a dependency-free rules engine (no CDN, works offline).
// Square index: 0 = a1 ... 63 = h8  (idx = rank * 8 + file).
// Pieces: uppercase = white, lowercase = black, 0 = empty.

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const FILES = 'abcdefgh';
export const sqName = (i) => FILES[i & 7] + ((i >> 3) + 1);
export const sqIdx = (s) => (s.charCodeAt(0) - 97) + ((s.charCodeAt(1) - 49) << 3);
const isWhitePiece = (p) => p !== 0 && p < 'a';

// ---- precomputed geometry ----
const KN = [], KG = [], RAYS = [];
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]]; // 0-3 orthogonal, 4-7 diagonal
for (let sq = 0; sq < 64; sq++) {
  const f = sq & 7, r = sq >> 3;
  KN[sq] = []; KG[sq] = []; RAYS[sq] = [];
  for (const [df, dr] of [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]]) {
    const nf = f + df, nr = r + dr;
    if (nf >= 0 && nf < 8 && nr >= 0 && nr < 8) KN[sq].push(nr * 8 + nf);
  }
  DIRS.forEach(([df, dr], d) => {
    const ray = [];
    let nf = f + df, nr = r + dr;
    while (nf >= 0 && nf < 8 && nr >= 0 && nr < 8) { ray.push(nr * 8 + nf); nf += df; nr += dr; }
    RAYS[sq][d] = ray;
    if (ray.length) KG[sq].push(ray[0]);
  });
}

export class Chess {
  constructor(fen = START_FEN) { this.load(fen); }

  load(fen) {
    const parts = fen.trim().split(/\s+/);
    if (parts.length < 2) throw new Error('Bad FEN');
    const rows = parts[0].split('/');
    if (rows.length !== 8) throw new Error('Bad FEN board');
    this.b = new Array(64).fill(0);
    this.ksq = { w: -1, b: -1 };
    for (let i = 0; i < 8; i++) {
      const r = 7 - i; let f = 0;
      for (const ch of rows[i]) {
        if (ch >= '1' && ch <= '8') f += +ch;
        else {
          if (!'pnbrqkPNBRQK'.includes(ch) || f > 7) throw new Error('Bad FEN piece');
          this.b[r * 8 + f] = ch;
          if (ch === 'K') this.ksq.w = r * 8 + f;
          if (ch === 'k') this.ksq.b = r * 8 + f;
          f++;
        }
      }
    }
    if (this.ksq.w < 0 || this.ksq.b < 0) throw new Error('FEN needs both kings');
    this.turn = parts[1] === 'b' ? 'b' : 'w';
    const c = parts[2] || '-';
    this.cast = (c.includes('K') ? 1 : 0) | (c.includes('Q') ? 2 : 0) | (c.includes('k') ? 4 : 0) | (c.includes('q') ? 8 : 0);
    this.ep = parts[3] && parts[3] !== '-' ? sqIdx(parts[3]) : -1;
    this.half = parseInt(parts[4] || '0', 10) || 0;
    this.full = parseInt(parts[5] || '1', 10) || 1;
    this.stack = [];
    this.hist = [];            // played moves: { m, san, fen (after), key }
    this.startFen = this.fen();
    this.keys = [this.key()];
  }

  // ---------- serialization ----------
  fen() {
    let s = '';
    for (let r = 7; r >= 0; r--) {
      let e = 0;
      for (let f = 0; f < 8; f++) {
        const p = this.b[r * 8 + f];
        if (!p) e++; else { if (e) { s += e; e = 0; } s += p; }
      }
      if (e) s += e;
      if (r) s += '/';
    }
    const c = (this.cast & 1 ? 'K' : '') + (this.cast & 2 ? 'Q' : '') + (this.cast & 4 ? 'k' : '') + (this.cast & 8 ? 'q' : '');
    return `${s} ${this.turn} ${c || '-'} ${this.ep >= 0 ? sqName(this.ep) : '-'} ${this.half} ${this.full}`;
  }
  key() { return this.fen().split(' ').slice(0, 4).join(' '); }
  get(name) { return this.b[sqIdx(name)] || null; }

  // ---------- attacks ----------
  isAttacked(sq, by) {
    const b = this.b, f = sq & 7, r = sq >> 3;
    if (by === 'w') {
      if (r > 0) { if (f > 0 && b[sq - 9] === 'P') return true; if (f < 7 && b[sq - 7] === 'P') return true; }
    } else if (r < 7) { if (f > 0 && b[sq + 7] === 'p') return true; if (f < 7 && b[sq + 9] === 'p') return true; }
    const N = by === 'w' ? 'N' : 'n', K = by === 'w' ? 'K' : 'k';
    for (const t of KN[sq]) if (b[t] === N) return true;
    for (const t of KG[sq]) if (b[t] === K) return true;
    const R = by === 'w' ? 'R' : 'r', B = by === 'w' ? 'B' : 'b', Q = by === 'w' ? 'Q' : 'q';
    for (let d = 0; d < 8; d++) {
      const ray = RAYS[sq][d], first = d < 4 ? R : B;
      for (let i = 0; i < ray.length; i++) {
        const p = b[ray[i]];
        if (p) { if (p === first || p === Q) return true; break; }
      }
    }
    return false;
  }
  inCheck(color = this.turn) { return this.isAttacked(this.ksq[color], color === 'w' ? 'b' : 'w'); }

  // ---------- move generation ----------
  pseudo(capturesOnly = false) {
    const out = [], b = this.b, us = this.turn, white = us === 'w';
    const mk = (from, to, p, cap, fl = 0, promo = null) => out.push({ from, to, p, cap, fl, promo });
    for (let from = 0; from < 64; from++) {
      const p = b[from];
      if (!p || isWhitePiece(p) !== white) continue;
      const t = p.toLowerCase(), f = from & 7, r = from >> 3;
      if (t === 'p') {
        const dir = white ? 8 : -8, lastR = white ? 7 : 0, startR = white ? 1 : 6;
        const one = from + dir;
        const addPawn = (to, cap, fl) => {
          if ((to >> 3) === lastR) for (const pr of ['q', 'r', 'b', 'n']) mk(from, to, p, cap, fl, pr);
          else mk(from, to, p, cap, fl);
        };
        if (!b[one] && (!capturesOnly || (one >> 3) === lastR)) {
          addPawn(one, 0, 0);
          if (r === startR && !b[one + dir] && !capturesOnly) mk(from, one + dir, p, 0, 1);
        }
        for (const df of [-1, 1]) {
          const nf = f + df; if (nf < 0 || nf > 7) continue;
          const to = one + df, tp = b[to];
          if (tp && isWhitePiece(tp) !== white) addPawn(to, tp, 0);
          else if (!tp && to === this.ep) mk(from, to, p, white ? 'p' : 'P', 2);
        }
      } else if (t === 'n' || t === 'k') {
        for (const to of (t === 'n' ? KN[from] : KG[from])) {
          const tp = b[to];
          if (!tp) { if (!capturesOnly) mk(from, to, p, 0); }
          else if (isWhitePiece(tp) !== white) mk(from, to, p, tp);
        }
        if (t === 'k' && !capturesOnly) this._castles(out, from, white);
      } else {
        const d0 = t === 'b' ? 4 : 0, d1 = t === 'r' ? 4 : 8;
        for (let d = d0; d < d1; d++) {
          for (const to of RAYS[from][d]) {
            const tp = b[to];
            if (!tp) { if (!capturesOnly) mk(from, to, p, 0); continue; }
            if (isWhitePiece(tp) !== white) mk(from, to, p, tp);
            break;
          }
        }
      }
    }
    return out;
  }

  _castles(out, from, white) {
    const b = this.b, them = white ? 'b' : 'w', base = white ? 0 : 56;
    if (from !== base + 4) return;
    const mask = white ? [1, 2] : [4, 8];
    const king = white ? 'K' : 'k', rook = white ? 'R' : 'r';
    if (b[from] !== king) return;
    if ((this.cast & mask[0]) && b[base + 7] === rook && !b[base + 5] && !b[base + 6] &&
        !this.isAttacked(base + 4, them) && !this.isAttacked(base + 5, them))
      out.push({ from, to: base + 6, p: king, cap: 0, fl: 4, promo: null });
    if ((this.cast & mask[1]) && b[base] === rook && !b[base + 1] && !b[base + 2] && !b[base + 3] &&
        !this.isAttacked(base + 4, them) && !this.isAttacked(base + 3, them))
      out.push({ from, to: base + 2, p: king, cap: 0, fl: 8, promo: null });
  }

  make(m) {
    const b = this.b, us = this.turn;
    this.stack.push({ cast: this.cast, ep: this.ep, half: this.half });
    b[m.from] = 0;
    if (m.fl & 2) b[us === 'w' ? m.to - 8 : m.to + 8] = 0;
    b[m.to] = m.promo ? (us === 'w' ? m.promo.toUpperCase() : m.promo) : m.p;
    const base = us === 'w' ? 0 : 56;
    if (m.fl & 4) { b[base + 5] = b[base + 7]; b[base + 7] = 0; }
    if (m.fl & 8) { b[base + 3] = b[base]; b[base] = 0; }
    if (m.p === 'K') this.ksq.w = m.to; else if (m.p === 'k') this.ksq.b = m.to;
    if (m.p === 'K') this.cast &= ~3; else if (m.p === 'k') this.cast &= ~12;
    if (m.from === 0 || m.to === 0) this.cast &= ~2;
    if (m.from === 7 || m.to === 7) this.cast &= ~1;
    if (m.from === 56 || m.to === 56) this.cast &= ~8;
    if (m.from === 63 || m.to === 63) this.cast &= ~4;
    this.ep = (m.fl & 1) ? (us === 'w' ? m.from + 8 : m.from - 8) : -1;
    this.half = (m.p === 'P' || m.p === 'p' || m.cap) ? 0 : this.half + 1;
    if (us === 'b') this.full++;
    this.turn = us === 'w' ? 'b' : 'w';
  }

  undo(m) {
    const b = this.b, s = this.stack.pop();
    const us = this.turn === 'w' ? 'b' : 'w';
    this.turn = us;
    b[m.from] = m.p; b[m.to] = 0;
    if (m.fl & 2) b[us === 'w' ? m.to - 8 : m.to + 8] = m.cap; else if (m.cap) b[m.to] = m.cap;
    const base = us === 'w' ? 0 : 56;
    if (m.fl & 4) { b[base + 7] = b[base + 5]; b[base + 5] = 0; }
    if (m.fl & 8) { b[base] = b[base + 3]; b[base + 3] = 0; }
    if (m.p === 'K') this.ksq.w = m.from; else if (m.p === 'k') this.ksq.b = m.from;
    this.cast = s.cast; this.ep = s.ep; this.half = s.half;
    if (us === 'b') this.full--;
  }

  // Legal moves (optionally captures/promotions only, for quiescence search)
  legal(capturesOnly = false) {
    const us = this.turn, them = us === 'w' ? 'b' : 'w', out = [];
    for (const m of this.pseudo(capturesOnly)) {
      this.make(m);
      if (!this.isAttacked(this.ksq[us], them)) out.push(m);
      this.undo(m);
    }
    return out;
  }
  hasLegal() {
    const us = this.turn, them = us === 'w' ? 'b' : 'w';
    for (const m of this.pseudo()) {
      this.make(m);
      const ok = !this.isAttacked(this.ksq[us], them);
      this.undo(m);
      if (ok) return true;
    }
    return false;
  }

  // ---------- notation ----------
  uci(m) { return sqName(m.from) + sqName(m.to) + (m.promo || ''); }
  findMove(from, to, promo = null) {
    const f = typeof from === 'string' ? sqIdx(from) : from, t = typeof to === 'string' ? sqIdx(to) : to;
    return this.legal().find((m) => m.from === f && m.to === t && (m.promo || null) === (promo || null)) || null;
  }
  fromUci(u) { return this.findMove(u.slice(0, 2), u.slice(2, 4), u[4] || null); }

  toSan(m, legal = this.legal()) {
    let san;
    if (m.fl & 4) san = 'O-O';
    else if (m.fl & 8) san = 'O-O-O';
    else {
      const pt = m.p.toUpperCase();
      if (pt === 'P') {
        san = (m.cap ? FILES[m.from & 7] + 'x' : '') + sqName(m.to);
      } else {
        san = pt;
        const others = legal.filter((o) => o.from !== m.from && o.p === m.p && o.to === m.to);
        if (others.length) {
          const sameFile = others.some((o) => (o.from & 7) === (m.from & 7));
          const sameRank = others.some((o) => (o.from >> 3) === (m.from >> 3));
          if (!sameFile) san += FILES[m.from & 7];
          else if (!sameRank) san += (m.from >> 3) + 1;
          else san += sqName(m.from);
        }
        if (m.cap) san += 'x';
        san += sqName(m.to);
      }
      if (m.promo) san += '=' + m.promo.toUpperCase();
    }
    this.make(m);
    if (this.inCheck()) san += this.hasLegal() ? '+' : '#';
    this.undo(m);
    return san;
  }

  // ---------- game-level play (tracks history for UI) ----------
  play(m) {
    const san = this.toSan(m);
    const mover = this.turn;
    this.make(m);
    const key = this.key();
    this.keys.push(key);
    this.hist.push({ m, san, mover, fen: this.fen(), key });
    return san;
  }
  playUci(u) { const m = this.fromUci(u); if (!m) return null; this.play(m); return m; }
  takeBack() {
    const h = this.hist.pop();
    if (!h) return null;
    this.keys.pop();
    this.undo(h.m);
    return h;
  }

  // ---------- results ----------
  isCheckmate() { return this.inCheck() && !this.hasLegal(); }
  isStalemate() { return !this.inCheck() && !this.hasLegal(); }
  isInsufficient() {
    const pcs = [];
    for (let i = 0; i < 64; i++) { const p = this.b[i]; if (p && p.toLowerCase() !== 'k') pcs.push([p.toLowerCase(), i]); }
    if (!pcs.length) return true;
    if (pcs.some(([t]) => t === 'p' || t === 'r' || t === 'q')) return false;
    if (pcs.length === 1) return true;
    if (pcs.every(([t]) => t === 'b')) {
      const col = (i) => ((i >> 3) + (i & 7)) & 1;
      return pcs.every(([, i]) => col(i) === col(pcs[0][1]));
    }
    return false;
  }
  isThreefold() {
    const k = this.keys[this.keys.length - 1];
    let n = 0;
    for (const x of this.keys) if (x === k) n++;
    return n >= 3;
  }
  isFiftyMove() { return this.half >= 100; }
  // returns null while running, else { over:true, winner:'w'|'b'|null, reason }
  outcome() {
    if (!this.hasLegal()) {
      if (this.inCheck()) return { winner: this.turn === 'w' ? 'b' : 'w', reason: 'checkmate' };
      return { winner: null, reason: 'stalemate' };
    }
    if (this.isInsufficient()) return { winner: null, reason: 'insufficient material' };
    if (this.isThreefold()) return { winner: null, reason: 'threefold repetition' };
    if (this.isFiftyMove()) return { winner: null, reason: '50-move rule' };
    return null;
  }

  // ---------- PGN ----------
  pgn(headers = {}) {
    const h = { Event: 'SquareEight Arcade', Site: 'SquareEight', Date: new Date().toISOString().slice(0, 10).replace(/-/g, '.'), White: '?', Black: '?', Result: '*', ...headers };
    if (this.startFen !== START_FEN) { h.SetUp = '1'; h.FEN = this.startFen; }
    let s = Object.entries(h).map(([k, v]) => `[${k} "${v}"]`).join('\n') + '\n\n';
    const startFull = parseInt(this.startFen.split(' ')[5], 10) || 1;
    const parts = [];
    this.hist.forEach((e, i) => {
      const startBlack = this.startFen.split(' ')[1] === 'b';
      const ply = i + (startBlack ? 1 : 0);
      const num = startFull + (ply >> 1);
      if (ply % 2 === 0) parts.push(`${num}. ${e.san}`);
      else parts.push(i === 0 ? `${num}... ${e.san}` : e.san);
    });
    return s + parts.join(' ') + (parts.length ? ' ' : '') + h.Result;
  }
}

// Perft for verification
export function perft(g, depth) {
  if (depth === 0) return 1;
  const moves = g.legal();
  if (depth === 1) return moves.length;
  let n = 0;
  for (const m of moves) { g.make(m); n += perft(g, depth - 1); g.undo(m); }
  return n;
}
