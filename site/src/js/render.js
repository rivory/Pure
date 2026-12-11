/* Small shared helpers: escaping, SQL colouring through the engine's tokenizer, a results grid, money.
 * No DOM access here, so the same code builds the static no-JS output in site/plugins/bake.mjs. */
(function () {
  'use strict';
  var P = (window.Pure = window.Pure || {});
  var Sim = window.PureSim;

  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  /* Colour a SQL text. Tokens come from PureSim.tokenize; the gaps between tokens are whitespace or comments.
     When the text does not tokenize (an open quote while typing), everything before the problem is coloured
     and the rest is left plain. mark = {pos, len} wraps an error range. */
  function hl(sql, mark) {
    var toks, cut = sql.length;
    try { toks = Sim.tokenize(sql); } catch (e) {
      cut = e.sql && e.pos >= 0 ? e.pos : 0;
      try { toks = Sim.tokenize(sql.slice(0, cut)); } catch (e2) { toks = []; cut = 0; }
    }
    var spans = [], at = 0;
    function gap(from, to) {
      var s = sql.slice(from, to), re = /--[^\n]*|\/\*[\s\S]*?\*\//g, m, last = 0;
      while ((m = re.exec(s))) {
        if (m.index > last) spans.push([from + last, from + m.index, '']);
        spans.push([from + m.index, from + m.index + m[0].length, 'com']);
        last = m.index + m[0].length;
      }
      if (last < s.length) spans.push([from + last, to, '']);
    }
    toks.forEach(function (t) {
      if (t.s > at) gap(at, t.s);
      var cls = t.t === 'kw' ? 'kw' : t.t === 'str' ? 'str' : t.t === 'num' ? 'num' : '';
      spans.push([t.s, t.e, cls]);
      at = t.e;
    });
    if (at < cut) gap(at, cut);
    if (cut < sql.length) spans.push([cut, sql.length, '']);
    var out = '';
    spans.forEach(function (sp) {
      var from = sp[0], to = sp[1], cls = sp[2];
      var pieces = [];
      if (mark && mark.pos >= 0 && mark.len > 0 && mark.pos < to && mark.pos + mark.len > from) {
        var a = Math.max(from, mark.pos), b = Math.min(to, mark.pos + mark.len);
        if (a > from) pieces.push([from, a, false]);
        pieces.push([a, b, true]);
        if (b < to) pieces.push([b, to, false]);
      } else pieces.push([from, to, false]);
      pieces.forEach(function (pc) {
        var txt = esc(sql.slice(pc[0], pc[1]));
        if (pc[2]) txt = '<span class="sql-err">' + txt + '</span>';
        out += cls ? '<span class="sql-' + cls + '">' + txt + '</span>' : txt;
      });
    });
    // a zero-length error (end of input) is drawn as a marker at the end
    if (mark && mark.pos >= 0 && !mark.len && mark.pos >= sql.length) out += '<span class="sql-err sql-err--end"> </span>';
    return out;
  }

  var NUM = { int4: 1, int8: 1, numeric: 1, float8: 1 };

  /* A results grid from one engine result ({columns, rows, total}), drawn the way the app's grid is: a row
     number in the gutter, the name of each column with its type under it. max limits the rows drawn.
     opts.box draws a rounded border round it (a table inside a message); without it the grid fills its parent. */
  function grid(res, max, cap, opts) {
    var cols = res.columns, rows = res.rows.slice(0, max || res.rows.length);
    var h = '<div class="grid__wrap' + (opts && opts.box ? ' grid__wrap--box' : '') + '" tabindex="0" role="region" aria-label="' + esc(cap || 'Results') + ', scrollable"><table data-slot class="grid"' + (cap ? ' aria-label="' + esc(cap) + '"' : '') + '><thead><tr><th scope="col" class="gut"><span class="visually-hidden">Row</span></th>';
    cols.forEach(function (c) { h += '<th scope="col"' + (NUM[c.type] ? ' class="num"' : '') + '>' + esc(c.name) + '<span class="grid__type">' + esc(c.type) + '</span></th>'; });
    h += '</tr></thead><tbody>';
    rows.forEach(function (r, n) {
      h += '<tr><td class="gut">' + (n + 1) + '</td>';
      r.forEach(function (v, i) {
        var txt = Sim.fmtCell(v, cols[i].type), cls = (NUM[cols[i].type] ? 'num' : '') + (v === null ? ' null' : '');
        h += '<td' + (cls.trim() ? ' class="' + cls.trim() + '"' : '') + '>' + esc(txt) + '</td>';
      });
      h += '</tr>';
    });
    return h + '</tbody></table></div>';
  }

  function money(n) {
    var s = (Math.round(n * 100) / 100).toFixed(2).split('.');
    return s[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',') + '.' + s[1];
  }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }
  function run(sql) { return Sim.exec(sql).results[0]; }

  /* A tick drawn as the app draws it (the same path as its own tick). */
  var TICK = '<svg class="tick" aria-hidden="true" viewBox="0 0 24 24"><path pathLength="24" d="M5 12.5l4.5 4.5L19 7"></path></svg>';

  /* The tables a SQL text reads, as words: "orders", "orders and customers". */
  function reads(sql) {
    var t = P.analyze ? P.analyze(sql).tables : [];
    if (!t.length) return '';
    return 'reads ' + (t.length === 1 ? t[0] : t.slice(0, -1).join(', ') + ' and ' + t[t.length - 1]);
  }

  P.esc = esc; P.hl = hl; P.grid = grid; P.money = money; P.plural = plural; P.run = run; P.TICK = TICK; P.reads = reads;
})();
