// DAwat popup (2026-12-23): TAAI's free All India Mock Tests for GATE DA 2027.
// The spelling is always "DAwat" (never uppercased by CSS).
//
//   <script src="/dawat-popup.js" defer></script>
//
// DAwats are announced in stages: the popup is about ONE DAwat at a time
// (STAGE below). It opens as an envelope: the envelope drops in, the flap
// opens, an invitation slides out and becomes the full card (a tap skips
// ahead; reduced motion shows the card straight away).
//
// Shows 1.8s after a page opens, waiting while the phone menu or another
// dialog is open. Closing it (X, Esc, a tap outside or the button) hides it
// for a day in this browser (per stage, so the next stage shows fresh). It
// stops showing once its DAwat closes (6 PM IST on the date).
//
// DAWAT_ON: off until the user says to make it live. While false the popup
// never shows on its own, even after a deploy; ?dawat-preview shows it.
(function () {
  'use strict';
  var DAWAT_ON = false;
  // The current stage. Next stage: change num, date, weekday and url.
  var STAGE = { num: 1, date: '2026-12-27', weekday: 'Sunday', url: 'https://learn.taai.live/learn/DAwat-1' };
  // WhatsApp community for discussion, a small link under the button.
  var COMMUNITY_URL = 'https://chat.whatsapp.com/EQi4Wpo83Xf8GpFMQYim5z';
  var CLOSE_HOUR_IST = 18; // open 9 AM to 6 PM IST
  var HIDE_MS = 24 * 60 * 60 * 1000;
  var KEY = 'taai_dawat_closed_at:' + STAGE.num;
  var PREVIEW = /[?&]dawat-preview\b/.test(location.search);
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

  function nowIST() {
    var d = new Date(Date.now() + 5.5 * 3600 * 1000);
    return { date: d.toISOString().slice(0, 10), hour: d.getUTCHours() };
  }
  // Still to come, or today before 6 PM IST.
  function stageOpen() {
    var n = nowIST();
    return STAGE.date > n.date || (STAGE.date === n.date && n.hour < CLOSE_HOUR_IST);
  }
  function isToday() { return STAGE.date === nowIST().date; }
  function dayMonth(iso) { var p = iso.split('-'); return +p[2] + ' ' + MONTHS[+p[1] - 1]; }
  function closedRecently() {
    if (PREVIEW) return false;
    try { var t = +localStorage.getItem(KEY); return t > 0 && Date.now() - t < HIDE_MS; } catch (e) { return false; }
  }
  function markClosed() { if (PREVIEW) return; try { localStorage.setItem(KEY, String(Date.now())); } catch (e) { /* fine */ } }

  function u(n) { return 'calc(var(--ew) * ' + (n / 320) + ')'; }
  var CSS =
    '.dwp-backdrop{position:fixed;inset:0;z-index:3100;background:rgba(10,8,20,.6);-webkit-backdrop-filter:blur(4px);backdrop-filter:blur(4px);display:flex;align-items:center;justify-content:center;padding:16px;opacity:0;transition:opacity .22s ease}' +
    '.dwp-backdrop.dwp-in{opacity:1}' +
    '@media (max-width:600px){.dwp-backdrop{background:rgba(10,8,20,.72);-webkit-backdrop-filter:blur(12px);backdrop-filter:blur(12px)}}' +
    '.dwp-stage{position:relative;width:min(500px,100%);display:grid;place-items:center}' +
    '.dwp-stage>*{grid-area:1/1}' +
    // The envelope
    '.dwp-env{--ew:min(320px,78vw);position:relative;width:var(--ew);height:calc(var(--ew) * .64);cursor:pointer;perspective:900px;transform:translateY(30px) scale(.8);opacity:0;transition:transform .45s cubic-bezier(.34,1.5,.64,1),opacity .3s ease}' +
    '.dwp-s1 .dwp-env{transform:none;opacity:1}' +
    '.dwp-s4 .dwp-env{transform:translateY(60px) scale(.9);opacity:0;transition:transform .4s ease,opacity .3s ease;pointer-events:none}' +
    '.dwp-env-back{position:absolute;inset:0;background:#F472B6;border:3px solid #111;box-shadow:8px 8px 0 #111}' +
    '.dwp-env svg{position:absolute;left:0;top:0;width:100%;height:100%;overflow:visible}' +
    '.dwp-env-front{z-index:4}' +
    '.dwp-env-flap{z-index:5;height:62% !important;transform-origin:50% 0;transition:transform .5s cubic-bezier(.45,0,.2,1)}' +
    '.dwp-s2 .dwp-env-flap{transform:rotateX(180deg);z-index:1}' +
    '.dwp-env-seal{position:absolute;z-index:6;left:50%;top:52%;width:' + u(58) + ';height:' + u(58) + ';margin:' + u(-29) + ' 0 0 ' + u(-29) + ';border-radius:50%;background:#FDE047;border:3px solid #111;display:flex;align-items:center;justify-content:center;font:900 ' + u(18) + ' Poppins,Arial,sans-serif;color:#111;transition:opacity .2s}' +
    '.dwp-s2 .dwp-env-seal{opacity:0}' +
    '.dwp-env-letter{position:absolute;z-index:2;left:7%;right:7%;top:9%;height:84%;background:#FFF4D6;border:3px solid #111;padding:' + u(16) + ' ' + u(14) + ';font-family:Poppins,Arial,sans-serif;color:#111;transition:transform .6s cubic-bezier(.22,1,.36,1)}' +
    '.dwp-s3 .dwp-env-letter{transform:translateY(-62%)}' +
    '.dwp-env-letter small{display:block;font:500 ' + u(12) + ' "DM Mono",ui-monospace,Menlo,monospace;letter-spacing:.06em}' +
    '.dwp-env-letter b{display:inline-block;margin-top:' + u(6) + ';font:900 ' + u(26) + '/1.05 Poppins,Arial,sans-serif;background:#FDE047;border:2px solid #111;padding:0 ' + u(6) + '}' +
    '.dwp-env-hint{position:absolute;left:0;right:0;bottom:' + u(-40) + ';text-align:center;color:#fff;font:600 13px Poppins,Arial,sans-serif;opacity:.85}' +
    '.dwp-s3 .dwp-env-hint{opacity:0}' +
    // The card
    '.dwp{position:relative;width:min(500px,100%);max-height:calc(100dvh - 32px);overflow:auto;background:#FFF4D6;border:3px solid #111;box-shadow:8px 8px 0 #111;color:#111;font-family:Poppins,Arial,sans-serif;text-align:left;box-sizing:border-box;padding:28px 28px 22px;-webkit-text-size-adjust:100%;text-size-adjust:100%;opacity:0;visibility:hidden;transform:translateY(40px) scale(.62);transition:transform .5s cubic-bezier(.34,1.35,.64,1),opacity .25s ease,visibility 0s .5s}' +
    '.dwp-s4 .dwp{opacity:1;visibility:visible;transform:none;transition:transform .5s cubic-bezier(.34,1.35,.64,1),opacity .25s ease,visibility 0s}' +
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
    '.dwp-date{margin-top:18px;background:#FDE047;border:2.5px solid #111;box-shadow:3px 3px 0 #111;padding:10px 12px}' +
    '.dwp-date b{display:block;font:900 21px/1.2 Poppins,Arial,sans-serif}' +
    '.dwp-date span{display:block;margin-top:4px;font:500 13.5px/1.4 Poppins,Arial,sans-serif;color:#222}' +
    '.dwp-small{font:600 13.5px/1.45 Poppins,Arial,sans-serif;color:#111;margin:14px 0 0;padding-left:10px;border-left:3px solid #F472B6}' +
    '.dwp-btn{margin-top:18px;background:#111;color:#fff !important;text-decoration:none;display:flex;justify-content:center;align-items:center;gap:8px;min-height:48px;padding:12px 18px;box-shadow:5px 5px 0 #FDE047;font:800 18px Poppins,Arial,sans-serif;transition:transform .12s,box-shadow .12s}' +
    '.dwp-btn:hover{transform:translate(2px,2px);box-shadow:3px 3px 0 #FDE047}' +
    '.dwp-wa{display:block;text-align:center;margin-top:12px;font:600 14px/1.4 Poppins,Arial,sans-serif;color:#111 !important;text-decoration:underline;text-underline-offset:3px;padding:6px 0}' +
    '.dwp-wa:hover{background:#FDE047}' +
    '.dwp-x{position:absolute;top:14px;right:14px;z-index:2;width:40px;height:40px;border:2px solid #111;background:#fff;color:#111;display:flex;align-items:center;justify-content:center;cursor:pointer;padding:0;box-shadow:2px 2px 0 #111}' +
    '.dwp-x:hover{background:#FDE047}' +
    '.dwp-btn:focus-visible,.dwp-x:focus-visible,.dwp-wa:focus-visible{outline:3px solid #FF4F9A;outline-offset:3px}' +
    '@media (max-width:420px){.dwp{padding:22px 18px 18px}.dwp-h{font-size:28px}.dwp-sub{font-size:15px}.dwp-st b{font-size:22px}.dwp-st{padding:7px 8px}.dwp-date b{font-size:18px}}' +
    '.dwp-s4 .dwp-h,.dwp-s4 .dwp-sub,.dwp-s4 .dwp-stats,.dwp-s4 .dwp-date,.dwp-s4 .dwp-small,.dwp-s4 .dwp-btn,.dwp-s4 .dwp-wa{animation:dwp-rise .42s cubic-bezier(.22,1,.36,1) both}' +
    '.dwp-s4 .dwp-h{animation-delay:.12s}.dwp-s4 .dwp-sub{animation-delay:.18s}.dwp-s4 .dwp-stats{animation-delay:.24s}.dwp-s4 .dwp-date{animation-delay:.3s}.dwp-s4 .dwp-small{animation-delay:.36s}.dwp-s4 .dwp-btn{animation-delay:.42s}.dwp-s4 .dwp-wa{animation-delay:.48s}' +
    '@keyframes dwp-rise{from{opacity:0;translate:0 10px}to{opacity:1;translate:0 0}}' +
    '@media (prefers-reduced-motion:reduce){.dwp-backdrop,.dwp,.dwp-env,.dwp-env *{transition:none !important}.dwp-s4 .dwp *{animation:none !important}}';

  var FRONT_SVG = '<svg class="dwp-env-front" viewBox="0 0 320 205" preserveAspectRatio="none" aria-hidden="true"><path d="M1.5 1.5 L160 118 L318.5 1.5 L318.5 203.5 L1.5 203.5 Z" fill="#F9A8D4" stroke="#111" stroke-width="3" stroke-linejoin="round"/><path d="M1.5 203.5 L128 96 M318.5 203.5 L192 96" stroke="#111" stroke-width="3" fill="none"/></svg>';
  var FLAP_SVG = '<svg class="dwp-env-flap" viewBox="0 0 320 127" preserveAspectRatio="none" aria-hidden="true"><path d="M1.5 1.5 L318.5 1.5 L160 125.5 Z" fill="#FDE047" stroke="#111" stroke-width="3" stroke-linejoin="round"/></svg>';

  var el = null, lastFocus = null, prevOverflow = '', timers = [];
  function onKey(e) { if (e.key === 'Escape') close(); }
  function clearTimers() { timers.forEach(clearTimeout); timers = []; }
  function close() {
    if (!el) return;
    var node = el; el = null;
    clearTimers();
    markClosed();
    document.removeEventListener('keydown', onKey);
    document.documentElement.style.overflow = prevOverflow;
    node.classList.remove('dwp-in');
    setTimeout(function () { if (node.parentNode) node.parentNode.removeChild(node); }, 230);
    if (lastFocus && lastFocus.focus) { try { lastFocus.focus({ preventScroll: true }); } catch (e) { /* fine */ } }
  }
  // Jump to the open card (end of the envelope animation).
  function reveal() {
    if (!el) return;
    clearTimers();
    el.classList.add('dwp-s1', 'dwp-s2', 'dwp-s3', 'dwp-s4');
    var card = el.querySelector('.dwp');
    try { card.focus({ preventScroll: true }); } catch (e) { /* fine */ }
  }

  function show() {
    if (!stageOpen() || el) return false;
    if (!document.getElementById('dwp-css')) {
      var st = document.createElement('style'); st.id = 'dwp-css'; st.textContent = CSS; document.head.appendChild(st);
    }
    var when = STAGE.weekday + ', ' + dayMonth(STAGE.date);
    lastFocus = document.activeElement;
    el = document.createElement('div');
    el.className = 'dwp-backdrop';
    el.innerHTML =
      '<div class="dwp-stage">' +
        '<div class="dwp-env" aria-hidden="true">' +
          '<div class="dwp-env-back"></div>' +
          '<div class="dwp-env-letter"><small>You\u2019re invited to a</small><b>DAwat</b></div>' +
          FRONT_SVG + FLAP_SVG +
          '<div class="dwp-env-seal">DA</div>' +
          '<div class="dwp-env-hint">Tap to open</div>' +
        '</div>' +
        '<div class="dwp" role="dialog" aria-modal="true" aria-labelledby="dwp-title" tabindex="-1">' +
          '<button type="button" class="dwp-x" aria-label="Close"><svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/></svg></button>' +
          '<span class="dwp-label">DAwat ' + STAGE.num + ' · free</span>' +
          '<h2 class="dwp-h" id="dwp-title">You\u2019re invited to a <span class="dwp-hl">DAwat</span></h2>' +
          '<p class="dwp-sub">Free All India Mock Test for GATE DA 2027</p>' +
          '<div class="dwp-stats" aria-label="65 questions, 100 marks, 3 hours"><div class="dwp-st"><b>65</b><span>questions</span></div><div class="dwp-st"><b>100</b><span>marks</span></div><div class="dwp-st"><b>3</b><span>hours</span></div></div>' +
          '<div class="dwp-date"><b>' + (isToday() ? 'Today, ' : '') + when + '</b><span>Open 9 AM to 6 PM IST. Start by 3 PM to get the full 3 hours.</span></div>' +
          '<p class="dwp-small">You can join now, but the test can only be taken on ' + when + ', 9 AM to 6 PM IST.</p>' +
          '<a class="dwp-btn" href="' + STAGE.url + '" target="_blank" rel="noopener">Join the DAwat <span aria-hidden="true">→</span></a>' +
          (COMMUNITY_URL ? '<a class="dwp-wa" href="' + COMMUNITY_URL + '" target="_blank" rel="noopener">Join the WhatsApp community for discussion <span aria-hidden="true">→</span></a>' : '') +
        '</div>' +
      '</div>';
    document.body.appendChild(el);
    prevOverflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    el.addEventListener('mousedown', function (e) { if (e.target === el || e.target.classList.contains('dwp-stage')) close(); });
    el.querySelector('.dwp-env').addEventListener('click', reveal);
    el.querySelector('.dwp-x').addEventListener('click', close);
    el.querySelector('.dwp-btn').addEventListener('click', function () { setTimeout(close, 0); });
    document.addEventListener('keydown', onKey);
    var node = el;
    var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    requestAnimationFrame(function () { requestAnimationFrame(function () {
      node.classList.add('dwp-in');
      if (reduce) { reveal(); return; }
      node.classList.add('dwp-s1');                                             // envelope drops in
      timers.push(setTimeout(function () { node.classList.add('dwp-s2'); }, 650));  // flap opens
      timers.push(setTimeout(function () { node.classList.add('dwp-s3'); }, 1150)); // invitation slides out
      timers.push(setTimeout(reveal, 1900));                                    // the full card
    }); });
    try { node.querySelector('.dwp-stage').focus({ preventScroll: true }); } catch (e) { /* fine */ }
    return true;
  }

  // The top strip (/mini-flt-ticker.js) shows DAwat while this is true and
  // opens this popup on a tap, so the one switch above controls both.
  function active() { return (DAWAT_ON || PREVIEW) && stageOpen(); }
  window.TAAIDawat = { show: show, close: close, active: active, stage: STAGE, isToday: isToday, when: function () { return STAGE.weekday + ', ' + dayMonth(STAGE.date); } };

  if ((!DAWAT_ON && !PREVIEW) || closedRecently() || !stageOpen()) return;
  var tries = 0;
  function attempt() {
    var busy = document.hidden || document.querySelector('.mobile-menu.open, [aria-modal="true"]');
    if (busy && tries++ < 120) { setTimeout(attempt, 1000); return; }
    if (!busy && !closedRecently()) show();
  }
  setTimeout(attempt, 1800);
})();
