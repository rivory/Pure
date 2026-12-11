/* The database as a place. One canvas, a small perspective camera and the engine's real sample rows. Each scene of
 * the page is plain HTML scrolling over it; this file only moves the rows to match the scene in view:
 *   top  the tables stand in a ring you can turn      ask   the ones the question needs come forward
 *   plan the rows it would touch are outlined, still  run   after approval they join into the answer
 *   change  a write lifts its rows out and waits
 * No library: a card is drawn flat and placed with setTransform from three projected corners. */
import { project as place3d, plate } from './depth.js';
import { motionOn, onMotion } from './motion.js';

const QUESTION = 'Who are my best customers, and did their orders ship?';
const TABLES = ['customers', 'orders', 'payments', 'shipments', 'products'];
const COLS = { customers: 1, orders: 3, payments: 2, shipments: 2, products: 1 };

export function startWorld() {
  const root = document.getElementById('world');
  const canvas = root?.querySelector('canvas');
  const ctx = canvas?.getContext('2d');
  const Sim = window.PureSim;
  if (!ctx || !Sim) return;
  root.classList.add('is-live');

  const css = getComputedStyle(document.documentElement);
  const v = (name) => css.getPropertyValue(name).trim();
  const C = {
    ink: v('--color-ink'), ink2: v('--color-ink-2'), card: v('--color-paper-3'), edge: v('--color-rule-2'),
    cust: v('--ps-cust'), sales: v('--ps-sales'), cat: v('--ps-cat'), warn: v('--ps-warn'), ok: v('--ps-ok')
  };
  const TINT = { customers: C.cust, orders: C.ink, payments: C.sales, shipments: C.cat, products: C.ink2 };
  const MONO = v('--font-mono');

  /* ---------- the data ---------- */
  const DB = Sim.data();
  const now = Sim.ms(Sim.NOW);
  const money = (n) => Number(n).toFixed(0);
  const rows = [];
  const byKey = new Map();
  const label = {
    customers: (r) => r[1],
    orders: (r) => `#${r[0]}  ${r[2].padEnd(9)} ${money(r[3]).padStart(3)}`,
    payments: (r) => `${money(r[2]).padStart(3)}  ${r[3]}`,
    shipments: (r) => `#${r[1]}  ${r[2]}`,
    products: (r) => r[1]
  };
  TABLES.forEach((t) => DB[t].forEach((data, i) => {
    const row = { t, i, id: data[0], data, text: label[t](data), cur: null, to: null, wait: 0 };
    rows.push(row);
    byKey.set(t + ':' + data[0], row);
  }));
  const byTable = Object.fromEntries(TABLES.map((t) => [t, rows.filter((r) => r.t === t)]));
  const of = (t) => byTable[t];
  const orders = of('orders');
  const custOf = (o) => byKey.get('customers:' + o.data[1]);
  const orderOf = (r) => byKey.get('orders:' + r.data[1]);
  const paidFor = new Map(of('payments').map((p) => [p.data[1], p]));
  const sentFor = new Map(of('shipments').map((s) => [s.data[1], s]));

  const ranked = of('customers').map((c) => {
    const paid = orders.filter((o) => o.data[1] === c.id && paidFor.has(o.id));
    return { c, paid, total: paid.reduce((n, o) => n + paidFor.get(o.id).data[2], 0), sent: paid.filter((o) => sentFor.has(o.id)).length };
  }).sort((a, b) => b.total - a.total);
  const stale = orders.filter((o) => o.data[2] === 'pending' && now - Sim.ms(o.data[4]) > 30 * 86400000);

  /* the keys a row holds, both ways, for hover and the threads */
  function kin(row) {
    if (row.t === 'customers') return orders.filter((o) => o.data[1] === row.id).flatMap((o) => [[row, o], ...children(o)]);
    if (row.t === 'orders') return [[custOf(row), row], ...children(row)];
    if (row.t === 'payments' || row.t === 'shipments') { const o = orderOf(row); return [[o, row], [custOf(o), o]]; }
    return [];
  }
  function children(o) { return [paidFor.get(o.id), sentFor.get(o.id)].filter(Boolean).map((r) => [o, r]); }
  const colourOf = (a, b) => (b.t === 'payments' ? C.sales : b.t === 'shipments' ? C.cat : C.cust);

  /* ---------- the page's text ---------- */
  const $ = (sel) => root.querySelector(sel);
  const top = ranked.slice(0, 5);
  const paidCount = top.reduce((n, r) => n + r.paid.length, 0);
  const sentCount = top.reduce((n, r) => n + r.sent, 0);
  const shipped = sentCount === paidCount ? 'every paid order has shipped' : `${sentCount} of ${paidCount} paid orders have shipped`;
  $('[data-out="answer"]').textContent = `${top[0].c.data[1]} paid the most: ${money(top[0].total)}. In your top five, ${shipped}.`;
  root.querySelectorAll('[data-out="stale"]').forEach((n) => { n.textContent = String(stale.length); });
  $('[data-out="diff"]').replaceChildren(...stale.slice(0, 4).map((o) => {
    const li = document.createElement('li');
    li.innerHTML = `<span>#${o.id}</span><del>pending</del><ins>cancelled</ins>`;
    return li;
  }));

  /* ---------- state ---------- */
  let scene = 'top';
  let approved = false;
  let write = 'staged';
  let since = 0; // when the scene began
  let W = 0, H = 0, dpr = 1;
  let hover = null;
  let pointer = { x: 0, y: 0 };
  let spin = 0, spinSpeed = 0, drag = null;
  const view = { yaw: 0, pitch: 0, cx: 0, cy: 0, s: 1 };
  let goal = { ...view };

  const blank = () => ({ x: 0, y: 0, z: 0, yaw: 0, w: 150, h: 24, a: 1, glow: 0, dash: 0 });
  const place = (row, p) => { row.to = Object.assign(blank(), p); };

  /* ---------- layouts ---------- */
  /* the ring: each table is one or more columns standing on a circle */
  function ring(turn, dim) {
    const slots = [];
    TABLES.forEach((t) => { for (let k = 0; k < COLS[t]; k++) slots.push([t, k]); });
    const R = 360;
    slots.forEach(([t, k], n) => {
      const a = (n / slots.length) * Math.PI * 2 + turn;
      const list = of(t);
      const per = Math.ceil(list.length / COLS[t]);
      list.slice(k * per, (k + 1) * per).forEach((row, j) => {
        place(row, { x: Math.sin(a) * R, y: (j - (per - 1) / 2) * 31, z: -Math.cos(a) * R, yaw: a, w: 142, a: dim(row) });
      });
    });
  }

  /* the wall: the ring unrolled, gently curved */
  const WALL = { customers: -490, orders: -190, payments: 190, shipments: 495, products: 800 };
  function wall(each) {
    TABLES.forEach((t) => {
      const list = of(t);
      const per = Math.ceil(list.length / COLS[t]);
      list.forEach((row, i) => {
        const col = Math.floor(i / per);
        const x = WALL[t] + (col - (COLS[t] - 1) / 2) * 150;
        place(row, { x, y: ((i % per) - (per - 1) / 2) * 31, z: (x * x) / 7000, yaw: -x / 4000, w: 144, ...each(row) });
      });
    });
  }

  /* the answer: customers ranked, each paid order beside its owner, payment and shipment stacked behind it */
  function answer() {
    const rowY = (n) => (n - (ranked.length - 1) / 2) * 38;
    ranked.forEach(({ c, paid, total }, n) => {
      const first = n < 5;
      place(c, { x: -330, y: rowY(n), z: first ? -70 : 90, w: 190, h: 30, a: first ? 1 : 0.35, glow: first ? 1 : 0 });
      c.text = total ? `${c.data[1]}  ${money(total)}` : c.data[1];
      paid.forEach((o, k) => {
        const at = { x: -190 + k * 76, y: rowY(n), z: first ? -70 : 90, w: 70, h: 30, a: first ? 1 : 0.3 };
        place(o, at);
        place(paidFor.get(o.id), { ...at, z: at.z + 55, a: at.a * 0.8 });
        if (sentFor.has(o.id)) place(sentFor.get(o.id), { ...at, z: at.z + 110, a: at.a * 0.8 });
      });
    });
    let n = 0;
    orders.filter((o) => !paidFor.has(o.id)).forEach((o) => {
      place(o, { x: -330 + (n % 7) * 120, y: 300 + Math.floor(n / 7) * 14, z: 130 + (n % 3) * 70, yaw: (n % 5 - 2) * 0.25, w: 100, a: 0.18 });
      n++;
    });
    of('products').forEach((p, i) => place(p, { x: -500 + i * 110, y: -420, z: 700, w: 100, a: 0 }));
  }

  /* the write: orders in front, the ones it would change lifted out */
  function change() {
    wall((r) => ({ z: 620, a: 0.12 }));
    orders.forEach((o, i) => {
      const hit = stale.includes(o);
      const col = i % 4, line = Math.floor(i / 4);
      const p = { x: (col - 1.5) * 168, y: (line - 4.5) * 34, z: 40, yaw: 0, w: 158, h: 28, a: write === 'staged' ? 0.28 : 0.55 };
      if (hit && write === 'staged') Object.assign(p, { z: -190, a: 1, glow: 1, dash: 1, w: 176, h: 32 });
      if (hit && write === 'committed') Object.assign(p, { a: 1, glow: 1 });
      place(o, p);
    });
  }

  const touched = (r) => r.t === 'customers' || r.t === 'orders' || r.t === 'payments' || r.t === 'shipments';

  function layout() {
    of('customers').forEach((c) => { c.text = c.data[1]; });
    orders.forEach((o) => {
      o.text = label.orders(o.data);
      if (scene === 'change' && stale.includes(o)) {
        o.text = write === 'staged' ? `#${o.id}  pending → cancelled` : write === 'committed' ? `#${o.id}  cancelled` : label.orders(o.data);
      }
    });
    if (scene === 'top') ring(spin, () => 1);
    else if (scene === 'ask') ring(spin, (r) => (r.t === 'products' ? 0.15 : 1));
    else if (scene === 'plan' || (scene === 'run' && !approved)) {
      wall((r) => (r.t === 'products' ? { a: 0 } : { dash: touched(r) && (r.t !== 'orders' || paidFor.has(r.id)) ? 1 : 0, a: r.t === 'orders' && !paidFor.has(r.id) ? 0.3 : 0.85 }));
    } else if (scene === 'run') {
      answer();
      orders.filter((o) => paidFor.has(o.id)).forEach((o) => { o.text = `#${o.id}`; });
      of('payments').forEach((p) => { p.text = money(p.data[2]); });
      of('shipments').forEach((s) => { s.text = s.data[2].slice(0, 3); });
    } else change();
    if (scene !== 'run' || !approved) {
      of('payments').forEach((p) => { p.text = label.payments(p.data); });
      of('shipments').forEach((s) => { s.text = label.shipments(s.data); });
    }
    frameShot();
  }

  /* where the picture sits in the window, and how big, so the scene's text keeps its own side */
  function frameShot() {
    const narrow = W < 832;
    const box = narrow
      ? { x: -W * 0.07, y: 40, w: W * 1.14, h: H * 0.42 }
      : { x: W * 0.44, y: H * 0.14, w: W * 0.54, h: H * 0.78 };
    const SIZE = { top: [1080, 720], ask: [1060, 700], plan: [1290, 560], run: approved ? [900, 640] : [1290, 560], change: [740, 460] };
    const CAM = { top: [0, 0.3], ask: [0, 0.18], plan: [-0.1, 0.1], run: approved ? [0.42, 0.18] : [-0.1, 0.1], change: [-0.3, 0.14] };
    const [bw, bh] = SIZE[scene];
    goal = { cx: box.x + box.w / 2, cy: box.y + box.h / 2, s: Math.min(box.w / bw, box.h / bh), yaw: CAM[scene][0], pitch: CAM[scene][1] };
  }

  /* ---------- camera ---------- */
  const project = (x, y, z) => place3d(view, x, y, z);

  /* ---------- drawing ---------- */
  function floor() {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.lineWidth = 1;
    ctx.strokeStyle = C.ink;
    const Y = 380;
    for (let i = -9; i <= 9; i++) {
      for (const [a, b] of [[[i * 100, Y, -500], [i * 100, Y, 900]], [[-900, Y, i * 78 + 200], [900, Y, i * 78 + 200]]]) {
        const p = project(...a), q = project(...b);
        ctx.globalAlpha = 0.07 * Math.max(0, 1 - Math.abs(i) / 10);
        ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke();
      }
    }
  }

  function thread(a, b, colour, alpha, dashed, t) {
    const p = project(a.cur.x, a.cur.y, a.cur.z), q = project(b.cur.x, b.cur.y, b.cur.z);
    const mid = project((a.cur.x + b.cur.x) / 2, (a.cur.y + b.cur.y) / 2 - 60, (a.cur.z + b.cur.z) / 2 - 90);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.strokeStyle = colour;
    ctx.globalAlpha = alpha;
    ctx.lineWidth = dashed ? 1 : 1.6;
    ctx.setLineDash(dashed ? [4, 6] : []);
    ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.quadraticCurveTo(mid.x, mid.y, q.x, q.y); ctx.stroke();
    ctx.setLineDash([]);
    if (t != null) { // a packet travelling along the key
      const u = 1 - t;
      ctx.globalAlpha = Math.min(1, alpha * 2);
      ctx.fillStyle = colour;
      ctx.beginPath();
      ctx.arc(u * u * p.x + 2 * u * t * mid.x + t * t * q.x, u * u * p.y + 2 * u * t * mid.y + t * t * q.y, 2.6, 0, 7);
      ctx.fill();
    }
  }

  function card(row, time, lit) {
    const c = row.cur;
    if (c.a < 0.02) return;
    const depth = Math.max(0.22, Math.min(1, 1 - (c.z - 40) / 800));
    const alpha = c.a * depth * (hover && !lit ? 0.25 : 1);
    const { front, k, quad } = plate(ctx, view, dpr, c);
    row.quad = quad;
    ctx.globalAlpha = alpha * (front ? 0.94 : 0.35);
    ctx.fillStyle = C.card;
    ctx.fill();
    const colour = c.glow > 0.5 && scene === 'change' ? (write === 'committed' ? C.ok : C.warn) : TINT[row.t];
    if (c.glow > 0.05 || lit) { ctx.globalAlpha = alpha * 0.18 * Math.max(c.glow, lit ? 1 : 0); ctx.fillStyle = colour; ctx.fill(); }
    ctx.globalAlpha = alpha * (lit || c.glow > 0.5 ? 1 : 0.45);
    ctx.strokeStyle = colour;
    ctx.lineWidth = 1;
    if (c.dash > 0.5) { ctx.setLineDash([5, 4]); ctx.lineDashOffset = motionOn() ? -time / 60 : 0; ctx.globalAlpha = alpha; }
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = alpha;
    ctx.fillStyle = colour;
    ctx.fillRect(0, 5, 3, c.h - 10);
    if (!front || k < 0) return;
    ctx.fillStyle = lit || c.glow > 0.5 ? C.ink : C.ink2;
    ctx.font = `500 ${c.h > 27 ? 13 : 12}px ${MONO}`;
    ctx.textBaseline = 'middle';
    ctx.fillText(row.text, 10, c.h / 2 + 0.5, c.w - 14);
  }

  function names() {
    const seen = new Set();
    rows.forEach((r) => {
      if (hover || seen.has(r.t) || r.cur.a < 0.5 || (scene === 'run' && approved) || scene === 'change') return;
      if (r.cur.z > 120 && (scene === 'top' || scene === 'ask')) return;
      seen.add(r.t);
      const p = project(r.cur.x, r.cur.y - 36, r.cur.z);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.globalAlpha = 0.95;
      ctx.fillStyle = TINT[r.t];
      ctx.font = `600 ${Math.max(11, 15 * p.k)}px ${MONO}`;
      ctx.textAlign = 'center';
      ctx.fillText(r.t, p.x, p.y);
      ctx.textAlign = 'left';
    });
  }

  function threads(time) {
    const run = motionOn() ? (time / 1600) % 1 : null;
    if (hover) { kin(hover).forEach(([a, b], i) => thread(a, b, colourOf(a, b), 0.8, false, run == null ? null : (run + i * 0.13) % 1)); return; }
    const planned = scene === 'plan' || (scene === 'run' && !approved);
    if (planned) {
      top.slice(0, 3).forEach((r) => r.paid.slice(0, 3).forEach((o) => {
        thread(r.c, o, C.cust, 0.45, true);
        thread(o, paidFor.get(o.id), C.sales, 0.45, true);
      }));
    } else if (scene === 'top' || scene === 'ask') {
      // one customer at a time shows its keys, so the ring is never still
      const pick = ranked[Math.floor(time / 2600) % 5];
      if (run != null) kin(pick.c).slice(0, 6).forEach(([a, b], i) => thread(a, b, colourOf(a, b), 0.35, false, (run + i * 0.17) % 1));
    }
  }

  function draw(time) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    floor();
    const lit = new Set(hover ? [hover, ...kin(hover).flat()] : []);
    const order = rows.map((r) => [project(r.cur.x, r.cur.y, r.cur.z).z, r]).sort((a, b) => b[0] - a[0]);
    threads(time);
    order.forEach(([, r]) => card(r, time, lit.has(r)));
    names();
  }

  /* ---------- loop ---------- */
  let raf = 0, last = 0, visible = true;
  function kick() { if (!raf && visible) raf = requestAnimationFrame(frame); }
  function frame(time) {
    raf = 0;
    const dt = Math.min(0.05, (time - last) / 1000 || 0.016);
    last = time;
    const on = motionOn();
    if (on && (scene === 'top' || scene === 'ask')) {
      if (!drag) { spin += (scene === 'top' ? 0.07 : 0.025) * dt + spinSpeed * dt; spinSpeed *= Math.exp(-dt * 2.5); }
      layout();
    }
    const k = on ? 1 - Math.exp(-dt * 6) : 1;
    const age = time - since;
    let moving = 0;
    const step = (obj, key, to) => {
      const d = to - obj[key];
      obj[key] += d * k;
      moving = Math.max(moving, Math.abs(d) * (/^[xyzwh]$/.test(key) ? 1 : 100));
    };
    for (const key of Object.keys(view)) {
      let to = goal[key];
      if (on && key === 'yaw') to += pointer.x * 0.12;
      if (on && key === 'pitch') to += pointer.y * 0.08;
      step(view, key, to);
    }
    rows.forEach((r) => {
      if (on && age < r.wait) return;
      for (const key of Object.keys(r.to)) step(r.cur, key, r.to[key]);
    });
    draw(time);
    // a settled scene stops the loop: the ring, marching dashes, threads and a ripple are the only reasons to go on
    const alive = scene === 'top' || scene === 'ask' || scene === 'plan' || (scene === 'run' && !approved)
      || (scene === 'change' && write === 'staged') || hover || drag;
    if (on && (alive || moving > 0.4 || age < 3000)) kick();
  }

  /* ---------- scenes ---------- */
  const scenes = [...root.querySelectorAll('[data-scene]')];
  let typing = 0;
  function type() {
    clearInterval(typing);
    const out = $('[data-out="question"]');
    if (!motionOn()) { out.textContent = QUESTION; return; }
    let n = 0;
    out.textContent = '';
    typing = setInterval(() => { out.textContent = QUESTION.slice(0, ++n); if (n >= QUESTION.length) clearInterval(typing); }, 28);
  }

  function enter(next) {
    scene = next;
    since = performance.now();
    hover = null;
    showTip(null);
    // a short ripple: each row leaves a moment after the one before it
    rows.forEach((r, i) => { r.wait = scene === 'run' || scene === 'change' ? i * 7 : i * 2; });
    if (scene === 'ask') type();
    if (scene === 'change' && write === 'staged') rows.forEach((r) => { r.wait = liftDelay(r); });
    layout();
    kick();
  }
  const liftDelay = (r) => (stale.includes(r) ? 500 + stale.indexOf(r) * 90 : 0);

  function pick() {
    const mid = window.innerHeight * 0.55;
    let best = scenes[0], d = Infinity;
    for (const s of scenes) {
      const r = s.getBoundingClientRect();
      const dist = Math.abs(r.top + r.height / 2 - mid);
      if (dist < d) { d = dist; best = s; }
    }
    if (best.dataset.scene !== scene) enter(best.dataset.scene);
  }

  function resize() {
    W = canvas.clientWidth;
    H = canvas.clientHeight;
    dpr = Math.min(W * H > 1.5e6 ? 1.5 : 2, window.devicePixelRatio || 1);
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    layout();
    kick();
  }

  /* ---------- the visitor's hands ---------- */
  function under(x, y) {
    let found = null, z = Infinity;
    for (const r of rows) {
      if (!r.quad || r.cur.a < 0.25) continue;
      let inside = false;
      for (let i = 0, j = 3; i < 4; j = i++) {
        const a = r.quad[i], b = r.quad[j];
        if ((a.y > y) !== (b.y > y) && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
      }
      const depth = inside ? project(r.cur.x, r.cur.y, r.cur.z).z : Infinity;
      if (depth < z) { z = depth; found = r; }
    }
    return found;
  }

  const tip = $('.world__tip');
  function showTip(row, x, y) {
    tip.hidden = !row;
    if (!row) return;
    const cols = Sim.META[row.t];
    tip.replaceChildren(...[[row.t, ''], ...cols.slice(0, 5).map((c, i) => [c[0], String(row.data[i] ?? 'null')])].map(([k, val], i) => {
      const line = document.createElement('div');
      if (!i) line.className = 'world__tip-name';
      line.append(Object.assign(document.createElement('span'), { textContent: k }), Object.assign(document.createElement('b'), { textContent: val }));
      return line;
    }));
    tip.style.transform = `translate(${Math.min(x + 18, W - 280)}px, ${Math.min(y + 18, H - 180)}px)`;
  }

  canvas.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, t: performance.now() }; canvas.setPointerCapture(e.pointerId); canvas.classList.add('is-dragging'); });
  canvas.addEventListener('pointermove', (e) => {
    const r = canvas.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    if (drag) {
      const dx = e.clientX - drag.x, t = performance.now();
      spin -= dx * 0.005;
      spinSpeed = (-dx * 0.005) / Math.max(0.016, (t - drag.t) / 1000);
      drag = { x: e.clientX, t };
      if (scene === 'top' || scene === 'ask') layout();
      hover = null;
    } else if (e.pointerType === 'mouse') {
      pointer = { x: x / W - 0.5, y: y / H - 0.5 };
      hover = under(x, y);
    }
    showTip(drag ? null : hover, x, y);
    kick();
  });
  const release = () => { drag = null; canvas.classList.remove('is-dragging'); };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);
  canvas.addEventListener('pointerleave', () => { hover = null; pointer = { x: 0, y: 0 }; showTip(null); kick(); });

  function approve() {
    approved = true;
    root.classList.add('is-approved');
    const target = $('[data-scene="run"]');
    const there = scene === 'run';
    window.Pure?.say?.('Approved. The preview ran on sample data.');
    // the button just pressed is gone: keep the keyboard where the answer is
    target.setAttribute('tabindex', '-1');
    target.focus({ preventScroll: true });
    if (!there) target.scrollIntoView({ behavior: motionOn() ? 'smooth' : 'instant', block: 'center' });
    since = performance.now();
    layout();
    kick();
  }
  root.querySelectorAll('[data-act="approve"]').forEach((b) => b.addEventListener('click', approve));
  root.querySelectorAll('[data-act="commit"], [data-act="discard"], [data-act="restage"]').forEach((b) => b.addEventListener('click', () => {
    write = { commit: 'committed', discard: 'discarded', restage: 'staged' }[b.dataset.act];
    root.dataset.write = write;
    $(write === 'staged' ? '[data-act="commit"]' : '[data-act="restage"]').focus({ preventScroll: true });
    window.Pure?.say?.(`Sample change ${write}.`);
    since = performance.now();
    layout();
    kick();
  }));
  document.addEventListener('pure:approve', approve);

  let picking = false;
  window.addEventListener('scroll', () => {
    if (picking) return;
    picking = true;
    requestAnimationFrame(() => { picking = false; pick(); });
  }, { passive: true });
  window.addEventListener('resize', resize, { passive: true });
  onMotion(() => { clearInterval(typing); $('[data-out="question"]').textContent = QUESTION; layout(); kick(); });
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; kick(); }).observe(root);

  // start: every row falls into place from deep behind the picture
  rows.forEach((r, i) => {
    r.cur = Object.assign(blank(), { x: Math.sin(i * 12.9) * 900, y: Math.cos(i * 7.3) * 700, z: 900 + (i % 17) * 60, a: 0 });
  });
  resize();
  ring(spin, () => 1);
  frameShot();
  Object.assign(view, goal);
  if (!motionOn()) rows.forEach((r) => Object.assign(r.cur, r.to));
  rows.forEach((r, i) => { r.wait = i * 9; });
  since = performance.now();
  pick();
  document.fonts?.ready.then(kick);
}
