// =====================================================================
//  PACK: evening-life — THE PACING DIRECTOR.
//
//  The measured problem (tools/pacing.mjs): on the trail walk there was
//  something within noticing distance only about a third of the time, with
//  stretches of 25-70 s of plain lawn. The fix is NOT more things to do. A
//  relaxing game needs a slow pulse of things to NOTICE, on three clocks:
//      ~7 s        the world stirs  — a gust crosses the grass (look.js)
//      ~20 s       someone small turns up — THIS PACK, only when it is quiet
//      ~40 s       a place worth walking to — the packs, plaques and people
//  Quiet is the trigger: near a person, a prompt, a ride or a scope the
//  director stays out of the way. Nothing here asks for a press, pays a dib,
//  shows a toast or can be missed. They are just neighbors.
//
//  The cast: an eastern cottontail who sits up, reconsiders, and bolts; a
//  knot of sparrows that lifts off the lawn when you get close; monarchs
//  (Illinois' state insect) wandering across your path.
//
//  Draws: 0 at rest, at most 2 while a visitor is out. Zero world rng (visits
//  are live play, so Math.random like the idle critter). Zero allocation per
//  frame. Off under ?play=1 unless ?life=1; ?life=rabbit|sparrows|monarchs
//  forces one kind, soon, for a capture.
// =====================================================================
import * as THREE from 'three';
import { BufferGeometryUtils } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { scene, toon, game, lerp, lerpAngle, clamp } from '../core.js';
import { onWorldReady, registerUpdate, state, npcList, interactionList, cameraOwner, isSitting } from '../framework.js';
import { grassAt } from '../grass.js';
import { sRustle, sFlutter } from '../audio.js';
import { activeCell } from '../cells.js';
import { cam } from '../input.js';

const Q = new URLSearchParams(location.search), LIFE = Q.get('life');
const FORCE = ['rabbit', 'sparrows', 'monarchs'].includes(LIFE) ? LIFE : null;
const ON = LIFE === '0' ? false : Q.get('play') === '1' ? !!LIFE : true;
const QUIET_FOR = FORCE ? 1 : 6.5;        // s of nothing nearby before anyone turns up
const REST = FORCE ? 4 : 13;              // s between visits at the very least

const _col = new THREE.Color();
function paint(g, hex) {
  g = g.index ? g.toNonIndexed() : g; _col.set(hex);
  const n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = _col.r; a[i * 3 + 1] = _col.g; a[i * 3 + 2] = _col.b; }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3)); g.deleteAttribute('uv'); return g;
}
const ball = (hex, r, x, y, z, sx = 1, sy = 1, sz = 1) => { const g = new THREE.SphereGeometry(r, 9, 7); g.scale(sx, sy, sz); g.translate(x, y, z); return paint(g, hex); };
const merge = a => BufferGeometryUtils.mergeBufferGeometries(a, false);

onWorldReady(player => {
  if (!ON) return;
  const vc = toon(0xffffff, { mat: { vertexColors: true, side: THREE.DoubleSide } });
  const group = new THREE.Group(); group.name = 'evening-life'; group.userData.live = true; scene.add(group);

  // ---- the rabbit: one merged mesh, +z forward ----
  const F = 0xa88663, FL = 0xc9ac88, W = 0xf6efe2, D = 0x2a1d18;
  const ear = s => { const g = new THREE.SphereGeometry(0.05, 7, 6); g.scale(0.72, 2.7, 0.5); g.rotateX(-0.22); g.rotateZ(-s * 0.16); g.translate(s * 0.055, 0.6, 0.13); return paint(g, FL); };
  const rabbit = new THREE.Mesh(merge([
    ball(F, 0.17, 0, 0.19, -0.03, 0.92, 1, 1.25), ball(FL, 0.1, 0, 0.16, 0.13, 1, 1, 0.8), ball(F, 0.115, 0, 0.39, 0.17, 0.95, 0.95, 1.05),
    ball(W, 0.075, 0, 0.23, -0.25), ear(1), ear(-1), ball(D, 0.019, 0.083, 0.42, 0.24), ball(D, 0.019, -0.083, 0.42, 0.24), ball(0xd98f86, 0.017, 0, 0.385, 0.29),
    ball(F, 0.08, 0.11, 0.07, -0.05, 0.7, 0.8, 1.5), ball(F, 0.08, -0.11, 0.07, -0.05, 0.7, 0.8, 1.5)]), vc);
  rabbit.scale.setScalar(1.7); rabbit.visible = false; group.add(rabbit);

  // ---- sparrows: bodies + wings, instanced ----
  const NB = 8;
  const bodyG = merge([ball(0x9a7450, 0.095, 0, 0.12, 0, 0.9, 0.9, 1.35), ball(0x7d5a3c, 0.066, 0, 0.21, 0.09), ball(0xead9bd, 0.06, 0, 0.09, 0.05, 1, 0.9, 1.1),
    paint((() => { const g = new THREE.ConeGeometry(0.019, 0.055, 5); g.rotateX(Math.PI / 2); g.translate(0, 0.205, 0.17); return g; })(), 0xd99a3a),
    paint((() => { const g = new THREE.BoxGeometry(0.05, 0.014, 0.13); g.translate(0, 0.13, -0.17); return g; })(), 0x6b4c33)]);
  const wingG = (() => { const g = new THREE.BufferGeometry();       // both wings, flapped by squashing y
    g.setAttribute('position', new THREE.Float32BufferAttribute([0.04, 0, 0.07, 0.04, 0, -0.07, 0.27, 0.16, -0.05, -0.04, 0, -0.07, -0.04, 0, 0.07, -0.27, 0.16, -0.05], 3));
    g.computeVertexNormals(); return paint(g, 0x7d5a3c); })();
  const birds = new THREE.InstancedMesh(bodyG, vc, NB), wings = new THREE.InstancedMesh(wingG, vc, NB);
  for (const m of [birds, wings]) { m.frustumCulled = false; m.visible = false; m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); group.add(m); }
  const B = Array.from({ length: NB }, () => ({ x: 0, y: 0, z: 0, ry: 0, vx: 0, vy: 0, vz: 0, ph: Math.random() * 6, go: 0 }));

  // ---- monarchs: two-triangle wings + a dark edge, both sides in one shape ----
  const NM = 3;
  const flyG = (() => {
    const wing = (s, k, hex, y) => { const g = new THREE.CircleGeometry(k, 7); g.scale(1, 1.2, 1); g.rotateX(-Math.PI / 2); g.translate(s * (0.13 * 1.05), y, 0.02); return paint(g, hex); };
    return merge([wing(1, 0.135, 0x2c1c18, 0), wing(-1, 0.135, 0x2c1c18, 0), wing(1, 0.104, 0xf08a2c, 0.006), wing(-1, 0.104, 0xf08a2c, 0.006),
      ball(0x2c1c18, 0.022, 0, 0, 0, 1, 1, 4)]);
  })();
  const flies = new THREE.InstancedMesh(flyG, vc, NM);
  flies.frustumCulled = false; flies.visible = false; flies.instanceMatrix.setUsage(THREE.DynamicDrawUsage); group.add(flies);

  // ------------------------------ director -----------------------------
  const M = new THREE.Matrix4(), P = new THREE.Vector3(), Qn = new THREE.Quaternion(), E = new THREE.Euler(), S = new THREE.Vector3();
  let act = null, last = '', quiet = 0, rest = FORCE ? 0 : 8, seen = 0, scanT = 0, near = true;
  const a = { t: 0, x: 0, z: 0, ry: 0, phase: 0, hop: 0, y: 0, dx: 0, dz: 1, k: 1 };
  const spot = (dMin, dMax, arc) => {        // open lawn ahead of the camera, or null
    for (let i = 0; i < 9; i++) {
      const h = cam.yaw + (Math.random() - 0.5) * arc, d = dMin + Math.random() * (dMax - dMin);
      const x = player.x + Math.sin(h) * d, z = player.z + Math.cos(h) * d;
      if (grassAt(x, z) && grassAt(x + 1, z) && grassAt(x - 1, z) && grassAt(x, z + 1) && grassAt(x, z - 1)) return [x, z];
    }
    return null;
  };
  const begin = {
    rabbit() { const s = spot(9, 13, 1.0); if (!s) return false;
      a.x = s[0]; a.z = s[1]; a.ry = Math.random() * 6.28; a.phase = 0; a.k = 0; a.y = 0; a.hop = 0; rabbit.visible = true; return true; },
    sparrows() { const s = spot(10, 14, 0.9); if (!s) return false;
      a.x = s[0]; a.z = s[1]; a.phase = 0; a.k = 0;
      for (const b of B) { const r = Math.sqrt(Math.random()) * 1.7, h = Math.random() * 6.28; b.x = a.x + Math.sin(h) * r; b.z = a.z + Math.cos(h) * r; b.y = 0; b.ry = Math.random() * 6.28; b.go = 0; }
      birds.visible = true; return true; },
    monarchs() {                                    // they fly, so any ground will do
      const h0 = cam.yaw + (Math.random() - 0.5) * 0.7, d0 = 6 + Math.random() * 3; a.x = player.x + Math.sin(h0) * d0; a.z = player.z + Math.cos(h0) * d0; a.phase = 0; a.k = 0; const h = cam.yaw + (Math.random() < 0.5 ? 1 : -1) * (1.2 + Math.random() * 0.5); a.dx = Math.sin(h); a.dz = Math.cos(h); flies.visible = true; return true; },
  };
  const end = () => { act = null; quiet = 0; rest = REST; rabbit.visible = birds.visible = wings.visible = flies.visible = false; };

  const live = {
    rabbit(dt, t) {
      const dx = a.x - player.x, dz = a.z - player.z, d = Math.hypot(dx, dz);
      if (a.phase === 0) {
        a.k = Math.min(1, a.k + dt * 2.2);
        const up = 0.5 + 0.5 * Math.sin(a.t * 1.7);                               // nibble, sit up, look around
        rabbit.rotation.set(-0.42 * up * up, a.ry + Math.sin(a.t * 0.8) * 0.25, 0);
        a.y = 0.03 * up;
        if ((d < 6.2 || a.t > 11) && a.t > 1) { a.phase = 1; a.t = 0; a.dx = dx / d; a.dz = dz / d; sRustle(); }
      } else {                                                                   // bolt: long hops, a zig, gone
        const zig = Math.sin(a.t * 3.1) * 0.55, h = Math.atan2(a.dx, a.dz) + zig, sp = 7.4;
        a.x += Math.sin(h) * sp * dt; a.z += Math.cos(h) * sp * dt; a.ry = lerpAngle(a.ry, h, 1 - Math.exp(-12 * dt));
        const c = (a.t * 2.7) % 1; a.y = Math.sin(c * Math.PI) * 0.42;
        rabbit.rotation.set((c - 0.5) * 0.85, a.ry, 0);
        if (!grassAt(a.x, a.z) || d > 24) a.k -= dt * 3.4;
        if (a.k <= 0 || a.t > 6) return end();
      }
      rabbit.position.set(a.x, a.y, a.z); rabbit.scale.setScalar(1.7 * clamp(a.k, 0.001, 1));
    },
    sparrows(dt, t) {
      const d = Math.hypot(a.x - player.x, a.z - player.z);
      a.k = Math.min(1, a.k + dt * 2.5);
      if (a.phase === 0 && (d < 5.4 || a.t > 14) && a.t > 0.8) {
        a.phase = 1; a.t = 0; sFlutter(); wings.visible = true;
        const away = Math.atan2(a.x - player.x, a.z - player.z);
        for (const b of B) { const h = away + (Math.random() - 0.5) * 1.7, s = 3.6 + Math.random() * 2.2; b.vx = Math.sin(h) * s; b.vz = Math.cos(h) * s; b.vy = 3 + Math.random() * 1.6; b.go = Math.random() * 0.32; }
      }
      for (let i = 0; i < NB; i++) {
        const b = B[i]; let pitch = 0, y = b.y, up = 0;
        if (a.phase === 0 || a.t < b.go) {                                       // peck, peck, little hop
          const c = (t * 0.9 + b.ph) % 2.6;
          if (c < 1.2) pitch = 0.75 * Math.max(0, Math.sin(c * 10.4));
          else if (c < 1.45) { y = Math.sin((c - 1.2) / 0.25 * Math.PI) * 0.09; b.x += Math.sin(b.ry) * dt * 0.7; b.z += Math.cos(b.ry) * dt * 0.7; }
          else if (c > 2.5) b.ry += dt * 6;
        } else {
          b.vy = lerp(b.vy, 1.5, 1 - Math.exp(-0.9 * dt)); b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt; y = b.y;
          b.ry = lerpAngle(b.ry, Math.atan2(b.vx, b.vz), 1 - Math.exp(-9 * dt)); pitch = -0.35; up = Math.sin((t + b.ph) * 46);
        }
        const k = 1.65 * a.k * (a.phase ? clamp((4.4 - a.t) * 1.2, 0.001, 1) : 1);
        E.set(pitch, b.ry, 0); Qn.setFromEuler(E); birds.setMatrixAt(i, M.compose(P.set(b.x, y, b.z), Qn, S.set(k, k, k)));
        if (a.phase) wings.setMatrixAt(i, M.compose(P.set(b.x, y + 0.15 * k, b.z), Qn, S.set(k, k * (up || 0.05), k)));
      }
      birds.instanceMatrix.needsUpdate = true; if (a.phase) wings.instanceMatrix.needsUpdate = true;
      if (a.phase && a.t > 4.4) end();
    },
    monarchs(dt, t) {
      a.k = a.t < 11 ? Math.min(1, a.k + dt * 1.6) : a.k - dt * 0.9;
      if (a.k <= 0) return end();
      a.x += a.dx * dt * 0.72; a.z += a.dz * dt * 0.72;
      for (let i = 0; i < NM; i++) {
        const ph = i * 2.4, x = a.x + Math.sin(a.t * 0.9 + ph) * 1.1 + i * 0.35, z = a.z + Math.cos(a.t * 0.7 + ph * 1.3) * 1.0;
        const y = 1.15 + i * 0.22 + Math.sin(a.t * 2.3 + ph) * 0.28 + Math.sin(a.t * 5.1 + ph) * 0.07;
        const vx = a.dx * 0.72 + Math.cos(a.t * 0.9 + ph), vz = a.dz * 0.72 - Math.sin(a.t * 0.7 + ph * 1.3) * 0.7;
        const flap = 0.25 + 0.75 * Math.abs(Math.sin(a.t * (7.5 + i) + ph)), k = 1.5 * a.k;   // wings close by narrowing
        E.set(-0.5 + flap * 0.35, Math.atan2(vx, vz), Math.sin(a.t * 3 + ph) * 0.3); Qn.setFromEuler(E);
        flies.setMatrixAt(i, M.compose(P.set(x, y, z), Qn, S.set(k * flap, k, k)));
      }
      flies.instanceMatrix.needsUpdate = true;
    },
  };

  function busy() {                       // is anything ELSE already holding the player's attention?
    if (activeCell() !== 'lakefront' || state.onWater || state.rideSpeed > 0 || state.onIce || cameraOwner() !== null) return true;
    if (player.y > 0.6 || player.y < -0.4) return true;
    for (const n of npcList()) { const g = n.group.position, x = g.x - player.x, z = g.z - player.z; if (x * x + z * z < 121) return true; }
    for (const i of interactionList()) { if (!i.enabled || i.sit) continue; const x = i.x - player.x, z = i.z - player.z; if (x * x + z * z < 121) return true; }
    return false;
  }
  registerUpdate((dt, t) => {
    if (act) { a.t += dt; if (activeCell() !== 'lakefront') return end(); return live[act](dt, t); }
    if (!game.running) return;
    rest -= dt; scanT -= dt;
    if (scanT <= 0) { scanT = 0.5; near = busy(); }
    quiet = near && !FORCE && !isSitting() ? 0 : quiet + dt;      // someone on a bench still gets visitors
    if (quiet < QUIET_FOR || rest > 0) return;
    const kinds = FORCE ? [FORCE] : ['rabbit', 'sparrows', 'monarchs'].filter(k => k !== last);
    const pick = kinds[Math.random() * kinds.length | 0];
    if (begin[pick]()) { act = last = pick; a.t = 0; seen++; } else quiet = QUIET_FOR - 1.5;   // no open lawn ahead; look again shortly
  });
  window.__hd = window.__hd || {}; window.__hd.life = () => ({ act, last, quiet, rest, seen, phase: a.phase, x: a.x, z: a.z });
});
