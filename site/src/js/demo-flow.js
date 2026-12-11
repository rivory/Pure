/* Demo 2, a workflow with a review gate, drawn as the app's workflow screen: the flow's name and Run button, the
 * steps as cards with their row counts, and the review gate with a table of what would change and Approve or
 * Decline. "Late shipment credits": three steps run one after another, each step a self-contained SELECT that
 * really runs on the engine. The last step ends at a review gate. Approve only changes this page's own copy of
 * the sample payments (the engine refuses writes, and nothing here would write anywhere else); the INSERT shown
 * is generated from the rows, never executed. */
(function () {
  'use strict';
  var P = (window.Pure = window.Pure || {});
  var Sim = window.PureSim, run = P.run, esc = P.esc;

  var CUTOFF = '2026-11-18';
  var STEPS = [
    { name: 'Find shipments delivered after the cut-off', one: 'shipment', many: 'shipments', sql: "SELECT * FROM shipments\nWHERE delivered_at >= '" + CUTOFF + "';" },
    { name: 'Keep the standard ones, with the customer', one: 'shipment', many: 'shipments', sql: "SELECT s.id AS shipment_id, s.order_id, c.name AS customer, s.delivered_at\nFROM shipments s\nJOIN orders o ON o.id = s.order_id\nJOIN customers c ON c.id = o.customer_id\nWHERE s.service = 'standard'\n  AND s.delivered_at >= '" + CUTOFF + "'\nORDER BY s.delivered_at;" },
    { name: 'Work out a 10% credit per order', one: 'credit', many: 'credits', sql: "SELECT s.order_id, c.name AS customer, s.delivered_at, ROUND(o.total * 0.1, 2) AS credit\nFROM shipments s\nJOIN orders o ON o.id = s.order_id\nJOIN customers c ON c.id = o.customer_id\nWHERE s.service = 'standard'\n  AND s.delivered_at >= '" + CUTOFF + "'\nORDER BY s.delivered_at;" }
  ];

  function compute() { return STEPS.map(function (s) { return run(s.sql); }); }

  /* The INSERT generated from the rows of step 3. Shown with the values filled in. */
  function insertSql(res) {
    var vals = res.rows.map(function (r) { return '  (' + r[0] + ', ' + Sim.fmtCell(-r[3], 'numeric') + ", 'credit', '" + Sim.NOW + "')"; });
    return 'INSERT INTO payments (order_id, amount, method, paid_at)\nVALUES\n' + vals.join(',\n') + ';';
  }

  function code(sql) { return '<pre class="code"><code>' + P.hl(sql) + '</code></pre>'; }

  function proposal(res, applied) {
    var h = '<div class="grid__wrap grid__wrap--box" tabindex="0" role="region" aria-label="Proposed credits, scrollable"><table data-slot class="grid" aria-label="Proposed credits"><thead><tr><th scope="col" class="num">order<span class="grid__type">int4</span></th><th scope="col">customer<span class="grid__type">text</span></th><th scope="col" class="num">credit<span class="grid__type">numeric</span></th><th scope="col">change<span class="grid__type">to payments</span></th></tr></thead><tbody>';
    res.rows.forEach(function (r) {
      h += '<tr><td class="num">' + r[0] + '</td><td>' + esc(r[1]) + '</td><td class="num">' + Sim.fmtCell(r[3], 'numeric') + '</td><td>' + (applied ? 'added' : 'new row') + '</td></tr>';
    });
    return h + '</tbody></table></div>';
  }

  /* One step as the app draws it: number, wording, what it reads and gives, and its state on the right. */
  function stepCard(i, state, rows, sqlOn, extra, tone) {
    var s = STEPS[i], meta = '<span>' + esc(P.reads(s.sql)) + '</span>' + (state === 'done' || tone === 'ask' ? '<span>gives ' + esc(rows) + '</span>' : '');
    var st = state === 'done' ? P.TICK + 'Done' : state === 'run' ? 'Running' : tone === 'ask' ? 'Waiting for you' : '';
    return '<div class="aw-fs' + (state === 'run' ? ' is-run' : '') + (tone === 'ask' ? ' is-ask' : '') + '"><span class="aw-num">' + (i + 1) + '</span><div class="aw-fs__body"><div class="aw-say">' + esc(s.name) + '</div><div class="aw-meta aw-meta--row">' + meta + '</div>' +
      (state === 'run' ? '<div class="aw-sks" role="status" aria-label="Running this step"><div class="aw-sk" style="width: 88%"></div></div>' : '') + (sqlOn ? code(s.sql) : '') +
      '</div><span class="aw-state aw-state--' + (state === 'done' ? 'ok' : state === 'run' ? 'run' : tone === 'ask' ? 'ask' : 'wait') + '">' + st + '</span>' + (extra || '') + '</div>';
  }

  var HINT = 'Late means delivered after ' + CUTOFF + ': the demo engine cannot subtract dates.';

  P.flow = {
    staticHtml: function () {
      var res = compute(), last = res[2];
      return '<div class="aw-head"><div><h3 class="aw-title">Late shipment credits</h3><p class="aw-meta">' + HINT + '</p></div></div>' +
        '<div class="aw-scroll" tabindex="0" role="region" aria-label="Workflow steps and review, scrollable"><div class="aw-pad"><div class="aw-steps">' +
        stepCard(0, 'done', P.plural(res[0].rows.length, STEPS[0].one, STEPS[0].many), false) + stepCard(1, 'done', P.plural(res[1].rows.length, STEPS[1].one, STEPS[1].many), false) +
        stepCard(2, 'wait', P.plural(last.rows.length, STEPS[2].one, STEPS[2].many), false,
          '<div class="aw-wide"><span class="aw-warn">Waiting for you. Nothing has changed yet.</span>' + proposal(last, false) + code(insertSql(last)) + '<p class="aw-note">Approve and Decline need JavaScript. This is the review the page would show.</p></div>', 'ask') +
        '</div></div></div>';
    },

    init: function (host) {
      var results = compute(), last = results[2];
      var copy = JSON.parse(JSON.stringify(Sim.data().payments)); // this page's own copy, never the engine's
      var S = { phase: 'idle', done: 0, sqlOn: false, focus: '' };
      var timers = [];
      var still = function () { return document.documentElement.classList.contains('motion-off'); };

      function rows(i) { return P.plural(results[i].rows.length, STEPS[i].one, STEPS[i].many); }

      function view() {
        var running = S.phase === 'running', gate = S.phase === 'gate' || S.phase === 'approved' || S.phase === 'declined';
        var h = '<div class="aw-head"><div><h3 class="aw-title">Late shipment credits</h3><p class="aw-meta">' + HINT + '</p></div><div class="aw-head__acts">';
        h += S.phase === 'idle' ? '<button type="button" class="abtn abtn--primary" data-act="run">Run workflow</button>' : '<button type="button" class="abtn" data-act="reset">Reset</button>';
        h += '<button type="button" class="abtn abtn--quiet" data-act="sql" aria-expanded="' + S.sqlOn + '">' + (S.sqlOn ? 'Hide SQL' : 'Show SQL') + '</button></div></div>';
        h += '<div class="aw-prog" ' + (running ? '' : 'hidden') + '></div><div class="aw-scroll" tabindex="0" role="region" aria-label="Workflow steps and review, scrollable"><div class="aw-pad"><div class="aw-steps">';
        for (var i = 0; i < 2; i++) h += stepCard(i, i < S.done ? 'done' : (running && i === S.done ? 'run' : 'wait'), i < S.done ? rows(i) : '', S.sqlOn);
        var extra = '', tone = '', state3 = S.done > 2 && !gate ? 'done' : (running && S.done === 2 ? 'run' : 'wait');
        if (S.phase === 'gate') {
          state3 = 'wait'; tone = 'ask';
          extra = '<div class="aw-wide" role="group" aria-labelledby="gate-t"><span class="aw-warn" id="gate-t" tabindex="-1">Waiting for you. Nothing has changed yet.</span>' + proposal(last, false) + (S.sqlOn ? code(insertSql(last)) : '') +
            '<div class="aw-acts"><button type="button" class="abtn abtn--warn" data-act="approve">Add ' + P.plural(last.rows.length, 'credit', 'credits') + '</button><button type="button" class="abtn" data-act="decline">Decline</button></div>' +
            '<p class="aw-note">Approve changes this page’s own copy of the sample payments, nothing else.</p></div>';
        } else if (S.phase === 'approved') {
          state3 = 'done';
          extra = '<div class="aw-wide"><p class="aw-ok" role="status" id="gate-r" tabindex="-1">Approved. In this page’s copy, payments went from ' + (copy.length - last.rows.length) + ' to ' + copy.length + ' rows.</p>' + proposal(last, true) + '</div>';
        } else if (S.phase === 'declined') {
          state3 = 'wait';
          extra = '<div class="aw-wide"><p role="status" class="aw-strong" id="gate-r" tabindex="-1">Declined. Nothing changed: payments still has ' + copy.length + ' rows.</p></div>';
        }
        h += stepCard(2, state3, S.phase === 'idle' ? '' : rows(2), S.sqlOn, extra, tone);
        return h + '</div></div></div>';
      }

      function paint() {
        var sc = host.querySelector('.aw-scroll'), keep = sc ? sc.scrollTop : 0;
        host.innerHTML = view();
        sc = host.querySelector('.aw-scroll'); if (sc) sc.scrollTop = keep;
        if (S.focus) { var el = host.querySelector(S.focus); if (el) el.focus({ preventScroll: false }); S.focus = ''; }
      }

      function stop() { timers.forEach(clearTimeout); timers = []; P.running(host, false); }

      function start() {
        S.phase = 'running'; S.done = 0; paint();
        P.running(host, true);
        P.say('Workflow running, ' + STEPS.length + ' steps.');
        (function tick() {
          if (S.done >= STEPS.length) {
            S.phase = 'gate'; S.focus = '#gate-t'; paint(); P.running(host, false);
            P.say('Review needed. ' + P.plural(last.rows.length, 'credit', 'credits') + ' to add. Approve or decline.');
            return;
          }
          P.query(STEPS[S.done].sql, 'flow'); paint();
          timers.push(setTimeout(function () { S.done++; paint(); tick(); }, still() ? 0 : 750));
        })();
      }

      function approve() {
        var id = 5000;
        copy.forEach(function (r) { if (r[0] > id) id = r[0]; });
        last.rows.forEach(function (r) { copy.push([++id, r[0], -r[3], 'credit', Sim.NOW]); });
        P.emit({ tables: ['payments', 'orders'], columns: [], edges: P.path(['payments', 'orders']), sql: insertSql(last), source: 'flow' });
        S.phase = 'approved'; S.focus = '#gate-r'; paint();
        P.say('Approved. Payments in this page’s copy now has ' + copy.length + ' rows.');
      }

      function reset() {
        stop();
        copy = JSON.parse(JSON.stringify(Sim.data().payments));
        S = { phase: 'idle', done: 0, sqlOn: S.sqlOn, focus: '[data-act="run"]' };
        paint();
        P.say('Workflow reset.');
      }

      host.addEventListener('click', function (e) {
        var b = e.target.closest('[data-act]');
        if (!b || !host.contains(b)) return;
        var a = b.getAttribute('data-act');
        if (a === 'run') start();
        else if (a === 'reset') reset();
        else if (a === 'sql') { S.sqlOn = !S.sqlOn; S.focus = '[data-act="sql"]'; paint(); }
        else if (a === 'approve') approve();
        else if (a === 'decline') { S.phase = 'declined'; S.focus = '#gate-r'; paint(); P.say('Declined. Nothing changed.'); }
      });
      paint();
    }
  };
})();
