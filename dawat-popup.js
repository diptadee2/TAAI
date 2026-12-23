// DAwat popup (2026-12-23): TAAI's free All India Mock Tests for GATE DA 2027.
// The spelling is always "DAwat" (never uppercased by CSS).
//
//   <script src="/dawat-popup.js" defer></script>
//
// Shows on every page load that has it, 1.8s in, waiting while the phone menu
// or another dialog is open. Closing it (X, Esc, a tap outside or the button)
// hides it for a day in this browser. The next DAwat that hasn't closed yet
// (6 PM IST on its date) is highlighted; after the last one closes the popup
// stops showing for good.
//
// DAWAT_URL: the enrolment link. While it is empty the popup never shows on
// its own; ?dawat-preview shows it anyway (button not clickable).
(function () {
  'use strict';
  var DAWAT_URL = 'https://learn.taai.live/learn/DAwat-1';
  // WhatsApp community, shown as a small link under the button.
  var COMMUNITY_URL = 'https://chat.whatsapp.com/EQi4Wpo83Xf8GpFMQYim5z';
  var DATES = ['2026-12-27', '2027-01-03', '2027-01-17', '2027-01-24', '2027-01-31'];
  var CLOSE_HOUR_IST = 18; // open 9 AM to 6 PM IST
  var HIDE_MS = 24 * 60 * 60 * 1000;
  var KEY = 'taai_dawat_closed_at';
  var PREVIEW = /[?&]dawat-preview\b/.test(location.search);
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

  // Now in IST as "YYYY-MM-DD" and the hour.
  function nowIST() {
    var d = new Date(Date.now() + 5.5 * 3600 * 1000);
    return { date: d.toISOString().slice(0, 10), hour: d.getUTCHours() };
  }
  // Index of the next DAwat still to happen or still open today, else -1.
  function nextIndex() {
    var n = nowIST();
    for (var i = 0; i < DATES.length; i++) {
      if (DATES[i] > n.date || (DATES[i] === n.date && n.hour < CLOSE_HOUR_IST)) return i;
    }
    return -1;
  }
  function dayMonth(iso) { var p = iso.split('-'); return +p[2] + ' ' + MONTHS[+p[1] - 1]; }
  function shortDate(iso) { var p = iso.split('-'); return +p[2] + ' ' + MONTHS[+p[1] - 1].slice(0, 3); }
  function closedRecently() {
    if (PREVIEW) return false;
    try { var t = +localStorage.getItem(KEY); return t > 0 && Date.now() - t < HIDE_MS; } catch (e) { return false; }
  }
  function markClosed() { if (PREVIEW) return; try { localStorage.setItem(KEY, String(Date.now())); } catch (e) { /* fine */ } }

  var CSS =
    '.dwp-backdrop{position:fixed;inset:0;z-index:3100;background:rgba(10,8,20,.6);-webkit-backdrop-filter:blur(4px);backdrop-filter:blur(4px);display:flex;align-items:center;justify-content:center;padding:16px;opacity:0;transition:opacity .22s ease}' +
    '.dwp-backdrop.dwp-in{opacity:1}' +
    '@media (max-width:600px){.dwp-backdrop{background:rgba(10,8,20,.72);-webkit-backdrop-filter:blur(12px);backdrop-filter:blur(12px)}}' +
    '.dwp{position:relative;width:min(500px,100%);max-height:calc(100dvh - 32px);overflow:auto;background:#FFF4D6;border:3px solid #111;box-shadow:8px 8px 0 #111;color:#111;font-family:Poppins,Arial,sans-serif;text-align:left;box-sizing:border-box;padding:28px 28px 26px;transform:translateY(14px) scale(.96);transition:transform .3s cubic-bezier(.34,1.4,.64,1);-webkit-text-size-adjust:100%;text-size-adjust:100%}' +
    '.dwp-in .dwp{transform:none}' +
    '.dwp *{box-sizing:border-box}.dwp:focus{outline:none}' +
    '.dwp-label{display:inline-block;font:500 13px "DM Mono",ui-monospace,Menlo,monospace;letter-spacing:.06em;background:#111;color:#FDE047;padding:6px 10px;margin-right:52px}' +
    '.dwp-h{font:900 34px/1.08 Poppins,Arial,sans-serif;letter-spacing:-.02em;margin:16px 0 0;color:#111}' +
    '.dwp-h .dwp-hl{background:#FDE047;border:3px solid #111;padding:0 8px;box-shadow:4px 4px 0 #111;display:inline-block;transform:rotate(-1.5deg);margin-top:4px}' +
    '.dwp-sub{font:600 17px/1.35 Poppins,Arial,sans-serif;margin:14px 0 0;color:#111}' +
    '.dwp-stats{display:flex;gap:10px;margin-top:16px}' +
    '.dwp-st{flex:1;border:2.5px solid #111;box-shadow:3px 3px 0 #111;padding:8px 10px}' +
    '.dwp-st b{display:block;font:900 26px/1 Poppins,Arial,sans-serif}' +
    '.dwp-st span{font:600 13px Poppins,Arial,sans-serif;color:#333}' +
    '.dwp-st:nth-child(1){background:#C4B5FD}.dwp-st:nth-child(2){background:#F9A8D4}.dwp-st:nth-child(3){background:#7DD3FC}' +
    '.dwp-next{margin-top:18px;background:#fff;border:2.5px solid #111;box-shadow:3px 3px 0 #111;padding:10px 12px;font:800 18px/1.25 Poppins,Arial,sans-serif}' +
    '.dwp-dates{display:flex;flex-wrap:wrap;gap:8px;margin:14px 0 0;padding:0;list-style:none}' +
    '.dwp-dates li{font:600 13px Poppins,Arial,sans-serif;border:2px solid #111;background:#fff;padding:4px 9px;white-space:nowrap}' +
    '.dwp-dates li.dwp-on{background:#FDE047;box-shadow:2px 2px 0 #111;font-weight:800}' +
    '.dwp-dates li.dwp-past{opacity:.45;text-decoration:line-through}' +
    '.dwp-small{font:500 13px/1.45 Poppins,Arial,sans-serif;color:#333;margin:14px 0 0}' +
    '.dwp-btn{margin-top:18px;background:#111;color:#fff !important;text-decoration:none;display:flex;justify-content:center;align-items:center;gap:8px;min-height:48px;padding:12px 18px;box-shadow:5px 5px 0 #FDE047;font:800 18px Poppins,Arial,sans-serif;transition:transform .12s,box-shadow .12s}' +
    '.dwp-btn:hover{transform:translate(2px,2px);box-shadow:3px 3px 0 #FDE047}' +
    '.dwp-btn[aria-disabled="true"]{opacity:.55;cursor:not-allowed}' +
    '.dwp-wa{display:block;text-align:center;margin-top:14px;font:600 14px Poppins,Arial,sans-serif;color:#111 !important;text-decoration:underline;text-underline-offset:3px;padding:6px 0}' +
    '.dwp-wa:hover{background:#FDE047}' +
    '.dwp-x{position:absolute;top:14px;right:14px;z-index:2;width:40px;height:40px;border:2px solid #111;background:#fff;color:#111;display:flex;align-items:center;justify-content:center;cursor:pointer;padding:0;box-shadow:2px 2px 0 #111}' +
    '.dwp-x:hover{background:#FDE047}' +
    '.dwp-btn:focus-visible,.dwp-x:focus-visible,.dwp-wa:focus-visible{outline:3px solid #FF4F9A;outline-offset:3px}' +
    '@media (max-width:420px){.dwp{padding:22px 18px 20px}.dwp-h{font-size:28px}.dwp-sub{font-size:15px}.dwp-st b{font-size:22px}.dwp-st{padding:7px 8px}.dwp-next{font-size:16px}.dwp-dates{gap:6px}.dwp-dates li{font-size:12px;padding:4px 6px}}' +
    '.dwp-in .dwp-h,.dwp-in .dwp-sub,.dwp-in .dwp-stats,.dwp-in .dwp-next,.dwp-in .dwp-dates,.dwp-in .dwp-btn{animation:dwp-rise .42s cubic-bezier(.22,1,.36,1) both}' +
    '.dwp-in .dwp-h{animation-delay:.1s}.dwp-in .dwp-sub{animation-delay:.16s}.dwp-in .dwp-stats{animation-delay:.22s}.dwp-in .dwp-next{animation-delay:.28s}.dwp-in .dwp-dates{animation-delay:.34s}.dwp-in .dwp-btn{animation-delay:.42s}' +
    '@keyframes dwp-rise{from{opacity:0;translate:0 10px}to{opacity:1;translate:0 0}}' +
    '@media (prefers-reduced-motion:reduce){.dwp-backdrop,.dwp,.dwp-btn{transition:none}.dwp-in .dwp-h,.dwp-in .dwp-sub,.dwp-in .dwp-stats,.dwp-in .dwp-next,.dwp-in .dwp-dates,.dwp-in .dwp-btn{animation:none}}';

  var el = null, lastFocus = null, prevOverflow = '';
  function onKey(e) { if (e.key === 'Escape') close(); }
  function close() {
    if (!el) return;
    var node = el; el = null;
    markClosed();
    document.removeEventListener('keydown', onKey);
    document.documentElement.style.overflow = prevOverflow;
    node.classList.remove('dwp-in');
    setTimeout(function () { if (node.parentNode) node.parentNode.removeChild(node); }, 230);
    if (lastFocus && lastFocus.focus) { try { lastFocus.focus({ preventScroll: true }); } catch (e) { /* fine */ } }
  }

  function show() {
    var ni = nextIndex();
    if (ni < 0 || el) return false;
    if (!document.getElementById('dwp-css')) {
      var st = document.createElement('style'); st.id = 'dwp-css'; st.textContent = CSS; document.head.appendChild(st);
    }
    var today = nowIST().date;
    var nextText = ni === 0 && DATES[0] !== today ? 'First DAwat: ' + dayMonth(DATES[0])
      : DATES[ni] === today ? 'DAwat ' + (ni + 1) + ' is today: ' + dayMonth(DATES[ni])
      : 'Next DAwat: ' + dayMonth(DATES[ni]);
    var dates = DATES.map(function (d, i) {
      var cls = i === ni ? 'dwp-on' : i < ni ? 'dwp-past' : '';
      return '<li' + (cls ? ' class="' + cls + '"' : '') + (i === ni ? ' aria-current="date"' : '') + '>DAwat ' + (i + 1) + ' · ' + shortDate(d) + '</li>';
    }).join('');
    var link = DAWAT_URL
      ? '<a class="dwp-btn" href="' + DAWAT_URL + '" target="_blank" rel="noopener">Join the DAwat <span aria-hidden="true">→</span></a>'
      : '<a class="dwp-btn" role="link" aria-disabled="true">Join the DAwat <span aria-hidden="true">→</span></a>';
    lastFocus = document.activeElement;
    el = document.createElement('div');
    el.className = 'dwp-backdrop';
    el.innerHTML =
      '<div class="dwp" role="dialog" aria-modal="true" aria-labelledby="dwp-title" tabindex="-1">' +
        '<button type="button" class="dwp-x" aria-label="Close"><svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/></svg></button>' +
        '<span class="dwp-label">5 DAwats · free</span>' +
        '<h2 class="dwp-h" id="dwp-title">You\u2019re invited to a <span class="dwp-hl">DAwat</span></h2>' +
        '<p class="dwp-sub">Free All India Mock Tests for GATE DA 2027</p>' +
        '<div class="dwp-stats" aria-label="65 questions, 100 marks, 3 hours"><div class="dwp-st"><b>65</b><span>questions</span></div><div class="dwp-st"><b>100</b><span>marks</span></div><div class="dwp-st"><b>3</b><span>hours</span></div></div>' +
        '<div class="dwp-next">' + nextText + '</div>' +
        '<ul class="dwp-dates">' + dates + '</ul>' +
        '<p class="dwp-small">Open 9 AM to 6 PM IST. Start by 3 PM to get the full 3 hours.</p>' +
        link +
        (COMMUNITY_URL ? '<a class="dwp-wa" href="' + COMMUNITY_URL + '" target="_blank" rel="noopener">Join the DAwat WhatsApp community <span aria-hidden="true">→</span></a>' : '') +
      '</div>';
    document.body.appendChild(el);
    prevOverflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    el.addEventListener('mousedown', function (e) { if (e.target === el) close(); });
    el.querySelector('.dwp-x').addEventListener('click', close);
    var btn = el.querySelector('.dwp-btn');
    btn.addEventListener('click', function (e) { if (!DAWAT_URL) { e.preventDefault(); return; } setTimeout(close, 0); });
    document.addEventListener('keydown', onKey);
    var node = el;
    requestAnimationFrame(function () { requestAnimationFrame(function () { node.classList.add('dwp-in'); }); });
    try { node.querySelector('.dwp').focus({ preventScroll: true }); } catch (e) { /* fine */ }
    return true;
  }

  window.TAAIDawat = { show: show, close: close };

  if ((!DAWAT_URL && !PREVIEW) || closedRecently() || nextIndex() < 0) return;
  var tries = 0;
  function attempt() {
    var busy = document.hidden || document.querySelector('.mobile-menu.open, [aria-modal="true"]');
    if (busy && tries++ < 120) { setTimeout(attempt, 1000); return; }
    if (!busy && !closedRecently()) show();
  }
  setTimeout(attempt, 1800);
})();
