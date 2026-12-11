/* Opening a question retypes it, as the ask flow does, before its steps arrive (css/faq.css). The first one opens
 * by itself when the list comes into view. Nothing here writes an answer: all of them are in the page. */
import { motionOn, onMotion } from './motion.js';

const PER_LETTER = 22;

export function startFaq() {
  const list = document.querySelector('.faq__list');
  if (!list) return;
  const items = [...list.querySelectorAll('.qa')];
  const stops = new Map();

  items.forEach((qa) => {
    const summary = qa.querySelector('summary');
    const span = summary.querySelector('span');
    const question = span.textContent;
    let timer = 0;
    const stop = () => {
      clearInterval(timer);
      span.textContent = question;
      summary.removeAttribute('aria-label');
      qa.classList.remove('is-typing');
    };
    stops.set(qa, stop);
    qa.addEventListener('toggle', () => {
      stop();
      if (!qa.open || !motionOn()) { qa.style.removeProperty('--typing'); return; }
      qa.style.setProperty('--typing', `${question.length * PER_LETTER}ms`);
      // play the steps from the start on every opening: some browsers keep them finished while closed
      qa.getAnimations({ subtree: true }).forEach((a) => { a.cancel(); a.play(); });
      summary.setAttribute('aria-label', question); // a screen reader hears the whole question at once
      qa.classList.add('is-typing');
      let n = 0;
      span.textContent = '';
      timer = setInterval(() => {
        span.textContent = question.slice(0, ++n);
        if (n >= question.length) stop();
      }, PER_LETTER);
    });
  });

  onMotion(() => { if (!motionOn()) stops.forEach((stop) => stop()); });

  const first = new IntersectionObserver(([e]) => {
    if (!e.isIntersecting) return;
    first.disconnect();
    if (!items.some((qa) => qa.open)) items[0].open = true;
  }, { threshold: 0.6 });
  first.observe(list);
}
