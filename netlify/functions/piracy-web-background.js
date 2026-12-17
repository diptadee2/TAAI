// Netlify Background Function (2026-12-17): /team > Piracy > "Search the web"
// starts it (team-piracy.js action web_search) and gets an immediate 202; the
// run (three Claude web-search calls, usually 20 to 60 seconds) saves its finds
// in piracy_web_finds and its report in site_settings.piracy_health.web, which
// the page polls. Internal only: same shared-secret check as the other
// background functions.
import { getSupabase } from './lib/supabase.js';
import { loadBrand } from './lib/piracy-brand.js';
import { runWebSearch } from './lib/piracy-web.js';
import { saveHealth } from './lib/piracy-health.js';

export async function handler(event) {
  if (event.httpMethod !== 'POST') return { statusCode: 405, body: '' };
  const secret = event.headers['x-internal-secret'] || event.headers['X-Internal-Secret'];
  if (!process.env.SUPABASE_SERVICE_KEY || secret !== process.env.SUPABASE_SERVICE_KEY) return { statusCode: 200, body: '' };
  let body = {};
  try { body = JSON.parse(event.body || '{}'); } catch { /* ignore */ }
  const s = getSupabase();
  try {
    const { brand } = await loadBrand(s);
    await runWebSearch(s, brand, { actor: String(body.actor || 'team').slice(0, 200) });
  } catch (e) {
    console.error('piracy-web-background', e);
    await saveHealth(s, 'web', { at: new Date().toISOString(), ok: false, why: String(e.message || e).slice(0, 300) }).catch(() => {});
  }
  return { statusCode: 200, body: '' };
}
