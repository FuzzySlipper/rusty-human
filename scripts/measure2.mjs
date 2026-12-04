import { chromium } from '@playwright/test';
const browser = await chromium.launch({ executablePath: '/home/agent/.local/bin/chromium', headless: true, args: ['--enable-unsafe-swiftshader','--use-gl=angle','--use-angle=swiftshader','--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
await page.goto('http://127.0.0.1:5180/?bare=1', { waitUntil: 'networkidle' });
await page.waitForTimeout(1200);
const out = await page.evaluate(() => {
  const h = window.__parahuman.human;
  const head = h.anatomy.head;
  return {
    headBoneY: h.anatomy.headBoneY,
    crownY: h.anatomy.crownY, chinY: h.anatomy.chinY,
    eyeY: head.eyeY, eyeZ: head.eyeZ,
    noseBaseY: head.noseBaseY, noseTipY: head.noseTipY, noseBaseZ: head.noseBaseZ, noseTipZ: head.noseTipZ,
    mouthY: head.mouthY, mouthZ: head.mouthZ,
    faceZ78: head.faceZAt(0.78), faceZ76: head.faceZAt(0.76), faceZ57: head.faceZAt(0.57),
    rings: head.rings.slice(-5).map(r=>({t:+r.t.toFixed(2), y:+r.y.toFixed(3), w:+r.halfWidth.toFixed(3), front:+r.frontDepth.toFixed(3), back:+r.backDepth.toFixed(3)})),
    mouthLocalY: head.mouthY - h.anatomy.headBoneY,
  };
});
console.log(JSON.stringify(out,null,2));
await browser.close();
