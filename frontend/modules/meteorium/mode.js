/* Demo is an explicit, document-local choice. A stored flag cannot enable it. */
(function () {
  'use strict';
  const enabled = new URLSearchParams(location.search).get('demo') === '1';
  Object.defineProperty(window, 'METEORIUM_DEMO', {value: enabled});
  if (!enabled) return;
  // The page load event waits for this script. Never fall through to live calls.
  const fixtures = document.createElement('script');
  fixtures.src = 'modules/meteorium/demo-mode.js?v=4';
  fixtures.async = false;
  document.head.appendChild(fixtures);
})();
