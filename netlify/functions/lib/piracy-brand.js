// Anti-piracy brand profile (2026-12-13). Everything specific to the brand
// being protected: its name, people, course titles, own channels, the LMS
// watermark in file names, default search terms, and the details that go
// into takedown and legal notices. Defaults: piracy-brand-default.json (TAAI);
// /team > Piracy > Settings saves changes in site_settings.piracy_brand,
// merged over the defaults field by field. The scanner reads the same file
// and setting (piracy-scanner/scanner.py apply_brand); evidencePrefixes()
// must stay equal to its evidence_prefixes().
import DEFAULT_BRAND from './piracy-brand-default.json' with { type: 'json' };

export const BRAND_TEXT_FIELDS = ['name', 'full_name', 'owner_name', 'owner_title', 'email', 'notice_to', 'notice_cc', 'website', 'platform_url', 'content', 'works', 'about', 'address', 'lms_name', 'legal_dept', 'legal_tagline', 'logo', 'legal_course', 'legal_course_desc', 'legal_fee'];
export const BRAND_LIST_FIELDS = ['aliases', 'people', 'context_words', 'course_titles', 'file_words', 'lms_marks', 'price_hints', 'own_channels', 'search_terms', 'other_brands', 'own_youtube', 'own_links'];

export function brandDefaults() {
  const out = {};
  for (const k of Object.keys(DEFAULT_BRAND)) if (!k.startsWith('_')) out[k] = JSON.parse(JSON.stringify(DEFAULT_BRAND[k]));
  return out;
}

const cleanList = (v, max = 200, len = 120) => (Array.isArray(v) ? v : typeof v === 'string' ? v.split('\n') : [])
  .map(x => String(x == null ? '' : x).trim().slice(0, len)).filter(Boolean).slice(0, max);
const cleanCourses = (v) => (Array.isArray(v) ? v : []).map(c => (Array.isArray(c) ? [String(c[0] || '').trim().slice(0, 300), String(c[1] || '').trim().slice(0, 120)] : null))
  .filter(c => c && c[1] && (!c[0] || /^https?:\/\//i.test(c[0]))).slice(0, 50);

// What /team may save: only known fields, trimmed. Empty means "use the default".
export function cleanBrand(input) {
  const out = {};
  if (!input || typeof input !== 'object') return out;
  for (const k of BRAND_TEXT_FIELDS) if (typeof input[k] === 'string') out[k] = input[k].trim().slice(0, k === 'works' || k === 'about' || k === 'address' ? 600 : 200);
  for (const k of BRAND_LIST_FIELDS) if (input[k] !== undefined) out[k] = cleanList(input[k]);
  if (input.courses !== undefined) out.courses = cleanCourses(input.courses);
  // Automatic jobs (2026-12-17): the daily re-check of reported links, and the
  // twice-a-day read of channels that delete their own posts.
  if (input.auto && typeof input.auto === 'object') out.auto = { recheck: input.auto.recheck !== false, purging: input.auto.purging !== false };
  if (out.own_channels) out.own_channels = out.own_channels.map(x => x.replace(/^@/, '').replace(/^https?:\/\/t\.me\//i, '').toLowerCase());
  return out;
}

// Saved profile over the defaults, field by field (an empty saved field keeps
// the default, except the address, which may be blank on purpose).
export function mergeBrand(saved) {
  const b = brandDefaults();
  const s = cleanBrand(saved);
  for (const k of BRAND_TEXT_FIELDS) if (typeof s[k] === 'string' && (s[k] || k === 'address')) b[k] = s[k];
  for (const k of BRAND_LIST_FIELDS) if (s[k] && s[k].length) b[k] = s[k];
  if (s.courses && s.courses.length) b.courses = s.courses;
  if (s.auto) b.auto = Object.assign({}, b.auto, s.auto);
  return b;
}

export async function loadBrand(supabase) {
  try {
    const { data, error } = await supabase.from('site_settings').select('piracy_brand').eq('id', 'main').maybeSingle();
    if (error) return { brand: mergeBrand(null), saved: null, ready: false };
    return { brand: mergeBrand(data && data.piracy_brand), saved: (data && data.piracy_brand) || null, ready: true };
  } catch (e) {
    return { brand: mergeBrand(null), saved: null, ready: false };
  }
}

// Reason texts that are evidence of the brand's content (not just links to
// pirates, and not LMS file names alone: many creators sell through one LMS).
export function evidencePrefixes(b) {
  return [`${b.name} in the channel`, ...b.people.map(p => `${p} in the channel`), `Posts mention ${b.name}`,
    `Sale or price post mentioning ${b.name}`, `${b.name} course or lesson titles`, `Same file as a ${b.name} file`,
    `${b.lms_name} file names with ${b.name}`, `${b.name} name or watermark in a picture`];
}

export function ownKeys(b) {
  return new Set((b.own_channels || []).map(u => 'u:' + String(u).toLowerCase().replace(/^@/, '')));
}
