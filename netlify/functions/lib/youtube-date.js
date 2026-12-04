// The day a YouTube video went public, as an IST date (YYYY-MM-DD), read from
// the public watch page (its "publishDate"), so no API key is needed
// (2026-12-04). Returns null when the link isn't a YouTube video or the page
// doesn't say. Used by site-lectures.js to fill a lecture's "Posted on" date.
export function youtubeId(url) {
  if (typeof url !== 'string') return null;
  let m = url.match(/youtu\.be\/([\w-]{11})/) || url.match(/[?&]v=([\w-]{11})/) || url.match(/youtube\.com\/(?:shorts|live|embed)\/([\w-]{11})/);
  return m ? m[1] : null;
}

export async function youtubePublishDate(url, { timeoutMs = 6000 } = {}) {
  const id = youtubeId(url);
  if (!id) return null;
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch('https://www.youtube.com/watch?v=' + id, { signal: ctl.signal, headers: { 'User-Agent': 'Mozilla/5.0', 'Accept-Language': 'en' } });
    if (!res.ok) return null;
    const html = await res.text();
    const m = html.match(/"publishDate":"([^"]+)"/) || html.match(/"uploadDate":"([^"]+)"/) || html.match(/itemprop="datePublished" content="([^"]+)"/);
    if (!m) return null;
    const ms = Date.parse(m[1]);
    if (!Number.isFinite(ms)) return null;
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(ms));
  } catch { return null; } finally { clearTimeout(t); }
}
