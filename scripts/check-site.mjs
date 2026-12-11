#!/usr/bin/env node
/* Checks the BUILT marketing site before it is published. No dependencies, Node 22, quick.
 *
 *   (cd site && npm ci && npm run build)
 *   node scripts/check-site.mjs [site/dist]
 *
 * pureSQL is not released, so the page may sell it but must not say or imply that anyone can get it or uses it.
 * It fails on:
 *   - any http(s) URL (or protocol-relative //host URL) in html, js, css, svg or json except
 *     https://github.com/rivory/Pure and its sub-paths, and the W3C SVG namespace. The licence texts in
 *     licenses/ are exempt: they are quoted whole and are never requested;
 *   - an href, src or CSS url() that does not resolve in the build. Root-absolute paths must start with /Pure/,
 *     the sub-path GitHub Pages serves; an #anchor needs a matching id;
 *   - words the page must not say in its own voice (outside demo output and sample artwork, which carry
 *     data-demo or data-sample): download and installer wording, "available now", a version number,
 *     "% faster", "trusted by", counts of users or customers, testimonials, ratings, benchmarks, dates, a way
 *     to buy or sign up; and features that must not be mentioned at all (see UNMENTIONABLE);
 *   - a price or a price period anywhere but the one data-pricing element, which may hold no form, field or
 *     button, and no link except to the repository;
 *   - a form or an email field anywhere, or an installer or archive file;
 *   - a mention of an AI feature (AI_TERMS) that is not marked as unreleased: it must sit inside an element with
 *     data-status="coming", or in the FAQ (#faq) or the roadmap (#roadmap), which are about what comes when.
 *     data-status="market" marks the one passage that describes other people's tools;
 *   - an empty <!--bake:...--> region (the page would be blank without JavaScript);
 *   - a size budget: first-load JavaScript, web fonts or CSS (see BUDGET).
 * Prettier and ESLint run in frontend/ and never see site/; this script is the check on the site. */
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, dirname, relative, resolve, extname, sep } from 'node:path';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const dir = resolve(process.argv[2] || join(here, '..', 'site', 'dist'));
const BASE = '/Pure/';
const KB = 1024;
const BUDGET = { js: 120 * KB, fonts: 120 * KB, css: 30 * KB }; // js and css gzipped, fonts as woff2

const problems = [];
const fail = (file, line, msg) => problems.push(`${relative(process.cwd(), file) || file}${line ? ':' + line : ''}: ${msg}`);

if (!existsSync(join(dir, 'index.html'))) {
  console.error(`check-site: no index.html in ${dir}. Build first: (cd site && npm ci && npm run build)`);
  process.exit(1);
}

function walk(d, out = []) {
  for (const n of readdirSync(d)) {
    const p = join(d, n);
    if (statSync(p).isDirectory()) walk(p, out); else out.push(p);
  }
  return out;
}
const lineOf = (text, idx) => text.slice(0, idx).split('\n').length;
const files = walk(dir);
const read = (f) => readFileSync(f, 'utf8');
const rel = (f) => relative(dir, f).split(sep).join('/');

/* ---------- URLs ---------- */
const TEXT = new Set(['.html', '.css', '.js', '.svg', '.json', '.txt', '.webmanifest']);
const ALLOWED_URL = /^https:\/\/github\.com\/rivory\/Pure(?:[/?#].*)?$/;
const SVG_NS = 'http://www.w3.org/2000/svg';
for (const f of files) {
  if (!TEXT.has(extname(f)) || rel(f).startsWith('licenses/')) continue;
  const text = read(f);
  for (const m of text.matchAll(/https?:\/\/[^\s"'`<>)\\]+/g)) {
    const url = m[0].replace(/[.,;]+$/, '');
    if (ALLOWED_URL.test(url) || url === SVG_NS) continue;
    fail(f, lineOf(text, m.index), `external URL ${url} (only https://github.com/rivory/Pure is allowed)`);
  }
  if (['.html', '.css', '.js'].includes(extname(f))) {
    for (const m of text.matchAll(/(?:\b(?:href|src)\s*=\s*|url\(\s*)["']?(\/\/[^\s"')]+)/g)) fail(f, lineOf(text, m.index), `protocol-relative URL ${m[1]}`);
  }
}

/* ---------- references resolve under the sub-path ---------- */
const ids = new Map();
const idsOf = (f) => {
  if (!ids.has(f)) ids.set(f, new Set([...read(f).matchAll(/\bid\s*=\s*"([^"]+)"/g)].map((m) => m[1])));
  return ids.get(f);
};
function checkRef(from, line, ref, kind) {
  ref = ref.trim();
  if (!ref || /^(https?:|mailto:|tel:|data:|javascript:|\/\/)/i.test(ref)) return;
  const [pathPart, hash] = ref.split('#');
  const path = pathPart.split('?')[0];
  let target = from;
  if (path.startsWith('/')) {
    if (!path.startsWith(BASE)) return fail(from, line, `${kind} "${ref}" is outside ${BASE}, where the site is served`);
    target = join(dir, path.slice(BASE.length) || 'index.html');
  } else if (path) target = resolve(dirname(from), path);
  if (path && !existsSync(target)) return fail(from, line, `${kind} "${ref}" does not resolve to a file in the build`);
  if (hash && extname(target) === '.html' && !idsOf(target).has(decodeURIComponent(hash))) fail(from, line, `anchor "#${hash}" has no matching id`);
}
for (const f of files) {
  const ext = extname(f);
  if (!['.html', '.css', '.svg'].includes(ext)) continue;
  const text = read(f);
  if (ext !== '.css') for (const m of text.matchAll(/\s(href|src)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) checkRef(f, lineOf(text, m.index), m[2] ?? m[3], m[1].toLowerCase());
  if (ext === '.css') {
    for (const m of text.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)) checkRef(f, lineOf(text, m.index), m[1], 'url()');
    for (const m of text.matchAll(/@import\s+["']([^"']+)["']/g)) checkRef(f, lineOf(text, m.index), m[1], '@import');
  }
}

/* ---------- the page's words ---------- */
const MONTH = '(?:January|February|March|April|May|June|July|August|September|October|November|December)';
const BANNED = [
  [/\bdownload/i, 'download wording (there is nothing to download)'],
  [/\binstall(?:er|ation)?\b/i, 'installer wording'],
  [/\b(?:available now|now available|out now|get started|try it free|free trial)\b/i, 'that it is available'],
  [/\bv\d+\.\d|\bversion \d/i, 'a version number'],
  [/\d\s*(?:%|percent)\s*(?:faster|quicker|less|more)/i, 'a "% faster" figure'],
  [/\b(?:trusted|used|loved) by\b/i, '"trusted by"'],
  [/\b\d[\d,.]*\s?[km]?\+?\s+(?:users|customers|developers|teams|companies|people)\b/i, 'a count of users or customers'],
  [/\btestimonial/i, 'a testimonial'],
  [/\b(?:rated|ratings?|reviews from|out of 5|stars)\b|★/i, 'a rating'],
  [/\bbenchmark/i, 'a benchmark'],
  [new RegExp(`\\b(?:19|20)\\d\\d\\b|\\b\\d{1,2} ${MONTH}\\b|\\b${MONTH} \\d{1,4}\\b|\\bQ[1-4]\\b`), 'a date'],
  [/\b(?:buy now|buy it|checkout|check out now|sign ?up|subscribe|add to cart|purchase|pre-?order|join the waitlist)\b/i, 'a way to buy or sign up']
];
const PRICE = [
  [/\$\s?\d|\d\s?(?:USD|EUR)\b|€\s?\d|£\s?\d/i, 'a price'],
  [/\bper (?:month|year|seat|user)\b|\/\s?(?:mo|month|yr|year|seat|user)\b|\b(?:monthly|yearly|annually)\b/i, 'a price period']
];
const UNMENTIONABLE = [/\bMCP\b/, /\bdatabase memory\b/i, /\bcodebase intelligence\b/i, /\bspeciali[sz]ed skills\b/i, /\bshared knowledge\b/i, /\bself[- ]hosted runners?\b/i];
/* What the AI phase will bring (docs/build-plan.md, phase 2). */
const AI_TERMS = /\bAI\b|\bAsk\b|\bworkflows?\b|\bplain words\b|\bthe plan\b|\bwith plans\b|\bmodels?\b|\byour own key\b|\bbring-your-own-key\b/;

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const decode = (s) => s.replace(/&nbsp;/g, ' ').replace(/&rsquo;/g, '’').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#36;|&dollar;/g, '$');

/* Walks the tags once and returns every piece of text (and of alt, title, aria-label and content attributes)
 * with what it sits inside. */
function segments(html) {
  const blank = (c) => c.replace(/[^\n]/g, ' ');
  const s = html.replace(/<!--[\s\S]*?-->/g, blank).replace(/(<(script|style)\b[^>]*>)([\s\S]*?)(<\/\2>)/gi, (_, a, _n, body, z) => a + blank(body) + z);
  const re = /<(\/?)([a-zA-Z][\w:-]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/g;
  const out = [];
  const stack = [];
  let last = 0, m;
  const flagsOf = (list) => {
    const has = (re2) => list.some((e) => re2.test(e.attrs));
    return {
      head: list.some((e) => e.name === 'head'),
      sample: has(/\bdata-(?:demo|sample)\b/),
      pricing: has(/\bdata-pricing\b/),
      marked: has(/\bdata-status\s*=\s*"(?:coming|market)"|\bid\s*=\s*"(?:faq|roadmap)"/)
    };
  };
  const push = (text, at, flags) => {
    if (text.trim()) out.push({ text: decode(text).replace(/\s+/g, ' '), line: lineOf(s, at), ...flags });
  };
  while ((m = re.exec(s))) {
    push(s.slice(last, m.index), last, flagsOf(stack));
    last = m.index + m[0].length;
    const [, slash, tag, attrs] = m, name = tag.toLowerCase();
    if (slash) {
      const i = stack.map((e) => e.name).lastIndexOf(name);
      if (i >= 0) stack.length = i;
      continue;
    }
    const el = { name, attrs };
    for (const a of attrs.matchAll(/\b(?:content|alt|title|aria-label|placeholder)\s*=\s*"([^"]*)"/g)) push(a[1], m.index, flagsOf([...stack, el]));
    if (!VOID.has(name) && !/\/\s*$/.test(attrs)) stack.push(el);
  }
  push(s.slice(last), last, flagsOf(stack));
  return out;
}

/* Runs a pattern over text that may be split by tags, and reports the line of each hit. */
function scan(file, segs, rules, say) {
  let all = '';
  const starts = [];
  for (const s of segs) { starts.push([all.length, s.line]); all += s.text + ' '; }
  all = all.replace(/\s/g, ' ');
  for (const [re, what] of rules) {
    const m = re.exec(all);
    if (!m) continue;
    const line = starts.filter(([at]) => at <= m.index).pop()?.[1];
    fail(file, line, `${say(what)}: "${all.slice(Math.max(0, m.index - 25), m.index + m[0].length + 25).trim()}"`);
  }
}

let pricingBlocks = 0;
for (const f of files.filter((x) => extname(x) === '.html')) {
  const html = read(f);
  const segs = segments(html);
  const voice = segs.filter((s) => !s.sample);
  scan(f, voice, BANNED, (what) => `claims ${what}`);
  scan(f, voice.filter((s) => !s.pricing), PRICE, (what) => `${what} outside the data-pricing element`);
  scan(f, segs, UNMENTIONABLE.map((re) => [re, re.source]), () => 'mentions a feature the page must not mention');
  for (const s of segs) {
    if (s.head || s.marked) continue;
    const m = AI_TERMS.exec(s.text);
    if (m) fail(f, s.line, `mentions "${m[0]}" (an AI feature, not released) outside data-status="coming": "${s.text.trim().slice(0, 80)}"`);
  }

  pricingBlocks += (html.match(/<[^>]*\sdata-pricing\b/g) || []).length;
  const block = /<(\w+)\b[^>]*\sdata-pricing\b[^>]*>/.exec(html);
  if (block) {
    const name = block[1], from = block.index;
    let depth = 0, end = html.length;
    for (const t of html.slice(from).matchAll(new RegExp(`<(/?)${name}\\b[^>]*>`, 'g'))) {
      depth += t[1] ? -1 : 1;
      if (!depth) { end = from + t.index; break; }
    }
    const inner = html.slice(from, end), line = lineOf(html, from);
    const tag = /<(form|input|select|textarea|button)\b|role\s*=\s*"button"/i.exec(inner);
    if (tag) fail(f, line, `the data-pricing element holds ${tag[0]}: it takes no form, field or button`);
    for (const a of inner.matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/gi)) {
      const href = /\bhref\s*=\s*"([^"]*)"/.exec(a[0])?.[1] || '';
      const label = a[1].replace(/<[^>]+>/g, ' ').trim();
      if (!ALLOWED_URL.test(href) || /buy|checkout|sign ?up|subscribe|download/i.test(label + ' ' + href)) fail(f, line, `the data-pricing element links "${label}" to ${href}: only a plain link to the repository`);
    }
  }

  for (const m of html.matchAll(/<form\b|<input\b[^>]*type\s*=\s*"email"/gi)) fail(f, lineOf(html, m.index), 'a form or an email field: the page collects nothing');
  for (const m of html.matchAll(/\bhref\s*=\s*"([^"]*\.(?:dmg|exe|msi|pkg|appimage|deb|rpm|zip)[^"]*)"/gi)) fail(f, lineOf(html, m.index), `link to an installer: ${m[1]}`);
  for (const m of html.matchAll(/<!--bake:([\w-]+)-->\s*<!--\/bake:\1-->/g)) fail(f, lineOf(html, m.index), `bake region "${m[1]}" is empty: the page would be blank there without JavaScript`);
}
if (pricingBlocks !== 1) fail(join(dir, 'index.html'), 0, `expected exactly one data-pricing element, found ${pricingBlocks}`);
for (const f of files) if (/\.(dmg|exe|msi|pkg|appimage|deb|rpm|zip)$/i.test(f)) fail(f, 0, 'installer or archive in the site');

/* ---------- size budgets ---------- */
const index = read(join(dir, 'index.html'));
const local = (ref) => join(dir, ref.replace(BASE, ''));
const gz = (list) => list.filter(existsSync).reduce((n, f) => n + gzipSync(readFileSync(f)).length, 0);
const firstJs = [...index.matchAll(/<script\b[^>]*\ssrc="([^"]+)"|<link\b[^>]*rel="modulepreload"[^>]*href="([^"]+)"/g)].map((m) => local(m[1] || m[2]));
const css = files.filter((f) => extname(f) === '.css');
const fonts = [...new Set(css.flatMap((f) => [...read(f).matchAll(/url\(\s*["']?([^"')]+\.woff2)/g)].map((m) => local(m[1]))))];
const sizes = {
  js: gz(firstJs),
  fonts: fonts.filter(existsSync).reduce((n, f) => n + statSync(f).size, 0),
  css: gz(css)
};
const kb = (n) => (n / KB).toFixed(1) + ' KB';
for (const k of Object.keys(BUDGET)) if (sizes[k] > BUDGET[k]) fail(dir, 0, `${k} is ${kb(sizes[k])}, over the budget of ${kb(BUDGET[k])}`);

if (problems.length) {
  console.error(`check-site: ${problems.length} problem${problems.length === 1 ? '' : 's'}\n` + problems.map((p) => '  ' + p).join('\n'));
  process.exit(1);
}
console.log(`check-site: ok (${files.length} files in ${relative(process.cwd(), dir) || '.'}; first-load JS ${kb(sizes.js)} gz, fonts ${kb(sizes.fonts)}, CSS ${kb(sizes.css)} gz)`);
