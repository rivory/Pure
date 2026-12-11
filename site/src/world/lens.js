/* "Every row shows where it came from." Beside each demo stand the tables its SQL reads. Typing raises a table
 * as it is named, a result lights the rows it was built from and sinks the rest, and pointing at (or tabbing to)
 * a result row draws threads from its source rows into it. The demo windows stay as they are: this file only
 * watches them, and asks the engine which rows each result came from. */
import { project, plate } from './depth.js';
import { motionOn, onMotion } from './motion.js';

const COLS = { customers: 1, orders: 3, payments: 2, shipments: 2, products: 1 };
const RESULT_TABLES = ['Query result', 'Result of the last step', 'Proposed credits'];
const FIRST = { ask: ['customers', 'orders'], flow: ['shipments', 'orders', 'customers'], sql: ['orders'], review: ['orders', 'payments', 'shipments'] };

export function startLenses() {
  const Sim = window.PureSim, P = window.Pure;
  if (!Sim || !P || !document.createElement('canvas').getContext('2d')) return;
  document.querySelectorAll('.station').forEach((station) => {
    const demo = station.querySelector('[data-demo]');
    if (demo) lens(station, demo, demo.dataset.demo, Sim, P);
  });
}

function lens(station, demo, name, Sim, P) {
  const canvas = document.createElement('canvas');
  canvas.className = 'station__depth';
  canvas.setAttribute('aria-hidden', 'true');
  const pad = document.createElement('div');
  pad.className = 'lens';
  const say = document.createElement('p');
  say.className = 'lens__say';
  say.setAttribute('role', 'status');
  pad.append(say);
  station.querySelector('.station__copy').append(pad);
  station.prepend(canvas);
  station.classList.add('is-lensed');
  const ctx = canvas.getContext('2d');

  const css = getComputedStyle(document.documentElement);
  const v = (n) => css.getPropertyValue(n).trim();
  const TINT = { customers: v('--ps-cust'), orders: v('--color-ink'), payments: v('--ps-sales'), shipments: v('--ps-cat'), products: v('--color-ink-2') };
  const C = { ink: v('--color-ink'), ink2: v('--color-ink-2'), card: v('--color-paper-3'), ok: v('--ps-ok'), err: v('--ps-err'), warn: v('--ps-warn') };
  const MONO = v('--font-mono');

  const DB = Sim.data();
  const text = {
    customers: (r) => r[1], orders: (r) => `#${r[0]} ${r[2]}`, payments: (r) => `${Math.round(r[2])} ${r[3]}`,
    shipments: (r) => `#${r[1]} ${r[2]}`, products: (r) => r[1]
  };
  const cards = [];
  const byKey = new Map();
  const add = (t, key, label, data) => {
    const c = { t, key, label, data, cur: { x: 0, y: 0, z: 700, w: 120, h: 22, a: 0, lit: 0 }, to: null };
    cards.push(c);
    byKey.set(key, c);
    return c;
  };
  Object.keys(COLS).forEach((t) => DB[t].forEach((r) => add(t, `${t}:${r[0]}`, text[t](r), r)));

  let active = FIRST[name];
  let result = null; // the engine's answer: rows, and for each the keys it came from
  let lit = null; // keys in use, or null for "all of them"
  let focus = null; // { keys, tr }
  let bad = false;
  let packets = [];
  let staged = '';
  let seenRows = '';
  let pending = null; // an answer waiting for its table to be drawn, so its rows have somewhere to land
  const view = { cx: 0, cy: 0, s: 1, yaw: 0, pitch: 0.1 };
  let W = 0, H = 0, dpr = 1, rect = null, flip = false, narrow = false;
  let pointer = { x: 0, y: 0 };
  let goalS = 1;

  /* a row and everything its keys lead to */
  function kinOf(key) {
    const [t, id] = key.split(':');
    const keys = [key];
    const order = t === 'orders' ? DB.orders.find((o) => o[0] === +id) : null;
    if (order) {
      keys.push(`customers:${order[1]}`);
      DB.payments.filter((p) => p[1] === order[0]).forEach((p) => keys.push(`payments:${p[0]}`));
      DB.shipments.filter((s) => s[1] === order[0]).forEach((s) => keys.push(`shipments:${s[0]}`));
    }
    return keys;
  }

  function words(keys) {
    const n = {};
    keys.forEach((k) => { const t = k.split(':')[0]; n[t] = (n[t] || 0) + 1; });
    const list = Object.entries(n).map(([t, c]) => `${c} ${c === 1 ? t.slice(0, -1) : t}`);
    return list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`;
  }

  function caption() {
    if (bad) say.textContent = 'That did not run. No rows were read.';
    else if (focus) say.textContent = `This row came from ${words(focus.keys)}.`;
    else if (name === 'review') say.textContent = staged ? `Your edit reaches ${words(lit)}.` : 'Edit a cell, or point at a row to see what hangs off it.';
    else if (result && !result.rows.length) say.textContent = 'No rows matched.';
    else if (result && lit) say.textContent = `${result.rows.length} result ${result.rows.length === 1 ? 'row' : 'rows'}, built from ${words(lit)}. Point at one to trace it.`;
    else say.textContent = `Standing by: ${active.join(', ')}.`;
  }

  /* ---------- where everything goes ---------- */
  function layout() {
    const on = Object.keys(COLS).filter((t) => active.includes(t));
    const n = on.reduce((s, t) => s + COLS[t], 0) || 1;
    const colW = n > 5 ? 104 : n > 2 ? 128 : 160;
    const per = (t) => Math.ceil(cards.filter((c) => c.t === t && !c.tone).length / COLS[t]);
    const tall = Math.max(1, ...on.map(per));
    goalS = rect ? Math.min(rect.w / (n * colW + 110), rect.h / (tall * 27 + 70), 1.2) : 1;
    let x = -(n * colW) / 2;
    Object.keys(COLS).forEach((t) => {
      const list = cards.filter((c) => c.t === t && !c.tone);
      const added = cards.filter((c) => c.t === t && c.tone);
      const rows = Math.ceil(list.length / COLS[t]);
      const risen = on.includes(t);
      list.forEach((c, i) => {
        const col = Math.floor(i / rows);
        const to = risen
          ? { x: x + col * colW + colW / 2, y: ((i % rows) - (tall - 1) / 2) * 27, z: 0, w: colW - 8, h: 23, a: 0.85, lit: 0 }
          : { x: (Object.keys(COLS).indexOf(t) - 2) * 190, y: ((i % rows) - rows / 2) * 24, z: 650, w: 120, h: 20, a: 0.03, lit: 0 };
        if (risen && lit) {
          if (lit.includes(c.key)) Object.assign(to, { z: -30, a: 1, lit: 1 });
          else Object.assign(to, { z: 60, a: 0.25 });
        }
        if (risen && focus) {
          if (focus.keys.includes(c.key)) Object.assign(to, { z: -55, a: 1, lit: 1, h: 26 });
          else Object.assign(to, { a: 0.12, lit: 0 });
        }
        c.to = to;
      });
      added.forEach((c, i) => { c.to = { x: x + (COLS[t] * colW) / 2, y: (i - (added.length - 1) / 2) * 38, z: -90, w: 170, h: 32, a: 1, lit: 1 }; });
      if (risen) x += COLS[t] * colW;
    });
    // on a phone a few rows are brought forward too: whole tables are too small to read there
    if (lit && lit.length && (name === 'review' || (narrow && lit.length <= 12))) gather();
    caption();
    kick();
  }

  /* a staged edit touches a handful of rows: bring just those forward, large enough to read */
  function gather() {
    const groups = active.map((t) => cards.filter((c) => c.t === t && lit.includes(c.key))).filter((g) => g.length);
    const colW = narrow ? 148 : 168;
    goalS = rect ? Math.min(rect.w / (groups.length * colW + 60), 1.2) : 1;
    groups.forEach((g, col) => g.forEach((c, i) => {
      const to = { x: (col - (groups.length - 1) / 2) * colW, y: (i - (g.length - 1) / 2) * 40, z: -20, w: colW - 12, h: 34, a: 1, lit: 1 };
      if (focus && !focus.keys.includes(c.key)) Object.assign(to, { a: 0.3, lit: 0 });
      c.to = to;
    }));
    cards.forEach((c) => { if (!lit.includes(c.key)) c.to.a = 0; });
  }

  /* the review demo's own rows are the truth: an order card reads what its row reads now */
  function relabel() {
    cards.forEach((c) => {
      if (c.t !== 'orders' || c.tone) return;
      const select = demo.querySelector(`tr[data-id="${c.data[0]}"] select`);
      if (select) c.label = select.closest('td').classList.contains('is-staged') ? `#${c.data[0]} → ${select.value}` : `#${c.data[0]} ${select.value}`;
    });
  }

  /* ---------- drawing ---------- */
  /* where a thread plugs into the window: its near edge, level with the result row */
  function anchor(tr) {
    const s = station.getBoundingClientRect();
    const w = demo.getBoundingClientRect();
    const r = tr?.isConnected ? tr.getBoundingClientRect() : null;
    const y = r ? Math.min(w.bottom - 12, Math.max(w.top + 12, r.top + r.height / 2)) : w.top + w.height / 2;
    return { x: (flip ? w.right : w.left) - s.left, y: y - s.top };
  }

  function curve(from, to, u) {
    const mx = (from.x + to.x) / 2;
    const a = 1 - u;
    return {
      x: a ** 3 * from.x + 3 * a * a * u * mx + 3 * a * u * u * mx + u ** 3 * to.x,
      y: a ** 3 * from.y + 3 * a * a * u * from.y + 3 * a * u * u * to.y + u ** 3 * to.y
    };
  }

  function draw(time) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const sorted = cards.filter((c) => c.cur.a > 0.02).map((c) => [project(view, c.cur.x, c.cur.y, c.cur.z).z, c]).sort((a, b) => b[0] - a[0]);
    const names = new Map();
    for (const [, card] of sorted) {
      const c = card.cur;
      const colour = bad && active.includes(card.t) ? C.err : card.tone || TINT[card.t];
      const { front, quad } = plate(ctx, view, dpr, { ...c, yaw: 0 });
      card.at = { x: (quad[flip ? 3 : 1].x + quad[2].x) / 2, y: (quad[0].y + quad[2].y) / 2 };
      if (flip) card.at.x = quad[0].x;
      ctx.globalAlpha = c.a;
      ctx.fillStyle = C.card;
      ctx.fill();
      if (c.lit > 0.05) { ctx.globalAlpha = c.a * c.lit * 0.24; ctx.fillStyle = colour; ctx.fill(); }
      ctx.globalAlpha = c.a * (c.lit > 0.5 || bad ? 1 : 0.45);
      ctx.strokeStyle = colour;
      ctx.lineWidth = 1;
      ctx.setLineDash(card.tone ? [4, 3] : []);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = colour;
      ctx.fillRect(0, 4, 3, c.h - 8);
      if (front && goalS * c.w > 40) {
        ctx.globalAlpha = c.a;
        ctx.fillStyle = c.lit > 0.5 ? C.ink : C.ink2;
        ctx.font = `500 11px ${MONO}`;
        ctx.textBaseline = 'middle';
        ctx.fillText(card.label, 9, c.h / 2 + 0.5, c.w - 12);
      }
      if (active.includes(card.t) && (!names.has(card.t) || c.y < names.get(card.t).y)) names.set(card.t, c);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.font = `600 12px ${MONO}`;
    ctx.textAlign = 'center';
    names.forEach((c, t) => {
      const list = cards.filter((k) => k.t === t && k.cur.a > 0.15);
      if (!list.length) return;
      const mid = (Math.min(...list.map((k) => k.cur.x)) + Math.max(...list.map((k) => k.cur.x))) / 2;
      const p = project(view, mid, Math.min(...list.map((k) => k.cur.y)) - 28, c.z);
      ctx.globalAlpha = 1;
      ctx.fillStyle = TINT[t];
      ctx.fillText(t, p.x, p.y);
    });
    ctx.textAlign = 'left';
    if (narrow) return;
    if (focus) {
      const end = anchor(focus.tr);
      focus.keys.forEach((k, i) => {
        const card = byKey.get(k);
        if (!card?.at || !active.includes(card.t)) return;
        ctx.strokeStyle = card.tone || TINT[card.t];
        ctx.globalAlpha = 0.75;
        ctx.lineWidth = 1.4;
        const mx = (card.at.x + end.x) / 2;
        ctx.beginPath(); ctx.moveTo(card.at.x, card.at.y); ctx.bezierCurveTo(mx, card.at.y, mx, end.y, end.x, end.y); ctx.stroke();
        if (motionOn()) dot(card, curve(card.at, end, (time / 900 + i * 0.13) % 1), 3);
      });
      ctx.globalAlpha = 1;
      ctx.fillStyle = C.ink;
      ctx.beginPath(); ctx.arc(end.x, end.y, 4, 0, 7); ctx.fill();
    }
    packets.forEach((p) => {
      const u = (time - p.start) / 950;
      const card = byKey.get(p.key);
      if (u < 0 || u > 1 || !card?.at) return;
      const end = anchor(p.tr);
      const e = u * u * (3 - 2 * u);
      for (let i = 0; i < 6; i++) { ctx.globalAlpha = 1 - i / 6; dot(card, curve(card.at, end, Math.max(0, e - i * 0.025)), 3 - i * 0.35); }
    });
  }
  function dot(card, p, r) {
    ctx.fillStyle = card.tone || TINT[card.t];
    ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, 7); ctx.fill();
  }

  /* ---------- loop: runs only while something moves ---------- */
  let raf = 0, last = 0, visible = false;
  function kick() { if (!raf && visible) raf = requestAnimationFrame(frame); }
  function frame(time) {
    raf = 0;
    const dt = Math.min(0.05, (time - last) / 1000 || 0.016);
    last = time;
    const on = motionOn();
    const k = on ? 1 - Math.exp(-dt * 8) : 1;
    let moving = 0;
    const ease = (obj, to) => { for (const key in to) { const d = to[key] - obj[key]; obj[key] += d * k; moving = Math.max(moving, Math.abs(d) * (key === 'x' || key === 'y' || key === 'z' ? 1 : 100)); } };
    const base = narrow ? 0 : flip ? -0.34 : 0.34;
    ease(view, { s: goalS, yaw: base + (on ? pointer.x * 0.18 : 0), pitch: 0.1 + (on ? pointer.y * 0.1 : 0) });
    cards.forEach((c) => ease(c.cur, c.to));
    packets = packets.filter((p) => time - p.start < 950);
    draw(time);
    if (on && (moving > 0.4 || packets.length || (focus && !narrow))) kick();
  }

  function resize() {
    const s = station.getBoundingClientRect();
    const p = pad.getBoundingClientRect();
    dpr = Math.min(1.5, window.devicePixelRatio || 1);
    W = s.width; H = s.height;
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    narrow = window.innerWidth < 1025;
    flip = station.classList.contains('station--flip') && !narrow;
    const used = say.offsetHeight + 40; // the caption sits at the top of the pad
    rect = { x: p.left - s.left, y: p.top - s.top + used, w: p.width, h: Math.max(80, p.height - used) };
    view.cx = rect.x + rect.w / 2;
    view.cy = rect.y + rect.h / 2 + 8;
    layout();
  }

  /* ---------- watching the demo ---------- */
  const tables = (sql) => P.analyze(sql).tables;
  function resultRows() {
    return [...demo.querySelectorAll('table.grid')].filter((t) => RESULT_TABLES.includes(t.getAttribute('aria-label'))).flatMap((t) => [...t.tBodies[0].rows]);
  }

  function clearGhosts() {
    for (let i = cards.length - 1; i >= 0; i--) if (cards[i].tone) { byKey.delete(cards[i].key); cards.splice(i, 1); }
  }

  function show(sql, fly) {
    const res = Sim.exec(sql).results[0];
    if (res.kind !== 'rows') return;
    bad = false;
    focus = null;
    result = res;
    active = tables(sql);
    lit = [...new Set(res.from.flat())];
    layout();
    if (!fly || !motionOn()) return;
    pending = res.from;
    setTimeout(send, 60);
  }

  /* once the page has drawn the result, each source row sends itself to the line it became */
  function send() {
    const trs = resultRows();
    if (!pending || !trs.length) return;
    const now = performance.now();
    packets = pending.slice(0, 12).flatMap((keys, i) => keys.slice(0, 8).map((key, j) => ({ key, tr: trs[i], start: now + 250 + i * 90 + j * 30 })));
    pending = null;
    kick();
  }

  /* the credits the workflow proposes, once approved, stand in payments as new rows */
  function addCredits(sql) {
    clearGhosts();
    const ids = [...sql.matchAll(/\((\d+),/g)].map((m) => +m[1]);
    const keys = ids.map((id, i) => {
      const card = add('payments', `payments:new${i}`, `+ credit #${id}`, [null, id]);
      card.tone = C.ok;
      return card.key;
    });
    active = ['orders', 'payments'];
    lit = [...keys, ...ids.map((id) => `orders:${id}`)];
    layout();
  }

  document.addEventListener('pure:query', (e) => {
    const d = e.detail || {};
    if (d.source !== name || name === 'review') return;
    if (/^\s*insert/i.test(d.sql)) addCredits(d.sql);
    else show(d.sql, true);
  });

  function trace(target) {
    const tr = target.closest?.('tbody tr');
    let next = null;
    if (tr && demo.contains(tr)) {
      if (tr.dataset.id) next = { tr, keys: kinOf(`orders:${tr.dataset.id}`) };
      else if (resultRows().includes(tr) && result?.from[tr.sectionRowIndex]) next = { tr, keys: result.from[tr.sectionRowIndex] };
    }
    if (next?.tr === focus?.tr) return;
    focus = next;
    if (focus) packets = [];
    layout();
  }
  demo.addEventListener('pointerover', (e) => trace(e.target));
  demo.addEventListener('pointerleave', () => { if (!demo.contains(document.activeElement)) { focus = null; layout(); } });
  demo.addEventListener('focusin', (e) => trace(e.target));
  demo.addEventListener('scroll', kick, true);

  demo.addEventListener('input', (e) => {
    if (e.target.tagName !== 'TEXTAREA') return;
    const found = tables(e.target.value);
    active = found.length ? found : active;
    result = null; lit = null; focus = null; bad = false; packets = [];
    layout();
  });

  demo.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act="reset"], .aw-chip');
    if (!b || name === 'review') return;
    clearGhosts();
    active = FIRST[name]; result = null; lit = null; focus = null;
    layout();
  });

  /* what the demo redraws: reachable result rows, an error, a staged edit */
  function read() {
    resultRows().forEach((tr) => { tr.tabIndex = 0; });
    send();
    const err = !!demo.querySelector('.aw-msg--err');
    if (err !== bad) { bad = err; if (bad) { lit = null; result = null; focus = null; packets = []; } layout(); }
    if (name === 'review') {
      demo.querySelectorAll('tbody tr[data-id]').forEach((tr) => { tr.tabIndex = -1; });
      const ids = [...new Set([...demo.querySelectorAll('td.is-staged')].map((td) => td.parentNode.dataset.id).filter(Boolean))];
      const now = [...demo.querySelectorAll('tbody tr[data-id] select')].map((s) => `${s.value}${s.closest('td').classList.contains('is-staged')}`).join();
      const next = `${ids.join()}|${now}`;
      if (next !== seenRows) {
        seenRows = next;
        staged = ids.join();
        relabel();
        lit = ids.length ? [...new Set(ids.flatMap((id) => kinOf(`orders:${id}`)))] : null;
        active = ids.length ? ['customers', 'orders', 'payments', 'shipments'] : FIRST.review;
        focus = null;
        layout();
      }
    }
    if (focus && !focus.tr.isConnected) { focus = null; layout(); }
  }
  new MutationObserver(read).observe(demo, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });

  station.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse' || demo.contains(e.target)) return;
    const s = station.getBoundingClientRect();
    pointer = { x: (e.clientX - s.left) / s.width - 0.5, y: (e.clientY - s.top) / s.height - 0.5 };
    kick();
  });

  new ResizeObserver(resize).observe(station);
  new IntersectionObserver(([e]) => {
    const was = visible;
    visible = e.isIntersecting;
    if (visible && !was) { resize(); if (name === 'sql' && !result && !bad) show(demo.querySelector('textarea').value, true); }
    kick();
  }, { threshold: 0.15 }).observe(station);
  onMotion(() => { packets = []; kick(); });
  document.fonts?.ready.then(kick);
  read();
  layout();
}
