/* The thread. Two static SVGs are drawn by site/plugins/bake.mjs from the engine's tables and the keys in
 * schema.js: the hero artwork, and a small map (the "thread") beside each demo. Both read without JavaScript.
 * This file only reacts to `pure:query`: the keys a demo's query used light up in order, in the app's relation
 * colours, in the thread of the demo that ran it and in the hero artwork; then they fade back to dim.
 * It uses CSS animation on stroke and opacity, no requestAnimationFrame loop, so an idle page costs nothing. */
(function () {
  'use strict';
  var P = (window.Pure = window.Pure || {});
  var still = function () { return document.documentElement.classList.contains('motion-off'); };
  var LEG = 620, HOLD = 3200;
  var lit = [], edges = [], holdTimer = 0, fadeTimer = 0;

  function clear() {
    clearTimeout(holdTimer);
    clearTimeout(fadeTimer);
    lit.forEach(function (el) { el.classList.remove('is-lit', 'is-fading'); });
    lit = []; edges = [];
  }

  function fade() {
    edges.forEach(function (el) { el.classList.add('is-fading'); });
    lit.forEach(function (el) { if (edges.indexOf(el) < 0) el.classList.remove('is-lit'); });
    fadeTimer = setTimeout(clear, 480);
  }

  /* d = { tables, edges, source }. The thread of the demo that ran the query, and the hero artwork. */
  function light(d) {
    clear();
    var roots = [document.querySelector('.world__still')];
    if (d.source) roots.push(document.querySelector('.thread[data-thread="' + d.source + '"]'));
    roots = roots.filter(Boolean);
    if (!roots.length) return;
    void roots[0].getBoundingClientRect(); // restart the animation of a key that was lit a moment ago
    var tables = d.tables || [], keys = d.edges || [];
    roots.forEach(function (root) {
      tables.forEach(function (t) {
        Array.prototype.forEach.call(root.querySelectorAll('[data-table="' + t + '"]'), function (el) { el.classList.add('is-lit'); lit.push(el); });
      });
      keys.forEach(function (k, i) {
        Array.prototype.forEach.call(root.querySelectorAll('[data-fk="' + k + '"]'), function (el) {
          el.style.setProperty('--delay', (still() ? 0 : i * LEG) + 'ms');
          el.classList.add('is-lit');
          lit.push(el); edges.push(el);
        });
      });
    });
    if (!lit.length) return;
    holdTimer = setTimeout(fade, (still() ? 0 : keys.length * LEG) + HOLD);
  }

  document.addEventListener('pure:query', function (e) { light(e.detail || {}); });
  P.light = light;
})();
