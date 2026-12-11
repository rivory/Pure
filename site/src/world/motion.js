/* The page's one motion setting. The visitor's choice wins; without one, the system setting decides. */
const KEY = 'ps-motion';
const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
const listeners = [];
let choice = null;
try { choice = localStorage.getItem(KEY); } catch { /* storage may be blocked */ }

export const motionOn = () => (choice ? choice === 'on' : !reduce.matches);
export const onMotion = (fn) => listeners.push(fn);

/* the same switch as SET motion in Cmd+K, for screens that have no Cmd+K */
const button = document.querySelector('.foot__motion');

function apply() {
  document.documentElement.classList.toggle('motion-off', !motionOn());
  document.documentElement.classList.toggle('motion-on', motionOn());
  if (button) button.textContent = motionOn() ? 'Motion: on' : 'Motion: off';
  listeners.forEach((fn) => fn());
}

export function toggleMotion() {
  choice = motionOn() ? 'off' : 'on';
  try { localStorage.setItem(KEY, choice); } catch { /* keep it for this visit */ }
  apply();
}

button?.addEventListener('click', toggleMotion);
reduce.addEventListener('change', apply);
apply();
