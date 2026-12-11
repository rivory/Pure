/* Small shared helpers: escaping, SQL colouring through the engine's tokenizer, a results grid, money.
 * No DOM access here, so the same code builds the static no-JS output in scripts/bake-site.mjs. */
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

  /* A results grid from one engine result ({columns, rows, total}). max limits the rows drawn. */
  function grid(res, max, cap) {
    var cols = res.columns, rows = res.rows.slice(0, max || res.rows.length), h = '<div class="grid__wrap" tabindex="0" role="region" aria-label="' + esc(cap || 'Results') + ', scrollable"><table class="grid"' + (cap ? ' aria-label="' + esc(cap) + '"' : '') + '><thead><tr>';
    cols.forEach(function (c) { h += '<th scope="col"' + (NUM[c.type] ? ' class="num"' : '') + '>' + esc(c.name) + '<span class="grid__type">' + esc(c.type) + '</span></th>'; });
    h += '</tr></thead><tbody>';
    rows.forEach(function (r) {
      h += '<tr>';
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

  /* The steps of a plan or workflow. step = {name, state: 'wait' | 'run' | 'done', rows, sql}. */
  function steps(list, showSql) {
    var h = '<ol class="steps">';
    list.forEach(function (s, i) {
      var status = s.state === 'done' ? esc(s.rows) : s.state === 'run' ? 'running' : (s.quiet ? '' : 'waiting');
      h += '<li class="step step--' + s.state + '"><span class="step__n">' + (i + 1) + '</span><span class="step__name">' + esc(s.name) + '</span><span class="step__rows">' + status + '</span>';
      if (showSql && s.sql) h += '<pre class="code step__sql"><code>' + hl(s.sql) + '</code></pre>';
      h += '</li>';
    });
    return h + '</ol>';
  }

  P.steps = steps;
  P.esc = esc; P.hl = hl; P.grid = grid; P.money = money; P.plural = plural; P.run = run;
})();
