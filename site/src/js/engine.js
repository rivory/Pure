/* pureSQL simulation engine.
 * A small, deterministic fake: canned shop data and a tiny SQL reader.
 * It is NOT PostgreSQL and it never talks to a database or a model.
 */
(function (root) {
  'use strict';

  var NOW = '2026-12-09 10:00'; // the simulation's fixed "now"

  /* ---------- canned data ---------- */
  var META = {
    customers: [['id', 'int4', 'key'], ['name', 'text'], ['email', 'text'], ['country', 'text'], ['vip', 'bool'], ['joined_on', 'date'], ['notes', 'text']],
    products: [['id', 'int4', 'key'], ['name', 'text'], ['category', 'text'], ['price', 'numeric'], ['active', 'bool']],
    orders: [['id', 'int4', 'key'], ['customer_id', 'int4'], ['status', 'text'], ['total', 'numeric'], ['created_at', 'timestamptz'], ['shipped_at', 'timestamptz']],
    payments: [['id', 'int4', 'key'], ['order_id', 'int4'], ['amount', 'numeric'], ['method', 'text'], ['paid_at', 'timestamptz']],
    shipments: [['id', 'int4', 'key'], ['order_id', 'int4'], ['service', 'text'], ['shipped_at', 'timestamptz'], ['delivered_at', 'timestamptz']]
  };
  var TABLE_ORDER = ['customers', 'orders', 'payments', 'products', 'shipments'];

  function lcg(seed) { var s = seed >>> 0; return function () { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; }
  function p2(n) { return (n < 10 ? '0' : '') + n; }
  function stamp(ms) { var d = new Date(ms); return d.getUTCFullYear() + '-' + p2(d.getUTCMonth() + 1) + '-' + p2(d.getUTCDate()) + ' ' + p2(d.getUTCHours()) + ':' + p2(d.getUTCMinutes()); }
  function ms(s) { var m = /^(\d{4})-(\d\d)-(\d\d)(?: (\d\d):(\d\d))?/.exec(s); return Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0)); }
  function money(x) { return Math.round(x * 100) / 100; }

  function build() {
    var customers = [
      [1, 'Hana Novak', 'hana.novak@example.com', 'Czechia', true, '2025-02-11', 'Pays by invoice. Prefers a single parcel for each order.'],
      [2, 'Lucie Martin', 'lucie.martin@example.com', 'France', false, '2025-04-03', 'Asked twice about delivery times in November. Parcels to the Lyon address need a signature, so a shipment can wait at the depot until she collects it. Tell her when an order is held, and do not close the thread before she confirms.'],
      [3, 'Amara Okafor', 'amara.okafor@example.com', 'United Kingdom', true, '2025-01-20', null],
      [4, 'Priya Raman', 'priya.raman@example.com', 'India', false, '2025-06-18', null],
      [5, 'Sofia Rossi', 'sofia.rossi@example.com', 'Italy', false, '2025-07-02', 'Orders gifts for a small studio, often in pairs.'],
      [6, 'Mateo Alvarez', 'mateo.alvarez@example.com', 'Spain', false, '2025-08-14', null],
      [7, 'Jonas Weber', 'jonas.weber@example.com', 'Germany', true, '2025-03-09', null],
      [8, 'Daniel Cohen', 'daniel.cohen@example.com', 'United States', false, '2025-09-27', null],
      [9, 'Ingrid Larsen', 'ingrid.larsen@example.com', 'Norway', false, '2025-10-05', null],
      [10, 'Kenji Mori', 'kenji.mori@example.com', 'Japan', false, '2025-11-21', null],
      [11, 'Chloe Dubois', 'chloe.dubois@example.com', 'Belgium', false, '2026-01-16', null],
      [12, 'Tomas Silva', 'tomas.silva@example.com', 'Portugal', false, '2026-11-30', 'Joined last week and has not ordered yet.']
    ];
    var products = [
      [1, 'Notebook A5', 'stationery', 6.5, true], [2, 'Fountain pen', 'stationery', 24, true], [3, 'Ink cartridges, 6 pack', 'stationery', 4.9, true],
      [4, 'Desk lamp', 'home office', 39.9, true], [5, 'Monitor stand', 'home office', 54, true], [6, 'Cable organiser', 'home office', 8.75, true],
      [7, 'Canvas tote', 'bags', 18, true], [8, 'Laptop sleeve 14 inch', 'bags', 29.5, true], [9, 'Ceramic mug', 'kitchen', 12, true], [10, 'Pour-over set', 'kitchen', 36, false]
    ];
    var rnd = lcg(20261209);
    var counts = { 1: 8, 3: 6, 4: 5, 2: 5, 5: 4, 6: 3, 7: 3, 8: 3, 9: 2, 10: 2, 11: 1 };
    var pool = [];
    Object.keys(counts).forEach(function (k) { for (var i = 0; i < counts[k]; i++) pool.push(+k); });
    for (var i = pool.length - 1; i > 0; i--) { var j = Math.floor(rnd() * (i + 1)); var t = pool[i]; pool[i] = pool[j]; pool[j] = t; }
    var now = ms(NOW), day = 86400000, base = Date.UTC(2026, 8, 15, 8, 0);
    var orders = [], payments = [], shipments = [], pid = 5001, sid = 7001;
    var methods = ['card', 'bank transfer', 'wallet'];
    for (var n = 0; n < pool.length; n++) {
      var created = base + Math.round(n * 1.95 * day) + Math.floor(rnd() * 12) * 3600000 + Math.floor(rnd() * 60) * 60000;
      var cust = pool[n], age = (now - created) / day, r = rnd(), status;
      if (age > 14) status = r < 0.68 ? 'shipped' : r < 0.82 ? 'cancelled' : 'pending';
      else if (age > 7) status = r < 0.4 ? 'shipped' : r < 0.6 ? 'paid' : r < 0.9 ? 'pending' : 'cancelled';
      else status = r < 0.1 ? 'shipped' : r < 0.5 ? 'paid' : r < 0.95 ? 'pending' : 'cancelled';
      var total = money(18 + rnd() * 290), shippedAt = null;
      if (status === 'shipped') {
        var delay = (cust === 2 ? 72 + rnd() * 40 : 22 + rnd() * 40) * 3600000;
        shippedAt = created + delay;
        if (shippedAt > now) { status = 'paid'; shippedAt = null; }
      }
      orders.push([1001 + n, cust, status, total, stamp(created), shippedAt ? stamp(shippedAt) : null]);
      if (status === 'paid' || status === 'shipped') payments.push([pid++, 1001 + n, total, methods[Math.floor(rnd() * 3)], stamp(created + (3 + Math.floor(rnd() * 87)) * 60000)]);
      if (status === 'shipped') {
        var dl = shippedAt + (2 + Math.floor(rnd() * 3)) * day;
        shipments.push([sid++, 1001 + n, rnd() < 0.3 ? 'express' : 'standard', stamp(shippedAt), dl <= now ? stamp(dl) : null]);
      }
    }
    return { customers: customers, products: products, orders: orders, payments: payments, shipments: shipments };
  }

  var DB = build();
  function reset() { DB = build(); }

  /* ---------- tokenizer ---------- */
  var KW = {};
  ('select from where group by having order limit offset join inner left right full outer cross on as and or not in is null like ilike between distinct asc desc true false case when then else end union intersect except with insert update delete create drop alter truncate begin commit rollback start transaction work abort explain analyze set show using natural all any exists over partition returning into values default nulls first last cast interval grant revoke copy vacuum').split(' ').forEach(function (k) { KW[k] = 1; });

  function SqlError(msg, pos, len, extra) { var e = new Error(msg); e.sql = true; e.pos = pos == null ? -1 : pos; e.len = len || 0; if (extra) for (var k in extra) e[k] = extra[k]; return e; }

  function tokenize(src) {
    var out = [], i = 0, n = src.length, m;
    while (i < n) {
      var c = src[i];
      if (/\s/.test(c)) { i++; continue; }
      if (c === '-' && src[i + 1] === '-') { while (i < n && src[i] !== '\n' && src[i] !== '\r') i++; continue; }
      if (c === '/' && src[i + 1] === '*') { var cl = src.indexOf('*/', i + 2); if (cl < 0) throw SqlError('unterminated /* comment', i, n - i); i = cl + 2; continue; }
      if (c === "'") {
        var j = i + 1, v = '';
        for (;;) { if (j >= n) throw SqlError('unterminated quoted string', i, n - i); if (src[j] === "'") { if (src[j + 1] === "'") { v += "'"; j += 2; continue; } break; } v += src[j++]; }
        out.push({ t: 'str', v: v, s: i, e: j + 1 }); i = j + 1; continue;
      }
      if (c === '"') {
        var k = src.indexOf('"', i + 1); if (k < 0) throw SqlError('unterminated quoted identifier', i, n - i);
        out.push({ t: 'id', v: src.slice(i + 1, k), s: i, e: k + 1, quoted: true }); i = k + 1; continue;
      }
      if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] || ''))) {
        m = /^(\d+\.?\d*|\.\d+)/.exec(src.slice(i)); out.push({ t: 'num', v: parseFloat(m[1]), s: i, e: i + m[1].length, raw: m[1] }); i += m[1].length; continue;
      }
      if (/[A-Za-z_]/.test(c)) {
        m = /^[A-Za-z_][A-Za-z0-9_$]*/.exec(src.slice(i))[0]; var low = m.toLowerCase();
        out.push({ t: KW[low] ? 'kw' : 'id', v: low, raw: m, s: i, e: i + m.length }); i += m.length; continue;
      }
      var two = src.slice(i, i + 2);
      if (two === '<>' || two === '!=' || two === '<=' || two === '>=' || two === '||' || two === '::') { out.push({ t: 'op', v: two === '!=' ? '<>' : two, s: i, e: i + 2 }); i += 2; continue; }
      if ('=<>+-*/%'.indexOf(c) >= 0) { out.push({ t: 'op', v: c, s: i, e: i + 1 }); i++; continue; }
      if ('(),.;'.indexOf(c) >= 0) { out.push({ t: 'p', v: c, s: i, e: i + 1 }); i++; continue; }
      throw SqlError('syntax error at or near "' + c + '"', i, 1);
    }
    return out;
  }

  /* ---------- parser ---------- */
  var AGG = { count: 1, sum: 1, avg: 1, min: 1, max: 1 };
  var FUNCS = { round: 1, coalesce: 1, upper: 1, lower: 1, length: 1 };
  var UNSUP_KW = { union: 'UNION', intersect: 'INTERSECT', except: 'EXCEPT', with: 'WITH', over: 'window functions', partition: 'window functions', case: 'CASE expressions', cast: 'CAST', exists: 'subqueries', natural: 'NATURAL JOIN', right: 'RIGHT JOIN', full: 'FULL JOIN', cross: 'CROSS JOIN', interval: 'intervals', any: 'ANY', all: 'ALL', using: 'JOIN ... USING' };

  function Unsup(what, tok) { var e = SqlError('Not in this simulation: ' + what, tok ? tok.s : -1, tok ? tok.e - tok.s : 0); e.unsupported = true; e.what = what; return e; }

  function parseSelect(toks, src) {
    var p = 0;
    function peek(o) { return toks[p + (o || 0)]; }
    function atKw(v) { var t = toks[p]; return t && t.t === 'kw' && t.v === v; }
    function atP(v) { var t = toks[p]; return t && t.t === 'p' && t.v === v; }
    function fail() { var t = toks[p]; if (!t) throw SqlError('syntax error at end of input', src.length, 0); throw SqlError('syntax error at or near "' + src.slice(t.s, t.e) + '"', t.s, t.e - t.s); }
    function guardUnsup() { var t = toks[p]; if (t && t.t === 'kw' && UNSUP_KW[t.v]) throw Unsup(UNSUP_KW[t.v], t); }
    function eatKw(v) { if (atKw(v)) { p++; return true; } return false; }
    function needKw(v) { if (!eatKw(v)) { guardUnsup(); fail(); } }
    function eatP(v) { if (atP(v)) { p++; return true; } return false; }
    function needP(v) { if (!eatP(v)) fail(); }
    function ident() { var t = toks[p]; if (t && t.t === 'id') { p++; return t; } fail(); }

    function expr() { return orE(); }
    function orE() { var l = andE(); while (atKw('or')) { p++; l = { t: 'bin', op: 'or', l: l, r: andE() }; } return l; }
    function andE() { var l = notE(); while (atKw('and')) { p++; l = { t: 'bin', op: 'and', l: l, r: notE() }; } return l; }
    function notE() { if (atKw('not')) { p++; return { t: 'un', op: 'not', e: notE() }; } return cmpE(); }
    function cmpE() {
      var l = addE(), t = toks[p];
      if (!t) return l;
      if (t.t === 'op' && /^(=|<>|<|<=|>|>=)$/.test(t.v)) { p++; return { t: 'bin', op: t.v, l: l, r: addE(), pos: t.s }; }
      var not = false;
      if (atKw('not') && toks[p + 1] && toks[p + 1].t === 'kw' && /^(like|ilike|in|between)$/.test(toks[p + 1].v)) { p++; not = true; t = toks[p]; }
      if (t.t === 'kw') {
        if (t.v === 'like' || t.v === 'ilike') { p++; return { t: 'like', e: l, pat: addE(), not: not, ci: t.v === 'ilike' }; }
        if (t.v === 'in') {
          p++; needP('(');
          if (atKw('select')) throw Unsup('subqueries', toks[p]);
          var list = [expr()]; while (eatP(',')) list.push(expr()); needP(')');
          return { t: 'in', e: l, list: list, not: not };
        }
        if (t.v === 'between') { p++; var lo = addE(); needKw('and'); var hi = addE(); return { t: 'between', e: l, lo: lo, hi: hi, not: not }; }
        if (t.v === 'is') {
          p++; var neg = eatKw('not'); var w = toks[p];
          if (w && w.t === 'kw' && (w.v === 'null' || w.v === 'true' || w.v === 'false')) { p++; return { t: 'is', e: l, not: neg, what: w.v }; }
          fail();
        }
      }
      return l;
    }
    function addE() { var l = mulE(); for (;;) { var t = toks[p]; if (t && t.t === 'op' && (t.v === '+' || t.v === '-' || t.v === '||')) { p++; l = { t: 'bin', op: t.v, l: l, r: mulE(), pos: t.s }; } else return l; } }
    function mulE() { var l = unE(); for (;;) { var t = toks[p]; if (t && t.t === 'op' && (t.v === '*' || t.v === '/' || t.v === '%')) { p++; l = { t: 'bin', op: t.v, l: l, r: unE(), pos: t.s }; } else return l; } }
    function unE() { var t = toks[p]; if (t && t.t === 'op' && (t.v === '-' || t.v === '+')) { p++; return t.v === '-' ? { t: 'un', op: 'neg', e: unE() } : unE(); } return prim(); }
    function prim() {
      var t = toks[p];
      if (!t) fail();
      if (t.t === 'num') { p++; return { t: 'num', v: t.v, int: /^\d+$/.test(t.raw) }; }
      if (t.t === 'str') { p++; return { t: 'str', v: t.v }; }
      if (t.t === 'kw') {
        if (t.v === 'true' || t.v === 'false') { p++; return { t: 'bool', v: t.v === 'true' }; }
        if (t.v === 'null') { p++; return { t: 'null' }; }
        guardUnsup(); fail();
      }
      if (t.t === 'p' && t.v === '(') {
        p++;
        if (atKw('select')) throw Unsup('subqueries', toks[p]);
        var e = expr(); needP(')'); return e;
      }
      if (t.t === 'id') {
        p++;
        if (atP('(')) {
          var name = t.v; p++;
          var node = { t: 'fn', name: name, args: [], pos: t.s, len: t.e - t.s };
          if (!AGG[name] && !FUNCS[name]) throw Unsup('the function ' + name + '()', t);
          if (atKw('distinct')) { p++; node.distinct = true; }
          if (atP(')')) { p++; return node; }
          if (toks[p] && toks[p].t === 'op' && toks[p].v === '*') { p++; node.star = true; needP(')'); return node; }
          node.args.push(expr()); while (eatP(',')) node.args.push(expr()); needP(')');
          return node;
        }
        if (atP('.')) { p++; var c = toks[p]; if (c && c.t === 'op' && c.v === '*') { p++; return { t: 'star', q: t.v, pos: t.s }; } var col = ident(); return { t: 'col', q: t.v, n: col.v, pos: t.s, len: col.e - t.s }; }
        return { t: 'col', q: null, n: t.v, pos: t.s, len: t.e - t.s };
      }
      if (t.t === 'op' && t.v === '*') { p++; return { t: 'star', q: null, pos: t.s }; }
      fail();
    }

    needKw('select');
    var q = { items: [], from: null, joins: [], where: null, group: [], having: null, order: [], limit: null, offset: null, distinct: false };
    if (eatKw('distinct')) q.distinct = true;
    for (;;) {
      var it = { e: expr(), alias: null, s: toks[p - 1] ? toks[p - 1].s : 0 };
      if (eatKw('as')) { var a = toks[p]; if (a && (a.t === 'id' || a.t === 'kw')) { p++; it.alias = a.t === 'id' ? a.v : a.raw; } else fail(); }
      else if (toks[p] && toks[p].t === 'id') { it.alias = toks[p].v; p++; }
      q.items.push(it);
      if (!eatP(',')) break;
    }
    if (eatKw('from')) {
      var tref = function () { if (atP('(')) throw Unsup('subqueries', toks[p]); var tt = ident(), al = null; if (eatKw('as')) al = ident().v; else if (toks[p] && toks[p].t === 'id') al = toks[p++].v; return { name: tt.v, tok: tt, alias: al || tt.v }; };
      q.from = tref();
      if (atP(',')) throw Unsup('comma joins (use JOIN ... ON)', toks[p]);
      for (;;) {
        var kind = null;
        if (atKw('join')) { p++; kind = 'inner'; }
        else if (atKw('inner') && toks[p + 1] && toks[p + 1].v === 'join') { p += 2; kind = 'inner'; }
        else if (atKw('left')) { p++; eatKw('outer'); needKw('join'); kind = 'left'; }
        else { guardUnsup(); break; }
        var tr = tref(); needKw('on'); tr.kind = kind; tr.on = expr(); q.joins.push(tr);
      }
    }
    if (eatKw('where')) q.where = expr();
    if (atKw('group')) { p++; needKw('by'); q.group.push(expr()); while (eatP(',')) q.group.push(expr()); }
    if (eatKw('having')) q.having = expr();
    if (atKw('order')) {
      p++; needKw('by');
      do { var oe = expr(), dir = 'asc'; if (eatKw('asc')) dir = 'asc'; else if (eatKw('desc')) dir = 'desc'; q.order.push({ e: oe, dir: dir }); } while (eatP(','));
    }
    if (eatKw('limit')) { var lt = toks[p]; if (!lt || lt.t !== 'num') fail(); p++; q.limit = lt.v; }
    if (eatKw('offset')) { var ot = toks[p]; if (!ot || ot.t !== 'num') fail(); p++; q.offset = ot.v; }
    if (p < toks.length) { guardUnsup(); fail(); }
    return q;
  }

  /* ---------- binding and evaluation ---------- */
  function lev(a, b) { var d = [], i, j; for (i = 0; i <= a.length; i++) { d[i] = [i]; } for (j = 1; j <= b.length; j++) d[0][j] = j; for (i = 1; i <= a.length; i++) for (j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); return d[a.length][b.length]; }
  function nearest(name, names) { var best = null, bd = 3; names.forEach(function (n) { var d = lev(name, n.toLowerCase()); if (d < bd) { bd = d; best = n; } }); return best; }
  function typeName(v) { return v === null ? 'unknown' : typeof v === 'number' ? 'numeric' : typeof v === 'boolean' ? 'boolean' : 'text'; }

  function bindExpr(n, sources, ctx) {
    switch (n.t) {
      case 'col': {
        var found = [];
        sources.forEach(function (s, si) {
          if (n.q && s.alias !== n.q) return;
          s.cols.forEach(function (c, ci) { if (c[0] === n.n) found.push([si, ci, c[1]]); });
        });
        if (n.q && !sources.some(function (s) { return s.alias === n.q; })) throw SqlError('missing FROM-clause entry for table "' + n.q + '"', n.pos, n.len);
        if (found.length === 0) {
          var all = []; sources.forEach(function (s) { s.cols.forEach(function (c) { all.push(c[0]); }); });
          var ng = nearest(n.n, all), hint = null;
          if (ng) { var owner = sources.filter(function (s) { return s.cols.some(function (c) { return c[0] === ng; }); })[0]; hint = 'Perhaps you meant to reference the column "' + owner.alias + '.' + ng + '".'; }
          throw SqlError('column "' + (n.q ? n.q + '.' : '') + n.n + '" does not exist', n.pos, n.len, { hint: hint });
        }
        if (found.length > 1) throw SqlError('column reference "' + n.n + '" is ambiguous', n.pos, n.len);
        n.si = found[0][0]; n.ci = found[0][1]; n.type = found[0][2]; break;
      }
      case 'fn':
        if (AGG[n.name]) ctx.hasAgg = true;
        n.args.forEach(function (a) { bindExpr(a, sources, ctx); });
        break;
      case 'bin': bindExpr(n.l, sources, ctx); bindExpr(n.r, sources, ctx); break;
      case 'un': case 'is': bindExpr(n.e, sources, ctx); break;
      case 'like': bindExpr(n.e, sources, ctx); bindExpr(n.pat, sources, ctx); break;
      case 'in': bindExpr(n.e, sources, ctx); n.list.forEach(function (a) { bindExpr(a, sources, ctx); }); break;
      case 'between': bindExpr(n.e, sources, ctx); bindExpr(n.lo, sources, ctx); bindExpr(n.hi, sources, ctx); break;
    }
    return n;
  }

  function tyOf(n) {
    switch (n.t) {
      case 'col': return n.type;
      case 'num': return n.int ? 'int4' : 'numeric';
      case 'str': return 'text';
      case 'bool': case 'is': case 'like': case 'in': case 'between': return 'bool';
      case 'null': return 'text';
      case 'un': return n.op === 'not' ? 'bool' : tyOf(n.e);
      case 'bin':
        if (/^(=|<>|<|<=|>|>=|and|or)$/.test(n.op)) return 'bool';
        if (n.op === '||') return 'text';
        var a = tyOf(n.l), b = tyOf(n.r);
        return a === 'numeric' || b === 'numeric' || n.op === '/' ? 'numeric' : 'int4';
      case 'fn':
        if (n.name === 'count' || n.name === 'length') return 'int8';
        if (n.name === 'sum') { var t = tyOf(n.args[0]); return t === 'numeric' ? 'numeric' : 'int8'; }
        if (n.name === 'avg' || n.name === 'round') return 'numeric';
        if (n.name === 'min' || n.name === 'max' || n.name === 'coalesce') return tyOf(n.args[0]);
        return 'text';
    }
    return 'text';
  }

  function key(n) { return JSON.stringify(n, function (k, v) { return (k === 'pos' || k === 'len' || k === 'si' || k === 'ci' || k === 'type') ? undefined : v; }); }

  function cmp(a, b, op, pos) {
    if (a === null || b === null) return null;
    if (typeof a !== typeof b) {
      if (typeof a === 'number' && typeof b === 'string') { var nb = Number(b); if (b.trim() === '' || isNaN(nb)) throw SqlError('invalid input syntax for type numeric: "' + b + '"', pos, 0); b = nb; }
      else if (typeof b === 'number' && typeof a === 'string') { var na = Number(a); if (a.trim() === '' || isNaN(na)) throw SqlError('invalid input syntax for type numeric: "' + a + '"', pos, 0); a = na; }
      else if (typeof a === 'boolean' && typeof b === 'string') { b = /^(t|true|yes|on|1)$/i.test(b); }
      else if (typeof b === 'boolean' && typeof a === 'string') { a = /^(t|true|yes|on|1)$/i.test(a); }
      else throw SqlError('operator does not exist: ' + typeName(a) + ' ' + op + ' ' + typeName(b), pos, 0, { hint: 'No operator matches the given name and argument types. You might need to add explicit type casts.' });
    }
    var c = (typeof a === 'string') ? (a < b ? -1 : a > b ? 1 : 0) : (a < b ? -1 : a > b ? 1 : 0);
    return c;
  }
  function like(v, pat, ci) {
    var re = '^' + pat.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*').replace(/_/g, '.') + '$';
    return new RegExp(re, ci ? 'is' : 's').test(v);
  }

  function ev(n, row, grp) {
    switch (n.t) {
      case 'num': case 'str': case 'bool': return n.v;
      case 'null': return null;
      case 'col': { var r = row ? row[n.si] : null; return r ? r[n.ci] : null; }
      case 'un': { var v = ev(n.e, row, grp); if (v === null) return null; return n.op === 'not' ? !v : -v; }
      case 'is': { var x = ev(n.e, row, grp), res = n.what === 'null' ? x === null : n.what === 'true' ? x === true : x === false; return n.not ? !res : res; }
      case 'bin': {
        if (n.op === 'and') { var l = ev(n.l, row, grp); if (l === false) return false; var r2 = ev(n.r, row, grp); if (r2 === false) return false; return (l === null || r2 === null) ? null : true; }
        if (n.op === 'or') { var l2 = ev(n.l, row, grp); if (l2 === true) return true; var r3 = ev(n.r, row, grp); if (r3 === true) return true; return (l2 === null || r3 === null) ? null : false; }
        var a = ev(n.l, row, grp), b = ev(n.r, row, grp);
        if (/^(=|<>|<|<=|>|>=)$/.test(n.op)) {
          var c = cmp(a, b, n.op, n.pos); if (c === null) return null;
          return n.op === '=' ? c === 0 : n.op === '<>' ? c !== 0 : n.op === '<' ? c < 0 : n.op === '<=' ? c <= 0 : n.op === '>' ? c > 0 : c >= 0;
        }
        if (a === null || b === null) return null;
        if (n.op === '||') return String(a) + String(b);
        if (typeof a !== 'number' || typeof b !== 'number') throw SqlError('operator does not exist: ' + typeName(a) + ' ' + n.op + ' ' + typeName(b), n.pos, 0, { hint: 'No operator matches the given name and argument types. You might need to add explicit type casts.' });
        if ((n.op === '/' || n.op === '%') && b === 0) throw SqlError('division by zero', n.pos, 1);
        var out = n.op === '+' ? a + b : n.op === '-' ? a - b : n.op === '*' ? a * b : n.op === '/' ? a / b : a % b;
        return Math.round(out * 1e8) / 1e8;
      }
      case 'like': { var s = ev(n.e, row, grp), pt = ev(n.pat, row, grp); if (s === null || pt === null) return null; var m = like(String(s), String(pt), n.ci); return n.not ? !m : m; }
      case 'in': {
        var ve = ev(n.e, row, grp); if (ve === null) return null; var sawNull = false, hit = false;
        for (var i = 0; i < n.list.length; i++) { var it = ev(n.list[i], row, grp); if (it === null) { sawNull = true; continue; } if (cmp(ve, it, '=', 0) === 0) { hit = true; break; } }
        if (hit) return !n.not; if (sawNull) return null; return !!n.not;
      }
      case 'between': {
        var bv = ev(n.e, row, grp), lo = ev(n.lo, row, grp), hi = ev(n.hi, row, grp);
        if (bv === null || lo === null || hi === null) return null;
        var inr = cmp(bv, lo, '>=', 0) >= 0 && cmp(bv, hi, '<=', 0) <= 0; return n.not ? !inr : inr;
      }
      case 'fn': {
        if (AGG[n.name]) {
          if (!grp) throw SqlError('aggregate functions are not allowed in WHERE', n.pos, n.len);
          if (n.name === 'count' && n.star) return grp.length;
          var vals = grp.map(function (g) { return ev(n.args[0], g, null); }).filter(function (v) { return v !== null; });
          if (n.distinct) { var seen = {}; vals = vals.filter(function (v) { var k = typeof v + ':' + v; if (seen[k]) return false; seen[k] = 1; return true; }); }
          if (n.name === 'count') return vals.length;
          if (!vals.length) return null;
          if (n.name === 'min' || n.name === 'max') { var best = vals[0]; vals.forEach(function (v) { var c = cmp(v, best, '<', 0); if (n.name === 'min' ? c < 0 : c > 0) best = v; }); return best; }
          if (typeof vals[0] !== 'number') throw SqlError('function ' + n.name + '(' + typeName(vals[0]) + ') does not exist', n.pos, n.len, { hint: 'No function matches the given name and argument types. You might need to add explicit type casts.' });
          var sum = vals.reduce(function (a2, b2) { return a2 + b2; }, 0);
          sum = Math.round(sum * 1e6) / 1e6;
          return n.name === 'sum' ? sum : sum / vals.length;
        }
        var args = n.args.map(function (a3) { return ev(a3, row, grp); });
        if (n.name === 'coalesce') { for (var q = 0; q < args.length; q++) if (args[q] !== null) return args[q]; return null; }
        if (args[0] === null) return null;
        if (n.name === 'upper') return String(args[0]).toUpperCase();
        if (n.name === 'lower') return String(args[0]).toLowerCase();
        if (n.name === 'length') return String(args[0]).length;
        if (n.name === 'round') { var d = args[1] == null ? 0 : args[1], f = Math.pow(10, d); return Math.round(args[0] * f) / f; }
      }
    }
    return null;
  }

  function hasAgg(n) {
    if (!n || typeof n !== 'object') return false;
    if (n.t === 'fn' && AGG[n.name]) return true;
    return ['e', 'l', 'r', 'pat', 'lo', 'hi'].some(function (k) { return n[k] && hasAgg(n[k]); }) || (n.args || []).some(hasAgg) || (n.list || []).some(hasAgg);
  }
  function checkGrouped(n, groupKeys) {
    if (!n || typeof n !== 'object') return;
    if (groupKeys.indexOf(key(n)) >= 0) return;
    if (n.t === 'fn' && AGG[n.name]) return;
    if (n.t === 'col') throw SqlError('column "' + (n.q ? n.q + '.' : '') + n.n + '" must appear in the GROUP BY clause or be used in an aggregate function', n.pos, n.len);
    ['e', 'l', 'r', 'pat', 'lo', 'hi'].forEach(function (k) { if (n[k]) checkGrouped(n[k], groupKeys); });
    (n.args || []).forEach(function (a) { checkGrouped(a, groupKeys); });
    (n.list || []).forEach(function (a) { checkGrouped(a, groupKeys); });
  }

  function colName(it) {
    if (it.alias) return it.alias;
    var e = it.e;
    if (e.t === 'col') return e.n;
    if (e.t === 'fn') return e.name;
    return '?column?';
  }

  function hash(s) { var h = 2166136261; for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }

  function runSelect(q, src) {
    var sources = [], scanned = 0;
    function addSource(tr) {
      if (!META[tr.name]) {
        var ng = nearest(tr.name, TABLE_ORDER);
        throw SqlError('relation "' + tr.name + '" does not exist', tr.tok.s, tr.tok.e - tr.tok.s, { hint: ng ? 'Perhaps you meant the table "' + ng + '".' : 'Tables in this sample: ' + TABLE_ORDER.join(', ') + '.' });
      }
      if (sources.some(function (s) { return s.alias === tr.alias; })) throw SqlError('table name "' + tr.alias + '" specified more than once', tr.tok.s, tr.tok.e - tr.tok.s);
      sources.push({ alias: tr.alias, name: tr.name, cols: META[tr.name], rows: DB[tr.name] });
    }
    var ctx = {}, rows;
    if (q.from) {
      addSource(q.from);
      rows = DB[q.from.name].map(function (r) { return [r]; }); scanned += rows.length;
      q.joins.forEach(function (j) {
        addSource(j);
        var si = sources.length - 1; bindExpr(j.on, sources, ctx);
        if (hasAgg(j.on)) throw SqlError('aggregate functions are not allowed in JOIN conditions', 0, 0);
        var next = [];
        rows.forEach(function (left) {
          var hit = false;
          DB[j.name].forEach(function (r) {
            var cand = left.concat([r]); scanned++;
            if (ev(j.on, cand, null) === true) { next.push(cand); hit = true; }
          });
          if (!hit && j.kind === 'left') next.push(left.concat([null]));
        });
        rows = next;
      });
    } else rows = [[]];

    // expand stars
    var items = [];
    q.items.forEach(function (it) {
      if (it.e.t === 'star') {
        if (!q.from) throw SqlError('SELECT * with no tables specified is not valid', it.e.pos, 1);
        var any = false;
        sources.forEach(function (s, si) {
          if (it.e.q && s.alias !== it.e.q) return; any = true;
          s.cols.forEach(function (c) { items.push({ e: { t: 'col', q: s.alias, n: c[0], si: si, ci: s.cols.indexOf(c), type: c[1] }, alias: null, bound: true }); });
        });
        if (!any) throw SqlError('missing FROM-clause entry for table "' + it.e.q + '"', it.e.pos, 0);
      } else items.push(it);
    });
    items.forEach(function (it) { if (!it.bound) bindExpr(it.e, sources, ctx); });
    if (q.where) { bindExpr(q.where, sources, ctx); if (hasAgg(q.where)) throw SqlError('aggregate functions are not allowed in WHERE', q.where.pos || 0, 0); }
    if (q.having) bindExpr(q.having, sources, ctx);

    // group by: allow ordinals and output names
    var outNames = items.map(colName);
    var groupExprs = q.group.map(function (g) {
      if (g.t === 'num' && g.int) { if (g.v < 1 || g.v > items.length) throw SqlError('GROUP BY position ' + g.v + ' is not in select list', 0, 0); return items[g.v - 1].e; }
      if (g.t === 'col' && !g.q) {
        var srcHas = sources.some(function (s) { return s.cols.some(function (c) { return c[0] === g.n; }); });
        var oi = outNames.indexOf(g.n);
        if (!srcHas && oi >= 0) return items[oi].e;
      }
      return bindExpr(g, sources, ctx);
    });
    q.order.forEach(function (o) {
      var e = o.e;
      if (e.t === 'num' && e.int) { if (e.v < 1 || e.v > items.length) throw SqlError('ORDER BY position ' + e.v + ' is not in select list', 0, 0); o.out = e.v - 1; }
      else if (e.t === 'col' && !e.q && outNames.indexOf(e.n) >= 0) o.out = outNames.indexOf(e.n);
      else bindExpr(e, sources, ctx);
    });

    if (q.where) rows = rows.filter(function (r) { return ev(q.where, r, null) === true; });

    var grouped = q.group.length > 0 || items.some(function (it) { return hasAgg(it.e); }) || (q.having && hasAgg(q.having)) || q.order.some(function (o) { return o.e && o.out == null && hasAgg(o.e); });
    var gkeys = groupExprs.map(key), outRows = [];
    /* which source rows a result row came from, as "table:id" */
    function lineage(tuples) {
      var out = {};
      tuples.forEach(function (t) { t.forEach(function (r, i) { if (r) out[sources[i].name + ':' + r[0]] = 1; }); });
      return Object.keys(out);
    }
    if (grouped) {
      items.forEach(function (it) { checkGrouped(it.e, gkeys); });
      if (q.having) checkGrouped(q.having, gkeys);
      q.order.forEach(function (o) { if (o.out == null) checkGrouped(o.e, gkeys); });
      var groups = [], idx = {};
      rows.forEach(function (r) { var k = JSON.stringify(groupExprs.map(function (g) { return ev(g, r, null); })); if (idx[k] == null) { idx[k] = groups.length; groups.push([]); } groups[idx[k]].push(r); });
      if (!q.group.length && !groups.length) groups.push([]);
      groups.forEach(function (g) {
        var first = g[0] || [];
        if (q.having && ev(q.having, first, g) !== true) return;
        outRows.push({ f: lineage(g), v: items.map(function (it) { return ev(it.e, first, g); }), k: q.order.map(function (o) { return o.out != null ? null : ev(o.e, first, g); }) });
      });
    } else {
      rows.forEach(function (r) { outRows.push({ f: lineage([r]), v: items.map(function (it) { return ev(it.e, r, null); }), k: q.order.map(function (o) { return o.out != null ? null : ev(o.e, r, null); }) }); });
    }
    if (q.distinct) { var seen = {}; outRows = outRows.filter(function (o) { var k = JSON.stringify(o.v); if (seen[k]) return false; seen[k] = 1; return true; }); }
    if (q.order.length) {
      outRows.sort(function (a, b) {
        for (var i = 0; i < q.order.length; i++) {
          var o = q.order[i], x = o.out != null ? a.v[o.out] : a.k[i], y = o.out != null ? b.v[o.out] : b.k[i], c;
          if (x === null && y === null) c = 0; else if (x === null) c = 1; else if (y === null) c = -1;
          else c = typeof x === 'string' ? x.localeCompare(y, 'en') : (x < y ? -1 : x > y ? 1 : 0);
          if (c !== 0) return o.dir === 'desc' ? -c : c;
        }
        return 0;
      });
    }
    var all = outRows.length, off = q.offset || 0;
    var page = outRows.slice(off, q.limit != null ? off + q.limit : undefined);
    return {
      kind: 'rows', columns: items.map(function (it, i) { return { name: outNames[i], type: tyOf(it.e) }; }), rows: page.map(function (o) { return o.v; }), from: page.map(function (o) { return o.f; }), total: all,
      ms: 2 + (hash(src.replace(/\s+/g, ' ').trim().toLowerCase()) % 14) + Math.min(14, Math.floor(scanned / 60))
    };
  }

  /* ---------- statements and transactions ---------- */
  var FIRST_UNSUP = {
    insert: 'writes. In the app, a change is staged and reviewed before it runs.', update: 'writes. In the app, a change is staged and reviewed before it runs.', delete: 'writes. In the app, a change is staged and reviewed before it runs.',
    truncate: 'writes. In the app, a change is staged and reviewed before it runs.', drop: 'schema changes.', create: 'schema changes (creating tables is not in the first version of the app either).', alter: 'schema changes.',
    explain: 'EXPLAIN.', with: 'WITH (common table expressions).', set: 'SET.', show: 'SHOW.', copy: 'COPY.', grant: 'permissions.', revoke: 'permissions.', vacuum: 'maintenance commands.', analyze: 'maintenance commands.'
  };
  var SUGGEST = {
    write: 'SELECT id, status, total FROM orders WHERE status = \'pending\' ORDER BY created_at LIMIT 10;',
    other: 'SELECT status, COUNT(*) AS orders, SUM(total) AS revenue FROM orders GROUP BY status ORDER BY revenue DESC;'
  };

  function splitStatements(toks) {
    var out = [], cur = [];
    toks.forEach(function (t) { if (t.t === 'p' && t.v === ';') { if (cur.length) out.push(cur); cur = []; } else cur.push(t); });
    if (cur.length) out.push(cur);
    return out;
  }

  function exec(sql, tx) {
    tx = tx || 'idle';
    var results = [], toks;
    try { toks = tokenize(sql); } catch (e) { return { tx: tx === 'open' ? 'failed' : tx, results: [errRes(e)] }; }
    var stmts = splitStatements(toks);
    if (!stmts.length) return { tx: tx, results: [{ kind: 'empty', message: 'Nothing to run. Write a SELECT, or press the Cmd or Ctrl K key to open a table.' }] };
    for (var i = 0; i < stmts.length; i++) {
      var st = stmts[i], first = st[0], kw = first.t === 'kw' ? first.v : null, res;
      if (kw === 'begin' || kw === 'start') {
        var okb = kw === 'begin' || (st[1] && st[1].v === 'transaction');
        if (!okb) { res = errRes(SqlError('syntax error at or near "' + sql.slice(st[1].s, st[1].e) + '"', st[1].s, st[1].e - st[1].s)); if (tx === 'open') tx = 'failed'; }
        else if (tx === 'idle') { tx = 'open'; res = { kind: 'tx', command: 'BEGIN', message: 'BEGIN. A transaction is open. Nothing is final until COMMIT.' }; }
        else if (tx === 'failed') res = errRes(SqlError('current transaction is aborted, commands ignored until end of transaction block'));
        else res = { kind: 'tx', command: 'BEGIN', notice: true, message: 'WARNING: there is already a transaction in progress.' };
      } else if (kw === 'commit' || kw === 'end') {
        if (tx === 'idle') res = { kind: 'tx', command: 'COMMIT', notice: true, message: 'WARNING: there is no transaction in progress.' };
        else if (tx === 'failed') { tx = 'idle'; res = { kind: 'tx', command: 'ROLLBACK', message: 'ROLLBACK. The transaction had failed, so COMMIT rolled it back.' }; }
        else { tx = 'idle'; res = { kind: 'tx', command: 'COMMIT', message: 'COMMIT. This simulation has no writes, so nothing was written. In the app a commit is final.' }; }
      } else if (kw === 'rollback' || kw === 'abort') {
        if (tx === 'idle') res = { kind: 'tx', command: 'ROLLBACK', notice: true, message: 'WARNING: there is no transaction in progress.' };
        else { tx = 'idle'; res = { kind: 'tx', command: 'ROLLBACK', message: 'ROLLBACK. The transaction was closed and nothing was kept.' }; }
      } else if (tx === 'failed') {
        res = errRes(SqlError('current transaction is aborted, commands ignored until end of transaction block'));
      } else if (kw === 'select') {
        var text = sql.slice(first.s, st[st.length - 1].e);
        try { res = runSelect(parseSelect(st, sql), text); }
        catch (e2) { res = errRes(e2); if (tx === 'open') tx = 'failed'; }
      } else if (kw && FIRST_UNSUP[kw]) {
        res = { kind: 'unsupported', message: 'Not in this simulation: ' + FIRST_UNSUP[kw], suggestion: SUGGEST[/writes/.test(FIRST_UNSUP[kw]) ? 'write' : 'other'], writes: /writes/.test(FIRST_UNSUP[kw]), start: first.s, len: first.e - first.s };
      } else {
        res = errRes(SqlError('syntax error at or near "' + sql.slice(first.s, first.e) + '"', first.s, first.e - first.s));
        if (tx === 'open') tx = 'failed';
      }
      res.sql = sql.slice(first.s, st[st.length - 1].e);
      results.push(res);
      if (res.kind === 'error') break;
    }
    return { tx: tx, results: results };
  }

  function errRes(e) {
    if (!e || !e.sql) return { kind: 'error', message: 'Internal error in the simulation: ' + (e && e.message), pos: -1, len: 0 };
    if (e.unsupported) return { kind: 'unsupported', message: e.message, suggestion: SUGGEST.other, start: e.pos, len: e.len };
    return { kind: 'error', message: e.message, hint: e.hint || null, pos: e.pos, len: e.len };
  }

  /* ---------- formatting for cells ---------- */
  function fmtNum(v, type) {
    if (type === 'int4' || type === 'int8') return String(v);
    var r = Math.round(v * 10000) / 10000;
    if (Math.abs(r * 100 - Math.round(r * 100)) < 1e-9) return r.toFixed(2);
    return String(r);
  }
  function fmtCell(v, type) {
    if (v === null || v === undefined) return 'NULL';
    if (typeof v === 'boolean') return v ? 'true' : 'false';
    if (typeof v === 'number') return fmtNum(v, type);
    return String(v);
  }

  function tables() { return TABLE_ORDER.map(function (t) { return { name: t, cols: META[t], count: DB[t].length }; }); }

  var api = { exec: exec, tokenize: tokenize, tables: tables, reset: reset, fmtCell: fmtCell, META: META, NOW: NOW, KW: KW, data: function () { return DB; }, ms: ms };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.PureSim = api;
})(typeof window !== 'undefined' ? window : globalThis);
