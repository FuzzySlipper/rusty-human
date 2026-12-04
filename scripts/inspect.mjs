import { chromium } from '@playwright/test';
const browser = await chromium.launch({ executablePath: '/home/agent/.local/bin/chromium', headless: true, args: ['--enable-unsafe-swiftshader','--use-gl=angle','--use-angle=swiftshader','--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
page.on('pageerror', (e) => console.log('ERR', e.message));
await page.goto('http://127.0.0.1:5180/?noshadow=1', { waitUntil: 'networkidle' });
await page.waitForTimeout(2000);
const info = await page.evaluate(() => {
  const app = window.__parahuman;
  const out = [];
  app.human.root.traverse((o) => {
    if (o.isMesh) {
      o.geometry.computeBoundingBox();
      const b = o.geometry.boundingBox;
      const pos = o.geometry.getAttribute('position');
      let minSum = 1e9, maxSum = -1e9, zero = 0;
      const sw = o.geometry.getAttribute('skinWeight');
      if (sw) for (let i=0;i<sw.count;i++){ const s=sw.getX(i)+sw.getY(i)+sw.getZ(i)+sw.getW(i); minSum=Math.min(minSum,s); maxSum=Math.max(maxSum,s); if(s<0.9) zero++; }
      out.push({ name:o.name, part:o.userData.part ?? '', verts:pos.count, min:b.min.toArray().map(v=>+v.toFixed(3)), max:b.max.toArray().map(v=>+v.toFixed(3)), minSum, maxSum, zero });
    }
  });
  return out;
});
console.log(JSON.stringify(info, null, 2));
await browser.close();
