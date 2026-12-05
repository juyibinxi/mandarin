// tests/unit.mjs — 弹球英雄逻辑层单元测试
import {
  COLS, ROWS, WAVES_TOTAL, BOSS_WAVES, MAX_STAR, GACHA_COST, PENDING_MAX, MAX_BALLS,
  RARITY_WEIGHTS, RARITY_TIERS, BLOCK_TYPES,
  createRng, isBossWave, waveMonsterHp, waveMonsterCount, monsterSpeed, waveSpawnList,
  killGold, waveClearBonus, sellValue, blockDamage,
  rollGacha, rollRarity, reflect, stepBall, launchBall, canMerge,
  applySlow, applyPoison, tickMonsterEffects, fireBlock,
  validateMap, pathLength, stepPathMonster, pathSpawnList, playerZones,
} from '../logic.js';

let pass = 0, fail = 0;
function ok(cond, name) {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.error(`  ✗ ${name}`); }
}
function eq(a, b, name) { ok(a === b, `${name} (got ${a}, want ${b})`); }
function near(a, b, eps, name) { ok(Math.abs(a - b) <= eps, `${name} (got ${a}, want ~${b})`); }

console.log('== 波次曲线 ==');
eq(waveMonsterHp(1), 20, '第1波怪血=20');
eq(waveMonsterHp(3), Math.round(20 * 1.35 ** 2), '第3波怪血=20×1.35²');
ok(waveMonsterHp(5) === waveMonsterHp(5) && waveMonsterHp(5) > waveMonsterHp(4) * 3, 'Boss波血量远高于普通波');
ok(isBossWave(5) && isBossWave(10) && isBossWave(15), '5/10/15为Boss波');
ok(!isBossWave(4) && !isBossWave(6), '非Boss波判断正确');
eq(waveMonsterCount(5), 1, 'Boss波单怪');
ok(waveMonsterCount(1) >= 3 && waveMonsterCount(15) <= 8, '怪数递增有上限');
ok(monsterSpeed(5) < monsterSpeed(4), 'Boss比普通怪慢');
ok(waveSpawnList(1, createRng(42)).length === waveMonsterCount(1), '波次生成数量正确');
const sq1 = waveSpawnList(7, createRng(42)), sq2 = waveSpawnList(7, createRng(42));
ok(JSON.stringify(sq1.map(m => m.col)) === JSON.stringify(sq2.map(m => m.col)), '同种子生成相同波次');

console.log('== 经济 ==');
eq(killGold(1), 2, '第1波击杀金=2');
eq(killGold(10), 7, '第10波击杀金=7');
eq(waveClearBonus(1), 10, '第1波通关奖=10');
eq(sellValue(1), Math.floor(GACHA_COST / 2), '1星卖半价');
eq(sellValue(3), Math.floor(GACHA_COST / 2) * 3, '3星卖3倍半价');
eq(blockDamage('archer', 1), 6, '弓手1星伤害=6');
eq(blockDamage('archer', 2), Math.round(6 * 1.8), '升星伤害×1.8');
eq(blockDamage('archer', 3), Math.round(6 * 1.8 ** 2), '3星伤害=6×1.8²');

console.log('== 抽卡 ==');
{
  const rng = createRng(7);
  const counts = [0, 0, 0];
  const N = 30000;
  for (let i = 0; i < N; i++) counts[rollRarity(rng)]++;
  const r0 = counts[0] / N;
  ok(r0 > 0.55 && r0 < 0.65, `普通权重约60%（实测 ${(r0 * 100).toFixed(1)}%）`);
  const r2 = counts[2] / N;
  ok(r2 > 0.05 && r2 < 0.11, `史诗权重约8%（实测 ${(r2 * 100).toFixed(1)}%）`);
  let allValid = true;
  for (let i = 0; i < 200; i++) {
    const g = rollGacha(rng);
    if (!RARITY_TIERS[g.rarity].includes(g.type)) { allValid = false; ok(false, `抽卡结果属于对应稀有度 (got rarity=${g.rarity} type=${g.type})`); break; }
  }
  if (allValid) ok(true, '抽卡结果属于对应稀有度（200次抽样）');
}
{
  const rng = createRng(99);
  const g = rollGacha(rng);
  ok(BLOCK_TYPES[g.type] !== undefined, '抽卡返回合法方块类型');
}

console.log('== 物理 ==');
{
  const b = { x: 1, y: 1, vx: 3, vy: 4 };
  reflect(b, 1, 0); // 撞左墙
  eq(b.vx, -3, '水平反弹vx翻转');
  eq(b.vy, 4, 'vy不变');
  reflect(b, 0, 1);
  eq(b.vx, -3, '垂直反弹vx不变');
  eq(b.vy, -4, 'vy翻转');
}
{
  // 速度守恒
  const b = { x: 0.5, y: 0.5, vx: 4.8, vy: -3.6 };
  const sp0 = Math.hypot(b.vx, b.vy);
  const blocks = [{ col: 2, row: 2, type: 'archer', star: 1, cd: 0 }];
  for (let i = 0; i < 200; i++) stepBall(b, 0.016, blocks);
  near(Math.hypot(b.vx, b.vy), sp0, 1e-9, '反弹后球速恒定');
  ok(b.x >= 0 && b.x <= COLS && b.y >= 0 && b.y <= ROWS, '球始终在场内');
}
{
  // 球撞方块触发事件并反弹
  const b = { x: 2.5, y: 1.0, vx: 0, vy: 6 };
  const blocks = [{ col: 2, row: 2, type: 'archer', star: 1, cd: 0 }];
  let hit = false;
  for (let i = 0; i < 100 && !hit; i++) {
    const evs = stepBall(b, 0.016, blocks);
    hit = evs.some(e => e.kind === 'blockHit');
  }
  ok(hit, '球撞方块产生blockHit事件');
  ok(b.vy < 0, '撞方块后反弹向上');
}
{
  const lb = launchBall(createRng(1));
  ok(lb.y > ROWS - 1 && Math.abs(lb.x - COLS / 2) < 0.01, '球从底部中间发射');
  ok(lb.vy < 0, '发射方向向上');
}

console.log('== 合成 ==');
ok(canMerge({ type: 'archer', star: 1 }, { type: 'archer', star: 1 }), '同型同星可合成');
ok(!canMerge({ type: 'archer', star: 1 }, { type: 'archer', star: 2 }), '不同星不可合成');
ok(!canMerge({ type: 'archer', star: 1 }, { type: 'bag', star: 1 }), '不同型不可合成');
ok(!canMerge({ type: 'thor', star: 3 }, { type: 'thor', star: 3 }), '满星不可再合成');

console.log('== 状态效果 ==');
{
  const m = { hp: 100, slowF: 1, slowT: 0, poisonDps: 0, poisonT: 0 };
  applySlow(m, 0.6, 2);
  eq(m.slowF, 0.6, '减速到60%');
  eq(m.slowT, 2, '减速持续2秒');
  tickMonsterEffects(m, 2.1);
  eq(m.slowF, 1, '减速到期恢复');
  applyPoison(m, 4, 3);
  const dot = tickMonsterEffects(m, 1);
  near(dot, 4, 1e-9, '中毒每秒4点');
  tickMonsterEffects(m, 2.1);
  eq(m.poisonT <= 0, true, '中毒到期');
}

console.log('== 方块攻击 ==');
{
  // 弓手打离塔最近的怪（2026-12-05 起：不再限本列，球撞塔有怪必出手）
  const bl = { col: 2, row: 5, type: 'archer', star: 1, cd: 0 };
  const ms = [
    { col: 2, y: 1, hp: 100, maxHp: 100, slowF: 1, slowT: 0, poisonDps: 0, poisonT: 0 },
    { col: 2, y: 4, hp: 100, maxHp: 100, slowF: 1, slowT: 0, poisonDps: 0, poisonT: 0 },
    { col: 3, y: 5, hp: 100, maxHp: 100, slowF: 1, slowT: 0, poisonDps: 0, poisonT: 0 },
  ];
  const ev = fireBlock(bl, ms);
  ok(ev.length === 1 && ev[0].target.y === 5, '弓手打离塔最近的怪（邻列也算）');
  eq(ms[2].hp, 100 - blockDamage('archer', 1), '目标掉血正确');
  eq(ms[1].hp, 100, '更远的怪不受影响');
}
{
  // 隔了半张图的怪也能被打到（不再按列过滤）
  const bl = { col: 0, row: 5, type: 'archer', star: 1, cd: 0 };
  const m = { col: 2.4, y: 0, hp: 100, maxHp: 100, slowF: 1, slowT: 0, poisonDps: 0, poisonT: 0 };
  const ev = fireBlock(bl, [m]);
  ok(ev.length === 1 && ev[0].target === m, '弓手命中任意位置的怪（col=2.4）');
}
{
  // 冰法减速
  const bl = { col: 1, row: 5, type: 'ice', star: 1, cd: 0 };
  const m = { col: 1, y: 3, hp: 100, maxHp: 100, slowF: 1, slowT: 0, poisonDps: 0, poisonT: 0 };
  const ev = fireBlock(bl, [m]);
  ok(ev[0].fx === 'ice' && m.slowF === 0.6, '冰法命中减速40%');
}
{
  // 毒师上毒
  const bl = { col: 0, row: 5, type: 'poison', star: 1, cd: 0 };
  const m = { col: 0, y: 3, hp: 100, maxHp: 100, slowF: 1, slowT: 0, poisonDps: 0, poisonT: 0 };
  fireBlock(bl, [m]);
  ok(m.poisonDps === 4 && m.poisonT === 3, '毒师附加3秒中毒');
}
{
  // 导弹：高伤害打最近的怪
  const bl = { col: 2, row: 5, type: 'missile', star: 1, cd: 0 };
  const near = { col: 3, y: 4, hp: 100, maxHp: 100, slowF: 1, slowT: 0, poisonDps: 0, poisonT: 0 };
  const far = { col: 0, y: 0, hp: 100, maxHp: 100, slowF: 1, slowT: 0, poisonDps: 0, poisonT: 0 };
  const ev = fireBlock(bl, [far, near]);
  ok(ev[0].fx === 'missile' && ev[0].target === near, '导弹打最近的怪');
  eq(near.hp, 100 - blockDamage('missile', 1), '导弹掉血正确');
  eq(blockDamage('missile', 1), 12, '导弹1星伤害12');
}
{
  // 医疗站：回血事件，不攻击
  const bl = { col: 2, row: 5, type: 'medic', star: 2, cd: 0 };
  const m = { col: 2, y: 3, hp: 100, maxHp: 100, slowF: 1, slowT: 0, poisonDps: 0, poisonT: 0 };
  const ev = fireBlock(bl, [m]);
  ok(ev.length === 1 && ev[0].kind === 'heal' && ev[0].amount === 2, '医疗站2星回复2点生命');
  eq(m.hp, 100, '医疗站不造成伤害');
}
{
  // 炮手溅射
  const bl = { col: 2, row: 5, type: 'cannon', star: 1, cd: 0 };
  const near1 = { col: 2, y: 4.2, hp: 100, maxHp: 100, slowF: 1, slowT: 0, poisonDps: 0, poisonT: 0 };
  const near2 = { col: 3, y: 4.0, hp: 100, maxHp: 100, slowF: 1, slowT: 0, poisonDps: 0, poisonT: 0 };
  const far = { col: 0, y: 0.5, hp: 100, maxHp: 100, slowF: 1, slowT: 0, poisonDps: 0, poisonT: 0 };
  const ev = fireBlock(bl, [near1, near2, far]);
  ok(ev.length === 2, '溅射命中范围内2个');
  eq(near1.hp, 100 - blockDamage('cannon', 1), '近处怪掉血');
  eq(far.hp, 100, '远处怪不掉血');
}
{
  // 雷神打最高血+连锁
  const bl = { col: 2, row: 0, type: 'thor', star: 1, cd: 0 };
  const top = { col: 2, y: 1, hp: 500, maxHp: 500, slowF: 1, slowT: 0, poisonDps: 0, poisonT: 0 };
  const a = { col: 1, y: 2, hp: 100, maxHp: 100, slowF: 1, slowT: 0, poisonDps: 0, poisonT: 0 };
  const b2 = { col: 3, y: 2, hp: 100, maxHp: 100, slowF: 1, slowT: 0, poisonDps: 0, poisonT: 0 };
  const c = { col: 4, y: 5, hp: 100, maxHp: 100, slowF: 1, slowT: 0, poisonDps: 0, poisonT: 0 };
  const ev = fireBlock(bl, [top, a, b2, c]);
  eq(ev.length, 3, '雷神主目标+2连锁');
  eq(top.hp, 500 - blockDamage('thor', 1), '最高血怪挨最重的一击');
  eq(a.hp, 100 - Math.round(blockDamage('thor', 1) * 0.6), '连锁伤害60%');
  eq(c.hp, 100, '第3近的怪不受影响');
}
{
  // 钱袋产金
  const bl = { col: 2, row: 5, type: 'bag', star: 1, cd: 0 };
  const ev = fireBlock(bl, []);
  eq(ev[0].kind, 'gold', '钱袋产金币事件');
  eq(ev[0].gold, 4, '钱袋1星产4金');
}

console.log('== 常量边界 ==');
eq(COLS, 5, '场地5列');
eq(ROWS, 6, '场地6行');
eq(WAVES_TOTAL, 15, '共15波');
eq(MAX_STAR, 3, '最高3星');
eq(MAX_BALLS, 1, '单球设定：球上限1（用户2026-12-04定）');
eq(PENDING_MAX, 3, '待选栏上限3');
ok(BOSS_WAVES[BOSS_WAVES.length - 1] === WAVES_TOTAL, '最后一波是Boss波');

console.log('== 自定义地图 ==');
{
  const good = { v: 1, name: '测试图', cols: 5, rows: 6, path: [[0, 0], [2, 2], [4, 5]], towerCells: [[1, 1], [3, 3]] };
  eq(validateMap(good), null, '合法地图通过校验');
  eq(validateMap({ ...good, v: 2 }), '地图版本不支持', '版本不对被拒');
  eq(validateMap({ ...good, name: ' ' }), '地图缺少名字', '空名字被拒');
  eq(validateMap({ ...good, cols: 3 }), '列数不能少于4', '列数过小被拒');
  eq(validateMap({ ...good, cols: 11 }), null, '列数无上限');
  eq(validateMap({ ...good, rows: 13 }), null, '行数无上限');
  eq(validateMap({ ...good, path: [[0, 0]] }), '路径至少2个点', '路径过短被拒');
  eq(validateMap({ ...good, path: [[0, 0], [5, 1]] }), '路径点超出场地范围', '路径越界被拒');
  eq(validateMap({ ...good, path: [[2, 2], [2, 2]] }), '起点和终点不能是同一格', '起终点重合被拒');
  eq(validateMap({ ...good, towerCells: [[9, 9]] }), '塔区格子超出场地范围', '塔区越界被拒');
  eq(validateMap({ ...good, towerCells: 'x' }), '塔区数据格式不对', '塔区类型错被拒');
  eq(validateMap({ ...good, towerCells: undefined }), null, '塔区可省略');
  eq(pathLength([[0, 0], [0, 3], [4, 3]]), 7, '路径总长=分段和');
  // 路径行走：匀速分段
  const P = [[0, 0], [0, 3], [4, 3]];
  const m = { dist: 0, speed: 1, slowF: 1, col: 0, y: 0 };
  stepPathMonster(m, 1, P); // 走1格
  ok(Math.abs(m.col - 0) < 1e-9 && Math.abs(m.y - 1) < 1e-9, '走1格后位于(0,1)');
  stepPathMonster(m, 2, P); // 再走2格，共3格=第1段末
  ok(Math.abs(m.col - 0) < 1e-9 && Math.abs(m.y - 3) < 1e-9, '走满第1段后位于(0,3)');
  stepPathMonster(m, 2, P); // 再走2格，进入第2段
  ok(Math.abs(m.col - 2) < 1e-9 && Math.abs(m.y - 3) < 1e-9, '第2段中途位于(2,3)');
  const arrived = stepPathMonster(m, 10, P); // 冲过终点
  eq(arrived, true, '到达终点返回true');
  ok(Math.abs(m.col - 4) < 1e-9 && Math.abs(m.y - 3) < 1e-9, '终点坐标钳制在(4,3)');
  // 减速生效
  const s = { dist: 0, speed: 2, slowF: 0.5, col: 0, y: 0 };
  stepPathMonster(s, 1, [[0, 0], [0, 10]]);
  eq(s.dist, 1, '减速50%时1秒只走1格');
  // 出怪：错峰沿路反推
  const rng = createRng(5);
  const list = pathSpawnList(1, rng, P);
  ok(list.length === waveMonsterCount(1), '路径出怪数量与经典一致');
  ok(list.every(x => x.col === P[0][0] && x.y === P[0][1]), '出怪位置在起点');
  ok(list[0].dist < 0, '首怪从图外进场');
  ok(list[list.length - 1].dist < list[0].dist, '后续怪更晚进图（错峰）');
}

// == 玩家位置与墙（自定义地图） ==
{
  console.log('\n== 玩家位置与墙 ==');
  const map = {
    v: 1, name: '双人图', cols: 5, rows: 6,
    path: [[2, 0], [2, 5]],
    walls: [[0, 3], [1, 3], [2, 3], [3, 3], [4, 3], [2, 4], [2, 5]],
    players: [[0, 5], [4, 5]],
  };
  eq(validateMap(map), null, '双玩家带墙地图通过校验');
  const zones = playerZones(map);
  eq(zones.length, 2, '玩家区域数量=2');
  ok(zones[0].length > 0 && zones[1].length > 0, '两个区域都非空');
  ok(!zones[0].some(c => c[0] === 4 && c[1] === 5) && !zones[1].some(c => c[0] === 0 && c[1] === 5), '两玩家被墙隔开');
  eq(validateMap({ ...map, walls: [] }), '玩家位置必须被墙隔开，各自独立区域', '无墙隔开被拒');
  eq(validateMap({ ...map, players: [[0, 5], [4, 3]] }), '玩家位置不能放在墙上', '玩家站墙被拒');
  eq(validateMap({ ...map, players: [[0, 5], [9, 9]] }), '玩家位置超出场地范围', '玩家越界被拒');
  // 弹珠在区域内随机出现
  const rng = createRng(7);
  for (let i = 0; i < 50; i++) {
    const b = launchBall(rng, zones[0]);
    ok(b.x >= 0 && b.x < 5 && b.y >= 0 && b.y < 6 && zones[0].some(c => c[0] === Math.floor(b.x) && c[1] === Math.floor(b.y)), `弹珠落在P1区域内（第${i + 1}次）`);
  }
  // 弹珠撞墙反弹
  const wallMap = new Set(['2,2']);
  const wb = { x: 2.5, y: 1.5, vx: 0, vy: 6 };
  const evs = stepBall(wb, 0.2, [], { cols: 5, rows: 6, walls: wallMap });
  ok(wb.vy < 0, '下落弹珠撞墙后向上反弹');
  ok(evs.some(e => e.kind === 'bounce'), '撞墙产生反弹事件');
  // 自定义尺寸边界
  const big = { x: 7.5, y: 3, vx: 6, vy: 0 };
  stepBall(big, 0.2, [], { cols: 8, rows: 10 });
  ok(big.x <= 8 && big.vx < 0, '自定义列数下边界反弹正确');
}

// == 玩家区域（新版：直接涂区域） ==
{
  console.log('\n== 玩家区域 playerAreas ==');
  const map = {
    v: 1, name: '分区图', cols: 6, rows: 6,
    path: [[2, 0], [2, 5]],
    playerAreas: [
      [[0, 3], [0, 4], [0, 5], [1, 4], [1, 5]],
      [[4, 3], [4, 4], [4, 5], [5, 4], [5, 5]],
    ],
  };
  eq(validateMap(map), null, 'playerAreas 地图通过校验');
  const zones = playerZones(map);
  eq(zones.length, 2, 'playerAreas 原样作为区域');
  ok(zones[0].some(c => c[0] === 0 && c[1] === 5), 'P1 区域含左下格');
  // 重叠 / 压墙被拒
  eq(validateMap({ ...map, playerAreas: [[[0, 5]], [[0, 5], [4, 5]]] }), '玩家区域不能重叠，每个格子只属于一个玩家', '区域重叠被拒');
  eq(validateMap({ ...map, walls: [[0, 5]], playerAreas: [[[0, 5]], [[4, 5]]] }), '玩家区域不能画在墙上', '区域压墙被拒');
  eq(validateMap({ ...map, playerAreas: [[[9, 9]]] }), '玩家区域格子超出场地范围', '区域越界被拒');
  // 球在区域内随机出现且被区域边界挡住
  const rng = createRng(11);
  const region = new Set(map.playerAreas[0].map(p => p.join(',')));
  for (let i = 0; i < 30; i++) {
    const b = launchBall(rng, zones[0]);
    ok(region.has(Math.floor(b.x) + ',' + Math.floor(b.y)), `球出生在P1区域（第${i + 1}次）`);
  }
  let escaped = false;
  for (let trial = 0; trial < 50; trial++) {
    const b = launchBall(rng, zones[0]);
    for (let t = 0; t < 3600; t++) { // 60秒
      stepBall(b, 1 / 60, [], { cols: 6, rows: 6, region });
      const k = Math.floor(b.x) + ',' + Math.floor(b.y);
      if (!region.has(k)) { escaped = true; break; }
    }
    if (escaped) break;
  }
  ok(!escaped, '60秒×50次模拟：球始终在P1区域内弹，不越界');
  // 回归（2026-12-05 真机反馈「卡在区域边边不动」）：球撞两面相邻墙的接缝时，
  // 旧逻辑逐格反弹，两次镜像互相抵消，球以原速扎进墙里被钉住
  {
    const region2 = new Set();
    for (let c = 0; c < 6; c++) for (let r = 3; r < 6; r++) region2.add(c + ',' + r);
    const bb = { x: 2.999, y: 3.1, vx: 0, vy: -6 };
    stepBall(bb, 1 / 60, [], { cols: 6, rows: 6, region: region2 });
    ok(bb.vy > 0, '撞接缝后正常反弹（速度不再被双重镜像抵消）');
    ok(bb.y > 2.9 && region2.has(Math.floor(bb.x) + ',' + Math.floor(bb.y)), '球被推回区域内');
    let moved = false; const y0 = bb.y;
    for (let t = 0; t < 3600 && !moved; t++) {
      stepBall(bb, 1 / 60, [], { cols: 6, rows: 6, region: region2 });
      if (Math.abs(bb.y - y0) > 0.5) moved = true;
    }
    ok(moved, '球不会钉在边界不动');
  }
  // 回归（2026-12-05 真机反馈「球碰到下面那条边弹不起来」）：区域贴着场地边缘时，
  // 场外格子曾被当成墙，边缘反弹被紧贴的场外假墙二次反弹抵消，球贴边起不来
  {
    const edge = new Set();
    for (let c = 0; c < 6; c++) for (let r = 3; r < 6; r++) edge.add(c + ',' + r); // 底部区域，贴到场地底边
    const bb = { x: 3, y: 5.75, vx: 0, vy: 6 };
    stepBall(bb, 1 / 60, [], { cols: 6, rows: 6, region: edge });
    ok(bb.vy < 0, '球撞场地底边正常弹起（速度不再被场外假墙抵消）');
    ok(bb.y <= 6 - 0.18 + 1e-9, '球被边缘拦在场地内');
    let rose = false;
    for (let t = 0; t < 3600 && !rose; t++) {
      stepBall(bb, 1 / 60, [], { cols: 6, rows: 6, region: edge });
      if (bb.y < 4) rose = true; // 60秒内必然离开底边往上弹
    }
    ok(rose, '球不会一直贴在底边');
    const bl2 = { x: 0.2, y: 4, vx: -6, vy: 0 };
    stepBall(bl2, 1 / 60, [], { cols: 6, rows: 6, region: edge });
    ok(bl2.vx > 0, '球撞场地左边也正常弹回');
  }
}

console.log('== 方块攻击：自定义地图小数列 ==');
{
  // 自定义地图的怪沿路径连续移动（col 为小数），塔按最近距离命中
  const bl = { col: 2, row: 5, type: 'archer', star: 1, cd: 0 };
  const m = { col: 2.4, y: 3, hp: 100, maxHp: 100, slowF: 1, slowT: 0, poisonDps: 0, poisonT: 0 };
  const ev = fireBlock(bl, [m]);
  ok(ev.length === 1 && ev[0].target === m, '弓手命中路径上的怪（col=2.4）');
  const other = { col: 0.4, y: 0, hp: 100, maxHp: 100, slowF: 1, slowT: 0, poisonDps: 0, poisonT: 0 };
  const ev2 = fireBlock(bl, [other, m]);
  ok(ev2[0].target === m, '多怪时打离塔最近的');
}

console.log(`\n结果：${pass} 通过，${fail} 失败`);
process.exit(fail ? 1 : 0);
