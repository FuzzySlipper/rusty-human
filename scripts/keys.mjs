import { chromium } from '@playwright/test';
const browser = await chromium.launch({ executablePath: '/home/agent/.local/bin/chromium', headless: true, args: ['--enable-unsafe-swiftshader','--use-gl=angle','--use-angle=swiftshader','--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
page.on('pageerror', (e) => console.log('ERR', e.message));
await page.goto('http://127.0.0.1:5180/?bare=1', { waitUntil: 'networkidle' });
await page.waitForTimeout(1500);
console.log(await page.evaluate(() => ({ keys: Object.keys(window.__parahuman ?? {}), ray: typeof window.__parahuman?.Raycaster, three: typeof window.__parahuman?.THREE })));
await browser.close();
