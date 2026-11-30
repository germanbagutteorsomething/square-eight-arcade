// Small shared UI helpers: toasts and modal dialogs.
import { play } from './sound.js';

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function toast(message, kind = 'info') {
  const host = $('#toasts');
  if (!host) return;
  const el = document.createElement('div');
  el.className = 'toast ' + kind;
  el.textContent = message;
  host.appendChild(el);
  if (kind === 'reward') play('toast');
  setTimeout(() => el.classList.add('out'), 3600);
  setTimeout(() => el.remove(), 4000);
}

export function rewardToasts({ claimed = [], unlocked = [] } = {}) {
  for (const c of claimed) toast(`Daily challenge complete: ${c.title}  +${c.xp} XP`, 'reward');
  for (const u of unlocked) toast(`Unlocked: ${u.name}`, 'reward');
}

/**
 * Show a modal. actions: [{label, value, primary?}]. Resolves with the chosen value (or null if dismissed).
 */
export function openModal({ title, html = '', actions = [{ label: 'OK', value: true, primary: true }], dismissible = true }) {
  return new Promise((resolve) => {
    const back = document.createElement('div');
    back.className = 'modal-back';
    back.innerHTML = `<div class="modal" role="dialog" aria-modal="true"><h3>${esc(title)}</h3><div class="modal-body">${html}</div><div class="modal-actions"></div></div>`;
    const acts = $('.modal-actions', back);
    const close = (v) => { back.remove(); document.removeEventListener('keydown', onKey); resolve(v); };
    const onKey = (e) => { if (e.key === 'Escape' && dismissible) close(null); };
    actions.forEach((a) => {
      const b = document.createElement('button');
      b.className = 'btn' + (a.primary ? ' primary' : '');
      b.textContent = a.label;
      b.onclick = () => close(a.value);
      acts.appendChild(b);
    });
    if (dismissible) back.addEventListener('pointerdown', (e) => { if (e.target === back) close(null); });
    document.addEventListener('keydown', onKey);
    document.body.appendChild(back);
    const first = $('.btn.primary', back) || $('.btn', back);
    first && first.focus();
    back.__close = close;
  });
}
