import { chromium } from '@playwright/test';
const browser = await chromium.launch({ executablePath: '/home/agent/.local/bin/chromium', headless: true, args: ['--enable-unsafe-swiftshader','--use-gl=angle','--use-angle=swiftshader','--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
await page.goto('http://127.0.0.1:5180/?bare=1', { waitUntil: 'networkidle' });
await page.waitForTimeout(1500);
const out = await page.evaluate(() => {
  const human = window.__parahuman.human;
  const head = human.meshes['body.head'];
  const pos = head.geometry.getAttribute('position');
  const headRows = {};
  for (const target of [1.70, 1.68, 1.66, 1.64, 1.62, 1.60, 1.58, 1.56, 1.54]) {
    let bestZ = -Infinity, best = null;
    for (let i=0;i<pos.count;i++) {
      const x=pos.getX(i), y=pos.getY(i), z=pos.getZ(i);
      if (Math.abs(x) < 0.004 && Math.abs(y-target) < 0.004 && z > -0.02) {
        if (z > bestZ) { bestZ=z; best=[x,y,z]; }
      }
    }
    headRows[target] = best ? best.map((v) => +v.toFixed(4)) : null;
  }
  const face = human.face.group;
  const faceOut = [];
  face.traverse((o) => {
    if (o.isMesh && o.geometry) {
      o.geometry.computeBoundingBox();
      const b=o.geometry.boundingBox;
      faceOut.push({ name:o.name, pos:o.position.toArray().map(v=>+v.toFixed(3)), min:b.min.toArray().map(v=>+v.toFixed(3)), max:b.max.toArray().map(v=>+v.toFixed(3)) });
    }
  });
  const hair = human.root.getObjectByName('hair');
  const hairOut = [];
  hair?.traverse((o) => { if (o.isMesh) { o.geometry.computeBoundingBox(); const b=o.geometry.boundingBox; hairOut.push({name:o.name, min:b.min.toArray().map(v=>+v.toFixed(3)), max:b.max.toArray().map(v=>+v.toFixed(3))}); } });
  return { headRows, faceOut: faceOut.filter((x)=>['nose','upper-lip','lower-lip','mouth-line','nostril-wing.L','eyelid.L'].includes(x.name)), hairLocks: hairOut.filter((x)=>x.name==='hair-lock').slice(0,3) };
});
console.log(JSON.stringify(out,null,2));
await browser.close();
