// DAwat popup (2026-12-23): TAAI's free All India Mock Tests for GATE DA 2027.
// The spelling is always "DAwat" (never uppercased by CSS).
//
//   <script src="/dawat-popup.js" defer></script>            opens by itself
//   <script src="/dawat-popup.js" data-no-auto defer></script> never opens by
//     itself (the test series page: the top strip opens it; the tracker:
//     progress.js shows it once on the checklist and once in Focus mode,
//     after the 2 AM Club winners, with isSeen/markSeen). Same rules as the
//     free test popup had.
//
// DAwats are announced in stages: the popup is about ONE DAwat at a time
// (STAGE below). It opens as an envelope: it drops in and wiggles, the seal
// pops, the flap swings open, the invitation rises out with confetti and
// grows into the full card from where it sits (a tap skips ahead; reduced
// motion shows the card straight away).
//
// Opening by itself: 1.8s after the page opens, waiting while the phone menu
// or another dialog is open. The whole stage is the dialog from the first
// frame, so the 2 AM Club winners popup (club-winner.js) waits its turn. Closing it (X, Esc, a tap outside or the button)
// hides it for a day in this browser (per stage). It stops showing, and the
// top strip (/mini-flt-ticker.js) stops showing the DAwat, at 6 PM IST on
// the date.
//
// DAWAT_ON: off until the user says to make it live. While false neither the
// popup nor the strip shows, even after a deploy; ?dawat-preview shows them.
(function () {
  'use strict';
  var DAWAT_ON = true;
  // The current stage. Next stage: change num, date, weekday and url, and
  // move the finished one into DONE (shown ticked and crossed off).
  var STAGE = { num: 2, date: '2027-01-03', weekday: 'Sunday', url: 'https://learn.taai.live/learn/DAwat---2' };
  var DONE = [{ num: 1, date: '2026-12-27', weekday: 'Sunday' }];
  // The rest of the test calendar (from the user, 2026-12-31): shown in the
  // checklist as still to come. Move each one up to STAGE in its turn.
  var NEXT = [
    { num: 3, date: '2027-01-17', weekday: 'Sunday' },
    { num: 4, date: '2027-01-24', weekday: 'Sunday' },
    { num: 5, date: '2027-01-31', weekday: 'Sunday' }
  ];
  // WhatsApp community for discussion, a small link under the button.
  var COMMUNITY_URL = 'https://chat.whatsapp.com/EQi4Wpo83Xf8GpFMQYim5z';
  var CLOSE_HOUR_IST = 18; // open 9 AM to 6 PM IST
  var HIDE_MS = 24 * 60 * 60 * 1000;
  // Always named with its number (DAwat-1, DAwat-2, ...) so stages never mix.
  var NAME = 'DAwat-' + STAGE.num;
  // Refresh days (2026-12-26): on these IST dates the "seen" flags start
  // fresh, so everyone gets the popup again that day under the usual rules.
  var REFRESH_DAYS = [];
  var TODAY_IST = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
  var ROUND = REFRESH_DAYS.indexOf(TODAY_IST) >= 0 ? ':' + TODAY_IST : '';
  var KEY = 'taai_dawat_closed_at:' + STAGE.num + ROUND;
  var SEEN = 'taai_dawat_seen:' + STAGE.num + ROUND + ':';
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
  function when() { return STAGE.weekday + ', ' + dayMonth(STAGE.date); }
  // The DAwats so far, as a checklist: finished ones ticked and crossed off.
  function shortDay(st) { var p = st.date.split('-'); return st.weekday.slice(0, 3) + ', ' + (+p[2]) + ' ' + MONTHS[+p[1] - 1].slice(0, 3); }
  var SERIES = DONE.map(function (d) { return { name: 'DAwat-' + d.num, day: shortDay(d), done: true }; }).concat([{ name: 'DAwat-' + STAGE.num, day: shortDay(STAGE), done: false, now: true }])
    .concat(NEXT.map(function (d) { return { name: 'DAwat-' + d.num, day: shortDay(d), done: false }; }));
  function checklistHtml(cls) {
    if (SERIES.length < 2) return '';
    return '<ul class="' + cls + '" aria-label="DAwats">' + SERIES.map(function (x) {
      return x.done ? '<li class="is-done"><i aria-hidden="true">\u2713</i><s>' + x.name + ' \u00b7 ' + x.day + '</s><span class="dwp-sr"> (done)</span></li>'
        : x.now ? '<li class="is-now"><i aria-hidden="true"></i><b>' + x.name + ' \u00b7 ' + x.day + '</b></li>'
        : '<li class="is-next"><i aria-hidden="true"></i><span>' + x.name + ' \u00b7 ' + x.day + '</span></li>';
    }).join('') + '</ul>';
  }
  function closedRecently() {
    if (PREVIEW) return false;
    try { var t = +localStorage.getItem(KEY); return t > 0 && Date.now() - t < HIDE_MS; } catch (e) { return false; }
  }
  // Home page (2026-12-24): opens by itself on the first 2 visits, not just
  // once a day; the other pages keep the day rule.
  var HOME = /^\/(index\.html)?$/.test(location.pathname), HOME_KEY = 'taai_dawat_home_shows:' + STAGE.num + ROUND, HOME_MAX = 2;
  function homeShows() { if (PREVIEW) return 0; try { return +localStorage.getItem(HOME_KEY) || 0; } catch (e) { return HOME_MAX; } }
  function bumpHome() { if (PREVIEW) return; try { localStorage.setItem(HOME_KEY, String(homeShows() + 1)); } catch (e) { /* fine */ } }
  function mayAuto() { return HOME ? homeShows() < HOME_MAX : !closedRecently(); }
  function markClosed() { if (PREVIEW) return; try { localStorage.setItem(KEY, String(Date.now())); } catch (e) { /* fine */ } }
  // Once per place (the tracker's checklist / Focus mode), per stage.
  function isSeen(place) { if (PREVIEW) return false; try { return localStorage.getItem(SEEN + place) === '1'; } catch (e) { return false; } }
  function markSeen(place) { if (PREVIEW) return; try { localStorage.setItem(SEEN + place, '1'); } catch (e) { /* fine */ } }

  function u(n) { return 'calc(var(--ew) * ' + (n / 340) + ')'; }
  var EASE_OUT = 'cubic-bezier(.22,1,.36,1)', SPRING = 'cubic-bezier(.34,1.56,.64,1)';
  var CSS =
    '.dwp-backdrop{position:fixed;inset:0;z-index:3100;background:rgba(10,8,20,.62);-webkit-backdrop-filter:blur(5px);backdrop-filter:blur(5px);display:flex;align-items:center;justify-content:center;padding:16px;opacity:0;transition:opacity .25s ease}' +
    '.dwp-backdrop.dwp-in{opacity:1}' +
    '@media (max-width:600px){.dwp-backdrop{background:rgba(10,8,20,.74);-webkit-backdrop-filter:blur(12px);backdrop-filter:blur(12px)}}' +
    '.dwp-stage{position:relative;width:min(480px,100%);display:grid;place-items:center}' +
    '.dwp-stage>*{grid-area:1/1}' +
    '.dwp-stage:focus,.dwp-stage:focus-visible{outline:none}' +
    // ---- The envelope ----
    '.dwp-env{--ew:min(340px,82vw);position:relative;width:var(--ew);height:calc(var(--ew) * .64);cursor:pointer;opacity:0}' +
    '.dwp-play .dwp-env{animation:dwp-drop .6s ' + SPRING + ' both}' +
    '.dwp-env-in{position:absolute;inset:0;perspective:900px;transform-origin:50% 100%}' +
    '.dwp-play .dwp-env-in{animation:dwp-wiggle .45s ease-in-out .62s both}' +
    '.dwp-env-back{position:absolute;inset:0;background:#EC4899;border:3px solid #111;box-shadow:9px 9px 0 #111}' +
    '.dwp-env svg{position:absolute;left:0;top:0;width:100%;height:100%;overflow:visible;display:block}' +
    '.dwp-env-front{z-index:4}' +
    '.dwp-env-flap{z-index:5;height:60% !important;transform-origin:50% 1.5px}' +
    '.dwp-play .dwp-env-flap{animation:dwp-flap .55s cubic-bezier(.5,0,.2,1) 1.2s both}' +
    '.dwp-env-seal{position:absolute;z-index:6;left:50%;top:53%;width:' + u(82) + ';height:' + u(82) + ';margin:' + u(-41) + ' 0 0 ' + u(-41) + ';filter:drop-shadow(3px 3px 0 #111)}' +
    '.dwp-env-seal svg{position:absolute;inset:0;width:100%;height:100%;overflow:visible}' +
    '.dwp-env-logo{position:absolute;left:19%;right:19%;top:28%;bottom:28%;background:url(/logo.webp) 50% 50%/218% auto no-repeat;filter:brightness(0) invert(1) drop-shadow(0 1px 0 rgba(90,0,0,.55))}' +
    '.dwp-play .dwp-env-seal{animation:dwp-seal .42s ' + EASE_OUT + ' .98s both}' +
    '.dwp-env-letter{position:absolute;z-index:2;left:6%;right:6%;top:8%;height:86%;background:#FFFBF0;border:2.5px solid #111;padding:' + u(14) + ';font-family:Poppins,Arial,sans-serif;color:#111;text-align:center}' +
    '.dwp-env-letter::before{content:"";position:absolute;inset:' + u(6) + ';border:1px solid rgba(17,17,17,.16);pointer-events:none}' +
    '.dwp-play .dwp-env-letter{animation:dwp-letter .7s ' + SPRING + ' 1.62s both}' +
    '.dwp-env-letter small{display:block;font:500 ' + u(8.5) + ' "DM Mono",ui-monospace,Menlo,monospace;letter-spacing:.14em;color:#6B6B6B;margin-top:' + u(4) + '}' +
    '.dwp-env-letter em{display:block;font:500 ' + u(11.5) + '/1.3 Poppins,Arial,sans-serif;font-style:normal;color:#444;margin-top:' + u(9) + '}' +
    '.dwp-env-letter b{display:inline-block;padding:0 ' + u(4) + ';font:900 ' + u(36) + '/1.08 Poppins,Arial,sans-serif;letter-spacing:-.03em;background:linear-gradient(#FDE047,#FDE047) 0 86%/100% 40% no-repeat}' +
    '.dwp-cf{position:absolute;z-index:1;left:50%;top:38%;width:' + u(10) + ';height:' + u(14) + ';margin-left:' + u(-5) + ';background:var(--c);border:1.5px solid #111;opacity:0}' +
    '.dwp-play .dwp-cf{animation:dwp-cf 1.1s ' + EASE_OUT + ' calc(1.72s + var(--d)) both}' +
    '.dwp-out .dwp-env{animation:dwp-away .4s ease-in both;pointer-events:none}' +
    '.dwp-out .dwp-env-letter{visibility:hidden}' +
    '@keyframes dwp-drop{0%{opacity:0;transform:translateY(-140px) rotate(-10deg) scale(.9)}55%{opacity:1;transform:translateY(10px) rotate(2deg) scale(1)}78%{transform:translateY(-5px) rotate(-1deg)}100%{opacity:1;transform:none}}' +
    '@keyframes dwp-wiggle{0%,100%{transform:none}20%{transform:rotate(-3deg) scale(1.03)}45%{transform:rotate(3deg) scale(1.03)}70%{transform:rotate(-1.5deg)}}' +
    '@keyframes dwp-seal{0%{transform:none}35%{transform:scale(1.3) rotate(-12deg)}100%{transform:translateY(' + u(40) + ') scale(0) rotate(50deg);opacity:0}}' +
    '@keyframes dwp-flap{0%{transform:rotateX(0);z-index:5}49%{z-index:5}50%{z-index:1}100%{transform:rotateX(180deg);z-index:1}}' +
    '@keyframes dwp-letter{0%{transform:none}100%{transform:translateY(-58%) rotate(-1.5deg)}}' +
    '@keyframes dwp-cf{0%{opacity:0;transform:none}12%{opacity:1}100%{opacity:0;transform:translate(var(--x),var(--y)) rotate(var(--r))}}' +
    '@keyframes dwp-away{to{opacity:0;transform:translateY(90px) scale(.92) rotate(3deg)}}' +
    // ---- The card ----
    '.dwp{position:relative;width:100%;max-width:440px;max-height:calc(100dvh - 32px);overflow:auto;background:#FFFBF0;border:2.5px solid #111;box-shadow:8px 8px 0 #111;color:#111;font-family:Poppins,Arial,sans-serif;text-align:center;box-sizing:border-box;padding:26px 28px 24px;-webkit-text-size-adjust:100%;text-size-adjust:100%;visibility:hidden;opacity:0;transform-origin:50% 50%}' +
    '.dwp::before{content:"";position:absolute;inset:7px;border:1px solid rgba(17,17,17,.16);pointer-events:none}' +
    '.dwp-open .dwp{visibility:visible;opacity:1}' +
    '.dwp-fade .dwp{animation:dwp-pop .45s ' + SPRING + ' both}' +
    '@keyframes dwp-pop{from{opacity:0;transform:translateY(24px) scale(.9)}to{opacity:1;transform:none}}' +
    '.dwp *{box-sizing:border-box}.dwp:focus{outline:none}' +
    '.dwp-top{position:relative;display:flex;justify-content:center;align-items:center;min-height:24px}' +
    '.dwp-label{font:500 12px \"DM Mono\",ui-monospace,Menlo,monospace;letter-spacing:.14em;color:#6B6B6B}' +
    '.dwp-x{position:absolute;right:-14px;top:-12px;width:40px;height:40px;border:0;border-radius:50%;background:transparent;color:#111;display:flex;align-items:center;justify-content:center;cursor:pointer;padding:0;transition:background .15s}' +
    '.dwp-x:hover{background:rgba(17,17,17,.07)}' +
    '.dwp-h{margin:14px 0 0;color:#111}' +
    '.dwp-h .dwp-pre{display:block;font:500 17px/1.3 Poppins,Arial,sans-serif;color:#444}' +
    '.dwp-h .dwp-hl{display:inline-block;margin-top:2px;padding:0 6px;font:900 54px/1.08 Poppins,Arial,sans-serif;letter-spacing:-.03em;background:linear-gradient(#FDE047,#FDE047) 0 86%/100% 40% no-repeat}' +
    '.dwp-sub{font:500 15px/1.4 Poppins,Arial,sans-serif;margin:8px 0 0;color:#333}.dwp-sub b{font-weight:800;color:#111}' +
    '.dwp-check{list-style:none;margin:12px 0 0;padding:0;display:grid;justify-content:center;justify-items:start;gap:5px;font:600 13px/1.3 Poppins,Arial,sans-serif;color:#111}' +
    '.dwp-check li{display:inline-flex;align-items:center;gap:7px}' +
    '.dwp-check i{flex:none;width:17px;height:17px;border:2px solid #111;display:inline-flex;align-items:center;justify-content:center;font:800 11px/1 Poppins,Arial,sans-serif;font-style:normal;color:#fff}' +
    '.dwp-check .is-done i{background:#111}.dwp-check .is-done s{color:#888;text-decoration-thickness:2px}' +
    '.dwp-check .is-now i{background:#FDE047}.dwp-check .is-now b{font-weight:800;padding:0 4px;background:linear-gradient(#FDE047,#FDE047) 0 88%/100% 55% no-repeat}' +
    '.dwp-check .is-next i{background:#fff}.dwp-check .is-next span{color:#555;font-weight:500}' +
    '.dwp-sub b{padding:0 3px;background:linear-gradient(#FDE047,#FDE047) 0 88%/100% 55% no-repeat}' +
    '.dwp-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}' +
    '.dwp-list{margin:20px 0 0;padding:0;border-top:2px solid #111;border-bottom:2px solid #111;text-align:left}' +
    '.dwp-row{display:grid;grid-template-columns:64px 1fr;gap:12px;align-items:baseline;padding:11px 2px}' +
    '.dwp-row+.dwp-row{border-top:1px solid rgba(17,17,17,.14)}' +
    '.dwp-row dt{font:500 11.5px \"DM Mono\",ui-monospace,Menlo,monospace;letter-spacing:.1em;color:#777}' +
    '.dwp-row dd{margin:0;font:700 15.5px/1.35 Poppins,Arial,sans-serif}' +
    '.dwp-row dd small{display:block;margin-top:2px;font:500 13px/1.4 Poppins,Arial,sans-serif;color:#555}' +
    '.dwp-small{font:500 13px/1.45 Poppins,Arial,sans-serif;color:#555;margin:14px 0 0}' +
    '.dwp-btn{margin-top:18px;background:#111;color:#fff !important;text-decoration:none;display:flex;justify-content:center;align-items:center;gap:8px;min-height:52px;padding:12px 18px;border:2.5px solid #111;box-shadow:4px 4px 0 #FDE047;font:800 17px Poppins,Arial,sans-serif;transition:transform .12s,box-shadow .12s}' +
    '.dwp-btn:hover{transform:translate(2px,2px);box-shadow:2px 2px 0 #FDE047}' +
    '.dwp-btn .dwp-arr{display:inline-block;transition:transform .15s}.dwp-btn:hover .dwp-arr{transform:translateX(4px)}' +
    '.dwp-wa{margin-top:12px;background:#25D366;color:#111 !important;text-decoration:none;display:flex;justify-content:center;align-items:center;gap:10px;min-height:52px;padding:10px 16px;border:2.5px solid #111;box-shadow:4px 4px 0 #111;font:700 15px/1.25 Poppins,Arial,sans-serif;text-align:center;transition:transform .12s,box-shadow .12s}' +
    '.dwp-wa svg{flex:none}' +
    '.dwp-wa:hover{transform:translate(2px,2px);box-shadow:2px 2px 0 #111}' +
    '.dwp-btn:focus-visible,.dwp-x:focus-visible,.dwp-wa:focus-visible{outline:3px solid #FF4F9A;outline-offset:3px}' +
    '@media (max-width:420px){.dwp{padding:22px 20px 20px}.dwp-x{right:-8px;top:-10px}.dwp-h .dwp-pre{font-size:15.5px}.dwp-h .dwp-hl{font-size:44px}.dwp-sub{font-size:14px}.dwp-list{margin-top:16px}.dwp-row{grid-template-columns:52px 1fr;gap:10px;padding:10px 0}.dwp-row dd{font-size:14.5px}.dwp-row dd small{font-size:12.5px}.dwp-small{font-size:12.5px}.dwp-btn{font-size:16px}.dwp-wa{font-size:14px;gap:8px;padding:9px 12px}}' +
    // Parts rise in one after another once the card is open
    '.dwp-open .dwp-r{animation:dwp-rise .4s ' + EASE_OUT + ' .26s both}' +
    '.dwp-open .dwp-r:nth-child(2){animation-delay:.3s}.dwp-open .dwp-r:nth-child(3){animation-delay:.34s}.dwp-open .dwp-r:nth-child(4){animation-delay:.38s}.dwp-open .dwp-r:nth-child(5){animation-delay:.42s}.dwp-open .dwp-r:nth-child(6){animation-delay:.46s}.dwp-open .dwp-r:nth-child(7){animation-delay:.5s}.dwp-open .dwp-r:nth-child(8){animation-delay:.54s}' +
    // After a tap (no morph) the parts come in sooner
    '.dwp-fade .dwp-r{animation-delay:.08s !important}' +
    '.dwp-morph .dwp-r:nth-child(-n+3){animation:none}' +
    '.dwp-morph .dwp-r:nth-child(4){animation-delay:.42s}.dwp-morph .dwp-r:nth-child(5){animation-delay:.5s}.dwp-morph .dwp-r:nth-child(6){animation-delay:.58s}.dwp-morph .dwp-r:nth-child(7){animation-delay:.66s}.dwp-morph .dwp-r:nth-child(8){animation-delay:.72s}' +
    '.dwp-open.dwp-morph .dwp-hl{animation:none}' +
    // Day, date and time get a highlighter that swipes in one after another
    // with a small bounce once their rows are in (full colour without motion).
    '.dwp-mk{display:inline-block;line-height:1.2;padding:0 2px;margin:0 -1px;background:linear-gradient(var(--mc),var(--mc)) 0 82%/100% 52% no-repeat}' +
    '.dwp-mk1{--mc:#F9A8D4}.dwp-mk2{--mc:#FDE047}.dwp-mk3{--mc:#7DD3FC}' +
    '.dwp-open .dwp-mk{animation:dwp-mark .5s ' + EASE_OUT + ' .7s both,dwp-bump .42s ' + SPRING + ' .7s both}' +
    '.dwp-open .dwp-mk2{animation-delay:.86s,.86s}.dwp-open .dwp-mk3{animation-delay:1.02s,1.02s}' +
    '.dwp-open.dwp-morph .dwp-mk1{animation-delay:.92s,.92s}.dwp-open.dwp-morph .dwp-mk2{animation-delay:1.08s,1.08s}.dwp-open.dwp-morph .dwp-mk3{animation-delay:1.24s,1.24s}' +
    '.dwp-fade .dwp-mk1{animation-delay:.4s,.4s}.dwp-fade .dwp-mk2{animation-delay:.56s,.56s}.dwp-fade .dwp-mk3{animation-delay:.72s,.72s}' +
    '@keyframes dwp-mark{from{background-size:0% 52%}to{background-size:100% 52%}}' +
    '@keyframes dwp-bump{0%{transform:none}45%{transform:translateY(-3px) scale(1.06)}100%{transform:none}}' +
    '.dwp-open .dwp-hl{animation:dwp-swipe .55s ' + EASE_OUT + ' .6s both}' +
    '.dwp-fade .dwp-hl{animation-delay:.2s}' +
    '@keyframes dwp-rise{from{opacity:0;translate:0 12px}to{opacity:1;translate:0 0}}' +
    '@keyframes dwp-swipe{from{background-size:0% 40%}to{background-size:100% 40%}}' +
    '.dwp-backdrop.dwp-inpage{position:relative;inset:auto;z-index:auto;background:none;-webkit-backdrop-filter:none;backdrop-filter:none;padding:0;opacity:1}' +
    '.dwp-inpage .dwp-x{display:none}.dwp-inpage .dwp{max-height:none;overflow:visible}' +
    '.dwp.dwp-idle{visibility:visible;opacity:1;max-width:440px;margin:0 auto}.dwp-idle .dwp-h{margin-top:14px}.dwp-idle .dwp-wa{margin-top:22px}' +
    '@media (prefers-reduced-motion:reduce){.dwp-backdrop{transition:none}.dwp-backdrop *,.dwp-backdrop *::after{animation:none !important;transition:none !important}}';

  var FRONT_SVG = '<svg class="dwp-env-front" viewBox="0 0 340 218" preserveAspectRatio="none" aria-hidden="true"><path d="M1.5 1.5 L170 124 L338.5 1.5 L338.5 216.5 L1.5 216.5 Z" fill="#F9A8D4" stroke="#111" stroke-width="3" stroke-linejoin="round"/><path d="M1.5 216.5 L136 101 M338.5 216.5 L204 101" stroke="#111" stroke-width="3" fill="none"/></svg>';
  var FLAP_SVG = '<svg class="dwp-env-flap" viewBox="0 0 340 131" preserveAspectRatio="none" aria-hidden="true"><path d="M1.5 1.5 L338.5 1.5 L170 129.5 Z" fill="#FDE047" stroke="#111" stroke-width="3" stroke-linejoin="round"/></svg>';
  var CF_COLORS = ['#FDE047', '#C4B5FD', '#7DD3FC', '#F9A8D4', '#86EFAC', '#FDBA74'];
  function confetti() {
    var out = '';
    for (var i = 0; i < 14; i++) {
      var a = (-160 + i * (140 / 13)) * Math.PI / 180, dist = 120 + (i * 37 % 70);
      out += '<i class="dwp-cf" style="--c:' + CF_COLORS[i % CF_COLORS.length] + ';--x:' + Math.round(Math.cos(a) * dist) + 'px;--y:' + Math.round(Math.sin(a) * dist - 20) + 'px;--r:' + (i % 2 ? '' : '-') + (180 + i * 40) + 'deg;--d:' + (i % 4) * 0.03 + 's"></i>';
    }
    return out;
  }

  // Page mode (/dawat, dawat.html loads this with data-page): the envelope
  // plays inside the page and the card stays there (no backdrop, no close).
  var ME = document.currentScript, PAGE = !!(ME && ME.hasAttribute('data-page'));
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
    setTimeout(function () { if (node.parentNode) node.parentNode.removeChild(node); }, 260);
    if (lastFocus && lastFocus.focus) { try { lastFocus.focus({ preventScroll: true }); } catch (e) { /* fine */ } }
  }
  // Open the card. morph: grow it out of the invitation (start at the
  // letter's box, then go to its own); else a quick pop (after a tap).
  function reveal(morph) {
    if (!el || el.classList.contains('dwp-open')) return;
    clearTimers();
    var node = el, card = node.querySelector('.dwp'), letter = node.querySelector('.dwp-env-letter');
    if (morph && card.animate) {
      // The card starts exactly over the risen letter (same width, same
      // proportions, only its top part showing, which looks like the
      // letter), grows to full size, then unfolds downward. Uniform scale
      // so the text never stretches.
      var lr = letter.getBoundingClientRect(), cr = card.getBoundingClientRect();
      if (lr.width && cr.width) {
        var sc = lr.width / cr.width;
        var dx = (lr.left + lr.width / 2) - (cr.left + cr.width / 2), dy = lr.top - cr.top;
        var hide = Math.max(0, cr.height - lr.height / sc);
        var from = 'translate(' + dx + 'px,' + dy + 'px) scale(' + sc + ') rotate(-1.5deg)';
        node.classList.add('dwp-out', 'dwp-open', 'dwp-morph');
        card.style.transformOrigin = '50% 0';
        var anim = card.animate([
          { transform: from, clipPath: 'inset(0px 0px ' + hide + 'px 0px)', offset: 0, easing: 'cubic-bezier(.3,.7,.2,1)' },
          { transform: 'none', clipPath: 'inset(0px 0px ' + hide + 'px 0px)', offset: 0.42, easing: 'cubic-bezier(.25,.8,.25,1)' },
          { transform: 'none', clipPath: 'inset(-24px -24px -24px -24px)', offset: 1 }
        ], { duration: 900 });
        anim.onfinish = anim.oncancel = function () { card.style.transformOrigin = ''; };
      } else morph = false;
    }
    if (!morph) node.classList.add('dwp-out', 'dwp-open', 'dwp-fade');
    if (!PAGE) { try { card.focus({ preventScroll: true }); } catch (e) { /* fine */ } }
  }

  // Wax seal: a wavy red disc with a raised inner ring; the TAAI logo sits
  // on it in white (.dwp-env-logo).
  var SEAL_SVG = (function () {
    var pts = [], n = 120;
    for (var i = 0; i < n; i++) {
      var a = i / n * Math.PI * 2, r = 46 + 2.4 * Math.cos(a * 14) + 0.8 * Math.sin(a * 5);
      pts.push((50 + r * Math.cos(a)).toFixed(2) + ' ' + (50 + r * Math.sin(a)).toFixed(2));
    }
    return '<svg viewBox="0 0 100 100" aria-hidden="true"><defs><radialGradient id="dwp-wax" cx="38%" cy="32%" r="75%"><stop offset="0" stop-color="#F05252"/><stop offset=".55" stop-color="#C81E1E"/><stop offset="1" stop-color="#8B1010"/></radialGradient>' +
      '<radialGradient id="dwp-wax-in" cx="62%" cy="68%" r="70%"><stop offset="0" stop-color="#E02424"/><stop offset="1" stop-color="#A51414"/></radialGradient></defs>' +
      '<path d="M' + pts.join('L') + 'Z" fill="url(#dwp-wax)" stroke="#111" stroke-width="2.6" stroke-linejoin="round"/>' +
      '<circle cx="50" cy="50" r="33" fill="url(#dwp-wax-in)"/>' +
      '<circle cx="50" cy="50" r="33" fill="none" stroke="#6E0B0B" stroke-width="1.6" opacity=".7"/>' +
      '<circle cx="50" cy="50" r="35.2" fill="none" stroke="#FCA5A5" stroke-width="1.1" opacity=".55"/></svg>';
  })();

  function show() {
    if (!stageOpen() || el) return false;
    if (!document.getElementById('dwp-css')) {
      var st = document.createElement('style'); st.id = 'dwp-css'; st.textContent = CSS; document.head.appendChild(st);
    }
    lastFocus = document.activeElement;
    el = document.createElement('div');
    el.className = 'dwp-backdrop';
    el.innerHTML =
      '<div class="dwp-stage" role="dialog" aria-modal="true" aria-labelledby="dwp-title">' +
        '<div class="dwp-env" aria-hidden="true"><div class="dwp-env-in">' +
          '<div class="dwp-env-back"></div>' +
          '<div class="dwp-env-letter"><small>GATE DA 2027</small><em>You\u2019re invited to a</em><b>DAwat</b></div>' +
          confetti() + FRONT_SVG + FLAP_SVG +
          '<div class="dwp-env-seal" role="img" aria-label="TAAI">' + SEAL_SVG + '<i class="dwp-env-logo"></i></div>' +
        '</div></div>' +
        '<div class="dwp" tabindex="-1">' +
          '<div class="dwp-top dwp-r"><span class="dwp-label">GATE DA 2027</span>' +
            '<button type="button" class="dwp-x" aria-label="Close"><svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg></button></div>' +
          '<h2 class="dwp-h dwp-r" id="dwp-title"><span class="dwp-pre">You\u2019re invited to a</span><span class="dwp-hl">DAwat</span></h2>' +
          '<p class="dwp-sub dwp-r"><b>' + NAME + '</b>: a free All India Mock Test made exclusively for GATE DA</p>' +
          (SERIES.length > 1 ? checklistHtml('dwp-check dwp-r') : '') +
          '<dl class="dwp-list dwp-r">' +
            '<div class="dwp-row"><dt>When</dt><dd>' + (isToday() ? 'Today, ' : '') + '<span class="dwp-mk dwp-mk1">' + STAGE.weekday + '</span>, <span class="dwp-mk dwp-mk2">' + dayMonth(STAGE.date) + '</span></dd></div>' +
            '<div class="dwp-row"><dt>Time</dt><dd><span class="dwp-mk dwp-mk3">9 AM to 6 PM IST</span><small>Start by 3 PM to get the full 3 hours.</small></dd></div>' +
            '<div class="dwp-row"><dt>Paper</dt><dd>65 questions · 100 marks · 3 hours</dd></div>' +
          '</dl>' +
          '<p class="dwp-small dwp-r">You can join now, but the test can only be taken on the day, 9 AM to 6 PM IST.</p>' +
          '<a class="dwp-btn dwp-r" href="' + STAGE.url + '" target="_blank" rel="noopener">Join ' + NAME + ' <span class="dwp-arr" aria-hidden="true">→</span></a>' +
          (COMMUNITY_URL ? '<a class="dwp-wa dwp-r" href="' + COMMUNITY_URL + '" target="_blank" rel="noopener"><svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.8a9.2 9.2 0 0 0-7.9 13.9L2.8 21.2l4.6-1.2A9.2 9.2 0 1 0 12 2.8z" fill="#fff" stroke="#111" stroke-width="1.8" stroke-linejoin="round"/><path d="M8.6 7.6c.3-.3.8-.3 1 .1l.9 1.7c.1.3.1.6-.1.8l-.5.6c.5 1.1 1.4 2 2.5 2.6l.6-.5c.2-.2.5-.2.8-.1l1.7.9c.4.2.4.7.1 1-.7.8-1.7 1.1-2.7.7-2.2-.9-3.9-2.6-4.8-4.8-.4-1 0-2 .5-2.6z" fill="#111"/></svg><span>Join the WhatsApp community</span></a>' : '') +
        '</div>' +
      '</div>';
    el.querySelector('.dwp-env').addEventListener('click', function () { reveal(false); });
    if (PAGE) {
      el.classList.add('dwp-inpage');
      var st = el.querySelector('.dwp-stage'); st.removeAttribute('role'); st.removeAttribute('aria-modal');
      (document.getElementById('dawat-host') || document.body).appendChild(el);
    } else {
      document.body.appendChild(el);
      prevOverflow = document.documentElement.style.overflow;
      document.documentElement.style.overflow = 'hidden';
      el.addEventListener('mousedown', function (e) { if (e.target === el || e.target.classList.contains('dwp-stage')) close(); });
      el.querySelector('.dwp-x').addEventListener('click', close);
      el.querySelector('.dwp-btn').addEventListener('click', function () { setTimeout(close, 0); });
      document.addEventListener('keydown', onKey);
    }
    var node = el;
    var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    requestAnimationFrame(function () { requestAnimationFrame(function () {
      node.classList.add('dwp-in');
      if (reduce) { reveal(false); return; }
      node.classList.add('dwp-play');
      timers.push(setTimeout(function () { reveal(true); }, 2350));
    }); });
    node.querySelector('.dwp-stage').setAttribute('tabindex', '-1');
    if (!PAGE) { try { node.querySelector('.dwp-stage').focus({ preventScroll: true }); } catch (e) { /* fine */ } }
    return true;
  }

  // The top strip (/mini-flt-ticker.js) shows the DAwat while this is true
  // and opens this popup on a tap, so the one switch above controls both.
  function active() { return (DAWAT_ON || PREVIEW) && stageOpen(); }
  window.TAAIDawat = { name: NAME, page: '/DAwat' + (PREVIEW ? '?dawat-preview' : ''), show: show, close: close, active: active, stage: STAGE, series: SERIES, isToday: isToday, when: when, isSeen: isSeen, markSeen: markSeen, community: COMMUNITY_URL };

  if (PAGE) {
    // Switched off: the page isn't out yet, so send visitors home.
    if (!DAWAT_ON && !PREVIEW) { location.replace('/'); return; }
    var startPage = function () {
      if (active()) { show(); return; }
      // Between DAwats (this one is over): say so, with the community link.
      var host = document.getElementById('dawat-host');
      if (!document.getElementById('dwp-css')) { var c = document.createElement('style'); c.id = 'dwp-css'; c.textContent = CSS; document.head.appendChild(c); }
      if (host) host.innerHTML = '<div class="dwp dwp-idle"><span class="dwp-label">GATE DA 2027</span>' +
        '<h1 class="dwp-h"><span class="dwp-pre">The next</span><span class="dwp-hl">DAwat</span></h1>' +
        '<p class="dwp-sub">will be announced soon. Join the WhatsApp community to hear first.</p>' +
        (COMMUNITY_URL ? '<a class="dwp-wa" href="' + COMMUNITY_URL + '" target="_blank" rel="noopener"><span>Join the WhatsApp community</span></a>' : '') + '</div>';
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startPage); else startPage();
    return;
  }
  if ((ME && ME.hasAttribute('data-no-auto')) || !active() || !mayAuto()) return;
  var tries = 0;
  function attempt() {
    var busy = document.hidden || document.querySelector('.mobile-menu.open, [aria-modal="true"]');
    if (busy && tries++ < 120) { setTimeout(attempt, 1000); return; }
    if (!busy && mayAuto() && show() && HOME) bumpHome();
  }
  setTimeout(attempt, 1800);
})();
