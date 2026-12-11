// Free test popup (2026-11-23 as the Mini FLT; AIMT 1, All India Mock Test 1,
// since 2026-12-06; the name comes from /team).
//
// Shared by the home page, the test series page and the progress tracker.
//   <script src="/mini-flt-popup.js" data-auto defer></script>
//     data-auto: fetch the settings and open the popup on EVERY page load
//     (home and test series, by request).
//   window.TAAIMiniFlt.show(settings) / .close()
//     the tracker decides when to show it itself (progress.js: once on the
//     checklist and once in Focus mode, after the 2 AM Club winners).
//
// Topics, the test link and the on/off switch come from /team (Site data >
// Settings) via /api/site-settings-public. MINI_FLT_DEFAULT is a hand copy of
// netlify/functions/lib/mini-flt.js, used if that request fails.
(function () {
  'use strict';
  var MINI_FLT_DEFAULT = {
    enabled: true,
    name: 'Mini AIMT 2',
    full: false,
    topics: ['ML', 'AI', 'DSA', 'Calculus', 'Aptitude'],
    url: 'https://learn.taai.live/learn/Mini-AIMT---2',
    minutes: 90,
    questions: 32,
    marks: 50,
    until: '2026-12-15'
  };
  // full = whole syllabus (shown as one chip).
  function testName(m) { return (m && m.name) || 'Mini FLT'; }
  function chipList(m) { return m.full ? ['Full GATE DA syllabus'] : m.topics; }
  function mfltTodayIST() { try { return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date()); } catch (e) { return ''; } }
  function mfltUntil(m) { if (!m || !m.until) return ''; var d = new Date(m.until + 'T00:00:00'); return d.getDate() + ' ' + ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][d.getMonth()]; }
  function usable(m) { return m && m.enabled && m.url && (m.full || (m.topics && m.topics.length)) && !(m.until && mfltTodayIST() > m.until); }
  // ?mini-aimt-preview (2026-12-07): shows Mini AIMT 1 to whoever opens the
  // link, over the saved setting. Nothing is saved.
  var MINI_AIMT_PREVIEW = /[?&]mini-aimt-preview\b/.test(location.search);
  var AIMT_PREVIEW = MINI_AIMT_PREVIEW;
  function previewed(m) {
    if (MINI_AIMT_PREVIEW) return Object.assign({}, m, { enabled: true, name: 'Mini AIMT 2', full: false, topics: ['ML', 'AI', 'DSA', 'Calculus', 'Aptitude'], minutes: 90, questions: 32, marks: 50, until: '2026-12-15' });
    return m;
  }
  // Square poster popup (2026-12-11, "make the popup in this format like
  // 1:1"): the same look as the Day 1 social post. Everything is sized in
  // --u (1/1080 of the square's side), so it is the same poster on every
  // screen, just smaller. "Maybe later" sits under the square.
  var CSS =
    '.mfp-backdrop{position:fixed;inset:0;z-index:3100;background:rgba(10,8,20,.6);-webkit-backdrop-filter:blur(4px);backdrop-filter:blur(4px);display:flex;align-items:center;justify-content:center;padding:16px;opacity:0;transition:opacity .22s ease}' +
    '.mfp-backdrop.mfp-in{opacity:1}' +
    '.mfp-backdrop.mfp-page{background:#FFF6DE;-webkit-backdrop-filter:none;backdrop-filter:none;flex-direction:column}' +
    '.mfp-home{color:#111;font:600 14px Poppins,Arial,sans-serif;text-decoration:underline;text-underline-offset:3px;padding:6px 10px}' +
    // Phones: stronger blur and a darker veil so the page behind doesn't compete (2026-12-11).
    '@media (max-width:600px){.mfp-backdrop{background:rgba(10,8,20,.72);-webkit-backdrop-filter:blur(12px);backdrop-filter:blur(12px)}}' +
    '.mfp-wrap{display:flex;flex-direction:column;align-items:center;gap:12px;transform:translateY(14px) scale(.96);transition:transform .3s cubic-bezier(.34,1.4,.64,1)}' +
    '.mfp-in .mfp-wrap{transform:none}' +
    '.mfp{--s:min(600px,calc(100vw - 32px),calc(100dvh - 48px));--u:calc(var(--s) / 1080);position:relative;width:var(--s);height:var(--s);background:#FFF4D6;border:3px solid #111;box-shadow:8px 8px 0 #111;color:#111;font-family:Poppins,Arial,sans-serif;text-align:left;box-sizing:border-box;padding:calc(var(--u) * 64);overflow:hidden}' +
    '.mfp *{box-sizing:border-box}' +
    '.mfp:focus{outline:none}' +
    '.mfp-top{display:flex;justify-content:space-between;align-items:center;padding-right:calc(var(--u) * 110)}' +
    '.mfp-logo{width:calc(var(--u) * 190);height:calc(var(--u) * 80);border:calc(var(--u) * 5) solid #111;box-shadow:calc(var(--u) * 7) calc(var(--u) * 7) 0 #111;background:#fff;display:flex;align-items:center;justify-content:center;overflow:hidden}' +
    '.mfp-logo img{height:180%;margin:-40% -20%}' +
    '.mfp-tag{font:500 calc(var(--u) * 30) "DM Mono",ui-monospace,Menlo,monospace;letter-spacing:.1em;background:#111;color:#FDE047;padding:calc(var(--u) * 14) calc(var(--u) * 20);text-transform:uppercase;white-space:nowrap}' +
    '.mfp-h{font:900 calc(var(--u) * 106)/1 Poppins,Arial,sans-serif;letter-spacing:-.03em;margin:calc(var(--u) * 44) 0 0;color:#111;max-width:calc(var(--u) * 680)}' +
    '.mfp-h .mfp-hl{background:#FDE047;border:calc(var(--u) * 6) solid #111;padding:0 calc(var(--u) * 18);box-shadow:calc(var(--u) * 9) calc(var(--u) * 9) 0 #111;display:inline-block;transform:rotate(-1.5deg);margin-top:calc(var(--u) * 8)}' +
    '.mfp-sub{font:600 calc(var(--u) * 40)/1.28 Poppins,Arial,sans-serif;margin:calc(var(--u) * 30) 0 0;max-width:calc(var(--u) * 660);color:#111}' +
    '.mfp-stats{display:flex;gap:calc(var(--u) * 24);margin-top:calc(var(--u) * 36)}' +
    '.mfp-st{flex:1;border:calc(var(--u) * 5) solid #111;box-shadow:calc(var(--u) * 8) calc(var(--u) * 8) 0 #111;padding:calc(var(--u) * 16) calc(var(--u) * 22)}' +
    '.mfp-st b{display:block;font:900 calc(var(--u) * 72)/1 Poppins,Arial,sans-serif}' +
    '.mfp-st span{font:600 calc(var(--u) * 32) Poppins,Arial,sans-serif;color:#333}' +
    '.mfp-st:nth-child(1){background:#C4B5FD}.mfp-st:nth-child(2){background:#F9A8D4}.mfp-st:nth-child(3){background:#7DD3FC}' +
    '.mfp-chips{display:flex;gap:calc(var(--u) * 12);margin-top:calc(var(--u) * 34);flex-wrap:wrap;align-items:center}' +
    '.mfp-chips i{font:500 calc(var(--u) * 26) "DM Mono",ui-monospace,Menlo,monospace;font-style:normal;letter-spacing:.08em;margin-right:calc(var(--u) * 6)}' +
    '.mfp-chips span{font:700 calc(var(--u) * 32) Poppins,Arial,sans-serif;border:calc(var(--u) * 4) solid #111;padding:calc(var(--u) * 6) calc(var(--u) * 16);background:#fff}' +
    '.mfp-btn{position:absolute;left:calc(var(--u) * 64);right:calc(var(--u) * 64);bottom:calc(var(--u) * 64);background:#111;color:#fff !important;text-decoration:none;display:flex;justify-content:space-between;align-items:center;padding:calc(var(--u) * 24) calc(var(--u) * 34);box-shadow:calc(var(--u) * 9) calc(var(--u) * 9) 0 #FDE047;font:800 calc(var(--u) * 44) Poppins,Arial,sans-serif;transition:transform .12s,box-shadow .12s}' +
    '.mfp-btn small{font:500 calc(var(--u) * 28) "DM Mono",ui-monospace,Menlo,monospace;color:#FDE047}' +
    '.mfp-btn:hover{transform:translate(2px,2px);box-shadow:calc(var(--u) * 4) calc(var(--u) * 4) 0 #FDE047}' +
    '.mfp-stamp{position:absolute;right:calc(var(--u) * 60);top:calc(var(--u) * 200);width:calc(var(--u) * 250);height:calc(var(--u) * 250);border-radius:50%;background:#F472B6;border:calc(var(--u) * 6) solid #111;box-shadow:calc(var(--u) * 9) calc(var(--u) * 9) 0 #111;display:flex;flex-direction:column;align-items:center;justify-content:center;transform:rotate(10deg);text-align:center;animation:mfp-boing 3.2s cubic-bezier(.34,1.56,.64,1) .6s infinite}' +
    '.mfp-stamp b{font:900 calc(var(--u) * 112)/.9 Poppins,Arial,sans-serif}.mfp-stamp span{font:800 calc(var(--u) * 32)/1.05 Poppins,Arial,sans-serif;text-transform:uppercase}' +
    '.mfp-stamp.mfp-stamp-word b{font-size:calc(var(--u) * 64);text-transform:uppercase}' +
    '@keyframes mfp-boing{0%,62%,100%{scale:1;rotate:0deg}70%{scale:1.12;rotate:-8deg}78%{scale:.96;rotate:5deg}86%{scale:1.03;rotate:-2deg}93%{scale:1;rotate:0deg}}' +
    '.mfp-x{position:absolute;top:calc(var(--u) * 50);right:calc(var(--u) * 50);z-index:3;width:max(34px,calc(var(--u) * 80));height:max(34px,calc(var(--u) * 80));border:2px solid #111;background:#fff;color:#111;display:flex;align-items:center;justify-content:center;cursor:pointer;padding:0;box-shadow:2px 2px 0 #111}' +
    '.mfp-x:hover{background:#FDE047}' +
    '.mfp-btn:focus-visible,.mfp-x:focus-visible{outline:3px solid #FF4F9A;outline-offset:3px}' +
    // Small squares (phones): drop the tiny print (closing time is on the stamp) and
    // stop WebKit's text inflation, so nothing collides.
    '.mfp{container-type:size;-webkit-text-size-adjust:100%;text-size-adjust:100%}' +
    '@container (max-width:420px){.mfp-btn small,.mfp-chips i{display:none}.mfp-btn{justify-content:center;font-size:calc(var(--u) * 52)}.mfp-chips span{font-size:calc(var(--u) * 36)}.mfp-st{padding:calc(var(--u) * 10) calc(var(--u) * 20)}.mfp-st b{font-size:calc(var(--u) * 66)}.mfp-stats{margin-top:calc(var(--u) * 28)}.mfp-chips{margin-top:calc(var(--u) * 28)}.mfp-btn{padding:calc(var(--u) * 20) calc(var(--u) * 30)}.mfp-sub{margin-top:calc(var(--u) * 24)}.mfp-h{margin-top:calc(var(--u) * 36)}}' +
    // Entrance (2026-12-11): once the card lands, its parts rise in one after
    // another, the stamp drops in with a little spin, the button arrives last.
    '.mfp-in .mfp-h,.mfp-in .mfp-sub,.mfp-in .mfp-st,.mfp-in .mfp-chips{animation:mfp-rise .42s cubic-bezier(.22,1,.36,1) both}' +
    '.mfp-in .mfp-h{animation-delay:.12s}.mfp-in .mfp-sub{animation-delay:.2s}' +
    '.mfp-in .mfp-st:nth-child(1){animation-delay:.28s}.mfp-in .mfp-st:nth-child(2){animation-delay:.34s}.mfp-in .mfp-st:nth-child(3){animation-delay:.4s}' +
    '.mfp-in .mfp-chips{animation-delay:.48s}' +
    '.mfp-in .mfp-btn{animation:mfp-rise .42s cubic-bezier(.22,1,.36,1) .56s both}' +
    '.mfp-in .mfp-stamp{animation:mfp-drop .55s cubic-bezier(.34,1.56,.64,1) .3s both,mfp-boing 3.2s cubic-bezier(.34,1.56,.64,1) 1.6s infinite}' +
    '@keyframes mfp-rise{from{opacity:0;translate:0 12px}to{opacity:1;translate:0 0}}' +
    '@keyframes mfp-drop{from{opacity:0;scale:1.6;rotate:-25deg}to{opacity:1;scale:1;rotate:0deg}}' +
    '@media (prefers-reduced-motion:reduce){.mfp-backdrop,.mfp-wrap,.mfp-btn{transition:none}.mfp-stamp,.mfp-in .mfp-stamp,.mfp-in .mfp-h,.mfp-in .mfp-sub,.mfp-in .mfp-st,.mfp-in .mfp-chips,.mfp-in .mfp-btn{animation:none}}';

  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

  var el = null, lastFocus = null, prevOverflow = '';
  function onKey(e) { if (e.key === 'Escape') close(); }

  function close() {
    if (!el) return;
    var node = el; el = null;
    document.removeEventListener('keydown', onKey);
    document.documentElement.style.overflow = prevOverflow;
    node.classList.remove('mfp-in');
    setTimeout(function () { if (node.parentNode) node.parentNode.removeChild(node); }, 230);
    if (lastFocus && lastFocus.focus) { try { lastFocus.focus({ preventScroll: true }); } catch (e) { /* fine */ } }
  }

  // opts.page (2026-12-11): the /aimt page. The poster is the page itself: no
  // close button, no closing on Esc or an outside tap, cream background, and
  // Take it free opens the test in the same tab.
  function show(m, opts) {
    opts = opts || {};
    var page = !!opts.page;
    m = m || MINI_FLT_DEFAULT;
    if (!usable(m) || el) return false;
    if (!document.getElementById('mfp-css')) {
      var st = document.createElement('style'); st.id = 'mfp-css'; st.textContent = CSS; document.head.appendChild(st);
    }
    var mins = (m.minutes >= 10 && m.minutes <= 300) ? Math.round(m.minutes) : 90;
    var nm = testName(m);
    // Three tiles: questions / marks / minutes when set, else minutes / full syllabus / free.
    var tiles = m.questions
      ? [[String(m.questions), 'questions']].concat(m.marks ? [[String(m.marks), 'marks']] : []).concat([[String(mins), 'minutes']])
      : [[String(mins), 'minutes']].concat(m.full ? [['Full', 'syllabus']] : []).concat([['₹0', 'to take it']]);
    // Stamp: days left counting today (IST), "Last day" on the closing day, else FREE.
    var t = mfltTodayIST(), dl = (m.until && t) ? Math.round((Date.parse(m.until + 'T00:00:00Z') - Date.parse(t + 'T00:00:00Z')) / 864e5) + 1 : 0;
    var stamp = dl > 1 && dl <= 9 ? '<div class="mfp-stamp" aria-hidden="true"><b>' + dl + '</b><span>days<br>left</span></div>'
      : dl === 1 ? '<div class="mfp-stamp mfp-stamp-word" aria-hidden="true"><b>Last</b><span>day</span></div>'
      : '<div class="mfp-stamp mfp-stamp-word" aria-hidden="true"><b>Free</b><span>to take</span></div>';
    var chips = chipList(m).map(function (c) { return '<span>' + esc(c) + '</span>'; }).join('');
    lastFocus = document.activeElement;
    el = document.createElement('div');
    el.className = 'mfp-backdrop' + (page ? ' mfp-page' : '');
    el.innerHTML =
      '<div class="mfp-wrap">' +
        '<div class="mfp" role="dialog" aria-modal="true" aria-labelledby="mfp-title" tabindex="-1">' +
          (page ? '' : '<button type="button" class="mfp-x" aria-label="Close"><svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/></svg></button>') +
          '<div class="mfp-top"><div class="mfp-logo"><img src="/logo.webp" alt="TAAI"></div><div class="mfp-tag">All India · Free</div></div>' +
          '<h2 class="mfp-h" id="mfp-title">' + esc(nm) + '<br>is <span class="mfp-hl">live.</span></h2>' +
          '<p class="mfp-sub">One ' + mins + '-minute paper, all India. See exactly where you stand.</p>' +
          '<div class="mfp-stats">' + tiles.map(function (f) { return '<div class="mfp-st"><b>' + esc(f[0]) + '</b><span>' + esc(f[1]) + '</span></div>'; }).join('') + '</div>' +
          '<div class="mfp-chips"><i>Topics</i>' + chips + '</div>' +
          stamp +
          '<a class="mfp-btn" href="' + esc(m.url) + '"' + (page ? '' : ' target="_blank" rel="noopener"') + '><span>Take it free <span aria-hidden="true">→</span></span>' + (m.until ? '<small>Open till ' + esc(mfltUntil(m)) + ', 11:59 PM</small>' : '') + '</a>' +
        '</div>' +
        (page ? '<a class="mfp-home" href="/">Explore TAAI <span aria-hidden="true">→</span></a>' : '') +
      '</div>';
    document.body.appendChild(el);
    if (page) {
      var pnode = el;
      requestAnimationFrame(function () { requestAnimationFrame(function () { pnode.classList.add('mfp-in'); }); });
      return true;
    }
    prevOverflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    el.addEventListener('mousedown', function (e) { if (e.target === el) close(); });
    el.querySelector('.mfp-x').addEventListener('click', close);
    // The test opens in a new tab; close the popup on this one (2026-12-11).
    el.querySelector('.mfp-btn').addEventListener('click', function () { setTimeout(close, 0); });
    document.addEventListener('keydown', onKey);
    var node = el;
    requestAnimationFrame(function () { requestAnimationFrame(function () { node.classList.add('mfp-in'); }); });
    try { node.querySelector('.mfp').focus({ preventScroll: true }); } catch (e) { /* fine */ }
    return true;
  }

  function fetchSettings() {
    return fetch('/api/site-settings-public').then(function (r) { return r.json(); })
      .then(function (d) { return previewed((d && d.miniFlt) || MINI_FLT_DEFAULT); })
      .catch(function () { return previewed(MINI_FLT_DEFAULT); });
  }

  // "Seen" is remembered per place AND per test (2026-11-23): the key carries
  // a short hash of the test link, so changing the link in /team shows the
  // popup once more everywhere. A "seen" saved before this (no hash) counts
  // for the original test only, so nobody sees that one twice.
  function testId(m) {
    var u = String((m && m.url) || ''), h = 5381;
    for (var i = 0; i < u.length; i++) h = ((h << 5) + h + u.charCodeAt(i)) >>> 0;
    return h.toString(36);
  }
  var SEEN = 'taai_mini_flt_popup_seen:';
  // The first Mini FLT's link: old "seen" flags (no hash) count only for it.
  var FIRST_TEST_URL = 'https://learn.taai.live/learn/home/Mixed-Subject-Wise-Test/section/766425/lesson/4936517?embedPlayer=1&disableLessonChange=true&visitorFlow=true';
  function isSeen(place, m) {
    if (AIMT_PREVIEW) return false;
    try {
      if (localStorage.getItem(SEEN + place + ':' + testId(m)) === '1') return true;
      return m && m.url === FIRST_TEST_URL && localStorage.getItem(SEEN + place) === '1';
    } catch (e) { return false; }
  }
  function markSeen(place, m) { if (AIMT_PREVIEW) return; try { localStorage.setItem(SEEN + place + ':' + testId(m), '1'); } catch (e) { /* fine */ } }

  window.TAAIMiniFlt = { show: show, close: close, fetchSettings: fetchSettings, isSeen: isSeen, markSeen: markSeen, DEFAULT: MINI_FLT_DEFAULT };

  // data-auto: 1.8s after the page opens; waits while the phone menu or
  // another dialog is open, or the tab is in the background.
  // data-once="name" (home): shown only once per browser on that page for
  // each test (see isSeen); without it, every page load.
  var me = document.currentScript;
  var place = me && me.getAttribute('data-once');
  if (me && me.hasAttribute('data-auto')) {
    fetchSettings().then(function (m) {
      if (!usable(m) || (place && isSeen(place, m))) return;
      var tries = 0;
      function attempt() {
        var busy = document.hidden || document.querySelector('.mobile-menu.open, [aria-modal="true"]');
        if (busy && tries++ < 120) { setTimeout(attempt, 1000); return; }
        if (!busy && !(place && isSeen(place, m)) && show(m) && place) markSeen(place, m);
      }
      setTimeout(attempt, 1800);
    });
  }
})();
