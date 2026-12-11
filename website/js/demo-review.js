/* Demo 4, review an edit. Six real rows of the sample orders table. Edit a cell, stage it, read the before and
 * after and the UPDATE that would run, then apply or discard. The engine refuses writes, so this demo clones the
 * rows, changes its own copy, and builds the UPDATE text from the change. That text is shown, never executed. */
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

  function diffTable(d) {
    var h = '<div class="grid__wrap" tabindex="0" role="region" aria-label="Before and after, scrollable"><table class="grid" aria-label="Before and after"><thead><tr><th scope="col" class="num">order</th><th scope="col">column</th><th scope="col">before</th><th scope="col">after</th></tr></thead><tbody>';
    d.forEach(function (r) {
      r.changes.forEach(function (c) {
        h += '<tr><td class="num">' + r.id + '</td><td>' + c.col + '</td><td class="was">' + esc(cellText(c.before, c.col)) + '</td><td class="now">' + esc(cellText(c.after, c.col)) + '</td></tr>';
      });
    });
    return h + '</tbody></table></div>';
  }

  function reviewHtml(d, withButtons) {
    var rows = d.length, cells = d.reduce(function (n, r) { return n + r.changes.length; }, 0);
    return '<div class="review" role="group" aria-labelledby="rev-t"><h3 class="review__title" id="rev-t" tabindex="-1">Review: ' + P.plural(cells, 'change', 'changes') + ' in ' + P.plural(rows, 'row', 'rows') + ' of orders</h3>' +
      diffTable(d) + '<pre class="code"><code>' + P.hl(updates(d)) + '</code></pre>' +
      '<p class="fine">Affected: ' + P.plural(rows, 'row', 'rows') + ' in orders. In the app these run in one transaction, and a commit is final in the first version.</p>' +
      (withButtons ? '<p class="review__acts"><button type="button" class="btn btn--primary btn--sm" data-act="apply">Apply</button><button type="button" class="btn btn--sm" data-act="discard">Discard</button></p>' : '') + '</div>';
  }

  function staticGrid(rows) {
    var h = '<div class="grid__wrap" tabindex="0" role="region" aria-label="Six orders, scrollable"><table class="grid" aria-label="Six orders"><thead><tr><th scope="col" class="num">id</th><th scope="col">customer</th><th scope="col">status</th><th scope="col" class="num">total</th></tr></thead><tbody>';
    rows.forEach(function (r) { h += '<tr><td class="num">' + r.id + '</td><td>' + esc(r.customer) + '</td><td>' + r.status + '</td><td class="num">' + Sim.fmtCell(r.total, 'numeric') + '</td></tr>'; });
    return h + '</tbody></table></div>';
  }

  P.review = {
    staticHtml: function () {
      var rows = baseRows(), d = diff(rows, { 1002: { status: 'cancelled' } });
      return staticGrid(rows) + '<p class="fine">One example edit, staged: order 1002 from pending to cancelled. With JavaScript on, you edit the cells yourself.</p>' + reviewHtml(d, false);
    },

    init: function (host) {
      var saved = baseRows(), edits = {}, locked = false;
      host.innerHTML = '<div class="rev"><p class="fine" id="rev-help">Change a status or a total, then stage.</p>' +
        '<div data-grid></div><p class="rev__bar"><button type="button" class="btn btn--primary btn--sm" data-act="stage" disabled>Stage changes</button><button type="button" class="btn btn--sm" data-act="reset">Reset</button><span class="fine" data-count>No edits yet.</span></p>' +
        '<div data-panel></div></div>';
      var gridBox = host.querySelector('[data-grid]'), panel = host.querySelector('[data-panel]'), count = host.querySelector('[data-count]'), stageBtn = host.querySelector('[data-act="stage"]');

      function drawGrid() {
        var h = '<div class="grid__wrap" tabindex="0" role="region" aria-label="Orders, scrollable"><table class="grid grid--edit" aria-label="Orders, editable cells" aria-describedby="rev-help"><thead><tr><th scope="col" class="num">id</th><th scope="col">customer</th><th scope="col">status</th><th scope="col" class="num">total</th></tr></thead><tbody>';
        saved.forEach(function (r) {
          h += '<tr data-id="' + r.id + '"><td class="num">' + r.id + '</td><td>' + esc(r.customer) + '</td>' +
            '<td data-col="status"><select class="cell" aria-label="Status of order ' + r.id + '"' + (locked ? ' disabled' : '') + '>' + STATUSES.map(function (s) { return '<option' + (s === r.status ? ' selected' : '') + '>' + s + '</option>'; }).join('') + '</select><span class="cell__was" hidden></span></td>' +
            '<td data-col="total" class="num"><input class="cell cell--num" inputmode="decimal" autocomplete="off" aria-label="Total of order ' + r.id + '" value="' + Sim.fmtCell(r.total, 'numeric') + '"' + (locked ? ' disabled' : '') + '><span class="cell__was" hidden></span></td></tr>';
        });
        gridBox.innerHTML = h + '</tbody></table></div>';
        refresh();
      }

      /* mark edited cells and update the bar, without rebuilding the grid (focus stays where it is) */
      function refresh() {
        var d = diff(saved, edits), cells = d.reduce(function (n, r) { return n + r.changes.length; }, 0);
        Array.prototype.forEach.call(gridBox.querySelectorAll('td[data-col]'), function (td) {
          var id = +td.parentNode.getAttribute('data-id'), col = td.getAttribute('data-col'), r = saved.filter(function (x) { return x.id === id; })[0];
          var e = edits[id] && edits[id][col], changed = e !== undefined && e !== r[col], was = td.querySelector('.cell__was');
          td.classList.toggle('is-edited', changed);
          was.hidden = !changed;
          if (changed) was.textContent = 'was ' + cellText(r[col], col);
        });
        count.textContent = cells ? P.plural(cells, 'cell', 'cells') + ' edited.' : 'No edits yet.';
        stageBtn.disabled = locked || !cells;
      }

      function setEdit(id, col, v) {
        edits[id] = edits[id] || {};
        edits[id][col] = v;
        refresh();
      }

      gridBox.addEventListener('change', function (e) {
        var cell = e.target, td = cell.closest('td[data-col]'); if (!td) return;
        var id = +td.parentNode.getAttribute('data-id'), col = td.getAttribute('data-col');
        if (col === 'status') { setEdit(id, 'status', cell.value); P.say('Order ' + id + ' status is now ' + cell.value + '. ' + count.textContent); return; }
        var n = parseFloat(String(cell.value).replace(',', '.'));
        if (!isFinite(n) || n < 0) { cell.setAttribute('aria-invalid', 'true'); P.say('Total must be a number, zero or more.'); return; }
        cell.removeAttribute('aria-invalid');
        n = Math.round(n * 100) / 100; cell.value = Sim.fmtCell(n, 'numeric');
        setEdit(id, 'total', n); P.say('Order ' + id + ' total is now ' + cell.value + '. ' + count.textContent);
      });

      function setLocked(on) {
        locked = on;
        Array.prototype.forEach.call(gridBox.querySelectorAll('.cell'), function (c) { c.disabled = on; });
        refresh();
      }

      function stage() {
        var d = diff(saved, edits); if (!d.length) return;
        setLocked(true);
        panel.innerHTML = reviewHtml(d, true);
        var cols = [];
        d.forEach(function (r) { r.changes.forEach(function (c) { var k = 'orders.' + c.col; if (cols.indexOf(k) < 0) cols.push(k); }); });
        cols.push('orders.id');
        P.running(host, true);
        P.emit({ tables: ['orders'], columns: cols, edges: [], sql: updates(d), source: 'review' });
        var t = panel.querySelector('#rev-t'); if (t) t.focus();
        P.say('Review. ' + t.textContent + '. Apply or discard.');
      }

      function apply() {
        var d = diff(saved, edits), n = d.length;
        d.forEach(function (r) { var row = saved.filter(function (x) { return x.id === r.id; })[0]; r.changes.forEach(function (c) { row[c.col] = c.after; }); });
        edits = {}; locked = false;
        drawGrid();
        panel.innerHTML = '<p class="review__done" id="rev-done" tabindex="-1">Applied to this page’s copy: ' + P.plural(n, 'row', 'rows') + ' changed in orders. Nothing was written anywhere else.</p>';
        P.running(host, false);
        panel.querySelector('#rev-done').focus();
        P.say('Applied. ' + P.plural(n, 'row', 'rows') + ' changed in this page’s copy.');
      }

      function discard() {
        edits = {}; locked = false;
        drawGrid();
        panel.innerHTML = '<p class="review__done" id="rev-done" tabindex="-1">Discarded. The edits are gone and nothing was written.</p>';
        P.running(host, false);
        panel.querySelector('#rev-done').focus();
        P.say('Discarded. Nothing was written.');
      }

      function reset() {
        saved = baseRows(); edits = {}; locked = false;
        drawGrid(); panel.innerHTML = '';
        P.running(host, false);
        P.say('Sample rows reset.');
      }

      host.addEventListener('click', function (e) {
        var b = e.target.closest('[data-act]'); if (!b || !host.contains(b)) return;
        var a = b.getAttribute('data-act');
        if (a === 'stage') stage(); else if (a === 'apply') apply(); else if (a === 'discard') discard(); else if (a === 'reset') reset();
      });
      drawGrid();
    }
  };
})();
