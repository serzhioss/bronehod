// Отрисовка боя на canvas: карта (заранее в отдельный холст), танки, снаряды, эффекты, прицел.
import { TILE, TEAM, MAP_W, MAP_H } from './data.js';
import * as E from './engine.js';

const hash = (i, k = 0) => { let h = (i * 374761393 + k * 668265263) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };

// ---------- спрайты ----------
export const SPR = { ready: false, tanks: {}, env: null };
const TINTS = [TEAM[0].color, TEAM[1].color, '#5a5a58'];
function tinted(img, w, h, color) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d');
  g.drawImage(img, 0, 0, w, h);
  if (color) {
    // режим «цвет»: оттенок команды, светотень и детали остаются от картинки
    g.globalCompositeOperation = 'color'; g.globalAlpha = 0.65;
    g.fillStyle = color; g.fillRect(0, 0, w, h);
    g.globalCompositeOperation = 'multiply'; g.globalAlpha = 0.45; g.fillRect(0, 0, w, h);
    g.globalAlpha = 1; g.globalCompositeOperation = 'destination-in'; g.drawImage(img, 0, 0, w, h);
  }
  return c;
}
function shadowOf(img, w, h) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d');
  g.drawImage(img, 0, 0, w, h); g.globalCompositeOperation = 'source-in'; g.fillStyle = 'rgba(0,0,0,.3)'; g.fillRect(0, 0, w, h);
  return c;
}
const loadImg = src => new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = bad; i.src = src; });
// за кем следит камера: свой танк, а после гибели — выбранный союзник (или первый живой)
export function focusOf(s, specId) {
  const me = s.tanks[s.player];
  if (me.alive) return me;
  const sp = s.tanks[specId];
  return sp && sp.alive && sp.team === me.team ? sp : s.tanks.find(t => t.alive && t.team === me.team) || me;
}

export async function loadSprites(base = 'img/tanks/') {
  try {
    const meta = await (await fetch(base + 'tanks.json')).json();
    for (const [key, m] of Object.entries(meta)) {
      const part = async name => {
        const img = await loadImg(`${base}${key}_${name}.webp`), d = m[name];
        return { ...d, tint: TINTS.map(c => tinted(img, d.w, d.h, c)), shadow: shadowOf(img, d.w, d.h) };
      };
      SPR.tanks[key] = { hull: await part('hull'), turret: await part('turret') };
    }
    SPR.ready = true;
  } catch (e) { SPR.ready = false; /* остаёмся на векторной отрисовке */ }
  try {
    const em = await (await fetch('img/env/env.json')).json(), env = {};
    for (const [kind, list] of Object.entries(em)) env[kind] = await Promise.all(list.map(async d => { const img = await loadImg('img/env/' + d.f); return { img, w: d.w, h: d.h, shadow: shadowOf(img, d.w, d.h) }; }));
    SPR.env = env;
  } catch (e) { SPR.env = null; }
  return SPR.ready;
}

export class Renderer {
  constructor(cv) { this.cv = cv; this.g = cv.getContext('2d'); this.bg = null; this.bush = null; this.cam = { x: 0, y: 0, z: 1 }; this.mouse = { x: 0, y: 0 }; }

  resize() {
    const dpr = Math.min(2, devicePixelRatio || 1), w = this.cv.clientWidth, h = this.cv.clientHeight;
    this.cv.width = w * dpr; this.cv.height = h * dpr; this.dpr = dpr; this.vw = w; this.vh = h;
    this.cam.z = Math.max(0.55, w / (MAP_W * TILE), h / (MAP_H * TILE), Math.min(1.25, Math.min(w / 1050, h / 720)));
  }

  build(m) {
    const W = m.w * TILE, H = m.h * TILE;
    const bg = document.createElement('canvas'); bg.width = W; bg.height = H;
    const g = bg.getContext('2d');
    const EV = SPR.env;
    if (EV?.ground) {
      // трава (на карьере — сухая земля), бесшовная текстура; лёгкий оттенок карты
      const p = g.createPattern(EV.ground[m.id === 'quarry' ? 1 : 0].img, 'repeat'); p.setTransform(new DOMMatrix().scale(0.7));
      g.fillStyle = p; g.fillRect(0, 0, W, H);
      g.globalCompositeOperation = 'soft-light'; g.fillStyle = m.ground; g.globalAlpha = 0.5; g.fillRect(0, 0, W, H);
      g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
      // крупные пятна, чтобы повтор текстуры не бросался в глаза
      for (let k = 0; k < 60; k++) { const gr = g.createRadialGradient(0, 0, 0, 0, 0, 1); const x = hash(k, 11) * W, y = hash(k, 12) * H, r = 80 + hash(k, 13) * 160; g.save(); g.translate(x, y); g.scale(r, r); gr.addColorStop(0, hash(k, 14) < 0.5 ? 'rgba(0,30,0,.10)' : 'rgba(255,255,220,.10)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.fillRect(-1, -1, 2, 2); g.restore(); }
    } else {
      g.fillStyle = m.ground; g.fillRect(0, 0, W, H);
      for (let k = 0; k < 2600; k++) { g.fillStyle = `rgba(0,0,0,${0.03 + hash(k) * 0.05})`; g.fillRect(hash(k, 1) * W, hash(k, 2) * H, 2, 2); }
    }
    // дорога между базами
    const P0 = m.bases[0], P1 = { x: W * 0.3, y: H * 0.2 }, P2 = { x: W * 0.7, y: H * 0.8 }, P3 = m.bases[1];
    if (EV?.road) {
      // текстура дороги дважды подряд — кусок любой длины берётся без стыка
      const r0 = EV.road[0], tall = document.createElement('canvas'); tall.width = r0.w; tall.height = r0.h * 2;
      tall.getContext('2d').drawImage(r0.img, 0, 0, r0.w, r0.h); tall.getContext('2d').drawImage(r0.img, 0, r0.h, r0.w, r0.h);
      const rd = { img: tall, w: r0.w, h: r0.h }, RW = 46, bez = (t, k) => (1 - t) ** 3 * P0[k] + 3 * (1 - t) ** 2 * t * P1[k] + 3 * (1 - t) * t * t * P2[k] + t ** 3 * P3[k];
      let px = bez(0, 'x'), py = bez(0, 'y'), sLen = 0;
      g.globalAlpha = 0.85;
      const texPerPx = rd.w / RW;
      for (let i = 1; i <= 600; i++) {
        const t = i / 600, x = bez(t, 'x'), y = bez(t, 'y'), d = Math.hypot(x - px, y - py);
        if (d < 1e-3) continue;
        const sy = (sLen * texPerPx) % rd.h, sh = Math.max(1, (d + 1.5) * texPerPx);
        g.save(); g.translate((x + px) / 2, (y + py) / 2); g.rotate(Math.atan2(y - py, x - px) - Math.PI / 2);
        g.drawImage(rd.img, 0, sy, rd.w, sh, -RW / 2, -(d + 1.5) / 2, RW, sh / texPerPx);
        g.restore();
        sLen += d; px = x; py = y;
      }
      g.globalAlpha = 1;
    } else {
      g.strokeStyle = 'rgba(120,95,60,.22)'; g.lineWidth = 26; g.lineCap = 'round';
      g.beginPath(); g.moveTo(P0.x, P0.y); g.bezierCurveTo(P1.x, P1.y, P2.x, P2.y, P3.x, P3.y); g.stroke();
    }
    const bush = document.createElement('canvas'); bush.width = W; bush.height = H;
    const bg2 = bush.getContext('2d');
    if (!SPR.env?.tex) for (let i = 0; i < m.tiles.length; i++) {
      const c = m.tiles[i], x = (i % m.w) * TILE, y = Math.floor(i / m.w) * TILE, j = hash(i);
      if (c === 's') { g.fillStyle = '#e3cf9a'; g.beginPath(); g.arc(x + 20, y + 20, 27, 0, 7); g.fill(); }
      if (c === 'W') { g.fillStyle = '#6e9fc4'; g.fillRect(x - 1, y - 1, TILE + 2, TILE + 2); g.strokeStyle = 'rgba(255,255,255,.25)'; g.lineWidth = 2; g.beginPath(); g.moveTo(x + 6, y + 14 + j * 10); g.quadraticCurveTo(x + 20, y + 8 + j * 10, x + 34, y + 14 + j * 10); g.stroke(); }
      if (c === '=') { g.fillStyle = '#9b7a52'; g.fillRect(x, y, TILE, TILE); g.strokeStyle = 'rgba(0,0,0,.25)'; g.lineWidth = 1; for (let k = 0; k < 5; k++) { g.beginPath(); g.moveTo(x, y + k * 8 + 4); g.lineTo(x + TILE, y + k * 8 + 4); g.stroke(); } }
    }
    if (SPR.env) { this.buildEnv(m, g, bg2); this.bg = bg; this.bush = bush; this.map = m; this.envBuilt = true; return; }
    this.envBuilt = false;
    if (!this.flat) for (let i = 0; i < m.tiles.length; i++) {
      const c = m.tiles[i], x = (i % m.w) * TILE, y = Math.floor(i / m.w) * TILE, j = hash(i);
      if (c === 'B') {
        g.fillStyle = 'rgba(0,0,0,.22)'; g.fillRect(x + 6, y + 8, TILE, TILE);
        g.fillStyle = j < 0.5 ? '#b5523b' : '#7b8794'; g.fillRect(x, y, TILE, TILE);
        g.strokeStyle = 'rgba(0,0,0,.35)'; g.lineWidth = 2; g.strokeRect(x + 1, y + 1, TILE - 2, TILE - 2);
        g.beginPath(); g.moveTo(x, y + TILE / 2); g.lineTo(x + TILE, y + TILE / 2); g.stroke();
      }
      if (c === 'R') {
        g.fillStyle = 'rgba(0,0,0,.2)'; g.beginPath(); g.ellipse(x + 24, y + 25, 21, 17, j * 3, 0, 7); g.fill();
        g.fillStyle = '#8e9298'; g.beginPath(); g.ellipse(x + 20, y + 20, 21, 17, j * 3, 0, 7); g.fill();
        g.fillStyle = 'rgba(255,255,255,.22)'; g.beginPath(); g.ellipse(x + 15, y + 14, 8, 5, -0.4, 0, 7); g.fill();
      }
      if (c === 'b') {
        for (let k = 0; k < 4; k++) { bg2.fillStyle = k % 2 ? 'rgba(60,110,55,.82)' : 'rgba(78,132,64,.82)'; bg2.beginPath(); bg2.arc(x + 8 + hash(i, k) * 24, y + 8 + hash(i, k + 4) * 24, 13 + hash(i, k + 8) * 6, 0, 7); bg2.fill(); }
      }
    }
    this.bg = bg; this.bush = bush; this.map = m;
  }

  // окружение из ImageGemerator: дома по блокам клеток, камни и кусты по клеткам
  buildEnv(m, g, gb) {
    const E2 = SPR.env, put = (ctx, sp, cx, cy, w, h, rot, sh) => {
      ctx.save(); ctx.translate(cx, cy); ctx.rotate(rot);
      if (sh) ctx.drawImage(sp.shadow, -w / 2 + sh, -h / 2 + sh * 1.3, w, h);
      ctx.drawImage(sp.img, -w / 2, -h / 2, w, h); ctx.restore();
    };
    // песок и вода — бесшовные текстуры, края скруглены кругами по клеткам
    if (E2.tex) {
      const pat = sp => { const p = g.createPattern(sp.img, 'repeat'); p.setTransform(new DOMMatrix().scale(0.6)); return p; };
      const sand = pat(E2.tex[0]), water = pat(E2.tex[1]);
      const each = (test, fn) => { for (let i = 0; i < m.tiles.length; i++) if (test(m.tiles[i])) fn((i % m.w + 0.5) * TILE, (Math.floor(i / m.w) + 0.5) * TILE, i); };
      const circles = (test, r, style) => { g.fillStyle = style; g.beginPath(); each(test, (x, y) => { g.moveTo(x + r, y); g.arc(x, y, r, 0, 7); }); g.fill(); };
      circles(c => c === 's', 28, sand);
      const wet = c => c === 'W' || c === '=';
      circles(wet, 33, 'rgba(120,104,66,.55)');
      circles(wet, 30, water);
      g.strokeStyle = 'rgba(255,255,255,.35)'; g.lineWidth = 2;
      each(wet, (x, y, i) => { // пена у берега
        const tx = i % m.w, ty = (i / m.w) | 0;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const n = m.tiles[(ty + dy) * m.w + tx + dx]; if (n && !wet(n)) { g.beginPath(); g.arc(x, y, 27, Math.atan2(dy, dx) - 0.6, Math.atan2(dy, dx) + 0.6); g.stroke(); } }
      });
    }
    // мосты: по связным группам клеток '=', спрайт вдоль оси (1,-1)
    if (E2.bridge) {
      const seenB = new Uint8Array(m.tiles.length);
      for (let i = 0; i < m.tiles.length; i++) {
        if (m.tiles[i] !== '=' || seenB[i]) continue;
        const q = [i], cells = []; seenB[i] = 1;
        while (q.length) { const k = q.pop(), x = k % m.w, y = (k / m.w) | 0; cells.push([x, y]); for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const nx = x + dx, ny = y + dy, n = ny * m.w + nx; if (nx >= 0 && ny >= 0 && nx < m.w && ny < m.h && !seenB[n] && m.tiles[n] === '=') { seenB[n] = 1; q.push(n); } } }
        const S = Math.SQRT1_2; let u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9;
        for (const [x, y] of cells) { const u = (x - y) * S, v = (x + y) * S; u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
        const uc = (u0 + u1) / 2, vc = (v0 + v1) / 2, cx = ((uc + vc) * S + 0.5) * TILE, cy = ((vc - uc) * S + 0.5) * TILE;
        const len = (u1 - u0) * TILE + TILE * 1.8, wid = (v1 - v0) * TILE + TILE * 0.8;
        put(g, E2.bridge[0], cx, cy, len, wid, -Math.PI / 4, 6);
      }
    }
    if (this.flat) return; // для 3D: только плоская земля, объёмы рисует render3d
    // дома: связные блоки клеток 'B'
    const seen = new Uint8Array(m.tiles.length);
    for (let i = 0; i < m.tiles.length; i++) {
      if (m.tiles[i] !== 'B' || seen[i]) continue;
      let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1; const q = [i]; seen[i] = 1;
      while (q.length) {
        const k = q.pop(), x = k % m.w, y = (k / m.w) | 0;
        x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const nx = x + dx, ny = y + dy, n = ny * m.w + nx; if (nx >= 0 && ny >= 0 && nx < m.w && ny < m.h && !seen[n] && m.tiles[n] === 'B') { seen[n] = 1; q.push(n); } }
      }
      const w = (x1 - x0 + 1) * TILE, h = (y1 - y0 + 1) * TILE, cx = x0 * TILE + w / 2, cy = y0 * TILE + h / 2, j = hash(i, 7);
      if (w / h >= 1.5 || h / w >= 1.5) {
        const sp = E2.barn[Math.floor(j * E2.barn.length)], vert = h > w;
        put(g, sp, cx, cy, (vert ? h : w) + 6, (vert ? w : h) + 6, vert ? Math.PI / 2 : 0, 7);
      } else {
        const sp = E2.house[Math.floor(j * E2.house.length)];
        put(g, sp, cx, cy, w + 6, h + 6, 0, 7);
      }
    }
    for (let i = 0; i < m.tiles.length; i++) {
      const c = m.tiles[i], cx = (i % m.w + 0.5) * TILE, cy = (Math.floor(i / m.w) + 0.5) * TILE;
      if (c === 'R') {
        const sp = E2.rock[Math.floor(hash(i, 3) * E2.rock.length)], k = TILE * (1.2 + hash(i, 4) * 0.25) / Math.max(sp.w, sp.h);
        put(g, sp, cx, cy, sp.w * k, sp.h * k, hash(i, 5) * 6.28, 4);
      }
      if (c === 'b') {
        const sp = E2.bush[Math.floor(hash(i, 3) * E2.bush.length)], k = TILE * (1.45 + hash(i, 4) * 0.3) / Math.max(sp.w, sp.h);
        gb.globalAlpha = 0.93; put(gb, sp, cx + (hash(i, 6) - 0.5) * 8, cy + (hash(i, 8) - 0.5) * 8, sp.w * k, sp.h * k, hash(i, 5) * 6.28, 0); gb.globalAlpha = 1;
        g.fillStyle = 'rgba(30,60,25,.18)'; g.beginPath(); g.arc(cx + 4, cy + 6, TILE * 0.7, 0, 7); g.fill();
      }
    }
  }

  toWorld(sx, sy) { return { x: (sx - this.vw / 2) / this.cam.z + this.cam.x, y: (sy - this.vh / 2) / this.cam.z + this.cam.y }; }

  draw(s, now) {
    const g = this.g, cam = this.cam, m = s.map;
    if (this.map !== m || this.envBuilt !== !!SPR.env) this.build(m);
    const me = s.tanks[s.player];
    const focus = focusOf(s, this.specId);
    cam.x += (focus.x - cam.x) * 0.15; cam.y += (focus.y - cam.y) * 0.15;
    const hw = this.vw / 2 / cam.z, hh = this.vh / 2 / cam.z, MW = m.w * TILE, MH = m.h * TILE;
    const pad = 60 + 120 * Math.max(0, 1 - this.vw / 900); // на узком экране — запас под стики
    cam.x = MW + pad * 2 > hw * 2 ? Math.max(hw - pad, Math.min(MW - hw + pad, cam.x)) : MW / 2;
    cam.y = MH + pad * 2 > hh * 2 ? Math.max(hh - pad, Math.min(MH - hh + pad, cam.y)) : MH / 2;
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    g.fillStyle = m.ground; g.fillRect(0, 0, this.vw, this.vh); g.fillStyle = 'rgba(20,24,18,.45)'; g.fillRect(0, 0, this.vw, this.vh);
    g.save();
    g.translate(this.vw / 2, this.vh / 2); g.scale(cam.z, cam.z); g.translate(-cam.x, -cam.y);
    g.drawImage(this.bg, 0, 0);
    // базы
    m.bases.forEach((b, k) => {
      g.strokeStyle = TEAM[k].color; g.lineWidth = 3; g.setLineDash([10, 8]);
      g.beginPath(); g.arc(b.x, b.y, b.r, 0, 7); g.stroke(); g.setLineDash([]);
      g.fillStyle = TEAM[k].color + '22'; g.beginPath(); g.arc(b.x, b.y, b.r, 0, 7); g.fill();
      if (s.cap[k] > 0) { g.strokeStyle = TEAM[1 - k].color; g.lineWidth = 8; g.beginPath(); g.arc(b.x, b.y, b.r + 8, -Math.PI / 2, -Math.PI / 2 + s.cap[k] / 100 * Math.PI * 2); g.stroke(); }
      g.fillStyle = '#15161a'; g.fillRect(b.x - 2, b.y - 30, 3, 32);
      g.fillStyle = TEAM[k].color; g.beginPath(); g.moveTo(b.x + 1, b.y - 30); g.lineTo(b.x + 24, b.y - 23); g.lineTo(b.x + 1, b.y - 16); g.fill();
    });
    // метка обучения
    const mk = s.tut?.mark;
    if (mk) {
      const pul = 1 + Math.sin(now / 250) * 0.05;
      g.strokeStyle = '#ffd600'; g.lineWidth = 4; g.beginPath(); g.arc(mk.x, mk.y, mk.r * pul, 0, 7); g.stroke();
      g.fillStyle = 'rgba(255,214,0,.16)'; g.beginPath(); g.arc(mk.x, mk.y, mk.r * pul, 0, 7); g.fill();
    }
    // остовы
    for (const t of s.tanks) if (!t.alive) this.tank(g, t, true, now);
    // снаряды
    for (const sh of s.shells) {
      g.strokeStyle = sh.team === 0 ? 'rgba(255,240,170,.95)' : 'rgba(255,190,150,.95)'; g.lineWidth = 3;
      g.beginPath(); g.moveTo(sh.x, sh.y); g.lineTo(sh.x - sh.vx * 0.022, sh.y - sh.vy * 0.022); g.stroke();
    }
    // танки
    for (const t of s.tanks) if (t.alive && (t.team === 0 || t.vis[0] > 0)) this.tank(g, t, false, now);
    g.drawImage(this.bush, 0, 0);
    // свой танк в кусте — контур поверх
    for (const t of s.tanks) if (t.alive && t.team === 0 && E.tileAt(m, t.x, t.y) === 'b') { g.strokeStyle = 'rgba(255,255,255,.7)'; g.lineWidth = 1.5; g.setLineDash([4, 4]); g.beginPath(); g.arc(t.x, t.y, t.st.len * 0.6, 0, 7); g.stroke(); g.setLineDash([]); }
    // подписи и полоски прочности
    for (const t of s.tanks) {
      if (!t.alive || (t.team !== 0 && t.vis[0] <= 0) || t.isPlayer) continue;
      const w = 46, x = t.x - w / 2, y = t.y - t.st.len * 0.75 - 12;
      g.fillStyle = 'rgba(21,22,26,.75)'; g.fillRect(x - 1, y - 1, w + 2, 7);
      g.fillStyle = TEAM[t.team].color; g.fillRect(x, y, w * t.hp / t.st.hp, 5);
      g.font = '700 11px Onest, sans-serif'; g.textAlign = 'center'; g.fillStyle = '#15161a'; g.fillText(t.name, t.x, y - 4);
    }
    // эффекты
    for (const f of s.fx) {
      const age = s.t - f.t;
      if (f.type === 'shot' && age < 0.08) { g.fillStyle = 'rgba(255,220,120,.9)'; g.beginPath(); g.arc(f.x + Math.cos(f.a) * 8, f.y + Math.sin(f.a) * 8, 10, 0, 7); g.fill(); }
      if (f.type === 'dust' && age < 0.5) { g.fillStyle = `rgba(120,110,90,${0.6 - age})`; g.beginPath(); g.arc(f.x, f.y, 6 + age * 30, 0, 7); g.fill(); }
      if (f.type === 'boom' && age < 1.2) { g.fillStyle = `rgba(255,${150 - age * 100},40,${1 - age / 1.2})`; g.beginPath(); g.arc(f.x, f.y, 20 + age * 60, 0, 7); g.fill(); }
      if ((f.type === 'pen' || f.type === 'rico' || f.type === 'block') && age < 1.2) {
        const mine = f.from === s.player || f.to === s.player;
        if (f.type === 'pen' && age < 0.2) { g.fillStyle = 'rgba(255,160,60,.9)'; g.beginPath(); g.arc(f.x, f.y, 8, 0, 7); g.fill(); }
        if (mine) {
          g.font = `800 ${f.type === 'pen' ? 17 : 13}px Onest, sans-serif`; g.textAlign = 'center';
          g.fillStyle = f.to === s.player ? `rgba(255,80,60,${1 - age / 1.2})` : f.type === 'pen' ? `rgba(255,214,0,${1 - age / 1.2})` : `rgba(255,255,255,${1 - age / 1.2})`;
          g.strokeStyle = `rgba(21,22,26,${0.8 - age / 1.5})`; g.lineWidth = 3;
          g.strokeText(f.text, f.x, f.y - 14 - age * 30); g.fillText(f.text, f.x, f.y - 14 - age * 30);
        }
      }
    }
    // прицел игрока
    if (me.alive) this.aim(g, s, me);
    g.restore();
  }

  tank(g, t, dead, now) {
    if (SPR.ready && SPR.tanks[t.key]) return this.spriteTank(g, t, dead, now);
    this.vectorTank(g, t, dead, now);
  }

  // спрайты из ImageGemerator: корпус и башня отдельно, тонированы в цвет команды
  spriteTank(g, t, dead, now) {
    const sp = SPR.tanks[t.key], st = t.st, L = st.len, W = st.wid;
    const tint = dead ? 2 : t.team;
    const hk = L * 1.18 / sp.hull.w, hw = sp.hull.w * hk, hh = sp.hull.h * hk;
    g.save(); g.translate(t.x, t.y); g.rotate(t.a);
    g.drawImage(sp.hull.shadow, -hw / 2 + 3, -hh / 2 + 4, hw, hh);
    g.drawImage(sp.hull.tint[tint], -hw / 2, -hh / 2, hw, hh);
    g.restore();
    const tu = sp.turret, bl = st.cls === 'td' ? L * 0.82 : L * 0.7;
    let tk = bl / Math.max(1, tu.w - tu.px);
    tk = Math.max(W * 0.55 / tu.h, Math.min(W * 0.95 / tu.h, tk));
    g.save(); g.translate(t.x, t.y); g.rotate(t.ta);
    g.drawImage(tu.shadow, -tu.px * tk + 2, -tu.py * tk + 3, tu.w * tk, tu.h * tk);
    g.drawImage(tu.tint[tint], -tu.px * tk, -tu.py * tk, tu.w * tk, tu.h * tk);
    g.restore();
    if (dead) this.smoke(g, t, now);
  }

  smoke(g, t, now) { g.fillStyle = 'rgba(60,60,60,.35)'; for (let k = 0; k < 3; k++) { const ph = (now / 1600 + k / 3 + t.id * 0.13) % 1; g.beginPath(); g.arc(t.x + Math.sin(ph * 6 + k) * 6, t.y - ph * 40, 6 + ph * 10, 0, 7); g.fill(); } }

  vectorTank(g, t, dead, now) {
    const st = t.st, L = st.len, W = st.wid, col = dead ? '#4a4a48' : TEAM[t.team].color, dark = dead ? '#30302f' : TEAM[t.team].dark;
    g.save(); g.translate(t.x, t.y); g.rotate(t.a);
    g.fillStyle = 'rgba(0,0,0,.25)'; g.fillRect(-L / 2 + 3, -W / 2 + 4, L, W);
    g.fillStyle = '#25272b'; g.fillRect(-L / 2, -W / 2 - 3, L, 7); g.fillRect(-L / 2, W / 2 - 4, L, 7);
    if (!dead) { g.fillStyle = 'rgba(255,255,255,.18)'; const off = (now / 30 * Math.sign(t.v || 0)) % 6; for (let k = -L / 2 + off; k < L / 2; k += 6) { g.fillRect(k, -W / 2 - 3, 2, 7); g.fillRect(k, W / 2 - 4, 2, 7); } }
    g.fillStyle = col; g.strokeStyle = '#15161a'; g.lineWidth = 2;
    g.beginPath(); g.roundRect(-L / 2 + 2, -W / 2 + 2, L - 4, W - 4, 5); g.fill(); g.stroke();
    g.fillStyle = dark; g.fillRect(L / 2 - 8, -W / 2 + 4, 4, W - 8);
    g.restore();
    g.save(); g.translate(t.x, t.y); g.rotate(t.ta);
    g.fillStyle = dead ? '#3a3a39' : '#15161a';
    const bl = st.cls === 'td' ? L * 0.75 : L * 0.62;
    g.fillRect(0, -2.5, bl, 5);
    g.fillStyle = col; g.strokeStyle = '#15161a'; g.lineWidth = 2;
    if (st.cls === 'td') { g.beginPath(); g.roundRect(-W * 0.35, -W * 0.32, W * 0.75, W * 0.64, 4); g.fill(); g.stroke(); }
    else { g.beginPath(); g.arc(0, 0, W * 0.36, 0, 7); g.fill(); g.stroke(); }
    g.restore();
    if (dead) this.smoke(g, t, now);
  }

  aim(g, s, me) {
    const w = this.toWorld(this.mouse.x, this.mouse.y);
    const d = Math.max(40, Math.hypot(w.x - me.x, w.y - me.y));
    const ax = me.x + Math.cos(me.ta) * d, ay = me.y + Math.sin(me.ta) * d;
    const r = Math.max(6, d * Math.tan(me.disp));
    // индикатор пробития: под прицелом видимый враг?
    let color = 'rgba(255,255,255,.9)', label = '';
    const target = s.tanks.find(t => t.alive && t.team !== me.team && t.vis[0] > 0 && Math.hypot(t.x - ax, t.y - ay) < t.st.len * 0.7);
    if (target) {
      const dx = target.x - me.x, dy = target.y - me.y, dl = Math.hypot(dx, dy) || 1;
      const lx0 = (ax - target.x) * Math.cos(-target.a) - (ay - target.y) * Math.sin(-target.a);
      const ly0 = (ax - target.x) * Math.sin(-target.a) + (ay - target.y) * Math.cos(-target.a);
      const ok = E.armorCheck(target, lx0 || 0.01, ly0, dx / dl, dy / dl, me.st.pen, 0.5);
      const lo = E.armorCheck(target, lx0 || 0.01, ly0, dx / dl, dy / dl, me.st.pen, 0);
      color = ok.res !== 'pen' ? 'rgba(255,70,50,.95)' : lo.res === 'pen' ? 'rgba(60,220,120,.95)' : 'rgba(255,210,0,.95)';
      label = ok.res === 'rico' ? 'рикошет' : `${Math.round(ok.eff)} мм`;
    }
    g.strokeStyle = 'rgba(21,22,26,.6)'; g.lineWidth = 4; g.beginPath(); g.arc(ax, ay, r, 0, 7); g.stroke();
    g.strokeStyle = color; g.lineWidth = 2; g.beginPath(); g.arc(ax, ay, r, 0, 7); g.stroke();
    // перезарядка
    const rl = Math.max(0, me.reloadT) / me.st.reload;
    if (rl > 0) { g.strokeStyle = 'rgba(255,255,255,.85)'; g.lineWidth = 3; g.beginPath(); g.arc(ax, ay, r + 7, -Math.PI / 2, -Math.PI / 2 + (1 - rl) * Math.PI * 2); g.stroke(); }
    g.fillStyle = color; g.fillRect(ax - 1, ay - 1, 3, 3);
    if (label) { g.font = '700 12px JetBrains Mono, monospace'; g.textAlign = 'center'; g.fillStyle = color; g.fillText(label, ax, ay + r + 20); }
    g.strokeStyle = 'rgba(255,255,255,.4)'; g.lineWidth = 1; g.beginPath(); g.moveTo(w.x - 6, w.y); g.lineTo(w.x + 6, w.y); g.moveTo(w.x, w.y - 6); g.lineTo(w.x, w.y + 6); g.stroke();
  }

  minimap(cv, s) {
    const m = s.map, g = cv.getContext('2d'), sc = cv.width / (m.w * TILE);
    g.fillStyle = m.ground; g.fillRect(0, 0, cv.width, cv.height);
    for (let i = 0; i < m.tiles.length; i++) {
      const c = m.tiles[i]; if (c === '.') continue;
      g.fillStyle = { b: '#4e8440', R: '#7d8288', B: '#9a5a48', W: '#6e9fc4', s: '#e3cf9a', '=': '#9b7a52' }[c];
      g.fillRect((i % m.w) * TILE * sc, Math.floor(i / m.w) * TILE * sc, TILE * sc + 0.5, TILE * sc + 0.5);
    }
    m.bases.forEach((b, k) => { g.strokeStyle = TEAM[k].color; g.lineWidth = 2; g.beginPath(); g.arc(b.x * sc, b.y * sc, b.r * sc, 0, 7); g.stroke(); });
    if (s.tut?.mark) { const mk = s.tut.mark; g.fillStyle = '#ffd600'; g.strokeStyle = '#15161a'; g.lineWidth = 1.5; g.beginPath(); g.arc(mk.x * sc, mk.y * sc, 5, 0, 7); g.fill(); g.stroke(); }
    for (const t of s.tanks) {
      if (!t.alive || (t.team !== 0 && t.vis[0] <= 0)) continue;
      g.fillStyle = t.isPlayer ? '#ffffff' : TEAM[t.team].color; g.strokeStyle = '#15161a'; g.lineWidth = 1;
      g.beginPath(); g.arc(t.x * sc, t.y * sc, t.isPlayer ? 4.5 : 3.5, 0, 7); g.fill(); g.stroke();
    }
    const v = this.toWorld(0, 0), v2 = this.toWorld(this.vw, this.vh);
    g.strokeStyle = 'rgba(255,255,255,.7)'; g.lineWidth = 1; g.strokeRect(v.x * sc, v.y * sc, (v2.x - v.x) * sc, (v2.y - v.y) * sc);
  }
}

// крупный вид танка для ангара
export function drawTankPreview(cv, key, team = 0) {
  const g = cv.getContext('2d'), st = E.statsFor(key);
  g.clearRect(0, 0, cv.width, cv.height);
  const R = new Renderer(cv);
  const k = Math.min(cv.width, cv.height) / (52 * 1.25) * (0.75 + 0.25 * st.len / 52);
  g.save(); g.translate(cv.width / 2, cv.height / 2); g.scale(k, k); g.rotate(-0.3); g.translate(-6, 0);
  R.tank(g, { x: 0, y: 0, a: 0, ta: 0.25, st, team, key, v: 0, id: 0 }, false, 0);
  g.restore();
}
