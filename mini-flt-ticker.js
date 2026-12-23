// Rolling announcement strip at the very top of the page, in place of the
// thin scroll progress bar (2026-11-23, direct request). Shows the Mini FLT
// by default, or any message set in /team > Site data > Settings > Top strip.
//
// Loaded on the six main pages (home, courses, test series, testimonials,
// contact, free notes) with <script src="/mini-flt-ticker.js" defer>, plus a
// one-line inline script in <head> that adds html.has-mft before the page
// paints (so the page doesn't jump down when the strip appears). The whole
// strip is one link to the test. Topics, link and on/off come from /team
// (Site data > Settings > Free Mini FLT promo) via /api/site-settings-public;
// A tap opens the Mini FLT card (/mini-flt-popup.js, loaded on all six pages).
// switched off, the strip is removed and the scroll progress bar is back.
// MINI_FLT_DEFAULT is a hand copy of netlify/functions/lib/mini-flt.js.
// While the DAwat popup is on (/dawat-popup.js, loaded just before this), the
// strip shows the current DAwat instead (2026-12-23); a tap goes to the
// /DAwat page (2026-12-24).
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
  var TOP_STRIP_DEFAULT = { enabled: true, mode: 'mini_flt', message: '', button: '', url: '', style: 'light' }; // copy of lib/mini-flt.js
  var ON_KEY = 'taai_mft_on'; // remembered so the <head> script reserves the space only when it'll show
  var H = 34;
  var CSS =
    // (the html.has-mft layout rules that move the nav down live in each
    // page's <head>, so the space is there from the first paint)
    '.mft{position:fixed;top:0;left:0;right:0;z-index:60;height:' + H + 'px;display:flex;align-items:stretch;background:#FFE14D;color:#111;border-bottom:2px solid #111;text-decoration:none;font-family:Poppins,Arial,sans-serif;overflow:hidden;transition:transform .5s cubic-bezier(.22,1,.36,1)}' +
    // Same timing as the nav (nav-autohide.js), so the strip and the nav move as one
    // piece: quick ease-in going away, slower ease-out coming back (2026-12-02).
    'body.nav-autohidden .mft{transform:translateY(-100%);transition-duration:.28s;transition-timing-function:cubic-bezier(.4,0,1,1)}' +
    '.mft-live{flex:none;display:flex;align-items:center;gap:7px;background:#111;color:#FFE14D;padding:0 12px 0 max(12px,env(safe-area-inset-left,0px));font:500 11px "DM Mono",ui-monospace,Menlo,monospace;letter-spacing:.08em;text-transform:uppercase;z-index:1}' +
    '.mft-live i{width:7px;height:7px;border-radius:50%;background:#E5372C;animation:mft-blink 1.4s infinite}' +
    '@keyframes mft-blink{50%{opacity:.25}}' +
    '.mft-view{flex:1;min-width:0;overflow:hidden;display:flex;align-items:center;-webkit-mask-image:linear-gradient(90deg,transparent,#000 24px,#000 calc(100% - 24px),transparent);mask-image:linear-gradient(90deg,transparent,#000 24px,#000 calc(100% - 24px),transparent)}' +
    '.mft-track{display:flex;flex:none;white-space:nowrap;animation:mft-roll var(--mft-dur,30s) linear infinite;will-change:transform}' +
    '.mft:hover .mft-track,.mft:focus-visible .mft-track{animation-play-state:paused}' +
    '@keyframes mft-roll{from{transform:translateX(0)}to{transform:translateX(-50%)}}' +
    '.mft-item{display:inline-flex;align-items:center;gap:10px;padding-right:42px;font-size:13.5px;font-weight:500}' +
    '.mft-item b{font-weight:700}' +
    '.mft-item em{font-style:normal;font-weight:700;background:#111;color:#FFE14D;padding:2px 9px}' +
    '.mft-item .mft-sep{opacity:.45}' +
    '.mft:focus-visible{outline:3px solid #FF4F9A;outline-offset:-3px}' +
    '@media (max-width:600px){.mft-item{font-size:12.5px;padding-right:32px}.mft-live{padding-right:10px;font-size:10px}}' +
    // Dark version for the progress tracker (2026-11-23): <script ... data-dark>
    '.mft.mft-dark{background:#15121f;color:rgba(255,255,255,.86);border-bottom:1px solid rgba(255,255,255,.1)}' +
    '.mft-dark .mft-live{background:#0b0a12;color:#FCD34D;border-right:1px solid rgba(255,255,255,.08)}' +
    '.mft-dark .mft-item b{color:#FCD34D}' +
    '.mft-dark .mft-item em{background:#FCD34D;color:#15121f;border-radius:4px}' +
    '.mft-dark .mft-item .mft-sep{opacity:.35}' +
    '.mft-live.mft-live-dot{padding-right:10px}' +
    // Countdown lead + NEW tag (2026-12-11): the strip looked identical from one
    // test to the next, so regulars read it as old news.
    '.mft-new{background:#E5372C;color:#fff;padding:2px 6px;margin-right:2px;font-weight:700;letter-spacing:.1em;animation:mft-new 2.4s ease-in-out infinite}' +
    '@keyframes mft-new{0%,70%,100%{opacity:1}80%{opacity:.55}}' +
    '.mft-live.mft-urgent{background:#E5372C;color:#fff}.mft-live.mft-urgent i{background:#fff}' +
    // Lead redesign (2026-12-11): big day number, stacked "days left", NEW as a
    // bordered sticker, and an arrow edge pointing into the rolling text.
    '.mft-lead{gap:8px;padding-right:22px;margin-right:-10px;clip-path:polygon(0 0,calc(100% - 12px) 0,100% 50%,calc(100% - 12px) 100%,0 100%)}' +
    '.mft-lead .mft-new{border:0;padding:4px 7px 3px;border-radius:2px;margin-right:0;font-size:10px;line-height:1}' +
    '.mft-n{font:800 21px/1 Poppins,Arial,sans-serif;letter-spacing:-.02em;color:#FFE14D}' +
    '.mft-u{font:600 9px/1.05 "DM Mono",ui-monospace,Menlo,monospace;letter-spacing:.1em;color:#fff}' +
    '.mft-u1{color:#FFE14D}' +
    '.mft-urgent .mft-n{font-size:13px;letter-spacing:.06em;text-transform:uppercase;color:#fff}' +
    '.mft-urgent .mft-new{border-color:#fff;background:#fff;color:#E5372C}' +
    '.mft-dark .mft-n{color:#FCD34D}.mft-dark .mft-lead{border-right:0}' +
    '.mft-lead + .mft-view{-webkit-mask-image:linear-gradient(90deg,transparent 6px,#000 30px,#000 calc(100% - 24px),transparent);mask-image:linear-gradient(90deg,transparent 6px,#000 30px,#000 calc(100% - 24px),transparent)}' +
    '@media (max-width:600px){.mft-n{font-size:19px}.mft-lead{gap:7px;padding-right:20px}}' +
    // Phones (2026-12-11): the lead was too wide. While the test is NEW, show just
    // the NEW tag; after that, just the count.
    '@media (max-width:600px){.mft-lead.mft-has-new .mft-n,.mft-lead.mft-has-new .mft-u{display:none}.mft-lead{padding-left:10px}}' +
    // NEW: plain red tag with a faint light sweep every 6s (toned down 2026-12-11).
    '.mft-lead .mft-new{position:relative;overflow:hidden;animation:none}' +
    '.mft-lead .mft-new::after{content:"";position:absolute;top:-2px;bottom:-2px;left:0;width:60%;background:linear-gradient(100deg,transparent,rgba(255,255,255,.35),transparent);transform:translateX(-120%);animation:mft-sweep 6s ease-in-out infinite}' +
    '@keyframes mft-sweep{0%,80%{transform:translateX(-120%)}95%,100%{transform:translateX(220%)}}' +
    '@media (prefers-reduced-motion:reduce){.mft-track{animation:none}.mft-live i,.mft-new,.mft-lead .mft-new,.mft-lead .mft-new::after{animation:none}.mft{transition:none}}';

  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  // Wording by test name (2026-12-06): 'Mini FLT' keeps the original Mini FLT
  // copy; 'AIMT 1' etc. read as All India Mock Test 1. full = whole syllabus.
  function isMini(m) { return /^mini\s*flt$/i.test((m && m.name) || 'Mini FLT'); }
  function testName(m) { return (m && m.name) || 'Mini FLT'; }
  function fullName(n) { var x = /^(mini\s+)?AIMT\s*(\d+)$/i.exec(n || ''); return x ? 'All India ' + (x[1] ? 'Mini ' : '') + 'Mock Test ' + x[2] : n; }
  function mfltTodayIST() { try { return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date()); } catch (e) { return ''; } }
  function mfltUntil(m) { if (!m || !m.until) return ''; var d = new Date(m.until + 'T00:00:00'); return d.getDate() + ' ' + ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][d.getMonth()]; }
  function usable(m) { return m && m.enabled && m.url && (m.full || (m.topics && m.topics.length)) && !(m.until && mfltTodayIST() > m.until); }
  function remember(on, darkStyle) {
    try { localStorage.setItem(ON_KEY, on ? '1' : '0'); localStorage.setItem(STYLE_KEY, darkStyle ? 'dark' : 'light'); } catch (e) { /* fine */ }
  }
  var STYLE_KEY = 'taai_mft_style';
  // Days left including today, IST (15 Dec seen on 11 Dec = 5; on 15 Dec = 1).
  function daysLeft(m) {
    var t = mfltTodayIST(); if (!m || !m.until || !t) return 0;
    return Math.round((Date.parse(m.until + 'T00:00:00Z') - Date.parse(t + 'T00:00:00Z')) / 864e5) + 1;
  }
  // NEW for the first 3 days after this browser first sees a test link.
  var SEEN_KEY = 'taai_mft_seen';
  function isNewToMe(m) {
    var t = mfltTodayIST(); if (!m || !m.url || !t) return false;
    var s = null;
    try { s = JSON.parse(localStorage.getItem(SEEN_KEY) || 'null'); } catch (e) { /* fine */ }
    if (!s || s.url !== m.url || !s.first) { s = { url: m.url, first: t }; try { localStorage.setItem(SEEN_KEY, JSON.stringify(s)); } catch (e) { /* fine */ } }
    return (Date.parse(t + 'T00:00:00Z') - Date.parse(s.first + 'T00:00:00Z')) / 864e5 < 3;
  } // so the <head> placeholder strip has the right colour too

  // What the strip shows, from the two /team settings (2026-11-23):
  //   topStrip.mode 'mini_flt' -> built from the Mini FLT setting, a tap opens the Mini FLT card
  //   topStrip.mode 'custom'   -> your message + button text, a tap goes to your link
  // Returns null when there's nothing to show.
  function content(mf, ts) {
    // DAwat (2026-12-23): while /dawat-popup.js says it's on, the strip is
    // about the current DAwat, whatever the /team setting; a tap opens its card.
    var D = window.TAAIDawat;
    if (D && D.active && D.active()) {
      var w = D.when();
      return {
        custom: false, dawat: true, url: D.page || '/DAwat', label: D.name + ': free All India Mock Test for GATE DA 2027 on ' + w + '. Join ' + D.name,
        item: '<span class="mft-item"><b>' + D.name + '</b><span class="mft-sep">·</span>Free All India Mock Test for GATE DA 2027<span class="mft-sep">·</span><b>' + esc(w) + '</b><span class="mft-sep">·</span>65 questions<span class="mft-sep">·</span>100 marks<span class="mft-sep">·</span>3 hours<span class="mft-sep">·</span>Open 9 AM to 6 PM IST' +
          '<em>Join ' + D.name + ' →</em></span>'
      };
    }
    if (!ts || !ts.enabled) return null;
    if (ts.mode === 'custom') {
      if (!ts.message || !ts.url) return null;
      return {
        custom: true, url: ts.url, label: ts.message,
        item: '<span class="mft-item"><b>' + esc(ts.message) + '</b>' + (ts.button ? '<em>' + esc(ts.button) + ' →</em>' : '') + '</span>'
      };
    }
    if (!usable(mf)) return null;
    var mins = (mf.minutes >= 10 && mf.minutes <= 300) ? Math.round(mf.minutes) : 90;
    var nm = testName(mf), full = isMini(mf) ? 'All India Mini FLT' : fullName(nm);
    var subj = mf.full ? 'Full GATE DA syllabus' : mf.topics.join(', ');
    return {
      custom: false, url: mf.url, label: 'Free ' + (isMini(mf) ? full : nm) + ' is live: ' + subj + '. Take the free test',
      item: '<span class="mft-item"><b>Free ' + esc(isMini(mf) ? full : nm) + '</b><span class="mft-sep">·</span>' +
        esc(subj) + '<span class="mft-sep">·</span>' + (mf.questions ? mf.questions + ' questions<span class="mft-sep">·</span>' + (mf.marks ? mf.marks + ' marks<span class="mft-sep">·</span>' : '') : '') + (mins % 60 === 0 && !isMini(mf) ? (mins / 60) + (mins === 60 ? ' hour' : ' hours') : mins + ' minutes') + '<span class="mft-sep">·</span>' + (mf.until ? 'Open till ' + esc(mfltUntil(mf)) : 'Open to every GATE DA aspirant') +
        '<em>Take the free test →</em></span>'
    };
  }

  var bar = null, cur = null;
  function render() {
    var c = content(lastMf, lastTs);
    var darkStyle = dark || (lastTs && lastTs.style === 'dark');
    if (!c) {
      if (bar) { bar.remove(); bar = null; }
      document.documentElement.classList.remove('has-mft', 'has-mft-dark');
      remember(false, darkStyle);
      return;
    }
    remember(true, darkStyle);
    cur = c;
    if (!document.getElementById('mft-css')) {
      var st = document.createElement('style'); st.id = 'mft-css'; st.textContent = CSS; document.head.appendChild(st);
    }
    document.documentElement.classList.add('has-mft');
    document.documentElement.classList.toggle('has-mft-dark', !!darkStyle);
    if (!bar) {
      bar = document.createElement('a');
      document.body.insertBefore(bar, document.body.firstChild);
      // Mini FLT mode: a tap opens the Mini FLT card full screen first; its
      // "Take the free test" button then goes to the test. Custom mode: a
      // plain link. Ctrl/Cmd/middle clicks always follow the link.
      bar.addEventListener('click', function (e) {
        if (!cur || cur.custom) return;
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        if (cur.dawat) return; // a plain link to the /DAwat page
        if (!window.TAAIMiniFlt || !window.TAAIMiniFlt.show) return;
        e.preventDefault();
        window.TAAIMiniFlt.show(lastMf);
      });
    }
    bar.className = 'mft' + (darkStyle ? ' mft-dark' : '');
    bar.href = c.url;
    bar.setAttribute('aria-label', c.label);
    // The DAwat page opens in a new tab on the tracker, so a tap never leaves
    // a running Focus session.
    if (((c.custom || c.dawat) && /^https?:/.test(c.url) && c.url.indexOf(location.origin) !== 0) || (c.dawat && darkStyle)) { bar.target = '_blank'; bar.rel = 'noopener'; }
    else { bar.removeAttribute('target'); bar.removeAttribute('rel'); }
    // "Live now" only for the Mini FLT; a custom message gets a plain dot.
    var lead;
    if (c.custom) lead = '<span class="mft-live mft-live-dot"><i aria-hidden="true"></i></span>';
    else if (c.dawat) {
      var D = window.TAAIDawat, today = D.isToday();
      var dd = Math.round((Date.parse(D.stage.date + 'T00:00:00Z') - Date.parse(mfltTodayIST() + 'T00:00:00Z')) / 864e5);
      var dwhen = today ? '<b class="mft-n">Today</b>' : (dd >= 1 && dd <= 7 ? '<b class="mft-n">' + dd + '</b><span class="mft-u">' + (dd === 1 ? 'day' : 'days') + '<br>to go</span>' : '<i aria-hidden="true"></i>');
      lead = '<span class="mft-live mft-lead' + (today ? ' mft-urgent' : '') + '">' + dwhen + '</span>';
    }
    else {
      var dl = daysLeft(lastMf), urgent = dl === 1;
      var when = dl === 1 ? '<b class="mft-n">Last day</b>' : (dl > 1 && dl <= 7 ? '<b class="mft-n">' + dl + '</b><span class="mft-u">days<br>left</span>' : '<span class="mft-u1">Live now</span>');
      var isNew = isNewToMe(lastMf);
      lead = '<span class="mft-live mft-lead' + (urgent ? ' mft-urgent' : '') + (isNew && !urgent ? ' mft-has-new' : '') + '">' + (isNew ? '<span class="mft-new">New</span>' : '<i aria-hidden="true"></i>') + when + '</span>';
    }
    bar.innerHTML = lead + '<span class="mft-view" aria-hidden="true"><span class="mft-track">' + c.item + '</span></span>';
    // Enough copies to fill twice the screen width, so the loop never shows a gap.
    var track = bar.querySelector('.mft-track');
    var w = track.firstChild.getBoundingClientRect().width || 600;
    var copies = Math.max(1, Math.ceil(window.innerWidth / w));
    var half = '';
    for (var i = 0; i < copies; i++) half += c.item;
    track.innerHTML = half + half;
    // about 60px a second, whatever the screen width
    var dur = Math.max(8, (w * copies) / 60);
    track.style.setProperty('--mft-dur', dur + 's');
    // Keyed to the clock (2026-12-11): moving to another page carries on from
    // where the text was instead of starting over.
    track.style.animationDelay = -((Date.now() / 1000) % dur) + 's';
    // Measured before the web font loaded? Measure again once it has.
    if (!fontsRedone && document.fonts && document.fonts.status !== 'loaded') {
      fontsRedone = true;
      document.fonts.ready.then(function () { if (on) render(); });
    }
  }
  var fontsRedone = false;

  var me = document.currentScript;
  var dark = !!(me && me.hasAttribute('data-dark'));
  // Not in the installed app (Home Screen / Android app): it hides the nav
  // and runs edge to edge under the status bar.
  var standalone = (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone === true;
  if (standalone) { document.documentElement.classList.remove('has-mft', 'has-mft-dark'); return; }
  // ?mini-aimt-preview (2026-12-07): shows Mini AIMT 1 to whoever opens the
  // link, over the saved setting. Nothing is saved.
  var MINI_AIMT_PREVIEW = /[?&]mini-aimt-preview\b/.test(location.search);
  var AIMT_PREVIEW = MINI_AIMT_PREVIEW;
  function previewed(m) {
    if (MINI_AIMT_PREVIEW) return Object.assign({}, m, { enabled: true, name: 'Mini AIMT 2', full: false, topics: ['ML', 'AI', 'DSA', 'Calculus', 'Aptitude'], minutes: 90, questions: 32, marks: 50, until: '2026-12-15' });
    return m;
  }
  var lastMf = previewed(MINI_FLT_DEFAULT), lastTs = TOP_STRIP_DEFAULT;
  var on = true;
  try { on = localStorage.getItem(ON_KEY) !== '0'; } catch (e) { /* fine */ }
  // Draw the last known/default strip straight away only if it was on last
  // time (the <head> already reserved its space), then the real settings.
  if (on) render();
  fetch('/api/site-settings-public').then(function (r) { return r.json(); })
    .then(function (d) { if (d && d.miniFlt) lastMf = previewed(d.miniFlt); if (d && d.topStrip) lastTs = d.topStrip; render(); })
    .catch(function () { if (on) render(); });
  var rt;
  window.addEventListener('resize', function () {
    if (!bar) return;
    clearTimeout(rt);
    rt = setTimeout(render, 300);
  });
})();
