// Google Drive helper for the piracy evidence (2026-12-03). Used by the upload
// scripts on the laptop and by Netlify functions (/team previews read files
// back through it). Uses the owner's own
// Google account through OAuth with the "drive.file" permission: the script
// can only see and change files it created itself, nothing else in the Drive.
//
// .env needs GDRIVE_CLIENT_ID, GDRIVE_CLIENT_SECRET (a "Desktop app" OAuth
// client) and GDRIVE_REFRESH_TOKEN (written by scripts/gdrive-login.mjs).
// No npm packages: plain fetch against the Drive REST API.

export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
const FOLDER = 'application/vnd.google-apps.folder';
const CHUNK = 8 * 1024 * 1024; // must be a multiple of 256 KB

export function driveConfigured() {
  return !!(process.env.GDRIVE_CLIENT_ID && process.env.GDRIVE_CLIENT_SECRET && process.env.GDRIVE_REFRESH_TOKEN);
}

let token = null, tokenUntil = 0;
async function accessToken() {
  if (token && Date.now() < tokenUntil - 60000) return token;
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: process.env.GDRIVE_CLIENT_ID,
      client_secret: process.env.GDRIVE_CLIENT_SECRET,
      refresh_token: process.env.GDRIVE_REFRESH_TOKEN,
      grant_type: 'refresh_token',
    }),
  });
  const j = await r.json();
  if (!r.ok) {
    throw new Error('Google sign-in failed (' + (j.error || r.status) + '). Run: node --env-file=.env scripts/gdrive-login.mjs');
  }
  token = j.access_token; tokenUntil = Date.now() + (j.expires_in || 3600) * 1000;
  return token;
}

async function api(method, url, body) {
  const r = await fetch(url, {
    method,
    headers: Object.assign({ Authorization: 'Bearer ' + await accessToken() }, body ? { 'Content-Type': 'application/json' } : {}),
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = r.status === 204 ? {} : await r.json().catch(() => ({}));
  if (!r.ok) throw new Error('Drive ' + method + ' failed: ' + ((j.error && j.error.message) || r.status));
  return j;
}

const q = s => "'" + String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'";

// Finds a child by exact name (only files this app created are visible).
export async function findChild(parentId, name, folder = false) {
  const query = 'name = ' + q(name) + ' and ' + q(parentId) + ' in parents and trashed = false' +
    (folder ? " and mimeType = '" + FOLDER + "'" : " and mimeType != '" + FOLDER + "'");
  const j = await api('GET', API + '/files?' + new URLSearchParams({ q: query, fields: 'files(id,name,size,sha256Checksum,webViewLink)', pageSize: '10' }));
  return (j.files || [])[0] || null;
}

const folderCache = new Map();
// Returns the id of folder a/b/c under "My Drive", creating missing parts.
export async function ensureFolderPath(parts) {
  let parent = 'root', key = '';
  for (const name of parts) {
    key += '/' + name;
    if (folderCache.has(key)) { parent = folderCache.get(key); continue; }
    let f = await findChild(parent, name, true);
    if (!f) f = await api('POST', API + '/files?fields=id', { name, mimeType: FOLDER, parents: [parent] });
    folderCache.set(key, f.id);
    parent = f.id;
  }
  return parent;
}

// Resumable upload of a Buffer. Returns { id, webViewLink, sha256Checksum, size }.
export async function uploadFile(buf, { name, parentId, type, description }) {
  const start = await fetch(UPLOAD + '?uploadType=resumable&fields=id,webViewLink,sha256Checksum,size', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + await accessToken(),
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Upload-Content-Type': type || 'application/octet-stream',
      'X-Upload-Content-Length': String(buf.length),
    },
    body: JSON.stringify({ name, parents: [parentId], description: description || undefined }),
  });
  if (!start.ok) throw new Error('Drive upload could not start: ' + start.status + ' ' + (await start.text()).slice(0, 200));
  const session = start.headers.get('location');
  const done = r => r.status === 200 || r.status === 201;
  const nextOffset = (r, fallback) => { const rg = r.headers.get('range'); return rg ? Number(rg.split('-')[1]) + 1 : fallback; };
  let offset = 0, fails = 0;
  while (true) {
    const end = Math.min(offset + CHUNK, buf.length);
    let r = null;
    try {
      r = await fetch(session, {
        method: 'PUT', redirect: 'manual',
        headers: { 'Content-Length': String(end - offset), 'Content-Range': 'bytes ' + offset + '-' + (end - 1) + '/' + buf.length },
        body: buf.subarray(offset, end),
      });
    } catch (e) { r = null; }
    if (r && done(r)) return r.json();
    if (r && r.status === 308) { offset = nextOffset(r, end); fails = 0; continue; }
    if (r && r.status < 500) throw new Error('Drive upload failed: ' + r.status + ' ' + (await r.text()).slice(0, 200));
    // Network error or 5xx: wait, ask Drive how much arrived, carry on from there.
    if (++fails > 5) throw new Error('Drive upload failed after retries' + (r ? ': ' + r.status : ''));
    await new Promise(res => setTimeout(res, 1000 * 2 ** fails));
    const st = await fetch(session, { method: 'PUT', redirect: 'manual', headers: { 'Content-Length': '0', 'Content-Range': 'bytes */' + buf.length } });
    if (done(st)) return st.json();
    offset = st.status === 308 ? nextOffset(st, 0) : 0;
  }
}

// Marks a file read-only in Drive (Drive's "content restriction"), so its
// contents can't be edited by mistake. The owner can lift it, so this is a
// guard, not proof; the SHA-256 fingerprint is the proof.
export async function lockFile(id) {
  try {
    await api('PATCH', API + '/files/' + id + '?fields=id', { contentRestrictions: [{ readOnly: true, reason: 'Piracy evidence, keep unchanged' }] });
    return true;
  } catch (e) { return false; }
}

// Reads a file's metadata (id, name, size, sha256Checksum, mimeType, webViewLink).
export async function fileInfo(id) {
  return api('GET', API + '/files/' + encodeURIComponent(id) + '?fields=id,name,size,sha256Checksum,mimeType,webViewLink,trashed');
}

// Downloads a file's bytes. Returns { buf, type }.
export async function downloadFile(id) {
  const r = await fetch(API + '/files/' + encodeURIComponent(id) + '?alt=media', { headers: { Authorization: 'Bearer ' + await accessToken() } });
  if (!r.ok) throw new Error('Drive download failed: ' + r.status);
  return { buf: Buffer.from(await r.arrayBuffer()), type: r.headers.get('content-type') || 'application/octet-stream' };
}

// Creates a small file, or replaces the contents of an existing one with the
// same name in that folder (used for the fingerprint list and the takedown
// log, which are meant to change; evidence files themselves never use this).
export async function putTextFile(parentId, name, text, type = 'text/plain') {
  const existing = await findChild(parentId, name);
  const buf = Buffer.from(text, 'utf8');
  if (!existing) return uploadFile(buf, { name, parentId, type });
  const r = await fetch(UPLOAD + '/' + existing.id + '?uploadType=media&fields=id,webViewLink', {
    method: 'PATCH', headers: { Authorization: 'Bearer ' + await accessToken(), 'Content-Type': type }, body: buf,
  });
  if (!r.ok) throw new Error('Drive update failed: ' + r.status);
  return r.json();
}
