// The day a YouTube video went public, as an IST date (YYYY-MM-DD)
// (2026-12-04). Uses the YouTube Data API when YOUTUBE_API_KEY is set (1
// quota unit), else reads "publishDate" from the public watch page. The page
// route gets rate-limited (429) after a few dozen quick requests, so it's
// only a fallback. Returns null when the link isn't a YouTube video or
// neither route answers. Used by site-lectures.js to fill "Posted on".
export function youtubeId(url) {
  if (typeof url !== 'string') return null;
  let m = url.match(/youtu\.be\/([\w-]{11})/) || url.match(/[?&]v=([\w-]{11})/) || url.match(/youtube\.com\/(?:shorts|live|embed)\/([\w-]{11})/);
  return m ? m[1] : null;
}

export async function youtubePublishDate(url, { timeoutMs = 6000 } = {}) {
  const id = youtubeId(url);
  if (!id) return null;
  const istDate = (iso) => { const ms = Date.parse(iso); return Number.isFinite(ms) ? new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(ms)) : null; };
  const key = process.env.YOUTUBE_API_KEY;
  if (key) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const res = await fetch('https://www.googleapis.com/youtube/v3/videos?part=snippet&id=' + id + '&key=' + encodeURIComponent(key), { signal: ctl.signal });
      if (res.ok) {
        const d = await res.json();
        const iso = d.items && d.items[0] && d.items[0].snippet && d.items[0].snippet.publishedAt;
        if (iso) return istDate(iso);
      }
    } catch { /* fall through to the page */ } finally { clearTimeout(t); }
  }
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch('https://www.youtube.com/watch?v=' + id, { signal: ctl.signal, headers: { 'User-Agent': 'Mozilla/5.0', 'Accept-Language': 'en' } });
    if (!res.ok) return null;
    const html = await res.text();
    const m = html.match(/"publishDate":"([^"]+)"/) || html.match(/"uploadDate":"([^"]+)"/) || html.match(/itemprop="datePublished" content="([^"]+)"/);
    if (!m) return null;
    return istDate(m[1]);
  } catch { return null; } finally { clearTimeout(t); }
}
