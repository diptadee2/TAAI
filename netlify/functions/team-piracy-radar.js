// /team > Piracy > Review > This week (2026-12-13). Section 'piracy'. Read only.
// GET /api/team-piracy-radar -> {
//   ready,                    // false until the radar SQL (piracy_watch ...) has been run
//   run: { ran_at, duration_s, candidates, lookups, report },   // the last scan and its report
//   watch: { counts, due: [...] },   // watch list: due and overdue channels
//   changes: [...],           // renames, username changes, member jumps, admins, bots (30 days)
//   payments: [...],          // UPI ids, phones, emails, payment pages seen in pirate posts
//   reuploads: [...],         // reported channels that posted brand files after the notice
//   week: { ... }             // the weekly summary (last 7 days)
// }
// Only fetched when someone opens Review > This week.
import { getSupabase, json, fetchAllRows } from './lib/supabase.js';
import { requireSection } from './lib/team-access.js';
import { identityOf } from './lib/piracy-reupload.js';

const keyOfLink = (l) => { const id = identityOf(l); return id && id.startsWith('c:') ? 'tg:' + id.slice(2) : id; };
const DAY = 86400000;
// The IST calendar date of a timestamp.
const istDate = (ts) => new Date(new Date(ts).getTime() + 5.5 * 3600000).toISOString().slice(0, 10);
const missingTable = (e) => /relation .* does not exist|Could not find the table|schema cache|column .* does not exist/i.test((e && e.message) || '');

async function rows(build) {
  try { return await fetchAllRows(build); } catch (e) { if (missingTable(e)) return null; throw e; }
}

export async function handler(event, context) {
  const auth = await requireSection(context, 'piracy');
  if (!auth.authorized) return auth.response;
  if (event.httpMethod !== 'GET') return json(405, { error: 'method not allowed' });
  const s = getSupabase();
  const now = Date.now();
  const weekAgo = new Date(now - 7 * DAY).toISOString();
  const monthAgo = new Date(now - 30 * DAY).toISOString();
  try {
    let run = null;
    {
      // The latest real scan: skip the twice-a-day quick reads (2026-12-17) by
      // their small id list first, so only one full report is downloaded.
      const ids = await s.from('piracy_scan_runs').select('id, quick:report->purging->only').order('ran_at', { ascending: false }).limit(10);
      const pick = !ids.error ? (ids.data || []).find(x => x.quick !== true) : null;
      let q = s.from('piracy_scan_runs').select('id, ran_at, duration_s, candidates, lookups, report');
      q = pick ? q.eq('id', pick.id) : q.order('ran_at', { ascending: false }).limit(1);
      const { data, error } = await q;
      if (error && !missingTable(error)) throw error;
      if (error) {
        const r2 = await s.from('piracy_scan_runs').select('id, ran_at, duration_s, candidates, lookups').order('ran_at', { ascending: false }).limit(1);
        run = (r2.data || [])[0] || null;
      } else run = (data || [])[0] || null;
    }
    const [watch, changes, payments, reports, captures, cands, checks, runsWeek] = await Promise.all([
      rows(() => s.from('piracy_watch').select('key, link, title, username, kind, priority, every_days, reason, status, last_read_at, next_due_at, quiet_reads, last_new_posts, last_brand_posts, last_subscribers').order('key')),
      rows(() => s.from('piracy_changes').select('id, key, link, title, field, old, new, at').gte('at', monthAgo).order('at', { ascending: false })),
      rows(() => s.from('piracy_payments').select('value, kind, from_qr, channels, sample_post, context, seen_count, first_seen_at, last_seen_at').order('last_seen_at', { ascending: false })),
      rows(() => s.from('piracy_reports').select('link, status, channel_name, first_reported_on, removed_on').order('link')),
      rows(() => s.from('piracy_captures').select('post_link, channel_key, channel_link, channel_title, posted_at, file_name').order('post_link')),
      rows(() => s.from('piracy_candidates').select('id, link, title, status, score, reasons, first_seen_at, action_by, action_at, action_note').order('link')),
      rows(() => s.from('piracy_link_checks').select('link, status, checked_at').gte('checked_at', weekAgo).order('checked_at', { ascending: false })),
      rows(() => s.from('piracy_scan_runs').select('id, ran_at').gte('ran_at', weekAgo).order('ran_at')),
    ]);
    const ready = watch !== null && changes !== null && payments !== null;

    // Watch list: due now, most overdue first.
    const counts = { high: 0, normal: 0, low: 0, gone: 0, paused: 0, total: 0 };
    const due = [];
    for (const w of watch || []) {
      counts.total++;
      if (w.status !== 'active') { counts[w.status] = (counts[w.status] || 0) + 1; continue; }
      counts[w.priority] = (counts[w.priority] || 0) + 1;
      const nd = w.next_due_at ? Date.parse(w.next_due_at) : 0;
      if (nd <= now) due.push(Object.assign({}, w, { late_days: nd ? Math.floor((now - nd) / DAY) : null }));
    }
    const rank = { high: 0, normal: 1, low: 2 };
    due.sort((a, b) => rank[a.priority] - rank[b.priority] || (b.late_days || 0) - (a.late_days || 0));
    const overdue = due.filter(d => (d.late_days || 0) >= 1);

    // Re-uploads after a takedown notice: brand posts dated after the
    // channel was first reported (piracy_captures keeps every brand post the
    // scanner saw in a known pirate channel, with its date).
    const reported = new Map();
    for (const r of reports || []) {
      const k = keyOfLink(r.link);
      if (!k || !r.first_reported_on) continue;
      const x = reported.get(k);
      if (!x || r.first_reported_on < x.first) reported.set(k, { first: r.first_reported_on, name: r.channel_name, status: r.status, removed: r.removed_on, link: r.link });
    }
    const byChan = new Map();
    for (const c of captures || []) {
      if (!c.posted_at) continue;
      const k = c.channel_key || keyOfLink(c.channel_link);
      const rep = reported.get(k) || reported.get(keyOfLink(c.channel_link));
      if (!rep) continue;
      const d = istDate(c.posted_at);
      if (d <= rep.first) continue;
      if (!byChan.has(k)) byChan.set(k, { key: k, link: c.channel_link, title: c.channel_title || rep.name, reported_on: rep.first, status: rep.status, dates: new Set(), posts: 0, recent: 0, sample: c.post_link });
      const x = byChan.get(k);
      x.dates.add(d); x.posts++;
      if (c.posted_at >= weekAgo) x.recent++;
    }
    const reuploads = [...byChan.values()].map(x => Object.assign(x, { dates: [...x.dates].sort() }))
      .sort((a, b) => b.recent - a.recent || b.dates[b.dates.length - 1].localeCompare(a.dates[a.dates.length - 1]));

    // Links still up: the latest check of each link in the last 7 days.
    const latest = new Map();
    for (const c of checks || []) if (!latest.has(c.link)) latest.set(c.link, c);
    const stillUp = [...latest.values()].filter(c => c.status === 'up');

    const newFinds = (cands || []).filter(c => c.first_seen_at >= weekAgo).sort((a, b) => (b.score || 0) - (a.score || 0));
    const auto = (cands || []).filter(c => c.action_by === 'scanner' && c.action_at >= weekAgo);
    const week = {
      scans: (runsWeek || []).length,
      new_finds: newFinds.length, top_finds: newFinds.slice(0, 8).map(c => ({ id: c.id, link: c.link, title: c.title, score: c.score, status: c.status })),
      reuploads: reuploads.filter(x => x.recent).length,
      still_up: stillUp.length, still_up_tg: stillUp.filter(c => /t\.me\//.test(c.link)).length,
      new_payments: (payments || []).filter(p => p.first_seen_at >= weekAgo).length,
      changes: (changes || []).filter(c => c.at >= weekAgo).length,
      overdue: overdue.length,
      set_aside: auto.filter(c => c.status === 'aside').length,
      held: auto.filter(c => c.status === 'hold').length,
    };
    return json(200, {
      ready, run, week,
      watch: { counts, due: due.slice(0, 200), overdue: overdue.length },
      changes: (changes || []).slice(0, 300),
      payments: (payments || []).slice(0, 300),
      reuploads: reuploads.slice(0, 100),
      still_up: stillUp.slice(0, 100),
      auto: auto.slice(0, 100).map(c => ({ id: c.id, link: c.link, title: c.title, status: c.status, note: c.action_note, at: c.action_at })),
    });
  } catch (e) {
    return json(500, { error: e.message });
  }
}
