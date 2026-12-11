#!/usr/bin/env node
/* Regenerates the parts of website/index.html that must read without JavaScript: the schema ledger
 * (drawn from the engine's table list and the keys declared in js/schema.js) and the static output of each
 * demo (computed by the same engine and the same render functions the page uses).
 *
 *   node scripts/bake-site.mjs          rewrite website/index.html
 *   node scripts/bake-site.mjs --check  fail if index.html is out of date (scripts/check-site.mjs uses this)
 *
 * Marked regions look like <!--bake:name--> ... <!--/bake:name--> and nothing outside them is touched.
 * No dependencies. The site itself has no build step: this only keeps the no-JS view honest. */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const site = join(root, 'website');

export function loadSite() {
  const ctx = { console };
  ctx.window = ctx;
  vm.createContext(ctx);
  for (const f of ['engine.js', 'schema.js', 'render.js', 'demo-ask.js', 'demo-flow.js', 'demo-sql.js', 'demo-review.js']) {
    const p = join(site, 'js', f);
    if (existsSync(p)) vm.runInContext(readFileSync(p, 'utf8'), ctx, { filename: p });
  }
  return ctx;
}

/* ---------- the schema ledger ---------- */
const WIDE = { w: 1440, h: 900, card: 248, left: 28, right: 1164, place: { customers: ['l', 150], products: ['l', 520], orders: ['r', 96], payments: ['r', 344], shipments: ['r', 570] } };
const NARROW = { w: 400, h: 860, card: 300, left: 50, right: 50, place: { customers: ['l', 92], orders: ['l', 346], shipments: ['l', 578] } };
const HEAD = 36, ROW = 24, PAD = 10;

function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }

function ledger(P, META, name, L, mode) {
  const fks = P.fks;
  const pos = {};
  for (const [t, [side, y]] of Object.entries(L.place)) pos[t] = { x: side === 'l' ? L.left : L.right, y, h: HEAD + META[t].length * ROW + PAD };
  const rowY = (t, col) => pos[t].y + HEAD + META[t].findIndex((c) => c[0] === col) * ROW + ROW / 2;
  const fkOf = {};
  fks.forEach((f) => { fkOf[f.from.table + '.' + f.from.col] = f; });
  let o = `<svg class="ledger ledger--${mode}" viewBox="0 0 ${L.w} ${L.h}" preserveAspectRatio="xMidYMid meet" xmlns="http://www.w3.org/2000/svg" focusable="false" aria-hidden="true">\n`;
  // keys first, so the cards sit on top of the ends of the lines
  o += '<g class="edges">\n';
  for (const f of fks) {
    const a = pos[f.from.table], b = pos[f.to.table];
    if (!a || !b) continue;
    const y1 = rowY(f.from.table, f.from.col), y2 = rowY(f.to.table, f.to.col);
    let d, x1, x2, foot, bar;
    if (a.x === b.x) { // same column: loop out of the left edge
      x1 = a.x; x2 = b.x; const bulge = mode === 'wide' ? 84 : 34;
      d = `M${x1} ${y1}C${x1 - bulge} ${y1} ${x2 - bulge} ${y2} ${x2} ${y2}`;
      foot = -1; bar = -1;
    } else if (a.x > b.x) { // child on the right of the parent
      x1 = a.x; x2 = b.x + L.card; const dx = (x1 - x2) * 0.38;
      d = `M${x1} ${y1}C${x1 - dx} ${y1} ${x2 + dx} ${y2} ${x2} ${y2}`;
      foot = -1; bar = 1;
    } else {
      x1 = a.x + L.card; x2 = b.x; const dx = (x2 - x1) * 0.38;
      d = `M${x1} ${y1}C${x1 + dx} ${y1} ${x2 - dx} ${y2} ${x2} ${y2}`;
      foot = 1; bar = -1;
    }
    // crow's foot on the many side (the child), a bar on the one side (the parent)
    const cf = `M${x1} ${y1}l${foot * 10} -6M${x1} ${y1}l${foot * 10} 6M${x1} ${y1}l${foot * 10} 0`;
    const pb = `M${x2 + bar * 8} ${y2 - 6}v12`;
    o += `<g class="edge" data-fk="${esc(f.id)}"><path class="edge__base" pathLength="1000" d="${d}"/><path class="edge__mark" d="${cf}${pb}"/><path class="edge__lit" pathLength="1000" d="${d}"/></g>\n`;
  }
  o += '</g>\n';
  for (const t of Object.keys(L.place)) {
    const p = pos[t];
    o += `<g class="tbl" data-table="${t}" transform="translate(${p.x} ${p.y})"><rect class="tbl__card" width="${L.card}" height="${p.h}" rx="10"/>`;
    o += `<text class="tbl__name" x="14" y="23">${t}</text><path class="tbl__rule" d="M0 ${HEAD}H${L.card}"/>\n`;
    META[t].forEach((c, i) => {
      const y = HEAD + i * ROW, key = c[2] === 'key', fk = fkOf[t + '.' + c[0]];
      o += `<g class="col" data-col="${t}.${c[0]}"><rect class="col__bg" x="3" y="${y}" width="${L.card - 6}" height="${ROW}" rx="5"/>`;
      o += `<text class="col__name" x="14" y="${y + 16}">${c[0]}</text><text class="col__type" x="${L.card - 54}" y="${y + 16}" text-anchor="end">${c[1]}</text>`;
      if (key || fk) o += `<rect class="col__badge" x="${L.card - 46}" y="${y + 5}" width="32" height="14" rx="3"/><text class="col__key" x="${L.card - 30}" y="${y + 15.5}" text-anchor="middle">${key ? 'PK' : 'FK'}</text>`;
      o += '</g>\n';
    });
    o += '</g>\n';
  }
  const nx = mode === 'wide' ? 28 : 50, ny = mode === 'wide' ? 736 : 800;
  o += ['The sample shop database,', 'invented. It lights where', 'a demo\u2019s query goes.'].map((t, i) => `<text class="ledger__note" x="${nx}" y="${ny + i * 18}">${t}</text>`).join('') + '\n';
  return o + '</svg>';
}

function ledgerHtml(ctx) {
  const P = ctx.Pure, META = ctx.PureSim.META;
  return ledger(P, META, 'wide', WIDE, 'wide') + '\n' + ledger(P, META, 'narrow', NARROW, 'narrow');
}

/* ---------- regions ---------- */
export function regions(ctx) {
  const r = { ledger: ledgerHtml(ctx) };
  const P = ctx.Pure || {};
  for (const k of ['ask', 'flow', 'sql', 'review']) {
    if (P[k] && typeof P[k].staticHtml === 'function') r[k] = P[k].staticHtml();
  }
  return r;
}

export function bake(html, regs) {
  let out = html;
  for (const [name, body] of Object.entries(regs)) {
    const open = `<!--bake:${name}-->`, close = `<!--/bake:${name}-->`;
    const a = out.indexOf(open), b = out.indexOf(close);
    if (a < 0 || b < a) continue;
    out = out.slice(0, a + open.length) + '\n' + body + '\n' + out.slice(b);
  }
  return out;
}

export function bakedIndex() {
  const file = join(site, 'index.html');
  const src = readFileSync(file, 'utf8');
  return { file, src, out: bake(src, regions(loadSite())) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { file, src, out } = bakedIndex();
  if (process.argv.includes('--check')) {
    if (src !== out) { console.error('website/index.html is out of date. Run: node scripts/bake-site.mjs'); process.exit(1); }
    console.log('index.html is up to date');
  } else {
    writeFileSync(file, out);
    console.log(src === out ? 'index.html unchanged' : 'index.html updated');
  }
}
