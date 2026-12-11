/* Demo 4, review an edit, drawn as the app's grid with staged edits: six real rows of the sample orders table,
 * an edited cell marked as staged, the "changes staged" strip, and the review dialog with before and after and
 * the UPDATE that would run. Edit a cell, review, then apply or keep editing. The engine refuses writes, so this
 * demo clones the rows, changes its own copy, and builds the UPDATE text from the change. That text is shown,
 * never executed. */
(function () {
  'use strict';
  var P = (window.Pure = window.Pure || {});
  var Sim = window.PureSim, esc = P.esc;

  var IDS = [1002, 1011, 1023, 1038, 1041, 1040];
  var STATUSES = ['pending', 'paid', 'shipped', 'cancelled'];

  function baseRows() {
    var D = Sim.data(), names = {};
    D.customers.forEach(function (c) { names[c[0]] = c[1]; });
    return IDS.map(function (id) {
      var o = D.orders.filter(function (r) { return r[0] === id; })[0];
      return { id: o[0], customer: names[o[1]], status: o[2], total: o[3] };
    });
  }

  function lit(v) { return typeof v === 'number' ? Sim.fmtCell(v, 'numeric') : "'" + String(v).replace(/'/g, "''") + "'"; }

  /* The changed rows, from saved values and edits: [{id, customer, changes: [{col, before, after}]}]. */
  function diff(saved, edits) {
    var out = [];
    saved.forEach(function (r) {
      var e = edits[r.id]; if (!e) return;
      var ch = [];
      ['status', 'total'].forEach(function (c) { if (e[c] !== undefined && e[c] !== r[c]) ch.push({ col: c, before: r[c], after: e[c] }); });
      if (ch.length) out.push({ id: r.id, customer: r.customer, changes: ch });
    });
    return out;
  }

  function updates(d) {
    return d.map(function (r) { return 'UPDATE orders SET ' + r.changes.map(function (c) { return c.col + ' = ' + lit(c.after); }).join(', ') + ' WHERE id = ' + r.id + ';'; }).join('\n');
  }

  function cellText(v, col) { return col === 'total' ? Sim.fmtCell(v, 'numeric') : String(v); }
  function count(d) { return d.reduce(function (n, r) { return n + r.changes.length; }, 0); }

  function diffTable(d) {
    var h = '<div class="grid__wrap grid__wrap--box" tabindex="0" role="region" aria-label="Before and after, scrollable"><table data-slot class="grid" aria-label="Before and after"><thead><tr><th scope="col" class="num">id<span class="grid__type">int4</span></th><th scope="col">column<span class="grid__type">text</span></th><th scope="col">before<span class="grid__type">current</span></th><th scope="col">after<span class="grid__type">staged</span></th></tr></thead><tbody>';
    d.forEach(function (r) {
      r.changes.forEach(function (c) {
        h += '<tr><td class="num">' + r.id + '</td><td>' + c.col + '</td><td class="was">' + esc(cellText(c.before, c.col)) + '</td><td class="now">' + esc(cellText(c.after, c.col)) + '</td></tr>';
      });
    });
    return h + '</tbody></table></div>';
  }

  function head(d) { return 'Review ' + P.plural(count(d), 'change', 'changes') + ' to ' + P.plural(d.length, 'row', 'rows') + ' of orders'; }

  function reviewBody(d) {
    return diffTable(d) + '<pre class="code"><code>' + P.hl(updates(d)) + '</code></pre>' +
      '<p class="aw-note">Found by its key, ' + P.plural(d.length, 'row', 'rows') + ' in orders. In the app these run in one transaction, and a commit is final in the first version.</p>';
  }

  var COLS = '<tr><th scope="col" class="gut"><span class="visually-hidden">Row</span></th><th scope="col" class="num">id<span class="grid__type">int4, key</span></th><th scope="col">customer<span class="grid__type">text</span></th><th scope="col">status<span class="grid__type">text</span></th><th scope="col" class="num">total<span class="grid__type">numeric</span></th></tr>';

  P.review = {
    staticHtml: function () {
      var rows = baseRows(), d = diff(rows, { 1002: { status: 'cancelled' } });
      var h = '<div class="aw-res"><span class="aw-seg"><span>Rows</span></span><span class="aw-hint">6 rows of orders</span></div>' +
        '<div class="aw-scroll" tabindex="0" role="region" aria-label="Orders with one staged edit, scrollable"><div class="grid__wrap"><table data-slot class="grid" aria-label="Six orders"><thead>' + COLS + '</thead><tbody>';
      rows.forEach(function (r, n) {
        var staged = r.id === 1002;
        h += '<tr><td class="gut">' + (n + 1) + '</td><td class="num">' + r.id + '</td><td>' + esc(r.customer) + '</td><td' + (staged ? ' class="is-staged"' : '') + '>' + (staged ? 'cancelled' : r.status) + '</td><td class="num">' + Sim.fmtCell(r.total, 'numeric') + '</td></tr>';
      });
      return h + '</tbody></table></div><div class="aw-pad">' + '<p class="aw-note">One example edit, staged: order 1002 from pending to cancelled. With JavaScript on, you edit the cells yourself.</p><h3 class="aw-title">' + head(d) + '</h3>' + reviewBody(d) + '</div></div>';
    },

    init: function (host) {
      var saved = baseRows(), edits = {};
      host.innerHTML = '<div class="aw-res"><span class="aw-seg"><span>Rows</span></span><span class="aw-hint" id="rev-help">6 rows of orders. Edits are staged, not saved.</span><button type="button" class="abtn abtn--quiet abtn--sm aw-res__r" data-act="reset">Reset sample</button></div>' +
        '<div class="aw-scroll" tabindex="0" role="region" aria-label="Orders, scrollable" data-grid></div><div data-strip></div><div data-dlg></div>';
      var gridBox = host.querySelector('[data-grid]'), strip = host.querySelector('[data-strip]'), dlgBox = host.querySelector('[data-dlg]');
      var opener = null;

      function drawGrid() {
        var keep = gridBox.scrollTop;
        var h = '<div class="grid__wrap"><table data-slot class="grid grid--edit" aria-label="Orders, editable cells" aria-describedby="rev-help"><thead>' + COLS + '</thead><tbody>';
        saved.forEach(function (r, n) {
          h += '<tr data-id="' + r.id + '"><td class="gut">' + (n + 1) + '</td><td class="num">' + r.id + '</td><td>' + esc(r.customer) + '</td>' +
            '<td data-col="status"><select class="acell" aria-label="Status of order ' + r.id + '">' + STATUSES.map(function (s) { return '<option' + (s === r.status ? ' selected' : '') + '>' + s + '</option>'; }).join('') + '</select></td>' +
            '<td data-col="total" class="num"><input class="acell acell--num" inputmode="decimal" autocomplete="off" aria-label="Total of order ' + r.id + '" value="' + Sim.fmtCell(r.total, 'numeric') + '"></td></tr>';
        });
        gridBox.innerHTML = h + '</tbody></table></div>';
        gridBox.scrollTop = keep;
        refresh();
      }

      /* mark staged cells and update the strip, without rebuilding the grid (focus stays where it is) */
      function refresh() {
        var d = diff(saved, edits), n = count(d);
        Array.prototype.forEach.call(gridBox.querySelectorAll('td[data-col]'), function (td) {
          var id = +td.parentNode.getAttribute('data-id'), col = td.getAttribute('data-col'), r = saved.filter(function (x) { return x.id === id; })[0];
          var e = edits[id] && edits[id][col];
          td.classList.toggle('is-staged', e !== undefined && e !== r[col]);
        });
        if (n) strip.innerHTML = '<div class="aw-strip aw-strip--warn" role="status"><span class="aw-warn">' + P.plural(n, 'change', 'changes') + ' staged</span><span class="aw-hint">Nothing is written until you apply it</span><button type="button" class="abtn abtn--sm aw-strip__r" data-act="discard">Discard</button><button type="button" class="abtn abtn--sm abtn--warn" data-act="review">Review</button></div>';
        else if (!strip.querySelector('[data-toast]')) strip.innerHTML = '';
      }

      function setEdit(id, col, v) {
        edits[id] = edits[id] || {};
        edits[id][col] = v;
        strip.innerHTML = '';
        refresh();
      }

      gridBox.addEventListener('change', function (e) {
        var cell = e.target, td = cell.closest('td[data-col]'); if (!td) return;
        var id = +td.parentNode.getAttribute('data-id'), col = td.getAttribute('data-col'), msg;
        if (col === 'status') { setEdit(id, 'status', cell.value); msg = 'Order ' + id + ' status is now ' + cell.value + '.'; }
        else {
          var n = parseFloat(String(cell.value).replace(',', '.'));
          if (!isFinite(n) || n < 0) { cell.setAttribute('aria-invalid', 'true'); P.say('Total must be a number, zero or more.'); return; }
          cell.removeAttribute('aria-invalid');
          n = Math.round(n * 100) / 100; cell.value = Sim.fmtCell(n, 'numeric');
          setEdit(id, 'total', n); msg = 'Order ' + id + ' total is now ' + cell.value + '.';
        }
        var c = count(diff(saved, edits));
        P.say(msg + ' ' + (c ? P.plural(c, 'change', 'changes') + ' staged.' : 'No changes staged.'));
      });

      function toast(text) {
        strip.innerHTML = '<div class="aw-strip" role="status" data-toast tabindex="-1"><span class="aw-ok">' + P.TICK + esc(text) + '</span><button type="button" class="abtn abtn--sm abtn--quiet aw-strip__r" data-act="dismiss">Dismiss</button></div>';
        var t = strip.querySelector('[data-toast]'); if (t) t.focus();
      }

      function setInert(on) {
        Array.prototype.forEach.call(host.children, function (el) { if (el !== dlgBox) { if (on) el.setAttribute('inert', ''); else el.removeAttribute('inert'); } });
      }

      function openReview() {
        var d = diff(saved, edits); if (!d.length) return;
        opener = document.activeElement;
        dlgBox.innerHTML = '<div class="aw-veil"><div class="aw-dlg" role="dialog" aria-modal="true" aria-labelledby="rev-t"><div class="aw-dlg__h"><h3 id="rev-t" tabindex="-1">' + head(d) + '</h3><p>Nothing is written until you apply. The rows below are this page’s own copy.</p></div><div class="aw-dlg__b">' + reviewBody(d) + '</div><div class="aw-dlg__f"><button type="button" class="abtn abtn--quiet" data-act="keep">Keep editing</button><button type="button" class="abtn abtn--warn" data-act="apply">Apply ' + P.plural(count(d), 'change', 'changes') + '</button></div></div></div>';
        setInert(true);
        P.running(host, true);
        P.emit({ tables: ['orders'], edges: [], sql: updates(d), source: 'review' });
        var t = dlgBox.querySelector('#rev-t'); if (t) t.focus();
        P.say(head(d) + '. Apply or keep editing.');
      }

      function closeReview(restore) {
        dlgBox.innerHTML = '';
        setInert(false);
        P.running(host, false);
        if (restore && opener && document.contains(opener)) opener.focus();
      }

      function apply() {
        var d = diff(saved, edits), n = d.length;
        d.forEach(function (r) { var row = saved.filter(function (x) { return x.id === r.id; })[0]; r.changes.forEach(function (c) { row[c.col] = c.after; }); });
        edits = {};
        closeReview(false);
        drawGrid();
        toast('Applied to this page’s copy: ' + P.plural(n, 'row', 'rows') + ' changed in orders. Nothing was written anywhere else.');
        P.say('Applied. ' + P.plural(n, 'row', 'rows') + ' changed in this page’s copy.');
      }

      function discard() {
        edits = {};
        drawGrid();
        toast('Discarded. The edits are gone and nothing was written.');
        P.say('Discarded. Nothing was written.');
      }

      function reset() {
        saved = baseRows(); edits = {};
        closeReview(false);
        drawGrid(); strip.innerHTML = '';
        P.say('Sample rows reset.');
      }

      host.addEventListener('click', function (e) {
        var b = e.target.closest('[data-act]'); if (!b || !host.contains(b)) return;
        var a = b.getAttribute('data-act');
        if (a === 'review') openReview(); else if (a === 'apply') apply(); else if (a === 'keep') closeReview(true);
        else if (a === 'discard') discard(); else if (a === 'reset') reset(); else if (a === 'dismiss') { strip.innerHTML = ''; }
      });
      host.addEventListener('keydown', function (e) {
        if (!dlgBox.firstChild) return;
        if (e.key === 'Escape') { e.preventDefault(); closeReview(true); return; }
        if (e.key !== 'Tab') return;
        var f = Array.prototype.filter.call(dlgBox.querySelectorAll('button, [href], input, select, [tabindex="0"]'), function (x) { return !x.disabled; });
        if (!f.length) return;
        var first = f[0], lastEl = f[f.length - 1], at = document.activeElement;
        if (e.shiftKey && (at === first || at === dlgBox.querySelector('#rev-t'))) { e.preventDefault(); lastEl.focus(); }
        else if (!e.shiftKey && at === lastEl) { e.preventDefault(); first.focus(); }
      });
      drawGrid();
    }
  };
})();
