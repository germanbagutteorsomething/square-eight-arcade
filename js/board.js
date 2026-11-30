// Interactive chess board (DOM + SVG overlay). Click-to-move and drag-and-drop.
import { sqName } from './chess-core.js';

const GLYPH = { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' };
export const pieceGlyph = (p) => GLYPH[p.toLowerCase()] + '︎';

export const BOARD_THEMES = {
  tournament: { name: 'Tournament', light: '#ebecd0', dark: '#739552' },
  walnut:     { name: 'Walnut',     light: '#e8d0aa', dark: '#a5714a' },
  slate:      { name: 'Slate',      light: '#dfe3e8', dark: '#6b7f94' },
  midnight:   { name: 'Midnight Obsidian', light: '#6e7791', dark: '#2a2f45', unlock: 'board-midnight' },
  royal:      { name: 'Royal Emerald & Gold', light: '#f1e2a8', dark: '#1f6f55', unlock: 'board-royal' },
};

export class Board {
  /**
   * @param {HTMLElement} root
   * @param {{onSelect:(sq:number|null)=>void,onMove:(from:number,to:number)=>void,canPick:(sq:number)=>boolean}} cb
   */
  constructor(root, cb) {
    this.root = root; this.cb = cb;
    this.orientation = 'w';
    this.state = null;
    this.drag = null;
    root.classList.add('board');
    root.innerHTML = '<div class="grid"></div><svg class="overlay" viewBox="0 0 8 8" preserveAspectRatio="none"></svg>';
    this.grid = root.querySelector('.grid');
    this.svg = root.querySelector('svg');
    this.svg.innerHTML = `<defs><marker id="ah-${root.id || 'b'}" viewBox="0 0 10 10" refX="6" refY="5" markerWidth="3.2" markerHeight="3.2" orient="auto"><path d="M0 0L10 5L0 10z" fill="context-stroke"/></marker></defs><g class="arrows"></g>`;
    this.arrowsG = this.svg.querySelector('.arrows');
    this.markerId = `ah-${root.id || 'b'}`;
    this.grid.addEventListener('pointerdown', (e) => this.onDown(e));
    window.addEventListener('pointermove', (e) => this.onMoveDrag(e));
    window.addEventListener('pointerup', (e) => this.onUp(e));
    window.addEventListener('pointercancel', () => this.cancelDrag());
  }

  setTheme(key) {
    const t = BOARD_THEMES[key] || BOARD_THEMES.tournament;
    this.root.style.setProperty('--sq-light', t.light);
    this.root.style.setProperty('--sq-dark', t.dark);
  }
  flip() { this.orientation = this.orientation === 'w' ? 'b' : 'w'; if (this.state) this.render(this.state); }
  setOrientation(o) { this.orientation = o; if (this.state) this.render(this.state); }

  // position of a square in grid terms (0..7 col,row from top-left)
  colRow(sq) {
    const f = sq & 7, r = sq >> 3;
    return this.orientation === 'w' ? [f, 7 - r] : [7 - f, r];
  }

  /**
   * state: { pieces:Array(64), selected, targets:Map<number,boolean>, last:[from,to]|null,
   *          check:number, arrows:[{from,to,color}], interactive:boolean, hintSq:number|null }
   */
  render(state) {
    this.state = state;
    const frag = document.createDocumentFragment();
    const order = [];
    for (let row = 0; row < 8; row++) for (let col = 0; col < 8; col++) {
      const f = this.orientation === 'w' ? col : 7 - col;
      const r = this.orientation === 'w' ? 7 - row : row;
      order.push({ sq: r * 8 + f, row, col });
    }
    for (const { sq, row, col } of order) {
      const el = document.createElement('div');
      const f = sq & 7, r = sq >> 3;
      el.className = 'sq ' + (((f + r) & 1) ? 'light' : 'dark');
      el.dataset.sq = sq;
      if (state.last && (state.last[0] === sq || state.last[1] === sq)) el.classList.add('last');
      if (state.selected === sq) el.classList.add('selected');
      if (state.check === sq) el.classList.add('in-check');
      if (state.hintSq === sq) el.classList.add('hint');
      if (state.targets && state.targets.has(sq)) el.classList.add(state.targets.get(sq) ? 'target-cap' : 'target');
      if (col === 0) { const n = document.createElement('i'); n.className = 'coord rank'; n.textContent = (r + 1); el.appendChild(n); }
      if (row === 7) { const n = document.createElement('i'); n.className = 'coord file'; n.textContent = 'abcdefgh'[f]; el.appendChild(n); }
      const p = state.pieces[sq];
      if (p) {
        const pe = document.createElement('span');
        pe.className = 'piece ' + (p < 'a' ? 'white' : 'black');
        pe.textContent = pieceGlyph(p);
        pe.dataset.sq = sq;
        if (this.drag && this.drag.from === sq && this.drag.active) pe.style.opacity = '0.25';
        el.appendChild(pe);
      }
      frag.appendChild(el);
    }
    this.grid.replaceChildren(frag);
    this.drawArrows(state.arrows || []);
  }

  drawArrows(arrows) {
    this.arrowsG.innerHTML = '';
    for (const a of arrows) {
      const [c1, r1] = this.colRow(a.from), [c2, r2] = this.colRow(a.to);
      const x1 = c1 + 0.5, y1 = r1 + 0.5, x2 = c2 + 0.5, y2 = r2 + 0.5;
      const len = Math.hypot(x2 - x1, y2 - y1) || 1, sh = 0.28;
      const ln = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      ln.setAttribute('x1', x1); ln.setAttribute('y1', y1);
      ln.setAttribute('x2', x2 - ((x2 - x1) / len) * sh); ln.setAttribute('y2', y2 - ((y2 - y1) / len) * sh);
      ln.setAttribute('stroke', a.color || '#f59e0b'); ln.setAttribute('stroke-width', '0.17');
      ln.setAttribute('stroke-linecap', 'round'); ln.setAttribute('opacity', '0.85');
      ln.setAttribute('marker-end', `url(#${this.markerId})`);
      this.arrowsG.appendChild(ln);
    }
  }

  // ---------- pointer handling ----------
  sqFromEvent(e) {
    const el = document.elementFromPoint(e.clientX, e.clientY);
    const s = el && el.closest && el.closest('.sq');
    return s ? +s.dataset.sq : null;
  }
  onDown(e) {
    if (!this.state || !this.state.interactive || e.button > 0) return;
    const sq = this.sqFromEvent(e);
    if (sq === null) return;
    const { selected, targets } = this.state;
    if (selected !== null && selected !== sq && targets && targets.has(sq)) {
      this.cb.onMove(selected, sq);
      return;
    }
    if (this.cb.canPick(sq)) {
      this.cb.onSelect(sq === selected ? sq : sq);
      this.drag = { from: sq, active: false, startX: e.clientX, startY: e.clientY, ghost: null };
      e.preventDefault();
    } else {
      this.cb.onSelect(null);
    }
  }
  onMoveDrag(e) {
    const d = this.drag; if (!d) return;
    if (!d.active) {
      if (Math.hypot(e.clientX - d.startX, e.clientY - d.startY) < 6) return;
      d.active = true;
      const src = this.grid.querySelector(`.piece[data-sq="${d.from}"]`);
      if (!src) { this.drag = null; return; }
      const ghost = src.cloneNode(true);
      ghost.classList.add('drag-ghost');
      const size = this.grid.clientWidth / 8;
      ghost.style.width = ghost.style.height = size + 'px';
      ghost.style.fontSize = size * 0.82 + 'px';
      document.body.appendChild(ghost);
      d.ghost = ghost; d.size = size;
      src.style.opacity = '0.25';
    }
    d.ghost.style.left = e.clientX - d.size / 2 + 'px';
    d.ghost.style.top = e.clientY - d.size / 2 + 'px';
  }
  onUp(e) {
    const d = this.drag; if (!d) return;
    this.drag = null;
    if (d.ghost) d.ghost.remove();
    if (d.active) {
      const to = this.sqFromEvent(e);
      if (to !== null && to !== d.from) this.cb.onMove(d.from, to);
      else if (this.state) this.render(this.state);
    }
  }
  cancelDrag() {
    const d = this.drag; this.drag = null;
    if (d && d.ghost) d.ghost.remove();
    if (this.state) this.render(this.state);
  }
}
export { sqName };
