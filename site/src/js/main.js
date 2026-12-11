/* Page glue: the polite live region and the running marker on a demo's window. Each demo registers itself on
 * window.Pure (init functions) and this file starts them. The hero artwork's single pass of light on load is
 * plain CSS, so it plays without this file. */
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
    var win = el && (el.closest('.appwin') || el.closest('.sheet'));
    if (win) win.classList.toggle('is-running', !!on);
  };

  ['ask', 'flow', 'sql', 'review'].forEach(function (name) {
    var d = P[name];
    if (d && typeof d.init === 'function') {
      var host = document.querySelector('[data-demo="' + name + '"]');
      if (host) d.init(host);
    }
  });
})();
