import * as THREE from 'three';
import { renderer, scene, camera, amb, clamp, lerp, lerpAngle, hexRGB, pip, rng, rand, $, game, toon, chaseDistK, baseFov } from './core.js';
import { skyGroup, clouds, buildSky } from './sky.js';
import { buildCoast, water, waterN, waterS, coastQuery, profileTotal, tierAt, beachH, LAND } from './coast.js';
import { buildPaths, pathSamples, pathSamples2, pathSamplesMain, ribbonLanes, trailLanes, onTrail } from './paths.js';
import { buildProps, colliders, walkRects, deckMeshes, bobbers, drifter, dogTail, foam, fireflies, TREE_SPOTS, RUSTLE_MESHES } from './props.js';
import { buildStructures } from './structures.js';
import { mayor, mparts, buildMayor, updateCharacter, updateChibiShadows } from './character.js';
import { updateFogCull, fogCullStats } from './fogcull.js';
import { FX, DUST, PASTELS, fw, rockets, scheduled, boomLights, setType, updateFireworks } from './fx.js';
import { initAudio, audioDbg, audioCtx, installAudioResumeNet, sStep, stepDbg, sLand, landDbg, rustleDbg, sChime, sPop, updateAmbience } from './audio.js';
import { initRustle, updateRustle, rustleStats } from './rustle.js';
import { cam, keys, joy, jump, initInput, updateCam } from './input.js';
import { initLook, updateLook } from './look.js';
import { initGrass } from './grass.js';
import { initHud, updateHud } from './hud.js';
import { initQuality, updateQuality } from './quality.js';
import { initOnboarding, updateOnboarding } from './onboard.js';
import { initFirstPress, updateFirstPress } from './firstpress.js';
import { initNaming, updateNaming } from './naming.js';
import { initSettings } from './settings.js';
import { initAvatarSelect, updateAvatarSelect } from './avatarselect.js';
import { mmInit, mmDraw, initMinimapToggle } from './minimap.js';
import * as CH from './data/chicago.js';
import { worldReady, runUpdates, state, setIdleGroundProbe, cameraOwner, isSitting } from './framework.js';
import { beginCellCapture, endCellCapture, mergeCellStatic, getCell, cellWalk, cellSurf, cellClamp, cellKind, allCells, activeCell } from './cells.js';
import './packs/index.js';   // content packs (side-effect); loaded before world build

// ---- dev/debug URL params (harmless in prod build) ----
// ?play=1 skip title · ?x=&z= player spawn · ?yaw=&pitch=&dist= camera
const DBG=new URLSearchParams(location.search);
const dbgNum=k=>DBG.has(k)?parseFloat(DBG.get(k)):null;

// ---- autopilot instrumentation: canary echo, error ring, perf probe ----
// ?quiet=1: suppress transient HUD (hint bar, zone banners) so gate/baseline
// shots are frame-stable — the hint's 9 s fade boundary made spawn shots
// bimodal (~2.1% apart) and un-gateable without this.
const QUIET=DBG.get('quiet')==='1';
if(DBG.get('canary'))console.log('[canary] '+DBG.get('canary'));
const errRing=[];   // last 50 of console.error / window.onerror / unhandledrejection
{
  const push=v=>{errRing.push(String(v).slice(0,300));if(errRing.length>50)errRing.shift()};
  const ce=console.error.bind(console);
  console.error=(...a)=>{push(a.map(x=>(x&&x.stack)||x).join(' '));ce(...a)};
  addEventListener('error',e=>push(e.message||'window.onerror'));
  addEventListener('unhandledrejection',e=>push('unhandledrejection: '+((e.reason&&e.reason.message)||e.reason)));
}
const perfS={fps:0,n:0,mark:0};   // fps sampled over 60-frame windows (advisory; headless may be SwiftShader)
// census(): attribute would-be draw calls at the CURRENT camera by replicating
// the renderer's frustum cull (r128 culls InstancedMesh by geometry sphere too).
// Debug-only — used by tools/ to find draw-call offenders per view.
function census(top=60){
  camera.updateMatrixWorld();
  const fr=new THREE.Frustum(),M=new THREE.Matrix4(),S=new THREE.Sphere();
  fr.setFromProjectionMatrix(M.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
  const tally={};let total=0;
  scene.traverseVisible(o=>{
    if(!(o.isMesh||o.isPoints||o.isLine||o.isSprite))return;
    if(o.frustumCulled&&o.geometry){
      if(!o.geometry.boundingSphere)o.geometry.computeBoundingSphere();
      S.copy(o.geometry.boundingSphere).applyMatrix4(o.matrixWorld);
      if(!fr.intersectsSphere(S))return;
    }
    const mats=Array.isArray(o.material)?o.material:[o.material];
    total+=mats.length;
    const chain=[];let p=o;
    while(p&&p!==scene){if(p.name)chain.unshift(p.name);p=p.parent}
    const col=mats[0]&&mats[0].color?'#'+mats[0].color.getHexString():(mats[0]?mats[0].type:'?');
    const key=(chain.join('/')||'(unnamed)')+' | '+(o.geometry?o.geometry.type:o.type)+' '+col+(o.isInstancedMesh?' [inst '+o.count+']':'');
    tally[key]=(tally[key]||0)+mats.length;
  });
  return {total,rows:Object.entries(tally).sort((a,b)=>b[1]-a[1]).slice(0,top)};
}
window.__hd={errs:errRing,perf:()=>({drawCalls:renderer.info.render.calls,fps:Math.round(perfS.fps*10)/10,buildMs:window.__hd.buildMs}),census,
  audio:audioDbg,         // ?audiodbg probe: {state,resumes} — headless repro reads this
  audioCtx,               // debug/tools only: live AudioContext handle (null pre-start)
  fogcull:fogCullStats,   // {managed,hidden} — fog-distance culling introspection
  // debug-only scene access for tools/ (raycast attribution — census() names merged
  // meshes but can't localize a face; a ray can)
  scene,camera,THREE,
  // 088: prop-vs-path clearance audit snapshot (tools/prop-clearance.mjs). JSON-safe:
  // Infinity collider heights encode as h:-1. Trees are the FINAL nudged placements.
  propAudit:()=>({trees:TREE_SPOTS.map(t=>[t[0],t[1],t[2]||1]),colliders:colliders.map(c=>({x:c.x,z:c.z,r:c.r,h:c.h===Infinity?-1:c.h})),lanes:ribbonLanes}),
  // 096: mobile-framing probe — the mayor's projected screen-height/width
  // fraction at the LIVE camera (debug-only, on demand; tools compare portrait
  // vs landscape). hFrac/wFrac are fractions of the frame (0..1).
  avatarFrac:()=>{camera.updateMatrixWorld();
    const bb=new THREE.Box3().setFromObject(mayor),v=new THREE.Vector3();
    let x0=1e9,x1=-1e9,y0=1e9,y1=-1e9;
    for(let i=0;i<8;i++){
      v.set(i&1?bb.max.x:bb.min.x,i&2?bb.max.y:bb.min.y,i&4?bb.max.z:bb.min.z).project(camera);
      x0=Math.min(x0,v.x);x1=Math.max(x1,v.x);y0=Math.min(y0,v.y);y1=Math.max(y1,v.y);
    }
    return {hFrac:(y1-y0)/2,wFrac:(x1-x0)/2,aspect:camera.aspect,fov:camera.fov,
      dist:cam.dist,camDist:camera.position.distanceTo(mayor.position)};}};

// ---- build the world (order matters: single shared rng, top-to-bottom) ----
// timed (task 007): __hd.buildMs reports where world-build start-up cost goes.
const _tb0=performance.now();
buildSky();
beginCellCapture();   // lakefront world → one cell root (cells.js); sky + mayor stay global
buildCoast();
buildPaths();
buildProps();
// merge the task-023 garden ribbons' samples in AFTER buildProps: the shared-
// rng consumers in buildProps saw the byte-identical legacy array (world
// scatter frozen), while every pack (worldReady) still keeps off the new
// peanut loop + entrance path like any other ribbon.
pathSamples.push(...pathSamples2,...pathSamplesMain);   // 084: the compressed main trail's samples merge here too (post-buildProps; the ghost fed the frozen scans)
buildStructures();
endCellCapture();
const _tm0=performance.now();
mergeCellStatic(getCell('lakefront').root);   // collapse the lakefront cell's static builder meshes → fewer draw calls
const _tm1=performance.now();
buildMayor();

// ------------------------ walkability + surface ------------------------
const player={x:dbgNum('x')??CH.SPAWN.player.x,z:dbgNum('z')??CH.SPAWN.player.z,y:0,vx:0,vz:0};
// vertical: grounded (lerp to surface) vs airborne (ballistic jump / edge fall)
const JUMP_V=7.2,GRAV=26;
const jphys={air:false,vy:0,coyote:0,squash:0,landPitch:0};   // landPitch: 109 transient camera settle on touchdown (decays each frame)
const MSCL=mayor.scale.clone();   // base scale for jump squash/stretch

// ---- jetski: jump or wade into the lake and ride it like a Divvy ----
const WATER_Y=-2.3;
const jsk={on:false,grp:null,wadeT:0,bobT:0,lean:0,cd:0,splashT:0};
// ---- skating (task 049): standing on a cell 'ice' surface (cellKind — the
// McCormick rink) swaps the walk for a GLIDE: heading CARVES toward the input
// while speed converges slowly (momentum you can steer, not soap); SPACE does
// a hop-SPIN flourish instead of a plain jump. Pack layer (skates, audio,
// NPC skaters) reads state.onIce / state.iceHops — physics stays here.
const skate={on:false,lean:0,spinT:0,spinD:0.45,spinBase:0,spinDir:1};
{
  const g=new THREE.Group();
  const hull=new THREE.Mesh(new THREE.SphereGeometry(0.55,10,8),toon(0xff8a3d));hull.scale.set(0.62,0.35,1.5);hull.position.y=0.22;g.add(hull);
  const deck=new THREE.Mesh(new THREE.SphereGeometry(0.4,9,7),toon(0xe8e4da));deck.scale.set(0.5,0.3,1.05);deck.position.set(0,0.42,-0.15);g.add(deck);
  const col=new THREE.Mesh(new THREE.CylinderGeometry(0.05,0.07,0.5,6),toon(0x2a2d33));col.position.set(0,0.72,0.52);col.rotation.x=0.5;g.add(col);
  const bar=new THREE.Mesh(new THREE.CylinderGeometry(0.035,0.035,0.56,6),toon(0x2a2d33));bar.rotation.z=Math.PI/2;bar.position.set(0,0.95,0.38);g.add(bar);
  g.visible=false;scene.add(g);jsk.grp=g;
}
// A hard cell (Wrigleyville, Millennium) owns walkability ENTIRELY: not-walkable
// there means BLOCKED, never open water. The jetski/water fallback belongs to the
// lakefront alone — guard the CLASS so a downtown coverage gap can never mount the
// jetski (issue 017), no matter which spot has the hole. cellWalk() is null only
// on the lakefront, where the historic water logic runs unchanged.
function isWater(x,z){return !cellWalk()&&x>20&&!pip(x,z,LAND)&&!CH.lpLandHit(x,z)&&!CH.lpUnderpassHit(x,z)&&!onRect(x,z)&&beachH(x,z)===null;}   // 112: the Lincoln Park east strip + underpass are LAND, not lake (the lagoon is x<20, already non-water)
function splash(k){
  if(game.tNow-jsk.splashT<0.15)return;   // throttle — transitions can cluster
  jsk.splashT=game.tNow;
  for(let i=0;i<Math.floor(10*k)+4;i++){const a=Math.random()*Math.PI*2,r=Math.random()*0.5;
    DUST.spawn(player.x+Math.cos(a)*r,WATER_Y+0.5,player.z+Math.sin(a)*r,
      Math.cos(a)*rand(1,2.5),rand(1.5,3.2),Math.sin(a)*rand(1,2.5),0.75,0.92,1,0.5,1.6,4,2);}
  sPop();
}
// ---- anti-trap escape (issue 025): the game must never HARD-STICK the player.
// 8 probe dirs + expanding search rings for the nearest open ground; module
// constants → zero per-frame allocation. TRAP_TEST is a debug-only synthetic
// block (window.__hd.setTrap) that verifies the escape rule in-engine.
const ESC_DIRS=[[1,0],[0.7071,0.7071],[0,1],[-0.7071,0.7071],[-1,0],[-0.7071,-0.7071],[0,-1],[0.7071,-0.7071]];
const ESC_RINGS=[0.6,1.2,2.0,3.0,4.2];
let TRAP_TEST=null;
// movement gate: on land = walkable; on water = open water; transitions gated
function canMove(nx,nz){
  // 128: low shores (beaches) — OR any plank DECK, which is what a dock is FOR.
  // Without the deck clause, hopping off a pier was one-way: the jetski's exit
  // test wants surfaceY <= -0.55 and a deck sits at +0.12 (piers +0.42), so you
  // were pinned against the deck's face and the nearest legal dismount from the
  // Montrose slips was 43 m away, out past the hook. Predates this task (Belmont
  // behaved identically), but 128 is what makes the Montrose docks reachable at
  // all. Riding INTO a deck cell hops you out on contact — you pull up to the
  // dock and climb on. Lawns/promenades carry no walk rect, so the "no riding
  // out onto dry land" rule is untouched.
  if(jsk.on)return isWater(nx,nz)||(walkable(nx,nz)&&(surfaceY(nx,nz)<=-0.55||!!onRect(nx,nz)));
  if(walkable(nx,nz))return true;
  return isWater(nx,nz)&&(jphys.air||jsk.wadeT>0.35)&&!(state.rideSpeed>0)&&(state.speedMult||1)<=1.05; // jump/wade in (not on a Divvy: rideSpeed>0 = mounted; speedMult keeps the pre-existing hot-dog-buff no-wade)
}
function onRect(x,z){for(const r of walkRects)if(x>=r.x1&&x<=r.x2&&z>=r.z1&&z<=r.z2)return r;return null}
function walkable(x,z){
  const cw=cellWalk();if(cw)return TRAP_TEST&&x>=TRAP_TEST.x0&&x<=TRAP_TEST.x1&&z>=TRAP_TEST.z0&&z<=TRAP_TEST.z1?false:cw(x,z);   // active cell owns walkability (TRAP_TEST: debug-only synthetic block, issue 025)
  if(onRect(x,z))return true;
  if(CH.beachCarved(x,z))return false;             // task 072: roped plover dune + beach-house hall (data carve, no collider — 065 law)
  if(CH.inReserveCell(x,z))return false;           // task 129: reserve nest cells (data carve, no collider — same law; rope on the boundary)
  const bh=beachH(x,z);if(bh!==null)return CH.beachWalkable(x,z);   // dog + Montrose beaches
  if(pip(x,z,LAND))return true;
  if((CH.lpLandHit(x,z)&&!CH.lpBlockedHit(x,z))||CH.lpUnderpassHit(x,z))return true;   // 112/113 LINCOLN PARK: west park + east strip + Fullerton underpass/culvert, minus the Theater footprint carve (shared data — walkprobe mirrors)
  const q=coastQuery(x,z);
  if(q&&q.ae<0.9&&q.lat>-0.6){
    const t=tierAt(q.lat,q.z);
    if(t&&q.lat<profileTotal(q.z)-0.3)return true;
  }
  return false;
}
function surfaceY(x,z){
  const cs=cellSurf();if(cs)return cs(x,z);   // active cell owns surface height
  const uh=CH.lpUnderpassH(x,z);if(uh!==null)return uh;   // 120 (issue 035): the SUNKEN Fullerton crossing — ramps down under the Drive and back up. Analytic + shared with tools/walkprobe.mjs (the 052 never-fork law); replaces the 112 flat walkRect
  const r=onRect(x,z);if(r)return r.h;
  const hh=CH.cricketHillH(x,z);if(hh!==null)return hh;   // task 073: Cricket Hill analytic mound (on LAND, walkable via pip)
  const bh=beachH(x,z);if(bh!==null)return bh;
  const q=coastQuery(x,z);
  if(q&&q.ae<1.2&&q.lat>0.15){const t=tierAt(q.lat,q.z);if(t)return t.h}
  return 0;
}
// 106: footstep-SURFACE classifier — the material under the player's feet, for
// sStep's timbre (design audit B2: the old inline test knew only wood/stone and
// sent sand, the paved trail, and every hard-cell sidewalk to the 'grass' tone).
// Priority top-down: a hard cell (Wrigleyville/Millennium) is a PAVER unless its
// kindAt declares lawn; then decks (wood) / beach sand / revetment terrace
// (stone) / the paved Lakefront Trail corridor (asphalt) / grass fallback. Pure
// reads, no allocation — called on each footfall + hard landing.
function stepSurface(x,z){
  const cw=cellWalk();
  if(cw){const k=cellKind(),kind=k&&k(x,z);return (kind==='lawn'||kind==='grass')?'grass':'paver';}
  if(onRect(x,z))return 'wood';
  if(beachH(x,z)!==null)return 'sand';
  const q=coastQuery(x,z);
  if(q&&q.lat>0.2&&q.ae<1)return 'stone';
  if(onTrail(x,z))return 'asphalt';
  return 'grass';
}

// ------------------------------ zones ----------------------------------
const ZONES=CH.ZONES;
const zoneCool={};let zoneT=0,bannerTO=null;
function showBanner(n){
  if(QUIET)return;
  $('bname').textContent=n;
  $('banner').classList.add('show');
  clearTimeout(bannerTO);
  bannerTO=setTimeout(()=>$('banner').classList.remove('show'),2600);
}

// ------------------------------ minimap init ---------------------------
mmInit();
initInput();
installAudioResumeNet();   // mobile audio safety net: resume() on any gesture / refocus (issue 007)
initMinimapToggle();
initSettings();   // task 085: load + apply saved settings (DPR/audio/look/calm) before frame 1, wire the card
initAvatarSelect();   // task 089: apply the saved/?avatar= rig before frame 1 (and before the worn-restore), arm the first-play picker

// ---- framework: run queued pack setup now the world exists ----
const _tp0=performance.now();
worldReady(player);
initRustle(RUSTLE_MESHES);   // 109: hash the brushable tuft/flower positions into the static rustle grid (zero rng — reads matrices only)
window.__hd.grass=initGrass();                 // after the whole world exists: the lawn mask is read off the real scene
initQuality();
initLook();                  // sun shadows + the shared wind clock
window.__hd.player=player;   // debug/tools only: live player handle (act.mjs E2E reads coords / teleports within a cell)
window.__hd.input={joy,cam}; // debug/tools only: steering-bot access (062 hold-forward crossing assertions)
window.__hd.setTrap=r=>{TRAP_TEST=r||null;}; // debug/tools only: inject a synthetic non-walk block to verify the anti-trap escape (issue 025)
window.__hd.gstate=state;    // debug/tools only: live gameplay state handle (093 rink E2E reads onIce/iceHops)
window.__hd.trailLanes=()=>({walk:trailLanes.walk,bike:trailLanes.bike,mtrWalk:trailLanes.mtrWalk,mtrBike:trailLanes.mtrBike});   // debug/tools only: the DRAWN dual-trail centerlines (101 npc-paths gate probe — never a node-side curve mirror)
window.__hd.stepSurf=(x,z)=>stepSurface(x===undefined?player.x:x,z===undefined?player.z:z);   // debug/tools only: footstep-surface classifier at a point (106 audit — omit args for the player's own spot)
window.__hd.stepDbg=stepDbg;   // debug/tools only: last footstep's varied params (freq jitter + L/R foot skew, 106)
window.__hd.landDbg=landDbg;   // debug/tools only: last landing thud {n,fall,peak,t} (109)
window.__hd.rustleDbg=rustleDbg;   // debug/tools only: last brush rustle {n,freq,t} (109)
window.__hd.rustleStats=rustleStats;   // debug/tools only: rustle-grid census {cells,pts,cool} (109)
window.__hd.landPitch=()=>jphys.landPitch;   // debug/tools only: live landing camera-settle offset (109)
// 120 (issues 032/036): the permanent no-solid-in-water gate's probes.
// solidProbe answers "is this point solid ground?" with the ENGINE's own
// walkable() plus the two non-walkable DRY surfaces (the west grade + the LSD
// berm — CH.isDryGround), so tools/no-solid-in-water.mjs can never measure a
// fiction. cellsDbg lists every registered cell's clamp so the same tool can
// flag pack content parked inside a HARD cell but hung off the scene root
// (which is how Millennium's park visitors ended up "sitting in the water east
// of the zoo" once Lincoln Park grew to within 60 m of them).
window.__hd.solidProbe=(x,z)=>({walk:walkable(x,z),water:isWater(x,z),dry:CH.isDryGround(x,z),y:surfaceY(x,z)});
window.__hd.cellsDbg=allCells;
window.__hd.deckMeshes=deckMeshes;   // 128 (issue 040): the RENDERED walkable plank meshes, tagged where they are built — tools/deck-coverage.mjs raycasts these against solidProbe so a deck can never again be drawn longer (or rooted further out) than the surface that holds you.
window.__hd.walkRects=walkRects;     // 130: the LIVE engine walk-rect list. deck-coverage CHECK W asserts it is exactly CH.allWalkRects(), so the tools' mirror can never again be silently INCOMPLETE (the 128 pitfall) — a rect added to one side and not the other now fails the gate.
// 130: a HARD CELL owns its own walkability, and solidProbe only ever answers
// for the ACTIVE one — so every deck inside a cell (the Nichols Bridgeway, the
// BP/Maggie bridge deck, the Wrigleyville rooftops) was invisible to the deck
// gate by construction. cellProbe asks a NAMED cell directly, without making it
// active, so a deckMeshes tag carrying {cell:'<id>'} is measured against that
// cell's own walkable()/surfaceY(). Returns null for an unknown cell or one
// with no walk function (the lakefront cell, whose walkability is main.js's).
window.__hd.cellProbe=(id,x,z)=>{const c=getCell(id);if(!c||!c.walkable)return null;
  return {walk:!!c.walkable(x,z),y:c.surfaceY?c.surfaceY(x,z):0};};
setIdleGroundProbe((x,z)=>({walk:walkable(x,z),y:surfaceY(x,z)}));   // task 087: let the idle-charm sit only land on safe flat ground (shared engine walk data)
window.__hd.buildMs={build:Math.round(_tm0-_tb0),merge:Math.round(_tm1-_tm0),packs:Math.round(performance.now()-_tp0)};
console.log('[perf] world build '+window.__hd.buildMs.build+'ms · mergeCellStatic '+window.__hd.buildMs.merge+'ms · packs '+window.__hd.buildMs.packs+'ms');

// ------------------------------ main loop ------------------------------
const camPos=new THREE.Vector3(CH.SPAWN.camera.x,CH.SPAWN.camera.y,CH.SPAWN.camera.z);
const camTarget=new THREE.Vector3();
export const camCtl={snap:false};   // packs set snap=true after a teleport (cells.js rides)
window.__hd.camCtl=camCtl;   // debug/tools only: tools set snap=true after a __hd.player teleport so the chase cam doesn't swoosh
// debug/tools only (126): the RENDERED camera transform + who owns it. Sampled
// per rAF, consecutive-frame deltas are the look-through stability assertion —
// a camera fight (two writers per frame) shows up as jitter no screenshot pair
// reliably catches. See tools/tmp-126-camstab.mjs.
window.__hd.camDbg=()=>({own:cameraOwner(),fov:camera.fov,
  x:camera.position.x,y:camera.position.y,z:camera.position.z,
  qx:camera.quaternion.x,qy:camera.quaternion.y,qz:camera.quaternion.z,qw:camera.quaternion.w});
let restAmt=0;   // 0→1 while seated: the camera eases back and down to the horizon
let assistAmt=0,introT=0;   // introT 1→0: start-of-game camera swoop (skipped in ?play=1)
let stepT=0,sparkT=0;
let last=performance.now();

function frame(now){
  requestAnimationFrame(frame);
  // dt is clamped at BOTH ends. The upper cap (0.05) has always been here — it
  // stops a backgrounded tab from teleporting the player on return. The lower
  // clamp is task 077: the first rAF timestamp PREDATES the world build, so
  // frame 1's (now-last) is ~-(build time) — measured at -3.7 s headless. That
  // fed `camPos.lerp(camTarget, 1-Math.exp(-8*dt))` an alpha of -7e12 and hurled
  // the chase camera to a garbage coordinate it then crawled back from for
  // seconds: an intermittent underground/rolled view for the first thing a new
  // player ever sees. camCtl.snap hid it whenever it landed on frame 1 exactly
  // (camPos==camTarget makes any alpha a no-op), which is why it read as a rare
  // flake rather than a bug. It also started game.tNow seconds in the past.
  updateQuality(now);
  const dt=clamp((now-last)/1000||0.016,0,0.05);last=now;game.tNow+=dt;
  const t=game.tNow;

  // ---- input → camera-relative movement ----
  const Fx=Math.sin(cam.yaw),Fz=Math.cos(cam.yaw);
  const Rx=-Math.cos(cam.yaw),Rz=Math.sin(cam.yaw);
  let inF=(keys.has('w')||keys.has('arrowup')?1:0)-(keys.has('s')||keys.has('arrowdown')?1:0);
  let inR=(keys.has('d')||keys.has('arrowright')?1:0)-(keys.has('a')||keys.has('arrowleft')?1:0);
  inF-=joy.z;inR+=joy.x;
  let mvx=Fx*inF+Rx*inR,mvz=Fz*inF+Rz*inR;
  let mag=Math.hypot(mvx,mvz);
  if(mag>1){mvx/=mag;mvz/=mag;mag=1}
  const runF=keys.has('shift')||joy.len>0.92;
  const kAt=cellKind();
  skate.on=!!(kAt&&kAt(player.x,player.z)==='ice');
  state.onIce=skate.on;
  const rideSpd=state.rideSpeed||0;   // >0 only while mounted on a Divvy — the bike owns its absolute m/s, decoupled from the 4.2/9.5 walk-run base so riding always out-paces walking (task 066)
  const spd=(rideSpd>0?rideSpd:(jsk.on?(runF?12:8):(runF?9.5:4.2)*(state.speedMult||1)))*(game.running?1:0);
  let leanT=0;
  if(skate.on){
    const cur=Math.hypot(player.vx,player.vz);
    const tgt=mag*(runF?10.5:7.2)*(game.running?1:0);
    if(mag>0.15&&tgt>0.01){
      const inHd=Math.atan2(mvx,mvz);
      // carve: heading turns toward the stick much faster than speed changes
      const hd=cur>0.5?lerpAngle(Math.atan2(player.vx,player.vz),inHd,1-Math.exp(-2.6*dt)):inHd;
      const ns=lerp(cur,tgt,1-Math.exp(-(tgt>cur?1.7:0.6)*dt));
      player.vx=Math.sin(hd)*ns;player.vz=Math.cos(hd)*ns;
      let dh=inHd-hd;dh=((dh+Math.PI*3)%(Math.PI*2))-Math.PI;
      leanT=clamp(-dh*Math.min(cur/7,1)*0.7,-0.42,0.42);   // bank into the carve
    }else{
      const k=Math.exp(-0.4*dt);player.vx*=k;player.vz*=k;  // long glide-out, no input
    }
  }else{
    player.vx=lerp(player.vx,mvx*spd,1-Math.exp(-10*dt));
    player.vz=lerp(player.vz,mvz*spd,1-Math.exp(-10*dt));
  }
  skate.lean=lerp(skate.lean,leanT,1-Math.exp(-6*dt));

  // ---- slide collision against the world (water-aware) ----
  const wtx=player.x+mvx*0.7,wtz=player.z+mvz*0.7;   // probe by INPUT dir (velocity dies when blocked)
  // 128 (issue 040): you never WADE off a DECK. Leaning on the edge of a pier or
  // finger dock used to bank wadeT for 0.35 s and then walk you off a 2.4 m drop
  // into the harbor — a surprise fall with a railing rendered right there. On a
  // walkRect the edge simply stops you; SPACE off the end still works, which is
  // the deliberate, survivable way in (and the way to the jetski). Shores, sand
  // and lawns are untouched — they carry no walk rect, so wading in still works.
  const onDeck=!!onRect(player.x,player.z);
  if(!jsk.on&&mag>0.3&&!onDeck&&!walkable(wtx,wtz)&&isWater(wtx,wtz))jsk.wadeT+=dt;else jsk.wadeT=Math.max(0,jsk.wadeT-dt*2);
  const nx=player.x+player.vx*dt;
  if(canMove(nx,player.z))player.x=nx;else player.vx=0;
  const nz=player.z+player.vz*dt;
  if(canMove(player.x,nz))player.z=nz;else player.vz=0;
  for(const c of colliders){
    if(player.y>c.h)continue;   // airborne over a low obstacle (fences are jumpable)
    const dx=player.x-c.x,dz=player.z-c.z,R=c.r+0.34,d2=dx*dx+dz*dz;
    if(d2<R*R&&d2>1e-6){const d=Math.sqrt(d2),k=Math.min(R-d,0.3),px=player.x+dx/d*k,pz=player.z+dz/d*k;
      // 097 ring-wedge guard, two clauses (both live-verified by tmp-097-wedgebot):
      // (a) WALK-GATED: never shove the player onto non-walkable ground. A ring
      //     overlapping a walk seam used to pin the player there — the crawl
      //     steps 0.28 toward open ground, the ring pushed it straight back, a
      //     live freeze the synthetic trapbot never sees (24 confirmed spots).
      // (b) STEP-CLAMPED (0.3 > the 0.21 max per-frame penetration at top
      //     speed, so single-collider resolution feels identical): adjacent
      //     posts with interlocking rings (barricade lines) used to teleport-
      //     yank the player alternately to each ring edge — a ping-pong pin on
      //     WALKABLE ground that held input could never beat. Clamped, the
      //     opposing pushes cancel and the slide walks free.
      if(walkable(px,pz)||isWater(px,pz)){player.x=px;player.z=pz}}
  }
  // ---- anti-trap escape (issue 025) — HARD cells only (cellWalk() non-null is
  // the SAME gate as the issue-017 water guard, so lakefront jetski/wade stays
  // untouched): if our spot is unwalkable (a collider shoved us into a gap, or a
  // future placement bug) OR we're fully enclosed (all 8 probe dirs blocked),
  // crawl toward the nearest open ground so the game can never freeze the player.
  if(cellWalk()&&!jsk.on&&game.running){
    let trapped=!walkable(player.x,player.z);
    if(!trapped){trapped=true;for(let d=0;d<8;d++)if(walkable(player.x+ESC_DIRS[d][0]*0.6,player.z+ESC_DIRS[d][1]*0.6)){trapped=false;break;}}
    if(trapped){
      let bestScore=1e9,bestDist=0,ex=0,ez=0;
      for(let d=0;d<8;d++){const ux=ESC_DIRS[d][0],uz=ESC_DIRS[d][1];
        for(let r=0;r<5;r++){const rr=ESC_RINGS[r];
          if(walkable(player.x+ux*rr,player.z+uz*rr)){const sc=rr-(ux*mvx+uz*mvz)*0.2;if(sc<bestScore){bestScore=sc;bestDist=rr;ex=ux;ez=uz;}break;}}}
      if(bestScore<1e9){const step=Math.min(bestDist,0.28);player.x+=ex*step;player.z+=ez*step;player.vx=0;player.vz=0;}   // decisive crawl onto open ground
    }
  }
  const CLW=cellClamp()||CH.WORLD_CLAMP;
  player.x=clamp(player.x,CLW.xMin,CLW.xMax);player.z=clamp(player.z,CLW.zMin,CLW.zMax);
  // ---- vertical: jump / fall / grounded / afloat ----
  const surf=surfaceY(player.x,player.z);
  jump.buf=Math.max(0,jump.buf-dt);
  const overWater=!walkable(player.x,player.z)&&isWater(player.x,player.z);
  jsk.cd=Math.max(0,jsk.cd-dt);
  if(!jsk.on&&overWater&&game.running&&jsk.cd<=0){   // crossed into open water — jetski!
    jsk.on=true;jsk.grp.visible=true;jsk.wadeT=0;state.onWater=true;jsk.cd=0.6;
    if(player.y<=WATER_Y+0.7){jphys.air=false;jphys.vy=0;player.y=WATER_Y+0.42;}
    splash(1);
  }
  if(jsk.on){
    jsk.bobT+=dt;
    if(walkable(player.x,player.z)&&jsk.cd<=0){      // reached a low shore — hop out
      jsk.on=false;jsk.grp.visible=false;state.onWater=false;jsk.cd=0.6;
      jphys.air=true;jphys.vy=2.2;splash(0.4);
    }else if(jphys.air){                      // mid-hop over water
      jphys.vy-=GRAV*dt;player.y+=jphys.vy*dt;
      if(player.y<=WATER_Y+0.42&&jphys.vy<=0){jphys.air=false;jphys.vy=0;player.y=WATER_Y+0.42;splash(0.5);}
    }else{
      player.y=lerp(player.y,WATER_Y+0.42+Math.sin(jsk.bobT*2.2)*0.05,1-Math.exp(-9*dt));
      if(jump.buf>0){jump.buf=0;jphys.air=true;jphys.vy=5;jphys.squash=-0.4;}
    }
    jsk.lean=lerp(jsk.lean,clamp(-inR*0.28,-0.3,0.3),1-Math.exp(-6*dt));
    jsk.grp.position.set(player.x,player.y-0.36,player.z);
    jsk.grp.rotation.set(0,mayor.rotation.y,jsk.lean);
    const wsp=Math.hypot(player.vx,player.vz);   // sp isn't declared yet up here
    if(wsp>2.5&&sparkT<=0){                      // wake spray
      DUST.spawn(player.x-Math.sin(mayor.rotation.y)*0.95,WATER_Y+0.45,player.z-Math.cos(mayor.rotation.y)*0.95,
        rand(-0.8,0.8),rand(1.2,2.4),rand(-0.8,0.8),0.8,0.95,1,0.4,1.5,3.5,2);
      sparkT=0.045;
    }
  }
  else if(jphys.air){
    jphys.coyote=Math.max(0,jphys.coyote-dt);
    jphys.vy-=GRAV*dt;player.y+=jphys.vy*dt;
    if(player.y<=surf&&jphys.vy<=0){                       // touch down
      const impact=-jphys.vy;
      player.y=surf;jphys.air=false;jphys.vy=0;
      jphys.squash=clamp(impact/9,0.25,1);
      if(impact>3){
        // 109 (design audit B5): the ground answers a landing. Surface click +
        // a soft low THUD scaled by fall height, a dust ring ~2x the footfall
        // puff, and a brief camera pitch settle (~0.02 rad, skipped when calm —
        // the firework-sway rule, task 085).
        const fall=clamp(impact/9,0,1);
        sStep(stepSurface(player.x,player.z));
        sLand(fall);
        if(!game.calm)jphys.landPitch=0.014+0.006*fall;
        for(let k=0;k<8;k++){const a=k/8*Math.PI*2;
          DUST.spawn(player.x+Math.cos(a)*0.3,surf+0.08,player.z+Math.sin(a)*0.3,
            Math.cos(a)*rand(1.2,2),rand(0.4,0.9),Math.sin(a)*rand(1.2,2),1,0.95,0.82,0.35,1.4,3,3);}
      }
    }
  }else{
    jphys.coyote=0.1;
    if(player.y-surf>0.5){jphys.air=true;jphys.vy=0}       // stepped off an edge
    else player.y=lerp(player.y,surf,1-Math.exp(-12*dt));
  }
  if(!jsk.on&&jump.buf>0&&jphys.coyote>0&&game.running&&(!jphys.air||jphys.vy<=0)){
    jump.buf=0;jphys.coyote=0;jphys.air=true;
    if(skate.on){   // hop-SPIN flourish: lower hop, full 360 over the airtime
      jphys.vy=5.8;jphys.squash=-0.7;
      skate.spinD=2*5.8/GRAV;skate.spinT=skate.spinD;
      skate.spinBase=mayor.rotation.y;
      skate.spinDir=skate.lean>0.02?1:skate.lean<-0.02?-1:1;
      state.iceHops=(state.iceHops||0)+1;
    }else{jphys.vy=JUMP_V;jphys.squash=-0.55;}
  }
  jphys.squash*=Math.exp(-9*dt);
  mayor.position.set(player.x,player.y,player.z);
  const sq=game.calm?jphys.squash*0.4:jphys.squash;   // reduced-motion tones the jump squash/stretch (task 085)
  mayor.scale.set(MSCL.x*(1+0.1*sq),MSCL.y*(1-0.18*sq),MSCL.z*(1+0.1*sq));

  const sp=Math.hypot(player.vx,player.vz);
  if(sp>0.4)mayor.rotation.y=lerpAngle(mayor.rotation.y,Math.atan2(player.vx,player.vz),1-Math.exp(-10*dt));
  if(skate.spinT>0){   // hop-spin owns the facing until the twirl completes
    skate.spinT=Math.max(0,skate.spinT-dt);
    mayor.rotation.y=skate.spinBase+skate.spinDir*(1-skate.spinT/skate.spinD)*Math.PI*2;
  }
  mayor.rotation.z=skate.lean;   // carve bank (0 off-ice — leanT decays)

  // ---- walk animation (limb swing damped mid-air / afloat / gliding) ----
  updateCharacter(jsk.on?sp*0.15:skate.on?sp*0.22:(jphys.air?sp*0.25:sp),dt,t);

  // footsteps + run sparkles
  stepT-=dt;
  if(!jsk.on&&!skate.on&&sp>1&&stepT<=0){
    sStep(stepSurface(player.x,player.z));stepT=runF?0.26:0.42;
    DUST.spawn(player.x+rand(-0.12,0.12),player.y+0.05,player.z+rand(-0.12,0.12),   // footfall puff
      rand(-0.3,0.3),rand(0.5,1),rand(-0.3,0.3),0.98,0.93,0.8,0.28,0.95,2.2,2.5);
  }
  sparkT-=dt;
  if(!jsk.on&&!skate.on&&runF&&sp>5&&sparkT<=0){
    const c=hexRGB(PASTELS[rng()*PASTELS.length|0]);
    DUST.spawn(player.x+rand(-0.25,0.25),player.y+0.15,player.z+rand(-0.25,0.25),
      rand(-0.4,0.4),rand(0.6,1.4),rand(-0.4,0.4),c[0],c[1],c[2],0.5,0.55,-1,2);
    sparkT=0.05;
  }
  // 109: soft brush rustle when walking through grass tufts / flower beds
  updateRustle(dt,player.x,player.z,sp,!jsk.on&&!skate.on&&!jphys.air&&game.running);

  // ---- camera ---- (orbit moved to Z/C so E is free for framework interact)
  updateCam(dt);   // touch look-inertia coast (no-op on desktop / while dragging)
  if(keys.has('z')){cam.yaw+=1.9*dt;cam.freeT=0.8}
  if(keys.has('c')){cam.yaw-=1.9*dt;cam.freeT=0.8}
  cam.freeT=Math.max(0,cam.freeT-dt);
  if(mag>0.25&&cam.freeT<=0&&sp>0.6){
    const hdg=Math.atan2(player.vx,player.vz);
    const dy=Math.abs((((hdg-cam.yaw)%(Math.PI*2))+Math.PI*3)%(Math.PI*2)-Math.PI);
    const rate=dy<1.75?2.2:0.9;
    cam.yaw=lerpAngle(cam.yaw,hdg,1-Math.exp(-rate*dt));
  }
  let showTgt=(rockets.length>0||boomLights.length>0||scheduled.length>0)?1:0;
  if(showTgt){if(mag>0.2)showTgt*=0.6;if(cam.freeT>0)showTgt*=0.5}
  assistAmt=lerp(assistAmt,showTgt,1-Math.exp(-3*dt));
  let effP=lerp(cam.pitch,-0.3,assistAmt),effD=cam.dist+assistAmt*1.6;
  effP+=jphys.landPitch;jphys.landPitch*=Math.exp(-20*dt);   // 109: landing camera settle (~50 ms; 0 at rest, so no baseline shift)
  restAmt=lerp(restAmt,isSitting()?1:0,1-Math.exp(-(isSitting()?0.55:3)*dt));
  if(restAmt>0.001){effP-=0.15*restAmt;effD+=2.6*restAmt}   // sit down and the view opens up
  if(!game.running){effP=0.30;effD=17}   // title-screen establishing shot behind the
  // translucent card (task 035) — ?play=1 runs runStart before the first frame,
  // so tooling/baseline framings never see this
  if(introT>0){                                   // opening swoop: high over the lake, easing in
    introT=Math.max(0,introT-dt/3.2);
    const k=introT*introT*(3-2*introT);
    effP=lerp(effP,0.55,k);effD=lerp(effD,26,k);cam.yaw+=dt*0.22*k;
  }
  effD*=chaseDistK(effD);   // 096: portrait pulls the chase cam back (exactly 1 on desktop/landscape; tight interior framings exempt via the <=5 ramp)
  const pvx=player.x,pvy=player.y+1.6,pvz=player.z;
  const upT=Math.max(0,-effP),downP=Math.max(0,effP);
  const horiz=Math.cos(downP)*effD;
  camTarget.set(
    pvx-Math.sin(cam.yaw)*horiz,
    Math.max(player.y+0.55,Math.max(-1.5,pvy+Math.sin(downP)*effD+upT*1.2)),
    pvz-Math.cos(cam.yaw)*horiz);
  // 120 (issue 035): the sunken Fullerton crossing — at the DEFAULT pitch (0.34,
  // dist 8.2) the chase cam rides ABOVE the bridge deck while the player walks
  // the tunnel, so the Drive hides the walker: the owner's "you're obscured by
  // it", back from a new angle. While the player is down in the cut, duck the
  // camera under the soffit whenever it hangs over the trench/deck footprint
  // (camPos's lerp makes the dip/restore smooth; no rng, spawn view untouched).
  {const uh=CH.lpUnderpassH(player.x,player.z);
   if(uh!==null&&uh<-0.5){const U=CH.LP_UNDERPASS;
     if(camTarget.z>U.z0-2&&camTarget.z<U.z1+2&&camTarget.x>U.rampW.x0-2&&camTarget.x<U.rampE.x1+2)
       camTarget.y=Math.min(camTarget.y,-0.2);}}   // just below grade: the height the proven f0/f2 framings use — under the soffit AND under the grade-level lawn/berm edges that fill the frame at +0.2
  if(camCtl.snap){camPos.copy(camTarget);camCtl.snap=false;}
  camPos.lerp(camTarget,1-Math.exp(-8*dt));
  // 126 (issue 039): a look-through session (scope / binocular / glasshouse
  // doors) TAKES the camera — while it is held, main.js writes neither the
  // transform nor the fov. camPos keeps tracking camTarget above, so the
  // release hands back an already-converged chase view (no swoosh, no lurch).
  // Skipping the fov line is the whole point: two easers pulling the same
  // number at different rates never converge, they settle at a dt-dependent
  // midpoint and wobble with every frame-time hitch.
  const camHeld=cameraOwner()!==null;
  if(!camHeld){
  const shA=game.calm?0:fw.shake*0.5;   // reduced-motion disables the firework camera sway (task 085)
  const shx=(Math.random()-0.5)*shA,shy=(Math.random()-0.5)*shA,shz=(Math.random()-0.5)*shA;
  camera.position.set(camPos.x+shx,camPos.y+shy,camPos.z+shz);
  camera.lookAt(pvx,pvy+0.1+Math.tan(upT)*horiz*1.35,pvz);
  const fovT=baseFov()+(rideSpd>0?clamp((sp-7)*0.7,0,6):(runF&&sp>6?4:0))+(jphys.air?1.2:0);   // gentle speed/air FOV kick (+ a matching bike tier: eases from ~+2.5 cruising to +6 sprinting); base is aspect-aware (096, exactly 50 on desktop)
  if(Math.abs(camera.fov-fovT)>0.02){camera.fov=lerp(camera.fov,fovT,1-Math.exp(-5*dt));camera.updateProjectionMatrix()}
  }
  skyGroup.position.set(camera.position.x,0,camera.position.z);
  if(skyGroup.userData.skylineGate)skyGroup.userData.skylineGate(player.z);   // 112: fade/hide the downtown billboard once the player crosses into Lincoln Park
  fw.shake=Math.max(0,fw.shake-dt*1.6);
  fw.ambPulse*=Math.exp(-3*dt);amb.intensity=0.9+fw.ambPulse;

  // ---- world life ----
  if(water.material.userData.sh)water.material.userData.sh.uniforms.uTime.value=t;
  if(waterN&&waterN.material.userData.sh)waterN.material.userData.sh.uniforms.uTime.value=t;   // the Montrose plane swells too (issue 026: it shipped frozen)
  if(waterS&&waterS.material.userData.sh)waterS.material.userData.sh.uniforms.uTime.value=t;   // 112: the Lincoln Park south plane swells too
  for(const b of bobbers){
    b.position.y=b.userData.by+Math.sin(t*1.1+b.userData.ph)*0.09;
    b.rotation.z=Math.sin(t*0.9+b.userData.ph)*0.05;
  }
  drifter.position.z-=dt*1.1;if(drifter.position.z<-110)drifter.position.z=70;
  for(const c of clouds){c.position.x+=dt*0.7;if(c.position.x>210)c.position.x=-210}
  skyGroup.userData.stars.material.opacity=0.72+0.16*Math.sin(t*1.3);
  if(dogTail)dogTail.rotation.z=Math.sin(t*7)*0.5;
  {
    const pa=fireflies.pts.geometry.attributes.position,ca=fireflies.pts.geometry.attributes.aColor;
    for(let i=0;i<fireflies.n;i++){
      const[bx,by,bz]=fireflies.base[i],ph=fireflies.ph[i];
      pa.setXYZ(i,bx+Math.sin(t*0.5+ph)*0.8,by+Math.sin(t*0.8+ph*1.3)*0.5,bz+Math.cos(t*0.4+ph)*0.8);
      const bl=0.3+0.7*(0.5+0.5*Math.sin(t*2.1+ph*2));
      ca.setXYZ(i,1*bl,0.85*bl,0.45*bl);
    }
    pa.needsUpdate=true;ca.needsUpdate=true;
  }
  {
    const sa=foam.pts.geometry.attributes.aSize;
    for(let i=0;i<foam.ph.length;i++)sa.setX(i,1.1*(0.55+0.45*Math.sin(t*2.3+foam.ph[i])));
    sa.needsUpdate=true;
  }

  // ---- fireworks ----
  updateFireworks(dt);

  // ---- ambience ----
  updateAmbience(dt,t,player);

  // ---- zones ----
  zoneT-=dt;
  if(zoneT<=0&&game.running){
    zoneT=0.5;
    for(const zn of ZONES){
      const dx=player.x-zn.x,dz=player.z-zn.z;
      if(dx*dx+dz*dz<zn.r*zn.r){
        if(!(zoneCool[zn.n]>game.tNow)){zoneCool[zn.n]=game.tNow+90;showBanner(zn.n);sChime()}
        break;
      }
    }
  }

  // ---- framework per-frame (interactions, NPCs, tracking, pack updates) ----
  runUpdates(dt,t,player);
  updateChibiShadows();   // after runUpdates: rigs have moved; one InstancedMesh re-stamp
  updateFogCull(dt);      // hide fully-fogged meshes (pixel-neutral draw-call cut)
  updateOnboarding(dt);   // touch coach marks — after runUpdates so state.distanceWalked/interactionsUsed are current
  updateFirstPress(dt);   // task 108: teach the first E/tap press (desktop+touch) — after updateOnboarding so it defers to the walk/look marks
  updateHud(dt);          // progressive + restful HUD (hud.js)
  updateNaming(dt);       // task 087: name-your-mayor card, once, after the coach marks
  updateAvatarSelect(dt); // task 089: first-play avatar picker (before naming) + its turntable

  if(DBG.get('dbg')==='1'&&performance.now()>dbgHud.holdT){const h=$('hint');h.style.display='block';h.classList.remove('hide');
    const s=`x=${player.x.toFixed(1)} z=${player.z.toFixed(1)} y=${player.y.toFixed(2)} mag=${mag.toFixed(2)} mvx=${mvx.toFixed(2)} wadeT=${jsk.wadeT.toFixed(2)} on=${jsk.on?1:0} walk=${walkable(player.x,player.z)?1:0} iw07=${isWater(player.x+mvx*0.7,player.z+mvz*0.7)?1:0} walk07=${walkable(player.x+mvx*0.7,player.z+mvz*0.7)?1:0}`;
    if(s!==dbgHud.last){h.textContent=s;dbgHud.last=s;}}  // skip identical writes — a text selection survives while standing still

  mmDraw(dt,player);
  updateLook(dt,player.x,player.z,Math.sin(cam.yaw),Math.cos(cam.yaw),activeCell());
  renderer.render(scene,camera);
  perfS.n++;if(perfS.n>=60){if(perfS.mark)perfS.fps=perfS.n*1000/(now-perfS.mark);perfS.mark=now;perfS.n=0}
}

// ------------------------------ start ----------------------------------
function runStart(){
  game.running=true;
  if(DBG.get('play')!=='1'){introT=1;camPos.set(player.x+20,22,player.z+16)}   // swoop in from over the lake
  else camCtl.snap=true;   // debug/shot starts must not depend on startup duration (settle lerp vs fixed waitMs)
  $('title').classList.add('hide');
  $('pill').style.display='flex';setType(0);
  $('mini').style.display='block';
  initHud();
  if(!QUIET&&!document.body.classList.contains('touch')){   // touch learns from the ghost thumbs + the first-press pill; a text bar on top of them was noise
    const h=$('hint');h.style.display='block';
    // touch: walk + look are NOT listed — the coach marks teach those by doing
    // (task 077), and the full seven-item line was too long to fit a phone at
    // all. What is left is the stuff no ghost thumb can mime.
    h.textContent='WASD walk · drag to look · E say hi · F fireworks · ? for the rest';
    setTimeout(()=>h.classList.add('hide'),9000);
  }
  $('btnHelp').style.display='flex';   // the hint auto-hides; the "?" button is the permanent way back
  $('btnKofi').style.display='flex';   // ♥ Ko-fi support button, beside "?"
  $('btnSettings').style.display='flex';   // ⚙ settings card (task 085), beside "?" / ♥
  initOnboarding();    // touch only: ghost thumbs teach walk / look / interact (task 077)
  initFirstPress();    // task 108: arm the "teach the first press" pill nudge (desktop + touch)
  initNaming();        // task 087: arm the name-your-mayor card (shows after the coach marks)
}

// ---- "?" controls card: always-discoverable version of the hint bar ----
{
  const card=$('ctl'),body=$('ctlBody'),btn=$('btnHelp');
  const row=(k,v)=>`<div class="ctlrow"><b>${k}</b><span>${v}</span></div>`;
  // the touch card opens with the same three ghost thumbs the coach marks use —
  // a player who dismissed the lesson too fast gets it back, in one glance,
  // in the language they already saw (task 077)
  const ghosts='<div class="ctltouch">'
    +'<div class="ctlg"><div class="ctlgi ctlgw"><div class="cring"></div><div class="cthumb"></div></div><b>walk</b></div>'
    +'<div class="ctlg"><div class="ctlgi ctlgl"><div class="ctrail"></div><div class="cthumb"></div></div><b>look</b></div>'
    +'<div class="ctlg"><div class="ctlgi ctlga"><div class="cripple"></div><div class="cthumb"></div></div><b>interact</b></div>'
    +'</div>';
  function fill(){
    body.innerHTML=(document.body.classList.contains('touch')
      ? ghosts+row('left stick','walk')+row('drag','look around')+row('⬆️','jump')+row('✋','interact')
        +row('📖','journal')+row('🗺️','the city map — tap the minimap')+row('🧺','the tote')+row('✨','pick firework')+row('🎆','launch firework')
        +row('🔔','Dibsy bell / radio (riding)')
      : row('W A S D','walk')+row('SHIFT','run')+row('SPACE','jump')+row('E','interact')
        +row('J','journal')+row('M','the city map')+row('B','the tote — your stuff')+row('1–4','pick firework')+row('F','launch firework')
        +row('R','Dibsy bell / radio station')+row('Z / C · wheel','orbit · zoom'))
      +'<div class="ctlnote">🌊 <b>jetski</b> — wade in past your knees and jump on; ride up to any low step to hop off.'
      +'<br>🚲 <b>Dibsy</b> — interact at a dock to borrow a bike; drop it back at any dock.'
      +'<br>⛸ <b>skating</b> — step onto the McCormick rink downtown; '
      +(document.body.classList.contains('touch')?'⬆️':'SPACE')+' hop-spins.</div>';
  }
  const close=()=>card.classList.remove('show');
  const open=()=>{const s=$('settings');if(s)s.classList.remove('show');const m=$('citymap');if(m)m.classList.remove('show');fill();card.classList.add('show');};   // one card at a time (task 085)
  btn.addEventListener('click',()=>{if(card.classList.contains('show'))close();else open();});
  $('ctlClose').addEventListener('click',close);
  card.addEventListener('click',e=>{if(e.target===card)close()});
  addEventListener('keydown',e=>{
    if(e.key==='Escape')close();
    else if(e.key==='?'){if(card.classList.contains('show'))close();else open();}
  });
}
$('start').addEventListener('click',()=>{initAudio();runStart();
  // GoatCounter "pressed let's walk" event — AFTER the gesture-critical
  // initAudio; never throws. The ?play=1 tooling path below deliberately
  // does not count (keeps headless shots out of the metric).
  try{if(window.goatcounter&&window.goatcounter.count)goatcounter.count({path:'lets-walk',title:"pressed let's walk",event:true});}catch(e){}
});
addEventListener('resize',()=>{
  camera.aspect=innerWidth/innerHeight;camera.updateProjectionMatrix();
  renderer.setSize(innerWidth,innerHeight);
});

// ---- apply debug params ----
cam.yaw=CH.SPAWN.yaw??0;   // spawn facing comes from the data (task 023: east, facing the water); ?yaw= still overrides below
if(dbgNum('yaw')!==null)cam.yaw=dbgNum('yaw');
if(dbgNum('pitch')!==null)cam.pitch=dbgNum('pitch');
if(dbgNum('dist')!==null)cam.dist=dbgNum('dist');
if(DBG.get('play')==='1'){try{initAudio()}catch(e){}runStart();}

// ---- ?audiodbg=1 — live AudioContext-state HUD (owner reads it on the phone) ----
// off the hot frame loop (a 250 ms timer): none/suspended/running + resume count.
if(DBG.get('audiodbg')==='1'){
  const el=$('audiodbg');el.style.display='block';
  const paint=()=>{const a=audioDbg();el.textContent='audio: '+a.state+' · resumes '+a.resumes;};
  paint();setInterval(paint,250);
}

// ---- ?dbg=1 — coordinate HUD is click-to-copy (owner sends coords as feedback):
// click puts "x=.. z=.." on the clipboard and flashes 'copied'; the text is also
// selectable (#hint.dbg) since the frame loop skips identical writes. Clipboard
// needs a secure context (https/localhost) — on failure we select the text instead.
const dbgHud={last:'',holdT:0};
if(DBG.get('dbg')==='1'){
  const h=$('hint');h.classList.add('dbg');
  h.addEventListener('click',()=>{
    const s=`x=${player.x.toFixed(1)} z=${player.z.toFixed(1)}`;
    const flash=()=>{h.textContent='copied  '+s;dbgHud.last='';dbgHud.holdT=performance.now()+900;};
    const select=()=>{const sel=getSelection(),r=document.createRange();sel.removeAllRanges();r.selectNodeContents(h);sel.addRange(r);};
    if(navigator.clipboard&&navigator.clipboard.writeText)navigator.clipboard.writeText(s).then(flash,select);
    else select();
  });
}

requestAnimationFrame(frame);
