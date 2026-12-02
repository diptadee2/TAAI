// Auto-hide the top nav while scrolling down; bring it back when scrolling stops
// or the reader scrolls up (2026-10-20, direct request). Loaded on all 7 main pages
// and the blog/policy pages. Works on the shared fixed `.nav`.
(function () {
  // Touch screens (no hover) never get the nav's hover dropdowns: tapping
  // Courses, Testimonials or Resources simply opens that page. Without this, the
  // fake hover a tap triggers could flash a dropdown open.
  var ddCss = document.createElement('style');
  ddCss.textContent = '@media (hover: none){.nav-dropdown{display:none !important}}';
  document.head.appendChild(ddCss);

  // Pages can opt out of the auto-hide with <body data-nav-no-autohide>
  // (the progress tracker, 2026-11-14: "I don't like the navbar auto hide
  // and come back animations in the progress tracker page").
  if (document.body && document.body.hasAttribute('data-nav-no-autohide')) return;

  var TOP = 120;       // never hide this close to the top of the page
  var IDLE = 900;      // ms without scrolling before the nav comes back (was 280, felt too instant)
  var MIN_DELTA = 4;   // ignore tiny jitters
  var css = document.createElement('style');
  css.textContent =
    // Coming back is slower and softer than going away, so it eases in rather than snapping.
    '.nav{transition:transform .5s cubic-bezier(.22,1,.36,1)}' +
    'body.nav-autohidden .nav{transition-duration:.28s;transition-timing-function:cubic-bezier(.4,0,1,1)}' +
    // Only transform while hidden: a transform on .nav would re-anchor its
    // position:fixed children (the mobile menu), so visible means transform:none.
    'body.nav-autohidden .nav{transform:translateY(-100%);pointer-events:none}' +
    // The yellow placeholder under the Mini FLT strip (each page's <head>) used to
    // jump while the strip slid, flashing on the way back; give it the same timing.
    'html.has-mft body::before{transition:transform .5s cubic-bezier(.22,1,.36,1)}' +
    'html.has-mft body.nav-autohidden::before{transition-duration:.28s;transition-timing-function:cubic-bezier(.4,0,1,1)}' +
    '@media (prefers-reduced-motion: reduce){.nav,body.nav-autohidden .nav,.mft,html.has-mft body::before{transition:none!important}}';
  document.head.appendChild(css);

  var lastY = window.scrollY, idleTimer = null, ticking = false;

  function nav() { return document.querySelector('.nav'); }
  function canHide() {
    var n = nav();
    if (!n) return false;
    if (n.classList.contains('menu-open')) return false;                  // React pages
    if (document.querySelector('.mobile-menu.open, .mobile-menu.active')) return false; // blog
    if (n.matches(':hover') || n.contains(document.activeElement)) return false;
    return true;
  }
  function show() { document.body.classList.remove('nav-autohidden'); }
  function hide() { if (canHide()) document.body.classList.add('nav-autohidden'); }

  function onScroll() {
    var y = window.scrollY, d = y - lastY;
    if (y < TOP) show();
    else if (d > MIN_DELTA) hide();
    else if (d < -MIN_DELTA) show();
    lastY = y;
    clearTimeout(idleTimer);
    idleTimer = setTimeout(show, IDLE);
    ticking = false;
  }
  window.addEventListener('scroll', function () {
    if (!ticking) { ticking = true; requestAnimationFrame(onScroll); }
  }, { passive: true });
  // Keyboard users tabbing into the nav always get it back.
  document.addEventListener('focusin', function (e) { var n = nav(); if (n && n.contains(e.target)) show(); });
})();
