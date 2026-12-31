// きなこのグラス防衛（v1.9.0.0）
// 墨汁の群れが水路を進んでグラスを目指すタワーディフェンス。
// 道の脇に砲台を置き、水滴（お金）で追加・強化しながら波をしのぐ。
// ロジックは GlassDefense にまとめて純粋関数寄りにし、site.test.mjs の
// vm スタブでも敵の進行・攻撃・ウェーブ・強化を確かめられる形にした。
// 描画と入力だけ DOM 側。色はテーマ変数（--board-a など）から読むので、
// 深海／浅瀬／夕凪で盤面の空気が変わる。
'use strict';
var GlassDefense = (function () {
  var COLS = 12, ROWS = 8, CELL = 60;
  var W = COLS * CELL, H = ROWS * CELL;
  var START_MONEY = 150, START_WATER = 20;
  // 水路の折れ点（マス座標。両端は盤面の外）。敵はこの順に進む。
  var PATH_POINTS = [
    { x: -1, y: 1 }, { x: 3, y: 1 }, { x: 3, y: 5 }, { x: 7, y: 5 },
    { x: 7, y: 2 }, { x: 10, y: 2 }, { x: 10, y: 6 }, { x: 12, y: 6 }
  ];
  var TOWER_TYPES = {
    drop:   { id: 'drop',   name: 'しずく砲', cost: 40, range: 2.6, damage: 13, rate: 2.2, desc: '単体を速く撃つ' },
    ice:    { id: 'ice',    name: '氷結塔',   cost: 50, range: 2.4, damage: 4,  rate: 1.3, slowFactor: 0.45, slowTime: 1.7, desc: '敵を遅くする' },
    ripple: { id: 'ripple', name: '波紋塔',   cost: 80, range: 2.25, damage: 11, rate: 0.75, splash: 1.15, desc: '範囲攻撃' }
  };
  var MAX_LEVEL = 3;

  function pathCells() {
    var cells = {};
    for (var i = 0; i < PATH_POINTS.length - 1; i++) {
      var a = PATH_POINTS[i], b = PATH_POINTS[i + 1];
      var dx = Math.sign(b.x - a.x), dy = Math.sign(b.y - a.y);
      var x = a.x, y = a.y;
      while (x !== b.x || y !== b.y) {
        if (x >= 0 && x < COLS && y >= 0 && y < ROWS) cells[x + ',' + y] = true;
        x += dx; y += dy;
      }
      if (b.x >= 0 && b.x < COLS && b.y >= 0 && b.y < ROWS) cells[b.x + ',' + b.y] = true;
    }
    return cells;
  }
  var PATH_CELLS = pathCells();
  function isPathCell(x, y) { return !!PATH_CELLS[x + ',' + y]; }
  function inBoard(x, y) { return x >= 0 && x < COLS && y >= 0 && y < ROWS; }

  // 水路の全長（マス単位）と、進んだ距離 s から位置を引く。
  var SEGMENTS = [];
  var PATH_LENGTH = 0;
  for (var si = 0; si < PATH_POINTS.length - 1; si++) {
    var pa = PATH_POINTS[si], pb = PATH_POINTS[si + 1];
    var len = Math.abs(pb.x - pa.x) + Math.abs(pb.y - pa.y);
    SEGMENTS.push({ a: pa, b: pb, len: len, start: PATH_LENGTH });
    PATH_LENGTH += len;
  }
  function positionAt(s) {
    var d = Math.max(0, Math.min(PATH_LENGTH, s));
    for (var i = 0; i < SEGMENTS.length; i++) {
      var seg = SEGMENTS[i];
      if (d <= seg.start + seg.len || i === SEGMENTS.length - 1) {
        var t = seg.len ? (d - seg.start) / seg.len : 0;
        return { x: seg.a.x + (seg.b.x - seg.a.x) * t, y: seg.a.y + (seg.b.y - seg.a.y) * t };
      }
    }
    var last = PATH_POINTS[PATH_POINTS.length - 1];
    return { x: last.x, y: last.y };
  }

  // ウェーブ生成：進むほど数が増えて固くなる。5体ごとは固い大墨、
  // 4体ごとは速い小墨（重なったら大墨優先）。乱数は使わないので再現できる。
  function waveSpec(wave) {
    var w = Math.max(1, Math.floor(wave) || 1);
    var count = 6 + w * 2;
    var baseHp = Math.round(34 * Math.pow(1.42, w - 1) + (w - 1) * 10);
    var baseSpeed = Math.min(1.3, 0.72 + w * 0.025);
    var enemies = [];
    for (var i = 0; i < count; i++) {
      var kind = 'ink';
      if ((i + 1) % 5 === 0) kind = 'tank';
      else if ((i + 1) % 4 === 0) kind = 'fast';
      var hp = baseHp, speed = baseSpeed, reward = 6 + Math.ceil(w / 2), damage = 1, radius = 0.32;
      if (kind === 'tank') { hp = Math.round(baseHp * 2.7); speed = baseSpeed * 0.62; reward = (6 + Math.ceil(w / 2)) * 2; damage = 2; radius = 0.44; }
      if (kind === 'fast') { hp = Math.round(baseHp * 0.62); speed = baseSpeed * 1.5; reward = 5 + Math.ceil(w / 2); radius = 0.26; }
      enemies.push({ kind: kind, hp: hp, maxHp: hp, speed: speed, reward: reward, damage: damage, radius: radius });
    }
    return { wave: w, count: count, enemies: enemies, clearBonus: 22 + w * 4 };
  }

  function towerStats(type, level) {
    var base = TOWER_TYPES[type];
    if (!base) return null;
    var lv = Math.max(1, Math.min(MAX_LEVEL, Math.floor(level) || 1));
    return {
      type: type, name: base.name, level: lv,
      range: base.range + (lv - 1) * 0.28,
      damage: Math.round(base.damage * Math.pow(1.75, lv - 1)),
      rate: base.rate * (1 + (lv - 1) * 0.18),
      slowFactor: base.slowFactor ? Math.max(0.25, base.slowFactor - (lv - 1) * 0.09) : null,
      slowTime: base.slowTime ? base.slowTime + (lv - 1) * 0.45 : 0,
      splash: base.splash ? base.splash + (lv - 1) * 0.22 : 0
    };
  }
  function upgradeCost(tower) {
    if (!tower || tower.level >= MAX_LEVEL) return null;
    return Math.round(TOWER_TYPES[tower.type].cost * 0.85 * tower.level);
  }
  function sellValue(tower) {
    if (!tower) return 0;
    return Math.floor((tower.invested || TOWER_TYPES[tower.type].cost) * 0.7);
  }

  function newState() {
    return {
      money: START_MONEY, water: START_WATER, wave: 0, score: 0,
      enemies: [], towers: [], tracers: [], spawnQueue: [], spawnTimer: 0,
      phase: 'build', paused: false, speed: 1, time: 0, nextId: 1,
      selectedType: 'drop', selectedCell: null,
      message: '砲台を選んで道の脇に置こう。準備ができたら「ウェーブ開始」。'
    };
  }
  function reset(s) {
    var fresh = newState();
    for (var k in fresh) s[k] = fresh[k];
    return s;
  }
  function towerAt(s, x, y) {
    for (var i = 0; i < s.towers.length; i++) if (s.towers[i].x === x && s.towers[i].y === y) return s.towers[i];
    return null;
  }
  function canBuild(s, x, y, type) {
    if (!TOWER_TYPES[type]) return { ok: false, reason: 'その砲台はない' };
    if (!inBoard(x, y)) return { ok: false, reason: '盤面の外には置けない' };
    if (isPathCell(x, y)) return { ok: false, reason: '水路の上には置けない' };
    if (towerAt(s, x, y)) return { ok: false, reason: 'もう砲台がある' };
    if (s.money < TOWER_TYPES[type].cost) return { ok: false, reason: '水滴が足りない' };
    if (s.phase === 'over') return { ok: false, reason: 'グラスの水が尽きた' };
    return { ok: true };
  }
  function placeTower(s, x, y, type) {
    var check = canBuild(s, x, y, type);
    if (!check.ok) { s.message = check.reason + '。'; return null; }
    var tower = {
      id: s.nextId++, x: x, y: y, type: type, level: 1,
      cooldown: 0, invested: TOWER_TYPES[type].cost, angle: -Math.PI / 2
    };
    s.money -= tower.invested;
    s.towers.push(tower);
    s.selectedCell = { x: x, y: y };
    s.message = TOWER_TYPES[type].name + 'を置いた。';
    return tower;
  }
  function upgradeTower(s, x, y) {
    var tower = towerAt(s, x, y);
    if (!tower) { s.message = 'そこに砲台はない。'; return null; }
    var cost = upgradeCost(tower);
    if (cost === null) { s.message = 'もう最大まで強化してある。'; return null; }
    if (s.money < cost) { s.message = '強化の水滴が足りない（' + cost + '滴必要）。'; return null; }
    s.money -= cost;
    tower.invested += cost;
    tower.level++;
    s.message = TOWER_TYPES[tower.type].name + 'を Lv' + tower.level + ' に強化した。';
    return tower;
  }
  function sellTower(s, x, y) {
    var tower = towerAt(s, x, y);
    if (!tower) { s.message = 'そこに砲台はない。'; return 0; }
    var value = sellValue(tower);
    s.money += value;
    s.towers = s.towers.filter(function (t) { return t !== tower; });
    s.selectedCell = null;
    s.message = TOWER_TYPES[tower.type].name + 'を売って水滴' + value + '滴に戻した。';
    return value;
  }
  function startWave(s) {
    if (s.phase !== 'build') return false;
    s.wave++;
    var spec = waveSpec(s.wave);
    s.spawnQueue = spec.enemies.slice();
    s.spawnTimer = 0;
    s.phase = 'wave';
    s.paused = false;
    s.message = 'ウェーブ ' + s.wave + '：墨汁が' + spec.count + '体、水路を進んでくる。';
    return true;
  }
  function spawnNext(s) {
    var spec = s.spawnQueue.shift();
    if (!spec) return null;
    var enemy = {
      id: s.nextId++, kind: spec.kind, hp: spec.hp, maxHp: spec.maxHp,
      speed: spec.speed, reward: spec.reward, damage: spec.damage, radius: spec.radius,
      s: 0, slowUntil: 0, slowFactor: 1, dead: false, reached: false
    };
    var pos = positionAt(0);
    enemy.x = pos.x; enemy.y = pos.y;
    s.enemies.push(enemy);
    return enemy;
  }
  function damageEnemy(s, enemy, amount) {
    if (!enemy || enemy.dead || enemy.reached) return false;
    enemy.hp -= amount;
    if (enemy.hp <= 0) {
      enemy.dead = true;
      s.money += enemy.reward;
      s.score += enemy.reward * 10 + s.wave * 5;
      return true;
    }
    return false;
  }
  // 砲台1基の攻撃。射程内でいちばん進んだ敵を狙う。撃ったら true。
  function towerAttack(s, tower, dt) {
    var stats = towerStats(tower.type, tower.level);
    tower.cooldown -= dt;
    var target = null;
    for (var i = 0; i < s.enemies.length; i++) {
      var e = s.enemies[i];
      if (e.dead || e.reached) continue;
      var dx = e.x - tower.x, dy = e.y - tower.y;
      if (Math.sqrt(dx * dx + dy * dy) <= stats.range && (!target || e.s > target.s)) target = e;
    }
    if (!target) return false;
    tower.angle = Math.atan2(target.y - tower.y, target.x - tower.x);
    if (tower.cooldown > 0) return false;
    tower.cooldown = 1 / stats.rate;
    s.tracers.push({
      x1: tower.x, y1: tower.y, x2: target.x, y2: target.y,
      type: tower.type, ttl: 0.16, splash: stats.splash
    });
    if (stats.splash > 0) {
      s.enemies.forEach(function (e) {
        if (e.dead || e.reached) return;
        var dx = e.x - target.x, dy = e.y - target.y;
        if (Math.sqrt(dx * dx + dy * dy) <= stats.splash) damageEnemy(s, e, stats.damage);
      });
    } else {
      damageEnemy(s, target, stats.damage);
    }
    if (stats.slowFactor) {
      target.slowFactor = Math.min(target.slowFactor, stats.slowFactor);
      target.slowUntil = Math.max(target.slowUntil, s.time + stats.slowTime);
    }
    return true;
  }
  function togglePause(s) {
    if (s.phase !== 'wave') return s.paused;
    s.paused = !s.paused;
    s.message = s.paused ? '一時停止中。ボタンか P／Esc で再開。' : '再開！';
    return s.paused;
  }
  function step(s, dt) {
    if (s.phase === 'over' || s.paused) return s;
    var stepDt = Math.max(0, Math.min(0.1, dt || 0));
    s.time += stepDt;
    s.tracers = s.tracers.filter(function (t) { t.ttl -= stepDt; return t.ttl > 0; });
    if (s.phase !== 'wave') return s;

    if (s.spawnQueue.length) {
      s.spawnTimer -= stepDt;
      if (s.spawnTimer <= 0) {
        spawnNext(s);
        s.spawnTimer = 0.78;
      }
    }
    // 敵の進行（氷結中は遅くなる）
    s.enemies.forEach(function (e) {
      if (e.dead || e.reached) return;
      var factor = s.time < e.slowUntil ? e.slowFactor : 1;
      if (factor === 1) e.slowFactor = 1;
      e.s += e.speed * factor * stepDt;
      var pos = positionAt(e.s);
      e.x = pos.x; e.y = pos.y;
      if (e.s >= PATH_LENGTH) {
        e.reached = true;
        s.water = Math.max(0, s.water - e.damage);
        s.message = '墨汁がグラスに届いた… 水は残り' + s.water + '。';
      }
    });
    s.towers.forEach(function (tower) { towerAttack(s, tower, stepDt); });
    s.enemies = s.enemies.filter(function (e) { return !e.dead && !e.reached; });

    if (s.water <= 0) {
      s.phase = 'over';
      s.message = 'グラスの水が尽きた。ウェーブ ' + s.wave + ' まで守った。';
    } else if (!s.spawnQueue.length && !s.enemies.length) {
      var bonus = waveSpec(s.wave).clearBonus;
      s.money += bonus;
      s.score += s.wave * 50;
      s.phase = 'build';
      s.message = 'ウェーブ ' + s.wave + ' をしのいだ！ 水滴' + bonus + '滴が入った。次に備えよう。';
    }
    return s;
  }
  function bestAfter(prevWave, prevScore, wave, score) {
    return {
      wave: Math.max(+prevWave || 0, +wave || 0),
      score: Math.max(+prevScore || 0, +score || 0)
    };
  }

  return {
    COLS: COLS, ROWS: ROWS, CELL: CELL, W: W, H: H,
    START_MONEY: START_MONEY, START_WATER: START_WATER,
    PATH_POINTS: PATH_POINTS, PATH_LENGTH: PATH_LENGTH,
    TOWER_TYPES: TOWER_TYPES, MAX_LEVEL: MAX_LEVEL,
    isPathCell: isPathCell, inBoard: inBoard, positionAt: positionAt,
    waveSpec: waveSpec, towerStats: towerStats,
    upgradeCost: upgradeCost, sellValue: sellValue,
    newState: newState, reset: reset, towerAt: towerAt, canBuild: canBuild,
    placeTower: placeTower, upgradeTower: upgradeTower, sellTower: sellTower,
    startWave: startWave, spawnNext: spawnNext, damageEnemy: damageEnemy,
    towerAttack: towerAttack, togglePause: togglePause, step: step,
    bestAfter: bestAfter
  };
})();

if (typeof module !== 'undefined') module.exports = GlassDefense;

// ===== ここから DOM 側（ブラウザだけ） =====
(function () {
  if (typeof document === 'undefined') return;
  var canvas = document.getElementById('game');
  if (!canvas || !canvas.getContext) return;
  var ctx = canvas.getContext('2d');
  var G = GlassDefense;
  var state = G.newState();
  var els = {};
  ['money', 'water', 'wave', 'score', 'best', 'msg', 'start', 'pause', 'speed', 'restart',
   'panel', 'panel-title', 'panel-desc', 'upgrade', 'sell'].forEach(function (id) {
    els[id] = document.getElementById(id);
  });
  var shopButtons = Array.prototype.slice.call(document.querySelectorAll('[data-tower]'));
  var BEST_WAVE_KEY = 'kinako-glass-defense-best-wave';
  var BEST_SCORE_KEY = 'kinako-glass-defense-best-score';

  function readBest() {
    try {
      return {
        wave: parseInt(localStorage.getItem(BEST_WAVE_KEY), 10) || 0,
        score: parseInt(localStorage.getItem(BEST_SCORE_KEY), 10) || 0
      };
    } catch (e) { return { wave: 0, score: 0 }; }
  }
  function saveBest() {
    var best = G.bestAfter(readBest().wave, readBest().score, state.wave, state.score);
    try {
      localStorage.setItem(BEST_WAVE_KEY, String(best.wave));
      localStorage.setItem(BEST_SCORE_KEY, String(best.score));
    } catch (e) {}
    return best;
  }
  function themeColor(name, fallback) {
    try {
      var value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
      return value || fallback;
    } catch (e) { return fallback; }
  }
  function cellCenter(x, y) { return { x: (x + 0.5) * G.CELL, y: (y + 0.5) * G.CELL }; }

  function draw() {
    var colors = {
      boardA: themeColor('--board-a', '#123a55'),
      boardB: themeColor('--board-b', '#0f3049'),
      path: themeColor('--path', '#2f7fa8'),
      line: themeColor('--line', '#2b5878'),
      ink: themeColor('--ink', '#dff3ff'),
      accent: themeColor('--accent', '#7fd4ff'),
      enemy: themeColor('--enemy', '#20242e'),
      fast: themeColor('--enemy-fast', '#5b2a86'),
      tank: themeColor('--enemy-tank', '#111318'),
      drop: themeColor('--tower-drop', '#7fd4ff'),
      ice: themeColor('--tower-ice', '#c9f4ff'),
      ripple: themeColor('--tower-ripple', '#5ee0c0'),
      danger: themeColor('--danger', '#ff7b7b'),
      gold: themeColor('--gold-ink', '#ffe9a8')
    };
    ctx.clearRect(0, 0, G.W, G.H);
    for (var y = 0; y < G.ROWS; y++) {
      for (var x = 0; x < G.COLS; x++) {
        ctx.fillStyle = G.isPathCell(x, y) ? colors.path : ((x + y) % 2 ? colors.boardA : colors.boardB);
        ctx.fillRect(x * G.CELL, y * G.CELL, G.CELL, G.CELL);
      }
    }
    // 水路の流れ（アニメーションを減らす設定では止める）
    var reduce = document.documentElement.dataset.reduceMotion === 'true';
    ctx.strokeStyle = colors.accent;
    ctx.globalAlpha = 0.45;
    ctx.lineWidth = 5;
    ctx.setLineDash([16, 22]);
    ctx.lineDashOffset = reduce ? 0 : -(state.time * 55) % 38;
    ctx.beginPath();
    G.PATH_POINTS.forEach(function (p, i) {
      var c = cellCenter(p.x, p.y);
      if (i === 0) ctx.moveTo(c.x, c.y); else ctx.lineTo(c.x, c.y);
    });
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;

    // 選んだマスと射程
    if (state.selectedCell) {
      var sx = state.selectedCell.x, sy = state.selectedCell.y;
      ctx.strokeStyle = colors.gold;
      ctx.lineWidth = 3;
      ctx.strokeRect(sx * G.CELL + 2, sy * G.CELL + 2, G.CELL - 4, G.CELL - 4);
      var selectedTower = G.towerAt(state, sx, sy);
      var range = selectedTower
        ? G.towerStats(selectedTower.type, selectedTower.level).range
        : G.TOWER_TYPES[state.selectedType].range;
      var sc = cellCenter(sx, sy);
      ctx.beginPath();
      ctx.arc(sc.x, sc.y, range * G.CELL, 0, Math.PI * 2);
      ctx.strokeStyle = colors.accent;
      ctx.globalAlpha = 0.55;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.globalAlpha = 0.08;
      ctx.fillStyle = colors.accent;
      ctx.fill();
      ctx.globalAlpha = 1;
    }

    // 砲台
    state.towers.forEach(function (tower) {
      var c = cellCenter(tower.x, tower.y);
      var color = colors[tower.type];
      ctx.save();
      ctx.translate(c.x, c.y);
      ctx.fillStyle = color;
      ctx.strokeStyle = colors.ink;
      ctx.lineWidth = 2;
      if (tower.type === 'drop') {
        ctx.beginPath();
        ctx.moveTo(0, -21);
        ctx.bezierCurveTo(15, -4, 17, 5, 17, 11);
        ctx.arc(0, 11, 17, 0, Math.PI);
        ctx.bezierCurveTo(-17, 5, -15, -4, 0, -21);
        ctx.fill(); ctx.stroke();
      } else if (tower.type === 'ice') {
        ctx.beginPath();
        for (var i = 0; i < 6; i++) {
          var a = Math.PI / 3 * i - Math.PI / 2;
          var px = Math.cos(a) * 20, py = Math.sin(a) * 20;
          if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        }
        ctx.closePath(); ctx.fill(); ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(-12, 0); ctx.lineTo(12, 0);
        ctx.moveTo(0, -14); ctx.lineTo(0, 14);
        ctx.stroke();
      } else {
        [18, 12, 6].forEach(function (r) {
          ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.stroke();
        });
        ctx.beginPath(); ctx.arc(0, 0, 4, 0, Math.PI * 2); ctx.fill();
      }
      // 向きとレベル
      ctx.rotate(tower.angle);
      ctx.fillStyle = colors.ink;
      ctx.fillRect(10, -3, 15, 6);
      ctx.rotate(-tower.angle);
      ctx.fillStyle = colors.gold;
      for (var lv = 0; lv < tower.level; lv++) {
        ctx.beginPath(); ctx.arc(-10 + lv * 10, 24, 3, 0, Math.PI * 2); ctx.fill();
      }
      ctx.restore();
    });

    // 敵（墨汁）
    state.enemies.forEach(function (e) {
      var c = cellCenter(e.x, e.y);
      var r = e.radius * G.CELL;
      ctx.fillStyle = e.kind === 'fast' ? colors.fast : (e.kind === 'tank' ? colors.tank : colors.enemy);
      ctx.beginPath();
      ctx.arc(c.x, c.y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(c.x - r * 0.45, c.y - r * 0.75);
      ctx.quadraticCurveTo(c.x, c.y - r * 1.45, c.x + r * 0.45, c.y - r * 0.75);
      ctx.fill();
      if (state.time < e.slowUntil) {
        ctx.strokeStyle = colors.ice;
        ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(c.x, c.y, r + 3, 0, Math.PI * 2); ctx.stroke();
      }
      ctx.fillStyle = '#ffffff';
      ctx.beginPath(); ctx.arc(c.x - r * 0.34, c.y - r * 0.12, r * 0.16, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(c.x + r * 0.34, c.y - r * 0.12, r * 0.16, 0, Math.PI * 2); ctx.fill();
      // HPバー
      var hpRatio = Math.max(0, e.hp / e.maxHp);
      ctx.fillStyle = 'rgba(0,0,0,0.45)';
      ctx.fillRect(c.x - 18, c.y - r - 13, 36, 5);
      ctx.fillStyle = hpRatio > 0.35 ? colors.ripple : colors.danger;
      ctx.fillRect(c.x - 18, c.y - r - 13, 36 * hpRatio, 5);
    });

    // 射撃の線と波紋
    state.tracers.forEach(function (t) {
      var a = cellCenter(t.x1, t.y1), b = cellCenter(t.x2, t.y2);
      ctx.strokeStyle = colors[t.type];
      ctx.globalAlpha = Math.max(0, t.ttl / 0.16);
      ctx.lineWidth = t.type === 'ripple' ? 4 : 3;
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      if (t.splash) {
        ctx.beginPath(); ctx.arc(b.x, b.y, t.splash * G.CELL * (1 - t.ttl / 0.32), 0, Math.PI * 2); ctx.stroke();
      }
      ctx.globalAlpha = 1;
    });

    // グラス（水路の終点）
    var glass = cellCenter(11, 6);
    var waterRatio = Math.max(0, state.water / G.START_WATER);
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(glass.x - 20, glass.y - 26);
    ctx.lineTo(glass.x + 20, glass.y - 26);
    ctx.lineTo(glass.x + 15, glass.y + 26);
    ctx.lineTo(glass.x - 15, glass.y + 26);
    ctx.closePath();
    ctx.clip();
    ctx.fillStyle = colors.accent;
    ctx.globalAlpha = 0.82;
    ctx.fillRect(glass.x - 22, glass.y + 26 - 52 * waterRatio, 44, 52 * waterRatio);
    ctx.globalAlpha = 1;
    ctx.restore();
    ctx.strokeStyle = colors.ink;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(glass.x - 20, glass.y - 26);
    ctx.lineTo(glass.x + 20, glass.y - 26);
    ctx.lineTo(glass.x + 15, glass.y + 26);
    ctx.lineTo(glass.x - 15, glass.y + 26);
    ctx.closePath(); ctx.stroke();
    ctx.fillStyle = colors.ink;
    ctx.font = 'bold 13px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(state.water, glass.x, glass.y + 5);

    if (state.paused || state.phase === 'over') {
      ctx.fillStyle = 'rgba(0,0,0,0.42)';
      ctx.fillRect(0, 0, G.W, G.H);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 34px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(state.phase === 'over' ? '水が尽きた…' : '一時停止中', G.W / 2, G.H / 2);
    }
  }

  function refresh() {
    var best = saveBest();
    els.money.textContent = state.money;
    els.water.textContent = state.water;
    els.wave.textContent = state.wave;
    els.score.textContent = state.score;
    els.best.textContent = 'ウェーブ ' + best.wave + ' / ' + best.score + '点';
    els.msg.textContent = state.message;
    els.start.disabled = state.phase !== 'build';
    els.start.textContent = state.phase === 'wave' ? 'ウェーブ進行中…' : (state.phase === 'over' ? '終了' : 'ウェーブ ' + (state.wave + 1) + ' 開始');
    els.pause.disabled = state.phase !== 'wave';
    els.pause.textContent = state.paused ? '再開' : '一時停止';
    els.speed.textContent = '早送り ×' + state.speed;
    shopButtons.forEach(function (button) {
      var type = button.getAttribute('data-tower');
      button.classList.toggle('selected', type === state.selectedType);
      button.setAttribute('aria-pressed', type === state.selectedType ? 'true' : 'false');
      button.disabled = state.money < G.TOWER_TYPES[type].cost || state.phase === 'over';
    });
    var tower = state.selectedCell && G.towerAt(state, state.selectedCell.x, state.selectedCell.y);
    if (tower) {
      var stats = G.towerStats(tower.type, tower.level);
      var cost = G.upgradeCost(tower);
      els.panel.classList.remove('hidden');
      els['panel-title'].textContent = stats.name + ' Lv' + tower.level;
      els['panel-desc'].textContent = '攻撃 ' + stats.damage + ' / 射程 ' + stats.range.toFixed(2) +
        ' / 速さ ' + stats.rate.toFixed(2) + '回/秒' +
        (stats.splash ? ' / 範囲 ' + stats.splash.toFixed(2) : '') +
        (stats.slowFactor ? ' / 敵の速さ×' + stats.slowFactor.toFixed(2) : '');
      els.upgrade.disabled = cost === null || state.money < cost;
      els.upgrade.textContent = cost === null ? '最大強化' : '強化（' + cost + '滴）';
      els.sell.disabled = false;
      els.sell.textContent = '売却（' + G.sellValue(tower) + '滴）';
    } else {
      els.panel.classList.add('hidden');
    }
    draw();
  }

  shopButtons.forEach(function (button) {
    button.addEventListener('click', function () {
      state.selectedType = button.getAttribute('data-tower');
      state.selectedCell = null;
      state.message = G.TOWER_TYPES[state.selectedType].name + 'を選んだ。道の脇のマスを押して置こう。';
      refresh();
    });
  });
  canvas.addEventListener('pointerdown', function (ev) {
    var rect = canvas.getBoundingClientRect();
    var x = Math.floor((ev.clientX - rect.left) / rect.width * G.COLS);
    var y = Math.floor((ev.clientY - rect.top) / rect.height * G.ROWS);
    if (!G.inBoard(x, y)) return;
    if (G.towerAt(state, x, y)) {
      state.selectedCell = { x: x, y: y };
      state.message = G.TOWER_TYPES[G.towerAt(state, x, y).type].name + 'を選んだ。強化か売却ができる。';
    } else {
      state.selectedCell = { x: x, y: y };
      G.placeTower(state, x, y, state.selectedType);
    }
    refresh();
  });
  els.start.addEventListener('click', function () { G.startWave(state); refresh(); });
  els.pause.addEventListener('click', function () { G.togglePause(state); refresh(); });
  els.speed.addEventListener('click', function () {
    state.speed = state.speed === 1 ? 2 : 1;
    state.message = '速さは ×' + state.speed + '。';
    refresh();
  });
  els.restart.addEventListener('click', function () {
    var speed = state.speed;
    G.reset(state);
    state.speed = speed;
    refresh();
  });
  els.upgrade.addEventListener('click', function () {
    if (state.selectedCell) G.upgradeTower(state, state.selectedCell.x, state.selectedCell.y);
    refresh();
  });
  els.sell.addEventListener('click', function () {
    if (state.selectedCell) G.sellTower(state, state.selectedCell.x, state.selectedCell.y);
    refresh();
  });
  document.addEventListener('keydown', function (ev) {
    var key = String(ev.key || '').toLowerCase();
    if (key === 'p' || key === 'escape') { G.togglePause(state); refresh(); }
    else if (key === '1' || key === '2' || key === '3') {
      state.selectedType = ['drop', 'ice', 'ripple'][Number(key) - 1];
      state.selectedCell = null;
      refresh();
    } else if (key === 'f') {
      state.speed = state.speed === 1 ? 2 : 1;
      refresh();
    } else if (key === ' ' && state.phase === 'build') {
      ev.preventDefault();
      G.startWave(state);
      refresh();
    }
  });
  document.addEventListener('visibilitychange', function () {
    if (document.hidden && state.phase === 'wave' && !state.paused) {
      G.togglePause(state);
      refresh();
    }
  });

  var last = null;
  function frame(now) {
    if (last === null) last = now;
    var dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (state.phase === 'wave' && !state.paused) {
      // ×2でも1回の step は細かく刻む（敵が砲台を飛び越えないため）
      var steps = state.speed === 2 ? 2 : 1;
      for (var i = 0; i < steps; i++) G.step(state, dt);
      refresh();
    } else if (state.tracers.length) {
      G.step(state, dt);
      refresh();
    }
    requestAnimationFrame(frame);
  }
  refresh();
  requestAnimationFrame(frame);
})();
