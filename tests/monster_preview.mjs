// 怪物精灵预览：打开真实游戏页，取出 SPR 里的怪物精灵放大绘制后截图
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
await new Promise(r => srv.listen(8971, r));

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 420, height: 800 } });
page.on('pageerror', e => console.log('PAGEERROR:', e.message));
page.on('console', m => { if (m.type() === 'error') console.log('CONSOLE:', m.text()); });
await page.goto('http://127.0.0.1:8971/index.html');
await page.waitForTimeout(1500);

const dataUrl = await page.evaluate(() => {
  const list = [...window.__SPR.monsters.normal, window.__SPR.monsters.boss];
  const scale = 4; // 放大 4 倍看细节
  const pad = 12;
  const w = list.reduce((a, s) => a + s.width * scale + pad, pad);
  const h = Math.max(...list.map(s => s.height * scale)) + pad * 2;
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const g = cv.getContext('2d');
  g.fillStyle = '#0b1120';
  g.fillRect(0, 0, w, h);
  let x = pad;
  for (const s of list) {
    g.imageSmoothingEnabled = false;
    g.drawImage(s, x, pad, s.width * scale, s.height * scale);
    x += s.width * scale + pad;
  }
  return cv.toDataURL('image/png');
});
writeFileSync('/root/workspace/.tmp/monsters_preview.png', Buffer.from(dataUrl.split(',')[1], 'base64'));
console.log('preview saved');
await browser.close();
srv.close();
