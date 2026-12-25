// «Бронеход»: правила боя без DOM. Карта, движение, броня и углы, засвет, захват базы, боты.
// Всё состояние — JSON; игрок — обычный танк, у которого управление берётся из s.input.
import { TILE, MAP_W, MAP_H, TICK, MATCH_TIME, TEAM_SIZE, TANKS, TANK_ORDER, UPGRADES, REWARD, MAPS, BOT_NAMES, TEAM } from './data.js';

// ---------- случайность ----------
export function rnd(s) {
  let t = (s.rng = (s.rng + 0x6d2b79f5) | 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const rint = (s, a, b) => a + Math.floor(rnd(s) * (b - a + 1));
const pick = (s, a) => a[Math.floor(rnd(s) * a.length)];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const angDiff = (a, b) => { let d = b - a; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; };
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

// ---------- мета: ангар ----------
export function newMeta() {
  return { v: 1, credits: 500, xp: 0, totalXp: 0, ups: Object.fromEntries(TANK_ORDER.map(k => [k, { gun: 0, engine: 0, hull: 0 }])), owned: ['strizh', 'bobr', 'utes'], battles: 0, wins: 0, sel: 'bobr', best: 0 };
}
export const upCost = (meta, key, id) => { const l = meta.ups[key][id]; const u = UPGRADES.find(x => x.id === id); return l >= u.cost.length ? null : u.cost[l]; };
export function buyUp(meta, key, id) { const c = upCost(meta, key, id); if (c == null || meta.credits < c) return false; meta.credits -= c; meta.ups[key][id]++; return true; }
export function canUnlock(meta, key) { return !meta.owned.includes(key) && meta.totalXp >= TANKS[key].unlock; }
export function unlock(meta, key) { if (!canUnlock(meta, key)) return false; meta.owned.push(key); return true; }

export function statsFor(key, ups = { gun: 0, engine: 0, hull: 0 }) {
  const b = TANKS[key], g = ups.gun, e = ups.engine, h = ups.hull;
  return {
    ...b, pen: b.pen * (1 + 0.1 * g), dmg: b.dmg * (1 + 0.08 * g), reload: b.reload * (1 - 0.06 * g),
    speed: b.speed * (1 + 0.08 * e), rev: b.rev * (1 + 0.08 * e), hullTurn: b.hullTurn * (1 + 0.1 * e), turretTurn: b.turretTurn * (1 + 0.1 * e),
    hp: Math.round(b.hp * (1 + 0.1 * h)), armor: b.armor.map(a => a * (1 + 0.08 * h)),
  };
}

// ---------- карта ----------
export const T = { grass: '.', bush: 'b', rock: 'R', house: 'B', water: 'W', sand: 's', bridge: '=' };
export const blocksMove = c => c === 'R' || c === 'B' || c === 'W';
export const blocksShot = c => c === 'R' || c === 'B';
export const tileAt = (m, x, y) => { const tx = Math.floor(x / TILE), ty = Math.floor(y / TILE); return tx < 0 || ty < 0 || tx >= m.w || ty >= m.h ? 'R' : m.tiles[ty * m.w + tx]; };

function genMap(s, def) {
  const w = MAP_W, h = MAP_H;
  for (let attempt = 0; attempt < 30; attempt++) {
    const tiles = Array(w * h).fill('.');
    const set = (x, y, c) => { if (x >= 0 && y >= 0 && x < w && y < h) { tiles[y * w + x] = c; tiles[(h - 1 - y) * w + (w - 1 - x)] = c; } };
    const get = (x, y) => tiles[y * w + x];
    const bases = [{ tx: 5, ty: h - 6 }, { tx: w - 6, ty: 5 }];
    const nearBase = (x, y) => bases.some(b => Math.hypot(x - b.tx, y - b.ty) < 6);
    if (def.river) {
      for (let k = 0; k <= 400; k++) {
        const f = k / 400, x = Math.round(f * (w - 1)), y = Math.round(f * (h - 1) + Math.sin((f - 0.5) * 9) * 1.5);
        for (let d = -1; d <= 1; d++) { if (y + d >= 0 && y + d < h) tiles[(y + d) * w + x] = 'W'; if (x + d >= 0 && x + d < w) tiles[y * w + x + d] = 'W'; }
      }
      for (const f of [0.25, 0.5, 0.75]) {
        const cx = Math.round(f * (w - 1)), cy = Math.round(f * (h - 1) + Math.sin((f - 0.5) * 9) * 1.5);
        for (let dy = -5; dy <= 5; dy++) for (let dx = -5; dx <= 5; dx++) { const x = cx + dx, y = cy + dy; if (x >= 0 && y >= 0 && x < w && y < h && tiles[y * w + x] === 'W' && Math.abs(dx + dy) <= 2) tiles[y * w + x] = '='; } // мост поперёк реки
      }
    }
    // река и мосты — строго зеркальные
    for (let i = 0; i < w * h; i++) { const j = w * h - 1 - i; if (tiles[i] === '=') tiles[j] = '='; else if (tiles[i] === 'W' && tiles[j] !== '=') tiles[j] = 'W'; }
    const free = (x, y) => x > 0 && y > 0 && x < w - 1 && y < h - 1 && get(x, y) === '.' && !nearBase(x, y);
    const blob = (c, n, r0, r1) => {
      for (let k = 0; k < n; k++) {
        const cx = rint(s, 1, w - 2), cy = rint(s, 1, h - 2), r = r0 + rnd(s) * (r1 - r0);
        for (let y = Math.floor(cy - r); y <= cy + r; y++) for (let x = Math.floor(cx - r); x <= cx + r; x++)
          if (Math.hypot(x - cx, y - cy) <= r && rnd(s) < 0.85 && free(x, y)) set(x, y, c);
      }
    };
    blob('s', def.sand, 1.5, 3.2);
    blob('b', def.bushes, 0.8, 1.9);
    for (let k = 0; k < def.houses; k++) {
      const x = rint(s, 2, w - 5), y = rint(s, 2, h - 5), hw = rint(s, 1, 2), hh = rint(s, 1, 2);
      let ok = true;
      for (let dy = -1; dy <= hh; dy++) for (let dx = -1; dx <= hw; dx++) if (!free(x + dx, y + dy) && get(x + dx, y + dy) !== 'b') ok = false;
      if (ok) for (let dy = 0; dy < hh; dy++) for (let dx = 0; dx < hw; dx++) set(x + dx, y + dy, 'B');
    }
    for (let k = 0; k < def.rocks; k++) {
      const x = rint(s, 2, w - 3), y = rint(s, 2, h - 3);
      const n = rint(s, 1, 4);
      for (let j = 0; j < n; j++) { const xx = x + rint(s, -1, 1), yy = y + rint(s, -1, 1); if (free(xx, yy)) set(xx, yy, 'R'); }
    }
    // проверка: от базы до базы можно доехать
    const seen = new Uint8Array(w * h), q = [bases[0].ty * w + bases[0].tx];
    seen[q[0]] = 1;
    while (q.length) { const i = q.pop(), x = i % w, y = (i / w) | 0; for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue; const j = ny * w + nx; if (!seen[j] && !blocksMove(tiles[j])) { seen[j] = 1; q.push(j); } } }
    if (seen[bases[1].ty * w + bases[1].tx]) return { id: def.id, name: def.name, ground: def.ground, w, h, tiles, bases: bases.map(b => ({ x: (b.tx + 0.5) * TILE, y: (b.ty + 0.5) * TILE, r: 100 })) };
  }
  throw new Error('карта не собралась');
}

// ---------- бой ----------
function addTank(s, { team, key, name, isPlayer, ups, x, y, a }) {
  const st = statsFor(key, ups);
  const t = {
    id: s.tanks.length, team, key, name, isPlayer, st, ups,
    x, y, a, ta: a, v: 0, hp: st.hp, alive: true, reloadT: 1.5, disp: st.disp, vis: [0, 0], fired: 0,
    steer: 0, tturn: 0, vx: 0, vy: 0,
    stats: { dmg: 0, kills: 0, spots: 0, cap: 0, shots: 0, pens: 0, rico: 0, blocked: 0, taken: 0 },
    bot: { path: null, pathT: 0, goal: null, role: null, idleT: 0, stuckT: 0, lx: x, ly: y, back: 0, err: 0, errT: 0, strafe: 1 },
  };
  s.tanks.push(t);
  return t;
}

export function newMatch(meta, opts = {}) {
  const seed = opts.seed ?? Math.floor(Math.random() * 2 ** 31);
  const s = { v: 1, seed, rng: seed | 0, t: 0, over: false, result: null, tanks: [], shells: [], fx: [], feed: [], cap: [0, 0], input: { throttle: 0, steer: 0, ax: 0, ay: 0, fire: false }, autoplay: !!opts.autoplay };
  if (opts.tutorial) return newTutorial(s);
  const mapDef = opts.map != null ? MAPS[opts.map] : pick(s, MAPS);
  s.map = genMap(s, mapDef);
  const playerKey = opts.tank || meta.sel;
  // состав: игрок + 4 бота; у соперника те же классы — честно
  const pool = TANK_ORDER.filter(k => k !== 'gryaz' || rnd(s) < 0.5);
  const lineup = [playerKey];
  while (lineup.length < TEAM_SIZE) lineup.push(pick(s, pool));
  const avgUp = Object.values(meta.ups[playerKey]).reduce((a, b) => a + b, 0) / 3;
  const names = [...BOT_NAMES].sort(() => rnd(s) - 0.5);
  for (let team = 0; team < 2; team++) {
    const order = team === 0 ? lineup : [...lineup].sort(() => rnd(s) - 0.5);
    order.forEach((key, k) => {
      const isPlayer = team === 0 && k === 0 && !s.autoplay;
      const lvl = Math.round(clamp(avgUp + (rnd(s) - 0.5), 0, 3));
      const ups = isPlayer ? meta.ups[key] : { gun: lvl, engine: lvl, hull: lvl };
      const b = s.map.bases[team];
      const ang = (team === 0 ? -Math.PI / 4 : (3 * Math.PI) / 4);
      const off = (k - 2) * 52;
      const x = b.x + Math.cos(ang + Math.PI / 2) * off + Math.cos(ang) * 40, y = b.y + Math.sin(ang + Math.PI / 2) * off + Math.sin(ang) * 40;
      addTank(s, { team, key, name: isPlayer ? 'Ты' : names.pop(), isPlayer, ups, x, y, a: ang });
    });
  }
  s.player = s.tanks.find(t => t.isPlayer)?.id ?? 0;
  for (const t of s.tanks) t.bot.role = roleGoal(s, t);
  return s;
}

// ---------- обучение 1 на 1 ----------
// Полигон: открытое поле, куст на пути, учебный «Утёс» лбом к кусту. Шаги: езда → куст → броня → бой → захват.
const TUT = {
  m1: { x: 430, y: 880 },          // первая метка
  bush: { tx: 15, ty: 19 },        // центр куста
  dummy: { x: 790, y: 590 },       // учебный танк
};
export const TUT_STEPS = ['move', 'bush', 'armor', 'fight', 'cap'];
function tutorialMap() {
  const w = MAP_W, h = MAP_H, tiles = Array(w * h).fill('.');
  const set = (x, y, c) => { if (x >= 0 && y >= 0 && x < w && y < h) tiles[y * w + x] = c; };
  const disc = (cx, cy, r, c) => { for (let y = Math.floor(cy - r); y <= cy + r; y++) for (let x = Math.floor(cx - r); x <= cx + r; x++) if (Math.hypot(x - cx, y - cy) <= r) set(x, y, c); };
  disc(TUT.bush.tx, TUT.bush.ty, 1.6, 'b');
  // декорации по краям, путь от базы до базы свободен
  for (const [x, y, ww, hh] of [[2, 3, 2, 2], [5, 2, 2, 1], [30, 2, 2, 2], [33, 10, 2, 1], [40, 12, 2, 2], [22, 27, 2, 2], [26, 28, 2, 1], [9, 13, 1, 2]]) for (let dy = 0; dy < hh; dy++) for (let dx = 0; dx < ww; dx++) set(x + dx, y + dy, 'B');
  for (const [x, y] of [[3, 14], [4, 14], [3, 15], [12, 28], [13, 28], [36, 26], [37, 26], [37, 27], [40, 20], [27, 4], [28, 4], [18, 3]]) set(x, y, 'R');
  for (const [x, y, r] of [[6, 20, 1.2], [20, 8, 1.4], [30, 22, 1.5], [41, 28, 1.3], [12, 6, 1.2], [35, 17, 1.1]]) disc(x, y, r, 'b');
  const bases = [{ tx: 5, ty: h - 6 }, { tx: w - 6, ty: 5 }];
  return { id: 'tutorial', name: 'Полигон', ground: '#cfd6b4', w, h, tiles, bases: bases.map(b => ({ x: (b.tx + 0.5) * TILE, y: (b.ty + 0.5) * TILE, r: 100 })) };
}
function newTutorial(s) {
  s.map = tutorialMap();
  const b0 = s.map.bases[0], x0 = b0.x + 80, y0 = b0.y + 30; // сбоку от флага, чтобы флагшток не заслонял вид из-за танка
  addTank(s, { team: 0, key: 'bobr', name: 'Ты', isPlayer: true, ups: { gun: 0, engine: 0, hull: 0 }, x: x0, y: y0, a: Math.atan2(TUT.m1.y - y0, TUT.m1.x - x0) });
  const bush = { x: (TUT.bush.tx + 0.5) * TILE, y: (TUT.bush.ty + 0.5) * TILE }, D = TUT.dummy;
  const face = Math.atan2(bush.y - D.y, bush.x - D.x); // лбом к кусту
  const e = addTank(s, { team: 1, key: 'utes', name: 'Учебный', isPlayer: false, ups: { gun: 0, engine: 0, hull: 0 }, x: D.x, y: D.y, a: face });
  e.st = { ...e.st, hp: 700, dmg: 120, reload: 6, armor: [200, 80, 50] }; e.hp = 700; // лоб не пробить даже с удачей, борт — наверняка
  e.bot.dummy = 'still';
  // точка сбоку от учебного танка — туда учим заезжать
  const side = face + Math.PI / 2;
  const flank = { x: D.x + Math.cos(side) * 220, y: D.y + Math.sin(side) * 220 };
  s.player = 0;
  s.tut = { step: 0, t: 0, bush, flank, mark: { ...TUT.m1, r: 50 } };
  return s;
}
function tutorialStep(s, dt) {
  const T = s.tut, p = s.tanks[s.player], e = s.tanks.find(t => t.team === 1);
  if (!p.alive) return;
  const next = () => { T.step++; T.t = 0; T.changed = s.t; };
  if (!e.alive && T.step < 4) { T.step = 4; T.t = 0; T.changed = s.t; e.bot.dummy = null; }
  if (T.step === 0) { if (dist(p, T.mark) < 60) next(); }
  else if (T.step === 1) { T.t = tileAt(s.map, p.x, p.y) === 'b' && Math.abs(p.v) < 8 ? T.t + dt : 0; if (T.t >= 1) next(); }
  else if (T.step === 2) { if (p.stats.pens > 0) { next(); e.bot.dummy = 'fight'; } }
  T.mark = T.step === 0 ? { ...TUT.m1, r: 50 } : T.step === 1 ? { ...T.bush, r: 60 } : T.step === 2 ? { ...T.flank, r: 50 } : T.step === 4 ? { ...s.map.bases[1] } : null;
}
// учебный танк: корпус не двигается, башня следит за игроком; в бою стреляет
function dummyThink(s, t) {
  const p = s.tanks[s.player];
  const want = Math.atan2(p.y - t.y, p.x - t.x);
  const fire = t.bot.dummy === 'fight' && p.alive && Math.abs(angDiff(t.ta, want)) < 0.06 && los(s.map, t, p);
  return { throttle: 0, steer: 0, ax: p.x, ay: p.y, fire };
}

// цель на старте по роли: лёгкий — кусты впереди, тяжёлый — центр, ПТ — кусты у своей базы
function roleGoal(s, t) {
  const m = s.map, own = m.bases[t.team], enemy = m.bases[1 - t.team];
  const frac = { light: 0.48, medium: 0.45, heavy: 0.55, td: 0.3 }[t.st.cls];
  const side = (t.id % 5 - 2) * 3 * TILE;
  const px = own.x + (enemy.x - own.x) * frac, py = own.y + (enemy.y - own.y) * frac;
  const nx = -(enemy.y - own.y), ny = enemy.x - own.x, nl = Math.hypot(nx, ny);
  let gx = px + nx / nl * side, gy = py + ny / nl * side;
  // лёгкие и ПТ ищут ближайший куст
  if (t.st.cls === 'light' || t.st.cls === 'td') {
    let best = null, bd = 1e9;
    for (let i = 0; i < m.tiles.length; i++) if (m.tiles[i] === 'b') { const x = (i % m.w + 0.5) * TILE, y = ((i / m.w | 0) + 0.5) * TILE, d = Math.hypot(x - gx, y - gy); if (d < bd) { bd = d; best = { x, y }; } }
    if (best && bd < 8 * TILE) return best;
  }
  return nearestFree(m, gx, gy);
}
function nearestFree(m, x, y) {
  for (let r = 0; r < 10; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
    const xx = x + dx * TILE, yy = y + dy * TILE;
    if (!blocksMove(tileAt(m, xx, yy))) return { x: (Math.floor(xx / TILE) + 0.5) * TILE, y: (Math.floor(yy / TILE) + 0.5) * TILE };
  }
  return { x, y };
}

// ---------- путь (A* по клеткам) ----------
export function findPath(m, from, to) {
  const w = m.w, h = m.h, sx = clamp(Math.floor(from.x / TILE), 0, w - 1), sy = clamp(Math.floor(from.y / TILE), 0, h - 1);
  const gx = clamp(Math.floor(to.x / TILE), 0, w - 1), gy = clamp(Math.floor(to.y / TILE), 0, h - 1);
  const N = w * h, g = new Float32Array(N).fill(Infinity), prev = new Int32Array(N).fill(-1), closed = new Uint8Array(N);
  const open = [[0, sy * w + sx]];
  g[sy * w + sx] = 0;
  const H = i => Math.hypot(i % w - gx, (i / w | 0) - gy);
  const goal = gy * w + gx;
  while (open.length) {
    let bi = 0;
    for (let k = 1; k < open.length; k++) if (open[k][0] < open[bi][0]) bi = k;
    const [, i] = open[bi];
    open[bi] = open[open.length - 1]; open.pop();
    if (closed[i]) continue;
    closed[i] = 1;
    if (i === goal) break;
    const x = i % w, y = i / w | 0;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const j = ny * w + nx, c = m.tiles[j];
      if (blocksMove(c) || closed[j]) continue;
      if (dx && dy && (blocksMove(m.tiles[y * w + nx]) || blocksMove(m.tiles[ny * w + x]))) continue;
      // клетки у стен дороже — танк не трётся о дома
      let near = 0;
      for (const [ex, ey] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const qx = nx + ex, qy = ny + ey; if (qx < 0 || qy < 0 || qx >= w || qy >= h || blocksMove(m.tiles[qy * w + qx])) near++; }
      const cost = (dx && dy ? 1.41 : 1) * (c === 's' ? 1.6 : 1) + near * 0.6;
      if (g[i] + cost < g[j]) { g[j] = g[i] + cost; prev[j] = i; open.push([g[j] + H(j), j]); }
    }
  }
  if (prev[goal] < 0 && goal !== sy * w + sx) return null;
  const path = [];
  for (let i = goal; i >= 0 && i !== sy * w + sx; i = prev[i]) path.push({ x: (i % w + 0.5) * TILE, y: ((i / w | 0) + 0.5) * TILE });
  return path.reverse();
}

export function los(m, a, b) {
  const d = Math.hypot(b.x - a.x, b.y - a.y), n = Math.ceil(d / 14);
  for (let k = 1; k < n; k++) { const x = a.x + (b.x - a.x) * k / n, y = a.y + (b.y - a.y) * k / n; if (blocksShot(tileAt(m, x, y))) return false; }
  return true;
}

// ---------- ИИ ботов ----------
function think(s, t, dt) {
  const B = t.bot, m = s.map, st = t.st;
  const enemies = s.tanks.filter(e => e.alive && e.team !== t.team);
  const visible = enemies.filter(e => e.vis[t.team] > 0);
  let target = null, td = 1e9;
  for (const e of visible) {
    const d = dist(t, e);
    if (d < 760 && los(m, t, e)) { const sc = d * (0.5 + e.hp / e.st.hp); if (sc < td) { td = sc; target = e; } }
  }
  const allies = s.tanks.filter(a => a.alive && a.team === t.team);
  const own = m.bases[t.team], enemyBase = m.bases[1 - t.team];
  // куда ехать
  let goal = B.role;
  if (s.cap[t.team] > 15) goal = own;
  else if (t.hp < st.hp * 0.3 && visible.length > allies.length) goal = own;
  else if (s.t > 150 || allies.length - enemies.length >= 2 || B.idleT > 28) goal = enemyBase;
  if (!target) B.idleT += dt; else B.idleT = Math.max(0, B.idleT - dt * 2);
  if (!B.goal || dist(B.goal, goal) > TILE) { B.goal = { x: goal.x, y: goal.y }; B.path = null; }
  B.pathT -= dt;
  if (!B.path || B.pathT <= 0) { B.path = findPath(m, t, B.goal) || []; B.pathT = 1.5 + rnd(s); }
  while (B.path.length && Math.hypot(B.path[0].x - t.x, B.path[0].y - t.y) < TILE * 0.7) B.path.shift();

  let throttle = 0, steer = 0;
  const next = B.path[0];
  const driveTo = p => { const want = Math.atan2(p.y - t.y, p.x - t.x), d = angDiff(t.a, want); steer = clamp(d * 2.5, -1, 1); throttle = Math.abs(d) > 1.1 ? 0.15 : 1; };
  if (next) driveTo(next);
  // в бою
  if (target) {
    const want = Math.atan2(target.y - t.y, target.x - t.x), d = dist(t, target);
    if (st.cls === 'heavy' && d < 480) { const ang = want + 0.45 * B.strafe; steer = clamp(angDiff(t.a, ang) * 2.5, -1, 1); throttle = d > 320 ? 0.4 : 0; }
    else if (st.cls === 'td') { steer = clamp(angDiff(t.a, want) * 3, -1, 1); throttle = 0; }
    else if (st.cls === 'medium') { if (d < 240) { throttle = -0.8; steer = clamp(angDiff(t.a, want) * 2, -1, 1); } else if (d < 420) throttle *= 0.3; }
    else if (st.cls === 'light') { const facing = Math.abs(angDiff(target.ta, Math.atan2(t.y - target.y, t.x - target.x))) < 0.5; if (facing || d < 260) { const ang = want + Math.PI / 2 * B.strafe; steer = clamp(angDiff(t.a, ang) * 2.5, -1, 1); throttle = 1; } else throttle = tileAt(m, t.x, t.y) === 'b' ? 0 : throttle; }
  } else if (B.goal === B.role && Math.hypot(B.role.x - t.x, B.role.y - t.y) < TILE * 1.2) throttle = 0;
  // застрял — сдать назад
  B.stuckT += dt;
  if (B.stuckT > 1.6) {
    if (Math.hypot(t.x - B.lx, t.y - B.ly) < 8 && Math.abs(throttle) > 0.1) { B.back = 0.9; B.strafe = -B.strafe; B.path = null; }
    B.stuckT = 0; B.lx = t.x; B.ly = t.y;
  }
  if (B.back > 0) { B.back -= dt; throttle = -1; steer = B.strafe; }
  // прицел с упреждением и «человеческой» ошибкой
  B.errT -= dt;
  if (B.errT <= 0) { B.err = (rnd(s) - 0.5) * 0.09; B.errT = 0.6 + rnd(s); }
  let ax = t.x + Math.cos(t.a) * 300, ay = t.y + Math.sin(t.a) * 300, fire = false;
  if (target) {
    const d = dist(t, target), tt = d / st.shell;
    const px = target.x + target.vx * tt, py = target.y + target.vy * tt;
    const ang = Math.atan2(py - t.y, px - t.x) + B.err;
    ax = t.x + Math.cos(ang) * d; ay = t.y + Math.sin(ang) * d;
    const aimOk = Math.abs(angDiff(t.ta, ang)) < 0.05;
    fire = aimOk && (t.disp < st.disp * 0.75 || st.cls === 'light' || d < 200);
  } else if (visible.length) {
    const e = visible.reduce((a, b) => (dist(t, a) < dist(t, b) ? a : b));
    ax = e.x; ay = e.y;
  }
  return { throttle, steer, ax, ay, fire };
}

// ---------- шаг боя ----------
export function tick(s, dt = TICK) {
  if (s.over) return;
  s.t += dt;
  const m = s.map;
  for (const t of s.tanks) {
    if (!t.alive) continue;
    const c = t.isPlayer && !s.autoplay ? s.input : t.bot.dummy ? dummyThink(s, t) : think(s, t, dt);
    const st = t.st;
    // движение
    const sand = tileAt(m, t.x, t.y) === 's' ? 0.65 : 1;
    const want = (c.throttle >= 0 ? st.speed * c.throttle : st.rev * c.throttle) * sand;
    t.v += clamp(want - t.v, -260 * dt, 260 * dt);
    const turn = clamp(c.steer, -1, 1) * st.hullTurn * dt * (Math.abs(t.v) > 5 || c.throttle === 0 ? 1 : 1);
    t.a += turn;
    t.steer = Math.abs(c.steer);
    const nx = t.x + Math.cos(t.a) * t.v * dt, ny = t.y + Math.sin(t.a) * t.v * dt;
    const r = st.wid * 0.62;
    const blocked = (x, y) => [[r, 0], [-r, 0], [0, r], [0, -r], [r * 0.7, r * 0.7], [-r * 0.7, r * 0.7], [r * 0.7, -r * 0.7], [-r * 0.7, -r * 0.7]].some(([dx, dy]) => blocksMove(tileAt(m, x + dx, y + dy)));
    const ox = t.x, oy = t.y;
    if (!blocked(nx, ny)) { t.x = nx; t.y = ny; }
    else if (!blocked(nx, t.y)) t.x = nx;
    else if (!blocked(t.x, ny)) t.y = ny;
    else t.v *= 0.3;
    t.vx = (t.x - ox) / dt; t.vy = (t.y - oy) / dt;
    // башня
    const aimA = Math.atan2(c.ay - t.y, c.ax - t.x);
    let d = angDiff(t.ta, aimA);
    const step = st.turretTurn * dt;
    t.tturn = Math.abs(d) > step ? 1 : 0;
    t.ta += clamp(d, -step, step);
    t.ta += turn; // башня поворачивается вместе с корпусом
    if (st.turretArc != null) { const rel = angDiff(t.a, t.ta); if (Math.abs(rel) > st.turretArc) t.ta = t.a + Math.sign(rel) * st.turretArc; }
    // сведение: в движении разброс растёт, стоя — уменьшается
    const target = st.disp * 0.45 * (1 + 1.6 * Math.abs(t.v) / st.speed + 0.9 * t.steer + 0.6 * t.tturn);
    t.disp = t.disp < target ? target : target + (t.disp - target) * Math.exp(-dt * 3 / st.aimTime);
    // выстрел
    t.reloadT -= dt;
    t.fired = Math.max(0, t.fired - dt);
    if (c.fire && t.reloadT <= 0) fire(s, t);
  }
  // танки не проезжают друг сквозь друга
  const alive = s.tanks.filter(t => t.alive);
  for (let i = 0; i < alive.length; i++) for (let j = i + 1; j < alive.length; j++) {
    const a = alive[i], b = alive[j], rr = (a.st.wid + b.st.wid) * 0.62, dd = Math.hypot(a.x - b.x, a.y - b.y);
    if (dd < rr && dd > 0.01) { const push = (rr - dd) / 2, ux = (a.x - b.x) / dd, uy = (a.y - b.y) / dd; const mv = (t, k) => { const x = t.x + ux * push * k, y = t.y + uy * push * k; if (!blocksMove(tileAt(m, x, y))) { t.x = x; t.y = y; } }; mv(a, 1); mv(b, -1); }
  }
  shells(s, dt);
  spotting(s, dt);
  capture(s, dt);
  s.fx = s.fx.filter(f => s.t - f.t < 1.6);
  if (s.tut) tutorialStep(s, dt);
  // итог; в обучении после победы над учебным танком ещё нужно захватить базу, времени не ограничено
  for (let team = 0; team < 2; team++) if (!s.tanks.some(t => t.alive && t.team === team) && !(s.tut && team === 1)) return end(s, 1 - team, 'destroy');
  for (let b = 0; b < 2; b++) if (s.cap[b] >= 100) return end(s, 1 - b, 'capture');
  if (s.t >= MATCH_TIME && !s.tut) end(s, -1, 'time');
}

function fire(s, t) {
  const st = t.st;
  const spread = (rnd(s) * 2 - 1) * t.disp * Math.sqrt(rnd(s));
  const a = t.ta + spread;
  const mx = t.x + Math.cos(t.ta) * st.len * 0.75, my = t.y + Math.sin(t.ta) * st.len * 0.75;
  s.shells.push({ x: mx, y: my, a, vx: Math.cos(a) * st.shell, vy: Math.sin(a) * st.shell, team: t.team, from: t.id, pen: st.pen, dmg: st.dmg, life: 0.85 });
  t.reloadT = st.reload;
  t.fired = 2.5;
  t.vis[1 - t.team] = Math.max(t.vis[1 - t.team], 0.4);
  t.stats.shots++;
  t.disp = Math.max(t.disp, st.disp * 0.9);
  s.fx.push({ type: 'shot', x: mx, y: my, a: t.ta, t: s.t, from: t.id });
}

function shells(s, dt) {
  const m = s.map;
  for (const sh of s.shells) {
    const steps = Math.ceil(Math.hypot(sh.vx, sh.vy) * dt / 8);
    for (let k = 0; k < steps && !sh.dead; k++) {
      sh.x += sh.vx * dt / steps; sh.y += sh.vy * dt / steps;
      if (blocksShot(tileAt(m, sh.x, sh.y))) { sh.dead = true; s.fx.push({ type: 'dust', x: sh.x, y: sh.y, t: s.t }); break; }
      for (const t of s.tanks) {
        if (!t.alive || t.team === sh.team) continue;
        const lx = (sh.x - t.x) * Math.cos(-t.a) - (sh.y - t.y) * Math.sin(-t.a), ly = (sh.x - t.x) * Math.sin(-t.a) + (sh.y - t.y) * Math.cos(-t.a);
        if (Math.abs(lx) <= t.st.len / 2 && Math.abs(ly) <= t.st.wid / 2) { hit(s, sh, t, lx, ly); sh.dead = true; break; }
      }
    }
    sh.life -= dt;
    if (sh.life <= 0) sh.dead = true;
  }
  s.shells = s.shells.filter(x => !x.dead);
}

// Броня: какая грань попала, под каким углом, рикошет, пробитие.
export function armorCheck(t, lx, ly, dirx, diry, pen, roll = 0.5) {
  const nxr = Math.abs(lx) / (t.st.len / 2), nyr = Math.abs(ly) / (t.st.wid / 2);
  let face, nlx, nly;
  if (nxr >= nyr) { face = lx > 0 ? 0 : 2; nlx = Math.sign(lx) || 1; nly = 0; } else { face = 1; nlx = 0; nly = Math.sign(ly) || 1; }
  const nx = nlx * Math.cos(t.a) - nly * Math.sin(t.a), ny = nlx * Math.sin(t.a) + nly * Math.cos(t.a);
  const cos = Math.max(0.05, -(dirx * nx + diry * ny));
  const armor = t.st.armor[face], angle = Math.acos(Math.min(1, cos)) * 180 / Math.PI;
  const eff = armor / cos, p = pen * (0.8 + 0.4 * roll);
  if (angle > 70 && pen < armor * 3) return { res: 'rico', face, angle, eff };
  return { res: p >= eff ? 'pen' : 'block', face, angle, eff };
}

function hit(s, sh, t, lx, ly) {
  const sp = Math.hypot(sh.vx, sh.vy);
  const r = armorCheck(t, lx, ly, sh.vx / sp, sh.vy / sp, sh.pen, rnd(s));
  const shooter = s.tanks[sh.from];
  if (r.res === 'pen') {
    const d = Math.min(t.hp, Math.round(sh.dmg * (0.75 + 0.5 * rnd(s))));
    t.hp -= d; t.stats.taken += d; shooter.stats.dmg += d; shooter.stats.pens++;
    s.fx.push({ type: 'pen', x: sh.x, y: sh.y, t: s.t, text: `−${d}`, to: t.id, from: shooter.id });
    // урон сбивает захват
    const enemyBase = s.map.bases[1 - t.team];
    if (Math.hypot(t.x - enemyBase.x, t.y - enemyBase.y) < enemyBase.r) s.cap[1 - t.team] = Math.max(0, s.cap[1 - t.team] - 30);
    if (t.hp <= 0) {
      t.alive = false; t.hp = 0; shooter.stats.kills++;
      s.feed.unshift({ t: s.t, killer: shooter.id, victim: t.id });
      s.fx.push({ type: 'boom', x: t.x, y: t.y, t: s.t, to: t.id });
    }
  } else {
    if (r.res === 'rico') shooter.stats.rico++; else shooter.stats.blocked++;
    s.fx.push({ type: r.res, x: sh.x, y: sh.y, t: s.t, text: r.res === 'rico' ? 'Рикошет' : 'Не пробил', to: t.id, from: shooter.id });
  }
}

// Засвет: враг виден команде, если кто-то из неё близко и есть прямая видимость. Кусты и стоянка прячут.
export function camoMul(s, t) {
  if (t.fired > 0) return 0;
  const bush = tileAt(s.map, t.x, t.y) === 'b';
  const moving = Math.abs(t.v) > 8;
  return t.st.camo * (bush ? 1 : 0.35) * (moving ? 0.5 : 1);
}
function spotting(s, dt) {
  for (const t of s.tanks) {
    if (!t.alive) continue;
    for (let team = 0; team < 2; team++) {
      if (team === t.team) { t.vis[team] = 1; continue; }
      const cm = camoMul(s, t);
      let seen = false;
      for (const a of s.tanks) {
        if (!a.alive || a.team !== team) continue;
        const d = Math.hypot(a.x - t.x, a.y - t.y);
        if (d < 60 || (d <= a.st.view * (1 - cm * 0.75) && los(s.map, a, t))) {
          seen = true;
          if (t.vis[team] <= 0) a.stats.spots++;
          break;
        }
      }
      t.vis[team] = seen ? 2 : Math.max(0, t.vis[team] - dt);
    }
  }
}

function capture(s, dt) {
  for (let b = 0; b < 2; b++) {
    const base = s.map.bases[b];
    const inside = s.tanks.filter(t => t.alive && Math.hypot(t.x - base.x, t.y - base.y) < base.r);
    const attackers = inside.filter(t => t.team !== b), defenders = inside.filter(t => t.team === b);
    if (attackers.length && !defenders.length) {
      const k = Math.min(3, attackers.length) * (s.tut ? 2 : 1); // в обучении захват вдвое быстрее
      s.cap[b] = Math.min(100, s.cap[b] + k * 2.4 * dt);
      for (const a of attackers) a.stats.cap += 2.4 * dt;
    } else if (!attackers.length) s.cap[b] = Math.max(0, s.cap[b] - 8 * dt);
  }
}

function end(s, winner, how) {
  s.over = true;
  s.result = { winner, how, time: Math.round(s.t) };
}

export function rewards(s) {
  const p = s.tanks[s.player], r = s.result;
  const out = r.winner === -1 ? 'draw' : r.winner === p.team ? 'win' : 'lose';
  if (s.tut) return { out, credits: out === 'win' ? REWARD.tutorial : 0, xp: 0 };
  const credits = Math.round(REWARD[out] + p.stats.dmg * REWARD.perDmg + p.stats.kills * REWARD.perKill + p.stats.spots * REWARD.perSpot + p.stats.cap * REWARD.perCap);
  const xp = Math.round(p.stats.dmg * REWARD.xpDmg + p.stats.kills * REWARD.xpKill + (out === 'win' ? REWARD.xpWin : 0) + 40);
  return { out, credits, xp };
}
export function applyRewards(meta, s) {
  const r = rewards(s);
  if (s.tut) { meta.credits += r.credits; if (r.out === 'win') meta.tutDone = true; return r; } // обучение не считается боем
  meta.credits += r.credits; meta.xp += r.xp; meta.totalXp += r.xp; meta.battles++;
  if (r.out === 'win') meta.wins++;
  meta.best = Math.max(meta.best, s.tanks[s.player].stats.dmg);
  return r;
}

export function stepFor(s, seconds) { const n = Math.round(seconds / TICK); for (let k = 0; k < n && !s.over; k++) tick(s); }
export { TICK, TEAM };
