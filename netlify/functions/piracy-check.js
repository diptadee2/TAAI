// Daily check of every reported Telegram link (2026-11-12, cron in
// netlify.toml). Updates piracy_reports.status from Telegram's public pages;
// the weekly 'piracy_status' scheduled post reads the results. Skips quietly
// until the piracy_reports table exists.
import { getSupabase, json } from './lib/supabase.js';
import { checkPiracyLinks } from './lib/piracy.js';
import { checkCloudLinks } from './lib/piracy-cloud.js';

// Cloud links (Drive, Mega...) found by the scanner are checked with whatever
// time is left (2026-12-13), newest first; the rest wait for the next day or
// for "Check cloud links" in /team.
export async function handler() {
  const started = Date.now();
  const supabase = getSupabase();
  let result;
  try {
    result = await checkPiracyLinks(supabase, { concurrency: 8, budgetMs: 22000 });
  } catch (e) {
    return json(200, { skipped: e.message });
  }
  const left = 27000 - (Date.now() - started);
  if (left >= 6000) {
    try { result.cloud = summarizeCloud(await checkCloudLinks(supabase, { budgetMs: left, actor: 'daily check' })); }
    catch (e) { result.cloud = { skipped: e.message }; }
  }
  return json(200, result);
}

const summarizeCloud = (r) => ({ checked: r.checked, total: r.total, up: r.up, removed: r.removed, unchecked: r.unchecked, error: r.error });
