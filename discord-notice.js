// Discord links on the site (footer icons, contact card, tracker button, blog
// footer) open /discord, a page with the private-channel steps (2026-12-16;
// this used to show a pop-up note first). Loaded as a plain <script> on every
// page; one delegated click listener, so links rendered later by React or
// progress.js are covered too. The note itself is still used on /signin.
// It also sets body.footer-in-view while the page footer is on screen (each
// page's floating Email/Discord stack hides on it), and adds its own
// floating Email + Discord buttons on pages not marked <body data-float-stack> (the
// progress tracker and the blog). The contact page is marked too: its
// channel cards already cover Email and Discord, so it has no floating stack.
(function () {
  if (window.__discordNotice) return;
  window.__discordNotice = true;

  // Matches raw invite links and the site's own /discord redirect (the one
  // place the invite URL lives: netlify.toml).
  var MATCH = /(^|\.)discord\.(com\/invite|gg)\/|^((www\.)?taai\.live)?\/discord\/?([?#]|$)/i;
  var css = '' +
    '.dn-backdrop{position:fixed;inset:0;z-index:2147483000;background:rgba(10,8,20,.55);display:flex;align-items:center;justify-content:center;padding:16px;opacity:0;transition:opacity .2s ease}' +
    '.dn-backdrop.dn-open{opacity:1}' +
    '.dn-card{width:min(440px,100%);background:#fff;color:#14102B;border-radius:16px;padding:22px 22px 18px;box-shadow:0 24px 60px -20px rgba(20,16,43,.45);font:inherit;font-family:inherit;transform:translateY(8px);transition:transform .25s cubic-bezier(.22,1,.36,1)}' +
    '.dn-open .dn-card{transform:none}' +
    '.dn-head{display:flex;align-items:center;gap:10px;margin-bottom:10px}' +
    '.dn-icon{width:36px;height:36px;border-radius:10px;display:grid;place-items:center;background:rgba(88,101,242,.12);color:#5865F2;flex-shrink:0}' +
    '.dn-title{font-size:17px;font-weight:700;line-height:1.3;margin:0}' +
    '.dn-body{font-size:14.5px;line-height:1.6;color:#4A4270;margin:0 0 18px}' +
    '.dn-body mark{background:#FDE68A;color:#14102B;font-weight:700;padding:1px 5px;border-radius:5px}' +
    '.dn-body+.dn-body{margin-top:-8px}' +
    '.dn-why{font-size:13.5px;color:#14102B;font-weight:600}' +
    '.dn-only{display:inline-flex;align-items:center;gap:6px;margin:0 0 12px;padding:5px 10px;border-radius:999px;background:#EEF0FF;color:#3730A3;font-size:12.5px;font-weight:700}' +
    '.dn-sample{margin:-6px 0 14px;padding:12px 14px;border-radius:10px;background:#F4F5FF;border:1px solid rgba(88,101,242,.25);border-left:4px solid #5865F2;font-size:14px;line-height:1.6;color:#14102B}' +
    '.dn-sample-tag{font-size:11px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:#5865F2;margin-bottom:4px}' +
    '.dn-sample-line{overflow-wrap:anywhere}' +
    '.dn-sample-line b{font-weight:700}' +
    '.dn-eg{font-size:13px!important;margin-top:-4px!important}' +
    '.dn-card{max-height:calc(100vh - 32px);max-height:calc(100dvh - 32px);overflow-y:auto}' +
    '.dn-body code{font-family:inherit;font-weight:700;color:#5865F2;background:rgba(88,101,242,.1);padding:1px 6px;border-radius:6px;white-space:nowrap}' +
    '.dn-actions{display:flex;justify-content:flex-end;gap:10px;flex-wrap:wrap}' +
    '.dn-btn{font:inherit;font-size:14px;font-weight:600;border-radius:10px;padding:10px 16px;cursor:pointer;border:1px solid transparent}' +
    '.dn-cancel{background:transparent;border-color:#E3DCF5;color:#4A4270}' +
    '.dn-cancel:hover{background:#F6F2FF}' +
    '.dn-go{background:#5865F2;color:#fff}' +
    '.dn-go:hover{background:#4752C4}' +
    '.dn-page{background:#FFF6DE}.dn-next{background:#14102B!important;color:#fff!important;border-color:#14102B!important}.dn-next:hover{background:#2A2350!important}' +
    // The card never goes past the screen; on short screens its text scrolls
    // and the buttons stay pinned at its bottom (2026-12-02).
    '.dn-card{box-sizing:border-box;max-height:calc(100vh - 32px)!important;max-height:calc(100dvh - 32px)!important}' +
    '.dn-actions{position:sticky;bottom:-18px;margin:0 -22px -18px;padding:12px 22px 18px;background:#fff;border-top:1px solid #EEE9FA}' +
    '@media (max-height:700px){.dn-card{padding:16px 16px 14px}.dn-actions{bottom:-14px;margin:0 -16px -14px;padding:10px 16px 14px}.dn-body{font-size:13.5px;margin-bottom:12px}.dn-sample{font-size:13px;padding:9px 12px}.dn-only{margin-bottom:8px}}' +
    '@media (max-height:420px) and (min-width:560px){.dn-actions{flex-direction:row}.dn-btn{width:auto}}' +
    '.dn-btn:focus-visible{outline:2px solid #5865F2;outline-offset:2px}' +
    '@media (max-width:420px){.dn-actions{flex-direction:column-reverse}.dn-btn{width:100%}}' +
    '.dn-fab{position:fixed;right:24px;bottom:88px;z-index:45;width:50px;height:50px;border-radius:50%;display:grid;place-items:center;background:#5865F2;color:#fff;text-decoration:none;box-shadow:0 6px 18px rgba(88,101,242,.35);opacity:0;transition:opacity .35s ease,background-color .18s ease}' +
    '.dn-fab.dn-fab-in{opacity:1}' +
    '.dn-fab.dn-fab-in.dn-fab-away{opacity:0;pointer-events:none}' +
    '.dn-fab:hover{background:#4752C4}' +
    '.dn-fab:focus-visible{outline:2px solid #5865F2;outline-offset:3px}' +
    '.dn-fab-label{position:absolute;right:calc(100% + 10px);top:50%;transform:translateY(-50%);background:#14102B;color:#fff;font-size:12px;font-weight:600;padding:6px 10px;border-radius:8px;white-space:nowrap;opacity:0;pointer-events:none;transition:opacity .15s ease}' +
    '.dn-fab:hover .dn-fab-label,.dn-fab:focus-visible .dn-fab-label{opacity:1}' +
    '.dn-fab.dn-mail{bottom:150px;background:#6B4BFF}' +
    '.dn-fab.dn-mail:hover{background:#5A3BEA}' +
    '@media (max-width:768px){.dn-fab{right:16px;bottom:90px;width:48px;height:48px}.dn-fab.dn-mail{bottom:148px}.dn-fab-label{display:none}}' +
    '@media print{.dn-fab{display:none}}' +
    '@media (prefers-reduced-motion:reduce){.dn-backdrop,.dn-card,.dn-fab{transition:none}}';

  var ICON = '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057c.002.022.015.043.031.057a19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994a.076.076 0 0 0-.041-.106 13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.03zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z"/></svg>';

  function addStyle() {
    if (document.getElementById('dn-style')) return;
    var s = document.createElement('style');
    s.id = 'dn-style';
    s.textContent = css;
    document.head.appendChild(s);
  }

  var lastFocus = null;
  function close(back) {
    var el = document.querySelector('.dn-backdrop');
    if (!el) return;
    el.classList.remove('dn-open');
    document.removeEventListener('keydown', onKey, true);
    setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 200);
    if (back && lastFocus && lastFocus.focus) lastFocus.focus();
  }
  function onKey(e) {
    if (e.key === 'Escape') { e.preventDefault(); close(true); }
  }

  // signin: the sign-in URL. Then this is the card on /signin, the page the
  // first Sign In click in a browser opens (2026-12-02): a reminder about the
  // Discord, with "Join Discord" (new tab) and "Continue to sign in". It
  // can't be dismissed any other way, since the page has nothing else.
  function open(href, signin) {
    addStyle();
    close(false);
    lastFocus = document.activeElement;
    var wrap = document.createElement('div');
    wrap.className = 'dn-backdrop';
    wrap.innerHTML =
      '<div class="dn-card" role="dialog" aria-modal="true" aria-labelledby="dn-title">' +
        '<div class="dn-head"><span class="dn-icon">' + ICON + '</span><h2 class="dn-title" id="dn-title">' + (signin ? 'Have you joined our Discord?' : 'Before you join') + '</h2></div>' +
        '<p class="dn-only"><span aria-hidden="true">🔒</span> Private channels: enrolled students only</p>' +
        '<p class="dn-body">Our Discord is open to everyone. The private discussion channels are for students enrolled in a TAAI course or test series. If you\'re enrolled, right after joining post your <mark>registered email</mark> (the one you enrolled with on learn.taai.live) and your <mark>enrollment type</mark> in <code>#introduce-yourself</code>, like this:</p>' +
        '<div class="dn-sample" aria-label="Sample message"><div class="dn-sample-tag">Sample message</div>' +
          '<div class="dn-sample-line"><b>Email:</b> yourname@gmail.com</div>' +
          '<div class="dn-sample-line"><b>Enrollment type:</b> GATE 2028 Full Course</div></div>' +
        '<p class="dn-body dn-eg">Enrollment type is what you bought, for example: Full Course, Test Series, Weekly Quizzes, Maths Bundle, Maths &amp; ML Bundle, or a single subject like Linear Algebra.</p>' +
        '<p class="dn-body dn-why">That\'s the only way our team can verify you and add you to the private discussion channels.</p>' +
        (signin
          ? '<div class="dn-actions"><button type="button" class="dn-btn dn-cancel dn-next">Continue to sign in</button><button type="button" class="dn-btn dn-go">Join Discord</button></div>'
          : '<div class="dn-actions"><button type="button" class="dn-btn dn-cancel">Cancel</button><button type="button" class="dn-btn dn-go">Continue to Discord</button></div>') +
      '</div>';
    document.body.appendChild(wrap);
    if (signin) {
      wrap.classList.add('dn-page');
      wrap.querySelector('.dn-next').addEventListener('click', function () { location.href = signin; });
      wrap.querySelector('.dn-go').addEventListener('click', function () { window.open(href, '_blank', 'noopener'); });
      requestAnimationFrame(function () { wrap.classList.add('dn-open'); });
      wrap.querySelector('.dn-go').focus();
      return;
    }
    wrap.addEventListener('click', function (e) { if (e.target === wrap) close(true); });
    wrap.querySelector('.dn-cancel').addEventListener('click', function () { close(true); });
    wrap.querySelector('.dn-go').addEventListener('click', function () {
      window.open(href, '_blank', 'noopener');
      close(false);
    });
    document.addEventListener('keydown', onKey, true);
    requestAnimationFrame(function () { wrap.classList.add('dn-open'); });
    wrap.querySelector('.dn-go').focus();
  }

  var SIGNIN_KEY = 'taai_signin_discord_v1';
  // Local testing: ?signin-discord on localhost shows it again.
  // Seen = localStorage OR the taai_signin_seen cookie. The cookie is set by
  // the server on /signin (netlify.toml), so Safari keeps it for a year
  // (cookies written by JavaScript, and localStorage, can be cleared after
  // 7 days without a visit); it's also written here as a fallback.
  function signinSeen() {
    try { if (localStorage.getItem(SIGNIN_KEY)) return true; } catch (e) {}
    return /(^|;\s*)taai_signin_seen=1/.test(document.cookie);
  }
  function markSigninSeen() {
    try { localStorage.setItem(SIGNIN_KEY, '1'); } catch (e) {}
    document.cookie = 'taai_signin_seen=1; Max-Age=31536000; Path=/; SameSite=Lax' + (location.protocol === 'https:' ? '; Secure' : '');
  }
  window.TAAIMarkSigninSeen = markSigninSeen;
  try {
    if (/^(localhost|127\.0\.0\.1)$/.test(location.hostname) && /[?&]signin-discord/.test(location.search)) {
      localStorage.removeItem(SIGNIN_KEY);
      document.cookie = 'taai_signin_seen=; Max-Age=0; Path=/';
    }
  } catch (e) {}
  // The invite redirect (netlify.toml). /discord itself is the steps page
  // (2026-12-16); after this note has shown the steps, go straight to the invite.
  var INVITE = '/discord/join';
  var PAGE = '/discord';
  function footerInView() {
    var f = document.querySelector('footer');
    var doc = document.documentElement;
    // Pages without a footer (the progress tracker) count the very end.
    var away = f ? f.getBoundingClientRect().top < innerHeight
                 : doc.scrollHeight > innerHeight + 200 && scrollY + innerHeight >= doc.scrollHeight - 40;
    document.body.classList.toggle('footer-in-view', away);
    document.querySelectorAll('.dn-fab').forEach(function (fab) { fab.classList.toggle('dn-fab-away', away); });
    if (away && document.activeElement && document.activeElement.closest &&
        document.activeElement.closest('.dn-fab, .mobile-contact-bar, .contact-float')) document.activeElement.blur();
  }
  function addFab() {
    if (document.querySelector('.dn-fab') || document.body.hasAttribute('data-float-stack')) return;
    addStyle();
    var a = document.createElement('a');
    a.className = 'dn-fab';
    a.href = PAGE;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.setAttribute('aria-label', 'Join our Discord');
    a.innerHTML = ICON.replace('width="20" height="20"', 'width="22" height="22"') + '<span class="dn-fab-label">Join our Discord</span>';
    // An Email button above it, so these pages carry the same Email + Discord
    // stack as the main pages (2026-11-06).
    var m = document.createElement('a');
    m.className = 'dn-fab dn-mail';
    m.href = 'mailto:support@taai.live';
    m.setAttribute('aria-label', 'Email us at support@taai.live');
    m.innerHTML = '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/></svg><span class="dn-fab-label">Email us</span>';
    document.body.appendChild(m);
    document.body.appendChild(a);
    requestAnimationFrame(function () { a.classList.add('dn-fab-in'); m.classList.add('dn-fab-in'); });
    footerInView();
  }
  // Swipe rows (2026-12-16): once someone swipes a sideways row of cards (any
  // page), the floating Email / Discord / back-to-top buttons hide on phones and
  // iPads (<=1300px) so they don't sit on the cards; they come back once that row
  // has scrolled off screen. Only swipes the person makes count (a touch, wheel
  // or drag on the row in the last 1.5s), not rows the page moves by itself.
  function swipeRows() {
    var st = document.createElement('style');
    st.textContent = '@media (max-width:1300px){' +
      'html body.row-swiping .back-to-top:not(#_),html body.row-swiping .mobile-contact-bar:not(#_),html body.row-swiping .contact-float:not(#_),html body.row-swiping .dn-fab:not(#_){opacity:0!important;pointer-events:none!important;transition:opacity .2s ease!important}' +
      'html body.row-swiping .mobile-contact-bar:not(#_) *,html body.row-swiping .contact-float:not(#_) *{pointer-events:none!important}}';
    document.head.appendChild(st);
    var lastTouch = null, lastAt = 0, row = null, last = new WeakMap();
    function mark(e) { lastTouch = e.target; lastAt = Date.now(); }
    ['touchstart', 'pointerdown', 'wheel'].forEach(function (t) { document.addEventListener(t, mark, { passive: true, capture: true }); });
    document.addEventListener('scroll', function (e) {
      var el = e.target;
      if (!el || el === document || el === document.documentElement || el === document.body || !el.getBoundingClientRect) return;
      var prev = last.has(el) ? last.get(el) : 0;
      last.set(el, el.scrollLeft);
      if (el.scrollLeft === prev || el.scrollWidth <= el.clientWidth + 1) return;
      if (!lastTouch || Date.now() - lastAt > 1500 || !el.contains(lastTouch)) return;
      row = el;
      document.body.classList.add('row-swiping');
      var a = document.activeElement;
      if (a && a.closest && a.closest('.dn-fab, .mobile-contact-bar, .contact-float, .back-to-top')) a.blur();
    }, { passive: true, capture: true });
    window.addEventListener('scroll', function () {
      if (!row) return;
      var r = row.getBoundingClientRect();
      if (!row.isConnected || r.bottom < 0 || r.top > innerHeight) { row = null; document.body.classList.remove('row-swiping'); }
    }, { passive: true });
  }
  function start() {
    addFab();
    var ticking = false;
    function onScroll() {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(function () { ticking = false; footerInView(); });
    }
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    swipeRows();
    footerInView();
    // React pages render their footer after this runs.
    setTimeout(footerInView, 1500);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();

  document.addEventListener('click', function (e) {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    var a = e.target.closest && e.target.closest('a[href]');
    if (a && /learn\.taai\.live\/learn\/account\/signin/i.test(a.href)) {
      var seen = true;
      seen = signinSeen(); markSigninSeen();
      // First time: the new tab opens /signin (the Discord card + Continue)
      // instead of the sign-in page itself.
      if (seen) return;
      e.preventDefault();
      window.open('/signin?to=' + encodeURIComponent(a.href), '_blank');
      return;
    }
    // Discord links (2026-12-16): no note any more. /discord is a page with
    // the same steps, so every Discord link on the site just opens it; a raw
    // invite link is sent to the page too.
    if (!a || !MATCH.test(a.getAttribute('href').replace(/^https?:\/\//i, ''))) return;
    if (/discord\.(com\/invite|gg)\//i.test(a.href)) { e.preventDefault(); window.open(PAGE, a.target === '_blank' ? '_blank' : '_self'); }
  }, true);
  window.TAAIDiscordSignin = function (to) { open(INVITE, to); };
})();
