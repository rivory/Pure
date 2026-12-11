#!/usr/bin/env node
/* Checks the static marketing site in website/ before it is published. No dependencies, Node 22, quick.
 *
 *   node scripts/check-site.mjs [dir]
 *
 * It fails on:
 *   - any http(s) URL (or protocol-relative //host URL) except https://github.com/rivory/Pure and its sub-paths,
 *     and the W3C SVG namespace string in an xmlns attribute or in an .svg file (it is a name, not a request);
 *   - type="module" scripts, ES module syntax in js/, root-absolute paths (they break under /Pure/);
 *   - a relative href, src, CSS url() or @import that does not resolve to a file;
 *   - a #anchor with no matching id in the page;
 *   - words the page must not claim in its own voice: download, a version number such as v1., "% faster",
 *     "trusted by", customers, a price such as $5 or a price period (per month, /mo, /seat), testimonial,
 *     benchmark, links to installers. The word list is checked against the visible text of every .html file
 *     EXCEPT elements marked data-demo or data-sample. Demo output and the artwork are labelled invented sample
 *     data (the sample shop has "customers"), so they carry the attribute. Anything else must not say these words;
 *   - prices and price periods are allowed in one place only: the data-pricing element. There must be exactly
 *     one, it must say "Proposed" and "Nothing is for sale", and it must hold no link and no button. Every
 *     other banned word stays banned inside it;
 *   - website/index.html not matching scripts/bake-site.mjs (the no-JS output and the ledger are generated).
 * Prettier and ESLint run in frontend/ and never see website/; this script is the only check on it. */
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, dirname, relative, resolve, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const defaultDir = join(here, '..', 'website');
const dir = resolve(process.argv[2] || defaultDir);
const problems = [];
const fail = (file, line, msg) => problems.push(`${relative(process.cwd(), file) || file}${line ? ':' + line : ''}: ${msg}`);

function walk(d, out = []) {
  for (const n of readdirSync(d)) {
    const p = join(d, n);
    if (statSync(p).isDirectory()) walk(p, out); else out.push(p);
  }
  return out;
}
const lineOf = (text, idx) => text.slice(0, idx).split('\n').length;

const files = walk(dir);
const TEXT = new Set(['.html', '.css', '.js', '.svg', '.json', '.txt', '.webmanifest']);
const ALLOWED_URL = /^https:\/\/github\.com\/rivory\/Pure(?:[/?#].*)?$/;
const SVG_NS = 'http://www.w3.org/2000/svg';

/* ---------- URLs ---------- */
for (const f of files) {
  if (!TEXT.has(extname(f))) continue;
  const text = readFileSync(f, 'utf8');
  for (const m of text.matchAll(/https?:\/\/[^\s"'<>)\\]+/g)) {
    const url = m[0].replace(/[.,;]+$/, '');
    if (ALLOWED_URL.test(url)) continue;
    if (url === SVG_NS) {
      const before = text.slice(Math.max(0, m.index - 12), m.index);
      if (extname(f) === '.svg' || /xmlns="$/.test(before)) continue;
    }
    fail(f, lineOf(text, m.index), `external URL ${url} (only https://github.com/rivory/Pure is allowed)`);
  }
  if (['.html', '.css'].includes(extname(f))) {
    for (const m of text.matchAll(/(?:href|src|url\()\s*=?\s*["']?\s*(\/\/[^\s"')]+)/g)) fail(f, lineOf(text, m.index), `protocol-relative URL ${m[1]}`);
  }
}

/* ---------- scripts ---------- */
for (const f of files) {
  const text = TEXT.has(extname(f)) ? readFileSync(f, 'utf8') : '';
  if (extname(f) === '.html') for (const m of text.matchAll(/<script\b[^>]*\btype\s*=\s*["']?module/gi)) fail(f, lineOf(text, m.index), 'type="module" script (classic scripts only)');
  if (extname(f) === '.mjs') fail(f, 0, '.mjs file in the site (classic scripts only)');
  if (extname(f) === '.js') for (const m of text.matchAll(/^\s*(import\s[^('"]*from\s|import\s*['"]|export\s+(?:default|const|function|class|\{))/gm)) fail(f, lineOf(text, m.index), 'ES module syntax in a classic script');
}

/* ---------- references ---------- */
const idsByFile = new Map();
const idsOf = (f) => {
  if (!idsByFile.has(f)) idsByFile.set(f, new Set([...readFileSync(f, 'utf8').matchAll(/\bid\s*=\s*"([^"]+)"/g)].map((m) => m[1])));
  return idsByFile.get(f);
};
function checkRef(from, line, ref, kind) {
  ref = ref.trim();
  if (!ref || /^(https?:|mailto:|tel:|data:|javascript:)/i.test(ref)) return;
  if (ref.startsWith('//')) return; // reported above
  if (ref.startsWith('/')) return fail(from, line, `root-absolute ${kind} "${ref}" breaks under the /Pure/ sub-path; use a relative path`);
  const [pathPart, hash] = ref.split('#');
  const q = pathPart.split('?')[0];
  const target = q ? resolve(dirname(from), q) : from;
  if (q && !existsSync(target)) return fail(from, line, `${kind} "${ref}" does not resolve to a file`);
  if (hash && extname(target) === '.html') {
    if (!idsOf(target).has(decodeURIComponent(hash))) fail(from, line, `anchor "#${hash}" has no matching id${q ? ' in ' + q : ''}`);
  }
}
for (const f of files) {
  const ext = extname(f);
  if (!['.html', '.css', '.svg'].includes(ext)) continue;
  const text = readFileSync(f, 'utf8');
  if (ext === '.html' || ext === '.svg') for (const m of text.matchAll(/\b(href|src)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) checkRef(f, lineOf(text, m.index), m[2] ?? m[3], m[1].toLowerCase());
  if (ext === '.css') {
    for (const m of text.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)) checkRef(f, lineOf(text, m.index), m[1], 'url()');
    for (const m of text.matchAll(/@import\s+["']([^"']+)["']/g)) checkRef(f, lineOf(text, m.index), m[1], '@import');
  }
}

/* ---------- words the page must not say in its own voice ---------- */
const WORDS = [
  [/\bdownload/i, 'download (there is nothing to download yet)'],
  [/\bv\d+\.\d/i, 'a version number'],
  [/\d\s*%\s*faster/i, '"% faster"'],
  [/trusted by/i, '"trusted by"'],
  [/\bcustomers?\b/i, '"customers" (a customer claim)'],
  [/\$\s?\d|\d\s?(?:USD|EUR)\b|€\s?\d|£\s?\d/i, 'a price'],
  [/\btestimonial/i, 'a testimonial'],
  [/\bbenchmark/i, 'a benchmark'],
  [/\bper (?:month|year|seat|user)\b|\/\s?(?:mo|month|yr|year|seat|user)\b/i, 'a price period']
];
const PRICE_WORDS = new Set(['a price', 'a price period']);
/* Visible text of an html file, without scripts, styles, comments, and without elements marked data-demo or data-sample. */
function ownVoice(html) {
  let s = html.replace(/<!--[\s\S]*?-->/g, (c) => c.replace(/[^\n]/g, ' ')).replace(/<script\b[\s\S]*?<\/script>/gi, (c) => c.replace(/[^\n]/g, ' ')).replace(/<style\b[\s\S]*?<\/style>/gi, (c) => c.replace(/[^\n]/g, ' '));
  let out = '', last = 0, skip = null, depth = 0;
  const re = /<(\/?)([a-zA-Z][\w-]*)([^>]*)>/g;
  let m;
  const VOID = new Set(['br', 'img', 'input', 'link', 'meta', 'hr', 'path', 'rect', 'circle', 'ellipse', 'line']);
  while ((m = re.exec(s))) {
    if (!skip) out += s.slice(last, m.index) + ' ';
    else out += s.slice(last, m.index).replace(/[^\n]/g, ' ');
    last = m.index + m[0].length;
    const closing = m[1] === '/', name = m[2].toLowerCase(), attrs = m[3];
    if (skip) {
      if (name === skip && !closing && !/\/\s*$/.test(attrs)) depth++;
      else if (name === skip && closing && --depth === 0) skip = null;
    } else if (!closing && !VOID.has(name) && !/\/\s*$/.test(attrs) && /\bdata-(?:demo|sample|pricing)\b/.test(attrs)) { skip = name; depth = 1; }
    if (!skip) for (const a of attrs.matchAll(/\b(?:content|alt|title|aria-label)\s*=\s*"([^"]*)"/g)) out += ' ' + a[1] + ' ';
  }
  if (!skip) out += s.slice(last);
  return out;
}
/* The inner html of every element that carries an attribute, found by walking tags (nesting counted). */
function elementsWith(html, attr) {
  const s = html.replace(/<!--[\s\S]*?-->/g, (c) => c.replace(/[^\n]/g, ' '));
  const re = /<(\/?)([a-zA-Z][\w-]*)([^>]*)>/g, VOID = new Set(['br', 'img', 'input', 'link', 'meta', 'hr', 'path', 'rect', 'circle', 'ellipse', 'line']);
  const out = [];
  let m, open = null;
  while ((m = re.exec(s))) {
    const closing = m[1] === '/', name = m[2].toLowerCase(), self = /\/\s*$/.test(m[3]);
    if (open) {
      if (name === open.name && !closing && !self) open.depth++;
      else if (name === open.name && closing && --open.depth === 0) { out.push({ at: open.at, inner: s.slice(open.from, m.index) }); open = null; }
    } else if (!closing && !VOID.has(name) && !self && new RegExp('\\b' + attr + '\\b').test(m[3])) open = { name, depth: 1, from: m.index + m[0].length, at: m.index };
  }
  return out;
}
const textOf = (html) => html.replace(/<script\b[\s\S]*?<\/script>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&[a-z]+;/g, ' ').replace(/\s+/g, ' ');
let pricingBlocks = 0;
for (const f of files.filter((x) => extname(x) === '.html')) {
  const raw = readFileSync(f, 'utf8');
  const text = ownVoice(raw);
  for (const [re, what] of WORDS) {
    const m = re.exec(text);
    if (m) fail(f, lineOf(text, m.index), `claims ${what}: "${text.slice(Math.max(0, m.index - 20), m.index + 30).replace(/\s+/g, ' ').trim()}" (allowed only inside data-demo or data-sample elements${PRICE_WORDS.has(what) ? ', and prices only inside the data-pricing element' : ''})`);
  }
  for (const el of elementsWith(raw, 'data-pricing')) {
    pricingBlocks++;
    const t = textOf(el.inner), line = lineOf(raw, el.at);
    if (!/Proposed/.test(t)) fail(f, line, 'the data-pricing element must say "Proposed"');
    if (!/Nothing is for sale/.test(t)) fail(f, line, 'the data-pricing element must say "Nothing is for sale"');
    if (/<a[\s>]/i.test(el.inner)) fail(f, line, 'the data-pricing element holds a link; the only call to action is GitHub, outside it');
    if (/<button[\s>]/i.test(el.inner) || /role\s*=\s*"button"/i.test(el.inner)) fail(f, line, 'the data-pricing element holds a button');
    for (const [re, what] of WORDS) {
      if (PRICE_WORDS.has(what)) continue;
      const m = re.exec(t);
      if (m) fail(f, line, `claims ${what} inside the pricing block: "${t.slice(Math.max(0, m.index - 20), m.index + 30).trim()}"`);
    }
  }
}
if (pricingBlocks !== 1) fail(join(dir, 'index.html'), 0, `expected exactly one data-pricing element, found ${pricingBlocks}`);
for (const f of files) if (/\.(dmg|exe|msi|pkg|appimage|deb|rpm|zip)$/i.test(f)) fail(f, 0, 'installer or archive in the site');
for (const f of files.filter((x) => extname(x) === '.html')) {
  const text = readFileSync(f, 'utf8');
  for (const m of text.matchAll(/\bhref\s*=\s*"([^"]*\.(?:dmg|exe|msi|pkg|appimage|deb|rpm|zip)[^"]*)"/gi)) fail(f, lineOf(text, m.index), `link to an installer: ${m[1]}`);
}

/* ---------- generated parts are current ---------- */
if (dir === resolve(defaultDir)) {
  const { bakedIndex } = await import('./bake-site.mjs');
  const { src, out } = bakedIndex();
  if (src !== out) fail(join(dir, 'index.html'), 0, 'out of date with the engine and the demos. Run: node scripts/bake-site.mjs');
}

if (problems.length) {
  console.error(`check-site: ${problems.length} problem${problems.length === 1 ? '' : 's'}\n` + problems.map((p) => '  ' + p).join('\n'));
  process.exit(1);
}
console.log(`check-site: ok (${files.length} files in ${relative(process.cwd(), dir) || '.'})`);
