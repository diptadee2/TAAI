// Copies the private 2 AM Club archive into Google Drive (2026-12-03):
//   node --env-file=.env scripts/backup-2am-archive-to-drive.mjs
// Same as the daily club-archive-drive scheduled function. Safe to re-run.
import { getSupabase } from '../netlify/functions/lib/supabase.js';
import { driveConfigured } from '../netlify/functions/lib/gdrive.js';
import { backupClubArchiveToDrive, CLUB_DRIVE_ROOT } from '../netlify/functions/lib/club-archive-drive.js';

if (!driveConfigured()) { console.error('Google Drive is not set up (GDRIVE_* in .env).'); process.exit(1); }
const r = await backupClubArchiveToDrive(getSupabase(), { log: console.log });
console.log('done: ' + r.copied + ' copied, ' + r.updated + ' updated, ' + r.same + ' already in Drive, of ' + r.files + ' files. Folder: "' + CLUB_DRIVE_ROOT + '"');
if (r.conflicts.length) console.log('a different file with the same name is already in Drive, left alone:\n  ' + r.conflicts.join('\n  '));
