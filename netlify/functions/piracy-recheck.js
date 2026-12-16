// Automatic re-checks of reported links (2026-12-17, user picked "scheduled
// re-checks" from the robustness list). Runs once a day (netlify.toml). Only
// links we already reported and that aren't removed: each is checked 3, 7, 14
// and 30 days after its last notice, then every 14 days while it stays up. A
// still-up link then shows under Follow up as before. No scanning, no Telegram
// account: the same public-page checks as the "Still up?" button (Telegram by
// permanent channel ID, other platforms by their page).
//
// Off switch: /team > Piracy > Settings ("Check reported links by themselves"),
// saved in the brand profile as auto.recheck. Last run is written to
// site_settings.piracy_health.recheck (best effort, needs that column).
import { getSupabase, fetchAllRows, todayIST } from './lib/supabase.js';
import { PIRACY_TABLE, checkPiracyLinks, tgLinkType } from './lib/piracy.js';
import { verifyPiracyLinks } from './lib/piracy-verify.js';
import { loadBrand } from './lib/piracy-brand.js';
import { piracyAudit } from './lib/piracy-audit.js';
import { saveHealth } from './lib/piracy-health.js';

const MILESTONES = [3, 7, 14, 30];
const AFTER_EVERY = 14;
const MAX_LINKS = 60;
const BUDGET_MS = 15000;   // scheduled functions get 30 s; a check started late can take 6 s more

const dayMs = 86400000;
const dateMs = d => Date.parse(d + 'T00:00:00Z');

// The check point a link is due for now, as an IST date, or null.
export function dueSince(row, today = todayIST()) {
  if (!row.last_reported_on || !['up', 'reported', 'unchecked'].includes(row.status || 'unchecked')) return null;
  const age = Math.round((dateMs(today) - dateMs(row.last_reported_on)) / dayMs);
  if (age < MILESTONES[0]) return null;
  let m = MILESTONES.filter(x => x <= age).pop();
  if (age > 30) m = 30 + AFTER_EVERY * Math.floor((age - 30) / AFTER_EVERY);
  const point = new Date(dateMs(row.last_reported_on) + m * dayMs).toISOString().slice(0, 10);
  const checked = row.checked_at ? new Date(row.checked_at).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }) : null;
  return !checked || checked < point ? point : null;
}

export async function handler() {
  const s = getSupabase();
  const started = Date.now();
  const { brand } = await loadBrand(s);
  if (brand.auto && brand.auto.recheck === false) {
    await saveHealth(s, 'recheck', { at: new Date().toISOString(), off: true });
    return { statusCode: 200, body: 'automatic re-checks are switched off' };
  }
  const rows = await fetchAllRows(() => s.from(PIRACY_TABLE).select('id, link, status, last_reported_on, checked_at').neq('status', 'removed'));
  // Links into private channels (t.me/c/...) can't be read from outside.
  const due = rows.filter(r => tgLinkType(r.link) !== 'private').map(r => ({ r, point: dueSince(r) })).filter(x => x.point)
    .sort((a, b) => (a.r.checked_at || '').localeCompare(b.r.checked_at || ''))
    .slice(0, MAX_LINKS).map(x => x.r);
  const tg = due.filter(r => /^https:\/\/t\.me\//.test(r.link)).map(r => r.id);
  const other = due.filter(r => !/^https:\/\/t\.me\//.test(r.link)).map(r => r.id);

  const [v, o] = await Promise.all([
    tg.length ? verifyPiracyLinks(s, tg, { budgetMs: BUDGET_MS, concurrency: 5 }) : { results: [], unchecked: [] },
    other.length ? checkPiracyLinks(s, { ids: other, concurrency: 4, budgetMs: BUDGET_MS - 4000 }) : { checked: 0, removed: 0, up: 0 },
  ]);

  // History rows, like the "Still up?" button keeps (best effort).
  const now = new Date().toISOString();
  const hist = v.results.filter(x => x.status).map(x => ({ link: x.link, status: x.status, note: x.note, checked_at: now, checked_by: 'automatic' }));
  if (hist.length) { const { error } = await s.from('piracy_link_checks').insert(hist); if (error) console.error('check history not saved:', error.message); }

  const tally = { due: due.length, checked: v.results.length + (o.checked || 0), up: 0, removed: o.removed || 0, other: o.checked || 0, left: v.unchecked.length + (o.skipped || 0) };
  v.results.forEach(x => { if (x.status === 'up') tally.up++; if (x.status === 'removed') tally.removed++; });
  tally.up += o.up || 0;
  await saveHealth(s, 'recheck', { at: now, ...tally, ms: Date.now() - started });
  if (tally.checked) await piracyAudit(s, 'automatic re-check', 'links_checked', tally.checked + ' links', { automatic: true, ...tally });
  return { statusCode: 200, body: JSON.stringify(tally) };
}
