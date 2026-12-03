// Moves the piracy evidence already in the Supabase bucket to Google Drive
// (2026-12-03). Two separate steps, so nothing is deleted by accident:
//
//   node --env-file=.env scripts/move-piracy-evidence-to-drive.mjs [--dry]
//     Copies every file that isn't in Drive yet. Each file is first checked
//     against the fingerprint recorded when it was stored (stops if it
//     differs), uploaded, then Drive's own fingerprint must match too. The
//     bucket copy is KEPT (manifest: supabase_copy: true). Safe to re-run.
//
//   node --env-file=.env scripts/move-piracy-evidence-to-drive.mjs --delete-supabase-copies [--dry]
//     Only after you've checked the files in Drive. For each file with a Drive
//     copy, asks Drive for its fingerprint again and deletes the bucket copy
//     only if it still matches. manifest.json and reports.csv stay in the
//     bucket (they're the index /team reads).
import crypto from 'node:crypto';
import { getSupabase } from '../netlify/functions/lib/supabase.js';
import { EVIDENCE_BUCKET } from '../netlify/functions/lib/piracy-evidence.js';
import { driveConfigured, fileInfo } from './lib/gdrive.mjs';
import { putEvidenceInDrive, saveFingerprintsToDrive, saveTakedownLogToDrive } from './lib/evidence-drive.mjs';

const DRY = process.argv.includes('--dry');
const DELETE = process.argv.includes('--delete-supabase-copies');
if (!driveConfigured()) {
  console.error('Google Drive is not set up yet: add GDRIVE_CLIENT_ID and GDRIVE_CLIENT_SECRET to .env, then run node --env-file=.env scripts/gdrive-login.mjs');
  process.exit(1);
}
const s = getSupabase();
const b = s.storage.from(EVIDENCE_BUCKET);
const { data: mdata, error: merr } = await b.download('manifest.json');
if (merr || !mdata) { console.error('could not read manifest.json:', merr && merr.message); process.exit(1); }
const manifest = JSON.parse(await mdata.text());
const files = manifest.files || [];

async function saveManifest() {
  manifest.updated_at = new Date().toISOString();
  const { error } = await b.upload('manifest.json', JSON.stringify(manifest, null, 1), { contentType: 'application/json', upsert: true });
  if (error) throw error;
}

if (!DELETE) {
  const todo = files.filter(f => f.stored !== 'drive');
  console.log(todo.length + ' of ' + files.length + ' files to copy to Drive' + (DRY ? ' (dry run)' : ''));
  let done = 0;
  for (const f of todo) {
    if (DRY) { console.log('would copy', f.path, ((f.bytes || 0) / 1048576).toFixed(1) + ' MB'); continue; }
    const { data, error } = await b.download(f.path);
    if (error || !data) throw new Error(f.path + ': could not read from Supabase: ' + (error && error.message));
    const buf = Buffer.from(await data.arrayBuffer());
    const sha = crypto.createHash('sha256').update(buf).digest('hex');
    if (sha !== f.sha256) throw new Error(f.path + ': the bucket copy no longer matches its recorded fingerprint. Stopped; nothing changed for this file.');
    if (await putEvidenceInDrive(f, buf) === 'conflict') continue;
    f.supabase_copy = true;
    done++;
    if (done % 10 === 0) { await saveManifest(); console.log(done + ' copied'); }
  }
  if (!DRY) {
    await saveManifest();
    await saveFingerprintsToDrive(files);
    const { data: csv } = await b.download('reports.csv');
    if (csv) await saveTakedownLogToDrive(await csv.text(), new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date()));
    console.log('done: ' + done + ' copied, ' + files.filter(f => f.stored === 'drive').length + ' of ' + files.length + ' files now in Drive. Bucket copies kept.');
    console.log('Open "TAAI Piracy Evidence" in Google Drive and check a few files. Then, to free the Supabase space:');
    console.log('  node --env-file=.env scripts/move-piracy-evidence-to-drive.mjs --delete-supabase-copies');
  }
} else {
  const todo = files.filter(f => f.stored === 'drive' && f.supabase_copy);
  const missing = files.filter(f => f.stored !== 'drive');
  if (missing.length) console.log(missing.length + ' files are not in Drive yet; their bucket copies are left alone. Run without --delete-supabase-copies first.');
  console.log(todo.length + ' bucket copies to remove' + (DRY ? ' (dry run)' : ''));
  let removed = 0;
  for (const f of todo) {
    const info = await fileInfo(f.drive_id);
    if (info.trashed || info.sha256Checksum !== f.sha256) { console.warn('Drive copy missing or changed, bucket copy KEPT:', f.path); continue; }
    if (DRY) { console.log('would delete bucket copy of', f.path); continue; }
    const { error } = await b.remove([f.path]);
    if (error) { console.warn('could not delete', f.path, error.message); continue; }
    f.supabase_copy = false;
    removed++;
  }
  if (!DRY) { await saveManifest(); console.log('done: removed ' + removed + ' bucket copies. Drive is now the only copy of those files (plus your laptop).'); }
}
