// GET /api/piracy-evidence-file?id=<drive id>&exp=<unix>&sig=<hmac>[&dl=1&name=]
// (2026-12-03) Serves one piracy evidence file from Google Drive to /team, for
// previews (screenshots) and downloads. The link is made by
// team-piracy-evidence.js (admin only) and signed, expiring after an hour,
// because an <img> tag can't send the admin's login. Files over ~5 MB are not
// passed through (Netlify caps an answer at ~6 MB): those redirect to Drive,
// where the viewer must be signed into an account the folder is shared with.
import crypto from 'node:crypto';
import { evidenceFileSig, EVIDENCE_PREVIEW_MAX } from './lib/piracy-evidence.js';
import { driveConfigured, fileInfo, downloadFile } from './lib/gdrive.js';

export async function handler(event) {
  const q = event.queryStringParameters || {};
  const id = String(q.id || ''), exp = Number(q.exp), dl = q.dl === '1';
  const good = /^[\w-]{10,100}$/.test(id) && exp > Date.now() / 1000 && typeof q.sig === 'string' &&
    q.sig.length === 40 && crypto.timingSafeEqual(Buffer.from(q.sig), Buffer.from(evidenceFileSig(id, exp, dl)));
  if (!good) return { statusCode: 403, body: 'This link has expired. Reload /team.' };
  if (!driveConfigured()) return { statusCode: 503, body: 'Google Drive is not connected on the server.' };
  try {
    const info = await fileInfo(id);
    const drive = info.webViewLink || 'https://drive.google.com/file/d/' + id + '/view';
    if (info.trashed || Number(info.size) > EVIDENCE_PREVIEW_MAX) return { statusCode: 302, headers: { Location: drive }, body: '' };
    const { buf, type } = await downloadFile(id);
    const name = String(q.name || info.name || 'evidence').replace(/[^\w.() -]/g, '_');
    return {
      statusCode: 200,
      headers: Object.assign({
        'Content-Type': info.mimeType || type,
        'Cache-Control': 'private, max-age=3600',
        'X-Robots-Tag': 'noindex',
      }, dl ? { 'Content-Disposition': 'attachment; filename="' + name + '"' } : {}),
      isBase64Encoded: true,
      body: buf.toString('base64'),
    };
  } catch (e) {
    return { statusCode: 502, body: 'Could not read the file from Google Drive: ' + e.message };
  }
}
