/* The schema ledger in the background. It is a static SVG (drawn by scripts/bake-site.mjs from the engine's
 * tables and the keys in schema.js), readable without JavaScript. This file only reacts to `pure:query`:
 * the tables, columns and keys a query used are lit, and the light draws along each key in turn.
 * It uses CSS animation on stroke and opacity, no requestAnimationFrame loop, so an idle page costs nothing. */
(function () {
  'use strict';
  var P = (window.Pure = window.Pure || {});
  var root = document.querySelector('.backdrop');
  if (!root) return;
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  var LEG = 620, HOLD = 3400;
  var lit = [], edges = [], holdTimer = 0, fadeTimer = 0;

  function sel(attr, value) { return root.querySelectorAll('[' + attr + '="' + value + '"]'); }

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

  function light(d) {
    clear();
    void root.getBoundingClientRect(); // restart the animation of a key that was lit a moment ago
    var tables = d.tables || [], columns = d.columns || [], keys = d.edges || [];
    tables.forEach(function (t) { sel('data-table', t).forEach(function (el) { el.classList.add('is-lit'); lit.push(el); }); });
    columns.forEach(function (c) { sel('data-col', c).forEach(function (el) { el.classList.add('is-lit'); lit.push(el); }); });
    keys.forEach(function (k, i) {
      sel('data-fk', k).forEach(function (el) {
        el.style.setProperty('--delay', (reduce.matches ? 0 : i * LEG) + 'ms');
        el.classList.add('is-lit');
        lit.push(el); edges.push(el);
      });
    });
    if (!lit.length) return;
    holdTimer = setTimeout(fade, (reduce.matches ? 0 : keys.length * LEG) + HOLD);
  }

  document.addEventListener('pure:query', function (e) { light(e.detail || {}); });
  P.light = light;
})();
