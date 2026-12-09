// GET /api/site-settings       -> { row: { id, hide_financial_assistance, updated_at } }
// PUT /api/site-settings  {...} -> updates whichever known toggle fields are
//                                  present in the body, returns the updated row
//
// Backs /team's Site data > Settings sub-tab — role-gated (see requireAdmin
// in lib/supabase.js), same shape as site-pricing.js/site-notes.js/
// site-lectures.js. Unlike those three, this isn't a list of rows — it's
// one fixed settings row (id='main', see schema.sql), read publicly (no
// auth) via the separate site-settings-public.js for the live page.
import { getSupabase, json, requireAdmin, fetchScheduleRunout } from './lib/supabase.js';
import { requireSection, SECTION_KEYS } from './lib/team-access.js';
import { getBatchConfig, batchTitles } from './lib/batches.js';
import { cleanMiniFlt, cleanTopStrip } from './lib/mini-flt.js';

const ROW_ID = 'main';

// Which /team section a settings save belongs to (2026-12-09 permissions):
// prompt templates to their poster, the challenge date to Challenge, the
// piracy signature/terms to Piracy, everything else to Site settings.
function settingsSections(event) {
  let b = {}; try { b = JSON.parse(event.body || '{}'); } catch {}
  const k = Object.keys(b || {});
  if (!k.length) return 'settings';
  const need = new Set(k.map(x => x === 'daycard_prompt_template' ? 'day-card'
    : (x === 'offer_prompt_template' || x === 'challenge_prompt_template') ? 'offer-poster'
    : x === 'challenge_cutoff' ? 'challenge' : /^piracy_/.test(x) ? 'piracy' : 'settings'));
  return need.size === 1 ? [...need][0] : 'owner';
}

export async function handler(event, context) {
  const auth = await requireSection(context, event.httpMethod === 'GET' ? SECTION_KEYS : settingsSections(event));
  if (!auth.authorized) return auth.response;

  const supabase = getSupabase();

  if (event.httpMethod === 'GET') {
    const { data, error } = await supabase.from('site_settings').select('*').eq('id', ROW_ID).maybeSingle();
    if (error) return json(500, { error: error.message });
    // No row yet (migration ran but the seed INSERT hasn't, or a brand
    // new table) — fall back to the column defaults rather than
    // erroring, same "never surprise the admin with an error for an
    // unconfigured toggle" reasoning this project already applies
    // elsewhere (e.g. site-pricing-public.js's empty-map fallback).
    // Each batch's last scheduled date and whether its run-out reminder is
    // switched off, for the Settings panel (best-effort).
    let scheduleRunout = [];
    try { scheduleRunout = await fetchScheduleRunout(supabase); } catch (e) { /* panel just omits it */ }
    const row = data ? Object.assign({}, data) : { id: ROW_ID, hide_financial_assistance: false, updated_at: null };
    delete row.team_access;   // who may see what: only via /api/team-access
    return json(200, { row, scheduleRunout });
  }

  if (event.httpMethod === 'PUT') {
    let body;
    try { body = JSON.parse(event.body || '{}'); } catch { return json(400, { error: 'invalid JSON' }); }

    const patch = { id: ROW_ID, updated_at: new Date().toISOString() };
    // Only ever touches a toggle whose value is genuinely present and a
    // real boolean — a missing/malformed field in the request body is
    // silently ignored rather than overwriting an existing setting with
    // something unintended.
    if (typeof body.hide_financial_assistance === 'boolean') {
      patch.hide_financial_assistance = body.hide_financial_assistance;
    }
    // The 2 AM Club banner on the tracker (2026-12-05).
    if (typeof body.club_banner_on === 'boolean') patch.club_banner_on = body.club_banner_on;
    // Day card caption prompt template (2026-10-09). An empty string means
    // "back to the built-in default" and is stored as NULL. Capped so a
    // stray paste can't bloat the settings row.
    if (typeof body.daycard_prompt_template === 'string') {
      const t = body.daycard_prompt_template.trim();
      if (t.length > 8000) return json(400, { error: 'template is too long (max 8000 characters)' });
      patch.daycard_prompt_template = t ? t : null;
    }

    // Offer poster caption prompt template (2026-10-19), same rules as the
    // Day card one: empty string = back to the built-in default.
    if (typeof body.offer_prompt_template === 'string') {
      const t = body.offer_prompt_template.trim();
      if (t.length > 8000) return json(400, { error: 'template is too long (max 8000 characters)' });
      patch.offer_prompt_template = t ? t : null;
    }

    // Challenge-registration poster caption template (2026-10-19), same rules.
    if (typeof body.challenge_prompt_template === 'string') {
      const t = body.challenge_prompt_template.trim();
      if (t.length > 8000) return json(400, { error: 'template is too long (max 8000 characters)' });
      patch.challenge_prompt_template = t ? t : null;
    }

    // Signature block at the end of piracy takedown notices (2026-11-12),
    // kept in the database so it can be changed without a deploy. Empty string = back to the default.
    if (typeof body.piracy_signature === 'string') {
      const t = body.piracy_signature.trim();
      if (t.length > 1000) return json(400, { error: 'signature is too long (max 1000 characters)' });
      patch.piracy_signature = t ? t : null;
    }

    // Piracy scanner search terms, one per line (2026-11-12). Empty = the
    // scanner's built-in list.
    if (typeof body.piracy_terms === 'string') {
      const t = body.piracy_terms.trim();
      if (t.length > 6000) return json(400, { error: 'too many search terms (max 6000 characters)' });
      patch.piracy_terms = t ? t : null;
    }

    // "100 pe 100% off" registration cutoff (2026-10-18). Empty string means
    // "back to the default" (lib/challenge.js) and is stored as NULL.
    // {batch: last schedule date} marks "no more schedule coming" for that
    // batch's current schedule; {batch: null} clears it.
    if (body.schedule_reminder_off && typeof body.schedule_reminder_off === 'object') {
      const { data: cur } = await supabase.from('site_settings').select('*').eq('id', ROW_ID).maybeSingle();
      const next = Object.assign({}, (cur && cur.schedule_reminder_off) || {});
      const titles = batchTitles(await getBatchConfig(supabase));
      for (const [b, d] of Object.entries(body.schedule_reminder_off)) {
        if (!titles[b]) continue;
        if (d === null) delete next[b];
        else if (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)) next[b] = d;
      }
      patch.schedule_reminder_off = next;
    }
    // Free Mini FLT promo (2026-11-23), see lib/mini-flt.js.
    if (body.mini_flt !== undefined) {
      const c = cleanMiniFlt(body.mini_flt);
      if (c.error) return json(400, { error: c.error });
      patch.mini_flt = c.value;
    }
    // The rolling strip at the top of the pages (2026-11-23).
    if (body.top_strip !== undefined) {
      const c = cleanTopStrip(body.top_strip);
      if (c.error) return json(400, { error: c.error });
      patch.top_strip = c.value;
    }
    if (typeof body.challenge_cutoff === 'string') {
      const c = body.challenge_cutoff.trim();
      if (c && !/^\d{4}-\d{2}-\d{2}$/.test(c)) return json(400, { error: 'cutoff must be a date (YYYY-MM-DD)' });
      patch.challenge_cutoff = c || null;
    }

    // upsert, not update-only — self-heals even if the schema
    // migration's own seed INSERT was skipped or the row was somehow
    // deleted, rather than requiring that manual step to have gone
    // exactly right first.
    const { data, error } = await supabase.from('site_settings').upsert(patch, { onConflict: 'id' }).select().maybeSingle();
    if (error) return json(500, { error: error.message });
    return json(200, { row: data });
  }

  return json(405, { error: 'method not allowed' });
}
