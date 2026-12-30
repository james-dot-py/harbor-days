// =====================================================================
//  GRASS — a living lawn around the player, in two draw calls.
//
//  A fixed set of tufts is wrapped (in the vertex shader) around the player,
//  so the whole 2 km map has thick grass underfoot for the cost of one 40 m
//  tile and zero per-frame CPU. Blades share the lawn's colour and wind field
//  (look.js), lean with each passing gust, and part around the player's feet.
//
//  WHERE GRASS MAY GROW comes from the scene itself, not a hand-kept list: once
//  at load the world is rendered from straight above with only the slab of
//  space from ankle height to just below grade in view, lawn painted one flat
//  colour and everything else another. Paths, plazas, courts, benches, tree
//  trunks and walls mask themselves out, so new builds never need to tell the
//  grass about it. grassAt(x,z) exposes the same mask to packs.
//
//  Determinism: LOCAL seeds only; the shared world rng is never touched.
// =====================================================================
import * as THREE from 'three';
import { renderer, scene, mulberry32, gmap, CURV } from './core.js';
import { grassShare } from './quality.js';
import { lawnMat, LAWN, WIND_GLSL, U_NOISE, U_TIME, U_GUST, U_PLAYER } from './look.js';
import { getCell, allCells } from './cells.js';
import { mayor } from './character.js';
import { RUSTLE_MESHES } from './props.js';
import { TUFTS, cricketHillH } from './data/chicago.js';

const B = { x0: -190, x1: 345, z0: -1190, z1: 1035 }, PX = 0.9;   // world window · metres per texel
const W = Math.round((B.x1 - B.x0) / PX), H = Math.round((B.z1 - B.z0) / PX);
const PHONE = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
const TILE = PHONE ? 40 : 52, TUFTS_N = PHONE ? 3800 : 7600, BLADES = PHONE ? 5 : 6;   // reach · density · fullness
let mask = null, tuftMesh = null, headMesh = null;
export const grassDbg = { ms: 0, cover: 0 };

// true where the lawn is open (eroded ~1 texel from every edge)
export function grassAt(x, z) {
  if (!mask) return false;
  const i = Math.floor((x - B.x0) / PX), j = Math.floor((z - B.z0) / PX);
  return i >= 0 && j >= 0 && i < W && j < H && mask[j * W + i] > 200;
}

function buildMask() {
  const lawn = lawnMat();
  // r128 does not re-key a material's program on instanceColor, so a material
  // shared between meshes with and without it throws: one flat per flavour.
  const flats = {};
  const flat = (hit, o) => { const k = (hit ? 'y' : 'n') + (o.isInstancedMesh ? (o.instanceColor ? 'c' : 'i') : '');
    return flats[k] || (flats[k] = new THREE.MeshBasicMaterial({ color: hit ? 0x00ff00 : 0xff0000, side: THREE.DoubleSide, fog: false })); };
  const undo = [], hide = o => { undo.push([o, null, o.visible]); o.visible = false; };
  const other = allCells().filter(c => c.id !== 'lakefront').map(c => getCell(c.id).root);
  const visit = o => {                                 // everything that stands still on the lakefront, packs included
    if (o === mayor || o.name === 'chibi' || o.userData.live || other.indexOf(o) >= 0 || o.isPoints || o.isLine || o.isSprite) return hide(o);
    if (o.isMesh) {
      const m = Array.isArray(o.material) ? o.material[0] : o.material;
      if (m.transparent) return hide(o);
      undo.push([o, o.material, o.visible]); o.material = flat(m === lawn, o);
    }
    for (const c of o.children) visit(c);
  };
  for (const c of scene.children) visit(c);
  const cam = new THREE.OrthographicCamera(B.x0, B.x1, -B.z0, -B.z1, 0, 1.5);
  cam.position.set(0, 1.25, 0); cam.up.set(0, 0, -1); cam.lookAt(0, 0, 0);
  const rt = new THREE.WebGLRenderTarget(W, H, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
  const raw = new Uint8Array(W * H * 4), was = renderer.getRenderTarget();
  try {
    renderer.setRenderTarget(rt); renderer.setClearColor(0x000000); renderer.clear();
    renderer.render(scene, cam);
    renderer.readRenderTargetPixels(rt, 0, 0, W, H, raw);
  } finally {                                          // whatever happens, hand the world back exactly as it was
    renderer.setRenderTarget(was); renderer.setClearColor(0xffb98a);
    rt.dispose(); for (const k in flats) flats[k].dispose();
    for (const [o, m, v] of undo) { if (m) o.material = m; o.visible = v; }
  }
  // GL rows run bottom-up; flip so row 0 is z0, and erode one texel
  mask = new Uint8Array(W * H);
  const ok = (i, j) => { const k = ((H - 1 - j) * W + i) * 4; return raw[k + 1] > 200 && raw[k] < 60; };
  let n = 0;
  for (let j = 1; j < H - 1; j++) for (let i = 1; i < W - 1; i++)
    if (ok(i, j) && ok(i - 1, j) && ok(i + 1, j) && ok(i, j - 1) && ok(i, j + 1)
      && cricketHillH(B.x0 + (i + 0.5) * PX, B.z0 + (j + 0.5) * PX) === null) { mask[j * W + i] = 255; n++; }
  grassDbg.cover = Math.round(n * PX * PX);
}

// one tuft: a fan of bent blades, normals straight up so it lights like the lawn
function tuftGeo() {
  const p = [], h = [], r = mulberry32(0x61a55);
  for (let b = 0; b < BLADES; b++) {
    const a = b / BLADES * Math.PI * 2 + r() * 0.8, d = 0.03 + r() * 0.13, w = 0.030 + r() * 0.016, t = 0.20 + r() * 0.16, lean = 0.05 + r() * 0.08;
    const cx = Math.cos(a) * d, cz = Math.sin(a) * d, tx = -Math.sin(a) * w, tz = Math.cos(a) * w;
    const mx = cx + Math.cos(a) * lean * 0.35, mz = cz + Math.sin(a) * lean * 0.35, ex = cx + Math.cos(a) * lean, ez = cz + Math.sin(a) * lean;
    const q = [[cx - tx, 0, cz - tz], [cx + tx, 0, cz + tz], [mx - tx * 0.75, t * 0.55, mz - tz * 0.75], [mx + tx * 0.75, t * 0.55, mz + tz * 0.75], [ex, t, ez]];
    for (const i of [0, 1, 2, 2, 1, 3, 2, 3, 4]) { p.push(...q[i]); h.push(q[i][1] / 0.3); }
  }
  return [p, h];
}
function headGeo() {                                   // a little clover / dandelion head on a stem
  const g = new THREE.IcosahedronGeometry(0.045, 0), pa = g.attributes.position, p = [], h = [];
  for (let i = 0; i < pa.count; i++) { p.push(pa.getX(i), pa.getY(i) * 0.8 + 0.2, pa.getZ(i)); h.push(0.75); }
  return [p, h];
}
function field(geo, count, seed, heads) {
  const g = new THREE.InstancedBufferGeometry(), [p, h] = geo, r = mulberry32(seed);
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  const nn = new Float32Array(p.length); for (let i = 1; i < nn.length; i += 3) nn[i] = 1;
  g.setAttribute('normal', new THREE.BufferAttribute(nn, 3));
  g.setAttribute('aH', new THREE.Float32BufferAttribute(h, 1));
  const o = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) { o[i * 4] = r() * TILE; o[i * 4 + 1] = r() * TILE; o[i * 4 + 2] = r() * 6.283; o[i * 4 + 3] = r(); }
  g.setAttribute('aO', new THREE.InstancedBufferAttribute(o, 4));
  g.instanceCount = count;
  const m = new THREE.MeshToonMaterial({ color: heads ? 0xffffff : LAWN, gradientMap: gmap, side: THREE.DoubleSide });
  const tex = field.tex;
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, { uCurv: { value: CURV }, uTime: U_TIME, uGust: U_GUST, uPl: U_PLAYER, uMask: { value: tex }, uNoise: U_NOISE });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
uniform float uCurv; uniform float uTime; uniform float uGust; uniform vec3 uPl; uniform sampler2D uMask;
attribute float aH; attribute vec4 aO; varying vec3 vG; varying float vS;` + WIND_GLSL)
      .replace('#include <begin_vertex>', `
	vec2 c = uPl.xz + mod( aO.xy - uPl.xz, ${TILE.toFixed(1)} ) - ${(TILE / 2).toFixed(1)};
	vec2 muv = ( c - vec2( ${B.x0.toFixed(1)}, ${B.z0.toFixed(1)} ) ) / vec2( ${(B.x1 - B.x0).toFixed(1)}, ${(B.z1 - B.z0).toFixed(1)} );
	float dp = distance( c, uPl.xz );
	float grow = smoothstep( 0.55, 1.0, texture2D( uMask, muv ).r ) * ( 1.0 - smoothstep( ${(TILE * 0.36).toFixed(1)}, ${(TILE * 0.495).toFixed(1)}, dp ) );
	vec3 transformed = vec3( 0.0 ); vG = vec3( c, 0.0 ); vS = 0.0;
	if( grow > 0.002 ){                                   // off the lawn or out of reach: collapse, skip the work
	float clump = vN( c * 0.16 + 3.1 );
	grow *= ${heads ? 'step( 0.52, clump ) * ( 0.8 + aO.w * 0.5 )' : '( 0.55 + aO.w * 0.5 + clump * 0.55 )'};
	float cs = cos( aO.z ), sn = sin( aO.z );
	transformed = vec3( position.x * cs - position.z * sn, position.y, position.x * sn + position.z * cs ) * grow;
	float gust = gustAt( c, uTime ) * uGust;
	float k = aH * aH * grow;
	transformed.xz += vec2( 0.95, 0.31 ) * k * ( gust * 0.26 + uGust * 0.028 * sin( uTime * 2.1 + c.x * 0.7 + c.y * 0.5 ) );
	vec2 away = c - uPl.xz; float push = 1.0 - smoothstep( 0.15, 0.95, dp );          // blades part around the feet
	transformed.xz += normalize( away + 1e-4 ) * push * k * 0.30;
	transformed.y *= 1.0 - push * 0.55 - gust * 0.12;
	transformed.xz += c; transformed.y += 0.015;
	vG = vec3( c, gust ); vS = ${heads ? 'aO.w' : 'aH'}; }`)
      .replace('gl_Position = projectionMatrix * mvPosition;',
        'mvPosition.y -= uCurv * mvPosition.z * mvPosition.z;\n\tgl_Position = projectionMatrix * mvPosition;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vG; varying float vS;' + WIND_GLSL)
      .replace('vec4 diffuseColor = vec4( diffuse, opacity );', heads
        ? 'vec4 diffuseColor = vec4( vS < 0.45 ? vec3( 0.97, 0.94, 0.90 ) : vS < 0.8 ? vec3( 1.0, 0.80, 0.30 ) : vec3( 0.80, 0.66, 0.98 ), 1.0 );'
        : 'vec4 diffuseColor = vec4( lawnTone( diffuse, vG.xy, vG.z ) * mix( vec3( 0.80, 0.86, 0.82 ), vec3( 1.22, 1.19, 1.02 ), vS ), 1.0 );')
      // a two-sided blade must not flip its normal: it lights like the ground
      .replace('#include <normal_fragment_begin>', 'vec3 normal = normalize( vNormal );\n\tvec3 geometryNormal = normal;');
  };
  m.customProgramCacheKey = () => 'grass' + (heads ? 'H' : 'T');
  const mesh = new THREE.Mesh(g, m);
  mesh.frustumCulled = false; mesh.userData.live = true; mesh.receiveShadow = true;
  mesh.name = heads ? 'lawn-flowers' : 'lawn-grass';
  // the mask is lakefront geography: hide with that cell. Fewer blades on old phones.
  mesh.onBeforeRender = () => { g.instanceCount = count * grassShare() | 0; };
  getCell('lakefront').root.add(mesh);
  return mesh;
}

// debug/tools only: the raw mask, for a picture of where grass grows
export const grassMask = () => ({ mask, W, H, B, PX });
export function initGrass() {
  const t0 = performance.now();
  try {
    if (renderer.capabilities.maxVertexTextures < 1) return;
    buildMask();
    const tex = new THREE.DataTexture(mask, W, H, THREE.LuminanceFormat);
    tex.minFilter = tex.magFilter = THREE.LinearFilter; tex.generateMipmaps = false; tex.unpackAlignment = 1; tex.needsUpdate = true;
    field.tex = tex;
    tuftMesh = field(tuftGeo(), TUFTS_N, 0x9ea55, false);
    headMesh = field(headGeo(), TUFTS_N / 10 | 0, 0xf10e5, true);
    // the old lone park tufts read as stray spikes inside real grass: retire them
    // visually. Their positions stay in the rustle grid (built just before this),
    // so brushing through grass still sounds.
    const old = RUSTLE_MESHES[0], zero = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < TUFTS.count; i++) old.setMatrixAt(i, zero);
    old.instanceMatrix.needsUpdate = true;
  } catch (e) { console.warn('[grass] skipped', e&&e.stack||e); }     // the plain lawn is a fine fallback
  grassDbg.ms = Math.round(performance.now() - t0);
  return { dbg: grassDbg, mask: grassMask, at: grassAt };   // debug/tools only (window.__hd.grass)
}
