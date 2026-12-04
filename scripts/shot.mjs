import { chromium } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';

const url = process.argv[2] ?? 'http://127.0.0.1:5180/';
const out = process.argv[3] ?? 'shots/studio.png';
const width = Number(process.argv[4] ?? 1440);
const height = Number(process.argv[5] ?? 900);
const wait = Number(process.argv[6] ?? 2500);

await mkdir(dirname(out), { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM ?? '/home/agent/.local/bin/chromium',
  headless: true,
  args: [
    '--enable-unsafe-swiftshader',
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--disable-dev-shm-usage',
    '--no-sandbox',
  ],
});
const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
const logs = [];
page.on('console', (msg) => logs.push(`${msg.type()}: ${msg.text()}`));
page.on('pageerror', (err) => logs.push(`pageerror: ${err.message}`));
await page.goto(url, { waitUntil: 'networkidle' });
await page.waitForSelector('canvas', { timeout: 15000 }).catch(() => {});
await page.waitForTimeout(wait);
await page.screenshot({ path: out, fullPage: false });
console.log(`saved ${out}`);
for (const line of logs) console.log(line);
await browser.close();
