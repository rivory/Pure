/* Demo 3, the SQL editor, drawn as the app's SQL screen: one tab, the editor with line numbers, the Run bar,
 * and the results grid with the type under each column name and a row count. A real <textarea> sits over a
 * <pre> that carries the colour (the overlay technique), so the caret, selection, input methods and undo are
 * the browser's own. Colour comes from PureSim.tokenize, completion from PureSim.META and the aliases in the
 * text, and every result is the engine's own output. It shows what phase 1 plans for the editor: colour,
 * completion from the schema, run the selection or the statement under the cursor, errors marked at their
 * position. No run time is shown, because none is measured. */
(function () {
  'use strict';
  var P = (window.Pure = window.Pure || {});
  var Sim = window.PureSim, esc = P.esc, META = Sim.META;

  var EX = [
    { name: 'Pending orders', sql: "SELECT id, status, total\nFROM orders\nWHERE status = 'pending'\nORDER BY created_at;" },
    { name: 'Spend by customer', sql: 'SELECT c.name, COUNT(*) AS orders, SUM(o.total) AS spend\nFROM customers c\nJOIN orders o ON o.customer_id = c.id\nGROUP BY c.name\nORDER BY spend DESC;' },
    { name: 'A mistyped column', sql: 'SELECT id, statuz\nFROM orders\nWHERE total > 100;' },
    { name: 'A write', sql: "UPDATE orders SET status = 'cancelled'\nWHERE id = 1002;" }
  ];
  var KEYWORDS = ['SELECT', 'FROM', 'WHERE', 'GROUP BY', 'ORDER BY', 'LIMIT', 'OFFSET', 'JOIN', 'LEFT JOIN', 'ON', 'AS', 'AND', 'OR', 'NOT', 'IN', 'IS NULL', 'IS NOT NULL', 'LIKE', 'BETWEEN', 'DISTINCT', 'HAVING', 'ASC', 'DESC', 'COUNT', 'SUM', 'AVG', 'MIN', 'MAX', 'ROUND', 'COALESCE', 'UPPER', 'LOWER', 'LENGTH'];

  /* ---------- reading the text ---------- */
  function aliases(text) {
    var map = {}, re = /\b(?:from|join)\s+([A-Za-z_]\w*)(?:\s+(?:as\s+)?([A-Za-z_]\w*))?/gi, m;
    while ((m = re.exec(text))) {
      var t = m[1].toLowerCase();
      if (!META[t]) continue;
      map[t] = t;
      var a = m[2] && m[2].toLowerCase();
      if (a && !Sim.KW[a] && !META[a]) map[a] = t;
    }
    return map;
  }

  function statementAt(v, caret) {
    var toks;
    try { toks = Sim.tokenize(v); } catch (e) { return [0, v.length]; }
    var ranges = [], s = 0;
    toks.forEach(function (t) { if (t.t === 'p' && t.v === ';') { ranges.push([s, t.e]); s = t.e; } });
    if (v.slice(s).trim()) ranges.push([s, v.length]);
    if (!ranges.length) return [0, v.length];
    for (var i = 0; i < ranges.length; i++) if (caret <= ranges[i][1]) return ranges[i];
    return ranges[ranges.length - 1];
  }

  function lineCol(v, pos) {
    var before = v.slice(0, Math.max(0, pos)).split('\n');
    return { line: before.length, col: before[before.length - 1].length + 1 };
  }

  function lineNumbers(text) {
    var n = text.split('\n').length, t = '';
    for (var i = 1; i <= n; i++) t += i + (i < n ? '\n' : '');
    return t;
  }

  /* ---------- the result under the editor ---------- */
  function resultHtml(o, v, off) {
    if (o.kind === 'rows') {
      var n = o.rows.length;
      return '<div class="aw-res"><span class="aw-seg"><span>Rows</span></span><span class="aw-hint">' + P.plural(n, 'row', 'rows') + (n > 50 ? ', the first 50 shown' : '') + '</span></div>' + (n ? P.grid(o, 50, 'Query result') : '');
    }
    if (o.kind === 'error') {
      var where = '', pos = o.pos == null ? -1 : o.pos;
      if (v != null && pos >= 0) { var lc = lineCol(v, off + pos); where = 'Line ' + lc.line + ', column ' + lc.col + ': '; }
      return '<div class="aw-msg aw-msg--err" role="group" aria-label="Error"><p><strong>Error.</strong> ' + esc(where + o.message) + '</p>' + (o.hint ? '<p>' + esc(o.hint) + '</p>' : '') + (v != null && pos >= 0 ? '<button type="button" class="abtn abtn--sm" data-goto="' + (off + pos) + ',' + (o.len || 0) + '">Show in the editor</button>' : '') + '</div>';
    }
    if (o.kind === 'unsupported') {
      return '<div class="aw-msg" role="group" aria-label="Not run"><p>' + esc(o.message) + '</p></div>';
    }
    if (o.kind === 'tx') return '<div class="aw-msg"><p>' + esc(o.message) + '</p></div>';
    return '<div class="aw-msg"><p>Nothing to run. Write a SELECT.</p></div>';
  }

  function summary(o) {
    if (o.kind === 'rows') return P.plural(o.rows.length, 'row', 'rows') + '.';
    if (o.kind === 'error') return 'Error. ' + o.message;
    if (o.kind === 'unsupported') return o.message;
    return o.message || 'Nothing to run.';
  }

  P.sql = {
    staticHtml: function () {
      var e = EX[0], o = P.run(e.sql);
      return '<div class="aw-tabs"><div class="aw-tab is-on">' + esc(e.name) + '</div></div>' +
        '<div class="aw-ed aw-ed--static"><pre class="ed__nums" aria-hidden="true">' + lineNumbers(e.sql) + '</pre><pre class="ed__code"><code>' + P.hl(e.sql) + '</code></pre></div>' +
        '<div class="aw-bar"><span class="aw-hint">The output of this query on the sample data. With JavaScript on, this is an editor.</span></div>' +
        '<div class="aw-out">' + resultHtml(o, null, 0) + '</div>';
    },

    init: function (host) {
      host.innerHTML =
        '<div class="aw-tabs" role="tablist"><div class="aw-tab is-on"><span role="tab" aria-selected="true" id="sq-tab"></span></div></div>' +
        '<div class="aw-ed"><pre class="ed__nums" aria-hidden="true"></pre><div class="ed__field"><pre class="ed__hl" aria-hidden="true"><code></code></pre>' +
        '<textarea class="ed__ta" id="sq-ta" rows="5" spellcheck="false" autocomplete="off" autocapitalize="off" wrap="off" aria-label="SQL editor" aria-describedby="sq-help" aria-autocomplete="list" aria-haspopup="listbox" aria-expanded="false" aria-controls="sq-list" role="combobox"></textarea>' +
        '<ul class="ed__list" id="sq-list" role="listbox" aria-label="Suggestions" hidden></ul><span class="ed__probe" aria-hidden="true">0000000000</span></div></div>' +
        '<div class="aw-bar"><button type="button" class="abtn abtn--primary" data-run>Run<kbd>⌘↵</kbd></button><span class="aw-hint" id="sq-help">Cmd or Ctrl+Enter runs. Tab accepts a suggestion, Esc closes it.</span></div>' +
        '<div class="aw-out" data-out></div>';
      var tools = host.parentNode.querySelector('[data-tools]');
      if (tools) tools.innerHTML = '<span class="tools__k" id="sq-ex">Load an example</span>' + EX.map(function (e, i) { return '<button type="button" class="chip" data-ex="' + i + '" aria-describedby="sq-ex">' + esc(e.name) + '</button>'; }).join('');

      var box = host.querySelector('.ed__field'), ta = host.querySelector('.ed__ta'), hlBox = host.querySelector('.ed__hl'), code = hlBox.firstChild;
      var list = host.querySelector('.ed__list'), probe = host.querySelector('.ed__probe'), out = host.querySelector('[data-out]');
      var nums = host.querySelector('.ed__nums'), tab = host.querySelector('#sq-tab');
      var S = { mark: null, items: [], at: 0, from: 0 };

      function draw() {
        code.innerHTML = P.hl(ta.value, S.mark) + '\n ';
        var t = lineNumbers(ta.value);
        if (nums.textContent !== t) nums.textContent = t;
      }
      function sync() { hlBox.scrollTop = ta.scrollTop; hlBox.scrollLeft = ta.scrollLeft; nums.scrollTop = ta.scrollTop; }

      /* ---- completion ---- */
      function closeList() {
        S.items = []; list.hidden = true; ta.setAttribute('aria-expanded', 'false'); ta.removeAttribute('aria-activedescendant');
      }
      function openList(items, from) {
        S.items = items; S.at = 0; S.from = from;
        list.innerHTML = items.map(function (it, i) {
          return '<li role="option" id="sq-o' + i + '" data-i="' + i + '" aria-selected="' + (i === 0) + '"><span class="opt__t">' + esc(it.text) + '</span><span class="opt__k">' + esc(it.kind) + '</span></li>';
        }).join('');
        list.hidden = false; ta.setAttribute('aria-expanded', 'true'); ta.setAttribute('aria-activedescendant', 'sq-o0');
        place();
      }
      function place() {
        var caret = ta.selectionStart, lines = ta.value.slice(0, caret).split('\n'), cs = getComputedStyle(ta);
        var cw = probe.getBoundingClientRect().width / 10, lh = parseFloat(cs.lineHeight);
        var x = parseFloat(cs.paddingLeft) + (lines[lines.length - 1].length - 0) * cw - ta.scrollLeft;
        var y = parseFloat(cs.paddingTop) + lines.length * lh - ta.scrollTop;
        list.style.top = Math.max(0, y + 2) + 'px';
        list.style.left = Math.max(0, Math.min(x, box.clientWidth - list.offsetWidth - 4)) + 'px';
      }
      function choose(i) {
        S.at = (i + S.items.length) % S.items.length;
        Array.prototype.forEach.call(list.children, function (li, k) { li.setAttribute('aria-selected', k === S.at ? 'true' : 'false'); });
        ta.setAttribute('aria-activedescendant', 'sq-o' + S.at);
        var el = list.children[S.at]; if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' });
      }
      function accept() {
        var it = S.items[S.at]; if (!it) return;
        var caret = ta.selectionStart;
        ta.setSelectionRange(S.from, caret);
        // execCommand keeps the browser's undo stack; setRangeText is the fallback where it is missing
        if (!document.execCommand || !document.execCommand('insertText', false, it.text)) {
          ta.setRangeText(it.text, S.from, caret, 'end');
          ta.dispatchEvent(new Event('input', { bubbles: true }));
        }
        closeList();
      }
      function suggest(force) {
        if (ta.selectionStart !== ta.selectionEnd) return closeList();
        var v = ta.value, caret = ta.selectionStart, before = v.slice(0, caret), items = [], from, m;
        var al = aliases(v);
        if ((m = /([A-Za-z_]\w*)\.(\w*)$/.exec(before)) && al[m[1].toLowerCase()]) {
          from = caret - m[2].length;
          META[al[m[1].toLowerCase()]].forEach(function (c) { if (c[0].indexOf(m[2].toLowerCase()) === 0 && c[0] !== m[2]) items.push({ text: c[0], kind: c[1] + ' of ' + al[m[1].toLowerCase()] }); });
        } else if ((m = /\b(?:from|join)\s+(\w*)$/i.exec(before))) {
          from = caret - m[1].length;
          Object.keys(META).forEach(function (t) { if (t.indexOf(m[1].toLowerCase()) === 0 && t !== m[1].toLowerCase()) items.push({ text: t, kind: 'table' }); });
        } else {
          m = /(\w*)$/.exec(before); from = caret - m[1].length;
          var w = m[1].toLowerCase();
          if (!w && !force) return closeList();
          if (/\.$/.test(before)) return closeList();
          Object.keys(META).forEach(function (t) { if (t.indexOf(w) === 0 && t !== w) items.push({ text: t, kind: 'table' }); });
          var used = Object.keys(al).map(function (k) { return al[k]; }).filter(function (t, i, a) { return a.indexOf(t) === i; });
          (used.length ? used : Object.keys(META)).forEach(function (t) { META[t].forEach(function (c) { if (c[0].indexOf(w) === 0 && c[0] !== w && !items.some(function (x) { return x.text === c[0]; })) items.push({ text: c[0], kind: c[1] + ' of ' + t }); }); });
          KEYWORDS.forEach(function (k) { if (w && k.toLowerCase().indexOf(w) === 0 && k.toLowerCase() !== w) items.push({ text: k, kind: 'keyword' }); });
        }
        items = items.slice(0, 7);
        if (!items.length) return closeList();
        openList(items, from);
      }

      /* ---- running ---- */
      function show(o, v, off) {
        S.mark = null;
        if (o.kind === 'error' && o.pos >= 0) S.mark = { pos: off + o.pos, len: o.len || 0 };
        if (o.kind === 'unsupported' && o.start >= 0) S.mark = { pos: off + o.start, len: o.len || 0 };
        draw();
        out.innerHTML = resultHtml(o, v, off);
        P.say(summary(o));
      }
      function runNow(quiet) {
        var v = ta.value, a = ta.selectionStart, b = ta.selectionEnd, text, off;
        if (b > a) { text = v.slice(a, b); off = a; } else { var r = statementAt(v, a); text = v.slice(r[0], r[1]); off = r[0]; }
        var lead = text.length - text.replace(/^\s+/, '').length;
        text = text.trim(); off += lead;
        var o = Sim.exec(text).results[0];
        closeList();
        if (quiet) { S.mark = null; draw(); out.innerHTML = resultHtml(o, v, off); return; }
        show(o, v, off);
        if (o.kind === 'rows') { P.running(host, true); P.query(text, 'sql'); setTimeout(function () { P.running(host, false); }, 1800); }
      }

      function load(i) { tab.textContent = EX[i].name; ta.value = EX[i].sql; S.mark = null; draw(); sync(); closeList(); ta.focus(); ta.setSelectionRange(0, 0); runNow(false); }

      ta.addEventListener('input', function () { S.mark = null; draw(); sync(); suggest(false); });
      ta.addEventListener('scroll', function () { sync(); if (!list.hidden) place(); });
      ta.addEventListener('blur', closeList);
      ta.addEventListener('click', closeList);
      ta.addEventListener('keydown', function (e) {
        var open = !list.hidden;
        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); runNow(false); return; }
        if ((e.ctrlKey || e.metaKey) && e.key === ' ') { e.preventDefault(); suggest(true); return; }
        if (!open) return;
        if (e.key === 'ArrowDown') { e.preventDefault(); choose(S.at + 1); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); choose(S.at - 1); }
        else if (e.key === 'Tab' && !e.shiftKey) { e.preventDefault(); accept(); }
        else if (e.key === 'Escape') { e.preventDefault(); closeList(); }
      });
      list.addEventListener('mousedown', function (e) {
        var li = e.target.closest('li'); if (!li) return;
        e.preventDefault(); S.at = +li.getAttribute('data-i'); accept();
      });

      if (tools) tools.addEventListener('click', function (e) {
        var b = e.target.closest('button[data-ex]'); if (b) load(+b.getAttribute('data-ex'));
      });
      host.addEventListener('click', function (e) {
        var b = e.target.closest('button'); if (!b || !host.contains(b)) return;
        if (b.hasAttribute('data-run')) { runNow(false); ta.focus(); }
        else if (b.hasAttribute('data-goto')) {
          var g = b.getAttribute('data-goto').split(',').map(Number);
          ta.focus(); ta.setSelectionRange(g[0], g[0] + (g[1] || 0));
        }
      });

      tab.textContent = EX[0].name; ta.value = EX[0].sql; draw(); runNow(true);
    }
  };
})();
