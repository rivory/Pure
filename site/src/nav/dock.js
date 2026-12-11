/* The join-path dock: which section is in view, the compact state past the first screen, the progress fallback and
 * the pointer's small pull on the nodes. The nav itself is plain HTML in index.html and works without any of this.
 * Progress: CSS view timelines fill the path where the browser has them. Otherwise a scroll listener sets --p. With
 * reduced motion nothing follows the scroll: the path fills up to the node of the section in view. */

/* Sections that are not stations belong to the station before them. */
const STATION_OF = { top: null, how: 'how', try: 'try', who: 'try', faq: 'faq', roadmap: 'roadmap', pricing: 'pricing', start: 'pricing' };
const COMPACT_AFTER = 40;

import { onMotion } from '../world/motion.js';

export function startDock() {
  const dock = document.getElementById('dock');
  if (!dock) return;
  const nodes = [...dock.querySelectorAll('.dock__node')];
  const query = window.matchMedia('(prefers-reduced-motion: reduce)');
  const still = () => query.matches || document.documentElement.classList.contains('motion-off');
  const fine = window.matchMedia('(hover: hover) and (pointer: fine)');
  const phone = window.matchMedia('(max-width: 40rem)');
  const hasTimeline = window.CSS && CSS.supports('timeline-scope', '--a') && CSS.supports('animation-range', 'exit-crossing');
  const spans = nodes.slice(0, -1).map((n) => document.querySelector(n.hash));
  let current = -1;
  let queued = false;

  /* The value of --p: a quarter for each of the four joins, filled while the station before it passes the top of
   * the window. With reduced motion it steps to the node of the section in view instead. */
  function progress() {
    queued = false;
    if (still()) dock.style.setProperty('--p', String(Math.max(0, current) / (nodes.length - 1)));
    else if (hasTimeline) dock.style.removeProperty('--p');
    else {
      let p = 0;
      for (const s of spans) {
        const r = s.getBoundingClientRect();
        p += Math.min(1, Math.max(0, -r.top / r.height));
      }
      dock.style.setProperty('--p', String(p / spans.length));
    }
  }

  function onScroll() {
    const compact = window.scrollY > COMPACT_AFTER;
    if (compact !== dock.classList.contains('is-compact')) {
      const apply = () => dock.classList.toggle('is-compact', compact);
      // the morph is a nicety: without it, with reduced motion, or on a phone (the thumb bar keeps its shape), the
      // pill simply changes
      if (document.startViewTransition && !still() && !phone.matches && !document.hidden) document.startViewTransition(apply);
      else apply();
    }
    if (!hasTimeline && !still() && !queued) {
      queued = true;
      requestAnimationFrame(progress);
    }
  }

  function show(station) {
    const next = nodes.findIndex((n) => n.hash === '#' + station);
    if (next === current) return;
    current = next;
    nodes.forEach((n, i) => {
      n.classList.toggle('is-passed', i < current);
      if (i === current) n.setAttribute('aria-current', 'true');
      else n.removeAttribute('aria-current');
    });
    progress();
  }

  /* A section is "in view" while it crosses a thin band a little above the middle of the window. */
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) if (e.isIntersecting) show(STATION_OF[e.target.id]);
  }, { rootMargin: '-40% 0px -58% 0px' });
  for (const id of Object.keys(STATION_OF)) {
    const el = document.getElementById(id);
    if (el) io.observe(el);
  }

  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', progress, { passive: true });
  query.addEventListener('change', progress);
  onMotion(progress);
  onScroll();
  progress();

  /* The pull: a dot leans a few pixels toward a pointer that is near it. Transform only. */
  const path = dock.querySelector('.dock__path');
  const dots = nodes.map((n) => n.querySelector('.dock__dot'));
  const release = () => dots.forEach((d) => d.removeAttribute('style'));
  path.addEventListener('pointermove', (ev) => {
    if (still() || !fine.matches) return;
    for (const d of dots) {
      const r = d.getBoundingClientRect();
      const dx = ev.clientX - (r.left + r.width / 2);
      const dy = ev.clientY - (r.top + r.height / 2);
      const near = Math.max(0, 1 - Math.hypot(dx, dy) / 56);
      d.style.setProperty('--mx', (Math.max(-5, Math.min(5, dx * 0.35)) * near).toFixed(1) + 'px');
      d.style.setProperty('--my', (Math.max(-4, Math.min(4, dy * 0.35)) * near).toFixed(1) + 'px');
      d.style.setProperty('--ms', (1 + 0.45 * near).toFixed(2));
    }
  });
  path.addEventListener('pointerleave', release);
}
