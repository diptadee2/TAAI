// /team permissions by login email (2026-12-09).
//
// Every /team function still needs the Netlify Identity "admin" role first
// (requireAdmin). On top of that each function belongs to one or more
// sections (TEAM_SECTIONS), and requireSection() checks the person's email:
//   - an owner (OWNER_HASHES or the TEAM_OWNER_EMAILS env var) sees everything
//     and is the only one who can change access;
//   - someone listed in site_settings.team_access ({email: [section, ...]})
//     sees only those sections;
//   - anyone not listed keeps full access ("keep full access until set").
// If the team_access column doesn't exist yet, everyone keeps full access.
import crypto from 'crypto';
import { requireAdmin, json, getSupabase } from './supabase.js';

export const TEAM_SECTIONS = [
  ['students', 'Students'], ['schedule', 'Schedule'], ['batches', 'Batches'], ['challenge', 'Challenge'],
  ['pricing', 'Pricing'], ['resources', 'Notes & lectures'], ['settings', 'Site settings'],
  ['announcements', 'Announcements'], ['day-card', 'Day card'], ['offer-poster', 'Offer poster'], ['club-winner', '2 AM winner'],
  ['competitors', 'Competitors'], ['piracy', 'Piracy'],
];
export const SECTION_KEYS = TEAM_SECTIONS.map(s => s[0]);

// SHA-256 of owner emails (lowercased), so the public repo doesn't hold them.
const OWNER_HASHES = new Set([
  '079d22295f1218b60d454a125d77ba80de1f525968b6211fc78fd336cf6a77b6',
]);
const hash = e => crypto.createHash('sha256').update(String(e || '').trim().toLowerCase()).digest('hex');

export function isOwner(email) {
  if (!email) return false;
  if (OWNER_HASHES.has(hash(email))) return true;
  const extra = String(process.env.TEAM_OWNER_EMAILS || '').toLowerCase().split(/[\s,]+/).filter(Boolean);
  return extra.includes(String(email).trim().toLowerCase());
}

let cache = null, cacheAt = 0;
export function clearAccessCache() { cache = null; cacheAt = 0; }
export async function getAccessMap(supabase) {
  if (cache && Date.now() - cacheAt < 60000) return cache;
  try {
    const { data, error } = await (supabase || getSupabase()).from('site_settings').select('team_access').eq('id', 'main').maybeSingle();
    if (error) throw error;
    cache = { ready: true, map: (data && data.team_access) || {} };
  } catch (e) {
    cache = { ready: false, map: {} };
  }
  cacheAt = Date.now();
  return cache;
}

// What this person may see: { email, owner, sections: [...], limited }.
export async function accessFor(user, supabase) {
  const email = String((user && user.email) || '').trim().toLowerCase();
  if (process.env.NETLIFY_DEV === 'true' || isOwner(email)) return { email, owner: true, sections: SECTION_KEYS.slice(), limited: false };
  const { map } = await getAccessMap(supabase);
  const list = map[email];
  if (!Array.isArray(list)) return { email, owner: false, sections: SECTION_KEYS.slice(), limited: false };
  return { email, owner: false, sections: list.filter(s => SECTION_KEYS.includes(s)), limited: true };
}

// requireAdmin + "may this person use any of these sections?"
export async function requireSection(context, sections) {
  const auth = requireAdmin(context);
  if (!auth.authorized) return auth;
  const acc = await accessFor(auth.user);
  const need = Array.isArray(sections) ? sections : [sections];
  if (need.includes('owner') ? !acc.owner : !need.some(s => acc.sections.includes(s))) {
    return { authorized: false, response: json(403, { error: "You don't have access to this part of the team page. Ask the owner to give it to you." }) };
  }
  return { authorized: true, user: auth.user, access: acc };
}
