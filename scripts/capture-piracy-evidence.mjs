// Screenshots the Telegram posts the piracy scanner saved as evidence
// (piracy_captures, 2026-12-12) into the evidence folder in Google Drive, so
// they show in /team > Piracy > Evidence next to the hand-made screenshots and
// go into case packs. Run after the scanner:
//
//   node --env-file=.env scripts/capture-piracy-evidence.mjs [--limit=60] [--dry] [--purging]
//
// Posts of channels that delete their own posts on a timer come first
// (--purging: only those; the scheduled GitHub scan runs it right after).
//
// For each saved post not captured yet:
// - a PNG of the post as Telegram's own public page shows it, with a banner
//   on top giving the post link and the capture time (IST),
// - a JSON file with the record the scanner saved (text, file name, exact
//   size, date, views, who posted, forwarded from) and its SHA-256,
// both under "Auto captures/" in Drive, added to manifest.json like
// upload-piracy-evidence.mjs does (SHA-256 checked against Drive's own).
// Private posts (t.me/c/...) can't be shown on Telegram's public page: only
// their JSON record is stored. A post already deleted gets the record only.
//
// Then (2026-12-13) the links waiting in piracy_capture_queue: "Capture now"
// in /team > Piracy > Evidence, and links a "Still up?" check found still up.
// Each public post or channel page that is still up is screenshotted under
// "Requested captures/" with a banner (link, time, and for a still-up link how
// many days after the notice), filed under its report.
//
// Telegram Web (2026-12-16): private posts (t.me/c/...) and posts in channels
// that switched off saving can still be seen in a logged-in browser, and the
// browser can always draw them. Log the scanner's Telegram account in once:
//
//   node --env-file=.env scripts/capture-piracy-evidence.mjs --tg-login
//
// (a Brave or Chrome window opens on web.telegram.org: on the scanner phone,
// Settings > Devices > Link Desktop Device, scan the QR, close the window when
// the chats show). The login lives in ~/.taai-tgweb-profile (TGWEB_PROFILE),
// outside the repo. After that each run screenshots private posts through
// Telegram Web, clipped to the chat column so the account's other chats never
// show. Public posts that Telegram's public page refuses (channels that
// restrict their content) are tried in Telegram Web too. --redo-private also
// goes back over posts that only got their JSON record before (private or
// refused). --dry writes the PNGs to a local folder instead.
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { chromium } from 'playwright';
import { getSupabase } from '../netlify/functions/lib/supabase.js';
import { driveConfigured } from './lib/gdrive.mjs';
import { putEvidenceInDrive, saveFingerprintsToDrive } from './lib/evidence-drive.mjs';
import { checkTgLink, tgLinkType } from '../netlify/functions/lib/piracy.js';
import { loadBrand } from '../netlify/functions/lib/piracy-brand.js';

const BUCKET = 'piracy-evidence';
const FOLDER = 'Auto captures';
const DRY = process.argv.includes('--dry');
const LIMIT = Number((process.argv.find(a => a.startsWith('--limit=')) || '').split('=')[1]) || 60;
const TG_LOGIN = process.argv.includes('--tg-login');
const REDO_PRIVATE = process.argv.includes('--redo-private');
const PURGING = process.argv.includes('--purging');   // only posts of channels that delete their posts (2026-12-17)
const TGWEB_PROFILE = process.env.TGWEB_PROFILE || path.join(os.homedir(), '.taai-tgweb-profile');
const BRAVE = '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser';
const DRY_DIR = path.join(os.tmpdir(), 'taai-capture-preview');
const CHROME = process.env.CHROMIUM_PATH || '/Users/diptadee/Library/Caches/ms-playwright/chromium-1234/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing';

if (TG_LOGIN) {
  const ctx = await chromium.launchPersistentContext(TGWEB_PROFILE, { headless: false, executablePath: fs.existsSync(BRAVE) ? BRAVE : undefined, viewport: null });
  const pg = ctx.pages()[0] || await ctx.newPage();
  await pg.goto('https://web.telegram.org/k/');
  console.log('Log in with the scanner\'s Telegram account: follow the steps on the page (on its phone: Settings > Devices, then scan the QR code).');
  console.log('Close the browser window once the chat list shows. The login is kept in ' + TGWEB_PROFILE);
  await new Promise(r => ctx.on('close', r));
  process.exit(0);
}
if (!DRY && !driveConfigured()) {
  console.error('Google Drive is not set up (GDRIVE_* in .env); nothing captured. See scripts/gdrive-login.mjs.');
  process.exit(1);
}
const s = getSupabase();
// Whose scanner this is, for the banners and records (brand profile, 2026-12-17).
const BN = await loadBrand(s).then(r => (r.brand && r.brand.name) || 'TAAI').catch(() => 'TAAI');
let todo = [], queue = [];
{
  // Channels that delete their own posts go first, newest post first (2026-12-17):
  // their posts disappear within a day, so they can't wait behind a backlog.
  // --purging (the scheduled GitHub run) takes only those.
  const pw = await s.from('piracy_watch').select('link').gt('auto_delete_s', 0).lte('auto_delete_s', 7 * 86400).limit(500);
  const purgeLinks = pw.error ? [] : (pw.data || []).map(r => r.link).filter(Boolean);
  if (purgeLinks.length) {
    const { data: pc } = await s.from('piracy_captures').select('*').is('screenshot_path', null).in('channel_link', purgeLinks)
      .order('posted_at', { ascending: false }).limit(LIMIT);
    todo = pc || [];
  }
  if (!PURGING) {
    const { data, error } = await s.from('piracy_captures').select('*').is('screenshot_path', null)
      .order('captured_at', { ascending: true }).limit(LIMIT);
    if (error) console.warn('piracy_captures:', error.message, '(run its SQL in supabase/schema.sql)');
    else { const have = new Set(todo.map(c => c.post_link)); todo = todo.concat((data || []).filter(c => !have.has(c.post_link))).slice(0, Math.max(LIMIT, todo.length)); }
  }
  if (REDO_PRIVATE && fs.existsSync(TGWEB_PROFILE)) {
    const { data: pv } = await s.from('piracy_captures').select('*').in('screenshot_path', ['private', 'gone']).order('captured_at', { ascending: true }).limit(LIMIT);
    todo = todo.concat((pv || []).map(c => Object.assign(c, { _redo: true })));
  }
  const q = PURGING ? { data: [] } : await s.from('piracy_capture_queue').select('*').is('done_at', null).order('requested_at', { ascending: true }).limit(LIMIT);
  if (q.error) console.warn('piracy_capture_queue:', q.error.message, '(run its SQL in supabase/schema.sql)');
  else queue = q.data;
}
if (!todo.length && !queue.length) { console.log('nothing new to capture'); process.exit(0); }

let manifest = { files: [] };
{
  const { data } = await s.storage.from(BUCKET).download('manifest.json');
  if (data) manifest = JSON.parse(await data.text());
}
const have = new Set(manifest.files.map(f => f.path));
// A page that doesn't settle is loaded once more after a short wait
// (2026-12-13): Telegram's pages sometimes hang on a slow asset.
async function gotoRetry(page, url) {
  try {
    await page.goto(url, { waitUntil: 'networkidle', timeout: 30000 });
  } catch (e) {
    await new Promise(r => setTimeout(r, 3000));
    await page.goto(url, { waitUntil: 'networkidle', timeout: 30000 });
  }
}

async function saveManifest() {
  manifest.updated_at = new Date().toISOString();
  manifest.files.sort((a, b) => a.path.localeCompare(b.path));
  const { error: e } = await s.storage.from(BUCKET).upload('manifest.json', JSON.stringify(manifest, null, 1), { contentType: 'application/json', upsert: true });
  if (e) throw e;
}

const ist = (d) => new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'medium' }).format(d) + ' IST';
const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
const mb = (n) => (n ? (n / 1048576).toFixed(1) + ' MB' : '');

async function store(path, buf, type, c, what, extra) {
  if (have.has(path)) return false;
  const entry = Object.assign({
    path, sha256: crypto.createHash('sha256').update(buf).digest('hex'), bytes: buf.length, type,
    captured_on: day, network: FOLDER, target: c.channel_title || c.channel_link, links: [c.post_link, c.channel_link].join(' '),
    what, uploaded_at: new Date().toISOString(),
  }, extra || {});
  if (DRY) {
    if (type === 'image/png') { fs.mkdirSync(DRY_DIR, { recursive: true }); const f = `${DRY_DIR}/${path.replace(/[\/]/g, '_')}`; fs.writeFileSync(f, buf); console.log('would store', path, entry.sha256.slice(0, 12), '(preview: ' + f + ')'); }
    else console.log('would store', path, entry.sha256.slice(0, 12));
    return true;
  }
  if (await putEvidenceInDrive(entry, buf) === 'conflict') return false;
  manifest.files.push(entry); have.add(path);
  await saveManifest();
  return true;
}

const browser = fs.existsSync(CHROME) ? await chromium.launch({ executablePath: CHROME }) : await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 560, height: 900 }, deviceScaleFactor: 2 })).newPage();
let shots = 0, records = 0;

// ── Telegram Web, logged in as the scanner account (opened on first need).
let tgw = null; // { ctx, page } | false when unavailable
async function tgWeb() {
  if (tgw !== null) return tgw;
  tgw = false;
  if (!fs.existsSync(TGWEB_PROFILE)) return tgw;
  try {
    const ctx = await chromium.launchPersistentContext(TGWEB_PROFILE, { headless: true, executablePath: fs.existsSync(BRAVE) ? BRAVE : (fs.existsSync(CHROME) ? CHROME : undefined), viewport: { width: 1280, height: 1000 }, deviceScaleFactor: 2 });
    const pg = ctx.pages()[0] || await ctx.newPage();
    await pg.goto('https://web.telegram.org/k/', { waitUntil: 'domcontentloaded', timeout: 30000 });
    // Logged in = a visible chat list; logged out = the QR login page.
    const state = await pg.waitForFunction(() => {
      const vis = e => e && e.offsetParent !== null;
      if ([...document.querySelectorAll('.chatlist, .chatlist-container, #column-left .chatlist-chat')].some(vis)) return 'in';
      if (document.querySelector('canvas[class*="qrCanvas"], canvas.qr-canvas') || /Log in by QR Code|Log in to Telegram/i.test(document.body.innerText || '')) return 'out';
      return false;
    }, null, { timeout: 30000, polling: 500 }).then(h => h.jsonValue()).catch(() => 'unknown');
    if (state !== 'in') {
      console.warn('Telegram Web is not logged in: private posts keep their record only. Run with --tg-login once.');
      await ctx.close(); return tgw;
    }
    tgw = { ctx, page: pg };
  } catch (e) { console.warn('Telegram Web did not open:', e.message.split('\n')[0]); }
  return tgw;
}
// Opens a post (public or private) in Telegram Web and screenshots the chat
// column with a banner. null when the account can't see it.
async function tgWebShot(link, lines) {
  const w = await tgWeb(); if (!w) return null;
  const m = link.match(/^https:\/\/t\.me\/(?:c\/(\d+)|([A-Za-z0-9_]{4,32}))\/(\d+)/);
  if (!m) return null;
  const addr = m[1] ? `tg://privatepost?channel=${m[1]}&post=${m[3]}` : `tg://resolve?domain=${m[2]}&post=${m[3]}`;
  const pg = w.page;
  await pg.goto('https://web.telegram.org/k/#?tgaddr=' + encodeURIComponent(addr), { waitUntil: 'domcontentloaded', timeout: 30000 });
  const ok = await pg.waitForSelector('.bubbles .bubble, [class*="message-list"] [data-message-id], #column-center', { timeout: 20000 }).then(() => true).catch(() => false);
  if (!ok) return null;
  // Not a member of that private channel, or no such post: nothing to show.
  if (await pg.evaluate(() => /channel is private|you are not a member|not available|join channel/i.test((document.querySelector('#column-center, main') || document.body).innerText || '') && !document.querySelector('.bubbles .bubble'))) return null;
  await pg.waitForTimeout(3500); // media and the jump to the post
  const seen = await pg.evaluate(({ post, lines }) => {
    const col = document.querySelector('#column-center') || document.querySelector('main') || document.body;
    const target = [...col.querySelectorAll('.bubble[data-mid], [data-message-id]')].find(b => { const v = String(b.dataset.mid || b.dataset.messageId || ''); return v === post || v.endsWith(post); });
    if (target) target.scrollIntoView({ block: 'center' });
    const b = document.createElement('div');
    b.style.cssText = 'position:absolute;left:8px;right:8px;top:64px;z-index:99999;font:12px/1.4 -apple-system,Segoe UI,Arial,sans-serif;background:#111;color:#fff;padding:8px 10px;border-radius:6px;white-space:pre-wrap;word-break:break-all;opacity:.92';
    b.textContent = lines.join('\n');
    col.style.position = 'relative'; col.appendChild(b);
    return !!target;
  }, { post: m[3], lines });
  await pg.waitForTimeout(600);
  // Only the chat: everything to the right of the account's chat list.
  const vp = pg.viewportSize();
  const left = await pg.evaluate(() => { const l = document.querySelector('#column-left'); const r = l && l.getBoundingClientRect(); return r && r.width && l.offsetParent !== null ? Math.round(r.right) : 0; });
  const buf = await pg.screenshot({ clip: { x: left, y: 0, width: vp.width - left, height: vp.height } });
  return { buf, exact: seen };
}
try {
  for (const c of todo) {
    const m = c.post_link.match(/^https:\/\/t\.me\/(c\/\d+|[A-Za-z0-9_]{5,32})\/(\d+)$/);
    if (!m) continue;
    const base = `${FOLDER}/${day}_${m[1].replace('/', '-')}_${m[2]}`;
    const recText = JSON.stringify({ note: 'Saved by the ' + BN + ' piracy scanner when the post was first seen. record_sha256 is the SHA-256 of this record without that field (keys sorted).', ...c }, null, 2);
    const desc = 'Telegram post ' + (c.file_name ? 'with ' + c.file_name + ' (' + mb(c.file_size) + ')' : '') + (c.posted_at ? ', posted ' + ist(new Date(c.posted_at)) : '');
    let status = 'private';
    if (m[1].startsWith('c/')) {
      try {
        const shot = await tgWebShot(c.post_link, ['Captured ' + ist(new Date()) + ' by the ' + BN + ' piracy scanner in Telegram Web from ' + c.post_link, (c.channel_title ? 'Channel: ' + c.channel_title + '. ' : '') + (c.file_name ? 'File: ' + c.file_name + '. ' : '') + (c.posted_at ? 'Posted ' + ist(new Date(c.posted_at)) + '.' : '')]);
        if (shot && await store(base + '.png', shot.buf, 'image/png', c, 'Auto capture (Telegram Web' + (shot.exact ? '' : ', chat view around the post') + '): ' + desc)) shots++;
        if (shot) status = base + '.png';
      } catch (e) { console.warn('Telegram Web capture failed', c.post_link, e.message.split('\n')[0]); }
    } else {
      status = 'gone';
      try {
        await gotoRetry(page, `https://t.me/${m[1]}/${m[2]}?embed=1&mode=tme`);
        const ok = await page.locator('.tgme_widget_message').count() && !(await page.locator('.tgme_widget_message_error').count());
        if (ok) {
          await page.evaluate(({ link, when, rec, BN }) => {
            const b = document.createElement('div');
            b.style.cssText = 'font:12px/1.4 -apple-system,Segoe UI,Arial,sans-serif;background:#111;color:#fff;padding:8px 10px;margin:0 0 8px;border-radius:6px;word-break:break-all';
            b.textContent = 'Captured ' + when + ' by the ' + BN + ' piracy scanner from ' + link;
            document.body.insertBefore(b, document.body.firstChild);
            // Telegram's public page often hides files ("Please open Telegram"):
            // add what the scanner read through Telegram, labelled as such.
            const r = document.createElement('div');
            r.style.cssText = 'font:12px/1.5 -apple-system,Segoe UI,Arial,sans-serif;background:#f4f4f5;color:#111;border:1px solid #d4d4d8;padding:10px 12px;margin:10px 0 0;border-radius:8px;word-break:break-word;white-space:pre-wrap';
            r.textContent = 'Record saved by the ' + BN + ' piracy scanner (read through a Telegram account):\n' + rec.map(([k, v]) => k + ': ' + v).join('\n');
            document.body.appendChild(r);
          }, { BN, link: c.post_link, when: ist(new Date()), rec: [
            ['Channel', (c.channel_title || '') + ' (' + c.channel_link + ')'],
            ['Posted', c.posted_at ? ist(new Date(c.posted_at)) : ''],
            ['File', c.file_name ? c.file_name + ' (' + (c.file_size || 0).toLocaleString('en-IN') + ' bytes' + (c.duration_s ? ', ' + Math.round(c.duration_s / 60) + ' min' : '') + ')' : ''],
            ['Views', c.views ?? ''], ['Posted by', c.sender_username ? '@' + c.sender_username + ' (Telegram ID ' + c.sender_id + ')' : (c.sender_id ? 'Telegram ID ' + c.sender_id : '')],
            ['Forwarded from', c.fwd_from || ''], ['Text', (c.text || '').slice(0, 600)], ['Record SHA-256', c.record_sha256 || ''],
          ].filter(([, v]) => v !== '' && v != null) });
          await page.waitForTimeout(400);
          const buf = await page.locator('body').screenshot();
          if (await store(base + '.png', buf, 'image/png', c, 'Auto capture: ' + desc)) shots++;
          status = base + '.png';
        } else {
          // Telegram's public page refuses posts of channels that restrict
          // their content; a logged-in Telegram Web still shows them.
          const shot = await tgWebShot(c.post_link, ['Captured ' + ist(new Date()) + ' by the ' + BN + ' piracy scanner in Telegram Web from ' + c.post_link, (c.channel_title ? 'Channel: ' + c.channel_title + '. ' : '') + (c.file_name ? 'File: ' + c.file_name + '. ' : '') + (c.posted_at ? 'Posted ' + ist(new Date(c.posted_at)) + '.' : '')]).catch(() => null);
          if (shot) {
            if (await store(base + '.png', shot.buf, 'image/png', c, 'Auto capture (Telegram Web' + (shot.exact ? '' : ', chat view around the post') + '): ' + desc)) shots++;
            status = base + '.png';
          }
        }
      } catch (e) { console.warn('screenshot failed', c.post_link, e.message.split('\n')[0]); status = null; }
    }
    if (status === null) continue; // try again next time
    if (c._redo && !/\.png$/.test(status)) continue;
    if (await store(base + '.json', Buffer.from(recText), 'application/json', c, 'Saved record: ' + desc + '. Record SHA-256 ' + c.record_sha256)) records++;
    if (!DRY) await s.from('piracy_captures').update({ screenshot_path: status }).eq('post_link', c.post_link);
  }
  // ── Requested captures (the queue).
  for (const q of queue) {
    const type = tgLinkType(q.link);
    let result = 'failed', path = null;
    if (type === 'private') {
      result = 'private';
      try {
        const shot = await tgWebShot(q.link, ['Captured ' + ist(new Date()) + ' by ' + BN + ' in Telegram Web from ' + q.link].concat(q.reason === 'still_up' ? ['Still up after the takedown notice' + (q.report_date ? ' of ' + q.report_date : '') + '.'] : []));
        if (shot) {
          const slug = q.link.replace(/^https:\/\/t\.me\//, '').replace(/[^\w+-]+/g, '-').slice(0, 80);
          path = `Requested captures/${day}_${slug}${q.reason === 'still_up' ? '_still-up' : ''}.png`;
          const stored = await store(path, shot.buf, 'image/png', { channel_title: '', channel_link: q.link, post_link: q.link }, (q.reason === 'still_up' ? 'Still up: ' : 'Capture: ') + 'private Telegram post (Telegram Web' + (shot.exact ? '' : ', chat view around the post') + ')', {
            network: 'Requested captures', links: q.link, target: q.link.replace(/^https:\/\/t\.me\//, ''), report: q.report_n ? { n: q.report_n, iso: q.report_date || null } : undefined,
          });
          if (stored || have.has(path)) { result = 'captured'; shots++; }
        }
      } catch (e) { console.warn('Telegram Web capture failed', q.link, e.message.split('\n')[0]); }
    } else {
      const chk = await checkTgLink(q.link, null, 15000);
      if (chk.status === 'removed') result = 'gone';
      else if (chk.status === 'up' || chk.status === 'moved') {
        try {
          // A post the channel deleted itself: the channel page is the proof (2026-12-17).
          const url = chk.postGone ? q.link.replace(/\/\d+\/?$/, '') : type === 'message' ? q.link + '?embed=1&mode=tme' : q.link;
          await gotoRetry(page, url);
          const days = q.report_date ? Math.floor((Date.parse(day) - Date.parse(q.report_date)) / 86400000) : null;
          const lines = ['Captured ' + ist(new Date()) + ' by ' + BN + ' from ' + q.link];
          if (q.reason === 'still_up') lines.push('Still up' + (days != null && days >= 0 ? ' ' + days + ' day' + (days === 1 ? '' : 's') + ' after the takedown notice of ' + q.report_date : '') + '. Telegram page check: ' + chk.note);
          await page.evaluate((lines) => {
            const b = document.createElement('div');
            b.style.cssText = 'font:12px/1.4 -apple-system,Segoe UI,Arial,sans-serif;background:#111;color:#fff;padding:8px 10px;margin:0 0 8px;border-radius:6px;word-break:break-all;position:relative;z-index:99999';
            b.textContent = lines.join('\n'); b.style.whiteSpace = 'pre-wrap';
            document.body.insertBefore(b, document.body.firstChild);
          }, lines);
          await page.waitForTimeout(400);
          const buf = type === 'message' ? await page.locator('body').screenshot() : await page.screenshot({ fullPage: true });
          const slug = q.link.replace(/^https:\/\/t\.me\//, '').replace(/[^\w+-]+/g, '-').slice(0, 80);
          path = `Requested captures/${day}_${slug}${q.reason === 'still_up' ? '_still-up' : ''}.png`;
          const what = (q.reason === 'still_up' ? 'Still up' + (days != null && days >= 0 ? ' ' + days + ' days after the notice' : '') + ': ' : 'Capture: ') +
            (type === 'message' ? 'Telegram post' : type === 'invite' ? 'Telegram invite page' : 'Telegram channel/account page') + ' (' + chk.note + ')';
          const stored = await store(path, buf, 'image/png', { channel_title: chk.title || '', channel_link: q.link, post_link: q.link }, what, {
            network: 'Requested captures', links: q.link, target: chk.title || q.link.replace(/^https:\/\/t\.me\//, ''),
            report: q.report_n ? { n: q.report_n, iso: q.report_date || null } : undefined,
          });
          if (stored || have.has(path)) { result = 'captured'; shots++; }
        } catch (e) { console.warn('screenshot failed', q.link, e.message.split('\n')[0]); }
      } else console.warn('could not check', q.link, chk.note);
    }
    if (result === 'failed' && !path) continue; // try again next time
    if (!DRY) await s.from('piracy_capture_queue').update({ done_at: new Date().toISOString(), result, evidence_path: path }).eq('id', q.id);
    console.log(q.link, '->', result);
  }
} finally {
  await browser.close();
  if (tgw) await tgw.ctx.close();
}
if (!DRY && (shots || records)) await saveFingerprintsToDrive(manifest.files);
console.log(`done: ${shots} screenshots, ${records} records stored (${todo.length} saved posts, ${queue.length} requested links)`);
