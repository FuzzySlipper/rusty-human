import { chromium } from '@playwright/test';
const browser = await chromium.launch({ executablePath: '/home/agent/.local/bin/chromium', headless: true, args: ['--enable-unsafe-swiftshader','--use-gl=angle','--use-angle=swiftshader','--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 900, height: 700 }, deviceScaleFactor: 1 });
await page.goto('http://127.0.0.1:5180/?bare=1', { waitUntil: 'networkidle' });
await page.waitForTimeout(1800);
await page.evaluate(() => {
  const app = window.__parahuman;
  app.controls.target.set(0, 1.57, 0);
  app.camera.position.set(0, 1.63, 0.72);
  app.controls.update();
  app.camera.lookAt(0, 1.57, 0);
});
await page.waitForTimeout(400);
const hits = await page.evaluate(({ points }) => {
  const app = window.__parahuman;
  const THREE = window.__parahuman.THREE;
  return points.map(([px, py]) => {
    const ndc = { x: (px / 900) * 2 - 1, y: -(py / 700) * 2 + 1 };
    const ray = new app.Raycaster();
    ray.setFromCamera(ndc, app.camera);
    const out = [];
    ray.intersectObject(app.human.root, true).forEach((hit) => {
      out.push({ name: hit.object.name, part: hit.object.userData.part, distance: +hit.distance.toFixed(4), point: hit.point.toArray().map(v=>+v.toFixed(3)) });
    });
    return { px, py, out };
  });
}, { points: [[532, 456], [420, 495], [487, 390]] });
console.log(JSON.stringify(hits, null, 2));
await browser.close();
