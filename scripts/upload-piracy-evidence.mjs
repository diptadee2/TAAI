// Uploads a folder of piracy evidence screenshots to the PRIVATE Supabase
// storage bucket "piracy-evidence" (2026-11-24), for possible legal action.
// /team > Piracy > Evidence shows them (admin only, links that expire).
//
//   node --env-file=.env scripts/upload-piracy-evidence.mjs <folder> [--dry]
//   node --env-file=.env scripts/upload-piracy-evidence.mjs --reports <takedown-log.csv>
//
// --reports stores the takedown log CSV (Date drafted, Channel / group, Status,
// Request, Channel link / ID, Infringing links, Associated accounts, Notes,
// Network / operator, Evidence) as reports.csv, replacing the previous one,
// plus a dated copy under reports/ so earlier versions are kept. /team files
// each screenshot under the report rows it backs up.
//
// The folder is laid out like ~/Downloads/TAAI_Evidence:
//   <NN_Network>/<YYYY-MM-DD>_<target>_<n>.png   one subfolder per operator network
//   00_INDEX.csv   File,Date,Network,Target,Link(s),What it shows   (optional)
//   any *.pdf at the top level is uploaded too (e.g. the combined evidence PDF)
//
// Files are uploaded byte for byte (never re-encoded) and never overwritten:
// a path that already exists is skipped, so evidence stays as first captured.
// manifest.json in the bucket lists every file with its SHA-256 fingerprint,
// size, capture date, network, target, links and description; new uploads are
// merged into it. The fingerprint lets anyone show later that a file hasn't
// been changed since it was stored.
//
// Since 2026-12-03 every evidence file goes to the owner's Google Drive
// (Supabase's free plan has 1 GB and 50 MB per file; one place to hand to a
// lawyer), into "TAAI Piracy Evidence/<network folder>/" with the same names.
// Drive's own SHA-256 must equal ours, each file is marked read-only in Drive,
// and fingerprints.csv at the top of that folder lists every file. The manifest
// (the index /team reads) stays in the bucket, with drive_id + drive_link per
// file. One-time setup: scripts/gdrive-login.mjs. --no-drive stores new files
// in the Supabase bucket instead (the old way, 50 MB max per file).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { getSupabase } from '../netlify/functions/lib/supabase.js';
import { driveConfigured } from './lib/gdrive.mjs';
import { putEvidenceInDrive, saveFingerprintsToDrive, saveTakedownLogToDrive } from './lib/evidence-drive.mjs';

const BUCKET = 'piracy-evidence';
const ri = process.argv.indexOf('--reports');
if (ri !== -1) {
  const file = process.argv[ri + 1];
  if (!file || !fs.existsSync(file)) { console.error('--reports needs a CSV file'); process.exit(1); }
  const buf = fs.readFileSync(file);
  const sb = getSupabase();
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  for (const dest of ['reports.csv', 'reports/' + day + '.csv']) {
    const { error } = await sb.storage.from(BUCKET).upload(dest, buf, { contentType: 'text/csv', upsert: true });
    if (error) throw error;
  }
  console.log('stored reports.csv (' + buf.length + ' bytes) and reports/' + day + '.csv');
  if (driveConfigured()) { await saveTakedownLogToDrive(buf.toString('utf8'), day); console.log('and a copy in Google Drive: Takedown log/takedown-log-' + day + '.csv'); }
  process.exit(0);
}
const dir = process.argv[2];
const DRY = process.argv.includes('--dry');
const NO_DRIVE = process.argv.includes('--no-drive');
if (!dir || !fs.existsSync(dir)) { console.error('usage: upload-piracy-evidence.mjs <folder> [--dry] [--no-drive]'); process.exit(1); }

const TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.pdf': 'application/pdf', '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.m4v': 'video/x-m4v', '.webm': 'video/webm', '.csv': 'text/csv' };

function parseCsvLine(l) {
  const out = []; let cur = '', q = false;
  for (let i = 0; i < l.length; i++) {
    const ch = l[i];
    if (ch === '"') { if (q && l[i + 1] === '"') { cur += '"'; i++; } else q = !q; }
    else if (ch === ',' && !q) { out.push(cur); cur = ''; } else cur += ch;
  }
  out.push(cur); return out;
}
const index = {};
const idxFile = path.join(dir, '00_INDEX.csv');
if (fs.existsSync(idxFile)) {
  for (const l of fs.readFileSync(idxFile, 'utf8').trim().split(/\r?\n/).slice(1)) {
    const [file, date, network, target, links, what] = parseCsvLine(l);
    index[file.trim()] = { date, network, target, links, what };
  }
}

function walk(d, rel = '') {
  const out = [];
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    if (e.name.startsWith('.')) continue;
    const r = rel ? rel + '/' + e.name : e.name;
    if (e.isDirectory()) out.push(...walk(path.join(d, e.name), r));
    else if (TYPES[path.extname(e.name).toLowerCase()]) out.push(r);
  }
  return out;
}

const s = getSupabase();
const { data: buckets } = await s.storage.listBuckets();
if (!(buckets || []).some(b => b.name === BUCKET)) {
  if (DRY) console.log('would create private bucket', BUCKET);
  else {
    const { error } = await s.storage.createBucket(BUCKET, { public: false });
    if (error) throw error;
    console.log('created private bucket', BUCKET);
  }
}

let manifest = { files: [] };
{
  const { data } = await s.storage.from(BUCKET).download('manifest.json');
  if (data) manifest = JSON.parse(await data.text());
}
const have = new Map(manifest.files.map(f => [f.path, f]));
const toDrive = () => !NO_DRIVE;
const pending = walk(dir).filter(rel => !have.has(rel));
if (!DRY && pending.some(toDrive) && !driveConfigured()) {
  console.error('Google Drive is not set up yet, so nothing was uploaded.\n' +
    'Add GDRIVE_CLIENT_ID and GDRIVE_CLIENT_SECRET to .env, then run: node --env-file=.env scripts/gdrive-login.mjs\n' +
    '(or add --no-drive to put them in the Supabase bucket, 50 MB per file max)');
  process.exit(1);
}

let added = 0, skipped = 0;
for (const rel of walk(dir)) {
  const buf = fs.readFileSync(path.join(dir, rel));
  const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
  if (have.has(rel)) {
    if (have.get(rel).sha256 !== sha256) console.warn('DIFFERENT from stored copy, not replaced:', rel);
    skipped++; continue;
  }
  const meta = index[rel] || {};
  const m = path.basename(rel).match(/^(\d{4}-\d{2}-\d{2})_/);
  const entry = {
    path: rel,
    sha256,
    bytes: buf.length,
    type: TYPES[path.extname(rel).toLowerCase()],
    captured_on: meta.date || (m && m[1]) || null,
    network: meta.network || (rel.includes('/') ? rel.split('/')[0].replace(/^\d+_/, '') : null),
    target: meta.target || null,
    links: meta.links || null,
    what: meta.what || null,
    uploaded_at: new Date().toISOString(),
  };
  if (DRY) { console.log('would upload', rel, sha256.slice(0, 12), toDrive(rel) ? '-> Google Drive' : '-> Supabase'); added++; continue; }
  if (toDrive(rel)) {
    if (await putEvidenceInDrive(entry, buf) === 'conflict') { skipped++; continue; }
  } else {
    const { error } = await s.storage.from(BUCKET).upload(rel, buf, { contentType: entry.type, upsert: false });
    if (error && !/exists|Duplicate/i.test(error.message)) throw new Error(rel + ': ' + error.message);
  }
  manifest.files.push(entry);
  added++;
  if (entry.stored === 'drive') await saveManifest();
  if (added % 20 === 0) console.log(added, 'uploaded');
}

async function saveManifest() {
  manifest.updated_at = new Date().toISOString();
  manifest.files.sort((a, b) => a.path.localeCompare(b.path));
  const { error } = await s.storage.from(BUCKET).upload('manifest.json', JSON.stringify(manifest, null, 1), { contentType: 'application/json', upsert: true });
  if (error) throw error;
}
if (!DRY) await saveManifest();
if (!DRY && added && driveConfigured() && manifest.files.some(f => f.stored === 'drive')) await saveFingerprintsToDrive(manifest.files);
console.log(DRY ? 'dry run:' : 'done:', added, 'new,', skipped, 'already stored; manifest has', manifest.files.length + (DRY ? added : 0), 'files');
