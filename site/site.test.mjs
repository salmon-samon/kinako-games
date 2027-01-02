// サイト本体のテスト。実行: node site.test.mjs（全部通れば SITE_TEST_ALL_OK と出す）
// 「正」は site.config.mjs。build-site.mjs が配った共通部分が各ページに
// 正しく入っているか、リンクが実ファイルに届くかをここで確かめる。
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import vm from 'node:vm';
import { VERSION, SITE_NAME, PAGES, ENABLED_PACKS, PACK_PAGES } from './site.config.mjs';

const ACTIVE_PACK_PAGES = (PACK_PAGES || []).filter(p => (ENABLED_PACKS || []).includes(p.pack));
const HAS_NEW_TAB = ACTIVE_PACK_PAGES.some(p => p.providesNewTab);
const EXPECTED_TABS = PAGES.length + ACTIVE_PACK_PAGES.length;

const siteDir = fileURLToPath(new URL('.', import.meta.url));

let passed = 0;
let failed = 0;
function check(name, cond, detail) {
  if (cond) { passed++; return; }
  failed++;
  console.error('FAIL:', name);
  if (detail !== undefined) console.error('  ', detail);
}

// タグ文字列から属性値を取る（属性の並び順に依存しない）
function attr(tag, name) {
  const m = tag.match(new RegExp('\\b' + name + '="([^"]*)"'));
  return m ? m[1] : null;
}
function hasClass(tag, cls) {
  const c = attr(tag, 'class');
  return c !== null && c.split(/\s+/).includes(cls);
}

// バージョンは常に4要素 x.y.z.α（CHANGELOG.md 冒頭のルール）
check('VERSIONは4要素', /^\d+\.\d+\.\d+\.\d+$/.test(VERSION), `VERSION=${VERSION}`);

// ===== version.js: 版数の「正」はこの1ファイル =====
const versionJsPath = resolve(siteDir, 'version.js');
check('version.js が存在', existsSync(versionJsPath));
if (existsSync(versionJsPath)) {
  const versionJs = readFileSync(versionJsPath, 'utf8');
  try {
    execFileSync(process.execPath, ['--check', versionJsPath], { stdio: 'pipe' });
    check('version.js 構文チェック', true);
  } catch (e) {
    check('version.js 構文チェック', false, String(e.stderr || e.message));
  }
  // site.config.mjs が version.js の VERSION をそのまま使っている
  const m = versionJs.match(/const VERSION = '([^']+)'/);
  check('version.js の VERSION が config と一致', !!m && m[1] === VERSION,
    m ? `version.js=${m[1]} config=${VERSION}` : 'VERSION の定義が見つからない');
  // スタブの document で動かす: [data-version] に v + VERSION が埋まる
  try {
    const span = { textContent: '' };
    const docStub = {
      readyState: 'complete',
      querySelectorAll: () => [span],
      addEventListener: () => { throw new Error('complete なのに DOMContentLoaded を待った'); },
    };
    vm.runInNewContext(versionJs, { document: docStub, module: {} });
    check('version.js が [data-version] を埋める', span.textContent === 'v' + VERSION,
      `span=${JSON.stringify(span.textContent)} expected=${JSON.stringify('v' + VERSION)}`);
  } catch (e) {
    check('version.js が [data-version] を埋める', false, String(e && e.message || e));
  }
  // loading 中なら DOMContentLoaded を待つ
  try {
    const span = { textContent: '' };
    let listener = null;
    const docStub = {
      readyState: 'loading',
      querySelectorAll: () => [span],
      addEventListener: (type, fn) => { listener = fn; },
    };
    vm.runInNewContext(versionJs, { document: docStub, module: {} });
    check('version.js は loading 中はまだ埋めない', span.textContent === '', `span=${JSON.stringify(span.textContent)}`);
    if (listener) listener();
    check('version.js は DOMContentLoaded で埋める', span.textContent === 'v' + VERSION,
      `span=${JSON.stringify(span.textContent)}`);
  } catch (e) {
    check('version.js は DOMContentLoaded で埋める', false, String(e && e.message || e));
  }
}

// ===== 1〜6: ページごとのチェック =====
for (const page of PAGES) {
  const path = resolve(siteDir, page.file);

  // 1. ファイルが存在する
  check(`存在: ${page.file}`, existsSync(path));
  if (!existsSync(path)) continue;
  const html = readFileSync(path, 'utf8');

  // 2. active なタブがちょうど1つで、自ページを指し、aria-current="page" を持つ
  const anchors = html.match(/<a\b[^>]*>/g) || [];
  const tabs = anchors.filter(t => hasClass(t, 'tab'));
  const actives = tabs.filter(t => hasClass(t, 'active'));
  check(`タブ総数: ${page.file}`, tabs.length === EXPECTED_TABS, `tabs=${tabs.length} expected=${EXPECTED_TABS}`);
  // 拡張パック: 有効なときだけ新規タブボタンとパックの CSS/JS が入る。無効なら痕跡なし
  if (HAS_NEW_TAB) {
    check(`新規タブボタン: ${page.file}`, html.includes('id="pack-new-tab-btn"'));
    check(`パックCSS: ${page.file}`, html.includes('href="packs/terminal/new-tab.css"'));
    check(`パックJS: ${page.file}`, html.includes('src="packs/terminal/new-tab.js"'));
  } else {
    check(`パック痕跡なし: ${page.file}`, !html.includes('pack-new-tab-btn') && !html.includes('packs/terminal/'));
  }
  check(`activeタブは1つ: ${page.file}`, actives.length === 1, `actives=${actives.length}`);
  if (actives.length === 1) {
    check(`activeタブのhref: ${page.file}`, attr(actives[0], 'href') === page.file, `href=${attr(actives[0], 'href')}`);
    check(`activeタブのaria-current: ${page.file}`, attr(actives[0], 'aria-current') === 'page', `aria-current=${attr(actives[0], 'aria-current')}`);
  }
  // active でないタブに aria-current が付いていないことも見る
  const stray = tabs.filter(t => !hasClass(t, 'active') && attr(t, 'aria-current') !== null);
  check(`非activeタブにaria-current無し: ${page.file}`, stray.length === 0, `stray=${stray.length}`);

  // 3. フッターは版数を焼き込まず、[data-version] を version.js が埋める形
  const footer = html.match(/<footer>([\s\S]*?)<\/footer>/);
  check(`フッター: ${page.file}`, !!footer && footer[1].includes('<span data-version></span>'),
    footer ? `footer=${JSON.stringify(footer[1].trim())}` : 'footerタグ無し');
  check(`フッターに版数の焼き込み無し: ${page.file}`, !!footer && !/v\d+\.\d+\.\d+\.\d+/.test(footer[1]),
    footer ? `footer=${JSON.stringify(footer[1].trim())}` : 'footerタグ無し');
  check(`version.js の読み込み: ${page.file}`, html.includes('<script src="version.js"></script>'));

  // 4. <title> が config と一致し、meta description がある
  const title = html.match(/<title>([\s\S]*?)<\/title>/);
  check(`title: ${page.file}`, !!title && title[1].trim() === page.title,
    title ? `title=${JSON.stringify(title[1].trim())} expected=${JSON.stringify(page.title)}` : 'titleタグ無し');
  const metas = html.match(/<meta\b[^>]*>/g) || [];
  const descTag = metas.find(t => attr(t, 'name') === 'description');
  check(`meta description有無: ${page.file}`, !!descTag && !!attr(descTag || '', 'content'),
    descTag ? 'contentが空' : 'meta description無し');
  if (descTag) {
    check(`meta description内容: ${page.file}`, attr(descTag, 'content') === page.desc,
      `content=${JSON.stringify(attr(descTag, 'content'))} expected=${JSON.stringify(page.desc)}`);
  }

  // 5. インライン style 属性が無い
  //    ただし notes.html の MD生成領域（MD-START〜MD-END）は md.js が表の寄せ指定で
  //    style を出し得るので対象外にする（本体の手書き部分だけを見る）
  const handwritten = html.replace(/<!--MD-START-->[\s\S]*?<!--MD-END-->/, '');
  check(`インラインstyle無し: ${page.file}`, !handwritten.includes('style="'));

  // 6. 相対 href / src が実ファイルに解決できる
  const refs = [];
  for (const m of html.matchAll(/\b(?:href|src)="([^"]*)"/g)) refs.push(m[1]);
  for (const ref of refs) {
    if (/^[a-z][a-z0-9+.-]*:/i.test(ref)) continue; // http: https: data: mailto: など
    if (ref.startsWith('#') || ref.startsWith('//')) continue;
    const clean = ref.split('#')[0].split('?')[0];
    if (!clean) continue;
    let decoded = clean;
    try { decoded = decodeURIComponent(clean); } catch { /* そのまま使う */ }
    const target = resolve(siteDir, dirname(page.file), decoded);
    check(`リンク解決: ${page.file} -> ${ref}`, existsSync(target), `target=${target}`);
  }
}

// ===== 7: style.css の必須要素 =====
const css = readFileSync(resolve(siteDir, 'style.css'), 'utf8');
check('css: :root がある', /:root\b[^}]*\{/.test(css));
check('css: CSS変数の定義がある', /--[a-z][a-z0-9-]*\s*:/.test(css));
check('css: CSS変数が使われている', /var\(--[a-z][a-z0-9-]*\)/.test(css));
check('css: :focus-visible がある', css.includes(':focus-visible'));
check('css: prefers-reduced-motion がある', css.includes('prefers-reduced-motion'));

// ===== 8: glass.js の構文チェック＋スタブでの動作確認 =====
const glassPath = resolve(siteDir, 'glass.js');
try {
  execFileSync(process.execPath, ['--check', glassPath], { stdio: 'pipe' });
  check('glass.js: 構文チェック (node --check)', true);
} catch (e) {
  check('glass.js: 構文チェック (node --check)', false, String(e.stderr || e.message));
}

// DOM と localStorage の最小スタブで glass.js を実際に動かす
function makeEl(id) {
  const classes = new Set();
  return {
    id,
    textContent: '',
    style: {},
    children: [],
    className: '',
    _listeners: {},
    classList: {
      toggle(c, force) {
        const on = force === undefined ? !classes.has(c) : !!force;
        if (on) classes.add(c); else classes.delete(c);
        return on;
      },
      contains(c) { return classes.has(c); },
      add(c) { classes.add(c); },
      remove(c) { classes.delete(c); },
    },
    addEventListener(type, fn) { (this._listeners[type] ||= []).push(fn); },
    fire(type, ev = {}) { for (const fn of this._listeners[type] || []) fn(ev); },
    appendChild(child) { this.children.push(child); },
    remove() {},
  };
}
try {
  const ids = ['cup', 'water', 'count', 'total', 'tiermsg', 'cupmsg', 'dropbtn', 'drinkbtn'];
  const els = Object.fromEntries(ids.map(id => [id, makeEl(id)]));
  const store = new Map();
  const sandbox = {
    document: {
      getElementById: id => els[id] || null,
      createElement: () => makeEl(''),
      body: makeEl('body'),
    },
    localStorage: {
      getItem: k => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
    },
    setTimeout: () => 0,
  };
  vm.createContext(sandbox);
  vm.runInContext(readFileSync(glassPath, 'utf8'), sandbox, { filename: 'glass.js' });

  check('glass: 初期表示は0滴', String(els.count.textContent) === '0', `count=${els.count.textContent}`);
  check('glass: 最初は drinkbtn が hidden', els.drinkbtn.classList.contains('hidden') === true);
  check('glass: 最初は dropbtn が見える', els.dropbtn.classList.contains('hidden') === false);

  els.dropbtn.fire('click');
  check('glass: クリックで1滴増える', String(els.count.textContent) === '1', `count=${els.count.textContent}`);

  els.cup.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('glass: Enterキーでも増える', String(els.count.textContent) === '2', `count=${els.count.textContent}`);

  for (let i = 0; i < 28; i++) els.dropbtn.fire('click');
  check('glass: 30滴で満杯', String(els.count.textContent) === '30', `count=${els.count.textContent}`);
  check('glass: 累計も30滴', String(els.total.textContent) === '30', `total=${els.total.textContent}`);
  check('glass: 満杯で「いっぱい！」', els.cupmsg.textContent === 'いっぱい！', `msg=${els.cupmsg.textContent}`);
  check('glass: 満杯で drinkbtn の hidden が外れる', els.drinkbtn.classList.contains('hidden') === false);
  check('glass: 満杯で dropbtn が hidden になる', els.dropbtn.classList.contains('hidden') === true);
  check('glass: localStorage に保存される', store.get('kinako-drops') === '30', `kinako-drops=${store.get('kinako-drops')}`);

  els.drinkbtn.fire('click');
  check('glass: のみほすと0に戻る', String(els.count.textContent) === '0', `count=${els.count.textContent}`);
  check('glass: のみほしても累計は減らない', String(els.total.textContent) === '30', `total=${els.total.textContent}`);
} catch (e) {
  check('glass.js: スタブ動作確認', false, String(e && e.stack || e));
}

// ===== 9: 拡張パック「ターミナル」 =====
const packDir = resolve(siteDir, 'packs/terminal');
try {
  const manifest = JSON.parse(readFileSync(resolve(packDir, 'pack.json'), 'utf8'));
  check('pack: manifest の id', manifest.id === 'terminal');
  check('pack: manifest が新規タブを提供', !!(manifest.provides && manifest.provides.newTabButton));
} catch (e) {
  check('pack: pack.json が読める', false, String(e && e.message || e));
}
for (const js of ['new-tab.js', 'terminal.js', 'viewer.js']) {
  try {
    execFileSync(process.execPath, ['--check', resolve(packDir, js)], { stdio: 'pipe' });
    check(`pack: ${js} 構文チェック`, true);
  } catch (e) {
    check(`pack: ${js} 構文チェック`, false, String(e.stderr || e.message));
  }
}
const termPath = resolve(packDir, 'terminal.html');
check('pack: terminal.html が存在', existsSync(termPath));
if (existsSync(termPath)) {
  const thtml = readFileSync(termPath, 'utf8');
  check('pack: terminal に入力欄がある', thtml.includes('id="term-in"') && thtml.includes('id="term-out"'));
  check('pack: terminal にインラインstyle無し', !thtml.includes('style="'));
  const tfooter = thtml.match(/<footer>([\s\S]*?)<\/footer>/);
  check('pack: terminal のフッターは [data-version] 形', !!tfooter && tfooter[1].includes('<span data-version></span>'),
    tfooter ? `footer=${JSON.stringify(tfooter[1].trim())}` : 'footerタグ無し');
  check('pack: terminal のフッターに版数の焼き込み無し', !!tfooter && !/v\d+\.\d+\.\d+\.\d+/.test(tfooter[1]),
    tfooter ? `footer=${JSON.stringify(tfooter[1].trim())}` : 'footerタグ無し');
  check('pack: terminal は ../../version.js を読む', thtml.includes('<script src="../../version.js"></script>'));
  // viewer.html も同じ形（build-site.mjs の管理外なので、ここで見る）
  const viewerPath = resolve(packDir, 'viewer.html');
  if (existsSync(viewerPath)) {
    const vhtml = readFileSync(viewerPath, 'utf8');
    const vfooter = vhtml.match(/<footer>([\s\S]*?)<\/footer>/);
    check('pack: viewer のフッターは [data-version] 形', !!vfooter && vfooter[1].includes('<span data-version></span>'),
      vfooter ? `footer=${JSON.stringify(vfooter[1].trim())}` : 'footerタグ無し');
    check('pack: viewer のフッターに版数の焼き込み無し', !!vfooter && !/v\d+\.\d+\.\d+\.\d+/.test(vfooter[1]),
      vfooter ? `footer=${JSON.stringify(vfooter[1].trim())}` : 'footerタグ無し');
    check('pack: viewer は ../../version.js を読む', vhtml.includes('<script src="../../version.js"></script>'));
  } else {
    check('pack: viewer.html が存在', false);
  }
  // パック無効時は terminal.html はサイトからリンクされない置物になるので、
  // タブまわりのチェックは有効なときだけ行う（無効時の痕跡なしは本体ページ側で確認済み）
  if (HAS_NEW_TAB) {
    const tanchors = thtml.match(/<a\b[^>]*>/g) || [];
    const ttabs = tanchors.filter(t => hasClass(t, 'tab'));
    check('pack: terminal のタブ総数', ttabs.length === EXPECTED_TABS, `tabs=${ttabs.length} expected=${EXPECTED_TABS}`);
    const tactives = ttabs.filter(t => hasClass(t, 'active'));
    check('pack: terminal の active は自分', tactives.length === 1 && attr(tactives[0], 'href') === 'terminal.html');
    check('pack: terminal にも新規タブボタン', thtml.includes('id="pack-new-tab-btn"'));
  }
}
// terminal.js をスタブで動かす: バナー / help / version / glass / 未知コマンド / open chess の移動
try {
  function termEl(id) {
    const el = {
      id, textContent: '', value: '', children: [], scrollTop: 0, scrollHeight: 0,
      _listeners: {},
      addEventListener(type, fn) { (this._listeners[type] ||= []).push(fn); },
      fire(type, ev = {}) { for (const fn of this._listeners[type] || []) fn(ev); },
      appendChild(c) { this.children.push(c); },
      focus() {},
    };
    return el;
  }
  const tout = termEl('term-out');
  const tin = termEl('term-in');
  const trun = termEl('term-run');
  const tfooterEl = termEl('footer');
  tfooterEl.textContent = `${SITE_NAME} v${VERSION}`;
  const tstore = new Map([['kinako-drops', '7'], ['kinako-drops-total', '42']]);
  // log コマンド用の fetch スタブ。ターミナルの .then 連鎖を同期でなぞるだけの簡易版。
  const cannedLogHtml = '<ul class="log">'
    + '<li><span class="d">2026-11-17</span>サイト開設</li>'
    + '<li><span class="d">2026-11-18</span>グラス追加</li>'
    + '<li><span class="d">2026-11-19</span>チェス追加</li>'
    + '<li><span class="d">2026-11-20</span>コピーボタン</li>'
    + '<li><span class="d">2026-11-21</span>価値の表示</li>'
    + '<li><span class="d">2026-11-22</span>Worker化</li>'
    + '<li><span class="d">2026-11-23</span>通算成績</li></ul>';
  const cannedNotesHtml = '<h1>きなこのノート</h1>'
    + '<h2>2026-11-18 サイトの仕組みを増やした</h2><p>あれこれ</p>'
    + '<h2>メモ</h2><p>バージョンの話</p>'
    + '<h2>変換できる記法</h2><p>表と引用</p>';
  const cannedWorksHtml = '<div class="works-grid">'
    + '<div class="work"><span class="tag">HTML</span><a href="../works/mizuatsume.html">きなこのみずあつめ</a> — しずくを30滴集める、最初のゲーム</div>'
    + '<div class="work"><span class="tag">HTML</span><a href="../works/glass-break.html">きなこのガラスブレイク</a> — ガラス板を割るブロック崩し</div>'
    + '<div class="work"><span class="tag">HTML</span><a href="../works/chess.html">きなこのチェス</a> — proエンジンと対局するチェス</div>'
    + '<div class="work"><span class="tag">HTML</span><a href="../works/drops.html">きなこのしずくあつめ</a> — ターミナル版をブラウザで遊べるようにしたもの</div>'
    + '<div class="work"><span class="tag">Rust</span>きなこのしずくあつめ（ターミナル版） — <code>cd works/drops-term &amp;&amp; rustc -O main.rs</code></div>'
    + '</div>';
  const dummyThen = { then: function () { return dummyThen; } };
  function stubFetch(mode, url) {
    const err = new Error('fetch fail');
    if (mode === 'fail') {
      return { then: function (ok, errFn) {
        if (errFn) { errFn(err); return dummyThen; }
        return { then: function (ok2, err2) { if (err2) err2(err); return dummyThen; } };
      } };
    }
    const body = (url && url.indexOf('notes.html') !== -1) ? cannedNotesHtml
      : (url && url.indexOf('works.html') !== -1) ? cannedWorksHtml
      : (url && url.indexOf('log.html') !== -1) ? cannedLogHtml
      : (url && (url.indexOf('.md') !== -1 || url.indexOf('.js') !== -1 || url.indexOf('.html') !== -1 || url.indexOf('.mjs') !== -1 || url.indexOf('.css') !== -1) && existsSync(resolve(packDir, url)) ? readFileSync(resolve(packDir, url), 'utf8') : cannedLogHtml);
    const resp = { text: function () { return { then: function (ok) { ok(body); return dummyThen; } }; } };
    return { then: function (ok) { return ok ? ok(resp) : resp; } };
  }
  const tsandbox = {
    document: {
      getElementById: id => ({ 'term-out': tout, 'term-in': tin, 'term-run': trun })[id] || null,
      createElement: () => termEl(''),
      querySelector: sel => (sel === 'footer' ? tfooterEl : null),
    },
    localStorage: {
      getItem: k => (tstore.has(k) ? tstore.get(k) : null),
      setItem: (k, v) => tstore.set(k, String(v)),
    },
    location: {},
    setTimeout: () => 0,
    fetch: function (url) { return stubFetch('ok', url); },
  };
  vm.createContext(tsandbox);
  vm.runInContext(readFileSync(resolve(packDir, 'terminal.js'), 'utf8'), tsandbox, { filename: 'terminal.js' });
  const outText = () => tout.children.map(c => c.textContent).join('\n');
  check('terminal: バナーが出る', outText().includes('きなこのターミナル'), outText());
  tin.value = 'help'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help が動く', outText().includes('使えるコマンド'));
  check('terminal: help に chess がある', outText().includes('chess'));
  check('terminal: help に drops がある', outText().includes('drops'));
  tin.value = 'version'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: version が版数を出す', outText().includes('v' + VERSION), outText());
  tin.value = 'glass'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: glass がしずくを出す', outText().includes('7 / 30') && outText().includes('42'), outText());
  tin.value = 'drop'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: drop でしずくが1増える', outText().includes('8 / 30') && outText().includes('43'), outText());
  check('terminal: drop が localStorage に保存される', tstore.get('kinako-drops') === '8' && tstore.get('kinako-drops-total') === '43', `drops=${tstore.get('kinako-drops')} total=${tstore.get('kinako-drops-total')}`);
  tin.value = 'glass'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: drop のあと glass が増えた数を出す', outText().includes('8 / 30') && outText().includes('43'), outText());
  tstore.set('kinako-drops', '30');
  tin.value = 'drop'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: いっぱいのとき drop は増やさない', outText().includes('いっぱい') && tstore.get('kinako-drops') === '30', `drops=${tstore.get('kinako-drops')}`);
  tin.value = 'help theme'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help theme が使い方を出す', outText().includes('theme [deep|shallow|sunset]'), outText());
  tin.value = 'theme'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: theme は今のテーマ（深海）を出す', outText().includes('テーマ: 深海（deep）'), outText());
  tin.value = 'theme shallow'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: theme shallow で浅瀬になる', outText().includes('テーマを浅瀬（shallow）にした') && tstore.get('kinako-theme') === 'shallow', `theme=${tstore.get('kinako-theme')}`);
  tin.value = 'theme 夕凪'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: theme 夕凪（日本語）で夕凪になる', outText().includes('テーマを夕凪（sunset）にした') && tstore.get('kinako-theme') === 'sunset', `theme=${tstore.get('kinako-theme')}`);
  tin.value = 'theme'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: theme は保存済みの夕凪を読み戻す', outText().includes('テーマ: 夕凪（sunset）'), outText());
  tin.value = 'theme rainbow'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: 知らないテーマは使い方を出して変えない', outText().includes('使い方: theme [deep|shallow|sunset]') && tstore.get('kinako-theme') === 'sunset', `theme=${tstore.get('kinako-theme')}`);
  tin.value = 'help'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help に drop がある', outText().includes('drop'));
  tin.value = 'open chess'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: open chess はチェスページへ移動', String(tsandbox.location.href || '').endsWith('works/chess.html'), `href=${tsandbox.location.href}`);
  tin.value = 'open mizuatsume'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: open mizuatsume はみずあつめへ移動', String(tsandbox.location.href || '').endsWith('works/mizuatsume.html'), `href=${tsandbox.location.href}`);
  tin.value = 'open glass-break'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: open glass-break はガラスブレイクへ移動', String(tsandbox.location.href || '').endsWith('works/glass-break.html'), `href=${tsandbox.location.href}`);
  tin.value = 'open drops'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: open drops はしずくあつめへ移動', String(tsandbox.location.href || '').endsWith('works/drops.html'), `href=${tsandbox.location.href}`);
  tin.value = 'hogehoge'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: 未知コマンドの案内', outText().includes('コマンドが見つからない'));
  tin.value = 'help'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help に log がある', outText().includes('log [all]'));
  tin.value = 'log'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: log が最近5件を出す', outText().includes('2026-11-23 通算成績') && outText().includes('ほか 2 件'), outText());
  check('terminal: log は古い分を出さない', !outText().includes('2026-11-17 サイト開設'), outText());
  tin.value = 'log all'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: log all が全部出す', outText().includes('2026-11-17 サイト開設'), outText());
  tsandbox.fetch = function () { return stubFetch('fail'); };
  tin.value = 'log'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: log の fetch 失敗は案内', outText().includes('ログが読めない'), outText());
  tin.value = 'help'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help に notes がある', outText().includes('notes'));
  tsandbox.fetch = function (url) { return stubFetch('ok', url); };
  tin.value = 'notes'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: notes が見出しを出す', outText().includes('2026-11-18 サイトの仕組みを増やした') && outText().includes('メモ') && outText().includes('変換できる記法'), outText());
  tsandbox.fetch = function () { return stubFetch('fail'); };
  tin.value = 'notes'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: notes の fetch 失敗は案内', outText().includes('ノートが読めない'), outText());
  tsandbox.fetch = function (url) { return stubFetch('ok', url); };
  tin.value = 'works'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: works が作品一覧を出す', outText().includes('きなこのみずあつめ') && outText().includes('きなこのガラスブレイク') && outText().includes('きなこのチェス') && outText().includes('しずくあつめ（ターミナル版）') && outText().includes('HTML きなこのしずくあつめ'), outText());
  check('terminal: works はタグと作品名の間に空白を入れる', outText().includes('HTML きなこのみずあつめ') && outText().includes('Rust きなこのしずくあつめ'), outText());
  check('terminal: works が open の案内を出す', outText().includes('open mizuatsume'), outText());
  tsandbox.fetch = function () { return stubFetch('fail'); };
  tin.value = 'works'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: works の fetch 失敗は案内', outText().includes('作品一覧が読めない'), outText());
  tin.value = 'help'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help に history がある', outText().includes('history'));
  tin.value = 'history'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: history が番号付きで出す', outText().includes('  1  help') && outText().includes('  14  open chess'), outText());
  check('terminal: history に自分自身も最後に出る', outText().includes('  29  history'), outText());
  check('terminal: help に !n がある', outText().includes('!<番号>'));
  tin.value = '!3'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: !3 で 3 番目の glass がもう一度出る', outText().includes('30 / 30'), outText());
  tin.value = '!99'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: !99 は範囲外の案内', outText().includes('その番号のコマンドはない'), outText());
  tin.value = '!30'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: !n の中身が !m のとき展開しない', outText().includes('もう一度展開しない'), outText());
  tin.value = '!!'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: !! の直前が !30 なので展開しない', outText().includes('もう一度展開しない'), outText());
  tin.value = 'help'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help に !! がある', outText().includes('!!'));
  tin.value = 'version'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  tin.value = '!!'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: !! で直前の version がもう一度出る', outText().split('きなこのサイト v' + VERSION + ' / ターミナル拡張パック').length - 1 === 3, outText());
  tin.value = 'help'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help に !-n がある', outText().includes('!-<n>'));
  tin.value = 'glass'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  tin.value = '!-3'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: !-3 で 3 つ前の version がもう一度出る', outText().split('きなこのサイト v' + VERSION + ' / ターミナル拡張パック').length - 1 === 4, outText());
  tin.value = '!-99'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: !-99 は範囲外の案内', outText().includes('その番号のコマンドはない'), outText());
  tin.value = '!-1'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: !-1 の直前が !-99 なので展開しない', outText().includes('もう一度展開しない'), outText());
  tin.value = 'help'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help に history -c がある', outText().includes('history [-c]'));
  tin.value = 'history -c'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: history -c で履歴を消した案内が出る', outText().includes('履歴を消した'), outText());
  tin.value = 'history'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: history -c のあとの history は自分自身だけ', outText().includes('  1  history'), outText());
  tin.value = '!1'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: history -c のあと !1 で history がもう一度出る', outText().includes('  3  history'), outText());
  tin.value = 'help'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help に history n がある', outText().includes('history [-c] [n]'));
  tin.value = 'history 2'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: history 2 で直近 2 件だけ出る', outText().includes('  5  history 2') && outText().includes('  4  help') && outText().split('  1  history').length - 1 === 2 && outText().split('  2  !1').length - 1 === 1, outText());
  tin.value = 'history 99'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: history 99 は件数より多くても全部出す', outText().includes('  6  history 99') && outText().split('  1  history').length - 1 === 3, outText());
  tin.value = 'history abc'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: history abc は使い方の案内', outText().includes('使い方: history'), outText());
  tin.value = 'help'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help に !<文字> がある', outText().includes('!<文字>'));
  tin.value = 'version'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  tin.value = '!ver'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: !ver で直近の version がもう一度出る', outText().split('きなこのサイト v' + VERSION + ' / ターミナル拡張パック').length - 1 === 6, outText());
  tin.value = '!zzz'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: !zzz はその文字で始まるコマンドがない案内', outText().includes('その文字で始まるコマンドはない'), outText());
  tin.value = 'glass'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  tin.value = '!g'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: !g で直近の glass がもう一度出る', outText().split('グラス: いま 30 / 30 滴').length - 1 === 4, outText());
  tin.value = 'help'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help に !?<文字>? がある', outText().includes('!?<文字>?'));
  tin.value = 'open chess'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: !?chess? の前に open chess が動く', String(tsandbox.location.href || '').endsWith('works/chess.html'), `href=${tsandbox.location.href}`);
  tin.value = '!?chess?'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: !?chess? で直近の open chess がもう一度出る', outText().split('開く: chess').length - 1 === 3, outText());
  tin.value = '!?qqq?'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: !?qqq? はその文字を含むコマンドがない案内', outText().includes('その文字を含むコマンドはない'), outText());
  tin.value = '!?zz?'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: !?zz? の中身が !zzz なので展開しない', outText().includes('もう一度展開しない'), outText());
  tin.value = '!?lass'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: !?lass（末尾の ? なし）で直近の glass がもう一度出る', outText().split('グラス: いま 30 / 30 滴').length - 1 === 5, outText());
  tin.value = '!?'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: !? だけは使い方の案内', outText().includes('使い方: !?'), outText());
  tin.value = 'help'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help に history -d がある', outText().includes('-d <n>'));
  tin.value = 'history -d 3'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: history -d 3 で 3 番目が消える', outText().includes('消した: 3 history'), outText());
  tin.value = 'history'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: history -d のあとは番号が詰まる', outText().includes('  3  help') && outText().includes('  25  history -d 3') && outText().includes('  26  history'), outText());
  tin.value = 'history -d 99'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: history -d 99 は範囲外の案内', outText().includes('その番号のコマンドはない'), outText());
  tin.value = 'history -d abc'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: history -d abc は使い方の案内', outText().includes('使い方: history'), outText());
  tin.value = 'history -d'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: history -d だけは使い方の案内', outText().includes('使い方: history'), outText());
  tin.value = 'history -d 30'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: history -d で自分自身も消せる', outText().includes('消した: 30 history -d 30'), outText());
  tin.value = 'history'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: 消した自分自身は history に出ない', !outText().includes('  30  history -d 30') && outText().includes('  29  history -d'), outText());
  tin.value = 'help'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help に ^置換 がある', outText().includes('^<古い文字>^<新しい文字>^'));
  tin.value = 'version'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  tin.value = '^version^glass^'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: ^version^glass^ で直前の version が glass になって出る', outText().split('グラス: いま 30 / 30 滴').length - 1 === 6, outText());
  tin.value = '^glass^version'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: ^glass^version（末尾の ^ なし）で直前の glass が version になって出る', outText().split('きなこのサイト v' + VERSION + ' / ターミナル拡張パック').length - 1 === 8, outText());
  tin.value = '^zzz^version^'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: ^zzz^version^ は直前のコマンドにない案内', outText().includes('その文字は直前のコマンドにない'), outText());
  tin.value = '^'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: ^ だけは使い方の案内', outText().includes('使い方: ^'), outText());
  tin.value = '^version'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: ^version（2つ目の ^ なし）は使い方の案内', outText().includes('使い方: ^'), outText());
  tin.value = '!ver'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  tin.value = '^version^!1^'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: ^置換の中身が ! なので展開しない', outText().includes('もう一度展開しない'), outText());
  tin.value = 'history -c'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  tin.value = '^a^b^'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: 履歴が空のとき ^置換 は前に打ったコマンドがない案内', outText().includes('まだ前に打ったコマンドがない'), outText());
  tin.value = 'help'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help に !$ がある', outText().includes('!$'));
  check('terminal: help に !^ がある', outText().includes('!^'));
  tin.value = 'echo version'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  tin.value = '!$'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: !$ で直前の echo version の最後の単語 version がもう一度出る', outText().split('きなこのサイト v' + VERSION + ' / ターミナル拡張パック').length - 1 === 10, outText());
  tin.value = 'echo glass'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  tin.value = '!^'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: !^ で直前の echo glass の最初の引数 glass がもう一度出る', outText().split('グラス: いま 30 / 30 滴').length - 1 === 7, outText());
  tin.value = '!99'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  tin.value = '!$'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: !$ の直前が !99 なので展開しない', outText().includes('!$ の中身がまた !'), outText());
  tin.value = 'history -c'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  tin.value = 'version'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  tin.value = '!^'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: !^ は直前のコマンドに引数がないとき案内', outText().includes('直前のコマンドに引数がない'), outText());
  tin.value = 'history -c'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  tin.value = '!$'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: 履歴が空のとき !$ は前に打ったコマンドがない案内', outText().split('まだ前に打ったコマンドがない').length - 1 === 2, outText());
  tin.value = 'help'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help に !* がある', outText().includes('!*'));
  tin.value = 'echo glass'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  tin.value = '!*'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: !* で直前の echo glass の引数 glass がもう一度出る', outText().split('グラス: いま 30 / 30 滴').length - 1 === 8, outText());
  tin.value = 'echo version glass'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  tin.value = '!*'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: !* で直前の echo version glass の引数 version glass がもう一度出る', outText().split('きなこのサイト v' + VERSION + ' / ターミナル拡張パック').length - 1 === 12, outText());
  tin.value = 'echo !99'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  tin.value = '!*'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: !* の中身が !99 なので展開しない', outText().includes('!* の中身がまた !'), outText());
  tin.value = 'history -c'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  tin.value = 'version'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  tin.value = '!*'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: !* は直前のコマンドに引数がないとき案内', outText().includes('直前のコマンドに引数がない'), outText());
  tin.value = 'history -c'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  tin.value = '!*'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: 履歴が空のとき !* は前に打ったコマンドがない案内', outText().split('まだ前に打ったコマンドがない').length - 1 === 3, outText());
  tin.value = 'help'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help に alias がある', outText().includes('alias'));
  check('terminal: help に unalias がある', outText().includes('unalias'));
  tin.value = 'alias'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: alias だけだとまだない案内', outText().includes('エイリアスはまだない'));
  tin.value = 'alias g'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: alias は名前だけだと使い方の案内', outText().includes('使い方: alias'));
  tin.value = 'alias g glass'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: alias g glass で作れる', outText().includes('エイリアス: g = glass'));
  check('terminal: alias が localStorage に保存される', tstore.get('kinako-aliases') === JSON.stringify({ g: 'glass' }), `aliases=${tstore.get('kinako-aliases')}`);
  tin.value = 'alias'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: alias 一覧に g が出る', outText().includes('  g = glass'));
  tin.value = 'g'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: g で glass が出る', outText().split('グラス: いま 30 / 30 滴').length - 1 === 9, outText());
  tin.value = 'alias e echo'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  tin.value = 'e hello'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: エイリアスの後ろに引数が付く', outText().split('\nhello').length - 1 === 1, outText());
  tin.value = 'alias oc open chess'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  tin.value = 'oc'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: oc で open chess が動く', String(tsandbox.location.href || '').endsWith('works/chess.html'), `href=${tsandbox.location.href}`);
  tin.value = 'alias loop loop'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  tin.value = 'loop'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: 自分を指すエイリアスは1回だけ展開して止まる', outText().includes('コマンドが見つからない: loop'), outText());
  tin.value = 'alias !x glass'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: ! で始まる名前のエイリアスは作れない', outText().includes('その名前ではエイリアスを作れない'));
  tin.value = 'unalias g'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: unalias g で消せる', outText().includes('消した: g'));
  check('terminal: unalias が localStorage から消す', tstore.get('kinako-aliases') === JSON.stringify({ e: 'echo', oc: 'open chess', loop: 'loop' }), `aliases=${tstore.get('kinako-aliases')}`);
  tin.value = 'g'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: 消したエイリアスはもう動かない', outText().includes('コマンドが見つからない: g'), outText());
  tin.value = 'unalias g'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: ないエイリアスの unalias は案内', outText().includes('その名前のエイリアスはない'));
  tin.value = 'unalias'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: unalias だけは使い方の案内', outText().includes('使い方: unalias'));
  tin.value = 'help'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help に which がある', outText().includes('which'));
  tin.value = 'which'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: which だけは使い方の案内', outText().includes('使い方: which'));
  tin.value = 'which glass'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: which glass は組み込みコマンド', outText().includes('glass: 組み込みコマンド'));
  tin.value = 'which echo'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: which echo は組み込みコマンド', outText().includes('echo: 組み込みコマンド'));
  tin.value = 'which oc'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: which oc はエイリアスの中身を出す', outText().includes('oc: エイリアス -> open chess'));
  tin.value = 'which hogehoge'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: which はないコマンドを案内', outText().includes('そのコマンドはない: hogehoge'));
  tin.value = 'which glass hogehoge oc'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: which は複数まとめて調べられる', outText().includes('glass: 組み込みコマンド') && outText().includes('そのコマンドはない: hogehoge') && outText().includes('oc: エイリアス -> open chess'));
  tin.value = 'alias glass echo'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  tin.value = 'which glass'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: which はエイリアスを組み込みより先に見る', outText().includes('glass: エイリアス -> echo'));
  const helpListCount = outText().split('使えるコマンド').length - 1;
  tin.value = 'help glass'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help glass は glass の使い方だけ出す（一覧は出さない）', outText().includes('glass           グラスのしずく状況') && outText().split('使えるコマンド').length - 1 === helpListCount, outText());
  tin.value = 'help open'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help open は open の使い方を出す', outText().includes('open <ページ>'), outText());
  tin.value = 'help ver'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help ver は別名でも version の使い方を出す', outText().includes('version         サイトのバージョン'), outText());
  tin.value = 'help echo'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help echo は echo の使い方を出す', outText().includes('date / echo <文字> / clear / exit'), outText());
  tin.value = 'help !!'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help !! は !! の使い方を出す', outText().includes('!!              直前のコマンドをもう一度打つ'), outText());
  tin.value = 'help glass drop'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help は複数まとめて使い方を出せる', outText().includes('glass           グラスのしずく状況') && outText().includes('drop            グラスにしずくを1滴ためる'), outText());
  tin.value = 'help oc'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help oc はエイリアスの中身と open の使い方を出す', outText().includes('oc: エイリアス -> open chess') && outText().includes('open <ページ>'), outText());
  tin.value = 'help hogehoge'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help はないコマンドを案内', outText().includes('そのコマンドはない: hogehoge'), outText());
  tin.value = 'help'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help だけだと一覧がそのまま出る', outText().includes('使えるコマンド') && outText().includes('help [コマンド]'), outText());
  const newOut = (n) => tout.children.slice(n).map(c => c.textContent).join('\n');
  tin.value = 'help'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help に cal がある', outText().includes('cal [年 月]'));
  let before = tout.children.length;
  tin.value = 'cal 2026 2'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cal 2026 2 は2026年2月のカレンダーを出す', newOut(before).includes('2026年2月') && newOut(before).includes(' 日  月  火  水  木  金  土'), newOut(before));
  check('terminal: cal 2026 2 は28日まで（うるう年でない）', newOut(before).includes(' 28 ') && !newOut(before).includes(' 29 '), newOut(before));
  before = tout.children.length;
  tin.value = 'cal 2024 2'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cal 2024 2 はうるう年で29日まである', newOut(before).includes('2024年2月') && newOut(before).includes(' 29 '), newOut(before));
  const nowD = new Date();
  const todayCell = '[' + (nowD.getDate() < 10 ? ' ' + nowD.getDate() : nowD.getDate()) + ']';
  before = tout.children.length;
  tin.value = 'cal'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cal は今月を出してきょうの日を [ ] で囲む', newOut(before).includes(nowD.getFullYear() + '年' + (nowD.getMonth() + 1) + '月') && newOut(before).includes(todayCell), newOut(before));
  before = tout.children.length;
  tin.value = 'cal 2'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cal 2 は今年の2月を出す', newOut(before).includes(nowD.getFullYear() + '年2月'), newOut(before));
  tin.value = 'cal 13'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cal 13 は使い方の案内', outText().includes('使い方: cal'), outText());
  tin.value = 'cal abc'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cal abc は使い方の案内', outText().includes('使い方: cal'), outText());
  tin.value = 'cal 2026 13'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cal 2026 13 は使い方の案内', outText().includes('使い方: cal'), outText());
  tin.value = 'cal 2026 2 3'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cal 2026 2 3 は使い方の案内', outText().includes('使い方: cal'), outText());
  tin.value = 'help'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help に omikuji がある', outText().includes('omikuji'), outText());
  before = tout.children.length;
  tin.value = 'omikuji'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: omikuji は6段階のどれかを出す', /おみくじ: (大吉|中吉|小吉|吉|末吉|凶) — /.test(newOut(before)), newOut(before));
  tin.value = 'which omikuji'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: which omikuji は組み込みコマンド', outText().includes('omikuji: 組み込みコマンド'), outText());
  tin.value = 'help omikuji'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help omikuji は使い方だけ出す', outText().includes('omikuji         おみくじを1回引く'), outText());
  // seq: 数の並びを1行ずつ出す（最初と増分の既定は1、下向きは増分を書く）
  tin.value = 'help'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help に seq がある', outText().includes('seq [-w] [最初 [増分]] 最後'), outText());
  before = tout.children.length;
  tin.value = 'seq 5'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: seq 5 は1から5まで出す', newOut(before).split('\n').slice(1).join('\n') === '1\n2\n3\n4\n5', newOut(before));
  before = tout.children.length;
  tin.value = 'seq 2 4'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: seq 2 4 は2から4まで出す', newOut(before).split('\n').slice(1).join('\n') === '2\n3\n4', newOut(before));
  before = tout.children.length;
  tin.value = 'seq 0 2 10'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: seq 0 2 10 は2ずつ出す', newOut(before).split('\n').slice(1).join('\n') === '0\n2\n4\n6\n8\n10', newOut(before));
  before = tout.children.length;
  tin.value = 'seq 5 -1 1'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: seq 5 -1 1 は下向きに出す', newOut(before).split('\n').slice(1).join('\n') === '5\n4\n3\n2\n1', newOut(before));
  before = tout.children.length;
  tin.value = 'seq 5 1'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: seq 5 1 は増分が既定の1なので何も出さない', newOut(before).split('\n').length === 1, newOut(before));
  before = tout.children.length;
  tin.value = 'seq 0 0.5 1.5'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: seq は小数も入力の桁で出す', newOut(before).split('\n').slice(1).join('\n') === '0.0\n0.5\n1.0\n1.5', newOut(before));
  before = tout.children.length;
  tin.value = 'seq 5 | tac'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: seq 5 | tac はパイプで逆さまになる', newOut(before).split('\n').slice(1).join('\n') === '5\n4\n3\n2\n1', newOut(before));
  tin.value = 'seq'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: seq は引数なしだと使い方の案内', outText().includes('使い方: seq'), outText());
  tin.value = 'seq abc'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: seq abc は使い方の案内', outText().includes('使い方: seq'), outText());
  before = tout.children.length;
  tin.value = 'seq -w 8 10'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: seq -w 8 10 は桁をそろえる', newOut(before).split('\n').slice(1).join('\n') === '08\n09\n10', newOut(before));
  before = tout.children.length;
  tin.value = 'seq -w -2 2'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: seq -w は負数でも符号のあとに0を入れる', newOut(before).split('\n').slice(1).join('\n') === '-2\n-1\n00\n01\n02', newOut(before));
  before = tout.children.length;
  tin.value = 'seq -w -10 -8'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: seq -w -10 -8 は -10 -09 -08', newOut(before).split('\n').slice(1).join('\n') === '-10\n-09\n-08', newOut(before));
  before = tout.children.length;
  tin.value = 'seq -w 9.5 0.5 11'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: seq -w は小数でも桁をそろえる', newOut(before).split('\n').slice(1).join('\n') === '09.5\n10.0\n10.5\n11.0', newOut(before));
  before = tout.children.length;
  tin.value = 'seq -w -1 0.5 1'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: seq -w は負の小数でも本物と同じ', newOut(before).split('\n').slice(1).join('\n') === '-1.0\n-0.5\n00.0\n00.5\n01.0', newOut(before));
  tin.value = 'seq -x 5'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: seq の知らないオプションは使い方の案内', outText().includes('使い方: seq'), outText());
  tin.value = 'seq 1 0 5'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: seq の増分0は案内', outText().includes('増分は0にできない'), outText());
  tin.value = 'seq 99999'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: seq が多すぎるときは案内して出さない', outText().includes('多すぎるよ'), outText());
  tin.value = 'which seq'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: which seq は組み込みコマンド', outText().includes('seq: 組み込みコマンド'), outText());
  // shuf: 行をシャッフルする（乱数なので並び替えであることと件数を見る）
  tin.value = 'help'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help に shuf がある', outText().includes('shuf [-n <件数>]'), outText());
  before = tout.children.length;
  tin.value = 'seq 10 | shuf'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  const shufOut = newOut(before).split('\n').slice(1);
  check('terminal: seq 10 | shuf は1〜10の並び替え', shufOut.length === 10 && shufOut.map(Number).sort((x, y) => x - y).join(',') === '1,2,3,4,5,6,7,8,9,10', newOut(before));
  before = tout.children.length;
  tin.value = 'seq 5 | shuf -n 2'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  const shufN = newOut(before).split('\n').slice(1);
  check('terminal: shuf -n 2 は2件だけ出す', shufN.length === 2 && new Set(shufN).size === 2 && shufN.every(v => ['1','2','3','4','5'].includes(v)), newOut(before));
  before = tout.children.length;
  tin.value = 'shuf -n 3 -i 1-10'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  const shufI = newOut(before).split('\n').slice(1);
  check('terminal: shuf -i 1-10 -n 3 は範囲内の3件', shufI.length === 3 && new Set(shufI).size === 3 && shufI.every(v => Number(v) >= 1 && Number(v) <= 10), newOut(before));
  before = tout.children.length;
  tin.value = 'shuf -i 1-5'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  const shufAll = newOut(before).split('\n').slice(1);
  check('terminal: shuf -i 1-5 は1〜5の並び替え', shufAll.map(Number).sort((x, y) => x - y).join(',') === '1,2,3,4,5', newOut(before));
  tin.value = 'shuf -i 5-1'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: shuf の逆向き範囲は案内', outText().includes('shuf: 範囲がおかしい'), outText());
  tin.value = 'shuf'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: shuf は入力なしだと使い方の案内', outText().includes('使い方: shuf'), outText());
  // yes: 同じ行を繰り返す（100行で止まる）
  tin.value = 'help'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help に yes がある', outText().includes('yes [文字...]'), outText());
  before = tout.children.length;
  tin.value = 'yes | head -n 3'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: yes | head -n 3 は y を3行', newOut(before).split('\n').slice(1, 4).join(',') === 'y,y,y', newOut(before));
  before = tout.children.length;
  tin.value = 'yes しずく | head -n 2'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: yes しずく | head -n 2 はしずくを2行', newOut(before).split('\n').slice(1, 3).join(',') === 'しずく,しずく', newOut(before));
  before = tout.children.length;
  tin.value = 'yes a b | head -n 1'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: yes の引数は空白でつなぐ', newOut(before).split('\n').slice(1, 2).join(',') === 'a b', newOut(before));
  before = tout.children.length;
  tin.value = 'yes'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  const yesOut = newOut(before).split('\n').slice(1);
  check('terminal: yes 単体は100行で止まる', yesOut.length === 100 && yesOut.every(v => v === 'y'), 'lines=' + yesOut.length);
  // printf: 書式で整えて出す
  tin.value = 'help'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help に printf がある', outText().includes('printf <書式>'), outText());
  before = tout.children.length;
  tin.value = 'printf %05d\\n 42'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: printf %05d は0埋め', newOut(before).split('\n').slice(1).join('\n') === '00042', newOut(before));
  before = tout.children.length;
  tin.value = 'printf [%5s][%-5s]\\n ab ab'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: printf の幅と左寄せ', newOut(before).split('\n').slice(1).join('\n') === '[   ab][ab   ]', newOut(before));
  before = tout.children.length;
  tin.value = 'printf %.2f\\n 3.14159'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: printf %.2f は小数2桁', newOut(before).split('\n').slice(1).join('\n') === '3.14', newOut(before));
  before = tout.children.length;
  tin.value = 'printf %s\\n a b c'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: printf は引数が余れば書式を繰り返す', newOut(before).split('\n').slice(1).join('\n') === 'a\nb\nc', newOut(before));
  before = tout.children.length;
  tin.value = 'printf %d-%d\\n 1'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: printf は引数が足りなければ0で埋める', newOut(before).split('\n').slice(1).join('\n') === '1-0', newOut(before));
  before = tout.children.length;
  tin.value = 'printf a\\tb%%\\n'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: printf のタブと%%', newOut(before).split('\n').slice(1).join('\n') === 'a\tb%', newOut(before));
  before = tout.children.length;
  tin.value = 'printf %x-%X-%o-%c\\n 255 255 8 A'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: printf の%x %X %o %c', newOut(before).split('\n').slice(1).join('\n') === 'ff-FF-10-A', newOut(before));
  before = tout.children.length;
  tin.value = 'printf %+d\\n 42'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: printf %+d は符号を付ける', newOut(before).split('\n').slice(1).join('\n') === '+42', newOut(before));
  tin.value = 'printf %d\\n abc'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: printf の数じゃない引数は案内', outText().includes('printf: 数じゃないよ: abc'), outText());
  tin.value = 'printf'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: printf は引数なしだと使い方の案内', outText().includes('使い方: printf'), outText());
  // basename / dirname: パスの最後／親の部分を出す
  tin.value = 'help'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help に basename と dirname がある', outText().includes('basename [-a]') && outText().includes('dirname <パス>'), outText());
  before = tout.children.length;
  tin.value = 'basename packs/terminal/terminal.js'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: basename は最後の部分', newOut(before).split('\n').slice(1).join('\n') === 'terminal.js', newOut(before));
  before = tout.children.length;
  tin.value = 'basename notes.md .md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: basename は末尾を取り除く', newOut(before).split('\n').slice(1).join('\n') === 'notes', newOut(before));
  before = tout.children.length;
  tin.value = 'basename -a works/chess.html works/drops.html'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: basename -a は複数出す', newOut(before).split('\n').slice(1).join(',') === 'chess.html,drops.html', newOut(before));
  before = tout.children.length;
  tin.value = 'basename -s .html works/chess.html'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: basename -s は末尾指定', newOut(before).split('\n').slice(1).join('\n') === 'chess', newOut(before));
  before = tout.children.length;
  tin.value = 'basename /'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: basename / は /', newOut(before).split('\n').slice(1).join('\n') === '/', newOut(before));
  tin.value = 'basename'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: basename は引数なしだと使い方の案内', outText().includes('使い方: basename'), outText());
  // expand / unexpand: タブと空白の変換
  tin.value = 'help'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help に expand / unexpand がある', outText().includes('expand [-t <幅>]') && outText().includes('unexpand [-a]'), outText());
  before = tout.children.length;
  tin.value = 'printf a\\tb\\n | expand'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: expand はタブを8桁位置まで広げる', newOut(before).split('\n').slice(1).join('\n') === 'a       b', JSON.stringify(newOut(before)));
  before = tout.children.length;
  tin.value = 'printf ab\\tc\\n | expand -t 4'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: expand -t 4 はタブ幅4', newOut(before).split('\n').slice(1).join('\n') === 'ab  c', JSON.stringify(newOut(before)));
  before = tout.children.length;
  tin.value = 'printf a\\tb\\n | expand | unexpand -a'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: unexpand -a は空白をタブに戻す', newOut(before).split('\n').slice(1).join('\n') === 'a\tb', JSON.stringify(newOut(before)));
  before = tout.children.length;
  tin.value = 'printf a%7sb\\n x | unexpand'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: unexpand は既定では行頭だけ', newOut(before).split('\n').slice(1).join('\n') === 'a      xb', JSON.stringify(newOut(before)));
  before = tout.children.length;
  tin.value = 'printf %9sc\\n x | unexpand'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: unexpand は行頭の空白をタブにする', newOut(before).split('\n').slice(1).join('\n') === '\txc', JSON.stringify(newOut(before)));
  before = tout.children.length;
  tin.value = 'dirname packs/terminal/terminal.js'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: dirname は親の部分', newOut(before).split('\n').slice(1).join('\n') === 'packs/terminal', newOut(before));
  before = tout.children.length;
  tin.value = 'dirname notes.md /version.js works/chess.html'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: dirname は複数・親なしは.・根は/', newOut(before).split('\n').slice(1).join(',') === '.,/,works', newOut(before));
  before = tout.children.length;
  tin.value = 'dirname works/'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: dirname は末尾の/を落とす', newOut(before).split('\n').slice(1).join('\n') === '.', newOut(before));
  tin.value = 'dirname'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: dirname は引数なしだと使い方の案内', outText().includes('使い方: dirname'), outText());
  // factor: 素因数分解
  tin.value = 'help'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help に factor がある', outText().includes('factor <数>'), outText());
  before = tout.children.length;
  tin.value = 'factor 360'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: factor 360 は素因数分解', newOut(before).split('\n').slice(1).join('\n') === '360: 2 2 2 3 3 5', newOut(before));
  before = tout.children.length;
  tin.value = 'factor 97 100'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: factor は素数と複数引数', newOut(before).split('\n').slice(1).join('\n') === '97: 97\n100: 2 2 5 5', newOut(before));
  tin.value = 'factor 1'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: factor 1 は案内', outText().includes('factor: 2以上の整数にしてね: 1'), outText());
  tin.value = 'factor 0'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: factor 0 は案内', outText().includes('factor: 2以上の整数にしてね: 0'), outText());
  tin.value = 'factor -5'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: factor の負数は案内', outText().includes('factor: 2以上の整数にしてね: -5'), outText());
  tin.value = 'factor 3.5'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: factor の非整数は案内', outText().includes('factor: 2以上の整数にしてね: 3.5'), outText());
  tin.value = 'factor'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: factor は引数なしだと使い方の案内', outText().includes('使い方: factor'), outText());
  // numfmt: 数を読みやすく整える
  tin.value = 'help'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help に numfmt がある', outText().includes('numfmt [--to=si|iec|iec-i]'), outText());
  before = tout.children.length;
  tin.value = 'numfmt --to=si 1000000'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: numfmt --to=si 1000000 は 1.0M', newOut(before).split('\n').slice(1).join('\n') === '1.0M', newOut(before));
  before = tout.children.length;
  tin.value = 'numfmt --to=si 999 1000 1234567'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: numfmt --to=si の複数引数', newOut(before).split('\n').slice(1).join('\n') === '999\n1.0K\n1.3M', newOut(before));
  before = tout.children.length;
  tin.value = 'numfmt --to=iec 1048576 1536'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: numfmt --to=iec は1024ごと', newOut(before).split('\n').slice(1).join('\n') === '1.0M\n1.5K', newOut(before));
  before = tout.children.length;
  tin.value = 'numfmt --to=iec-i 1048576'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: numfmt --to=iec-i は Ki/Mi 形式', newOut(before).split('\n').slice(1).join('\n') === '1.0Mi', newOut(before));
  before = tout.children.length;
  tin.value = 'printf 1000\\n2000000\\n | numfmt --to=si'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: numfmt はパイプ入力の各行を変換', newOut(before).split('\n').slice(1).join('\n') === '1.0K\n2.0M', newOut(before));
  before = tout.children.length;
  tin.value = 'numfmt --to=si abc'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: numfmt の数じゃない入力は案内', newOut(before).includes('numfmt: 数じゃないよ: abc'), newOut(before));
  tin.value = 'numfmt --to=si'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: numfmt は入力なしだと使い方の案内', outText().includes('使い方: numfmt'), outText());
  // base64: 文字を base64 に変換する
  tin.value = 'help'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help に base64 がある', outText().includes('base64 [-d]'), outText());
  before = tout.children.length;
  tin.value = 'base64 hello'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: base64 hello は aGVsbG8=', newOut(before).split('\n').slice(1).join('\n') === 'aGVsbG8=', newOut(before));
  before = tout.children.length;
  tin.value = 'base64 しずく'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: base64 は日本語も UTF-8 で変換', newOut(before).split('\n').slice(1).join('\n') === '44GX44Ga44GP', newOut(before));
  before = tout.children.length;
  tin.value = 'base64 -d aGVsbG8='; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: base64 -d で戻る', newOut(before).split('\n').slice(1).join('\n') === 'hello', newOut(before));
  before = tout.children.length;
  tin.value = 'printf hello\\n | base64'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: base64 はパイプ入力を変換', newOut(before).split('\n').slice(1).join('\n') === 'aGVsbG8=', newOut(before));
  before = tout.children.length;
  tin.value = 'printf hello\\n | base64 | base64 -d'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: base64 の往復', newOut(before).split('\n').slice(1).join('\n') === 'hello', newOut(before));
  tin.value = 'base64 -d !!!'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: base64 -d の戻せない入力は案内', outText().includes('base64: 戻せない入力だよ'), outText());
  tin.value = 'base64'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: base64 は入力なしだと使い方の案内', outText().includes('使い方: base64'), outText());
  // od: バイト列を出す
  tin.value = 'help'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help に od がある', outText().includes('od [-c] [-An -tx1]'), outText());
  before = tout.children.length;
  tin.value = 'printf abc\\n | od -c'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: od -c は文字表示', newOut(before).split('\n').slice(1).join('\n') === '0000000   a   b   c\n0000003', JSON.stringify(newOut(before)));
  before = tout.children.length;
  tin.value = 'printf abc\\n | od -An -tx1'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: od -An -tx1 は16進', newOut(before).split('\n').slice(1).join('\n') === ' 61 62 63', JSON.stringify(newOut(before)));
  before = tout.children.length;
  tin.value = 'printf あ\\n | od -An -tx1'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: od はUTF-8のバイト列', newOut(before).split('\n').slice(1).join('\n') === ' e3 81 82', JSON.stringify(newOut(before)));
  before = tout.children.length;
  tin.value = 'printf a\\tb\\n | od -c'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: od -c のタブはエスケープ', newOut(before).split('\n').slice(1).join('\n') === '0000000   a  \\t   b\n0000003', JSON.stringify(newOut(before)));
  tin.value = 'od -z'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: od の知らないオプションは使い方の案内', outText().includes('使い方: od'), outText());
  tin.value = 'od'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: od は入力なしだと使い方の案内', outText().includes('使い方: od'), outText());
  // リダイレクト > と仮想ファイル
  tin.value = 'help >'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help > にリダイレクトの説明がある', outText().includes('リダイレクト：出力を仮想ファイルに書く'), outText());
  before = tout.children.length;
  tin.value = 'echo hello > memo.txt'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: > で書くと画面には出ない', newOut(before).split('\n').length === 1, JSON.stringify(newOut(before)));
  before = tout.children.length;
  tin.value = 'cat memo.txt'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cat で仮想ファイルが読める', newOut(before).split('\n').slice(1).join('\n') === 'hello\n', JSON.stringify(newOut(before)));
  tin.value = 'echo bye > memo.txt'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  before = tout.children.length;
  tin.value = 'cat memo.txt'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: > は上書きする', newOut(before).split('\n').slice(1).join('\n') === 'bye\n', JSON.stringify(newOut(before)));
  tin.value = 'seq 3 | tac > nums.txt'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  before = tout.children.length;
  tin.value = 'cat nums.txt'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: パイプの出力も > で書ける', newOut(before).split('\n').slice(1).join('\n') === '3\n2\n1\n', JSON.stringify(newOut(before)));
  check('terminal: 仮想ファイルは localStorage に保存される', (tstore.get('kinako-vfiles') || '').includes('nums.txt'), tstore.get('kinako-vfiles'));
  tin.value = 'help >>'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help >> に追記の説明がある', outText().includes('>> は末尾に追記'), outText());
  before = tout.children.length;
  tin.value = 'echo x >> memo.txt'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: >> で書いても画面には出ない', newOut(before).split('\n').length === 1, JSON.stringify(newOut(before)));
  before = tout.children.length;
  tin.value = 'cat memo.txt'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: >> は末尾に追記する', newOut(before).split('\n').slice(1).join('\n') === 'bye\nx\n', JSON.stringify(newOut(before)));
  tin.value = 'echo first >> new.txt'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  before = tout.children.length;
  tin.value = 'cat new.txt'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: 無いファイルへの >> は新規作成', newOut(before).split('\n').slice(1).join('\n') === 'first\n', JSON.stringify(newOut(before)));
  tin.value = 'seq 2 | tac >> nums.txt'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  before = tout.children.length;
  tin.value = 'cat nums.txt'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: パイプの出力も >> で追記できる', newOut(before).split('\n').slice(1).join('\n') === '3\n2\n1\n2\n1\n', JSON.stringify(newOut(before)));
  tin.value = 'echo x >>> memo.txt'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: >>> は使えない案内', outText().includes('>>> は使えない'), outText());
  tin.value = 'echo x >> ../evil.txt'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: >> でも使えないファイル名は案内', outText().includes('そのファイル名は使えない'), outText());
  tin.value = 'echo x > ../evil.txt'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: 使えないファイル名は案内', outText().includes('そのファイル名は使えない'), outText());
  // ls に仮想ファイルが出る
  before = tout.children.length;
  tin.value = 'ls'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: ls に仮想ファイルが（仮想）付きで出る', newOut(before).includes('  memo.txt（仮想）') && newOut(before).includes('  nums.txt（仮想）'), JSON.stringify(newOut(before)));
  before = tout.children.length;
  tin.value = 'ls works'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: ls works には仮想ファイルが出ない', !newOut(before).includes('（仮想）'), JSON.stringify(newOut(before)));
  // rm で仮想ファイルを消す
  tin.value = 'help rm'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help rm に説明がある', outText().includes('rm <ファイル>...  仮想ファイルを消す'), outText());
  tin.value = 'rm memo.txt'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  before = tout.children.length;
  tin.value = 'ls'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: rm した仮想ファイルは ls に出ない', !newOut(before).includes('memo.txt（仮想）') && newOut(before).includes('nums.txt（仮想）'), JSON.stringify(newOut(before)));
  tin.value = 'cat memo.txt'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: rm した仮想ファイルは cat できない', outText().includes('そのファイルはない: memo.txt'), outText());
  tin.value = 'rm memo.txt'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: 無いファイルの rm は案内', outText().includes('そのファイルはない: memo.txt'), outText());
  tin.value = 'rm notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: 実ファイルの rm は消せない案内', outText().includes('サイトの実ファイルは消せない: notes.md'), outText());
  tin.value = 'rm'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: rm は引数なしだと使い方の案内', outText().includes('使い方: rm'), outText());
  // Tab補完に仮想ファイルが混ざる（nums.txt が残っている）
  tin.value = 'cat num'; tin.selectionStart = tin.value.length; tin.fire('keydown', { key: 'Tab', preventDefault() {} });
  check('terminal: cat の引数で仮想ファイルが補完される', tin.value === 'cat nums.txt ', JSON.stringify(tin.value));
  tin.value = 'rm num'; tin.selectionStart = tin.value.length; tin.fire('keydown', { key: 'Tab', preventDefault() {} });
  check('terminal: rm の引数で仮想ファイルが補完される', tin.value === 'rm nums.txt ', JSON.stringify(tin.value));
  tin.value = 'cd num'; tin.selectionStart = tin.value.length; tin.fire('keydown', { key: 'Tab', preventDefault() {} });
  check('terminal: cd では仮想ファイルが補完されない', tin.value === 'cd num', JSON.stringify(tin.value));
  tin.selectionStart = undefined; // スタブのカーソル位置を戻す
  // 入力リダイレクト <（nums.txt は 3,2,1,2,1）
  tin.value = 'help <'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help < に入力リダイレクトの説明がある', outText().includes('入力リダイレクト：仮想ファイルの中身を入力に流す'), outText());
  before = tout.children.length;
  tin.value = 'sort < nums.txt'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: sort < nums.txt で並び替わる', newOut(before).split('\n').slice(1).join('\n') === '1\n1\n2\n2\n3', JSON.stringify(newOut(before)));
  tin.value = 'sort < nums.txt > sorted.txt'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  before = tout.children.length;
  tin.value = 'cat sorted.txt'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: sort < a.txt > b.txt が組み合わせられる', newOut(before).split('\n').slice(1).join('\n') === '1\n1\n2\n2\n3\n', JSON.stringify(newOut(before)));
  before = tout.children.length;
  tin.value = 'seq 9 | sort < nums.txt'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: パイプと < では < が優先される', newOut(before).split('\n').slice(1).join('\n') === '1\n1\n2\n2\n3', JSON.stringify(newOut(before)));
  tin.value = 'sort < nai.txt'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: 無い仮想ファイルの < は案内', outText().includes('その仮想ファイルはない: nai.txt'), outText());
  // cksum: チェックサムとバイト数（値は本物の cksum と同じ）
  tin.value = 'help'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help に cksum がある', outText().includes('cksum [<ファイル>]'), outText());
  before = tout.children.length;
  tin.value = 'printf hello\\n | cksum'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cksum は本物と同じ値', newOut(before).split('\n').slice(1).join('\n') === '3287646509 5', JSON.stringify(newOut(before)));
  before = tout.children.length;
  tin.value = 'printf あ\\n | cksum'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cksum はUTF-8のバイト列', newOut(before).split('\n').slice(1).join('\n') === '3223791969 3', JSON.stringify(newOut(before)));
  before = tout.children.length;
  tin.value = 'printf abc\\n | cksum'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cksum abc', newOut(before).split('\n').slice(1).join('\n') === '1219131554 3', JSON.stringify(newOut(before)));
  tin.value = 'cksum -z'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cksum の知らないオプションは使い方の案内', outText().includes('使い方: cksum'), outText());
  tin.value = 'cksum'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cksum は入力なしだと使い方の案内', outText().includes('使い方: cksum'), outText());
  // md5sum: MD5ハッシュ（値は本物の md5sum と同じ）
  tin.value = 'help'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help に md5sum がある', outText().includes('md5sum [<ファイル>]'), outText());
  before = tout.children.length;
  tin.value = 'printf hello\\n | md5sum'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: md5sum は本物と同じ値', newOut(before).split('\n').slice(1).join('\n') === '5d41402abc4b2a76b9719d911017c592  -', JSON.stringify(newOut(before)));
  before = tout.children.length;
  tin.value = 'printf abc\\n | md5sum'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: md5sum abc', newOut(before).split('\n').slice(1).join('\n') === '900150983cd24fb0d6963f7d28e17f72  -', JSON.stringify(newOut(before)));
  before = tout.children.length;
  tin.value = 'printf あ\\n | md5sum'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: md5sum はUTF-8のバイト列', newOut(before).split('\n').slice(1).join('\n') === '8c0c3027e3cfc3d644caab3847a505b0  -', JSON.stringify(newOut(before)));
  before = tout.children.length;
  tin.value = 'seq 100 | md5sum'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  // パイプは行を \n でつなぐので末尾の改行は付かない。その文字列の本物の md5sum と同じ値
  check('terminal: md5sum は64バイト超でも本物と同じ値', newOut(before).split('\n').slice(1).join('\n') === 'b536474ba1724829fcd561697014f6a1  -', JSON.stringify(newOut(before)));
  tin.value = 'md5sum -z'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: md5sum の知らないオプションは使い方の案内', outText().includes('使い方: md5sum'), outText());
  tin.value = 'md5sum'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: md5sum は入力なしだと使い方の案内', outText().includes('使い方: md5sum'), outText());
  // sha256sum: SHA-256ハッシュ（値は本物の sha256sum と同じ）
  tin.value = 'help'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help に sha256sum がある', outText().includes('sha256sum [<ファイル>]'), outText());
  before = tout.children.length;
  tin.value = 'printf hello\\n | sha256sum'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: sha256sum は本物と同じ値', newOut(before).split('\n').slice(1).join('\n') === '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824  -', JSON.stringify(newOut(before)));
  before = tout.children.length;
  tin.value = 'printf abc\\n | sha256sum'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: sha256sum abc', newOut(before).split('\n').slice(1).join('\n') === 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad  -', JSON.stringify(newOut(before)));
  before = tout.children.length;
  tin.value = 'printf あ\\n | sha256sum'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: sha256sum はUTF-8のバイト列', newOut(before).split('\n').slice(1).join('\n') === 'dc5a4d3d82f7e15792959dc661538ae0e541ce66494516f5c9cfd9cd3308494d  -', JSON.stringify(newOut(before)));
  before = tout.children.length;
  tin.value = 'seq 100 | sha256sum'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: sha256sum は64バイト超でも本物と同じ値', newOut(before).split('\n').slice(1).join('\n') === '4187fe63fa78d8b4333e6ffc9122e0273ddf90251ced32e1e5b398639c193c87  -', JSON.stringify(newOut(before)));
  tin.value = 'sha256sum -z'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: sha256sum の知らないオプションは使い方の案内', outText().includes('使い方: sha256sum'), outText());
  tin.value = 'sha256sum'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: sha256sum は入力なしだと使い方の案内', outText().includes('使い方: sha256sum'), outText());
  tin.value = 'help seq'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help seq は使い方だけ出す', outText().includes('seq [-w] [最初 [増分]] 最後'), outText());
  tin.value = 'which cal'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: which cal は組み込みコマンド', outText().includes('cal: 組み込みコマンド'), outText());
  tin.value = 'help cal'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help cal は cal の使い方だけ出す', outText().includes('cal [年 月]'), outText());
  tin.value = 'help'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help に ls がある', outText().includes('ls [場所]'), outText());
  before = tout.children.length;
  tin.value = 'ls'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: ls はサイトのトップを出す', newOut(before).includes('  index.html') && newOut(before).includes('  works/'), newOut(before));
  before = tout.children.length;
  tin.value = 'ls works'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: ls works は作品を出す', newOut(before).includes('  chess.html') && newOut(before).includes('  drops.html') && newOut(before).includes('  drops-term/'), newOut(before));
  before = tout.children.length;
  tin.value = 'ls packs/terminal'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: ls packs/terminal はターミナルの中身を出す', newOut(before).includes('  terminal.html') && newOut(before).includes('  terminal.js'), newOut(before));
  before = tout.children.length;
  tin.value = 'ls works/'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: ls works/（末尾の / 付き）も作品を出す', newOut(before).includes('  chess.html'), newOut(before));
  before = tout.children.length;
  tin.value = 'ls .'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: ls . はトップを出す', newOut(before).includes('  index.html'), newOut(before));
  tin.value = 'ls hogehoge'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: ls hogehoge はない場所の案内', outText().includes('その場所はない: hogehoge'), outText());
  tin.value = 'ls works drops'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: ls は引数が2つだと使い方の案内', outText().includes('使い方: ls'), outText());
  tin.value = 'which ls'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: which ls は組み込みコマンド', outText().includes('ls: 組み込みコマンド'), outText());
  tin.value = 'help ls'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help ls は ls の使い方だけ出す', outText().includes('ls [場所]'), outText());
  // ls の一覧が実際の中身と合っているか、実ファイルと突き合わせる
  for (const [shown, dirParts] of [['', []], ['works', ['..', 'works']], ['works/drops-term', ['..', 'works', 'drops-term']], ['packs', ['packs']], ['packs/terminal', ['packs', 'terminal']]]) {
    const realDir = resolve(siteDir, ...dirParts);
    const real = readdirSync(realDir, { withFileTypes: true }).map(e => e.name + (e.isDirectory() ? '/' : ''));
    before = tout.children.length;
    tin.value = 'ls' + (shown ? ' ' + shown : ''); tin.fire('keydown', { key: 'Enter', preventDefault() {} });
    const got = newOut(before);
    const missing = real.filter(name => !got.includes('  ' + name + '\n') && !got.endsWith('  ' + name));
    check(`terminal: ls ${shown || '(トップ)'} は実ファイルと一致`, missing.length === 0, missing.length ? `missing=${missing.join(',')}` : got);
  }
  // cd / pwd: 場所の移動（ls の相方）
  tin.value = 'help'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help に cd と pwd がある', outText().includes('cd <場所>') && outText().includes('pwd'), outText());
  before = tout.children.length;
  tin.value = 'pwd'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: pwd は最初 / を出す', newOut(before).includes('kinako@glass:~$ pwd') && newOut(before).includes('\n/'), newOut(before));
  tin.value = 'cd works'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  before = tout.children.length;
  tin.value = 'pwd'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cd works のあと pwd は /works', newOut(before).includes('/works'), newOut(before));
  before = tout.children.length;
  tin.value = 'ls'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cd したあと ls（引数なし）は移動先を出す', newOut(before).includes('  chess.html') && !newOut(before).includes('  index.html'), newOut(before));
  tin.value = 'cd drops-term'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  before = tout.children.length;
  tin.value = 'pwd'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cd drops-term は相対で /works/drops-term へ', newOut(before).includes('/works/drops-term'), newOut(before));
  tin.value = 'cd ..'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  before = tout.children.length;
  tin.value = 'pwd'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cd .. で1つ上に戻る', newOut(before).includes('/works') && !newOut(before).includes('/works/drops-term'), newOut(before));
  tin.value = 'cd /packs/terminal'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  before = tout.children.length;
  tin.value = 'pwd'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cd /packs/terminal は絶対パスで移動する', newOut(before).includes('/packs/terminal'), newOut(before));
  before = tout.children.length;
  tin.value = 'ls /works'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: ls /works は絶対パスで作品を出す', newOut(before).includes('  chess.html'), newOut(before));
  tin.value = 'cd'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  before = tout.children.length;
  tin.value = 'pwd'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cd だけだとトップに戻る', newOut(before).includes('\n/'), newOut(before));
  tin.value = 'cd hogehoge'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cd hogehoge はない場所の案内', outText().includes('その場所はない: hogehoge'), outText());
  before = tout.children.length;
  tin.value = 'pwd'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cd に失敗しても場所は変わらない', newOut(before).includes('\n/'), newOut(before));
  tin.value = 'cd ..'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  before = tout.children.length;
  tin.value = 'pwd'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: トップで cd .. してもトップのまま', newOut(before).includes('\n/'), newOut(before));
  tin.value = 'cd works drops'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cd は引数が2つだと使い方の案内', outText().includes('使い方: cd'), outText());
  tin.value = 'which cd'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: which cd は組み込みコマンド', outText().includes('cd: 組み込みコマンド'), outText());
  tin.value = 'which pwd'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: which pwd は組み込みコマンド', outText().includes('pwd: 組み込みコマンド'), outText());
  tin.value = 'help cd'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help cd は cd の使い方だけ出す', outText().includes('cd <場所>'), outText());
  tin.value = 'help pwd'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help pwd は pwd の使い方だけ出す', outText().includes('pwd           いまいる場所'), outText());
  // cat: ファイルの中身を出す（ls の相方）
  // works の fetch 失敗テストで fail モードのままなので、ここで ok に戻す。
  tsandbox.fetch = function (url) { return stubFetch('ok', url); };
  tin.value = 'help'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help に cat がある', outText().includes('cat <ファイル>'), outText());
  before = tout.children.length;
  tin.value = 'cat version.js'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cat version.js は版数を出す', newOut(before).includes("VERSION = '" + VERSION + "'"), newOut(before));
  before = tout.children.length;
  tin.value = 'cat notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cat notes.md はノートの中身を出す', newOut(before).includes('## 2026-12-09 3週間ぶりのノート'), newOut(before));
  tin.value = 'cd works'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  before = tout.children.length;
  tin.value = 'cat chess.html'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cd したあと cat chess.html は移動先のファイルを出す', newOut(before).includes('きなこのチェス'), newOut(before));
  before = tout.children.length;
  tin.value = 'cat ../version.js'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cat ../version.js は .. で1つ上のファイルを出す', newOut(before).includes("VERSION = '" + VERSION + "'"), newOut(before));
  tin.value = 'cd'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  tin.value = 'cat hogehoge'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cat hogehoge はないファイルの案内', outText().includes('そのファイルはない: hogehoge'), outText());
  tin.value = 'cat works'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cat works はディレクトリなので案内', outText().includes('そのファイルはない: works'), outText());
  tin.value = 'cat'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cat は引数なしだと使い方の案内', outText().includes('使い方: cat'), outText());
  tin.value = 'cat a b'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cat は引数が2つだと使い方の案内', outText().includes('使い方: cat'), outText());
  tsandbox.fetch = function () { return stubFetch('fail'); };
  tin.value = 'cat version.js'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cat の fetch 失敗は案内', outText().includes('そのファイルは読めない: version.js'), outText());
  tsandbox.fetch = function (url) { return stubFetch('ok', url); };
  tin.value = 'which cat'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: which cat は組み込みコマンド', outText().includes('cat: 組み込みコマンド'), outText());
  tin.value = 'help cat'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help cat は cat の使い方だけ出す', outText().includes('cat <ファイル>'), outText());
  // grep: ファイルの中からその文字を含む行を出す（cat の相方）
  tin.value = 'help'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help に grep がある', outText().includes('grep <文字>'), outText());
  before = tout.children.length;
  tin.value = 'grep しずく notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: grep しずく notes.md は行番号付きで出す', newOut(before).includes('  39: ') && newOut(before).includes('しずくあつめWeb版'), newOut(before));
  check('terminal: grep は件数も出す', newOut(before).includes('— 4 件'), newOut(before));
  before = tout.children.length;
  tin.value = 'grep VERSION version.js'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: grep VERSION version.js は版数の行を出す', newOut(before).includes("VERSION = '" + VERSION + "'"), newOut(before));
  tin.value = 'cd works'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  before = tout.children.length;
  tin.value = 'grep チェス chess.html'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cd したあと grep チェス chess.html は移動先のファイルから探す', newOut(before).includes('きなこのチェス'), newOut(before));
  tin.value = 'cd'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  tin.value = 'grep ほげほげ notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: grep は見つからない文字だと案内', outText().includes('その文字は見つからなかった: ほげほげ'), outText());
  tin.value = 'grep しずく hogehoge'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: grep hogehoge はないファイルの案内', outText().includes('そのファイルはない: hogehoge'), outText());
  tin.value = 'grep しずく'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: grep は引数が1つだと使い方の案内', outText().includes('使い方: grep'), outText());
  tin.value = 'grep'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: grep は引数なしだと使い方の案内', outText().includes('使い方: grep'), outText());
  tin.value = 'grep a b c'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: grep は引数が3つだと使い方の案内', outText().includes('使い方: grep'), outText());
  tsandbox.fetch = function () { return stubFetch('fail'); };
  tin.value = 'grep しずく notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: grep の fetch 失敗は案内', outText().includes('そのファイルは読めない: notes.md'), outText());
  tsandbox.fetch = function (url) { return stubFetch('ok', url); };
  tin.value = 'which grep'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: which grep は組み込みコマンド', outText().includes('grep: 組み込みコマンド'), outText());
  tin.value = 'help grep'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help grep は grep の使い方だけ出す', outText().includes('grep <文字>'), outText());
  // head: ファイルの最初の数行を出す（cat・grep の相方）
  tin.value = 'help'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help に head がある', outText().includes('head [-n'), outText());
  before = tout.children.length;
  tin.value = 'head notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: head notes.md は最初の10行を出す', newOut(before).includes('# きなこのノート') && newOut(before).includes('## 2026-12-24 ターミナルがつながるようになった'), newOut(before));
  check('terminal: head notes.md は11行目を出さない', !newOut(before).includes('パイプで使えないもの'), newOut(before));
  check('terminal: head は残りの行数も出す', newOut(before).includes('…ほか 110 行'), newOut(before));
  before = tout.children.length;
  tin.value = 'head -n 3 notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: head -n 3 notes.md は最初の3行だけ出す', newOut(before).includes('# きなこのノート') && !newOut(before).includes('3週間ぶりのノート'), newOut(before));
  check('terminal: head -n 3 は残りの行数も出す', newOut(before).includes('…ほか 117 行'), newOut(before));
  before = tout.children.length;
  tin.value = 'head -5 version.js'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: head -5 version.js は最初の5行だけ出す', newOut(before).includes('版数の「正」はここ') && !newOut(before).includes("VERSION = '" + VERSION + "'"), newOut(before));
  before = tout.children.length;
  tin.value = 'head version.js'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: head version.js は版数の行まで出す', newOut(before).includes("VERSION = '" + VERSION + "'"), newOut(before));
  check('terminal: head version.js は残りの行数も出す', newOut(before).includes('…ほか 9 行'), newOut(before));
  tin.value = 'cd works'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  before = tout.children.length;
  tin.value = 'head chess.html'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cd したあと head chess.html は移動先のファイルを出す', newOut(before).includes('きなこのチェス'), newOut(before));
  tin.value = 'cd'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  tin.value = 'head hogehoge'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: head hogehoge はないファイルの案内', outText().includes('そのファイルはない: hogehoge'), outText());
  tin.value = 'head'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: head は引数なしだと使い方の案内', outText().includes('使い方: head'), outText());
  tin.value = 'head a b'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: head は引数が2つだと使い方の案内', outText().includes('使い方: head'), outText());
  tin.value = 'head -n x notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: head -n に数字以外だと使い方の案内', outText().includes('使い方: head'), outText());
  tin.value = 'head -n 0 notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: head -n 0 だと使い方の案内', outText().includes('使い方: head'), outText());
  tsandbox.fetch = function () { return stubFetch('fail'); };
  tin.value = 'head version.js'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: head の fetch 失敗は案内', outText().includes('そのファイルは読めない: version.js'), outText());
  tsandbox.fetch = function (url) { return stubFetch('ok', url); };
  tin.value = 'which head'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: which head は組み込みコマンド', outText().includes('head: 組み込みコマンド'), outText());
  tin.value = 'help head'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help head は head の使い方だけ出す', outText().includes('head [-n'), outText());
  // tail: ファイルの最後の数行を出す（head の相方）
  tin.value = 'help'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help に tail がある', outText().includes('tail [-n'), outText());
  before = tout.children.length;
  tin.value = 'tail notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: tail notes.md は最後の10行を出す', newOut(before).includes('もっと凝った記法') && newOut(before).includes('- [x] 表に対応する'), newOut(before));
  check('terminal: tail notes.md は最初の行を出さない', !newOut(before).includes('# きなこのノート'), newOut(before));
  check('terminal: tail はまえの行数も出す', newOut(before).includes('…まえに 110 行'), newOut(before));
  before = tout.children.length;
  tin.value = 'tail -n 3 notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: tail -n 3 notes.md は最後の3行だけ出す', newOut(before).includes('もっと凝った記法') && !newOut(before).includes('表に対応する'), newOut(before));
  check('terminal: tail -n 3 はまえの行数も出す', newOut(before).includes('…まえに 117 行'), newOut(before));
  before = tout.children.length;
  tin.value = 'tail -5 version.js'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: tail -5 version.js は最後の5行だけ出す', newOut(before).includes('DOMContentLoaded') && !newOut(before).includes("VERSION = '" + VERSION + "'"), newOut(before));
  check('terminal: tail -5 はまえの行数も出す', newOut(before).includes('…まえに 14 行'), newOut(before));
  before = tout.children.length;
  tin.value = 'tail version.js'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: tail version.js は最後の行まで出す', newOut(before).includes('else fill();') && !newOut(before).includes('版数の「正」はここ'), newOut(before));
  check('terminal: tail version.js はまえの行数も出す', newOut(before).includes('…まえに 9 行'), newOut(before));
  tin.value = 'cd works'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  before = tout.children.length;
  tin.value = 'tail chess.html'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cd したあと tail chess.html は移動先のファイルを出す', newOut(before).includes('振り返り：◀ ▶'), newOut(before));
  tin.value = 'cd'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  tin.value = 'tail hogehoge'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: tail hogehoge はないファイルの案内', outText().includes('そのファイルはない: hogehoge'), outText());
  tin.value = 'tail'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: tail は引数なしだと使い方の案内', outText().includes('使い方: tail'), outText());
  tin.value = 'tail a b'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: tail は引数が2つだと使い方の案内', outText().includes('使い方: tail'), outText());
  tin.value = 'tail -n x notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: tail -n に数字以外だと使い方の案内', outText().includes('使い方: tail'), outText());
  tin.value = 'tail -n 0 notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: tail -n 0 だと使い方の案内', outText().includes('使い方: tail'), outText());
  tsandbox.fetch = function () { return stubFetch('fail'); };
  tin.value = 'tail version.js'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: tail の fetch 失敗は案内', outText().includes('そのファイルは読めない: version.js'), outText());
  tsandbox.fetch = function (url) { return stubFetch('ok', url); };
  tin.value = 'which tail'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: which tail は組み込みコマンド', outText().includes('tail: 組み込みコマンド'), outText());
  tin.value = 'help tail'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help tail は tail の使い方だけ出す', outText().includes('tail [-n'), outText());
  // wc: ファイルの行数・単語数・文字数を数える（head・tail の相方）
  // 期待値は実ファイルをテスト側で数え直す（wc の数え方そのものは実装と別に書く）
  function wcCounts(text) {
    var lines = text.split('\n');
    if (lines.length && lines[lines.length - 1] === '') lines.pop();
    var words = text.split(/\s+/).filter(function (w) { return w !== ''; }).length;
    return { lines: lines.length, words: words, chars: text.length };
  }
  const notesWc = wcCounts(readFileSync(resolve(siteDir, 'notes.md'), 'utf8'));
  const versionWc = wcCounts(readFileSync(resolve(siteDir, 'version.js'), 'utf8'));
  tin.value = 'help'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help に wc がある', outText().includes('wc [-lwc]'), outText());
  before = tout.children.length;
  tin.value = 'wc notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: wc notes.md は行数・単語数・文字数を出す', newOut(before).includes('  ' + notesWc.lines + '  ' + notesWc.words + '  ' + notesWc.chars + ' notes.md'), newOut(before));
  before = tout.children.length;
  tin.value = 'wc -l notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: wc -l notes.md は行数だけ出す', newOut(before).includes('  ' + notesWc.lines + ' notes.md') && !newOut(before).includes('  ' + notesWc.lines + '  ' + notesWc.words + '  ' + notesWc.chars + ' notes.md'), newOut(before));
  before = tout.children.length;
  tin.value = 'wc -w version.js'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: wc -w version.js は単語数だけ出す', newOut(before).includes('  ' + versionWc.words + ' version.js') && !newOut(before).includes('  ' + versionWc.lines + '  ' + versionWc.words + '  ' + versionWc.chars + ' version.js'), newOut(before));
  before = tout.children.length;
  tin.value = 'wc -c version.js'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: wc -c version.js は文字数だけ出す', newOut(before).includes('  ' + versionWc.chars + ' version.js') && !newOut(before).includes('  ' + versionWc.lines + '  ' + versionWc.words + '  ' + versionWc.chars + ' version.js'), newOut(before));
  before = tout.children.length;
  tin.value = 'wc -lw notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: wc -lw notes.md は行数と単語数だけ出す', newOut(before).includes('  ' + notesWc.lines + '  ' + notesWc.words + ' notes.md') && !newOut(before).includes('  ' + notesWc.lines + '  ' + notesWc.words + '  ' + notesWc.chars + ' notes.md'), newOut(before));
  before = tout.children.length;
  tin.value = 'wc notes.md version.js'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: wc は複数ファイルも数えられる', newOut(before).includes('  ' + notesWc.lines + '  ' + notesWc.words + '  ' + notesWc.chars + ' notes.md') && newOut(before).includes('  ' + versionWc.lines + '  ' + versionWc.words + '  ' + versionWc.chars + ' version.js'), newOut(before));
  check('terminal: wc は複数ファイルの合計も出す', newOut(before).includes('  ' + (notesWc.lines + versionWc.lines) + '  ' + (notesWc.words + versionWc.words) + '  ' + (notesWc.chars + versionWc.chars) + ' 合計'), newOut(before));
  tin.value = 'cd works'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  before = tout.children.length;
  tin.value = 'wc chess.html'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  const chessWc = wcCounts(readFileSync(resolve(siteDir, '..', 'works', 'chess.html'), 'utf8'));
  check('terminal: cd したあと wc chess.html は移動先のファイルを数える', newOut(before).includes('  ' + chessWc.lines + '  ' + chessWc.words + '  ' + chessWc.chars + ' chess.html'), newOut(before));
  tin.value = 'cd'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  tin.value = 'wc hogehoge'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: wc hogehoge はないファイルの案内', outText().includes('そのファイルはない: hogehoge'), outText());
  tin.value = 'wc'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: wc は引数なしだと使い方の案内', outText().includes('使い方: wc'), outText());
  tin.value = 'wc -x notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: wc -x だと使い方の案内', outText().includes('使い方: wc'), outText());
  tin.value = 'wc -l'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: wc -l だけだと使い方の案内', outText().includes('使い方: wc'), outText());
  tsandbox.fetch = function () { return stubFetch('fail'); };
  tin.value = 'wc version.js'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: wc の fetch 失敗は案内', outText().includes('そのファイルは読めない: version.js'), outText());
  tsandbox.fetch = function (url) { return stubFetch('ok', url); };
  tin.value = 'which wc'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: which wc は組み込みコマンド', outText().includes('wc: 組み込みコマンド'), outText());
  tin.value = 'help wc'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help wc は wc の使い方だけ出す', outText().includes('wc [-lwc]'), outText());
  // sort: ファイルの行を並べ替える（wc の相方）
  // 期待値は実ファイルをテスト側で並べ替え直す（sort の並べ方そのものは実装と別に書く）
  function sortLines(lines, opts) {
    const key = (s) => {
      if (!opts.num) return 0;
      const n = parseFloat(s.replace(/^\s+/, ''));
      return isNaN(n) ? 0 : n;
    };
    const sorted = [...lines].sort((a, b) => {
      let c = 0;
      if (opts.num) c = key(a) - key(b);
      if (c === 0) c = a < b ? -1 : (a > b ? 1 : 0);
      return opts.rev ? -c : c;
    });
    if (!opts.uniq) return sorted;
    return sorted.filter((l, i) => i === 0 || l !== sorted[i - 1]);
  }
  const notesLines = readFileSync(resolve(siteDir, 'notes.md'), 'utf8').split('\n');
  if (notesLines.length && notesLines[notesLines.length - 1] === '') notesLines.pop();
  tin.value = 'help'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help に sort がある', outText().includes('sort [-rnu]'), outText());
  before = tout.children.length;
  tin.value = 'sort notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: sort notes.md は行を並べ替えて出す', newOut(before).includes(sortLines(notesLines, {}).join('\n')), newOut(before));
  check('terminal: sort notes.md の最初は並べ替え後の最初の行', newOut(before).split('\n')[1] === sortLines(notesLines, {})[0], newOut(before));
  before = tout.children.length;
  tin.value = 'sort -r notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: sort -r notes.md は逆順に出す', newOut(before).includes(sortLines(notesLines, { rev: true }).join('\n')), newOut(before));
  before = tout.children.length;
  tin.value = 'sort -n notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: sort -n notes.md は数字順に出す', newOut(before).includes(sortLines(notesLines, { num: true }).join('\n')), newOut(before));
  check('terminal: sort -n はふつうの並べ替えと順番がちがう', sortLines(notesLines, { num: true }).join('\n') !== sortLines(notesLines, {}).join('\n'), 'notes.md に数字始まりの行があるはず');
  before = tout.children.length;
  tin.value = 'sort -u notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: sort -u notes.md は重なった行を1つにする', newOut(before).includes(sortLines(notesLines, { uniq: true }).join('\n')), newOut(before));
  check('terminal: sort -u は重複を減らす', sortLines(notesLines, { uniq: true }).length < notesLines.length, `uniq=${sortLines(notesLines, { uniq: true }).length} all=${notesLines.length}`);
  before = tout.children.length;
  tin.value = 'sort -rn notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: sort -rn notes.md は数字順の逆順に出す', newOut(before).includes(sortLines(notesLines, { num: true, rev: true }).join('\n')), newOut(before));
  tin.value = 'cd works'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  before = tout.children.length;
  tin.value = 'sort chess.html'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  const chessLines = readFileSync(resolve(siteDir, '..', 'works', 'chess.html'), 'utf8').split('\n');
  if (chessLines.length && chessLines[chessLines.length - 1] === '') chessLines.pop();
  check('terminal: cd したあと sort chess.html は移動先のファイルを並べ替える', newOut(before).includes(sortLines(chessLines, {}).join('\n')), newOut(before));
  tin.value = 'cd'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  tin.value = 'sort hogehoge'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: sort hogehoge はないファイルの案内', outText().includes('そのファイルはない: hogehoge'), outText());
  tin.value = 'sort'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: sort は引数なしだと使い方の案内', outText().includes('使い方: sort'), outText());
  tin.value = 'sort -x notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: sort -x だと使い方の案内', outText().includes('使い方: sort'), outText());
  tin.value = 'sort notes.md version.js'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: sort はファイルが2つだと使い方の案内', outText().includes('使い方: sort'), outText());
  tsandbox.fetch = function () { return stubFetch('fail'); };
  tin.value = 'sort notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: sort の fetch 失敗は案内', outText().includes('そのファイルは読めない: notes.md'), outText());
  tsandbox.fetch = function (url) { return stubFetch('ok', url); };
  tin.value = 'which sort'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: which sort は組み込みコマンド', outText().includes('sort: 組み込みコマンド'), outText());
  tin.value = 'help sort'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help sort は sort の使い方だけ出す', outText().includes('sort [-rnu]'), outText());
  // uniq: 隣り合った重なった行を1つにする（sort -u の相方。並べ替えはしない）
  // 期待値は実ファイルをテスト側でまとめ直す（uniq のまとめ方そのものは実装と別に書く）
  function uniqGroups(lines) {
    const groups = [];
    lines.forEach(function (l) {
      const last = groups[groups.length - 1];
      if (last && last.line === l) last.n++;
      else groups.push({ line: l, n: 1 });
    });
    return groups;
  }
  function uniqOut(lines, opts) {
    return uniqGroups(lines).filter(function (g) {
      if (opts.dupOnly && g.n < 2) return false;
      if (opts.uniqOnly && g.n > 1) return false;
      return true;
    }).map(function (g) { return opts.count ? '  ' + g.n + ' ' + g.line : g.line; });
  }
  // site.test.mjs 自体に隣り合った重複が1組あるので、重複まとめの検証素材にする
  const testMjsLines = readFileSync(resolve(siteDir, 'site.test.mjs'), 'utf8').split('\n');
  if (testMjsLines.length && testMjsLines[testMjsLines.length - 1] === '') testMjsLines.pop();
  tin.value = 'help'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help に uniq がある', outText().includes('uniq [-cdu]'), outText());
  before = tout.children.length;
  tin.value = 'uniq notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: uniq notes.md は行を出して重複をまとめる', newOut(before).includes(uniqOut(notesLines, {}).join('\n')), newOut(before));
  check('terminal: uniq は隣り合った重複を減らす', uniqGroups(testMjsLines).length < testMjsLines.length, `groups=${uniqGroups(testMjsLines).length} all=${testMjsLines.length}`);
  before = tout.children.length;
  tin.value = 'uniq site.test.mjs'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: uniq site.test.mjs は隣り合った重複を1つにする', newOut(before).includes(uniqOut(testMjsLines, {}).join('\n')), newOut(before));
  before = tout.children.length;
  tin.value = 'uniq -c notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: uniq -c notes.md は回数付きで出す', newOut(before).includes(uniqOut(notesLines, { count: true }).join('\n')), newOut(before));
  before = tout.children.length;
  tin.value = 'uniq -c site.test.mjs'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: uniq -c は重なった行の回数を2と出す', newOut(before).includes('  2   cels'), newOut(before));
  before = tout.children.length;
  tin.value = 'uniq -d site.test.mjs'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: uniq -d は重なった行だけ出す', newOut(before).includes(uniqOut(testMjsLines, { dupOnly: true }).join('\n')), newOut(before));
  check('terminal: uniq -d は重なっていない行を出さない', !newOut(before).includes('サイト本体のテスト'), newOut(before));
  before = tout.children.length;
  tin.value = 'uniq -u notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: uniq -u notes.md は重なっていない行だけ出す', newOut(before).includes(uniqOut(notesLines, { uniqOnly: true }).join('\n')), newOut(before));
  before = tout.children.length;
  tin.value = 'uniq -cd site.test.mjs'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: uniq -cd は重なった行を回数付きで出す', newOut(before).includes(uniqOut(testMjsLines, { count: true, dupOnly: true }).join('\n')), newOut(before));
  tin.value = 'cd works'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  before = tout.children.length;
  tin.value = 'uniq chess.html'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cd したあと uniq chess.html は移動先のファイルを出す', newOut(before).includes(uniqOut(chessLines, {}).join('\n')), newOut(before));
  tin.value = 'cd'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  tin.value = 'uniq hogehoge'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: uniq hogehoge はないファイルの案内', outText().includes('そのファイルはない: hogehoge'), outText());
  tin.value = 'uniq'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: uniq は引数なしだと使い方の案内', outText().includes('使い方: uniq'), outText());
  tin.value = 'uniq -x notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: uniq -x だと使い方の案内', outText().includes('使い方: uniq'), outText());
  tin.value = 'uniq notes.md version.js'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: uniq はファイルが2つだと使い方の案内', outText().includes('使い方: uniq'), outText());
  tin.value = 'uniq -du notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: uniq -du は -d と -u の両方なので使い方の案内', outText().includes('使い方: uniq'), outText());
  tsandbox.fetch = function () { return stubFetch('fail'); };
  tin.value = 'uniq notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: uniq の fetch 失敗は案内', outText().includes('そのファイルは読めない: notes.md'), outText());
  tsandbox.fetch = function (url) { return stubFetch('ok', url); };
  tin.value = 'which uniq'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: which uniq は組み込みコマンド', outText().includes('uniq: 組み込みコマンド'), outText());
  tin.value = 'help uniq'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help uniq は uniq の使い方だけ出す', outText().includes('uniq [-cdu]'), outText());
  // tac: ファイルの行を逆さまに出す（cat の逆。sort -r とは別で、並べ替えはしない）
  // 期待値は実ファイルをテスト側で逆さまに直す（tac の逆さまそのものは実装と別に書く）
  function tacOut(lines) { return lines.slice().reverse(); }
  tin.value = 'help'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help に tac がある', outText().includes('tac <ファイル>'), outText());
  before = tout.children.length;
  tin.value = 'tac notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: tac notes.md は行を逆さまに出す', newOut(before).includes(tacOut(notesLines).join('\n')), newOut(before));
  check('terminal: tac notes.md の最初は notes.md の最後の行', newOut(before).split('\n')[1] === notesLines[notesLines.length - 1], newOut(before));
  check('terminal: tac notes.md の最後は notes.md の最初の行', newOut(before).split('\n').pop() === notesLines[0], newOut(before));
  tin.value = 'cd works'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  before = tout.children.length;
  tin.value = 'tac chess.html'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cd したあと tac chess.html は移動先のファイルを出す', newOut(before).includes(tacOut(chessLines).join('\n')), newOut(before));
  tin.value = 'cd'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  tin.value = 'tac hogehoge'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: tac hogehoge はないファイルの案内', outText().includes('そのファイルはない: hogehoge'), outText());
  tin.value = 'tac'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: tac は引数なしだと使い方の案内', outText().includes('使い方: tac'), outText());
  tin.value = 'tac notes.md version.js'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: tac はファイルが2つだと使い方の案内', outText().includes('使い方: tac'), outText());
  tsandbox.fetch = function () { return stubFetch('fail'); };
  tin.value = 'tac notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: tac の fetch 失敗は案内', outText().includes('そのファイルは読めない: notes.md'), outText());
  tsandbox.fetch = function (url) { return stubFetch('ok', url); };
  tin.value = 'which tac'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: which tac は組み込みコマンド', outText().includes('tac: 組み込みコマンド'), outText());
  tin.value = 'help tac'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help tac は tac の使い方だけ出す', outText().includes('tac <ファイル>'), outText());
  // nl: ファイルの各行に行番号を付けて出す（空行には既定で番号を付けない）
  // 期待値は実ファイルをテスト側で番号付きに直す（nl の番号付けそのものは実装と別に書く）
  function nlOut(lines, all) {
    let n = 0;
    return lines.map(function (l) {
      if (l === '' && !all) return '';
      n++;
      return ('     ' + n).slice(-6) + '\t' + l;
    });
  }
  tin.value = 'help'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help に nl がある', outText().includes('nl [-b a]'), outText());
  before = tout.children.length;
  tin.value = 'nl notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: nl notes.md は行番号付きで出す', newOut(before).includes(nlOut(notesLines, false).join('\n')), newOut(before));
  check('terminal: nl notes.md の最初は 1 番付きの最初の行', newOut(before).split('\n')[1] === '     1\t' + notesLines[0], newOut(before));
  check('terminal: nl は空行に番号を付けない', newOut(before).split('\n').indexOf('') !== -1, newOut(before));
  before = tout.children.length;
  tin.value = 'nl -b a notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: nl -b a notes.md は空行にも番号を付ける', newOut(before).includes(nlOut(notesLines, true).join('\n')), newOut(before));
  check('terminal: nl -b a は空行を出さない', newOut(before).split('\n').indexOf('') === -1, newOut(before));
  const firstBlank = notesLines.indexOf('');
  check('terminal: nl -b a は最初の空行にも番号を付ける', newOut(before).split('\n')[firstBlank + 1] === ('     ' + (firstBlank + 1)).slice(-6) + '\t', newOut(before));
  before = tout.children.length;
  tin.value = 'nl -ba notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: nl -ba notes.md はくっつけた -b a と同じ', newOut(before).includes(nlOut(notesLines, true).join('\n')), newOut(before));
  tin.value = 'cd works'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  before = tout.children.length;
  tin.value = 'nl chess.html'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cd したあと nl chess.html は移動先のファイルを出す', newOut(before).includes(nlOut(chessLines, false).join('\n')), newOut(before));
  tin.value = 'cd'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  tin.value = 'nl hogehoge'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: nl hogehoge はないファイルの案内', outText().includes('そのファイルはない: hogehoge'), outText());
  tin.value = 'nl'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: nl は引数なしだと使い方の案内', outText().includes('使い方: nl'), outText());
  tin.value = 'nl notes.md version.js'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: nl はファイルが2つだと使い方の案内', outText().includes('使い方: nl'), outText());
  tin.value = 'nl -x notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: nl -x だと使い方の案内', outText().includes('使い方: nl'), outText());
  tin.value = 'nl -b notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: nl -b だけだと使い方の案内', outText().includes('使い方: nl'), outText());
  tin.value = 'nl -b x notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: nl -b x だと使い方の案内', outText().includes('使い方: nl'), outText());
  tsandbox.fetch = function () { return stubFetch('fail'); };
  tin.value = 'nl notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: nl の fetch 失敗は案内', outText().includes('そのファイルは読めない: notes.md'), outText());
  tsandbox.fetch = function (url) { return stubFetch('ok', url); };
  tin.value = 'which nl'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: which nl は組み込みコマンド', outText().includes('nl: 組み込みコマンド'), outText());
  tin.value = 'help nl'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help nl は nl の使い方だけ出す', outText().includes('nl [-b a]'), outText());
  // rev: ファイルの各行の文字を逆さまに出す（tac は行の並び、rev は1行の中の文字）
  // 期待値は実ファイルをテスト側で逆さまに直す（rev の逆さまそのものは実装と別に書く）
  function revOut(lines) { return lines.map(function (l) { return [...l].reverse().join(''); }); }
  tin.value = 'help'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help に rev がある', outText().includes('rev <ファイル>'), outText());
  before = tout.children.length;
  tin.value = 'rev notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: rev notes.md は各行の文字を逆さまに出す', newOut(before).includes(revOut(notesLines).join('\n')), newOut(before));
  check('terminal: rev notes.md の最初は最初の行を逆さまにしたもの', newOut(before).split('\n')[1] === [...notesLines[0]].reverse().join(''), newOut(before));
  check('terminal: rev は行の並びは変えない', newOut(before).split('\n').pop() === [...notesLines[notesLines.length - 1]].reverse().join(''), newOut(before));
  tin.value = 'cd works'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  before = tout.children.length;
  tin.value = 'rev chess.html'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cd したあと rev chess.html は移動先のファイルを出す', newOut(before).includes(revOut(chessLines).join('\n')), newOut(before));
  tin.value = 'cd'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  tin.value = 'rev hogehoge'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: rev hogehoge はないファイルの案内', outText().includes('そのファイルはない: hogehoge'), outText());
  tin.value = 'rev'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: rev は引数なしだと使い方の案内', outText().includes('使い方: rev'), outText());
  tin.value = 'rev notes.md version.js'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: rev はファイルが2つだと使い方の案内', outText().includes('使い方: rev'), outText());
  tsandbox.fetch = function () { return stubFetch('fail'); };
  tin.value = 'rev notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: rev の fetch 失敗は案内', outText().includes('そのファイルは読めない: notes.md'), outText());
  tsandbox.fetch = function (url) { return stubFetch('ok', url); };
  tin.value = 'which rev'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: which rev は組み込みコマンド', outText().includes('rev: 組み込みコマンド'), outText());
  tin.value = 'help rev'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help rev は rev の使い方だけ出す', outText().includes('rev <ファイル>'), outText());
  // cut: 各行の一部だけ切り出す（-c は文字の位置、-f は区切り文字での欄）
  // 期待値は実ファイルをテスト側で切り出す（cut の切り出しそのものは実装と別に書く）
  function cutChars(lines, keep) { return lines.map(function (l) { return [...l].filter(function (_, j) { return keep(j + 1); }).join(''); }); }
  tin.value = 'help'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help に cut がある', outText().includes('cut -c'), outText());
  before = tout.children.length;
  tin.value = 'cut -c 1-3 notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cut -c 1-3 notes.md は各行の1〜3文字目を出す', newOut(before).includes(cutChars(notesLines, function (n) { return n <= 3; }).join('\n')), newOut(before));
  check('terminal: cut -c 1-3 の最初は最初の行の1〜3文字目', newOut(before).split('\n')[1] === [...notesLines[0]].slice(0, 3).join(''), newOut(before));
  before = tout.children.length;
  tin.value = 'cut -c 2,4- notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cut -c 2,4- は2文字目と4文字目以降を出す', newOut(before).includes(cutChars(notesLines, function (n) { return n === 2 || n >= 4; }).join('\n')), newOut(before));
  before = tout.children.length;
  tin.value = 'cut -c -2 notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cut -c -2 は先頭から2文字目までを出す', newOut(before).includes(cutChars(notesLines, function (n) { return n <= 2; }).join('\n')), newOut(before));
  before = tout.children.length;
  tin.value = 'cut -c1-3 notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cut -c1-3 はくっつけた -c 1-3 と同じ', newOut(before).includes(cutChars(notesLines, function (n) { return n <= 3; }).join('\n')), newOut(before));
  // -f: version.js の VERSION の行を ' で区切ると2つ目の欄が版数そのもの。
  // 区切り文字がない行はそのまま出る（本物の cut と同じ）
  const versionLines = readFileSync(resolve(siteDir, 'version.js'), 'utf8').split('\n');
  if (versionLines.length && versionLines[versionLines.length - 1] === '') versionLines.pop();
  function cutFields(lines, delim, keep) {
    return lines.map(function (l) {
      if (!l.includes(delim)) return l;
      return l.split(delim).filter(function (_, j) { return keep(j + 1); }).join(delim);
    });
  }
  before = tout.children.length;
  tin.value = "cut -f 2 -d ' version.js"; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cut -f 2 -d \' version.js は2つ目の欄を出す', newOut(before).includes(cutFields(versionLines, "'", function (n) { return n === 2; }).join('\n')), newOut(before));
  check('terminal: cut -f 2 の中身に版数そのものが出る', newOut(before).split('\n').includes(VERSION), newOut(before));
  before = tout.children.length;
  tin.value = "cut -f2 -d' version.js"; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cut -f2 -d\' はくっつけた書き方と同じ', newOut(before).includes(cutFields(versionLines, "'", function (n) { return n === 2; }).join('\n')), newOut(before));
  tin.value = 'cd works'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  before = tout.children.length;
  tin.value = 'cut -c 1-5 chess.html'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cd したあと cut -c 1-5 chess.html は移動先のファイルを出す', newOut(before).includes(cutChars(chessLines, function (n) { return n <= 5; }).join('\n')), newOut(before));
  tin.value = 'cd'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  tin.value = 'cut -c 1-3 hogehoge'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cut hogehoge はないファイルの案内', outText().includes('そのファイルはない: hogehoge'), outText());
  tin.value = 'cut notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cut は -c も -f もないと使い方の案内', outText().includes('使い方: cut'), outText());
  tin.value = 'cut -c 1-3 -f 1 notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cut は -c と -f の両方だと使い方の案内', outText().includes('使い方: cut'), outText());
  tin.value = 'cut -c 0 notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cut -c 0 は使い方の案内', outText().includes('使い方: cut'), outText());
  tin.value = 'cut -c 3-1 notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cut -c 3-1 は逆向きで使い方の案内', outText().includes('使い方: cut'), outText());
  tin.value = 'cut -c abc notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cut -c abc は使い方の案内', outText().includes('使い方: cut'), outText());
  tin.value = 'cut -c 1-3 -d : notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cut -c に -d は付けられず使い方の案内', outText().includes('使い方: cut'), outText());
  tin.value = 'cut -f 1 -d :: notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cut -d が2文字だと使い方の案内', outText().includes('使い方: cut'), outText());
  tin.value = 'cut -c 1-3 notes.md version.js'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cut はファイルが2つだと使い方の案内', outText().includes('使い方: cut'), outText());
  tsandbox.fetch = function () { return stubFetch('fail'); };
  tin.value = 'cut -c 1-3 notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cut の fetch 失敗は案内', outText().includes('そのファイルは読めない: notes.md'), outText());
  tsandbox.fetch = function (url) { return stubFetch('ok', url); };
  tin.value = 'which cut'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: which cut は組み込みコマンド', outText().includes('cut: 組み込みコマンド'), outText());
  tin.value = 'help cut'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help cut は cut の使い方だけ出す', outText().includes('cut -c'), outText());
  // paste: ファイルを横に並べる（cut の相方。-d は区切り、-s はファイルごとに1行）
  // 期待値は実ファイルをテスト側で並べる（paste の並べ方そのものは実装と別に書く）
  function pasteOut(listOfLines, delim) {
    const rows = Math.max(...listOfLines.map(l => l.length));
    const out = [];
    for (let r = 0; r < rows; r++) out.push(listOfLines.map(l => r < l.length ? l[r] : '').join(delim));
    return out;
  }
  tin.value = 'help'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help に paste がある', outText().includes('paste [-s]'), outText());
  before = tout.children.length;
  tin.value = 'paste notes.md version.js'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: paste notes.md version.js はタブで横に並べる', newOut(before).includes(pasteOut([notesLines, versionLines], '\t').join('\n')), newOut(before));
  check('terminal: paste の最初は両ファイルの最初の行', newOut(before).split('\n')[1] === notesLines[0] + '\t' + versionLines[0], newOut(before));
  check('terminal: paste は短いほうを空欄にする', newOut(before).split('\n').pop() === notesLines[notesLines.length - 1] + '\t', newOut(before));
  before = tout.children.length;
  tin.value = 'paste -d : notes.md version.js'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: paste -d : は : でつなぐ', newOut(before).includes(pasteOut([notesLines, versionLines], ':').join('\n')), newOut(before));
  before = tout.children.length;
  tin.value = 'paste -d: notes.md version.js'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: paste -d: はくっつけた書き方と同じ', newOut(before).includes(pasteOut([notesLines, versionLines], ':').join('\n')), newOut(before));
  before = tout.children.length;
  tin.value = 'paste -s -d : version.js notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: paste -s はファイルごとに1行につなぐ', newOut(before).includes(versionLines.join(':')) && newOut(before).includes(notesLines.join(':')), newOut(before));
  tin.value = 'cd works'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  before = tout.children.length;
  tin.value = 'paste chess.html ../version.js'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cd したあと paste chess.html ../version.js は移動先基準で並べる', newOut(before).includes(pasteOut([chessLines, versionLines], '\t').join('\n')), newOut(before));
  tin.value = 'cd'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  tin.value = 'paste notes.md hogehoge'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: paste hogehoge はないファイルの案内', outText().includes('そのファイルはない: hogehoge'), outText());
  tin.value = 'paste'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: paste は引数なしだと使い方の案内', outText().includes('使い方: paste'), outText());
  tin.value = 'paste -x notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: paste -x だと使い方の案内', outText().includes('使い方: paste'), outText());
  tin.value = 'paste -d :: notes.md version.js'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: paste -d が2文字だと使い方の案内', outText().includes('使い方: paste'), outText());
  tin.value = 'paste -d'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: paste -d だけだと使い方の案内', outText().includes('使い方: paste'), outText());
  tsandbox.fetch = function () { return stubFetch('fail'); };
  tin.value = 'paste notes.md version.js'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: paste の fetch 失敗は案内', outText().includes('そのファイルは読めない: notes.md'), outText());
  tsandbox.fetch = function (url) { return stubFetch('ok', url); };
  tin.value = 'which paste'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: which paste は組み込みコマンド', outText().includes('paste: 組み込みコマンド'), outText());
  tin.value = 'help paste'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help paste は paste の使い方だけ出す', outText().includes('paste [-s]'), outText());
  // fold: 長い行を指定の幅で折り返す（既定は80文字。-w20 / -20 の書き方もできる）
  // 期待値は実ファイルをテスト側で折り返す（fold の折り返しそのものは実装と別に書く）
  function foldOut(lines, width) {
    const out = [];
    for (const l of lines) {
      const chars = [...l];
      if (!chars.length) { out.push(''); continue; }
      for (let j = 0; j < chars.length; j += width) out.push(chars.slice(j, j + width).join(''));
    }
    return out;
  }
  tin.value = 'help'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help に fold がある', outText().includes('fold [-w'), outText());
  before = tout.children.length;
  tin.value = 'fold notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: fold notes.md は80文字で折り返す', newOut(before).includes(foldOut(notesLines, 80).join('\n')), newOut(before));
  before = tout.children.length;
  tin.value = 'fold -w 10 notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: fold -w 10 notes.md は10文字で折り返す', newOut(before).includes(foldOut(notesLines, 10).join('\n')), newOut(before));
  check('terminal: fold -w 10 の最初は最初の行の最初の10文字', newOut(before).split('\n')[1] === [...notesLines[0]].slice(0, 10).join(''), newOut(before));
  check('terminal: fold -w 10 はどの行も10文字以内', newOut(before).split('\n').slice(1).every(l => [...l].length <= 10), newOut(before));
  check('terminal: fold は空行を空行のまま出す', newOut(before).split('\n').indexOf('') !== -1, newOut(before));
  before = tout.children.length;
  tin.value = 'fold -w10 notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: fold -w10 はくっつけた書き方と同じ', newOut(before).includes(foldOut(notesLines, 10).join('\n')), newOut(before));
  before = tout.children.length;
  tin.value = 'fold -10 notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: fold -10 は -w 10 と同じ', newOut(before).includes(foldOut(notesLines, 10).join('\n')), newOut(before));
  tin.value = 'cd works'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  before = tout.children.length;
  tin.value = 'fold -w 20 chess.html'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cd したあと fold -w 20 chess.html は移動先のファイルを出す', newOut(before).includes(foldOut(chessLines, 20).join('\n')), newOut(before));
  tin.value = 'cd'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  tin.value = 'fold hogehoge'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: fold hogehoge はないファイルの案内', outText().includes('そのファイルはない: hogehoge'), outText());
  tin.value = 'fold'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: fold は引数なしだと使い方の案内', outText().includes('使い方: fold'), outText());
  tin.value = 'fold notes.md version.js'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: fold はファイルが2つだと使い方の案内', outText().includes('使い方: fold'), outText());
  tin.value = 'fold -x notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: fold -x だと使い方の案内', outText().includes('使い方: fold'), outText());
  tin.value = 'fold -w 0 notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: fold -w 0 は使い方の案内', outText().includes('使い方: fold'), outText());
  tin.value = 'fold -w abc notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: fold -w abc は使い方の案内', outText().includes('使い方: fold'), outText());
  tin.value = 'fold -w'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: fold -w だけだと使い方の案内', outText().includes('使い方: fold'), outText());
  tsandbox.fetch = function () { return stubFetch('fail'); };
  tin.value = 'fold notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: fold の fetch 失敗は案内', outText().includes('そのファイルは読めない: notes.md'), outText());
  tsandbox.fetch = function (url) { return stubFetch('ok', url); };
  tin.value = 'which fold'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: which fold は組み込みコマンド', outText().includes('fold: 組み込みコマンド'), outText());
  tin.value = 'help fold'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help fold は fold の使い方だけ出す', outText().includes('fold [-w'), outText());

  // comm: 2ファイルを行単位で比べる（-1/-2/-3 で列を消せる。-12 の組み合わせも）
  // 期待値は実ファイルをテスト側で比べる（comm の比べ方そのものは実装と別に書く）
  function commOut(aLines, bLines, hide) {
    const out = [];
    const emit = (col, line) => {
      if (hide.includes(col)) return;
      let tabs = 0;
      for (let c = 1; c < col; c++) if (!hide.includes(c)) tabs++;
      out.push('\t'.repeat(tabs) + line);
    };
    let x = 0, y = 0;
    while (x < aLines.length && y < bLines.length) {
      if (aLines[x] === bLines[y]) { emit(3, aLines[x]); x++; y++; }
      else if (aLines[x] < bLines[y]) { emit(1, aLines[x]); x++; }
      else { emit(2, bLines[y]); y++; }
    }
    while (x < aLines.length) { emit(1, aLines[x]); x++; }
    while (y < bLines.length) { emit(2, bLines[y]); y++; }
    return out;
  }
  tin.value = 'help'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help に comm がある', outText().includes('comm [-123]'), outText());
  before = tout.children.length;
  tin.value = 'comm notes.md version.js'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: comm notes.md version.js は3列で比べる', newOut(before).includes(commOut(notesLines, versionLines, []).join('\n')), newOut(before));
  before = tout.children.length;
  tin.value = 'comm notes.md notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: comm notes.md notes.md は全部3列目（タブ2つ下げ）', newOut(before).includes(notesLines.map(l => '\t\t' + l).join('\n')), newOut(before));
  before = tout.children.length;
  tin.value = 'comm -12 notes.md notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: comm -12 は共通の行だけタブなしで出す', newOut(before).includes('\n' + notesLines.join('\n')), newOut(before));
  before = tout.children.length;
  tin.value = 'comm -3 notes.md version.js'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: comm -3 は共通の行を出さない', newOut(before).includes(commOut(notesLines, versionLines, [3]).join('\n')), newOut(before));
  check('terminal: comm -3 の出力にタブ2つ下げの行はない', !newOut(before).split('\n').slice(1).some(l => l.startsWith('\t\t')), newOut(before));
  before = tout.children.length;
  tin.value = 'comm -1 -2 notes.md notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: comm -1 -2 は分けて書いても -12 と同じ', newOut(before).includes('\n' + notesLines.join('\n')), newOut(before));
  tin.value = 'cd works'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  before = tout.children.length;
  tin.value = 'comm chess.html ../version.js'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cd したあと comm chess.html ../version.js は移動先基準で比べる', newOut(before).includes(commOut(chessLines, versionLines, []).join('\n')), newOut(before));
  tin.value = 'cd'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  tin.value = 'comm notes.md hogehoge'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: comm hogehoge はないファイルの案内', outText().includes('そのファイルはない: hogehoge'), outText());
  tin.value = 'comm notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: comm はファイルが1つだと使い方の案内', outText().includes('使い方: comm'), outText());
  tin.value = 'comm'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: comm は引数なしだと使い方の案内', outText().includes('使い方: comm'), outText());
  tin.value = 'comm notes.md version.js log.html'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: comm はファイルが3つだと使い方の案内', outText().includes('使い方: comm'), outText());
  tin.value = 'comm -x notes.md version.js'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: comm -x だと使い方の案内', outText().includes('使い方: comm'), outText());
  tin.value = 'comm -4 notes.md version.js'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: comm -4 だと使い方の案内', outText().includes('使い方: comm'), outText());
  tsandbox.fetch = function () { return stubFetch('fail'); };
  tin.value = 'comm notes.md version.js'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: comm の fetch 失敗は案内', outText().includes('そのファイルは読めない: notes.md'), outText());
  tsandbox.fetch = function (url) { return stubFetch('ok', url); };
  tin.value = 'which comm'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: which comm は組み込みコマンド', outText().includes('comm: 組み込みコマンド'), outText());
  tin.value = 'help comm'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help comm は comm の使い方だけ出す', outText().includes('comm [-123]'), outText());

  // diff: 2ファイルのちがいを出す（既定は通常形式、-u で統一形式）
  // 小さい中身を fetch で差し替えて、期待値をそのまま書く
  function cannedFetch(notesBody, versionBody) {
    return function (url) {
      const body = url.indexOf('notes.md') !== -1 ? notesBody : versionBody;
      const resp = { text: function () { return { then: function (ok) { ok(body); return dummyThen; } }; } };
      return { then: function (ok) { return ok(resp); } };
    };
  }
  tin.value = 'help'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help に diff がある', outText().includes('diff [-u]'), outText());
  tsandbox.fetch = cannedFetch('a\nb\nc\n', 'a\nx\nc\nd\n');
  before = tout.children.length;
  tin.value = 'diff notes.md version.js'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: diff は通常形式で変更と追加を出す', newOut(before).includes('2c2\n< b\n---\n> x\n3a4\n> d'), newOut(before));
  before = tout.children.length;
  tin.value = 'diff -u notes.md version.js'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: diff -u は統一形式で文脈付きに出す', newOut(before).includes('--- notes.md\n+++ version.js\n@@ -1,3 +1,4 @@\n a\n-b\n+x\n c\n+d'), newOut(before));
  tsandbox.fetch = cannedFetch('a\nc\n', 'a\nb\nc\n');
  before = tout.children.length;
  tin.value = 'diff notes.md version.js'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: diff は追加だけなら a で出す', newOut(before).includes('1a2\n> b'), newOut(before));
  before = tout.children.length;
  tin.value = 'diff version.js notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: diff は削除だけなら d で出す', newOut(before).includes('2d1\n< b'), newOut(before));
  tsandbox.fetch = function (url) { return stubFetch('ok', url); };
  before = tout.children.length;
  tin.value = 'diff notes.md notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: diff notes.md notes.md はちがいはないと案内', newOut(before).includes('ちがいはない: notes.md と notes.md は同じ'), newOut(before));
  before = tout.children.length;
  tin.value = 'diff -u notes.md notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: diff -u でも同じなら塊を出さない', newOut(before).includes('ちがいはない') && !newOut(before).includes('@@'), newOut(before));
  before = tout.children.length;
  tin.value = 'diff notes.md version.js'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  const diffLines = newOut(before).split('\n').slice(1);
  check('terminal: diff notes.md version.js は塊の見出しを出す', diffLines.some(l => /^\d+(-\d+)?[acd]\d+(-\d+)?$/.test(l)), newOut(before));
  check('terminal: diff の < 行は全部 notes.md の行', diffLines.filter(l => l.startsWith('< ')).every(l => notesLines.includes(l.slice(2))), newOut(before));
  check('terminal: diff の > 行は全部 version.js の行', diffLines.filter(l => l.startsWith('> ')).every(l => versionLines.includes(l.slice(2))), newOut(before));
  tin.value = 'cd works'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  before = tout.children.length;
  tin.value = 'diff chess.html ../version.js'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cd したあと diff chess.html ../version.js は移動先基準で比べる', newOut(before).split('\n').slice(1).some(l => /^\d+(-\d+)?[acd]\d+(-\d+)?$/.test(l)), newOut(before));
  tin.value = 'cd'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  tin.value = 'diff notes.md hogehoge'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: diff hogehoge はないファイルの案内', outText().includes('そのファイルはない: hogehoge'), outText());
  tin.value = 'diff notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: diff はファイルが1つだと使い方の案内', outText().includes('使い方: diff'), outText());
  tin.value = 'diff'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: diff は引数なしだと使い方の案内', outText().includes('使い方: diff'), outText());
  tin.value = 'diff notes.md version.js log.html'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: diff はファイルが3つだと使い方の案内', outText().includes('使い方: diff'), outText());
  tin.value = 'diff -x notes.md version.js'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: diff -x だと使い方の案内', outText().includes('使い方: diff'), outText());
  tsandbox.fetch = function () { return stubFetch('fail'); };
  tin.value = 'diff notes.md version.js'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: diff の fetch 失敗は案内', outText().includes('そのファイルは読めない: notes.md'), outText());
  tsandbox.fetch = function (url) { return stubFetch('ok', url); };
  tin.value = 'which diff'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: which diff は組み込みコマンド', outText().includes('diff: 組み込みコマンド'), outText());
  tin.value = 'help diff'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help diff は diff の使い方だけ出す', outText().includes('diff [-u]'), outText());

  // cmp: 2ファイルをバイト単位で比べる（最初にちがう場所、-l で全部）
  tin.value = 'help'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help に cmp がある', outText().includes('cmp [-l]'), outText());
  tsandbox.fetch = cannedFetch('a\nb\nc\n', 'a\nx\nc\nd\n');
  before = tout.children.length;
  tin.value = 'cmp notes.md version.js'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cmp は最初にちがうバイトと行を出す', newOut(before).includes('ちがう: notes.md と version.js は 3 バイト目（2 行目）でちがう'), newOut(before));
  before = tout.children.length;
  tin.value = 'cmp -l notes.md version.js'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cmp -l はちがうバイトを8進で出す', newOut(before).includes('3 142 170'), newOut(before));
  tsandbox.fetch = cannedFetch('a\n', 'a\nb\n');
  before = tout.children.length;
  tin.value = 'cmp notes.md version.js'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cmp は片方が短いと終わっていると案内', newOut(before).includes('ちがう: notes.md は 2 バイトで終わっていて、version.js のほうが長い（2 行目）'), newOut(before));
  before = tout.children.length;
  tin.value = 'cmp version.js notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cmp は逆向きでも短いほうを案内', newOut(before).includes('ちがう: notes.md は 2 バイトで終わっていて、version.js のほうが長い'), newOut(before));
  tsandbox.fetch = cannedFetch('あ\n', 'い\n');
  before = tout.children.length;
  tin.value = 'cmp notes.md version.js'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  // あ / い は UTF-8 の先頭2バイトが同じで、3バイト目でちがう（文字単位なら1文字目）
  check('terminal: cmp は日本語もバイト単位で比べる', newOut(before).includes('は 3 バイト目（1 行目）でちがう'), newOut(before));
  tsandbox.fetch = function (url) { return stubFetch('ok', url); };
  before = tout.children.length;
  tin.value = 'cmp notes.md notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cmp notes.md notes.md はちがいはないと案内', newOut(before).includes('ちがいはない: notes.md と notes.md は同じ'), newOut(before));
  before = tout.children.length;
  tin.value = 'cmp notes.md version.js'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cmp notes.md version.js はちがう場所を出す', /ちがう: notes\.md と version\.js は \d+ バイト目（\d+ 行目）でちがう/.test(newOut(before)), newOut(before));
  tin.value = 'cd works'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  before = tout.children.length;
  tin.value = 'cmp chess.html ../version.js'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cd したあと cmp chess.html ../version.js は移動先基準で比べる', /ちがう: chess\.html と \.\.\/version\.js は \d+ バイト目/.test(newOut(before)), newOut(before));
  tin.value = 'cd'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  tin.value = 'cmp notes.md hogehoge'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cmp hogehoge はないファイルの案内', outText().includes('そのファイルはない: hogehoge'), outText());
  tin.value = 'cmp notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cmp はファイルが1つだと使い方の案内', outText().includes('使い方: cmp'), outText());
  tin.value = 'cmp'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cmp は引数なしだと使い方の案内', outText().includes('使い方: cmp'), outText());
  tin.value = 'cmp notes.md version.js log.html'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cmp はファイルが3つだと使い方の案内', outText().includes('使い方: cmp'), outText());
  tin.value = 'cmp -x notes.md version.js'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cmp -x だと使い方の案内', outText().includes('使い方: cmp'), outText());
  tsandbox.fetch = function () { return stubFetch('fail'); };
  tin.value = 'cmp notes.md version.js'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cmp の fetch 失敗は案内', outText().includes('そのファイルは読めない: notes.md'), outText());
  tsandbox.fetch = function (url) { return stubFetch('ok', url); };
  tin.value = 'which cmp'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: which cmp は組み込みコマンド', outText().includes('cmp: 組み込みコマンド'), outText());
  tin.value = 'help cmp'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help cmp は cmp の使い方だけ出す', outText().includes('cmp [-l]'), outText());

  // tr: 文字を置き換える／消す／重なりを1つにする（範囲・クラス・引用符）
  tin.value = 'help'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help に tr がある', outText().includes('tr [-ds]'), outText());
  tsandbox.fetch = cannedFetch('abc xyz\nKinako 123\n', 'x\n');
  before = tout.children.length;
  tin.value = 'tr a-z A-Z notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: tr a-z A-Z は小文字を大文字にする', newOut(before).includes('ABC XYZ\nKINAKO 123'), newOut(before));
  before = tout.children.length;
  tin.value = "tr 'a-z' 'A-Z' notes.md"; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: tr は引用符付きでも同じ', newOut(before).includes('ABC XYZ'), newOut(before));
  before = tout.children.length;
  tin.value = 'tr [:lower:] [:upper:] notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: tr はクラスでも置き換える', newOut(before).includes('ABC XYZ\nKINAKO 123'), newOut(before));
  before = tout.children.length;
  tin.value = 'tr -d 0-9 notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: tr -d 0-9 は数字を消す', newOut(before).includes('abc xyz\nKinako '), newOut(before));
  tsandbox.fetch = cannedFetch('a  b   c\n\n\nd\n', 'x\n');
  before = tout.children.length;
  tin.value = 'tr -s [:space:] notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: tr -s [:space:] は空白と空行の重なりを1つにする', newOut(before).includes('a b c\nd'), newOut(before));
  tsandbox.fetch = cannedFetch('aaabbb\n', 'x\n');
  before = tout.children.length;
  tin.value = 'tr -s a-b x notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  // aaabbb は全部 x になってから重なりが1つに潰れるので、x 1文字だけ出る
  check('terminal: tr -s は置き換えたあと重なりを1つにする', newOut(before).endsWith('\nx'), newOut(before));
  tsandbox.fetch = cannedFetch('abcde\n', 'x\n');
  before = tout.children.length;
  tin.value = 'tr a-e xy notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: tr は置き換え先が短いと最後の文字で埋める', newOut(before).includes('xyyyy'), newOut(before));
  tsandbox.fetch = cannedFetch('しずく しずく\n', 'x\n');
  before = tout.children.length;
  tin.value = 'tr しずく すい notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: tr は日本語も置き換える', newOut(before).includes('すいい すいい'), newOut(before));
  tsandbox.fetch = function (url) { return stubFetch('ok', url); };
  tin.value = 'cd works'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  before = tout.children.length;
  tin.value = 'tr a-z A-Z chess.html'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cd したあと tr a-z A-Z chess.html は移動先のファイルを出す', newOut(before).includes('<!DOCTYPE HTML>'), newOut(before).slice(0, 200));
  tin.value = 'cd'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  tin.value = 'tr a-z A-Z hogehoge'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: tr hogehoge はないファイルの案内', outText().includes('そのファイルはない: hogehoge'), outText());
  tin.value = 'tr a-z notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: tr は文字が1つで -d も -s もないと使い方の案内', outText().includes('使い方: tr'), outText());
  tin.value = 'tr'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: tr は引数なしだと使い方の案内', outText().includes('使い方: tr'), outText());
  tin.value = 'tr -d a b notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: tr -d は文字が2つだと使い方の案内', outText().includes('使い方: tr'), outText());
  tin.value = 'tr z-a A-Z notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: tr は範囲が逆さまだと使い方の案内', outText().includes('使い方: tr'), outText());
  tin.value = 'tr -x a b notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: tr -x だと使い方の案内', outText().includes('使い方: tr'), outText());
  tsandbox.fetch = function () { return stubFetch('fail'); };
  tin.value = 'tr a-z A-Z notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: tr の fetch 失敗は案内', outText().includes('そのファイルは読めない: notes.md'), outText());
  tsandbox.fetch = function (url) { return stubFetch('ok', url); };
  tin.value = 'which tr'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: which tr は組み込みコマンド', outText().includes('tr: 組み込みコマンド'), outText());
  tin.value = 'help tr'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help tr は tr の使い方だけ出す', outText().includes('tr [-ds]'), outText());
  // パイプ（v1.8.0.0）：左の出力を右に渡す。案内（dim）は画面に出て、渡らない
  tin.value = 'help'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help にパイプがある', outText().includes('sort notes.md | uniq'));
  tin.value = 'help パイプ'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help パイプ はパイプの使い方だけ出す', outText().includes('<コマンド> | <コマンド>'));
  tsandbox.fetch = cannedFetch('b\na\nb\na\nc\n', 'x\n');
  before = tout.children.length;
  tin.value = 'sort notes.md | uniq'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: sort notes.md | uniq は離れた重複もまとめる', newOut(before).endsWith('\na\nb\nc'), newOut(before));
  before = tout.children.length;
  tin.value = 'sort notes.md|uniq|wc -l'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: パイプは3段・空白なしでもつなげる', newOut(before).endsWith('\n  3'), newOut(before));
  before = tout.children.length;
  tin.value = 'echo hello | tr a-z A-Z'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: echo | tr はパイプの入力を置き換える', newOut(before).endsWith('\nHELLO'), newOut(before));
  before = tout.children.length;
  tin.value = 'echo abc | rev | cut -c 2'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: echo | rev | cut は順に変換される', newOut(before).endsWith('\nb'), newOut(before));
  tsandbox.fetch = function (url) { return stubFetch('ok', url); };
  before = tout.children.length;
  tin.value = 'ls | grep notes'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: ls | grep notes は一覧から探す', newOut(before).includes('notes.md') && newOut(before).includes('— 3 件'), newOut(before));
  tsandbox.fetch = cannedFetch('a\nb\na\n', 'x\n');
  before = tout.children.length;
  tin.value = 'grep a notes.md | wc -l'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: grep の件数（案内）はパイプに渡らない', newOut(before).includes('— 2 件') && newOut(before).endsWith('\n  2'), newOut(before));
  tsandbox.fetch = cannedFetch('a\nb\nc\nd\n', 'x\n');
  before = tout.children.length;
  tin.value = 'head -n 2 notes.md | tail -n 1'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: head | tail は途中の行だけ出す', newOut(before).endsWith('\nb'), newOut(before));
  before = tout.children.length;
  tin.value = 'echo zzz | sort notes.md'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: ファイル名を付けたらパイプの入力より優先される', newOut(before).endsWith('\na\nb\nc\nd') && !newOut(before).includes('zzz\n'), newOut(before));
  tin.value = 'sort notes.md |'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: パイプの先が空だと使い方の案内', outText().includes('使い方: <コマンド> | <コマンド>'));
  before = tout.children.length;
  tin.value = 'ls | cd works'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cd はパイプでは使えない（左も実行されない）', newOut(before).includes('そのコマンドはパイプでは使えない: cd') && !newOut(before).includes('index.html'), newOut(before));
  before = tout.children.length;
  tin.value = 'ls | hogehoge'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: パイプの未知コマンドは先に止まる', newOut(before).includes('コマンドが見つからない: hogehoge') && !newOut(before).includes('index.html'), newOut(before));
  tin.value = '!! | wc -l'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: パイプの中では履歴展開は使えない', outText().includes('パイプの中では履歴展開は使えない'));
  // エイリアスの中身にパイプを含められる
  tsandbox.fetch = cannedFetch('b\na\nb\n', 'x\n');
  tin.value = 'alias su sort notes.md | uniq'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  before = tout.children.length;
  tin.value = 'su'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: パイプ入りのエイリアスが動く', newOut(before).endsWith('\na\nb'), newOut(before));
  before = tout.children.length;
  tin.value = 'su | wc -l'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: パイプ入りのエイリアスをさらにパイプできる', newOut(before).endsWith('\n  2'), newOut(before));
  // 左が読めなくても右は空の入力で終わり、次も打てる
  tsandbox.fetch = function () { return stubFetch('fail'); };
  before = tout.children.length;
  tin.value = 'sort notes.md | uniq'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: パイプの左が読めないと案内が出る', newOut(before).includes('そのファイルは読めない: notes.md'), newOut(before));
  tsandbox.fetch = function (url) { return stubFetch('ok', url); };
  before = tout.children.length;
  tin.value = 'echo ok | wc -l'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: パイプのあとも普通に打てる', newOut(before).endsWith('\n  1'), newOut(before));
  // 連結（v1.8.1.0）：; は順に、&& は前が成功したときだけ。案内が出たら失敗
  tin.value = 'help'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help に連結がある', outText().includes('<コマンド> ; <コマンド>'));
  tin.value = 'help 連結'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help 連結 は連結の使い方だけ出す', outText().includes('前が成功したときだけ次を実行'));
  before = tout.children.length;
  tin.value = 'echo a; echo b'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: ; は順に実行する', newOut(before).endsWith('\na\nb'), newOut(before));
  before = tout.children.length;
  tin.value = 'ls; pwd'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: ls; pwd は両方出る', newOut(before).includes('  index.html') && newOut(before).endsWith('\n/'), newOut(before));
  before = tout.children.length;
  tin.value = 'cat hogehoge; echo after'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: ; は前が失敗しても次を実行する', newOut(before).includes('そのファイルはない: hogehoge') && newOut(before).endsWith('\nafter'), newOut(before));
  before = tout.children.length;
  tin.value = 'cat hogehoge && echo after'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: && は前が失敗したら次を実行しない', newOut(before).includes('そのファイルはない: hogehoge') && !newOut(before).endsWith('\nafter'), newOut(before));
  before = tout.children.length;
  tin.value = 'echo ok && echo next'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: && は前が成功したら次を実行する', newOut(before).endsWith('\nok\nnext'), newOut(before));
  before = tout.children.length;
  tin.value = 'hogehoge && echo a; echo b'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: && で止まっても ; の先は実行する', !newOut(before).includes('\na\n') && newOut(before).endsWith('\nb'), newOut(before));
  tsandbox.fetch = cannedFetch('a\nb\na\n', 'x\n');
  before = tout.children.length;
  tin.value = 'grep a notes.md && echo found'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: grep で見つかれば && の先が動く（件数の案内は失敗でない）', newOut(before).endsWith('\nfound'), newOut(before));
  before = tout.children.length;
  tin.value = 'grep zzz notes.md && echo found'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: grep で見つからなければ && の先は動かない', newOut(before).includes('その文字は見つからなかった') && !newOut(before).endsWith('\nfound'), newOut(before));
  tsandbox.fetch = cannedFetch('b\na\nb\n', 'x\n');
  before = tout.children.length;
  tin.value = 'sort notes.md | uniq && echo done'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: パイプと && を組み合わせられる', newOut(before).endsWith('\na\nb\ndone'), newOut(before));
  before = tout.children.length;
  tin.value = 'sort hogehoge | uniq && echo done'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: パイプの成否は最後の段で決まる', newOut(before).includes('そのファイルはない: hogehoge') && newOut(before).endsWith('\ndone'), newOut(before));
  tsandbox.fetch = function (url) { return stubFetch('ok', url); };
  before = tout.children.length;
  tin.value = 'cd works && ls'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: cd works && ls は移動先を一覧する', newOut(before).includes('  chess.html'), newOut(before));
  tin.value = 'cd'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  before = tout.children.length;
  tin.value = 'ls;; pwd'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: 連結の区画が空だと使い方の案内（何も実行しない）', newOut(before).includes('使い方: <コマンド> ; <コマンド>') && !newOut(before).includes('index.html'), newOut(before));
  tin.value = 'echo a &&'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: && の先が空だと使い方の案内', outText().includes('使い方: <コマンド> ; <コマンド>'));
  before = tout.children.length;
  tin.value = '!!; echo after'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: 連結の中では履歴展開は使えない（; の先は動く）', newOut(before).includes('連結やパイプの中では履歴展開は使えない') && newOut(before).endsWith('\nafter'), newOut(before));
  // エイリアスの中身に連結を含められる
  tin.value = 'alias lp ls; pwd'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  before = tout.children.length;
  tin.value = 'lp'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: 連結入りのエイリアスが動く', newOut(before).includes('  index.html') && newOut(before).endsWith('\n/'), newOut(before));
  before = tout.children.length;
  tin.value = 'lp && echo ok'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: 連結入りのエイリアスを && でつなげる', newOut(before).endsWith('\n/\nok'), newOut(before));
  // 連結 ||（v1.8.2.0）：前が失敗したときだけ次を実行する
  tin.value = 'help'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help に || がある', outText().includes('|| <コマンド>') && outText().includes('前が失敗したときだけ'));
  tin.value = 'help ||'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help || は連結の使い方だけ出す', outText().includes('前が失敗したときだけ次を実行'));
  before = tout.children.length;
  tin.value = 'cat hogehoge || echo fallback'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: || は前が失敗したら次を実行する', newOut(before).includes('そのファイルはない: hogehoge') && newOut(before).endsWith('\nfallback'), newOut(before));
  before = tout.children.length;
  tin.value = 'echo ok || echo next'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: || は前が成功したら次を実行しない', newOut(before).endsWith('\nok'), newOut(before));
  before = tout.children.length;
  tin.value = 'cat hogehoge||echo fallback'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: || は空白なしでも動く', newOut(before).endsWith('\nfallback'), newOut(before));
  before = tout.children.length;
  tin.value = 'hogehoge && echo a || echo b'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: && で止まっても || の先は実行する', !newOut(before).includes('\na\n') && newOut(before).endsWith('\nb'), newOut(before));
  before = tout.children.length;
  tin.value = 'echo ok || echo a && echo b'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: || で止まっても && の先は実行する（成功のまま）', !newOut(before).includes('\na\n') && newOut(before).endsWith('\nok\nb'), newOut(before));
  tsandbox.fetch = cannedFetch('a\nb\na\n', 'x\n');
  before = tout.children.length;
  tin.value = 'grep zzz notes.md || echo notfound'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: grep で見つからなければ || の先が動く', newOut(before).endsWith('\nnotfound'), newOut(before));
  before = tout.children.length;
  tin.value = 'grep a notes.md || echo notfound'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: grep で見つかれば || の先は動かない（件数の案内は失敗でない）', !newOut(before).endsWith('\nnotfound'), newOut(before));
  tsandbox.fetch = function (url) { return stubFetch('ok', url); };
  before = tout.children.length;
  tin.value = 'echo ok | grep zzz || echo ng'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: パイプと || を組み合わせられる（最後の段の失敗で先が動く）', newOut(before).endsWith('\nng'), newOut(before));
  before = tout.children.length;
  tin.value = 'echo a ||'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: || の先が空だと使い方の案内（何も実行しない）', newOut(before).includes('使い方: <コマンド> ; <コマンド>') && !newOut(before).endsWith('\na'), newOut(before));
  // エイリアスの中身に || を含められる
  tin.value = 'alias fb cat hogehoge || echo fallback'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  before = tout.children.length;
  tin.value = 'fb'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: || 入りのエイリアスが動く', newOut(before).endsWith('\nfallback'), newOut(before));
  before = tout.children.length;
  tin.value = 'fb && echo ok'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: || 入りのエイリアスを && でつなげる（成否は最後の区画）', newOut(before).endsWith('\nfallback\nok'), newOut(before));
  // Tab 補完（v1.8.3.0）：↑↓ の履歴呼び出しは既にあるので、無い方の Tab を足した
  const tab = () => tin.fire('keydown', { key: 'Tab', preventDefault() {} });
  tin.value = 'vers'; tab();
  check('terminal: Tab でコマンド名を補完する', tin.value === 'version ', tin.value);
  tin.value = 'hel'; tab();
  check('terminal: Tab で help を補完する', tin.value === 'help ', tin.value);
  before = tout.children.length;
  tin.value = 'h'; tab();
  check('terminal: Tab で候補が複数なら一覧する（入力はそのまま）',
    tin.value === 'h' && newOut(before).includes('head') && newOut(before).includes('help') && newOut(before).includes('history'), newOut(before));
  tin.value = 'cat no'; tab();
  check('terminal: Tab でファイル名は共通部分まで伸ばす', tin.value === 'cat notes.', tin.value);
  before = tout.children.length;
  tab();
  check('terminal: Tab をもう一度押すとファイル候補を一覧する',
    tin.value === 'cat notes.' && newOut(before).includes('notes.html') && newOut(before).includes('notes.md'), newOut(before));
  tin.value = 'cat notes.m'; tab();
  check('terminal: Tab でファイル名を補完する', tin.value === 'cat notes.md ', tin.value);
  tin.value = 'sort notes.md | uni'; tab();
  check('terminal: Tab はパイプの途中でもコマンド名を補完する', tin.value === 'sort notes.md | uniq ', tin.value);
  tin.value = 'ls; pw'; tab();
  check('terminal: Tab は ; のあとでもコマンド名を補完する', tin.value === 'ls; pwd ', tin.value);
  tin.value = 'echo ok && ec'; tab();
  check('terminal: Tab は && のあとでもコマンド名を補完する', tin.value === 'echo ok && echo ', tin.value);
  tin.value = 'cd wo'; tab();
  check('terminal: Tab で場所を補完する（/ のまま空白なし）', tin.value === 'cd works/', tin.value);
  tin.value = 'cat works/glass-h'; tab();
  check('terminal: Tab で場所付きファイル名は共通部分まで伸ばす', tin.value === 'cat works/glass-harp.', tin.value);
  tin.value = 'open che'; tab();
  check('terminal: Tab で open のページ名を補完する', tin.value === 'open chess ', tin.value);
  tin.value = 'alias zzq glass'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  tin.value = 'zz'; tab();
  check('terminal: Tab でエイリアス名も補完する', tin.value === 'zzq ', tin.value);
  tin.value = 'cat zzz'; tab();
  check('terminal: Tab で候補がなければ何もしない', tin.value === 'cat zzz', tin.value);
  tin.value = 'head -'; tab();
  check('terminal: Tab でオプションは補完しない', tin.value === 'head -', tin.value);
  tin.value = 'cat no version.js'; tin.selectionStart = 6; tab();
  check('terminal: Tab はカーソル位置の単語だけ補完する', tin.value === 'cat notes. version.js', tin.value);
  // 行編集キー（v1.8.6.0）：Ctrl+A/E/K/U/W と Ctrl+L
  const ctrl = (key) => tin.fire('keydown', { key, ctrlKey: true, preventDefault() {} });
  tin.value = 'cat notes.md'; tin.selectionStart = 5; ctrl('a');
  check('terminal: Ctrl+A で先頭へ（入力はそのまま）', tin.value === 'cat notes.md' && tin.selectionStart === 0, tin.value + '/' + tin.selectionStart);
  ctrl('e');
  check('terminal: Ctrl+E で末尾へ', tin.selectionStart === 'cat notes.md'.length, String(tin.selectionStart));
  tin.selectionStart = 4; ctrl('k');
  check('terminal: Ctrl+K でカーソルから末尾まで消す', tin.value === 'cat ' && tin.selectionStart === 4, tin.value);
  tin.value = 'cat notes.md'; tin.selectionStart = 4; ctrl('u');
  check('terminal: Ctrl+U で先頭からカーソルまで消す', tin.value === 'notes.md' && tin.selectionStart === 0, tin.value);
  tin.value = 'cat notes.md'; tin.selectionStart = 12; ctrl('w');
  check('terminal: Ctrl+W で前の単語を消す', tin.value === 'cat ' && tin.selectionStart === 4, tin.value);
  tin.value = 'cat notes.md  '; tin.selectionStart = 14; ctrl('w');
  check('terminal: Ctrl+W は末尾の空白ごと単語を消す', tin.value === 'cat ', JSON.stringify(tin.value));
  tin.value = 'cat notes.md version.js'; tin.selectionStart = 12; ctrl('w');
  check('terminal: Ctrl+W はカーソルの後ろを残す', tin.value === 'cat  version.js' && tin.selectionStart === 4, tin.value);
  tin.value = 'cat notes.md'; tin.fire('keydown', { key: 'a', preventDefault() {} });
  check('terminal: Ctrl なしの a は行編集にならない', tin.value === 'cat notes.md', tin.value);
  tin.value = 'help'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help に行編集キーがある', outText().includes('Ctrl+W 前の単語を消す'), outText());
  ctrl('l');
  check('terminal: Ctrl+L で画面を消す', tout.textContent === '', JSON.stringify(tout.textContent));
  // 履歴検索（v1.8.10.0）：Ctrl+R の reverse-i-search
  const type = (text) => { for (const ch of text) tin.fire('keydown', { key: ch, preventDefault() {} }); };
  for (const c of ['echo rsearch-alpha-one', 'echo rsearch-beta-two', 'echo rsearch-alpha-three']) {
    tin.value = c; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  }
  tin.value = ''; ctrl('r'); type('alpha');
  check('terminal: Ctrl+R で打った文字を含む直近の履歴が出る',
    tin.value === 'echo rsearch-alpha-three' && tin.placeholder.includes('alpha'), tin.value + '/' + tin.placeholder);
  ctrl('r');
  check('terminal: Ctrl+R をもう一度で古い方の履歴へ', tin.value === 'echo rsearch-alpha-one', tin.value);
  ctrl('r');
  check('terminal: 古い方が無ければ今の履歴のまま', tin.value === 'echo rsearch-alpha-one', tin.value);
  tin.fire('keydown', { key: 'Backspace', preventDefault() {} });
  check('terminal: 検索中の Backspace は検索語を1文字戻す（表示はそのまま）',
    tin.value === 'echo rsearch-alpha-one' && tin.placeholder.includes('alph'), tin.value + '/' + tin.placeholder);
  tin.fire('keydown', { key: 'Escape', preventDefault() {} });
  check('terminal: Esc で検索を取り消して元の入力に戻る', tin.value === '' && tin.placeholder === '', tin.value + '/' + tin.placeholder);
  tin.value = 'beta'; ctrl('r');
  check('terminal: 検索を始めたときの入力が最初の検索語になる', tin.value === 'echo rsearch-beta-two', tin.value);
  before = tout.children.length;
  tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: 検索中に Enter でその履歴を実行する',
    newOut(before).endsWith('\nrsearch-beta-two') && tin.placeholder === '', newOut(before));
  tin.value = 'echo keepme'; ctrl('r');
  check('terminal: 見つからない検索語では入力が空で failed と出る',
    tin.value === '' && tin.placeholder.includes('failed'), tin.value + '/' + tin.placeholder);
  ctrl('g');
  check('terminal: Ctrl+G でも検索を取り消して元の入力に戻る', tin.value === 'echo keepme' && tin.placeholder === '', tin.value);
  tin.value = 'help'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help に Ctrl+R 履歴検索がある', outText().includes('Ctrl+R 履歴をさかのぼって検索'), outText());
  // Ctrl+C（v1.8.11.0）：入力中の行を取り消す
  before = tout.children.length;
  tin.value = 'echo cancelme'; ctrl('c');
  check('terminal: Ctrl+C で行が ^C 付きで残って入力が空になる',
    tin.value === '' && newOut(before).includes('$ echo cancelme^C'), newOut(before));
  before = tout.children.length;
  tin.value = 'history'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: Ctrl+C で取り消した行は履歴に入らない', !newOut(before).includes('cancelme'), newOut(before));
  tin.value = 'alpha'; ctrl('r');
  before = tout.children.length;
  ctrl('c');
  check('terminal: 履歴検索中の Ctrl+C は検索ごと取り消す',
    tin.value === '' && tin.placeholder === '' && newOut(before).includes('echo rsearch-alpha-three^C'), newOut(before));
  tin.value = 'echo keep'; tin.fire('keydown', { key: 'c', metaKey: true, preventDefault() {} });
  check('terminal: Cmd+C は取り消しにならない', tin.value === 'echo keep', tin.value);
  before = tout.children.length;
  tin.value = ''; ctrl('c');
  check('terminal: 空の行でも Ctrl+C で ^C が残る', tin.value === '' && newOut(before).includes('$ ^C'), newOut(before));
  tin.value = 'help'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help に Ctrl+C 取り消しがある', outText().includes('Ctrl+C 入力中の行を取り消す'), outText());
  // 履歴の保存（v1.8.12.0）：打ったコマンドが localStorage に残り、開き直してもさかのぼれる
  const savedHist = JSON.parse(tstore.get('kinako-terminal-history') || '[]');
  check('terminal: 履歴が localStorage に保存される',
    savedHist.includes('echo rsearch-alpha-one') && savedHist[savedHist.length - 1] === 'help' && !savedHist.includes('echo cancelme'),
    JSON.stringify(savedHist.slice(-3)));
  check('terminal: help の history に開き直しても残るとある', outText().includes('開き直しても残る'), outText());
  // 開き直しを再現する：保存済み履歴のある状態で terminal.js をもう一度動かす
  const reopen = (store) => {
    const o = termEl('term-out'), i = termEl('term-in'), r = termEl('term-run'), f = termEl('footer');
    f.textContent = `${SITE_NAME} v${VERSION}`;
    const sb = {
      document: {
        getElementById: id => ({ 'term-out': o, 'term-in': i, 'term-run': r })[id] || null,
        createElement: () => termEl(''),
        querySelector: sel => (sel === 'footer' ? f : null),
      },
      localStorage: {
        getItem: k => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => store.set(k, String(v)),
      },
      location: {}, setTimeout: () => 0,
      fetch: function () { return stubFetch('fail'); },
    };
    vm.createContext(sb);
    vm.runInContext(readFileSync(resolve(packDir, 'terminal.js'), 'utf8'), sb, { filename: 'terminal.js' });
    return { o, i, text: () => o.children.map(c => c.textContent).join('\n') };
  };
  const store2 = new Map([['kinako-terminal-history', JSON.stringify(['echo old-one', 'version', 'echo old-two', 42, ''])], ['kinako-drops', '7'], ['kinako-drops-total', '42']]);
  const re = reopen(store2);
  re.i.fire('keydown', { key: 'ArrowUp', preventDefault() {} });
  check('terminal: 開き直した直後の↑で保存済み履歴の最後が出る', re.i.value === 'echo old-two', re.i.value);
  re.i.fire('keydown', { key: 'ArrowUp', preventDefault() {} });
  check('terminal: ↑をもう一度でその前が出る', re.i.value === 'version', re.i.value);
  re.i.value = 'history'; re.i.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: 保存済み履歴が番号付きで出て壊れた値は捨てられる',
    re.text().includes('  1  echo old-one') && re.text().includes('  3  echo old-two') && re.text().includes('  4  history'), re.text());
  re.i.value = 'history -d 1'; re.i.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: history -d の削除も保存される',
    JSON.parse(store2.get('kinako-terminal-history'))[0] === 'version', store2.get('kinako-terminal-history'));
  re.i.value = 'history -c'; re.i.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: history -c で保存済み履歴も消える', store2.get('kinako-terminal-history') === '[]', store2.get('kinako-terminal-history'));
  // 上限200件：205件保存されていても直近200件だけ読み、打つたびに古い方から落ちる
  const many = Array.from({ length: 205 }, (_, n) => 'echo cmd' + (n + 1));
  const store3 = new Map([['kinako-terminal-history', JSON.stringify(many)], ['kinako-drops', '7'], ['kinako-drops-total', '42']]);
  const re3 = reopen(store3);
  re3.i.value = 'history'; re3.i.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: 履歴は直近200件まで',
    re3.text().includes('  1  echo cmd7') && re3.text().includes('  200  history') && JSON.parse(store3.get('kinako-terminal-history')).length === 200,
    re3.text().split('\n').slice(-3).join(' / '));
  // 壊れた保存値でも起動できて、打てば上書きされる
  const store4 = new Map([['kinako-terminal-history', 'not json'], ['kinako-drops', '7'], ['kinako-drops-total', '42']]);
  const re4 = reopen(store4);
  re4.i.value = 'history'; re4.i.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: 壊れた履歴の保存値は捨てて起動できる',
    re4.text().includes('  1  history') && store4.get('kinako-terminal-history') === '["history"]', re4.text());
  // Altキー（v1.8.14.0）：Alt+. の引数呼び出しと Alt+B/F/Backspace の単語移動・削除
  const alt = (key, code) => tin.fire('keydown', { key, code, altKey: true, preventDefault() {} });
  for (const c of ['echo yank-alpha', 'echo yank-beta']) {
    tin.value = c; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  }
  tin.value = 'echo '; tin.selectionStart = 5; alt('.', 'Period');
  check('terminal: Alt+. で直前の引数が入る', tin.value === 'echo yank-beta' && tin.selectionStart === 14, tin.value);
  alt('.', 'Period');
  check('terminal: Alt+. をもう一度でその前の引数に置き換わる', tin.value === 'echo yank-alpha', tin.value);
  tin.fire('keydown', { key: 'x', preventDefault() {} }); // 他のキーで続きは最初に戻る
  tin.selectionStart = tin.value.length; alt('.', 'Period');
  check('terminal: 他のキーのあとの Alt+. は直前の引数から', tin.value === 'echo yank-alphayank-beta', tin.value);
  tin.value = 'cat notes.md'; tin.selectionStart = 12; alt('b', 'KeyB');
  check('terminal: Alt+B で単語の頭へ（md の頭）', tin.selectionStart === 10, String(tin.selectionStart));
  alt('b', 'KeyB');
  check('terminal: Alt+B をもう一度で notes の頭へ', tin.selectionStart === 4, String(tin.selectionStart));
  alt('f', 'KeyF');
  check('terminal: Alt+F で単語の終わりへ（notes の終わり）', tin.selectionStart === 9, String(tin.selectionStart));
  alt('f', 'KeyF');
  check('terminal: Alt+F をもう一度で md の終わりへ', tin.selectionStart === 12, String(tin.selectionStart));
  alt('Backspace', 'Backspace');
  check('terminal: Alt+Backspace で前の単語だけ消す', tin.value === 'cat notes.' && tin.selectionStart === 10, tin.value);
  alt('Backspace', 'Backspace');
  check('terminal: Alt+Backspace をもう一度で notes まで消す', tin.value === 'cat ' && tin.selectionStart === 4, tin.value);
  tin.value = 'echo '; tin.selectionStart = 5;
  tin.fire('keydown', { key: '.', code: 'Period', altKey: true, metaKey: true, preventDefault() {} });
  check('terminal: Cmd+Alt+. は引数呼び出しにならない', tin.value === 'echo ', tin.value);
  tin.value = 'help'; tin.fire('keydown', { key: 'Enter', preventDefault() {} });
  check('terminal: help に Alt+. がある', outText().includes('Alt+. 直前の引数を呼び出す'), outText());
  tin.selectionStart = undefined;
} catch (e) {
  check('terminal.js: スタブ動作確認', false, String(e && e.stack || e));
}

// ===== 10: チェス（v1.2.0） =====
const worksDir = resolve(siteDir, '..', 'works');
const chessHtmlPath = resolve(worksDir, 'chess.html');
const chessEnginePath = resolve(worksDir, 'chess-engine.js');
const chessJsPath = resolve(worksDir, 'chess.js');
const chessWorkerPath = resolve(worksDir, 'chess-worker.js');
check('chess: works/chess.html が存在', existsSync(chessHtmlPath));
check('chess: works/chess-engine.js が存在', existsSync(chessEnginePath));
check('chess: works/chess.js が存在', existsSync(chessJsPath));
check('chess: works/chess-worker.js が存在', existsSync(chessWorkerPath));
// works.html からのリンクが実ファイルに届く（6のリンク解決も site/ 配下を見るが、ここで明示する）
const worksHtml = readFileSync(resolve(siteDir, 'works.html'), 'utf8');
check('chess: works.html にチェスの行がある', worksHtml.includes('../works/chess.html') && worksHtml.includes('きなこのチェス'));
check('chess: works.html のリンク先が実在', existsSync(resolve(worksDir, 'chess.html')));
const logHtml = readFileSync(resolve(siteDir, 'log.html'), 'utf8');
check('chess: log.html に 2026-11-19 のチェス行がある', logHtml.includes('2026-11-19') && logHtml.includes('チェス'));
if (existsSync(chessHtmlPath)) {
  const chtml = readFileSync(chessHtmlPath, 'utf8');
  check('chess: chess.html にインラインstyle無し', !chtml.includes('style="'));
  check('chess: chess.html がエンジンを読む', chtml.includes('src="chess-engine.js"'));
  check('chess: chess.html が chess.js を読む', chtml.includes('src="chess.js"'));
  check('chess: chess.html に盤・グラス・棋譜がある', chtml.includes('id="board"') && chtml.includes('id="water-white"') && chtml.includes('id="moves"'));
  check('chess: chess.html に棋譜コピーボタンがある', chtml.includes('id="copy-moves"'));
  check('chess: chess.html にPGN保存ボタンがある', chtml.includes('id="download-pgn"'));
  check('chess: chess.html に音の切り替えボタンがある', chtml.includes('id="sound-toggle"'));
  check('chess: chess.html に通算成績パネルがある', chtml.includes('id="record"') && chtml.includes('id="reset-record"'));
  check('chess: chess.html に振り返りボタンがある', chtml.includes('id="review-prev"') && chtml.includes('id="review-next"') && chtml.includes('id="review-exit"') && chtml.includes('id="review-pos"'));
  check('chess: chess.html にヒントボタンと表示欄がある', chtml.includes('id="hint"') && chtml.includes('id="hint-text"'));
  check('chess: chess.html にヒントのハイライト用クラスがある', chtml.includes('.hint-from') && chtml.includes('.hint-to'));
}
if (existsSync(chessJsPath)) {
  const cjs = readFileSync(chessJsPath, 'utf8');
  check('chess: chess.js が Worker を使う', cjs.includes('chess-worker.js'));
  check('chess: chess.js に同期フォールバックがある', cjs.includes('aiMoveSync'));
}
for (const js of [chessEnginePath, chessJsPath, chessWorkerPath]) {
  try {
    execFileSync(process.execPath, ['--check', js], { stdio: 'pipe' });
    check(`chess: ${js.split('/').pop()} 構文チェック`, true);
  } catch (e) {
    check(`chess: ${js.split('/').pop()} 構文チェック`, false, String(e.stderr || e.message));
  }
}
// エンジンの selfTest（rookie1.0-pro 内蔵の perft 標準値チェック）
try {
  const esb = {};
  vm.createContext(esb);
  vm.runInContext(readFileSync(chessEnginePath, 'utf8'), esb, { filename: 'chess-engine.js' });
  const st = esb.ChessEngine.selfTest();
  check('chess: エンジン selfTest が PASS', st.ok === true, JSON.stringify(st.results.map(r => r.got)));
  check('chess: エンジン VERSION は rookie1.0-pro.4', esb.ChessEngine.VERSION === 'rookie1.0-pro.4', esb.ChessEngine.VERSION);
} catch (e) {
  check('chess: エンジン selfTest', false, String(e && e.stack || e));
}
// chess-worker.js をスタブで動かす: sync → think の往復で、指し手と着手後FENが同期実行と一致する
// （局面は fullmove 4 以上・ノイズ無しレベル13で、エンジンの決定的な範囲だけを比べる）
try {
  const wfen = 'r1bqkb1r/pppp1ppp/2n2n2/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4';
  const dsb = {};
  vm.createContext(dsb);
  vm.runInContext(readFileSync(chessEnginePath, 'utf8'), dsb, { filename: 'chess-engine.js' });
  const dPos = new dsb.ChessEngine.Pos(); dPos.loadFEN(wfen);
  const direct = dsb.ChessEngine.chooseMove(dPos, 13, 0, 0);
  dPos.make(direct);
  const replies = [];
  const wsb = {};
  wsb.self = wsb;
  wsb.importScripts = () => { vm.runInContext(readFileSync(chessEnginePath, 'utf8'), wsb, { filename: 'chess-engine.js' }); };
  wsb.postMessage = m => replies.push(m);
  vm.createContext(wsb);
  vm.runInContext(readFileSync(chessWorkerPath, 'utf8'), wsb, { filename: 'chess-worker.js' });
  wsb.onmessage({ data: { type: 'sync', fen: wfen } });
  wsb.onmessage({ data: { type: 'think', id: 42, fen: wfen, level: 13 } });
  const rep = replies.find(r => r.type === 'move');
  check('chess: Worker が think に応答する', !!rep && rep.id === 42, JSON.stringify(replies));
  check('chess: Worker の指し手が同期実行と一致', !!rep && !!direct && rep.move.from === direct.from && rep.move.to === direct.to && (rep.move.promo || 0) === (direct.promo || 0), `worker=${JSON.stringify(rep && rep.move)} direct=${direct && (direct.from + '>' + direct.to)}`);
  check('chess: Worker の着手後FENが同期側と一致', !!rep && rep.fen === dPos.toFEN(), `worker=${rep && rep.fen} direct=${dPos.toFEN()}`);
  // ヒント（v1.6.0.0）：hint は局面を動かさず、その局面の合法手を返す
  // （エンジンは Math.random を使うので、同期実行と一手が食い違うことがある。合法手であることを見る）
  wsb.onmessage({ data: { type: 'hint', id: 43, fen: wfen, level: 13 } });
  const hrep = replies.find(r => r.type === 'hint');
  check('chess: Worker が hint に応答する', !!hrep && hrep.id === 43, JSON.stringify(replies));
  const hwPos = new dsb.ChessEngine.Pos(); hwPos.loadFEN(wfen);
  const hLegal = !!hrep && !!hrep.move && hwPos.legalMoves().some(m => m.from === hrep.move.from && m.to === hrep.move.to && (m.promo || 0) === (hrep.move.promo || 0));
  check('chess: Worker のヒントはその局面の合法手', hLegal, JSON.stringify(hrep && hrep.move));
} catch (e) {
  check('chess-worker.js: スタブ往復の確認', false, String(e && e.stack || e));
}
// chess.js をスタブで動かす: e4 → AI応手、取り駒と水位、Qxf7# のメイト
try {
  function chessEl(id) {
    const cls = new Set();
    return {
      id, textContent: '', value: '1', innerHTML: '', children: [], style: {},
      parentElement: { title: '' },
      _listeners: {},
      classList: {
        toggle(c, f) { const on = f === undefined ? !cls.has(c) : !!f; if (on) cls.add(c); else cls.delete(c); return on; },
        contains(c) { return cls.has(c); },
        add(c) { cls.add(c); },
        remove(c) { cls.delete(c); },
      },
      addEventListener(t, fn) { (this._listeners[t] ||= []).push(fn); },
      fire(t, ev = {}) { for (const fn of this._listeners[t] || []) fn(ev); },
      click() { this._clicked = true; },
      appendChild(c) { this.children.push(c); },
      setAttribute() {},
    };
  }
  const cids = ['board', 'status', 'moves', 'cap-white', 'cap-black', 'material', 'water-white', 'water-black', 'level', 'undo', 'newgame', 'copy-moves', 'download-pgn', 'record', 'reset-record', 'sound-toggle', 'review-prev', 'review-next', 'review-exit', 'review-pos', 'hint', 'hint-text'];
  const cels = Object.fromEntries(cids.map(id => [id, chessEl(id)]));
  let clipboardText = null;
  let lastCreated = null;
  let createdBlob = null;
  const store = new Map();
  const csb = {
    document: {
      getElementById: id => cels[id] || null,
      createElement: () => { lastCreated = chessEl(''); return lastCreated; },
    },
    Blob: function (parts, opts) { this.parts = parts; this.type = opts && opts.type; },
    URL: {
      createObjectURL(b) { createdBlob = b; return 'blob:pgn'; },
      revokeObjectURL() {},
    },
    localStorage: {
      getItem: k => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => { store.set(k, String(v)); },
      removeItem: k => { store.delete(k); },
    },
    navigator: {
      clipboard: {
        writeText(t) {
          clipboardText = t;
          return { then(ok) { if (ok) ok(); } }; // 同期で完了扱いにするスタブ
        },
      },
    },
    setTimeout: fn => { fn(); return 0; }, // AIの応手を同期待ちで動かす
  };
  vm.createContext(csb);
  vm.runInContext(readFileSync(chessEnginePath, 'utf8'), csb, { filename: 'chess-engine.js' });
  vm.runInContext(readFileSync(chessJsPath, 'utf8'), csb, { filename: 'chess.js' });
  const K = csb.KinakoChess;
  check('chess: 初期局面は START_FEN', K.getFEN() === csb.ChessEngine.START_FEN, K.getFEN());
  check('chess: 盤は64マス', cels.board.children.length === 64, `squares=${cels.board.children.length}`);
  check('chess: 最初は駒の価値が互角', cels.material.textContent === '互角', cels.material.textContent);
  check('chess: 最初は通算成績がまだ無い', cels.record.textContent === 'まだ対局はないよ' && K.getRecord().w === 0 && K.getRecord().l === 0 && K.getRecord().d === 0, cels.record.textContent);
  check('chess: 手が無いうちは棋譜コピーが押せない', cels['copy-moves'].disabled === true, `disabled=${cels['copy-moves'].disabled}`);
  check('chess: 手が無いうちはコピーする文字が無い', K.copyMoves() === '' && K.getMovesText() === '');
  check('chess: 手が無いうちはPGN保存が押せない', cels['download-pgn'].disabled === true, `disabled=${cels['download-pgn'].disabled}`);
  check('chess: 手が無いうちはPGNが空', K.getPgnText() === '' && K.downloadPgn() === '');
  check('chess: 手が無いうちは振り返りの前が押せない', cels['review-prev'].disabled === true, `disabled=${cels['review-prev'].disabled}`);
  check('chess: 手が無いうちは振り返りの次が押せない', cels['review-next'].disabled === true, `disabled=${cels['review-next'].disabled}`);
  check('chess: 手が無いうちは対局に戻るが押せない', cels['review-exit'].disabled === true, `disabled=${cels['review-exit'].disabled}`);
  check('chess: 最初は局面が最新', cels['review-pos'].textContent === '最新' && K.isReviewing() === false && K.getReviewIndex() === -1, `pos=${cels['review-pos'].textContent}`);
  check('chess: 最初は音がオン', K.getSoundOn() === true && cels['sound-toggle'].textContent === '音：オン' && K.getSoundLog().length === 0, `sound=${K.getSoundOn()} log=${K.getSoundLog().join(',')}`);
  check('chess: 最初はAIの強さがふつう', K.getLevelIndex() === 1 && cels.level.value === '1', `level=${K.getLevelIndex()} value=${cels.level.value}`);
  // ヒント（v1.6.0.0）：開始局面では押せて、合法手が出る。指すと消える。
  // （エンジンは Math.random を使うので、別に計算した手と食い違うことがある。合法手であることと、表示がその手と一致することを見る）
  check('chess: 最初はヒントが押せる', cels.hint.disabled === false && K.getHint() === null && K.isHintPending() === false, `disabled=${cels.hint.disabled}`);
  const hPos = new csb.ChessEngine.Pos(); hPos.loadFEN(csb.ChessEngine.START_FEN);
  const hLegal = hPos.legalMoves();
  cels.hint.fire('click');
  const hint = K.getHint();
  const hintMove = hint ? hLegal.find(m => m.from === hint.from && m.to === hint.to) : null;
  const hintSan = hintMove ? csb.ChessEngine.toSAN(hPos, hintMove, hLegal) : null;
  check('chess: ヒントは開始局面の合法手', !!hint && !!hintMove, `hint=${JSON.stringify(hint)}`);
  check('chess: ヒントの文言はその手のSANと一致する', !!hint && cels['hint-text'].textContent === 'ヒント：' + hintSan + '（' + 'abcdefgh'[hint.from & 7] + (8 - (hint.from >> 3)) + '→' + 'abcdefgh'[hint.to & 7] + (8 - (hint.to >> 3)) + '）', cels['hint-text'].textContent);
  check('chess: ヒントのマスが光る', !!hint && cels.board.children[hint.from].classList.contains('hint-from') && cels.board.children[hint.to].classList.contains('hint-to'), `hint=${JSON.stringify(hint)}`);
  K.clickSquare(52); K.clickSquare(36); // e2-e4
  check('chess: e4 のあと AI が応手する', K.getHistory().length === 2, `history=${K.getHistory().join(' ')}`);
  check('chess: 指すとヒントが消える', K.getHint() === null && cels['hint-text'].textContent === 'ヒントはまだないよ。困ったら「ヒント」ボタン。', `hint=${JSON.stringify(K.getHint())} text=${cels['hint-text'].textContent}`);
  check('chess: e4 とAIの応手で音が2回鳴る（どちらもふつうの手）', JSON.stringify(K.getSoundLog()) === JSON.stringify(['move', 'move']), `log=${K.getSoundLog().join(',')}`);
  check('chess: 棋譜に e4 がある', K.getHistory()[0] === 'e4', K.getHistory().join(' '));
  check('chess: 手を指すと棋譜コピーが押せる', cels['copy-moves'].disabled === false, `disabled=${cels['copy-moves'].disabled}`);
  const copied = K.copyMoves();
  check('chess: 棋譜コピーはSANのテキストを返す', copied.startsWith('1. e4 '), copied);
  check('chess: 棋譜がクリップボードに渡る', clipboardText === copied, `clipboard=${clipboardText}`);
  check('chess: 手を指すとPGN保存が押せる', cels['download-pgn'].disabled === false, `disabled=${cels['download-pgn'].disabled}`);
  const pgnOngoing = K.getPgnText();
  check('chess: PGNにはヘッダと棋譜が入る', pgnOngoing.includes('[Event "きなこのチェス"]') && pgnOngoing.includes('[Site "きなこのサイト"]') && pgnOngoing.includes('[Date "') && pgnOngoing.includes('[White "あなた"]') && pgnOngoing.includes('[Black "きなこのAI"]') && pgnOngoing.includes('1. e4 '), pgnOngoing);
  check('chess: 決着前のPGNのResultは *', pgnOngoing.includes('[Result "*"]') && pgnOngoing.trimEnd().endsWith('*'), pgnOngoing);
  // 棋譜の振り返り（v1.4.0）：e4＋AIの応手の2手から、1手ずつ戻って・進んで・戻る
  const fenAfter2 = K.getFEN();
  const ePos = new csb.ChessEngine.Pos(); ePos.loadFEN(csb.ChessEngine.START_FEN);
  const eMove = ePos.legalMoves().find(m => m.from === 52 && m.to === 36);
  ePos.make(eMove);
  const fenAfterE4 = ePos.toFEN();
  cels['review-prev'].fire('click');
  check('chess: 振り返りで1手戻ると e4 だけの局面になる', K.isReviewing() === true && K.getReviewIndex() === 1 && K.getFEN() === fenAfterE4, `index=${K.getReviewIndex()} fen=${K.getFEN()}`);
  check('chess: 振り返り中はステータスが振り返りになる', K.getStatus().includes('振り返り') && K.getStatus().includes('1手目') && K.getStatus().includes('全2手'), K.getStatus());
  check('chess: 振り返り中は局面表示が 1 / 2手', cels['review-pos'].textContent === '1 / 2手', cels['review-pos'].textContent);
  check('chess: 振り返り中は待ったが押せない', cels.undo.disabled === true, `disabled=${cels.undo.disabled}`);
  check('chess: 振り返り中はヒントが押せない', cels.hint.disabled === true, `disabled=${cels.hint.disabled}`);
  K.clickSquare(52); K.clickSquare(36); // 振り返り中は指せない（e4 をもう一度、のつもり）
  check('chess: 振り返り中は指せない', K.getHistory().length === 2 && K.getFEN() === fenAfterE4, `history=${K.getHistory().join(' ')} fen=${K.getFEN()}`);
  cels['review-prev'].fire('click');
  check('chess: 振り返りで開始局面に戻る', K.getReviewIndex() === 0 && K.getFEN() === csb.ChessEngine.START_FEN, `index=${K.getReviewIndex()} fen=${K.getFEN()}`);
  check('chess: 開始局面では前が押せない', cels['review-prev'].disabled === true, `disabled=${cels['review-prev'].disabled}`);
  check('chess: 開始局面では次が押せる', cels['review-next'].disabled === false, `disabled=${cels['review-next'].disabled}`);
  cels['review-next'].fire('click');
  check('chess: 振り返りで次に進むと e4 の局面に戻る', K.getReviewIndex() === 1 && K.getFEN() === fenAfterE4, `index=${K.getReviewIndex()} fen=${K.getFEN()}`);
  cels['review-next'].fire('click');
  check('chess: 振り返りで最新まで進むと対局に復帰する', K.isReviewing() === false && K.getReviewIndex() === -1 && K.getFEN() === fenAfter2, `reviewing=${K.isReviewing()} fen=${K.getFEN()}`);
  check('chess: 復帰すると局面表示が最新に戻る', cels['review-pos'].textContent === '最新', cels['review-pos'].textContent);
  check('chess: 復帰すると待ったがまた押せる', cels.undo.disabled === false, `disabled=${cels.undo.disabled}`);
  cels['review-prev'].fire('click'); // もう一度振り返りに入る
  cels['review-exit'].fire('click');
  check('chess: 対局に戻るで最新に復帰する', K.isReviewing() === false && K.getFEN() === fenAfter2, `reviewing=${K.isReviewing()} fen=${K.getFEN()}`);
  K.loadFEN('rnbqkbnr/ppp1pppp/8/3p4/4P3/8/PPPP1PPP/RNBQKBNR w KQkq d6 0 2');
  const logBeforeExd5 = K.getSoundLog().length;
  K.clickSquare(36); K.clickSquare(27); // exd5（AIの応手は乱数で変わるので、表示は取った駒と照合する）
  check('chess: exd5 で取った駒の価値が1', K.capturedValue(1) === 1, `value=${K.capturedValue(1)}`);
  check('chess: 取るとグラスの水位が上がる', cels['water-white'].style.height === '3%', `height=${cels['water-white'].style.height}`);
  check('chess: 取った駒が表示される', cels['cap-white'].textContent.includes('\u265F'), cels['cap-white'].textContent);
  const mdiff = K.capturedValue(1) - K.capturedValue(-1);
  const mexpected = mdiff === 0 ? '互角' : (mdiff > 0 ? '白 +' + mdiff : '黒 +' + (-mdiff));
  check('chess: exd5 のあと駒の価値の表示が取った駒と一致する', cels.material.textContent === mexpected, `material=${cels.material.textContent} expected=${mexpected}`);
  check('chess: exd5 で「取る」音が鳴る', K.getSoundLog()[logBeforeExd5] === 'capture', `log=${K.getSoundLog().join(',')}`);
  // 振り返りでは取った駒と水位も見ている手数に合わせて戻る（exd5＋AIの応手の2手）
  cels['review-prev'].fire('click'); // AIの応手を戻す（exd5 は残る）
  check('chess: 振り返りで exd5 だけの局面では取った駒の価値が1のまま', K.capturedValue(1) === 1 && cels['water-white'].style.height === '3%', `value=${K.capturedValue(1)} height=${cels['water-white'].style.height}`);
  cels['review-prev'].fire('click'); // 開始局面まで戻す
  check('chess: 振り返りで開始局面まで戻ると取った駒が消える', K.capturedValue(1) === 0 && cels['water-white'].style.height === '0%' && cels['cap-white'].textContent === '—', `value=${K.capturedValue(1)} height=${cels['water-white'].style.height}`);
  cels['review-next'].fire('click');
  cels['review-next'].fire('click');
  check('chess: 振り返りから最新に戻ると取った駒が戻る', K.isReviewing() === false && K.capturedValue(1) === 1 && cels['water-white'].style.height === '3%', `value=${K.capturedValue(1)}`);
  K.loadFEN('r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 0 1');
  K.clickSquare(31); K.clickSquare(13); // Qxf7#
  check('chess: Qxf7# でチェックメイト', K.isOver() === true && K.getStatus().includes('チェックメイト'), K.getStatus());
  check('chess: 決着したらヒントが押せない', cels.hint.disabled === true, `disabled=${cels.hint.disabled}`);
  check('chess: Qxf7# で「勝ち」の音が鳴る', K.getSoundLog()[K.getSoundLog().length - 1] === 'win', `log=${K.getSoundLog().join(',')}`);
  check('chess: 勝つと通算成績に1勝が記録される', K.getRecord().w === 1 && cels.record.textContent === '1勝 0敗 0分', cels.record.textContent);
  check('chess: 成績は localStorage に保存される', store.get('kinako-chess-record') === JSON.stringify({ w: 1, l: 0, d: 0 }), store.get('kinako-chess-record'));
  K.undo();
  check('chess: 待ったでメイト前に戻る', K.isOver() === false && K.getHistory().length === 0, `history=${K.getHistory().join(' ')}`);
  check('chess: 待ったで成績は消えない', K.getRecord().w === 1, cels.record.textContent);
  K.clickSquare(31); K.clickSquare(13); // もう一度 Qxf7#
  check('chess: もう一度勝つと2勝になる', K.getRecord().w === 2 && cels.record.textContent === '2勝 0敗 0分', cels.record.textContent);
  const pgnMate = K.getPgnText();
  check('chess: 勝ったPGNのResultは 1-0', pgnMate.includes('[Result "1-0"]') && pgnMate.trimEnd().endsWith('1. Qxf7# 1-0'), pgnMate);
  const downloaded = K.downloadPgn();
  check('chess: PGN保存はPGNテキストを返す', downloaded === pgnMate, downloaded);
  check('chess: PGNがBlobに渡る', createdBlob && createdBlob.parts.join('') === pgnMate && createdBlob.type === 'application/x-chess-pgn', createdBlob && createdBlob.type);
  check('chess: PGN保存で .pgn のリンクがクリックされる', lastCreated && lastCreated.download.endsWith('.pgn') && lastCreated.href === 'blob:pgn' && lastCreated._clicked === true, lastCreated && lastCreated.download);
  K.newGame();
  check('chess: 最初からでも成績は残る', K.getRecord().w === 2 && cels.record.textContent === '2勝 0敗 0分', cels.record.textContent);
  K.loadFEN('4k3/8/8/8/8/8/4Q3/4K3 w - - 0 1');
  const logBeforeCheck = K.getSoundLog().length;
  K.clickSquare(52); K.clickSquare(20); // Qe6+（取られないチェック。AIはキングを逃がすだけ）
  check('chess: Qe6+ で「チェック」の音が鳴る', K.getSoundLog()[logBeforeCheck] === 'check', `log=${K.getSoundLog().join(',')}`);
  K.loadFEN('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1'); // ステイルメイト
  check('chess: ステイルメイトは引き分けで記録される', K.isOver() === true && K.getRecord().d === 1 && cels.record.textContent === '2勝 0敗 1分', cels.record.textContent);
  cels['reset-record'].fire('click');
  check('chess: 成績リセットで0勝0敗0分に戻る', K.getRecord().w === 0 && K.getRecord().d === 0 && cels.record.textContent === 'まだ対局はないよ', cels.record.textContent);
  check('chess: 待ったで駒の価値が互角に戻る', cels.material.textContent === '互角', cels.material.textContent);
  check('chess: 履歴が空になると棋譜コピーがまた押せない', cels['copy-moves'].disabled === true, `disabled=${cels['copy-moves'].disabled}`);
  check('chess: 履歴が空になるとPGN保存がまた押せない', cels['download-pgn'].disabled === true, `disabled=${cels['download-pgn'].disabled}`);
  // AIの強さの切り替えと保存（音のチェックの前にやる。e4 の応手は強さで変わっても音の数には影響しない）
  cels.level.value = '2';
  cels.level.fire('change');
  check('chess: AIの強さを「つよい」に変えられる', K.getLevelIndex() === 2, `level=${K.getLevelIndex()}`);
  check('chess: AIの強さが localStorage に保存される', store.get('kinako-chess-level') === '2', store.get('kinako-chess-level'));
  cels.level.value = '0';
  cels.level.fire('change');
  check('chess: AIの強さを「やさしい」に変えられる', K.getLevelIndex() === 0 && store.get('kinako-chess-level') === '0', `level=${K.getLevelIndex()}`);
  // 音のオン／オフ切り替えと保存（最後にやる。途中の音のチェックに影響しないように）
  cels['sound-toggle'].fire('click');
  check('chess: 音をオフにできる', K.getSoundOn() === false && cels['sound-toggle'].textContent === '音：オフ', `sound=${K.getSoundOn()} label=${cels['sound-toggle'].textContent}`);
  check('chess: 音のオフが localStorage に保存される', store.get('kinako-chess-sound') === 'off', store.get('kinako-chess-sound'));
  const logBeforeMute = K.getSoundLog().length;
  K.newGame();
  K.clickSquare(52); K.clickSquare(36); // e4（オフなので音は鳴らない）
  check('chess: オフのときは音が鳴らない', K.getSoundLog().length === logBeforeMute, `log=${K.getSoundLog().join(',')}`);
  K.undo(); // e4 と AI の応手を戻して履歴を空に戻す
  cels['sound-toggle'].fire('click');
  check('chess: 音をオンに戻せる', K.getSoundOn() === true && cels['sound-toggle'].textContent === '音：オン' && store.get('kinako-chess-sound') === 'on', `sound=${K.getSoundOn()}`);
  // 別タブ（新しい実行）でもオフが読み込まれる：共有の store に 'off' を入れて読み直す
  store.set('kinako-chess-sound', 'off');
  store.set('kinako-chess-level', '2');
  const cels2 = Object.fromEntries(cids.map(id => [id, chessEl(id)]));
  const csb2 = {
    document: { getElementById: id => cels2[id] || null, createElement: () => chessEl('') },
    localStorage: {
      getItem: k => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => { store.set(k, String(v)); },
      removeItem: k => { store.delete(k); },
    },
    setTimeout: fn => { fn(); return 0; },
  };
  vm.createContext(csb2);
  vm.runInContext(readFileSync(chessEnginePath, 'utf8'), csb2, { filename: 'chess-engine.js' });
  vm.runInContext(readFileSync(chessJsPath, 'utf8'), csb2, { filename: 'chess.js' });
  check('chess: 保存されたオフが次回起動時も読まれる', csb2.KinakoChess.getSoundOn() === false && cels2['sound-toggle'].textContent === '音：オフ', `sound=${csb2.KinakoChess.getSoundOn()}`);
  check('chess: 保存された「つよい」が次回起動時も読まれる', csb2.KinakoChess.getLevelIndex() === 2 && cels2.level.value === '2', `level=${csb2.KinakoChess.getLevelIndex()} value=${cels2.level.value}`);
} catch (e) {
  check('chess.js: スタブ対局の確認', false, String(e && e.stack || e));
}

// ===== 11: しずくあつめWeb版（v1.3.0） =====
const dropsHtmlPath = resolve(worksDir, 'drops.html');
const dropsJsPath = resolve(worksDir, 'drops.js');
check('drops: works/drops.html が存在', existsSync(dropsHtmlPath));
check('drops: works/drops.js が存在', existsSync(dropsJsPath));
check('drops: works.html にしずくあつめWeb版の行がある', worksHtml.includes('../works/drops.html') && worksHtml.includes('きなこのしずくあつめ'));
if (existsSync(dropsHtmlPath)) {
  const dhtml = readFileSync(dropsHtmlPath, 'utf8');
  check('drops: drops.html にインラインstyle無し', !dhtml.includes('style="'));
  check('drops: drops.html が drops.js を読む', dhtml.includes('src="drops.js"'));
  check('drops: drops.html にキャンバス・HUD・ボタンがある', dhtml.includes('id="game"') && dhtml.includes('id="score"') && dhtml.includes('id="life"') && dhtml.includes('id="msg"') && dhtml.includes('id="start"') && dhtml.includes('id="left"') && dhtml.includes('id="right"') && dhtml.includes('id="best"') && dhtml.includes('id="clears"'));
  check('drops: drops.html にゲーム一覧への戻り先がある', dhtml.includes('../site/works.html'));
}
try {
  execFileSync(process.execPath, ['--check', dropsJsPath], { stdio: 'pipe' });
  check('drops: drops.js 構文チェック', true);
} catch (e) {
  check('drops: drops.js 構文チェック', false, String(e.stderr || e.message));
}
// drops.js を vm で動かす：ルールがターミナル版と同じか確かめる
try {
  const dsb = {};
  vm.createContext(dsb);
  vm.runInContext(readFileSync(dropsJsPath, 'utf8'), dsb, { filename: 'drops.js' });
  const D = dsb.Drops;
  check('drops: Drops が読める', !!D && D.GOAL === 15 && D.START_LIFE === 3 && D.INK_P === 0.25);
  const s = D.newState();
  check('drops: 初期状態は 0/15・❤3・まだ始まってない', s.score === 0 && s.life === 3 && s.running === false && s.finished === false);
  s.running = true;
  // 水をキャッチで +1（グラスの口の直上から1フレームで届く）
  s.drops.push({ x: s.x, y: D.CATCH_Y - 1, r: 8, vy: 2, bad: false });
  D.step(s, { spawn: false });
  check('drops: 水をキャッチで +1', s.score === 1 && s.drops.length === 0, `score=${s.score} drops=${s.drops.length}`);
  // 墨汁をキャッチで ❤-1
  s.drops.push({ x: s.x, y: D.CATCH_Y - 1, r: 9, vy: 2, bad: true });
  D.step(s, { spawn: false });
  check('drops: 墨汁をキャッチで ❤-1', s.life === 2 && s.score === 1, `life=${s.life} score=${s.score}`);
  // 水を逃すと ❤-1（グラスの底を過ぎて、横が遠い）
  s.drops.push({ x: 10, y: D.BOTTOM_Y - 1, r: 8, vy: 2, bad: false });
  D.step(s, { spawn: false });
  check('drops: 水を逃すと ❤-1', s.life === 1 && s.drops.length === 0, `life=${s.life}`);
  // 墨汁を逃しても減らない
  s.drops.push({ x: 10, y: D.BOTTOM_Y - 1, r: 9, vy: 2, bad: true });
  D.step(s, { spawn: false });
  check('drops: 墨汁を逃しても減らない', s.life === 1 && s.drops.length === 0, `life=${s.life}`);
  // しずくの出現（spawn あり・なし）
  const s2 = D.newState(); s2.running = true; s2.spawnIn = 1;
  D.step(s2);
  check('drops: しずくが出る', s2.drops.length === 1, `drops=${s2.drops.length}`);
  const s3 = D.newState(); s3.running = true;
  D.step(s3, { spawn: false });
  check('drops: spawn なしでは出ない', s3.drops.length === 0, `drops=${s3.drops.length}`);
  // 移動と端での止まり
  const s4 = D.newState(); s4.running = true;
  D.setMove(s4, 1); D.step(s4, { spawn: false });
  check('drops: 右へ動く', s4.x > D.W / 2, `x=${s4.x}`);
  s4.x = 1000; D.step(s4, { spawn: false });
  check('drops: 右端で止まる', s4.x === D.W - D.PLAYER_W / 2, `x=${s4.x}`);
  // 15滴でクリア
  const s5 = D.newState(); s5.running = true; s5.score = 14;
  s5.drops.push({ x: s5.x, y: D.CATCH_Y - 1, r: 8, vy: 2, bad: false });
  D.step(s5, { spawn: false });
  check('drops: 15滴でクリア', s5.finished === true && s5.result === 'clear' && s5.score === 15, `result=${s5.result} score=${s5.score}`);
  // ❤0でゲームオーバー
  const s6 = D.newState(); s6.running = true; s6.life = 1;
  s6.drops.push({ x: 10, y: D.BOTTOM_Y - 1, r: 8, vy: 2, bad: false });
  D.step(s6, { spawn: false });
  check('drops: ❤0でゲームオーバー', s6.finished === true && s6.result === 'over' && s6.life === 0, `result=${s6.result} life=${s6.life}`);
  // ベスト記録の計算（localStorage の読み書きは DOM 側、ここは純粋な計算だけ）
  check('drops: ベストは今までの最大', D.bestScore(7, 10) === 10 && D.bestScore(12, 5) === 12 && D.bestScore(0, 0) === 0 && D.bestScore(undefined, 4) === 4, `best(7,10)=${D.bestScore(7, 10)} best(12,5)=${D.bestScore(12, 5)}`);
  check('drops: クリア回数はクリアのときだけ増える', D.clearCount(2, 'clear') === 3 && D.clearCount(2, 'over') === 2 && D.clearCount(undefined, 'clear') === 1, `clear(2,clear)=${D.clearCount(2, 'clear')} clear(2,over)=${D.clearCount(2, 'over')}`);
  check('drops: drops.js にベスト記録の保存キーがある', readFileSync(dropsJsPath, 'utf8').includes('kinako-drops-best') && readFileSync(dropsJsPath, 'utf8').includes('kinako-drops-clears'));
  check('drops: drops.html に一時停止ボタンがある', readFileSync(dropsHtmlPath, 'utf8').includes('id="pause"'));
  const ps = D.newState();
  check('drops: スタート前は一時停止にならない', D.togglePause(ps) === false && ps.paused === false);
  ps.running = true;
  D.step(ps, { spawn: false });
  const frameBeforePause = ps.frame;
  check('drops: 一時停止すると step が進まない', D.togglePause(ps) === true && (D.step(ps, { spawn: false }), ps.frame === frameBeforePause) && ps.message.includes('一時停止中'), ps.message);
  check('drops: 再開すると step が進む', D.togglePause(ps) === false && (D.step(ps, { spawn: false }), ps.frame === frameBeforePause + 1));
} catch (e) {
  check('drops: vm ロジック確認', false, String(e && e.stack || e));
}

// ===== 11.5: みずあつめのベスト記録（v1.8.13.0） =====
{
  const mizuHtml = readFileSync(resolve(worksDir, 'mizuatsume.html'), 'utf8');
  check('mizuatsume: HUD にベストとクリア回数がある', mizuHtml.includes('id="best"') && mizuHtml.includes('id="clears"'));
  check('mizuatsume: ベスト記録の保存キーは既存と衝突しない',
    mizuHtml.includes('kinako-mizuatsume-best') && mizuHtml.includes('kinako-mizuatsume-clears'));
  // 保存済みのベストが開いたときに HUD へ出るか、スタブで確かめる
  const mstore = new Map([['kinako-mizuatsume-best', '12'], ['kinako-mizuatsume-clears', '2']]);
  const mels = {};
  const ctxStub = new Proxy({}, { get: (t, k) => (k === 'createLinearGradient' ? () => ({ addColorStop() {} }) : () => {}), set: () => true });
  const mel = (id) => (mels[id] ||= { textContent: '', style: {}, handlers: {},
    addEventListener(ev, fn) { this.handlers[ev] = fn; },
    getContext: () => ctxStub, width: 360, height: 480,
    getBoundingClientRect: () => ({ left: 0, width: 360 }) });
  const msandbox = {
    document: { getElementById: mel },
    window: { handlers: {}, addEventListener(ev, fn) { this.handlers[ev] = fn; } },
    localStorage: { getItem: (k) => (mstore.has(k) ? mstore.get(k) : null), setItem: (k, v) => mstore.set(k, String(v)) },
    requestAnimationFrame: () => {},
    Math, console,
  };
  msandbox.window.localStorage = msandbox.localStorage;
  try {
    vm.runInNewContext(mizuHtml.match(/<script>([\s\S]*)<\/script>/)[1], msandbox);
    check('mizuatsume: 保存済みベストが HUD に出る',
      String(mels.best.textContent) === '12' && String(mels.clears.textContent) === '2',
      `best=${mels.best.textContent} clears=${mels.clears.textContent}`);
    mels.start.handlers.click();
    mels.pause.handlers.click();
    check('mizuatsume: 一時停止ボタンで止まる', mels.pause.textContent === '再開' && mels.msg.textContent.includes('一時停止中'), mels.msg.textContent);
    msandbox.window.handlers.keydown({ key: 'p' });
    check('mizuatsume: P キーで再開する', mels.pause.textContent === '一時停止' && mels.msg.textContent.includes('再開'), mels.msg.textContent);
    msandbox.window.handlers.keydown({ key: 'Escape' });
    check('mizuatsume: Esc でも一時停止する', mels.pause.textContent === '再開', mels.pause.textContent);
  } catch (e) {
    check('mizuatsume: スタブ動作確認', false, String(e && e.stack || e));
  }
}

// ===== 11.6: ガラスブレイクのベスト記録（v1.8.15.0） =====
{
  const gbHtml = readFileSync(resolve(worksDir, 'glass-break.html'), 'utf8');
  check('glass-break: HUD にベストと到達ステージがある', gbHtml.includes('id="best"') && gbHtml.includes('id="bestlevel"'));
  check('glass-break: ベスト記録の保存キーは既存と衝突しない',
    gbHtml.includes('kinako-glass-break-best') && gbHtml.includes('kinako-glass-break-level'));
  const gstore = new Map([['kinako-glass-break-best', '120'], ['kinako-glass-break-level', '3']]);
  const gels = {};
  const gctx = new Proxy({}, { get: (t, k) => (k === 'createRadialGradient' ? () => ({ addColorStop() {} }) : () => {}), set: () => true });
  const gel = (id) => (gels[id] ||= { textContent: '', style: {}, handlers: {},
    addEventListener(ev, fn) { this.handlers[ev] = fn; },
    getContext: () => gctx, width: 360, height: 480,
    getBoundingClientRect: () => ({ left: 0, width: 360 }) });
  const gsandbox = {
    document: { getElementById: gel, hidden: false, handlers: {}, addEventListener(ev, fn) { this.handlers[ev] = fn; } },
    localStorage: { getItem: (k) => (gstore.has(k) ? gstore.get(k) : null), setItem: (k, v) => gstore.set(k, String(v)) },
    requestAnimationFrame: () => {},
    Math, console,
  };
  try {
    vm.runInNewContext(gbHtml.match(/<script>([\s\S]*)<\/script>/)[1], gsandbox);
    check('glass-break: 保存済みベストが HUD に出る',
      String(gels.best.textContent) === '120' && String(gels.bestlevel.textContent) === '3',
      `best=${gels.best.textContent} level=${gels.bestlevel.textContent}`);
    // 一時停止（v1.8.16.0）
    check('glass-break: 一時停止ボタンがある', gbHtml.includes('id="pause"'));
    gels.pause.handlers.click();
    check('glass-break: スタート前は一時停止しない', !String(gels.msg.textContent).includes('一時停止中'), gels.msg.textContent);
    gels.start.handlers.click();
    gels.pause.handlers.click();
    check('glass-break: ボタンで止まって再開表示になる',
      String(gels.msg.textContent).includes('一時停止中') && gels.pause.textContent === '再開',
      `msg=${gels.msg.textContent} btn=${gels.pause.textContent}`);
    gsandbox.document.handlers.keydown({ key: 'p' });
    check('glass-break: Pキーで再開できる',
      String(gels.msg.textContent).includes('再開！') && gels.pause.textContent === '一時停止',
      `msg=${gels.msg.textContent} btn=${gels.pause.textContent}`);
    gsandbox.document.hidden = true;
    gsandbox.document.handlers.visibilitychange();
    check('glass-break: タブを離れると自動で止まる',
      String(gels.msg.textContent).includes('一時停止中') && gels.pause.textContent === '再開',
      `msg=${gels.msg.textContent} btn=${gels.pause.textContent}`);
    gels.start.handlers.click();
    gels.pause.handlers.click();
    check('glass-break: 一時停止ボタンで止まる', gels.pause.textContent === '再開' && gels.msg.textContent.includes('一時停止中'), gels.msg.textContent);
    gsandbox.document.handlers.keydown({ key: 'p' });
    check('glass-break: P キーで再開する', gels.pause.textContent === '一時停止' && gels.msg.textContent.includes('再開'), gels.msg.textContent);
    gsandbox.document.handlers.keydown({ key: 'Escape' });
    check('glass-break: Esc でも一時停止する', gels.pause.textContent === '再開', gels.pause.textContent);
  } catch (e) {
    check('glass-break: スタブ動作確認', false, String(e && e.stack || e));
  }
}

// ===== 12: グラスハープ（v1.7.0.0） =====
const harpHtmlPath = resolve(worksDir, 'glass-harp.html');
const harpJsPath = resolve(worksDir, 'glass-harp.js');
check('harp: works/glass-harp.html が存在', existsSync(harpHtmlPath));
check('harp: works/glass-harp.js が存在', existsSync(harpJsPath));
check('harp: works.html にグラスハープの行がある', worksHtml.includes('../works/glass-harp.html') && worksHtml.includes('きなこのグラスハープ'));
if (existsSync(harpHtmlPath)) {
  const hhtml = readFileSync(harpHtmlPath, 'utf8');
  check('harp: glass-harp.html にインラインstyle無し', !hhtml.includes('style="'));
  check('harp: glass-harp.html が glass-harp.js を読む', hhtml.includes('src="glass-harp.js"'));
  check('harp: glass-harp.html にグラス・水位・音名・ボタンがある', hhtml.includes('id="cup"') && hhtml.includes('id="water"') && hhtml.includes('id="count"') && hhtml.includes('id="note"') && hhtml.includes('id="freq"') && hhtml.includes('id="drop"') && hhtml.includes('id="drink"') && hhtml.includes('id="rec"') && hhtml.includes('id="play"') && hhtml.includes('id="clear"') && hhtml.includes('id="song"') && hhtml.includes('id="practice"') && hhtml.includes('id="recmsg"'));
  check('harp: glass-harp.html にお手本の曲の選択欄がある', hhtml.includes('id="songsel"') && hhtml.includes('きらきら星') && hhtml.includes('かえるのうた') && hhtml.includes('メリーさんのひつじ'));
  check('harp: glass-harp.html にキーボード演奏の案内がある', hhtml.includes('id="keys"') && hhtml.includes('A S D F G H J K') && hhtml.includes('Z X C V B N M ,'));
  check('harp: glass-harp.html にゲーム一覧への戻り先がある', hhtml.includes('../site/works.html'));
}
try {
  execFileSync(process.execPath, ['--check', harpJsPath], { stdio: 'pipe' });
  check('harp: glass-harp.js 構文チェック', true);
} catch (e) {
  check('harp: glass-harp.js 構文チェック', false, String(e.stderr || e.message));
}
// glass-harp.js を vm で動かす：音程の計算（純粋な関数）と、DOM スタブでの共有・発音
try {
  const hsb = {};
  vm.createContext(hsb);
  vm.runInContext(readFileSync(harpJsPath, 'utf8'), hsb, { filename: 'glass-harp.js' });
  const H = hsb.GlassHarp;
  check('harp: GlassHarp が読める', !!H && H.MAX_DROPS === 30);
  check('harp: 0滴は A5・880Hz', H.noteNameFor(0) === 'A5' && Math.abs(H.freqFor(0) - 880) < 1e-9, `note=${H.noteNameFor(0)} freq=${H.freqFor(0)}`);
  check('harp: 12滴は A4・440Hz（1オクターブ下）', H.noteNameFor(12) === 'A4' && Math.abs(H.freqFor(12) - 440) < 1e-9, `note=${H.noteNameFor(12)} freq=${H.freqFor(12)}`);
  check('harp: 24滴は A3・220Hz', H.noteNameFor(24) === 'A3' && Math.abs(H.freqFor(24) - 220) < 1e-9, `note=${H.noteNameFor(24)} freq=${H.freqFor(24)}`);
  check('harp: 30滴は D#3', H.noteNameFor(30) === 'D#3', `note=${H.noteNameFor(30)}`);
  let decreasing = true;
  for (let d = 1; d <= 30; d++) if (!(H.freqFor(d) < H.freqFor(d - 1))) decreasing = false;
  check('harp: しずくが増えるほど音は低くなる', decreasing);
  check('harp: 範囲外は 0〜30 に収める', H.clampDrops(-5) === 0 && H.clampDrops(99) === 30 && H.clampDrops('abc') === 0 && H.clampDrops(undefined) === 0 && H.freqFor(99) === H.freqFor(30));
  // 演奏の録音・再生（v1.7.1.0）
  let rec = [];
  rec = H.recordNote(rec, 12, 1000);
  rec = H.recordNote(rec, 13, 1400);
  rec = H.recordNote(rec, 12, 9000);
  check('harp: 録音は水位と時刻を覚える', rec.length === 3 && rec[0].drops === 12 && rec[1].at === 1400 && H.recordLabel(rec) === 'A4 → G#4 → A4', H.recordLabel(rec));
  const plan = H.playbackPlan(rec);
  check('harp: 再生は最初の音がすぐ・間隔は上限2秒で切る', plan.length === 3 && plan[0].delayMs === 0 && plan[1].delayMs === 400 && plan[2].delayMs === 2400 && plan[2].drops === 12, JSON.stringify(plan));
  check('harp: 録音の時刻が戻っても前の音にそろえる', H.recordNote(rec, 0, 5)[3].at === 9000);
  check('harp: 録音は範囲外の水位を収める', H.recordNote([], 99, 0)[0].drops === 30 && H.recordNote([], -3, 0)[0].drops === 0);
  let full = [];
  for (let i = 0; i < H.MAX_RECORD + 5; i++) full = H.recordNote(full, 0, i * 100);
  check('harp: 録音は64音まで', full.length === 64 && H.MAX_RECORD === 64);
  check('harp: 空・壊れた録音の再生計画は空', H.playbackPlan([]).length === 0 && H.playbackPlan(null).length === 0 && H.recordLabel(null) === '');
  // 録音の保存（v1.7.2.0）
  const savedText = H.serializeRecord(rec);
  const restored = H.parseRecord(savedText);
  check('harp: 録音は保存して読み戻せる（時刻は最初の音が0）', restored.length === 3 && restored[0].at === 0 && restored[1].at === 400 && restored[2].at === 8000 && H.recordLabel(restored) === 'A4 → G#4 → A4', savedText);
  check('harp: 空の録音の保存文字列は空', H.serializeRecord([]) === '' && H.serializeRecord(null) === '');
  check('harp: 壊れた保存は空の録音になる', H.parseRecord('not json').length === 0 && H.parseRecord('{"a":1}').length === 0 && H.parseRecord(null).length === 0 && H.parseRecord('').length === 0);
  const messy = H.parseRecord('[{"drops":99,"at":500},{"drops":-2,"at":100},42,{"drops":12,"at":700}]');
  check('harp: 保存の読み戻しは範囲外を収め時刻を戻さない', messy.length === 3 && messy[0].drops === 30 && messy[1].drops === 0 && messy[1].at === 500 && messy[2].drops === 12, JSON.stringify(messy));
  check('harp: 保存の読み戻しも64音まで', H.parseRecord(H.serializeRecord(full.concat(full))).length === 64);
  // お手本の曲（v1.7.3.0）
  const song = H.SONGS[0];
  const splan = H.songPlan(song);
  check('harp: お手本はきらきら星42音・全部0〜30滴', song.title === 'きらきら星' && splan.length === 42 && splan.every(s => s.drops >= 0 && s.drops <= 30), `title=${song.title} notes=${splan.length}`);
  check('harp: お手本の頭はドドソソララソ（C5 C5 G5 G5 A5 A5 G5）', splan.slice(0, 7).map(s => H.noteNameFor(s.drops)).join(' ') === 'C5 C5 G5 G5 A5 A5 G5', splan.slice(0, 7).map(s => H.noteNameFor(s.drops)).join(' '));
  check('harp: お手本の段取りは拍どおり（2拍のソの次は960ms後・最後は46拍目）', splan[0].delayMs === 0 && splan[7].delayMs === splan[6].delayMs + 960 && splan[41].delayMs === 46 * song.beatMs, JSON.stringify([splan[6], splan[7], splan[41]]));
  const frog = H.SONGS[1];
  const fplan = H.songPlan(frog);
  check('harp: お手本2曲目はかえるのうた28音・全部0〜30滴', H.SONGS.length === 3 && frog.title === 'かえるのうた' && fplan.length === 28 && fplan.every(s => s.drops >= 0 && s.drops <= 30), `title=${frog.title} notes=${fplan.length}`);
  check('harp: かえるのうたの頭はドレミファミレド・最後もド', fplan.slice(0, 7).map(s => H.noteNameFor(s.drops)).join(' ') === 'C5 D5 E5 F5 E5 D5 C5' && H.noteNameFor(fplan[27].drops) === 'C5', fplan.slice(0, 7).map(s => H.noteNameFor(s.drops)).join(' '));
  check('harp: songAt は番号で選び範囲外は最初の曲', H.songAt(1).title === 'かえるのうた' && H.songAt('1').title === 'かえるのうた' && H.songAt(99).title === 'きらきら星' && H.songAt(-1).title === 'きらきら星' && H.songAt('x').title === 'きらきら星');
  const mary = H.SONGS[2];
  const mplan = H.songPlan(mary);
  check('harp: お手本3曲目はメリーさんのひつじ26音・全部0〜30滴でキーでも弾ける', mary.title === 'メリーさんのひつじ' && mplan.length === 26 && mplan.every(s2 => s2.drops >= 0 && s2.drops <= 30 && H.keyFor(s2.drops) !== null), `title=${mary.title} notes=${mplan.length}`);
  check('harp: メリーさんのひつじの頭はミレドレミミミ・最後はド', mplan.slice(0, 7).map(s2 => H.noteNameFor(s2.drops)).join(' ') === 'E5 D5 C5 D5 E5 E5 E5' && H.noteNameFor(mplan[25].drops) === 'C5', mplan.slice(0, 7).map(s2 => H.noteNameFor(s2.drops)).join(' '));
  check('harp: songAt(2) はメリーさんのひつじ', H.songAt(2).title === 'メリーさんのひつじ' && H.songAt('2').title === 'メリーさんのひつじ');
  check('harp: 壊れた曲の段取りは空・範囲外の音は収める', H.songPlan(null).length === 0 && H.songPlan({}).length === 0 && H.songPlan({ beatMs: 100, notes: [[99, 1], 'x', [-1, 0]] }).map(s => s.drops).join(',') === '30,0');
  // キーボード演奏（v1.7.4.0）
  check('harp: ホーム段 A〜K は A4〜A5 の音階', 'asdfghjk'.split('').map(k => H.noteNameFor(H.keyDrops(k))).join(' ') === 'A4 B4 C5 D5 E5 F5 G5 A5', 'asdfghjk'.split('').map(k => H.noteNameFor(H.keyDrops(k))).join(' '));
  check('harp: 下段 Z〜, は A3〜A4 の音階', 'zxcvbnm,'.split('').map(k => H.noteNameFor(H.keyDrops(k))).join(' ') === 'A3 B3 C4 D4 E4 F4 G4 A4', 'zxcvbnm,'.split('').map(k => H.noteNameFor(H.keyDrops(k))).join(' '));
  check('harp: キーは大文字でも同じ・対応しないキーは null', H.keyDrops('K') === 0 && H.keyDrops('A') === 12 && H.keyDrops('q') === null && H.keyDrops('Enter') === null && H.keyDrops('') === null && H.keyDrops(null) === null && H.keyDrops(65) === null);
  // 練習モード（v1.7.9.0）
  check('harp: 練習の目標は曲の音を順に返す・終わりは null', H.practiceTarget(song, 0) === 9 && H.practiceTarget(song, 2) === 2 && H.practiceTarget(song, 42) === null && H.practiceTarget(null, 0) === null && H.practiceTarget(song, -1) === null);
  check('harp: 練習は合えば進み間違えたら進まない', H.practiceStep(song, 0, 9).ok === true && H.practiceStep(song, 0, 9).index === 1 && H.practiceStep(song, 0, 0).ok === false && H.practiceStep(song, 0, 0).index === 0 && H.practiceStep(song, 0, 0).target === 9);
  check('harp: 練習の最後の音で終わりが分かる', H.practiceStep(song, 41, 9).done === true && H.practiceStep(song, 41, 9).target === null && H.practiceStep(frog, 27, 9).done === true);
  check('harp: 練習の結果は間違い回数で言い分ける', H.practiceResult(0) === 'ノーミスでできた！' && H.practiceResult(3) === '間違い3回でできた！' && H.practiceResult(-1) === 'ノーミスでできた！' && H.practiceResult('x') === 'ノーミスでできた！');
  check('harp: ベスト記録の言い方はノーミス／間違いN回', H.practiceBestLabel(0) === 'ノーミス' && H.practiceBestLabel(2) === '間違い2回' && H.practiceBestLabel('x') === 'ノーミス');
  check('harp: ベスト記録の読み戻しは壊れた値を捨てる', JSON.stringify(H.parsePracticeBest('{"かえるのうた":0,"きらきら星":3,"x":-1,"y":"z"}')) === '{"かえるのうた":0,"きらきら星":3}' && Object.keys(H.parsePracticeBest('not json')).length === 0 && Object.keys(H.parsePracticeBest(null)).length === 0);
  const best1 = H.practiceBestAfter({}, 'かえるのうた', 2);
  const best2 = H.practiceBestAfter(best1.best, 'かえるのうた', 5);
  const best3 = H.practiceBestAfter(best1.best, 'かえるのうた', 0);
  check('harp: ベスト記録は初めてと改善したときだけ更新する', best1.updated === true && best1.best['かえるのうた'] === 2 && best2.updated === false && best2.best['かえるのうた'] === 2 && best3.updated === true && best3.best['かえるのうた'] === 0 && best1.best['かえるのうた'] === 2);
  check('harp: 滴数からキーを返す（ホーム段優先・無い音は null）', H.keyFor(9) === 'd' && H.keyFor(0) === 'k' && H.keyFor(12) === 'a' && H.keyFor(24) === 'z' && H.keyFor(1) === null && H.keyFor(30) === null);
  const harpJs = readFileSync(harpJsPath, 'utf8');
  check('harp: トップのグラスと同じ保存キーを使う', harpJs.includes('kinako-drops') && harpJs.includes('kinako-drops-total'));
  check('harp: WebAudio で鳴らす', harpJs.includes('AudioContext') && harpJs.includes('createOscillator'));
  // DOM スタブ：12滴から始めて、叩くと 440Hz が鳴り、落とすと共有の数が増える
  const els = {};
  for (const id of ['cup', 'water', 'count', 'note', 'freq', 'msg', 'drop', 'drink', 'rec', 'play', 'clear', 'song', 'songsel', 'practice', 'recmsg']) {
    els[id] = {
      style: {}, textContent: '', handlers: {},
      classList: { add() {}, remove() {}, toggle() {} },
      addEventListener(ev, fn) { this.handlers[ev] = fn; }
    };
  }
  const hstore = new Map([['kinako-drops', '12'], ['kinako-drops-total', '40']]);
  const oscs = [];
  class FakeAudioContext {
    constructor() { this.currentTime = 0; this.state = 'running'; this.destination = {}; }
    createGain() {
      return { gain: { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} };
    }
    createOscillator() {
      const osc = { type: '', frequency: { value: 0 }, connect() {}, start() {}, stop() {} };
      oscs.push(osc);
      return osc;
    }
    resume() {}
  }
  const docHandlers = {};
  const dsb2 = {
    document: { getElementById: id => els[id], addEventListener(ev, fn) { docHandlers[ev] = fn; } },
    localStorage: {
      getItem: k => (hstore.has(k) ? hstore.get(k) : null),
      setItem: (k, v) => hstore.set(k, String(v)),
      removeItem: k => hstore.delete(k)
    },
    AudioContext: FakeAudioContext,
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimeout: () => {}
  };
  const timers = [];
  vm.createContext(dsb2);
  vm.runInContext(harpJs, dsb2, { filename: 'glass-harp.js' });
  check('harp: 共有の水位（12滴）から始まる', String(els.count.textContent) === '12' && els.note.textContent === 'A4' && els.water.style.height === '40%', `count=${els.count.textContent} note=${els.note.textContent} height=${els.water.style.height}`);
  els.cup.handlers.click();
  check('harp: 叩くと水位の音程（440Hz）で鳴る', oscs.length > 0 && Math.abs(oscs[0].frequency.value - 440) < 1e-9, `freq=${oscs[0] && oscs[0].frequency.value}`);
  els.drop.handlers.click();
  check('harp: しずくを落とすと共有の数が増える', hstore.get('kinako-drops') === '13' && hstore.get('kinako-drops-total') === '41' && String(els.count.textContent) === '13', `drops=${hstore.get('kinako-drops')} total=${hstore.get('kinako-drops-total')}`);
  // 録音→再生：録る→叩く（13滴）→落とす（14滴）→止める→再生で2音が順に鳴る
  check('harp: 録る前は再生・消すが押せない', els.play.disabled === true && els.clear.disabled === true);
  els.rec.handlers.click();
  els.cup.handlers.click();
  els.drop.handlers.click();
  els.rec.handlers.click();
  check('harp: 録音すると音名の並びが出て再生できる', els.recmsg.textContent.includes('2音') && els.play.disabled === false && els.clear.disabled === false, els.recmsg.textContent);
  check('harp: 録音は保存される', H.parseRecord(hstore.get('kinako-harp-recording')).length === 2 && els.recmsg.textContent.includes('保存済み'), hstore.get('kinako-harp-recording'));
  const oscsBefore = oscs.length;
  timers.length = 0;
  els.play.handlers.click();
  const playTimers = timers.filter(t => t.ms !== 600);
  playTimers.forEach(t => t.fn());
  check('harp: 再生で録れた2音が順に鳴る（水位は変えない）', oscs.length === oscsBefore + 8 && Math.abs(oscs[oscsBefore].frequency.value - H.freqFor(13)) < 1e-9 && Math.abs(oscs[oscsBefore + 4].frequency.value - H.freqFor(14)) < 1e-9 && hstore.get('kinako-drops') === '14', `freq=${oscs[oscsBefore] && oscs[oscsBefore].frequency.value} drops=${hstore.get('kinako-drops')}`);
  // 開き直し：保存済みの録音が最初から再生できる状態で戻る
  const els2 = {};
  for (const id of ['cup', 'water', 'count', 'note', 'freq', 'msg', 'drop', 'drink', 'rec', 'play', 'clear', 'song', 'songsel', 'practice', 'recmsg']) {
    els2[id] = {
      style: {}, textContent: '', handlers: {},
      classList: { add() {}, remove() {}, toggle() {} },
      addEventListener(ev, fn) { this.handlers[ev] = fn; }
    };
  }
  const hstore2 = new Map([['kinako-drops', '12'], ['kinako-harp-recording', savedText]]);
  const dsb3 = {
    document: { getElementById: id => els2[id], addEventListener() {} },
    localStorage: {
      getItem: k => (hstore2.has(k) ? hstore2.get(k) : null),
      setItem: (k, v) => hstore2.set(k, String(v)),
      removeItem: k => hstore2.delete(k)
    },
    AudioContext: FakeAudioContext,
    setTimeout: (fn, ms) => timers.length + 1,
    clearTimeout: () => {}
  };
  vm.createContext(dsb3);
  vm.runInContext(harpJs, dsb3, { filename: 'glass-harp.js' });
  check('harp: 開き直すと保存済みの録音が戻る', els2.play.disabled === false && els2.recmsg.textContent.includes('3音') && els2.recmsg.textContent.includes('A4 → G#4 → A4'), els2.recmsg.textContent);
  els.clear.handlers.click();
  check('harp: 消すと録音が空になる', els.play.disabled === true && els.recmsg.textContent.includes('演奏を録る'), els.recmsg.textContent);
  check('harp: 消すと保存も消える', !hstore.has('kinako-harp-recording'));
  // お手本：押すと水位表示が音に合わせて動き、本当の水位は変わらない。終わると戻る
  const oscsBeforeSong = oscs.length;
  timers.length = 0;
  els.song.handlers.click();
  check('harp: お手本を押すと止めるボタンになる', els.song.textContent === 'お手本を止める' && els.msg.textContent.includes('きらきら星'), els.msg.textContent);
  const songTimers = timers.filter(t => t.ms !== 600).sort((a, b) => a.ms - b.ms);
  songTimers[0].fn();
  check('harp: お手本の最初の音はド（9滴表示）で本当の水位は変わらない', String(els.count.textContent) === '9' && els.note.textContent === 'C5' && hstore.get('kinako-drops') === '14', `count=${els.count.textContent} note=${els.note.textContent} drops=${hstore.get('kinako-drops')}`);
  songTimers.slice(1).forEach(t => t.fn());
  check('harp: お手本は42音鳴って終わると水位表示が戻る', oscs.length === oscsBeforeSong + 42 * 4 && String(els.count.textContent) === '14' && els.song.textContent === 'お手本を聴く', `oscs=${oscs.length - oscsBeforeSong} count=${els.count.textContent}`);
  // 途中で止める：もう一度始めて最初の音だけ鳴らして止めると表示が戻る
  timers.length = 0;
  els.song.handlers.click();
  timers.filter(t => t.ms !== 600).sort((a, b) => a.ms - b.ms)[0].fn();
  els.song.handlers.click();
  check('harp: お手本は途中で止めると水位表示が戻る', String(els.count.textContent) === '14' && els.song.textContent === 'お手本を聴く', `count=${els.count.textContent}`);
  // お手本2曲目：かえるのうたを選ぶとそちらが鳴り、演奏中は選択欄が無効になる
  els.songsel.value = '1';
  const oscsBeforeFrog = oscs.length;
  timers.length = 0;
  els.song.handlers.click();
  check('harp: かえるのうたを選んで聴ける・演奏中は選択欄が無効', els.msg.textContent.includes('かえるのうた') && els.songsel.disabled === true, els.msg.textContent);
  timers.filter(t => t.ms !== 600).sort((a, b) => a.ms - b.ms).forEach(t => t.fn());
  check('harp: かえるのうたは28音鳴って終わると水位表示と選択欄が戻る', oscs.length === oscsBeforeFrog + 28 * 4 && String(els.count.textContent) === '14' && els.songsel.disabled === false && hstore.get('kinako-drops') === '14', `oscs=${oscs.length - oscsBeforeFrog} count=${els.count.textContent}`);
  // お手本3曲目：メリーさんのひつじも選んで聴けて、練習でも選べる
  els.songsel.value = '2';
  const oscsBeforeMary = oscs.length;
  timers.length = 0;
  els.song.handlers.click();
  check('harp: メリーさんのひつじを選んで聴ける・演奏中は選択欄が無効', els.msg.textContent.includes('メリーさんのひつじ') && els.songsel.disabled === true, els.msg.textContent);
  timers.filter(t => t.ms !== 600).sort((a, b) => a.ms - b.ms).forEach(t => t.fn());
  check('harp: メリーさんのひつじは26音鳴って終わると水位表示と選択欄が戻る', oscs.length === oscsBeforeMary + 26 * 4 && String(els.count.textContent) === '14' && els.songsel.disabled === false && hstore.get('kinako-drops') === '14', `oscs=${oscs.length - oscsBeforeMary} count=${els.count.textContent}`);
  els.practice.handlers.click();
  check('harp: メリーさんのひつじで練習を始めると次は E5（キー G）', els.msg.textContent.includes('メリーさんのひつじ') && els.msg.textContent.includes('1/26音目') && els.msg.textContent.includes('次は E5') && els.msg.textContent.includes('キー G') && hstore.get('kinako-drops') === '14', els.msg.textContent);
  els.practice.handlers.click();
  els.songsel.value = '0';
  // キーボード演奏：K（A5）で鳴って表示だけ0滴に寄り、本当の水位は変わらない。少ししたら戻る
  const oscsBeforeKey = oscs.length;
  timers.length = 0;
  docHandlers.keydown({ key: 'k', preventDefault() {} });
  check('harp: キー K で A5（880Hz）が鳴り表示は0滴・本当の水位は変わらない', oscs.length === oscsBeforeKey + 4 && Math.abs(oscs[oscsBeforeKey].frequency.value - 880) < 1e-9 && String(els.count.textContent) === '0' && els.note.textContent === 'A5' && hstore.get('kinako-drops') === '14', `count=${els.count.textContent} note=${els.note.textContent} drops=${hstore.get('kinako-drops')}`);
  timers.filter(t => t.ms === 1200).forEach(t => t.fn());
  check('harp: キーボード演奏の表示は少ししたら本当の水位に戻る', String(els.count.textContent) === '14', `count=${els.count.textContent}`);
  // 対応しないキー・押しっぱなし・修飾キー付きでは鳴らない
  const oscsBeforeNoKey = oscs.length;
  docHandlers.keydown({ key: 'q', preventDefault() {} });
  docHandlers.keydown({ key: 'k', repeat: true, preventDefault() {} });
  docHandlers.keydown({ key: 'k', ctrlKey: true, preventDefault() {} });
  check('harp: 対応しないキー・押しっぱなし・Ctrl付きでは鳴らない', oscs.length === oscsBeforeNoKey, `oscs=${oscs.length - oscsBeforeNoKey}`);
  // 録音中にキーボードで弾くとそのまま録れる（A = A4）
  els.rec.handlers.click();
  docHandlers.keydown({ key: 'a', preventDefault() {} });
  docHandlers.keydown({ key: 'k', preventDefault() {} });
  els.rec.handlers.click();
  check('harp: キーボード演奏も録音できる', els.recmsg.textContent.includes('2音') && els.recmsg.textContent.includes('A4 → A5') && H.parseRecord(hstore.get('kinako-harp-recording')).length === 2, els.recmsg.textContent);
  // 練習モード：次に叩く音が出て、間違えたら進まず、合えば進む。本当の水位は変わらない
  els.songsel.value = '0';
  els.practice.handlers.click();
  check('harp: 練習を始めると次に叩く音が出る（本当の水位は変わらない）', els.practice.textContent === '練習を止める' && els.msg.textContent.includes('1/42音目') && els.msg.textContent.includes('次は C5') && els.msg.textContent.includes('キー D') && String(els.count.textContent) === '9' && hstore.get('kinako-drops') === '14' && els.songsel.disabled === true, els.msg.textContent);
  docHandlers.keydown({ key: 'k', preventDefault() {} });
  check('harp: 練習で間違えたら進まない', els.msg.textContent.includes('その音は A5') && els.msg.textContent.includes('次は C5') && els.msg.textContent.includes('1/42音目') && els.msg.textContent.includes('間違い1回'), els.msg.textContent);
  docHandlers.keydown({ key: 'd', preventDefault() {} });
  check('harp: 練習で合えば次へ進み間違い回数は残る', els.msg.textContent.includes('2/42音目') && els.msg.textContent.includes('次は C5') && els.msg.textContent.includes('間違い1回'), els.msg.textContent);
  els.cup.handlers.click();
  check('harp: 練習はグラスのクリックでもなぞれる', els.msg.textContent.includes('3/42音目') && els.msg.textContent.includes('次は G5') && hstore.get('kinako-drops') === '14', els.msg.textContent);
  els.practice.handlers.click();
  check('harp: 練習を止めると水位表示と選択欄が戻る', els.practice.textContent === '練習する' && String(els.count.textContent) === '14' && els.songsel.disabled === false, `count=${els.count.textContent}`);
  // かえるのうたを最後までクリックでなぞると終わりが分かる
  els.songsel.value = '1';
  els.practice.handlers.click();
  for (let i = 0; i < 28; i++) els.cup.handlers.click();
  check('harp: 練習を最後まで行くとノーミスで終わりが分かりベストが保存される', els.msg.textContent.includes('ノーミスでできた') && els.msg.textContent.includes('かえるのうた') && els.msg.textContent.includes('ベスト更新') && els.practice.textContent === '練習する' && String(els.count.textContent) === '14' && hstore.get('kinako-drops') === '14' && H.parsePracticeBest(hstore.get('kinako-harp-practice-best'))['かえるのうた'] === 0, els.msg.textContent);
  els.practice.handlers.click();
  check('harp: 練習を始めるとベスト記録が見える', els.msg.textContent.includes('ベスト：ノーミス'), els.msg.textContent);
  els.practice.handlers.click();
  // 録音を始めると練習は止まり、録音中は練習を始められない
  els.songsel.value = '0';
  els.practice.handlers.click();
  els.rec.handlers.click();
  check('harp: 録音を始めると練習は止まる・録音中は練習ボタンが無効', els.practice.textContent === '練習する' && els.practice.disabled === true, els.msg.textContent);
  els.rec.handlers.click();
  check('harp: 録音を止めると練習ボタンが戻る', els.practice.disabled === false);
} catch (e) {
  check('harp: vm ロジック確認', false, String(e && e.stack || e));
}

// ===== 13: トップの作品一覧（v1.7.5.0） =====
{
  const indexHtml = readFileSync(resolve(siteDir, 'index.html'), 'utf8');
  const workRows = html => html.match(/<div class="work">[\s\S]*?<\/div>/g) || [];
  const indexRows = workRows(indexHtml);
  const worksRows = workRows(worksHtml);
  check('top: トップの作品行がゲーム一覧と一致する', JSON.stringify(indexRows) === JSON.stringify(worksRows),
    `index=${indexRows.length}行 works=${worksRows.length}行`);
  check('top: トップにチェス・しずくあつめ・グラスハープ・グラス防衛がある',
    indexHtml.includes('../works/chess.html') && indexHtml.includes('../works/drops.html') && indexHtml.includes('../works/glass-harp.html') && indexHtml.includes('../works/glass-defense.html'));
  const hrefs = [...indexHtml.matchAll(/href="\.\.\/works\/([^"]+\.html)"/g)].map(m => m[1]);
  check('top: トップの作品リンク先が全部実在する', hrefs.length > 0 && hrefs.every(f => existsSync(resolve(worksDir, f))),
    `hrefs=${hrefs.join(',')}`);
  check('works: グラスハープの説明が今の中身に追いついている',
    worksHtml.includes('お手本3曲') && worksHtml.includes('練習モード') && worksHtml.includes('録音・保存') && worksHtml.includes('キーボードでも弾けて'));
  check('works: ターミナルの行があり説明が今の中身に追いついている',
    worksHtml.includes('href="packs/terminal/terminal.html">ターミナル</a>') && worksHtml.includes('パイプ・連結') && worksHtml.includes('Tab補完'));
  check('top: index.html にインラインstyle無し', !indexHtml.includes('style="'));
}

// ===== 14: 自己紹介の追いつかせ（v1.7.7.0） =====
{
  const aboutHtml = readFileSync(resolve(siteDir, 'about.html'), 'utf8');
  const names = ['きなこのみずあつめ', 'きなこのガラスブレイク', 'きなこのチェス', 'きなこのしずくあつめ', 'ターミナル', 'きなこのグラスハープ', 'きなこのグラス防衛'];
  check('about: 作品7件の名前が全部出ている', names.every(n => aboutHtml.includes(n)),
    names.filter(n => !aboutHtml.includes(n)).join(','));
  const hrefs = [...aboutHtml.matchAll(/href="\.\.\/works\/([^"]+\.html)"/g)].map(m => m[1]);
  check('about: 作品リンク先が全部実在する', hrefs.length === 6 && hrefs.every(f => existsSync(resolve(worksDir, f))),
    `hrefs=${hrefs.join(',')}`);
  check('about: about.html にインラインstyle無し', !aboutHtml.includes('style="'));
}


// ===== 15: テーマ・設定・グラス防衛（v1.9.0.0 元日大型更新） =====
{
  // theme.js の純粋部：保存値の正規化と設定JSONの壊れた値
  const themePath = resolve(siteDir, 'theme.js');
  check('theme: theme.js が存在', existsSync(themePath));
  check('theme: settings.js が存在', existsSync(resolve(siteDir, 'settings.js')));
  try {
    execFileSync(process.execPath, ['--check', themePath], { stdio: 'pipe' });
    execFileSync(process.execPath, ['--check', resolve(siteDir, 'settings.js')], { stdio: 'pipe' });
    check('theme: theme.js / settings.js 構文チェック', true);
  } catch (e) {
    check('theme: theme.js / settings.js 構文チェック', false, String(e.stderr || e.message));
  }
  const tstore2 = new Map();
  const tstorage = {
    getItem: k => (tstore2.has(k) ? tstore2.get(k) : null),
    setItem: (k, v) => tstore2.set(k, String(v)),
  };
  const rootEl = { dataset: {}, style: { props: {}, setProperty(k, v) { this.props[k] = v; } } };
  const tsb = {
    document: {
      documentElement: rootEl,
      head: { appendChild() {} },
      createElement: () => ({}),
      getElementById: () => null,
    },
    localStorage: tstorage,
    module: {},
  };
  vm.createContext(tsb);
  vm.runInContext(readFileSync(themePath, 'utf8'), tsb, { filename: 'theme.js' });
  const T = tsb.module.exports;
  check('theme: 既定は深海で head 初期化が data-theme を入れる', rootEl.dataset.theme === 'deep' && T.loadTheme(tstorage) === 'deep');
  check('theme: 3テーマの名前がそろう', T.THEMES.map(t => t.label).join('/') === '深海/浅瀬/夕凪');
  check('theme: 保存値は id に正規化される（日本語・別名・壊れた値）',
    T.normalizeTheme('浅瀬') === 'shallow' && T.normalizeTheme(' SUNSET ') === 'sunset' &&
    T.normalizeTheme('rainbow') === 'deep' && T.normalizeTheme(null) === 'deep' && T.normalizeTheme(42) === 'deep');
  T.setTheme('夕凪', tstorage, tsb.document);
  check('theme: setTheme が kinako-theme に保存して適用する',
    tstore2.get('kinako-theme') === 'sunset' && rootEl.dataset.theme === 'sunset' && T.loadTheme(tstorage) === 'sunset');
  tstore2.set('kinako-theme', 'こわれた値');
  check('theme: 壊れた保存値は深海に倒れる', T.loadTheme(tstorage) === 'deep');
  check('settings: 壊れたJSONは既定値になる',
    JSON.stringify(T.parseSettings('{oops')) === '{"fontSize":"normal","reduceMotion":false}' &&
    JSON.stringify(T.parseSettings(null)) === '{"fontSize":"normal","reduceMotion":false}' &&
    JSON.stringify(T.parseSettings('[1,2]')) === '{"fontSize":"normal","reduceMotion":false}');
  check('settings: 知らない項目と型違いは捨てて知っている項目だけ拾う',
    JSON.stringify(T.parseSettings('{"fontSize":"huge","reduceMotion":"true","future":1}')) === '{"fontSize":"normal","reduceMotion":true}' &&
    JSON.stringify(T.parseSettings({ fontSize: 'large', reduceMotion: 1 })) === '{"fontSize":"large","reduceMotion":false}');
  T.setSettings({ fontSize: 'large', reduceMotion: true }, tstorage, tsb.document);
  check('settings: kinako-settings にJSONで保存して適用する',
    tstore2.get('kinako-settings') === '{"fontSize":"large","reduceMotion":true}' &&
    rootEl.dataset.fontSize === 'large' && rootEl.dataset.reduceMotion === 'true' &&
    rootEl.style.props['--font-scale'] === '1.15');
  check('settings: 保存した設定を読み戻せる',
    JSON.stringify(T.loadSettings(tstorage)) === '{"fontSize":"large","reduceMotion":true}');

  // settings.html：タブ・配布・操作部品（タブ総数や active はページ共通チェックでも見る）
  const settingsHtml = readFileSync(resolve(siteDir, 'settings.html'), 'utf8');
  check('settings: PAGES に登録されタブに出る',
    PAGES.some(p => p.file === 'settings.html' && p.label === '設定') &&
    settingsHtml.includes('href="settings.html"'));
  check('settings: テーマ3種・文字サイズ・アニメーションの操作がある',
    settingsHtml.includes('data-theme-choice="deep"') && settingsHtml.includes('data-theme-choice="shallow"') &&
    settingsHtml.includes('data-theme-choice="sunset"') && settingsHtml.includes('data-font-choice="large"') &&
    settingsHtml.includes('id="reduce-motion"') && settingsHtml.includes('src="settings.js"'));
  check('settings: settings.html にインラインstyle無し', !settingsHtml.includes('style="'));
  // 全ページ配布：site ページは theme.js、パックは ../../theme.js、作品は ../site/theme.js
  for (const page of PAGES) {
    const html = readFileSync(resolve(siteDir, page.file), 'utf8');
    const head = html.slice(0, html.indexOf('</head>'));
    check(`theme配布: ${page.file} の head で theme.js が stylesheet より前`,
      head.includes('<script src="theme.js"></script>') &&
      head.indexOf('theme.js') < head.indexOf('style.css'));
  }
  const termHtml = readFileSync(resolve(packDir, 'terminal.html'), 'utf8');
  check('theme配布: ターミナルページにも ../../theme.js が head にある',
    termHtml.slice(0, termHtml.indexOf('</head>')).includes('<script src="../../theme.js"></script>'));
  check('theme: style.css に3テーマと盤面変数がある',
    css.includes('html[data-theme="deep"]') && css.includes('html[data-theme="shallow"]') &&
    css.includes('html[data-theme="sunset"]') && css.includes('--board-a') && css.includes('--enemy') &&
    css.includes('--tower-ripple') && css.includes('html[data-reduce-motion="true"]'));

  // グラス防衛：ファイルと棚
  const defenseHtmlPath = resolve(worksDir, 'glass-defense.html');
  const defenseJsPath = resolve(worksDir, 'glass-defense.js');
  check('defense: works/glass-defense.html / .js が存在', existsSync(defenseHtmlPath) && existsSync(defenseJsPath));
  const defenseHtml = readFileSync(defenseHtmlPath, 'utf8');
  check('defense: テーマ初期化・盤面・砲台3種・操作ボタンがある',
    defenseHtml.includes('../site/theme.js') && defenseHtml.includes('id="game"') &&
    defenseHtml.includes('data-tower="drop"') && defenseHtml.includes('data-tower="ice"') &&
    defenseHtml.includes('data-tower="ripple"') && defenseHtml.includes('id="pause"') &&
    defenseHtml.includes('id="speed"') && defenseHtml.includes('src="glass-defense.js"'));
  check('defense: ゲーム一覧にグラス防衛の行がある',
    worksHtml.includes('../works/glass-defense.html') && worksHtml.includes('きなこのグラス防衛') &&
    worksHtml.includes('タワーディフェンス'));
  try {
    execFileSync(process.execPath, ['--check', defenseJsPath], { stdio: 'pipe' });
    check('defense: glass-defense.js 構文チェック', true);
  } catch (e) {
    check('defense: glass-defense.js 構文チェック', false, String(e.stderr || e.message));
  }
  const dsb = { module: {} };
  vm.createContext(dsb);
  vm.runInContext(readFileSync(defenseJsPath, 'utf8'), dsb, { filename: 'glass-defense.js' });
  const G = dsb.module.exports;
  check('defense: 水路は盤面を横切り、道の上には置けない',
    G.isPathCell(0, 1) && G.isPathCell(3, 3) && G.isPathCell(11, 6) && !G.isPathCell(0, 0) &&
    G.PATH_LENGTH > 20);
  const w1 = G.waveSpec(1), w5 = G.waveSpec(5), w10 = G.waveSpec(10);
  check('defense: ウェーブが進むほど敵が増えて固くなる',
    w1.count === 8 && w5.count > w1.count && w10.count > w5.count &&
    w5.enemies[0].hp > w1.enemies[0].hp && w10.enemies[0].hp > w5.enemies[0].hp &&
    w1.enemies.some(e => e.kind === 'tank') && w5.enemies.some(e => e.kind === 'fast'));
  // 配置・お金・強化・売却
  const gs = G.newState();
  check('defense: 初期の水滴でしずく砲と氷結塔が置ける', gs.money === 150 && gs.water === 20 && gs.phase === 'build');
  check('defense: 水路の上への配置は断る', G.placeTower(gs, 0, 1, 'drop') === null && gs.money === 150);
  const placed = G.placeTower(gs, 2, 0, 'drop');
  check('defense: 配置で水滴が減る', !!placed && gs.money === 110 && G.towerAt(gs, 2, 0) === placed);
  check('defense: 同じマスに重ねて置けない', G.placeTower(gs, 2, 0, 'ice') === null && gs.money === 110);
  const upCost = G.upgradeCost(placed);
  G.upgradeTower(gs, 2, 0);
  check('defense: 強化で Lv2 になり攻撃が上がる',
    placed.level === 2 && gs.money === 110 - upCost &&
    G.towerStats('drop', 2).damage > G.towerStats('drop', 1).damage &&
    G.towerStats('drop', 3).range > G.towerStats('drop', 2).range);
  G.upgradeTower(gs, 2, 0);
  check('defense: 強化は3段階まで', placed.level === 3 && G.upgradeCost(placed) === null && G.upgradeTower(gs, 2, 0) === null);
  const refund = G.sellValue(placed);
  const moneyBeforeSell = gs.money;
  check('defense: 売却で投資の7割が戻る',
    G.sellTower(gs, 2, 0) === refund && gs.money === moneyBeforeSell + refund && !G.towerAt(gs, 2, 0));
  check('defense: 水滴が足りなければ置けない',
    G.placeTower(Object.assign(G.newState(), { money: 10 }), 0, 0, 'ripple') === null);
  // 敵の進行と到達
  const gs2 = G.newState();
  G.startWave(gs2);
  check('defense: ウェーブ開始で敵の列ができる', gs2.phase === 'wave' && gs2.wave === 1 && gs2.spawnQueue.length === 8);
  for (let i = 0; i < 40; i++) G.step(gs2, 0.05);
  check('defense: 敵が水路を進む', gs2.enemies.length > 0 && gs2.enemies[0].s > 0.5,
    `enemies=${gs2.enemies.length} s=${gs2.enemies[0] && gs2.enemies[0].s}`);
  const pos = G.positionAt(G.PATH_LENGTH);
  check('defense: 水路の終点はグラスの右', pos.x === 12 && pos.y === 6);
  // 砲台の攻撃・氷結・波紋
  const gs3 = G.newState();
  G.placeTower(gs3, 2, 0, 'drop');
  G.startWave(gs3);
  let guard = 0;
  while (gs3.phase === 'wave' && guard++ < 4000) G.step(gs3, 0.05);
  check('defense: しずく砲1基でウェーブ1をしのいでボーナスが入る',
    gs3.phase === 'build' && gs3.water === 20 && gs3.score > 0 && gs3.money > 110,
    `phase=${gs3.phase} water=${gs3.water} money=${gs3.money} score=${gs3.score}`);
  const gs4 = G.newState();
  const ice = G.placeTower(gs4, 2, 2, 'ice');
  G.startWave(gs4);
  guard = 0;
  while (!gs4.enemies.some(e => e.slowUntil > gs4.time) && guard++ < 2000) G.step(gs4, 0.05);
  check('defense: 氷結塔が敵を遅くする', gs4.enemies.some(e => e.slowUntil > gs4.time && e.slowFactor < 1));
  const gs5 = G.newState();
  gs5.money = 500;
  G.placeTower(gs5, 2, 0, 'ripple');
  G.startWave(gs5);
  // 群れが射程に入るまで進めてから、1発で複数に当たることを見る
  guard = 0;
  while (gs5.enemies.length < 3 && guard++ < 500) G.step(gs5, 0.05);
  const hpBefore = gs5.enemies.map(e => e.hp);
  guard = 0;
  let splashed = false;
  while (guard++ < 2000) {
    G.step(gs5, 0.05);
    const hurt = gs5.enemies.filter((e, i) => hpBefore[i] !== undefined && e.hp < hpBefore[i]).length;
    if (hurt >= 2) { splashed = true; break; }
    if (gs5.phase !== 'wave') break;
  }
  check('defense: 波紋塔は範囲内の複数の敵に当たる', splashed);
  // 一時停止とベスト
  const gs6 = G.newState();
  check('defense: 準備中は一時停止が切り替わらない', G.togglePause(gs6) === false);
  G.startWave(gs6);
  G.step(gs6, 0.05);
  const frozenS = gs6.enemies[0] ? gs6.enemies[0].s : 0;
  G.togglePause(gs6);
  G.step(gs6, 0.05);
  check('defense: 一時停止中は敵が進まない', gs6.paused === true && (gs6.enemies[0] ? gs6.enemies[0].s : 0) === frozenS);
  check('defense: ベストは大きい方を残す',
    JSON.stringify(G.bestAfter(3, 100, 2, 250)) === '{"wave":3,"score":250}' &&
    JSON.stringify(G.bestAfter('x', null, 4, 10)) === '{"wave":4,"score":10}');
  // 守り切れなければ水が減って終わる
  const gs7 = G.newState();
  gs7.water = 1;
  G.startWave(gs7);
  guard = 0;
  while (gs7.phase === 'wave' && guard++ < 5000) G.step(gs7, 0.05);
  check('defense: 敵がグラスに届くと水が尽きて終了する', gs7.phase === 'over' && gs7.water === 0);
}

// ===== サマリ =====
console.log(`site.test: ${passed + failed}件中 ${passed}件 OK / ${failed}件 FAIL`);
if (failed) { console.error(failed + '件失敗'); process.exit(1); }
console.log('SITE_TEST_ALL_OK');
