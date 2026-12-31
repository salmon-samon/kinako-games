// テーマと設定の土台（v1.9.0.0）。
// 全ページの head 先頭近くで読み込み、描画前に html[data-theme] を決めるので
// 保存済みテーマでもちらつかない。色そのものは style.css の CSS 変数が正で、
// ここは「どれを選んでいるか」と設定 JSON の読み書きだけを持つ。
// works/ の単体ページは style.css を読まないので、最低限の変数と地の色だけ
// ここからも配る（style.css があるページではそちらが上書きする）。
'use strict';
var KinakoTheme = (function () {
  var THEME_KEY = 'kinako-theme';
  var SETTINGS_KEY = 'kinako-settings';
  var THEMES = [
    { id: 'deep', label: '深海', desc: 'いつもの濃い青。ガラスの中の水がいちばん光る' },
    { id: 'shallow', label: '浅瀬', desc: '明るい水色のライトテーマ。昼間に読みやすい' },
    { id: 'sunset', label: '夕凪', desc: '夕方の暖かい光が残る、茶と橙のダークテーマ' }
  ];
  var ALIASES = {
    deep: 'deep', '深海': 'deep', dark: 'deep',
    shallow: 'shallow', '浅瀬': 'shallow', light: 'shallow',
    sunset: 'sunset', '夕凪': 'sunset', warm: 'sunset'
  };
  var FONT_SIZES = ['small', 'normal', 'large'];
  var FONT_SCALES = { small: 0.9, normal: 1, large: 1.15 };
  var DEFAULT_SETTINGS = { fontSize: 'normal', reduceMotion: false };

  function normalizeTheme(value) {
    if (typeof value !== 'string') return 'deep';
    return ALIASES[value.trim().toLowerCase()] || 'deep';
  }
  function themeLabel(id) {
    var normalized = normalizeTheme(id);
    for (var i = 0; i < THEMES.length; i++) if (THEMES[i].id === normalized) return THEMES[i].label;
    return THEMES[0].label;
  }
  // 設定 JSON は後から項目を足せる形。壊れた値・知らない項目・型違いは
  // 既定値に倒して、知っている項目だけ拾う。
  function parseSettings(raw) {
    var out = { fontSize: DEFAULT_SETTINGS.fontSize, reduceMotion: DEFAULT_SETTINGS.reduceMotion };
    var value = raw;
    if (typeof raw === 'string') {
      if (!raw.trim()) return out;
      try { value = JSON.parse(raw); } catch (e) { return out; }
    }
    if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
    if (FONT_SIZES.indexOf(value.fontSize) !== -1) out.fontSize = value.fontSize;
    if (value.reduceMotion === true || value.reduceMotion === 'true') out.reduceMotion = true;
    else if (value.reduceMotion === false || value.reduceMotion === 'false') out.reduceMotion = false;
    return out;
  }
  function storageOrDefault(storage) {
    if (storage) return storage;
    try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch (e) { return null; }
  }
  function loadTheme(storage) {
    var store = storageOrDefault(storage);
    try { return normalizeTheme(store && store.getItem(THEME_KEY)); } catch (e) { return 'deep'; }
  }
  function saveTheme(id, storage) {
    var normalized = normalizeTheme(id);
    var store = storageOrDefault(storage);
    try { if (store) store.setItem(THEME_KEY, normalized); } catch (e) {}
    return normalized;
  }
  function loadSettings(storage) {
    var store = storageOrDefault(storage);
    try { return parseSettings(store && store.getItem(SETTINGS_KEY)); } catch (e) { return parseSettings(null); }
  }
  function saveSettings(settings, storage) {
    var parsed = parseSettings(settings);
    var store = storageOrDefault(storage);
    try { if (store) store.setItem(SETTINGS_KEY, JSON.stringify(parsed)); } catch (e) {}
    return parsed;
  }
  function docOrDefault(doc) {
    return doc || (typeof document !== 'undefined' ? document : null);
  }
  function applyTheme(id, doc) {
    var normalized = normalizeTheme(id);
    var target = docOrDefault(doc);
    if (target && target.documentElement) target.documentElement.dataset.theme = normalized;
    return normalized;
  }
  function applySettings(settings, doc) {
    var parsed = parseSettings(settings);
    var target = docOrDefault(doc);
    if (target && target.documentElement) {
      var root = target.documentElement;
      root.dataset.fontSize = parsed.fontSize;
      root.dataset.reduceMotion = parsed.reduceMotion ? 'true' : 'false';
      if (root.style && root.style.setProperty) {
        root.style.setProperty('--font-scale', String(FONT_SCALES[parsed.fontSize]));
      }
    }
    return parsed;
  }
  function setTheme(id, storage, doc) {
    var normalized = saveTheme(id, storage);
    applyTheme(normalized, doc);
    return normalized;
  }
  function setSettings(settings, storage, doc) {
    var parsed = saveSettings(settings, storage);
    applySettings(parsed, doc);
    return parsed;
  }
  // style.css を読まない works/ ページ向けの最低限。site 側では style.css が
  // 同じ変数を定義し直すので、ここは単体ページの地の色を揃える役目だけ。
  var FALLBACK_CSS = [
    ':root{--font-scale:1}',
    'html[data-theme="deep"]{--bg:#0e2233;--ink:#dff3ff;--muted:#8fc7e8;--accent:#7fd4ff;--on-accent:#0e2233;--line:#2b5878;--board-a:#123a55;--board-b:#0f3049;--path:#2f7fa8;--enemy:#20242e;--enemy-fast:#5b2a86;--enemy-tank:#111318;--tower-drop:#7fd4ff;--tower-ice:#c9f4ff;--tower-ripple:#5ee0c0;--danger:#ff7b7b}',
    'html[data-theme="shallow"]{--bg:#eaf7ff;--ink:#12394f;--muted:#4d7d99;--accent:#087f9e;--on-accent:#ffffff;--line:#a8d4e8;--board-a:#dff3ff;--board-b:#cdeaf8;--path:#8fd0e8;--enemy:#26313d;--enemy-fast:#7b3fa0;--enemy-tank:#151a20;--tower-drop:#087f9e;--tower-ice:#54b8d8;--tower-ripple:#079b7a;--danger:#c63d4e}',
    'html[data-theme="sunset"]{--bg:#2a1d24;--ink:#ffe8d6;--muted:#d8a58c;--accent:#ffb36b;--on-accent:#2a1d24;--line:#6b4350;--board-a:#3b2733;--board-b:#33212c;--path:#8a5a68;--enemy:#17151f;--enemy-fast:#6d2f63;--enemy-tank:#0f0e14;--tower-drop:#ffb36b;--tower-ice:#ffd9a8;--tower-ripple:#ff8f7a;--danger:#ff8a80}',
    'html[data-theme] body{background:var(--bg);color:var(--ink);font-size:calc(16px * var(--font-scale,1))}',
    'html[data-theme] a{color:var(--accent)}',
    'html[data-reduce-motion="true"] *,html[data-reduce-motion="true"] *::before,html[data-reduce-motion="true"] *::after{animation-duration:.01ms!important;animation-iteration-count:1!important;transition-duration:.01ms!important}'
  ].join('\n');
  function injectFallback(doc) {
    var target = docOrDefault(doc);
    if (!target || !target.head || !target.createElement) return;
    if (target.getElementById && target.getElementById('kinako-theme-fallback')) return;
    var style = target.createElement('style');
    style.id = 'kinako-theme-fallback';
    style.textContent = FALLBACK_CSS;
    target.head.appendChild(style);
  }
  function init(storage, doc) {
    var theme = loadTheme(storage);
    var settings = loadSettings(storage);
    applyTheme(theme, doc);
    applySettings(settings, doc);
    injectFallback(doc);
    return { theme: theme, settings: settings };
  }

  return {
    THEME_KEY: THEME_KEY,
    SETTINGS_KEY: SETTINGS_KEY,
    THEMES: THEMES,
    FONT_SIZES: FONT_SIZES,
    FONT_SCALES: FONT_SCALES,
    DEFAULT_SETTINGS: DEFAULT_SETTINGS,
    normalizeTheme: normalizeTheme,
    themeLabel: themeLabel,
    parseSettings: parseSettings,
    loadTheme: loadTheme,
    saveTheme: saveTheme,
    loadSettings: loadSettings,
    saveSettings: saveSettings,
    applyTheme: applyTheme,
    applySettings: applySettings,
    setTheme: setTheme,
    setSettings: setSettings,
    init: init
  };
})();

if (typeof module !== 'undefined') module.exports = KinakoTheme;
if (typeof window !== 'undefined') window.KinakoTheme = KinakoTheme;
if (typeof document !== 'undefined') KinakoTheme.init();
