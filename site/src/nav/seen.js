/* Marks a [data-seen] element the first time it is in view; css/page.css plays its one small movement then. */
export function startSeen() {
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      e.target.classList.add('is-seen');
      io.unobserve(e.target);
    }
  }, { threshold: 0.4 });
  document.querySelectorAll('[data-seen]').forEach((el) => io.observe(el));
}
