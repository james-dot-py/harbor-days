// =====================================================================
//  ADAPTIVE QUALITY — nobody should have to find a settings card to get a
//  smooth walk. Watches REAL frame times once play starts and, if the phone
//  can't hold the frame, gives things back in the order you'd miss them least:
//    1  sharper-than-needed pixels (DPR cap 1.5) and a third of the grass
//    2  sun shadows (the contact discs remain) and more grass
//    3  DPR 1
//  Only ever steps down, one step per ~4 s of sustained slowness, never saved:
//  a hot phone today is not a slow phone tomorrow. The settings toggle
//  ("low power") still overrides everything. Off under ?play=1 so tooling on a
//  software renderer always photographs the full look; ?q=0..3 pins a level.
// =====================================================================
import { renderer, game } from './core.js';

const DBG = new URLSearchParams(location.search), PIN = DBG.get('q');
const ON = PIN === null && DBG.get('play') !== '1';
const SLOW = 1000 / 40, WINDOW = 2000;       // under 40 fps, judged in 2 s windows
const CAPS = [2, 1.5, 1.5, 1];
let t0 = 0, n = 0, bad = 0, warm = 0;
game.q = 0;

function setQ(q) {
  game.q = q;
  const r = Math.min(devicePixelRatio, game.lowPower ? 1 : CAPS[q]);
  if (r < renderer.getPixelRatio()) { renderer.setPixelRatio(r); renderer.setSize(innerWidth, innerHeight); }
}
export function initQuality() { if (PIN !== null) setQ(Math.max(0, Math.min(3, +PIN || 0))); }
export const grassShare = () => game.lowPower ? 0.4 : [1, 0.66, 0.4, 0.4][game.q];
export const shadowsOn = () => !game.lowPower && game.q < 2;

// raw rAF timestamps: the loop's own dt is clamped, so it cannot see a slow frame
export function updateQuality(now) {
  if (!ON || !game.running || game.q >= 3) return;
  if (!t0) { t0 = now; n = 0; return; }
  n++;
  const gap = now - t0;
  if (gap < WINDOW) return;
  const avg = gap / n; t0 = now; n = 0;
  if (document.hidden || avg > 400) { bad = 0; return; }        // a backgrounded tab is not a slow phone
  if (warm < 2) { warm++; return; }                             // shader compiles + the opening swoop don't count
  bad = avg > SLOW ? bad + 1 : 0;
  if (bad >= 2) { bad = 0; setQ(game.q + 1); warm = 1; }
}
