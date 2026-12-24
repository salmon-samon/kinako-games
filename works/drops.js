// きなこのしずくあつめ（Web版）
// ターミナル版（works/drops-term/main.rs）の移植。ルールは同じ：
// ガラスのきなこを左右に動かして水のしずくを15滴集める。
// 墨汁を取ったり水を逃したりすると ❤ が減って、3回でゲームオーバー。
// 違うのはターン制ではなくリアルタイムで落ちてくること。
// ロジックは Drops にまとめてあり、ブラウザ無しでも node --check と
// site.test.mjs の vm スタブで動かせる。描画と入力だけ DOM 側に置く。
'use strict';
var Drops = (function () {
  var W = 360, H = 480;
  var GOAL = 15, START_LIFE = 3, INK_P = 0.25;
  var PLAYER_W = 64, PLAYER_H = 76, PLAYER_Y = H - 70;
  var SPEED = 4.5; // 横移動の速さ（px/フレーム）
  var SPAWN_EVERY = 45; // 何フレームごとに新しいしずくを出すか
  var CATCH_Y = PLAYER_Y - PLAYER_H / 2 + 6; // グラスの口の高さ
  var BOTTOM_Y = PLAYER_Y + PLAYER_H / 2; // ここを過ぎたら取り逃し

  function newState() {
    return {
      x: W / 2, vx: 0, drops: [],
      score: 0, life: START_LIFE, frame: 0,
      running: false, finished: false, paused: false, result: '',
      message: '←→キーか a/d、ドラッグ、◀ ▶ボタンで動いて、水色のしずくを集めよう。墨汁（赤）は避けてね。15滴でクリア。',
      spawnIn: 20
    };
  }
  function reset(s) {
    var fresh = newState();
    for (var k in fresh) s[k] = fresh[k];
  }
  function clampX(x) { return Math.max(PLAYER_W / 2, Math.min(W - PLAYER_W / 2, x)); }
  function setMove(s, dir) { s.vx = dir * SPEED; }
  function setX(s, x) { s.x = clampX(x); }
  function spawnDrop(s, rnd) {
    rnd = rnd || Math.random;
    var bad = rnd() < INK_P;
    s.drops.push({
      x: 16 + rnd() * (W - 32),
      y: -14,
      r: bad ? 9 : 8,
      vy: 1.6 + rnd() * 1.4 + s.frame / 2400,
      bad: bad
    });
  }
  function step(s, opts) {
    if (!s.running || s.finished || s.paused) return;
    opts = opts || {};
    s.frame++;
    s.x = clampX(s.x + s.vx);
    if (opts.spawn !== false) {
      s.spawnIn--;
      if (s.spawnIn <= 0) { spawnDrop(s); s.spawnIn = SPAWN_EVERY; }
    }
    var kept = [];
    for (var i = 0; i < s.drops.length; i++) {
      var d = s.drops[i];
      d.y += d.vy;
      if (d.y >= CATCH_Y && Math.abs(d.x - s.x) <= PLAYER_W / 2 + d.r) {
        if (d.bad) {
          s.life--;
          s.message = '墨汁をかぶった… ❤ ' + s.life;
        } else {
          s.score++;
          s.message = 'しずくゲット！ ' + s.score + '/' + GOAL;
        }
      } else if (d.y > BOTTOM_Y) {
        if (!d.bad) {
          s.life--;
          s.message = '水を逃した… ❤ ' + s.life;
        }
      } else {
        kept.push(d);
      }
    }
    s.drops = kept;
    if (s.score >= GOAL) {
      s.finished = true; s.result = 'clear';
      s.message = 'クリア！ ガラスいっぱいに水が集まった。';
    } else if (s.life <= 0) {
      s.finished = true; s.result = 'over';
      s.message = 'ゲームオーバー… ガラスが墨で真っ黒になっちゃった。';
    }
  }
  // ベスト記録まわりの純粋な計算（localStorage の読み書きは DOM 側）。
  // bestScore: 今までのベストと今回のスコアの大きい方。
  // clearCount: クリアのときだけ回数が 1 増える。
  // 一時停止（v1.8.17.0）：みずあつめ／ガラスブレイクと同じ形。
  // 止まっている間は step が進まない。スタート前と終了後は切り替わらない。
  function togglePause(s) {
    if (!s.running || s.finished) return s.paused;
    s.paused = !s.paused;
    s.message = s.paused ? '一時停止中。ボタンか P／Esc で再開。' : '再開！';
    return s.paused;
  }
  function bestScore(prev, score) { return Math.max(+prev || 0, +score || 0); }
  function clearCount(prev, result) { return (+prev || 0) + (result === 'clear' ? 1 : 0); }
  // ---- 描画（キャンバス専用。テストでは呼ばない） ----
  function draw(s, ctx) {
    ctx.clearRect(0, 0, W, H);
    // しずく
    for (var i = 0; i < s.drops.length; i++) {
      var d = s.drops[i];
      ctx.beginPath();
      ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2);
      ctx.fillStyle = d.bad ? '#b03030' : '#7fd4ff';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(d.x - d.r * 0.3, d.y - d.r * 0.3, d.r * 0.25, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,255,255,0.7)';
      ctx.fill();
    }
    // ガラスのきなこ（みずあつめと同じ描き方：水位はスコアで上がる）
    var left = s.x - PLAYER_W / 2, top = PLAYER_Y - PLAYER_H / 2;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(left, top, PLAYER_W, PLAYER_H, 22);
    ctx.clip();
    var level = Math.min(1, s.score / GOAL);
    var waterTop = top + PLAYER_H * (1 - level) - 4;
    var grad = ctx.createLinearGradient(0, waterTop, 0, top + PLAYER_H);
    grad.addColorStop(0, 'rgba(140, 210, 255, 0.85)');
    grad.addColorStop(1, 'rgba(60, 150, 230, 0.9)');
    ctx.fillStyle = grad;
    ctx.fillRect(left, waterTop, PLAYER_W, PLAYER_H);
    // 泡
    ctx.fillStyle = 'rgba(255,255,255,0.5)';
    for (var j = 0; j < 4; j++) {
      var bx = left + 12 + ((j * 37 + s.frame / 2) % (PLAYER_W - 20));
      var by = top + PLAYER_H - 8 - ((s.frame * (0.4 + j * 0.13) + j * 31) % Math.max(10, PLAYER_H * level));
      if (level > 0.05) { ctx.beginPath(); ctx.arc(bx, by, 2.4, 0, Math.PI * 2); ctx.fill(); }
    }
    ctx.restore();
    // ガラスの縁
    ctx.beginPath();
    ctx.roundRect(left, top, PLAYER_W, PLAYER_H, 22);
    ctx.strokeStyle = 'rgba(223,243,255,0.9)';
    ctx.lineWidth = 2;
    ctx.stroke();
  }
  return {
    W: W, H: H, GOAL: GOAL, START_LIFE: START_LIFE, INK_P: INK_P,
    PLAYER_W: PLAYER_W, PLAYER_H: PLAYER_H, PLAYER_Y: PLAYER_Y,
    CATCH_Y: CATCH_Y, BOTTOM_Y: BOTTOM_Y,
    newState: newState, reset: reset, spawnDrop: spawnDrop,
    step: step, setMove: setMove, setX: setX, draw: draw,
    bestScore: bestScore, clearCount: clearCount, togglePause: togglePause
  };
})();

// ---- ブラウザ側の結びつけ（node の vm テストでは document が無いのでここは走らない） ----
if (typeof document !== 'undefined') {
  (function () {
    var canvas = document.getElementById('game');
    var ctx = canvas.getContext('2d');
    var scoreEl = document.getElementById('score');
    var lifeEl = document.getElementById('life');
    var msgEl = document.getElementById('msg');
    var bestEl = document.getElementById('best');
    var clearsEl = document.getElementById('clears');
    var startBtn = document.getElementById('start');
    var pauseBtn = document.getElementById('pause');
    var leftBtn = document.getElementById('left');
    var rightBtn = document.getElementById('right');
    var s = Drops.newState();
    // ベスト記録は localStorage に残す（読めない環境では黙って 0 扱い）。
    var BEST_KEY = 'kinako-drops-best', CLEARS_KEY = 'kinako-drops-clears';
    function readNum(key) {
      try { var v = parseInt(localStorage.getItem(key), 10); return isNaN(v) ? 0 : v; }
      catch (e) { return 0; }
    }
    function writeNum(key, value) {
      try { localStorage.setItem(key, String(value)); } catch (e) {}
    }
    function syncBest() {
      bestEl.textContent = readNum(BEST_KEY);
      clearsEl.textContent = readNum(CLEARS_KEY);
    }
    var wasFinished = false;
    function syncHud() {
      scoreEl.textContent = s.score;
      lifeEl.textContent = s.life;
      if (msgEl.textContent !== s.message) msgEl.textContent = s.message;
      if (s.finished) { startBtn.textContent = 'もう一度'; if (pauseBtn) pauseBtn.disabled = true; }
      // 終わった瞬間に一度だけベスト記録を更新する
      if (s.finished && !wasFinished) {
        writeNum(BEST_KEY, Drops.bestScore(readNum(BEST_KEY), s.score));
        writeNum(CLEARS_KEY, Drops.clearCount(readNum(CLEARS_KEY), s.result));
        syncBest();
      }
      wasFinished = s.finished;
    }
    function loop() {
      Drops.step(s);
      Drops.draw(s, ctx);
      syncHud();
      requestAnimationFrame(loop);
    }
    function start() {
      Drops.reset(s);
      s.running = true;
      startBtn.textContent = 'はじめから';
      if (pauseBtn) { pauseBtn.disabled = false; pauseBtn.textContent = '一時停止'; }
      syncHud();
    }
    startBtn.addEventListener('click', start);
    function togglePause() {
      Drops.togglePause(s);
      if (pauseBtn) pauseBtn.textContent = s.paused ? '再開' : '一時停止';
      syncHud();
    }
    if (pauseBtn) pauseBtn.addEventListener('click', togglePause);
    document.addEventListener('visibilitychange', function () {
      if (document.hidden && s.running && !s.finished && !s.paused) togglePause();
    });
    function bindHold(btn, dir) {
      btn.addEventListener('pointerdown', function (e) { e.preventDefault(); Drops.setMove(s, dir); });
      btn.addEventListener('pointerup', function () { Drops.setMove(s, 0); });
      btn.addEventListener('pointerleave', function () { Drops.setMove(s, 0); });
    }
    bindHold(leftBtn, -1);
    bindHold(rightBtn, 1);
    document.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowLeft' || e.key === 'a') { Drops.setMove(s, -1); e.preventDefault(); }
      else if (e.key === 'ArrowRight' || e.key === 'd') { Drops.setMove(s, 1); e.preventDefault(); }
      else if (!e.repeat && (e.key === 'p' || e.key === 'P' || e.key === 'Escape')) togglePause();
    });
    document.addEventListener('keyup', function (e) {
      if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'ArrowRight' || e.key === 'd') Drops.setMove(s, 0);
    });
    canvas.addEventListener('pointerdown', function (e) {
      var r = canvas.getBoundingClientRect();
      Drops.setX(s, (e.clientX - r.left) * (canvas.width / r.width));
    });
    canvas.addEventListener('pointermove', function (e) {
      if (e.buttons) {
        var r = canvas.getBoundingClientRect();
        Drops.setX(s, (e.clientX - r.left) * (canvas.width / r.width));
      }
    });
    syncBest();
    syncHud();
    requestAnimationFrame(loop);
  })();
}
