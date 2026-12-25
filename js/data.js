// «Бронеход»: танки, карты, улучшения, награды. Числа проверяются симулятором tools/simulate.mjs.

export const TILE = 40;
export const MAP_W = 44;
export const MAP_H = 32;
export const TICK = 1 / 60;
export const MATCH_TIME = 300; // секунд на бой
export const TEAM_SIZE = 5;

// armor — толщина брони: лоб, борт, корма (мм). disp — разброс (рад), aimTime — сведение (с).
export const TANKS = {
  strizh: {
    name: 'Стриж', cls: 'light', clsName: 'Лёгкий', unlock: 0,
    hp: 1050, speed: 150, rev: 70, hullTurn: 2.6, turretTurn: 3.4, reload: 1.9, dmg: 115, pen: 125, shell: 1100,
    armor: [45, 30, 20], view: 340, camo: 0.55, disp: 0.07, aimTime: 1.6, len: 34, wid: 22,
    text: 'Быстрый разведчик. Светит врагов из кустов и добивает в борт.',
  },
  bobr: {
    name: 'Бобр', cls: 'medium', clsName: 'Средний', unlock: 0,
    hp: 1700, speed: 108, rev: 50, hullTurn: 1.9, turretTurn: 2.3, reload: 3.0, dmg: 175, pen: 145, shell: 1000,
    armor: [90, 55, 35], view: 290, camo: 0.35, disp: 0.055, aimTime: 2.0, len: 40, wid: 26,
    text: 'Универсал. Держит удар и быстро меняет фланг.',
  },
  utes: {
    name: 'Утёс', cls: 'heavy', clsName: 'Тяжёлый', unlock: 0,
    hp: 2200, speed: 72, rev: 36, hullTurn: 1.25, turretTurn: 1.5, reload: 5.4, dmg: 280, pen: 155, shell: 950,
    armor: [150, 85, 50], view: 260, camo: 0.15, disp: 0.06, aimTime: 2.4, len: 46, wid: 30,
    text: 'Крепость на гусеницах. Ставь лоб ромбом — и снаряды отскакивают.',
  },
  zhalo: {
    name: 'Жало', cls: 'td', clsName: 'ПТ-САУ', unlock: 1800,
    hp: 1150, speed: 86, rev: 40, hullTurn: 1.6, turretTurn: 1.4, turretArc: 0.3, reload: 7.6, dmg: 260, pen: 205, shell: 1250,
    armor: [120, 50, 30], view: 300, camo: 0.6, disp: 0.035, aimTime: 2.2, len: 44, wid: 26,
    text: 'Засадная ПТ. Рубка без башни, но один выстрел — треть чужого танка.',
  },
  gryaz: {
    name: 'Грязь', cls: 'heavy', clsName: 'Сверхтяжёлый', unlock: 4200,
    hp: 2700, speed: 58, rev: 28, hullTurn: 1.0, turretTurn: 1.2, reload: 6.8, dmg: 360, pen: 170, shell: 900,
    armor: [190, 100, 60], view: 250, camo: 0.08, disp: 0.065, aimTime: 2.6, len: 52, wid: 34,
    text: 'Медленный таран. Пробить его в лоб почти невозможно — только в борт и корму.',
  },
};
export const TANK_ORDER = ['strizh', 'bobr', 'utes', 'zhalo', 'gryaz'];

export const UPGRADES = [
  { id: 'gun', name: 'Орудие', cost: [700, 1500, 2600], text: 'Пробитие +10%, урон +8%, перезарядка −6%' },
  { id: 'engine', name: 'Двигатель', cost: [600, 1300, 2300], text: 'Скорость +8%, повороты +10%' },
  { id: 'hull', name: 'Корпус', cost: [800, 1700, 2900], text: 'Прочность +10%, броня +8%' },
];

export const REWARD = { win: 600, lose: 250, draw: 350, perDmg: 1.1, perKill: 150, perSpot: 40, perCap: 3, xpDmg: 0.45, xpKill: 60, xpWin: 220, tutorial: 500 };

// Карты строятся генератором с зеркальной симметрией — так стороны честные.
export const MAPS = [
  { id: 'village', name: 'Деревня Кривцы', ground: '#cfd6b4', rocks: 6, houses: 14, bushes: 26, sand: 0, river: false,
    text: 'Дома, огороды и кусты. Ближний бой и засады.' },
  { id: 'quarry', name: 'Песчаный карьер', ground: '#e2d3ae', rocks: 18, houses: 2, bushes: 14, sand: 10, river: false,
    text: 'Скалы и песок. Танки вязнут, а камни закрывают от снарядов.' },
  { id: 'river', name: 'Тихая переправа', ground: '#c9d8b6', rocks: 8, houses: 6, bushes: 22, sand: 4, river: true,
    text: 'Река и три моста. Кто держит мост — держит бой.' },
];

export const BOT_NAMES = ['Сокол', 'Ржавый', 'Бульдог', 'Капитан', 'Шмель', 'Ворон', 'Топор', 'Лис', 'Молот', 'Ёж', 'Гром', 'Филин', 'Барсук', 'Кремень', 'Дятел', 'Пёс', 'Гвоздь', 'Сыч'];

export const TEAM = [
  { name: 'Наши', color: '#19b3a6', dark: '#0e6f67' },
  { name: 'Чужие', color: '#ff5a3d', dark: '#a8321f' },
];
