/* Keeps "seen / done / closed" flags for a year, also on Safari (2026-12-03).
   Safari deletes everything a page saves itself (browser storage and
   page-written cookies) after 7 days without a visit, so people were shown
   the same popups again and asked to sign in again. Cookies set by our own
   server are kept for as long as we ask, so:
   - when a page saves one of the flags below in localStorage, this also asks
     /api/remember to set a one-year cookie with the same value;
   - when a page reads one and browser storage was wiped, the value comes back
     from that cookie (and is put back into localStorage).
   Loaded first, before any other script, on every page. Only fixed once-only
   flags are listed (no daily or weekly ones), so cookies don't pile up. */
(function () {
  'use strict';
  if (window.TAAIRemember) return;
  // Keep in sync with REMEMBER_KEYS in netlify/functions/remember.js.
  var KEYS = /^(taai_club_winner_seen_[A-Za-z0-9_.-]{1,40}:(site|list|focus)|taai_mini_flt_popup_seen:(home|list|focus)(:[a-z0-9]{1,16})?|taai_res_seen|taai_res_survey_v1|taai_2am_club_dismissed_v1|taai_confetti_shown_first-streak|taai_zen_seen_v1|taai_app_first_open_v1|taai_app_setup_done_v1)$/;
  var VAL = /^[A-Za-z0-9_.:-]{1,64}$/;
  var PFX = 'tr_';
  function cname(k) { return PFX + k.replace(/:/g, '.'); }
  function readC(k) {
    var m = document.cookie.match(new RegExp('(?:^|;\\s*)' + cname(k).replace(/[.]/g, '\\.') + '=([^;]*)'));
    return m ? decodeURIComponent(m[1]) : null;
  }
  function send(k, v) {
    try {
      fetch('/api/remember', { method: 'POST', body: JSON.stringify({ k: k, v: v }), keepalive: true, credentials: 'same-origin' }).catch(function () {});
    } catch (e) { /* fine */ }
  }
  var S = window.Storage && Storage.prototype;
  if (!S) return;
  var get = S.getItem, set = S.setItem, rem = S.removeItem;
  function isLocal(st) { try { return st === window.localStorage; } catch (e) { return false; } }
  S.getItem = function (k) {
    var v = get.apply(this, arguments);
    if (v == null && isLocal(this) && KEYS.test(String(k))) {
      var c = readC(String(k));
      if (c != null) { try { set.call(this, k, c); } catch (e) { /* fine */ } return c; }
    }
    return v;
  };
  S.setItem = function (k, v) {
    set.apply(this, arguments);
    k = String(k); v = String(v);
    if (isLocal(this) && KEYS.test(k) && VAL.test(v) && readC(k) !== v) {
      document.cookie = cname(k) + '=' + encodeURIComponent(v) + '; Max-Age=31536000; Path=/; SameSite=Lax' + (location.protocol === 'https:' ? '; Secure' : '');
      send(k, v);
    }
  };
  S.removeItem = function (k) {
    rem.apply(this, arguments);
    if (isLocal(this) && KEYS.test(String(k))) document.cookie = cname(String(k)) + '=; Max-Age=0; Path=/';
  };
  window.TAAIRemember = { keys: KEYS };
})();
