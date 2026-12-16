// /team > Piracy > Evidence (2026-11-24). Admin only.
// GET /api/team-piracy-evidence -> { files: [...manifest entries, url], updated_at,
//                                    reports: [...takedown log rows, files: [paths], all: [links]], unfiled,
//                                    checks, checksReady, queue, queueReady, captures, capturesReady }
// POST (2026-12-13) { action: 'check', links: [...] }       "Still up?" on Telegram's public pages,
//                                                          saved to piracy_link_checks; posts and
//                                                          channels still up are queued for a dated screenshot
//      { action: 'queue', links, report_n, report_date, reason }  "Capture now"
//      { action: 'unqueue', id }
//      { action: 'verify', paths: [...] }                   compares each file in Drive with its
//                                                          recorded SHA-256 (Drive's own checksum)
//
// Evidence screenshots for possible legal action live in Google Drive, indexed
// by manifest.json in the PRIVATE storage bucket "piracy-evidence" (SHA-256,
// size, capture date, network, target, links, description per file). Nothing
// is public; /team gets signed links that stop working after an hour.
import { getSupabase, json, fetchAllRows } from './lib/supabase.js';
import { piracyAudit, actorOf } from './lib/piracy-audit.js';
import { requireSection } from './lib/team-access.js';
import { fileReports, evidenceFileUrl, EVIDENCE_PREVIEW_MAX, EVIDENCE_BUCKET, readManifest } from './lib/piracy-evidence.js';
import { checkTgLink, tgKey, tgLinkType } from './lib/piracy.js';
import { driveConfigured, fileInfo } from './lib/gdrive.js';

const LINK_SECONDS = 60 * 60;
const CHECKS = 'piracy_link_checks';
const QUEUE = 'piracy_capture_queue';
const CHECK_MAX = 16;   // links per "check" call (Netlify gives a call ~10 s)
const VERIFY_MAX = 40;  // files per "verify" call
const STILL_UP_EVERY_DAYS = 7; // a link still up gets a fresh screenshot at most this often

async function pool(items, n, fn) {
  const out = new Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k]); }
  }));
  return out;
}

const cleanLinks = (arr, max) => [...new Set((Array.isArray(arr) ? arr : []).map(l => tgKey(String(l || '').slice(0, 300))).filter(l => /^https:\/\/t\.me\/./.test(l)))].slice(0, max);

export async function handler(event, context) {
  const auth = await requireSection(context, 'piracy');
  if (!auth.authorized) return auth.response;
  const s = getSupabase();
  const who = actorOf(auth);
  if (event.httpMethod === 'POST') {
    let body;
    try { body = JSON.parse(event.body || '{}'); } catch (e) { return json(400, { error: 'Bad request' }); }
    try {
      if (body.action === 'check') return json(200, await checkLinks(s, who, body));
      if (body.action === 'queue') return json(200, await queueLinks(s, who, body));
      if (body.action === 'unqueue') return json(200, await unqueue(s, who, body));
      if (body.action === 'verify') return json(200, await verifyFiles(s, who, body));
    } catch (e) {
      const missing = /relation .* does not exist|Could not find the table/i.test(e.message || '');
      return json(missing ? 409 : 500, { error: missing ? 'Run the new piracy SQL (piracy_link_checks, piracy_capture_queue) in Supabase first.' : e.message });
    }
    return json(400, { error: 'Unknown action' });
  }
  if (event.httpMethod !== 'GET') return json(405, { error: 'GET or POST only' });

  let manifest;
  try { manifest = await readManifest(s); } catch (e) { return json(500, { error: 'manifest unreadable' }); }
  if (!manifest) return json(200, { files: [], ready: false, error: 'no manifest yet' });
  const files = manifest.files || [];
  // The takedown log (reports.csv), each row with the screenshots that back it up.
  let reports = [], unfiled = [], reportsReady = false;
  try {
    const { data: csv } = await s.storage.from(EVIDENCE_BUCKET).download('reports.csv');
    if (csv) { ({ reports, unfiled } = fileReports(await csv.text(), files)); reportsReady = true; }
  } catch (e) { /* no reports.csv yet */ }

  // Best effort, each on its own: tables that don't exist yet just switch the feature off.
  const [checks, queue, captures] = await Promise.all([
    (async () => {
      const since = new Date(Date.now() - 180 * 86400000).toISOString();
      const rows = await fetchAllRows(() => s.from(CHECKS).select('link, status, note, checked_at').gte('checked_at', since).order('checked_at', { ascending: false }));
      const by = {};
      for (const r of rows) {
        const k = tgKey(r.link);
        const c = by[k] || (by[k] = { status: r.status, note: r.note, at: r.checked_at, history: [] });
        if (c.history.length < 8) c.history.push({ status: r.status, at: r.checked_at });
      }
      return by;
    })().catch(() => null),
    (async () => {
      const since = new Date(Date.now() - 30 * 86400000).toISOString();
      const { data, error } = await s.from(QUEUE).select('*').or('done_at.is.null,done_at.gte.' + since).order('requested_at', { ascending: false }).limit(500);
      if (error) throw error;
      return data;
    })().catch(() => null),
    (async () => {
      const rows = await fetchAllRows(() => s.from('piracy_captures')
        .select('post_link, channel_link, channel_title, posted_at, captured_at, text, file_name, file_size, duration_s, views, sender_id, sender_username, fwd_from, record_sha256, screenshot_path')
        .order('captured_at', { ascending: false }));
      return rows.map(r => Object.assign(r, { text: r.text ? String(r.text).slice(0, 600) : r.text }));
    })().catch(() => null),
  ]);

  await piracyAudit(s, who, 'evidence_list_loaded', null, { files: files.length, reports: reports.length });
  return json(200, {
    ready: true,
    reportsReady, reports, unfiled,
    checks: checks || {}, checksReady: !!checks,
    queue: queue || [], queueReady: !!queue,
    captures: captures || [], capturesReady: !!captures,
    driveReady: driveConfigured(),
    updated_at: manifest.updated_at || null,
    expires_in: LINK_SECONDS,
    files: files.map(f => {
      if (f.drive_id && (f.bytes || 0) <= EVIDENCE_PREVIEW_MAX) {
        const name = f.path.split('/').pop();
        return Object.assign({}, f, { url: evidenceFileUrl(f.drive_id, LINK_SECONDS, false, null, who), download: evidenceFileUrl(f.drive_id, LINK_SECONDS, true, name, who) });
      }
      return Object.assign({}, f, { url: null });
    }),
  });
}

// "Still up?": checks links on Telegram's public pages and keeps every result.
// A public post or channel still up is queued for a dated screenshot (at most
// once a week per link), because "still up N days after the notice" is proof.
async function checkLinks(s, who, body) {
  const links = cleanLinks(body.links, CHECK_MAX);
  if (!links.length) return { results: [] };
  const started = Date.now();
  const results = await pool(links, 8, async (link) => {
    if (Date.now() - started > 7500) return { link, status: 'error', note: 'Not checked (out of time), try again' };
    const r = await checkTgLink(link, null, 6000, started + 8500);
    return { link, status: r.status, note: r.note };
  });
  const at = new Date().toISOString();
  const save = results.filter(r => r.status !== 'error' || !/out of time/.test(r.note));
  if (save.length) {
    const { error } = await s.from(CHECKS).insert(save.map(r => ({ link: r.link, status: r.status, note: r.note, checked_at: at, checked_by: who })));
    if (error) throw error;
  }
  const up = results.filter(r => r.status === 'up' && tgLinkType(r.link) !== 'private').map(r => r.link);
  let queued = [];
  if (up.length) {
    const since = new Date(Date.now() - STILL_UP_EVERY_DAYS * 86400000).toISOString();
    const { data: recent, error } = await s.from(QUEUE).select('link, done_at, requested_at').in('link', up);
    if (error) throw error;
    const skip = new Set((recent || []).filter(q => !q.done_at || q.requested_at >= since).map(q => q.link));
    const add = up.filter(l => !skip.has(l));
    if (add.length) {
      const { data: rows, error: e2 } = await s.from(QUEUE).insert(add.map(link => ({ link, reason: 'still_up', requested_by: who, report_n: Number(body.report_n) || null, report_date: body.report_date ? String(body.report_date).slice(0, 10) : null }))).select('*');
      if (e2) throw e2;
      queued = rows || [];
    }
  }
  await piracyAudit(s, who, 'evidence_links_checked', body.report_n ? 'report #' + body.report_n : null, {
    links: results.length, up: results.filter(r => r.status === 'up').length, removed: results.filter(r => r.status === 'removed').length, queued: queued.length,
  });
  return { results, at, queued };
}

async function queueLinks(s, who, body) {
  const links = cleanLinks(body.links, 40);
  const reason = ['manual', 'missing'].includes(body.reason) ? body.reason : 'manual';
  // Private posts (t.me/c/<id>/<post>) are taken in Telegram Web by the
  // capture script (2026-12-16); invite links still can't be captured.
  const postOk = l => /^https:\/\/t\.me\/c\/\d+\/\d+/.test(l);
  const priv = links.filter(l => tgLinkType(l) === 'private' && !postOk(l));
  const pub = links.filter(l => tgLinkType(l) !== 'private' || postOk(l));
  let added = [];
  if (pub.length) {
    const { data: open, error } = await s.from(QUEUE).select('link').in('link', pub).is('done_at', null);
    if (error) throw error;
    const have = new Set((open || []).map(q => q.link));
    const add = pub.filter(l => !have.has(l));
    if (add.length) {
      const n = Number(body.report_n) || null;
      const { data: rows, error: e2 } = await s.from(QUEUE).insert(add.map(link => ({ link, reason, requested_by: who, report_n: n, report_date: body.report_date ? String(body.report_date).slice(0, 10) : null }))).select('*');
      if (e2) throw e2;
      added = rows || [];
      await piracyAudit(s, who, 'evidence_capture_requested', body.report_n ? 'report #' + body.report_n : add[0], { links: add, reason });
    }
  }
  return { added, already: pub.length - added.length, private: priv.length };
}

async function unqueue(s, who, body) {
  const id = Number(body.id);
  if (!id) return { removed: 0 };
  const { data, error } = await s.from(QUEUE).delete().eq('id', id).is('done_at', null).select('link');
  if (error) throw error;
  if (data && data.length) await piracyAudit(s, who, 'evidence_capture_cancelled', data[0].link, { id });
  return { removed: (data || []).length };
}

// Compares each file in Drive with the SHA-256 recorded when it was stored.
// Drive computes its own checksum of the bytes it holds, and changes it if the
// content ever changes, so a match shows the file is the one stored.
async function verifyFiles(s, who, body) {
  if (!driveConfigured()) return { error: 'Google Drive is not connected on the server.' };
  const manifest = await readManifest(s);
  const byPath = new Map((manifest ? manifest.files : []).map(f => [f.path, f]));
  const paths = (Array.isArray(body.paths) ? body.paths : []).slice(0, VERIFY_MAX).map(String);
  const results = await pool(paths, 8, async (path) => {
    const f = byPath.get(path);
    if (!f) return { path, result: 'unknown' };
    if (!f.drive_id) return { path, result: 'not_in_drive' };
    try {
      const info = await fileInfo(f.drive_id);
      if (info.trashed) return { path, result: 'trashed' };
      if (!info.sha256Checksum) return { path, result: 'no_checksum' };
      return { path, result: info.sha256Checksum === f.sha256 && Number(info.size) === Number(f.bytes) ? 'ok' : 'changed', drive_sha256: info.sha256Checksum };
    } catch (e) {
      return { path, result: /404|not found/i.test(e.message) ? 'missing' : 'error', note: e.message.slice(0, 200) };
    }
  });
  const bad = results.filter(r => r.result !== 'ok');
  await piracyAudit(s, who, 'evidence_verified', null, { files: results.length, ok: results.length - bad.length, problems: bad.map(r => r.path + ': ' + r.result).slice(0, 40) });
  return { results, at: new Date().toISOString() };
}
