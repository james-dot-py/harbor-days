// pacing.mjs — how often does a walk give you something to notice?
// Usage: node tools/pacing.mjs [port]      (needs the dev server running)
// Walks the real trail centrelines at walking speed by stepping the game's own
// update loop (no rendering, so a 5-minute walk takes seconds) and reports:
//   near   share of the walk with a person, prompt or visitor within noticing range
//          (benches are scenery here; they count as something to DO, not to notice)
//   notice the longest stretch without one · do: the longest without a verb in reach
// `life:0` is the world alone; `life:1` adds packs/evening-life.js, the director.
// Rule of thumb: notice gaps under ~40 s, and never zero. Quiet is part of a relaxing game.
import puppeteer from 'puppeteer';
const port = +(process.argv[2] || process.env.PORT || 5173);
const browser = await puppeteer.launch({ headless: 'new', args: ['--mute-audio'] });
for (const life of [0, 1]) {
  const page = await browser.newPage();
  await page.setViewport({ width: 320, height: 180 });
  await page.goto(`http://localhost:${port}/?play=1&quiet=1&coach=0&life=${life}`, { waitUntil: 'load', timeout: 60000 });
  await page.waitForFunction(() => window.__hd && window.__hd.trailLanes, { timeout: 60000 });
  await new Promise(r => setTimeout(r, 1500));
  const out = await page.evaluate(async () => {
    const F = await import('/src/framework.js'), { cam } = await import('/src/input.js');
    const L = window.__hd.trailLanes(), p = window.__hd.player, pts = a => a.map(q => Array.isArray(q) ? q : [q.x, q.z]);
    const routes = { 'Diversey > Belmont > golf': pts(L.walk), 'Montrose': pts(L.mtrWalk) }, res = {};
    let t = 1000;
    for (const [name, P] of Object.entries(routes)) {
      let i = 0, T = 0, near = 0, sinceN = 0, sinceD = 0, maxN = 0, maxD = 0, visits = 0, was = null; const dt = 0.05;
      p.x = P[0][0]; p.z = P[0][1]; p.y = 0;
      while (i < P.length - 1) {
        let step = 4.2 * dt;
        while (step > 0 && i < P.length - 1) { const dx = P[i + 1][0] - p.x, dz = P[i + 1][1] - p.z, d = Math.hypot(dx, dz);
          if (d <= step) { p.x += dx; p.z += dz; i++; step -= d; } else { p.x += dx / d * step; p.z += dz / d * step; cam.yaw = Math.atan2(dx, dz); step = 0; } }
        t += dt; T += dt; F.runUpdates(dt, t, p);
        const D = (o, r) => { const x = o.x - p.x, z = o.z - p.z; return x * x + z * z < r * r; };
        const life = window.__hd.life ? window.__hd.life() : { act: null };
        if (life.act && life.act !== was) visits++; was = life.act;
        const doable = F.interactionList().some(k => k.enabled && D(k, k.r + 7));
        const see = F.interactionList().some(k => k.enabled && !k.sit && D(k, 16)) || F.npcList().some(n => D(n.group.position, 12)) || (life.act && D(life, 20));
        if (see) { near++; sinceN = 0; } else { sinceN += dt; maxN = Math.max(maxN, sinceN); }
        if (doable) sinceD = 0; else { sinceD += dt; maxD = Math.max(maxD, sinceD); }
      }
      res[name] = `${T.toFixed(0)} s walk · near ${(near * dt / T * 100).toFixed(0)}% · notice gap ${maxN.toFixed(0)} s · do gap ${maxD.toFixed(0)} s · visitors ${visits}`;
    }
    return res;
  });
  for (const k in out) console.log(`life:${life}  ${k.padEnd(28)} ${out[k]}`);
  await page.close();
}
await browser.close();
