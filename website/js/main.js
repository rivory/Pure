/* Page glue: the polite live region, the running marker on a demo's sheet, and the one introductory pass of
 * the light. Each demo registers itself on window.Pure (init functions) and this file starts them. */
(function () {
  'use strict';
  var P = (window.Pure = window.Pure || {});
  var live = document.getElementById('live');

  /* Announce a short result to screen readers. Clearing first makes a repeated message speak again. */
  P.say = function (msg) {
    if (!live) return;
    live.textContent = '';
    setTimeout(function () { live.textContent = msg; }, 30);
  };

  /* A sheet shows a warm edge while its demo runs a query. */
  P.running = function (el, on) {
    var sheet = el && el.closest('.sheet');
    if (sheet) sheet.classList.toggle('is-running', !!on);
  };

  ['ask', 'flow', 'sql', 'review'].forEach(function (name) {
    var d = P[name];
    if (d && typeof d.init === 'function') {
      var host = document.querySelector('[data-demo="' + name + '"]');
      if (host) d.init(host);
    }
  });

  /* One pass of the light after load, so the background says what it is for. It runs a real query. */
  window.addEventListener('load', function () {
    setTimeout(function () {
      P.query('SELECT c.name, o.total, s.delivered_at FROM customers c JOIN orders o ON o.customer_id = c.id JOIN shipments s ON s.order_id = o.id', 'intro');
    }, 500);
  });
})();
