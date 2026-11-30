// Dependency-free tests: node tests/run.mjs
import { Chess, perft, START_FEN } from '../js/chess-core.js';
import { think, BOTS } from '../js/engine.js';
import { PUZZLES } from '../js/puzzles.js';
import assert from 'node:assert/strict';

let failed = 0;
const check = (name, fn) => { try { fn(); console.log('PASS', name); } catch (e) { failed++; console.log('FAIL', name, '-', e.message); } };

const PERFT = [
  ['startpos d4', START_FEN, 4, 197281],
  ['kiwipete d3', 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1', 3, 97862],
  ['endgame (ep, pins) d4', '8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1', 4, 43238],
  ['promotions d3', 'r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1', 3, 9467],
  ['position 5 d3', 'rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8', 3, 62379],
];
for (const [n, fen, d, exp] of PERFT) check('perft ' + n, () => assert.equal(perft(new Chess(fen), d), exp));

check('SAN and checkmate detection', () => {
  const g = new Chess();
  for (const u of ['f2f3', 'e7e5', 'g2g4', 'd8h4']) g.playUci(u);
  assert.equal(g.hist.map((h) => h.san).join(' '), 'f3 e5 g4 Qh4#');
  assert.equal(g.outcome().winner, 'b');
});
check('castling, take-back and FEN round trip', () => {
  const g = new Chess();
  for (const u of ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1c4', 'g8f6', 'e1g1']) g.playUci(u);
  assert.equal(g.hist[g.hist.length - 1].san, 'O-O');
  const fen = g.fen(); g.takeBack(); g.playUci('e1g1'); assert.equal(g.fen(), fen);
});
check('insufficient material and stalemate', () => {
  assert.equal(new Chess('8/8/8/4k3/8/8/8/4K1B1 w - - 0 1').outcome().reason, 'insufficient material');
  assert.equal(new Chess('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1').outcome().reason, 'stalemate');
});
check('engine finds mate in one', () => {
  const r = think('6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1', { depth: 3, timeMs: 1000 });
  assert.equal(r.best, 'a1a8'); assert.equal(r.mate, 1);
});
check('engine wins a hanging queen', () => {
  const r = think('rnb1kbnr/pppp1ppp/8/4p3/4q3/3P4/PPP1PPPP/RNBQKBNR w KQkq - 0 1', { depth: 3, timeMs: 1000 });
  assert.equal(r.best, 'd3e4');
});
check('bots always return legal moves', () => {
  for (const bot of BOTS.slice(0, 5)) {
    const g = new Chess();
    for (let i = 0; i < 10 && !g.outcome(); i++) { const r = think(g.fen(), { ...bot, timeMs: 200 }); assert.ok(g.playUci(r.best), bot.name + ' illegal ' + r.best); }
  }
});
check('every puzzle is a real forced mate', () => {
  assert.ok(PUZZLES.length >= 10);
  for (const p of PUZZLES) {
    const r = think(p.fen, { depth: p.mate * 2 + 1, timeMs: 4000 });
    assert.equal(r.mate, p.mate, p.id);
    assert.ok(new Chess(p.fen).fromUci(p.best), p.id + ' best move legal');
  }
});

process.exit(failed ? 1 : 0);
