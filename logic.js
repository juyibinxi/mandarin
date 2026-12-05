// logic.js — 弹球英雄纯逻辑层（无 DOM，可被 node 导入测试）
// 场地坐标：格子单位，col∈[0,COLS)，row∈[0,ROWS)，y 向下增长

export const COLS = 5, ROWS = 6;
export const START_LIFE = 15;
export const START_GOLD = 25;
export const START_BALLS = 1, MAX_BALLS = 1; // 用户 2026-12-04 定：只能一个球；MAX_BALLS 留作将来看广告加球的口子
export const GACHA_COST = 25, PENDING_MAX = 3;
export const MAX_STAR = 3, STAR_MULT = 1.8;
export const BLOCK_COOLDOWN = 0.5;
export const WAVES_TOTAL = 15;
export const BOSS_WAVES = [5, 10, 15];
export const MONSTER_BASE_HP = 20, MONSTER_HP_GROWTH = 1.35;
export const MONSTER_BASE_SPEED = 0.32; // 格/秒
export const BOSS_HP_MULT = 8, BOSS_SPEED = 0.16;
export const BALL_SPEED = 6; // 格/秒
export const BALL_R = 0.18;
export const KILL_GOLD_BASE = 2;

// ---------- 方块定义（配置化，新增类型只改这里） ----------
// 2026-12-05 用户反馈「球撞塔大概率不攻击」：塔由「只打本列」改为「打最近的怪」，
// 球撞到塔只要有怪在场就必定出手；另新增导弹、医疗站两种塔充实种类
export const BLOCK_TYPES = {
  archer: { id: 'archer', name: '弓手', icon: '🏹', rarity: 0, dmg: 6, color: '#4ade80', desc: '射击最近的怪物' },
  bag:    { id: 'bag',    name: '钱袋', icon: '💰', rarity: 0, gold: 4, color: '#facc15', desc: '被球撞到产出金币' },
  cannon: { id: 'cannon', name: '炮手', icon: '💣', rarity: 1, dmg: 5, splashR: 1.3, color: '#fb923c', desc: '轰击最近的怪并范围溅射' },
  ice:    { id: 'ice',    name: '冰法', icon: '❄️', rarity: 1, dmg: 3, slowF: 0.6, slowDur: 2, color: '#38bdf8', desc: '命中最近的怪减速40%持续2秒' },
  poison: { id: 'poison', name: '毒师', icon: '☠️', rarity: 1, dmg: 2, dotDps: 4, dotDur: 3, color: '#a3e635', desc: '命中最近的怪附加3秒持续中毒' },
  medic:  { id: 'medic',  name: '医疗站', icon: '⚕️', rarity: 1, heal: 1, color: '#34d399', desc: '被球撞到回复生命（每星+1）' },
  thor:   { id: 'thor',   name: '雷神', icon: '⚡', rarity: 2, dmg: 9, chain: 2, color: '#c084fc', desc: '雷击血量最高的怪并连锁2个' },
  missile:{ id: 'missile', name: '导弹', icon: '🚀', rarity: 2, dmg: 12, color: '#f87171', desc: '追踪全场最近的怪，高伤害' },
};

// ---------- 稀有度与抽卡 ----------
export const RARITY_WEIGHTS = [0.60, 0.32, 0.08];
export const RARITY_NAMES = ['普通', '稀有', '史诗'];
export const RARITY_COLORS = ['#94a3b8', '#38bdf8', '#fbbf24'];
export const RARITY_TIERS = [
  ['archer', 'bag'],
  ['cannon', 'ice', 'poison', 'medic'],
  ['thor', 'missile'],
];

// ---------- 可播种随机数（mulberry32，联机同种子同波次） ----------
export function createRng(seed) {
  let s = seed >>> 0;
  return function () {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- 波次曲线 ----------
export function isBossWave(w) { return BOSS_WAVES.includes(w); }
export function waveMonsterHp(w) {
  const hp = Math.round(MONSTER_BASE_HP * Math.pow(MONSTER_HP_GROWTH, w - 1));
  return isBossWave(w) ? hp * BOSS_HP_MULT : hp;
}
export function waveMonsterCount(w) {
  return isBossWave(w) ? 1 : Math.min(3 + Math.floor((w - 1) * 0.7), 8);
}
export function monsterSpeed(w) {
  return isBossWave(w) ? BOSS_SPEED : MONSTER_BASE_SPEED * (1 + (w - 1) * 0.03);
}
export function waveSpawnList(w, rng) {
  const hp = waveMonsterHp(w), sp = monsterSpeed(w);
  const list = [];
  if (isBossWave(w)) {
    list.push({ col: Math.floor(rng() * COLS), y: -0.6, hp, maxHp: hp, speed: sp, boss: true, delay: 0 });
  } else {
    const n = waveMonsterCount(w);
    for (let i = 0; i < n; i++) {
      list.push({ col: Math.floor(rng() * COLS), y: -0.6 - i * 0.4, hp, maxHp: hp, speed: sp, boss: false, delay: i * 0.9 });
    }
  }
  return list;
}

// ---------- 经济 ----------
export function killGold(w) { return KILL_GOLD_BASE + Math.floor(w / 2); }
export function waveClearBonus(w) { return 8 + 2 * w; }
export function sellValue(star) { return Math.floor(GACHA_COST / 2) * star; }
export function blockDamage(type, star) {
  const b = BLOCK_TYPES[type];
  return Math.round(b.dmg * Math.pow(STAR_MULT, star - 1));
}

// ---------- 抽卡 ----------
export function rollRarity(rng) {
  let r = rng(), acc = 0;
  for (let i = 0; i < RARITY_WEIGHTS.length; i++) {
    acc += RARITY_WEIGHTS[i];
    if (r < acc) return i;
  }
  return RARITY_WEIGHTS.length - 1;
}
export function rollGacha(rng) {
  const rar = rollRarity(rng);
  const tier = RARITY_TIERS[rar];
  const type = tier[Math.floor(rng() * tier.length)];
  return { type, rarity: rar };
}

// ---------- 物理 ----------
export function reflect(b, nx, ny) {
  const d = b.vx * nx + b.vy * ny;
  b.vx -= 2 * d * nx;
  b.vy -= 2 * d * ny;
}

// 单球步进：墙壁反弹 + 方块碰撞（返回事件数组）
// opts 可选：{cols, rows, walls}——cols/rows 为场地尺寸（默认经典5×6），walls 为墙格集合（'c,r' 字符串或 [c,r] 数组）
export function stepBall(b, dt, blocks, opts = {}) {
  const cols = opts.cols || COLS, rows = opts.rows || ROWS;
  const walls = opts.walls instanceof Set ? opts.walls
    : new Set((opts.walls || []).map(p => Array.isArray(p) ? p.join(',') : p));
  const ev = [];
  b.x += b.vx * dt;
  b.y += b.vy * dt;
  const R = BALL_R;
  // 玩家区域边界：传入 region（允许活动的格子集合）时，区域外的格子一律当墙反弹。
  // 场地范围外的格子不算墙——外圈边界由上面的场地边缘反弹负责，
  // 否则球在场地边缘被弹起后，紧贴的场外假墙立刻再反弹一次，一正一反抵消，球贴边起不来
  // （2026-12-05 真机反馈「球碰到下面那条边弹不起来」）
  const region = opts.region instanceof Set ? opts.region : null;
  const inField = (c, r) => c >= 0 && c < cols && r >= 0 && r < rows;
  const isWall = (c, r) => inField(c, r) && (walls.has(c + ',' + r) || (region !== null && !region.has(c + ',' + r)));
  if (b.x < R) { b.x = R; if (b.vx < 0) { b.vx = -b.vx; ev.push({ kind: 'bounce' }); } }
  if (b.x > cols - R) { b.x = cols - R; if (b.vx > 0) { b.vx = -b.vx; ev.push({ kind: 'bounce' }); } }
  if (b.y < R) { b.y = R; if (b.vy < 0) { b.vy = -b.vy; ev.push({ kind: 'bounce' }); } }
  if (b.y > rows - R) { b.y = rows - R; if (b.vy > 0) { b.vy = -b.vy; ev.push({ kind: 'bounce' }); } }
  // 墙格 / 区域边界：与方块同样反弹，但不触发攻击。
  // 每帧只处理穿透最深的一个墙格：相邻墙格共享一条边时，逐格反弹会让两次镜像互相抵消，
  // 球以原速扎进墙里被钉在边界上不动（2026-12-05 真机反馈「卡在区域边边」）
  if (walls.size || region) {
    const bc = Math.floor(b.x), br = Math.floor(b.y);
    let hit = null;
    for (let dc = -1; dc <= 1; dc++) for (let dr = -1; dr <= 1; dr++) {
      if (!isWall(bc + dc, br + dr)) continue;
      const wc = bc + dc, wr = br + dr;
      const cx = Math.max(wc, Math.min(b.x, wc + 1));
      const cy = Math.max(wr, Math.min(b.y, wr + 1));
      const dx = b.x - cx, dy = b.y - cy;
      const d2 = dx * dx + dy * dy;
      if (d2 <= R * R && (!hit || d2 < hit.d2)) hit = { cx, cy, dx, dy, d2 };
    }
    if (hit) {
      let nx, ny;
      if (hit.dx === 0 && hit.dy === 0) { ny = b.vy > 0 ? -1 : 1; nx = 0; }
      else { const l = Math.hypot(hit.dx, hit.dy) || 1; nx = hit.dx / l; ny = hit.dy / l; }
      reflect(b, nx, ny);
      b.x = hit.cx + nx * (R + 0.02);
      b.y = hit.cy + ny * (R + 0.02);
      ev.push({ kind: 'bounce' });
    }
  }
  // 方块碰撞：同样只处理穿透最深的一个（相邻塔共享边，避免双重反弹抵消）
  let bhit = null, bbl = null;
  for (const bl of blocks) {
    const cx = Math.max(bl.col, Math.min(b.x, bl.col + 1));
    const cy = Math.max(bl.row, Math.min(b.y, bl.row + 1));
    const dx = b.x - cx, dy = b.y - cy;
    const d2 = dx * dx + dy * dy;
    if (d2 <= R * R && (!bhit || d2 < bhit.d2)) { bhit = { cx, cy, dx, dy, d2 }; bbl = bl; }
  }
  if (bhit) {
    let nx, ny;
    if (bhit.dx === 0 && bhit.dy === 0) { ny = b.vy > 0 ? -1 : 1; nx = 0; }
    else { const l = Math.hypot(bhit.dx, bhit.dy) || 1; nx = bhit.dx / l; ny = bhit.dy / l; }
    reflect(b, nx, ny);
    b.x = bhit.cx + nx * (R + 0.02);
    b.y = bhit.cy + ny * (R + 0.02);
    ev.push({ kind: 'blockHit', block: bbl });
  }
  return ev;
}

// 发射一球：从底部中间向上随机角度；传入 zone（格子数组）时在该区域内随机位置出现
export function launchBall(rng, zone) {
  const a = (rng() - 0.5) * 0.9; // ±约26°
  if (zone && zone.length) {
    const [c, r] = zone[Math.floor(rng() * zone.length)];
    return { x: c + 0.5, y: r + 0.5, vx: Math.sin(a) * BALL_SPEED, vy: -Math.cos(a) * BALL_SPEED };
  }
  return { x: COLS / 2, y: ROWS - 0.35, vx: Math.sin(a) * BALL_SPEED, vy: -Math.cos(a) * BALL_SPEED };
}

// ---------- 玩家区域（自定义地图） ----------
// 新版：地图直接带 playerAreas（每个玩家一块涂出来的区域），原样返回
// 旧版兼容：从每个玩家位置出发，沿非墙格洪泛填充，得到各玩家独立区域
export function playerZones(map) {
  if (Array.isArray(map.playerAreas) && map.playerAreas.length) {
    return map.playerAreas.map(a => Array.isArray(a) ? a.map(p => [...p]) : []);
  }
  const walls = new Set((map.walls || []).map(p => p.join(',')));
  const key = (c, r) => c + ',' + r;
  const inB = (c, r) => c >= 0 && c < map.cols && r >= 0 && r < map.rows;
  return (map.players || []).map(([pc, pr]) => {
    const seen = new Set([key(pc, pr)]);
    const queue = [[pc, pr]];
    while (queue.length) {
      const [c, r] = queue.pop();
      for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nc = c + dc, nr = r + dr;
        if (inB(nc, nr) && !walls.has(key(nc, nr)) && !seen.has(key(nc, nr))) {
          seen.add(key(nc, nr));
          queue.push([nc, nr]);
        }
      }
    }
    return [...seen].map(k => k.split(',').map(Number));
  });
}

// ---------- 合成与方块 ----------
export function canMerge(a, b) {
  return !!a && !!b && a.type === b.type && a.star === b.star && a.star < MAX_STAR;
}

// ---------- 怪物状态效果 ----------
export function applySlow(m, f, dur) {
  m.slowF = Math.min(m.slowF ?? 1, f);
  m.slowT = Math.max(m.slowT || 0, dur);
}
export function applyPoison(m, dps, dur) {
  m.poisonDps = Math.max(m.poisonDps || 0, dps);
  m.poisonT = Math.max(m.poisonT || 0, dur);
}
export function tickMonsterEffects(m, dt) {
  let dot = 0;
  if (m.poisonT > 0) { m.poisonT -= dt; dot = (m.poisonDps || 0) * dt; }
  if (m.slowT > 0) { m.slowT -= dt; if (m.slowT <= 0) m.slowF = 1; }
  return dot;
}

// ---------- 方块攻击（纯函数：改怪物血量，返回表现事件） ----------
// 2026-12-05：由「只打本列」改为「打离塔最近的怪」——自定义地图的怪沿路径连续移动，
// 塔的列上未必有怪，按列匹配导致球撞塔大概率不出手（真机反馈）
function nearestMonster(monsters, block) {
  let best = null, bestD = Infinity;
  const bx = block.col + 0.5, by = block.row + 0.5;
  for (const m of monsters) {
    if (m.hp <= 0) continue;
    const d = Math.hypot(m.col - bx, m.y - by);
    if (d < bestD) { best = m; bestD = d; }
  }
  return best;
}

export function fireBlock(block, monsters) {
  const t = BLOCK_TYPES[block.type];
  const ev = [];
  if (block.type === 'bag') {
    ev.push({ kind: 'gold', gold: t.gold * block.star, cell: block });
    return ev;
  }
  if (block.type === 'medic') {
    ev.push({ kind: 'heal', amount: t.heal * block.star, cell: block });
    return ev;
  }
  const dmg = blockDamage(block.type, block.star);
  const alive = monsters.filter(m => m.hp > 0);
  if (!alive.length) return ev;

  if (block.type === 'archer' || block.type === 'ice' || block.type === 'poison' || block.type === 'missile') {
    const m = nearestMonster(alive, block);
    if (!m) return ev;
    m.hp -= dmg;
    if (block.type === 'ice') applySlow(m, t.slowF, t.slowDur);
    if (block.type === 'poison') applyPoison(m, t.dotDps * block.star, t.dotDur);
    ev.push({ kind: 'hit', target: m, dmg, fx: block.type });
  } else if (block.type === 'cannon') {
    const m = nearestMonster(alive, block);
    if (!m) return ev;
    for (const o of alive) {
      const d = Math.hypot(o.col - m.col, o.y - m.y);
      if (d <= t.splashR) { o.hp -= dmg; ev.push({ kind: 'hit', target: o, dmg, fx: 'cannon' }); }
    }
  } else if (block.type === 'thor') {
    let top = null;
    for (const m of alive) if (!top || m.hp > top.hp) top = m;
    top.hp -= dmg;
    ev.push({ kind: 'hit', target: top, dmg, fx: 'thor' });
    const others = alive.filter(m => m !== top)
      .sort((a, b) => Math.hypot(a.col - top.col, a.y - top.y) - Math.hypot(b.col - top.col, b.y - top.y))
      .slice(0, t.chain);
    const cd = Math.round(dmg * 0.6);
    for (const m of others) { m.hp -= cd; ev.push({ kind: 'hit', target: m, dmg: cd, fx: 'thor-chain' }); }
  }
  return ev;
}

// ---------- 自定义地图（编辑器产出，用户 2026-12-04 定的工作流） ----------
// 地图JSON：{"v":1,"name":"图名","cols":5,"rows":6,"path":[[c,r],...],"towerCells":[[c,r],...]}
// path 第1点=出怪点，最后1点=终止点（漏怪扣血），中间为途经点；towerCells 为可摆塔格子（空=全场可摆）
export function validateMap(data) {
  if (!data || typeof data !== 'object') return '地图数据不是对象';
  if (data.v !== 1) return '地图版本不支持';
  if (typeof data.name !== 'string' || !data.name.trim()) return '地图缺少名字';
  if (!Number.isInteger(data.cols) || data.cols < 4) return '列数不能少于4';
  if (!Number.isInteger(data.rows) || data.rows < 4) return '行数不能少于4';
  if (!Array.isArray(data.path) || data.path.length < 2) return '路径至少2个点';
  for (const p of data.path) {
    if (!Array.isArray(p) || p.length !== 2 || !Number.isInteger(p[0]) || !Number.isInteger(p[1])
      || p[0] < 0 || p[0] >= data.cols || p[1] < 0 || p[1] >= data.rows) return '路径点超出场地范围';
  }
  const [sc, sr] = data.path[0], [ec, er] = data.path[data.path.length - 1];
  if (sc === ec && sr === er) return '起点和终点不能是同一格';
  if (data.towerCells !== undefined) {
    if (!Array.isArray(data.towerCells)) return '塔区数据格式不对';
    for (const p of data.towerCells) {
      if (!Array.isArray(p) || p.length !== 2 || !Number.isInteger(p[0]) || !Number.isInteger(p[1])
        || p[0] < 0 || p[0] >= data.cols || p[1] < 0 || p[1] >= data.rows) return '塔区格子超出场地范围';
    }
  }
  // 玩家位置与墙（可选）：玩家不能站墙上，且各自被墙隔成独立区域
  if (data.walls !== undefined) {
    if (!Array.isArray(data.walls)) return '墙数据格式不对';
    for (const p of data.walls) {
      if (!Array.isArray(p) || p.length !== 2 || !Number.isInteger(p[0]) || !Number.isInteger(p[1])
        || p[0] < 0 || p[0] >= data.cols || p[1] < 0 || p[1] >= data.rows) return '墙格子超出场地范围';
    }
  }
  // 玩家区域（新版）：每个玩家一块涂出来的区域，格子不能重叠、不能压墙
  if (data.playerAreas !== undefined && data.playerAreas.length) {
    if (!Array.isArray(data.playerAreas)) return '玩家区域数据格式不对';
    const wallSet2 = new Set((data.walls || []).map(p => p.join(',')));
    const seen = new Set();
    for (const area of data.playerAreas) {
      if (!Array.isArray(area)) return '玩家区域数据格式不对';
      for (const p of area) {
        if (!Array.isArray(p) || p.length !== 2 || !Number.isInteger(p[0]) || !Number.isInteger(p[1])
          || p[0] < 0 || p[0] >= data.cols || p[1] < 0 || p[1] >= data.rows) return '玩家区域格子超出场地范围';
        const k = p.join(',');
        if (seen.has(k)) return '玩家区域不能重叠，每个格子只属于一个玩家';
        if (wallSet2.has(k)) return '玩家区域不能画在墙上';
        seen.add(k);
      }
    }
  }
  if (data.players !== undefined && data.players.length) {
    if (!Array.isArray(data.players)) return '玩家位置数据格式不对';
    const wallSet = new Set((data.walls || []).map(p => p.join(',')));
    for (const p of data.players) {
      if (!Array.isArray(p) || p.length !== 2 || !Number.isInteger(p[0]) || !Number.isInteger(p[1])
        || p[0] < 0 || p[0] >= data.cols || p[1] < 0 || p[1] >= data.rows) return '玩家位置超出场地范围';
      if (wallSet.has(p.join(','))) return '玩家位置不能放在墙上';
    }
    const zones = playerZones(data);
    for (let i = 0; i < data.players.length; i++) {
      for (let j = 0; j < data.players.length; j++) {
        if (i !== j && zones[i].some(c => c[0] === data.players[j][0] && c[1] === data.players[j][1]))
          return '玩家位置必须被墙隔开，各自独立区域';
      }
    }
  }
  return null; // 合法
}

// 路径总长（格）
export function pathLength(path) {
  let len = 0;
  for (let i = 1; i < path.length; i++) len += Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]);
  return len;
}

// 路径行走推进：m.dist 前进 speed*slowF*dt，匀速分段；返回是否到达终点（漏怪）
export function stepPathMonster(m, dt, path) {
  m.dist += m.speed * (m.slowF ?? 1) * dt;
  const total = pathLength(path);
  if (m.dist >= total) {
    m.dist = total;
    const end = path[path.length - 1];
    m.col = end[0]; m.y = end[1];
    return true;
  }
  // 按距离定位：先找所在段，再算坐标
  let remain = m.dist;
  for (let i = 1; i < path.length; i++) {
    const segLen = Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]);
    if (remain <= segLen || i === path.length - 1) {
      const t = segLen ? remain / segLen : 0;
      m.col = path[i - 1][0] + (path[i][0] - path[i - 1][0]) * t;
      m.y = path[i - 1][1] + (path[i][1] - path[i - 1][1]) * t;
      return false;
    }
    remain -= segLen;
  }
  return false;
}

// 路径出怪：从起点出发，dist 负值表示还没进图
export function pathSpawnList(w, rng, path) {
  const list = waveSpawnList(w, rng);
  for (const m of list) {
    m.col = path[0][0];
    m.y = path[0][1];
    m.dist = -m.delay * m.speed - 0.6; // 沿路反推出生位置，保持原有错峰
  }
  return list;
}
