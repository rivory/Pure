/* Demo 1, Ask a question, drawn as the app's Ask AI screen: the question as the user's message, the plan as a
 * short list, the approval row, the steps with their row counts, then the answer and its table. Three scripted
 * questions, picked from chips: the input row is shown but cannot take text, so nothing here implies that a
 * model reads what you type. Every step's SQL really runs on the engine in engine.js, so the row counts and the
 * answer sentence come from real (invented-data) results. The plan is scripted: nothing here writes it. */
(function () {
  'use strict';
  var P = (window.Pure = window.Pure || {});
  var run = P.run, esc = P.esc;

  var Q = [
    {
      short: 'Best customers',
      text: 'Who are our best customers since 1 October, and have their orders shipped?',
      steps: [
        { name: 'Keep orders since 1 October, without cancelled ones', done: 'Kept orders since 1 October', one: 'order', many: 'orders', sql: "SELECT * FROM orders\nWHERE created_at >= '2026-10-01'\n  AND status <> 'cancelled';" },
        { name: 'Total the spend and order count for each customer', done: 'Totalled spend for each customer', one: 'customer', many: 'customers', sql: "SELECT c.name AS customer, COUNT(*) AS orders, SUM(o.total) AS spend\nFROM orders o\nJOIN customers c ON c.id = o.customer_id\nWHERE o.created_at >= '2026-10-01'\n  AND o.status <> 'cancelled'\nGROUP BY c.name\nORDER BY spend DESC;" },
        { name: 'Count the shipped orders of the top five', done: 'Counted shipped orders for the top five', one: 'row', many: 'rows', sql: "SELECT c.name AS customer, COUNT(o.id) AS orders, SUM(o.total) AS spend, COUNT(o.shipped_at) AS shipped\nFROM orders o\nJOIN customers c ON c.id = o.customer_id\nWHERE o.created_at >= '2026-10-01'\n  AND o.status <> 'cancelled'\nGROUP BY c.name\nORDER BY spend DESC\nLIMIT 5;" }
      ],
      answer: function (r) {
        var top = r.rows[0], waiting = r.rows.filter(function (x) { return x[1] > x[3]; }).map(function (x) { return x[0]; });
        return top[0] + ' spends the most, ' + P.money(top[2]) + '. ' + (waiting.length ? waiting.length + ' of the top five ' + (waiting.length === 1 ? 'has an order' : 'have an order') + ' that has not shipped: ' + waiting.join(', ') + '.' : 'Every order of the top five has shipped.');
      }
    },
    {
      short: 'How customers pay',
      text: 'How do customers pay, and how much comes in through each method?',
      steps: [
        { name: 'Keep payments for orders that were not cancelled', done: 'Kept payments for orders that were not cancelled', one: 'payment', many: 'payments', sql: "SELECT p.* FROM payments p\nJOIN orders o ON o.id = p.order_id\nWHERE o.status <> 'cancelled';" },
        { name: 'Total each payment method', done: 'Totalled each payment method', one: 'method', many: 'methods', sql: "SELECT p.method, COUNT(*) AS payments, SUM(p.amount) AS total\nFROM payments p\nJOIN orders o ON o.id = p.order_id\nWHERE o.status <> 'cancelled'\nGROUP BY p.method\nORDER BY total DESC;" }
      ],
      answer: function (r) {
        var t = r.rows[0];
        return t[0].charAt(0).toUpperCase() + t[0].slice(1) + ' is used the most: ' + P.plural(t[1], 'payment', 'payments') + ', ' + P.money(t[2]) + ' in all. ' + r.total + ' methods are in use.';
      }
    },
    {
      short: 'Never ordered',
      text: 'Which customers have never placed an order?',
      steps: [
        { name: 'List every customer', done: 'Listed every customer', one: 'customer', many: 'customers', sql: 'SELECT * FROM customers;' },
        { name: 'Keep the ones with no order', done: 'Kept the ones with no order', one: 'customer', many: 'customers', sql: 'SELECT c.name, c.country, c.joined_on\nFROM customers c\nLEFT JOIN orders o ON o.customer_id = c.id\nWHERE o.id IS NULL;' }
      ],
      answer: function (r) {
        if (!r.rows.length) return 'Every customer has placed an order.';
        var names = r.rows.map(function (x) { return x[0] + ' (' + x[1] + ', joined ' + x[2] + ')'; });
        return (r.rows.length === 1 ? 'One customer has' : r.rows.length + ' customers have') + ' not ordered yet: ' + names.join('; ') + '.';
      }
    }
  ];

  var NOTE = 'Scripted for this page: no model wrote this plan or answer. Each step’s SQL ran on a small demo engine over invented data.';

  /* Run every step of a question on the engine once. */
  function compute(q) { return q.steps.map(function (s) { return run(s.sql); }); }

  /* The tables a whole plan reads, as words. Every step is a SELECT, so the plan changes nothing. */
  function planReads(q) {
    var t = [];
    q.steps.forEach(function (s) { P.analyze(s.sql).tables.forEach(function (x) { if (t.indexOf(x) < 0) t.push(x); }); });
    return t.length === 1 ? t[0] : t.slice(0, -1).join(', ') + ' and ' + t[t.length - 1];
  }

  function code(sql) { return '<pre class="code"><code>' + P.hl(sql) + '</code></pre>'; }

  /* the plan, before anything runs */
  function planView(q, sqlOn) {
    var h = '<p>Here is the plan, ' + q.steps.length + ' steps. Nothing has run yet.</p><ol class="aw-box aw-plan" aria-label="Plan">';
    q.steps.forEach(function (s) {
      h += '<li class="aw-prow"><span class="aw-ck" aria-hidden="true"><svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7"/></svg></span><span class="aw-prow__t">' + esc(s.name) + '</span><span class="aw-meta">' + esc(P.reads(s.sql)) + '</span>' + (sqlOn ? code(s.sql) : '') + '</li>';
    });
    return h + '</ol>';
  }

  function gateView(q, sqlOn) {
    return '<div class="aw-gate" role="group" aria-label="Approve this plan"><div class="aw-gate__top"><div><span class="aw-strong">Run this plan?</span><span>It reads ' + esc(planReads(q)) + ' and changes nothing.</span></div>' +
      '<button type="button" class="aw-plain" data-act="sql" aria-expanded="' + sqlOn + '">' + (sqlOn ? 'Hide SQL' : 'Show SQL') + '</button></div>' +
      '<div class="aw-acts"><button type="button" class="abtn abtn--primary" data-act="run">Run this time</button><button type="button" class="abtn" data-act="decline">Decline</button></div></div>';
  }

  /* the steps while they run and after: a number, a rail, the step, its row count */
  function traceView(q, results, done, running, sqlOn) {
    var h = '<div class="aw-trace" id="ask-trace" tabindex="-1" aria-label="Steps">';
    q.steps.forEach(function (s, i) {
      var last = i === q.steps.length - 1, state = i < done ? 'done' : (running && i === done ? 'run' : 'wait');
      h += '<div class="aw-tstep"><div class="aw-tnum"><span class="num">' + (i + 1) + '</span>' + (last ? '' : '<span class="rail"></span>') + '</div><div class="aw-tbody"><span class="aw-tname">' + esc(state === 'done' ? s.done : s.name) + '</span>';
      if (state === 'done') h += '<div class="aw-meta">' + esc(P.plural(results[i].rows.length, s.one, s.many)) + '</div>';
      else if (state === 'run') h += '<div class="aw-sks" role="status" aria-label="Running this step"><div class="aw-sk" style="width: 88%"></div><div class="aw-sk" style="width: 64%"></div></div>';
      else h += '<div class="aw-meta">Waiting</div>';
      if (sqlOn) h += code(s.sql);
      h += '</div></div>';
    });
    return h + '</div>';
  }

  function answerView(q, results) {
    var last = results[results.length - 1];
    return '<p class="aw-answer" id="ask-answer" tabindex="-1">' + esc(q.answer(last)) + '</p>' + P.grid(last, 5, 'Result of the last step', { box: true });
  }

  function foot(active) {
    return '<div class="aw-foot"><div class="aw-chips" role="group" aria-label="Sample questions">' +
      Q.map(function (q, i) { return '<button type="button" class="aw-chip" data-i="' + i + '" aria-pressed="' + (i === active) + '">' + esc(q.short) + '</button>'; }).join('') +
      '</div><div class="aw-input"><input class="aw-input__f" type="text" disabled aria-label="Your question. Typing is not available on this page." placeholder="Pick a sample question above"><span class="aw-meta">Read-only</span><button type="button" class="abtn abtn--primary abtn--sm" disabled>Send</button></div></div>';
  }

  P.ask = {
    staticHtml: function () {
      var q = Q[0], res = compute(q);
      return '<div class="aw-scroll" tabindex="0" role="region" aria-label="Ask AI, one question and its answer, scrollable"><div class="aw-pad">' +
        '<h3 class="aw-title">' + esc(q.text) + '</h3>' + traceView(q, res, q.steps.length, false, true).replace(' tabindex="-1"', '') +
        answerView(q, res) + '<p class="aw-note">' + NOTE + ' This is one of three questions you can pick with JavaScript on.</p></div></div>';
    },

    init: function (host) {
      var cache = [], timers = [];
      var S = { q: -1, phase: 'goal', done: 0, sqlOn: false, focus: '' };
      var still = function () { return document.documentElement.classList.contains('motion-off'); };

      host.innerHTML = '<div class="aw-prog" data-prog hidden></div><div class="aw-scroll" tabindex="0" role="region" aria-label="Ask AI conversation, scrollable" data-body></div><div data-foot></div>';
      var body = host.querySelector('[data-body]'), footEl = host.querySelector('[data-foot]'), prog = host.querySelector('[data-prog]');
      footEl.innerHTML = foot(-1);

      function stop() { timers.forEach(clearTimeout); timers = []; P.running(host, false); prog.hidden = true; }

      function view() {
        if (S.phase === 'goal') return '<div class="aw-goal"><h3 class="aw-title aw-title--lg">What do you want to find out?</h3><p>Pick a sample question below. The plan shows first, and nothing runs until you approve it.</p></div>';
        var q = Q[S.q], res = cache[S.q];
        var h = '<div class="aw-pad"><h3 class="aw-title">' + esc(q.text) + '</h3>';
        if (S.phase === 'plan') h += planView(q, S.sqlOn) + gateView(q, S.sqlOn);
        else if (S.phase === 'declined') h += '<div class="aw-box aw-decl" role="status"><span class="aw-strong">You declined. Nothing ran.</span><span>No query was run on the demo engine. Pick another question below, or go back to the plan.</span><div class="aw-acts"><button type="button" class="abtn abtn--primary" data-act="back">Back to the plan</button></div></div>';
        else {
          var running = S.phase === 'running', finished = S.phase === 'done';
          h += traceView(q, res, S.done, running, S.sqlOn);
          if (finished) h += answerView(q, res) + '<div class="aw-acts"><button type="button" class="abtn abtn--sm" data-act="sql" aria-expanded="' + S.sqlOn + '">' + (S.sqlOn ? 'Hide SQL' : 'Show SQL') + '</button></div><p class="aw-note">' + NOTE + '</p>';
        }
        return h + '</div>';
      }

      function paint() {
        var keep = body.scrollTop;
        body.innerHTML = view();
        body.scrollTop = keep;
        Array.prototype.forEach.call(footEl.querySelectorAll('.aw-chip'), function (c, k) { c.setAttribute('aria-pressed', S.phase !== 'goal' && k === S.q ? 'true' : 'false'); });
        prog.hidden = S.phase !== 'running';
        if (S.focus) { var el = host.querySelector(S.focus); if (el) { el.focus({ preventScroll: S.focus !== '[data-act="run"]' }); } S.focus = ''; }
      }

      function pick(i) {
        stop();
        S = { q: i, phase: 'plan', done: 0, sqlOn: S.sqlOn, focus: '[data-act="run"]' };
        cache[i] = cache[i] || compute(Q[i]);
        body.scrollTop = 0;
        paint();
        P.say('Plan: ' + Q[i].steps.length + ' steps. Run it this time, or decline.');
      }

      function start() {
        var q = Q[S.q], n = q.steps.length;
        S.phase = 'running'; S.done = 0; S.focus = '#ask-trace'; paint();
        P.running(host, true);
        P.say('Running ' + n + ' steps.');
        (function tick() {
          if (S.done >= n) {
            S.phase = 'done'; S.focus = '#ask-answer'; paint(); P.running(host, false);
            var ans = body.querySelector('#ask-answer'); if (ans) body.scrollTop = Math.max(0, ans.offsetTop - 24);
            P.say('Answer. ' + q.answer(cache[S.q][n - 1]));
            return;
          }
          P.query(q.steps[S.done].sql, 'ask'); paint();
          timers.push(setTimeout(function () { S.done++; tick(); }, still() ? 0 : 700));
        })();
      }

      footEl.addEventListener('click', function (e) {
        var b = e.target.closest('.aw-chip'); if (b) pick(+b.getAttribute('data-i'));
      });
      body.addEventListener('click', function (e) {
        var b = e.target.closest('[data-act]'); if (!b) return;
        var a = b.getAttribute('data-act');
        if (a === 'run') start();
        else if (a === 'decline') { stop(); S.phase = 'declined'; S.focus = '[data-act="back"]'; paint(); P.say('Declined. Nothing ran.'); }
        else if (a === 'back') { S.phase = 'plan'; S.focus = '[data-act="run"]'; paint(); }
        else if (a === 'sql') { S.sqlOn = !S.sqlOn; S.focus = '[data-act="sql"]'; paint(); }
      });
      paint();
    }
  };
})();
