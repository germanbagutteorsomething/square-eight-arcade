// App shell: hash router, arcade hub, PWA install, sound/fullscreen controls.
import { GAMES, UNLOCKABLES, dailyChallenges, progressOf, getState, onChange, levelInfo, isUnlocked, getPref, setPref, resetAll } from './arcade.js';
import { setSoundEnabled } from './sound.js';
import { $, $$, esc, openModal } from './ui.js';
import * as chess from './chess-ui.js';

const views = { hub: $('#view-hub'), chess: $('#view-chess'), soon: $('#view-soon') };
let chessMounted = false;

// ---------------------------------------------------------------- header
function renderXp() {
  const li = levelInfo();
  $('#xpchip').innerHTML = `<span>Lv ${li.level}</span><span class="bar"><i style="width:${li.pct}%"></i></span><span>${li.xp} XP</span>`;
}

// ---------------------------------------------------------------- hub
function renderHub() {
  const st = getState();
  const chessStats = (() => { try { return JSON.parse(localStorage.getItem('sq8_chess_v2')) || {}; } catch { return {}; } })();
  const challenges = dailyChallenges();
  const li = levelInfo();
  views.hub.innerHTML = `
    <div class="hero">
      <div><h1>SquareEight Arcade</h1><p class="muted">Five games, one profile. Everything runs in your browser and your progress stays on this device.</p></div>
      <div class="lvl"><div class="lvl-n">Level ${li.level}</div><div class="bar big"><i style="width:${li.pct}%"></i></div><div class="muted small">${li.xp} / ${li.hi} XP to level ${li.level + 1}</div></div>
    </div>

    <h2>Games</h2>
    <div class="cards">${GAMES.map((g) => `
      <a class="card game ${g.ready ? '' : 'soon'}" href="#/${g.ready ? g.id : 'soon/' + g.id}">
        <div class="card-icon">${g.icon}</div>
        <div class="card-body"><h3>${esc(g.name)} ${g.ready ? '' : '<span class="badge">Coming soon</span>'}</h3>
          <div class="muted small">${esc(g.tag)}</div><p>${esc(g.blurb)}</p>
          ${g.id === 'chess' ? `<div class="stat-row"><span>Elo <b>${chessStats.elo ?? 1000}</b></span><span>Puzzles <b>${(chessStats.solved || []).length}</b></span><span>Bots beaten <b>${(chessStats.defeated || []).length}/8</b></span></div>` : ''}
        </div>
      </a>`).join('')}</div>

    <div class="two-col">
      <div class="panel"><div class="row-between"><h2>Daily challenges</h2><span class="muted small">${esc(st.daily.date)}</span></div>
        ${challenges.map((c) => {
          const game = GAMES.find((g) => g.id === c.game), done = !!st.daily.claimed[c.id], prog = progressOf(c);
          return `<div class="chal ${done ? 'done' : ''} ${game.ready ? '' : 'locked'}">
            <span class="chal-icon">${game.icon}</span>
            <div class="chal-main"><div>${esc(c.title)}${game.ready ? '' : ' <span class="badge">soon</span>'}</div>
              <div class="bar"><i style="width:${Math.round((prog / c.target) * 100)}%"></i></div></div>
            <div class="chal-xp">${done ? '✓' : `+${c.xp}`}<small> XP</small></div></div>`;
        }).join('')}
        <p class="muted small">Challenges are the same for everyone each day and reset at midnight. Rewards are claimed automatically.</p>
      </div>
      <div class="panel"><h2>Unlockables</h2>
        <div class="locker">${UNLOCKABLES.map((u) => {
          const ok = isUnlocked(u.id), game = GAMES.find((g) => g.id === u.game);
          return `<div class="lock ${ok ? 'ok' : ''}"><span>${ok ? '✓' : '🔒'}</span><div><div>${esc(u.name)}</div><small class="muted">${esc(game.name)} · ${u.xp} XP${u.game !== 'chess' ? ' · arrives with the game' : ok ? ' · pick it in Chess → Board' : ''}</small></div></div>`;
        }).join('')}</div>
      </div>
    </div>
    <p class="foot muted small"><button class="linkbtn" id="btn-reset">Reset all progress</button></p>`;
  const rb = $('#btn-reset');
  if (rb) rb.onclick = async () => {
    if (await openModal({ title: 'Reset everything?', html: '<p>This deletes XP, ratings, puzzle progress and your game archive on this device.</p>', actions: [{ label: 'Cancel', value: false }, { label: 'Reset', value: true, primary: true }] })) { resetAll(); location.reload(); }
  };
}

function renderSoon(id) {
  const g = GAMES.find((x) => x.id === id) || GAMES[1];
  views.soon.innerHTML = `<div class="panel center narrow"><div class="big-icon">${g.icon}</div><h2>${esc(g.name)}</h2><p>${esc(g.blurb)}</p>
    <p class="muted">This game is not ready yet. Its daily challenges are already in the schedule and will start counting once it ships.</p>
    <a class="btn primary" href="#/chess">Play Chess instead</a> <a class="btn" href="#/">Back to arcade</a></div>`;
}

// ---------------------------------------------------------------- router
function route() {
  const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  const [a, b] = parts;
  for (const v of Object.values(views)) v.hidden = true;
  $$('.topnav a').forEach((l) => l.classList.toggle('active', l.dataset.nav === (a === 'chess' ? 'chess' : !a ? 'hub' : '')));
  if (a === 'chess') {
    views.chess.hidden = false;
    if (!chessMounted) { chess.mount(views.chess); chessMounted = true; }
    chess.show(['puzzles', 'archive'].includes(b) ? b : 'play');
  } else if (a === 'soon') {
    renderSoon(b); views.soon.hidden = false;
  } else {
    renderHub(); views.hub.hidden = false;
  }
  document.title = a === 'chess' ? 'Chess · SquareEight Arcade' : 'SquareEight Arcade';
}

// ---------------------------------------------------------------- controls
function setupControls() {
  const snd = $('#btn-sound');
  const apply = () => { const on = getPref('sound', true); setSoundEnabled(on); snd.textContent = on ? '🔊' : '🔇'; };
  snd.onclick = () => { setPref('sound', !getPref('sound', true)); apply(); };
  apply();

  const fs = $('#btn-fs');
  fs.onclick = () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(() => document.body.classList.toggle('fake-fs'));
    else document.body.classList.toggle('fake-fs');
  };
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape') document.body.classList.remove('fake-fs'); });

  const net = $('#net');
  const updNet = () => { net.textContent = navigator.onLine ? '' : 'Offline'; net.classList.toggle('off', !navigator.onLine); };
  window.addEventListener('online', updNet); window.addEventListener('offline', updNet); updNet();

  let deferred = null;
  const inst = $('#btn-install');
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e; inst.hidden = false; });
  inst.onclick = async () => { if (!deferred) return; deferred.prompt(); await deferred.userChoice; deferred = null; inst.hidden = true; };
}

onChange(() => { renderXp(); if (!views.hub.hidden) renderHub(); });
setupControls();
renderXp();
window.addEventListener('hashchange', route);
route();

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch(() => { /* offline support is optional */ });
}
