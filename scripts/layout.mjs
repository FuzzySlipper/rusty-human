import { chromium } from '@playwright/test';
const browser = await chromium.launch({ executablePath: '/home/agent/.local/bin/chromium', headless: true, args: ['--enable-unsafe-swiftshader','--use-gl=angle','--use-angle=swiftshader','--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
await page.goto('http://127.0.0.1:5180/', { waitUntil: 'networkidle' });
await page.waitForTimeout(1500);
console.log(await page.evaluate(() => {
  const sels = ['.left-rail', '.preset-list', '.inspector-panel', '.inspector', '.inspector-body', '.inspector-footer', '.inspector-header', '.inspector-search'];
  return Object.fromEntries(sels.map((s) => {
    const el = document.querySelector(s);
    if (!el) return [s, null];
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return [s, { top:+r.top.toFixed(0), bottom:+r.bottom.toFixed(0), height:+r.height.toFixed(0), overflow:cs.overflow, display:cs.display, flex:cs.flex }];
  }));
}));
await browser.close();
