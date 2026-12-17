// /team > Piracy "Run a scan" (2026-12-15): starts the Telegram scanner on GitHub
// Actions (.github/workflows/piracy-scanner.yml) and reports how it's going.
// Scans are manual only; this is the button for it. Needs, in Netlify's
// environment, GITHUB_SCAN_TOKEN: a fine-grained GitHub token for the repo
// with "Actions: Read and write". The scan itself also needs the repository
// secrets listed in the workflow (TG_SESSION and friends).
//   GET  -> { configured, lock, runs: [...latest workflow runs], lastScan }
//   POST -> starts a run, unless one is running here or on a computer (lock).
import { getSupabase, json } from './lib/supabase.js';
import { requireSection } from './lib/team-access.js';
import { piracyAudit, actorOf } from './lib/piracy-audit.js';

const REPO = process.env.GITHUB_SCAN_REPO || 'taai2025/TAAI';
const WORKFLOW = 'piracy-scanner.yml';
const LOCK_HOURS = 3;

async function gh(path, opts = {}) {
  const res = await fetch('https://api.github.com/repos/' + REPO + path, {
    ...opts,
    headers: {
      authorization: 'Bearer ' + process.env.GITHUB_SCAN_TOKEN,
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      'user-agent': 'team-console',
      ...(opts.body ? { 'content-type': 'application/json' } : {}),
    },
  });
  const text = await res.text();
  let data = null; try { data = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
  if (!res.ok) throw new Error('GitHub said ' + res.status + (data && data.message ? ': ' + data.message : ''));
  return data;
}

async function readLock(supabase) {
  const { data, error } = await supabase.from('site_settings').select('piracy_scan_lock').eq('id', 'main').maybeSingle();
  if (error) return null;
  const l = data && data.piracy_scan_lock;
  if (!l || !l.at) return null;
  const ageH = (Date.now() - Date.parse(l.at)) / 3600000;
  return ageH < LOCK_HOURS ? { by: l.by, at: l.at } : null;
}

async function runs() {
  const d = await gh('/actions/workflows/' + WORKFLOW + '/runs?per_page=5');
  return (d.workflow_runs || []).map(r => ({ id: r.id, status: r.status, conclusion: r.conclusion, event: r.event, created_at: r.created_at, updated_at: r.updated_at, url: r.html_url }));
}

export async function handler(event, context) {
  const auth = await requireSection(context, 'piracy');
  if (!auth.authorized) return auth.response;
  const supabase = getSupabase();
  const configured = !!process.env.GITHUB_SCAN_TOKEN;

  if (event.httpMethod === 'GET') {
    const [lock, last] = await Promise.all([
      readLock(supabase),
      // The latest real scan, not the twice-a-day quick read (2026-12-17).
      supabase.from('piracy_scan_runs').select('ran_at, candidates, duration_s, quick:report->purging->only').order('ran_at', { ascending: false }).limit(6)
        .then(r => r.error ? supabase.from('piracy_scan_runs').select('ran_at, candidates, duration_s').order('ran_at', { ascending: false }).limit(1) : r)
        .then(r => ({ data: (r.data || []).find(x => x.quick !== true) || null, error: r.error })),
    ]);
    let list = [], ghError = null;
    if (configured) { try { list = await runs(); } catch (e) { ghError = e.message; } }
    return json(200, { configured, lock, runs: list, ghError, lastScan: (last && last.data) || null });
  }

  if (event.httpMethod === 'POST') {
    if (!configured) return json(409, { error: 'Scans from /team are not set up: add GITHUB_SCAN_TOKEN in Netlify (see team-piracy-scan.js).' });
    const lock = await readLock(supabase);
    if (lock) return json(409, { error: 'A scan is already running (started on ' + lock.by + '). Wait for it to finish.' });
    try {
      const active = (await runs()).filter(r => r.status !== 'completed');
      if (active.length) return json(409, { error: 'A scan is already queued or running on GitHub.' });
      await gh('/actions/workflows/' + WORKFLOW + '/dispatches', { method: 'POST', body: JSON.stringify({ ref: 'master' }) });
      await piracyAudit(supabase, actorOf(auth), 'scan_started', 'Telegram scanner on GitHub', {});
      return json(200, { started: true });
    } catch (e) { return json(502, { error: e.message }); }
  }
  return json(405, { error: 'method not allowed' });
}
