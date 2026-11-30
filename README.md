# SquareEight Arcade

A browser arcade with a shared profile (XP, levels, daily challenges, unlockables). It is a **static site with no build step and no runtime dependencies**, so it works on GitHub Pages as-is, and offline once loaded.

## What works today

**Chess** (fully playable)
- 8 bot opponents (~300 to ~2000 Elo-ish) running a custom alpha-beta engine in a Web Worker
- Click or drag to move, legal-move hints, promotion picker, last-move and check highlights, flip board
- Time controls (3+2, 5+0, 10+0, 15+10), hints (3 per game), undo (makes the game unrated)
- Elo rating, defeated-bot tracking, XP rewards
- **Game analysis**: every position is searched, each move is classified (best / excellent / good / inaccuracy / mistake / blunder), with an evaluation graph, accuracy, ACPL and a performance estimate. "Retry from here" restarts from the position before one of your mistakes
- 39 mate puzzles (mate in 1 and 2). Each one was verified by the engine, and the test suite re-checks them
- Archive of your last 50 games with PGN export

**Arcade**
- Deterministic daily challenges (same for everyone each day, auto-claimed), XP levels, and an unlock locker (Midnight and Royal board themes apply to Chess)
- Procedural Web Audio sound effects (no audio files), PWA install, offline support via a service worker, fullscreen

## Roadmap
Cork7 Alpine Ski, Pool 2.0, Metro Heist 2.0 and Apex Drift 3D are listed in the hub as "coming soon". Their daily challenges are already scheduled.

## Run locally
```bash
python3 -m http.server 8000   # or any static file server
# open http://localhost:8000
```
ES modules and the module worker require serving over http(s); opening `index.html` from `file://` will not work.

## Tests
```bash
node tests/run.mjs
```
Checks the rules engine against known perft counts (start position, Kiwipete, en passant/pin positions, promotions), SAN and result detection, engine tactics, and that every puzzle is a real forced mate. `tests/browser.html` is an in-browser end-to-end test (clicks, drag, bot reply, resign, analysis).

## Deploy to GitHub Pages
1. Repo **Settings → Pages → Build and deployment → Source: GitHub Actions**.
2. Push to `main`. The workflow in `.github/workflows/pages.yml` runs the tests, then publishes the site.

(Alternatively choose "Deploy from a branch → main / root". The site is plain static files.) All asset paths are relative, so it works under `https://<user>.github.io/<repo>/`.

## Layout
```
index.html, css/style.css
js/main.js         router, hub, header controls
js/arcade.js       XP, daily challenges, unlockables, storage
js/chess-core.js   rules engine (move generation, SAN, PGN, results)
js/engine.js       search + bot definitions   js/engine.worker.js  worker wrapper
js/chess-ui.js     chess workspace   js/board.js  board widget   js/puzzles.js  puzzle data
js/sound.js, js/ui.js, sw.js, manifest.webmanifest
```
