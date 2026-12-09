// きなこのサイトの版数の「正」はここ（v1.6.1.0で導入）。
// フッターの版数はこの1ファイルから読む。build-site.mjs はもう版数を各ページへ
// 焼き込まない。版数を上げるときはここの VERSION だけ直せば、表示は全ページで揃う。
// ブラウザでは <script src="version.js">（パック内ページは ../../version.js）で
// 読み込むと、footer 内の [data-version] に版数を埋める。
// Node では site.config.mjs が import して VERSION を取る（build-site.mjs / site.test.mjs 用）。
// そのため export は使わず、Node の CJS 読み込み（module.exports）と
// ブラウザの素のスクリプトの両方で読める書き方にしてある。
const VERSION = '1.6.13.0';
if (typeof module !== 'undefined' && module.exports) module.exports = { VERSION };
if (typeof document !== 'undefined') {
  const fill = () => {
    const els = document.querySelectorAll('[data-version]');
    for (let i = 0; i < els.length; i++) els[i].textContent = 'v' + VERSION;
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fill);
  else fill();
}
