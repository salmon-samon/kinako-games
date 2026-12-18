// きなこのグラスハープ（v1.7.1.0で演奏の録音・再生を追加）
// グラスを叩くと、水位で音程が変わって鳴る音の作品。
// 水位はトップのグラスと同じ localStorage（kinako-drops、0〜30滴）を共有する。
// しずくを1滴落とすごとに半音ずつ低くなる：0滴で A5（880Hz）、
// 12滴で A4（440Hz）、30滴で D#3（約156Hz）。
// 音程の計算は GlassHarp に純粋な関数として切り出してあり、ブラウザ無しでも
// node --check と site.test.mjs の vm スタブで動かせる。鳴らすところだけ DOM 側。
'use strict';
var GlassHarp = (function () {
  var MAX_DROPS = 30; // トップのグラス（site/glass.js の MAX）と同じ
  var TOP_MIDI = 81; // 0滴のときの音：A5
  var NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

  // しずくの数を 0〜30 の整数に収める。読めない値は 0 扱い。
  function clampDrops(n) {
    n = Math.floor(+n);
    if (isNaN(n) || n < 0) return 0;
    return Math.min(MAX_DROPS, n);
  }
  // 1滴ごとに半音1つ下がる。
  function midiFor(drops) { return TOP_MIDI - clampDrops(drops); }
  function freqFor(drops) {
    return 440 * Math.pow(2, (midiFor(drops) - 69) / 12);
  }
  function noteNameFor(drops) {
    var midi = midiFor(drops);
    return NOTE_NAMES[midi % 12] + (Math.floor(midi / 12) - 1);
  }
  // ---- 演奏の録音（v1.7.1.0）----
  // 録るのは「何滴のときの音か」と「いつ叩いたか（ms）」だけ。
  // 水位そのものは再生で変えない（トップのグラスと共有しているため）。
  var MAX_RECORD = 64;    // 録れる音の上限
  var MAX_GAP_MS = 2000;  // 再生時に空けすぎないための、音と音の間隔の上限
  function validAt(atMs) {
    atMs = Math.round(+atMs);
    return isNaN(atMs) || atMs < 0 ? 0 : atMs;
  }
  // 1音追加した新しい配列を返す（元の配列は変えない）。上限に達していたらそのまま。
  // 時刻が前の音より戻っていたら、前の音と同じ時刻にそろえる。
  function recordNote(list, drops, atMs) {
    var out = Array.isArray(list) ? list.slice() : [];
    if (out.length >= MAX_RECORD) return out;
    var at = validAt(atMs);
    if (out.length && at < out[out.length - 1].at) at = out[out.length - 1].at;
    out.push({ drops: clampDrops(drops), at: at });
    return out;
  }
  // 再生の段取り：最初の音はすぐ（0ms）、あとは間隔を上限で切って積み上げる。
  function playbackPlan(list) {
    if (!Array.isArray(list)) return [];
    var plan = [], delay = 0, prevAt = null;
    list.forEach(function (n) {
      if (!n || typeof n !== 'object') return;
      var at = validAt(n.at);
      if (prevAt !== null) delay += Math.min(MAX_GAP_MS, Math.max(0, at - prevAt));
      prevAt = at;
      plan.push({ delayMs: delay, drops: clampDrops(n.drops) });
    });
    return plan;
  }
  // 録れた演奏を音名の並びで見せる（例: A4 → G#4 → A4）。
  function recordLabel(list) {
    if (!Array.isArray(list)) return '';
    return list.filter(function (n) { return n && typeof n === 'object'; })
      .map(function (n) { return noteNameFor(n.drops); }).join(' → ');
  }
  return {
    MAX_DROPS: MAX_DROPS,
    MAX_RECORD: MAX_RECORD,
    MAX_GAP_MS: MAX_GAP_MS,
    clampDrops: clampDrops,
    midiFor: midiFor,
    freqFor: freqFor,
    noteNameFor: noteNameFor,
    recordNote: recordNote,
    playbackPlan: playbackPlan,
    recordLabel: recordLabel
  };
})();

// ---- ブラウザ側の結びつけ（node の vm テストでは document が無いのでここは走らない） ----
if (typeof document !== 'undefined') {
  (function () {
    var cup = document.getElementById('cup');
    var water = document.getElementById('water');
    var countEl = document.getElementById('count');
    var noteEl = document.getElementById('note');
    var freqEl = document.getElementById('freq');
    var msgEl = document.getElementById('msg');
    var dropBtn = document.getElementById('drop');
    var drinkBtn = document.getElementById('drink');
    var recBtn = document.getElementById('rec');
    var playBtn = document.getElementById('play');
    var clearBtn = document.getElementById('clear');
    var recMsgEl = document.getElementById('recmsg');
    // 水位はトップのグラスと共有する（site/glass.js と同じキー）。
    var DROPS_KEY = 'kinako-drops', TOTAL_KEY = 'kinako-drops-total';
    function readNum(key) {
      try { var v = parseInt(localStorage.getItem(key), 10); return isNaN(v) ? 0 : v; }
      catch (e) { return 0; }
    }
    function writeNum(key, value) {
      try { localStorage.setItem(key, String(value)); } catch (e) {}
    }
    var drops = GlassHarp.clampDrops(readNum(DROPS_KEY));
    var total = Math.max(0, readNum(TOTAL_KEY));
    function render() {
      water.style.height = (drops / GlassHarp.MAX_DROPS * 100) + '%';
      countEl.textContent = drops;
      noteEl.textContent = GlassHarp.noteNameFor(drops);
      freqEl.textContent = Math.round(GlassHarp.freqFor(drops));
      var full = drops >= GlassHarp.MAX_DROPS;
      msgEl.textContent = full
        ? 'いっぱい！ のみほすと高い音に戻る。'
        : 'グラスを叩くと鳴る。しずくを落とすと、少しずつ低い音になる。';
      dropBtn.classList.toggle('hidden', full);
      drinkBtn.classList.toggle('hidden', !full);
      writeNum(DROPS_KEY, drops);
      writeNum(TOTAL_KEY, total);
    }
    // WebAudio は最初の操作（叩く・落とす）のときに作る。
    var audioCtx = null;
    function ensureAudio() {
      if (audioCtx) {
        if (audioCtx.state === 'suspended' && audioCtx.resume) audioCtx.resume();
        return audioCtx;
      }
      var AC = typeof AudioContext !== 'undefined' ? AudioContext
        : (typeof webkitAudioContext !== 'undefined' ? webkitAudioContext : null);
      if (!AC) return null;
      audioCtx = new AC();
      return audioCtx;
    }
    // ---- 演奏の録音・再生の状態 ----
    var recording = false;
    var recorded = [];
    var playTimers = [];
    function renderRec() {
      recBtn.textContent = recording ? '録音を止める' : '演奏を録る';
      playBtn.disabled = recording || recorded.length === 0;
      clearBtn.disabled = recording || recorded.length === 0;
      if (recording) {
        recMsgEl.textContent = '録音中… ' + recorded.length + '音' +
          (recorded.length ? '（' + GlassHarp.recordLabel(recorded) + '）' : '。グラスを叩いてね');
      } else if (recorded.length) {
        recMsgEl.textContent = '録れた演奏 ' + recorded.length + '音：' + GlassHarp.recordLabel(recorded);
      } else {
        recMsgEl.textContent = '「演奏を録る」を押してから叩くと、音の並びと間隔を覚える。';
      }
    }
    function stopPlayback() {
      playTimers.forEach(function (t) { clearTimeout(t); });
      playTimers = [];
    }
    // グラスを叩いた音：基音＋倍音を重ねて、長く減衰させる。
    // atDrops を渡すとその水位の音程で鳴る（再生用。水位そのものは変えない）。
    function ring(atDrops, isPlayback) {
      var ringDrops = typeof atDrops === 'number' ? GlassHarp.clampDrops(atDrops) : drops;
      if (recording && !isPlayback) {
        recorded = GlassHarp.recordNote(recorded, ringDrops, Date.now());
        if (recorded.length >= GlassHarp.MAX_RECORD) recording = false;
        renderRec();
      }
      var ctx = ensureAudio();
      cup.classList.add('ringing');
      setTimeout(function () { cup.classList.remove('ringing'); }, 600);
      if (!ctx) return;
      var freq = GlassHarp.freqFor(ringDrops);
      var now = ctx.currentTime;
      var master = ctx.createGain();
      master.gain.setValueAtTime(0.0001, now);
      master.gain.exponentialRampToValueAtTime(0.25, now + 0.01);
      master.gain.exponentialRampToValueAtTime(0.0001, now + 2.8);
      master.connect(ctx.destination);
      [[1, 1], [2, 0.35], [2.76, 0.12], [4.07, 0.05]].forEach(function (partial) {
        var osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.value = freq * partial[0];
        var g = ctx.createGain();
        g.gain.value = partial[1];
        osc.connect(g);
        g.connect(master);
        osc.start(now);
        osc.stop(now + 3);
      });
    }
    function drop() {
      if (drops >= GlassHarp.MAX_DROPS) return;
      drops++;
      total++;
      render();
      ring();
    }
    function drink() {
      drops = 0;
      render();
      ring();
    }
    recBtn.addEventListener('click', function () {
      if (recording) { recording = false; }
      else { stopPlayback(); recorded = []; recording = true; }
      renderRec();
    });
    playBtn.addEventListener('click', function () {
      var plan = GlassHarp.playbackPlan(recorded);
      if (!plan.length || recording) return;
      stopPlayback();
      playBtn.disabled = true;
      plan.forEach(function (step, i) {
        playTimers.push(setTimeout(function () {
          ring(step.drops, true);
          recMsgEl.textContent = '再生中 ' + (i + 1) + '/' + plan.length + '：' +
            GlassHarp.noteNameFor(step.drops);
          if (i === plan.length - 1) {
            playTimers.push(setTimeout(renderRec, 900));
          }
        }, step.delayMs));
      });
    });
    clearBtn.addEventListener('click', function () {
      stopPlayback();
      recorded = [];
      renderRec();
    });
    cup.addEventListener('click', function () { ring(); });
    cup.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); ring(); }
    });
    dropBtn.addEventListener('click', drop);
    drinkBtn.addEventListener('click', drink);
    render();
    renderRec();
  })();
}
