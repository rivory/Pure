/* The jump palette: Ctrl/Cmd+K or the "Jump to" button opens a modal list of the page's sections written as SQL (FROM pricing).
 * Arrow keys move, Enter goes there, Escape closes, focus stays inside while it is open and returns where it was.
 * It is an extra on top of the dock and is only built when JavaScript runs. */

import { toggleMotion } from '../world/motion.js';

const ENTRIES = [
  { name: 'how_it_works', desc: 'Watch the rows move', href: '#how' },
  { name: 'try_it', desc: 'Four previews', href: '#try' },
  { name: 'faq', desc: 'Safety, offline, Windows', href: '#faq' },
  { name: 'roadmap', desc: 'What ships when', href: '#roadmap' },
  { name: 'pricing', desc: 'Simple plans', href: '#pricing' },
  { name: 'top', desc: 'Back to the start', href: '#top' },
  { name: 'github', desc: 'Follow progress', href: 'https://github.com/rivory/Pure' },
  { name: 'motion', desc: 'Turn motion on or off', verb: 'SET', run: toggleMotion }
];

const el = (tag, props = {}, ...children) => {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) node.setAttribute(k, v);
  node.append(...children);
  return node;
};
const kbd = (key) => el('kbd', {}, key);

export function startPalette() {
  if (typeof HTMLDialogElement !== 'function') return;
  let shown = [];
  let active = 0;
  let back = null;

  const input = el('input', { type: 'text', role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'pal-list', 'aria-autocomplete': 'list', 'aria-label': 'Section to jump to', placeholder: 'section', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
  const list = el('ul', { id: 'pal-list', class: 'pal__list', role: 'listbox', 'aria-label': 'Sections' });
  const none = el('p', { class: 'pal__none', role: 'status' }, '0 rows');
  const dialog = el('dialog', { class: 'pal', 'aria-label': 'Jump to a section' },
    el('div', { class: 'pal__q' }, el('span', { class: 'pal__sql', 'aria-hidden': 'true' }, 'SELECT *'), input),
    list, none,
    el('p', { class: 'pal__hint' },
      el('span', {}, kbd('↑'), kbd('↓'), ' move'),
      el('span', {}, kbd('Enter'), ' go'),
      el('span', {}, kbd('Esc'), ' close')));
  const hint = el('button', { type: 'button', class: 'jump', 'aria-haspopup': 'dialog', 'aria-keyshortcuts': 'Control+K Meta+K' }, 'Jump to', el('kbd', {}, /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘K' : 'Ctrl K'));
  document.body.append(hint, dialog);

  function select(i) {
    if (!shown.length) { input.removeAttribute('aria-activedescendant'); return; }
    active = (i + shown.length) % shown.length;
    [...list.children].forEach((li, k) => li.setAttribute('aria-selected', String(k === active)));
    input.setAttribute('aria-activedescendant', 'pal-o' + active);
    list.children[active].scrollIntoView({ block: 'nearest' });
  }

  function render() {
    const q = input.value.trim().toLowerCase().replace(/^from\s*/, '').replace(/\s+/g, '_');
    shown = ENTRIES.filter((e) => (e.name + ' ' + e.desc.toLowerCase()).includes(q));
    list.replaceChildren(...shown.map((e, i) => el('li', { role: 'option', id: 'pal-o' + i, 'data-i': i },
      el('span', { class: 'pal__from' }, e.verb || 'FROM'), el('span', { class: 'pal__name' }, e.name), el('span', { class: 'pal__desc' }, e.desc))));
    none.hidden = shown.length > 0;
    select(0);
  }

  function open() {
    if (dialog.open || document.querySelector('dialog[open]')) return;
    back = document.activeElement;
    input.value = '';
    render();
    dialog.showModal();
    input.focus();
  }

  function go(entry) {
    if (entry.run) { dialog.close(); entry.run(); return; } // a setting: focus goes back where it was
    back = null; // the destination takes focus, not the control that opened the palette
    dialog.close();
    if (!entry.href.startsWith('#')) { window.location.assign(entry.href); return; }
    const target = document.querySelector(entry.href);
    if (!target) return;
    if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
    target.focus({ preventScroll: true });
    if (window.location.hash === entry.href) target.scrollIntoView();
    else window.location.hash = entry.href;
  }

  hint.addEventListener('click', open);
  input.addEventListener('input', render);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); select(active + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); select(active - 1); }
    else if (e.key === 'Home') { e.preventDefault(); select(0); }
    else if (e.key === 'End') { e.preventDefault(); select(shown.length - 1); }
    else if (e.key === 'Enter') { e.preventDefault(); if (shown[active]) go(shown[active]); }
    else if (e.key === 'Tab') e.preventDefault(); // one control inside: focus stays on it
  });
  list.addEventListener('click', (e) => {
    const li = e.target.closest('[data-i]');
    if (li) go(shown[Number(li.getAttribute('data-i'))]);
  });
  list.addEventListener('pointermove', (e) => {
    const li = e.target.closest('[data-i]');
    if (li) select(Number(li.getAttribute('data-i')));
  });
  list.addEventListener('mousedown', (e) => e.preventDefault()); // the input keeps focus
  dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); }); // the backdrop
  dialog.addEventListener('close', () => {
    if (back && document.contains(back) && back !== document.body) back.focus({ preventScroll: true });
    back = null;
  });

  // No single-key shortcut: one that cannot be turned off fails WCAG 2.1.4.
  document.addEventListener('keydown', (e) => {
    const k = e.key.toLowerCase();
    if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && k === 'k') { e.preventDefault(); open(); }
  });
}
