/* The page's one entry. The engine and the demos are plain scripts that register on window.Pure and
 * window.PureSim (the same files the bake plugin runs at build time), so they are imported for their effect,
 * in the order they depend on each other. Page glue (js/main.js) goes last: it starts the demos. */
import './css/site.css';

import './js/engine.js';
import './js/schema.js';
import './js/render.js';
import './js/backdrop.js';
import './js/demo-ask.js';
import './js/demo-flow.js';
import './js/demo-sql.js';
import './js/demo-review.js';
import './js/main.js';

import { startDock } from './nav/dock.js';
import { startPalette } from './nav/palette.js';

startDock();
startPalette();
