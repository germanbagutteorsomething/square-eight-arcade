// SquareEight Chess workspace: play vs bots, puzzles, archive, post-game analysis.
import { Chess, START_FEN, sqName } from './chess-core.js';
import { BOTS } from './engine.js';
import { Board, BOARD_THEMES, pieceGlyph } from './board.js';
import { PUZZLES } from './puzzles.js';
import { addMetric, addXp, getPref, setPref, isUnlocked, readJson, writeJson } from './arcade.js';
import { play as sfx } from './sound.js';
import { $, $$, esc, toast, rewardToasts, openModal } from './ui.js';

// ---------------------------------------------------------------- engine client
class EngineClient {
  constructor() {
    this.seq = 0; this.pending = new Map(); this.worker = null; this.fallback = null;
    try {
      this.worker = new Worker(new URL('./engine.worker.js', import.meta.url), { type: 'module' });
      this.worker.onmessage = (e) => {
        const p = this.pending.get(e.data.id); if (!p) return;
        this.pending.delete(e.data.id);
        if (e.data.error) p.reject(new Error(e.data.error)); else p.resolve(e.data.result);
      };
      this.worker.onerror = () => this.degrade();
    } catch { this.worker = null; }
  }
  degrade() {
    // Module workers unsupported or blocked: run searches on the main thread instead.
    this.worker = null;
    const jobs = [...this.pending.values()]; this.pending.clear();
    jobs.forEach((j) => this.think(j.fen, j.opts).then(j.resolve, j.reject));
  }
  think(fen, opts = {}) {
    return new Promise((resolve, reject) => {
      if (this.worker) {
        const id = ++this.seq;
        this.pending.set(id, { resolve, reject, fen, opts });
        this.worker.postMessage({ id, fen, opts });
      } else {
        (this.fallback ||= import('./engine.js')).then((m) => setTimeout(() => {
          try { resolve(m.think(fen, opts)); } catch (e) { reject(e); }
        }, 30));
      }
    });
  }
}
export const engine = new EngineClient();

// ---------------------------------------------------------------- persistence
const STATS_KEY = 'sq8_chess_v2', ARCHIVE_KEY = 'sq8_archive_v2';
const stats = () => readJson(STATS_KEY, { elo: 1000, peak: 1000, w: 0, d: 0, l: 0, games: 0, defeated: [], solved: [] });
const saveStats = (s) => writeJson(STATS_KEY, s);
const archive = () => readJson(ARCHIVE_KEY, { items: [] }).items;
const saveArchive = (items) => writeJson(ARCHIVE_KEY, { items: items.slice(0, 50) });

function eloUpdate(rating, opp, score, games) {
  const k = games < 15 ? 32 : rating >= 2000 ? 16 : 24;
  const exp = 1 / (1 + 10 ** ((opp - rating) / 400));
  return Math.round(k * (score - exp));
}

// ---------------------------------------------------------------- helpers
const TIME_CONTROLS = [
  { id: 'none', label: 'No clock', base: 0, inc: 0 },
  { id: '3+2', label: '3 + 2 blitz', base: 180, inc: 2 },
  { id: '5+0', label: '5 + 0 blitz', base: 300, inc: 0 },
  { id: '10+0', label: '10 + 0 rapid', base: 600, inc: 0 },
  { id: '15+10', label: '15 + 10 rapid', base: 900, inc: 10 },
];
const fmtClock = (s) => { s = Math.max(0, s); const m = Math.floor(s / 60), r = s % 60; return `${m}:${r < 10 ? '0' : ''}${s < 20 ? r.toFixed(1) : Math.floor(r)}`; };
const fmtEval = (cp, mate) => (mate ? `M${Math.abs(mate)}` : `${cp > 0 ? '+' : ''}${(cp / 100).toFixed(1)}`);
const clampCp = (v) => Math.max(-1500, Math.min(1500, v));
const pct = (cp) => 100 / (1 + Math.exp(-cp / 280));
const PIECE_ORDER = { q: 0, r: 1, b: 2, n: 3, p: 4 };
const CLS = {
  best: { label: 'Best', icon: '★', color: '#22c55e' },
  excellent: { label: 'Excellent', icon: '✓', color: '#4ade80' },
  good: { label: 'Good', icon: '✓', color: '#a3e635' },
  inaccuracy: { label: 'Inaccuracy', icon: '?!', color: '#facc15' },
  mistake: { label: 'Mistake', icon: '?', color: '#fb923c' },
  blunder: { label: 'Blunder', icon: '??', color: '#ef4444' },
};

function snapshot(fen) { return new Chess(fen); }

function legalTargets(g, from) {
  const t = new Map();
  for (const m of g.legal()) if (m.from === from) t.set(m.to, !!m.cap);
  return t;
}
function capturedBy(hist, color) {
  // pieces captured BY `color` (shown next to that player)
  return hist.filter((h) => h.mover === color && h.m.cap).map((h) => h.m.cap)
    .sort((a, b) => PIECE_ORDER[a.toLowerCase()] - PIECE_ORDER[b.toLowerCase()]);
}
const pieceValue = { p: 1, n: 3, b: 3, r: 5, q: 9 };
function materialDiff(hist) {
  let d = 0;
  for (const h of hist) {
    if (h.m.cap) d += (h.mover === 'w' ? 1 : -1) * pieceValue[h.m.cap.toLowerCase()];
    if (h.m.promo) d += (h.mover === 'w' ? 1 : -1) * (pieceValue[h.m.promo] - 1);
  }
  return d;
}

function renderMoveList(el, sans, current, onPick, cls = null, startBlack = false) {
  let html = '';
  const offset = startBlack ? 1 : 0;
  const total = sans.length + offset;
  for (let row = 0; row * 2 < total; row++) {
    const wi = row * 2 - offset, bi = wi + 1;
    const cell = (i) => {
      if (i < 0 || i >= sans.length) return '<span class="mv empty"></span>';
      const c = cls && cls[i] ? CLS[cls[i]] : null;
      return `<span class="mv${i === current ? ' cur' : ''}" data-i="${i}">${c ? `<b class="dot" style="color:${c.color}" title="${c.label}">${c.icon}</b>` : ''}${esc(sans[i])}</span>`;
    };
    html += `<div class="mrow"><span class="mn">${row + 1}.</span>${cell(wi)}${cell(bi)}</div>`;
  }
  el.innerHTML = html || '<div class="muted small">No moves yet</div>';
  el.onclick = (e) => { const t = e.target.closest('.mv[data-i]'); if (t) onPick(+t.dataset.i); };
  const cur = el.querySelector('.mv.cur');
  if (cur) cur.scrollIntoView({ block: 'nearest' });
}

function evalGraphSvg(points, current) {
  // points: white-POV centipawns, one per position
  const W = 600, H = 90, n = Math.max(1, points.length - 1);
  const x = (i) => (i / n) * W, y = (v) => H - (pct(clampCp(v)) / 100) * H;
  const line = points.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const area = `0,${H} ${line} ${W},${H}`;
  const cur = current >= 0 && current < points.length ? `<line x1="${x(current)}" x2="${x(current)}" y1="0" y2="${H}" stroke="#f59e0b" stroke-width="2"/>` : '';
  return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" class="evalgraph"><rect width="${W}" height="${H}" fill="#2b2f3a"/><polygon points="${area}" fill="#e8e8e8"/><line x1="0" x2="${W}" y1="${H / 2}" y2="${H / 2}" stroke="#888" stroke-dasharray="4 4"/>${cur}</svg>`;
}

// ---------------------------------------------------------------- module state
let root, boardPlay, boardReview, boardPuzzle;
let G = null;            // live game state
let R = null;            // review state
let P = null;            // puzzle state
let gameToken = 0;
let selectedBotId = 'sam', pickedColor = 'w', pickedTc = 'none';
let tickTimer = null;

function applyTheme() {
  let key = getPref('boardTheme', 'tournament');
  if (BOARD_THEMES[key]?.unlock && !isUnlocked(BOARD_THEMES[key].unlock)) key = 'tournament';
  [boardPlay, boardReview, boardPuzzle].forEach((b) => b && b.setTheme(key));
  const sel = $('#ch-theme', root);
  if (sel) {
    sel.innerHTML = Object.entries(BOARD_THEMES).map(([k, t]) => {
      const locked = t.unlock && !isUnlocked(t.unlock);
      return `<option value="${k}" ${locked ? 'disabled' : ''} ${k === key ? 'selected' : ''}>${esc(t.name)}${locked ? ' 🔒' : ''}</option>`;
    }).join('');
  }
}

// ---------------------------------------------------------------- mount
export function mount(el) {
  root = el;
  root.innerHTML = `
    <div class="subnav">
      <button data-tab="play" class="tab active">Play</button>
      <button data-tab="puzzles" class="tab">Puzzles</button>
      <button data-tab="archive" class="tab">Archive</button>
      <span class="spacer"></span>
      <span class="rating-chip" id="ch-rating"></span>
      <label class="small muted">Board <select id="ch-theme"></select></label>
    </div>

    <section id="ch-play">
      <div id="ch-setup" class="panel setup"></div>
      <div id="ch-game" hidden>
        <div class="game-layout">
          <div class="board-col">
            <div class="pbar" id="g-top"></div>
            <div class="board-wrap"><div class="evalbar" title="Engine evaluation"><div class="fill"></div><span>0.0</span></div><div id="g-board"></div></div>
            <div class="pbar" id="g-bottom"></div>
          </div>
          <aside class="side panel">
            <div id="g-status" class="status">Your move</div>
            <div id="g-moves" class="moves"></div>
            <div class="btn-row">
              <button class="btn" id="g-hint">Hint (3)</button>
              <button class="btn" id="g-undo">Undo</button>
              <button class="btn" id="g-flip">Flip</button>
              <button class="btn danger" id="g-resign">Resign</button>
            </div>
            <div class="btn-row"><button class="btn" id="g-live" hidden>Back to live</button><button class="btn" id="g-new">New game</button></div>
          </aside>
        </div>
      </div>
      <div id="ch-review" hidden>
        <div class="game-layout">
          <div class="board-col">
            <div class="board-wrap"><div class="evalbar"><div class="fill"></div><span>0.0</span></div><div id="r-board"></div></div>
            <div class="btn-row center"><button class="btn" id="r-first">⏮</button><button class="btn" id="r-prev">◀</button><button class="btn" id="r-next">▶</button><button class="btn" id="r-last">⏭</button><button class="btn" id="r-flip">Flip</button></div>
          </div>
          <aside class="side panel">
            <h3 id="r-title">Game review</h3>
            <div id="r-progress" class="muted small"></div>
            <div id="r-graph"></div>
            <div id="r-summary" class="summary"></div>
            <div id="r-info" class="infobox"></div>
            <div id="r-moves" class="moves"></div>
            <div class="btn-row"><button class="btn" id="r-retry" hidden>Retry from here</button><button class="btn" id="r-close">Close review</button></div>
          </aside>
        </div>
      </div>
    </section>

    <section id="ch-puzzles" hidden>
      <div class="game-layout">
        <div class="board-col"><div class="board-wrap"><div id="p-board"></div></div></div>
        <aside class="side panel">
          <h3>Mate puzzles</h3>
          <div id="p-status" class="status">Loading…</div>
          <div id="p-meta" class="muted small"></div>
          <div class="btn-row"><button class="btn" id="p-hint">Hint</button><button class="btn" id="p-skip">Skip</button><button class="btn primary" id="p-next" hidden>Next puzzle</button></div>
        </aside>
      </div>
    </section>

    <section id="ch-archive" hidden><div id="ar-list" class="panel"></div></section>`;

  boardPlay = new Board($('#g-board', root), { onSelect: gSelect, onMove: gMove, canPick: gCanPick });
  boardReview = new Board($('#r-board', root), { onSelect() {}, onMove() {}, canPick: () => false });
  boardPuzzle = new Board($('#p-board', root), { onSelect: pSelect, onMove: pMove, canPick: pCanPick });
  boardPlay.root.id = 'g-board'; boardReview.root.id = 'r-board'; boardPuzzle.root.id = 'p-board';

  $$('.subnav .tab', root).forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab)));
  $('#ch-theme', root).addEventListener('change', (e) => { setPref('boardTheme', e.target.value); applyTheme(); });

  $('#g-flip', root).onclick = () => { boardPlay.flip(); renderGame(); };
  $('#g-resign', root).onclick = resign;
  $('#g-undo', root).onclick = undo;
  $('#g-hint', root).onclick = hint;
  $('#g-new', root).onclick = leaveGame;
  $('#g-live', root).onclick = () => { G.view = null; renderGame(); };

  $('#r-first', root).onclick = () => reviewGo(-1);
  $('#r-prev', root).onclick = () => reviewGo(R.i - 1);
  $('#r-next', root).onclick = () => reviewGo(R.i + 1);
  $('#r-last', root).onclick = () => reviewGo(R.moves.length - 1);
  $('#r-flip', root).onclick = () => { boardReview.flip(); renderReview(); };
  $('#r-close', root).onclick = closeReview;
  $('#r-retry', root).onclick = retryFromHere;
  $('#p-hint', root).onclick = pHint;
  $('#p-skip', root).onclick = () => pLoad(nextPuzzleIndex(true));
  $('#p-next', root).onclick = () => pLoad(nextPuzzleIndex(false));

  window.addEventListener('keydown', (e) => {
    if (root.closest('[hidden]') || e.target.matches('input,select,textarea')) return;
    if ($('#ch-review', root).hidden === false) {
      if (e.key === 'ArrowLeft') reviewGo(R.i - 1);
      else if (e.key === 'ArrowRight') reviewGo(R.i + 1);
    } else if (!$('#ch-game', root).hidden && G) {
      if (e.key === 'ArrowLeft') { G.view = Math.max(-1, (G.view ?? G.g.hist.length - 1) - 1); renderGame(); }
      else if (e.key === 'ArrowRight' && G.view !== null) { G.view = G.view + 1 >= G.g.hist.length - 1 ? null : G.view + 1; renderGame(); }
    }
  });

  applyTheme();
  renderSetup();
  updateRatingChip();
}

export function show(tab = 'play') { if (root) { applyTheme(); showTab(tab); } }

function showTab(tab) {
  $$('.subnav .tab', root).forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  for (const t of ['play', 'puzzles', 'archive']) $(`#ch-${t}`, root).hidden = t !== tab;
  if (tab === 'puzzles') puzzlesEnter();
  if (tab === 'archive') renderArchive();
  if (tab === 'play') updateRatingChip();
  location.hash = tab === 'play' ? '#/chess' : `#/chess/${tab}`;
}

function updateRatingChip() {
  const s = stats();
  $('#ch-rating', root).textContent = `Elo ${s.elo} · ${s.w}W ${s.d}D ${s.l}L`;
}

// ================================================================= SETUP
function renderSetup() {
  const s = stats();
  const tiers = ['Casual', 'Club', 'Master', 'Grandmaster'];
  $('#ch-setup', root).innerHTML = `
    <h2>New game</h2>
    <div class="bots">${tiers.map((t) => `<div class="tier"><h4>${t}</h4><div class="botgrid">${BOTS.filter((b) => b.tier === t).map((b) => `
      <button class="bot${b.id === selectedBotId ? ' sel' : ''}" data-bot="${b.id}">
        <strong>${esc(b.name)}</strong><span class="elo">~${b.elo}</span>
        <small>${esc(b.blurb)}</small>${s.defeated.includes(b.id) ? '<em class="beaten">✓ defeated</em>' : ''}
      </button>`).join('')}</div></div>`).join('')}</div>
    <div class="setup-row">
      <div><div class="label">Play as</div><div class="seg" id="su-color">
        ${[['w', 'White'], ['b', 'Black'], ['r', 'Random']].map(([v, l]) => `<button data-v="${v}" class="${v === pickedColor ? 'on' : ''}">${l}</button>`).join('')}</div></div>
      <div><div class="label">Time</div><select id="su-tc">${TIME_CONTROLS.map((t) => `<option value="${t.id}" ${t.id === pickedTc ? 'selected' : ''}>${t.label}</option>`).join('')}</select></div>
      <button class="btn primary big" id="su-start">Start game</button>
    </div>`;
  $$('.bot', root).forEach((b) => b.onclick = () => { selectedBotId = b.dataset.bot; renderSetup(); });
  $$('#su-color button', root).forEach((b) => b.onclick = () => { pickedColor = b.dataset.v; renderSetup(); });
  $('#su-tc', root).onchange = (e) => { pickedTc = e.target.value; };
  $('#su-start', root).onclick = () => startGame({ botId: selectedBotId, color: pickedColor, tcId: pickedTc });
}

// ================================================================= LIVE GAME
function startGame({ botId, color, tcId, fen = START_FEN, tag = null }) {
  const bot = BOTS.find((b) => b.id === botId) || BOTS[4];
  const tc = TIME_CONTROLS.find((t) => t.id === tcId) || TIME_CONTROLS[0];
  const side = color === 'r' ? (Math.random() < 0.5 ? 'w' : 'b') : color;
  const g = new Chess(fen);
  G = { g, bot, color: side, tc, clocks: { w: tc.base, b: tc.base }, lastTick: null, thinking: false, over: false,
        rated: fen === START_FEN, hints: 3, view: null, evalCp: 0, evalMate: null, hintArrow: null, selected: null, token: ++gameToken, result: null, tag };
  closeReviewUi();
  $('#ch-setup', root).hidden = true; $('#ch-review', root).hidden = true; $('#ch-game', root).hidden = false;
  boardPlay.setOrientation(side);
  renderGame();
  startTicker();
  if (g.turn !== side) botMove(); else G.lastTick = performance.now();
}

function leaveGame() {
  const go = () => { stopTicker(); G = null; gameToken++; $('#ch-game', root).hidden = true; $('#ch-setup', root).hidden = false; renderSetup(); };
  if (G && !G.over && G.g.hist.length > 1) {
    openModal({ title: 'Leave this game?', html: '<p>The game is still in progress and will count as a resignation.</p>', actions: [{ label: 'Keep playing', value: false }, { label: 'Resign and leave', value: true, primary: true }] })
      .then(async (v) => { if (v) { await finishGame({ winner: G.color === 'w' ? 'b' : 'w', reason: 'resignation' }, true); go(); } });
  } else go();
}

function gCanPick(sq) {
  if (!G || G.over || G.thinking || G.view !== null || G.g.turn !== G.color) return false;
  const p = G.g.b[sq];
  return !!p && (p < 'a') === (G.color === 'w');
}
function gSelect(sq) {
  G.selected = sq; G.hintArrow = null;
  renderGame();
}
function gMove(from, to) {
  if (!G || G.over || G.thinking || G.g.turn !== G.color) return;
  const cands = G.g.legal().filter((m) => m.from === from && m.to === to);
  G.selected = null;
  if (!cands.length) { sfx('illegal'); renderGame(); return; }
  if (cands.length > 1) {
    openModal({ title: 'Promote to', html: '', dismissible: false,
      actions: ['q', 'r', 'b', 'n'].map((p) => ({ label: pieceGlyph(G.color === 'w' ? p.toUpperCase() : p), value: p, primary: p === 'q' })) })
      .then((p) => playMove(cands.find((m) => m.promo === p) || cands[0]));
    return;
  }
  playMove(cands[0]);
}

function moveSound(m, g) {
  if (g.inCheck()) return 'check';
  if (m.promo) return 'promote';
  if (m.fl & 12) return 'castle';
  return m.cap ? 'capture' : 'move';
}

function playMove(m) {
  const mover = G.g.turn;
  const now = performance.now();
  if (G.tc.base && G.lastTick) G.clocks[mover] = Math.max(0, G.clocks[mover] - (now - G.lastTick) / 1000) + G.tc.inc;
  G.lastTick = now;
  G.g.play(m);
  G.view = null; G.hintArrow = null;
  sfx(moveSound(m, G.g));
  renderGame();
  const out = G.g.outcome();
  if (out) { finishGame(out); return; }
  if (G.g.turn !== G.color) botMove();
}

async function botMove() {
  const tok = G.token;
  G.thinking = true; renderGame();
  const t0 = performance.now();
  let res;
  try { res = await engine.think(G.g.fen(), { depth: G.bot.depth, timeMs: G.bot.timeMs, noise: G.bot.noise, quick: true }); }
  catch { res = null; }
  const wait = 450 - (performance.now() - t0);
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  if (!G || G.token !== tok || G.over) return;
  G.thinking = false;
  if (res && res.best) {
    const sign = G.g.turn === 'w' ? 1 : -1;
    G.evalCp = clampCp(res.score * sign); G.evalMate = res.mate ? res.mate * sign : null;
    const m = G.g.fromUci(res.best);
    if (m) { playMove(m); return; }
  }
  // Engine failed: fall back to any legal move so the game never stalls.
  const legal = G.g.legal();
  if (legal.length) playMove(legal[Math.floor(Math.random() * legal.length)]);
}

function startTicker() {
  stopTicker();
  tickTimer = setInterval(() => {
    if (!G || G.over || !G.tc.base || G.lastTick === null) return;
    const now = performance.now(), turn = G.g.turn;
    G.clocks[turn] = Math.max(0, G.clocks[turn] - (now - G.lastTick) / 1000);
    G.lastTick = now;
    if (G.clocks[turn] <= 0) { finishGame({ winner: turn === 'w' ? 'b' : 'w', reason: 'timeout' }); return; }
    renderClocks();
  }, 200);
}
const stopTicker = () => { if (tickTimer) clearInterval(tickTimer); tickTimer = null; };

function renderClocks() {
  if (!G) return;
  const set = (id, c) => { const el = $(`#${id} .clock`, root); if (el) { el.textContent = G.tc.base ? fmtClock(G.clocks[c]) : ''; el.classList.toggle('low', G.tc.base && G.clocks[c] < 20); el.classList.toggle('active', !G.over && G.g.turn === c && G.view === null); } };
  const opp = G.color === 'w' ? 'b' : 'w';
  const bottom = boardPlay.orientation, top = bottom === 'w' ? 'b' : 'w';
  set('g-bottom', bottom); set('g-top', top);
  void opp;
}

function playerBarHtml(color) {
  const isMe = color === G.color;
  const name = isMe ? 'You' : G.bot.name;
  const elo = isMe ? stats().elo : `~${G.bot.elo}`;
  const caps = capturedBy(G.g.hist, color).map((p) => `<span class="cap ${p < 'a' ? 'white' : 'black'}">${pieceGlyph(p)}</span>`).join('');
  const diff = materialDiff(G.g.hist) * (color === 'w' ? 1 : -1);
  return `<span class="avatar">${isMe ? '🙂' : '🤖'}</span><span class="pname">${esc(name)} <small>${elo}</small></span><span class="caps">${caps}${diff > 0 ? `<b class="adv">+${diff}</b>` : ''}</span><span class="clock"></span>`;
}

function renderGame() {
  if (!G) return;
  const g = G.g, hist = g.hist;
  // which position is displayed?
  let view, last = null;
  if (G.view === null) {
    view = g;
    if (hist.length) { const m = hist[hist.length - 1].m; last = [m.from, m.to]; }
  } else if (G.view < 0) view = snapshot(g.startFen);
  else { view = snapshot(hist[G.view].fen); const m = hist[G.view].m; last = [m.from, m.to]; }
  const live = G.view === null;
  const interactive = live && !G.over && !G.thinking && g.turn === G.color;
  const targets = interactive && G.selected !== null ? legalTargets(g, G.selected) : new Map();
  const arrows = [];
  if (live && G.hintArrow) arrows.push({ from: G.hintArrow[0], to: G.hintArrow[1], color: '#38bdf8' });
  boardPlay.render({
    pieces: view.b, selected: interactive ? G.selected : null, targets, last,
    check: view.inCheck() ? view.ksq[view.turn] : -1, arrows, interactive,
  });
  const bottom = boardPlay.orientation, top = bottom === 'w' ? 'b' : 'w';
  $('#g-top', root).innerHTML = playerBarHtml(top);
  $('#g-bottom', root).innerHTML = playerBarHtml(bottom);
  renderClocks();
  const startBlack = g.startFen.split(' ')[1] === 'b';
  renderMoveList($('#g-moves', root), hist.map((h) => h.san), G.view === null ? hist.length - 1 : G.view, (i) => { G.view = i === hist.length - 1 ? null : i; renderGame(); }, null, startBlack);
  $('#g-live', root).hidden = live;
  $('#g-hint', root).textContent = `Hint (${G.hints})`;
  $('#g-hint', root).disabled = !interactive || G.hints <= 0;
  $('#g-undo', root).disabled = G.thinking || G.over || hist.length < (G.color === g.turn ? 2 : 99) || false;
  $('#g-resign', root).disabled = G.over;
  // status line
  let st;
  if (G.over) st = G.resultText;
  else if (G.thinking) st = `${G.bot.name} is thinking…`;
  else if (!live) st = 'Viewing an earlier position';
  else st = (g.inCheck() ? 'Check! ' : '') + (g.turn === G.color ? 'Your move' : `${G.bot.name} to move`);
  $('#g-status', root).textContent = st;
  setEvalBar($('#ch-game .evalbar', root), G.evalCp, G.evalMate, boardPlay.orientation);
}

function setEvalBar(bar, cp, mate, orientation) {
  if (!bar) return;
  const white = mate ? (mate > 0 ? 100 : 0) : pct(clampCp(cp));
  bar.querySelector('.fill').style.height = (orientation === 'w' ? white : 100 - white) + '%';
  bar.classList.toggle('flipped', orientation === 'b');
  bar.querySelector('span').textContent = fmtEval(cp, mate);
}

async function hint() {
  if (!G || G.hints <= 0 || G.thinking || G.over || G.g.turn !== G.color) return;
  G.hints--; G.thinking = true; renderGame();
  const tok = G.token;
  const res = await engine.think(G.g.fen(), { depth: 4, timeMs: 1200 });
  if (!G || G.token !== tok) return;
  G.thinking = false;
  if (res.best) { const m = G.g.fromUci(res.best); G.hintArrow = [m.from, m.to]; G.selected = null; }
  renderGame();
}

function undo() {
  if (!G || G.thinking || G.over) return;
  const g = G.g;
  if (g.turn !== G.color) return;
  const need = G.color === 'w' ? 2 : 3;
  if (g.hist.length < need) return;
  g.takeBack(); g.takeBack();
  G.rated = false; G.view = null; G.selected = null; G.hintArrow = null; G.lastTick = performance.now();
  renderGame();
}

async function resign() {
  if (!G || G.over) return;
  const v = await openModal({ title: 'Resign?', html: '<p>Resigning counts as a loss.</p>', actions: [{ label: 'Cancel', value: false }, { label: 'Resign', value: true, primary: true }] });
  if (v) finishGame({ winner: G.color === 'w' ? 'b' : 'w', reason: 'resignation' });
}

async function finishGame(out, silent = false) {
  if (!G || G.over) return;
  G.over = true; G.thinking = false; G.token++; stopTicker();
  const iWon = out.winner === G.color, draw = !out.winner;
  const result = draw ? '1/2-1/2' : out.winner === 'w' ? '1-0' : '0-1';
  const whoName = (c) => (c === G.color ? 'You' : G.bot.name);
  G.resultText = draw ? `Draw by ${out.reason}` : `${iWon ? 'You win' : G.bot.name + ' wins'} by ${out.reason}`;
  sfx(draw ? 'draw' : iWon ? 'win' : 'lose');
  renderGame();

  const s = stats();
  let eloDelta = 0, xp = draw ? 10 : iWon ? 25 + Math.round(G.bot.elo / 100) : 5;
  if (G.rated) {
    eloDelta = eloUpdate(s.elo, G.bot.elo, draw ? 0.5 : iWon ? 1 : 0, s.games);
    s.elo = Math.max(100, s.elo + eloDelta); s.peak = Math.max(s.peak, s.elo); s.games++;
    if (draw) s.d++; else if (iWon) s.w++; else s.l++;
    if (iWon && !s.defeated.includes(G.bot.id)) s.defeated.push(G.bot.id);
    saveStats(s);
  }
  // archive
  const g = G.g;
  const entry = {
    id: Date.now().toString(36), date: new Date().toISOString(), white: whoName('w'), black: whoName('b'), botId: G.bot.id, color: G.color,
    result, reason: out.reason, startFen: g.startFen, moves: g.hist.map((h) => g.uci(h.m)), eloDelta: G.rated ? eloDelta : null,
    pgn: g.pgn({ White: whoName('w'), Black: whoName('b'), Result: result }),
  };
  if (g.hist.length) saveArchive([entry, ...archive()]);
  let rewards = addXp(xp);
  if (iWon) { const r2 = addMetric('chessWins', 1); rewards = { claimed: [...rewards.claimed, ...r2.claimed], unlocked: [...rewards.unlocked, ...r2.unlocked] }; }
  updateRatingChip();
  if (silent) return;
  const v = await openModal({
    title: draw ? 'Draw' : iWon ? 'Victory!' : 'Defeat',
    html: `<p>${esc(G.resultText)}.</p><p class="muted">${G.rated ? `Rating ${s.elo} (${eloDelta >= 0 ? '+' : ''}${eloDelta})` : 'Unrated game'} · +${xp} XP</p>`,
    actions: [{ label: 'Close', value: 'close' }, { label: 'Rematch', value: 'rematch' }, { label: 'Analyze game', value: 'analyze', primary: true }],
  });
  rewardToasts(rewards);
  if (v === 'analyze') openReview({ ...entry }, true);
  else if (v === 'rematch') startGame({ botId: G.bot.id, color: G.color === 'w' ? 'b' : 'w', tcId: G.tc.id });
}

// ================================================================= REVIEW / ANALYSIS
function entryToGame(entry) {
  const g = new Chess(entry.startFen);
  for (const u of entry.moves) if (!g.playUci(u)) break;
  return g;
}

async function openReview(entry, fromGame = false) {
  const g = entryToGame(entry);
  const tok = ++gameToken;
  R = { entry, g, moves: g.hist, i: g.hist.length - 1, evals: null, best: null, cls: null, tok, fromGame, done: false };
  showTab('play');
  $('#ch-setup', root).hidden = true; $('#ch-game', root).hidden = true; $('#ch-review', root).hidden = false;
  boardReview.setOrientation(entry.color || 'w');
  $('#r-title', root).textContent = `${entry.white} vs ${entry.black} · ${entry.result}`;
  renderReview();
  await analyze(R);
}

function closeReviewUi() { R = null; gameToken++; $('#ch-review', root).hidden = true; }
function closeReview() {
  closeReviewUi();
  if (G) { $('#ch-game', root).hidden = false; renderGame(); } else { $('#ch-setup', root).hidden = false; renderSetup(); }
}

async function analyze(r) {
  const positions = [r.g.startFen, ...r.moves.map((h) => h.fen)];
  const evals = [], best = [];
  r.evals = evals; r.best = best;
  for (let i = 0; i < positions.length; i++) {
    if (!R || R.tok !== r.tok) return;
    const fen = positions[i], stm = fen.split(' ')[1] === 'w' ? 1 : -1;
    const res = await engine.think(fen, { depth: 3, timeMs: 350 });
    evals.push(clampCp(res.score * stm)); best.push(res.best);
    $('#r-progress', root).textContent = `Analyzing… ${i + 1}/${positions.length}`;
    if (i % 3 === 0 || i === positions.length - 1) renderReview();
  }
  // classify
  const cls = [], loss = [];
  r.moves.forEach((h, i) => {
    const white = h.mover === 'w';
    const before = evals[i], after = evals[i + 1];
    let l = Math.max(0, white ? before - after : after - before);
    const played = r.g.uci(h.m);
    if (played === best[i]) l = 0;
    loss.push(l);
    cls.push(l === 0 ? 'best' : l <= 20 ? 'excellent' : l <= 50 ? 'good' : l <= 110 ? 'inaccuracy' : l <= 250 ? 'mistake' : 'blunder');
  });
  r.cls = cls; r.loss = loss; r.done = true;
  $('#r-progress', root).textContent = 'Analysis complete';
  renderReview();
}

function sideSummary(r, color) {
  const idx = r.moves.map((h, i) => (h.mover === color ? i : -1)).filter((i) => i >= 0);
  if (!idx.length) return null;
  const acpl = idx.reduce((a, i) => a + r.loss[i], 0) / idx.length;
  const acc = Math.max(0, Math.min(100, 103.17 * Math.exp(-0.0043 * acpl) - 3.17));
  const perf = Math.round(Math.max(300, Math.min(2400, 2600 - acpl * 14)) / 25) * 25;
  const count = (k) => idx.filter((i) => r.cls[i] === k).length;
  return { acpl, acc, perf, mistakes: count('mistake'), blunders: count('blunder'), inacc: count('inaccuracy') };
}

function reviewGo(i) {
  if (!R) return;
  R.i = Math.max(-1, Math.min(R.moves.length - 1, i));
  renderReview();
}

function renderReview() {
  if (!R) return;
  const { g, moves, i } = R;
  const fen = i < 0 ? g.startFen : moves[i].fen;
  const view = snapshot(fen);
  const arrows = [];
  const info = $('#r-info', root);
  let retry = false;
  if (i >= 0) {
    const h = moves[i], c = R.cls && R.cls[i];
    const mn = `${Math.floor((i + (g.startFen.split(' ')[1] === 'b' ? 1 : 0)) / 2) + 1}${h.mover === 'w' ? '.' : '...'} ${h.san}`;
    if (c) {
      const meta = CLS[c], bestUci = R.best[i], played = g.uci(h.m);
      let extra = '';
      if (bestUci && bestUci !== played && R.loss[i] > 20) {
        const before = snapshot(i === 0 ? g.startFen : moves[i - 1].fen);
        const bm = before.fromUci(bestUci);
        if (bm) { extra = `<div>Better was <b>${esc(before.toSan(bm))}</b></div>`; if (R.loss[i] > 50) arrows.push({ from: bm.from, to: bm.to, color: '#22c55e' }); }
      }
      info.innerHTML = `<div class="cls" style="color:${meta.color}"><b>${meta.icon}</b> ${esc(mn)} is ${meta.label.toLowerCase() === 'inaccuracy' ? 'an inaccuracy' : 'a ' + meta.label.toLowerCase()}</div><div class="muted small">Eval ${fmtEval(R.evals[i + 1], 0)} · centipawn loss ${Math.round(R.loss[i])}</div>${extra}`;
      retry = R.entry.botId && h.mover === R.entry.color && R.loss[i] > 110;
    } else info.innerHTML = `<div>${esc(mn)}</div><div class="muted small">Analyzing…</div>`;
  } else info.innerHTML = '<div class="muted">Starting position</div>';
  $('#r-retry', root).hidden = !retry;
  const last = i >= 0 ? [moves[i].m.from, moves[i].m.to] : null;
  boardReview.render({ pieces: view.b, selected: null, targets: new Map(), last, check: view.inCheck() ? view.ksq[view.turn] : -1, arrows, interactive: false });
  const startBlack = g.startFen.split(' ')[1] === 'b';
  renderMoveList($('#r-moves', root), moves.map((h) => h.san), i, reviewGo, R.cls, startBlack);
  const ev = R.evals ? (R.evals[i + 1] ?? R.evals[0] ?? 0) : 0;
  setEvalBar($('#ch-review .evalbar', root), i < 0 ? (R.evals?.[0] ?? 0) : ev, null, boardReview.orientation);
  if (R.evals && R.evals.length > 1) {
    $('#r-graph', root).innerHTML = evalGraphSvg(R.evals, i + 1);
    $('#r-graph svg', root).onclick = (e) => { const b = e.currentTarget.getBoundingClientRect(); reviewGo(Math.round(((e.clientX - b.left) / b.width) * (R.evals.length - 1)) - 1); };
  }
  if (R.done) {
    const w = sideSummary(R, 'w'), b = sideSummary(R, 'b');
    const row = (n, s) => (s ? `<tr><td>${esc(n)}</td><td>${s.acc.toFixed(0)}%</td><td>${s.acpl.toFixed(0)}</td><td>${s.inacc}/${s.mistakes}/${s.blunders}</td><td>~${s.perf}</td></tr>` : '');
    $('#r-summary', root).innerHTML = `<table class="sumtable"><tr><th></th><th>Accuracy</th><th>ACPL</th><th>?!/?/??</th><th>Perf.</th></tr>${row(R.entry.white, w)}${row(R.entry.black, b)}</table>`;
  } else $('#r-summary', root).innerHTML = '';
}

function retryFromHere() {
  if (!R || R.i < 0) return;
  const h = R.moves[R.i];
  const fen = R.i === 0 ? R.g.startFen : R.moves[R.i - 1].fen;
  const bot = R.entry.botId;
  closeReviewUi();
  startGame({ botId: bot, color: h.mover, tcId: 'none', fen, tag: 'retry' });
  toast('Retry: find a better move from this position (unrated).');
}

// ================================================================= PUZZLES
let puzzleList = [];
function puzzlesEnter() {
  if (!puzzleList.length) puzzleList = PUZZLES.filter((p) => { try { const g = new Chess(p.fen); return !!g.fromUci(p.best); } catch { return false; } });
  if (!P) pLoad(nextPuzzleIndex(false));
  else pRender();
}
function nextPuzzleIndex(skip) {
  const solved = new Set(stats().solved);
  const order = puzzleList.map((p, i) => i);
  const cur = P ? P.idx : -1;
  const pool = order.filter((i) => i !== cur && !solved.has(puzzleList[i].id));
  const list = pool.length ? pool : order.filter((i) => i !== cur);
  void skip;
  return list.length ? list[Math.floor(Math.random() * list.length)] : cur;
}
function pLoad(idx) {
  if (idx < 0 || !puzzleList[idx]) { $('#p-status', root).textContent = 'No puzzles available.'; return; }
  const pz = puzzleList[idx];
  const g = new Chess(pz.fen);
  P = { idx, pz, g, remaining: pz.mate, selected: null, busy: false, done: false, hintSq: null, failed: false, color: g.turn };
  boardPuzzle.setOrientation(g.turn);
  $('#p-next', root).hidden = true;
  pRender();
}
function pCanPick(sq) { if (!P || P.done || P.busy) return false; const p = P.g.b[sq]; return !!p && (p < 'a') === (P.color === 'w'); }
function pSelect(sq) { P.selected = sq; P.hintSq = null; pRender(); }
async function pMove(from, to) {
  if (!P || P.done || P.busy) return;
  const cands = P.g.legal().filter((m) => m.from === from && m.to === to);
  P.selected = null;
  if (!cands.length) { sfx('illegal'); pRender(); return; }
  let m = cands[0];
  if (cands.length > 1) {
    const p = await openModal({ title: 'Promote to', html: '', dismissible: false, actions: ['q', 'r', 'b', 'n'].map((x) => ({ label: pieceGlyph(P.color === 'w' ? x.toUpperCase() : x), value: x, primary: x === 'q' })) });
    m = cands.find((c) => c.promo === p) || cands[0];
  }
  P.g.play(m); sfx(moveSound(m, P.g));
  P.hintSq = null;
  if (P.g.isCheckmate()) { pSolved(); return; }
  if (P.remaining <= 1) { // wasn't mate: wrong
    pWrong(); return;
  }
  // verify the move keeps a forced mate, then let the defender reply
  P.busy = true; pRender();
  const res = await engine.think(P.g.fen(), { depth: P.remaining * 2 - 1, timeMs: 2500 });
  const stillMating = res.mate !== null && res.mate < 0 && Math.abs(res.mate) <= P.remaining - 1;
  if (!stillMating) { P.busy = false; pWrong(); return; }
  const reply = P.g.fromUci(res.best);
  await new Promise((r) => setTimeout(r, 350));
  P.g.play(reply); sfx(moveSound(reply, P.g));
  P.remaining--; P.busy = false;
  $('#p-status', root).textContent = 'Good! Keep going…';
  pRender();
}
function pWrong() {
  sfx('illegal');
  P.failed = true;
  $('#p-status', root).textContent = 'Not quite. That does not force mate. Retrying…';
  setTimeout(() => { if (!P) return; const keep = P.idx; const failed = true; pLoad(keep); P.failed = failed; $('#p-status', root).textContent = `Try again: ${P.color === 'w' ? 'White' : 'Black'} to move, mate in ${P.pz.mate}`; }, 1100);
}
function pSolved() {
  P.done = true; sfx('correct');
  const s = stats();
  const first = !s.solved.includes(P.pz.id);
  if (first) { s.solved.push(P.pz.id); saveStats(s); }
  const r = addMetric('puzzlesSolved', 1);
  const r2 = first && !P.failed ? addXp(10) : { claimed: [], unlocked: [] };
  rewardToasts({ claimed: [...r.claimed, ...r2.claimed], unlocked: [...r.unlocked, ...r2.unlocked] });
  $('#p-status', root).textContent = `Checkmate! ${first ? '+10 XP' : ''}`;
  $('#p-next', root).hidden = false;
  pRender();
}
function pHint() {
  if (!P || P.done || P.busy) return;
  const m = P.g.fromUci(P.pz.best);
  if (P.g.fen() === P.pz.fen && m) { P.hintSq = m.from; pRender(); }
  else engine.think(P.g.fen(), { depth: P.remaining * 2 - 1, timeMs: 1500 }).then((r) => { const mm = r.best && P.g.fromUci(r.best); if (mm) { P.hintSq = mm.from; pRender(); } });
}
function pRender() {
  if (!P) return;
  const g = P.g, last = g.hist.length ? [g.hist[g.hist.length - 1].m.from, g.hist[g.hist.length - 1].m.to] : null;
  const interactive = !P.done && !P.busy;
  boardPuzzle.render({ pieces: g.b, selected: interactive ? P.selected : null, targets: interactive && P.selected !== null ? legalTargets(g, P.selected) : new Map(), last, check: g.inCheck() ? g.ksq[g.turn] : -1, arrows: [], interactive, hintSq: P.hintSq });
  if (!P.done && !P.failed) $('#p-status', root).textContent = P.busy ? 'Checking…' : `${P.color === 'w' ? 'White' : 'Black'} to move: mate in ${P.remaining}`;
  const solved = stats().solved.length;
  $('#p-meta', root).textContent = `Puzzle ${P.idx + 1} of ${puzzleList.length} · ${solved} solved`;
}

// ================================================================= ARCHIVE
function renderArchive() {
  const items = archive();
  const el = $('#ar-list', root);
  if (!items.length) { el.innerHTML = '<h2>Archive</h2><p class="muted">Finished games appear here. Play a game to get started.</p>'; return; }
  el.innerHTML = `<div class="row-between"><h2>Archive</h2><button class="btn danger small" id="ar-clear">Clear all</button></div>` + items.map((it) => `
    <div class="ar-item" data-id="${it.id}">
      <div class="ar-main"><strong>${esc(it.white)} vs ${esc(it.black)}</strong>
        <span class="chip ${it.result === '1/2-1/2' ? 'draw' : ((it.result === '1-0') === (it.color === 'w')) ? 'win' : 'loss'}">${esc(it.result)}</span>
        <span class="muted small">${new Date(it.date).toLocaleString()} · ${it.moves.length} plies · ${esc(it.reason)}${it.eloDelta !== null && it.eloDelta !== undefined ? ` · Elo ${it.eloDelta >= 0 ? '+' : ''}${it.eloDelta}` : ''}</span></div>
      <div class="btn-row"><button class="btn small primary" data-act="analyze">Analyze</button><button class="btn small" data-act="pgn">Copy PGN</button><button class="btn small" data-act="del">Delete</button></div>
    </div>`).join('');
  el.onclick = async (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.id === 'ar-clear') { if (await openModal({ title: 'Clear archive?', html: '<p>All saved games will be deleted.</p>', actions: [{ label: 'Cancel', value: false }, { label: 'Delete all', value: true, primary: true }] })) { saveArchive([]); renderArchive(); } return; }
    const id = b.closest('.ar-item')?.dataset.id, it = items.find((x) => x.id === id); if (!it) return;
    if (b.dataset.act === 'analyze') openReview(it);
    else if (b.dataset.act === 'pgn') { try { await navigator.clipboard.writeText(it.pgn); toast('PGN copied'); } catch { openModal({ title: 'PGN', html: `<textarea class="pgnbox" readonly>${esc(it.pgn)}</textarea>` }); } }
    else if (b.dataset.act === 'del') { saveArchive(items.filter((x) => x.id !== id)); renderArchive(); }
  };
}

export { sqName };
