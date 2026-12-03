// Puts one piracy evidence file into Google Drive (2026-12-03), shared by
// upload-piracy-evidence.mjs (new files) and move-piracy-evidence-to-drive.mjs
// (files already in Supabase). Never replaces a file in Drive: a same-name file
// with the same fingerprint is reused, a different one stops with a warning.
import { ensureFolderPath, findChild, uploadFile, lockFile, putTextFile } from './gdrive.mjs';
import { EVIDENCE_DRIVE_ROOT, fingerprintsCsv } from '../../netlify/functions/lib/piracy-evidence.js';

// entry: a manifest entry (path, sha256, type, target, what, links). Mutates it
// with stored/drive_id/drive_link/drive_locked. Returns 'uploaded' | 'reused' | 'conflict'.
export async function putEvidenceInDrive(entry, buf, log = console.log) {
  const parts = entry.path.split('/');
  const name = parts.pop();
  const parentId = await ensureFolderPath([EVIDENCE_DRIVE_ROOT, ...parts]);
  let f = await findChild(parentId, name), how = 'reused';
  if (f && f.sha256Checksum && f.sha256Checksum !== entry.sha256) {
    console.warn('A DIFFERENT file with this name is already in Drive, not replaced:', entry.path);
    return 'conflict';
  }
  if (!f) {
    log('to Drive: ' + entry.path + ' (' + (buf.length / 1048576).toFixed(1) + ' MB)');
    f = await uploadFile(buf, { name, parentId, type: entry.type, description: [entry.target, entry.what, entry.links, 'SHA-256 ' + entry.sha256].filter(Boolean).join(' · ') });
    how = 'uploaded';
  }
  if (!f.sha256Checksum || f.sha256Checksum !== entry.sha256) {
    throw new Error(entry.path + ': the copy in Drive does not match the original (fingerprint ' + (f.sha256Checksum || 'missing') + ')');
  }
  entry.stored = 'drive';
  entry.drive_id = f.id;
  entry.drive_link = f.webViewLink || ('https://drive.google.com/file/d/' + f.id + '/view');
  entry.drive_locked = await lockFile(f.id);
  return how;
}

// fingerprints.csv at the top of the Drive folder: every file, its SHA-256 and link.
export async function saveFingerprintsToDrive(files) {
  const root = await ensureFolderPath([EVIDENCE_DRIVE_ROOT]);
  await putTextFile(root, 'fingerprints.csv', fingerprintsCsv(files), 'text/csv');
}

export async function saveTakedownLogToDrive(text, day) {
  const folder = await ensureFolderPath([EVIDENCE_DRIVE_ROOT, 'Takedown log']);
  await putTextFile(folder, 'takedown-log-' + day + '.csv', text, 'text/csv');
}
