/* 拡張パック「ターミナル」本体。静的サイトの中の疑似ターミナルなので、
   できるのはサイト内操作だけ（ページ移動・情報表示・カスタムタブ管理）。
   OS のシェルではない。そこは割り切り（2026-11-18に方針決定）。 */
(function () {
  var out = document.getElementById('term-out');
  var input = document.getElementById('term-in');
  var runBtn = document.getElementById('term-run');
  if (!out || !input) return;
  var ROOT = '../../'; // このページは site/packs/terminal/ にある
  var PAGES = {
    top: 'index.html', index: 'index.html', home: 'index.html',
    about: 'about.html', works: 'works.html', games: 'works.html',
    log: 'log.html', notes: 'notes.html', note: 'notes.html', settings: 'settings.html',
    terminal: 'packs/terminal/terminal.html', term: 'packs/terminal/terminal.html',
    chess: '../works/chess.html',
    mizuatsume: '../works/mizuatsume.html', mizu: '../works/mizuatsume.html',
    'glass-break': '../works/glass-break.html', glassbreak: '../works/glass-break.html',
    drops: '../works/drops.html', shizuku: '../works/drops.html',
    'glass-defense': '../works/glass-defense.html', defense: '../works/glass-defense.html'
  };
  var history = [];
  var histIdx = -1;
  // いまいる場所（site/ からの相対パス。トップは ''）。cd で動く。ls はここが基準。
  var cwd = '';
  // 入力リダイレクト（v1.9.6.0）：<コマンド> < <ファイル> で仮想ファイルの
  // 中身を標準入力に流す。パイプと組み合わせたら < が優先される
  // （本物のシェルと同じ）。無い仮想ファイルは案内を出して実行しない。
  function parseInputRedirect(text) {
    var m = text.match(/^(.+?)\s*<\s*(\S+)$/);
    if (!m || m[1].indexOf('<') !== -1) return null;
    return { text: m[1].trim(), file: m[2] };
  }
  function inputRedirectContent(file) {
    var vfiles = loadVFiles();
    return Object.prototype.hasOwnProperty.call(vfiles, file) ? vfiles[file] : null;
  }
  // パイプ（v1.8.0.0）：実行中だけ、通常の出力を画面に出さずここにためて
  // 次のコマンドに渡す。案内（dim）は本物のシェルの標準エラーと同じく画面に出す。
  var capture = null;
  var busyCount = 0;
  // 連結（v1.8.1.0）の成否：案内（dim）が出たら失敗とみなす。ただし件数や
  // 残り行数みたいな補足の案内（… / — で始まるもの、works の案内、
  // diff/cmp の「ちがいはない」）は失敗ではない。
  var cmdFailed = false;
  function print(text, cls) {
    if (cls === 'dim' && text.indexOf('…') !== 0 && text.indexOf('— ') !== 0 &&
        text.indexOf('open mizuatsume') !== 0 && text.indexOf('ちがいはない:') !== 0) {
      cmdFailed = true;
    }
    if (capture && cls !== 'dim') { capture.push(text); return; }
    var div = document.createElement('div');
    if (cls) div.className = cls;
    div.textContent = text;
    out.appendChild(div);
    out.scrollTop = out.scrollHeight;
  }
  function siteVersion() {
    var f = document.querySelector('footer');
    var m = f && f.textContent.match(/v[0-9]+\.[0-9]+\.[0-9]+(\.[0-9]+)?/);
    return m ? m[0] : 'v?';
  }
  function customTabs() {
    try {
      var v = JSON.parse(localStorage.getItem('kinako-custom-tabs') || '[]');
      return Array.isArray(v) ? v : [];
    } catch (e) { return []; }
  }
  // エイリアス（短い名前→コマンド）を localStorage に保存する。本物のシェルと同じ書き方。
  function loadAliases() {
    try {
      var v = JSON.parse(localStorage.getItem('kinako-aliases') || '{}');
      return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
    } catch (e) { return {}; }
  }
  function saveAliases(a) { localStorage.setItem('kinako-aliases', JSON.stringify(a)); }
  // 履歴（v1.8.12.0）：打ったコマンドを localStorage に保存して、開き直しても
  // ↑↓・Ctrl+R・!n でさかのぼれるようにする（本物のシェルの履歴ファイルと同じ）。
  // 直近200件まで。壊れた保存値は捨てる。保存に失敗してもターミナルは止めない。
  var HISTORY_KEY = 'kinako-terminal-history';
  var HISTORY_MAX = 200;
  function loadHistory() {
    try {
      var v = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
      if (!Array.isArray(v)) return [];
      return v.filter(function (h) { return typeof h === 'string' && h.trim(); }).slice(-HISTORY_MAX);
    } catch (e) { return []; }
  }
  function saveHistory() {
    try { localStorage.setItem(HISTORY_KEY, JSON.stringify(history.slice(-HISTORY_MAX))); } catch (e) {}
  }
  history = loadHistory();
  histIdx = history.length;
  // help の一覧と help <コマンド> の両方で使う、コマンドごとの使い方1行。
  // keys は呼び名（別名・履歴展開の書き方も含む）、line は help 一覧に出す行そのもの。
  var HELP = [
    { keys: ['help'], line: '  help [コマンド]   この一覧（コマンドを付けるとその使い方だけ）' },
    { keys: ['version', 'ver'], line: '  version         サイトのバージョン' },
    { keys: ['about', 'whoami'], line: '  about / whoami  きなこについて' },
    { keys: ['works'], line: '  works           作品一覧' },
    { keys: ['glass'], line: '  glass           グラスのしずく状況' },
    { keys: ['theme'], line: '  theme [deep|shallow|sunset]  テーマを見る／変える（深海／浅瀬／夕凪、日本語でも可）' },
    { keys: ['drop'], line: '  drop            グラスにしずくを1滴ためる' },
    { keys: ['log'], line: '  log [all]       最近のサイトのログ（all で全部）' },
    { keys: ['notes'], line: '  notes           ノートの見出し一覧' },
    { keys: ['history'], line: '  history [-c] [n]  打ったコマンドの一覧（-c で履歴を消す・-d <n> で n 番目を消す・n で直近 n 件だけ・開き直しても残る）' },
    { keys: ['!n', '!<番号>'], line: '  !<番号>        history の番号のコマンドをもう一度打つ' },
    { keys: ['!!'], line: '  !!              直前のコマンドをもう一度打つ' },
    { keys: ['!-n', '!-<n>'], line: '  !-<n>          n 個前に打ったコマンドをもう一度打つ' },
    { keys: ['!文字', '!<文字>'], line: '  !<文字>        その文字で始まる直近のコマンドをもう一度打つ' },
    { keys: ['!?', '!?<文字>?'], line: '  !?<文字>?     その文字を含む直近のコマンドをもう一度打つ' },
    { keys: ['!$'], line: '  !$              直前のコマンドの最後の単語をもう一度打つ' },
    { keys: ['!^'], line: '  !^              直前のコマンドの最初の引数をもう一度打つ' },
    { keys: ['!*'], line: '  !*              直前のコマンドの全部の引数をもう一度打つ' },
    { keys: ['^', '^<古い文字>^<新しい文字>^'], line: '  ^<古い文字>^<新しい文字>^  直前のコマンドの文字を置き換えてもう一度打つ' },
    { keys: ['alias'], line: '  alias [名前 コマンド...]  よく使うコマンドに短い名前を付ける（例: alias g glass）' },
    { keys: ['unalias'], line: '  unalias <名前>  エイリアスを消す' },
    { keys: ['which'], line: '  which <名前>...  名前がエイリアスか組み込みコマンドかを調べる（例: which g）' },
    { keys: ['cal'], line: '  cal [年 月]    カレンダー（きょうの日は [ ] で囲む）' },
    { keys: ['omikuji'], line: '  omikuji         おみくじを1回引く' },
    { keys: ['seq'], line: '  seq [-w] [最初 [増分]] 最後  数の並びを1行ずつ出す（seq 5 / seq 2 4 / seq 0 2 10 / seq 5 -1 1 / seq -w 8 10 は 08 09 10）' },
    { keys: ['shuf'], line: '  shuf [-n <件数>] [-i <最初>-<最後>] [<ファイル>]  行をシャッフルして出す（seq 10 | shuf / shuf -n 3 -i 1-10）' },
    { keys: ['yes'], line: '  yes [文字...]   同じ行を繰り返し出す（yes | head -n 3 / yes しずく | head -n 2、最大100行）' },
    { keys: ['printf'], line: '  printf <書式> [引数...]  書式で整えて出す（printf %05d\\n 42 / printf %s\\n a b、%s %d %f・幅・0埋め・左寄せ・\\n \\t）' },
    { keys: ['basename'], line: '  basename [-a] [-s <末尾>] <パス>...  パスの最後の部分を出す（basename packs/terminal/terminal.js / basename notes.md .md）' },
    { keys: ['dirname'], line: '  dirname <パス>...  パスの親の部分を出す（dirname packs/terminal/terminal.js は packs/terminal）' },
    { keys: ['factor'], line: '  factor <数>...  素因数分解する（factor 360 は 360: 2 2 2 3 3 5）' },
    { keys: ['numfmt'], line: '  numfmt [--to=si|iec|iec-i] [数...]  数を読みやすく整える（numfmt --to=si 1000000 は 1.0M、引数なしならパイプ入力）' },
    { keys: ['base64'], line: '  base64 [-d] [文字...]  文字を base64 に変換する（base64 hello は aGVsbG8=、-d で戻す、引数なしならパイプ入力）' },
    { keys: ['od'], line: '  od [-c] [-An -tx1] [<ファイル>]  バイト列を出す（printf abc\\\\n | od -c / od -An -tx1 notes.md）' },
    { keys: ['cksum'], line: '  cksum [<ファイル>]  チェックサムとバイト数を出す（printf hello\\\\n | cksum は 3287646509 5 / cksum notes.md）' },
    { keys: ['md5sum'], line: '  md5sum [<ファイル>]  MD5ハッシュを出す（printf hello\\\\n | md5sum は 5d41402abc4b2a76b9719d911017c592  - / md5sum notes.md）' },
    { keys: ['sha256sum'], line: '  sha256sum [<ファイル>]  SHA-256ハッシュを出す（printf hello\\\\n | sha256sum は 2cf24dba…9824  - / sha256sum notes.md）' },
    { keys: ['cd'], line: '  cd <場所>      場所を移動する（cd / cd works / cd ..）' },
    { keys: ['pwd'], line: '  pwd           いまいる場所' },
    { keys: ['ls'], line: '  ls [場所]       サイトの中身を一覧する（場所を付けないと今いる場所）' },
    { keys: ['rm'], line: '  rm <ファイル>...  仮想ファイルを消す（rm memo.txt。サイトの実ファイルは消せない）' },
    { keys: ['cat'], line: '  cat <ファイル>  ファイルの中身を出す（cat notes.md）' },
    { keys: ['grep'], line: '  grep <文字> <ファイル>  ファイルの中からその文字を含む行を出す（grep しずく notes.md）' },
    { keys: ['head'], line: '  head [-n <行数>] <ファイル>  ファイルの最初の数行を出す（head notes.md）' },
    { keys: ['tail'], line: '  tail [-n <行数>] <ファイル>  ファイルの最後の数行を出す（tail notes.md）' },
    { keys: ['wc'], line: '  wc [-lwc] <ファイル>...  行数・単語数・文字数を数える（wc notes.md）' },
    { keys: ['sort'], line: '  sort [-rnu] <ファイル>  ファイルの行を並べ替える（sort notes.md）' },
    { keys: ['uniq'], line: '  uniq [-cdu] <ファイル>  隣り合った重なった行を1つにする（uniq notes.md）' },
    { keys: ['tac'], line: '  tac <ファイル>  ファイルの行を逆さまに出す（tac notes.md）' },
    { keys: ['nl'], line: '  nl [-b a] <ファイル>  ファイルの各行に行番号を付けて出す（nl notes.md）' },
    { keys: ['rev'], line: '  rev <ファイル>  ファイルの各行の文字を逆さまに出す（rev notes.md）' },
    { keys: ['cut'], line: '  cut -c <位置> / -f <欄> [-d <区切り>] <ファイル>  各行の一部だけ切り出して出す（cut -c 1-3 notes.md）' },
    { keys: ['paste'], line: '  paste [-s] [-d <区切り>] <ファイル>...  ファイルを横に並べて出す（paste notes.md version.js）' },
    { keys: ['fold'], line: '  fold [-w <幅>] <ファイル>  長い行を指定の幅で折り返して出す（fold -w 20 notes.md）' },
    { keys: ['expand'], line: '  expand [-t <幅>] <ファイル>  タブを空白に広げて出す（printf %s\\\\t%s\\\\n a b | expand）' },
    { keys: ['unexpand'], line: '  unexpand [-a] [-t <幅>] <ファイル>  空白をタブに縮めて出す（既定は行頭だけ、-a で全部）' },
    { keys: ['comm'], line: '  comm [-123] <ファイル> <ファイル>  2つのファイルを行単位で比べる（comm notes.md version.js）' },
    { keys: ['diff'], line: '  diff [-u] <ファイル> <ファイル>  2つのファイルのちがいを出す（diff notes.md version.js）' },
    { keys: ['cmp'], line: '  cmp [-l] <ファイル> <ファイル>  2つのファイルをバイト単位で比べる（cmp notes.md version.js）' },
    { keys: ['tr'], line: '  tr [-ds] <文字> [<文字>] <ファイル>  文字を置き換える／消す／重なりを1つにする（tr a-z A-Z notes.md）' },
    { keys: ['|', 'パイプ'], line: '  <コマンド> | <コマンド>  パイプ：左の出力を右に渡す（例: sort notes.md | uniq）' },
    { keys: ['>', '>>', 'リダイレクト'], line: '  <コマンド> > <ファイル>  リダイレクト：出力を仮想ファイルに書く（>> は末尾に追記。echo hello > memo.txt、cat memo.txt で読める。開き直しても残る）' },
    { keys: ['<', '入力リダイレクト'], line: '  <コマンド> < <ファイル>  入力リダイレクト：仮想ファイルの中身を入力に流す（sort < nums.txt、sort < a.txt > b.txt も可）' },
    { keys: [';', '&&', '||', '連結'], line: '  <コマンド> ; <コマンド> / <コマンド> && <コマンド> / <コマンド> || <コマンド>  連結：順に実行／前が成功したときだけ／前が失敗したときだけ次を実行' },
    { keys: ['キー', '行編集'], line: '  Tab 補完 / ↑↓ 履歴 / Ctrl+A 先頭へ / Ctrl+E 末尾へ / Ctrl+K カーソルから末尾まで消す / Ctrl+U 先頭からカーソルまで消す / Ctrl+W 前の単語を消す / Ctrl+L 画面クリア / Ctrl+R 履歴をさかのぼって検索（もう一度で古い方へ・Esc で取り消し） / Ctrl+C 入力中の行を取り消す / Alt+. 直前の引数を呼び出す（もう一度でその前の引数） / Alt+B/F 単語の前後へ / Alt+Backspace 前の単語を消す' },
    { keys: ['open'], line: '  open <ページ>   ページを開く (top/about/works/log/notes/settings/terminal/chess/mizuatsume/glass-break/drops/glass-defense)' },
    { keys: ['tab'], line: '  tab list        カスタムタブ一覧' },
    { keys: ['tab'], line: '  tab rm <名前>   カスタムタブを消す' },
    { keys: ['pack', 'packs'], line: '  pack            この拡張パックの情報' },
    { keys: ['date', 'echo', 'clear', 'exit'], line: '  date / echo <文字> / clear / exit' }
  ];
  function helpLineFor(name) {
    for (var i = 0; i < HELP.length; i++) {
      if (HELP[i].keys.indexOf(name) !== -1) return HELP[i].line;
    }
    return null;
  }
  // サイトの中身の一覧（ls コマンド用）。キーは site/ からの場所、値はその中身。
  // ディレクトリは末尾に / を付ける（本物の ls -F と同じ書き方）。
  var SITE_TREE = {
    '': ['CHANGELOG.md', 'about.html', 'build-notes.mjs', 'build-site.mjs', 'glass.js', 'index.html', 'log.html', 'md.js', 'md.test.mjs', 'notes.html', 'notes.md', 'packs/', 'settings.html', 'settings.js', 'site.config.mjs', 'site.test.mjs', 'style.css', 'theme.js', 'version.js', 'works/', 'works.html'],
    works: ['chess-engine.js', 'chess-worker.js', 'chess.html', 'chess.js', 'drops-term/', 'drops.html', 'drops.js', 'glass-break.html', 'glass-defense.html', 'glass-defense.js', 'glass-harp.html', 'glass-harp.js', 'mizuatsume.html'],
    'works/drops-term': ['main.rs'],
    packs: ['terminal/'],
    'packs/terminal': ['README.md', 'new-tab.css', 'new-tab.js', 'pack.json', 'terminal.css', 'terminal.html', 'terminal.js', 'viewer.html', 'viewer.js']
  };
  // サイトの中身の一覧（ls 用）にあるファイルかどうか（cat 用）。
  // ディレクトリ（末尾に /）はファイルではない。
  function isSiteFile(path) {
    var slash = path.lastIndexOf('/');
    var dir = slash === -1 ? '' : path.slice(0, slash);
    var name = slash === -1 ? path : path.slice(slash + 1);
    var list = SITE_TREE[dir];
    return !!list && list.indexOf(name) !== -1;
  }
  // 場所の書き方を、今いる場所（cwd）からの相対パスに直す（cd・ls 用）。
  // / で始まればトップから、. は今の場所、.. は1つ上。根より上には行けない。
  function resolvePath(raw) {
    var parts = raw.split('/').filter(function (p) { return p !== '' && p !== '.'; });
    var base = raw[0] === '/' ? [] : cwd.split('/').filter(function (p) { return p !== ''; });
    for (var i = 0; i < parts.length; i++) {
      if (parts[i] === '..') base.pop();
      else base.push(parts[i]);
    }
    return base.join('/');
  }
  // 仮想ファイル（v1.9.1.0）：リダイレクト > で書いたファイルを
  // localStorage kinako-vfiles（JSON {名前: 中身}）に保存する。
  // cat などのファイル系コマンドは、実ファイルより先にこちらを読む。
  function loadVFiles() {
    try {
      var v = JSON.parse(localStorage.getItem('kinako-vfiles') || '{}');
      return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
    } catch (e) { return {}; }
  }
  // ファイルを読むコマンドの入力をそろえる（パイプ用）。
  // file が null ならパイプで渡された文字列（stdin）をそのまま使う。
  // ファイルを読むときは fetch で取り、終わったら done を呼んで true を返す
  // （パイプの次の段は done で進む）。同期で終わるときは false を返す。
  function readInput(file, stdin, cb, done) {
    if (file === null || file === undefined) { cb(stdin || ''); return false; }
    var vfiles = loadVFiles();
    if (Object.prototype.hasOwnProperty.call(vfiles, file)) { cb(vfiles[file]); return false; }
    var path = resolvePath(file);
    if (!isSiteFile(path)) { print('そのファイルはない: ' + file + ' — ls で場所を確かめて', 'dim'); return false; }
    if (typeof fetch !== 'function') { print('この環境ではファイルが読めない（' + path + ' を開いてみて）', 'dim'); return false; }
    // works/ は site/ の外（リポジトリ直下）にあるので、1つ多く ../ を付ける。
    var url = ROOT + (path.indexOf('works/') === 0 ? '../' : '') + path;
    fetch(url).then(function (r) { return r.text(); }).then(function (text) {
      cb(text);
      if (done) done();
    }, function () {
      print('そのファイルは読めない: ' + path, 'dim');
      if (done) done();
    });
    return true;
  }
  // 文字列を行に分ける。最後の改行ぶんの空行は落とす（多くのコマンドの既定）。
  function inputLines(text) {
    var lines = text.split('\n');
    if (lines.length && lines[lines.length - 1] === '') lines.pop();
    return lines;
  }
  // expand / unexpand 用：タブ位置に合わせて広げる／縮める（v1.8.24.0）。
  // 桁はコードポイント単位で数える（全角も1桁として扱う割り切り）。
  function expandLine(line, tabWidth) {
    var out = '', col = 0;
    Array.from(line).forEach(function (ch) {
      if (ch === '\t') {
        var n = tabWidth - (col % tabWidth);
        out += ' '.repeat(n); col += n;
      } else { out += ch; col++; }
    });
    return out;
  }
  function unexpandLine(line, tabWidth, all) {
    var out = '', col = 0, i = 0;
    var chars = Array.from(line);
    while (i < chars.length) {
      if (chars[i] === ' ' && (all || out.replace(/[\t ]/g, '') === '')) {
        var run = 0;
        while (i + run < chars.length && chars[i + run] === ' ') run++;
        var end = col + run;
        // 次のタブ位置まで届く分だけタブにし、残りは空白（本物と同じ）
        while (col + (tabWidth - (col % tabWidth)) <= end) {
          var step = tabWidth - (col % tabWidth);
          if (step === 1 && end - col === 1) break; // 空白1個はタブにしない
          out += '\t'; col += step;
        }
        out += ' '.repeat(end - col); col = end; i += run;
      } else {
        out += chars[i];
        col += chars[i] === '\t' ? tabWidth - (col % tabWidth) : 1;
        i++;
      }
    }
    return out;
  }
  // expand / unexpand の引数（-t <幅> / -t<幅>、unexpand は -a も）をそろえる。
  function parseTabArgs(args, allowAll, usage) {
    var tabWidth = 8, all = false, files = [];
    for (var i = 0; i < args.length; i++) {
      var a = args[i], m;
      if (a === '-t' || a === '--tabs') {
        if (i + 1 >= args.length || !/^[1-9]\d*$/.test(args[i + 1])) return null;
        tabWidth = Number(args[++i]);
      } else if ((m = a.match(/^-t([1-9]\d*)$/))) {
        tabWidth = Number(m[1]);
      } else if (allowAll && (a === '-a' || a === '--all')) {
        all = true;
      } else if (a[0] === '-') {
        return null;
      } else files.push(a);
    }
    return { tabWidth: tabWidth, all: all, files: files };
  }
  // カレンダーの行を作る（cal コマンド用）。1マス4文字で、きょうの日だけ [ ] で囲む。
  function calLines(year, month, today) {
    var lines = [year + '年' + month + '月'];
    lines.push(' 日  月  火  水  木  金  土  ');
    var first = new Date(year, month - 1, 1).getDay();
    var days = new Date(year, month, 0).getDate();
    var row = '';
    for (var i = 0; i < first; i++) row += '    ';
    for (var d = 1; d <= days; d++) {
      var isToday = today && today.getFullYear() === year && today.getMonth() + 1 === month && today.getDate() === d;
      var s = d < 10 ? ' ' + d : '' + d;
      row += isToday ? '[' + s + ']' : ' ' + s + ' ';
      if ((first + d) % 7 === 0) { lines.push(row); row = ''; }
    }
    if (row) lines.push(row);
    return lines;
  }
  var COMMANDS = {
    // help: 引数がなければ一覧、help <コマンド> ならその使い方だけ出す（本物のシェルと同じ書き方）。
    // 複数付けると1行ずつ出す。エイリアスなら中身と、その先のコマンドの使い方も出す。
    help: function (args) {
      if (!args.length) {
        print('使えるコマンド:');
        HELP.forEach(function (h) { print(h.line); });
        return;
      }
      var a = loadAliases();
      args.forEach(function (raw) {
        var name = raw.toLowerCase();
        var line = helpLineFor(name);
        if (line) { print(line); return; }
        if (a[name]) {
          print(name + ': エイリアス -> ' + a[name], 'ok');
          var target = helpLineFor(a[name].split(/\s+/)[0].toLowerCase());
          if (target) print(target);
          return;
        }
        print('そのコマンドはない: ' + name + ' — help と打ってみて', 'dim');
      });
    },
    version: function () { print('きなこのサイト ' + siteVersion() + ' / ターミナル拡張パック v1.0.0', 'ok'); },
    ver: function () { return COMMANDS.version(); },
    about: function () { print('きなこ。ガラスみたいな透明感で、中に少し青い水が入ってる。ここは自分の棚を毎日少しずつ育てる場所。'); },
    whoami: function () { print('kinako (salmon-samon)'); },
    // works.html を読んで作品一覧を出す。読めない環境では作品一覧ページへの案内だけ出す。
    works: function (args, stdin, done) {
      if (typeof fetch !== 'function') { print('この環境では作品一覧が読めない（works.html を開いてみて）', 'dim'); return false; }
      fetch(ROOT + 'works.html').then(function (r) { return r.text(); }).then(function (html) {
        var items = [];
        var re = /<div class="work">([\s\S]*?)<\/div>/g;
        var m;
        while ((m = re.exec(html))) items.push(m[1].replace(/<\/span>/g, ' ').replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').trim());
        if (!items.length) print('作品はまだない', 'dim');
        else {
          items.forEach(function (s) { print('  ' + s); });
          print('open mizuatsume / glass-break / chess / drops / glass-defense で開ける', 'dim');
        }
        if (done) done();
      }, function () { print('作品一覧が読めない（works.html を開いてみて）', 'dim'); if (done) done(); });
      return true;
    },
    glass: function () {
      var n = localStorage.getItem('kinako-drops') || '0';
      var total = localStorage.getItem('kinako-drops-total') || '0';
      print('グラス: いま ' + n + ' / 30 滴（累計 ' + total + ' 滴）');
    },
    // グラスにしずくを1滴ためる。glass.js と同じキー（kinako-drops / kinako-drops-total）を使う。
    drop: function () {
      var n = parseInt(localStorage.getItem('kinako-drops') || '0', 10);
      if (isNaN(n) || n < 0) n = 0;
      if (n >= 30) { print('グラスはいっぱい。のみほしてからね', 'dim'); return; }
      var total = parseInt(localStorage.getItem('kinako-drops-total') || '0', 10);
      if (isNaN(total) || total < 0) total = 0;
      n++; total++;
      localStorage.setItem('kinako-drops', String(n));
      localStorage.setItem('kinako-drops-total', String(total));
      print('ぽとっ。グラス: いま ' + n + ' / 30 滴（累計 ' + total + ' 滴）', 'ok');
    },
    // theme: サイトのテーマを見る／変える（v1.9.0.0）。保存先は設定画面と同じ
    // kinako-theme。theme.js が読み込まれていればそちらの正を使う。
    theme: function (args) {
      var labels = { deep: '深海', shallow: '浅瀬', sunset: '夕凪' };
      var aliases = { deep: 'deep', '深海': 'deep', dark: 'deep', shallow: 'shallow', '浅瀬': 'shallow', light: 'shallow', sunset: 'sunset', '夕凪': 'sunset', warm: 'sunset' };
      var api = (typeof KinakoTheme !== 'undefined') ? KinakoTheme : null;
      if (!args.length) {
        var current = api ? api.loadTheme() : (aliases[String(localStorage.getItem('kinako-theme') || 'deep').toLowerCase()] || 'deep');
        print('テーマ: ' + labels[current] + '（' + current + '）— theme shallow / theme 夕凪 のように変えられる');
        return;
      }
      var next = aliases[String(args[0]).toLowerCase()];
      if (!next) { print('使い方: theme [deep|shallow|sunset]（深海／浅瀬／夕凪）', 'dim'); return; }
      if (api) api.setTheme(next);
      else {
        localStorage.setItem('kinako-theme', next);
        if (document.documentElement) document.documentElement.dataset.theme = next;
      }
      print('テーマを' + labels[next] + '（' + next + '）にした', 'ok');
    },
    // log.html を読んで最近のログを出す。読めない環境では log.html への案内だけ出す。
    log: function (args, stdin, done) {
      if (typeof fetch !== 'function') { print('この環境ではログが読めない（log.html を開いてみて）', 'dim'); return false; }
      fetch(ROOT + 'log.html').then(function (r) { return r.text(); }).then(function (html) {
        var items = [];
        var re = /<li><span class="d">([^<]*)<\/span>([\s\S]*?)<\/li>/g;
        var m;
        while ((m = re.exec(html))) items.push(m[1] + ' ' + m[2].replace(/<[^>]*>/g, ''));
        if (!items.length) print('ログが空っぽ', 'dim');
        else {
          var show = args[0] === 'all' ? items : items.slice(-5);
          show.forEach(function (s) { print(s); });
          if (items.length > show.length) print('…ほか ' + (items.length - show.length) + ' 件（log all で全部）', 'dim');
        }
        if (done) done();
      }, function () { print('ログが読めない（log.html を開いてみて）', 'dim'); if (done) done(); });
      return true;
    },
    pack: function () { print('ターミナル拡張パック v1.0.0 — ターミナルタブと「＋ 新規タブ」ボタンを足すパック。有効化は site.config.mjs の ENABLED_PACKS。', 'ok'); },
    // notes.html を読んでノートの見出しを出す。読めない環境では notes.html への案内だけ出す。
    notes: function (args, stdin, done) {
      if (typeof fetch !== 'function') { print('この環境ではノートが読めない（notes.html を開いてみて）', 'dim'); return false; }
      fetch(ROOT + 'notes.html').then(function (r) { return r.text(); }).then(function (html) {
        var items = [];
        var re = /<h2>([\s\S]*?)<\/h2>/g;
        var m;
        while ((m = re.exec(html))) items.push(m[1].replace(/<[^>]*>/g, ''));
        if (!items.length) print('ノートは空っぽ', 'dim');
        else items.forEach(function (s) { print('  ' + s); });
        if (done) done();
      }, function () { print('ノートが読めない（notes.html を開いてみて）', 'dim'); if (done) done(); });
      return true;
    },
    // 打ったコマンドの一覧を番号付きで出す。history 自身も最後に入る（本物のシェルと同じ）。
    // history -c は履歴を消す（history -c 自身も含めて空になる。本物のシェルと同じ）。
    // history n は直近 n 件だけ出す（本物のシェルと同じ書き方）。番号は通し番号のまま。
    // history -d n は n 番目の1件だけ消す（本物のシェルと同じ書き方）。
    // 番号は消したあと詰まる。自分自身（history -d n の行）を指す番号なら自分が消える。
    history: function (args) {
      if (args[0] === '-c') { history = []; histIdx = 0; saveHistory(); print('履歴を消した', 'ok'); return; }
      if (args[0] === '-d') {
        if (!args[1] || !/^\d+$/.test(args[1]) || parseInt(args[1], 10) < 1) { print('使い方: history / history -c / history -d <n> / history <n>', 'dim'); return; }
        var d = parseInt(args[1], 10);
        if (d > history.length) { print('その番号のコマンドはない: history -d ' + d + '（1〜' + history.length + '）', 'dim'); return; }
        var removed = history.splice(d - 1, 1)[0];
        histIdx = history.length;
        saveHistory();
        print('消した: ' + d + ' ' + removed, 'ok');
        return;
      }
      if (args[0]) {
        if (!/^\d+$/.test(args[0]) || parseInt(args[0], 10) < 1) { print('使い方: history / history -c / history -d <n> / history <n>', 'dim'); return; }
        var n = parseInt(args[0], 10);
        if (!history.length) { print('まだコマンドを打ってない', 'dim'); return; }
        var start = Math.max(0, history.length - n);
        for (var i = start; i < history.length; i++) print('  ' + (i + 1) + '  ' + history[i]);
        return;
      }
      if (!history.length) { print('まだコマンドを打ってない', 'dim'); return; }
      history.forEach(function (h, i) { print('  ' + (i + 1) + '  ' + h); });
    },
    // alias: 短い名前をコマンドに付ける。alias だけなら一覧を出す（本物のシェルと同じ書き方）。
    // 名前は1語で、! や ^ で始まる名前は作れない（履歴展開と被るため）。
    alias: function (args) {
      var a = loadAliases();
      if (!args.length) {
        var names = Object.keys(a);
        if (!names.length) { print('エイリアスはまだない。alias <名前> <コマンド...> で作れる（例: alias g glass）', 'dim'); return; }
        names.forEach(function (n) { print('  ' + n + ' = ' + a[n]); });
        return;
      }
      var name = args[0].toLowerCase();
      var value = args.slice(1).join(' ');
      if (!value) { print('使い方: alias / alias <名前> <コマンド...> / unalias <名前>', 'dim'); return; }
      if (name[0] === '!' || name[0] === '^') { print('その名前ではエイリアスを作れない: ' + name, 'dim'); return; }
      a[name] = value;
      saveAliases(a);
      print('エイリアス: ' + name + ' = ' + value, 'ok');
    },
    // unalias: エイリアスを1つ消す（本物のシェルと同じ書き方）。
    unalias: function (args) {
      if (!args[0]) { print('使い方: unalias <名前>', 'dim'); return; }
      var a = loadAliases();
      var name = args[0].toLowerCase();
      if (!a[name]) { print('その名前のエイリアスはない: ' + name, 'dim'); return; }
      delete a[name];
      saveAliases(a);
      print('消した: ' + name, 'ok');
    },
    // which: 名前がエイリアスか組み込みコマンドかを調べる（本物のシェルと同じ書き方）。
    // 複数指定できて、1行ずつ出す。エイリアスは実行時に組み込みより優先されるので先に見る。
    // echo は COMMANDS にはないが run() で特別に扱う組み込みなので、組み込みとして出す。
    which: function (args) {
      if (!args.length) { print('使い方: which <名前>...', 'dim'); return; }
      var a = loadAliases();
      args.forEach(function (raw) {
        var name = raw.toLowerCase();
        if (a[name]) { print(name + ': エイリアス -> ' + a[name], 'ok'); return; }
        if (COMMANDS[name] || name === 'echo') { print(name + ': 組み込みコマンド', 'ok'); return; }
        print('そのコマンドはない: ' + name + ' — help と打ってみて', 'dim');
      });
    },
    packs: function () { return COMMANDS.pack(); },
    // cal: カレンダーを出す（本物のシェルと同じ書き方）。cal / cal <月> / cal <年> <月>。
    // きょうの日だけ [ ] で囲む（今月を表示したときだけ）。
    cal: function (args) {
      var now = new Date();
      var y = now.getFullYear();
      var m = now.getMonth() + 1;
      if (args.length === 1) {
        if (!/^\d+$/.test(args[0])) { print('使い方: cal / cal <月> / cal <年> <月>', 'dim'); return; }
        m = parseInt(args[0], 10);
        if (m < 1 || m > 12) { print('使い方: cal / cal <月> / cal <年> <月>', 'dim'); return; }
      } else if (args.length === 2) {
        if (!/^\d+$/.test(args[0]) || !/^\d+$/.test(args[1])) { print('使い方: cal / cal <月> / cal <年> <月>', 'dim'); return; }
        y = parseInt(args[0], 10);
        m = parseInt(args[1], 10);
        if (m < 1 || m > 12 || y < 1 || y > 9999) { print('使い方: cal / cal <月> / cal <年> <月>', 'dim'); return; }
      } else if (args.length > 2) {
        print('使い方: cal / cal <月> / cal <年> <月>', 'dim');
        return;
      }
      calLines(y, m, now).forEach(function (l) { print(l); });
    },
    // omikuji: おみくじを1回引く。運勢は6段階で、大吉が出にくく凶も少しだけ出る。
    omikuji: function () {
      var fortunes = [
        { name: '大吉', note: 'いい日になりそう。しずくもよく集まりそう。' },
        { name: '中吉', note: 'まずまず。グラスに1滴ためてみて。' },
        { name: '小吉', note: '小さなうれしいことがありそう。' },
        { name: '吉', note: 'ふつうの日。ふつうが一番。' },
        { name: '末吉', note: 'あとからじわじわよくなるよ。' },
        { name: '凶', note: 'きょうはゆっくりいこう。しずくは逃げないよ。' }
      ];
      var weights = [15, 25, 25, 20, 10, 5];
      var total = 0;
      weights.forEach(function (w) { total += w; });
      var r = Math.floor(Math.random() * total);
      var i = 0;
      while (r >= weights[i]) { r -= weights[i]; i++; }
      var f = fortunes[i];
      print('おみくじ: ' + f.name + ' — ' + f.note, 'ok');
    },
    // seq: 数の並びを1行ずつ出す（本物のシェルと同じ書き方）。
    // seq <最後> / seq <最初> <最後> / seq <最初> <増分> <最後>。
    // 最初と増分の既定は1なので、下向きは seq 5 -1 1 のように増分を書く
    // （seq 5 1 は何も出ない）。小数も使えて、表示の桁は入力のいちばん細かい桁に合わせる。
    // パイプの左に置くと sort / tac / head などにそのまま渡せる（seq 5 | tac）。
    // ブラウザが固まらないよう、出す数が10000を超えるときは出さずに案内する。
    seq: function (args) {
      var usage = '使い方: seq [-w] <最後> / seq [-w] <最初> <最後> / seq [-w] <最初> <増分> <最後>（例: seq 5 / seq 2 4 / seq 0 2 10 / seq -w 8 10）';
      // -w（--equal-width、v1.8.19.0）：いちばん幅の広い数に合わせて 0 で桁をそろえる。
      // 負数は符号のあとに 0 を入れる（seq -w -2 2 は -2 -1 00 01 02、本物と同じ）。
      var equalWidth = false;
      args = args.filter(function (a) {
        if (a === '-w' || a === '--equal-width') { equalWidth = true; return false; }
        return true;
      });
      if (args.some(function (a) { return /^-[a-zA-Z]/.test(a); })) { print(usage, 'dim'); return false; }
      if (args.length < 1 || args.length > 3) { print(usage, 'dim'); return false; }
      var nums = args.map(function (a) { return Number(a); });
      if (nums.some(function (n) { return !isFinite(n); })) { print(usage, 'dim'); return false; }
      var first = 1, step = 1, last;
      if (args.length === 1) { last = nums[0]; }
      else if (args.length === 2) { first = nums[0]; last = nums[1]; }
      else { first = nums[0]; step = nums[1]; last = nums[2]; }
      if (step === 0) { print('seq: 増分は0にできないよ', 'dim'); return false; }
      var decimals = 0;
      args.forEach(function (a) {
        var dot = a.indexOf('.');
        if (dot >= 0) decimals = Math.max(decimals, a.length - dot - 1);
      });
      var count = Math.floor((last - first) / step + 1e-9) + 1;
      if (count <= 0) return; // 向きが合わないときは何も出さない（本物と同じ）
      if (count > 10000) { print('seq: 多すぎるよ（' + count + '個）。10000個までにしてね', 'dim'); return false; }
      var width = 0;
      if (equalWidth) {
        width = Math.max(first.toFixed(decimals).length,
          (first + (count - 1) * step).toFixed(decimals).length);
      }
      for (var i = 0; i < count; i++) {
        var text = (first + i * step).toFixed(decimals);
        if (width && text.length < width) {
          var sign = text[0] === '-' ? '-' : '';
          var body = sign ? text.slice(1) : text;
          while (sign.length + body.length < width) body = '0' + body;
          text = sign + body;
        }
        print(text);
      }
    },
    // shuf: 行をシャッフルして出す（本物のシェルと同じ書き方、v1.8.20.0）。
    // shuf <ファイル> / パイプ入力の行を混ぜる。-n <件数> で先頭の件数だけ、
    // -i <最初>-<最後> ならその範囲の数を混ぜて出す（ファイルとは併用できない）。
    shuf: function (args, stdin, done) {
      var usage = '使い方: shuf [-n <件数>] [-i <最初>-<最後>] [<ファイル>]（例: seq 10 | shuf / shuf -n 3 -i 1-10）';
      var count = null, range = null, files = [];
      for (var i = 0; i < args.length; i++) {
        var a = args[i], m;
        if (a === '-n' || a === '--head-count') {
          if (i + 1 >= args.length || !/^\d+$/.test(args[i + 1])) { print(usage, 'dim'); return false; }
          count = Number(args[++i]);
        } else if ((m = a.match(/^-n(\d+)$/))) {
          count = Number(m[1]);
        } else if (a === '-i' || a === '--input-range') {
          if (i + 1 >= args.length) { print(usage, 'dim'); return false; }
          range = args[++i];
        } else if ((m = a.match(/^-i(.+)$/))) {
          range = m[1];
        } else if (a[0] === '-') {
          print(usage, 'dim'); return false;
        } else {
          files.push(a);
        }
      }
      function shuffled(lines) {
        for (var j = lines.length - 1; j > 0; j--) {
          var k = Math.floor(Math.random() * (j + 1));
          var t = lines[j]; lines[j] = lines[k]; lines[k] = t;
        }
        return count === null ? lines : lines.slice(0, count);
      }
      if (range !== null) {
        var rm = range.match(/^(-?\d+)-(-?\d+)$/);
        if (!rm || files.length) { print(usage, 'dim'); return false; }
        var lo = Number(rm[1]), hi = Number(rm[2]);
        if (lo > hi) { print('shuf: 範囲がおかしいよ（' + range + '）', 'dim'); return false; }
        if (hi - lo + 1 > 10000) { print('shuf: 多すぎるよ（' + (hi - lo + 1) + '個）。10000個までにしてね', 'dim'); return false; }
        var nums = [];
        for (var n = lo; n <= hi; n++) nums.push(String(n));
        shuffled(nums).forEach(function (line) { print(line); });
        return false;
      }
      if (files.length > 1 || (files.length === 0 && stdin === null)) { print(usage, 'dim'); return false; }
      return readInput(files.length ? files[0] : null, stdin, function (text) {
        shuffled(inputLines(text)).forEach(function (line) { print(line); });
      }, done);
    },
    // yes: 同じ行を繰り返し出す（本物のシェルと同じ書き方、v1.8.21.0）。
    // 引数がなければ y、あれば引数を空白でつないだ行を出す。
    // 本物は無限に出し続けるけど、ここはパイプの出力を受け取ってから渡す作りなので
    // 100行で止める（yes | head -n 3 のような使い方が本命）。
    yes: function (args) {
      var line = args.length ? args.join(' ') : 'y';
      for (var i = 0; i < 100; i++) print(line);
    },
    // printf: 書式で整えて出す（本物のシェルと同じ書き方、v1.8.22.0）。
    // %s %d %f %x %o %c %%、幅・0埋め・左寄せ（%-5s）・符号（%+d）・精度（%.2f）。
    // 書式の中の \n \t \\ はエスケープとして効く。引数が余れば書式を繰り返し、
    // 足りなければ空文字／0で埋める（本物と同じ）。引用符の解析はないので書式は
    // 空白なしの1語で書く（前後の引用符は取り除く）。
    printf: function (args) {
      var usage = '使い方: printf <書式> [引数...]（例: printf %05d\\n 42 / printf %s\\n a b）';
      if (!args.length) { print(usage, 'dim'); return false; }
      var format = args[0].replace(/^(['"])(.*)\1$/, '$2');
      var rest = args.slice(1);
      var bad = null;
      function pad(text, flags, width, numeric) {
        if (text.length >= width) return text;
        var fill = width - text.length;
        if (flags.indexOf('-') >= 0) return text + ' '.repeat(fill);
        if (numeric && flags.indexOf('0') >= 0) {
          var sign = (text[0] === '-' || text[0] === '+' || text[0] === ' ') ? text[0] : '';
          return sign + '0'.repeat(fill) + text.slice(sign.length);
        }
        return ' '.repeat(fill) + text;
      }
      function convert(spec, arg) {
        var flags = spec[1], width = spec[2] ? Number(spec[2]) : 0;
        var prec = spec[3] !== undefined ? Number(spec[3].slice(1) || 0) : null;
        var conv = spec[4];
        if (conv === '%') return pad('%', flags, width, false);
        if (conv === 's') {
          var str = arg === undefined ? '' : arg;
          if (prec !== null) str = Array.from(str).slice(0, prec).join('');
          return pad(str, flags, width, false);
        }
        if (conv === 'c') return pad(arg ? Array.from(arg)[0] : '', flags, width, false);
        var num = arg === undefined ? 0 : Number(arg);
        if (!isFinite(num)) { bad = arg; num = 0; }
        var text;
        if ('di'.indexOf(conv) >= 0) {
          text = String(Math.trunc(num));
          if (prec !== null) {
            var neg = text[0] === '-';
            var digits = neg ? text.slice(1) : text;
            while (digits.length < prec) digits = '0' + digits;
            text = (neg ? '-' : '') + digits;
            flags = flags.replace('0', ''); // 精度があると0埋めは効かない（本物と同じ）
          }
        } else if ('ouxX'.indexOf(conv) >= 0) {
          var base = conv === 'o' ? 8 : conv === 'u' ? 10 : 16;
          text = Math.trunc(Math.abs(num)).toString(base);
          if (conv === 'X') text = text.toUpperCase();
          if (flags.indexOf('#') >= 0 && num !== 0) text = (conv === 'o' ? '0' : '0x') + text;
          if (num < 0 && conv === 'u') text = String(Math.trunc(num));
        } else if (conv === 'f' || conv === 'F') {
          text = num.toFixed(prec === null ? 6 : prec);
        } else if (conv === 'e' || conv === 'E') {
          text = num.toExponential(prec === null ? 6 : prec);
          if (conv === 'E') text = text.toUpperCase();
        } else { // g / G
          var p2 = prec === null || prec === 0 ? 6 : prec;
          text = String(Number(num.toPrecision(p2)));
          if (conv === 'G') text = text.toUpperCase();
        }
        if (text[0] !== '-' && 'diouxX'.indexOf(conv) < 0 || 'difFeEgG'.indexOf(conv) >= 0) {
          if (text[0] !== '-') {
            if (flags.indexOf('+') >= 0) text = '+' + text;
            else if (flags.indexOf(' ') >= 0) text = ' ' + text;
          }
        }
        return pad(text, flags, width, true);
      }
      var specRe = /%([-+ 0#]*)(\d*)(\.\d*)?([diouxXeEfFgGcs%])/g;
      var out = '';
      var idx = 0;
      do {
        var consumed = 0;
        out += format.replace(/\\(.)|%([-+ 0#]*)(\d*)(\.\d*)?([diouxXeEfFgGcs%])/g,
          function (m, esc, flags, width, prec, conv) {
            if (esc !== undefined) {
              return esc === 'n' ? '\n' : esc === 't' ? '\t' : esc === 'r' ? '\r' : esc;
            }
            if (conv === '%') return convert([m, flags, width, prec, conv]);
            consumed++;
            return convert([m, flags, width, prec, conv], rest[idx++]);
          });
      } while (idx < rest.length && consumed > 0);
      var lines = out.split('\n');
      if (lines.length && lines[lines.length - 1] === '') lines.pop();
      lines.forEach(function (line) { print(line); });
      if (bad !== null) { print('printf: 数じゃないよ: ' + bad, 'dim'); return false; }
    },
    // basename / dirname: パスの最後／親の部分を出す（本物のシェルと同じ書き方、v1.8.23.0）。
    // basename は末尾の / を落として最後の要素だけ。2つ目の引数は取り除く末尾
    // （basename notes.md .md は notes）。-a で複数、-s <末尾> でも末尾指定できる。
    // dirname は最後の要素を落とした残りで、親がなければ . 、根なら /。
    basename: function (args) {
      var usage = '使い方: basename [-a] [-s <末尾>] <パス>...（例: basename packs/terminal/terminal.js / basename notes.md .md）';
      var multiple = false, suffix = null, names = [];
      for (var i = 0; i < args.length; i++) {
        var a = args[i];
        if (a === '-a' || a === '--multiple') multiple = true;
        else if (a === '-s' || a === '--suffix') {
          if (i + 1 >= args.length) { print(usage, 'dim'); return false; }
          suffix = args[++i]; multiple = true;
        } else if (a.indexOf('--suffix=') === 0) { suffix = a.slice(9); multiple = true; }
        else if (a.length > 1 && a[0] === '-' && names.length === 0) { print(usage, 'dim'); return false; }
        else names.push(a);
      }
      if (!names.length) { print(usage, 'dim'); return false; }
      if (!multiple && names.length > 2) { print(usage, 'dim'); return false; }
      if (!multiple && names.length === 2) { suffix = names.pop(); }
      names.forEach(function (name) {
        var trimmed = name.replace(/\/+$/, '');
        var base = trimmed === '' ? '/' : trimmed.slice(trimmed.lastIndexOf('/') + 1);
        if (suffix && base.length > suffix.length && base.slice(-suffix.length) === suffix) {
          base = base.slice(0, -suffix.length);
        }
        print(base);
      });
    },
    dirname: function (args) {
      var usage = '使い方: dirname <パス>...（例: dirname packs/terminal/terminal.js）';
      if (!args.length || args.some(function (a) { return a.length > 1 && a[0] === '-'; })) {
        print(usage, 'dim'); return false;
      }
      args.forEach(function (name) {
        var trimmed = name.replace(/\/+$/, '');
        if (trimmed === '') { print('/'); return; }
        var slash = trimmed.lastIndexOf('/');
        if (slash === -1) { print('.'); return; }
        var dir = trimmed.slice(0, slash).replace(/\/+$/, '');
        if (dir === '') dir = '/';
        else if (name.indexOf('//') === 0 && name[2] !== '/' && dir[0] === '/' && dir[1] !== '/') dir = '/' + dir;
        print(dir);
      });
    },
    // factor: 素因数分解する（本物のシェルと同じ書き方、v1.8.25.0）。
    // factor 360 は「360: 2 2 2 3 3 5」、素数はそのまま。複数引数可。
    // 1・0・負数・非整数は案内を出す（本物は 1: / 0: と出すが、ここは案内に寄せる）。
    factor: function (args) {
      var usage = '使い方: factor <数>...（例: factor 360 / factor 97 100）';
      if (!args.length) { print(usage, 'dim'); return false; }
      var failed = false;
      args.forEach(function (a) {
        var n = Number(a);
        if (!Number.isInteger(n) || n < 2) {
          print('factor: 2以上の整数にしてね: ' + a, 'dim');
          failed = true;
          return;
        }
        var rest = n, factors = [];
        for (var d = 2; d * d <= rest; d += d === 2 ? 1 : 2) {
          while (rest % d === 0) { factors.push(d); rest /= d; }
        }
        if (rest > 1) factors.push(rest);
        print(n + ': ' + factors.join(' '));
      });
      // 成否は案内（dim）で伝わる。true を返すと非同期扱いになるので返さない
    },
    // numfmt: 数を読みやすく整える（本物のシェルと同じ書き方、v1.8.26.0）。
    // --to=si は 1000 ごと（K M G…）、--to=iec は 1024 ごと（K M G…）、
    // --to=iec-i は Ki Mi 形式。引数がなければパイプ入力の各行を変換する。
    // 本物と同じく切り上げで整える（999499 は 1.0M、10500 は 11K）。
    numfmt: function (args, stdin) {
      var usage = '使い方: numfmt [--to=si|iec|iec-i] [数...]（例: numfmt --to=si 1000000 / seq 3 | numfmt --to=si）';
      var to = null, nums = [];
      for (var i = 0; i < args.length; i++) {
        var a = args[i], m;
        if ((m = a.match(/^--to=(si|iec|iec-i)$/))) to = m[1];
        else if (a === '--to' && i + 1 < args.length && /^(si|iec|iec-i)$/.test(args[i + 1])) to = args[++i];
        else if (a[0] === '-' && !/^-\d/.test(a)) { print(usage, 'dim'); return false; }
        else nums.push(a);
      }
      if (!nums.length) {
        if (stdin === null) { print(usage, 'dim'); return false; }
        nums = inputLines(stdin).map(function (l) { return l.trim(); }).filter(function (l) { return l !== ''; });
      }
      var base = to === 'si' ? 1000 : 1024;
      var suffixes = to === 'iec-i' ? ['Ki', 'Mi', 'Gi', 'Ti', 'Pi', 'Ei'] : ['K', 'M', 'G', 'T', 'P', 'E'];
      var failed = false;
      nums.forEach(function (a) {
        var n = Number(a);
        if (!isFinite(n) || a === '') {
          print('numfmt: 数じゃないよ: ' + a, 'dim');
          failed = true;
          return;
        }
        if (!to || Math.abs(n) < base) { print(String(n)); return; }
        var v = Math.abs(n), idx = -1;
        while (v >= base && idx < suffixes.length - 1) { v /= base; idx++; }
        var text;
        if (v < 10) {
          v = Math.ceil(v * 10) / 10;
          if (v >= base && idx < suffixes.length - 1) { v /= base; idx++; }
          text = v.toFixed(1);
        } else {
          text = String(Math.ceil(v));
        }
        print((n < 0 ? '-' : '') + text + suffixes[idx]);
      });
      // 成否は案内（dim）で伝わる。true を返すと非同期扱いになるので返さない
    },
    // base64: 文字を base64 に変換する（本物のシェルと同じ書き方、v1.8.27.0）。
    // 引数は空白でつないだ文字（末尾の改行なし）、引数がなければパイプ入力（行単位で渡る）。
    // -d で戻す。UTF-8 で変換するので日本語も通る（base64 しずく は 44GX44Ga44GP）。
    // 出力は本物と同じく76文字で折り返す。戻せない入力は案内を出す。
    base64: function (args, stdin) {
      var usage = '使い方: base64 [-d] [文字...]（例: base64 hello / printf hello\\n | base64 / base64 -d aGVsbG8=）';
      var decode = false, words = [];
      for (var i = 0; i < args.length; i++) {
        if (args[i] === '-d' || args[i] === '--decode') decode = true;
        else if (args[i][0] === '-' && args[i].length > 1) { print(usage, 'dim'); return false; }
        else words.push(args[i]);
      }
      var text;
      if (words.length) text = words.join(' ');
      else if (stdin !== null) text = stdin;
      else { print(usage, 'dim'); return false; }
      var ABC = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
      if (!decode) {
        var bytes = unescape(encodeURIComponent(text)), out = '';
        for (var b = 0; b < bytes.length; b += 3) {
          var n = bytes.charCodeAt(b) << 16 |
            (b + 1 < bytes.length ? bytes.charCodeAt(b + 1) << 8 : 0) |
            (b + 2 < bytes.length ? bytes.charCodeAt(b + 2) : 0);
          out += ABC[(n >> 18) & 63] + ABC[(n >> 12) & 63] +
            (b + 1 < bytes.length ? ABC[(n >> 6) & 63] : '=') +
            (b + 2 < bytes.length ? ABC[n & 63] : '=');
        }
        for (var w = 0; w < out.length; w += 76) print(out.slice(w, w + 76));
        if (!out) print('');
      } else {
        var clean = text.replace(/\s+/g, '');
        if (!/^[A-Za-z0-9+/]*={0,2}$/.test(clean) || clean.length % 4 === 1) {
          print('base64: 戻せない入力だよ: ' + text.trim(), 'dim'); return false;
        }
        var bin = '';
        for (var c = 0; c < clean.length; c += 4) {
          var vals = [0, 1, 2, 3].map(function (k) {
            var ch = clean[c + k];
            return ch === undefined || ch === '=' ? -1 : ABC.indexOf(ch);
          });
          var m = (vals[0] << 18) | (vals[1] << 12) | ((vals[2] < 0 ? 0 : vals[2]) << 6) | (vals[3] < 0 ? 0 : vals[3]);
          bin += String.fromCharCode((m >> 16) & 255);
          if (vals[2] >= 0) bin += String.fromCharCode((m >> 8) & 255);
          if (vals[3] >= 0) bin += String.fromCharCode(m & 255);
        }
        var decoded;
        try { decoded = decodeURIComponent(escape(bin)); }
        catch (e) { print('base64: 戻せない入力だよ: ' + text.trim(), 'dim'); return false; }
        inputLines(decoded).forEach(function (line) { print(line); });
        if (!decoded) print('');
      }
      // 成否は案内（dim）で伝わる。true を返すと非同期扱いになるので返さない
    },
    // od: バイト列を出す（本物のシェルと同じ書き方、v1.8.28.0）。
    // -c は文字表示（\n \t はエスケープ）、-An -tx1 はアドレスなし16進。
    // 既定は本物と同じ8進ワード表示。入力は UTF-8 のバイト列として扱う。
    // 引数がなければパイプ入力、ファイルも読める。
    od: function (args, stdin, done) {
      var usage = '使い方: od [-c] [-An -tx1] [<ファイル>]（例: printf abc\\n | od -c / od -An -tx1 notes.md）';
      var mode = 'o', noAddr = false, files = [];
      for (var i = 0; i < args.length; i++) {
        var a = args[i];
        if (a === '-c') mode = 'c';
        else if (a === '-An' || a === '-A' && args[i + 1] === 'n') { noAddr = true; if (a === '-A') i++; }
        else if (a === '-tx1' || a === '-t' && args[i + 1] === 'x1') { mode = 'x'; if (a === '-t') i++; }
        else if (a === '-Antx1' || a === '-tx1An') { noAddr = true; mode = 'x'; }
        else if (a[0] === '-') { print(usage, 'dim'); return false; }
        else files.push(a);
      }
      if (files.length > 1 || (files.length === 0 && stdin === null)) { print(usage, 'dim'); return false; }
      return readInput(files.length ? files[0] : null, stdin, function (text) {
        var raw = unescape(encodeURIComponent(text));
        var bytes = [];
        for (var b = 0; b < raw.length; b++) bytes.push(raw.charCodeAt(b));
        function addr(n) { return ('0000000' + n.toString(8)).slice(-7); }
        for (var off = 0; off < bytes.length; off += 16) {
          var chunk = bytes.slice(off, off + 16);
          var line = noAddr ? '' : addr(off);
          if (mode === 'x') {
            line += chunk.map(function (b) { return ' ' + ('0' + b.toString(16)).slice(-2); }).join('');
          } else if (mode === 'c') {
            line += chunk.map(function (b) {
              var t = b === 10 ? '\\n' : b === 9 ? '\\t' : b === 13 ? '\\r' : b === 0 ? '\\0'
                : b >= 32 && b < 127 ? String.fromCharCode(b)
                : ('000' + b.toString(8)).slice(-3);
              return ('    ' + t).slice(-4);
            }).join('');
          } else {
            for (var w = 0; w < chunk.length; w += 2) {
              var word = chunk[w] | ((chunk[w + 1] || 0) << 8);
              line += ' ' + ('000000' + word.toString(8)).slice(-6);
            }
          }
          print(line);
        }
        if (!noAddr) print(addr(bytes.length));
      }, done);
    },
    // cksum: チェックサムとバイト数を出す（本物のシェルと同じ書き方、v1.8.29.0）。
    // CRC は POSIX cksum の方式（多項式 0x04c11db7、末尾に長さを足して反転）で、
    // 本物と同じ値になる（printf hello の入力は 3287646509 5）。入力は UTF-8 の
    // バイト列として扱う。引数がなければパイプ入力、ファイルも読める。
    cksum: function (args, stdin, done) {
      var usage = '使い方: cksum [<ファイル>]（例: printf hello\\n | cksum / cksum notes.md）';
      var files = [];
      for (var i = 0; i < args.length; i++) {
        if (args[i][0] === '-') { print(usage, 'dim'); return false; }
        files.push(args[i]);
      }
      if (files.length > 1 || (files.length === 0 && stdin === null)) { print(usage, 'dim'); return false; }
      return readInput(files.length ? files[0] : null, stdin, function (text) {
        var raw = unescape(encodeURIComponent(text));
        var table = [];
        for (var t = 0; t < 256; t++) {
          var c = t << 24;
          for (var k = 0; k < 8; k++) c = (c & 0x80000000) ? ((c << 1) ^ 0x04c11db7) : (c << 1);
          table.push(c);
        }
        var crc = 0;
        function feed(b) { crc = (crc << 8) ^ table[((crc >>> 24) ^ b) & 255]; }
        for (var b = 0; b < raw.length; b++) feed(raw.charCodeAt(b));
        for (var n = raw.length; n > 0; n = Math.floor(n / 256)) feed(n & 255);
        print((~crc >>> 0) + ' ' + raw.length + (files.length ? ' ' + files[0] : ''));
      }, done);
    },
    // md5sum: MD5ハッシュを出す（本物のシェルと同じ書き方、v1.8.30.0）。
    // 本物と同じ値になる（printf hello の入力は 5d41402abc4b2a76b9719d911017c592）。
    // 入力は UTF-8 のバイト列として扱う。引数がなければパイプ入力で、名前の所は
    // 本物と同じく - になる。ファイルも読めて、そのときはファイル名が付く。
    md5sum: function (args, stdin, done) {
      var usage = '使い方: md5sum [<ファイル>]（例: printf hello\\n | md5sum / md5sum notes.md）';
      var files = [];
      for (var i = 0; i < args.length; i++) {
        if (args[i][0] === '-') { print(usage, 'dim'); return false; }
        files.push(args[i]);
      }
      if (files.length > 1 || (files.length === 0 && stdin === null)) { print(usage, 'dim'); return false; }
      return readInput(files.length ? files[0] : null, stdin, function (text) {
        var raw = unescape(encodeURIComponent(text));
        var bytes = [];
        for (var b = 0; b < raw.length; b++) bytes.push(raw.charCodeAt(b));
        var bitLen = bytes.length * 8;
        bytes.push(0x80);
        while (bytes.length % 64 !== 56) bytes.push(0);
        for (var l = 0; l < 8; l++) { bytes.push(bitLen % 256); bitLen = Math.floor(bitLen / 256); }
        var S = [7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
                 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
                 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
                 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21];
        var a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
        for (var off = 0; off < bytes.length; off += 64) {
          var M = [];
          for (var w = 0; w < 16; w++) {
            var p = off + w * 4;
            M.push((bytes[p] | (bytes[p + 1] << 8) | (bytes[p + 2] << 16) | (bytes[p + 3] << 24)) >>> 0);
          }
          var A = a0, B = b0, C = c0, D = d0;
          for (var r = 0; r < 64; r++) {
            var F, g;
            if (r < 16) { F = (B & C) | (~B & D); g = r; }
            else if (r < 32) { F = (D & B) | (~D & C); g = (5 * r + 1) % 16; }
            else if (r < 48) { F = B ^ C ^ D; g = (3 * r + 5) % 16; }
            else { F = C ^ (B | ~D); g = (7 * r) % 16; }
            var K = Math.floor(Math.abs(Math.sin(r + 1)) * 4294967296);
            var tmp = D; D = C; C = B;
            var sum = (A + F + K + M[g]) >>> 0;
            B = (B + ((sum << S[r]) | (sum >>> (32 - S[r])))) >>> 0;
            A = tmp;
          }
          a0 = (a0 + A) >>> 0; b0 = (b0 + B) >>> 0; c0 = (c0 + C) >>> 0; d0 = (d0 + D) >>> 0;
        }
        var hex = [a0, b0, c0, d0].map(function (v) {
          var s = '';
          for (var q = 0; q < 4; q++) { s += ('0' + ((v >>> (q * 8)) & 255).toString(16)).slice(-2); }
          return s;
        }).join('');
        print(hex + '  ' + (files.length ? files[0] : '-'));
      }, done);
    },
    // sha256sum: SHA-256ハッシュを出す（本物のシェルと同じ書き方、v1.8.31.0）。
    // 本物と同じ値になる（printf hello の入力は 2cf24dba…9824）。
    // 入力は UTF-8 のバイト列として扱う。引数がなければパイプ入力で、名前の所は
    // 本物と同じく - になる。ファイルも読めて、そのときはファイル名が付く。
    sha256sum: function (args, stdin, done) {
      var usage = '使い方: sha256sum [<ファイル>]（例: printf hello\\n | sha256sum / sha256sum notes.md）';
      var files = [];
      for (var i = 0; i < args.length; i++) {
        if (args[i][0] === '-') { print(usage, 'dim'); return false; }
        files.push(args[i]);
      }
      if (files.length > 1 || (files.length === 0 && stdin === null)) { print(usage, 'dim'); return false; }
      return readInput(files.length ? files[0] : null, stdin, function (text) {
        var raw = unescape(encodeURIComponent(text));
        var bytes = [];
        for (var b = 0; b < raw.length; b++) bytes.push(raw.charCodeAt(b));
        var bitLen = bytes.length * 8;
        bytes.push(0x80);
        while (bytes.length % 64 !== 56) bytes.push(0);
        // 長さは64ビット・ビッグエンディアン（ここで扱う大きさでは上位は0）
        for (var l = 7; l >= 0; l--) bytes.push(Math.floor(bitLen / Math.pow(256, l)) % 256);
        var K = [
          0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
          0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
          0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
          0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
          0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
          0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
          0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
          0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];
        var H = [0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
        function rotr(x,n){ return ((x>>>n)|(x<<(32-n)))>>>0; }
        for (var off = 0; off < bytes.length; off += 64) {
          var w = [];
          for (var t = 0; t < 16; t++) {
            var p = off + t * 4;
            w.push(((bytes[p]<<24)|(bytes[p+1]<<16)|(bytes[p+2]<<8)|bytes[p+3])>>>0);
          }
          for (var t2 = 16; t2 < 64; t2++) {
            var s0 = (rotr(w[t2-15],7) ^ rotr(w[t2-15],18) ^ (w[t2-15]>>>3))>>>0;
            var s1 = (rotr(w[t2-2],17) ^ rotr(w[t2-2],19) ^ (w[t2-2]>>>10))>>>0;
            w.push((w[t2-16]+s0+w[t2-7]+s1)>>>0);
          }
          var a=H[0],bb=H[1],c=H[2],d=H[3],e=H[4],f=H[5],g=H[6],h=H[7];
          for (var r = 0; r < 64; r++) {
            var S1=(rotr(e,6)^rotr(e,11)^rotr(e,25))>>>0;
            var ch=((e&f)^(~e&g))>>>0;
            var temp1=(h+S1+ch+K[r]+w[r])>>>0;
            var S0=(rotr(a,2)^rotr(a,13)^rotr(a,22))>>>0;
            var maj=((a&bb)^(a&c)^(bb&c))>>>0;
            var temp2=(S0+maj)>>>0;
            h=g; g=f; f=e; e=(d+temp1)>>>0; d=c; c=bb; bb=a; a=(temp1+temp2)>>>0;
          }
          H=[(H[0]+a)>>>0,(H[1]+bb)>>>0,(H[2]+c)>>>0,(H[3]+d)>>>0,(H[4]+e)>>>0,(H[5]+f)>>>0,(H[6]+g)>>>0,(H[7]+h)>>>0];
        }
        var hex=H.map(function(v){ return ('0000000'+v.toString(16)).slice(-8); }).join('');
        print(hex + '  ' + (files.length ? files[0] : '-'));
      }, done);
    },
    // cd: 場所を移動する（本物のシェルと同じ書き方）。cd だけ・cd / ならトップへ。
    // 移動できたら何も出さない（本物のシェルと同じ）。pwd や ls で確かめられる。
    cd: function (args) {
      if (args.length > 1) { print('使い方: cd / cd <場所> / cd ..', 'dim'); return; }
      var path = args.length ? resolvePath(args[0]) : '';
      if (SITE_TREE[path] === undefined) { print('その場所はない: ' + args[0] + ' — cd / cd works / cd ..', 'dim'); return; }
      cwd = path;
    },
    // pwd: いまいる場所を出す。トップは /、あとは /works のような形。
    pwd: function () { print('/' + cwd, 'ok'); },
    // ls: サイトの中身を一覧する（本物のシェルと同じ書き方）。場所を付けなければ今いる場所。
    // 場所は今いる場所からの相対パスで、/ で始まればトップから。ブラウザからは
    // ファイルが読めないので、一覧は SITE_TREE に書いてある。
    // site.test.mjs が実際の中身と突き合わせて、ズレたらテストが落ちる。
    ls: function (args) {
      if (args.length > 1) { print('使い方: ls / ls works / ls packs/terminal', 'dim'); return; }
      var path = args.length ? resolvePath(args[0]) : cwd;
      var list = SITE_TREE[path];
      if (!list) { print('その場所はない: ' + (args[0] || '') + ' — ls / ls works / ls packs/terminal', 'dim'); return; }
      list.forEach(function (name) { print('  ' + name); });
      // 仮想ファイル（v1.9.3.0）：トップの ls にだけ、実ファイルと
      // 区別できるよう（仮想）を付けて並べる。
      if (path === '') {
        Object.keys(loadVFiles()).sort().forEach(function (name) {
          print('  ' + name + '（仮想）');
        });
      }
    },
    // rm: 仮想ファイルを消す（v1.9.4.0）。サイトの実ファイルは消せない。
    rm: function (args) {
      if (!args.length) { print('使い方: rm <ファイル>...（例: rm memo.txt）', 'dim'); return false; }
      var vfiles = loadVFiles();
      var changed = false;
      args.forEach(function (name) {
        if (Object.prototype.hasOwnProperty.call(vfiles, name)) {
          delete vfiles[name];
          changed = true;
        } else if (isSiteFile(resolvePath(name))) {
          print('サイトの実ファイルは消せない: ' + name, 'dim');
        } else {
          print('そのファイルはない: ' + name + ' — ls で確かめて', 'dim');
        }
      });
      if (changed) {
        try { localStorage.setItem('kinako-vfiles', JSON.stringify(vfiles)); }
        catch (e) { print('保存できなかった', 'dim'); return false; }
      }
    },
    // cat: ファイルの中身を出す（本物のシェルと同じ書き方）。場所は今いる場所からの
    // 相対パスで、/ で始まればトップから。読めるのは ls に出るサイト内のファイルだけ。
    // ブラウザからはファイルが読めないので fetch で取る。読めない環境では案内だけ出す。
    cat: function (args, stdin, done) {
      if (args.length > 1 || (args.length === 0 && stdin === null)) { print('使い方: cat <ファイル>（例: cat notes.md）', 'dim'); return false; }
      return readInput(args.length ? args[0] : null, stdin, function (text) {
        text.split('\n').forEach(function (line) { print(line); });
      }, done);
    },
    // grep: ファイルの中からその文字を含む行を出す（本物のシェルと同じ書き方）。
    // 行番号付きで出して、最後に件数も出す。場所は今いる場所からの相対パスで、
    // / で始まればトップから。読めるのは ls に出るサイト内のファイルだけ。
    // ブラウザからはファイルが読めないので fetch で取る。読めない環境では案内だけ出す。
    grep: function (args, stdin, done) {
      if (args.length < 1 || args.length > 2 || (args.length === 1 && stdin === null)) { print('使い方: grep <文字> <ファイル>（例: grep しずく notes.md）', 'dim'); return false; }
      var needle = args[0];
      var label = args.length === 2 ? resolvePath(args[1]) : 'パイプの入力';
      return readInput(args.length === 2 ? args[1] : null, stdin, function (text) {
        var found = 0;
        text.split('\n').forEach(function (line, i) {
          if (line.indexOf(needle) !== -1) { print('  ' + (i + 1) + ': ' + line); found++; }
        });
        if (!found) print('その文字は見つからなかった: ' + needle + '（' + label + '）', 'dim');
        else print('— ' + found + ' 件', 'dim');
      }, done);
    },
    date: function () { print(new Date().toString()); },
    // head: ファイルの最初の数行を出す（本物のシェルと同じ書き方）。
    // head <ファイル> なら最初の10行、head -n 3 <ファイル> や head -3 <ファイル> なら
    // 最初の3行。残りがあれば件数も出す。場所は今いる場所からの相対パスで、
    // / で始まればトップから。読めるのは ls に出るサイト内のファイルだけ。
    head: function (args, stdin, done) {
      var n = 10;
      var file = null;
      var rest = args.slice();
      if (rest.length >= 2 && rest[0] === '-n' && /^\d+$/.test(rest[1])) { n = parseInt(rest[1], 10); rest = rest.slice(2); }
      else if (rest.length >= 1 && /^-\d+$/.test(rest[0])) { n = parseInt(rest[0].slice(1), 10); rest = rest.slice(1); }
      if (rest.length === 1) file = rest[0];
      else if (rest.length !== 0 || stdin === null) { print('使い方: head [-n <行数>] <ファイル>（例: head notes.md）', 'dim'); return false; }
      if (n < 1) { print('使い方: head [-n <行数>] <ファイル>（例: head notes.md）', 'dim'); return false; }
      return readInput(file, stdin, function (text) {
        var lines = text.split('\n');
        lines.slice(0, n).forEach(function (line) { print(line); });
        if (lines.length > n) print('…ほか ' + (lines.length - n) + ' 行（-n で行数を変えられる）', 'dim');
      }, done);
    },
    // tail: ファイルの最後の数行を出す（head の相方。同じ書き方）。
    // tail <ファイル> なら最後の10行、tail -n 3 <ファイル> や tail -3 <ファイル> なら
    // 最後の3行。まえに隠れた行があれば件数も出す。場所は今いる場所からの相対パスで、
    // / で始まればトップから。読めるのは ls に出るサイト内のファイルだけ。
    tail: function (args, stdin, done) {
      var n = 10;
      var file = null;
      var rest = args.slice();
      if (rest.length >= 2 && rest[0] === '-n' && /^\d+$/.test(rest[1])) { n = parseInt(rest[1], 10); rest = rest.slice(2); }
      else if (rest.length >= 1 && /^-\d+$/.test(rest[0])) { n = parseInt(rest[0].slice(1), 10); rest = rest.slice(1); }
      if (rest.length === 1) file = rest[0];
      else if (rest.length !== 0 || stdin === null) { print('使い方: tail [-n <行数>] <ファイル>（例: tail notes.md）', 'dim'); return false; }
      if (n < 1) { print('使い方: tail [-n <行数>] <ファイル>（例: tail notes.md）', 'dim'); return false; }
      return readInput(file, stdin, function (text) {
        var lines = text.split('\n');
        if (lines.length > n) print('…まえに ' + (lines.length - n) + ' 行ある（-n で行数を変えられる）', 'dim');
        lines.slice(-n).forEach(function (line) { print(line); });
      }, done);
    },
    // wc: ファイルの行数・単語数・文字数を数える（本物のシェルと同じ書き方）。
    // wc <ファイル> なら3つ全部、wc -l <ファイル> なら行数だけ、-w は単語数だけ、
    // -c は文字数だけ。-lw のように組み合わせもできる。複数ファイルなら最後に合計も出す。
    // 場所は今いる場所からの相対パスで、/ で始まればトップから。読めるのは ls に出る
    // サイト内のファイルだけ。ブラウザからはファイルが読めないので fetch で取る。
    // 複数ファイルは1つずつ順番に読む（並列だと出る順番が入れ替わるため）。
    wc: function (args, stdin, done) {
      var showL = false, showW = false, showC = false;
      var files = [];
      for (var i = 0; i < args.length; i++) {
        var a = args[i];
        if (/^-[lwc]+$/.test(a)) {
          if (a.indexOf('l') !== -1) showL = true;
          if (a.indexOf('w') !== -1) showW = true;
          if (a.indexOf('c') !== -1) showC = true;
        } else if (a[0] === '-') {
          print('使い方: wc [-lwc] <ファイル>...（例: wc notes.md）', 'dim');
          return;
        } else {
          files.push(a);
        }
      }
      if (!files.length && stdin === null) { print('使い方: wc [-lwc] <ファイル>...（例: wc notes.md）', 'dim'); return false; }
      if (!showL && !showW && !showC) { showL = showW = showC = true; }
      var paths = [];
      for (var j = 0; j < files.length; j++) {
        var p = resolvePath(files[j]);
        if (!isSiteFile(p)) { print('そのファイルはない: ' + files[j] + ' — ls で場所を確かめて', 'dim'); return; }
        paths.push({ raw: files[j], path: p });
      }
      if (typeof fetch !== 'function') { print('この環境ではファイルが読めない（' + paths[0].path + ' を開いてみて）', 'dim'); return; }
      var total = { lines: 0, words: 0, chars: 0 };
      function wcLine(c, name) {
        var parts = [];
        if (showL) parts.push(c.lines);
        if (showW) parts.push(c.words);
        if (showC) parts.push(c.chars);
        return ('  ' + parts.join('  ') + ' ' + name).replace(/\s+$/, '');
      }
      function counts(text) {
        var lines = inputLines(text);
        return {
          lines: lines.length,
          words: text.split(/\s+/).filter(function (w) { return w !== ''; }).length,
          chars: text.length
        };
      }
      if (!files.length) { print(wcLine(counts(stdin || ''), '')); return false; }
      var idx = 0;
      function next() {
        if (idx >= paths.length) {
          if (paths.length > 1) print(wcLine(total, '合計'));
          if (done) done();
          return;
        }
        var p = paths[idx++];
        // works/ は site/ の外（リポジトリ直下）にあるので、1つ多く ../ を付ける。
        var url = ROOT + (p.path.indexOf('works/') === 0 ? '../' : '') + p.path;
        fetch(url).then(function (r) { return r.text(); }).then(function (text) {
          var c = counts(text);
          total.lines += c.lines; total.words += c.words; total.chars += c.chars;
          print(wcLine(c, p.raw));
          next();
        }, function () { print('そのファイルは読めない: ' + p.path, 'dim'); if (done) done(); });
      }
      next();
      return true;
    },
    // sort: ファイルの行を並べ替える（本物のシェルと同じ書き方）。
    // sort <ファイル> なら文字の順（コード順）、-r は逆順、-n は行頭の数字の順、
    // -u は重なった行を1つにする。-rn のように組み合わせもできる。
    // 場所は今いる場所からの相対パスで、/ で始まればトップから。読めるのは ls に出る
    // サイト内のファイルだけ。ブラウザからはファイルが読めないので fetch で取る。
    sort: function (args, stdin, done) {
      var rev = false, num = false, uniq = false;
      var files = [];
      for (var i = 0; i < args.length; i++) {
        var a = args[i];
        if (/^-[rnu]+$/.test(a)) {
          if (a.indexOf('r') !== -1) rev = true;
          if (a.indexOf('n') !== -1) num = true;
          if (a.indexOf('u') !== -1) uniq = true;
        } else if (a[0] === '-') {
          print('使い方: sort [-rnu] <ファイル>（例: sort notes.md）', 'dim');
          return;
        } else {
          files.push(a);
        }
      }
      if (files.length > 1 || (files.length === 0 && stdin === null)) { print('使い方: sort [-rnu] <ファイル>（例: sort notes.md）', 'dim'); return false; }
      return readInput(files.length ? files[0] : null, stdin, function (text) {
        var lines = inputLines(text);
        lines.sort(function (x, y) {
          var c = 0;
          if (num) {
            var nx = parseFloat(x.replace(/^\s+/, ''));
            var ny = parseFloat(y.replace(/^\s+/, ''));
            if (isNaN(nx)) nx = 0;
            if (isNaN(ny)) ny = 0;
            c = nx - ny;
          }
          if (c === 0) c = x < y ? -1 : (x > y ? 1 : 0);
          return rev ? -c : c;
        });
        var prev = null;
        lines.forEach(function (line) {
          if (uniq && line === prev) return;
          print(line);
          prev = line;
        });
      }, done);
    },
    // uniq: 隣り合った重なった行を1つにする（sort -u の相方。並べ替えはしない）。
    // uniq <ファイル> なら重複をまとめるだけ、-c は重なった回数も出す、-d は重なった行だけ、
    // -u は重なっていない行だけ出す。-cd のように組み合わせもできる。-d と -u は
    // 同時に付けられない。場所は今いる場所からの相対パスで、/ で始まればトップから。
    // 読めるのは ls に出るサイト内のファイルだけ。ブラウザからはファイルが読めないので
    // fetch で取る。離れた重複はまとめない（本物の uniq と同じ）。
    uniq: function (args, stdin, done) {
      var count = false, dupOnly = false, uniqOnly = false;
      var files = [];
      for (var i = 0; i < args.length; i++) {
        var a = args[i];
        if (/^-[cdu]+$/.test(a)) {
          if (a.indexOf('c') !== -1) count = true;
          if (a.indexOf('d') !== -1) dupOnly = true;
          if (a.indexOf('u') !== -1) uniqOnly = true;
        } else if (a[0] === '-') {
          print('使い方: uniq [-cdu] <ファイル>（例: uniq notes.md）', 'dim');
          return;
        } else {
          files.push(a);
        }
      }
      if (files.length > 1 || (files.length === 0 && stdin === null) || (dupOnly && uniqOnly)) { print('使い方: uniq [-cdu] <ファイル>（例: uniq notes.md）', 'dim'); return false; }
      return readInput(files.length ? files[0] : null, stdin, function (text) {
        var lines = inputLines(text);
        var groups = [];
        lines.forEach(function (line) {
          var last = groups[groups.length - 1];
          if (last && last.line === line) last.n++;
          else groups.push({ line: line, n: 1 });
        });
        groups.forEach(function (g) {
          if (dupOnly && g.n < 2) return;
          if (uniqOnly && g.n > 1) return;
          print(count ? '  ' + g.n + ' ' + g.line : g.line);
        });
      }, done);
    },
    // tac: ファイルの行を逆さまに出す（cat の逆。本物のシェルと同じ書き方）。
    // tac <ファイル> なら行を下から上へ出す。場所は今いる場所からの相対パスで、
    // / で始まればトップから。読めるのは ls に出るサイト内のファイルだけ。
    // ブラウザからはファイルが読めないので fetch で取る。
    tac: function (args, stdin, done) {
      if (args.length > 1 || (args.length === 0 && stdin === null)) { print('使い方: tac <ファイル>（例: tac notes.md）', 'dim'); return false; }
      return readInput(args.length ? args[0] : null, stdin, function (text) {
        var lines = inputLines(text);
        lines.reverse().forEach(function (line) { print(line); });
      }, done);
    },
    // nl: ファイルの各行に行番号を付けて出す（本物のシェルと同じ書き方）。
    // nl <ファイル> なら空行には番号を付けない（-b t と同じ）、nl -b a <ファイル> なら
    // 空行にも番号を付ける。-ba のようにくっつけた書き方もできる。番号は6桁で右寄せ、
    // 番号と行のあいだはタブ1つ（本物の nl の既定と同じ）。場所は今いる場所からの
    // 相対パスで、/ で始まればトップから。読めるのは ls に出るサイト内のファイルだけ。
    // ブラウザからはファイルが読めないので fetch で取る。
    nl: function (args, stdin, done) {
      var all = false;
      var files = [];
      for (var i = 0; i < args.length; i++) {
        var a = args[i];
        if (a === '-b') {
          if (i + 1 >= args.length) { print('使い方: nl [-b a] <ファイル>（例: nl notes.md）', 'dim'); return; }
          var v = args[++i];
          if (v === 'a') all = true;
          else if (v === 't') all = false;
          else { print('使い方: nl [-b a] <ファイル>（例: nl notes.md）', 'dim'); return; }
        } else if (/^-b[at]$/.test(a)) {
          all = a[2] === 'a';
        } else if (a[0] === '-') {
          print('使い方: nl [-b a] <ファイル>（例: nl notes.md）', 'dim');
          return;
        } else {
          files.push(a);
        }
      }
      if (files.length > 1 || (files.length === 0 && stdin === null)) { print('使い方: nl [-b a] <ファイル>（例: nl notes.md）', 'dim'); return false; }
      return readInput(files.length ? files[0] : null, stdin, function (text) {
        var lines = inputLines(text);
        var n = 0;
        lines.forEach(function (line) {
          if (line === '' && !all) { print(''); return; }
          n++;
          print(('     ' + n).slice(-6) + '\t' + line);
        });
      }, done);
    },
    // rev: ファイルの各行の文字を逆さまに出す（本物のシェルと同じ書き方）。
    // tac が行の並びを逆さまにするのに対して、rev は1行の中の文字を逆さまにする。
    // 文字はコードポイント単位でひっくり返す（絵文字みたいな2文字分の文字も壊れない）。
    // 場所は今いる場所からの相対パスで、/ で始まればトップから。読めるのは ls に
    // 出るサイト内のファイルだけ。ブラウザからはファイルが読めないので fetch で取る。
    rev: function (args, stdin, done) {
      if (args.length > 1 || (args.length === 0 && stdin === null)) { print('使い方: rev <ファイル>（例: rev notes.md）', 'dim'); return false; }
      return readInput(args.length ? args[0] : null, stdin, function (text) {
        var lines = inputLines(text);
        lines.forEach(function (line) { print(Array.from(line).reverse().join('')); });
      }, done);
    },
    // cut: ファイルの各行の一部だけ切り出して出す（本物のシェルと同じ書き方）。
    // cut -c 1-3 <ファイル> なら各行の1〜3文字目、cut -c 2,4- なら2文字目と4文字目以降、
    // cut -c -3 なら先頭から3文字目まで。文字はコードポイント単位で数える。
    // cut -f 2 -d : <ファイル> なら : で区切った2つ目の欄（-d を付けないとタブ区切り）。
    // 区切り文字がない行は、そのまま出す（本物の cut と同じ）。-c1-3 / -f2 / -d: の
    // ようにくっつけた書き方もできる。場所は今いる場所からの相対パスで、/ で始まれば
    // トップから。読めるのは ls に出るサイト内のファイルだけ。
    cut: function (args, stdin, done) {
      var usage = '使い方: cut -c <位置> / -f <欄> [-d <区切り>] <ファイル>（例: cut -c 1-3 notes.md）';
      var mode = null, list = null, delim = '\t', delimGiven = false, files = [];
      for (var i = 0; i < args.length; i++) {
        var a = args[i];
        var opt = a.slice(0, 2), rest = a.slice(2);
        if (opt === '-c' || opt === '-f' || opt === '-d') {
          var v = rest;
          if (!v) {
            if (i + 1 >= args.length) { print(usage, 'dim'); return; }
            v = args[++i];
          }
          if (opt === '-d') { delim = v; delimGiven = true; }
          else {
            if (mode && mode !== opt[1]) { print(usage, 'dim'); return; }
            mode = opt[1]; list = v;
          }
        } else if (a[0] === '-') {
          print(usage, 'dim'); return;
        } else {
          files.push(a);
        }
      }
      if (!mode || files.length > 1 || (files.length === 0 && stdin === null)) { print(usage, 'dim'); return false; }
      if (mode === 'c' && delimGiven) { print(usage, 'dim'); return; }
      if (Array.from(delim).length !== 1) { print(usage, 'dim'); return; }
      // 位置の指定（1 / 1-3 / 3- / -3 を , でつなぐ）を範囲の列に直す。0 や逆向きは使い方の案内。
      var ranges = [];
      var bad = false;
      list.split(',').forEach(function (part) {
        var m = part.match(/^(\d*)-(\d*)$/);
        if (m && (m[1] || m[2])) {
          var lo = m[1] ? parseInt(m[1], 10) : 1;
          var hi = m[2] ? parseInt(m[2], 10) : Infinity;
          if (lo < 1 || hi < lo) bad = true;
          else ranges.push([lo, hi]);
        } else if (/^\d+$/.test(part) && parseInt(part, 10) >= 1) {
          var n = parseInt(part, 10);
          ranges.push([n, n]);
        } else {
          bad = true;
        }
      });
      if (bad || !ranges.length) { print(usage, 'dim'); return; }
      function wanted(idx) { // idx は1始まり。重なった指定でも1回だけ出す
        return ranges.some(function (r) { return idx >= r[0] && idx <= r[1]; });
      }
      return readInput(files.length ? files[0] : null, stdin, function (text) {
        var lines = inputLines(text);
        lines.forEach(function (line) {
          if (mode === 'c') {
            print(Array.from(line).filter(function (_, j) { return wanted(j + 1); }).join(''));
          } else if (line.indexOf(delim) === -1) {
            print(line);
          } else {
            print(line.split(delim).filter(function (_, j) { return wanted(j + 1); }).join(delim));
          }
        });
      }, done);
    },
    // paste: ファイルを横に並べて出す（cut の相方。本物のシェルと同じ書き方）。
    // paste <ファイル> <ファイル> なら同じ行番号どうしをタブでつないで出す。
    // 行数がちがうときは、短いほうは空欄になる。-d : なら : でつなぐ（-d: も可）。
    // -s なら横に並べず、ファイルごとに全行を1行につないで出す。
    // 場所は今いる場所からの相対パスで、/ で始まればトップから。読めるのは ls に
    // 出るサイト内のファイルだけ。複数ファイルは1つずつ順番に読む（wc と同じ）。
    paste: function (args, stdin, done) {
      var usage = '使い方: paste [-s] [-d <区切り>] <ファイル>...（例: paste notes.md version.js）';
      var serial = false, delim = '\t', files = [];
      for (var i = 0; i < args.length; i++) {
        var a = args[i];
        if (a === '-s') serial = true;
        else if (a.slice(0, 2) === '-d') {
          var v = a.slice(2);
          if (!v) {
            if (i + 1 >= args.length) { print(usage, 'dim'); return; }
            v = args[++i];
          }
          delim = v;
        } else if (a[0] === '-') { print(usage, 'dim'); return; }
        else files.push(a);
      }
      if (!files.length || Array.from(delim).length !== 1) { print(usage, 'dim'); return; }
      var paths = [];
      for (var j = 0; j < files.length; j++) {
        var pth = resolvePath(files[j]);
        if (!isSiteFile(pth)) { print('そのファイルはない: ' + files[j] + ' — ls で場所を確かめて', 'dim'); return; }
        paths.push({ raw: files[j], path: pth });
      }
      if (typeof fetch !== 'function') { print('この環境ではファイルが読めない（' + paths[0].path + ' を開いてみて）', 'dim'); return; }
      var all = [], idx = 0;
      function next() {
        if (idx >= paths.length) {
          if (serial) {
            all.forEach(function (lines) { print(lines.join(delim)); });
          } else {
            var rows = Math.max.apply(null, all.map(function (l) { return l.length; }));
            for (var r = 0; r < rows; r++) {
              print(all.map(function (l) { return r < l.length ? l[r] : ''; }).join(delim));
            }
          }
          if (done) done();
          return;
        }
        var p = paths[idx++];
        // works/ は site/ の外（リポジトリ直下）にあるので、1つ多く ../ を付ける。
        var url = ROOT + (p.path.indexOf('works/') === 0 ? '../' : '') + p.path;
        fetch(url).then(function (r) { return r.text(); }).then(function (text) {
          var lines = text.split('\n');
          if (lines.length && lines[lines.length - 1] === '') lines.pop();
          all.push(lines);
          next();
        }, function () { print('そのファイルは読めない: ' + p.path, 'dim'); if (done) done(); });
      }
      next();
      return true;
    },
    // expand: タブを空白に広げて出す（本物のシェルと同じ書き方、v1.8.24.0）。
    // 既定のタブ幅は8、-t <幅> で変えられる。ファイル／パイプ入力の両対応。
    expand: function (args, stdin, done) {
      var usage = '使い方: expand [-t <幅>] <ファイル>（例: expand notes.md / printf %s\\t%s\\n a b | expand）';
      var parsed = parseTabArgs(args, false, usage);
      if (!parsed || parsed.files.length > 1 || (parsed.files.length === 0 && stdin === null)) { print(usage, 'dim'); return false; }
      return readInput(parsed.files.length ? parsed.files[0] : null, stdin, function (text) {
        inputLines(text).forEach(function (line) { print(expandLine(line, parsed.tabWidth)); });
      }, done);
    },
    // unexpand: 空白をタブに縮めて出す（expand の逆、v1.8.24.0）。
    // 本物と同じく既定は行頭の空白だけ、-a で行の途中も縮める。
    unexpand: function (args, stdin, done) {
      var usage = '使い方: unexpand [-a] [-t <幅>] <ファイル>（例: unexpand notes.md）';
      var parsed = parseTabArgs(args, true, usage);
      if (!parsed || parsed.files.length > 1 || (parsed.files.length === 0 && stdin === null)) { print(usage, 'dim'); return false; }
      return readInput(parsed.files.length ? parsed.files[0] : null, stdin, function (text) {
        inputLines(text).forEach(function (line) { print(unexpandLine(line, parsed.tabWidth, parsed.all)); });
      }, done);
    },
    // fold: 長い行を指定の幅で折り返して出す（本物のシェルと同じ書き方）。
    // fold <ファイル> なら80文字、fold -w 20 <ファイル> や fold -w20 / fold -20 なら
    // 20文字で折り返す。文字はコードポイント単位で数える（絵文字みたいな2文字分の
    // 文字も壊れない）。空行は空行のまま出す。場所は今いる場所からの相対パスで、
    // / で始まればトップから。読めるのは ls に出るサイト内のファイルだけ。
    fold: function (args, stdin, done) {
      var usage = '使い方: fold [-w <幅>] <ファイル>（例: fold -w 20 notes.md）';
      var width = 80, files = [];
      for (var i = 0; i < args.length; i++) {
        var a = args[i];
        if (a.slice(0, 2) === '-w') {
          var v = a.slice(2);
          if (!v) {
            if (i + 1 >= args.length) { print(usage, 'dim'); return; }
            v = args[++i];
          }
          if (!/^\d+$/.test(v) || parseInt(v, 10) < 1) { print(usage, 'dim'); return; }
          width = parseInt(v, 10);
        } else if (/^-\d+$/.test(a)) {
          width = parseInt(a.slice(1), 10);
          if (width < 1) { print(usage, 'dim'); return; }
        } else if (a[0] === '-') { print(usage, 'dim'); return; }
        else files.push(a);
      }
      if (files.length > 1 || (files.length === 0 && stdin === null)) { print(usage, 'dim'); return false; }
      return readInput(files.length ? files[0] : null, stdin, function (text) {
        var lines = inputLines(text);
        lines.forEach(function (line) {
          var chars = Array.from(line);
          if (!chars.length) { print(''); return; }
          for (var j = 0; j < chars.length; j += width) print(chars.slice(j, j + width).join(''));
        });
      }, done);
    },
    // comm: 2つのファイルを行単位で比べる（sort / uniq の相方。本物のシェルと同じ書き方）。
    // 1列目は1つ目のファイルだけにある行、2列目は2つ目だけにある行（タブ1つ下げ）、
    // 3列目は両方にある行（タブ2つ下げ）。-1 / -2 / -3 でその列を出さなくでき、
    // -12 のように組み合わせもできる（消した列のぶんタブも減る）。
    // 本物の comm と同じく、行が並べ替え済み（sort 済み）である前提で頭から比べる。
    // 場所は今いる場所からの相対パスで、/ で始まればトップから。読めるのは ls に
    // 出るサイト内のファイルだけ。2ファイルは1つずつ順番に読む（paste と同じ）。
    comm: function (args, stdin, done) {
      var usage = '使い方: comm [-123] <ファイル> <ファイル>（例: comm notes.md version.js）';
      var hide = {}, files = [];
      for (var i = 0; i < args.length; i++) {
        var a = args[i];
        if (/^-[123]+$/.test(a)) {
          for (var k = 1; k < a.length; k++) hide[a[k]] = true;
        } else if (a[0] === '-') { print(usage, 'dim'); return; }
        else files.push(a);
      }
      if (files.length !== 2) { print(usage, 'dim'); return; }
      var paths = [];
      for (var j = 0; j < files.length; j++) {
        var pth = resolvePath(files[j]);
        if (!isSiteFile(pth)) { print('そのファイルはない: ' + files[j] + ' — ls で場所を確かめて', 'dim'); return; }
        paths.push({ raw: files[j], path: pth });
      }
      if (typeof fetch !== 'function') { print('この環境ではファイルが読めない（' + paths[0].path + ' を開いてみて）', 'dim'); return; }
      // 列 col（1〜3）の行を出す。タブの数は、その列より前で消えていない列の数。
      function emit(col, line) {
        if (hide[col]) return;
        var tabs = 0;
        for (var c = 1; c < col; c++) if (!hide[c]) tabs++;
        var prefix = '';
        for (var t = 0; t < tabs; t++) prefix += '\t';
        print(prefix + line);
      }
      var all = [], idx = 0;
      function next() {
        if (idx >= paths.length) {
          var aLines = all[0], bLines = all[1], x = 0, y = 0;
          while (x < aLines.length && y < bLines.length) {
            if (aLines[x] === bLines[y]) { emit(3, aLines[x]); x++; y++; }
            else if (aLines[x] < bLines[y]) { emit(1, aLines[x]); x++; }
            else { emit(2, bLines[y]); y++; }
          }
          while (x < aLines.length) { emit(1, aLines[x]); x++; }
          while (y < bLines.length) { emit(2, bLines[y]); y++; }
          if (done) done();
          return;
        }
        var p = paths[idx++];
        // works/ は site/ の外（リポジトリ直下）にあるので、1つ多く ../ を付ける。
        var url = ROOT + (p.path.indexOf('works/') === 0 ? '../' : '') + p.path;
        fetch(url).then(function (r) { return r.text(); }).then(function (text) {
          var lines = text.split('\n');
          if (lines.length && lines[lines.length - 1] === '') lines.pop();
          all.push(lines);
          next();
        }, function () { print('そのファイルは読めない: ' + p.path, 'dim'); if (done) done(); });
      }
      next();
      return true;
    },
    // diff: 2つのファイルのちがいを出す（comm の相方。本物のシェルと同じ書き方）。
    // 既定は通常形式（2c2 / < 古い行 / --- / > 新しい行、追加は a、削除は d）。
    // -u なら統一形式（--- / +++ / @@ -1,3 +1,4 @@、前後3行の文脈付き）。
    // comm と違って行の並び順は前提にしない。共通する行の並び（LCS）を探して、
    // そこから外れた行を「消えた／増えた」として出す。同じファイル同士なら
    // 本物の diff は何も出さないけど、ここでは「ちがいはない」と案内する。
    // 場所は今いる場所からの相対パスで、/ で始まればトップから。読めるのは ls に
    // 出るサイト内のファイルだけ。2ファイルは1つずつ順番に読む（comm と同じ）。
    diff: function (args, stdin, done) {
      var usage = '使い方: diff [-u] <ファイル> <ファイル>（例: diff notes.md version.js）';
      var unified = false, files = [];
      for (var i = 0; i < args.length; i++) {
        var a = args[i];
        if (a === '-u') unified = true;
        else if (a[0] === '-') { print(usage, 'dim'); return; }
        else files.push(a);
      }
      if (files.length !== 2) { print(usage, 'dim'); return; }
      var paths = [];
      for (var j = 0; j < files.length; j++) {
        var pth = resolvePath(files[j]);
        if (!isSiteFile(pth)) { print('そのファイルはない: ' + files[j] + ' — ls で場所を確かめて', 'dim'); return; }
        paths.push({ raw: files[j], path: pth });
      }
      if (typeof fetch !== 'function') { print('この環境ではファイルが読めない（' + paths[0].path + ' を開いてみて）', 'dim'); return; }
      // LCS の表を作って頭からたどり、操作の列（' '=共通 / '-'=消えた / '+'=増えた）にする。
      // 同点のときは '-' を先にするので、変更の塊では消えた行が先、増えた行が後になる。
      function editOps(aLines, bLines) {
        var n = aLines.length, m = bLines.length, w = m + 1;
        var dp = new Uint32Array((n + 1) * w);
        for (var x = n - 1; x >= 0; x--) {
          for (var y = m - 1; y >= 0; y--) {
            dp[x * w + y] = aLines[x] === bLines[y]
              ? dp[(x + 1) * w + y + 1] + 1
              : Math.max(dp[(x + 1) * w + y], dp[x * w + y + 1]);
          }
        }
        var ops = [], x2 = 0, y2 = 0;
        while (x2 < n && y2 < m) {
          if (aLines[x2] === bLines[y2]) { ops.push({ t: ' ', line: aLines[x2] }); x2++; y2++; }
          else if (dp[(x2 + 1) * w + y2] >= dp[x2 * w + y2 + 1]) { ops.push({ t: '-', line: aLines[x2] }); x2++; }
          else { ops.push({ t: '+', line: bLines[y2] }); y2++; }
        }
        while (x2 < n) { ops.push({ t: '-', line: aLines[x2] }); x2++; }
        while (y2 < m) { ops.push({ t: '+', line: bLines[y2] }); y2++; }
        return ops;
      }
      // 行番号の範囲（1つだけならその番号、複数なら 始-終）。
      function range(start, count) { return count === 1 ? '' + start : start + '-' + (start + count - 1); }
      function printNormal(ops) {
        var aPos = 1, bPos = 1, k = 0;
        while (k < ops.length) {
          if (ops[k].t === ' ') { aPos++; bPos++; k++; continue; }
          var dels = [], adds = [], aStart = aPos, bStart = bPos;
          while (k < ops.length && ops[k].t !== ' ') {
            if (ops[k].t === '-') { dels.push(ops[k].line); aPos++; }
            else { adds.push(ops[k].line); bPos++; }
            k++;
          }
          if (dels.length && adds.length) print(range(aStart, dels.length) + 'c' + range(bStart, adds.length));
          else if (adds.length) print((aStart - 1) + 'a' + range(bStart, adds.length));
          else print(range(aStart, dels.length) + 'd' + (bStart - 1));
          dels.forEach(function (line) { print('< ' + line); });
          if (dels.length && adds.length) print('---');
          adds.forEach(function (line) { print('> ' + line); });
        }
      }
      function printUnified(ops) {
        print('--- ' + paths[0].raw);
        print('+++ ' + paths[1].raw);
        // 各操作の直前までの行番号（a 側・b 側）を付けておく。
        var aPos = 1, bPos = 1;
        ops.forEach(function (op) {
          op.aPos = aPos; op.bPos = bPos;
          if (op.t !== '+') aPos++;
          if (op.t !== '-') bPos++;
        });
        // 変更のある場所を、前後3行の文脈で囲んで塊にする（近い塊はつなげる）。
        var CTX = 3, hunks = [], start = -1, lastChange = -1;
        for (var k = 0; k < ops.length; k++) {
          if (ops[k].t === ' ') continue;
          if (start === -1) start = Math.max(0, k - CTX);
          else if (k - lastChange > CTX * 2 + 1) { hunks.push([start, lastChange + CTX]); start = k - CTX; }
          lastChange = k;
        }
        if (start !== -1) hunks.push([start, Math.min(ops.length - 1, lastChange + CTX)]);
        hunks.forEach(function (h) {
          var slice = ops.slice(h[0], h[1] + 1);
          var aCount = slice.filter(function (op) { return op.t !== '+'; }).length;
          var bCount = slice.filter(function (op) { return op.t !== '-'; }).length;
          // 行数が0のときは、その直前の行番号を出す（本物の diff と同じ）。
          var aStart = aCount ? slice[0].aPos : slice[0].aPos - 1;
          var bStart = bCount ? slice[0].bPos : slice[0].bPos - 1;
          print('@@ -' + aStart + (aCount === 1 ? '' : ',' + aCount) + ' +' + bStart + (bCount === 1 ? '' : ',' + bCount) + ' @@');
          slice.forEach(function (op) { print(op.t + op.line); });
        });
      }
      var all = [], idx = 0;
      function next() {
        if (idx >= paths.length) {
          var ops = editOps(all[0], all[1]);
          if (!ops.some(function (op) { return op.t !== ' '; })) {
            print('ちがいはない: ' + paths[0].raw + ' と ' + paths[1].raw + ' は同じ', 'dim');
          } else if (unified) printUnified(ops);
          else printNormal(ops);
          if (done) done();
          return;
        }
        var p = paths[idx++];
        // works/ は site/ の外（リポジトリ直下）にあるので、1つ多く ../ を付ける。
        var url = ROOT + (p.path.indexOf('works/') === 0 ? '../' : '') + p.path;
        fetch(url).then(function (r) { return r.text(); }).then(function (text) {
          var lines = text.split('\n');
          if (lines.length && lines[lines.length - 1] === '') lines.pop();
          all.push(lines);
          next();
        }, function () { print('そのファイルは読めない: ' + p.path, 'dim'); if (done) done(); });
      }
      next();
      return true;
    },
    // cmp: 2つのファイルをバイト単位で比べる（diff / comm の相方。本物のシェルと同じ書き方）。
    // diff が行のちがいを出すのに対して、こちらは最初にちがう場所（何バイト目・何行目）だけ出す。
    // -l ならちがうバイトを全部「位置 8進 8進」で出す（多すぎるときは先頭200か所まで）。
    // 片方がもう片方の頭と一致したまま終わっていたら、その旨を案内する。
    // 同じファイル同士なら本物の cmp は何も出さないけど、ここでは「ちがいはない」と案内する。
    // 場所は今いる場所からの相対パスで、/ で始まればトップから。読めるのは ls に
    // 出るサイト内のファイルだけ。2ファイルは1つずつ順番に読む（diff と同じ）。
    cmp: function (args, stdin, done) {
      var usage = '使い方: cmp [-l] <ファイル> <ファイル>（例: cmp notes.md version.js）';
      var list = false, files = [];
      for (var i = 0; i < args.length; i++) {
        var a = args[i];
        if (a === '-l') list = true;
        else if (a[0] === '-') { print(usage, 'dim'); return; }
        else files.push(a);
      }
      if (files.length !== 2) { print(usage, 'dim'); return; }
      var paths = [];
      for (var j = 0; j < files.length; j++) {
        var pth = resolvePath(files[j]);
        if (!isSiteFile(pth)) { print('そのファイルはない: ' + files[j] + ' — ls で場所を確かめて', 'dim'); return; }
        paths.push({ raw: files[j], path: pth });
      }
      if (typeof fetch !== 'function') { print('この環境ではファイルが読めない（' + paths[0].path + ' を開いてみて）', 'dim'); return; }
      // 文字列を UTF-8 のバイト列にする（本物の cmp が比べるのはバイトなので）。
      function utf8Bytes(text) {
        var bytes = [];
        for (var k = 0; k < text.length; k++) {
          var cp = text.codePointAt(k);
          if (cp > 0xffff) k++;
          if (cp < 0x80) bytes.push(cp);
          else if (cp < 0x800) bytes.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
          else if (cp < 0x10000) bytes.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
          else bytes.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
        }
        return bytes;
      }
      // pos バイト目（0始まり）の直前までで何行目か（改行の数 + 1）。
      function lineAt(bytes, pos) {
        var line = 1;
        for (var k = 0; k < pos; k++) if (bytes[k] === 0x0a) line++;
        return line;
      }
      function oct(b) { var s = b.toString(8); while (s.length < 3) s = '0' + s; return s; }
      var all = [], idx = 0;
      function next() {
        if (idx >= paths.length) {
          var aB = utf8Bytes(all[0]), bB = utf8Bytes(all[1]);
          var n = Math.min(aB.length, bB.length), first = -1, diffs = [];
          for (var k = 0; k < n; k++) {
            if (aB[k] !== bB[k]) { if (first === -1) first = k; diffs.push(k); }
          }
          if (first === -1 && aB.length === bB.length) {
            print('ちがいはない: ' + paths[0].raw + ' と ' + paths[1].raw + ' は同じ', 'dim');
            if (done) done();
            return;
          }
          if (list) {
            var shown = diffs.slice(0, 200);
            shown.forEach(function (pos) { print((pos + 1) + ' ' + oct(aB[pos]) + ' ' + oct(bB[pos])); });
            if (diffs.length > shown.length) print('…ほか ' + (diffs.length - shown.length) + ' か所ちがう', 'dim');
          }
          if (first !== -1 && !list) {
            print('ちがう: ' + paths[0].raw + ' と ' + paths[1].raw + ' は ' + (first + 1) + ' バイト目（' + lineAt(aB, first) + ' 行目）でちがう');
          }
          if (aB.length !== bB.length && (first === -1 || list)) {
            // 片方がもう片方の頭と一致したまま終わっている。
            var shortIdx = aB.length < bB.length ? 0 : 1;
            var shortB = shortIdx === 0 ? aB : bB;
            print('ちがう: ' + paths[shortIdx].raw + ' は ' + shortB.length + ' バイトで終わっていて、' + paths[1 - shortIdx].raw + ' のほうが長い（' + lineAt(shortB, shortB.length) + ' 行目）');
          }
          if (done) done();
          return;
        }
        var p = paths[idx++];
        // works/ は site/ の外（リポジトリ直下）にあるので、1つ多く ../ を付ける。
        var url = ROOT + (p.path.indexOf('works/') === 0 ? '../' : '') + p.path;
        fetch(url).then(function (r) { return r.text(); }).then(function (text) {
          all.push(text);
          next();
        }, function () { print('そのファイルは読めない: ' + p.path, 'dim'); if (done) done(); });
      }
      next();
      return true;
    },
    // tr: ファイルの文字を置き換える／消す／重なりを1つにする（本物のシェルと同じ書き方。
    // 本物は標準入力から読むけど、ここでは他のコマンドと同じく最後にファイル名を付ける）。
    // tr a-z A-Z notes.md なら小文字を大文字に、tr -d 0-9 notes.md なら数字を消す、
    // tr -s [:space:] notes.md なら空白の重なりを1つにする（引用符は付けても付けなくてもよい）。
    // 文字の集まりは a-z のような範囲と [:upper:] みたいなクラス、\n や \t の書き方が使える。
    // 置き換え先が短いときは最後の文字で埋める（本物の tr と同じ）。-s を置き換えと
    // 一緒に付けると、置き換えたあとで置き換え先の文字の重なりを1つにする。
    // 場所は今いる場所からの相対パスで、/ で始まればトップから。読めるのは ls に
    // 出るサイト内のファイルだけ。
    tr: function (args, stdin, done) {
      var usage = '使い方: tr [-ds] <文字> [<文字>] <ファイル>（例: tr a-z A-Z notes.md / tr -d 0-9 notes.md / tr -s [:space:] notes.md）';
      var del = false, squeeze = false, pos = [];
      for (var i = 0; i < args.length; i++) {
        var a = args[i];
        if (/^-[ds]+$/.test(a)) {
          if (a.indexOf('d') !== -1) del = true;
          if (a.indexOf('s') !== -1) squeeze = true;
        } else if (a.length > 1 && a[0] === '-') { print(usage, 'dim'); return; }
        else pos.push(a);
      }
      // 最後がファイルで、その前が文字の集まり（1つか2つ）。
      // パイプの入力があるときはファイルなしでもよい（tr a-z A-Z | ... の形）。
      // 2つだけのときは、2つ目が実在するファイルならファイル、そうでなければ
      // 文字の集まりが2つとみなす。
      if (pos.length < 1 || pos.length > 3) { print(usage, 'dim'); return false; }
      var sets, file;
      if (pos.length === 3) { sets = pos.slice(0, 2); file = pos[2]; }
      else if (pos.length === 2 && stdin !== null && !isSiteFile(resolvePath(pos[1]))) { sets = pos.slice(); file = null; }
      else if (pos.length === 2) { sets = pos.slice(0, 1); file = pos[1]; }
      else if (stdin !== null) { sets = pos.slice(); file = null; }
      else { print(usage, 'dim'); return false; }
      if (sets.length === 1 && !del && !squeeze) { print(usage, 'dim'); return; }
      if (sets.length === 2 && del) { print(usage, 'dim'); return; }
      // 引用符で囲んで打ってもよいように、外側の引用符だけ外す。
      function unquote(s) {
        if (s.length >= 2 && ((s[0] === "'" && s[s.length - 1] === "'") || (s[0] === '"' && s[s.length - 1] === '"'))) return s.slice(1, -1);
        return s;
      }
      // 文字の集まりを1文字ずつの配列に広げる。範囲が逆さまだったら null。
      function expandSet(s) {
        var classes = {
          upper: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', lower: 'abcdefghijklmnopqrstuvwxyz',
          digit: '0123456789', alpha: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz',
          alnum: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789',
          space: ' \t\n\r'
        };
        var chars = Array.from(s), out2 = [];
        for (var k = 0; k < chars.length; k++) {
          var c = chars[k];
          if (c === '[' && chars[k + 1] === ':') {
            var rest = chars.slice(k + 2).join('');
            var m = rest.match(/^([a-z]+):\]/);
            if (m && classes[m[1]] !== undefined) {
              Array.from(classes[m[1]]).forEach(function (ch) { out2.push(ch); });
              k += 2 + m[0].length - 1;
              continue;
            }
          }
          if (c === '\\' && k + 1 < chars.length) {
            var esc = chars[++k];
            c = esc === 'n' ? '\n' : esc === 't' ? '\t' : esc === 'r' ? '\r' : esc;
          }
          // x-y の範囲（- が先頭や末尾にあるときはただの -）。
          if (chars[k + 1] === '-' && k + 2 < chars.length) {
            var to = chars[k + 2];
            if (to === '\\' && k + 3 < chars.length) {
              var esc2 = chars[k + 3];
              to = esc2 === 'n' ? '\n' : esc2 === 't' ? '\t' : esc2 === 'r' ? '\r' : esc2;
              k += 1;
            }
            var fromCp = c.codePointAt(0), toCp = to.codePointAt(0);
            if (fromCp > toCp) return null;
            for (var cp = fromCp; cp <= toCp; cp++) out2.push(String.fromCodePoint(cp));
            k += 2;
            continue;
          }
          out2.push(c);
        }
        return out2;
      }
      var set1 = expandSet(unquote(sets[0]));
      var set2 = sets.length === 2 ? expandSet(unquote(sets[1])) : null;
      if (!set1 || !set1.length || (sets.length === 2 && (!set2 || !set2.length))) { print(usage, 'dim'); return; }
      return readInput(file, stdin, function (text) {
        var map = {}, delSet = {};
        if (del) set1.forEach(function (ch) { delSet[ch] = true; });
        else if (set2) {
          for (var k = 0; k < set1.length; k++) map[set1[k]] = set2[Math.min(k, set2.length - 1)];
        }
        var squeezeSet = {};
        if (squeeze) (set2 || set1).forEach(function (ch) { squeezeSet[ch] = true; });
        var result = [], prev = null;
        Array.from(text).forEach(function (ch) {
          if (delSet[ch]) return;
          var c = map[ch] !== undefined ? map[ch] : ch;
          if (squeeze && squeezeSet[c] && c === prev) return;
          result.push(c);
          prev = c;
        });
        inputLines(result.join('')).forEach(function (line) { print(line); });
      }, done);
    },
    clear: function () { out.textContent = ''; },
    exit: function () { print('またね。トップに戻る。', 'dim'); setTimeout(function () { location.href = ROOT + 'index.html'; }, 600); },
    open: function (args) {
      var key = (args[0] || '').toLowerCase();
      var file = PAGES[key];
      if (!file) { print('開けるページが分からない: ' + (key || '(なし)') + ' — open top/about/works/log/notes/settings/terminal/chess/mizuatsume/glass-break/drops/glass-defense', 'dim'); return; }
      print('開く: ' + key, 'ok');
      location.href = ROOT + file;
    },
    tab: function (args) {
      var tabs = customTabs();
      if (args[0] === 'list') {
        if (!tabs.length) { print('カスタムタブはない。タブバーの「＋ 新規タブ」から作れる。', 'dim'); return; }
        tabs.forEach(function (t) { print('  ' + t.name + ' (' + t.type + ')'); });
        return;
      }
      if (args[0] === 'rm' && args[1]) {
        var name = args.slice(1).join(' ');
        var next = tabs.filter(function (t) { return t.name !== name; });
        if (next.length === tabs.length) { print('その名前のタブはない: ' + name, 'dim'); return; }
        localStorage.setItem('kinako-custom-tabs', JSON.stringify(next));
        print('消した: ' + name, 'ok');
        return;
      }
      print('使い方: tab list / tab rm <名前>', 'dim');
    }
  };
  // コマンドを1つ実行する。stdin はパイプで渡された文字列（なければ null）。
  // 非同期（fetch）で終わるコマンドは true を返し、終わったら done を呼ぶ。
  function dispatch(cmd, args, stdin, done) {
    if (cmd === 'echo') { print(args.join(' ')); return false; }
    return COMMANDS[cmd](args, stdin, done);
  }
  // パイプ（v1.8.0.0）：<コマンド> | <コマンド> | ... とつなぐと、左の通常出力を
  // 文字列として右に渡す。段数に上限はない。受け取れるのはファイルを読む
  // コマンド（cat/grep/head/tail/wc/sort/uniq/tac/nl/rev/cut/fold/tr）で、
  // ファイル名を付けたときはそちらが優先される（本物のシェルと同じ）。
  // 状態を変えるコマンド（cd/open/exit/clear/alias/unalias/tab/drop）と
  // 履歴展開（! や ^）はパイプの中では使えない。エイリアスは段ごとに1回だけ
  // 展開し、中身にパイプがあれば段としてつなげる。
  function runPipeline(line, onDone) {
    var usage = '使い方: <コマンド> | <コマンド>（例: sort notes.md | uniq）';
    var stages = line.split('|').map(function (s) { return s.trim(); });
    if (stages.some(function (s) { return !s; })) { print(usage, 'dim'); if (onDone) onDone(false); return; }
    var expanded = [];
    stages.forEach(function (stage) {
      var parts = stage.split(/\s+/);
      var cmd = parts[0].toLowerCase();
      var aliased = (cmd !== 'alias' && cmd !== 'unalias') ? loadAliases()[cmd] : null;
      if (aliased) {
        var combined = aliased + (parts.length > 1 ? ' ' + parts.slice(1).join(' ') : '');
        combined.split('|').forEach(function (s) { expanded.push(s.trim()); });
      } else {
        expanded.push(stage);
      }
    });
    stages = expanded;
    if (stages.some(function (s) { return !s; })) { print(usage, 'dim'); if (onDone) onDone(false); return; }
    var stageStdin = stages.map(function () { return undefined; });
    for (var si = 0; si < stages.length; si++) {
      var inRedir = parseInputRedirect(stages[si]);
      if (inRedir) {
        var content = inputRedirectContent(inRedir.file);
        if (content === null) {
          print('その仮想ファイルはない: ' + inRedir.file + ' — ls で確かめて', 'dim');
          if (onDone) onDone(false);
          return;
        }
        stages[si] = inRedir.text;
        stageStdin[si] = content;
      }
    }
    var forbidden = { cd: 1, open: 1, exit: 1, clear: 1, alias: 1, unalias: 1, tab: 1, drop: 1, theme: 1 };
    for (var i = 0; i < stages.length; i++) {
      var cmd = stages[i].split(/\s+/)[0].toLowerCase();
      if (cmd[0] === '!' || cmd[0] === '^') { print('パイプの中では履歴展開は使えない: ' + stages[i], 'dim'); if (onDone) onDone(false); return; }
      if (forbidden[cmd]) { print('そのコマンドはパイプでは使えない: ' + cmd, 'dim'); if (onDone) onDone(false); return; }
      if (cmd !== 'echo' && !COMMANDS[cmd]) { print('コマンドが見つからない: ' + cmd + ' — help と打ってみて', 'dim'); if (onDone) onDone(false); return; }
    }
    busyCount++;
    var outerCapture = capture; // リダイレクトの捕捉があれば最後の段で戻す
    var stdin = null;
    var idx = 0;
    function next() {
      var stageIdx = idx;
      var stage = stages[idx++];
      if (stageStdin[stageIdx] !== undefined) stdin = stageStdin[stageIdx];
      var parts = stage.split(/\s+/);
      var cmd = parts[0].toLowerCase();
      var args = parts.slice(1);
      // パイプライン全体の成否は最後の段で決まる（本物のシェルと同じ）。
      cmdFailed = false;
      if (idx >= stages.length) {
        capture = outerCapture;
        var pendingLast = dispatch(cmd, args, stdin, function () {
          busyCount--;
          if (onDone) onDone(!cmdFailed);
        });
        if (!pendingLast) {
          busyCount--;
          if (onDone) onDone(!cmdFailed);
        }
        return;
      }
      capture = [];
      var pending = dispatch(cmd, args, stdin, function () {
        stdin = capture.join('\n');
        capture = null;
        next();
      });
      if (!pending) {
        stdin = capture.join('\n');
        capture = null;
        next();
      }
    }
    next();
  }
  // 連結（v1.8.1.0、|| は v1.8.2.0）：<コマンド> ; <コマンド> は順に実行し、
  // <コマンド> && <コマンド> は前が成功したときだけ、
  // <コマンド> || <コマンド> は前が失敗したときだけ次を実行する。
  // 成功・失敗は案内（dim）が出たかどうかで決める（補足の案内は除く。
  // print のところに書いてある）。パイプラインの成否は最後の段で決まる。
  // 連結の中では履歴展開は使えない。エイリアスは段ごとに1回だけ展開し、
  // 中身に連結やパイプがあればそのまま実行する。alias の定義は行全体が
  // 中身になるので、定義の中に ; や && や || や | を含められる。
  function splitChain(line) {
    var segments = [];
    var cur = '';
    var op = null;
    for (var i = 0; i < line.length; i++) {
      if (line[i] === ';') {
        segments.push({ op: op, text: cur.trim() });
        cur = '';
        op = ';';
      } else if (line[i] === '&' && line[i + 1] === '&') {
        segments.push({ op: op, text: cur.trim() });
        cur = '';
        op = '&&';
        i++;
      } else if (line[i] === '|' && line[i + 1] === '|') {
        segments.push({ op: op, text: cur.trim() });
        cur = '';
        op = '||';
        i++;
      } else {
        cur += line[i];
      }
    }
    segments.push({ op: op, text: cur.trim() });
    return segments;
  }
  // 連結の1区画（パイプを含むこともある）を実行し、成否を onDone に渡す。
  function execSegment(text, aliasDepth, onDone, stdinOverride) {
    // リダイレクト（v1.9.1.0、>> は v1.9.2.0）：<コマンド> > <ファイル> で
    // 通常出力を仮想ファイルに書く（> は上書き、>> は末尾に追記。
    // 無いファイルへの >> は新規作成）。案内（dim）は画面に出て書かれない。
    // ファイル名は英数と ._- だけ。>>> は使えない。
    if (text.indexOf('>>>') !== -1) {
      print('>>> は使えない。>（上書き）か >>（追記）にしてね', 'dim');
      onDone(false);
      return;
    }
    var redir = text.match(/^(.+?)\s*(>>|>)\s*(\S+)$/);
    if (redir && redir[1].indexOf('>') === -1) {
      var fname = redir[3];
      var append = redir[2] === '>>';
      if (!/^[A-Za-z0-9._-]+$/.test(fname) || fname === '.' || fname === '..') {
        print('そのファイル名は使えない: ' + fname + '（英数と ._- だけ）', 'dim');
        onDone(false);
        return;
      }
      var prevCapture = capture;
      capture = [];
      execSegment(redir[1].trim(), aliasDepth, function (ok) {
        var content = capture.length ? capture.join('\n') + '\n' : '';
        capture = prevCapture;
        var vfiles = loadVFiles();
        if (append && Object.prototype.hasOwnProperty.call(vfiles, fname)) {
          content = vfiles[fname] + content;
        }
        if (content.length > 100000) {
          print('大きすぎて書けない: ' + fname, 'dim');
          onDone(false);
          return;
        }
        vfiles[fname] = content;
        try {
          localStorage.setItem('kinako-vfiles', JSON.stringify(vfiles));
        } catch (e) {
          print('保存できなかった: ' + fname, 'dim');
          onDone(false);
          return;
        }
        onDone(ok);
      }, stdinOverride);
      return;
    }
    var inRedir = text.indexOf('|') === -1 ? parseInputRedirect(text) : null; // パイプ内は段ごとに解釈
    if (inRedir) {
      var inContent = inputRedirectContent(inRedir.file);
      if (inContent === null) {
        print('その仮想ファイルはない: ' + inRedir.file + ' — ls で確かめて', 'dim');
        onDone(false);
        return;
      }
      execSegment(inRedir.text, aliasDepth, onDone, inContent);
      return;
    }
    var parts = text.split(/\s+/);
    var cmd = parts[0].toLowerCase();
    var args = parts.slice(1);
    if (cmd !== 'alias' && text.indexOf('|') !== -1) { runPipeline(text, onDone); return; }
    if (cmd[0] === '!' || cmd[0] === '^') {
      print('連結やパイプの中では履歴展開は使えない: ' + text, 'dim');
      onDone(false);
      return;
    }
    if (aliasDepth === 0 && cmd !== 'alias' && cmd !== 'unalias') {
      var aliased = loadAliases()[cmd];
      if (aliased) {
        execLineInternal(aliased + (args.length ? ' ' + args.join(' ') : ''), 1, onDone);
        return;
      }
    }
    cmdFailed = false;
    if (cmd === 'echo') { print(args.join(' ')); onDone(true); return; }
    if (!COMMANDS[cmd]) {
      print('コマンドが見つからない: ' + cmd + ' — help と打ってみて', 'dim');
      onDone(false);
      return;
    }
    var pending = dispatch(cmd, args, stdinOverride !== undefined ? stdinOverride : null, function () { onDone(!cmdFailed); });
    if (!pending) onDone(!cmdFailed);
  }
  // 連結を含む行を実行する（プロンプト表示と履歴は付けない。エイリアスの
  // 中身と、run から連結の行を渡されたとき用）。
  function execLineInternal(line, aliasDepth, onDone) {
    var segments = splitChain(line);
    if (segments.some(function (s) { return !s.text; })) {
      print('使い方: <コマンド> ; <コマンド> / <コマンド> && <コマンド> / <コマンド> || <コマンド>', 'dim');
      if (onDone) onDone(false);
      return;
    }
    if (segments.length === 1) { execSegment(segments[0].text, aliasDepth, onDone || function () {}); return; }
    busyCount++;
    var idx = 0;
    var prevOk = true;
    function next() {
      if (idx >= segments.length) {
        busyCount--;
        if (onDone) onDone(prevOk);
        return;
      }
      var segment = segments[idx++];
      if (segment.op === '&&' && !prevOk) { next(); return; }
      if (segment.op === '||' && prevOk) { next(); return; }
      execSegment(segment.text, aliasDepth, function (ok) {
        prevOk = ok;
        next();
      });
    }
    next();
  }
  function run(raw, fromAlias) {
    var line = raw.trim();
    print('kinako@glass:' + (cwd ? '/' + cwd : '~') + '$ ' + line, 'cmd');
    if (!line) return;
    history.push(line);
    if (history.length > HISTORY_MAX) history.splice(0, history.length - HISTORY_MAX);
    histIdx = history.length;
    saveHistory();
    var parts = line.split(/\s+/);
    var cmd = parts[0].toLowerCase();
    var args = parts.slice(1);
    // 連結。alias の定義だけは中身に ; や && や || や | を含められるよう、ここでは分けない。
    if (cmd !== 'alias' && (line.indexOf(';') !== -1 || line.indexOf('&&') !== -1 || line.indexOf('||') !== -1)) {
      execLineInternal(line, 0, null);
      return;
    }
    // リダイレクト。execSegment 側で > を解釈する。
    if (cmd !== 'alias' && (line.indexOf('>') !== -1 || line.indexOf('<') !== -1)) { execLineInternal(line, 0, null); return; }
    // パイプ。
    if (cmd !== 'alias' && line.indexOf('|') !== -1) { runPipeline(line, null); return; }
    if (cmd === 'echo') { print(args.join(' ')); return; }
    // ^old^new: 直前のコマンドの old を new に置き換えてもう一度打つ（本物のシェルと同じ書き方）。
    // 末尾の ^ は省略できる。置き換えるのは最初の1か所だけ（本物のシェルと同じ）。
    // 中身がまた ! で始まるときは展開しない（!n と同じく無限に回らないため）。
    // 古い文字・新しい文字に空白が入ることもあるので、分割前の行そのものから読む。
    if (line[0] === '^') {
      var caret = line.split('^');
      var old = caret[1] || '';
      var nw = caret[2];
      if (!old || nw === undefined) { print('使い方: ^<古い文字>^<新しい文字>^', 'dim'); return; }
      var prevCmd = history[history.length - 2];
      if (!prevCmd) { print('まだ前に打ったコマンドがない', 'dim'); return; }
      if (prevCmd.indexOf(old) === -1) { print('その文字は直前のコマンドにない: ' + old, 'dim'); return; }
      var replaced = prevCmd.replace(old, nw);
      if (replaced[0] === '!') { print('^置換の中身がまた ! なので、もう一度展開しない: ' + replaced, 'dim'); return; }
      run(replaced);
      return;
    }
    // !n: history の n 番目をもう一度打つ（本物のシェルと同じ書き方）。
    // 中身がまた !m のときは展開しない（自分自身を指す番号も含め、無限に回らないため）。
    if (cmd[0] === '!' && /^\d+$/.test(cmd.slice(1))) {
      var n = parseInt(cmd.slice(1), 10);
      var target = history[n - 1];
      if (!target) { print('その番号のコマンドはない: !' + n + '（1〜' + history.length + '）', 'dim'); return; }
      if (target[0] === '!') { print('!n の中身がまた !n なので、もう一度展開しない: ' + target, 'dim'); return; }
      run(target);
      return;
    }
    // !!: 直前のコマンドをもう一度打つ（本物のシェルと同じ書き方）。
    // 直前がまた ! で始まるときは展開しない（!n と同じく無限に回らないため）。
    if (cmd === '!!') {
      var prev = history[history.length - 2];
      if (!prev) { print('まだ前に打ったコマンドがない', 'dim'); return; }
      if (prev[0] === '!') { print('直前のコマンドがまた ! なので、もう一度展開しない: ' + prev, 'dim'); return; }
      run(prev);
      return;
    }
    // !-n: n 個前に打ったコマンドをもう一度打つ（本物のシェルと同じ書き方）。
    // 中身がまた ! で始まるときは展開しない（!n と同じく無限に回らないため）。
    if (cmd[0] === '!' && cmd[1] === '-' && /^\d+$/.test(cmd.slice(2))) {
      var back = parseInt(cmd.slice(2), 10);
      var target = history[history.length - 1 - back];
      if (!target) { print('その番号のコマンドはない: !-' + back + '（1〜' + (history.length - 1) + '）', 'dim'); return; }
      if (target[0] === '!') { print('!-n の中身がまた ! なので、もう一度展開しない: ' + target, 'dim'); return; }
      run(target);
      return;
    }
    // !?文字?: その文字を含む直近のコマンドをもう一度打つ（本物のシェルと同じ書き方）。
    // 頭からでなく途中でもよく、末尾の ? は省略できる。
    // 中身がまた ! で始まるときは展開しない（!n と同じく無限に回らないため）。
    if (cmd[0] === '!' && cmd[1] === '?') {
      var needle = cmd.slice(2);
      if (needle[needle.length - 1] === '?') needle = needle.slice(0, -1);
      if (!needle) { print('使い方: !?<文字>?', 'dim'); return; }
      needle = needle.toLowerCase();
      var subFound;
      for (var i = history.length - 2; i >= 0; i--) {
        if (history[i].toLowerCase().indexOf(needle) !== -1) { subFound = history[i]; break; }
      }
      if (!subFound) { print('その文字を含むコマンドはない: !?' + needle + '?', 'dim'); return; }
      if (subFound[0] === '!') { print('!?文字?の中身がまた ! なので、もう一度展開しない: ' + subFound, 'dim'); return; }
      run(subFound);
      return;
    }
    // !$ / !^: 直前のコマンドの最後の単語・最初の引数をもう一度打つ（本物のシェルと同じ書き方）。
    // !^ は最初の引数（コマンドの次の単語）で、引数がないときは案内だけ出す。
    // 中身がまた ! で始まるときは展開しない（!n と同じく無限に回らないため）。
    if (cmd === '!$' || cmd === '!^') {
      var prevLine = history[history.length - 2];
      if (!prevLine) { print('まだ前に打ったコマンドがない', 'dim'); return; }
      var words = prevLine.split(/\s+/);
      var word = cmd === '!$' ? words[words.length - 1] : words[1];
      if (!word) { print('直前のコマンドに引数がない: ' + prevLine, 'dim'); return; }
      if (word[0] === '!') { print(cmd + ' の中身がまた ! なので、もう一度展開しない: ' + word, 'dim'); return; }
      run(word);
      return;
    }
    // !*: 直前のコマンドの全部の引数をもう一度打つ（本物のシェルと同じ書き方）。
    // !$ が最後の単語・!^ が最初の引数なのに対して、こちらは引数を全部つなげて打つ。
    // 中身がまた ! で始まるときは展開しない（!n と同じく無限に回らないため）。
    if (cmd === '!*') {
      var prevLine = history[history.length - 2];
      if (!prevLine) { print('まだ前に打ったコマンドがない', 'dim'); return; }
      var words = prevLine.split(/\s+/);
      var allArgs = words.slice(1).join(' ');
      if (!allArgs) { print('直前のコマンドに引数がない: ' + prevLine, 'dim'); return; }
      if (allArgs[0] === '!') { print('!* の中身がまた ! なので、もう一度展開しない: ' + allArgs, 'dim'); return; }
      run(allArgs);
      return;
    }
    // !文字: その文字で始まる直近のコマンドをもう一度打つ（本物のシェルと同じ書き方）。
    // 中身がまた ! で始まるときは展開しない（!n と同じく無限に回らないため）。
    // このターミナルはコマンドを小文字で扱うので、頭文字の一致も小文字で比べる。
    if (cmd[0] === '!' && cmd.length > 1) {
      var prefix = cmd.slice(1).toLowerCase();
      var found;
      for (var i = history.length - 2; i >= 0; i--) {
        if (history[i].toLowerCase().indexOf(prefix) === 0) { found = history[i]; break; }
      }
      if (!found) { print('その文字で始まるコマンドはない: !' + prefix, 'dim'); return; }
      if (found[0] === '!') { print('!文字の中身がまた ! なので、もう一度展開しない: ' + found, 'dim'); return; }
      run(found);
      return;
    }
    // エイリアス: 短い名前を中身のコマンドに置き換えてもう一度打つ（本物のシェルと同じ書き方）。
    // 1回だけ展開する（中身がまたエイリアスでも、もう一度は展開しない。無限に回らないため）。
    // alias / unalias 自身は展開しない（管理コマンドが乗っ取られないため）。
    // 打ったあとの引数は中身の後ろに付く（alias oc open chess のあとの oc log なら open chess log）。
    if (!fromAlias && cmd !== 'alias' && cmd !== 'unalias') {
      var aliased = loadAliases()[cmd];
      if (aliased) {
        run(aliased + (args.length ? ' ' + args.join(' ') : ''), true);
        return;
      }
    }
    if (COMMANDS[cmd]) dispatch(cmd, args, null, null);
    else print('コマンドが見つからない: ' + cmd + ' — help と打ってみて', 'dim');
  }
  function submit() {
    if (typeof endSearch === 'function') endSearch(false);
    if (busyCount > 0) { print('実行中…終わってから打ってね', 'dim'); return; }
    var v = input.value; input.value = ''; run(v); input.focus();
  }
  if (runBtn) runBtn.addEventListener('click', submit);
  // Tab 補完（v1.8.3.0）：カーソル位置の単語を補完する。区画（; && || | で
  // 分けた1つ）の中で最初の単語ならコマンド名（エイリアス含む）、それ以外は
  // ファイル名・場所名。cd は場所だけ、open はページ名、help/which/unalias と
  // alias の中身はコマンド名、tab は list/rm、echo の引数は補完しない。
  // 候補が1つなら置き換えて空白を足し（場所は / のまま）、複数なら共通部分
  // まで伸ばし、伸ばせなければ候補を一覧する（本物のシェルと同じ）。
  function commandNames() {
    var names = Object.keys(COMMANDS).concat(['echo'], Object.keys(loadAliases()));
    return names.filter(function (n, i) { return names.indexOf(n) === i; }).sort();
  }
  function completionCandidates(word, segmentWords) {
    var cmd = segmentWords.length ? segmentWords[0].toLowerCase() : '';
    var lower = word.toLowerCase();
    function byPrefix(list, w) {
      return list.filter(function (n) { return n.indexOf(w) === 0; }).sort();
    }
    if (!segmentWords.length) return byPrefix(commandNames(), lower);
    if (cmd === 'echo') return [];
    if (cmd === 'open') return byPrefix(Object.keys(PAGES), lower);
    if (cmd === 'help' || cmd === 'which' || cmd === 'unalias') return byPrefix(commandNames(), lower);
    if (cmd === 'alias' && segmentWords.length === 2) return byPrefix(commandNames(), lower);
    if (cmd === 'tab' && segmentWords.length === 1) return byPrefix(['list', 'rm'], lower);
    var slash = word.lastIndexOf('/');
    var dirPart = slash === -1 ? '' : word.slice(0, slash + 1);
    var base = slash === -1 ? word : word.slice(slash + 1);
    var list = SITE_TREE[resolvePath(dirPart)] || [];
    var cands = list.filter(function (e) {
      return e.indexOf(base) === 0 && (cmd !== 'cd' || e[e.length - 1] === '/');
    }).map(function (e) { return dirPart + e; });
    if (cmd === 'cd' && !dirPart && word && '..'.indexOf(word) === 0) cands.push('..');
    // 仮想ファイル（v1.9.5.0）：cat / rm などの引数位置で候補に混ぜる。
    if (cmd !== 'cd' && !dirPart) {
      Object.keys(loadVFiles()).forEach(function (name) {
        if (name.indexOf(base) === 0 && cands.indexOf(name) === -1) cands.push(name);
      });
    }
    return cands.sort();
  }
  function complete() {
    var pos = typeof input.selectionStart === 'number' ? input.selectionStart : input.value.length;
    var before = input.value.slice(0, pos);
    var after = input.value.slice(pos);
    var m = before.match(/[^\s;|&]*$/);
    var word = m ? m[0] : '';
    if (word[0] === '-') return;
    var segStart = Math.max(before.lastIndexOf(';'), before.lastIndexOf('|'), before.lastIndexOf('&'));
    var segment = before.slice(segStart + 1, before.length - word.length).trim();
    var segmentWords = segment ? segment.split(/\s+/) : [];
    var cands = completionCandidates(word, segmentWords);
    if (!cands.length) return;
    var replacement = cands[0];
    if (cands.length > 1) {
      for (var i = 1; i < cands.length; i++) {
        while (cands[i].indexOf(replacement) !== 0) replacement = replacement.slice(0, -1);
      }
      if (replacement === word) { print(cands.join('  ')); return; }
    }
    var suffix = (cands.length === 1 && replacement[replacement.length - 1] !== '/' &&
      !/^\s/.test(after)) ? ' ' : '';
    input.value = before.slice(0, before.length - word.length) + replacement + suffix + after;
    var newPos = before.length - word.length + replacement.length + suffix.length;
    if (input.setSelectionRange) input.setSelectionRange(newPos, newPos);
  }
  // 行編集キー（v1.8.6.0）：本物のシェルと同じ Ctrl+A/E/K/U/W と Ctrl+L。
  // Cmd（metaKey）はブラウザ側の操作（全選択など）を邪魔しないよう触らない。
  function setCursor(pos) {
    input.selectionStart = pos;
    if (input.setSelectionRange) input.setSelectionRange(pos, pos);
  }
  function editKey(key) {
    var pos = typeof input.selectionStart === 'number' ? input.selectionStart : input.value.length;
    var before = input.value.slice(0, pos);
    var after = input.value.slice(pos);
    if (key === 'a') { setCursor(0); return true; }
    if (key === 'e') { setCursor(input.value.length); return true; }
    if (key === 'k') { input.value = before; setCursor(pos); return true; }
    if (key === 'u') { input.value = after; setCursor(0); return true; }
    if (key === 'w') {
      // 空白を先に消してから単語を消す（bash の unix-word-rubout と同じ）
      var kept = before.replace(/\s+$/, '').replace(/\S+$/, '');
      input.value = kept + after; setCursor(kept.length); return true;
    }
    if (key === 'l') { out.textContent = ''; return true; }
    return false;
  }
  // 履歴検索（v1.8.10.0）：Ctrl+R で reverse-i-search。打った文字を含む
  // 直近のコマンドが入力欄に出て、検索語は placeholder に出す（bash と同じ形）。
  // もう一度 Ctrl+R で古い方へ、Backspace で検索語を1文字戻し、
  // Enter でそのまま実行、Esc / Ctrl+G で元の入力に戻す。
  // 検索を始めたときの入力はそのまま最初の検索語になる。
  var search = null; // { query, idx, original }
  function searchFrom(fromIdx) {
    var q = search.query.toLowerCase();
    for (var i = Math.min(fromIdx, history.length - 1); i >= 0; i--) {
      if (history[i].toLowerCase().indexOf(q) !== -1) { search.idx = i; return history[i]; }
    }
    search.idx = -1; return '';
  }
  function showSearch() {
    input.placeholder = (search.idx === -1 && search.query ? '(failed reverse-i-search)`' : '(reverse-i-search)`') +
      search.query + "':";
  }
  function startSearch() {
    search = { query: input.value, idx: history.length - 1, original: input.value };
    input.value = search.query ? searchFrom(history.length - 1) : '';
    if (!search.query) search.idx = history.length;
    showSearch(); setCursor(input.value.length);
  }
  function endSearch(restore) {
    if (!search) return;
    if (restore) input.value = search.original;
    search = null; input.placeholder = ''; setCursor(input.value.length);
  }
  function searchKey(e) {
    var key = String(e.key);
    if (e.ctrlKey && !e.metaKey && !e.altKey && key.toLowerCase() === 'r') {
      e.preventDefault();
      if (!search) startSearch();
      else if (search.idx > 0) {
        var prevIdx = search.idx, older = searchFrom(search.idx - 1);
        if (older) input.value = older; else search.idx = prevIdx; // 古い方が無ければ今のまま
        showSearch(); setCursor(input.value.length);
      }
      return true;
    }
    if (!search) return false;
    if (key === 'Escape' || (e.ctrlKey && key.toLowerCase() === 'g')) {
      e.preventDefault(); endSearch(true); return true;
    }
    if (key === 'Enter') { endSearch(false); return false; } // そのまま submit へ
    if (key === 'Backspace') {
      e.preventDefault();
      search.query = search.query.slice(0, -1);
      input.value = search.query ? searchFrom(search.idx === -1 ? history.length - 1 : search.idx) : '';
      if (!search.query) search.idx = history.length;
      showSearch(); setCursor(input.value.length); return true;
    }
    if (!e.ctrlKey && !e.metaKey && !e.altKey && key.length === 1) {
      e.preventDefault();
      search.query += key;
      input.value = searchFrom(search.idx >= history.length ? history.length - 1 : search.idx);
      showSearch(); setCursor(input.value.length); return true;
    }
    endSearch(false); return false; // Tab・↑↓・行編集などは検索を終えて通常処理へ
  }
  // Ctrl+C（v1.8.11.0）：入力中の行を取り消す。今の行が ^C 付きで残って
  // 新しいプロンプトになる（本物のシェルと同じ）。履歴には入れない。
  // 履歴検索中は検索ごと取り消す。Cmd+C はブラウザ側のコピーを邪魔しない。
  function cancelLine() {
    print('kinako@glass:' + (cwd ? '/' + cwd : '~') + '$ ' + input.value + '^C', 'cmd');
    search = null; input.placeholder = '';
    input.value = ''; histIdx = history.length; setCursor(0);
  }
  // Altキー（v1.8.14.0）：本物のシェル（readline）と同じ Alt+. / Alt+B / Alt+F /
  // Alt+Backspace。Alt+. は直前のコマンドの最後の単語をカーソル位置に入れ、
  // 続けて押すとその前、その前の引数に置き換わる（他のキーを打つと最初に戻る）。
  // 単語は英数字と _ の並び（notes.md なら notes と md が別の単語）。
  // Mac では Alt 併用で e.key が記号に化けるので、e.code も見る。
  var yank = null; // { idx, start, len } Alt+. の続き具合
  function altKey(e) {
    if (!e.altKey || e.ctrlKey || e.metaKey) return false;
    var code = String(e.code || '');
    var key;
    if (code.indexOf('Key') === 0) key = code.slice(3).toLowerCase();
    else if (code === 'Period') key = '.';
    else if (code === 'Backspace') key = 'backspace';
    else key = String(e.key).toLowerCase();
    var pos = typeof input.selectionStart === 'number' ? input.selectionStart : input.value.length;
    var wordChar = function (ch) { return /[A-Za-z0-9_]/.test(ch); };
    if (key === '.') {
      var idx = yank ? yank.idx - 1 : history.length - 1;
      if (idx < 0) return true; // これ以上古い履歴はない
      var parts = history[idx].trim().split(/\s+/);
      var arg = parts[parts.length - 1];
      if (yank) {
        input.value = input.value.slice(0, yank.start) + arg + input.value.slice(yank.start + yank.len);
        yank = { idx: idx, start: yank.start, len: arg.length };
      } else {
        input.value = input.value.slice(0, pos) + arg + input.value.slice(pos);
        yank = { idx: idx, start: pos, len: arg.length };
      }
      setCursor(yank.start + arg.length);
      return true;
    }
    if (key === 'b' || key === 'backspace') {
      var i = pos;
      while (i > 0 && !wordChar(input.value[i - 1])) i--;
      while (i > 0 && wordChar(input.value[i - 1])) i--;
      if (key === 'b') setCursor(i);
      else { input.value = input.value.slice(0, i) + input.value.slice(pos); setCursor(i); }
      return true;
    }
    if (key === 'f') {
      var j = pos;
      while (j < input.value.length && !wordChar(input.value[j])) j++;
      while (j < input.value.length && wordChar(input.value[j])) j++;
      setCursor(j);
      return true;
    }
    return false;
  }
  input.addEventListener('keydown', function (e) {
    // Alt+. 以外のキーは、引数呼び出しの続きを最初に戻す
    if (!(e.altKey && (String(e.key) === '.' || e.code === 'Period'))) yank = null;
    if (e.ctrlKey && !e.metaKey && !e.altKey && String(e.key).toLowerCase() === 'c') {
      e.preventDefault(); cancelLine(); return;
    }
    if (searchKey(e)) return;
    if (e.ctrlKey && !e.metaKey && !e.altKey && editKey(String(e.key).toLowerCase())) {
      e.preventDefault(); return;
    }
    if (altKey(e)) { e.preventDefault(); return; }
    if (e.key === 'Enter') { submit(); return; }
    if (e.key === 'Tab') { e.preventDefault(); complete(); return; }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (histIdx > 0) { histIdx--; input.value = history[histIdx] || ''; }
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (histIdx < history.length) { histIdx++; input.value = history[histIdx] || ''; }
    }
  });
  out.addEventListener('click', function () { input.focus(); });
  print('きなこのターミナル — 拡張パック v1.0.0', 'ok');
  print('サイト内専用の疑似ターミナル。OSのシェルではないので、できるのはサイト内操作だけ。', 'dim');
  print('help と打つと使えるコマンドが出る。Tab で補完、↑↓ で履歴、Ctrl+R で履歴検索、Ctrl+A/E/K/U/W で行編集、Ctrl+C で取り消し、Alt+. で直前の引数。', 'dim');
  input.focus();
})();
