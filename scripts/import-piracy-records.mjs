// Imports the anti-piracy records export (TAAI_Records_Export, 5 Dec 2026)
// into the PRIVATE Supabase storage bucket "piracy-records". Admin only:
// /team > Watch > Piracy > Records reads it through team-piracy-records.js,
// which hands out signed links that stop working after an hour.
//
//   node --env-file=.env scripts/import-piracy-records.mjs <export folder> [more folders...] [--dry]
//
// The export can be split over several folders (TAAI_Records_Export,
// TAAI_Records_Export-2, -3 ...): the first one holds data.json / the CSVs,
// and every folder's files/ tree is merged. Layout in the bucket:
//   (files are NOT in the bucket since 2026-12-05: they go to Google Drive,
//    "TAAI Piracy Evidence/<evidence folder>/", "/Notices/", "/FIR bundles/",
//    unchanged, fingerprint checked against Drive's own, marked read-only;
//    records.json keeps drive_id / drive_link per file. /team fetches files
//    from Drive only.)
//   records.json                         data.json + SHA-256/size/type per file
//   records/<IST time>.json              every earlier version of records.json
//   export/<IST date>/                   the README, schema.sql and CSVs as received
// Files are never overwritten: a path already stored is skipped (and reported
// if the new copy differs). Every referenced file must exist before anything
// is uploaded. A file whose bytes are already in the evidence bucket
// (piracy-evidence) is not stored again; records.json points at that copy.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { getSupabase } from '../netlify/functions/lib/supabase.js';
import { driveConfigured } from './lib/gdrive.mjs';
import { putEvidenceInDrive } from './lib/evidence-drive.mjs';

const BUCKET = 'piracy-records';
const DRY = process.argv.includes('--dry');
const roots = process.argv.slice(2).filter(a => !a.startsWith('--'));
if (!roots.length || !roots.every(r => fs.existsSync(r))) {
  console.error('usage: import-piracy-records.mjs <export folder> [more folders...] [--dry]'); process.exit(1);
}
const main = roots.find(r => fs.existsSync(path.join(r, 'data.json')));
if (!main) { console.error('none of the folders has data.json'); process.exit(1); }
const TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.pdf': 'application/pdf', '.mp4': 'video/mp4', '.mov': 'video/quicktime' };

const data = JSON.parse(fs.readFileSync(path.join(main, 'data.json'), 'utf8'));
const TABLES = ['cases', 'accounts', 'takedowns', 'notices', 'evidence', 'learnyst_ids', 'fir_bundles'];
for (const t of TABLES) if (!Array.isArray(data[t])) { console.error('data.json has no ' + t + ' list'); process.exit(1); }

// Find every referenced file in one of the folders.
const where = {};
const refs = new Set();
for (const t of ['evidence', 'notices', 'fir_bundles']) for (const row of data[t]) if (row.file) refs.add(row.file);
const missing = [];
for (const rel of refs) {
  if (rel.includes('..') || !rel.startsWith('files/')) { missing.push(rel + ' (bad path)'); continue; }
  const hit = roots.map(r => path.join(r, rel)).filter(p => fs.existsSync(p));
  if (hit.length !== 1) missing.push(rel + (hit.length ? ' (in more than one folder)' : ''));
  else where[rel] = hit[0];
}
if (missing.length) { console.error('Problem with these files, nothing uploaded:\n  ' + missing.join('\n  ')); process.exit(1); }
const caseIds = new Set(data.cases.map(c => c.case_id));
const badCase = [];
for (const t of ['accounts', 'takedowns', 'evidence', 'fir_bundles']) for (const r of data[t]) if (r.case_id && !caseIds.has(r.case_id)) badCase.push(t + ': ' + r.case_id);
if (badCase.length) console.warn('rows pointing at an unknown case_id (kept as they are):\n  ' + [...new Set(badCase)].join('\n  '));

if (!DRY && !driveConfigured()) { console.error('Google Drive is not set up (GDRIVE_* in .env), nothing uploaded.'); process.exit(1); }
// Where a file of the export goes in Drive (under "TAAI Piracy Evidence").
function drivePath(rel) {
  return rel.replace(/^files\/evidence\//, '').replace(/^files\/notices\//, 'Notices/').replace(/^files\/fir_bundles\//, 'FIR bundles/');
}
const s = getSupabase();
const { data: buckets } = await s.storage.listBuckets();
if (!(buckets || []).some(b => b.name === BUCKET)) {
  if (DRY) console.log('would create private bucket', BUCKET);
  else { const { error } = await s.storage.createBucket(BUCKET, { public: false }); if (error) throw error; console.log('created private bucket', BUCKET); }
}
let prev = null;
if (!DRY || (buckets || []).some(b => b.name === BUCKET)) {
  const { data: blob } = await s.storage.from(BUCKET).download('records.json');
  if (blob) prev = JSON.parse(await blob.text());
}
const prevFiles = (prev && prev.files) || {};
// Screenshots already kept in the evidence bucket (piracy-evidence, earlier
// imports) are not stored twice: a file with the same SHA-256 just points at
// that copy (in: 'piracy-evidence', evidence_path).
let evidenceBySha = new Map();
{
  const { data: blob } = await s.storage.from('piracy-evidence').download('manifest.json');
  if (blob) for (const f of (JSON.parse(await blob.text()).files || [])) if (f.sha256) evidenceBySha.set(f.sha256, f.path);
}
const dropCopies = [];
const files_bucketCopy = new Set();

const files = {};
let added = 0, kept = 0, totalBytes = 0;
const differs = [];
for (const rel of [...refs].sort()) {
  const buf = fs.readFileSync(where[rel]);
  const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
  const type = TYPES[path.extname(rel).toLowerCase()] || 'application/octet-stream';
  totalBytes += buf.length;
  const evPath = evidenceBySha.get(sha256);
  if (evPath) {
    files[rel] = { sha256, bytes: buf.length, type, in: 'piracy-evidence', evidence_path: evPath };
    if (prevFiles[rel] && !prevFiles[rel].in) dropCopies.push(rel);
    kept++; continue;
  }
  if (prevFiles[rel] && prevFiles[rel].drive_id) {
    kept++;
    if (prevFiles[rel].sha256 !== sha256) differs.push(rel);
    files[rel] = prevFiles[rel];
    continue;
  }
  const entry = { path: drivePath(rel), type, sha256 };
  if (!DRY) {
    const how = await putEvidenceInDrive(entry, buf);
    if (how === 'conflict') { differs.push(rel + ' (a different file with this name is in Drive)'); continue; }
    if (prevFiles[rel] && !prevFiles[rel].in) files_bucketCopy.add(rel); // old bucket copy (kept; delete separately)
  }
  files[rel] = { sha256, bytes: buf.length, type, stored: 'drive', supabase_copy: files_bucketCopy.has(rel) || undefined, drive_path: entry.path, drive_id: entry.drive_id, drive_link: entry.drive_link, drive_locked: entry.drive_locked, stored_at: new Date().toISOString() };
  added++;
  if (!DRY && added % 20 === 0) console.log('  uploaded ' + added + '...');
}

const now = new Date();
const stamp = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(now).replace(', ', 'T').replace(/:/g, '');
const day = stamp.slice(0, 10);
const record = { imported_at: now.toISOString(), source: path.basename(main), counts: {}, files };
for (const t of TABLES) { record[t] = data[t]; record.counts[t] = data[t].length; }

if (DRY) {
  console.log('same as an earlier evidence file (not stored twice): ' + [...Object.values(files)].filter(f => f.in).length + (dropCopies.length ? ', would remove ' + dropCopies.length + ' duplicate copies' : ''));
  console.log('dry run:', record.counts, '\nfiles: ' + refs.size + ' (' + (totalBytes / 1e6).toFixed(1) + ' MB), new ' + added + ', already stored ' + kept);
  if (differs.length) console.log('differ from stored copy (left as stored):\n  ' + differs.join('\n  '));
  process.exit(0);
}
const body = Buffer.from(JSON.stringify(record));
if (prev) await s.storage.from(BUCKET).upload('records/' + stamp + '-previous.json', Buffer.from(JSON.stringify(prev)), { contentType: 'application/json', upsert: true });
for (const dest of ['records.json', 'records/' + stamp + '.json']) {
  const { error } = await s.storage.from(BUCKET).upload(dest, body, { contentType: 'application/json', upsert: true });
  if (error) throw error;
}
for (const name of fs.readdirSync(main)) {
  if (!/\.(csv|md|sql|json)$/i.test(name)) continue;
  const { error } = await s.storage.from(BUCKET).upload('export/' + day + '/' + name, fs.readFileSync(path.join(main, name)),
    { contentType: name.endsWith('.json') ? 'application/json' : 'text/plain; charset=utf-8', upsert: true });
  if (error) throw error;
}
for (let i = 0; i < dropCopies.length; i += 100) {
  const { error } = await s.storage.from(BUCKET).remove(dropCopies.slice(i, i + 100));
  if (error) throw error;
}
if (dropCopies.length) console.log('removed ' + dropCopies.length + ' bucket copies (the files are in Drive)');
console.log('done:', record.counts, '\nfiles to Drive ' + added + ', already stored ' + kept + ', ' + (totalBytes / 1e6).toFixed(1) + ' MB');
if (differs.length) console.log('differ from stored copy (left as stored):\n  ' + differs.join('\n  '));
