// 弹球英雄 全流程 E2E（对已上线同版代码，无头）
// 覆盖：加载→菜单→开局→抽卡自动上场→波次推进→失败结算→重开→存档恢复→编辑器画图→导出→自定义关卡试玩+塔区限制
// 弹球英雄 全流程 E2E 回归（2026-12-04 沉淀：冒烟只查报错，漏过"全场无球"致命bug，本脚本补位）
// 运行：1) 本目录起服务  python3 -m http.server 8791
//       2) node tests/e2e.mjs   （需 playwright；浏览器缓存用 PLAYWRIGHT_BROWSERS_PATH 指定）
// 覆盖：加载→菜单→开局→抽卡自动上场→波次推进→失败结算→重开→存档恢复→编辑器画图→导出→自定义关卡试玩+单球HUD
let chromium;
try { ({ chromium } = await import('playwright')); }
catch { ({ chromium } = await import('/root/.npm-global/lib/node_modules/playwright/index.mjs')); }

const BASE = process.env.E2E_BASE || 'http://127.0.0.1:8791';
const results = [];
let fails = 0;
function ok(cond, name, extra = '') {
  if (cond) results.push(`  ✓ ${name}`);
  else { fails++; results.push(`  ✗ ${name} ${extra}`); }
}

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 420, height: 800 }, hasTouch: true, ignoreHTTPSErrors: true });
const page = await ctx.newPage();
const consoleErrors = [];
const pageErrors = [];
page.on('console', m => { if (m.type() === 'error') consoleErrors.push(m.text()); });
page.on('pageerror', e => pageErrors.push(String(e)));

// ---------- 1. 加载与菜单 ----------
await page.goto(`${BASE}/index.html`, { waitUntil: 'domcontentloaded', timeout: 90000 });
await page.waitForSelector('#startBtn', { state: 'visible', timeout: 60000 });
await page.waitForTimeout(1500);
ok(await page.isVisible('#menu'), '菜单浮层可见');

// ---------- 2. 开局 ----------
await page.click('#startBtn');
await page.waitForFunction(() => document.querySelector('#menu').classList.contains('hide'), null, { timeout: 8000 });
ok(true, '点开始后菜单收起');
await page.waitForFunction(() => document.querySelector('#hudWave').textContent.includes('1/'), null, { timeout: 15000 });
ok(true, `第1波开始（HUD=${await page.textContent('#hudWave')}）`);

// ---------- 3. 抽卡（空场自动上场） ----------
const gold0 = Number(await page.textContent('#hudGold'));
const fxPromise = page.waitForSelector('.gachaCard', { timeout: 8000 }).then(() => true).catch(() => false);
await page.click('#gachaBtn');
const fxSeen = await fxPromise;
const gold1 = Number(await page.textContent('#hudGold'));
ok(fxSeen, '抽卡出现上场动画');
// 2026-12-05 起塔出手更勤，抽卡瞬间可能正好有击杀/金币收入，只校验扣款下限
ok(gold1 >= gold0 - 25 && (gold1 - (gold0 - 25)) % 2 === 0, `抽卡扣款正确（${gold0}→${gold1}，含战场收入）`);

// ---------- 4. 波次推进：不操作，让怪漏到家直至失败结算 ----------
await page.waitForSelector('#result:not(.hide)', { timeout: 420000 });
const resTitle = (await page.textContent('#resTitle')).trim();
ok(/失败|胜利|基地失守|通关/.test(resTitle), `结算浮层出现（${resTitle}）`);
const saveRaw = await page.evaluate(() => localStorage.getItem('bhero_save_v1'));
ok(!!saveRaw, '结算后本地存档已写入');
let saveOk = false;
try { saveOk = typeof JSON.parse(saveRaw) === 'object'; } catch (e) {}
ok(saveOk, '存档JSON可解析');

// ---------- 5. 重开 ----------
await page.click('#restartBtn');
await page.waitForFunction(() => document.querySelector('#hudWave').textContent.includes('1/'), null, { timeout: 20000 });
ok(true, '再来一局后回到第1波');

// ---------- 6. 存档恢复（刷新回菜单显示战绩） ----------
await page.reload({ waitUntil: 'domcontentloaded', timeout: 90000 });
await page.waitForSelector('#menu:not(.hide)', { timeout: 30000 });
const menuBest = (await page.textContent('#menuBest')).trim();
ok(menuBest.length > 0, `刷新后菜单显示历史战绩（${menuBest.slice(0, 40)}…）`);

// ---------- 7. 编辑器：画路线+塔区→导出 ----------
await page.goto(`${BASE}/editor.html`, { waitUntil: 'domcontentloaded', timeout: 90000 });
await page.waitForSelector('#cv', { timeout: 30000 });
await page.waitForTimeout(800);
const eb = await page.locator('#cv').boundingBox();
const cellW = eb.width / 5, cellH = eb.height / 6;
const cx = (c) => eb.x + cellW * (c + 0.5);
const cy = (r) => eb.y + cellH * (r + 0.5);
for (const [c, r] of [[0, 0], [0, 2], [0, 5], [2, 5], [4, 5]]) {
  await page.mouse.click(cx(c), cy(r));
  await page.waitForTimeout(120);
}
await page.click('#toolTower');
for (const [c, r] of [[1, 1], [2, 1], [3, 1]]) {
  await page.mouse.click(cx(c), cy(r));
  await page.waitForTimeout(120);
}
await page.fill('#nameInput', 'E2E测试图');
await page.click('#exportBtn'); // 导出=复制+下载，同时 saveDraft 落地
await page.waitForTimeout(800);
let mapJson = null;
try { mapJson = JSON.parse(await page.evaluate(() => localStorage.getItem('bhero_map_draft'))); } catch (e) {}
ok(!!mapJson && mapJson.v === 1 && Array.isArray(mapJson.path) && mapJson.path.length === 5,
  `编辑器导出地图有效（path=${mapJson ? mapJson.path.length : 0}点 tower=${mapJson && mapJson.towerCells ? mapJson.towerCells.length : 0}格）`);

// ---------- 8. 自定义关卡试玩 + 塔区限制 ----------
if (mapJson) {
  await page.evaluate(j => localStorage.setItem('bhero_custom_map', JSON.stringify(j)), mapJson);
  await page.goto(`${BASE}/index.html?map=1`, { waitUntil: 'domcontentloaded', timeout: 90000 });
  await page.waitForTimeout(1500); // ?map=1 自动载入地图并开局
  await page.waitForFunction(() => document.querySelector('#hudWave').textContent.includes('1/'), null, { timeout: 20000 });
  ok(true, '自定义关卡进入游戏并开出第1波');
  ok((await page.textContent('#hudBalls')).trim() === '1', `单球设定生效（HUD球数=${await page.textContent('#hudBalls')}）`);
  // 开局金只够抽1次：抽卡应自动上场到塔区（fx 提示），不报错
  const fx2 = page.waitForSelector('.gachaCard', { timeout: 8000 }).then(() => true).catch(() => false);
  await page.click('#gachaBtn');
  ok(await fx2, '自定义图抽卡自动上场');
  ok(Number(await page.textContent('#hudGold')) === 0, `抽卡后金币归零（${await page.textContent('#hudGold')}）`);
  // 观察怪沿自定义路径走 8 秒，无脚本错误、血量不异常清零
  await page.waitForTimeout(8000);
  const life = Number(await page.textContent('#hudLife'));
  ok(life > 0 && life <= 15, `自定义图波次运行正常（生命=${life}）`);
}

// ---------- 汇总 ----------
console.log('=== E2E 结果 ===');
console.log(results.join('\n'));
console.log(`console.error: ${consoleErrors.length}`);
consoleErrors.slice(0, 5).forEach(e => console.log('  [console] ' + e.slice(0, 200)));
console.log(`pageerror: ${pageErrors.length}`);
pageErrors.slice(0, 5).forEach(e => console.log('  [pageerror] ' + e.slice(0, 200)));
console.log(fails === 0 && consoleErrors.length === 0 && pageErrors.length === 0 ? 'E2E PASS' : `E2E FAIL (${fails} failed)`);

await browser.close();
process.exit(fails === 0 ? 0 : 1);
