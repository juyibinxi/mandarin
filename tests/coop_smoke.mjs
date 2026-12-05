// 合作模式双端冒烟：两页真实连 MQTT，验证建房→加入→同图开局→怪物同步→影子塔
let chromium;
try { ({ chromium } = await import('playwright')); }
catch { ({ chromium } = await import('/root/.npm-global/lib/node_modules/playwright/index.mjs')); }

const BASE = 'http://127.0.0.1:8791';
const results = [];
let fails = 0;
function ok(cond, name, extra = '') {
  if (cond) results.push(`  ✓ ${name}`);
  else { fails++; results.push(`  ✗ ${name} ${extra}`); }
}

const browser = await chromium.launch();
const mk = async () => {
  const ctx = await browser.newContext({ viewport: { width: 420, height: 800 }, hasTouch: true });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', e => errs.push(String(e)));
  await page.goto(`${BASE}/index.html?debug=1`, { waitUntil: 'domcontentloaded', timeout: 90000 });
  await page.waitForSelector('#startBtn', { state: 'visible', timeout: 60000 });
  await page.waitForTimeout(800);
  return { ctx, page, errs };
};

const A = await mk(); // 房主
const B = await mk(); // 队友

// 1. 房主开合作房间，取房间码
await A.page.click('#coopCreateBtn');
await A.page.waitForTimeout(6000);
const status = await A.page.textContent('#mpStatus');
const m = status.match(/合作房间 ([A-Z0-9]{4})/);
ok(!!m, '房主开出合作房间并显示房间码', status.trim());

// 2. 队友输码加入
await B.page.fill('#mpRoom', m[1]);
await B.page.click('#mpJoinBtn');
await B.page.waitForTimeout(6000);

const aState = await A.page.evaluate(() => ({ coop: __G.mp.coop, screen: __G.screen, map: __G.cmap && __G.cmap.name, idx: __G.mp.myIdx, balls: __G.balls.length, ballsOwner: __G.balls.map(b => b.owner) }));
const bState = await B.page.evaluate(() => ({ coop: __G.mp.coop, screen: __G.screen, map: __G.cmap && __G.cmap.name, idx: __G.mp.myIdx, balls: __G.balls.length, ballsOwner: __G.balls.map(b => b.owner) }));
ok(aState.coop && aState.screen === 'playing', '房主进入合作对局', JSON.stringify(aState));
ok(bState.coop && bState.screen === 'playing', '队友进入合作对局', JSON.stringify(bState));
ok(aState.map === '合作地图' && bState.map === '合作地图', '两端加载同一张合作地图', `${aState.map}/${bState.map}`);
ok(aState.idx === 0 && bState.idx === 1, '房主P1队友P2各守一区', `${aState.idx}/${bState.idx}`);
ok(aState.balls === 1 && aState.ballsOwner[0] === 0, '房主只有自己区域的球', JSON.stringify(aState.ballsOwner));
ok(bState.balls === 1 && bState.ballsOwner[0] === 1, '队友只有自己区域的球', JSON.stringify(bState.ballsOwner));

// 3. 等第一波开打，怪物应同步到两端
await A.page.waitForTimeout(12000);
const aM = await A.page.evaluate(() => ({ wave: __G.wave, mon: __G.monsters.length, life: __G.life, ghosts: __G.blocks.filter(b => b.ghost).length }));
const bM = await B.page.evaluate(() => ({ wave: __G.wave, mon: __G.monsters.length, life: __G.life, ghosts: __G.blocks.filter(b => b.ghost).length }));
ok(aM.wave === 1 && bM.wave === 1, '两端同进第1波', `${aM.wave}/${bM.wave}`);
ok(aM.mon > 0 && bM.mon > 0, '两端都看得到怪物', `${aM.mon}/${bM.mon}`);
ok(Math.abs(aM.life - bM.life) <= 0, '共享生命一致', `${aM.life}/${bM.life}`);
ok(aM.ghosts >= 1 && bM.ghosts >= 1, '两端都能看到队友的影子塔', `${aM.ghosts}/${bM.ghosts}`);

// 4. 队友端抽卡 → 塔进自己区域并同步给房主
await B.page.evaluate(() => { __G.gold = 200; });
await B.page.click('#gachaBtn');
await B.page.waitForTimeout(1200);
const aG = await A.page.evaluate(() => __G.blocks.filter(b => b.ghost).length);
ok(aG >= 2, '队友抽的塔同步到房主视野', `房主影子塔=${aG}`);

// 5. 队友端往房主区域点摆塔：应被拒绝（待选块不消耗）
// 直接模拟：选一张待选块，点房主区域第一格
const crossTry = await B.page.evaluate(() => {
  const cv = document.querySelector('#field');
  const r = cv.getBoundingClientRect();
  const cell = r.width / __G.cmap.cols;
  const target = __G.cmap.playerAreas[0][0]; // 房主区域第一格
  __G.pending = [{ type: 'archer', rarity: 0, star: 1 }];
  __G.sel = { kind: 'pending', idx: 0 };
  cv.dispatchEvent(new PointerEvent('pointerdown', { clientX: r.left + (target[0] + 0.5) * cell, clientY: r.top + (target[1] + 0.5) * cell, bubbles: true }));
  return { pending: __G.pending.length, placed: __G.blocks.some(b => b.col === target[0] && b.row === target[1] && !b.ghost) };
});
ok(crossTry.pending === 1 && !crossTry.placed, '队友不能把塔摆进房主区域', JSON.stringify(crossTry));

ok(A.errs.length === 0 && B.errs.length === 0, '两端零页面报错', JSON.stringify([A.errs, B.errs]));

console.log('=== 合作模式冒烟结果 ===');
console.log(results.join('\n'));
console.log(`pageerror: 房主${A.errs.length} 队友${B.errs.length}`);
console.log(fails ? `FAIL（${fails} 项未过）` : 'COOP PASS');
await browser.close();
process.exit(fails ? 1 : 0);
