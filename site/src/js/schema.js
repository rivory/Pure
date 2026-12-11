/* The shape of the sample database, and which tables, columns and keys a SQL text used.
 * The engine (engine.js) has column lists but no foreign keys, so the keys are declared here, once.
 * Everything else comes from the engine: the SQL is tokenized with PureSim.tokenize and each name is
 * checked against PureSim.META. Whenever a demo runs a query it calls Pure.query(sql, source), and the
 * hero artwork and the thread beside that demo light the keys the query used. */
(function () {
  'use strict';
  var P = (window.Pure = window.Pure || {});
  var Sim = window.PureSim;
  var META = Sim.META;

  /* child column, parent column. products links to nothing: the sample has no order_items table. */
  var RAW = [['orders.customer_id', 'customers.id'], ['payments.order_id', 'orders.id'], ['shipments.order_id', 'orders.id']];
  var FKS = RAW.map(function (r) {
    var a = r[0].split('.'), b = r[1].split('.');
    return { id: r[0] + '>' + r[1], from: { table: a[0], col: a[1] }, to: { table: b[0], col: b[1] } };
  });
  P.fks = FKS;
  P.tables = Object.keys(META);

  function colIndex(table, col) {
    var m = META[table];
    for (var i = 0; i < m.length; i++) if (m[i][0] === col) return i;
    return -1;
  }

  /* FROM / JOIN references, then the columns the text names. Same reading as the first half of the old analyze. */
  function analyze(sql) {
    var out = { tables: [], columns: [], edges: [] };
    var toks;
    try { toks = Sim.tokenize(sql); } catch (e) { return out; }
    var refs = [], i, t, n, a;
    for (i = 0; i < toks.length; i++) {
      t = toks[i];
      if (t.t === 'kw' && (t.v === 'from' || t.v === 'join')) {
        n = toks[i + 1];
        if (!n || n.t !== 'id' || !META[String(n.v).toLowerCase()]) continue;
        a = toks[i + 2];
        if (a && a.t === 'kw' && a.v === 'as') a = toks[i + 3];
        var name = String(n.v).toLowerCase();
        var alias = a && a.t === 'id' && !META[String(a.v).toLowerCase()] ? String(a.v).toLowerCase() : name;
        refs.push({ table: name, alias: alias });
      }
    }
    refs.forEach(function (r) { if (out.tables.indexOf(r.table) < 0) out.tables.push(r.table); });
    if (!refs.length) return out;
    var seen = {};
    function add(table, col) { var k = table + '.' + col; if (!seen[k]) { seen[k] = 1; out.columns.push(k); } }
    function allOf(table) { META[table].forEach(function (c) { add(table, c[0]); }); }
    for (i = 0; i < toks.length; i++) {
      t = toks[i];
      var prev = toks[i - 1], next = toks[i + 1];
      if (t.t === 'op' && t.v === '*' && prev && ((prev.t === 'kw' && prev.v === 'select') || (prev.t === 'p' && prev.v === ',') || (prev.t === 'p' && prev.v === '.'))) {
        if (prev.v === '.') {
          var q = toks[i - 2], ref = q && refs.filter(function (r) { return r.alias === String(q.v).toLowerCase(); })[0];
          if (ref) allOf(ref.table);
        } else refs.forEach(function (r) { allOf(r.table); });
        continue;
      }
      if (t.t !== 'id') continue;
      var low = String(t.v).toLowerCase();
      if (prev && prev.t === 'p' && prev.v === '.') {
        var al = toks[i - 2], r2 = al && refs.filter(function (r) { return r.alias === String(al.v).toLowerCase(); })[0];
        if (r2 && colIndex(r2.table, low) >= 0) add(r2.table, low);
      } else if (!(next && next.t === 'p' && next.v === '.') && !(next && next.t === 'p' && next.v === '(')) {
        for (var k = 0; k < out.tables.length; k++) {
          if (colIndex(out.tables[k], low) >= 0) { add(out.tables[k], low); break; }
        }
      }
    }
    out.edges = path(out.tables);
    return out;
  }

  /* The keys that connect the used tables: shortest foreign-key route between each pair, joined together,
     in the order a reader would follow them (breadth first from the first table). */
  function path(tables) {
    if (tables.length < 2) return [];
    var adj = {};
    FKS.forEach(function (f) {
      (adj[f.from.table] = adj[f.from.table] || []).push({ to: f.to.table, fk: f });
      (adj[f.to.table] = adj[f.to.table] || []).push({ to: f.from.table, fk: f });
    });
    var used = {};
    function route(a, b) {
      var prev = {}, queue = [a], seen = {};
      seen[a] = 1;
      while (queue.length) {
        var cur = queue.shift();
        if (cur === b) break;
        (adj[cur] || []).forEach(function (e) { if (!seen[e.to]) { seen[e.to] = 1; prev[e.to] = { from: cur, fk: e.fk }; queue.push(e.to); } });
      }
      if (!seen[b]) return;
      for (var c = b; c !== a; c = prev[c].from) used[prev[c].fk.id] = 1;
    }
    for (var i = 1; i < tables.length; i++) route(tables[0], tables[i]);
    var order = [], visited = {}, frontier = [tables[0]];
    visited[tables[0]] = 1;
    while (frontier.length) {
      var next = [];
      frontier.forEach(function (tb) {
        FKS.forEach(function (f) {
          if (!used[f.id] || order.indexOf(f.id) >= 0) return;
          if (f.from.table === tb || f.to.table === tb) {
            order.push(f.id);
            var other = f.from.table === tb ? f.to.table : f.from.table;
            if (!visited[other]) { visited[other] = 1; next.push(other); }
          }
        });
      });
      frontier = next;
    }
    FKS.forEach(function (f) { if (used[f.id] && order.indexOf(f.id) < 0) order.push(f.id); });
    return order;
  }

  P.analyze = analyze;
  P.path = path;

  /* Tell the page what a query used. detail = { tables, columns, edges, sql, source }. */
  P.emit = function (detail) {
    if (typeof document === 'undefined') return;
    document.dispatchEvent(new CustomEvent('pure:query', { detail: detail }));
  };
  P.query = function (sql, source) {
    var a = analyze(sql);
    a.sql = sql;
    a.source = source || '';
    P.emit(a);
    return a;
  };
})();
