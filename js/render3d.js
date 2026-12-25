// 3D-отрисовка «Бронехода» на three.js. Правила, боты и состояние — тот же engine.js, что и в 2D.
// Мир: x → X, y → Z, высота → Y. Угол движка a → rotation.y = −a.
import * as T from './lib/three.min.js';
import { TILE, TEAM } from './data.js';
import * as E from './engine.js';
import { Renderer, SPR, focusOf } from './render.js';

const hash = (i, k = 0) => { let h = (i * 374761393 + k * 668265263) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
const V = (x, y, h = 0) => new T.Vector3(x, h, y);
const std = (color, extra = {}) => new T.MeshStandardMaterial({ color, roughness: 0.75, metalness: 0.15, flatShading: true, ...extra });

// неровный «камень»: икосаэдр со сдвинутыми вершинами
function lumpy(seed, amp = 0.22) {
  const g = new T.IcosahedronGeometry(1, 1), p = g.attributes.position, seen = new Map();
  for (let i = 0; i < p.count; i++) {
    const key = `${p.getX(i).toFixed(3)},${p.getY(i).toFixed(3)},${p.getZ(i).toFixed(3)}`;
    if (!seen.has(key)) seen.set(key, 1 + (hash(seen.size, seed) - 0.5) * 2 * amp);
    const k = seen.get(key); p.setXYZ(i, p.getX(i) * k, p.getY(i) * k, p.getZ(i) * k);
  }
  g.computeVertexNormals();
  return g;
}
// круглая мягкая текстура для вспышек, дыма и пыли
function blob(inner, outer) {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d'), gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, inner); gr.addColorStop(1, outer); g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; return t;
}

export class Renderer3D {
  constructor(cv, ov) {
    this.cv = cv; this.ov = ov; this.og = ov.getContext('2d');
    this.r = new T.WebGLRenderer({ canvas: cv, antialias: true, powerPreference: 'high-performance' });
    this.r.shadowMap.enabled = true; this.r.shadowMap.type = T.PCFShadowMap;
    this.r.outputColorSpace = T.SRGBColorSpace;
    this.scene = new T.Scene();
    this.scene.background = new T.Color('#b8cfe0');
    this.scene.fog = new T.Fog('#b8cfe0', 1100, 2600);
    this.camera = new T.PerspectiveCamera(48, 1, 5, 6000);
    this.scene.add(new T.HemisphereLight('#f2f7ff', '#5d6b3c', 1.25));
    const sun = this.sun = new T.DirectionalLight('#fff1d6', 2.4);
    sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -650, right: 650, top: 650, bottom: -650, near: 10, far: 2200 });
    sun.shadow.bias = -0.0008; sun.shadow.normalBias = 1.5;
    this.scene.add(sun, sun.target);
    this.cam = { x: 0, y: 0, z: 1 }; this.mouse = { x: 0, y: 0 };
    this.mode = 'top'; this.yaw = -Math.PI / 4; this.zoom = 1;
    this.flat = new Renderer(document.createElement('canvas')); this.flat.flat = true;
    this.ray = new T.Raycaster(); this.ground = new T.Plane(new T.Vector3(0, 1, 0), 0);
    this.tex = { flash: blob('rgba(255,240,180,1)', 'rgba(255,140,40,0)'), smoke: blob('rgba(70,70,70,.8)', 'rgba(70,70,70,0)'), dust: blob('rgba(150,135,105,.8)', 'rgba(150,135,105,0)'), fire: blob('rgba(255,210,120,1)', 'rgba(220,60,20,0)') };
    this.mats = {
      track: std('#2a2c30', { roughness: 0.9 }), wheel: std('#45484d'), gun: std('#24262a', { metalness: 0.4 }),
      dead: std('#3d3c3a', { roughness: 1 }), deadDark: std('#262524', { roughness: 1 }),
      team: TEAM.map(t => std(t.color)), teamDark: TEAM.map(t => std(t.dark)),
      shell: new T.MeshBasicMaterial({ color: '#fff2a0' }),
    };
    this.world = null; this.tanks = new Map(); this.fxObj = new WeakMap(); this.fxLive = new Set();
  }

  resize() {
    const dpr = Math.min(2, devicePixelRatio || 1), w = this.cv.clientWidth, h = this.cv.clientHeight;
    this.r.setPixelRatio(dpr); this.r.setSize(w, h, false);
    this.ov.width = w * dpr; this.ov.height = h * dpr; this.dpr = dpr; this.vw = w; this.vh = h;
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    this.zoom = Math.max(0.8, Math.min(1.5, 1100 / Math.max(500, Math.min(w, h * 1.4))));
  }
  setMode(m) { this.mode = m; }
  toggleMode() { this.mode = this.mode === 'top' ? 'chase' : 'top'; return this.mode; }

  // ---------- сцена карты ----------
  build(m) {
    if (this.world) { this.scene.remove(this.world); this.world.traverse(o => { o.geometry?.dispose(); if (o.material?.map && o.material.map !== this.tex.flash) o.material.map.dispose?.(); }); }
    for (const o of this.tanks.values()) this.scene.remove(o.hull, o.tur);
    this.tanks.clear();
    const W = m.w * TILE, H = m.h * TILE, world = this.world = new T.Group();
    this.scene.add(world); this.map = m;
    // земля — та же нарисованная карта, что в 2D (трава, дорога, песок, вода, мосты)
    this.flat.build(m);
    const gt = new T.CanvasTexture(this.flat.bg); gt.colorSpace = T.SRGBColorSpace; gt.anisotropy = this.r.capabilities.getMaxAnisotropy();
    const ground = new T.Mesh(new T.PlaneGeometry(W, H), new T.MeshStandardMaterial({ map: gt, roughness: 1 }));
    ground.rotation.x = -Math.PI / 2; ground.position.set(W / 2, 0, H / 2); ground.receiveShadow = true; world.add(ground);
    const outside = new T.Mesh(new T.PlaneGeometry(9000, 9000), new T.MeshStandardMaterial({ color: new T.Color(m.ground).multiplyScalar(0.72), roughness: 1 }));
    outside.rotation.x = -Math.PI / 2; outside.position.set(W / 2, -0.6, H / 2); outside.receiveShadow = true; world.add(outside);
    // вода чуть блестит поверх текстуры
    const wet = [];
    for (let i = 0; i < m.tiles.length; i++) if (m.tiles[i] === 'W') wet.push(i);
    if (wet.length) {
      const wm = new T.InstancedMesh(new T.PlaneGeometry(TILE + 2, TILE + 2), new T.MeshStandardMaterial({ color: '#7fb6d6', transparent: true, opacity: 0.28, roughness: 0.15, metalness: 0.3 }), wet.length);
      const q = new T.Quaternion().setFromEuler(new T.Euler(-Math.PI / 2, 0, 0)), mx = new T.Matrix4();
      wet.forEach((i, k) => { mx.compose(V((i % m.w + 0.5) * TILE, (Math.floor(i / m.w) + 0.5) * TILE, 0.8), q, new T.Vector3(1, 1, 1)); wm.setMatrixAt(k, mx); });
      world.add(wm);
    }
    this.buildHouses(m, world);
    this.buildRocksBushes(m, world);
    this.buildBases(m, world);
    this.buildMark(world);
    // пул снарядов
    this.shellPool = [];
    const sg = new T.BoxGeometry(14, 2.6, 2.6);
    for (let k = 0; k < 40; k++) { const sm = new T.Mesh(sg, this.mats.shell); sm.visible = false; world.add(sm); this.shellPool.push(sm); }
    this.fxLive.clear(); this.fxObj = new WeakMap(); this.smokes = new Map();
    this.boomLight = new T.PointLight('#ffb060', 0, 420, 1.6); world.add(this.boomLight);
  }

  buildHouses(m, world) {
    const seen = new Uint8Array(m.tiles.length);
    const walls = [std('#e9dfc8'), std('#d9cdb2'), std('#efe6d3')], roofs = [std('#b4513a'), std('#6d7783'), std('#9b4430')], trim = std('#7a5b3d');
    for (let i = 0; i < m.tiles.length; i++) {
      if (m.tiles[i] !== 'B' || seen[i]) continue;
      let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1; const q = [i]; seen[i] = 1;
      while (q.length) {
        const k = q.pop(), x = k % m.w, y = (k / m.w) | 0;
        x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const nx = x + dx, ny = y + dy, n = ny * m.w + nx; if (nx >= 0 && ny >= 0 && nx < m.w && ny < m.h && !seen[n] && m.tiles[n] === 'B') { seen[n] = 1; q.push(n); } }
      }
      const w = (x1 - x0 + 1) * TILE, h = (y1 - y0 + 1) * TILE, cx = x0 * TILE + w / 2, cy = y0 * TILE + h / 2, j = hash(i, 7);
      const g = new T.Group(); g.position.copy(V(cx, cy));
      const along = w >= h, L = (along ? w : h) - 4, S = (along ? h : w) - 4, wallH = 26 + j * 10, roofH = S * 0.42;
      const body = new T.Mesh(new T.BoxGeometry(L, wallH, S), walls[Math.floor(j * 3)]); body.position.y = wallH / 2;
      const shape = new T.Shape(); shape.moveTo(-S / 2 - 4, 0); shape.lineTo(S / 2 + 4, 0); shape.lineTo(0, roofH); shape.lineTo(-S / 2 - 4, 0);
      const rg = new T.ExtrudeGeometry(shape, { depth: L + 8, bevelEnabled: false }); rg.translate(0, 0, -(L + 8) / 2);
      const roof = new T.Mesh(rg, roofs[Math.floor(hash(i, 8) * 3)]); roof.rotation.y = Math.PI / 2; roof.position.y = wallH;
      const chim = new T.Mesh(new T.BoxGeometry(7, 14, 7), trim); chim.position.set(L * 0.25, wallH + roofH * 0.7, S * 0.15);
      // окна и дверь — тёмные полоски на стенах
      const winM = std('#3b4552'), door = new T.Mesh(new T.BoxGeometry(9, 15, 1), trim); door.position.set(0, 7.5, S / 2 + 0.6);
      g.add(body, roof, chim, door);
      for (const sx of [-L * 0.3, L * 0.3]) { const wi = new T.Mesh(new T.BoxGeometry(8, 7, 1), winM); wi.position.set(sx, wallH * 0.6, S / 2 + 0.6); g.add(wi); }
      if (!along) g.rotation.y = Math.PI / 2;
      g.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
      world.add(g);
    }
  }

  buildRocksBushes(m, world) {
    const rocks = [], bushes = [];
    for (let i = 0; i < m.tiles.length; i++) { if (m.tiles[i] === 'R') rocks.push(i); if (m.tiles[i] === 'b') bushes.push(i); }
    const mx = new T.Matrix4(), q = new T.Quaternion(), e = new T.Euler(), sc = new T.Vector3(), col = new T.Color();
    const pos = i => [(i % m.w + 0.5) * TILE, (Math.floor(i / m.w) + 0.5) * TILE];
    if (rocks.length) {
      const rm = new T.InstancedMesh(lumpy(3, 0.25), std('#8d9198', { roughness: 0.95 }), rocks.length * 2);
      let k = 0;
      for (const i of rocks) for (let n = 0; n < 2; n++) {
        const [x, y] = pos(i), r = n ? 9 + hash(i, 4) * 5 : 17 + hash(i, 5) * 5;
        e.set(hash(i, 6 + n) * 3, hash(i, 8 + n) * 6, 0); q.setFromEuler(e); sc.set(r * 1.15, r * (0.7 + hash(i, 10) * 0.3), r);
        mx.compose(V(x + (n ? (hash(i, 11) - 0.5) * 22 : 0), y + (n ? (hash(i, 12) - 0.5) * 22 : 0), r * 0.35), q, sc); rm.setMatrixAt(k++, mx);
      }
      rm.castShadow = rm.receiveShadow = true; world.add(rm);
    }
    if (bushes.length) {
      const bm = new T.InstancedMesh(lumpy(9, 0.18), std('#ffffff', { roughness: 0.9, transparent: true, opacity: 0.92 }), bushes.length * 3);
      let k = 0;
      for (const i of bushes) for (let n = 0; n < 3; n++) {
        const [x, y] = pos(i), r = 12 + hash(i, 20 + n) * 7, a = n * 2.1 + hash(i, 23) * 3;
        e.set(0, hash(i, 24 + n) * 6, 0); q.setFromEuler(e); sc.set(r, r * 0.85, r);
        mx.compose(V(x + Math.cos(a) * 9, y + Math.sin(a) * 9, r * 0.75), q, sc); bm.setMatrixAt(k, mx);
        bm.setColorAt(k++, col.setHSL(0.27 + hash(i, 27 + n) * 0.05, 0.5, 0.3 + hash(i, 30 + n) * 0.1));
      }
      bm.castShadow = true; bm.receiveShadow = true; world.add(bm);
      this.bushMesh = bm;
    } else this.bushMesh = null;
  }

  buildBases(m, world) {
    this.caps = [];
    m.bases.forEach((b, k) => {
      const c = TEAM[k].color;
      const disc = new T.Mesh(new T.CircleGeometry(b.r, 48), new T.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.14, depthWrite: false }));
      disc.rotation.x = -Math.PI / 2; disc.position.copy(V(b.x, b.y, 0.9));
      const ring = new T.Mesh(new T.RingGeometry(b.r - 3, b.r, 64), new T.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.8, depthWrite: false }));
      ring.rotation.x = -Math.PI / 2; ring.position.copy(V(b.x, b.y, 1));
      const pole = new T.Mesh(new T.CylinderGeometry(1.5, 1.5, 70, 8), this.mats.gun); pole.position.copy(V(b.x, b.y, 35)); pole.castShadow = true;
      const flag = new T.Mesh(new T.PlaneGeometry(30, 18, 6, 1), new T.MeshStandardMaterial({ color: c, side: T.DoubleSide, roughness: 0.8 }));
      flag.position.copy(V(b.x + 15, b.y, 60)); flag.castShadow = true;
      const cap = new T.Mesh(new T.RingGeometry(b.r + 4, b.r + 12, 64, 1, 0, 0.001), new T.MeshBasicMaterial({ color: TEAM[1 - k].color, transparent: true, opacity: 0.9, depthWrite: false }));
      cap.rotation.x = -Math.PI / 2; cap.position.copy(V(b.x, b.y, 1.2));
      world.add(disc, ring, pole, flag, cap);
      this.caps.push({ mesh: cap, b, v: 0, flag });
    });
  }

  // метка обучения: жёлтое кольцо на земле, столб света и стрелка над ним
  buildMark(world) {
    const g = this.mark = new T.Group(), y = '#ffd600';
    const ring = new T.Mesh(new T.RingGeometry(44, 50, 48), new T.MeshBasicMaterial({ color: y, transparent: true, opacity: 0.9, depthWrite: false }));
    ring.rotation.x = -Math.PI / 2; ring.position.y = 1.5;
    const beam = new T.Mesh(new T.CylinderGeometry(7, 7, 260, 12, 1, true), new T.MeshBasicMaterial({ color: y, transparent: true, opacity: 0.22, blending: T.AdditiveBlending, depthWrite: false, side: T.DoubleSide }));
    beam.position.y = 130;
    const arrow = new T.Mesh(new T.CylinderGeometry(14, 0, 26, 4), new T.MeshBasicMaterial({ color: y }));
    g.add(ring, beam, arrow); g.visible = false;
    g.userData = { ring, arrow };
    world.add(g);
  }

  // ---------- танк ----------
  makeTank(t) {
    const st = t.st, L = st.len, W = st.wid, hh = Math.max(8, W * 0.34), heavy = st.cls === 'heavy', td = st.cls === 'td';
    const hull = new T.Group(), tur = new T.Group();
    const trackW = W * 0.24;
    for (const sz of [-1, 1]) {
      const tr = new T.Mesh(new T.BoxGeometry(L, 9, trackW), this.mats.track); tr.position.set(0, 4.5, sz * (W / 2 - trackW / 2)); hull.add(tr);
      for (let k = 0; k < 4; k++) { const wh = new T.Mesh(new T.CylinderGeometry(3.6, 3.6, trackW + 1, 10), this.mats.wheel); wh.rotation.x = Math.PI / 2; wh.position.set(-L * 0.36 + k * L * 0.24, 4.5, sz * (W / 2 - trackW / 2)); hull.add(wh); }
    }
    // корпус: верх — картинка корпуса из ImageGemerator, бока — цвет команды
    let topMat = this.mats.team[t.team];
    const spr = SPR.ready && SPR.tanks[t.key];
    if (spr) {
      const tx = new T.CanvasTexture(spr.hull.tint[t.team]); tx.colorSpace = T.SRGBColorSpace; tx.repeat.set(1, 0.62); tx.offset.set(0, 0.19);
      topMat = std('#ffffff', { map: tx, flatShading: false });
    }
    const side = this.mats.team[t.team];
    const body = new T.Mesh(new T.BoxGeometry(L * 0.9, hh, W - trackW * 0.6), [side, side, topMat, side, side, side]);
    body.position.y = 8 + hh / 2; hull.add(body);
    const glacis = new T.Mesh(new T.BoxGeometry(L * 0.16, hh * 0.85, W - trackW * 0.8), this.mats.teamDark[t.team]);
    glacis.position.set(L * 0.43, 8 + hh * 0.42, 0); glacis.rotation.z = -0.65; hull.add(glacis);
    // башня
    const ty = 8 + hh, th = hh * (heavy ? 0.95 : 0.8), tm = this.mats.team[t.team];
    let turretBody, rTur;
    if (td) { turretBody = new T.Mesh(new T.BoxGeometry(L * 0.42, th * 0.8, W * 0.62), tm); turretBody.position.set(L * 0.08, ty + th * 0.4, 0); rTur = L * 0.25; }
    else if (heavy) { turretBody = new T.Mesh(new T.BoxGeometry(W * 0.72, th, W * 0.62), tm); turretBody.position.set(-W * 0.04, ty + th / 2, 0); rTur = W * 0.34; }
    else { turretBody = new T.Mesh(new T.CylinderGeometry(W * 0.28, W * 0.33, th, 12), tm); turretBody.position.set(0, ty + th / 2, 0); rTur = W * 0.3; }
    tur.add(turretBody);
    const hatch = new T.Mesh(new T.CylinderGeometry(W * 0.09, W * 0.09, 2, 10), this.mats.teamDark[t.team]); hatch.position.set(-rTur * 0.3, ty + th + 1, W * 0.1); tur.add(hatch);
    const bl = td ? L * 0.8 : L * 0.66, br = heavy || td ? 2.6 : 2.1;
    const barrel = new T.Mesh(new T.CylinderGeometry(br, br * 1.1, bl, 10), this.mats.gun); barrel.rotation.z = -Math.PI / 2; barrel.position.set(rTur * 0.6 + bl / 2, ty + th * 0.5, 0); tur.add(barrel);
    const muzzle = new T.Mesh(new T.CylinderGeometry(br * 1.5, br * 1.5, 5, 10), this.mats.gun); muzzle.rotation.z = -Math.PI / 2; muzzle.position.set(rTur * 0.6 + bl - 1, ty + th * 0.5, 0); tur.add(muzzle);
    const mant = new T.Mesh(new T.BoxGeometry(6, th * 0.7, W * 0.3), this.mats.teamDark[t.team]); mant.position.set(rTur * 0.95, ty + th * 0.5, 0); tur.add(mant);
    for (const g of [hull, tur]) g.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    this.scene.add(hull, tur);
    const o = { hull, tur, dead: false, muzzle: { x: rTur * 0.6 + bl, h: ty + th * 0.5 }, top: ty + th + 10, recoil: 0 };
    this.tanks.set(t.id, o);
    return o;
  }
  killTank(o) {
    o.dead = true;
    for (const g of [o.hull, o.tur]) g.traverse(m => { if (m.isMesh) m.material = m.material === this.mats.track || m.material === this.mats.gun ? this.mats.deadDark : this.mats.dead; });
    o.tur.rotation.z = 0.08; o.tur.position.y = -1.5;
  }

  // ---------- кадр ----------
  draw(s, now) {
    const m = s.map;
    if (this.map !== m) this.build(m);
    const me = s.tanks[s.player];
    const focus = focusOf(s, this.specId);
    this.cam.x += (focus.x - this.cam.x) * 0.15; this.cam.y += (focus.y - this.cam.y) * 0.15;
    // танки
    for (const t of s.tanks) {
      const o = this.tanks.get(t.id) || this.makeTank(t);
      if (!t.alive && !o.dead) this.killTank(o);
      const vis = !t.alive || t.team === 0 || t.vis[0] > 0;
      o.hull.visible = o.tur.visible = vis;
      o.hull.position.copy(V(t.x, t.y)); o.hull.rotation.y = -t.a;
      o.tur.position.x = t.x; o.tur.position.z = t.y; o.tur.rotation.y = -t.ta;
      if (o.recoil > 0) { o.recoil = Math.max(0, o.recoil - 0.06); }
    }
    // снаряды
    let k = 0;
    for (const sh of s.shells) { const p = this.shellPool[k++]; if (!p) break; p.visible = true; p.position.copy(V(sh.x, sh.y, 16)); p.rotation.y = -Math.atan2(sh.vy, sh.vx); }
    for (; k < this.shellPool.length; k++) this.shellPool[k].visible = false;
    this.effects(s, now);
    // свой танк в кусте — кусты становятся полупрозрачными, чтобы его было видно
    if (this.bushMesh) { const o = me.alive && E.tileAt(m, me.x, me.y) === 'b' ? 0.42 : 0.92, mt = this.bushMesh.material; mt.opacity += (o - mt.opacity) * 0.15; }
    const mk = s.tut?.mark;
    this.mark.visible = !!mk;
    if (mk) {
      const { ring, arrow } = this.mark.userData;
      this.mark.position.copy(V(mk.x, mk.y));
      ring.scale.setScalar(mk.r / 50 * (1 + Math.sin(now / 250) * 0.04)); ring.material.opacity = 0.65 + Math.sin(now / 250) * 0.25;
      arrow.position.y = 70 + Math.sin(now / 300) * 8; arrow.rotation.y = now / 600;
    }
    // база: дуга захвата, флаг колышется
    for (const [k2, c] of this.caps.entries()) {
      const v = s.cap[k2];
      if (Math.abs(v - c.v) > 0.4 || (v === 0) !== (c.v === 0)) { c.v = v; c.mesh.geometry.dispose(); c.mesh.geometry = new T.RingGeometry(c.b.r + 4, c.b.r + 12, 64, 1, Math.PI / 2, Math.max(0.001, v / 100 * Math.PI * 2)); }
      c.flag.rotation.y = Math.sin(now / 600 + k2) * 0.25;
    }
    // камера
    const cam = this.camera, z = this.zoom;
    if (this.mode === 'chase') {
      this.yaw += Math.atan2(Math.sin(focus.a - this.yaw), Math.cos(focus.a - this.yaw)) * 0.06;
      const fx = Math.cos(this.yaw), fy = Math.sin(this.yaw);
      cam.position.copy(V(this.cam.x - fx * 250 * z, this.cam.y - fy * 250 * z, 150 * z));
      cam.lookAt(V(this.cam.x + fx * 170, this.cam.y + fy * 170, 10));
    } else {
      cam.position.copy(V(this.cam.x, this.cam.y + 470 * z, 780 * z));
      cam.lookAt(V(this.cam.x, this.cam.y + 30, 0));
    }
    const dist = cam.position.distanceTo(V(this.cam.x, this.cam.y));
    this.cam.z = this.vh / (2 * dist * Math.tan(cam.fov * Math.PI / 360));
    this.sun.position.copy(V(this.cam.x - 380, this.cam.y - 260, 700)); this.sun.target.position.copy(V(this.cam.x, this.cam.y));
    this.r.render(this.scene, cam);
    this.overlay(s, me);
  }

  effects(s, now) {
    const alive = new Set();
    let boom = 0;
    for (const f of s.fx) {
      const age = s.t - f.t;
      let o = this.fxObj.get(f);
      if (!o) {
        const texKey = { shot: 'flash', boom: 'fire', dust: 'dust', pen: 'flash' }[f.type];
        if (!texKey) continue;
        o = new T.Sprite(new T.SpriteMaterial({ map: this.tex[texKey], transparent: true, depthWrite: false, blending: f.type === 'dust' ? T.NormalBlending : T.AdditiveBlending }));
        const tk = f.type === 'shot' ? this.tanks.get(f.from) : null;
        if (tk) { tk.recoil = 1; o.position.copy(V(f.x + Math.cos(f.a) * 6, f.y + Math.sin(f.a) * 6, tk.muzzle.h)); } else o.position.copy(V(f.x, f.y, f.type === 'boom' ? 14 : 12));
        this.world.add(o); this.fxObj.set(f, o); this.fxLive.add(o);
      }
      alive.add(o);
      const mt = o.material;
      if (f.type === 'shot') { const k = age / 0.12; o.scale.setScalar(26 * (1 + k)); mt.opacity = Math.max(0, 1 - k); }
      else if (f.type === 'pen') { const k = age / 0.25; o.scale.setScalar(16 + k * 10); mt.opacity = Math.max(0, 1 - k); }
      else if (f.type === 'dust') { const k = age / 0.6; o.scale.setScalar(12 + k * 30); mt.opacity = Math.max(0, 0.8 - k); }
      else if (f.type === 'boom') { const k = age / 1.2; o.scale.setScalar(40 + k * 120); mt.opacity = Math.max(0, 1 - k); o.position.y = 14 + k * 30; if (age < 0.5) boom = Math.max(boom, 1 - age / 0.5); }
    }
    for (const o of this.fxLive) if (!alive.has(o)) { this.world.remove(o); o.material.dispose(); this.fxLive.delete(o); }
    this.boomLight.intensity = boom * 4e4;
    const bf = s.fx.find(f => f.type === 'boom' && s.t - f.t < 0.5); if (bf) this.boomLight.position.copy(V(bf.x, bf.y, 40));
    // дым над подбитыми
    for (const t of s.tanks) {
      if (t.alive) continue;
      let sm = this.smokes.get(t.id);
      if (!sm) { sm = [0, 1, 2].map(() => { const p = new T.Sprite(new T.SpriteMaterial({ map: this.tex.smoke, transparent: true, depthWrite: false })); this.world.add(p); return p; }); this.smokes.set(t.id, sm); }
      sm.forEach((p, k) => { const ph = (now / 2200 + k / 3 + t.id * 0.13) % 1; p.position.copy(V(t.x + Math.sin(ph * 6 + k) * 6, t.y, 20 + ph * 90)); p.scale.setScalar(16 + ph * 40); p.material.opacity = 0.7 * (1 - ph); });
    }
  }

  // ---------- проекции ----------
  project(x, y, h = 0) { const v = V(x, y, h).project(this.camera); return { x: (v.x + 1) / 2 * this.vw, y: (1 - v.y) / 2 * this.vh, z: v.z }; }
  toWorld(sx, sy) {
    if (!this.vw) return { x: this.cam.x, y: this.cam.y };
    this.ray.setFromCamera(new T.Vector2(sx / this.vw * 2 - 1, -(sy / this.vh) * 2 + 1), this.camera);
    const hit = new T.Vector3();
    if (this.ray.ray.intersectPlane(this.ground, hit) && hit.distanceTo(this.camera.position) < 4000) return { x: hit.x, y: hit.z };
    const d = this.ray.ray.direction, l = Math.hypot(d.x, d.z) || 1;
    return { x: this.camera.position.x + d.x / l * 3000, y: this.camera.position.z + d.z / l * 3000 };
  }
  // направление стика на экране → направление в мире (для камеры «за танком»)
  stickDir(dx, dy) {
    if (this.mode !== 'chase') return { x: dx, y: dy };
    const fx = Math.cos(this.yaw), fy = Math.sin(this.yaw);
    return { x: -fx * dy - fy * dx, y: -fy * dy + fx * dx };
  }

  // ---------- 2D поверх: подписи, урон, прицел ----------
  overlay(s, me) {
    const g = this.og;
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0); g.clearRect(0, 0, this.vw, this.vh);
    for (const t of s.tanks) {
      if (!t.alive || (t.team !== 0 && t.vis[0] <= 0) || t.isPlayer) continue;
      const o = this.tanks.get(t.id), p = this.project(t.x, t.y, o ? o.top + 14 : 40);
      if (p.z > 1) continue;
      const w = 46, x = p.x - w / 2, y = p.y;
      g.fillStyle = 'rgba(21,22,26,.75)'; g.fillRect(x - 1, y - 1, w + 2, 7);
      g.fillStyle = TEAM[t.team].color; g.fillRect(x, y, w * t.hp / t.st.hp, 5);
      g.font = '700 11px Onest, Segoe UI, sans-serif'; g.textAlign = 'center'; g.fillStyle = '#15161a'; g.strokeStyle = 'rgba(255,255,255,.75)'; g.lineWidth = 3;
      g.strokeText(t.name, p.x, y - 4); g.fillText(t.name, p.x, y - 4);
    }
    for (const f of s.fx) {
      if (!(f.type === 'pen' || f.type === 'rico' || f.type === 'block')) continue;
      const age = s.t - f.t; if (age > 1.2 || !(f.from === s.player || f.to === s.player)) continue;
      const p = this.project(f.x, f.y, 30 + age * 40); if (p.z > 1) continue;
      g.font = `800 ${f.type === 'pen' ? 18 : 14}px Onest, Segoe UI, sans-serif`; g.textAlign = 'center';
      g.fillStyle = f.to === s.player ? `rgba(255,80,60,${1 - age / 1.2})` : f.type === 'pen' ? `rgba(255,214,0,${1 - age / 1.2})` : `rgba(255,255,255,${1 - age / 1.2})`;
      g.strokeStyle = `rgba(21,22,26,${0.8 - age / 1.5})`; g.lineWidth = 3; g.strokeText(f.text, p.x, p.y); g.fillText(f.text, p.x, p.y);
    }
    if (me.alive) this.aim(g, s, me);
  }

  aim(g, s, me) {
    const w = this.toWorld(this.mouse.x, this.mouse.y);
    const d = Math.max(40, Math.hypot(w.x - me.x, w.y - me.y));
    const ax = me.x + Math.cos(me.ta) * d, ay = me.y + Math.sin(me.ta) * d;
    const rw = Math.max(6, d * Math.tan(me.disp));
    let color = 'rgba(255,255,255,.9)', label = '';
    const target = s.tanks.find(t => t.alive && t.team !== me.team && t.vis[0] > 0 && Math.hypot(t.x - ax, t.y - ay) < t.st.len * 0.7);
    if (target) {
      const dx = target.x - me.x, dy = target.y - me.y, dl = Math.hypot(dx, dy) || 1;
      const lx0 = (ax - target.x) * Math.cos(-target.a) - (ay - target.y) * Math.sin(-target.a);
      const ly0 = (ax - target.x) * Math.sin(-target.a) + (ay - target.y) * Math.cos(-target.a);
      const ok = E.armorCheck(target, lx0 || 0.01, ly0, dx / dl, dy / dl, me.st.pen, 0.5), lo = E.armorCheck(target, lx0 || 0.01, ly0, dx / dl, dy / dl, me.st.pen, 0);
      color = ok.res !== 'pen' ? 'rgba(255,70,50,.95)' : lo.res === 'pen' ? 'rgba(60,220,120,.95)' : 'rgba(255,210,0,.95)';
      label = ok.res === 'rico' ? 'рикошет' : `${Math.round(ok.eff)} мм`;
    }
    // круг разброса лежит на земле — рисуем его эллипсом по проекции
    const c = this.project(ax, ay, 8), px = this.project(ax + rw, ay, 8), py = this.project(ax, ay + rw, 8);
    const rx = Math.max(5, Math.hypot(px.x - c.x, px.y - c.y)), ry = Math.max(4, Math.hypot(py.x - c.x, py.y - c.y));
    const ang = Math.atan2(px.y - c.y, px.x - c.x);
    g.strokeStyle = 'rgba(21,22,26,.6)'; g.lineWidth = 4; g.beginPath(); g.ellipse(c.x, c.y, rx, ry, ang, 0, 7); g.stroke();
    g.strokeStyle = color; g.lineWidth = 2; g.beginPath(); g.ellipse(c.x, c.y, rx, ry, ang, 0, 7); g.stroke();
    const rl = Math.max(0, me.reloadT) / me.st.reload;
    if (rl > 0) { g.strokeStyle = 'rgba(255,255,255,.85)'; g.lineWidth = 3; g.beginPath(); g.arc(c.x, c.y, Math.max(rx, ry) + 8, -Math.PI / 2, -Math.PI / 2 + (1 - rl) * Math.PI * 2); g.stroke(); }
    g.fillStyle = color; g.fillRect(c.x - 1, c.y - 1, 3, 3);
    if (label) { g.font = '700 12px JetBrains Mono, Consolas, monospace'; g.textAlign = 'center'; g.fillStyle = color; g.fillText(label, c.x, c.y + Math.max(rx, ry) + 20); }
    const mx = this.mouse.x, my = this.mouse.y;
    g.strokeStyle = 'rgba(255,255,255,.6)'; g.lineWidth = 1.5; g.beginPath(); g.moveTo(mx - 7, my); g.lineTo(mx + 7, my); g.moveTo(mx, my - 7); g.lineTo(mx, my + 7); g.stroke();
  }

  minimap(cv, s) {
    Renderer.prototype.minimap.call({ toWorld: () => ({ x: 0, y: 0 }), vw: 0, vh: 0 }, cv, s);
    // вместо прямоугольника 2D — трапеция того, что видит камера
    const g = cv.getContext('2d'), sc = cv.width / (s.map.w * TILE);
    const pts = [[0, this.vh * 0.08], [this.vw, this.vh * 0.08], [this.vw, this.vh], [0, this.vh]].map(([x, y]) => this.toWorld(x, y));
    g.strokeStyle = 'rgba(255,255,255,.75)'; g.lineWidth = 1; g.beginPath();
    pts.forEach((p, i) => (i ? g.lineTo : g.moveTo).call(g, p.x * sc, p.y * sc)); g.closePath(); g.stroke();
  }
}
