// Copies the private 2 AM Club archive (Supabase bucket "club-archive") into
// the owner's Google Drive (2026-12-03), so entries are kept in two places.
// Drive folder: "TAAI 2 AM Club Archive/<month-year>/<person>/...", the same
// layout as the bucket. Never deletes anything in Drive.
//   - Pictures, originals and saved LinkedIn pages never change once stored
//     (the archive gives every new version a new file name), so a file that's
//     already in Drive with the same fingerprint is skipped, and a same-name
//     file with a different fingerprint is left alone and reported.
//   - info.json and post.txt are meant to change (edits, a newer post text);
//     those are copied again whenever they differ from Drive's copy.
// The archive's list of everyone (index/) is copied as "everyone.json" at the top.
import crypto from 'node:crypto';
import { ensureFolderPath, findChild, uploadFile, putTextFile } from './gdrive.js';
import { ARCHIVE_BUCKET, readIndex } from './club-archive.js';

export const CLUB_DRIVE_ROOT = 'TAAI 2 AM Club Archive';
const CHANGING = new Set(['info.json', 'post.txt']);
const TYPES = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', pdf: 'application/pdf', mp4: 'video/mp4', mov: 'video/quicktime', html: 'text/html', json: 'application/json', txt: 'text/plain' };
const sha = buf => crypto.createHash('sha256').update(buf).digest('hex');

async function listAll(b, prefix) {
  const out = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await b.list(prefix, { limit: 1000, offset });
    if (error) throw new Error('could not list ' + (prefix || 'the archive') + ': ' + error.message);
    for (const o of data || []) {
      const p = prefix ? prefix + '/' + o.name : o.name;
      if (o.id === null) { if (p !== 'index') out.push(...await listAll(b, p)); }
      else if (p !== 'index.json') out.push({ path: p, size: (o.metadata && o.metadata.size) || 0 });
    }
    if (!data || data.length < 1000) return out;
  }
}

// opts.budgetMs: stop starting new copies after this long (the next run carries on).
export async function backupClubArchiveToDrive(s, { budgetMs = Infinity, log = () => {} } = {}) {
  const t0 = Date.now();
  const b = s.storage.from(ARCHIVE_BUCKET);
  const files = await listAll(b, '');
  const res = { files: files.length, copied: 0, updated: 0, same: 0, conflicts: [], unfinished: 0 };
  for (const f of files) {
    if (Date.now() - t0 > budgetMs) { res.unfinished++; continue; }
    const parts = f.path.split('/');
    const name = parts.pop();
    const parentId = await ensureFolderPath([CLUB_DRIVE_ROOT, ...parts]);
    const existing = await findChild(parentId, name);
    if (existing && !CHANGING.has(name) && Number(existing.size) === f.size) { res.same++; continue; }
    const { data, error } = await b.download(f.path);
    if (error || !data) throw new Error(f.path + ': could not read from the archive: ' + (error && error.message));
    const buf = Buffer.from(await data.arrayBuffer());
    const h = sha(buf);
    if (existing && existing.sha256Checksum === h) { res.same++; continue; }
    if (existing && !CHANGING.has(name)) { res.conflicts.push(f.path); continue; }
    const type = TYPES[(name.split('.').pop() || '').toLowerCase()] || 'application/octet-stream';
    if (existing) { await putTextFile(parentId, name, buf.toString('utf8'), type); res.updated++; log('updated ' + f.path); continue; }
    const up = await uploadFile(buf, { name, parentId, type });
    if (up.sha256Checksum && up.sha256Checksum !== h) throw new Error(f.path + ': the copy in Drive does not match the original');
    res.copied++; log('copied ' + f.path + ' (' + Math.round(buf.length / 1024) + ' KB)');
  }
  const idx = await readIndex(s);
  const root = await ensureFolderPath([CLUB_DRIVE_ROOT]);
  await putTextFile(root, 'everyone.json', JSON.stringify(idx, null, 1), 'application/json');
  return res;
}
