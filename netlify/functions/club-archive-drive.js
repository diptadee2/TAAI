// Daily copy of the private 2 AM Club archive into Google Drive (2026-12-03),
// so new entries saved from /team are kept in Drive too. 04:00 IST. Stops
// starting new copies after ~20s (Netlify's limit); the next run carries on.
import { getSupabase } from './lib/supabase.js';
import { driveConfigured } from './lib/gdrive.js';
import { backupClubArchiveToDrive } from './lib/club-archive-drive.js';

export async function handler() {
  if (!driveConfigured()) return { statusCode: 200, body: JSON.stringify({ skipped: 'Google Drive not set up' }) };
  try {
    const r = await backupClubArchiveToDrive(getSupabase(), { budgetMs: 20000 });
    console.log('club-archive-drive', JSON.stringify(r));
    return { statusCode: 200, body: JSON.stringify(r) };
  } catch (e) {
    console.error('club-archive-drive failed:', e.message);
    return { statusCode: 500, body: JSON.stringify({ error: e.message }) };
  }
}
