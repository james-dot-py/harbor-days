// =====================================================================
//  THE LOOK — one evening light for the whole city.
//
//  Before this module the sky said dusk and the ground said noon: hemisphere
//  (0.9) + sun (0.95) summed to ~1.5x albedo with nothing to roll it off, so
//  every surface brighter than ~70% clipped. Lawns went neon lime, limestone,
//  sand and boats went paper white (a white dog on the dog beach was literally
//  invisible), and nothing cast a shadow to sit things on the ground.
//
//  Four pieces, all global, none of them touching a pack or the world rng:
//    1. GRADE   — patched into three's own toon shader, so every MeshToon in
//                 every cell gets it: exposure, a soft highlight shoulder
//                 (colour rolls off instead of clipping), a warm key against
//                 cool shade. Unlit (MeshBasic) signs, windows and skylines
//                 were authored at 1.0 and are deliberately left alone.
//    2. SUN     — a low western sun with REAL shadows. The world is static, so
//                 the shadow map is too: it is re-rendered only when the player
//                 has moved a tile or changed cells, never per frame. Moving
//                 rigs keep their contact discs.
//    3. LAWN    — lawnMat(): broad colour drift plus WIND, a soft band of
//                 light rolling over the grass every ~7 s. The same wind field
//                 bends the blades in grass.js, so the two always agree.
//    4. WIND    — windAt()/U_TIME, the one clock and the one gust field.
//
//  Low-power mode turns the shadow pass off and keeps the rest (it is free).
//  Reduced motion stills the gusts.
// =====================================================================
import * as THREE from 'three';
import { renderer, scene, sun, game, CURV, gmap, mulberry32 } from './core.js';
import { mayor } from './character.js';
import { shadowsOn } from './quality.js';

export const LAWN = 0x7ecb6f;                       // the park green (LAND + Lincoln Park)
export const SUN_DIR = new THREE.Vector3(-62, 46, 30).normalize();

// shared uniforms: one object, referenced by every material that wants them
export const U_TIME = { value: 0 };
export const U_GUST = { value: 1 };                 // 0 under reduced motion
export const U_PLAYER = { value: new THREE.Vector3() };

// ------------------------------- 1. grade -------------------------------
{
  const L = THREE.ShaderLib.toon;
  const anchor = 'gl_FragColor = vec4( outgoingLight, diffuseColor.a );';
  if (L.fragmentShader.indexOf(anchor) < 0) console.warn('[look] toon anchor moved — grade skipped');
  L.fragmentShader = L.fragmentShader.replace(anchor, `
	{
		vec3 g = outgoingLight * vec3( 0.93, 0.875, 0.80 );          // exposure + a warm key
		float gl0 = dot( g, vec3( 0.30, 0.59, 0.11 ) );
		g += vec3( 0.018, 0.008, 0.045 ) * ( 1.0 - smoothstep( 0.0, 0.42, gl0 ) );   // shade leans lavender
		g = mix( vec3( gl0 ), g, 1.10 );                             // give back the saturation the shoulder takes
		vec3 over = max( g - 0.58, vec3( 0.0 ) );                    // shoulder: roll off, never clip
		g = min( g, vec3( 0.58 ) ) + 0.40 * ( 1.0 - exp( -over / 0.40 ) );
		outgoingLight = g;
	}
	${anchor}`);
  // sun shadows keep some sky light in them (r128 has no shadow.intensity)
  const C = THREE.ShaderChunk;
  C.lights_fragment_begin = C.lights_fragment_begin.replace(
    /getShadow\( directionalShadowMap\[ i \][^?]*?\) :/,
    m => 'mix( 1.0, mix( 0.30, 1.0, ' + m.slice(0, -2) + ' ), smoothstep( 0.06, 0.16, dot( geometry.normal, directLight.direction ) ) ) :');   // edge-on and far faces are already dark on the ramp: a shadow test there only adds hatching
}

// ------------------------------- 2. sun ---------------------------------
const STILL = new URLSearchParams(location.search).get('quiet') === '1';
const SPAN = 88, TILE = 5.5;                        // m covered · re-render step
let shadowKey = '', armed = false, rescan = 0.4;
const _r = new THREE.Vector3(), _u = new THREE.Vector3(), _c = new THREE.Vector3();

function castable(o) {
  if (!o.isMesh || !o.geometry) return false;
  const m = Array.isArray(o.material) ? o.material[0] : o.material;
  if (!m || m.transparent || m.fog === false || m.isShaderMaterial) return false;
  if (o.userData.live || o.userData.noShadow) return false;
  for (let p = o; p; p = p.parent) if (p === mayor || p.name === 'chibi' || (p.userData && p.userData.live)) return false;
  return true;
}
// Has this mesh moved since the last scan? A cached map must never hold the
// shadow of something that walks off without it (dogs, boats, carts, swimmers).
const stamp = o => { const e = o.matrixWorld.elements;
  return e[12] * 7.13 + e[13] * 3.7 + e[14] * 1.31 + e[0] + e[2] * 0.7 + (o.isInstancedMesh ? o.instanceMatrix.version * 1e3 : 0); };
// flags are cheap and idempotent; packs may add statics late, so rescan slowly
let moved = false;
function flagShadows() {
  scene.traverse(o => {
    if (!o.isMesh) return;
    if (o.userData._sh) {
      if (o.castShadow && game.running) {
        const s = stamp(o);
        if (o.userData._st !== undefined && Math.abs(s - o.userData._st) > 1e-3) { o.castShadow = false; moved = true; }   // a mover: contact disc only
        o.userData._st = s;
      }
      return;
    }
    o.userData._sh = 1;
    const m = Array.isArray(o.material) ? o.material[0] : o.material;
    if (!m) return;
    o.receiveShadow = !!m.isMeshToonMaterial && !m.transparent;
    if (!castable(o)) return;
    const g = o.geometry;
    if (!g.boundingBox) g.computeBoundingBox();
    const flat = (g.boundingBox.max.y - g.boundingBox.min.y) < 0.02;   // ground sheets receive, never cast
    o.castShadow = !flat;
  });
}
export function initLook() {
  sun.position.copy(SUN_DIR).multiplyScalar(110);
  scene.add(sun.target);
  const cam = sun.shadow.camera, h = SPAN / 2;
  cam.left = -h; cam.right = h; cam.top = h; cam.bottom = -h; cam.near = 1; cam.far = 260;
  cam.updateProjectionMatrix();
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.0012; sun.shadow.normalBias = 0.14; sun.shadow.radius = 1.6;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  sun.castShadow = shadowsOn();
  flagShadows();
  _r.crossVectors(new THREE.Vector3(0, 1, 0), SUN_DIR).normalize();    // light-space right / up
  _u.crossVectors(SUN_DIR, _r).normalize();
  armed = true;
}
// updateLook(dt, x, z, fx, fz, cell) — every frame, before render
export function updateLook(dt, px, pz, fx, fz, cell) {
  if (!armed) return;
  U_TIME.value = game.tNow;
  if (STILL) { U_TIME.value = 0; U_GUST.value = 0; }     // ?quiet=1 shots must be frame-stable
  else U_GUST.value += ((game.calm ? 0 : 1) - U_GUST.value) * Math.min(1, dt * 2);
  U_PLAYER.value.set(px, 0, pz);
  if (sun.castShadow !== shadowsOn()) { sun.castShadow = shadowsOn(); shadowKey = ''; }
  rescan -= dt;
  let dirty = false;
  if (rescan <= 0) { rescan = game.tNow < 5 ? 0.5 : 2.5; moved = false; flagShadows(); dirty = moved || game.tNow < 6; }
  if (!sun.castShadow) return;
  // centre the map ahead of the camera, snapped in LIGHT space to whole texels
  // so re-rendering never makes an edge crawl
  _c.set(px + fx * 16, 0, pz + fz * 16);
  const a = Math.round(_c.dot(_r) / TILE), b = Math.round(_c.dot(_u) / TILE);
  const key = a + ',' + b + ',' + cell;
  if (key === shadowKey && !dirty) return;
  shadowKey = key;
  const d = _c.dot(SUN_DIR);
  sun.target.position.set(0, 0, 0).addScaledVector(_r, a * TILE).addScaledVector(_u, b * TILE).addScaledVector(SUN_DIR, d);
  sun.position.copy(sun.target.position).addScaledVector(SUN_DIR, 110);
  renderer.shadowMap.needsUpdate = true;
}

// ------------------------- 3 + 4. lawn and wind --------------------------
// GLSL shared by the lawn sheet and the blades. gustAt() is a slow noise front
// travelling east off the city toward the lake: ~7 s between crests at a point.
// Noise is ONE small repeating texture, not arithmetic: this runs on every lawn
// pixel of a phone screen, and a fetch is a fraction of a hashed value-noise.
export const U_NOISE = (() => {
  const N = 64, r = mulberry32(0x9015e), d = new Uint8Array(N * N);
  for (let i = 0; i < d.length; i++) d[i] = r() * 255;
  const t = new THREE.DataTexture(d, N, N, THREE.LuminanceFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = false; t.unpackAlignment = 1; t.needsUpdate = true;
  return { value: t };
})();
export const WIND_GLSL = `
uniform sampler2D uNoise;
float vN( vec2 p ){ vec2 i = floor( p ), f = fract( p ); f = f*f*(3.0-2.0*f); return texture2D( uNoise, ( i + f + 0.5 ) / 64.0 ).r; }
float gustAt( vec2 p, float t ){
	float front = p.x * 0.055 + p.y * 0.018 - t * 0.90 + ( vN( p * 0.035 ) - 0.5 ) * 3.2;
	float crest = pow( 0.5 + 0.5 * sin( front ), 7.0 );
	return crest * smoothstep( 0.22, 0.62, vN( p * 0.022 - vec2( t * 0.05, 0.0 ) ) );
}
vec3 lawnTone( vec3 c, vec2 p, float gust ){
	float a = vN( p * 0.045 ), b = vN( p * 0.21 + 7.3 );
	c = mix( c * vec3( 0.86, 0.90, 0.86 ), c * vec3( 1.09, 1.045, 0.88 ), smoothstep( 0.2, 0.8, a * 0.68 + b * 0.32 ) );
	return c * ( 1.0 + gust * 0.17 );
}`;

const _lawns = {};
// lawnMat()               the park green — the only sheet grass.js grows on
// lawnMat(hex, true)      a mown sheet (the golf fairway): same light and wind,
//                         short grass, a greenkeeper's diagonal stripes
export function lawnMat(hex = LAWN, mown = false) {
  const k = hex + (mown ? 'm' : '');
  if (_lawns[k]) return _lawns[k];
  const m = _lawns[k] = new THREE.MeshToonMaterial({ color: hex, gradientMap: gmap });
  m.customProgramCacheKey = () => 'lawn' + (mown ? 'M' : '');
  m.onBeforeCompile = sh => {
    sh.uniforms.uCurv = { value: CURV }; sh.uniforms.uTime = U_TIME; sh.uniforms.uGust = U_GUST; sh.uniforms.uNoise = U_NOISE;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uCurv;\nvarying vec2 vLw;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n\tvLw = ( modelMatrix * vec4( position, 1.0 ) ).xz;')
      .replace('gl_Position = projectionMatrix * mvPosition;',
        'mvPosition.y -= uCurv * mvPosition.z * mvPosition.z;\n\tgl_Position = projectionMatrix * mvPosition;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\nuniform float uGust;\nvarying vec2 vLw;' + WIND_GLSL)
      .replace('vec4 diffuseColor = vec4( diffuse, opacity );',
        'vec3 lw = lawnTone( diffuse, vLw, gustAt( vLw, uTime ) * uGust );\n'
        + (mown ? '\tlw *= 0.965 + 0.075 * smoothstep( -0.12, 0.12, sin( ( vLw.x * 0.55 + vLw.y * 0.83 ) * 0.72 ) );\n' : '')
        + '\tvec4 diffuseColor = vec4( lw, opacity );');
  };
  return m;
}
