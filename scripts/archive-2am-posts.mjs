// Saves LinkedIn posts into the private 2 AM Club archive from this computer
// (2026-12-03). Same as "Save from LinkedIn" in /team > Marketing > 2 AM
// winner, for when LinkedIn refuses requests from Netlify's servers.
//
//   node --env-file=.env scripts/archive-2am-posts.mjs links.txt [--month=November --year=2026]
//
// links.txt: one LinkedIn post link per line (other lines are ignored).
import fs from 'node:fs';
import { getSupabase } from '../netlify/functions/lib/supabase.js';
import { driveConfigured } from '../netlify/functions/lib/gdrive.js';
import { backupClubArchiveToDrive } from '../netlify/functions/lib/club-archive-drive.js';
import { ensureBucket, readIndex, writeIndex, importLinkedInPost, isLinkedInPostUrl } from '../netlify/functions/lib/club-archive.js';

const file = process.argv.find(a => !a.startsWith('--') && a.endsWith('.txt'));
if (!file) { console.error('usage: node --env-file=.env scripts/archive-2am-posts.mjs links.txt [--month=November --year=2026]'); process.exit(1); }
const arg = k => (process.argv.find(a => a.startsWith('--' + k + '=')) || '').split('=')[1];
const links = [...new Set(fs.readFileSync(file, 'utf8').split(/\s+/).filter(isLinkedInPostUrl))];
const s = getSupabase();
await ensureBucket(s);
let ok = 0;
for (const url of links) {
  try {
    const idx = await readIndex(s);
    const r = await importLinkedInPost(s, idx, url, { month: arg('month'), year: Number(arg('year')) || undefined });
    await writeIndex(s, idx);
    ok++; console.log('saved', r.name, '·', r.pictures, 'pictures ·', r.text_chars, 'characters', r.merged ? '(updated)' : '');
  } catch (e) { console.log('FAILED', url, '·', e.message); }
}
console.log(ok + ' of ' + links.length + ' saved');
if (ok && driveConfigured()) {
  const r = await backupClubArchiveToDrive(s);
  console.log('Google Drive: ' + r.copied + ' copied, ' + r.updated + ' updated (folder "TAAI 2 AM Club Archive")');
}
