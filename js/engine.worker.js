// Module Web Worker wrapper around engine.js
import { think } from './engine.js';

self.onmessage = (e) => {
  const { id, fen, opts } = e.data;
  try {
    self.postMessage({ id, result: think(fen, opts) });
  } catch (err) {
    self.postMessage({ id, error: String(err && err.message ? err.message : err) });
  }
};
