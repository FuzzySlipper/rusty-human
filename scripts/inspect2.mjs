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
    if (o.isSkinnedMesh) {
      const pos = o.geometry.getAttribute('position');
      const sw = o.geometry.getAttribute('skinWeight');
      let minSum = 1e9, maxSum = -1e9, zero = 0;
      let maxRadius = 0, extreme = null;
      for (let i=0;i<sw.count;i++){ const s=sw.getX(i)+sw.getY(i)+sw.getZ(i)+sw.getW(i); minSum=Math.min(minSum,s); maxSum=Math.max(maxSum,s); if(s<0.99) zero++;
        const r = Math.hypot(pos.getX(i), pos.getY(i), pos.getZ(i)); if(r>maxRadius){maxRadius=r;extreme=[pos.getX(i),pos.getY(i),pos.getZ(i)];}
      }
      out.push({ name:o.name, part:o.userData.part, verts:pos.count, minSum:+minSum.toFixed(3), maxSum:+maxSum.toFixed(3), badWeights:zero, maxRadius:+maxRadius.toFixed(3), extreme:extreme?.map(v=>+v.toFixed(3)) });
    }
  });
  return out;
});
console.log(JSON.stringify(info, null, 2));
await browser.close();
