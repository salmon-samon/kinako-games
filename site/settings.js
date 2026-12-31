// 設定画面（settings.html）の操作。保存の正は theme.js（kinako-theme /
// kinako-settings）。ここはボタンの見た目を今の値に合わせ、押されたら
// その場で適用して保存するだけ。
'use strict';
(function () {
  if (typeof document === 'undefined' || typeof KinakoTheme === 'undefined') return;

  var themeButtons = Array.prototype.slice.call(document.querySelectorAll('[data-theme-choice]'));
  var fontButtons = Array.prototype.slice.call(document.querySelectorAll('[data-font-choice]'));
  var motionToggle = document.getElementById('reduce-motion');
  var status = document.getElementById('settings-status');

  function paint() {
    var theme = KinakoTheme.loadTheme();
    var settings = KinakoTheme.loadSettings();
    themeButtons.forEach(function (button) {
      var selected = button.getAttribute('data-theme-choice') === theme;
      button.setAttribute('aria-pressed', selected ? 'true' : 'false');
      button.classList.toggle('selected', selected);
    });
    fontButtons.forEach(function (button) {
      var selected = button.getAttribute('data-font-choice') === settings.fontSize;
      button.setAttribute('aria-pressed', selected ? 'true' : 'false');
      button.classList.toggle('selected', selected);
    });
    if (motionToggle) motionToggle.checked = settings.reduceMotion;
    if (status) {
      var fontLabel = { small: '小さめ', normal: '標準', large: '大きめ' }[settings.fontSize];
      status.textContent = '今は「' + KinakoTheme.themeLabel(theme) + '」・文字は' + fontLabel +
        '・アニメーションを減らすは' + (settings.reduceMotion ? 'オン' : 'オフ') + '。';
    }
  }

  themeButtons.forEach(function (button) {
    button.addEventListener('click', function () {
      KinakoTheme.setTheme(button.getAttribute('data-theme-choice'));
      paint();
    });
  });
  fontButtons.forEach(function (button) {
    button.addEventListener('click', function () {
      var settings = KinakoTheme.loadSettings();
      settings.fontSize = button.getAttribute('data-font-choice');
      KinakoTheme.setSettings(settings);
      paint();
    });
  });
  if (motionToggle) {
    motionToggle.addEventListener('change', function () {
      var settings = KinakoTheme.loadSettings();
      settings.reduceMotion = !!motionToggle.checked;
      KinakoTheme.setSettings(settings);
      paint();
    });
  }
  paint();
})();
