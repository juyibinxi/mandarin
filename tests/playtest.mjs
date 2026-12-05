// tests/playtest.mjs — 弹球英雄 自动游玩测试（2026-12-05 用户要求：内置浏览器真跑3局，全过才算交付）
// 运行：1) 本目录起服务  python3 -m http.server 8791
//       2) node tests/playtest.mjs
// 每局：真实开局→抽卡上场→波次推进约90秒，校验——
//   ① 零报错 ② 有击杀（塔真的出手了）③ 抽卡全部落在P1区域 ④ 弹珠全程在自己区域 ⑤ 波次正常推进
let chromium;
try { ({ chromium } = await import('playwright')); }
catch { ({ chromium } = await import('/root/.npm-global/lib/node_modules/playwright/index.mjs')); }

const BASE = process.env.E2E_BASE || 'http://127.0.0.1:8791';
const RUNS = 3, PLAY_SECONDS = 90;
// 测试图：路径从顶贯穿P1区域（左下3×3），P2区域在右下角
const MAP = {
  v: 1, name: '游玩测试图', cols: 6, rows: 6,
  path: [[2, 0], [2, 3], [2, 5]],
  playerAreas: [
    [[1, 3], [2, 3], [3, 3], [1, 4], [2, 4], [3, 4], [1, 5], [2, 5], [3, 5]],
    [[4, 4], [5, 4], [4, 5], [5, 5]],
  ],
};

let totalFails = 0;
const browser = await chromium.launch();

for (let run = 1; run <= RUNS; run++) {
  const results = [];
  let fails = 0;
  const ok = (cond, name, extra = '') => {
    if (cond) results.push(`  ✓ ${name}`);
    else { fails++; results.push(`  ✗ ${name} ${extra}`); }
  };

  const ctx = await browser.newContext({ viewport: { width: 420, height: 800 }, hasTouch: true });
  await ctx.addInitScript(m => {
    localStorage.removeItem('bhero_save_v1');
    localStorage.setItem('bhero_custom_map', JSON.stringify(m));
  }, MAP);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', msg => { if (msg.type() === 'error') errors.push('console: ' + msg.text()); });

  await page.goto(`${BASE}/index.html?map=1&debug=1`);
  await page.waitForFunction(() => window.__G && window.__G.wave === 1, null, { timeout: 15000 });

  // 实际游玩：开局先抽一卡，之后每2秒看金币抽卡（按钮变灰就跳过，不卡死）
  await page.click('#gachaBtn');
  const t0 = Date.now();
  let sawCd = false, zoneEscape = 0, samples = 0, gameOver = false;
  while ((Date.now() - t0) / 1000 < PLAY_SECONDS && !gameOver) {
    await page.waitForTimeout(2000);
    const st = await page.evaluate(() => ({ gold: window.__G.gold, screen: window.__G.screen }));
    if (st.screen !== 'playing') { gameOver = true; break; }
    if (st.gold >= 25) await page.click('#gachaBtn', { timeout: 1500 }).catch(() => {});
    const s = await page.evaluate(() => {
      const G = window.__G;
      return {
        wave: G.wave, life: G.life, kills: G.kills, gold: G.gold,
        balls: G.balls.map(b => ({ x: b.x, y: b.y, owner: b.owner })),
        blocks: G.blocks.map(b => ({ col: b.col, row: b.row, type: b.type, cd: b.cd })),
        monsters: G.monsters.length,
        areas: G.cmap ? G.cmap.playerAreas : null,
      };
    });
    samples++;
    if (s.blocks.some(b => b.cd > 0)) sawCd = true;
    // 弹珠必须在自己区域
    for (const b of s.balls) {
      const area = s.areas[b.owner] || [];
      if (!area.some(p => p[0] === Math.floor(b.x) && p[1] === Math.floor(b.y))) zoneEscape++;
    }
  }
  const fin = await page.evaluate(() => {
    const G = window.__G;
    return {
      wave: G.wave, life: G.life, kills: G.kills, screen: G.screen,
      blocks: G.blocks.map(b => ({ col: b.col, row: b.row, type: b.type })),
      areas: G.cmap.playerAreas,
    };
  });

  ok(errors.length === 0, '零报错', errors.slice(0, 3).join(' | '));
  ok(fin.kills > 0, `塔真的出手了（击杀 ${fin.kills}）`);
  ok(sawCd, '观察到塔进入攻击冷却');
  ok(fin.wave >= 2 || gameOver, `波次正常推进（到第 ${fin.wave} 波${gameOver ? '，本局结束' : ''}）`);
  ok(zoneEscape === 0, `弹珠全程在自己区域（采样 ${samples} 次，越界 ${zoneEscape} 次）`);
  // 抽卡落位优先级：P1 没满前不许出 P1；P1 满了才去 P2；两个区域都没满不许出区域外
  const p1 = new Set(fin.areas[0].map(p => p.join(',')));
  const p2 = new Set((fin.areas[1] || []).map(p => p.join(',')));
  const inP1 = fin.blocks.filter(b => p1.has(b.col + ',' + b.row)).length;
  const inP2 = fin.blocks.filter(b => p2.has(b.col + ',' + b.row)).length;
  const outside = fin.blocks.length - inP1 - inP2;
  ok(inP1 === Math.min(p1.size, fin.blocks.length)
    && inP2 === Math.min(p2.size, Math.max(0, fin.blocks.length - p1.size))
    && (outside === 0 || inP1 === p1.size && inP2 === p2.size),
    `落位优先级正确（P1 ${inP1}/${p1.size}、P2 ${inP2}/${p2.size}、区域外 ${outside}）`);
  ok(fin.life > 0 && fin.life <= 15, `生命值正常（${fin.life}/15）`);

  console.log(`=== 第 ${run} 局 ===`);
  for (const r of results) console.log(r);
  totalFails += fails;
  await ctx.close();
}

await browser.close();
console.log(totalFails === 0 ? '\n游玩测试 3/3 全过 · PLAYTEST PASS' : `\n游玩测试失败 ${totalFails} 项 · PLAYTEST FAIL`);
process.exit(totalFails ? 1 : 0);
