// きなこのグラスハープ（v1.7.0.0）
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
  return {
    MAX_DROPS: MAX_DROPS,
    clampDrops: clampDrops,
    midiFor: midiFor,
    freqFor: freqFor,
    noteNameFor: noteNameFor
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
    // グラスを叩いた音：基音＋倍音を重ねて、長く減衰させる。
    function ring() {
      var ctx = ensureAudio();
      cup.classList.add('ringing');
      setTimeout(function () { cup.classList.remove('ringing'); }, 600);
      if (!ctx) return;
      var freq = GlassHarp.freqFor(drops);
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
    cup.addEventListener('click', ring);
    cup.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); ring(); }
    });
    dropBtn.addEventListener('click', drop);
    drinkBtn.addEventListener('click', drink);
    render();
  })();
}
