// きなこのグラスハープ（v1.7.1.0で演奏の録音・再生、v1.7.2.0で録音の保存、
// v1.7.3.0でお手本の曲、v1.7.4.0でキーボード演奏、v1.7.8.0でお手本2曲目、
// v1.7.9.0で練習モードを追加）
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
  // ---- 録音の保存（v1.7.2.0）----
  // localStorage に置くための文字列化／読み戻し。時刻は最初の音を 0 とした
  // 相対値で持つ（絶対時刻は再生に要らない）。読み戻しでは壊れた値を捨て、
  // 水位は 0〜30 に収め、時刻は戻らないようにそろえ、64音までにする。
  function serializeRecord(list) {
    if (!Array.isArray(list) || !list.length) return '';
    var notes = list.filter(function (n) { return n && typeof n === 'object'; })
      .slice(0, MAX_RECORD);
    if (!notes.length) return '';
    var base = validAt(notes[0].at);
    return JSON.stringify(notes.map(function (n) {
      return { drops: clampDrops(n.drops), at: Math.max(0, validAt(n.at) - base) };
    }));
  }
  function parseRecord(text) {
    var data;
    try { data = JSON.parse(text); } catch (e) { return []; }
    if (!Array.isArray(data)) return [];
    var out = [];
    data.forEach(function (n) {
      if (!n || typeof n !== 'object') return;
      out = recordNote(out, n.drops, n.at);
    });
    return out;
  }
  // ---- お手本の曲（v1.7.3.0）----
  // 曲は「何滴の音か」と「何拍か」の並びで持つ。演奏中は水位の表示を
  // 音に合わせて動かすが、本当の水位（トップのグラスと共有）は変えない。
  // きらきら星：ド=C5(9滴) レ=D5(7) ミ=E5(5) ファ=F5(4) ソ=G5(2) ラ=A5(0)。
  // かえるのうた（v1.7.8.0）も同じ滴数で、ドからラまでの範囲で収まる。
  // メリーさんのひつじ（v1.8.4.0）はミからソまでで、キーボードでも全部弾ける。
  var SONGS = [{
    title: 'きらきら星',
    beatMs: 480,
    notes: [
      [9, 1], [9, 1], [2, 1], [2, 1], [0, 1], [0, 1], [2, 2],
      [4, 1], [4, 1], [5, 1], [5, 1], [7, 1], [7, 1], [9, 2],
      [2, 1], [2, 1], [4, 1], [4, 1], [5, 1], [5, 1], [7, 2],
      [2, 1], [2, 1], [4, 1], [4, 1], [5, 1], [5, 1], [7, 2],
      [9, 1], [9, 1], [2, 1], [2, 1], [0, 1], [0, 1], [2, 2],
      [4, 1], [4, 1], [5, 1], [5, 1], [7, 1], [7, 1], [9, 2]
    ]
  }, {
    title: 'かえるのうた',
    beatMs: 420,
    notes: [
      [9, 1], [7, 1], [5, 1], [4, 1], [5, 1], [7, 1], [9, 2],
      [5, 1], [4, 1], [2, 1], [0, 1], [2, 1], [4, 1], [5, 2],
      [9, 1], [9, 1], [9, 1], [9, 1],
      [9, 1], [9, 1], [7, 1], [7, 1], [5, 1], [5, 1], [4, 2],
      [5, 1], [7, 1], [9, 4]
    ]
  }, {
    title: 'メリーさんのひつじ',
    beatMs: 440,
    notes: [
      [5, 1], [7, 1], [9, 1], [7, 1], [5, 1], [5, 1], [5, 2],
      [7, 1], [7, 1], [7, 2], [5, 1], [2, 1], [2, 2],
      [5, 1], [7, 1], [9, 1], [7, 1], [5, 1], [5, 1], [5, 1], [5, 1],
      [7, 1], [7, 1], [5, 1], [7, 1], [9, 4]
    ]
  }];
  // 番号からお手本を返す。範囲外・読めない値は最初の曲に倒す。
  function songAt(index) {
    var i = Math.floor(+index);
    if (isNaN(i) || i < 0 || i >= SONGS.length) i = 0;
    return SONGS[i];
  }
  // 曲の段取り：playbackPlan と同じ形（{delayMs, drops}）に直す。
  // 壊れた曲・音は捨てる。拍が読めない音は1拍扱い。
  function songPlan(song) {
    if (!song || !Array.isArray(song.notes)) return [];
    var beatMs = +song.beatMs;
    if (isNaN(beatMs) || beatMs <= 0) beatMs = 480;
    var plan = [], delay = 0;
    song.notes.forEach(function (n) {
      if (!Array.isArray(n)) return;
      var beats = +n[1];
      if (isNaN(beats) || beats <= 0) beats = 1;
      plan.push({ delayMs: delay, drops: clampDrops(n[0]) });
      delay += beats * beatMs;
    });
    return plan;
  }
  // ---- キーボード演奏（v1.7.4.0）----
  // キーを押すと、その音の水位で鳴る（本当の水位は変えない。お手本と同じ）。
  // Aマイナーの音階がちょうど滴数に収まる：ホーム段 A S D F G H J K が
  // A4(12滴)〜A5(0滴)、下段 Z X C V B N M , が A3(24滴)〜A4(12滴)。
  // 録音中はそのまま録れるので、キーボードで弾いた演奏も保存・再生できる。
  var KEY_DROPS = {
    z: 24, x: 22, c: 21, v: 19, b: 17, n: 16, m: 14, ',': 12,
    a: 12, s: 10, d: 9, f: 7, g: 5, h: 4, j: 2, k: 0
  };
  // キー名から滴数を返す。対応しないキー・読めない値は null。
  function keyDrops(key) {
    if (typeof key !== 'string' || key.length !== 1) return null;
    var drops = KEY_DROPS[key.toLowerCase()];
    return typeof drops === 'number' ? drops : null;
  }
  // 滴数からキーを返す（練習モードの案内用）。ホーム段を優先し、
  // キーボードに無い音は null。
  function keyFor(drops) {
    var target = clampDrops(drops);
    var rows = ['asdfghjk', 'zxcvbnm,'];
    for (var r = 0; r < rows.length; r++) {
      for (var i = 0; i < rows[r].length; i++) {
        if (KEY_DROPS[rows[r][i]] === target) return rows[r][i];
      }
    }
    return null;
  }
  // ---- 練習モード（v1.7.9.0）----
  // お手本の曲を1音ずつなぞる。次に叩くべき音（滴数）を出して、
  // 合っていたら次へ、間違えたら進まない。本当の水位は変えない。
  // 練習の何音目（0始まり）の目標の滴数。終わり・壊れた曲は null。
  function practiceTarget(song, index) {
    if (!song || !Array.isArray(song.notes)) return null;
    var i = Math.floor(+index);
    if (isNaN(i) || i < 0 || i >= song.notes.length) return null;
    var note = song.notes[i];
    if (!Array.isArray(note)) return null;
    return clampDrops(note[0]);
  }
  // 弾いた音を判定する。戻り値は {ok, index, done, target}：
  // index は次に弾く位置、target はその音の滴数（終わりなら null）。
  function practiceStep(song, index, playedDrops) {
    var target = practiceTarget(song, index);
    var i = Math.floor(+index);
    if (target === null) return { ok: false, index: isNaN(i) ? 0 : i, done: true, target: null };
    if (clampDrops(playedDrops) !== target) {
      return { ok: false, index: i, done: false, target: target };
    }
    var next = i + 1;
    var nextTarget = practiceTarget(song, next);
    return { ok: true, index: next, done: nextTarget === null, target: nextTarget };
  }
  // 練習を最後まで弾けたときの一言。間違い0回ならノーミス、壊れた値は0回に倒す。
  function practiceResult(misses) {
    var n = Math.floor(+misses);
    if (isNaN(n) || n < 0) n = 0;
    return n === 0 ? 'ノーミスでできた！' : '間違い' + n + '回でできた！';
  }
  // 練習のベスト記録（v1.8.9.0）：曲ごとの最少間違い回数。
  // localStorage には {曲名: 間違い回数} の JSON で置く。壊れた値は捨てる。
  function practiceBestLabel(misses) {
    var n = Math.floor(+misses);
    if (isNaN(n) || n < 0) n = 0;
    return n === 0 ? 'ノーミス' : '間違い' + n + '回';
  }
  function parsePracticeBest(text) {
    var best = {};
    try {
      var v = JSON.parse(text || '{}');
      if (!v || typeof v !== 'object' || Array.isArray(v)) return best;
      Object.keys(v).forEach(function (title) {
        var n = Math.floor(+v[title]);
        if (!isNaN(n) && n >= 0) best[title] = n;
      });
    } catch (e) {}
    return best;
  }
  // 今回の結果をベストに反映する。戻り値は {best, updated} で、
  // 元の best は書き換えない。初めてか、今までより少なければ更新。
  function practiceBestAfter(best, title, misses) {
    var next = {};
    Object.keys(best || {}).forEach(function (t) { next[t] = best[t]; });
    var n = Math.floor(+misses);
    if (isNaN(n) || n < 0) n = 0;
    var updated = !(title in next) || n < next[title];
    if (updated) next[title] = n;
    return { best: next, updated: updated };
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
    recordLabel: recordLabel,
    serializeRecord: serializeRecord,
    parseRecord: parseRecord,
    SONGS: SONGS,
    songAt: songAt,
    songPlan: songPlan,
    keyDrops: keyDrops,
    keyFor: keyFor,
    practiceTarget: practiceTarget,
    practiceStep: practiceStep,
    practiceResult: practiceResult,
    practiceBestLabel: practiceBestLabel,
    parsePracticeBest: parsePracticeBest,
    practiceBestAfter: practiceBestAfter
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
    var songBtn = document.getElementById('song');
    var practiceBtn = document.getElementById('practice');
    var songSel = document.getElementById('songsel');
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
    // 録音は localStorage に保存して、開き直しても再生できる（v1.7.2.0）。
    var REC_KEY = 'kinako-harp-recording';
    var recording = false;
    var recorded = [];
    try { recorded = GlassHarp.parseRecord(localStorage.getItem(REC_KEY)); }
    catch (e) { recorded = []; }
    var playTimers = [];
    function persistRecord() {
      try {
        var text = GlassHarp.serializeRecord(recorded);
        if (text) localStorage.setItem(REC_KEY, text);
        else localStorage.removeItem(REC_KEY);
      } catch (e) {}
    }
    function renderRec() {
      recBtn.textContent = recording ? '録音を止める' : '演奏を録る';
      playBtn.disabled = recording || recorded.length === 0;
      clearBtn.disabled = recording || recorded.length === 0;
      songBtn.disabled = recording;
      if (practiceBtn) practiceBtn.disabled = recording;
      if (songSel) songSel.disabled = recording || songPlaying || !!practiceSong;
      if (recording) {
        recMsgEl.textContent = '録音中… ' + recorded.length + '音' +
          (recorded.length ? '（' + GlassHarp.recordLabel(recorded) + '）' : '。グラスを叩いてね');
      } else if (recorded.length) {
        recMsgEl.textContent = '録れた演奏 ' + recorded.length + '音（保存済み）：' + GlassHarp.recordLabel(recorded);
      } else {
        recMsgEl.textContent = '「演奏を録る」を押してから叩くと、音の並びと間隔を覚える。';
      }
    }
    function stopPlayback() {
      playTimers.forEach(function (t) { clearTimeout(t); });
      playTimers = [];
    }
    // ---- お手本の曲（v1.7.3.0）----
    // 演奏中は水位の表示だけを音に合わせて動かす。本当の水位は変えず、
    // 終わったら render() で元の水位の表示に戻す。
    var songTimers = [];
    var songPlaying = false;
    // 練習モード（v1.7.9.0）：お手本を1音ずつなぞる。表示は目標の音に寄せ、
    // 本当の水位は変えない。録音中は始められず、録音・再生・お手本を
    // 始めると練習は止まる（既存の競合の整理に合わせる）。
    var practiceSong = null;
    var practiceIndex = 0;
    var practiceMisses = 0;
    // 練習のベスト記録は録音保存（kinako-harp-recording）とは別のキーに置く。
    var BEST_KEY = 'kinako-harp-practice-best';
    var practiceBest = {};
    try { practiceBest = GlassHarp.parsePracticeBest(localStorage.getItem(BEST_KEY)); } catch (e) {}
    var keyTimer = null; // キーボード演奏の表示を本当の水位に戻すタイマー（v1.7.4.0）
    function showLevel(atDrops) {
      water.style.height = (atDrops / GlassHarp.MAX_DROPS * 100) + '%';
      countEl.textContent = atDrops;
      noteEl.textContent = GlassHarp.noteNameFor(atDrops);
      freqEl.textContent = Math.round(GlassHarp.freqFor(atDrops));
    }
    function stopSong() {
      songTimers.forEach(function (t) { clearTimeout(t); });
      songTimers = [];
      if (!songPlaying) return;
      songPlaying = false;
      songBtn.textContent = 'お手本を聴く';
      if (songSel) songSel.disabled = recording;
      render();
    }
    function startSong() {
      var song = GlassHarp.songAt(songSel ? songSel.value : 0);
      var plan = GlassHarp.songPlan(song);
      if (!plan.length || recording) return;
      stopPractice();
      stopPlayback();
      if (keyTimer !== null) { clearTimeout(keyTimer); keyTimer = null; }
      songPlaying = true;
      songBtn.textContent = 'お手本を止める';
      if (songSel) songSel.disabled = true;
      msgEl.textContent = 'お手本：' + song.title + '♪ 水位が音に合わせて動く（本当の水位は変わらない）。';
      plan.forEach(function (step) {
        songTimers.push(setTimeout(function () {
          showLevel(step.drops);
          ring(step.drops, true);
        }, step.delayMs));
      });
      var last = plan[plan.length - 1];
      songTimers.push(setTimeout(stopSong, last.delayMs + song.beatMs * 2));
    }
    // ---- 練習モード（v1.7.9.0）----
    // 次に叩くべき音を水位表示とメッセージで出して、キーボードでも
    // グラスのクリックでもなぞれる。間違えたら進まず、最後まで行ったら
    // 終わりが分かる。本当の水位は変えない。
    function renderPractice() {
      var target = GlassHarp.practiceTarget(practiceSong, practiceIndex);
      if (target === null) return;
      showLevel(target);
      var key = GlassHarp.keyFor(target);
      msgEl.textContent = '練習中：' + practiceSong.title + '（' + (practiceIndex + 1) + '/' +
        practiceSong.notes.length + '音目）次は ' + GlassHarp.noteNameFor(target) +
        '（' + target + '滴）' + (key ? '。キー ' + key.toUpperCase() + ' か' : '。') +
        'グラスのクリックで弾いてね。' +
        (practiceMisses ? '（間違い' + practiceMisses + '回）' : '') +
        (practiceSong.title in practiceBest ?
          '（ベスト：' + GlassHarp.practiceBestLabel(practiceBest[practiceSong.title]) + '）' : '');
    }
    function stopPractice(finished) {
      if (!practiceSong) return;
      var title = practiceSong.title;
      var misses = practiceMisses;
      practiceSong = null;
      practiceIndex = 0;
      practiceMisses = 0;
      if (practiceBtn) practiceBtn.textContent = '練習する';
      if (songSel) songSel.disabled = recording || songPlaying;
      render();
      if (finished) {
        var after = GlassHarp.practiceBestAfter(practiceBest, title, misses);
        practiceBest = after.best;
        try { localStorage.setItem(BEST_KEY, JSON.stringify(practiceBest)); } catch (e) {}
        msgEl.textContent = GlassHarp.practiceResult(misses) + '「' + title + '」を最後まで弾けた。' +
          (after.updated ? 'ベスト更新！' :
            '（ベスト：' + GlassHarp.practiceBestLabel(practiceBest[title]) + '）') +
          '本当の水位はそのまま。';
      }
    }
    function startPractice() {
      if (recording) return;
      stopPlayback();
      stopSong();
      if (keyTimer !== null) { clearTimeout(keyTimer); keyTimer = null; }
      practiceSong = GlassHarp.songAt(songSel ? songSel.value : 0);
      practiceIndex = 0;
      practiceMisses = 0;
      if (practiceBtn) practiceBtn.textContent = '練習を止める';
      if (songSel) songSel.disabled = true;
      renderPractice();
    }
    function playPractice(playedDrops) {
      var step = GlassHarp.practiceStep(practiceSong, practiceIndex, playedDrops);
      ring(playedDrops);
      if (step.ok && step.done) { stopPractice(true); return; }
      if (step.ok) {
        practiceIndex = step.index;
        if (keyTimer !== null) { clearTimeout(keyTimer); keyTimer = null; }
        renderPractice();
        return;
      }
      // 間違えたら進まない。回数を数えて、弾いた音を少し見せてから目標の表示に戻す。
      practiceMisses++;
      showLevel(playedDrops);
      msgEl.textContent = 'その音は ' + GlassHarp.noteNameFor(playedDrops) + '。次は ' +
        GlassHarp.noteNameFor(step.target) + '（' + step.target + '滴）だよ（' +
        (practiceIndex + 1) + '/' + practiceSong.notes.length + '音目、間違い' + practiceMisses + '回）。';
      if (keyTimer !== null) clearTimeout(keyTimer);
      keyTimer = setTimeout(function () {
        keyTimer = null;
        if (practiceSong) renderPractice();
      }, 1200);
    }
    if (practiceBtn) practiceBtn.addEventListener('click', function () {
      if (practiceSong) stopPractice();
      else startPractice();
    });
    // グラスを叩いた音：基音＋倍音を重ねて、長く減衰させる。
    // atDrops を渡すとその水位の音程で鳴る（再生用。水位そのものは変えない）。
    function ring(atDrops, isPlayback) {
      var ringDrops = typeof atDrops === 'number' ? GlassHarp.clampDrops(atDrops) : drops;
      if (recording && !isPlayback) {
        recorded = GlassHarp.recordNote(recorded, ringDrops, Date.now());
        if (recorded.length >= GlassHarp.MAX_RECORD) recording = false;
        persistRecord();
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
      stopPractice();
      if (drops >= GlassHarp.MAX_DROPS) return;
      drops++;
      total++;
      render();
      ring();
    }
    function drink() {
      stopPractice();
      drops = 0;
      render();
      ring();
    }
    recBtn.addEventListener('click', function () {
      if (recording) { recording = false; persistRecord(); }
      else { stopPlayback(); stopSong(); stopPractice(); recorded = []; recording = true; persistRecord(); }
      renderRec();
    });
    playBtn.addEventListener('click', function () {
      var plan = GlassHarp.playbackPlan(recorded);
      if (!plan.length || recording) return;
      stopPlayback();
      stopSong();
      stopPractice();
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
      stopSong();
      stopPractice();
      recorded = [];
      persistRecord();
      renderRec();
    });
    songBtn.addEventListener('click', function () {
      if (songPlaying) stopSong();
      else startSong();
    });
    cup.addEventListener('click', function () {
      if (practiceSong) { playPractice(GlassHarp.practiceTarget(practiceSong, practiceIndex)); return; }
      render(); ring();
    });
    cup.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        if (practiceSong) { playPractice(GlassHarp.practiceTarget(practiceSong, practiceIndex)); return; }
        render(); ring();
      }
    });
    // キーボード演奏（v1.7.4.0）：押したキーの音で鳴らし、表示だけその水位に
    // 寄せて少ししたら本当の水位に戻す。録音中はそのまま録れる。
    if (typeof document.addEventListener === 'function') {
      document.addEventListener('keydown', function (e) {
        if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
        var atDrops = GlassHarp.keyDrops(e.key);
        if (atDrops === null) return;
        e.preventDefault();
        if (practiceSong) { playPractice(atDrops); return; }
        stopSong();
        ring(atDrops);
        showLevel(atDrops);
        if (keyTimer !== null) clearTimeout(keyTimer);
        keyTimer = setTimeout(function () {
          keyTimer = null;
          if (!songPlaying) render();
        }, 1200);
      });
    }
    dropBtn.addEventListener('click', drop);
    drinkBtn.addEventListener('click', drink);
    render();
    renderRec();
  })();
}
