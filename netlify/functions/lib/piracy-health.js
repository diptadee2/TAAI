// Piracy system health (2026-12-17): site_settings.piracy_health, one small
// JSON object written by the jobs that run without anyone watching:
//   scan:    { ok, at, by, why? }  the scanner's last run (scanner.py writes it)
//   recheck: { at, due, checked, up, removed, left, off? }  piracy-recheck.js
// /team > Piracy > Overview turns it into warnings. Needs the column (SQL at
// the end of supabase/schema.sql); until then nothing is saved and nothing
// breaks.
export async function loadHealth(supabase) {
  try {
    const { data, error } = await supabase.from('site_settings').select('piracy_health').eq('id', 'main').maybeSingle();
    if (error) return { health: null, ready: false };
    return { health: (data && data.piracy_health) || {}, ready: true };
  } catch (e) { return { health: null, ready: false }; }
}

export async function saveHealth(supabase, key, value) {
  const { health, ready } = await loadHealth(supabase);
  if (!ready) return false;
  const next = Object.assign({}, health, { [key]: value });
  const { error } = await supabase.from('site_settings').update({ piracy_health: next }).eq('id', 'main');
  if (error) console.error('piracy health not saved:', error.message);
  return !error;
}
