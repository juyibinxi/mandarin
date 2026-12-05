// main.js — 弹球英雄：渲染 + 输入 + 音效 + 联机（逻辑在 logic.js）
import {
  COLS, ROWS, START_LIFE, START_GOLD, START_BALLS, MAX_BALLS, GACHA_COST, PENDING_MAX,
  MAX_STAR, BLOCK_COOLDOWN, WAVES_TOTAL, BLOCK_TYPES, RARITY_NAMES, RARITY_COLORS,
  createRng, isBossWave, waveMonsterHp, waveSpawnList, killGold, waveClearBonus, sellValue,
  rollGacha, stepBall, launchBall, canMerge, tickMonsterEffects, fireBlock,
  validateMap, stepPathMonster, pathSpawnList, playerZones,
} from './logic.js';

// ---------- 常量 ----------
const SAVE_KEY = 'bhero_save_v1';

// ---------- DOM ----------
const $ = id => document.getElementById(id);
const canvas = $('field'), ctx = canvas.getContext('2d');
const hud = { life: $('hudLife'), gold: $('hudGold'), wave: $('hudWave'), balls: $('hudBalls'), opp: $('hudOpp') };
const bottomBar = $('bottomBar'), pendingBar = $('pendingBar');
const menuEl = $('menu'), resultEl = $('result'), toastEl = $('toast');

// ---------- 全局状态 ----------
const G = {
  screen: 'menu',
  life: START_LIFE, gold: START_GOLD, wave: 0,
  blocks: [], balls: [], monsters: [], parts: [], fx: [], trails: [],
  pending: [], sel: null, // sel: {kind:'block'|'pending', ref}
  waveQueue: [], spawnT: 0, waveActive: false, interT: 0,
  kills: 0, dmgDealt: {}, topBlock: null,
  save: { bestWave: 0, wins: 0, kills: 0 },
  muted: localStorage.getItem('bhero_mute') === '1',
  rng: createRng(Date.now() & 0xffffffff),
  mp: { on: false, room: '', isHost: false, oppLife: null, client: null, over: false, coop: false, myIdx: 0, coopMap: null, snapT: 0, started: false },
  time: 0, reposT: 0,
  cmap: null, // 自定义地图（编辑器导入）：{cols,rows,path,towerCells,name}
};

// ---------- 画布尺寸 ----------
let cell = 40, ox = 0, oy = 0;
function resize() {
  const wrap = $('gameWrap');
  const availW = wrap.clientWidth, availH = wrap.clientHeight;
  const MC = G.cmap ? G.cmap.cols : COLS, MR = G.cmap ? G.cmap.rows : ROWS;
  cell = Math.floor(Math.min(availW / MC, availH / MR));
  const w = cell * MC, h = cell * MR;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = w * dpr; canvas.height = h * dpr;
  canvas.style.width = w + 'px'; canvas.style.height = h + 'px';
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  buildSprites();
}
window.addEventListener('resize', resize);

// ---------- 音效（WebAudio 合成） ----------
let AC = null;
function ac() { if (!AC) AC = new (window.AudioContext || window.webkitAudioContext)(); return AC; }
function beep(freq, dur = 0.08, type = 'square', vol = 0.12, slide = 0) {
  if (G.muted) return;
  try {
    const a = ac(), o = a.createOscillator(), g = a.createGain();
    o.type = type; o.frequency.value = freq;
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), a.currentTime + dur);
    g.gain.value = vol;
    g.gain.exponentialRampToValueAtTime(0.001, a.currentTime + dur);
    o.connect(g); g.connect(a.destination);
    o.start(); o.stop(a.currentTime + dur);
  } catch (e) { /* 音频不可用则静默 */ }
}
const SFX = {
  bounce: () => beep(220, 0.04, 'square', 0.05),
  hit: () => beep(520, 0.06, 'triangle', 0.1, -200),
  gold: () => { beep(880, 0.06, 'sine', 0.1); setTimeout(() => beep(1320, 0.08, 'sine', 0.1), 60); },
  gacha: () => { [440, 554, 659, 880].forEach((f, i) => setTimeout(() => beep(f, 0.09, 'triangle', 0.1), i * 80)); },
  merge: () => { beep(523, 0.1, 'triangle', 0.12); setTimeout(() => beep(784, 0.14, 'triangle', 0.12), 90); },
  wave: () => { beep(330, 0.12, 'sawtooth', 0.08); setTimeout(() => beep(392, 0.16, 'sawtooth', 0.08), 120); },
  leak: () => beep(180, 0.25, 'sawtooth', 0.14, -120),
  win: () => [523, 659, 784, 1047].forEach((f, i) => setTimeout(() => beep(f, 0.18, 'triangle', 0.14), i * 150)),
  lose: () => [392, 330, 262, 196].forEach((f, i) => setTimeout(() => beep(f, 0.22, 'sawtooth', 0.12), i * 180)),
  click: () => beep(600, 0.04, 'square', 0.06),
};

// ---------- 存档 ----------
function loadSave() {
  try { const s = JSON.parse(localStorage.getItem(SAVE_KEY)); if (s && typeof s === 'object') G.save = { ...G.save, ...s }; } catch (e) {}
}
function writeSave() { try { localStorage.setItem(SAVE_KEY, JSON.stringify(G.save)); } catch (e) {} }

// ---------- HUD ----------
function updateHud() {
  hud.life.textContent = G.life;
  hud.gold.textContent = G.gold;
  hud.wave.textContent = G.wave === 0 ? '-' : `${G.wave}/${WAVES_TOTAL}`;
  hud.balls.textContent = G.balls.length;
  hud.opp.textContent = G.mp.coop ? '合作' : G.mp.on ? (G.mp.oppLife === null ? '?' : G.mp.oppLife) : '-';
  $('gachaBtn').disabled = G.gold < GACHA_COST || (G.blocks.length >= MC() * MR() && G.pending.length >= PENDING_MAX);
  renderPending();
}

// 当前模式的行列（自定义地图用地图的，经典模式用常量）
function MC() { return G.cmap ? G.cmap.cols : COLS; }
function MR() { return G.cmap ? G.cmap.rows : ROWS; }
// 自定义地图：墙格集合与玩家区域（载入地图时刷新）
let cmapWalls = new Set(), cmapZones = [], cmapZoneSets = [];
function refreshCmapZones() {
  cmapWalls = new Set(((G.cmap && G.cmap.walls) || []).map(p => p.join(',')));
  cmapZones = G.cmap ? playerZones(G.cmap).filter(z => z.length) : [];
  cmapZoneSets = cmapZones.map(z => new Set(z.map(p => p.join(','))));
}
// 该格是否允许摆塔：画了玩家区域的地图，区域内任意格都能摆（球才撞得到）；
// 其余情况限 towerCells（空=全场）
function canPlaceAt(col, row) {
  // 合作模式：只能摆进自己的区域，队友的地盘不能碰
  if (G.mp.coop) {
    const z = cmapZoneSets[G.mp.myIdx];
    return !!(z && z.has(col + ',' + row));
  }
  if (G.cmap && Array.isArray(G.cmap.playerAreas) && G.cmap.playerAreas.length) {
    if (cmapZoneSets.some(z => z.has(col + ',' + row))) return true;
  }
  if (!G.cmap || !G.cmap.towerCells || !G.cmap.towerCells.length) return true;
  return G.cmap.towerCells.some(p => p[0] === col && p[1] === row);
}
// 该格是否在某位玩家的区域内
function inAnyZone(col, row) { return cmapZoneSets.some(z => z.has(col + ',' + row)); }

// ---------- 待选栏 ----------
function renderPending() {
  pendingBar.innerHTML = '';
  G.pending.forEach((p, i) => {
    const chip = document.createElement('div');
    chip.className = 'chip' + (G.sel && G.sel.kind === 'pending' && G.sel.idx === i ? ' sel' : '');
    chip.style.borderColor = RARITY_COLORS[p.rarity];
    chip.innerHTML = `<span class="icon">${BLOCK_TYPES[p.type].icon}</span><button class="sell" data-i="${i}">💰${sellValue(p.star)}</button>`;
    chip.querySelector('.icon').parentElement.onclick = (e) => {
      if (e.target.classList.contains('sell')) return;
      SFX.click();
      G.sel = (G.sel && G.sel.kind === 'pending' && G.sel.idx === i) ? null : { kind: 'pending', idx: i };
      updateHud();
    };
    pendingBar.appendChild(chip);
  });
  if (!G.pending.length) pendingBar.innerHTML = '<span class="hint">抽到的方块会出现在这里</span>';
}
pendingBar.addEventListener('click', e => {
  const b = e.target.closest('.sell');
  if (!b) return;
  const i = +b.dataset.i, p = G.pending[i];
  G.gold += sellValue(p.star);
  G.pending.splice(i, 1);
  if (G.sel && G.sel.kind === 'pending') G.sel = null;
  SFX.gold(); updateHud();
});

// ---------- 抽卡 ----------
function doGacha() {
  if (G.gold < GACHA_COST) return;
  if (G.blocks.length >= MC() * MR() && G.pending.length >= PENDING_MAX) return;
  G.gold -= GACHA_COST;
  const r = rollGacha(G.rng);
  SFX.gacha();
  const card = { type: r.type, rarity: r.rarity, star: 1 };
  if (G.blocks.length < MC() * MR()) {
    // 有空格：自动放到随机空格。优先 P1 的区域（单机玩分区图，你就是P1），
    // P1 满了再去别的玩家区域，最后才是区域外（2026-12-05 用户反馈「抽卡抽到P2区域」）；
    // 合作模式只能放进自己的区域
    const inP1 = [], inZone = [], empty = [], mine = [];
    for (let c = 0; c < MC(); c++) for (let rw = 0; rw < MR(); rw++) {
      if (G.blocks.some(b => b.col === c && b.row === rw) || !canPlaceAt(c, rw)) continue;
      const pt = { col: c, row: rw };
      mine.push(pt);
      if (cmapZones.length && cmapZones[0] && cmapZones[0].some(p => p[0] === c && p[1] === rw)) inP1.push(pt);
      else if (inAnyZone(c, rw)) inZone.push(pt);
      else empty.push(pt);
    }
    const pool = G.mp.coop ? mine : (inP1.length ? inP1 : inZone.length ? inZone : empty);
    const spot = pool[Math.floor(G.rng() * pool.length)];
    if (!spot) { G.pending.push(card); showGachaFx(card, '待选栏'); updateHud(); return; }
    G.blocks.push({ ...spot, ...card, cd: 0 });
    if (G.mp.coop) mpSend({ t: 'place', col: spot.col, row: spot.row, type: card.type, rarity: card.rarity, star: card.star });
    showGachaFx(card, '已上场');
  } else if (G.pending.length < PENDING_MAX) {
    G.pending.push(card);
    showGachaFx(card, '待选栏');
  }
  updateHud();
}
function showGachaFx(card, where) {
  const t = BLOCK_TYPES[card.type];
  const el = document.createElement('div');
  el.className = 'gachaCard';
  el.style.borderColor = RARITY_COLORS[card.rarity];
  el.innerHTML = `<div class="rar" style="color:${RARITY_COLORS[card.rarity]}">${RARITY_NAMES[card.rarity]}</div>
    <div class="icon">${t.icon}</div><div class="nm">${t.name} ★1</div><div class="wh">${where}</div>`;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 1100);
}
$('gachaBtn').onclick = doGacha;
$('muteBtn').onclick = () => {
  G.muted = !G.muted;
  localStorage.setItem('bhero_mute', G.muted ? '1' : '0');
  $('muteBtn').textContent = G.muted ? '🔇' : '🔊';
};

// ---------- 场地点击：放方块 / 合成 ----------
canvas.addEventListener('pointerdown', e => {
  if (G.screen !== 'playing') return;
  const r = canvas.getBoundingClientRect();
  const col = Math.floor((e.clientX - r.left) / cell), row = Math.floor((e.clientY - r.top) / cell);
  if (col < 0 || col >= MC() || row < 0 || row >= MR()) return;
  const hit = G.blocks.find(b => b.col === col && b.row === row);
  if (G.sel && G.sel.kind === 'pending' && !hit) {
    if (!canPlaceAt(col, row)) { toast('这里不能摆塔，只能摆在亮起的格子里', 1600); return; }
    // 放置待选方块
    const p = G.pending[G.sel.idx];
    G.blocks.push({ col, row, type: p.type, rarity: p.rarity, star: p.star, cd: 0 });
    if (G.mp.coop) mpSend({ t: 'place', col, row, type: p.type, rarity: p.rarity, star: p.star });
    G.pending.splice(G.sel.idx, 1);
    G.sel = null; SFX.click(); updateHud();
  } else if (hit && G.sel && G.sel.kind === 'block' && G.sel.ref !== hit && canMerge(G.sel.ref, hit)) {
    // 合成
    hit.star++;
    if (G.mp.coop) mpSend({ t: 'merge', col: hit.col, row: hit.row, star: hit.star });
    G.blocks.splice(G.blocks.indexOf(G.sel.ref), 1);
    G.sel = null; SFX.merge();
    burst(col + 0.5, row + 0.5, '#fbbf24', 14);
    updateHud();
  } else if (hit) {
    G.sel = (G.sel && G.sel.kind === 'block' && G.sel.ref === hit) ? null : { kind: 'block', ref: hit };
    SFX.click();
  } else {
    G.sel = null;
  }
});

// ---------- 波次 ----------
function startWave(w, fromNet) {
  G.wave = w;
  // 合作模式的队友端不自己出怪，怪物由房主快照同步过来
  G.waveQueue = fromNet ? [] : (G.cmap ? pathSpawnList(w, G.rng, G.cmap.path) : waveSpawnList(w, G.rng));
  G.spawnT = 0; G.waveActive = true;
  // 每波重置球的位置与方向：画了玩家位置的地图，弹珠在主人区域内随机出现；经典模式从底部出口发
  for (const b of G.balls) {
    const zone = cmapZones.length && b.owner != null ? cmapZones[b.owner] : null;
    const nb = launchBall(G.rng, zone);
    b.x = nb.x; b.y = nb.y; b.vx = nb.vx; b.vy = nb.vy;
  }
  SFX.wave();
  toast(isBossWave(w) ? `⚠️ 第 ${w} 波 · BOSS 来了！` : `第 ${w} 波开始`, 1400);
  if (G.mp.coop && G.mp.isHost) mpSend({ t: 'wave', w });
  updateHud();
}
function endWave() {
  G.waveActive = false;
  G.gold += waveClearBonus(G.wave);
  if (G.mp.coop && G.mp.isHost) mpSend({ t: 'gold', v: waveClearBonus(G.wave) });
  toast(`第 ${G.wave} 波通关！+${waveClearBonus(G.wave)} 金币`, 1400);
  SFX.gold();
  if (G.wave >= WAVES_TOTAL) { finish(true); return; }
  G.interT = 1.4;
}

// ---------- 怪物 ----------
function spawnTick(dt) {
  G.spawnT += dt;
  while (G.waveQueue.length && G.waveQueue[0].delay <= G.spawnT) {
    const m = G.waveQueue.shift();
    G.monsters.push({ ...m, slowF: 1, slowT: 0, poisonDps: 0, poisonT: 0, id: Math.random().toString(36).slice(2), seed: Math.random() * Math.PI * 2, hitT: 0 });
  }
}
function updateMonsters(dt) {
  for (let i = G.monsters.length - 1; i >= 0; i--) {
    const m = G.monsters[i];
    const dot = tickMonsterEffects(m, dt);
    if (dot > 0) m.hp -= dot;
    if (G.cmap) {
      // 自定义地图：沿路径行走
      if (m.dist >= 0 || m.dist + m.speed * (m.slowF ?? 1) * dt >= 0) {
        const arrived = stepPathMonster(m, dt, G.cmap.path);
        if (arrived) {
          G.monsters.splice(i, 1);
          G.life--;
          SFX.leak();
          flashRed();
          if (G.mp.on && !G.mp.coop) mpSend({ t: 'life', v: G.life });
          if (G.life <= 0) { finish(false); return; }
          continue;
        }
      } else {
        m.dist += m.speed * (m.slowF ?? 1) * dt; // 还没进图，只推进距离
      }
    } else {
      m.y += m.speed * (m.slowF ?? 1) * dt;
    }
    if (m.hp <= 0) {
      G.monsters.splice(i, 1);
      G.kills++; G.save.kills++;
      G.gold += killGold(G.wave);
      burst(m.col + 0.5, Math.max(0.2, m.y), m.boss ? '#f43f5e' : '#f97316', m.boss ? 26 : 10);
      SFX.gold();
      continue;
    }
    if (!G.cmap && m.y >= ROWS + 0.3) {
      G.monsters.splice(i, 1);
      G.life--;
      SFX.leak();
      flashRed();
      if (G.mp.on && !G.mp.coop) mpSend({ t: 'life', v: G.life });
      if (G.life <= 0) { finish(false); return; }
    }
  }
}

// ---------- 主循环 ----------
let last = performance.now();
function loop(now) {
  requestAnimationFrame(loop);
  const dt = Math.min((now - last) / 1000, 0.05);
  last = now;
  G.time += dt;
  if (G.screen !== 'playing') { draw(); return; }

  if (G.mp.coop && !G.mp.isHost) {
    // 合作模式队友端：怪物由房主快照驱动，本地只做行走插值与表现
    coopClientMonsters(dt);
  } else {
    if (G.waveActive) {
      spawnTick(dt);
      updateMonsters(dt);
      if (G.screen !== 'playing') return;
      if (!G.waveQueue.length && !G.monsters.length) endWave();
    } else if (G.wave > 0 && G.wave < WAVES_TOTAL) {
      G.interT -= dt;
      if (G.interT <= 0) startWave(G.wave + 1);
    }
    // 合作模式房主：定期把怪物快照广播给队友（约10次/秒）
    if (G.mp.coop && G.mp.isHost) {
      G.mp.snapT += dt;
      if (G.mp.snapT >= 0.1) {
        G.mp.snapT = 0;
        mpSend({
          t: 'ms', life: G.life, wave: G.wave, wa: G.waveActive,
          m: G.monsters.map(m => [m.id, +m.dist.toFixed(3), Math.max(0, Math.round(m.hp)), m.maxHp, m.boss ? 1 : 0, +m.speed.toFixed(4), +(m.slowF ?? 1).toFixed(2), +Math.max(0, m.hitT || 0).toFixed(2)]),
        });
      }
    }
  }

  // 球物理：画了玩家区域的地图，每颗球只在主人区域内弹（区域边界当墙反弹）
  for (const b of G.balls) {
    const evs = stepBall(b, dt, G.blocks, { cols: MC(), rows: MR(), walls: cmapWalls, region: b.owner != null ? (cmapZoneSets[b.owner] || null) : null });
    for (const ev of evs) {
      if (ev.kind === 'bounce') { SFX.bounce(); }
      else if (ev.kind === 'blockHit') {
        const bl = ev.block;
        burst(b.x, b.y, BLOCK_TYPES[bl.type].color, 3, 0.25);
        // 队友的塔：只做碰撞表现，攻击由队友端结算后经房主同步
        if (bl.ghost) continue;
        // 只有真的出了手才进冷却：有怪在场必攻击（2026-12-05），没怪不空转冷却
        const fxs = fireBlock(bl, G.monsters);
        if (fxs.length) {
          bl.cd = BLOCK_COOLDOWN;
          // 合作模式队友端：出手事件报给房主，由房主对共享怪物结算伤害
          if (G.mp.coop && !G.mp.isHost) mpSend({ t: 'fire', col: bl.col, row: bl.row, type: bl.type, star: bl.star });
          for (const f of fxs) {
            if (f.kind === 'gold') {
              G.gold += f.gold;
              SFX.gold();
              floatText(bl.col + 0.5, bl.row, `+${f.gold}💰`, '#facc15');
            } else if (f.kind === 'heal') {
              G.life = Math.min(START_LIFE, G.life + f.amount);
              SFX.gold();
              floatText(bl.col + 0.5, bl.row, `+${f.amount}❤️`, '#34d399');
            } else if (f.kind === 'hit') {
              SFX.hit();
              const m = f.target;
              m.hitT = 0.12;
              if (f.fx === 'thor' || f.fx === 'thor-chain') lightning(bl, m);
              else if (f.fx === 'cannon') burst(m.col + 0.5, Math.max(0.2, m.y), '#fb923c', 12, 0.5);
              else beam(bl, m, f.fx === 'ice' ? '#38bdf8' : f.fx === 'poison' ? '#a3e635' : f.fx === 'missile' ? '#f87171' : '#4ade80');
              if (m.hp <= 0) burst(m.col + 0.5, Math.max(0.2, m.y), '#f43f5e', 8);
            }
          }
        }
      }
    }
  }
  // 每10秒弹珠在主人区域内随机换一次位（2026-12-05 用户定：卡住也不至于一直停在那）
  if (cmapZones.length) {
    G.reposT += dt;
    if (G.reposT >= 10) {
      G.reposT = 0;
      for (const b of G.balls) {
        const zone = b.owner != null ? cmapZones[b.owner] : null;
        if (!zone || !zone.length) continue;
        const nb = launchBall(G.rng, zone);
        b.x = nb.x; b.y = nb.y; b.vx = nb.vx; b.vy = nb.vy;
      }
    }
  }
  // 方块冷却
  for (const bl of G.blocks) if (bl.cd > 0) bl.cd -= dt;
  // 受击白闪衰减
  for (const m of G.monsters) if (m.hitT > 0) m.hitT -= dt;

  // 粒子、拖尾与特效
  for (const b of G.balls) G.trails.push({ x: b.x, y: b.y, t: 0.22 });
  for (let i = G.trails.length - 1; i >= 0; i--) {
    G.trails[i].t -= dt;
    if (G.trails[i].t <= 0) G.trails.splice(i, 1);
  }
  for (let i = G.parts.length - 1; i >= 0; i--) {
    const p = G.parts[i];
    p.t -= dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 3 * dt;
    if (p.t <= 0) G.parts.splice(i, 1);
  }
  for (let i = G.fx.length - 1; i >= 0; i--) { G.fx[i].t -= dt; if (G.fx[i].t <= 0) G.fx.splice(i, 1); }

  draw();
  updateHud();
}
requestAnimationFrame(loop);

// ---------- 特效原语 ----------
function burst(x, y, color, n = 8, spd = 2.2) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, v = (0.4 + Math.random()) * spd;
    G.parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, t: 0.3 + Math.random() * 0.3, color, r: 0.05 + Math.random() * 0.06 });
  }
}
function beam(bl, m, color) {
  G.fx.push({ kind: 'beam', x1: bl.col + 0.5, y1: bl.row + 0.5, x2: m.col + 0.5, y2: Math.max(0.15, m.y), color, t: 0.15 });
}
function lightning(bl, m) {
  G.fx.push({ kind: 'bolt', x1: bl.col + 0.5, y1: bl.row + 0.5, x2: m.col + 0.5, y2: Math.max(0.15, m.y), t: 0.2 });
}
function floatText(x, y, text, color) {
  G.fx.push({ kind: 'text', x, y, text, color, t: 0.9 });
}
function flashRed() {
  G.fx.push({ kind: 'flash', color: 'rgba(244,63,94,0.35)', t: 0.3 });
}

// ---------- 精灵缓存（预渲染，替代每帧 shadowBlur，手机更流畅） ----------
const SPR = { cell: 0, towers: {}, monsters: {}, ball: null, glow: null, bg: null, wall: null, stripePat: null };
function buildSprites() {
  if (SPR.cell === cell && SPR.bg) return;
  SPR.cell = cell;
  SPR.towers = {}; SPR.monsters = {};
  for (const id of Object.keys(BLOCK_TYPES)) SPR.towers[id] = makeTowerSprite(id);
  SPR.monsters.normal = [0, 1, 2].map(v => makeMonsterSprite(false, v));
  SPR.monsters.boss = makeMonsterSprite(true, 0);
  SPR.ball = makeBallSprite();
  SPR.glow = makeGlowSprite();
  SPR.wall = makeWallSprite();
  const stripes = makeStripes();
  SPR.stripePat = ctx.createPattern(stripes, 'repeat');
  SPR.bg = makeBgSprite();
}
// 2x 超采样画布，drawImage 时缩回 1x，Retina 下依然锐利
function spriteCtx(px) {
  const c = document.createElement('canvas');
  c.width = Math.max(2, Math.ceil(px * 2)); c.height = Math.max(2, Math.ceil(px * 2));
  const g = c.getContext('2d');
  g.scale(2, 2);
  return { c, g };
}
function rr(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}
function roundRect(x, y, w, h, r) { rr(ctx, x, y, w, h, r); }

// 塔精灵：底板统一（深色圆角 + 类型色描边 + 顶缘高光），图形按类型给独立剪影
function makeTowerSprite(id) {
  const t = BLOCK_TYPES[id];
  const { c, g } = spriteCtx(cell);
  const pad = 3, w = cell - pad * 2, r = Math.max(4, cell * 0.16);
  const bgGrad = g.createLinearGradient(0, pad, 0, pad + w);
  bgGrad.addColorStop(0, '#1e293b'); bgGrad.addColorStop(1, '#0f172a');
  g.fillStyle = bgGrad;
  rr(g, pad, pad, w, w, r); g.fill();
  g.strokeStyle = 'rgba(255,255,255,0.10)'; g.lineWidth = 1;
  rr(g, pad + 1.5, pad + 1.5, w - 3, w - 3, Math.max(2, r - 1)); g.stroke();
  g.strokeStyle = t.color; g.lineWidth = 2;
  rr(g, pad, pad, w, w, r); g.stroke();
  // 类型图形
  g.save();
  g.translate(cell / 2, cell / 2);
  g.strokeStyle = t.color; g.fillStyle = t.color;
  g.lineWidth = Math.max(1.6, cell * 0.055); g.lineCap = 'round'; g.lineJoin = 'round';
  const s = cell * 0.26;
  if (id === 'archer') { // 弓 + 弦 + 箭
    g.beginPath(); g.arc(-s * 0.2, 0, s, -Math.PI / 2.6, Math.PI / 2.6); g.stroke();
    const ax = -s * 0.2;
    g.beginPath();
    g.moveTo(ax + Math.cos(-Math.PI / 2.6) * s, Math.sin(-Math.PI / 2.6) * s);
    g.lineTo(ax + Math.cos(Math.PI / 2.6) * s, Math.sin(Math.PI / 2.6) * s);
    g.stroke();
    g.beginPath();
    g.moveTo(-s * 0.7, 0); g.lineTo(s * 0.9, 0);
    g.moveTo(s * 0.9, 0); g.lineTo(s * 0.45, -s * 0.35);
    g.moveTo(s * 0.9, 0); g.lineTo(s * 0.45, s * 0.35);
    g.stroke();
  } else if (id === 'bag') { // 钱袋 + 铜钱
    g.beginPath(); g.arc(0, s * 0.15, s * 0.85, 0, Math.PI * 2); g.fill();
    g.lineWidth = Math.max(1.4, cell * 0.05);
    g.beginPath();
    g.moveTo(-s * 0.35, -s * 0.5); g.lineTo(0, -s * 0.95); g.lineTo(s * 0.35, -s * 0.5);
    g.stroke();
    g.fillStyle = 'rgba(15,23,42,0.85)';
    g.beginPath(); g.arc(0, s * 0.15, s * 0.42, 0, Math.PI * 2); g.fill();
    g.fillStyle = t.color;
    g.beginPath(); g.arc(0, s * 0.15, s * 0.22, 0, Math.PI * 2); g.fill();
  } else if (id === 'cannon') { // 炮座 + 炮管
    g.beginPath(); g.arc(0, s * 0.35, s * 0.75, 0, Math.PI * 2); g.fill();
    rr(g, -s * 0.28, -s * 1.0, s * 0.56, s * 1.3, s * 0.2); g.fill();
    g.fillStyle = 'rgba(15,23,42,0.7)';
    g.beginPath(); g.arc(0, -s * 1.0, s * 0.2, 0, Math.PI * 2); g.fill();
  } else if (id === 'ice') { // 六向雪花
    for (let i = 0; i < 6; i++) {
      const a = i * Math.PI / 3;
      g.beginPath(); g.moveTo(0, 0); g.lineTo(Math.cos(a) * s, Math.sin(a) * s); g.stroke();
      g.beginPath();
      g.moveTo(Math.cos(a) * s * 0.62, Math.sin(a) * s * 0.62);
      g.lineTo(Math.cos(a) * s * 0.62 + Math.cos(a - 0.5) * s * 0.3, Math.sin(a) * s * 0.62 + Math.sin(a - 0.5) * s * 0.3);
      g.stroke();
    }
    g.beginPath(); g.arc(0, 0, s * 0.18, 0, Math.PI * 2); g.fill();
  } else if (id === 'poison') { // 锥形毒瓶
    g.lineWidth = Math.max(1.4, cell * 0.05);
    g.beginPath();
    g.moveTo(-s * 0.26, -s * 0.95); g.lineTo(-s * 0.26, -s * 0.3);
    g.lineTo(-s * 0.8, s * 0.85); g.lineTo(s * 0.8, s * 0.85);
    g.lineTo(s * 0.26, -s * 0.3); g.lineTo(s * 0.26, -s * 0.95);
    g.stroke();
    g.beginPath();
    g.moveTo(-s * 0.55, s * 0.35); g.lineTo(s * 0.55, s * 0.35);
    g.lineTo(s * 0.8, s * 0.85); g.lineTo(-s * 0.8, s * 0.85);
    g.closePath(); g.fill();
    g.beginPath(); g.arc(0, s * 0.05, s * 0.12, 0, Math.PI * 2); g.fill();
  } else if (id === 'thor') { // 闪电
    g.beginPath();
    g.moveTo(s * 0.25, -s * 1.0); g.lineTo(-s * 0.45, s * 0.1); g.lineTo(-s * 0.02, s * 0.1);
    g.lineTo(-s * 0.3, s * 1.0); g.lineTo(s * 0.5, -s * 0.15); g.lineTo(s * 0.05, -s * 0.15);
    g.closePath(); g.fill();
  } else if (id === 'missile') { // 导弹：弹体 + 尾翼 + 尾焰
    g.beginPath();
    g.moveTo(0, -s * 1.0);
    g.quadraticCurveTo(s * 0.32, -s * 0.4, s * 0.32, s * 0.3);
    g.lineTo(-s * 0.32, s * 0.3);
    g.quadraticCurveTo(-s * 0.32, -s * 0.4, 0, -s * 1.0);
    g.closePath(); g.fill();
    g.beginPath(); // 尾翼
    g.moveTo(-s * 0.32, s * 0.1); g.lineTo(-s * 0.62, s * 0.75); g.lineTo(-s * 0.32, s * 0.5);
    g.moveTo(s * 0.32, s * 0.1); g.lineTo(s * 0.62, s * 0.75); g.lineTo(s * 0.32, s * 0.5);
    g.closePath(); g.fill();
    g.fillStyle = 'rgba(251,146,60,0.9)'; // 尾焰
    g.beginPath();
    g.moveTo(-s * 0.2, s * 0.42); g.lineTo(0, s * 1.05); g.lineTo(s * 0.2, s * 0.42);
    g.closePath(); g.fill();
  } else if (id === 'medic') { // 医疗站：圆底 + 十字
    g.beginPath(); g.arc(0, 0, s * 0.85, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#fff';
    const w = s * 0.24;
    rr(g, -w / 2, -s * 0.55, w, s * 1.1, w * 0.4); g.fill();
    rr(g, -s * 0.55, -w / 2, s * 1.1, w, w * 0.4); g.fill();
  }
  g.restore();
  return c;
}

// 怪物精灵：Q版哥布林——绿皮大头、招风大耳、橙瞳獠牙、棕色皮甲；BOSS 猩红
const MONSTER_PALETTES = [
  { base: '#9ccc65', shade: '#7cb342', deep: '#558b2f', line: '#2e4d1f' }, // 经典绿
  { base: '#5eead4', shade: '#14b8a6', deep: '#0f766e', line: '#134e4a' }, // 幽潭青
  { base: '#d9f99d', shade: '#a3e635', deep: '#4d7c0f', line: '#1a2e05' }, // 嫩芽绿
];
const BOSS_PALETTE = { base: '#fda4af', shade: '#f43f5e', deep: '#be123c', line: '#4c0519' };
function makeMonsterSprite(boss, variant) {
  const size = Math.ceil(cell * (boss ? 0.9 : 0.78));
  const { c, g } = spriteCtx(size);
  const cx = size / 2, cy = size * 0.52, R = size * 0.28;
  const P = boss ? BOSS_PALETTE : MONSTER_PALETTES[variant % MONSTER_PALETTES.length];
  const lw = Math.max(2, size * 0.055); // 纸片感粗描边
  g.lineJoin = 'round'; g.lineCap = 'round';

  // 身体：棕色皮甲小身子（画在头后面）
  const bw = R * 1.05;
  g.beginPath();
  g.moveTo(cx - bw * 0.55, cy + R * 0.6);
  g.lineTo(cx + bw * 0.55, cy + R * 0.6);
  g.lineTo(cx + bw * 0.72, cy + R * 1.85);
  g.lineTo(cx - bw * 0.72, cy + R * 1.85);
  g.closePath();
  g.fillStyle = '#795548'; g.fill();
  g.strokeStyle = P.line; g.lineWidth = lw * 0.7; g.stroke();
  // 皮甲交叉绑带
  g.strokeStyle = '#deb887'; g.lineWidth = lw * 0.45;
  g.beginPath(); g.moveTo(cx - R * 0.26, cy + R * 0.8); g.lineTo(cx + R * 0.26, cy + R * 1.4); g.stroke();
  g.beginPath(); g.moveTo(cx + R * 0.26, cy + R * 0.8); g.lineTo(cx - R * 0.26, cy + R * 1.4); g.stroke();

  // 招风大耳：尖耳平涂 + 内耳分格
  for (const dir of [-1, 1]) {
    g.beginPath();
    g.moveTo(cx + dir * R * 0.72, cy - R * 0.15);
    g.lineTo(cx + dir * R * 1.8, cy - R * 0.8);
    g.lineTo(cx + dir * R * 1.5, cy + R * 0.6);
    g.closePath();
    g.fillStyle = P.base; g.fill();
    g.strokeStyle = P.line; g.lineWidth = lw * 0.7; g.stroke();
    g.beginPath();
    g.moveTo(cx + dir * R * 0.88, cy - R * 0.12);
    g.lineTo(cx + dir * R * 1.5, cy - R * 0.58);
    g.lineTo(cx + dir * R * 1.32, cy + R * 0.32);
    g.closePath();
    g.fillStyle = '#f8b195'; g.fill();
  }

  // 头：大头团子，平涂 + 硬边阴影分格
  const headPath = () => {
    g.beginPath();
    g.ellipse(cx, cy, R * 0.98, R * 0.95, 0, 0, Math.PI * 2);
  };
  headPath(); g.fillStyle = P.base; g.fill();
  g.save(); headPath(); g.clip();
  g.fillStyle = P.shade;
  g.beginPath(); g.ellipse(cx + R * 0.5, cy + R * 0.72, R * 1.1, R * 0.8, 0, 0, Math.PI * 2); g.fill();
  g.restore();
  headPath(); g.strokeStyle = P.line; g.lineWidth = lw; g.stroke();

  // 深色乱毛盖
  g.beginPath();
  g.moveTo(cx - R * 0.95, cy - R * 0.12);
  g.quadraticCurveTo(cx - R * 1.05, cy - R * 1.2, cx, cy - R * 1.18);
  g.quadraticCurveTo(cx + R * 1.05, cy - R * 1.2, cx + R * 0.95, cy - R * 0.12);
  g.quadraticCurveTo(cx + R * 0.55, cy - R * 0.6, cx + R * 0.2, cy - R * 0.38);
  g.quadraticCurveTo(cx - R * 0.3, cy - R * 0.75, cx - R * 0.62, cy - R * 0.3);
  g.closePath();
  g.fillStyle = boss ? '#7f1d1d' : '#33691e'; g.fill();
  g.strokeStyle = P.line; g.lineWidth = lw * 0.6; g.stroke();

  // Q版大眼：白底 + 橙瞳 + 双高光，短怒眉
  const ey = cy - R * 0.02;
  for (const dir of [-1, 1]) {
    g.fillStyle = '#fff';
    g.beginPath(); g.ellipse(cx + dir * R * 0.36, ey, R * 0.26, R * 0.3, 0, 0, Math.PI * 2); g.fill();
    g.strokeStyle = P.line; g.lineWidth = lw * 0.6; g.stroke();
    g.fillStyle = '#f59e0b';
    g.beginPath(); g.arc(cx + dir * R * 0.36, ey + R * 0.04, R * 0.15, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#1c1917';
    g.beginPath(); g.arc(cx + dir * R * 0.36, ey + R * 0.05, R * 0.09, 0, Math.PI * 2); g.fill();
    g.fillStyle = 'rgba(255,255,255,0.95)';
    g.beginPath(); g.arc(cx + dir * R * 0.3, ey - R * 0.06, R * 0.055, 0, Math.PI * 2); g.fill();
    g.beginPath(); g.arc(cx + dir * R * 0.42, ey + R * 0.12, R * 0.03, 0, Math.PI * 2); g.fill();
  }
  g.strokeStyle = P.line; g.lineWidth = lw * 0.9;
  for (const dir of [-1, 1]) {
    g.beginPath();
    g.moveTo(cx + dir * R * 0.14, ey - R * 0.38);
    g.lineTo(cx + dir * R * 0.56, ey - R * 0.52);
    g.stroke();
  }

  // 鼻子 + 嘴 + 小獠牙
  g.fillStyle = P.shade;
  g.beginPath(); g.ellipse(cx, ey + R * 0.34, R * 0.09, R * 0.07, 0, 0, Math.PI * 2); g.fill();
  const my = cy + R * 0.46;
  g.strokeStyle = P.line; g.lineWidth = lw * 0.7;
  g.beginPath(); g.arc(cx, my - R * 0.08, R * 0.26, 0.3, Math.PI - 0.3); g.stroke();
  g.fillStyle = '#fff';
  for (const dir of [-1, 1]) {
    g.beginPath();
    g.moveTo(cx + dir * R * 0.16 - R * 0.05, my - R * 0.04);
    g.lineTo(cx + dir * R * 0.16, my + R * 0.12);
    g.lineTo(cx + dir * R * 0.16 + R * 0.05, my - R * 0.04);
    g.closePath(); g.fill();
  }
  return c;
}

// 弹珠：暖金渐变 + 高光点
function makeBallSprite() {
  const d = Math.ceil(BALL_R() * cell * 2) + 4;
  const { c, g } = spriteCtx(d);
  const cx = d / 2, r = BALL_R() * cell;
  const grad = g.createRadialGradient(cx - r * 0.35, cx - r * 0.4, r * 0.15, cx, cx, r);
  grad.addColorStop(0, '#fffbeb'); grad.addColorStop(0.55, '#fcd34d'); grad.addColorStop(1, '#d97706');
  g.fillStyle = grad;
  g.beginPath(); g.arc(cx, cx, r, 0, Math.PI * 2); g.fill();
  g.strokeStyle = 'rgba(120,53,15,0.8)'; g.lineWidth = 1;
  g.stroke();
  g.fillStyle = 'rgba(255,255,255,0.9)';
  g.beginPath(); g.arc(cx - r * 0.35, cx - r * 0.45, r * 0.22, 0, Math.PI * 2); g.fill();
  return c;
}
// 弹珠光晕（预渲染，替代每帧 shadowBlur）
function makeGlowSprite() {
  const d = Math.ceil(BALL_R() * cell * 6);
  const { c, g } = spriteCtx(d);
  const cx = d / 2;
  const grad = g.createRadialGradient(cx, cx, 0, cx, cx, cx);
  grad.addColorStop(0, 'rgba(251,191,36,0.5)');
  grad.addColorStop(0.4, 'rgba(251,191,36,0.16)');
  grad.addColorStop(1, 'rgba(251,191,36,0)');
  g.fillStyle = grad; g.fillRect(0, 0, d, d);
  return c;
}
// 墙格：石砖 + 顶缘高光
function makeWallSprite() {
  const { c, g } = spriteCtx(cell);
  g.fillStyle = '#334155';
  g.fillRect(0, 0, cell, cell);
  g.strokeStyle = 'rgba(15,23,42,0.9)'; g.lineWidth = 1.5;
  g.beginPath();
  g.moveTo(0, cell * 0.5); g.lineTo(cell, cell * 0.5);
  g.moveTo(cell * 0.5, 0); g.lineTo(cell * 0.5, cell * 0.5);
  g.moveTo(cell * 0.25, cell * 0.5); g.lineTo(cell * 0.25, cell);
  g.moveTo(cell * 0.75, cell * 0.5); g.lineTo(cell * 0.75, cell);
  g.stroke();
  g.strokeStyle = 'rgba(226,232,240,0.35)'; g.lineWidth = 1;
  g.beginPath(); g.moveTo(0, 1); g.lineTo(cell, 1); g.stroke();
  return c;
}
// 漏怪警戒条：红黑斜纹
function makeStripes() {
  const h = Math.max(5, Math.round(cell * 0.14));
  const c = document.createElement('canvas');
  c.width = 24; c.height = h;
  const g = c.getContext('2d');
  g.fillStyle = 'rgba(244,63,94,0.5)';
  g.fillRect(0, 0, 24, h);
  g.fillStyle = 'rgba(15,23,42,0.9)';
  for (let x = -h * 2; x < 24 + h * 2; x += h * 2) {
    g.beginPath();
    g.moveTo(x, h); g.lineTo(x + h, 0); g.lineTo(x + h * 2, 0); g.lineTo(x + h, h);
    g.closePath(); g.fill();
  }
  return c;
}
// 背景：渐变 + 星点 + 暗角（预渲染一次）
function makeBgSprite() {
  const w = cell * MC(), h = cell * MR();
  const c = document.createElement('canvas');
  c.width = Math.max(2, w); c.height = Math.max(2, h);
  const g = c.getContext('2d');
  const bg = g.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, '#0d1330'); bg.addColorStop(1, '#151d3d');
  g.fillStyle = bg; g.fillRect(0, 0, w, h);
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  g.fillStyle = 'rgba(148,163,184,0.35)';
  for (let i = 0; i < Math.round(w * h / 9000); i++) {
    g.fillRect(rnd() * w, rnd() * h, 1.5, 1.5);
  }
  const vg = g.createRadialGradient(w / 2, h * 0.42, Math.min(w, h) * 0.3, w / 2, h * 0.5, Math.max(w, h) * 0.75);
  vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,0.4)');
  g.fillStyle = vg; g.fillRect(0, 0, w, h);
  return c;
}

// 星级角标：小五角星
function drawStar(x, y, r) {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + i * Math.PI / 5;
    const rad = i % 2 === 0 ? r : r * 0.45;
    const px = x + Math.cos(a) * rad, py = y + Math.sin(a) * rad;
    if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fillStyle = '#fbbf24';
  ctx.fill();
  ctx.strokeStyle = 'rgba(120,53,15,0.9)'; ctx.lineWidth = 0.8; ctx.stroke();
}

// ---------- 渲染 ----------
function draw() {
  const w = cell * MC(), h = cell * MR();
  ctx.clearRect(0, 0, w, h);
  if (G.screen === 'menu') return;
  buildSprites();

  // 背景（预渲染：渐变 + 星点 + 暗角）
  ctx.drawImage(SPR.bg, 0, 0, w, h);

  // 棋盘格 + 网格（低对比，不抢主体）
  ctx.fillStyle = 'rgba(148,163,184,0.045)';
  for (let c = 0; c < MC(); c++) for (let r2 = 0; r2 < MR(); r2++) {
    if ((c + r2) % 2 === 0) ctx.fillRect(c * cell, r2 * cell, cell, cell);
  }
  ctx.strokeStyle = 'rgba(148,163,184,0.08)'; ctx.lineWidth = 1;
  for (let c = 1; c < MC(); c++) { ctx.beginPath(); ctx.moveTo(c * cell, 0); ctx.lineTo(c * cell, h); ctx.stroke(); }
  for (let r2 = 1; r2 < MR(); r2++) { ctx.beginPath(); ctx.moveTo(0, r2 * cell); ctx.lineTo(w, r2 * cell); ctx.stroke(); }

  // 自定义地图：塔区高亮 + 石砖墙 + 玩家位 + 带箭头的路径
  if (G.cmap) {
    if (G.cmap.towerCells && G.cmap.towerCells.length) {
      ctx.fillStyle = 'rgba(74,222,128,0.08)';
      ctx.strokeStyle = 'rgba(74,222,128,0.3)'; ctx.lineWidth = 1;
      for (const [c, r2] of G.cmap.towerCells) {
        ctx.fillRect(c * cell + 2, r2 * cell + 2, cell - 4, cell - 4);
        ctx.strokeRect(c * cell + 2, r2 * cell + 2, cell - 4, cell - 4);
      }
    }
    if (G.cmap.walls && G.cmap.walls.length) {
      for (const [c, r2] of G.cmap.walls) ctx.drawImage(SPR.wall, c * cell, r2 * cell, cell, cell);
    }
    if (G.cmap.playerAreas && G.cmap.playerAreas.length) {
      // 玩家区域：每人一种颜色的半透明底 + 编号，球只在自己颜色的区域里弹
      const PCOLORS = ['#38bdf8', '#f472b6', '#a78bfa', '#fb923c', '#4ade80', '#facc15', '#f43f5e', '#2dd4bf'];
      ctx.font = `bold ${cell * 0.26}px sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      G.cmap.playerAreas.forEach((area, i) => {
        if (!Array.isArray(area) || !area.length) return;
        const col = PCOLORS[i % PCOLORS.length];
        ctx.fillStyle = col + '30'; ctx.strokeStyle = col + '88'; ctx.lineWidth = 1.5;
        let first = null;
        for (const [c, r2] of area) {
          if (!first || r2 < first[1] || (r2 === first[1] && c < first[0])) first = [c, r2];
          ctx.fillRect(c * cell + 1, r2 * cell + 1, cell - 2, cell - 2);
          ctx.strokeRect(c * cell + 1, r2 * cell + 1, cell - 2, cell - 2);
        }
        ctx.fillStyle = col;
        ctx.fillText('P' + (i + 1), (first[0] + 0.5) * cell, (first[1] + 0.5) * cell);
      });
    } else if (G.cmap.players && G.cmap.players.length) {
      const PCOLORS = ['#38bdf8', '#f472b6', '#a78bfa', '#fb923c', '#4ade80', '#facc15', '#f43f5e', '#2dd4bf'];
      ctx.font = `bold ${cell * 0.26}px sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      G.cmap.players.forEach(([c, r2], i) => {
        const px = (c + 0.5) * cell, py = (r2 + 0.5) * cell;
        ctx.fillStyle = 'rgba(15,23,42,0.85)';
        ctx.beginPath(); ctx.arc(px, py, cell * 0.3, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = PCOLORS[i % PCOLORS.length]; ctx.lineWidth = 2.5; ctx.stroke();
        ctx.fillStyle = PCOLORS[i % PCOLORS.length];
        ctx.fillText('P' + (i + 1), px, py);
      });
    }
    const P = G.cmap.path;
    ctx.strokeStyle = 'rgba(251,191,36,0.5)'; ctx.lineWidth = 3; ctx.setLineDash([6, 5]);
    ctx.beginPath();
    ctx.moveTo((P[0][0] + 0.5) * cell, (P[0][1] + 0.5) * cell);
    for (let i = 1; i < P.length; i++) ctx.lineTo((P[i][0] + 0.5) * cell, (P[i][1] + 0.5) * cell);
    ctx.stroke(); ctx.setLineDash([]);
    // 路径方向箭头
    ctx.fillStyle = 'rgba(251,191,36,0.85)';
    const as = Math.max(3.5, cell * 0.11);
    for (let i = 0; i < P.length - 1; i++) {
      const [x1, y1] = P[i], [x2, y2] = P[i + 1];
      const segLen = Math.max(0.001, Math.hypot(x2 - x1, y2 - y1));
      const n = Math.max(1, Math.round(segLen));
      const ang = Math.atan2(y2 - y1, x2 - x1);
      for (let k = 0.5; k < n; k += 1) {
        const t = k / segLen;
        const px = (x1 + (x2 - x1) * t + 0.5) * cell, py = (y1 + (y2 - y1) * t + 0.5) * cell;
        ctx.save(); ctx.translate(px, py); ctx.rotate(ang);
        ctx.beginPath(); ctx.moveTo(as, 0); ctx.lineTo(-as * 0.75, -as * 0.9); ctx.lineTo(-as * 0.75, as * 0.9);
        ctx.closePath(); ctx.fill();
        ctx.restore();
      }
    }
    // 起点（绿）与终点（红）
    ctx.font = `${cell * 0.4}px serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('🚪', (P[0][0] + 0.5) * cell, (P[0][1] + 0.5) * cell);
    ctx.fillText('🏠', (P[P.length - 1][0] + 0.5) * cell, (P[P.length - 1][1] + 0.5) * cell);
  }

  // 底线：警戒斜纹
  const stripeH = Math.max(5, Math.round(cell * 0.14));
  ctx.fillStyle = SPR.stripePat;
  ctx.fillRect(0, h - stripeH, w, stripeH);

  // 方块（预渲染精灵 + 星级 + 冷却）
  for (const bl of G.blocks) {
    const x = bl.col * cell, y = bl.row * cell;
    const sel = G.sel && G.sel.kind === 'block' && G.sel.ref === bl;
    if (sel) {
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 2.5;
      rr(ctx, x + 1.5, y + 1.5, cell - 3, cell - 3, Math.max(4, cell * 0.16));
      ctx.stroke();
    }
    ctx.drawImage(SPR.towers[bl.type], x, y, cell, cell);
    for (let s = 0; s < bl.star; s++) drawStar(x + cell - 9 - s * 9, y + 9, 3.4);
    if (bl.cd > 0) {
      ctx.fillStyle = 'rgba(255,255,255,0.16)';
      rr(ctx, x + 3, y + 3, cell - 6, (cell - 6) * (bl.cd / BLOCK_COOLDOWN), 6);
      ctx.fill();
    }
  }

  // 怪物：贴地阴影 + 呼吸挤压 + 受击白闪 + 血条
  for (const m of G.monsters) {
    const x = m.col * cell + cell / 2, y = m.y * cell;
    const r = cell * (m.boss ? 0.38 : 0.3);
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.beginPath(); ctx.ellipse(x, y + r * 1.05, r * 0.75, r * 0.22, 0, 0, Math.PI * 2); ctx.fill();
    const wob = 1 + 0.05 * Math.sin(G.time * 10 + (m.seed || 0));
    const vlist = m.boss ? [SPR.monsters.boss] : SPR.monsters.normal;
    const spr = vlist[Math.floor(((m.seed || 0) / (Math.PI * 2)) * vlist.length) % vlist.length];
    const dsz = cell * (m.boss ? 0.9 : 0.78);
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(1 / wob, wob);
    ctx.drawImage(spr, -dsz / 2, -dsz / 2, dsz, dsz);
    if ((m.hitT || 0) > 0) {
      ctx.fillStyle = `rgba(255,255,255,${Math.min(0.75, m.hitT / 0.12 * 0.75)})`;
      ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
    if ((m.slowT || 0) > 0) {
      ctx.strokeStyle = '#7dd3fc'; ctx.lineWidth = 2; ctx.setLineDash([3, 3]);
      ctx.beginPath(); ctx.arc(x, y, r + 3, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
    }
    const bw = cell * 0.7, ratio = Math.max(0, m.hp / m.maxHp);
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    rr(ctx, x - bw / 2, y - r - 9, bw, 4.5, 2); ctx.fill();
    ctx.fillStyle = ratio > 0.5 ? '#4ade80' : ratio > 0.25 ? '#facc15' : '#f43f5e';
    if (ratio > 0) { rr(ctx, x - bw / 2, y - r - 9, Math.max(2, bw * ratio), 4.5, 2); ctx.fill(); }
  }

  // 弹珠拖尾
  for (const p of G.trails) {
    const k = p.t / 0.22;
    ctx.globalAlpha = k * 0.3;
    ctx.fillStyle = '#fcd34d';
    ctx.beginPath(); ctx.arc(p.x * cell, p.y * cell, BALL_R() * cell * k * 0.8, 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalAlpha = 1;

  // 球（光晕 + 精灵）
  for (const b of G.balls) {
    const bx = b.x * cell, by = b.y * cell;
    const gs = SPR.glow.width / 2, bs = SPR.ball.width / 2;
    ctx.drawImage(SPR.glow, bx - gs / 2, by - gs / 2, gs, gs);
    ctx.drawImage(SPR.ball, bx - bs / 2, by - bs / 2, bs, bs);
  }

  // 粒子
  for (const p of G.parts) {
    ctx.globalAlpha = Math.min(1, p.t * 3);
    ctx.fillStyle = p.color;
    ctx.beginPath(); ctx.arc(p.x * cell, p.y * cell, p.r * cell, 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalAlpha = 1;

  // 特效
  for (const f of G.fx) {
    if (f.kind === 'beam') {
      const a = f.t / 0.15;
      ctx.globalAlpha = a * 0.35; ctx.strokeStyle = f.color; ctx.lineWidth = 6;
      ctx.beginPath(); ctx.moveTo(f.x1 * cell, f.y1 * cell); ctx.lineTo(f.x2 * cell, f.y2 * cell); ctx.stroke();
      ctx.globalAlpha = a; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.moveTo(f.x1 * cell, f.y1 * cell); ctx.lineTo(f.x2 * cell, f.y2 * cell); ctx.stroke();
    } else if (f.kind === 'bolt') {
      ctx.strokeStyle = '#c084fc'; ctx.lineWidth = 3; ctx.globalAlpha = f.t / 0.2;
      ctx.beginPath();
      const x1 = f.x1 * cell, y1 = f.y1 * cell, x2 = f.x2 * cell, y2 = f.y2 * cell;
      ctx.moveTo(x1, y1);
      for (let i = 1; i <= 4; i++) {
        const tt = i / 4;
        ctx.lineTo(x1 + (x2 - x1) * tt + (Math.random() - 0.5) * 10, y1 + (y2 - y1) * tt);
      }
      ctx.stroke();
    } else if (f.kind === 'text') {
      ctx.globalAlpha = Math.min(1, f.t * 2);
      ctx.fillStyle = f.color; ctx.font = `bold ${cell * 0.28}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillText(f.text, f.x * cell, (f.y - (0.9 - f.t) * 0.8) * cell);
    } else if (f.kind === 'flash') {
      ctx.globalAlpha = f.t / 0.3;
      ctx.fillStyle = f.color; ctx.fillRect(0, 0, w, h);
    }
    ctx.globalAlpha = 1;
  }
}
// BALL_R 是常量，包一层函数避免与局部变量冲突
function BALL_R() { return 0.18; }


// ---------- 提示 ----------
let toastTimer = null;
function toast(msg, dur = 1800) {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), dur);
}

// ---------- 开始 / 结束 ----------
function resetGame() {
  G.life = START_LIFE; G.gold = START_GOLD; G.wave = 0;
  G.blocks = []; G.balls = []; G.monsters = []; G.parts = []; G.fx = []; G.trails = [];
  G.pending = []; G.sel = null; G.kills = 0; G.dmgDealt = {};
  G.mp.over = false; G.mp.oppLife = null;
  // 开局发球：自定义地图画了玩家位置时，每人一颗、只在各自区域内随机出现；经典模式按 START_BALLS
  // （2026-12-04 修复：单球改动后 balls 被清空无人补，游戏无球可玩）
  // 合作模式：只发自己那颗球，队友的球队友自己发
  if (cmapZones.length) {
    const idxs = G.mp.coop ? [G.mp.myIdx] : cmapZones.map((_, i) => i);
    G.balls = idxs.map(i => { const nb = launchBall(G.rng, cmapZones[i]); nb.owner = i; return nb; });
  } else {
    for (let i = 0; i < START_BALLS; i++) G.balls.push(launchBall(G.rng));
  }
  // 开局送一个弓手：画了玩家区域的图放自己区域第一格（球撞得到）；
  // 其余自定义图放第一个塔区格；经典模式放底行中间
  const starterZone = G.mp.coop ? (cmapZones[G.mp.myIdx] || null) : (cmapZones.length ? cmapZones[0] : null);
  const spot = starterZone && starterZone.length
    ? { col: starterZone[0][0], row: starterZone[0][1] }
    : G.cmap && G.cmap.towerCells && G.cmap.towerCells.length
      ? { col: G.cmap.towerCells[0][0], row: G.cmap.towerCells[0][1] }
      : { col: 2, row: 5 };
  G.blocks.push({ ...spot, type: 'archer', rarity: 0, star: 1, cd: 0 });
  if (G.mp.coop) mpSend({ t: 'place', col: spot.col, row: spot.row, type: 'archer', rarity: 0, star: 1 });
  G.reposT = 0;
  updateHud();
}
function startGame() {
  resetGame();
  G.screen = 'playing';
  menuEl.classList.add('hide');
  resultEl.classList.add('hide');
  resize();
  toast('🎯 点击【抽卡】获得方块，球撞到方块就会发动攻击！', 3500);
  // 合作模式队友端的第一波由房主消息驱动，不本地触发
  if (!(G.mp.coop && !G.mp.isHost)) setTimeout(() => startWave(1), 1200);
}
function finish(win) {
  G.screen = 'result';
  if (G.cmap) {
    // 自定义图成绩单独存，不污染经典模式纪录
    G.save.custom = G.save.custom || { wins: 0, kills: 0 };
    if (win) G.save.custom.wins++;
    G.save.custom.kills += G.kills;
  } else {
    G.save.bestWave = Math.max(G.save.bestWave, G.wave);
    if (win) G.save.wins++;
  }
  writeSave();
  if (G.mp.on && !G.mp.over) {
    G.mp.over = true;
    if (G.mp.coop) {
      // 合作：胜负由房主判定并通知队友
      if (G.mp.isHost) mpSend({ t: 'end', win });
    } else {
      mpSend(win ? { t: 'win' } : { t: 'lose' });
    }
  }
  SFX[win ? 'win' : 'lose']();
  const best = Object.entries(G.blocks).length
    ? [...G.blocks].sort((a, b) => (G.dmgDealt[b.type] || 0) - (G.dmgDealt[a.type] || 0))[0]
    : null;
  $('resTitle').textContent = win ? '🏆 通关胜利！' : '💀 基地失守';
  $('resTitle').style.color = win ? '#fbbf24' : '#f43f5e';
  $('resSub').textContent = G.cmap ? `自定义地图「${G.cmap.name}」` : '经典 15 波';
  $('resStats').innerHTML = `
    <div>到达波次：<b>${G.wave}/${WAVES_TOTAL}</b></div>
    <div>击杀数：<b>${G.kills}</b></div>
    <div>历史最高波次：<b>${G.save.bestWave}</b> · 通关 <b>${G.save.wins}</b> 次 · 累计击杀 <b>${G.save.kills}</b></div>
    ${G.mp.coop ? '<div>🤝 合作模式 · 与队友共守一片地图</div>' : G.mp.on ? `<div>对手生命：<b>${G.mp.oppLife ?? '?'}</b></div>` : ''}`;
  resultEl.classList.remove('hide');
}
$('startBtn').onclick = () => { SFX.click(); G.mp.on = false; G.cmap = null; refreshCmapZones(); startGame(); };
// 自定义关卡：从 localStorage 读编辑器传来的地图
$('customBtn').onclick = () => {
  SFX.click();
  try {
    const raw = localStorage.getItem('bhero_custom_map');
    if (!raw) { toast('还没有地图数据，请先在地图编辑器里画一张并点「试玩」', 2600); return; }
    const data = JSON.parse(raw);
    const err = validateMap(data);
    if (err) { toast('地图数据有问题：' + err, 2600); return; }
    G.mp.on = false;
    G.cmap = data;
    refreshCmapZones();
    startGame();
    toast(`🗺 自定义「${data.name}」：怪物沿黄线走，绿格才能摆塔`, 3200);
  } catch (e) { toast('地图数据读取失败', 2000); }
};
$('restartBtn').onclick = () => {
  SFX.click();
  if (G.mp.on) {
    if (G.mp.coop && !G.mp.isHost) { toast('合作模式由房主点「再来一局」', 2200); return; }
    if (G.mp.coop) {
      // 合作重开：房主发新种子，两人同步重开
      const seed = (Date.now() & 0xffffffff) >>> 0;
      mpSend({ t: 'restart', seed });
      G.rng = createRng(seed);
    } else {
      mpLeave();
    }
  }
  startGame(); // cmap 保留：自定义图再来一局还是同一张图
};
$('menuBtn').onclick = () => {
  SFX.click();
  if (G.mp.on) mpLeave();
  G.cmap = null;
  G.screen = 'menu';
  resultEl.classList.add('hide');
  menuEl.classList.remove('hide');
};

// ---------- 联机 1V1 / 合作（MQTT） ----------
// 内置合作地图（用户 2026-12-05 提供）：7×13，一条路，上下各一块玩家区域
const COOP_MAP = {"v":1,"name":"合作地图","cols":7,"rows":13,"path":[[0,0],[0,1],[0,2],[0,3],[0,4],[0,5],[0,6],[1,6],[6,6],[6,12]],"towerCells":[[1,0],[2,0],[3,0],[4,0],[5,0],[6,0],[6,1],[5,1],[4,1],[3,1],[2,1],[1,1],[1,2],[2,2],[3,2],[4,2],[5,2],[6,2],[6,3],[5,3],[4,3],[3,3],[2,3],[1,3],[1,4],[2,4],[3,4],[4,4],[5,4],[6,4],[0,12],[1,12],[2,12],[3,12],[4,12],[5,12],[5,11],[4,11],[3,11],[2,11],[1,11],[0,11],[0,10],[1,10],[2,10],[3,10],[4,10],[5,10],[5,9],[4,9],[3,9],[2,9],[1,9],[0,9],[0,8],[1,8],[2,8],[3,8],[4,8],[5,8],[1,5],[2,5],[3,5],[4,5],[5,5],[6,5],[0,7],[1,7],[2,7],[3,7],[4,7],[5,7]],"walls":[],"players":[],"playerAreas":[[[0,7],[1,7],[2,7],[3,7],[4,7],[5,8],[5,7],[4,8],[3,8],[2,8],[1,8],[0,8],[0,9],[1,9],[2,9],[3,9],[4,9],[5,9],[5,10],[4,10],[3,10],[2,10],[1,10],[0,10],[0,11],[1,11],[2,11],[3,11],[4,11],[5,11],[5,12],[4,12],[3,12],[2,12],[1,12],[0,12]],[[1,0],[2,0],[3,0],[4,0],[5,0],[6,0],[6,1],[6,2],[5,2],[5,1],[4,1],[3,1],[2,1],[1,1],[1,2],[1,3],[2,3],[3,3],[3,2],[4,2],[2,2],[4,3],[5,3],[6,3],[6,4],[5,4],[4,4],[3,4],[2,4],[1,4],[1,5],[2,5],[3,5],[4,5],[5,5],[6,5]]]};
// 本端标识：MQTT 订阅会收到自己发的消息，靠它过滤回声
const MY_ID = Math.random().toString(36).slice(2, 12);
function mpConnect(room, onMsg) {
  return new Promise((resolve, reject) => {
    if (typeof mqtt === 'undefined') { reject(new Error('联机组件未加载')); return; }
    const client = mqtt.connect('wss://broker-cn.emqx.io:8084/mqtt', {
      clientId: 'bhero_' + Math.random().toString(36).slice(2, 10),
      keepalive: 30, reconnectPeriod: 2000,
    });
    client.on('connect', () => {
      client.subscribe('bhero/' + room, () => resolve(client));
    });
    client.on('message', (topic, payload) => {
      try { onMsg(JSON.parse(payload.toString())); } catch (e) {}
    });
    client.on('error', reject);
    setTimeout(() => reject(new Error('连接超时')), 8000);
  });
}
function mpSend(o) {
  if (G.mp.client && G.mp.on) G.mp.client.publish('bhero/' + G.mp.room, JSON.stringify({ ...o, from: MY_ID }));
}
function mpLeave() {
  mpSend({ t: 'leave' });
  try { G.mp.client && G.mp.client.end(true); } catch (e) {}
  G.mp = { on: false, room: '', isHost: false, oppLife: null, client: null, over: false, coop: false, myIdx: 0, coopMap: null, snapT: 0, started: false };
}
$('mpCreateBtn').onclick = async () => {
  SFX.click();
  const room = Math.random().toString(36).slice(2, 6).toUpperCase();
  try {
    const client = await mpConnect(room, mpOnMsg);
    G.mp = { on: true, room, isHost: true, oppLife: null, client, over: false, coop: false, myIdx: 0, coopMap: null, snapT: 0, started: false };
    $('mpStatus').textContent = `房间码 ${room} · 等待对手加入…`;
    mpSend({ t: 'hello', host: true });
  } catch (e) { $('mpStatus').textContent = '联机失败：' + e.message; }
};
// 合作房间：优先用编辑器最近试玩的图（需≥2块玩家区域），否则用内置合作地图
$('coopCreateBtn').onclick = async () => {
  SFX.click();
  let map = null;
  try {
    const raw = localStorage.getItem('bhero_custom_map');
    if (raw) {
      const d = JSON.parse(raw);
      if (!validateMap(d) && Array.isArray(d.playerAreas) && d.playerAreas.length >= 2) map = d;
    }
  } catch (e) {}
  if (!map) map = COOP_MAP;
  const room = Math.random().toString(36).slice(2, 6).toUpperCase();
  try {
    const client = await mpConnect(room, mpOnMsg);
    G.mp = { on: true, room, isHost: true, oppLife: null, client, over: false, coop: true, myIdx: 0, coopMap: map, snapT: 0, started: false };
    $('mpStatus').textContent = `合作房间 ${room} ·「${map.name}」· 把房间码发给好友，点「加入」`;
    mpSend({ t: 'hello', host: true, coop: true });
  } catch (e) { $('mpStatus').textContent = '联机失败：' + e.message; }
};
$('mpJoinBtn').onclick = async () => {
  SFX.click();
  const room = ($('mpRoom').value || '').trim().toUpperCase();
  if (!room) { $('mpStatus').textContent = '先输入房间码'; return; }
  try {
    const client = await mpConnect(room, mpOnMsg);
    G.mp = { on: true, room, isHost: false, oppLife: null, client, over: false, coop: false, myIdx: 0, coopMap: null, snapT: 0, started: false };
    mpSend({ t: 'join' });
    $('mpStatus').textContent = `已加入 ${room}，等待开始…`;
  } catch (e) { $('mpStatus').textContent = '联机失败：' + e.message; }
};
function mpOnMsg(msg) {
  if (msg.from === MY_ID) return; // 自己发的回声，忽略
  if ((msg.t === 'hello' || msg.t === 'join') && G.mp.isHost && !G.mp.started) {
    // 对手/队友到了：发种子（合作再发地图）并开局
    G.mp.started = true;
    const seed = (Date.now() & 0xffffffff) >>> 0;
    if (G.mp.coop) {
      mpSend({ t: 'coop', map: G.mp.coopMap, seed });
      G.cmap = G.mp.coopMap; refreshCmapZones();
    } else {
      mpSend({ t: 'seed', seed });
    }
    G.rng = createRng(seed);
    $('mpStatus').textContent = G.mp.coop ? '队友已加入！' : '对手已加入！';
    setTimeout(startGame, 600);
  } else if (msg.t === 'seed') {
    G.rng = createRng(msg.seed);
    setTimeout(startGame, 600);
  } else if (msg.t === 'coop') {
    G.mp.coop = true; G.mp.myIdx = 1;
    G.cmap = msg.map; refreshCmapZones();
    G.rng = createRng(msg.seed);
    $('mpStatus').textContent = '已加入合作房间！';
    setTimeout(startGame, 600);
  } else if (msg.t === 'life' && !G.mp.coop) {
    G.mp.oppLife = msg.v;
    if (msg.v <= 0 && !G.mp.over) { G.mp.over = true; finish(true); }
  } else if (msg.t === 'win' && !G.mp.coop && !G.mp.over) {
    G.mp.over = true; finish(false);
  } else if (msg.t === 'lose' && !G.mp.coop && !G.mp.over) {
    G.mp.over = true; finish(true);
  } else if (msg.t === 'end' && G.mp.coop && !G.mp.isHost) {
    if (!G.mp.over) { G.mp.over = true; finish(msg.win); }
  } else if (msg.t === 'wave' && G.mp.coop && !G.mp.isHost) {
    startWave(msg.w, true);
  } else if (msg.t === 'ms' && G.mp.coop && !G.mp.isHost) {
    coopApplySnapshot(msg);
  } else if (msg.t === 'gold' && G.mp.coop && !G.mp.isHost) {
    G.gold += msg.v; SFX.gold(); updateHud();
  } else if (msg.t === 'place' && G.mp.coop) {
    // 队友摆的塔：本地放一个影子塔，看得见但不由自己结算攻击
    if (!G.blocks.some(b => b.col === msg.col && b.row === msg.row))
      G.blocks.push({ col: msg.col, row: msg.row, type: msg.type, rarity: msg.rarity, star: msg.star, cd: 0, ghost: true });
  } else if (msg.t === 'merge' && G.mp.coop) {
    const g = G.blocks.find(b => b.ghost && b.col === msg.col && b.row === msg.row);
    if (g) g.star = msg.star;
  } else if (msg.t === 'fire' && G.mp.coop && G.mp.isHost) {
    coopHostApplyFire(msg);
  } else if (msg.t === 'restart' && G.mp.coop && !G.mp.isHost) {
    G.rng = createRng(msg.seed);
    startGame();
  } else if (msg.t === 'leave') {
    toast(G.mp.coop ? '队友已离开' : '对手已离开', 2500);
    G.mp.oppLife = null;
  }
}

// 合作·房主端：把队友的出手事件结算到共享怪物上（表现同步做，让房主看见队友的塔在打）
function coopHostApplyFire(msg) {
  const bl = { col: msg.col, row: msg.row, type: msg.type, star: msg.star };
  const fxs = fireBlock(bl, G.monsters);
  for (const f of fxs) {
    if (f.kind === 'gold') continue; // 钱袋产出归队友自己，本地已加
    if (f.kind === 'heal') {
      G.life = Math.min(START_LIFE, G.life + f.amount);
      floatText(bl.col + 0.5, bl.row, `+${f.amount}❤️`, '#34d399');
      continue;
    }
    if (f.kind === 'hit') {
      const m = f.target; m.hitT = 0.12;
      if (f.fx === 'thor' || f.fx === 'thor-chain') lightning(bl, m);
      else if (f.fx === 'cannon') burst(m.col + 0.5, Math.max(0.2, m.y), '#fb923c', 12, 0.5);
      else beam(bl, m, f.fx === 'ice' ? '#38bdf8' : f.fx === 'poison' ? '#a3e635' : f.fx === 'missile' ? '#f87171' : '#4ade80');
      if (m.hp <= 0) burst(m.col + 0.5, Math.max(0.2, m.y), '#f43f5e', 8);
    }
  }
}
// 合作·队友端：本地推进怪物行走（快照之间补间），不做伤害与漏怪结算
function coopClientMonsters(dt) {
  for (const m of G.monsters) {
    tickMonsterEffects(m, dt);
    if (m.dist >= 0 || m.dist + m.speed * (m.slowF ?? 1) * dt >= 0) {
      stepPathMonster(m, dt, G.cmap.path);
    } else {
      m.dist += m.speed * (m.slowF ?? 1) * dt;
    }
    if (m.hitT > 0) m.hitT -= dt;
  }
}
// 合作·队友端：应用房主怪物快照（权威），本地状态向其对齐
function coopApplySnapshot(msg) {
  if (typeof msg.life === 'number') {
    if (msg.life < G.life) { SFX.leak(); flashRed(); }
    G.life = msg.life;
  }
  if (typeof msg.wave === 'number') G.wave = msg.wave;
  if (typeof msg.wa === 'boolean') G.waveActive = msg.wa;
  const seen = new Set();
  for (const a of msg.m) {
    const [id, dist, hp, maxHp, boss, speed, slowF, hitT] = a;
    seen.add(id);
    let m = G.monsters.find(x => x.id === id);
    if (!m) {
      m = { id, dist, hp, maxHp, boss: !!boss, speed, slowF, slowT: 0, poisonDps: 0, poisonT: 0, seed: Math.random() * Math.PI * 2, hitT: 0 };
      G.monsters.push(m);
    }
    m.dist = dist; m.hp = hp; m.maxHp = maxHp; m.slowF = slowF;
    if (hitT > (m.hitT || 0)) m.hitT = hitT;
    if (dist >= 0) stepPathMonster(m, 0, G.cmap.path);
    else { m.col = G.cmap.path[0][0]; m.y = G.cmap.path[0][1]; }
  }
  for (let i = G.monsters.length - 1; i >= 0; i--) {
    if (!seen.has(G.monsters[i].id)) {
      const m = G.monsters[i];
      burst(m.col + 0.5, Math.max(0.2, m.y), m.boss ? '#f43f5e' : '#f97316', m.boss ? 26 : 10);
      G.monsters.splice(i, 1);
    }
  }
  updateHud();
}

// ---------- 启动 ----------
loadSave();
// 测试钩子：URL 带 ?debug=1 时暴露内部状态，供自动游玩测试读取（不影响正常游玩）
if (new URLSearchParams(location.search).has('debug')) window.__G = G;
$('muteBtn').textContent = G.muted ? '🔇' : '🔊';
$('menuBest').textContent = `最高波次 ${G.save.bestWave} · 通关 ${G.save.wins} 次 · 累计击杀 ${G.save.kills}`;
resize();
updateHud();
// 编辑器「试玩」：URL 带 ?map=1 时自动载入编辑器传来的地图
if (new URLSearchParams(location.search).get('map') === '1') {
  try {
    const raw = localStorage.getItem('bhero_custom_map');
    if (raw) {
      const data = JSON.parse(raw);
      if (!validateMap(data)) { G.cmap = data; G.mp.on = false; refreshCmapZones(); startGame(); toast(`🗺 试玩「${data.name}」`, 2200); }
    }
  } catch (e) { /* 数据坏了就正常进菜单 */ }
}
