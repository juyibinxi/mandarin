// 对局内怪物实拍：开始游戏 → 等怪物上屏 → 截图
import { chromium } from '/root/.npm-global/lib/node_modules/playwright/index.mjs';
import { createServer } from 'http';
import { readFileSync, existsSync, writeFileSync } from 'fs';
import { join, extname } from 'path';

const root = process.cwd();
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png' };
const srv = createServer((req, res) => {
  let p = req.url.split('?')[0];
  if (p === '/') p = '/index.html';
  const f = join(root, p);
  if (!existsSync(f)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': mime[extname(f)] || 'application/octet-stream' });
  res.end(readFileSync(f));
});
await new Promise(r => srv.listen(8972, r));

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 420, height: 800 }, deviceScaleFactor: 2 });
page.on('pageerror', e => console.log('PAGEERROR:', e.message));
await page.goto('http://127.0.0.1:8972/index.html');
await page.waitForTimeout(1200);
await page.click('#startBtn');
await page.waitForTimeout(800);
// 抽几个塔摆上，让画面完整
for (let i = 0; i < 3; i++) { await page.click('#gachaBtn').catch(() => {}); await page.waitForTimeout(300); }
// 等第一波怪物走出来
await page.waitForTimeout(6000);
await page.screenshot({ path: '/root/workspace/.tmp/scene.png' });
console.log('scene saved');
await browser.close();
srv.close();
