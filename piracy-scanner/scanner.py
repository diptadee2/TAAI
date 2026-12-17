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
from datetime import datetime, timedelta, timezone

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
# Pictures (2026-12-17): photos and file thumbnails in suspicious channels whose
# text never names the brand are shown to Claude Haiku, which says whether the
# brand's name, people or watermark is visible. Small: at most 4 per channel and
# MAX_PICS per run (a few cents), on this computer or GitHub, never on Netlify.
MAX_PICS = 40
MAX_PICS_PER_CHANNEL = 4
MAX_PIC_BYTES = 450_000
PICS = {"checked": 0, "seen": 0, "channels": 0}
ANTHROPIC_KEY = None       # set after .env is loaded

CREDIT_WORDS = r"(?:credits?|ripped\s+by|rip\s+by|uploaded\s+by|upload\s+by|leaked\s+by|courtesy|shared\s+by|provided\s+by)"
CREDIT_RE = re.compile(CREDIT_WORDS + r"\s*[:\-–=]?\s*(@?[A-Za-z0-9_][\w .&-]{2,40})", re.I)

# Other coaching brands: a channel sharing several of them is a piracy hub,
# where TAAI files can sit renamed among everyone else's.
OTHER_BRANDS = []         # brand profile "other_brands"
MAX_DEPTH = 2
PAUSE = (1.5, 3.5)         # seconds between Telegram calls
WATCH_DAYS = {"high": 1, "normal": 3, "low": 7}   # watch list: how often each priority is read again
MAX_WATCH_INVITES = 40     # watched private invite links peeked per run (no joining)
NEW_POSTS_LIMIT = 200      # posts read from a watched channel since the last read
MAX_EVIDENCE_POSTS = 50    # brand posts saved per known pirate channel per run (dated upload record)
MAX_QR = 20                # payment QR images read per run
WEAK_ASIDE_DAYS = 7        # weak finds still new after this many days (and seen again) are set aside
MAX_POST_SEARCHES = 5      # "search public posts" per run (the account gets 10 free a day; leave 5 for manual use)
REVERSE_POST_SEARCHES = 2  # of those, kept for reverse searches: where a known pirate's username or invite link was posted
REVERSE_TARGETS = 2        # known pirates reverse-searched per run (rotates: random among those still up)
# Channels that delete their own posts on a timer (2026-12-17): Telegram's
# auto-delete (ttl_period). Up to a week counts as "purging": read on every
# run, and PIRACY_MODE=purging (the scheduled GitHub run, twice a day) reads
# only them, so each post is saved as evidence before it disappears.
PURGE_MAX_S = 7 * 86400
PURGING_ONLY = os.environ.get("PIRACY_MODE") == "purging" or "--purging" in sys.argv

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


# Supplying vs asking (2026-12-15). A student asking "anyone has the TAAI
# course? pls dm" is not a pirate: requests never make anyone a suspect and
# are only counted (no names) in piracy_requests. "dm" alone is no longer a
# sale word; a price or an offer ("dm me for", "UPI", "selling") still is.
PRICE_RE = re.compile(r"(₹|\brs\.?|\binr)\s?\d|\d\s?(₹|/-|\brs\b|\binr\b)|\bfee\b|\bprice\b", re.I)
# Payment or contact words: a seller even when the post also asks something.
PAY_RE = re.compile(r"\b(dm\s?(me\s)?(for|to\s(buy|get|purchase))|contact\s?(me|for|on|@)|upi|paytm|g\s?pay|phone\s?pe|whatsapp\s?(me|no|number|on)|payment|pay\s?(now|here|via|on))\b", re.I)
# General sale words: lose to a question ("anyone selling the course?").
OFFER_RE = re.compile(r"\b(for\s?sale|selling|sell\s?(kr|kar|kro|karo|ho)|available\s?(here|now|at|in|with)|buy\s?(now|from|here|it)|lowest\s?price|cheapest|all\s?(courses|batches)\s?(available|at|for)|premium\s?(course|batch)es)\b", re.I)
REQUEST_RE = re.compile(r"\b(any\s?one|anybody|someone|somebody|koi|kisi|kis\s?ke)\b[^.\n]{0,60}\b(have|has|got|share|send|paas|pass|hai|he|h|dedo|de\s?do|bhej)\b"
                        r"|\b(need|needed|i\s?want|chahiye|chaiye|chahie|chaahiye|milega|milegi|mil\s?jayega|mil\s?sakta|bhej\s?do|bhejo|bhej\s?dena|send\s?(me|pls|plz|please)"
                        r"|share\s?(pls|plz|please|kr|kar|karo|krdo|kardo|kro)|(pls|plz|please)\s?(share|send|dm|provide|help)|dm\s?(me\s)?(pls|plz|please)|link\s?(do|dedo|de\s?do|pls|plz|chahiye|send)"
                        r"|is\s?there\s?any|does\s?any|do\s?you\s?have|kya\s?(kisi|koi)|where\s?(can|to)\s?(i\s)?(get|find|buy))\b", re.I)
AMOUNT_RE = re.compile(r"(₹|\brs\.?|\binr)\s?\d|\d\s?(₹|/-|\brs\b|\binr\b)", re.I)
ASK_PRICE_RE = re.compile(r"\b(what'?s|what\s?is|how\s?much|kitne\s?(ka|ki|ke|me|mein)|kitna|price\s?(kya|kitna|\?)|fees?\s?(kya|kitni|\?))", re.I)
COURSE_FILE_EXT = (".mp4", ".mkv", ".mov", ".avi", ".webm", ".pdf", ".zip", ".rar", ".7z", ".ppt", ".pptx")


def is_course_file(m):
    """A video, or a document that looks like course material (not a sticker or a screenshot)."""
    f = getattr(m, "file", None)
    if not f:
        return False
    name = (f.name or "").lower()
    mime = (getattr(f, "mime_type", None) or "").lower()
    return mime.startswith("video/") or name.endswith(COURSE_FILE_EXT) or (bool(name) and (f.size or 0) >= FP_MIN_BYTES and not mime.startswith("image/"))


def other_brand_only(blob):
    """Names another coaching brand and not ours: someone else's course."""
    n = norm(blob)
    return any(b in n for b in OTHER_BRANDS) and not (mentions_taai(blob) or mentions_manoj(blob))


# Official links (2026-12-16, "anyone taai's site link or course page link can also
# count as piracy?" / "the pirates generally give payment information like upi in
# chat"): a post whose links go to the brand's own site, LMS or channels is a
# promotion, not a sale, but only when it has no "message me" cue and no price
# other than the brand's real ones (site_pricing price / price_old + price_hints).
# Pirates take payment in private chat, so a cheap price or a DM cue next to the
# official link still counts as a sale. Same rule in lib/piracy-preview.js.
OFFICIAL_DOMAINS = ()
OFFICIAL_AMOUNTS = set()
CONTACT_RE = re.compile(r"\b(dm|d\.m|pm|inbox|ib|msg|ping|text\s?me|message\s?me|contact|whatsapp|wa\.me|call\s?me|reach\s?me|interested)\b", re.I)
PHONE_RE = re.compile(r"(?<!\d)(?:\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}(?!\d)")
AMOUNT_RES = (
    re.compile(r"(?:₹|\brs\.?|\binr)\s?(\d[\d,]*(?:\.\d+)?)\s?(k)?", re.I),
    re.compile(r"(\d[\d,]*(?:\.\d+)?)\s?(k)\b", re.I),
    re.compile(r"(\d[\d,]*(?:\.\d+)?)()\s?(?:₹|/-|\brs\b|\binr\b|\bonly\b)", re.I),
    re.compile(r"(?:\b(?:just|only|at|for|price|fees?)|@)\s?(\d[\d,]{2,}(?:\.\d+)?)\s?(k)?", re.I),
)


def amounts_in(text):
    """Prices in a post: "₹19,999", "25k", "999/-", "just 499". Years (2020-2035) without ₹ or k are skipped."""
    out = {}
    for rx in AMOUNT_RES:
        for m in rx.finditer(text or ""):
            try:
                v = float(m.group(1).replace(",", ""))
            except ValueError:
                continue
            k = bool(m.group(2))
            if not k and 2020 <= v <= 2035 and not re.search(r"₹|rs|inr", m.group(0), re.I):
                continue
            out[m.start(1)] = v * 1000 if k else v
    return list(out.values())


# Students (2026-12-16, "promotion only happens in the two channels or groups of
# taai except it's mostly students sharing testimonials"): outside the brand's own
# channels, a post about a result or thanks (AIR, marks, cleared, thank you...)
# with no file, cloud link, payment words, sale words or non-brand price is a
# student, not a pirate, even with "dm me" or someone's @. Same in piracy-preview.js.
MONEY_RE = re.compile(r"\b(upi|paytm|g\s?pay|phone\s?pe|payment|pay\s?(now|here|via|on)|buy|purchase)\b", re.I)
TESTI_RE = re.compile(r"\b(air\s?\d|all\s?india\s?rank|rank(ed)?\s?\d|\d+\s?marks|scored|cleared|qualified|selected|got\s+(into|admission|a\s?call)|thank(s|\s?you|ful)|grateful|testimonial|my\s+(result|journey|experience)|mentors?|helped\s+me)\b", re.I)

# Hindi / Hinglish (2026-12-16, "sale can also be in hindi or hinglish"): the same
# sale, payment, contact, price and thanks checks also match Hinglish ("bech rahe",
# "sasta milega", "jisko chahiye dm karo", "paise bhejo", "499 rupaye") and
# Devanagari ("बेच", "पैसे भेजो", "मैसेज करो"). Same lists in lib/piracy-preview.js.
OFFER_HI = r"bech(na|ne|ni|ta|te|ti|unga|enge|o|rahe|raha|rha|rhe|denge|dunga)|bik\s?(raha|rha|rahe|rhe|rahi|rhi)|sast[aei]\s?(me|mein|mai|price|daam|dam|rate)|kam\s?(price|daam|dam|rate|keemat|kimat)\s?(me|mein|mai|pe|par)|aadh[ae]\s?(price|daam|dam|keemat)|half\s?price|(jis(ko|e|ne)|jin(ko|he))\s?(bhi\s)?[^.\n?]{0,40}?\b(chahiye|chaiye|chahie|lena)|lena\s?(ho|hai|h|he)\s?(to|toh|tho)"
OFFER_DEVA = "बेच|बिक रह|सस्त|आधे दाम|(जिसको|जिसे|जिनको)[^.\n?]{0,40}चाहिए|लेना हो तो"
PAY_HI = r"paise\s?(bhej|de|do|daal|dal)\w*|paisa\s?(bhej|de|do)\w*|payment\s?(kar|kr|bhej)\w*|pay\s?(kar|kr)\w*|qr\s?(code\s?)?(scan|bhej)\w*|(lene|kharidne|purchase)\s?(ke\s?liye|keliye|ko|ka)\s?(dm|msg|message|contact|inbox|whatsapp|call)|(dm|msg|message|contact|inbox|whatsapp)\s?(kar|kr)\w*\s?(lene|kharidne)"
PAY_DEVA = "पैसे भेज|पेमेंट|भुगतान|यूपीआई|पेटीएम|फोनपे|गूगल पे|क्यूआर"
CONTACT_HI = r"(dm|msg|message|inbox|contact|whatsapp|call|ping)\s?(kar|kr|kijiye|karein|karen)\w*|personal\s?(me|mein|mai|pe|par)|baat\s?(kar|kr)\w*|number\s?(do|de|par|pe|bhej)\w*|sampark"
CONTACT_DEVA = "मैसेज|संपर्क|डीएम|इनबॉक्स|व्हाट्सएप|कॉल कर|बात कर"
MONEY_HI = r"paise|paisa|rupaye|rupay|rupiye|rupees?|kharid\w*|bech\w*|payment\s?(kar|kr)\w*"
MONEY_DEVA = "पैसे|रुपये|रुपए|खरीद|बेच|पेमेंट|यूपीआई"
PRICE_HI = r"rupaye|rupay|rupiye|rupees?|daam|keemat|kimat"
PRICE_DEVA = "रुपये|रुपए|कीमत|दाम|फीस"
TESTI_HI = r"shukriya|dhanyavaa?d|dhanyawaa?d|(select|clear|qualify)\s?ho\s?(gaya|gayi|gya|gyi)|rank\s?(aayi|ayi|aai|aaya|aya)"
TESTI_DEVA = "धन्यवाद|शुक्रिया|सिलेक्ट हो|क्लियर हो|रैंक आ"
PAYW_HI = r"paise|paisa|bhejo|bhej\s?do|kharid\w*"
PAYW_DEVA = "पैसे|भेजो|पेमेंट|खरीद"


def _with_hi(rx, hi, deva):
    return re.compile(rx.pattern + r"|\b(?:" + hi + r")\b|" + deva, re.I)


# SELL_RE: Hinglish offers that outrank request words ("jisko chahiye dm karo" is a seller,
# though "chahiye" alone is someone asking). "available hai" stays out: "available hai?" asks.
SELL_RE = re.compile(r"\b(?:" + OFFER_HI + r")\b|" + OFFER_DEVA, re.I)
OFFER_RE = _with_hi(OFFER_RE, OFFER_HI + r"|available\s?(hai|h|he)", OFFER_DEVA + "|उपलब्ध है")
PAY_RE = _with_hi(PAY_RE, PAY_HI, PAY_DEVA)
CONTACT_RE = _with_hi(CONTACT_RE, CONTACT_HI, CONTACT_DEVA)
MONEY_RE = _with_hi(MONEY_RE, MONEY_HI, MONEY_DEVA)
PRICE_RE = _with_hi(PRICE_RE, PRICE_HI, PRICE_DEVA)
TESTI_RE = _with_hi(TESTI_RE, TESTI_HI, TESTI_DEVA)
AMOUNT_RE = re.compile(AMOUNT_RE.pattern + r"|\d\s?(rupaye|rupay|rupiye|rupees?|रुपये|रुपए|रु)|रु\.?\s?\d", re.I)
AMOUNT_RES = AMOUNT_RES + (
    re.compile(r"(\d[\d,]*(?:\.\d+)?)()\s?(?:rupaye|rupay|rupiye|rupees?|रुपये|रुपए|रु)", re.I),
    re.compile(r"(?:\b(?:sirf|bas|matra|keval|kewal)|सिर्फ|मात्र|केवल)\s?(\d[\d,]{2,}(?:\.\d+)?)\s?(k)?", re.I),
    re.compile(r"(\d[\d,]{2,}(?:\.\d+)?)()\s?(?:(?:me|mein|mai|m)\b|में)", re.I),
)


def official_amount(v):
    return any(abs(v - o) <= max(50, o * 0.03) for o in OFFICIAL_AMOUNTS)


def official_promo(text, links):
    """'promo' when the post only points people to the brand's own site/LMS/channels,
    'sale' when it does so with a price that isn't one of the brand's (a reseller
    using the course page), None when there's no official link or a contact cue."""
    low = (text or "").lower()
    own = [d for d in OFFICIAL_DOMAINS if d and d in low]
    own += [n for n in links if n.lower() in OWN_USERNAMES]
    if not own:
        return None
    # Promotion only happens in the brand's own channels (2026-12-16): elsewhere the
    # official link with a "message me" cue is a reseller (students were let through
    # earlier by TESTI_RE).
    if CONTACT_RE.search(text) or PHONE_RE.search(text):
        return "sale"
    if any(n.lower() not in OWN_USERNAMES and not n.lower().endswith("bot") for n in AT_RE.findall(text)):
        return "sale"
    return "promo" if all(official_amount(v) for v in amounts_in(text)) else "sale"


def message_kind(m):
    """'supply' (a course file, a cloud or bot link, or an offer to sell),
    'promo' (only the brand's own links, real prices, no "message me"),
    'student' (a result or thanks, nothing offered),
    'request' (asking for it), or 'chat'."""
    text = m.message or ""
    if is_course_file(m) or cloud_links_in(m):
        return "supply"
    if TESTI_RE.search(text) and not OFFER_RE.search(text) and not MONEY_RE.search(text) \
            and all(official_amount(v) for v in amounts_in(text)):
        return "student"   # "dm me for strategy" from a student isn't a sale
    if PAY_RE.search(text):
        return "supply"
    official = official_promo(text, links_in(m))
    if official:
        return "promo" if official == "promo" else "supply"
    words = re.sub(r"https?://\S+", " ", text)   # a "?" inside a link isn't a question (2026-12-16)
    if not AMOUNT_RE.search(text) and not SELL_RE.search(words) and (REQUEST_RE.search(words) or ASK_PRICE_RE.search(words) or "?" in words):
        return "request"
    if OFFER_RE.search(text) or PRICE_RE.search(text) or (PRICE_HINT_RE and PRICE_HINT_RE.search(text)) \
            or (MONEY_RE.search(text) and re.search(r"\b[1-9]\d{2,5}\b|\d\s?k\b", text)):
        return "supply"
    if any(n.lower().endswith("bot") for n in links_in(m)):
        return "supply"
    return "chat"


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


# Payment details in sale posts (2026-12-13): UPI ids, phone numbers next to
# pay/contact words, emails, payment-page links. Saved to piracy_payments and
# drawn on the map, so one UPI id behind many channels shows up.
UPI_PSP = ("ybl|ibl|axl|apl|yapl|rapl|okaxis|oksbi|okhdfcbank|okicici|okbizaxis|paytm|ptyes|ptsbi|ptaxis|pthdfc|pthdfcbank|upi|ikwik|"
           "fbl|axisbank|axisb|sbi|icici|hdfcbank|hdfcbankjd|kotak|kkbk|yesbank|yespay|ybl|jupiteraxis|freecharge|waaxis|wahdfcbank|wasbi|"
           "waicici|naviaxis|superyes|timecosmos|slc|pingpay|kbl|idfcbank|idfcfirst|federal|indus|rbl|aubank|dbs|citi|hsbc|barodampay|cnrb|"
           "pnb|unionbank|uboi|boi|centralbank|mahb|abfspay|airtel|jio|postbank|dlb|ezeepay|pockets|mbk|paytmbank|abcdicici|zoicici|"
           "tapicici|goaxb|axb|oneyes|yescred|rmhdfcbank|cmsidfc|ratn|equitas|fam|amazonpay|apay|gpay|okpay|nsdl|jsb|sib|tjsb|dcb|csbpay|ubi")
UPI_RE = re.compile(r"(?<![\w.@-])([a-z0-9][a-z0-9._-]{1,60}@(?:" + UPI_PSP + r"))(?![\w.@-])", re.I)
UPI_PAY_RE = re.compile(r"upi://pay\?[^\s]*?\bpa=([^&\s]+)", re.I)
EMAIL_RE = re.compile(r"(?<![\w.+-])([a-z0-9][a-z0-9._%+-]{0,63}@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,10})(?![\w-])", re.I)
PHONE_RE = re.compile(r"(?<![\d+@.\w])(?:\+?91[\s-]?|0)?([6-9]\d{4})[\s-]?(\d{5})(?![\d@])")
WA_RE = re.compile(r"(?:wa\.me|api\.whatsapp\.com/send\?phone=)/?\+?(?:91)?([6-9]\d{9})\b", re.I)
PAYLINK_RE = re.compile(r"(?:https?://)?(?:www\.)?((?:rzp\.io/(?:l|i|rzp)/[\w-]+|razorpay\.me/@?[\w.-]+|pages\.razorpay\.com/[\w/-]+|"
                        r"cosmofeed\.com/vp/[\w-]+|superprofile\.bio/[\w/-]+|imjo\.in/[\w-]+|instamojo\.com/@?[\w/-]+|paytm\.me/[\w-]+|"
                        r"topmate\.io/[\w/-]+|phon\.pe/[\w-]+|p\.paytm\.me/[\w/-]+|payu\.in/[\w/-]+|u\.payu\.in/[\w-]+|graphy\.com/[\w/-]+|"
                        r"exlyapp\.com/[\w/-]+|tagmango\.com/[\w/-]+|buymeacoffee\.com/[\w-]+|stripe\.com/[\w/-]+|buy\.stripe\.com/[\w-]+))", re.I)
PAY_WORDS_RE = re.compile(r"\b(pay|payment|paid|upi|gpay|g-pay|google\s?pay|phonepe|phone\s?pe|paytm|qr|scan|whats\s?app|wa|call|contact|"
                          r"dm|inbox|buy|purchase|price|fee|fees|rs\.?|inr|order|admin|msg|message)\b|₹", re.I)
PAY_WORDS_RE = _with_hi(PAY_WORDS_RE, PAYW_HI, PAYW_DEVA)
EMAIL_SKIP = ("example.com", "telegram.org", "t.me")


def payments_in(text, own_domains=()):
    """[(kind, value, context)] in one post. Phones and emails only next to a
    pay/contact word, so ordinary numbers in lecture posts are left alone."""
    text = text or ""
    out = {}
    paywords = bool(PAY_WORDS_RE.search(text))
    for m in UPI_PAY_RE.finditer(text):
        v = re.sub(r"%40", "@", m.group(1), flags=re.I).lower()
        if "@" in v:
            out[v] = ("upi", m.start())
    for m in UPI_RE.finditer(text):
        out.setdefault(m.group(1).lower(), ("upi", m.start()))
    for m in PAYLINK_RE.finditer(text):
        out.setdefault(m.group(1).rstrip("/.").lower(), ("paylink", m.start()))
    for m in WA_RE.finditer(text):
        out.setdefault(m.group(1), ("phone", m.start()))
    if paywords:
        for m in PHONE_RE.finditer(text):
            out.setdefault(m.group(1) + m.group(2), ("phone", m.start()))
        for m in EMAIL_RE.finditer(text):
            v = m.group(1).lower()
            dom = v.split("@", 1)[1]
            if v in out or re.fullmatch(r"(?:" + UPI_PSP + r")", dom.split(".")[0], re.I) and "." not in dom:
                continue
            if any(dom == d or dom.endswith("." + d) for d in tuple(own_domains) + EMAIL_SKIP):
                continue
            out.setdefault(v, ("email", m.start()))
    res = []
    for v, (kind, at) in out.items():
        ctx = re.sub(r"\s+", " ", text[max(0, at - 80): at + 80]).strip()
        res.append((kind, v, ctx))
    return res


try:
    import cv2 as _cv2
    import numpy as _np
except Exception:
    _cv2 = None


def qr_payments(image_bytes):
    """UPI ids in a payment QR code image; [] without opencv."""
    if not _cv2 or not image_bytes:
        return []
    try:
        img = _cv2.imdecode(_np.frombuffer(image_bytes, _np.uint8), _cv2.IMREAD_COLOR)
        if img is None:
            return []
        det = _cv2.QRCodeDetector()
        ok, texts, _, _ = det.detectAndDecodeMulti(img)
        texts = list(texts) if ok else []
        if not texts:
            t, _, _ = det.detectAndDecode(img)
            texts = [t] if t else []
        out = []
        for t in texts:
            for kind, v, _ in payments_in(t or ""):
                if kind in ("upi", "paylink"):
                    out.append((kind, v))
        return out
    except Exception:
        return []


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
        f"Same file as a {name} file", f"{b['lms_name']} file names with {name}", f"{name} name or watermark in a picture"])


def load_official(db):
    """The brand's own domains and real prices, for official_promo()."""
    global OFFICIAL_DOMAINS, OFFICIAL_AMOUNTS
    OFFICIAL_DOMAINS = tuple({re.sub(r"^www\.", "", re.sub(r"^https?://", "", str(v or "")).split("/")[0]).lower()
                              for v in (BRAND.get("website"), BRAND.get("platform_url")) if v} - {""})
    amounts = set()
    for r in db.all_rows("site_pricing", "price,price_old"):
        for k in ("price", "price_old"):
            if isinstance(r.get(k), (int, float)) and r[k] > 0:
                amounts.add(float(r[k]))
    for h in BRAND.get("price_hints") or []:
        amounts.update(amounts_in(str(h)))
    OFFICIAL_AMOUNTS = amounts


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
REVERSE = {"targets": [], "searches": 0, "posted_in": 0}   # reverse searches this run
PURGE = {"channels": 0, "posts": 0}   # channels with an auto-delete timer read this run, their posts saved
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
        # PostgREST wants the same keys in every row of one request: send rows
        # grouped by their keys (a row read back with * has more than a new one).
        groups = {}
        for row in rows:
            groups.setdefault(tuple(sorted(row)), []).append(row)
        try:
            for group in groups.values():
                for i in range(0, len(group), 200):
                    r = self.http.post("/" + table, params={"on_conflict": conflict}, content=json.dumps(group[i:i + 200], default=str),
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
        """One row per run with per-term numbers and the scan report."""
        try:
            r = self.http.post("/piracy_scan_runs", content=json.dumps(row, default=str), headers={"Prefer": "return=minimal"})
            if r.status_code >= 300 and "report" in row:
                print("scan report not saved (run the radar SQL); saving the run without it")
                r = self.http.post("/piracy_scan_runs", content=json.dumps({k: v for k, v in row.items() if k != "report"}, default=str),
                                   headers={"Prefer": "return=minimal"})
            if r.status_code >= 300:
                print("run stats not saved (piracy_scan_runs table missing?)")
        except Exception:
            print("run stats not saved")

    # One scan at a time (2026-12-15): scans can start on this computer or on GitHub
    # (the /team "Run a scan" button), and one Telegram session used from two places
    # at once can get logged out. site_settings.piracy_scan_lock = {by, token, at};
    # a lock older than LOCK_HOURS is treated as left over from a crash.
    def take_lock(self, by):
        try:
            r = self.http.get("/site_settings", params={"id": "eq.main", "select": "piracy_scan_lock"})
            if r.status_code != 200:
                print("scan lock not available (run the piracy_scan_lock SQL); going ahead without it")
                return None, None
            rows = r.json()
            cur = rows[0].get("piracy_scan_lock") if rows else None
            if isinstance(cur, dict) and cur.get("at"):
                try:
                    age_h = (datetime.now(timezone.utc) - datetime.fromisoformat(str(cur["at"]).replace("Z", "+00:00"))).total_seconds() / 3600
                except Exception:
                    age_h = LOCK_HOURS + 1
                if age_h < LOCK_HOURS:
                    return None, cur
            token = os.urandom(8).hex()
            self.patch("site_settings", {"id": "main"}, {"piracy_scan_lock": {"by": by, "token": token, "at": datetime.now(timezone.utc).isoformat()}})
            return token, None
        except Exception:
            return None, None

    def release_lock(self, token):
        try:
            r = self.http.get("/site_settings", params={"id": "eq.main", "select": "piracy_scan_lock"})
            cur = (r.json() or [{}])[0].get("piracy_scan_lock") if r.status_code == 200 else None
            if isinstance(cur, dict) and cur.get("token") == token:
                self.patch("site_settings", {"id": "main"}, {"piracy_scan_lock": None})
        except Exception:
            pass

    def has_column(self, table, col):
        try:
            return self.http.get("/" + table, params={"select": col, "limit": "1"}).status_code == 200
        except Exception:
            return False

    def has_table(self, table):
        try:
            return self.http.get("/" + table, params={"select": "*", "limit": "1"}).status_code == 200
        except Exception:
            return False

    def health(self, key, value):
        """site_settings.piracy_health[key] = value (2026-12-17): the scanner's last
        run for the Overview warnings. Best effort: needs the piracy_health column."""
        try:
            r = self.http.get("/site_settings", params={"id": "eq.main", "select": "piracy_health"})
            if r.status_code != 200:
                return False
            cur = ((r.json() or [{}])[0].get("piracy_health")) or {}
            cur[key] = value
            return self.patch("site_settings", {"id": "main"}, {"piracy_health": cur})
        except Exception:
            return False

    def patch(self, table, match, values):
        """Update rows matching {column: value}; False if it failed."""
        try:
            params = {k: "eq." + str(v) for k, v in match.items()}
            r = self.http.patch("/" + table, params=params, content=json.dumps(values, default=str), headers={"Prefer": "return=minimal"})
            return r.status_code < 300
        except Exception:
            return False

    def insert(self, table, rows, ignore_conflict=None):
        if not rows:
            return True
        try:
            params = {"on_conflict": ignore_conflict} if ignore_conflict else {}
            pref = "resolution=ignore-duplicates,return=minimal" if ignore_conflict else "return=minimal"
            r = self.http.post("/" + table, params=params, content=json.dumps(rows, default=str), headers={"Prefer": pref})
            if r.status_code >= 300:
                print(f"{table} not saved ({r.status_code}): run its SQL in supabase/schema.sql")
            return r.status_code < 300
        except Exception:
            return False


async def pause():
    await asyncio.sleep(random.uniform(*PAUSE))


class Stop(Exception):
    pass


CALLS = {"n": 0}          # Telegram account calls made this run (for the scan report)


async def call(coro_fn, *a, **kw):
    """Run a Telegram call; short FloodWaits are waited out, long ones end the run."""
    for _ in range(2):
        try:
            CALLS["n"] += 1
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


def pic_prompt():
    names = list(dict.fromkeys([B] + list(BRAND.get("aliases") or []) + [BRAND.get("full_name") or ""] + list(BRAND.get("people") or []) + list(LMS_MARKS)))
    names = [n for n in names if n]
    return ("These images come from Telegram channels that may share pirated online courses. For each image, say whether it "
            "visibly shows any of these names, logos or watermarks: " + ", ".join(names) + ". Copy the exact words you can read that "
            "contain one of them (a watermark, a slide title, a logo, a name on screen). Do not guess; seen is false when none is clearly visible. "
            'Answer with JSON only: [{"i": 1, "seen": false, "text": ""}]')


async def brand_in_pictures(client, msgs):
    """[(message, words seen)] for the pictures that show the brand. Claude's
    answer only counts when the words it read really name the brand."""
    import anthropic, base64
    imgs = []
    for m in msgs:
        if PICS["checked"] >= MAX_PICS:
            break
        try:
            data = await call(client.download_media, m, file=bytes, thumb=-1)
        except Stop:
            raise
        except Exception:
            continue
        if not data or len(data) < 500 or len(data) > MAX_PIC_BYTES:
            continue
        mt = "image/png" if data[:4] == b"\x89PNG" else "image/webp" if data[8:12] == b"WEBP" else "image/jpeg"
        imgs.append((m, data, mt))
        PICS["checked"] += 1
    if not imgs:
        return []
    content = []
    for j, (_, data, mt) in enumerate(imgs, 1):
        content.append({"type": "text", "text": f"Image {j}:"})
        content.append({"type": "image", "source": {"type": "base64", "media_type": mt, "data": base64.b64encode(data).decode()}})
    content.append({"type": "text", "text": pic_prompt()})
    try:
        ai = anthropic.AsyncAnthropic(api_key=ANTHROPIC_KEY)
        r = await ai.messages.create(model=THUMB_MODEL, max_tokens=800, messages=[{"role": "user", "content": content}])
        text = "".join(b.text for b in r.content if getattr(b, "type", "") == "text")
        items = json.loads(text[text.find("["): text.rfind("]") + 1])
    except Exception as e:
        print("picture reading failed:", type(e).__name__)
        return []
    out = []
    for it in items if isinstance(items, list) else []:
        try:
            m = imgs[int(it.get("i")) - 1][0]
        except Exception:
            continue
        words = str(it.get("text") or "")[:200]
        if it.get("seen") and (mentions_taai(words) or mentions_manoj(words) or has_lms_mark(words)):
            out.append((m, words))
    PICS["seen"] += len(out)
    return out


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


LOCK_HOURS = 3
LOCK = {"db": None, "token": None}


RUN_OK = {"done": False, "why": None, "skip": False}   # how the run ended, for scan_health()


def ttl_words(s):
    """86400 -> '1 day', 3600 -> 'hour'."""
    s = int(s or 0)
    if s and s % 86400 == 0:
        d = s // 86400
        return "day" if d == 1 else ("week" if d == 7 else f"{d} days")
    if s and s % 3600 == 0:
        h = s // 3600
        return "hour" if h == 1 else f"{h} hours"
    return f"{max(1, s // 60)} minutes"


async def scan():
    if os.environ.get("GITHUB_ACTIONS") and not SESSION:
        print("Scanner not set up on GitHub (no TG_SESSION secret); skipping.")
        RUN_OK["why"] = "GitHub has no Telegram login for the scanner (TG_SESSION secret missing)"
        return
    if not (API_ID and API_HASH and SUPABASE_URL and SUPABASE_KEY):
        sys.exit("Missing or wrong values in .env: fill in TG_API_ID (numbers only), TG_API_HASH, TG_PHONE, SUPABASE_URL and SUPABASE_SERVICE_KEY.")
    db = Supabase()
    if PURGING_ONLY and ((db.brand() or {}).get("auto") or {}).get("purging") is False:
        print("Reading channels that delete their posts is switched off in /team > Piracy > Settings; nothing to do.")
        RUN_OK["skip"] = True
        return
    token, busy = db.take_lock("github" if os.environ.get("GITHUB_ACTIONS") else "this computer")
    if busy:
        print(f"Another scan is already running (started on {busy.get('by')} at {busy.get('at')}); not starting a second one.")
        if PURGING_ONLY:
            RUN_OK["skip"] = True   # the running scan reads them too
        return
    LOCK["db"], LOCK["token"] = db, token
    apply_brand(db.brand())
    load_official(db)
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
    print(f"scan started for {B}, {len(terms)} terms" + (" (only channels that delete their posts)" if PURGING_ONLY else ""))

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
    log_status = {}       # key -> statuses of its takedown log rows
    for row in db.all_rows("piracy_reports", "link,status"):
        k = key_of_link(row.get("link"))
        if k:
            pirates.add(canon(k))
            log_status.setdefault(canon(k), set()).add(row.get("status") or "")
    cleared = set()       # finds the team marked "Not piracy": never a known pirate
    cand_rows = db.all_rows("piracy_candidates", "id,link,status,score,reasons,sample_links,file_names,first_seen_at,last_seen_at")
    cand_by_link = {r["link"]: r for r in cand_rows if r.get("link")}
    cand_status = {}      # key -> find status
    for row in cand_rows:
        k = key_of_link(row.get("link"))
        if k:
            cand_status[canon(k)] = row.get("status")
        if k and row.get("status") in ("confirmed", "pending", "hold"):  # notice sent, act later, or investigating
            pirates.add(canon(k))
        elif k and row.get("status") == "dismissed":
            cleared.add(canon(k))
    # Members of pirate networks made in /team count as confirmed too.
    net_state = {n["id"]: n for n in db.all_rows("piracy_networks", "id,name,state")}
    members = db.all_rows("piracy_network_members", "network_id,key,link,kind")
    nets_of = {}          # key -> network ids it is a member of
    for row in members:
        k = key_of_link(row.get("link")) or (row.get("key") if re.match(r"^(user|pay|credit|invite|tg|u):", row.get("key") or "") else None)
        if k:
            nets_of.setdefault(canon(k), set()).add(row.get("network_id"))
            if (row.get("kind") or "") in ("channel", "group", "invite", "") or k.startswith(("u:", "tg:", "invite:")):
                pirates.add(canon(k))
    pirates = {k for k in pirates if not k.startswith(("user:", "pay:", "credit:"))}
    confirmed = set(pirates)  # log, confirmed / act later / on hold, networks: the only chats terms are learned from
    # Earlier high scorers count only with TAAI evidence: links alone spread
    # into other brands' piracy (the first network run, 2026-12-12).
    for k, n in old_nodes.items():
        if (n.get("score") or 0) >= MIN_SCORE and not n.get("restricted") and has_taai_evidence(n.get("reasons")):
            pirates.add(k)
    own = {"u:" + u for u in OWN_USERNAMES}
    pirates -= own | cleared
    confirmed -= own | cleared

    # Watch list (2026-12-13): every known pirate is read again on a schedule
    # (high daily, normal every 3 days, low weekly) instead of a random pick,
    # and from the second read on only its new posts are read.
    watch_ok = db.has_table("piracy_watch")
    watch_rows = db.all_rows("piracy_watch", "*") if watch_ok else []
    watch = {r["key"]: r for r in watch_rows}
    watch_by_tg = {str(r["tg_id"]): r for r in watch_rows if r.get("tg_id")}
    watch_by_name = {(r.get("username") or "").lower(): r for r in watch_rows if r.get("username")}
    ttl_watch_ok = watch_ok and db.has_column("piracy_watch", "auto_delete_s")
    ttl_node_ok = db.has_column("piracy_nodes", "auto_delete_s")
    if not ttl_watch_ok:
        print("auto-delete timers not saved: run the auto_delete_s SQL at the end of supabase/schema.sql")
    purges = lambda w: bool(w) and 0 < (w.get("auto_delete_s") or 0) <= PURGE_MAX_S and w.get("status") != "paused"
    hold_nets = {nid for nid, n in net_state.items() if n.get("state") == "investigating"}
    live_nets = {nid for nid, n in net_state.items() if n.get("state") != "closed"}

    def priority_of(k, wrow=None):
        n = old_nodes.get(k) or {}
        if n.get("restricted"):
            p = "low"
        elif (log_status.get(k) and log_status[k] - {"removed"}) or cand_status.get(k) in ("confirmed", "pending", "hold") \
                or (nets_of.get(k, set()) & live_nets):
            p = "high"
        elif log_status.get(k):
            p = "low"     # every log row says removed: a weekly look for a comeback
        else:
            p = "normal"
        if wrow and (wrow.get("quiet_reads") or 0) >= 3 and p != "low":
            p = "normal" if p == "high" else "low"
        return p

    def why_watched(k):
        if log_status.get(k):
            return "in the takedown log"
        if cand_status.get(k) in ("confirmed", "pending", "hold"):
            return {"confirmed": "confirmed find", "pending": "act later", "hold": "on hold"}[cand_status[k]]
        if nets_of.get(k):
            return "in a pirate network"
        return f"{B} evidence seen earlier"

    def parse_ts(v):
        try:
            return datetime.fromisoformat(str(v).replace("Z", "+00:00"))
        except Exception:
            return None

    report = {}           # channel key -> one row of the scan report
    changes = []          # piracy_changes rows
    watch_upd = {}        # watch key -> row to save
    stop_reason = None
    pay_found = {}        # payment value -> what this run saw
    qr_reads = 0

    pay_ok = db.has_table("piracy_payments")
    old_pays = {r["value"]: r for r in db.all_rows("piracy_payments", "*")} if pay_ok else {}
    own_domains = tuple({re.sub(r"^www\.", "", re.sub(r"^https?://", "", str(v or "")).split("/")[0].split("@")[-1]).lower()
                         for v in (BRAND.get("website"), BRAND.get("platform_url"), BRAND.get("email")) if v} - {""})
    watch_due_total = watch_done = 0
    STRONG = (f"Same file as a {B} file", f"{LMS} file names", "Sale or price post", "Private invite link whose name mentions", f"{B} name or watermark in a picture")

    def save_radar():
        """Watch list, changes, payments, network additions and triage, after a run."""
        out = {}
        if watch_ok and watch_upd:
            db.save_rows("piracy_watch", list(watch_upd.values()), "key")
        overdue = 0
        now_dt2 = datetime.now(timezone.utc)
        for r in watch_rows:
            if r["key"] in watch_upd or r.get("status") != "active":
                continue
            nd = parse_ts(r.get("next_due_at"))
            if nd and nd < now_dt2:
                overdue += 1
        out["watch"] = {"ok": watch_ok, "due": watch_due_total, "looked_up": watch_done, "saved": len(watch_upd),
                        "overdue_left": overdue + max(0, watch_due_total - watch_done)}
        if changes and db.has_table("piracy_changes"):
            db.insert("piracy_changes", changes)
        out["changes"] = len(changes)
        # Payments: merged with what earlier runs saw.
        new_pays, pay_rows = [], []
        for value, pf in pay_found.items():
            old = old_pays.get(value) or {}
            chans = {c.get("key"): c for c in (old.get("channels") or []) if isinstance(c, dict)}
            chans.update(pf["channels"])
            if not old:
                new_pays.append(value)
            pay_rows.append({"value": value, "kind": old.get("kind") or pf["kind"], "from_qr": bool(old.get("from_qr")) or pf["from_qr"],
                             "channels": list(chans.values())[:50], "sample_post": old.get("sample_post") or pf["sample_post"],
                             "context": old.get("context") or pf["context"], "seen_count": (old.get("seen_count") or 0) + pf["count"],
                             "first_seen_at": old.get("first_seen_at") or now_iso, "last_seen_at": now_iso})
        if pay_ok and pay_rows:
            db.save_rows("piracy_payments", pay_rows, "value")
        out["payments"] = {"seen": len(pay_found), "new": new_pays[:50], "qr_read": qr_reads, "qr_on": bool(_cv2)}
        # A payment id seen in a channel of a pirate network joins that network.
        adds = []
        for value, pf in pay_found.items():
            for ck, c in pf["channels"].items():
                for nid in nets_of.get(ck, set()) & live_nets:
                    if ("pay:" + value) in {canon(m.get("key") or "") for m in members if m.get("network_id") == nid}:
                        continue
                    adds.append({"network_id": nid, "key": "pay:" + value, "kind": "payment", "label": value, "link": None, "role": None,
                                 "note": f"Seen by the scanner in {c['link']} ({pf['kind']})", "added_by": "scanner"})
        uniq_adds = list({(a["network_id"], a["key"]): a for a in adds}.values())
        if uniq_adds:
            db.insert("piracy_network_members", uniq_adds, ignore_conflict="network_id,key")
        out["network_adds"] = [{"network": net_state.get(a["network_id"], {}).get("name"), "value": a["label"]} for a in uniq_adds][:30]
        # Triage: weak finds still new a week on (and seen again) are set aside;
        # new finds tied to a network under investigation go on hold.
        aside, held = [], []
        for r in cand_rows:
            if r.get("status") != "new" or not r.get("link"):
                continue
            f = found.get(r["link"])
            reasons = (f or r).get("reasons") or []
            sc = (f or r).get("score") or 0
            first, last = parse_ts(r.get("first_seen_at")), (now_dt2 if f else parse_ts(r.get("last_seen_at")))
            if not first or not last or any(str(x).startswith(STRONG) for x in reasons) or sc >= 8:
                continue
            if (now_dt2 - first).days >= WEAK_ASIDE_DAYS and (last - first).total_seconds() >= 86400:
                if db.patch("piracy_candidates", {"id": r["id"], "status": "new"},
                            {"status": "aside", "action_by": "scanner", "action_at": now_iso,
                             "action_note": f"Set aside by the scanner: seen again after {WEAK_ASIDE_DAYS}+ days with no strong {B} evidence (score {sc})"}):
                    aside.append({"link": r["link"], "score": sc})
        hold_keys = {k for k, nids in nets_of.items() if nids & hold_nets} | {k for k, st in cand_status.items() if st == "hold"}
        if hold_keys:
            for link_, f in found.items():
                old = cand_by_link.get(link_)
                if old and old.get("status") != "new":
                    continue
                k = canon(key_of_link(link_) or "")
                if not k or k in hold_keys:
                    continue
                via_k = None
                for x in neighbours.get(k, set()):
                    if x in hold_keys:
                        via_k = x; break
                    if x.startswith(("user:", "credit:", "pay:")):
                        hit = next((y for y in neighbours.get(x, set()) if y in hold_keys and y != k), None)
                        if hit:
                            via_k = f"{x} -> {hit}"; break
                if via_k and db.patch("piracy_candidates", {"link": link_}, {
                        "status": "hold", "action_by": "scanner", "action_at": now_iso,
                        "action_note": f"On hold by the scanner: linked to something under investigation ({via_k})"}):
                    held.append({"link": link_, "via": via_k})
        out["set_aside"] = aside[:50]
        out["held"] = held[:50]
        if aside or held:
            print(f"triage: {len(aside)} weak finds set aside, {len(held)} new finds put on hold")
        print(f"radar: {len(watch_upd)} watch rows, {len(changes)} changes, {len(pay_found)} payment details "
              f"({len(new_pays)} new), {len(uniq_adds)} added to networks")
        return out

    def rep_row(key, **cols):
        r = report.setdefault(key, {"key": key})
        r.update({k: v for k, v in cols.items() if v is not None})
        return r

    def change(wkey, link, title, field, old, new):
        changes.append({"key": wkey, "link": link, "title": title, "field": field,
                        "old": None if old is None else str(old)[:500], "new": None if new is None else str(new)[:500], "at": now_iso})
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
    purge_keys = set()        # channels read this run that delete their posts
    others = {}               # (brand key, channel key) -> other brand's course seen in a pirate channel
    brand_pats = {}
    oc_ok = db.has_table("piracy_other_courses")
    old_oc = {(r["brand_key"], r["channel_key"]): r for r in db.all_rows(
        "piracy_other_courses", "brand_key,channel_key,posts,samples,first_seen_at,last_post_at")} if oc_ok else {}
    requests = {}             # (channel key, post id) -> a request for our course, counted without names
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
        if PURGING_ONLY and depth > 0:
            return
        if (getattr(ch, "username", None) or "").lower() in OWN_USERNAMES:
            seen_ids.add(ch.id)
            return
        if taken_down(ch):
            seen_ids.add(ch.id)
            note_node(key_of(ch), tg_id=str(ch.id), username=getattr(ch, "username", None), title=ch.title, restricted=True)
            rep_row(key_of(ch), link=chan_link(ch)[0], title=ch.title, via=via, depth=depth, outcome="blocked",
                    note="blocked by Telegram")
            wrow = watch_by_tg.get(str(ch.id))
            if wrow and wrow.get("status") == "active":
                change(wrow["key"], wrow.get("link"), ch.title, "blocked", None, "blocked by Telegram")
                watch_upd[wrow["key"]] = {**wrow, "status": "gone", "priority": "low", "every_days": WATCH_DAYS["low"],
                                          "last_read_at": now_iso, "next_due_at": (datetime.now(timezone.utc) + timedelta(days=WATCH_DAYS["low"])).isoformat()}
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
        if PURGING_ONLY:
            return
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
        for term in ([] if PURGING_ONLY else terms):
            res = await call(client, functions.contacts.SearchRequest(q=term, limit=50))
            chats = [c for c in (res.chats if res else []) if isinstance(c, types.Channel)]
            term_stats[term]["name"] += len(chats)
            for ch in chats:
                chan_terms.setdefault(ch.id, set()).add(term)
                enqueue(ch, 0, "search: " + term)

        # Reverse search targets (2026-12-17, the user's idea): known pirate
        # channels still up, searched by their username / invite hash to find
        # the groups where their link was posted (promoters and mirrors).
        rev_targets = []
        for k in pirates:
            if k in own or k in cleared:
                continue
            st = log_status.get(k, set())
            if k.startswith("u:") and (st & {"up", "reported", "unchecked"} or cand_status.get(k) in ("confirmed", "pending")):
                rev_targets.append((k, k[2:]))
            elif k.startswith("invite:") and st & {"up", "reported", "unchecked"}:
                rev_targets.append((k, k[7:]))
        random.shuffle(rev_targets)
        rev_targets = [] if PURGING_ONLY else rev_targets[:REVERSE_TARGETS]
        term_budget = MAX_POST_SEARCHES - (min(REVERSE_POST_SEARCHES, len(rev_targets)) if rev_targets else 0)
        REVERSE.update({"targets": [q for _, q in rev_targets]})

        # 1b. Search inside ALL public posts on Telegram (Telegram's "search public
        # posts", 2025). Finds sale/promo posts in channels whose name has nothing
        # to do with TAAI. Every account gets a few free searches a day; Telegram
        # Premium gets more. Only free searches are used: it never pays Stars.
        for term in ([] if PURGING_ONLY else terms):
            if post_searches >= term_budget:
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
        # 1c. Reverse search: posts anywhere on Telegram that carry a known
        # pirate's username or invite link. Each channel that posted it gets a
        # "link" edge to the pirate (so it joins the pirate's network on the
        # Map and in suggested groups) and is read like any other find.
        for tkey, q in rev_targets:
            if post_searches >= MAX_POST_SEARCHES:
                break
            try:
                quota = await call(client, functions.channels.CheckSearchPostsFloodRequest(query=q))
                if not quota or not (quota.query_is_free or quota.remains > 0):
                    break
                res = await call(client, functions.channels.SearchPostsRequest(
                    offset_rate=0, offset_peer=types.InputPeerEmpty(), offset_id=0, limit=50, query=q))
            except Stop:
                raise
            except Exception as e:
                print("reverse search stopped:", type(e).__name__)
                break
            post_searches += 1
            REVERSE["searches"] += 1
            chats = {c.id: c for c in (getattr(res, "chats", None) or []) if isinstance(c, types.Channel)}
            for m in getattr(res, "messages", None) or []:
                peer = getattr(m, "peer_id", None)
                ch = chats.get(peer.channel_id) if isinstance(peer, types.PeerChannel) else None
                if not ch or not re.search(r"(?<![A-Za-z0-9_])" + re.escape(q) + r"(?![A-Za-z0-9_])", m.message or "", re.I):
                    continue
                src = key_of(ch)
                if canon(src) == canon(tkey) or (getattr(ch, "username", None) or "").lower() in OWN_USERNAMES:
                    continue
                note_node(src, tg_id=str(ch.id), username=getattr(ch, "username", None), title=ch.title)
                note_edge(src, tkey, "invite" if tkey.startswith("invite:") else "link", f"{chan_link(ch)[0]}/{m.id}")
                post_hits.setdefault(ch.id, []).append(m)
                enqueue(ch, 1, "posted the link to " + q)
                REVERSE["posted_in"] += 1
        print(f"public post searches used: {post_searches} (reverse: {REVERSE['searches']} for {', '.join(REVERSE['targets']) or 'none'}, {REVERSE['posted_in']} posts found)")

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
        budget = MAX_RESOLVES - MAX_FRONTIER - 15
        # Watch list first: due channels, highest priority and most overdue first.
        now_dt = datetime.now(timezone.utc)
        plan, planned = [], set()
        for k in sorted(pirates):
            if not k.startswith("u:") or k in own:
                continue
            wrow = watch_by_name.get(k[2:]) or watch.get(k)
            if wrow is None and (old_nodes.get(k) or {}).get("tg_id"):
                wrow = watch_by_tg.get(str(old_nodes[k]["tg_id"]))
            planned.add(id(wrow) if wrow else k)
            plan.append((k, wrow))
        for wrow in watch_rows:
            if id(wrow) not in planned and (wrow.get("kind") or "") != "invite" and (wrow.get("tg_id") or wrow.get("username")):
                plan.append((None, wrow))
        due = []
        if PURGING_ONLY:
            plan = [(k, w) for k, w in plan if purges(w)]
        for k, wrow in plan:
            if wrow and wrow.get("status") == "paused":
                continue
            if wrow and wrow.get("status") == "gone" and wrow.get("next_due_at") and parse_ts(wrow["next_due_at"]) and parse_ts(wrow["next_due_at"]) > now_dt:
                continue
            nk = k or ("u:" + wrow["username"].lower() if wrow.get("username") else wrow["key"])
            if nk in cleared:
                continue
            pr = priority_of(nk, wrow)
            nd = parse_ts(wrow.get("next_due_at")) if wrow else None
            if purges(wrow) and wrow.get("status") == "active":
                pr, nd = "high", None   # deletes its posts: read on every run
            elif nd and nd > now_dt:
                continue
            if not wrow and nk.startswith("u:") and recently_blocked(nk[2:]):
                continue
            due.append(({"high": 0, "normal": 1, "low": 2}[pr], nd or datetime(2000, 1, 1, tzinfo=timezone.utc), nk, wrow, pr, random.random()))
        due.sort(key=lambda d: (d[0], d[1], d[5]))
        due = [d[:5] for d in due]
        watch_due_total = len(due)
        watch_done = 0
        for rank, nd, nk, wrow, pr in due:
            if watch_done >= budget or resolves >= MAX_RESOLVES:
                break
            watch_done += 1
            late = (now_dt - nd).days if nd.year > 2000 else None
            via = f"watch list ({pr}" + (f", due {late} day{'s' if late != 1 else ''} ago)" if late else ", due)" if late == 0 else ", first read)")
            if purges(wrow):
                via = "watch list (deletes its posts)"
            name = (wrow or {}).get("username") or (nk[2:] if nk.startswith("u:") else None)
            ent, gone = None, False
            if name:
                resolves += 1
                try:
                    ent = await call(client.get_entity, name)
                except (ValueError, errors.UsernameInvalidError, errors.UsernameNotOccupiedError):
                    gone = True
                except Stop:
                    raise
                except Exception as e:
                    print("watch lookup failed:", type(e).__name__)
            if not isinstance(ent, types.Channel) and wrow and wrow.get("tg_id"):
                # The username changed or went: the id still finds it if this
                # session has seen the channel before.
                try:
                    ent = await call(client.get_entity, types.PeerChannel(int(wrow["tg_id"])))
                except Stop:
                    raise
                except Exception:
                    ent = None
            if isinstance(ent, types.Channel):
                enqueue(ent, 0, via)
            elif wrow:
                wk = wrow["key"]
                if wrow.get("status") != "gone":
                    change(wk, wrow.get("link"), wrow.get("title"), "gone", "@" + name if name else wrow.get("link"), "no longer found")
                rep_row(nk, link=wrow.get("link"), title=wrow.get("title"), via=via, outcome="gone", note="username no longer exists" if gone else "not found")
                watch_upd[wk] = {**wrow, "status": "gone", "priority": "low", "every_days": WATCH_DAYS["low"], "last_read_at": now_iso,
                                 "next_due_at": (now_dt + timedelta(days=WATCH_DAYS["low"])).isoformat()}
            else:
                rep_row(nk, link="https://t.me/" + nk[2:], via=via, outcome="gone", note="username no longer exists" if gone else "not found")
        print(f"watch list: {watch_due_total} due, {watch_done} looked up")
        # Then a different part of the other known channels each day; leaves
        # lookups for the frontier and for following links found while reading.
        watched_names = {nk[2:] for _, _, nk, _, _ in due if nk.startswith("u:")} | {k[2:] for k, _ in plan if k}
        known = [] if PURGING_ONLY else sorted(n for n in db.known_usernames() if not recently_blocked(n) and n.lower() not in watched_names)
        random.shuffle(known)
        for name in known[:max(0, budget - watch_done)]:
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
        for _, k in ([] if PURGING_ONLY else frontier[:MAX_FRONTIER]):
            await resolve(k[2:], 1, "linked with known pirates")

        # 2 + 3. Read posts, follow the trail
        read = 0
        while queue and read < MAX_CHANNELS:
            ch, depth, via = queue.pop(0)
            read += 1
            link, uname = chan_link(ch)
            title = ch.title or ""
            t0, c0, w0 = time.time(), CALLS["n"], PREVIEW["fetches"]
            wrow = watch_by_tg.get(str(ch.id)) or (watch_by_name.get(uname.lower()) if uname else None)
            # Read before and fully searched once: only the posts since then.
            incremental = bool(wrow and wrow.get("last_post_id") and wrow.get("deep_read_at"))
            outcome, note = None, None
            deep_now = False
            reasons, score, samples, files = [], 0, [], []
            about, subs = "", getattr(ch, "participants_count", None)
            ttl, full_ok = None, False
            linked = None
            hub = False
            try:
                full = await call(client, functions.channels.GetFullChannelRequest(ch))
                if full:
                    full_ok = True
                    about = full.full_chat.about or ""
                    subs = full.full_chat.participants_count or subs
                    ttl = getattr(full.full_chat, "ttl_period", None)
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
                if incremental:
                    recent = await call(client.get_messages, ch, limit=NEW_POSTS_LIMIT, min_id=int(wrow["last_post_id"]))
                    if recent and len(recent) >= NEW_POSTS_LIMIT:
                        note = f"{NEW_POSTS_LIMIT}+ new posts: only the newest {NEW_POSTS_LIMIT} read"
                else:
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
                inside_terms = [] if incremental else list(dict.fromkeys((terms + FILE_TERMS + learned_use) if suspicious else terms[:8]))
                via_web = None
                if not suspicious and uname and getattr(ch, "broadcast", False) and inside_terms:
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
                if (hub or key_of(ch) in pirates or score > 0) and deep_reads < MAX_DEEP and not incremental:
                    deep_reads += 1
                    deep_now = True
                    deep = await call(client.get_messages, ch, limit=DEEP_POSTS, wait_time=1)
                    msgs.extend(deep or [])
            except Stop:
                raise
            except (errors.ChannelPrivateError, errors.ChatAdminRequiredError):
                outcome, note = "private", "posts can't be read without joining"
            except Exception as e:
                print("read failed:", type(e).__name__)
                outcome, note = "error", "read failed: " + type(e).__name__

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
                    # Supplying our material (a file, a link, an offer to sell), not
                    # asking for it: a student's "anyone has the course? pls dm" makes
                    # nobody a suspect (2026-12-15). "Posted" needs a course file that
                    # isn't plainly another brand's.
                    kind = message_kind(m)
                    upload = taai_post and kind == "supply"
                    if upload or (me in pirates and is_course_file(m) and not other_brand_only(blob)):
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
            n_requests = 0
            sample_msgs = []
            evidence_msgs = []    # every brand post this read (capped): a dated upload record
            for m in uniq.values():
                text = m.message or ""
                fname = (m.file.name if m.file and m.file.name else "") or ""
                blob = text + " " + fname
                taai = mentions_taai(blob) or mentions_manoj(blob)
                hits = course_hits(blob)
                mkind = message_kind(m)
                if mkind == "request" and (taai or hits):
                    # Counted, never evidence: channel, post id, day and course only.
                    asked = (hits[0] if hits else "course not named")
                    requests[(me, m.id)] = {"channel_key": me, "msg_id": m.id, "day": (m.date or datetime.now(timezone.utc)).strftime("%Y-%m-%d"),
                                            "course": asked[:80], "channel_title": (title or "")[:120]}
                    n_requests += 1
                    continue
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
                    if len(evidence_msgs) < MAX_EVIDENCE_POSTS:
                        evidence_msgs.append(m)
                    if len(samples) < 6:
                        samples.append(f"{link}/{m.id}")
                        sample_msgs.append(m)
                    if fname and len(files) < 6:
                        files.append(fname)
                    hit_courses.update(hits)
                    if taai and mkind == "supply" and not m.file and (PRICE_RE.search(text) or OFFER_RE.search(text) or PAY_RE.search(text) or (PRICE_HINT_RE and PRICE_HINT_RE.search(text))):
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

            # Pictures: a suspicious channel whose text never names the brand may
            # still show it on screen (watermark, slide, thumbnail).
            text_evidence = any(r.startswith((f"Posts mention {B}", f"{LMS} file names", f"Same file as a {B} file")) for r in reasons)
            if ANTHROPIC_KEY and not text_evidence and me not in cleared and PICS["checked"] < MAX_PICS and \
                    (score > 0 or me in pirates or hub or hit_courses):
                pics = [m for m in uniq.values() if getattr(m, "photo", None) or (m.file and getattr(getattr(m, "document", None), "thumbs", None))]
                pics = sorted(pics, key=lambda m: (not m.file, -(m.id or 0)))[:MAX_PICS_PER_CHANNEL]
                if pics:
                    PICS["channels"] += 1
                    for m, words in await brand_in_pictures(client, pics):
                        reasons.append(f"{B} name or watermark in a picture: \"{words[:60]}\"")
                        if len(samples) < 6:
                            samples.append(f"{link}/{m.id}")
                            sample_msgs.append(m)
                        if len(evidence_msgs) < MAX_EVIDENCE_POSTS:
                            evidence_msgs.append(m)
            if any(r.startswith(f"{B} name or watermark in a picture") for r in reasons):
                score += 4
            if n_requests:
                reasons.append(f"Students ask for {B} courses here ({n_requests} request{'s' if n_requests != 1 else ''})")  # context, no score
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
            # A watched channel read for its new posts only keeps what earlier
            # reads saw (the evidence doesn't go away because nothing new came).
            if incremental:
                prev = old_nodes.get(key_of(ch)) or {}
                score = max(score, prev.get("score") or 0)
                reasons += [r for r in (prev.get("reasons") or []) if not r.startswith(("Linked with", "Same uploader", "Posts signed by"))]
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
            # Auto-delete timer: the channel's own setting, else the posts'.
            if not ttl:
                ttl = next((m.ttl_period for m in msgs if getattr(m, "ttl_period", None)), None)
            purging = bool(ttl) and ttl <= PURGE_MAX_S
            if purging:
                PURGE["channels"] += 1
                purge_keys.add(me)
                if taai_score > 0 or me in pirates:
                    reasons.insert(0, "Deletes its posts every " + ttl_words(ttl))
            ttl_col = {"auto_delete_s": ttl or 0} if ttl_node_ok and (full_ok or ttl) else {}
            note_node(me, tg_id=str(ch.id), username=uname, title=title, kind="channel" if ch.broadcast else "group",
                      subscribers=subs, restricted=False, score=taai_score, reasons=list(dict.fromkeys(reasons))[:8], read_at=now_iso, **ttl_col)

            # Admins of suspect groups, and who they are (bio links, personal
            # channel, channels named after them). Broadcast channels hide their
            # admins; their comment group (read next) usually has the same ones.
            suspect = taai_score > 0 or me in pirates or hub
            people = []
            admins_now = None
            if suspect and getattr(ch, "megagroup", False) and admin_groups < MAX_ADMIN_GROUPS:
                admin_groups += 1
                try:
                    admins = await call(client.get_participants, ch, filter=types.ChannelParticipantsAdmins(), limit=50)
                    if admins is not None:
                        admins_now = sorted({f"{u.id}|" + (("@" + u.username) if getattr(u, "username", None) else
                                             " ".join(x for x in [u.first_name, u.last_name] if x) or str(u.id)) for u in admins if not u.bot})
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
                for m in (evidence_msgs if me in pirates else sample_msgs):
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
            # Other courses in pirate channels (2026-12-17): which other coaching
            # brands' courses a pirate channel carries, kept for reference;
            # nothing is reported for them. Only channels that
            # pirate: a brand's own channel posting its own course is not piracy.
            if oc_ok and me not in cleared and (me in pirates or hub or taai_score >= TAAI_MIN):
                for m in uniq.values():
                    fname = (m.file.name if m.file and m.file.name else "") or ""
                    blob = norm((m.message or "") + " " + fname)
                    for b in OTHER_BRANDS:
                        pat = brand_pats.get(b) or brand_pats.setdefault(b, re.compile(r"(?<![a-z0-9])" + re.escape(b) + r"(?![a-z0-9])"))
                        if not b or not pat.search(blob):
                            continue
                        bk = re.sub(r"[^a-z0-9]", "", b)
                        row = others.setdefault((bk, me), {"brand_key": bk, "brand_label": b, "channel_key": me, "channel_link": link,
                                                           "channel_title": title, "subscribers": subs, "posts": 0, "samples": [],
                                                           "last_post_at": None, "_ids": set(), "_incr": incremental})
                        if m.id in row["_ids"]:
                            continue
                        row["_ids"].add(m.id)
                        row["posts"] += 1
                        smp = (fname or (m.message or "").strip().split("\n")[0])[:120]
                        if smp and smp not in row["samples"] and len(row["samples"]) < 8:
                            row["samples"].append(smp)
                        d = m.date.isoformat() if m.date else None
                        if d and (not row["last_post_at"] or d > row["last_post_at"]):
                            row["last_post_at"] = d
            cloud_src = uniq.values() if (taai_score >= TAAI_MIN or me in pirates) and me not in cleared else sample_msgs
            for m in cloud_src:
                for url, host in cloud_links_in(m):
                    clouds.setdefault(url, {"url": url[:500], "host": host, "channel_link": link, "channel_title": title,
                                            "post_link": f"{link}/{m.id}", "snippet": (m.message or "")[:300], "last_seen_at": now_iso})

            # Payment details (UPI, phone, email, payment pages, payment QR
            # codes) in the posts of a channel with brand content or a known pirate.
            pays_here = 0
            if (taai_score >= TAAI_MIN or me in pirates) and me not in cleared:
                pay_texts = [(m, m.message or "") for m in uniq.values()] + [(None, about)]
                for m, text in pay_texts:
                    got_pay = [(k, v, c, False) for k, v, c in payments_in(text, own_domains)]
                    if m is not None and _cv2 and qr_reads < MAX_QR and getattr(m, "photo", None) and \
                            re.search(r"\b(qr|scan|upi|pay|payment|gpay|phonepe|paytm)\b|₹", text, re.I):
                        qr_reads += 1
                        try:
                            img = await call(client.download_media, m, file=bytes)
                            got_pay += [(k, v, "QR code in a post", True) for k, v in qr_payments(img)]
                        except Stop:
                            raise
                        except Exception:
                            pass
                    for kind, value, ctx, from_qr in got_pay:
                        post = f"{link}/{m.id}" if m is not None else link
                        pf = pay_found.setdefault(value, {"kind": kind, "from_qr": False, "channels": {}, "sample_post": post, "context": ctx[:300], "count": 0})
                        pf["from_qr"] = pf["from_qr"] or from_qr
                        pf["channels"][me] = {"key": me, "link": link, "title": title}
                        pf["count"] += 1
                        pays_here += 1
                        note_node("pay:" + value, title=value, kind="payment")
                        note_edge(me, "pay:" + value, "payment", post)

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
                old_c = cand_by_link.get(link)
                if incremental and old_c:
                    # New posts only this time: keep the examples saved before.
                    found[link]["sample_links"] = list(dict.fromkeys(samples + (old_c.get("sample_links") or [])))[:6]
                    found[link]["file_names"] = list(dict.fromkeys(files + (old_c.get("file_names") or [])))[:6]
                if depth < MAX_DEPTH:
                    for name in list(trail) + sorted(other_trail - trail):
                        await resolve(name, depth + 1, "linked from " + link)

            # Watch list, change history and the scan report for this channel.
            try:
                ids_read = [m.id for m in uniq.values() if getattr(m, "id", None)]
                last_id = max(ids_read) if ids_read else None
                prev_last = int(wrow["last_post_id"]) if wrow and wrow.get("last_post_id") else None
                new_posts = len([i for i in ids_read if prev_last is None or i > prev_last])
                brand_posts = len(evidence_msgs)
                is_find = link in found
                if wrow:
                    wk = wrow["key"]
                    if (wrow.get("last_title") or "") and title and title != wrow.get("last_title"):
                        change(wk, link, title, "title", wrow.get("last_title"), title)
                    old_u = (wrow.get("last_username") or "").lower()
                    if (old_u or uname) and old_u != (uname or "").lower():
                        change(wk, link, title, "username", "@" + wrow["last_username"] if old_u else "(none)", "@" + uname if uname else "(none)")
                    os_, ns_ = wrow.get("last_subscribers"), subs
                    if os_ is not None and ns_ is not None and abs(ns_ - os_) >= max(200, 0.25 * os_):
                        change(wk, link, title, "subscribers", os_, ns_)
                    if wrow.get("last_about") is not None and about and about.strip() != (wrow.get("last_about") or "").strip():
                        change(wk, link, title, "about", wrow.get("last_about"), about)
                    if admins_now is not None and isinstance(wrow.get("last_admins"), list):
                        added = sorted(set(admins_now) - set(wrow["last_admins"]))
                        gone_a = sorted(set(wrow["last_admins"]) - set(admins_now))
                        if added or gone_a:
                            change(wk, link, title, "admins", ", ".join(a.split("|", 1)[1] for a in gone_a) or None,
                                   ", ".join(a.split("|", 1)[1] for a in added) or None)
                    old_bots = {canon(e["dst"]) for e in old_edges if e.get("kind") == "bot" and canon(e["src"]) == me}
                    new_bots = sorted({d for (sk, d, kd) in edges if kd == "bot" and sk == me and d not in old_bots})
                    if new_bots and old_bots is not None and wrow.get("last_read_at"):
                        change(wk, link, title, "bots", None, ", ".join("@" + b[2:] if b.startswith("u:") else b for b in new_bots[:8]))
                if outcome is None:
                    outcome = "find" if is_find else "clean"
                if (me in pirates or wrow or is_find) and me not in cleared and outcome not in ("private", "error") or (wrow and outcome == "private"):
                    pr = priority_of(me, wrow)
                    quiet = 0 if brand_posts else ((wrow or {}).get("quiet_reads") or 0) + 1
                    if wrow and (wrow.get("quiet_reads") or 0) < 3 <= quiet:
                        pr = priority_of(me, {"quiet_reads": quiet})
                    if purging and pr != "low":
                        pr = "high"
                    wk = (wrow or {}).get("key") or ("tg:" + str(ch.id))
                    watch_upd[wk] = {
                        "key": wk, "link": link, "title": title, "username": uname, "tg_id": str(ch.id),
                        "kind": "channel" if ch.broadcast else "group", "priority": pr, "every_days": WATCH_DAYS[pr],
                        "reason": why_watched(me) if me in confirmed else ("new find this scan" if is_find and not wrow else (wrow or {}).get("reason") or why_watched(me)),
                        "status": "active", "last_read_at": now_iso,
                        "next_due_at": (datetime.now(timezone.utc) + timedelta(days=WATCH_DAYS[pr], hours=-2)).isoformat(),
                        "deep_read_at": now_iso if deep_now else (wrow or {}).get("deep_read_at"),
                        "last_post_id": max(x for x in [last_id, prev_last] if x is not None) if (last_id or prev_last) else None,
                        "last_title": title, "last_username": uname, "last_subscribers": subs,
                        "last_about": (about or "")[:1000], "last_admins": admins_now if admins_now is not None else (wrow or {}).get("last_admins"),
                        "quiet_reads": quiet, "last_new_posts": new_posts, "last_brand_posts": brand_posts,
                    }
                    if ttl_watch_ok and (full_ok or ttl):
                        watch_upd[wk]["auto_delete_s"] = ttl or 0
                rep_row(me, link=link, title=title, via=via, depth=depth, outcome=outcome, note=note,
                        score=score if outcome == "find" else (taai_score or None), new_posts=new_posts if wrow else None,
                        posts=len(uniq), brand_posts=brand_posts or None, payments=pays_here or None,
                        incremental=incremental or None, deep=deep_now or None,
                        calls=CALLS["n"] - c0, web=(PREVIEW["fetches"] - w0) or None, ms=int((time.time() - t0) * 1000))
            except Exception as e:  # the radar is extra: never lose a scan over it
                print("radar step failed:", type(e).__name__, str(e)[:160])

        # Credits on video thumbnails ("ripped by", @handles, watermarks):
        # the few people who rip the courses, seen through every copy.
        if thumbs and ANTHROPIC_KEY:
            await read_thumbnails(client, thumbs, note_node, note_edge)
        elif thumbs:
            print(f"{len(thumbs)} thumbnails not read (no ANTHROPIC_API_KEY)")

        # Invite links seen in matching posts, plus private invite links of
        # known pirates (watched: title and member count each run), peeked
        # without joining.
        peek = list(invites.items())[:40]
        watched_inv = []
        for k in sorted(pirates):
            if k.startswith("invite:") and k[7:] not in invites:
                watched_inv.append((k[7:], "watch list (private invite link)"))
        for r in watch_rows:
            h = (r.get("key") or "")[7:] if (r.get("key") or "").startswith("invite:") else None
            if h and r.get("status") == "active" and h not in invites and ("invite:" + h) not in pirates and ("invite:" + h) not in cleared:
                watched_inv.append((h, "watch list (private invite link)"))
        random.shuffle(watched_inv)
        peek += watched_inv[:MAX_WATCH_INVITES]
        if PURGING_ONLY:
            peek = []
        for h, via in peek:
            ik = "invite:" + h
            wrow = watch.get(ik)
            ilink = "https://t.me/+" + h
            expired = False
            try:
                inv = await call(client, functions.messages.CheckChatInviteRequest(hash=h))
            except Stop:
                raise
            except (errors.InviteHashExpiredError, errors.InviteHashInvalidError):
                inv, expired = None, True
            except Exception:
                continue
            if expired or inv is None:
                rep_row(ik, link=ilink, via=via, outcome="gone", note="invite link expired or revoked")
                if wrow and wrow.get("status") != "gone":
                    change(ik, ilink, wrow.get("title"), "invite", wrow.get("last_title"), "invite link expired or revoked")
                    watch_upd[ik] = {**wrow, "status": "gone", "last_read_at": now_iso,
                                     "next_due_at": (datetime.now(timezone.utc) + timedelta(days=WATCH_DAYS["low"])).isoformat()}
                continue
            title = getattr(inv, "title", None) or getattr(getattr(inv, "chat", None), "title", "") or ""
            subs = getattr(inv, "participants_count", None)
            if subs is None and getattr(inv, "chat", None) is not None:
                subs = getattr(inv.chat, "participants_count", None)
            note_node("invite:" + h, title=title or None, kind="invite", subscribers=subs)
            if ik in pirates or wrow:
                if wrow:
                    if wrow.get("last_title") and title and title != wrow["last_title"]:
                        change(ik, ilink, title, "title", wrow["last_title"], title)
                    os_ = wrow.get("last_subscribers")
                    if os_ is not None and subs is not None and abs(subs - os_) >= max(200, 0.25 * os_):
                        change(ik, ilink, title, "subscribers", os_, subs)
                pr = priority_of(ik, wrow)
                watch_upd[ik] = {
                    "key": ik, "link": ilink, "title": title or (wrow or {}).get("title"), "username": None, "tg_id": None,
                    "kind": "invite", "priority": pr, "every_days": WATCH_DAYS[pr], "reason": why_watched(ik), "status": "active",
                    "last_read_at": now_iso, "next_due_at": (datetime.now(timezone.utc) + timedelta(days=WATCH_DAYS[pr], hours=-2)).isoformat(),
                    "deep_read_at": None, "last_post_id": None, "last_title": title or None, "last_username": None,
                    "last_subscribers": subs, "last_about": None, "last_admins": None, "quiet_reads": 0,
                    "last_new_posts": None, "last_brand_posts": None,
                }
            rep_row(ik, link=ilink, title=title, via=via, outcome="invite", note=f"{subs} members" if subs is not None else None)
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
        stop_reason = str(e)
    finally:
        db.save(list(found.values()))
        try:
            radar = save_radar()
        except Exception as e:
            print("radar not saved:", type(e).__name__, str(e)[:200])
            radar = {}
        db.save_graph(nodes, edges)
        db.save_fingerprints(list(new_fps.values()))
        db.save_rows("piracy_captures", list(captures.values()), "post_link", keep_first=True)
        db.save_rows("piracy_cloud_links", list(clouds.values()), "url")
        db.save_rows("piracy_requests", list(requests.values()), "channel_key,msg_id", keep_first=True)
        oc_rows = []
        for (bk, ck), r in others.items():
            o = old_oc.get((bk, ck)) or {}
            last = [x for x in (o.get("last_post_at"), r["last_post_at"]) if x]
            oc_rows.append({
                "brand_key": bk, "brand_label": r["brand_label"], "channel_key": ck, "channel_link": r["channel_link"],
                "channel_title": r["channel_title"], "subscribers": r["subscribers"],
                # Incremental reads see only new posts: add them; a full read recounts.
                "posts": ((o.get("posts") or 0) + r["posts"]) if r["_incr"] else max(o.get("posts") or 0, r["posts"]),
                "samples": list(dict.fromkeys(r["samples"] + (o.get("samples") or [])))[:8],
                "first_seen_at": o.get("first_seen_at") or now_iso, "last_seen_at": now_iso,
                "last_post_at": max(last) if last else None, "seen_by": re.sub(r"[^a-z0-9]", "", B.lower()),
            })
        db.save_rows("piracy_other_courses", oc_rows, "brand_key,channel_key")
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
        unread = [{"link": chan_link(c)[0], "title": c.title, "via": v} for c, _, v in queue[:100]]
        rows = sorted(report.values(), key=lambda r: ({"find": 0, "gone": 1, "blocked": 2, "private": 3, "error": 4, "invite": 5}.get(r.get("outcome"), 6), -(r.get("score") or 0)))
        RUN_OK["done"] = True
        db.save_run({
            "duration_s": int(time.time() - started), "candidates": len(found), "lookups": resolves,
            "post_searches": post_searches, "term_stats": {} if PURGING_ONLY else term_stats,
            "report": {"v": 1, "brand": B, "channels": rows[:400], "unread": unread, "unread_count": len(queue), "stop": stop_reason,
                       "calls": CALLS["n"], "preview": dict(PREVIEW), "deep_reads": deep_reads,
                       "captures": len(captures), "clouds": len(clouds), "pictures": dict(PICS), "reverse": dict(REVERSE), "other_courses": {"brands": len({k[0] for k in others}), "channels": len({k[1] for k in others})}, "purging": dict(PURGE, posts=sum(1 for c in captures.values() if c.get("channel_key") in purge_keys), only=PURGING_ONLY), "network": {"nodes": len(nodes), "edges": len(edges)},
                       **radar},
        })
        await client.disconnect()
        await web.aclose()
    print(f"web preview: {PREVIEW['channels']} channels searched without the account ({PREVIEW['fetches']} pages, "
          f"{PREVIEW['saved']} account searches saved), preview off for {PREVIEW['off']}")
    print(f"done in {int(time.time() - started)}s: {len(found)} candidates, {resolves} lookups, {post_searches} post searches, "
          f"network +{len(nodes)} channels / {len(edges)} links saved, {deep_reads} read deeply, {len(new_fps)} new fingerprints, "
          f"{len(captures)} posts saved as evidence, {len(clouds)} cloud links")


def scan_health(ok, why=None):
    """Tell /team how the run went (Overview shows a failed run with its fix)."""
    if not (SUPABASE_URL and SUPABASE_KEY):
        return
    by = "github" if os.environ.get("GITHUB_ACTIONS") else "this computer"
    why = re.sub(r"\+?\d[\d\s-]{8,}\d", "[number]", str(why or ""))[:300] or None   # never a phone number
    try:
        Supabase().health("purge" if PURGING_ONLY else "scan", {"ok": ok, "at": datetime.now(timezone.utc).isoformat(), "by": by, **({"why": why} if why else {})})
    except Exception:
        pass


if __name__ == "__main__":
    try:
        asyncio.run(scan())
        if RUN_OK["skip"]:
            pass
        elif RUN_OK["done"]:
            scan_health(True)
        elif RUN_OK["why"]:
            scan_health(False, RUN_OK["why"])
    except KeyboardInterrupt:
        scan_health(False, "stopped by hand before it finished")
        raise
    except SystemExit as e:
        if e.code not in (0, None):
            scan_health(False, e.code)
        raise
    except Exception as e:
        scan_health(False, f"{type(e).__name__}: {e}")
        raise
    finally:
        if LOCK["db"] and LOCK["token"]:
            LOCK["db"].release_lock(LOCK["token"])
