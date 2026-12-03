// /team > Piracy > Evidence (2026-11-24). Admin only.
// GET /api/team-piracy-evidence -> { files: [...manifest entries, url], updated_at,
//                                    reports: [...takedown log rows, files: [paths]], unfiled }
//
// Evidence screenshots for possible legal action live in the PRIVATE storage
// bucket "piracy-evidence" (uploaded unchanged by scripts/upload-piracy-
// evidence.mjs, which also keeps manifest.json there: SHA-256, size, capture
// date, network, target, links, description per file). The bucket is never
// public; this hands out signed links that stop working after an hour.
import { getSupabase, json, requireAdmin } from './lib/supabase.js';
import { fileReports, evidenceFileUrl, EVIDENCE_PREVIEW_MAX } from './lib/piracy-evidence.js';

const BUCKET = 'piracy-evidence';
const LINK_SECONDS = 60 * 60;

export async function handler(event, context) {
  const auth = requireAdmin(context);
  if (!auth.authorized) return auth.response;
  if (event.httpMethod !== 'GET') return json(405, { error: 'GET only' });
  const s = getSupabase();
  const { data, error } = await s.storage.from(BUCKET).download('manifest.json');
  if (error || !data) return json(200, { files: [], ready: false, error: error ? error.message : 'no manifest yet' });
  let manifest;
  try { manifest = JSON.parse(await data.text()); } catch (e) { return json(500, { error: 'manifest unreadable' }); }
  const files = manifest.files || [];
  // Files in Google Drive (stored: 'drive', since 2026-12-03): while the old
  // bucket copy still exists it's used for previews (faster); after it's
  // deleted, small files come through piracy-evidence-file (signed, 1 hour)
  // and big ones (videos, the combined PDF) open in Drive.
  const inBucket = files.filter(f => f.stored !== 'drive' || f.supabase_copy);
  const urls = {};
  for (let i = 0; i < inBucket.length; i += 100) {
    const { data: signed, error: sErr } = await s.storage.from(BUCKET)
      .createSignedUrls(inBucket.slice(i, i + 100).map(f => f.path), LINK_SECONDS);
    if (sErr) return json(500, { error: sErr.message });
    for (const x of signed || []) if (x.signedUrl) urls[x.path] = x.signedUrl;
  }
  // The takedown log (reports.csv), each row with the screenshots that back it up.
  let reports = [], unfiled = [], reportsReady = false;
  try {
    const { data: csv } = await s.storage.from(BUCKET).download('reports.csv');
    if (csv) { ({ reports, unfiled } = fileReports(await csv.text(), files)); reportsReady = true; }
  } catch (e) { /* no reports.csv yet */ }
  return json(200, {
    ready: true,
    reportsReady, reports, unfiled,
    updated_at: manifest.updated_at || null,
    expires_in: LINK_SECONDS,
    files: files.map(f => {
      if (urls[f.path]) return Object.assign({}, f, { url: urls[f.path] });
      if (f.stored === 'drive' && f.drive_id && (f.bytes || 0) <= EVIDENCE_PREVIEW_MAX) {
        const name = f.path.split('/').pop();
        return Object.assign({}, f, { url: evidenceFileUrl(f.drive_id, LINK_SECONDS, false), download: evidenceFileUrl(f.drive_id, LINK_SECONDS, true, name) });
      }
      return Object.assign({}, f, { url: null });
    }),
  });
}
