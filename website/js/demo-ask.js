/* Demo 1, Ask a question. Three scripted questions, no typing, no model. Each question has a written plan;
 * every step's SQL really runs on the engine in engine.js, so the row counts and the answer sentence come
 * from real (invented-data) results. The plan is scripted: nothing here writes it. */
(function () {
  'use strict';
  var P = (window.Pure = window.Pure || {});
  var run = P.run, esc = P.esc;

  var Q = [
    {
      short: 'Best customers since October',
      text: 'Who are our best customers since 1 October, and have their orders shipped?',
      steps: [
        { name: 'Kept orders since 1 October, without cancelled', one: 'order', many: 'orders', sql: "SELECT * FROM orders\nWHERE created_at >= '2026-10-01'\n  AND status <> 'cancelled';" },
        { name: 'Totalled spend for each customer', one: 'customer', many: 'customers', sql: "SELECT c.name AS customer, COUNT(*) AS orders, SUM(o.total) AS spend\nFROM orders o\nJOIN customers c ON c.id = o.customer_id\nWHERE o.created_at >= '2026-10-01'\n  AND o.status <> 'cancelled'\nGROUP BY c.name\nORDER BY spend DESC;" },
        { name: 'Counted shipped orders for the top five', one: 'row', many: 'rows', sql: "SELECT c.name AS customer, COUNT(o.id) AS orders, SUM(o.total) AS spend, COUNT(o.shipped_at) AS shipped\nFROM orders o\nJOIN customers c ON c.id = o.customer_id\nWHERE o.created_at >= '2026-10-01'\n  AND o.status <> 'cancelled'\nGROUP BY c.name\nORDER BY spend DESC\nLIMIT 5;" }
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
        { name: 'Kept payments for orders that were not cancelled', one: 'payment', many: 'payments', sql: "SELECT p.* FROM payments p\nJOIN orders o ON o.id = p.order_id\nWHERE o.status <> 'cancelled';" },
        { name: 'Totalled each payment method', one: 'method', many: 'methods', sql: "SELECT p.method, COUNT(*) AS payments, SUM(p.amount) AS total\nFROM payments p\nJOIN orders o ON o.id = p.order_id\nWHERE o.status <> 'cancelled'\nGROUP BY p.method\nORDER BY total DESC;" }
      ],
      answer: function (r) {
        var t = r.rows[0];
        return t[0].charAt(0).toUpperCase() + t[0].slice(1) + ' is used the most: ' + P.plural(t[1], 'payment', 'payments') + ', ' + P.money(t[2]) + ' in all. ' + r.total + ' methods are in use.';
      }
    },
    {
      short: 'Customers who never ordered',
      text: 'Which customers have never placed an order?',
      steps: [
        { name: 'Listed every customer', one: 'customer', many: 'customers', sql: 'SELECT * FROM customers;' },
        { name: 'Kept the ones with no order', one: 'customer', many: 'customers', sql: 'SELECT c.name, c.country, c.joined_on\nFROM customers c\nLEFT JOIN orders o ON o.customer_id = c.id\nWHERE o.id IS NULL;' }
      ],
      answer: function (r) {
        if (!r.rows.length) return 'Every customer has placed an order.';
        var names = r.rows.map(function (x) { return x[0] + ' (' + x[1] + ', joined ' + x[2] + ')'; });
        return (r.rows.length === 1 ? 'One customer has' : r.rows.length + ' customers have') + ' not ordered yet: ' + names.join('; ') + '.';
      }
    }
  ];

  /* Run every step of a question on the engine once. */
  function compute(q) { return q.steps.map(function (s) { return run(s.sql); }); }

  function view(qi, done, results, showSql, running) {
    var q = Q[qi], list = q.steps.map(function (s, i) {
      return { name: s.name, sql: s.sql, state: i < done ? 'done' : (running && i === done ? 'run' : 'wait'), rows: i < done ? P.plural(results[i].rows.length, s.one, s.many) : '' };
    });
    var h = '<p class="ask__q"><span class="ask__k">Question</span> ' + esc(q.text) + '</p><div class="plan"><h3 class="plan__title">Plan, ' + q.steps.length + ' steps</h3>' + P.steps(list, showSql);
    if (done === q.steps.length) {
      h += '<p class="answer"><span class="answer__k">Answer</span> ' + esc(q.answer(results[results.length - 1])) + '</p>';
    }
    return h + '</div>';
  }

  var NOTE = 'Scripted for this page: no model wrote this plan or answer. Each step’s SQL ran on a small demo engine over invented data.';

  P.ask = {
    staticHtml: function () {
      var q = Q[0], res = compute(q);
      return view(0, q.steps.length, res, true, false) + '<p class="fine">' + NOTE + ' This is one of three questions you can pick with JavaScript on.</p>';
    },

    init: function (host) {
      var cache = [], cur = -1, timers = [];
      host.innerHTML = '<div class="ask"><p class="ask__label" id="ask-label">Pick a question</p>' +
        '<div class="ask__pick" role="group" aria-labelledby="ask-label">' +
        Q.map(function (q, i) { return '<button type="button" class="pick" data-i="' + i + '" aria-pressed="false">' + esc(q.short) + '</button>'; }).join('') +
        '</div><div class="ask__out" data-out><p class="ask__hint">The plan shows here before the answer.</p></div></div>';
      var out = host.querySelector('[data-out]'), btns = host.querySelectorAll('.pick');
      var reduce = window.matchMedia('(prefers-reduced-motion: reduce)');

      function stop() { timers.forEach(clearTimeout); timers = []; P.running(host, false); }

      function showSql(on) { return on ? ' aria-expanded="true"' : ' aria-expanded="false"'; }

      function paint(done, running, sqlOn) {
        var q = Q[cur], finished = done === q.steps.length;
        out.innerHTML = view(cur, done, cache[cur], sqlOn, running) +
          (finished ? '<p class="ask__acts"><button type="button" class="btn btn--sm" data-sql' + showSql(sqlOn) + '>' + (sqlOn ? 'Hide SQL' : 'Show SQL') + '</button></p><p class="fine">' + NOTE + '</p>' : '');
        var b = out.querySelector('[data-sql]');
        if (b) b.addEventListener('click', function () { var next = !(b.getAttribute('aria-expanded') === 'true'); paint(done, false, next); var nb = out.querySelector('[data-sql]'); if (nb) nb.focus(); });
      }

      function ask(i) {
        stop();
        cur = i;
        cache[i] = cache[i] || compute(Q[i]);
        btns.forEach(function (b, k) { b.setAttribute('aria-pressed', k === i ? 'true' : 'false'); });
        var q = Q[i], n = q.steps.length;
        P.say('Plan: ' + n + ' steps.');
        P.running(host, true);
        var at = 0;
        function tick() {
          if (at >= n) {
            paint(n, false, false);
            P.running(host, false);
            P.say('Answer. ' + q.answer(cache[i][n - 1]));
            return;
          }
          paint(at, true, false);
          P.query(q.steps[at].sql, 'ask');
          timers.push(setTimeout(function () { at++; tick(); }, reduce.matches ? 0 : 700));
        }
        tick();
      }

      btns.forEach(function (b) { b.addEventListener('click', function () { ask(+b.getAttribute('data-i')); }); });
    }
  };
})();
