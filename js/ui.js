// Интерфейс «Бронехода»: ангар, бой (ввод, HUD, звук), итоги. Сохранение — localStorage.
import { TANKS, TANK_ORDER, UPGRADES, MAPS, TICK, MATCH_TIME } from './data.js';
import * as E from './engine.js';
import { Renderer, drawTankPreview, loadSprites } from './render.js';
import A from './audio.js';

const $ = id => document.getElementById(id);
const KEY = 'bronehod.meta.v1';
const fmt = n => Math.round(n).toLocaleString('ru-RU');
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ---------- задачи ----------
const MISSIONS = [
  { id: 'win1', text: 'Первая победа', reward: 300, check: (s, p, w) => w },
  { id: 'dmg1500', text: 'Нанеси 1500 урона за бой', reward: 500, check: (s, p) => p.stats.dmg >= 1500 },
  { id: 'kills2', text: 'Уничтожь 2 танка за бой', reward: 400, check: (s, p) => p.stats.kills >= 2 },
  { id: 'spots3', text: 'Обнаружь 3 врагов за бой', reward: 300, check: (s, p) => p.stats.spots >= 3 },
  { id: 'cap', text: 'Победи захватом базы', reward: 500, check: (s, p, w) => w && s.result.how === 'capture' },
  { id: 'alive', text: 'Победи и выживи', reward: 400, check: (s, p, w) => w && p.alive },
  { id: 'zhalo', text: 'Открой ПТ-САУ «Жало»', reward: 300, check: (s, p, w, m) => m.owned.includes('zhalo') },
  { id: 'maps', text: 'Победи на всех трёх картах', reward: 800, check: (s, p, w, m) => MAPS.every(x => m.mapWins[x.id]) },
  { id: 'maxup', text: 'Прокачай один танк полностью', reward: 800, check: (s, p, w, m) => TANK_ORDER.some(k => Object.values(m.ups[k]).every(v => v >= 3)) },
  { id: 'dmg3000', text: 'Нанеси 3000 урона за бой', reward: 1000, check: (s, p) => p.stats.dmg >= 3000 },
  { id: 'gryaz', text: 'Открой «Грязь»', reward: 600, check: (s, p, w, m) => m.owned.includes('gryaz') },
  { id: 'wins10', text: '10 побед', reward: 1200, check: (s, p, w, m) => m.wins >= 10 },
];

// ---------- мета ----------
let meta = load();
function load() {
  let m = null;
  try { m = JSON.parse(localStorage.getItem(KEY)); } catch (e) { m = null; }
  const base = E.newMeta();
  if (!m || m.v !== 1) m = base;
  for (const k of TANK_ORDER) m.ups[k] ??= { gun: 0, engine: 0, hull: 0 };
  m.done ??= []; m.mapWins ??= {}; m.sound ??= true; m.music ??= true; m.mapSel ??= -1; m.view ??= '3d'; if (!m.def3d) { m.view = '3d'; m.def3d = 1; } m.cam3 ??= 'chase'; if (!m.defChase) { m.cam3 = 'chase'; m.defChase = 1; }
  return m;
}
function save() { try { localStorage.setItem(KEY, JSON.stringify(meta)); } catch (e) { /* приватный режим */ } }

// ---------- звук ----------
// старые вызовы sfx('click'|'pen') из ангара → звуковой модуль
const sfx = kind => { A.unlock(); if (kind === 'click') A.click(); else A.ready(); };

// ---------- ангар ----------
const MAXS = (() => { const m = {}; for (const k of TANK_ORDER) { const st = E.statsFor(k, { gun: 3, engine: 3, hull: 3 }); for (const p of ['hp', 'dmg', 'pen', 'speed', 'view']) m[p] = Math.max(m[p] || 0, st[p]); m.dpm = Math.max(m.dpm || 0, st.dmg * 60 / st.reload); m.armor = Math.max(m.armor || 0, st.armor[0]); } return m; })();
let viewKey = meta.sel;

function renderHangar() {
  $('credits').textContent = fmt(meta.credits);
  $('xp').textContent = fmt(meta.totalXp);
  $('record').textContent = `${meta.battles} / ${meta.wins}`;
  $('sound').classList.toggle('off', !meta.sound); $('music').classList.toggle('off', !meta.music);
  // список
  $('tankList').innerHTML = TANK_ORDER.map(k => {
    const t = TANKS[k], own = meta.owned.includes(k), can = E.canUnlock(meta, k);
    return `<button class="tcard ${k === viewKey ? 'sel' : ''} ${own ? '' : 'locked'} ${can ? 'can' : ''}" data-k="${k}">
      <canvas width="112" height="80" data-prev="${k}"></canvas>
      <div><div class="n">${t.name}</div><div class="c">${t.clsName}</div>${own ? '' : `<div class="lock">${can ? 'можно открыть' : `🔒 ${fmt(t.unlock)} опыта`}</div>`}</div></button>`;
  }).join('');
  document.querySelectorAll('[data-prev]').forEach(c => drawTankPreview(c, c.dataset.prev, meta.owned.includes(c.dataset.prev) ? 0 : 1));
  document.querySelectorAll('.tcard').forEach(b => b.onclick = () => { viewKey = b.dataset.k; if (meta.owned.includes(viewKey)) { meta.sel = viewKey; save(); } sfx('click'); renderHangar(); });
  // сцена
  const t = TANKS[viewKey], own = meta.owned.includes(viewKey), ups = meta.ups[viewKey];
  const st = E.statsFor(viewKey, ups), b0 = E.statsFor(viewKey);
  $('tCls').textContent = t.clsName; $('tName').textContent = t.name; $('tDesc').textContent = t.text;
  $('tTag').textContent = own ? (meta.sel === viewKey ? 'выбран для боя' : 'в ангаре') : `нужно ${fmt(t.unlock)} опыта`;
  drawTankPreview($('preview'), viewKey, 0);
  const rows = [
    ['Прочность', st.hp, b0.hp, MAXS.hp, fmt(st.hp)],
    ['Урон', st.dmg, b0.dmg, MAXS.dmg, fmt(st.dmg)],
    ['Пробитие', st.pen, b0.pen, MAXS.pen, `${fmt(st.pen)} мм`],
    ['Урон в минуту', st.dmg * 60 / st.reload, b0.dmg * 60 / b0.reload, MAXS.dpm, `${fmt(st.dmg * 60 / st.reload)}`],
    ['Скорость', st.speed, b0.speed, MAXS.speed, `${fmt(st.speed / 3)} км/ч`],
    ['Броня лоб/борт/корма', st.armor[0], b0.armor[0], MAXS.armor, st.armor.map(fmt).join(' / ')],
    ['Обзор', st.view, b0.view, MAXS.view, `${fmt(st.view)} м`],
    ['Маскировка', st.camo, b0.camo, 0.6, `${Math.round(st.camo * 100)}%`],
  ];
  $('tStats').innerHTML = rows.map(([n, v, b, mx, txt]) => `<div class="stat"><span>${n}</span><b>${txt}</b><div class="bar"><i style="width:${Math.min(100, b / mx * 100)}%;float:left"></i><i class="up" style="width:${Math.max(0, (v - b) / mx * 100)}%;float:left"></i></div></div>`).join('');
  // прокачка / открытие
  if (!own) {
    const can = E.canUnlock(meta, viewKey);
    $('ups').innerHTML = `<div class="up"><div class="up-head"><b>Исследование</b></div><p>Опыт копится в каждом бою: за урон, уничтожения и победы. Сейчас: ${fmt(meta.totalXp)} из ${fmt(t.unlock)}.</p>
      <button class="btn-s ${can ? 'ok' : ''}" id="unlockBtn" ${can ? '' : 'disabled'}>Открыть «${t.name}»</button></div>`;
    $('unlockBtn').onclick = () => { if (E.unlock(meta, viewKey)) { meta.sel = viewKey; checkMissions(); save(); sfx('pen'); renderHangar(); } };
  } else {
    $('ups').innerHTML = UPGRADES.map(u => {
      const lvl = ups[u.id], cost = E.upCost(meta, viewKey, u.id);
      return `<div class="up"><div class="up-head"><b>${u.name}</b><div class="pips">${[0, 1, 2].map(i => `<i class="${i < lvl ? 'on' : ''}"></i>`).join('')}</div></div><p>${u.text}</p>
        <button class="btn-s ${cost != null && meta.credits >= cost ? 'ok' : ''}" data-up="${u.id}" ${cost == null || meta.credits < cost ? 'disabled' : ''}>${cost == null ? 'Максимум' : `Улучшить · ${fmt(cost)} кр.`}</button></div>`;
    }).join('');
    document.querySelectorAll('[data-up]').forEach(b => b.onclick = () => { if (E.buyUp(meta, viewKey, b.dataset.up)) { checkMissions(); save(); sfx('pen'); renderHangar(); } });
  }
  $('missions').innerHTML = MISSIONS.map(m => `<div class="mis ${meta.done.includes(m.id) ? 'done' : ''}"><i></i><span>${m.text}</span><span>+${fmt(m.reward)}</span></div>`).join('');
  $('go').disabled = !own;
  $('go').textContent = own ? 'В БОЙ' : 'ЗАКРЫТ';
  $('tutBtn').classList.toggle('new', !meta.tutDone);
}

// задачи без боя (прокачка, открытие)
function checkMissions(s = null, p = null, win = false) {
  const got = [];
  for (const m of MISSIONS) {
    if (meta.done.includes(m.id)) continue;
    const needBattle = ['win1', 'dmg1500', 'kills2', 'spots3', 'cap', 'alive', 'dmg3000'].includes(m.id);
    if (needBattle && !s) continue;
    if (m.check(s, p, win, meta)) { meta.done.push(m.id); meta.credits += m.reward; got.push(m); }
  }
  return got;
}

$('mapSel').innerHTML = `<option value="-1">Случайная</option>` + MAPS.map((m, i) => `<option value="${i}">${m.name}</option>`).join('');
$('mapSel').value = meta.mapSel;
$('mapSel').onchange = () => { meta.mapSel = +$('mapSel').value; save(); };
$('viewSel').value = meta.view;
$('viewSel').onchange = () => { meta.view = $('viewSel').value; save(); if (meta.view === '3d') renderer3d(); };
$('sound').onclick = () => { meta.sound = !meta.sound; A.setSound(meta.sound); save(); renderHangar(); sfx('click'); };
$('music').onclick = () => { meta.music = !meta.music; A.unlock(); A.setMusic(meta.music); if (meta.music) A.playMusic($('hangar').hidden ? 'battle' : 'hangar'); save(); renderHangar(); };
A.setSound(meta.sound); A.musicOn = meta.music;
// браузер разрешает звук только после первого действия игрока
addEventListener('pointerdown', () => { A.unlock(); if (!A.track && meta.music) A.playMusic(s ? 'battle' : 'hangar'); }, { capture: true });
addEventListener('keydown', () => A.unlock(), { capture: true });
$('help').onclick = () => showHelp();
$('go').onclick = () => startBattle();
$('tutBtn').onclick = () => startBattle({ tutorial: true });

function modal(html, buttons) {
  $('modalCard').innerHTML = html + `<div class="row">${buttons.map((b, i) => `<button class="btn-s ${b.ok ? 'ok' : ''}" data-mb="${i}" style="width:auto;padding:10px 18px">${b.text}</button>`).join('')}</div>`;
  $('modal').hidden = false;
  document.querySelectorAll('[data-mb]').forEach(el => el.onclick = () => { $('modal').hidden = true; buttons[+el.dataset.mb].fn?.(); });
}
function showHelp(after) {
  modal(`<h2>Как играть</h2>
    <p>Бой 5 на 5 с ботами. Побеждает команда, которая уничтожит всех врагов или захватит чужую базу (круг с флагом). Бой длится до 5 минут.</p>
    <ul>
      <li><kbd>W</kbd><kbd>S</kbd> — вперёд и назад, <kbd>A</kbd><kbd>D</kbd> — поворот корпуса</li>
      <li>Мышь — башня, <kbd>ЛКМ</kbd> или <kbd>Пробел</kbd> — выстрел, <kbd>Esc</kbd> — пауза</li>
      <li>На телефоне: левый круг — движение, правый — прицел; огонь — довести стик до края</li>
      <li>Вид 2D или 3D — внизу ангара. В 3D <kbd>C</kbd> переключает камеру: сверху или за танком</li>
    </ul>
    <p><b>Броня.</b> У танка толстый лоб, тоньше борт и совсем тонкая корма. Попадание под острым углом — рикошет. Цвет прицела подсказывает: <span class="sw" style="background:#3cdc78"></span>пробьёшь, <span class="sw" style="background:#ffd600"></span>как повезёт, <span class="sw" style="background:#ff4632"></span>не пробьёшь.</p>
    <p><b>Засвет.</b> Врага видно, только если его заметил кто-то из команды. Кусты и стоянка на месте прячут тебя, выстрел ненадолго выдаёт.</p>
    <p><b>Сведение.</b> Круг прицела сужается, когда танк стоит. Стреляй, когда круг маленький.</p>
    <p><b>Ангар.</b> За бой — кредиты и опыт. Кредиты — на прокачку, опыт открывает новые танки.</p>`,
  [{ text: 'Понятно', ok: true, fn: after }]);
}

// ---------- бой ----------
const cv = $('cv'), R2 = new Renderer(cv);
let R = R2, R3 = null;
// 3D грузится только когда выбран: three.js — отдельный модуль
let R3p = null;
function renderer3d() {
  return R3p ??= (async () => {
    try { const mod = await import('./render3d.js'); R3 = new mod.Renderer3D($('cv3'), $('ov')); }
    catch (e) { console.warn('3D недоступно', e); R3 = null; }
    return R3;
  })();
}
if (meta.view === '3d') renderer3d();
let spec = null, specSpeed = 4; // камера союзника после гибели и скорость досчёта
let au = {}, s = null, raf = 0, acc = 0, last = 0, paused = false, ended = false, endAt = 0, hudT = 0, feedSeen = 0, rewardsGot = null;
const keys = new Set();
const mouse = { x: 0, y: 0, down: false };
const sticks = { L: null, R: null };
const isTouch = matchMedia('(pointer: coarse)').matches;

async function startBattle(opts = {}) {
  if (!opts.tutorial && !meta.owned.includes(meta.sel)) return;
  R = meta.view === '3d' ? (await renderer3d()) || R2 : R2;
  if (meta.view === '3d' && R === R2) { meta.view = '2d'; $('viewSel').value = '2d'; save(); modal('<h2>3D недоступно</h2><p>Браузер не поддерживает WebGL — бой пойдёт в 2D.</p>', [{ text: 'Понятно', ok: true }]); }
  const is3 = R !== R2;
  cv.hidden = is3; $('cv3').hidden = !is3; $('ov').hidden = !is3; $('camHint').hidden = !is3;
  if (is3) { R.setMode(meta.cam3); $('camMode').textContent = meta.cam3 === 'chase' ? 'за танком' : 'сверху'; }
  s = E.newMatch(meta, { map: meta.mapSel >= 0 ? meta.mapSel : undefined, ...opts });
  spec = null; R.specId = null; $('spec').hidden = true;
  acc = 0; last = performance.now(); paused = false; ended = false; feedSeen = 0; rewardsGot = null; hudT = 0;
  $('hangar').hidden = true; $('result').hidden = true; $('battle').hidden = false;
  $('feed').innerHTML = ''; $('banner').hidden = true;
  $('touch').hidden = !isTouch;
  R.resize(); R.build(s.map);
  const p = s.tanks[s.player];
  R.cam.x = p.x; R.cam.y = p.y;
  mouse.x = R.vw / 2 + Math.cos(p.a) * 200; mouse.y = R.vh / 2 + Math.sin(p.a) * 200;
  if (is3) { R.yaw = p.a; if (meta.cam3 === 'chase') { mouse.x = R.vw / 2; mouse.y = R.vh * 0.3; } }
  $('meName').textContent = `${TANKS[p.key].name} · ${TANKS[p.key].clsName}`;
  buildRoster();
  showBanner(s.map.name, 2200);
  A.unlock(); A.playMusic('battle'); A.engineStart(Math.min(1, p.st.len / 52)); setTimeout(() => s && !s.over && A.say('start', { prio: true }), 900);
  au = { lastVis: 0, enemySeen: false, capO: false, capT: false, low: false, ready: true, tutStep: 0 };
  if (s.tut) showBanner('ОБУЧЕНИЕ · ' + s.map.name, 2200);
  cancelAnimationFrame(raf); raf = requestAnimationFrame(loop);
}

function buildRoster() {
  const row = team => s.tanks.filter(t => t.team === team).map(t => `<div class="rk ${t.isPlayer ? 'you' : ''}" data-rk="${t.id}">${esc(t.name)}<small>${TANKS[t.key].name}</small></div>`).join('');
  $('rosterA').innerHTML = row(0); $('rosterB').innerHTML = row(1);
}

function showBanner(text, ms) { const b = $('banner'); b.textContent = text; b.hidden = false; clearTimeout(b._t); b._t = setTimeout(() => (b.hidden = true), ms); }

function readInput() {
  const p = s.tanks[s.player];
  let throttle = (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0);
  let steer = (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) - (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0);
  let w = R.toWorld(mouse.x, mouse.y), fire = mouse.down || keys.has('Space');
  if (sticks.L) { throttle = -sticks.L.dy; steer = sticks.L.dx; if (Math.abs(throttle) < 0.2) throttle = 0; }
  if (sticks.R) {
    const m = Math.hypot(sticks.R.dx, sticks.R.dy);
    if (m > 0.15) {
      const d = R.stickDir ? R.stickDir(sticks.R.dx / m, sticks.R.dy / m) : { x: sticks.R.dx / m, y: sticks.R.dy / m };
      w = { x: p.x + d.x * 320, y: p.y + d.y * 320 };
      if (R.project) { const q = R.project(w.x, w.y, 8); mouse.x = q.x; mouse.y = q.y; } else { mouse.x = R.vw / 2 + d.x * 320 * R.cam.z; mouse.y = R.vh / 2 + d.y * 320 * R.cam.z; }
    }
    fire = m > 0.85;
  }
  return { throttle, steer, ax: w.x, ay: w.y, fire };
}

function loop(now) {
  raf = requestAnimationFrame(loop);
  const dt = Math.min(0.1, (now - last) / 1000); last = now;
  if (!s) return;
  if (!paused && !s.over) {
    const p = s.tanks[s.player];
    acc += dt * (p.alive ? 1 : specSpeed);
    let n = 0;
    while (acc >= TICK && !s.over && n < 40) { s.input = readInput(); E.tick(s); acc -= TICK; n++; }
    events();
  }
  R.mouse = mouse;
  R.draw(s, now);
  if (now - hudT > 100) { hudT = now; hud(); R.minimap($('mini'), s); }
  if (s.over && !ended) {
    ended = true; endAt = now;
    const p = s.tanks[s.player], win = s.result.winner === p.team;
    showBanner(s.result.winner === -1 ? 'НИЧЬЯ' : win ? 'ПОБЕДА' : 'ПОРАЖЕНИЕ', 2400);
    A.engineStop(); if (s.result.winner !== -1) A.say(win ? 'win' : 'lose', { prio: true, cd: 1 });
    finish();
  }
  if (ended && now - endAt > 2600 && $('result').hidden) { showResult(); cancelAnimationFrame(raf); }
}

// звуки и лента уничтожений по новым событиям
function events() {
  const p = s.tanks[s.player];
  const vol = f => Math.max(0, 1 - Math.hypot(f.x - R.cam.x, f.y - R.cam.y) / 1000);
  const pan = f => (f.x - R.cam.x) / (R.vw / R.cam.z / 2) * 0.8;
  for (const f of s.fx) {
    if (f.snd) continue; f.snd = 1;
    const mine = f.from === s.player, onMe = f.to === s.player, near = mine || onMe ? 1 : vol(f);
    if (f.type === 'shot') { const sh = s.tanks[f.from]; A.shot(pan(f), mine ? 1 : vol(f) * 0.7, Math.min(1, sh.st.dmg / 360)); }
    else if (f.type === 'pen') { A.pen(pan(f), near * (mine || onMe ? 1 : 0.5)); if (mine) A.say('pen', { cd: 2 }); else if (onMe && p.alive) A.say('hit', { cd: 3 }); }
    else if (f.type === 'rico') { A.rico(pan(f), near * (mine || onMe ? 1 : 0.5)); if (mine || onMe) A.say('rico', { cd: 3 }); }
    else if (f.type === 'block') { A.block(pan(f), near * (mine || onMe ? 1 : 0.5)); if (mine) A.say('block', { idx: 0, cd: 3 }); else if (onMe) A.say('block', { idx: 1, cd: 4 }); }
    else if (f.type === 'boom') A.boom(pan(f), Math.max(0.35, vol(f)));
    else if (f.type === 'dust') A.dust(pan(f), vol(f) * 0.6);
  }
  if (s.tut && s.tut.step !== au.tutStep) { au.tutStep = s.tut.step; A.ready(); showBanner('✓ ГОТОВО', 1100); }
  // мотор, перезарядка, засвет, захват, прочность
  if (p.alive) {
    A.engineSet(Math.abs(p.v) / p.st.speed, s.input.throttle);
    if (p.reloadT <= 0 && !au.ready) { au.ready = true; A.ready(); } else if (p.reloadT > 0) au.ready = false;
    if (p.vis[1] > 0 && au.lastVis <= 0 && s.t > 3) A.say('spotted', { cd: 15 });
    au.lastVis = p.vis[1];
    if (p.hp < p.st.hp * 0.3 && !au.low) { au.low = true; A.say('low', { cd: 30 }); }
  }
  const seen = s.tanks.some(t => t.alive && t.team === 1 && t.vis[0] > 0);
  if (seen && !au.enemySeen) A.say('enemy', { cd: 20 });
  au.enemySeen = seen;
  if (s.cap[0] > 5 && !au.capO) { au.capO = true; A.say('capOurs', { cd: 20, prio: true }); } else if (s.cap[0] === 0) au.capO = false;
  if (s.cap[1] > 5 && !au.capT) { au.capT = true; A.say('capTheirs', { cd: 20 }); } else if (s.cap[1] === 0) au.capT = false;
  while (feedSeen < s.feed.length) {
    const k = s.feed[s.feed.length - 1 - feedSeen]; feedSeen++;
    const a = s.tanks[k.killer], v = s.tanks[k.victim];
    const el = document.createElement('div');
    el.innerHTML = `<span class="${a.team ? 't' : 'o'}">${esc(a.name)}</span> ✕ <span class="${v.team ? 't' : 'o'}">${esc(v.name)}</span> <small>${TANKS[v.key].name}</small>`;
    $('feed').prepend(el);
    while ($('feed').children.length > 6) $('feed').lastChild.remove();
    if (v.id === s.player) { showBanner('ТАНК ПОДБИТ', 2000); A.engineStop(); A.say('dead', { prio: true, cd: 99 }); }
    else if (a.id === s.player) { showBanner('УНИЧТОЖЕН!', 1200); A.say('kill', { prio: true, cd: 1 }); }
  }
}

function hud() {
  const p = s.tanks[s.player];
  const left = s.tut ? s.t : Math.max(0, MATCH_TIME - s.t); // в обучении — сколько прошло
  $('timer').textContent = `${Math.floor(left / 60)}:${String(Math.floor(left % 60)).padStart(2, '0')}`;
  $('aliveA').textContent = s.tanks.filter(t => t.alive && t.team === 0).length;
  $('aliveB').textContent = s.tanks.filter(t => t.alive && t.team === 1).length;
  $('capA').style.width = s.cap[0] + '%'; $('capB').style.width = s.cap[1] + '%';
  for (const t of s.tanks) { const el = document.querySelector(`[data-rk="${t.id}"]`); if (el) el.classList.toggle('dead', !t.alive); }
  $('meHp').style.width = (p.hp / p.st.hp * 100) + '%';
  $('meHp').style.background = p.hp / p.st.hp < 0.3 ? 'var(--theirs)' : 'var(--ours)';
  $('meHpT').textContent = `${fmt(p.hp)} / ${fmt(p.st.hp)}`;
  const rl = $('meReload');
  if (!p.alive) { rl.textContent = `Подбит · бой ×${specSpeed}`; rl.className = ''; }
  else if (p.reloadT > 0) { rl.textContent = `Заряжание ${p.reloadT.toFixed(1)} с`; rl.className = ''; }
  else { rl.textContent = 'Заряжено'; rl.className = 'ready'; }
  specHud(p);
  $('meDmg').textContent = `Урон ${fmt(p.stats.dmg)}`;
  // подсказки в первых боях
  const tip = $('tip');
  let text = '';
  if (s.tut) text = p.alive ? tutText(s, p) : '';
  else if (meta.battles < 2 && p.alive) {
    if (s.t < 9) text = isTouch ? 'Левый круг — <b>движение</b>, правый — <b>прицел</b>. Доведи правый стик до края — <b>выстрел</b>.' : '<b>W A S D</b> — движение, <b>мышь</b> — башня, <b>ЛКМ</b> — выстрел.';
    else if (s.t < 18) text = 'Цвет прицела: <b style="color:#3cdc78">зелёный</b> — пробьёшь, <b>жёлтый</b> — как повезёт, <b style="color:#ff4632">красный</b> — бей в борт или корму.';
    else if (s.t < 27) text = 'Постой на месте — круг сведётся. <b>Кусты</b> прячут, выстрел выдаёт. Красный круг вдали — <b>база врага</b>.';
  }
  if (s.cap[0] > 0 && p.alive && !text) text = `<b style="color:#ff5a3d">Враг захватывает нашу базу: ${Math.floor(s.cap[0])}%</b> — вернись и сбей захват уроном.`;
  tip.hidden = !text; if (text) tip.innerHTML = text;
}

// подсказка шага обучения
function tutText(s, p) {
  const e = s.tanks.find(t => t.team === 1), n = s.tut.step + 1, head = `<b>Шаг ${n} из 5.</b> `;
  const fire = isTouch ? 'доведи правый стик до края' : 'жми <b>ЛКМ</b>';
  switch (s.tut.step) {
    case 0: return head + (isTouch ? 'Левый круг — <b>движение</b>.' : '<b>W</b> — вперёд, <b>A</b> и <b>D</b> — поворот, <b>S</b> — назад.') + ' Езжай к <b style="color:#ffd600">жёлтой метке</b> (она есть и на миникарте).';
    case 1: return head + 'Заедь в <b>куст</b> у метки и <b>остановись</b>. Стоя в кусте, тебя почти не видно, пока ты не выстрелишь.';
    case 2: return head + `Впереди учебный <b>Утёс</b>. Наведи на него прицел (${isTouch ? 'правый круг' : 'мышь'}): <b style="color:#ff4632">красный</b> — лоб не пробить. Объедь его к <b style="color:#ffd600">метке сбоку</b>, постой, пока круг сведётся, и, когда прицел станет <b style="color:#3cdc78">зелёным</b>, ${fire}.`;
    case 3: return head + `Пробил! Теперь он <b>отвечает</b>, но корпус у него неповоротливый. Держись у <b>борта</b> и добей его (осталось ${Math.max(0, e.hp)} прочности).`;
    case 4: return head + `Въезжай в <b style="color:#ff5a3d">красный круг</b> — базу врага — и стой в нём. Захват: <b>${Math.floor(s.cap[1])}%</b>.`;
  }
  return '';
}

// камера союзника: после гибели можно выбрать, за кем смотреть
function specAllies() { return s.tanks.filter(t => t.alive && t.team === 0 && !t.isPlayer); }
function specNext(dir = 1) {
  const list = specAllies(); if (!list.length) return;
  const i = list.findIndex(t => t.id === spec);
  spec = list[(i < 0 ? 0 : i + dir + list.length) % list.length].id; R.specId = spec;
  specHud(s.tanks[s.player]);
}
function specHud(p) {
  const show = !p.alive && !s.over && specAllies().length > 0;
  $('spec').hidden = !show;
  $('touch').hidden = !isTouch || !p.alive; // стики после гибели не нужны
  if (!show) return;
  if (spec == null || !s.tanks[spec].alive) { spec = null; specNext(1); return; }
  const t = s.tanks[spec];
  $('specName').textContent = `${t.name} · ${TANKS[t.key].name}`;
  $('specHp').style.width = (t.hp / t.st.hp * 100) + '%';
  $('specSpeed').textContent = '×' + specSpeed;
}
$('specPrev').onclick = () => { specNext(-1); sfx('click'); };
$('specNext').onclick = () => { specNext(1); sfx('click'); };
$('specSpeed').onclick = () => { specSpeed = specSpeed === 4 ? 1 : specSpeed === 1 ? 2 : 4; specHud(s.tanks[s.player]); sfx('click'); };

function finish() {
  const p = s.tanks[s.player], win = s.result.winner === p.team;
  if (s.tut) { const r = E.applyRewards(meta, s); rewardsGot = { r, got: [], newly: [] }; save(); return; }
  const before = TANK_ORDER.filter(k => E.canUnlock(meta, k));
  const r = E.applyRewards(meta, s);
  if (win) meta.mapWins[s.map.id] = (meta.mapWins[s.map.id] || 0) + 1;
  const got = checkMissions(s, p, win);
  const newly = TANK_ORDER.filter(k => E.canUnlock(meta, k) && !before.includes(k));
  rewardsGot = { r, got, newly };
  save();
}

function showResult() {
  const p = s.tanks[s.player], { r, got, newly } = rewardsGot, res = s.result;
  const title = s.tut ? (r.out === 'win' ? 'ОБУЧЕНИЕ ПРОЙДЕНО' : 'ПОПРОБУЙ ЕЩЁ РАЗ') : { win: 'ПОБЕДА', lose: 'ПОРАЖЕНИЕ', draw: 'НИЧЬЯ' }[r.out];
  const how = s.tut ? (r.out === 'win' ? 'Ты прошёл все 5 шагов' : 'Учебный танк победил — держись у его борта') : res.how === 'time' ? 'Время вышло' : res.how === 'capture' ? (res.winner === 0 ? 'Мы захватили базу врага' : 'Враг захватил нашу базу') : (res.winner === 0 ? 'Все враги уничтожены' : 'Наша команда уничтожена');
  $('resHow').textContent = `${s.map.name} · ${how} · ${Math.floor(res.time / 60)}:${String(res.time % 60).padStart(2, '0')}`;
  $('resTitle').textContent = title; $('resTitle').className = r.out;
  const acc = p.stats.shots ? Math.round(p.stats.pens / p.stats.shots * 100) : 0;
  $('resStats').innerHTML = [['Урон', fmt(p.stats.dmg)], ['Уничтожено', p.stats.kills], ['Обнаружено', p.stats.spots], ['Пробития', `${p.stats.pens}/${p.stats.shots} · ${acc}%`]].map(([a, b]) => `<div><b>${b}</b><span>${a}</span></div>`).join('');
  const bonus = got.reduce((a, m) => a + m.reward, 0);
  $('resReward').innerHTML = `<span>Кредиты <b>+${fmt(r.credits + bonus)}</b></span><span>Опыт <b>+${fmt(r.xp)}</b></span>`;
  const table = team => `<div><h4 style="color:${team ? 'var(--theirs)' : 'var(--ours)'}">${team ? 'Чужие' : 'Наши'}</h4><table>${s.tanks.filter(t => t.team === team).sort((a, b) => b.stats.dmg - a.stats.dmg).map(t => `<tr class="${t.isPlayer ? 'you' : ''} ${t.alive ? '' : 'dead'}"><td>${esc(t.name)}</td><td>${TANKS[t.key].name}</td><td>${t.stats.kills ? '✕' + t.stats.kills : ''}</td><td>${fmt(t.stats.dmg)}</td></tr>`).join('')}</table></div>`;
  $('resTable').innerHTML = table(0) + table(1);
  $('resNew').innerHTML = s.tut ? (r.out === 'win' ? 'Теперь — настоящий бой 5 на 5. Броня, кусты и захват работают так же.' : 'Обучение можно начать заново кнопкой «Обучение» в ангаре.') : [...got.map(m => `✓ Задача «${m.text}» +${fmt(m.reward)} кр.`), ...newly.map(k => `★ Можно открыть «${TANKS[k].name}» в ангаре`)].join('<br>');
  $('result').hidden = false;
}

function toHangar() {
  cancelAnimationFrame(raf); s = null; A.engineStop(); A.playMusic('hangar');
  $('battle').hidden = true; $('result').hidden = true; $('hangar').hidden = false;
  viewKey = TANK_ORDER.find(k => E.canUnlock(meta, k)) || meta.sel;
  renderHangar();
}
$('toHangar').onclick = toHangar;

function pause() {
  if (!s || s.over || paused) return;
  paused = true; keys.clear(); mouse.down = false; A.engineSet(0, 0);
  modal(`<h2>Пауза</h2><p>Если покинуть бой, награды за него не будет.</p>`, [
    { text: 'Как играть', fn: () => showHelp(() => { paused = false; last = performance.now(); }) },
    { text: 'Покинуть бой', fn: toHangar },
    { text: 'Продолжить', ok: true, fn: () => { paused = false; last = performance.now(); } },
  ]);
}
$('pauseBtn').onclick = pause;

// ---------- ввод ----------
addEventListener('keydown', e => {
  if ($('battle').hidden) return;
  if (e.code === 'Escape') { if (!$('modal').hidden) return; pause(); return; }
  if (e.code === 'KeyC') { switchCam(); return; }
  if (s && !s.over && !s.tanks[s.player].alive && !paused) { // после гибели — переключение союзников
    if (e.code === 'ArrowLeft' || e.code === 'KeyA') { specNext(-1); return; }
    if (e.code === 'ArrowRight' || e.code === 'KeyD' || e.code === 'Space') { specNext(1); e.preventDefault(); return; }
  }
  keys.add(e.code);
  if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
});
addEventListener('keyup', e => keys.delete(e.code));
addEventListener('blur', () => { keys.clear(); mouse.down = false; });
document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });
const bt = $('battle'), onUi = e => e.target.closest('button, .stick, .cam-hint, .spec, .modal');
bt.addEventListener('mousemove', e => { mouse.x = e.clientX; mouse.y = e.clientY; });
bt.addEventListener('mousedown', e => { if (onUi(e)) return; if (s && !s.over && !s.tanks[s.player].alive && e.button === 0) { specNext(1); return; } if (e.button === 0) mouse.down = true; mouse.x = e.clientX; mouse.y = e.clientY; });
addEventListener('mouseup', () => (mouse.down = false));
bt.addEventListener('contextmenu', e => e.preventDefault());
addEventListener('resize', () => { if (s) R.resize(); });
function switchCam() { if (!R.toggleMode) return; meta.cam3 = R.toggleMode(); $('camMode').textContent = meta.cam3 === 'chase' ? 'за танком' : 'сверху'; save(); }
$('camHint').onclick = switchCam;

function bindStick(el, name) {
  const knob = el.querySelector('i');
  let id = null;
  const upd = e => {
    const r = el.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    let dx = (e.clientX - cx) / (r.width / 2), dy = (e.clientY - cy) / (r.height / 2);
    const m = Math.hypot(dx, dy); if (m > 1) { dx /= m; dy /= m; }
    sticks[name] = { dx, dy };
    knob.style.transform = `translate(${dx * r.width / 3}px, ${dy * r.height / 3}px)`;
  };
  el.addEventListener('pointerdown', e => { id = e.pointerId; el.setPointerCapture(id); upd(e); e.preventDefault(); });
  el.addEventListener('pointermove', e => { if (e.pointerId === id) upd(e); });
  const end = e => { if (e.pointerId !== id) return; id = null; sticks[name] = null; knob.style.transform = ''; };
  el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
}
bindStick($('stickL'), 'L'); bindStick($('stickR'), 'R');

// ---------- старт ----------
renderHangar();
loadSprites().then(ok => { if (ok && !$('hangar').hidden) renderHangar(); });
if (meta.battles === 0 && !meta.helpSeen && !meta.tutDone) {
  meta.helpSeen = true; save();
  modal(`<h2>Добро пожаловать в «Бронеход»</h2><p>Командные танковые бои 5 на 5. Перед первым боем пройди короткое обучение 1 на 1: езда, кусты, броня, бой и захват базы — около двух минут.</p>`, [
    { text: 'Позже', fn: () => showHelp() },
    { text: 'Пройти обучение', ok: true, fn: () => startBattle({ tutorial: true }) },
  ]);
}

// для проверок из консоли и автотестов
window.bron = {
  get s() { return s; }, get meta() { return meta; },
  start: startBattle, toHangar,
  fast(sec = 400) { if (!s) return; E.stepFor(s, sec); },
  reset() { meta = E.newMeta(); meta.done = []; meta.mapWins = {}; meta.sound = true; meta.music = true; meta.mapSel = -1; meta.view = '3d'; meta.cam3 = 'chase'; save(); renderHangar(); },
};
