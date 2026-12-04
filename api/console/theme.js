/* ErgonSite console: Light, Dark or Auto (follow the computer).
   Loaded in <head>, before the page draws, so it never flashes white.
   The choice is kept in this browser only. */
(function () {
  'use strict';
  var KEY = 'es-console-theme';
  var pref = 'auto';
  try { pref = localStorage.getItem(KEY) || 'auto'; } catch (e) { /* private window */ }
  var mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  function apply() {
    var dark = pref === 'dark' || (pref === 'auto' && mq && mq.matches);
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', dark ? '#0f0f11' : '#f5f5f7');
  }
  apply();
  if (mq && mq.addEventListener) mq.addEventListener('change', function () { if (pref === 'auto') apply(); });
  window.ErgonTheme = {
    get: function () { return pref; },
    set: function (p) {
      pref = p === 'dark' || p === 'light' ? p : 'auto';
      try { localStorage.setItem(KEY, pref); } catch (e) { /* not kept */ }
      apply();
    }
  };
})();
