/* Vite plugin: bakes the parts of index.html that must read without JavaScript, at build time (and in the dev
 * server): the hero artwork and the thread beside each demo (drawn from the engine's table list and the keys
 * declared in src/js/schema.js), and the static output of each demo (computed by the same engine and the same
 * render functions the page runs). It also ships the font licences next to the fonts.
 *
 * Marked regions look like <!--bake:name--> ... <!--/bake:name--> in index.html and nothing outside them is
 * touched. The engine and the demo files are plain scripts that set window.Pure and window.PureSim; they are run
 * here in a vm sandbox, exactly as the browser runs them. No dependencies beyond Vite. */
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import vm from 'node:vm';

const site = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);

export function loadSite() {
  const ctx = { console };
  ctx.window = ctx;
  vm.createContext(ctx);
  for (const f of ['engine.js', 'schema.js', 'render.js', 'demo-ask.js', 'demo-flow.js', 'demo-sql.js', 'demo-review.js']) {
    const p = join(site, 'src', 'js', f);
    if (existsSync(p)) vm.runInContext(readFileSync(p, 'utf8'), ctx, { filename: p });
  }
  return ctx;
}

/* ---------- the artwork: the five sample tables as one composition, and the thread ----------
 * The same function draws both. mode 'hero' is the large artwork beside the headline: rounded cards, no column
 * text, the three foreign keys as curves in the app's relation colours. mode 'thread' is the small version that
 * sits beside each demo, nodes only, dim until a demo's query lights the keys it used.
 * Tables and keys come from the engine (PureSim.META) and js/schema.js (Pure.fks), nothing is typed in twice. */
const REL_CLASS = ['cust', 'sales', 'cat']; // orders>customers, payments>orders, shipments>orders (the order of Pure.fks)
const HERO = {
  w: 720, h: 600, r: 18,
  cards: { customers: [30, 36, 210, 150], payments: [488, 20, 200, 138], orders: [250, 222, 236, 178], shipments: [468, 372, 216, 146], products: [44, 414, 170, 118] },
  // child end (many side) first, parent end (one side) second, then the two control points
  rels: [
    { a: [250, 292], b: [135, 186], c1: [170, 292], c2: [135, 262] },
    { a: [588, 158], b: [486, 280], c1: [588, 232], c2: [540, 280] },
    { a: [468, 446], b: [368, 400], c1: [410, 446], c2: [368, 442] }
  ]
};
const THREAD = {
  w: 380, h: 224, r: 7,
  cards: { customers: [0, 6, 84, 24], payments: [296, 6, 84, 24], orders: [150, 92, 68, 24], shipments: [290, 172, 90, 24], products: [0, 172, 78, 24] },
  rels: [
    { a: [150, 104], b: [42, 30], c1: [92, 104], c2: [42, 84] },
    { a: [338, 30], b: [218, 104], c1: [338, 82], c2: [272, 104] },
    { a: [290, 184], b: [184, 116], c1: [238, 184], c2: [184, 166] }
  ]
};
function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
const f1 = (n) => Math.round(n * 10) / 10;

function art(P, META, G, mode, id) {
  const hero = mode === 'hero';
  const names = Object.keys(G.cards);
  let o = `<svg class="art art--${mode}" viewBox="0 0 ${G.w} ${G.h}" preserveAspectRatio="${hero ? 'xMidYMid meet' : 'xMidYMid meet'}" xmlns="http://www.w3.org/2000/svg" focusable="false"`;
  o += hero ? ' role="img" aria-label="The five sample tables drawn as a map. Four are joined by keys, in three colours. products stands on its own.">' : ' aria-hidden="true">';
  o += '\n<defs>';
  if (hero) {
    o += `<linearGradient id="cf-${id}" x1="0" y1="0" x2="0.35" y2="1"><stop offset="0" stop-color="#38383e" stop-opacity=".92"/><stop offset="1" stop-color="#19191b" stop-opacity=".95"/></linearGradient>`;
    o += `<linearGradient id="ce-${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ededed" stop-opacity=".55"/><stop offset=".5" stop-color="#ededed" stop-opacity=".2"/><stop offset="1" stop-color="#ededed" stop-opacity=".12"/></linearGradient>`;
    o += `<radialGradient id="rg-${id}" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#fff" stop-opacity="1"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>`;
    o += `<mask id="dm-${id}"><rect width="${G.w}" height="${G.h}" fill="url(#rg-${id})"/></mask>`;
    o += `<pattern id="dp-${id}" width="22" height="22" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r="1" fill="#ededed" fill-opacity=".16"/></pattern>`;
  }
  if (hero) {
    // a coloured sheen along the top edge of each card: the colour of the key it holds
    const SHEEN = { customers: ['cust'], payments: ['sales'], shipments: ['cat'], orders: ['cust', 'sales', 'cat'], products: [] };
    for (const t of names) {
      const cs = SHEEN[t] || [];
      const stop = (off, c, op) => `<stop offset="${off}" style="stop-color:${c ? `var(--ps-${c})` : 'var(--color-ink)'}" stop-opacity="${op}"/>`;
      const stops = cs.length === 1 ? stop(0, cs[0], 0.95) + stop(1, cs[0], 0)
        : cs.length ? cs.map((c, i) => stop(f1(i / (cs.length - 1)), c, i === cs.length - 1 ? 0.2 : 0.9)).join('')
          : stop(0, null, 0.3) + stop(1, null, 0);
      o += `<linearGradient id="sh-${t}-${id}" x1="0" y1="0" x2="1" y2="0">${stops}</linearGradient>`;
    }
  }
  o += `<filter id="gl-${id}" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="${hero ? 6 : 4}"/></filter></defs>\n`;
  if (hero) o += `<rect class="art__dots" width="${G.w}" height="${G.h}" fill="url(#dp-${id})" mask="url(#dm-${id})"/>\n`;
  // cards
  for (const t of names) {
    const [x, y, w, h] = G.cards[t], island = t === 'products';
    o += `<g class="tbl${island ? ' tbl--island' : ''}" data-table="${t}"><rect class="tbl__card" x="${x}" y="${y}" width="${w}" height="${h}" rx="${G.r}"${hero ? ` fill="url(#cf-${id})" stroke="url(#ce-${id})"` : ''}/>`;
    if (hero) {
      o += `<path class="tbl__sheen" d="M${x + G.r} ${y}H${x + w - G.r}" stroke="url(#sh-${t}-${id})"/>`;
      o += `<path class="tbl__head" d="M${x} ${y + 38}V${y + G.r}a${G.r} ${G.r} 0 0 1 ${G.r} -${G.r}H${x + w - G.r}a${G.r} ${G.r} 0 0 1 ${G.r} ${G.r}V${y + 38}Z"/>`;
      o += `<text class="tbl__name" x="${x + 16}" y="${y + 24}">${t}</text>`;
      for (let ry = y + 62; ry < y + h - 12; ry += 22) o += `<path class="tbl__rule" d="M${x + 14} ${ry}H${x + w - 14}"/><circle class="tbl__dot" cx="${x + 20}" cy="${ry - 11}" r="1.6"/>`;
    } else {
      o += `<text class="tbl__name" x="${x + w / 2}" y="${y + 16}" text-anchor="middle">${t}</text>`;
    }
    o += '</g>\n';
  }
  // keys
  o += '<g class="rels">\n';
  P.fks.forEach((fk, i) => {
    const r = G.rels[i];
    if (!r) return;
    const d = `M${r.a[0]} ${r.a[1]}C${r.c1[0]} ${r.c1[1]} ${r.c2[0]} ${r.c2[1]} ${r.b[0]} ${r.b[1]}`;
    const cls = REL_CLASS[i] || 'cust';
    o += `<g class="rel rel--${cls}" data-fk="${esc(fk.id)}" style="--pass-delay:${[300, 900, 1500][i] || 0}ms">`;
    o += `<path class="rel__base" d="${d}"/>`;
    o += `<path class="rel__glow" pathLength="1000" d="${d}" filter="url(#gl-${id})"/>`;
    o += `<path class="rel__lit" pathLength="1000" d="${d}"/>`;
    o += `<path class="rel__spark" pathLength="1000" d="${d}"/>`;
    o += `<circle class="rel__many" cx="${r.a[0]}" cy="${r.a[1]}" r="${hero ? 4.5 : 3}"/><circle class="rel__one" cx="${r.b[0]}" cy="${r.b[1]}" r="${hero ? 5.5 : 3.6}"/>`;
    o += '</g>\n';
  });
  return o + '</g>\n</svg>';
}

function artHtml(ctx) {
  const P = ctx.Pure, META = ctx.PureSim.META;
  return { hero: art(P, META, HERO, 'hero', 'hero'), thread: (id) => art(P, META, THREAD, 'thread', id) };
}

/* ---------- regions ---------- */
export function regions(ctx) {
  const A = artHtml(ctx);
  const r = { hero: A.hero };
  for (const k of ['ask', 'flow', 'sql', 'review']) r['thread-' + k] = A.thread(k);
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

/* The font licences ship with the fonts (SIL Open Font License 1.1), read from the packages themselves. */
function licenceText() {
  const parts = [['Inter', '@fontsource-variable/inter/LICENSE'], ['JetBrains Mono', '@fontsource-variable/jetbrains-mono/LICENSE']];
  return parts.map(([name, spec]) => `${name}\n${'='.repeat(name.length)}\n\n${readFileSync(require.resolve(spec), 'utf8').trim()}\n`).join('\n\n');
}

export default function bakePlugin() {
  return {
    name: 'puresql-bake',
    transformIndexHtml: { order: 'pre', handler: (html) => bake(html, regions(loadSite())) },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'licenses/fonts.txt', source: licenceText() });
    }
  };
}
