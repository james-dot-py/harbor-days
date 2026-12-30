// =====================================================================
//  A QUIETER HUD.
//
//  A first-time phone player used to meet ten controls, a legend and a map
//  before taking a step. Now a control appears when it first means something:
//    · the firework picker + its colour pill — after the first launch
//    · the tote — with the first thing in it (body.hastote, framework.js)
//    · help / support / settings — folded behind one "⋯" on touch
//  And while the mayor is sitting down, everything fades so there is only the
//  view. Any touch, key or mouse move brings it straight back.
//
//  State is body classes; index.html owns the styling. ?play=1 tooling shots
//  keep the full HUD unless ?hud=1, so waypoint framings do not depend on it.
// =====================================================================
import { $ } from './core.js';
import { state, isSitting } from './framework.js';

const DBG = new URLSearchParams(location.search);
const REST_AFTER = 3.2;                       // s seated before the HUD leaves
let sat = 0, resting = false, armed = false;
const cl = document.body.classList;

const wake = () => { sat = 0; if (resting) { resting = false; cl.remove('resting'); } };
export function initHud() {
  cl.add('playing');                          // the touch controls wait for "let's walk"
  armed = DBG.get('play') !== '1' || DBG.get('hud') === '1';
  if (armed) cl.add('hudcalm');
  const more = $('btnMore');
  more.addEventListener('click', () => { const on = cl.toggle('moreopen'); more.setAttribute('aria-expanded', on); });
  for (const id of ['btnHelp', 'btnKofi', 'btnSettings']) $(id).addEventListener('click', () => cl.remove('moreopen'));
  for (const ev of ['pointerdown', 'pointermove', 'keydown', 'wheel']) addEventListener(ev, wake, { passive: true });
}
export function updateHud(dt) {
  if (!armed) return;
  if (state.fireworksLaunched > 0 && !cl.contains('hasfw')) cl.add('hasfw');
  if (!isSitting()) { if (sat || resting) wake(); return; }
  sat += dt;
  if (sat > REST_AFTER && !resting) { resting = true; cl.add('resting'); }
}
