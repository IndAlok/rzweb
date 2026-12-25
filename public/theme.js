// the look of the last visit, before the first paint. src/lib/appearance.ts keeps it while the page runs.
(function () {
  var state = {};
  try {
    state = JSON.parse(localStorage.getItem('rzweb-settings')).state || {};
  } catch (error) {
    // a first visit, or a browser that keeps nothing.
  }
  function matches(query) {
    return window.matchMedia(query).matches;
  }
  var root = document.documentElement;
  var theme = { light: 'rizin-light', dark: 'rizin-dark' }[state.theme] || state.theme;
  var forced = matches('(forced-colors: active)');
  if (!theme || theme === 'system' || forced) {
    var kind = matches('(prefers-color-scheme: dark)') ? 'dark' : 'light';
    theme = (forced || matches('(prefers-contrast: more)') ? 'contrast-' : 'rizin-') + kind;
  }
  var size = Number(state.codeSize) || 13;
  root.setAttribute('data-theme', theme);
  root.setAttribute('data-density', state.density || 'normal');
  root.style.setProperty('--code-size', size + 'px');
  root.style.setProperty('--row-min', Math.ceil(size * 1.4) + 'px');
}());
