/* Demo 2, a workflow with a review gate. "Late shipment credits": three steps run one after another, each
 * step a self-contained SELECT that really runs on the engine. The last step ends at a review gate. Approve
 * only changes this page's own copy of the sample payments (the engine refuses writes, and nothing here
 * would write anywhere else); the INSERT shown is generated from the rows, never executed. */
(function () {
  'use strict';
  var P = (window.Pure = window.Pure || {});
  var Sim = window.PureSim, run = P.run, esc = P.esc;

  var CUTOFF = '2026-11-18';
  var STEPS = [
    { name: 'Found shipments after the cut-off', one: 'shipment', many: 'shipments', sql: "SELECT * FROM shipments\nWHERE delivered_at >= '" + CUTOFF + "';" },
    { name: 'Kept standard ones, with the customer', one: 'shipment', many: 'shipments', sql: "SELECT s.id AS shipment_id, s.order_id, c.name AS customer, s.delivered_at\nFROM shipments s\nJOIN orders o ON o.id = s.order_id\nJOIN customers c ON c.id = o.customer_id\nWHERE s.service = 'standard'\n  AND s.delivered_at >= '" + CUTOFF + "'\nORDER BY s.delivered_at;" },
    { name: 'Worked out a 10% credit per order', one: 'credit', many: 'credits', sql: "SELECT s.order_id, c.name AS customer, s.delivered_at, ROUND(o.total * 0.1, 2) AS credit\nFROM shipments s\nJOIN orders o ON o.id = s.order_id\nJOIN customers c ON c.id = o.customer_id\nWHERE s.service = 'standard'\n  AND s.delivered_at >= '" + CUTOFF + "'\nORDER BY s.delivered_at;" }
  ];

  function compute() { return STEPS.map(function (s) { return run(s.sql); }); }

  /* The INSERT generated from the rows of step 3. Shown with the values filled in. */
  function insertSql(res) {
    var vals = res.rows.map(function (r) { return '  (' + r[0] + ', ' + Sim.fmtCell(-r[3], 'numeric') + ", 'credit', '" + Sim.NOW + "')"; });
    return 'INSERT INTO payments (order_id, amount, method, paid_at)\nVALUES\n' + vals.join(',\n') + ';';
  }

  function proposal(res, applied) {
    var h = '<div class="grid__wrap" tabindex="0" role="region" aria-label="Proposed credits, scrollable"><table class="grid" aria-label="Proposed credits"><thead><tr><th scope="col">order</th><th scope="col">customer</th><th scope="col" class="num">credit</th><th scope="col">change</th></tr></thead><tbody>';
    res.rows.forEach(function (r) {
      h += '<tr><td class="num">' + r[0] + '</td><td>' + esc(r[1]) + '</td><td class="num">' + Sim.fmtCell(r[3], 'numeric') + '</td><td>' + (applied ? 'added to payments' : 'new payment row') + '</td></tr>';
    });
    return h + '</tbody></table></div>';
  }

  function stepsView(results, done, running, sqlOn, idle) {
    return P.steps(STEPS.map(function (s, i) {
      return { name: s.name, sql: s.sql, quiet: idle, state: i < done ? 'done' : (running && i === done ? 'run' : 'wait'), rows: i < done ? P.plural(results[i].rows.length, s.one, s.many) : '' };
    }), sqlOn);
  }

  var HEAD = '<h3 class="flow__title">Late shipment credits</h3><p class="fine">Late means delivered after ' + CUTOFF + ': the demo engine cannot subtract dates.</p>';

  P.flow = {
    staticHtml: function () {
      var res = compute(), last = res[2];
      return HEAD + stepsView(res, 3, false, true) +
        '<div class="gate"><h3 class="gate__title">Review before anything changes</h3><p>Adding ' + P.plural(last.rows.length, 'credit', 'credits') + ' to payments. Nothing is written until you approve.</p>' + proposal(last, false) +
        '<pre class="code"><code>' + P.hl(insertSql(last)) + '</code></pre><p class="fine">Approve and Decline need JavaScript. This is the output the page would show.</p></div>';
    },

    init: function (host) {
      var results = compute(), last = results[2];
      var copy = JSON.parse(JSON.stringify(Sim.data().payments)); // this page's own copy, never the engine's
      var S = { phase: 'idle', done: 0, sqlOn: false, focus: '' };
      var timers = [];
      var reduce = window.matchMedia('(prefers-reduced-motion: reduce)');

      function view() {
        var running = S.phase === 'running';
        var h = HEAD + stepsView(results, S.done, running, S.sqlOn, S.phase === 'idle');
        var gate = S.phase === 'gate' || S.phase === 'approved' || S.phase === 'declined';
        h += '<p class="flow__acts">';
        if (S.phase === 'idle') h += '<button type="button" class="btn btn--primary btn--sm" data-act="run">Run workflow</button>';
        else h += '<button type="button" class="btn btn--sm" data-act="reset">Reset</button>';
        h += '<button type="button" class="btn btn--ghost btn--sm" data-act="sql" aria-expanded="' + S.sqlOn + '">' + (S.sqlOn ? 'Hide SQL' : 'Show SQL') + '</button></p>';
        if (gate) {
          h += '<div class="gate" role="group" aria-labelledby="gate-t"><h3 class="gate__title" id="gate-t" tabindex="-1">Review before anything changes</h3>';
          if (S.phase === 'gate') {
            h += '<p>The last step wants to add ' + P.plural(last.rows.length, 'credit', 'credits') + ' to payments. Nothing is written until you approve.</p>' + proposal(last, false) +
              '<pre class="code"><code>' + P.hl(insertSql(last)) + '</code></pre>' +
              '<p class="gate__acts"><button type="button" class="btn btn--primary btn--sm" data-act="approve">Approve</button><button type="button" class="btn btn--sm" data-act="decline">Decline</button></p>' +
              '<p class="fine">Approve changes this page’s own copy of the sample payments, nothing else.</p>';
          } else if (S.phase === 'approved') {
            h += '<p class="gate__result" id="gate-r" tabindex="-1">Approved. In this page’s copy, payments went from ' + (copy.length - last.rows.length) + ' to ' + copy.length + ' rows.</p>' + proposal(last, true);
          } else {
            h += '<p class="gate__result" id="gate-r" tabindex="-1">Declined. Nothing changed: payments still has ' + copy.length + ' rows.</p>';
          }
          h += '</div>';
        }
        return h;
      }

      function paint() {
        host.innerHTML = view();
        if (S.focus) { var el = host.querySelector(S.focus); if (el) el.focus(); S.focus = ''; }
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
          timers.push(setTimeout(function () { S.done++; paint(); tick(); }, reduce.matches ? 0 : 750));
        })();
      }

      function approve() {
        var id = 5000;
        copy.forEach(function (r) { if (r[0] > id) id = r[0]; });
        last.rows.forEach(function (r) { copy.push([++id, r[0], -r[3], 'credit', Sim.NOW]); });
        P.emit({ tables: ['payments', 'orders'], columns: ['payments.order_id', 'payments.amount', 'payments.method', 'payments.paid_at', 'orders.id'], edges: P.path(['payments', 'orders']), sql: insertSql(last), source: 'flow' });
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
