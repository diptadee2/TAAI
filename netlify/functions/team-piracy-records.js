// /team > Watch > Piracy > Records (2026-12-05). Admin only.
// GET /api/team-piracy-records -> { ready, imported_at, counts, cases, accounts,
//   takedowns, notices, evidence, learnyst_ids, fir_bundles, files: { path: {..., url, download} } }
//
// The anti-piracy records export (cases, takedowns, accounts, notices, evidence,
// leaked Learnyst IDs, FIR bundles) lives in the PRIVATE storage bucket
// "piracy-records" as records.json (scripts/import-piracy-records.mjs). Its
// files are in that bucket, except screenshots already kept in the evidence
// bucket ("piracy-evidence"), which records.json points at instead of storing
// twice. These records name individuals and carry payment IDs: never public.
// Links handed out here are signed and stop working after an hour.
import { getSupabase, json, requireAdmin } from './lib/supabase.js';
import { evidenceFileUrl, EVIDENCE_PREVIEW_MAX } from './lib/piracy-evidence.js';

const BUCKET = 'piracy-records';
const EV_BUCKET = 'piracy-evidence';
const LINK_SECONDS = 60 * 60;

async function signAll(s, bucket, paths) {
  const out = {};
  for (let i = 0; i < paths.length; i += 100) {
    const { data, error } = await s.storage.from(bucket).createSignedUrls(paths.slice(i, i + 100), LINK_SECONDS);
    if (error) throw error;
    for (const x of data || []) if (x.signedUrl) out[x.path] = x.signedUrl;
  }
  return out;
}

export async function handler(event, context) {
  const auth = requireAdmin(context);
  if (!auth.authorized) return auth.response;
  if (event.httpMethod !== 'GET') return json(405, { error: 'GET only' });
  const s = getSupabase();
  const { data: blob, error } = await s.storage.from(BUCKET).download('records.json');
  if (error || !blob) return json(200, { ready: false, error: error ? error.message : 'no records imported yet' });
  let rec;
  try { rec = JSON.parse(await blob.text()); } catch (e) { return json(500, { error: 'records.json unreadable' }); }
  const files = rec.files || {};
  try {
    const own = Object.keys(files).filter(p => !files[p].in);
    const ownUrls = await signAll(s, BUCKET, own);
    // Screenshots shared with the evidence bucket: sign the bucket copy while it
    // exists; if it has moved to Google Drive, use the Drive preview link.
    const shared = Object.keys(files).filter(p => files[p].in === EV_BUCKET);
    let manifest = { files: [] };
    if (shared.length) {
      const { data: m } = await s.storage.from(EV_BUCKET).download('manifest.json');
      if (m) manifest = JSON.parse(await m.text());
    }
    const evByPath = new Map((manifest.files || []).map(f => [f.path, f]));
    const inBucket = shared.map(p => files[p].evidence_path).filter(ep => { const f = evByPath.get(ep); return !f || f.stored !== 'drive' || f.supabase_copy; });
    const evUrls = await signAll(s, EV_BUCKET, inBucket);
    const out = {};
    for (const [p, f] of Object.entries(files)) {
      const name = p.split('/').pop();
      const o = Object.assign({}, f);
      if (!f.in) { o.url = ownUrls[p] || null; if (o.url) o.download = o.url + '&download=' + encodeURIComponent(name); }
      else {
        const ev = evByPath.get(f.evidence_path) || {};
        if (evUrls[f.evidence_path]) { o.url = evUrls[f.evidence_path]; o.download = o.url + '&download=' + encodeURIComponent(name); }
        else if (ev.stored === 'drive' && ev.drive_id && (ev.bytes || 0) <= EVIDENCE_PREVIEW_MAX) {
          o.url = evidenceFileUrl(ev.drive_id, LINK_SECONDS, false);
          o.download = evidenceFileUrl(ev.drive_id, LINK_SECONDS, true, name);
        } else o.url = null;
        if (ev.drive_link) { o.stored = 'drive'; o.drive_link = ev.drive_link; o.drive_locked = ev.drive_locked; }
      }
      out[p] = o;
    }
    const body = Object.assign({}, rec, { ready: true, files: out, expires_in: LINK_SECONDS });
    return { statusCode: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, body: JSON.stringify(body) };
  } catch (e) {
    return json(500, { error: e.message || String(e) });
  }
}
