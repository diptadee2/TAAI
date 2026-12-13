"""TAAI piracy scanner (2026-11-12).

Runs once a day on GitHub Actions (.github/workflows/piracy-scanner.yml),
logged into a spare Telegram account. It never reports anything by itself: it finds public
Telegram channels, groups and posts that look like they share TAAI's paid
courses and puts them in the `piracy_candidates` table. The team reviews them
in /team > Piracy > Found, and sends notices by hand.

How it finds things
  1. Name search: Telegram's contact search for every search term (TAAI and its
     disguised spellings, course and lesson titles, "Manoj Kumar GATE").
  2. Post search: inside every public channel it knows about (search results,
     channels already in the takedown log, channels found by step 3), it
     searches the posts for the same terms and reads the latest posts.
  3. Following the trail: t.me links, @mentions, forwarded-from channels and
     invite links in matching posts are added to the queue (2 hops at most).
  4. Network (2026-12-12): every channel it reads and every link between
     channels (forwarded from, t.me link or @mention, invite, bot link) is
     saved to piracy_nodes / piracy_edges. People are saved too, by their
     permanent Telegram id (user:<id>, kept when they rename): who uploads
     TAAI files in a group, who posts files in a known pirate group, whose
     posts get forwarded, and @handles mentioned in pirate posts (bots by
     their name: every bot username ends in "bot").
  6. Evidence (2026-12-12): the TAAI posts of every find are saved as they
     are now (text, file name, exact size, date, views, who posted, forwarded
     from) to piracy_captures with a SHA-256 of each record, before a pirate can
     delete them; scripts/capture-piracy-evidence.mjs then screenshots the
     public ones into the Evidence folder. Cloud links (Google Drive, Mega,
     TeraBox...) in pirate posts go to piracy_cloud_links for reporting.
  5. Behind the channels (2026-12-12): a channel's comment group is read too;
     the admins of suspect groups are saved, and each admin or TAAI uploader
     is looked up once: links in their bio, their personal channel, channels
     named after them. Credits ("ripped by", "uploaded by @x") in captions,
     and text on video thumbnails (read by Claude Haiku, when
     ANTHROPIC_API_KEY is set), tie copies back to the few people who rip
     the courses: the same credit across channels links them. A channel linked with 2+ known pirates (the
     takedown log, confirmed finds, earlier high scorers) scores even if it
     never says TAAI, and each run first visits the unread channels known
     pirates point at most.
Each channel gets a score from what was found (name, file names, lesson
titles, sale posts, pirate neighbours); only channels scoring MIN_SCORE or
more are saved as finds.

Rate limits: Telegram slows down accounts that do too much. The scanner caps
lookups per run, sleeps between calls and stops for the day on a long
FloodWait instead of hammering. Leave the caps as they are unless Telegram
never complains.
"""

import asyncio
import hashlib
import json
import os
import random
import re
import sys
import time
import unicodedata
from datetime import datetime, timezone

import httpx
from telethon import TelegramClient, errors, functions, types
from telethon.sessions import StringSession

HERE = os.path.dirname(os.path.abspath(__file__))


def load_env(path):
    if not os.path.exists(path):
        return
    for line in open(path, encoding="utf-8"):
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


load_env(os.path.join(HERE, ".env"))

_api_id = os.environ.get("TG_API_ID", "").strip()
API_ID = int(_api_id) if _api_id.isdigit() else 0
API_HASH = os.environ.get("TG_API_HASH", "")
PHONE = os.environ.get("TG_PHONE", "")
SUPABASE_URL = os.environ.get("SUPABASE_URL", "").rstrip("/")
SUPABASE_KEY = os.environ.get("SUPABASE_SERVICE_KEY", "")
# The saved Telegram login as a text string (made once with login.py). Used on
# GitHub Actions, where there is no disk to keep a .session file between runs.
SESSION = os.environ.get("TG_SESSION", "").strip()
ANTHROPIC_KEY = os.environ.get("ANTHROPIC_API_KEY", "").strip() or None

MIN_SCORE = 4
TAAI_MIN = 4               # TAAI evidence a find needs (a bare mention of TAAI is 3)
MAX_RESOLVES = 80          # username lookups per run (Telegram limits these)
MAX_FRONTIER = 25          # of those, for unread channels that known pirates link to
RECHECK_BLOCKED_DAYS = 7   # channels Telegram blocked: look them up again only this often
MAX_CHANNELS = 120         # channels whose posts are read per run
POSTS_PER_SEARCH = 30
# Inside a suspicious chat (known pirate, hub, or anything already scoring),
# every search term is used, plus these file-name words (2026-12-13): TAAI
# files are often posted with no TAAI wording at all, and whatever they bring
# up is matched against the file fingerprints and TAAI evidence as usual.
FILE_TERMS = []           # brand profile "file_words" (set by apply_brand)
# Learned terms (2026-12-13, piracy_learned_terms): distinctive file names and
# hashtags of TAAI posts in CONFIRMED pirate chats (takedown log or marked
# confirmed), searched inside suspicious chats on later runs. A term that
# finds nothing for RETIRE_AFTER runs in a row retires itself.
MAX_LEARNED_USED = 12
MAX_LEARN_PER_RUN = 10
RETIRE_AFTER = 6
GENERIC_WORDS = set("""lecture lec lectures part class classes video videos session sessions chapter unit module day week
pdf notes note mp4 mkv full complete course courses free new hd final revision one shot oneshot crash batch live
gate da ds ai ml cse cs it 2024 2025 2026 2027 2028 and the of for in on with by to a an by l q qs question questions
practice test tests quiz quizzes solution solutions dpp assignment assignments problem problems pyq pyqs""".split())
RECENT_POSTS = 60
DEEP_POSTS = 1000          # posts checked file by file in hubs and known pirates
MAX_DEEP = 12              # channels read that deeply per run
FP_MIN_BYTES = 1_000_000   # files smaller than this are too common to fingerprint
MAX_ADMIN_GROUPS = 15      # suspect groups whose admin list is read per run
MAX_PEOPLE_LOOKUPS = 15    # admins / uploaders looked up (bio, personal channel, namesakes)
MAX_THUMBS = 40            # video thumbnails read for credits per run
THUMB_MODEL = "claude-haiku-5-5"
ANTHROPIC_KEY = None       # set after .env is loaded

CREDIT_WORDS = r"(?:credits?|ripped\s+by|rip\s+by|uploaded\s+by|upload\s+by|leaked\s+by|courtesy|shared\s+by|provided\s+by)"
CREDIT_RE = re.compile(CREDIT_WORDS + r"\s*[:\-–=]?\s*(@?[A-Za-z0-9_][\w .&-]{2,40})", re.I)

# Other coaching brands: a channel sharing several of them is a piracy hub,
# where TAAI files can sit renamed among everyone else's.
OTHER_BRANDS = []         # brand profile "other_brands"
MAX_DEPTH = 2
PAUSE = (1.5, 3.5)         # seconds between Telegram calls
MAX_POST_SEARCHES = 5      # "search public posts" per run (the account gets 10 free a day; leave 5 for manual use)

# Used when /team has no search terms saved (site_settings.piracy_terms).
DEFAULT_TERMS = []        # brand profile "search_terms"

# Words that only score when they appear together with a TAAI/Manoj mention,
# because on their own they are common in every GATE channel.
COURSE_HINTS = []         # brand profile "course_titles" (lowercased)

# "l" is deliberately NOT mapped to "i": it would turn the common word "taal" into "taai".
LOOKALIKE = str.maketrans({"1": "i", "!": "i", "|": "i", "@": "a", "4": "a", "0": "o", "$": "s"})


def norm(text):
    """Lowercase, undo fancy Unicode fonts (𝙏𝘼𝘼𝙄), drop everything but letters."""
    t = unicodedata.normalize("NFKC", text or "").lower()
    t = "".join(c for c in unicodedata.normalize("NFKD", t) if not unicodedata.combining(c))
    return t


def squash(text):
    t = norm(text).translate(LOOKALIKE)
    return re.sub(r"[^a-z]", "", t)


def mentions_taai(text):
    """True for the brand name (TAAI), T*AI, T.A.A.I, T A A I, TAA1, ta@i ... but
    not for words that merely contain the letters (checked on word-ish
    boundaries first). Built from the brand profile's aliases (apply_brand)."""
    n = norm(text).translate(LOOKALIKE)
    if any(r.search(n) for r in BRAND_RE["spaced"]):
        return True
    # A symbol standing in for a letter (T*AI, T#AI, TA*I), only counted next
    # to a context word or a person's first name (GATE/DA/Manoj for TAAI).
    if BRAND_RE["context"] and any(r.search(n) for r in BRAND_RE["symbol"]) and BRAND_RE["context"].search(n):
        return True
    sq = squash(text)
    return any(c in sq for c in BRAND_RE["joined"])


def mentions_manoj(text):
    """The brand's person (Manoj Kumar) next to a context word or the brand name.
    Returns the person's name, or None."""
    s = squash(text)
    for name, sq in BRAND_RE["people"]:
        if sq in s and any(w in s for w in BRAND_RE["near"]):
            return name
    return None


def course_hits(text):
    n = norm(text)
    return [h for h in COURSE_HINTS if h in n]


TME_RE = re.compile(r"(?:https?://)?(?:t\.me|telegram\.me)/(\+[\w-]+|joinchat/[\w-]+|[A-Za-z0-9_]{5,32})(?:/\d+)?", re.I)
AT_RE = re.compile(r"(?<![\w@])@([A-Za-z0-9_]{5,32})")
SKIP_USERNAMES = {"joinchat", "share", "addstickers", "proxy", "iv", "s", "c"}
# TAAI's own Telegram (lowercase usernames; both confirmed 2026-12-12). Never flagged: the first real run
# (2026-12-12) listed @ManojGateDA, the group the website links to, as a find.
OWN_USERNAMES = set()     # brand profile "own_channels" (lowercase)


def taken_down(ch):
    """Telegram already blocked it everywhere (copyright etc.): nothing to report."""
    return bool(getattr(ch, "restricted", False)) and any(
        getattr(r, "platform", "") == "all" for r in (getattr(ch, "restriction_reason", None) or []))


def key_of(ch):
    """Graph key of a channel: its username if it has one, else its id."""
    uname = getattr(ch, "username", None)
    if not uname and getattr(ch, "usernames", None):
        uname = next((u.username for u in ch.usernames if u.active), None)
    return ("u:" + uname.lower()) if uname else ("tg:" + str(ch.id))


def key_of_name(name):
    """Graph key of something found in a post: a username or an invite."""
    if name.startswith("+"):
        return "invite:" + name[1:]
    if name.lower().startswith("joinchat/"):
        return "invite:" + name.split("/", 1)[1]
    return "u:" + name.lower()


LINK_KEY_RE = re.compile(r"^https?://t\.me/(?:(c)/(\d+)|\+([\w-]+)|joinchat/([\w-]+)|(?:s/)?([A-Za-z0-9_]{5,32}))", re.I)


def key_of_link(link):
    m = LINK_KEY_RE.match((link or "").strip())
    if not m:
        return None
    if m.group(1):
        return "tg:" + m.group(2)
    if m.group(3) or m.group(4):
        return "invite:" + (m.group(3) or m.group(4))
    return "u:" + m.group(5).lower()


# Reasons that are evidence of TAAI content (not just links to pirates, and
# not Learnyst file names alone: many creators sell through Learnyst).
TAAI_EVIDENCE = ()        # set by apply_brand (evidence_prefixes)


def has_taai_evidence(reasons):
    return any(str(r).startswith(TAAI_EVIDENCE) for r in (reasons or []))


CLOUD_RE = re.compile(r"https?://(?:www\.)?((?:drive|docs)\.google\.com|mega\.nz|mega\.co\.nz|(?:[\w-]+\.)?\w*terabox\w*\.com|terasharelink\.com|"
                      r"1024tera\.com|(?:[\w-]+\.)?mediafire\.com|(?:www\.)?dropbox\.com|onedrive\.live\.com|1drv\.ms|gofile\.io|pixeldrain\.com|"
                      r"(?:[\w-]+\.)?diskwala\.com|(?:[\w-]+\.)?streamtape\.com|(?:[\w-]+\.)?doodstream\.com)/[^\s<>\"')\]]+", re.I)


def cloud_links_in(message):
    text = message.message or ""
    for ent in message.entities or []:
        if isinstance(ent, types.MessageEntityTextUrl):
            text += " " + ent.url
    return {(m.group(0).rstrip(".,;"), m.group(1).lower()) for m in CLOUD_RE.finditer(text)}


def credits_in(text):
    """Who a caption credits: ('u', handle) or ('credit', name)."""
    out = set()
    for m in CREDIT_RE.finditer(text or ""):
        v = m.group(1).strip(" .-&")
        v = re.split(r"[\n|,;]| {2,}| (?:join|for|on|in|and|at|from)\b", v, maxsplit=1, flags=re.I)[0].strip(" .-&")
        if v.startswith("@") and re.fullmatch(r"@[A-Za-z0-9_]{5,32}", v):
            out.add(("u", v[1:]))
        elif not v.startswith("@") and 3 <= len(v) <= 40 and not mentions_taai(v) and not person_word_in(v):
            out.add(("credit", v))
    return out


def credit_name(name):
    """'Ripped by Dark Uploads' -> 'Dark Uploads' (same ripper from a caption or a thumbnail)."""
    return re.sub(r"^\s*" + CREDIT_WORDS + r"\s*[:\-–=]?\s*", "", str(name), flags=re.I).strip(" .-&")


def credit_key(name):
    return "credit:" + re.sub(r"[^a-z0-9]+", "", norm(credit_name(name)))


def links_in(message):
    found = set()
    text = message.message or ""
    for ent in message.entities or []:
        if isinstance(ent, types.MessageEntityTextUrl):
            text += " " + ent.url
    for m in TME_RE.finditer(text):
        found.add(m.group(1))
    for m in AT_RE.finditer(text):
        found.add(m.group(1))
    return {f for f in found if f.lower() not in SKIP_USERNAMES}


def learnable_terms(fname, text):
    """Distinctive search terms from a TAAI post's file name and hashtags."""
    out = []
    if fname:
        base = re.sub(r"\.[A-Za-z0-9]{2,4}$", "", fname)
        base = re.sub(r"@\w+|https?://\S+|t\.me/\S+|\[[^\]]*\]|\([^)]*\)", " ", base)
        base = re.sub(r"[_.\-–|+]+", " ", base)
        base = re.sub(r"^\s*(l|lec|lecture|part|day|class)?\s*\d+\s*", "", base, flags=re.I)
        base = re.sub(r"\s+", " ", base).strip()
        words = base.split()
        if 2 <= len(words) <= 8 and 8 <= len(base) <= 60:
            out.append(base)
    for tag in re.findall(r"#(\w{4,40})", text or ""):
        t = re.sub(r"_+", " ", tag).strip()
        if mentions_taai(t) or mentions_manoj(t) or course_hits(t):
            out.append(t)
    keep = []
    for t in out:
        words = [w for w in re.findall(r"[a-z0-9]+", t.lower())]
        if any(len(w) >= 4 and w not in GENERIC_WORDS and not w.isdigit() for w in words):
            keep.append(t)
    return keep


# ── Brand profile (2026-12-13) ─────────────────────────────────────────────
# Everything specific to the brand being protected (its name, people, course
# titles, own channels, LMS watermark, default search terms) comes from one
# profile: netlify/functions/lib/piracy-brand-default.json, with whatever
# /team > Piracy > Settings saved (site_settings.piracy_brand) on top. Reason
# texts carry the brand name; evidence_prefixes() must match the server's
# (lib/piracy-brand.js).
BRAND_DEFAULT_PATH = os.path.join(HERE, "..", "netlify", "functions", "lib", "piracy-brand-default.json")
BRAND = {}
B = "TAAI"
LMS = "Learnyst"
LMS_MARKS = ()
PRICE_HINT_RE = None
BRAND_RE = {"spaced": [], "symbol": [], "context": None, "joined": [], "people": [], "near": []}
BRAND_LIST_FIELDS = ("aliases", "people", "context_words", "course_titles", "file_words", "lms_marks", "price_hints",
                     "own_channels", "search_terms", "other_brands")


def merge_brand(saved):
    base = json.load(open(BRAND_DEFAULT_PATH, encoding="utf-8"))
    out = dict(base)
    for k, v in (saved or {}).items():
        if k.startswith("_") or k not in base:
            continue
        if k in BRAND_LIST_FIELDS:
            v = [str(x).strip() for x in (v or []) if str(x).strip()] if isinstance(v, list) else None
            if v:
                out[k] = v
        elif k == "courses":
            if isinstance(v, list) and v:
                out[k] = v
        elif isinstance(v, str) and (v.strip() or k == "address"):
            out[k] = v.strip()
    return out


def evidence_prefixes(b):
    name = b["name"]
    return tuple([f"{name} in the channel"] + [f"{p} in the channel" for p in b["people"]] + [
        f"Posts mention {name}", f"Sale or price post mentioning {name}", f"{name} course or lesson titles",
        f"Same file as a {name} file", f"{b['lms_name']} file names with {name}"])


def apply_brand(saved=None):
    global BRAND, B, LMS, LMS_MARKS, PRICE_HINT_RE, FILE_TERMS, OTHER_BRANDS, DEFAULT_TERMS, COURSE_HINTS
    global TAAI_EVIDENCE, OWN_USERNAMES, GENERIC_WORDS
    b = merge_brand(saved)
    BRAND, B, LMS = b, b["name"], b["lms_name"] or "LMS"
    LMS_MARKS = tuple(m.lower() for m in b["lms_marks"])
    PRICE_HINT_RE = re.compile("|".join(re.escape(h) for h in b["price_hints"]), re.I) if b["price_hints"] else None
    FILE_TERMS = list(b["file_words"])
    OTHER_BRANDS = [x.lower() for x in b["other_brands"]]
    DEFAULT_TERMS = list(b["search_terms"])
    COURSE_HINTS = [norm(x) for x in b["course_titles"]]
    TAAI_EVIDENCE = evidence_prefixes(b)
    OWN_USERNAMES = {x.lower().lstrip("@") for x in b["own_channels"]}
    GENERIC_WORDS = GENERIC_WORDS | {w.lower() for w in b["context_words"]}
    sep, sym = r"[\W_]{0,2}", r"[*#_.\-]"
    firsts = [norm(p).split()[0] for p in b["people"] if norm(p).split()]
    ctx = [w.lower() for w in b["context_words"]] + firsts
    BRAND_RE["context"] = re.compile("|".join((r"\b" + re.escape(w) + r"\b") if len(w) <= 3 else re.escape(w) for w in ctx)) if ctx else None
    spaced, symbol, joined = [], [], []
    for alias in b["aliases"]:
        letters = [c for c in squash(alias)]
        if len(letters) < 3:
            continue
        if len(letters) >= 7:
            joined.append("".join(letters))      # long names: anywhere, letters only
            continue
        spaced.append(re.compile(r"(?<![a-z])" + sep.join(letters) + r"(?![a-z])"))
        alts = []
        for i in range(1, len(letters) - 1):
            alts.append("".join(letters[:i]) + sym + "{1,2}" + "".join(c + "?" for c in letters[i:-1]) + sym + "?" + letters[-1])
        symbol.append(re.compile(r"(?<![a-z])(" + "|".join(alts) + r")(?![a-z])"))
        joined += ["".join(letters) + squash(w) for w in [w for w in b["context_words"] if len(w) >= 4] + firsts]
    BRAND_RE.update(spaced=spaced, symbol=symbol, joined=joined)
    BRAND_RE["people"] = [(p, squash(p)) for p in b["people"] if len(squash(p)) >= 5]
    BRAND_RE["near"] = [squash(w) for w in b["context_words"] if squash(w)] + [squash(a) for a in b["aliases"] if squash(a)]
    return b


def has_lms_mark(text):
    t = (text or "").lower()
    return any(m in t for m in LMS_MARKS)


def person_word_in(text):
    t = (text or "").lower()
    return any(p and p in t for p in (norm(x).split()[0] for x in BRAND.get("people", []) if norm(x).split()))


# ── Web preview search (2026-12-13) ────────────────────────────────────────
# Public broadcast channels can be searched through Telegram's web preview
# (https://t.me/s/<name>?q=<term>) with no account at all. For channels that
# don't look suspicious, the routine in-chat searches go through the preview
# and only the matching posts are then fetched with ONE account call, instead
# of one account search per term. That saves most of the account's calls, so
# Telegram slows it down less. When the preview is off (most pirate channels
# turn it off), the account searches as before.
PREVIEW_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15"
MAX_PREVIEW_FETCHES = 1200   # web pages read per run
PREVIEW_PAUSE = (0.3, 0.8)
PREVIEW = {"fetches": 0, "channels": 0, "saved": 0, "off": 0}
POST_RE = re.compile(r'data-post="([A-Za-z0-9_]{4,32})/(\d+)"')


async def preview_search(web, uname, terms):
    """{term: [post ids]} from the web preview, or None if it can't be used
    (preview off, out of page reads, or Telegram didn't answer)."""
    out = {}
    for i, term in enumerate(terms):
        if PREVIEW["fetches"] >= MAX_PREVIEW_FETCHES:
            return out if i else None
        try:
            r = await web.get(f"https://t.me/s/{uname}", params={"q": term})
        except Exception:
            return out if i else None
        PREVIEW["fetches"] += 1
        if r.status_code != 200:
            if i == 0:
                PREVIEW["off"] += 1
            return out if i else None
        out[term] = sorted({int(n) for u, n in POST_RE.findall(r.text) if u.lower() == uname.lower()})[:POSTS_PER_SEARCH]
        await asyncio.sleep(random.uniform(*PREVIEW_PAUSE))
    return out


class Supabase:
    def __init__(self):
        self.http = httpx.Client(
            base_url=SUPABASE_URL + "/rest/v1",
            headers={"apikey": SUPABASE_KEY, "Authorization": "Bearer " + SUPABASE_KEY, "Content-Type": "application/json"},
            timeout=30,
        )

    def terms(self):
        try:
            r = self.http.get("/site_settings", params={"id": "eq.main", "select": "piracy_terms"})
            rows = r.json() if r.status_code == 200 else []
            raw = (rows[0].get("piracy_terms") if rows else None) or ""
            terms = [t.strip() for t in raw.splitlines() if t.strip() and not t.strip().startswith("#")]
            return terms or DEFAULT_TERMS
        except Exception:
            return DEFAULT_TERMS

    def brand(self):
        """Saved brand profile (site_settings.piracy_brand), or None."""
        try:
            r = self.http.get("/site_settings", params={"id": "eq.main", "select": "piracy_brand"})
            rows = r.json() if r.status_code == 200 else []
            v = rows[0].get("piracy_brand") if rows else None
            return v if isinstance(v, dict) else None
        except Exception:
            return None

    def learned_terms(self):
        """Active learned terms, most useful first; [] if the table isn't there yet."""
        try:
            r = self.http.get("/piracy_learned_terms", params={"select": "*", "order": "hits.desc,learned_at.desc", "limit": "500"})
            return r.json() if r.status_code == 200 else None
        except Exception:
            return None

    def save_learned_terms(self, rows):
        if not rows:
            return
        r = self.http.post("/piracy_learned_terms", params={"on_conflict": "term"}, content=json.dumps(rows),
                           headers={"Prefer": "resolution=merge-duplicates,return=minimal"})
        if r.status_code >= 300:
            print("learned terms not saved:", r.status_code, r.text[:200], file=sys.stderr)

    def known_usernames(self):
        """Public channels already in the takedown log or already found: crawl them again."""
        names = set()
        for table in ("piracy_reports", "piracy_candidates"):
            try:
                r = self.http.get("/" + table, params={"select": "link"})
                for row in r.json() if r.status_code == 200 else []:
                    m = re.match(r"https://t\.me/([A-Za-z0-9_]{5,32})(?:/\d+)?$", row.get("link") or "")
                    if m and m.group(1).lower() != "c":
                        names.add(m.group(1))
            except Exception:
                pass
        return names

    def save(self, rows):
        if not rows:
            return
        post = lambda rs: self.http.post(
            "/piracy_candidates", params={"on_conflict": "link"}, content=json.dumps(rs),
            headers={"Prefer": "resolution=merge-duplicates,return=minimal"},
        )
        r = post(rows)
        if r.status_code >= 300 and "matched_terms" in r.text:
            # Column not added yet: save the finds without it.
            r = post([{k: v for k, v in row.items() if k != "matched_terms"} for row in rows])
        if r.status_code >= 300:
            print("save failed", r.status_code, r.text[:300], file=sys.stderr)
            sys.exit(1)

    def all_rows(self, table, select):
        """Every row of a table (PostgREST returns at most 1,000 per call); [] if missing."""
        out, start = [], 0
        while True:
            try:
                r = self.http.get("/" + table, params={"select": select}, headers={"Range": f"{start}-{start + 999}"})
            except Exception:
                return out
            if r.status_code >= 300:
                return out
            rows = r.json()
            out += rows
            if len(rows) < 1000:
                return out
            start += 1000

    def save_graph(self, nodes, edges):
        """Upsert nodes and edges, grouped by their columns (a bulk upsert sets
        a missing column to null, which would wipe a title we already have)."""
        def upsert(table, rows, conflict):
            groups = {}
            for row in rows:
                groups.setdefault(tuple(sorted(row)), []).append(row)
            for group in groups.values():
                for i in range(0, len(group), 500):
                    r = self.http.post("/" + table, params={"on_conflict": conflict}, content=json.dumps(group[i:i + 500]),
                                       headers={"Prefer": "resolution=merge-duplicates,return=minimal"})
                    if r.status_code >= 300:
                        print(f"{table} not saved ({r.status_code}): run the network SQL in supabase/schema.sql")
                        return False
            return True
        try:
            if upsert("piracy_nodes", list(nodes.values()), "key"):
                upsert("piracy_edges", list(edges.values()), "src,dst,kind")
        except Exception as e:
            print("network not saved:", type(e).__name__)

    def save_rows(self, table, rows, conflict, keep_first=False):
        """Upsert in chunks; keep_first keeps the row already there (evidence as first seen)."""
        if not rows:
            return
        pref = "resolution=ignore-duplicates,return=minimal" if keep_first else "resolution=merge-duplicates,return=minimal"
        try:
            for i in range(0, len(rows), 200):
                r = self.http.post("/" + table, params={"on_conflict": conflict}, content=json.dumps(rows[i:i + 200], default=str),
                                   headers={"Prefer": pref})
                if r.status_code >= 300:
                    print(f"{table} not saved ({r.status_code}): run its SQL in supabase/schema.sql")
                    return
        except Exception as e:
            print(f"{table} not saved:", type(e).__name__)

    def fingerprints(self):
        """Exact sizes (bytes) of files known to be TAAI's; {} if the table is missing."""
        out = {}
        for row in self.all_rows("piracy_fingerprints", "size_bytes,name"):
            try:
                out[int(row["size_bytes"])] = row.get("name") or ""
            except Exception:
                pass
        return out

    def save_fingerprints(self, rows):
        if not rows:
            return
        try:
            r = self.http.post("/piracy_fingerprints", params={"on_conflict": "size_bytes"}, content=json.dumps(rows),
                               headers={"Prefer": "resolution=ignore-duplicates,return=minimal"})
            if r.status_code >= 300:
                print("fingerprints not saved: run the piracy_fingerprints SQL")
        except Exception:
            print("fingerprints not saved")

    def save_run(self, row):
        """One row per run with per-term numbers, for /team's search-term stats."""
        try:
            r = self.http.post("/piracy_scan_runs", content=json.dumps(row), headers={"Prefer": "return=minimal"})
            if r.status_code >= 300:
                print("run stats not saved (piracy_scan_runs table missing?)")
        except Exception:
            print("run stats not saved")


async def pause():
    await asyncio.sleep(random.uniform(*PAUSE))


class Stop(Exception):
    pass


async def call(coro_fn, *a, **kw):
    """Run a Telegram call; short FloodWaits are waited out, long ones end the run."""
    for _ in range(2):
        try:
            res = await coro_fn(*a, **kw)
            await pause()
            return res
        except errors.FloodWaitError as e:
            if e.seconds > 300:
                raise Stop(f"Telegram asked to wait {e.seconds}s; stopping for today")
            print(f"flood wait {e.seconds}s")
            await asyncio.sleep(e.seconds + 2)
    return None


def chan_link(ch):
    uname = getattr(ch, "username", None)
    if not uname and getattr(ch, "usernames", None):
        uname = next((u.username for u in ch.usernames if u.active), None)
    return ("https://t.me/" + uname) if uname else ("https://t.me/c/" + str(ch.id)), uname


THUMB_PROMPT = (
    "These are thumbnails of videos from Telegram channels that share pirated online courses. "
    "For each image, copy any visible text that credits who uploaded, ripped or shares it: Telegram handles "
    "(@name), t.me links, channel names, websites, or watermark credits such as 'Ripped by X'. Ignore the course "
    "or teacher name and lesson titles. Do not guess; use empty lists when nothing like that is visible. "
    'Answer with JSON only: [{"i": 1, "handles": ["@x"], "links": ["t.me/x"], "credits": ["X Uploads"]}]'
)


async def read_thumbnails(client, thumbs, note_node, note_edge):
    """Small video thumbnails, 8 per Claude request (Haiku, cheap)."""
    import anthropic, base64
    ai = anthropic.AsyncAnthropic(api_key=ANTHROPIC_KEY)
    imgs = []
    for m, chan, post in thumbs:
        try:
            data = await call(client.download_media, m, file=bytes, thumb=-1)
            if data and len(data) > 500:
                imgs.append((data, chan, post))
        except Stop:
            raise
        except Exception:
            pass
    found = 0
    for i in range(0, len(imgs), 8):
        batch = imgs[i:i + 8]
        content = []
        for j, (data, _, _) in enumerate(batch, 1):
            content.append({"type": "text", "text": f"Image {j}:"})
            content.append({"type": "image", "source": {"type": "base64", "media_type": "image/jpeg", "data": base64.b64encode(data).decode()}})
        content.append({"type": "text", "text": THUMB_PROMPT})
        try:
            r = await ai.messages.create(model=THUMB_MODEL, max_tokens=1500, messages=[{"role": "user", "content": content}])
            text = "".join(b.text for b in r.content if getattr(b, "type", "") == "text")
            items = json.loads(text[text.find("["): text.rfind("]") + 1])
        except Exception as e:
            print("thumbnail reading failed:", type(e).__name__)
            continue
        for it in items if isinstance(items, list) else []:
            try:
                data, chan, post = batch[int(it.get("i")) - 1]
            except Exception:
                continue
            for h in it.get("handles") or []:
                h = str(h).lstrip("@")
                if re.fullmatch(r"[A-Za-z0-9_]{5,32}", h):
                    note_edge(chan, key_of_name(h), "credited", post); found += 1
            for l in it.get("links") or []:
                m = TME_RE.search(str(l))
                if m and m.group(1).lower() not in SKIP_USERNAMES:
                    note_edge(chan, key_of_name(m.group(1)), "credited", post); found += 1
            for c in it.get("credits") or []:
                c = credit_name(c)
                if 3 <= len(c) <= 40 and not mentions_taai(c) and not mentions_manoj(c):
                    note_node(credit_key(c), title=c, kind="credit")
                    note_edge(chan, credit_key(c), "credited", post); found += 1
    print(f"thumbnails: {len(imgs)} read, {found} credits found")


async def scan():
    if os.environ.get("GITHUB_ACTIONS") and not SESSION:
        print("Scanner not set up on GitHub (no TG_SESSION secret); skipping.")
        return
    if not (API_ID and API_HASH and SUPABASE_URL and SUPABASE_KEY):
        sys.exit("Missing or wrong values in .env: fill in TG_API_ID (numbers only), TG_API_HASH, TG_PHONE, SUPABASE_URL and SUPABASE_SERVICE_KEY.")
    db = Supabase()
    apply_brand(db.brand())
    terms = db.terms()
    if SESSION:
        client = TelegramClient(StringSession(SESSION), API_ID, API_HASH)
        await client.connect()
        if not await client.is_user_authorized():
            sys.exit("TG_SESSION is no longer logged in. Run login.py again and update the secret.")
    else:
        client = TelegramClient(os.path.join(HERE, os.environ.get("TG_SESSION_FILE", "taai-scanner")), API_ID, API_HASH)
        await client.start(phone=PHONE)
    started = time.time()
    print(f"scan started for {B}, {len(terms)} terms")

    queue = []            # (entity, depth, via)
    seen_ids = set()
    resolves = 0
    found = {}            # link -> candidate row
    invites = {}          # invite hash -> via
    post_hits = {}        # channel id -> posts found by the all-public-posts search
    # Which search terms turn things up (shown in /team > Piracy > Found):
    # name = channels returned by name search, posts = posts returned by the
    # all-public-posts search, inside = posts found when searching inside a
    # channel. chan_terms = every term that surfaced or matched each channel.
    learned_rows = db.learned_terms()
    learned_all = {r["term"].lower(): r for r in (learned_rows or [])}
    learned_use = [r["term"] for r in (learned_rows or []) if r.get("status") == "active"][:MAX_LEARNED_USED]
    known_terms = {t.lower() for t in terms} | set(learned_all) | {t.lower() for t in FILE_TERMS}
    new_terms = {}        # term (lowercase) -> row learned this run
    term_stats = {t: {"name": 0, "posts": 0, "inside": 0, "finds": 0} for t in terms}
    chan_terms = {}
    post_searches = 0

    # Network: what earlier runs saw, plus who we already know is a pirate.
    now_iso = datetime.now(timezone.utc).isoformat()
    old_nodes = {n["key"]: n for n in db.all_rows("piracy_nodes", "key,tg_id,username,kind,restricted,score,reasons,read_at,last_seen_at")}
    alias = {"tg:" + n["tg_id"]: k for k, n in old_nodes.items()
             if n.get("tg_id") and not k.startswith("user:") and k != "tg:" + n["tg_id"]}
    # A person's @handle points at their permanent id once we know it.
    alias.update({"u:" + n["username"].lower(): k for k, n in old_nodes.items() if k.startswith("user:") and n.get("username")})
    canon = lambda k: alias.get(k, k)
    old_edges = db.all_rows("piracy_edges", "src,dst,kind")
    pirates = set()
    for row in db.all_rows("piracy_reports", "link"):
        k = key_of_link(row.get("link"))
        if k:
            pirates.add(canon(k))
    cleared = set()       # finds the team marked "Not piracy": never a known pirate
    for row in db.all_rows("piracy_candidates", "link,status"):
        k = key_of_link(row.get("link"))
        if k and row.get("status") in ("confirmed", "pending", "hold"):  # notice sent, act later, or investigating
            pirates.add(canon(k))
        elif k and row.get("status") == "dismissed":
            cleared.add(canon(k))
    # Members of pirate networks made in /team count as confirmed too.
    for row in db.all_rows("piracy_network_members", "link"):
        k = key_of_link(row.get("link"))
        if k:
            pirates.add(canon(k))
    confirmed = set(pirates)  # log, confirmed / act later / on hold, networks: the only chats terms are learned from
    # Earlier high scorers count only with TAAI evidence: links alone spread
    # into other brands' piracy (the first network run, 2026-12-12).
    for k, n in old_nodes.items():
        if (n.get("score") or 0) >= MIN_SCORE and not n.get("restricted") and has_taai_evidence(n.get("reasons")):
            pirates.add(k)
    own = {"u:" + u for u in OWN_USERNAMES}
    pirates -= own | cleared
    confirmed -= own | cleared
    neighbours = {}       # key -> set of keys it is linked with (either way)
    fwd_pairs = set()     # (a, b) where one forwarded posts of the other
    posted_in = {}        # person key -> channels they uploaded or posted files in

    def link_up(a, b, kind):
        neighbours.setdefault(a, set()).add(b)
        neighbours.setdefault(b, set()).add(a)
        if kind == "forward":
            fwd_pairs.add((a, b)); fwd_pairs.add((b, a))
        if kind in ("uploaded", "posted"):
            posted_in.setdefault(a, set()).add(b)

    for e in old_edges:
        link_up(canon(e["src"]), canon(e["dst"]), e["kind"])
    thumbs = []               # (message, channel key, post link) to read credits from
    captures = {}             # post link -> saved post (evidence)
    clouds = {}               # cloud link -> row
    admin_groups = 0
    people_done = set()
    people_lookups = 0
    fps = db.fingerprints()   # size in bytes -> file name it was learned from
    new_fps = {}
    deep_reads = 0
    web = httpx.AsyncClient(timeout=10, headers={"user-agent": PREVIEW_UA, "accept-language": "en"}, follow_redirects=False)
    print(f"fingerprints: {len(fps)} known {B} files")
    nodes = {}            # key -> row to save
    edges = {}            # (src, dst, kind) -> row to save
    print(f"network: {len(old_nodes)} channels, {len(old_edges)} links, {len(pirates)} known pirates")

    def note_node(key, **cols):
        if key in own:
            return
        row = nodes.setdefault(key, {"key": key})
        row.update({k: v for k, v in cols.items() if v is not None})
        row["last_seen_at"] = now_iso

    def note_person(uid, ent=None):
        """A person or bot, by permanent Telegram id."""
        key = "user:" + str(uid)
        uname = getattr(ent, "username", None) if ent is not None else None
        if not uname and ent is not None and getattr(ent, "usernames", None):
            uname = next((u.username for u in ent.usernames if u.active), None)
        name = " ".join(x for x in [getattr(ent, "first_name", None), getattr(ent, "last_name", None)] if x) if ent is not None else ""
        kind = None if ent is None else ("bot" if getattr(ent, "bot", False) else "user")
        note_node(key, tg_id=str(uid), username=uname, title=name or None, kind=kind)
        if uname:
            alias["u:" + uname.lower()] = key
        return key

    def note_edge(src, dst, kind, sample):
        src, dst = canon(src), canon(dst)
        if src == dst or src in own or dst in own:
            return
        e = edges.get((src, dst, kind))
        if e:
            e["count"] += 1
        else:
            edges[(src, dst, kind)] = {"src": src, "dst": dst, "kind": kind, "count": 1, "sample": sample, "last_seen_at": now_iso}
        if dst not in nodes and dst not in old_nodes:
            note_node(dst)
        link_up(src, dst, kind)

    def enqueue(ch, depth, via):
        if not isinstance(ch, types.Channel) or ch.id in seen_ids:
            return
        if (getattr(ch, "username", None) or "").lower() in OWN_USERNAMES:
            seen_ids.add(ch.id)
            return
        if taken_down(ch):
            seen_ids.add(ch.id)
            note_node(key_of(ch), tg_id=str(ch.id), username=getattr(ch, "username", None), title=ch.title, restricted=True)
            return
        seen_ids.add(ch.id)
        queue.append((ch, depth, via))

    async def resolve(name, depth, via):
        nonlocal resolves
        if name.startswith("+") or name.lower().startswith("joinchat/"):
            invites.setdefault(name.split("/")[-1].lstrip("+"), via)
            return
        if name.lower().endswith("bot"):
            return  # a bot: known by its name, no lookup needed
        if resolves >= MAX_RESOLVES:
            return
        resolves += 1
        try:
            ent = await call(client.get_entity, name)
            if isinstance(ent, types.User):
                note_person(ent.id, ent)
            else:
                enqueue(ent, depth, via)
        except (ValueError, errors.UsernameInvalidError, errors.UsernameNotOccupiedError):
            pass
        except Stop:
            raise
        except Exception as e:
            print("lookup failed:", type(e).__name__)

    try:
        # 1. Name search
        for term in terms:
            res = await call(client, functions.contacts.SearchRequest(q=term, limit=50))
            chats = [c for c in (res.chats if res else []) if isinstance(c, types.Channel)]
            term_stats[term]["name"] += len(chats)
            for ch in chats:
                chan_terms.setdefault(ch.id, set()).add(term)
                enqueue(ch, 0, "search: " + term)

        # 1b. Search inside ALL public posts on Telegram (Telegram's "search public
        # posts", 2025). Finds sale/promo posts in channels whose name has nothing
        # to do with TAAI. Every account gets a few free searches a day; Telegram
        # Premium gets more. Only free searches are used: it never pays Stars.
        for term in terms:
            if post_searches >= MAX_POST_SEARCHES:
                break
            try:
                quota = await call(client, functions.channels.CheckSearchPostsFloodRequest(query=term))
            except Stop:
                raise
            except Exception as e:
                print("post search not available:", type(e).__name__)
                break
            if not quota or not (quota.query_is_free or quota.remains > 0):
                break
            try:
                res = await call(client, functions.channels.SearchPostsRequest(
                    offset_rate=0, offset_peer=types.InputPeerEmpty(), offset_id=0, limit=50, query=term))
            except Stop:
                raise
            except Exception as e:
                print("post search stopped:", type(e).__name__)
                break
            post_searches += 1
            term_stats[term]["posts"] += len(getattr(res, "messages", None) or [])
            for ch in getattr(res, "chats", None) or []:
                if isinstance(ch, types.Channel):
                    chan_terms.setdefault(ch.id, set()).add(term)
                enqueue(ch, 0, "public post search: " + term)
            for m in getattr(res, "messages", None) or []:
                peer = getattr(m, "peer_id", None)
                if isinstance(peer, types.PeerChannel):
                    post_hits.setdefault(peer.channel_id, []).append(m)
        print(f"public post searches used: {post_searches}")

        # Channels already known (takedown log, earlier finds). Ones Telegram
        # already blocked are looked up again only once a week.
        def recently_blocked(name):
            n = old_nodes.get("u:" + name.lower())
            if not n or not n.get("restricted"):
                return False
            try:
                seen = datetime.fromisoformat(str(n.get("last_seen_at")).replace("Z", "+00:00"))
                return (datetime.now(timezone.utc) - seen).days < RECHECK_BLOCKED_DAYS
            except Exception:
                return False
        known = sorted(n for n in db.known_usernames() if not recently_blocked(n))
        # A different part of a long list each day; leaves lookups for the
        # frontier and for following links found while reading.
        random.shuffle(known)
        for name in known[:MAX_RESOLVES - MAX_FRONTIER - 15]:
            await resolve(name, 0, "already in the log")

        # Network frontier: public channels known pirates link to that haven't
        # been read in 3 days, most pirate links first.
        def unread(k):
            n = old_nodes.get(k)
            if not n or not n.get("read_at"):
                return True
            try:
                return (datetime.now(timezone.utc) - datetime.fromisoformat(str(n["read_at"]).replace("Z", "+00:00"))).days >= 3
            except Exception:
                return True
        frontier = []
        for k, nb in neighbours.items():
            if not k.startswith("u:") or k in pirates or k in own or (old_nodes.get(k) or {}).get("restricted") or not unread(k):
                continue
            hits = len(nb & pirates)
            if hits:
                frontier.append((-hits, k))
        frontier.sort()
        for _, k in frontier[:MAX_FRONTIER]:
            await resolve(k[2:], 1, "linked with known pirates")

        # 2 + 3. Read posts, follow the trail
        read = 0
        while queue and read < MAX_CHANNELS:
            ch, depth, via = queue.pop(0)
            read += 1
            link, uname = chan_link(ch)
            title = ch.title or ""
            reasons, score, samples, files = [], 0, [], []
            about, subs = "", getattr(ch, "participants_count", None)
            linked = None
            hub = False
            try:
                full = await call(client, functions.channels.GetFullChannelRequest(ch))
                if full:
                    about = full.full_chat.about or ""
                    subs = full.full_chat.participants_count or subs
                    lid = getattr(full.full_chat, "linked_chat_id", None)
                    if lid:
                        linked = next((c for c in full.chats if getattr(c, "id", None) == lid), None)
            except Stop:
                raise
            except Exception:
                pass

            name_text = f"{title} {uname or ''} {about}"
            if mentions_taai(name_text):
                score += 5; reasons.append(f"{B} in the channel name or description")
            who = mentions_manoj(name_text)
            if who:
                score += 4; reasons.append(f"{who} in the channel name or description")

            msgs = []
            try:
                recent = await call(client.get_messages, ch, limit=RECENT_POSTS)
                msgs.extend(recent or [])
                # A hub (several coaching brands' courses) or a known pirate:
                # check its last DEEP_POSTS posts file by file, so a renamed
                # TAAI video buried among other brands' courses is still found.
                brands = {b for m in (recent or []) for b in OTHER_BRANDS
                          if b in norm((m.message or "") + " " + ((m.file.name if m.file and m.file.name else "") or ""))}
                hub = len(brands) >= 3  # noqa: F841 (read below)
                if hub:
                    reasons.append("Piracy hub: shares courses from " + ", ".join(sorted(brands)[:5]))
                # Search inside the chat: the first 8 terms everywhere; in a
                # suspicious chat every term, file-name words and learned terms.
                suspicious = hub or key_of(ch) in pirates or score > 0
                inside_terms = list(dict.fromkeys((terms + FILE_TERMS + learned_use) if suspicious else terms[:8]))
                via_web = None
                if not suspicious and uname and getattr(ch, "broadcast", False):
                    via_web = await preview_search(web, uname, inside_terms)
                if via_web is not None:
                    # Searched through the web preview; the matching posts
                    # (if any) come in one account call.
                    PREVIEW["channels"] += 1
                    ids = sorted({i for v in via_web.values() for i in v})[:100]
                    got = {}
                    if ids:
                        for m in (await call(client.get_messages, ch, ids=ids)) or []:
                            if m:
                                got[m.id] = m
                        msgs.extend(got.values())
                    PREVIEW["saved"] += len(inside_terms) - (1 if ids else 0)
                    rest = [t for t in inside_terms if t not in via_web]
                    for term in inside_terms:
                        st = term_stats.setdefault(term, {"name": 0, "posts": 0, "inside": 0, "finds": 0, "searched": 0})
                        if term in via_web:
                            st["searched"] = st.get("searched", 0) + 1
                            hit = [i for i in via_web[term] if i in got]
                            if hit:
                                st["inside"] += len(hit)
                                chan_terms.setdefault(ch.id, set()).add(term)
                else:
                    rest = inside_terms
                for term in rest:
                    batch = await call(client.get_messages, ch, limit=POSTS_PER_SEARCH, search=term)
                    msgs.extend(batch or [])
                    st = term_stats.setdefault(term, {"name": 0, "posts": 0, "inside": 0, "finds": 0, "searched": 0})
                    st["searched"] = st.get("searched", 0) + 1
                    if batch:
                        st["inside"] += len(batch)
                        chan_terms.setdefault(ch.id, set()).add(term)
                if (hub or key_of(ch) in pirates or score > 0) and deep_reads < MAX_DEEP:
                    deep_reads += 1
                    deep = await call(client.get_messages, ch, limit=DEEP_POSTS, wait_time=1)
                    msgs.extend(deep or [])
            except Stop:
                raise
            except (errors.ChannelPrivateError, errors.ChatAdminRequiredError):
                pass
            except Exception as e:
                print("read failed:", type(e).__name__)

            msgs.extend(post_hits.get(ch.id, []))
            uniq = {m.id: m for m in msgs if m}
            me = key_of(ch)
            alias["tg:" + str(ch.id)] = me
            # The channel's comment group: read it right after this channel.
            if isinstance(linked, types.Channel):
                note_node(key_of(linked), tg_id=str(linked.id), username=getattr(linked, "username", None), title=linked.title, kind="group")
                note_edge(me, key_of(linked), "comments", link)
                before = len(queue)
                enqueue(linked, depth, "comments of " + link)
                if len(queue) > before:
                    queue.insert(0, queue.pop())
            # Post signatures (channels that sign posts show the admin's name).
            signed = sorted({m.post_author for m in uniq.values() if getattr(m, "post_author", None)})
            if signed:
                reasons.append("Posts signed by: " + ", ".join(signed[:5]))
            for m in uniq.values():
                for kind, v in credits_in(m.message or ""):
                    if kind == "u":
                        note_edge(me, key_of_name(v), "credited", f"{link}/{m.id}")
                    else:
                        note_node(credit_key(v), title=v, kind="credit")
                        note_edge(me, credit_key(v), "credited", f"{link}/{m.id}")
            # Network: every link in every post read, matching or not.
            other_trail = set()
            for m in uniq.values():
                sample = f"{link}/{m.id}"
                for name in links_in(m):
                    if name.startswith("+") or name.lower().startswith("joinchat/"):
                        note_edge(me, key_of_name(name), "invite", sample)
                    elif name.lower().endswith("bot"):
                        note_node(key_of_name(name), username=name, kind="bot")
                        note_edge(me, key_of_name(name), "bot", sample)
                    else:
                        note_edge(me, key_of_name(name), "link", sample)
                    other_trail.add(name)
                # Who posted it (groups show the sender; channels usually don't).
                # Only uploads of TAAI material, or files in a known pirate group:
                # not everyone who chats.
                sid = getattr(m, "from_id", None)
                if isinstance(sid, types.PeerUser):
                    blob = (m.message or "") + " " + ((m.file.name if m.file and m.file.name else "") or "")
                    hits = course_hits(blob)
                    fsize = (m.file.size or 0) if m.file else 0
                    taai_post = (mentions_taai(blob) or mentions_manoj(blob) or (has_lms_mark(blob) and score > 0) or (hits and (score > 0 or len(hits) > 1))
                                 or (fsize >= FP_MIN_BYTES and fsize in fps))
                    # A TAAI file, or a sale post: not someone merely talking about TAAI.
                    sells = re.search(r"(₹|rs\.?|inr)\s?\d|\bfee\b|\bprice\b|\bdm\b", m.message or "", re.I) or (PRICE_HINT_RE and PRICE_HINT_RE.search(m.message or ""))
                    upload = taai_post and (m.file or sells)
                    if upload or (m.file and me in pirates):
                        note_edge(note_person(sid.user_id, getattr(m, "sender", None)), me, "uploaded" if upload else "posted", sample)
                fid = getattr(getattr(m, "fwd_from", None), "from_id", None)
                if isinstance(fid, types.PeerUser):
                    note_edge(me, note_person(fid.user_id, getattr(getattr(m, "forward", None), "sender", None)), "forward", sample)
                if isinstance(fid, types.PeerChannel):
                    src = getattr(getattr(m, "forward", None), "chat", None)  # cached with the messages: no extra call
                    if isinstance(src, types.Channel):
                        note_node(key_of(src), tg_id=str(src.id), username=getattr(src, "username", None), title=src.title)
                        note_edge(me, key_of(src), "forward", sample)
                        if depth < MAX_DEPTH:
                            enqueue(src, depth + 1, "forwarded into " + link)
                    else:
                        note_edge(me, "tg:" + str(fid.channel_id), "forward", sample)
            trail = set()
            hit_courses = set()
            sample_msgs = []
            for m in uniq.values():
                text = m.message or ""
                fname = (m.file.name if m.file and m.file.name else "") or ""
                blob = text + " " + fname
                taai = mentions_taai(blob) or mentions_manoj(blob)
                hits = course_hits(blob)
                lyst = has_lms_mark(fname) and (score > 0 or taai or bool(hits))  # LMS watermark (Learnyst "lyst") + brand context
                size = (m.file.size or 0) if m.file else 0
                fp = fps.get(size) if size >= FP_MIN_BYTES else None
                if fp is not None:
                    reasons.append(f"Same file as a {B} file seen before" + (f" ({fp[:60]})" if fp else "") + ", even if renamed")
                # Learn: a file whose NAME is clearly TAAI's (not just a caption).
                if size >= FP_MIN_BYTES and fp is None and (lyst or mentions_taai(fname) or course_hits(fname)):
                    new_fps[size] = {"size_bytes": size, "name": fname[:200], "duration_s": int(getattr(m.file, "duration", 0) or 0) or None,
                                     "sample": f"{link}/{m.id}"}
                    fps[size] = fname[:200]  # later posts in this run match it too
                # Learn search terms: only from TAAI posts in confirmed pirate chats.
                if me in confirmed and (taai or lyst or fp is not None) and len(new_terms) < MAX_LEARN_PER_RUN:
                    for t in learnable_terms(fname, text):
                        if t.lower() not in known_terms and len(new_terms) < MAX_LEARN_PER_RUN:
                            known_terms.add(t.lower())
                            new_terms[t.lower()] = {"term": t, "source": f"{link}/{m.id}", "kind": "hashtag" if "#" + t.replace(" ", "_") in text else "file",
                                                    "learned_at": now_iso, "status": "active", "hits": 0, "runs_without_hit": 0}
                if (taai or lyst or fp is not None) and m.file and getattr(m.document, "thumbs", None) and len(thumbs) < MAX_THUMBS:
                    thumbs.append((m, me, f"{link}/{m.id}"))
                if taai or lyst or fp is not None or (hits and (score > 0 or len(hits) > 1)):
                    if len(samples) < 6:
                        samples.append(f"{link}/{m.id}")
                        sample_msgs.append(m)
                    if fname and len(files) < 6:
                        files.append(fname)
                    hit_courses.update(hits)
                    if taai and (re.search(r"(₹|rs\.?|inr)\s?\d|\bfee\b|\bprice\b", text, re.I) or (PRICE_HINT_RE and PRICE_HINT_RE.search(text))):
                        reasons.append(f"Sale or price post mentioning {B}")
                    trail |= links_in(m)
                    if m.fwd_from and isinstance(getattr(m.fwd_from, "from_id", None), types.PeerChannel):
                        try:
                            if depth < MAX_DEPTH:
                                src = await call(client.get_entity, m.fwd_from.from_id)
                                enqueue(src, depth + 1, "forwarded into " + link)
                        except Stop:
                            raise
                        except Exception:
                            pass
                if lyst:
                    reasons.append(f"{LMS} file names with {B}" + (f" ({LMS_MARKS[0]}…)" if LMS_MARKS else ""))
                if taai:
                    reasons.append(f"Posts mention {B}")

            if any(f"Posts mention {B}" == r for r in reasons):
                score += 3
            if any(r.startswith(f"{LMS} file names") for r in reasons):
                score += 4
            if any(r.startswith(f"Same file as a {B} file") for r in reasons):
                score += 6
            if hit_courses:
                score += min(6, 2 * len(hit_courses)); reasons.append(f"{B} course or lesson titles: " + ", ".join(sorted(hit_courses)[:4]))
            if any(r.startswith("Sale") for r in reasons):
                score += 2
            # Everything above is evidence of TAAI content; below, only links.
            taai_score = score
            if depth > 0:
                score += 1
            # Pirate neighbours: linked (either way) with channels we know are
            # pirates. 2 points each, at most 6, so it takes 2 to make a find
            # on its own; forwarding to or from a pirate adds 1.
            near = sorted(x for x in neighbours.get(me, set()) if x in pirates and x != me)
            if near:
                score += min(6, 2 * len(near)) + (1 if any((me, x) in fwd_pairs for x in near) else 0)
                shown = ", ".join(("@" + x[2:]) if x.startswith("u:") else x for x in near[:4])
                reasons.append(f"Linked with {len(near)} known pirate channel{'s' if len(near) > 1 else ''}: {shown}")
            # Same uploader: someone who uploaded or posted files here also did
            # in a known pirate channel.
            shared = sorted({c for u, chans in posted_in.items() if me in chans for c in chans if c in pirates and c != me})
            if shared:
                score += min(6, 3 * len(shared))
                shown = ", ".join(("@" + x[2:]) if x.startswith("u:") else x for x in shared[:4])
                reasons.append(f"Same uploader as known pirate channel{'s' if len(shared) > 1 else ''}: {shown}")
            note_node(me, tg_id=str(ch.id), username=uname, title=title, kind="channel" if ch.broadcast else "group",
                      subscribers=subs, restricted=False, score=taai_score, reasons=list(dict.fromkeys(reasons))[:8], read_at=now_iso)

            # Admins of suspect groups, and who they are (bio links, personal
            # channel, channels named after them). Broadcast channels hide their
            # admins; their comment group (read next) usually has the same ones.
            suspect = taai_score > 0 or me in pirates or hub
            people = []
            if suspect and getattr(ch, "megagroup", False) and admin_groups < MAX_ADMIN_GROUPS:
                admin_groups += 1
                try:
                    admins = await call(client.get_participants, ch, filter=types.ChannelParticipantsAdmins(), limit=50)
                    for u in admins or []:
                        if u.bot:
                            continue  # group tools (Rose, SangMata...) are admins of thousands of groups
                        note_edge(note_person(u.id, u), me, "admin", link)
                        people.append(u)
                except Stop:
                    raise
                except Exception:
                    pass  # hidden admin list
            if suspect:
                for m in uniq.values():
                    if isinstance(getattr(m, "from_id", None), types.PeerUser) and isinstance(getattr(m, "sender", None), types.User) and not m.sender.bot:
                        if ("user:" + str(m.sender.id), me, "uploaded") in edges:
                            people.append(m.sender)
            for u in people:
                if u.id in people_done or people_lookups >= MAX_PEOPLE_LOOKUPS:
                    continue
                people_done.add(u.id)
                people_lookups += 1
                pk = note_person(u.id, u)
                try:
                    fu = await call(client, functions.users.GetFullUserRequest(u))
                    bio = (fu.full_user.about or "") if fu else ""
                    if bio:
                        note_node(pk, reasons=["Bio: " + bio[:160]])
                        for name in {n for n in TME_RE.findall(bio)} | set(AT_RE.findall(bio)):
                            if name.lower() in SKIP_USERNAMES:
                                continue
                            note_edge(pk, key_of_name(name), "bio", None)
                            await resolve(name, depth + 1, "in the bio of " + pk)
                    pcid = getattr(fu.full_user, "personal_channel_id", None) if fu else None
                    pc = next((c for c in (fu.chats if fu else []) if getattr(c, "id", None) == pcid), None) if pcid else None
                    if isinstance(pc, types.Channel):
                        note_edge(pk, key_of(pc), "personal", None)
                        enqueue(pc, depth + 1, "personal channel of " + pk)
                    uname = getattr(u, "username", None)
                    if uname and len(uname) >= 5:
                        res = await call(client, functions.contacts.SearchRequest(q=uname, limit=10))
                        for c2 in (res.chats if res else []):
                            if isinstance(c2, types.Channel) and uname.lower()[:6] in ((c2.username or "") + " " + (c2.title or "")).lower().replace(" ", ""):
                                note_edge(pk, key_of(c2), "named", None)
                                enqueue(c2, depth + 1, "named after " + pk)
                except Stop:
                    raise
                except Exception as e:
                    print("person lookup failed:", type(e).__name__)

            # Evidence: the TAAI posts of a channel with TAAI content, saved as
            # they are now; cloud links from its posts (all of them when the
            # channel has TAAI content, else only the TAAI posts).
            if taai_score >= TAAI_MIN and me not in cleared:
                for m in sample_msgs:
                    post = f"{link}/{m.id}"
                    snd = getattr(m, "sender", None)
                    fwd = getattr(getattr(m, "forward", None), "chat", None) or getattr(getattr(m, "forward", None), "sender", None)
                    rec = {
                        "post_link": post, "channel_key": me, "channel_link": link, "channel_title": title,
                        "posted_at": m.date.isoformat() if m.date else None, "text": (m.message or "")[:4000],
                        "file_name": (m.file.name if m.file else None), "file_size": (m.file.size if m.file else None),
                        "duration_s": int(getattr(m.file, "duration", 0) or 0) if m.file else None,
                        "views": getattr(m, "views", None), "forwards": getattr(m, "forwards", None),
                        "sender_id": str(m.sender_id) if isinstance(getattr(m, "from_id", None), types.PeerUser) else None,
                        "sender_username": getattr(snd, "username", None) if isinstance(snd, types.User) else None,
                        "fwd_from": (getattr(fwd, "username", None) or getattr(fwd, "title", None) or getattr(fwd, "first_name", None)) if fwd else None,
                    }
                    rec["record_sha256"] = hashlib.sha256(json.dumps(rec, sort_keys=True, ensure_ascii=False, default=str).encode()).hexdigest()
                    captures.setdefault(post, rec)
            cloud_src = uniq.values() if (taai_score >= TAAI_MIN or me in pirates) and me not in cleared else sample_msgs
            for m in cloud_src:
                for url, host in cloud_links_in(m):
                    clouds.setdefault(url, {"url": url[:500], "host": host, "channel_link": link, "channel_title": title,
                                            "post_link": f"{link}/{m.id}", "snippet": (m.message or "")[:300], "last_seen_at": now_iso})

            # A find needs real TAAI evidence (TAAI_MIN): a post merely
            # mentioning TAAI (3) isn't enough, teachers' own channels do that.
            # Links to pirates only add to its score.
            if taai_score >= TAAI_MIN and score >= MIN_SCORE and me not in cleared:
                pirates.add(me)
                reasons = list(dict.fromkeys(reasons))
                found[link] = {
                    "link": link, "kind": "channel" if ch.broadcast else "group", "title": title, "username": uname,
                    "tg_id": str(ch.id), "subscribers": subs, "score": score, "reasons": reasons,
                    "sample_links": samples, "file_names": files, "found_via": via,
                    "matched_terms": sorted(chan_terms.get(ch.id, [])),
                    "last_seen_at": datetime.now(timezone.utc).isoformat(),
                }
                if depth < MAX_DEPTH:
                    for name in list(trail) + sorted(other_trail - trail):
                        await resolve(name, depth + 1, "linked from " + link)

        # Credits on video thumbnails ("ripped by", @handles, watermarks):
        # the few people who rip the courses, seen through every copy.
        if thumbs and ANTHROPIC_KEY:
            await read_thumbnails(client, thumbs, note_node, note_edge)
        elif thumbs:
            print(f"{len(thumbs)} thumbnails not read (no ANTHROPIC_API_KEY)")

        # Invite links seen in matching posts: peek without joining
        for h, via in list(invites.items())[:40]:
            try:
                inv = await call(client, functions.messages.CheckChatInviteRequest(hash=h))
            except Stop:
                raise
            except (errors.InviteHashExpiredError, errors.InviteHashInvalidError):
                continue
            except Exception:
                continue
            title = getattr(inv, "title", None) or getattr(getattr(inv, "chat", None), "title", "") or ""
            subs = getattr(inv, "participants_count", None)
            note_node("invite:" + h, title=title or None, kind="invite", subscribers=subs)
            score = (5 if mentions_taai(title) else 0) + (4 if mentions_manoj(title) else 0) + (2 if course_hits(title) else 0) + 1
            if score >= MIN_SCORE:
                link = "https://t.me/+" + h
                found[link] = {
                    "link": link, "kind": "invite", "title": title, "username": None, "tg_id": None,
                    "subscribers": subs, "score": score, "reasons": [f"Private invite link whose name mentions {B}"],
                    "sample_links": [], "file_names": [], "found_via": via, "matched_terms": [],
                    "last_seen_at": datetime.now(timezone.utc).isoformat(),
                }
    except Stop as e:
        print(str(e))
    finally:
        db.save(list(found.values()))
        db.save_graph(nodes, edges)
        db.save_fingerprints(list(new_fps.values()))
        db.save_rows("piracy_captures", list(captures.values()), "post_link", keep_first=True)
        db.save_rows("piracy_cloud_links", list(clouds.values()), "url")
        for row in found.values():
            for t in row.get("matched_terms") or []:
                if t in term_stats:
                    term_stats[t]["finds"] += 1
        # Learned terms: new ones, plus hit counts of the ones searched this
        # run; a term that found nothing RETIRE_AFTER runs in a row retires.
        if learned_rows is not None:
            upd = list(new_terms.values())
            for t in learned_use:
                st = term_stats.get(t) or {}
                if not st.get("searched"):
                    continue  # no suspicious chat this run: says nothing about the term
                old = learned_all[t.lower()]
                hit = (st.get("inside") or 0) > 0
                miss = 0 if hit else (old.get("runs_without_hit") or 0) + 1
                upd.append({"term": old["term"], "source": old.get("source"), "kind": old.get("kind"), "learned_at": old.get("learned_at"),
                            "hits": (old.get("hits") or 0) + (st.get("inside") or 0), "runs_without_hit": miss,
                            "last_hit_at": now_iso if hit else old.get("last_hit_at"),
                            "status": "retired" if miss >= RETIRE_AFTER else old.get("status", "active")})
            db.save_learned_terms(upd)
            if new_terms:
                print("learned terms:", ", ".join(r["term"] for r in new_terms.values()))
        elif new_terms:
            print(f"{len(new_terms)} terms could be learned, but piracy_learned_terms doesn't exist yet (run its SQL)")
        db.save_run({
            "duration_s": int(time.time() - started), "candidates": len(found), "lookups": resolves,
            "post_searches": post_searches, "term_stats": term_stats,
        })
        await client.disconnect()
        await web.aclose()
    print(f"web preview: {PREVIEW['channels']} channels searched without the account ({PREVIEW['fetches']} pages, "
          f"{PREVIEW['saved']} account searches saved), preview off for {PREVIEW['off']}")
    print(f"done in {int(time.time() - started)}s: {len(found)} candidates, {resolves} lookups, {post_searches} post searches, "
          f"network +{len(nodes)} channels / {len(edges)} links saved, {deep_reads} read deeply, {len(new_fps)} new fingerprints, "
          f"{len(captures)} posts saved as evidence, {len(clouds)} cloud links")


if __name__ == "__main__":
    asyncio.run(scan())
