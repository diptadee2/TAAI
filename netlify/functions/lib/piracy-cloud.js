// Cloud links still up? (2026-12-13). The scanner saves Google Drive, Mega,
// TeraBox... links found in pirate posts (piracy_cloud_links). This checks
// each one from the outside, without signing in, and keeps every result in
// piracy_link_checks (same history as Telegram links). A link found removed
// is marked 'removed' in piracy_cloud_links if it was 'new' or 'reported'.
//
// What each service shows (checked with made-up links, 2026-12-13):
//   Google Drive: 404 once deleted; the file's own page ("<name> - Google
//     Drive") while it's shared; a sign-in page when access was restricted.
//   Mega: its public API answers -9 (not found) or -16 (blocked, a takedown).
//   MediaFire: redirects to error.php. Dropbox: an "Error" page.
//   pixeldrain: its API answers 404, or lists an abuse_type once removed.
//   TeraBox and the rest: no reliable public signal: "can't confirm".
// Statuses: up | removed | unchecked | error.

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';

async function get(url, timeoutMs, opts = {}) {
  const res = await fetch(url, Object.assign({ redirect: 'follow', headers: { 'user-agent': UA, 'accept-language': 'en' }, signal: AbortSignal.timeout(timeoutMs) }, opts));
  const text = await res.text();
  return { status: res.status, url: res.url, text };
}
const titleOf = (t) => ((t.match(/<title>([^<]*)<\/title>/i) || [])[1] || '').trim();

function megaTarget(url) {
  let m = url.match(/mega\.(?:nz|co\.nz)\/(file|folder)\/([\w-]{8,})/i);
  if (m) return { kind: m[1].toLowerCase(), id: m[2] };
  m = url.match(/mega\.(?:nz|co\.nz)\/#(F?)!([\w-]{8,})/i);
  if (m) return { kind: m[1] ? 'folder' : 'file', id: m[2] };
  return null;
}

async function checkOnce(url, timeoutMs) {
  const host = (url.match(/^https?:\/\/([^/]+)/i) || [])[1] || '';
  const h = host.toLowerCase().replace(/^www\./, '');
  if (/mega\.(nz|co\.nz)$/.test(h)) {
    const t = megaTarget(url);
    if (!t) return { status: 'unchecked', note: 'Mega link in an unknown format' };
    const body = t.kind === 'file' ? [{ a: 'g', p: t.id }] : [{ a: 'f', c: 1, r: 1, ca: 1 }];
    const res = await fetch('https://g.api.mega.co.nz/cs?id=' + Date.now() + (t.kind === 'folder' ? '&n=' + t.id : ''), { method: 'POST', body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
    const raw = (await res.text()).trim();
    let v; try { v = JSON.parse(raw); } catch (e) { return { status: 'error', note: 'Mega gave an unexpected answer' }; }
    const code = typeof v === 'number' ? v : Array.isArray(v) && typeof v[0] === 'number' ? v[0] : null;
    if (code === -9 || code === -2) return { status: 'removed', note: 'Mega: not found (deleted)' };
    if (code === -16) return { status: 'removed', note: 'Mega: blocked (taken down)' };
    if (code === -3 || code === -4 || code === -6) return { status: 'error', note: 'Mega is busy, try again later' };
    if (code !== null) return { status: 'unchecked', note: 'Mega answered ' + code };
    return { status: 'up', note: t.kind === 'folder' ? 'Mega folder still shared' : 'Mega file still shared' };
  }
  if (/pixeldrain\.com$/.test(h)) {
    const id = (url.match(/pixeldrain\.com\/(?:u|api\/file)\/([\w-]+)/i) || [])[1];
    if (!id) return { status: 'unchecked', note: 'pixeldrain link in an unknown format' };
    const r = await get('https://pixeldrain.com/api/file/' + id + '/info', timeoutMs);
    if (r.status === 404) return { status: 'removed', note: 'pixeldrain: not found' };
    try { const j = JSON.parse(r.text); if (j.abuse_type) return { status: 'removed', note: 'pixeldrain: removed (' + j.abuse_type + ')' }; if (j.id) return { status: 'up', note: 'pixeldrain file still shared' }; } catch (e) { /* below */ }
    return { status: 'unchecked', note: 'pixeldrain answered ' + r.status };
  }
  if (/(^|\.)drive\.google\.com$|(^|\.)docs\.google\.com$/.test(h)) {
    const r = await get(url, timeoutMs);
    if (r.status === 404) return { status: 'removed', note: 'Google Drive: not found (deleted)' };
    if (/accounts\.google\.com/.test(r.url)) return { status: 'unchecked', note: 'Google Drive: sign-in needed (access restricted or removed)' };
    if (/violat\w* (of )?our Terms of Service|in violation of our Terms/i.test(r.text)) return { status: 'removed', note: 'Google Drive: blocked for breaking its terms' };
    if (r.status === 200 && / [-–—] Google (Drive|Docs|Sheets|Slides|Forms)$/i.test(titleOf(r.text))) return { status: 'up', note: 'Google Drive: still shared (' + titleOf(r.text).replace(/ [-–—] Google \w+$/, '').slice(0, 80) + ')' };
    return { status: 'unchecked', note: 'Google Drive answered ' + r.status };
  }
  if (/mediafire\.com$/.test(h)) {
    const r = await get(url, timeoutMs);
    if (/error\.php/.test(r.url) || r.status === 404) return { status: 'removed', note: 'MediaFire: removed or deleted' };
    if (r.status === 200 && /downloadButton|download_link/i.test(r.text)) return { status: 'up', note: 'MediaFire: still shared' };
    return { status: 'unchecked', note: 'MediaFire answered ' + r.status };
  }
  if (/dropbox\.com$/.test(h)) {
    const r = await get(url, timeoutMs);
    if (r.status === 404 || /Dropbox - Error/i.test(titleOf(r.text))) return { status: 'removed', note: 'Dropbox: deleted or no longer shared' };
    if (r.status === 200) return { status: 'up', note: 'Dropbox: still shared (' + titleOf(r.text).replace(/^Dropbox - /, '').slice(0, 80) + ')' };
    return { status: 'unchecked', note: 'Dropbox answered ' + r.status };
  }
  // TeraBox and the rest: only a clear 404/410 counts.
  const r = await get(url, timeoutMs);
  if (r.status === 404 || r.status === 410) return { status: 'removed', note: host + ': not found' };
  return { status: 'unchecked', note: host + ": can't confirm from outside" };
}

// One link, retried once after a short wait when the service didn't answer.
// `deadline` (epoch ms): the retry only happens if it can finish before then.
export async function checkCloudLink(url, timeoutMs = 7000, deadline = null) {
  let last = { status: 'error', note: 'Check failed' };
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      last = await checkOnce(url, attempt ? Math.min(timeoutMs, 5000) : timeoutMs);
      if (last.status !== 'error') return last;
    } catch (e) {
      last = { status: 'error', note: e.name === 'TimeoutError' || e.name === 'AbortError' ? 'The service did not answer in time' : 'Check failed: ' + e.message };
    }
    if (attempt || (deadline && Date.now() + 700 + Math.min(timeoutMs, 5000) > deadline)) break;
    await new Promise(res => setTimeout(res, 700));
  }
  return last;
}

// Checks cloud links (all 'new'/'reported' ones, or `urls`) within a time
// budget, saves each result, marks removed ones. Returns counts.
export async function checkCloudLinks(supabase, { urls = null, budgetMs = 8000, concurrency = 6, actor = null } = {}) {
  let list = urls;
  if (!list) {
    const { data, error } = await supabase.from('piracy_cloud_links').select('url, status').in('status', ['new', 'reported']).order('last_seen_at', { ascending: false }).limit(300);
    if (error) throw error;
    list = (data || []).map(r => r.url);
  }
  const started = Date.now(), results = [];
  let i = 0;
  const worker = async () => {
    while (i < list.length && Date.now() - started < budgetMs - 1500) {
      const url = list[i++];
      const r = await checkCloudLink(url, Math.max(2000, Math.min(7000, budgetMs - (Date.now() - started) - 500)), started + budgetMs);
      results.push(Object.assign({ url }, r));
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, list.length) }, worker));
  if (results.length) {
    const now = new Date().toISOString();
    const { error } = await supabase.from('piracy_link_checks').insert(results.map(r => ({ link: r.url, status: r.status, note: r.note, checked_at: now, checked_by: actor })));
    if (error) throw error;
    const gone = results.filter(r => r.status === 'removed').map(r => r.url);
    if (gone.length) await supabase.from('piracy_cloud_links').update({ status: 'removed', reviewed_at: now }).in('url', gone).in('status', ['new', 'reported']);
  }
  const count = (s) => results.filter(r => r.status === s).length;
  return { checked: results.length, total: list.length, up: count('up'), removed: count('removed'), unchecked: count('unchecked'), error: count('error'), results };
}
