// /team > Watch > Piracy > Records (2026-12-05). Admin only.
// GET /api/team-piracy-records -> { ready, imported_at, counts, cases, accounts,
//   takedowns, notices, evidence, learnyst_ids, fir_bundles, files: { path: {..., url, download} } }
//
// The anti-piracy records export (cases, takedowns, accounts, notices, evidence,
// leaked Learnyst IDs, FIR bundles) lives in the PRIVATE storage bucket
// "piracy-records" as records.json (scripts/import-piracy-records.mjs). Its
// files are in Google Drive and are fetched from there only; screenshots
// already in the evidence set ("piracy-evidence" manifest) point at that copy. These records name individuals and carry payment IDs: never public.
// Links handed out here are signed and stop working after an hour.
import { getSupabase, json, requireAdmin } from './lib/supabase.js';
import { requireSection } from './lib/team-access.js';
import { evidenceFileUrl, EVIDENCE_PREVIEW_MAX } from './lib/piracy-evidence.js';

const BUCKET = 'piracy-records';
const EV_BUCKET = 'piracy-evidence';
const LINK_SECONDS = 60 * 60;

export async function handler(event, context) {
  const auth = await requireSection(context, 'piracy');
  if (!auth.authorized) return auth.response;
  if (event.httpMethod !== 'GET') return json(405, { error: 'GET only' });
  const s = getSupabase();
  const { data: blob, error } = await s.storage.from(BUCKET).download('records.json');
  if (error || !blob) return json(200, { ready: false, error: error ? error.message : 'no records imported yet' });
  let rec;
  try { rec = JSON.parse(await blob.text()); } catch (e) { return json(500, { error: 'records.json unreadable' }); }
  const files = rec.files || {};
  try {
    // Files come from Google Drive only (since 2026-12-05): screenshots up to
    // ~5 MB through piracy-evidence-file (signed, 1 hour), bigger files open in
    // Drive. Screenshots shared with the evidence set use its manifest's Drive id.
    const shared = Object.values(files).some(f => f.in === EV_BUCKET);
    let manifest = { files: [] };
    if (shared) {
      const { data: m } = await s.storage.from(EV_BUCKET).download('manifest.json');
      if (m) manifest = JSON.parse(await m.text());
    }
    const evByPath = new Map((manifest.files || []).map(f => [f.path, f]));
    const out = {};
    for (const [p, f] of Object.entries(files)) {
      const name = p.split('/').pop();
      const src = f.in ? (evByPath.get(f.evidence_path) || {}) : f;
      const o = Object.assign({}, f, { url: null });
      if (src.drive_id) {
        o.stored = 'drive'; o.drive_id = src.drive_id; o.drive_link = src.drive_link || 'https://drive.google.com/file/d/' + src.drive_id + '/view'; o.drive_locked = src.drive_locked;
        if ((f.bytes || src.bytes || 0) <= EVIDENCE_PREVIEW_MAX) {
          o.url = evidenceFileUrl(src.drive_id, LINK_SECONDS, false);
          o.download = evidenceFileUrl(src.drive_id, LINK_SECONDS, true, name);
        }
      }
      out[p] = o;
    }
    const body = Object.assign({}, rec, { ready: true, files: out, expires_in: LINK_SECONDS });
    return { statusCode: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, body: JSON.stringify(body) };
  } catch (e) {
    return json(500, { error: e.message || String(e) });
  }
}
