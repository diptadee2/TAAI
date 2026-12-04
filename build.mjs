/**
 * Pre-compiles JSX in HTML files so the browser ships plain JS.
 * Removes Babel standalone; swaps CDN React/ReactDOM for local vendor files.
 *
 * Usage:
 *   node build.mjs          → writes compiled files to dist/
 *   node build.mjs --watch  → rebuilds on file change
 */

import { transformSync } from '@babel/core';
import { marked } from 'marked';
import katex from 'katex';
import yaml from 'js-yaml';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dir = path.dirname(fileURLToPath(import.meta.url));
const SRC   = __dir;
const DIST  = path.join(__dir, 'dist');
const BLOG_CONTENT_DIR = path.join(__dir, 'content', 'blog');

const PAGES = ['index.html', 'gate-da-courses.html', 'gate-da-test-series.html', 'gate-da-toppers.html', 'contact.html', 'gate-da-free-notes.html', 'gate-da-progress-tracker.html'];
const SITE_URL = 'https://taai.live';


function compilePage(filename) {
  const src  = fs.readFileSync(path.join(SRC, filename), 'utf8');

  // 1. Extract the <script type="text/babel"> block
  const babelRe = /<script\s+type="text\/babel"[^>]*>([\s\S]*?)<\/script>/i;
  const match   = src.match(babelRe);
  if (!match) {
    console.log(`  ${filename} — no babel block, copying as-is`);
    fs.writeFileSync(path.join(DIST, filename), src);
    return;
  }

  const jsxSource = match[1];

  // 2. Compile JSX → plain JS
  const { code } = transformSync(jsxSource, {
    presets: ['@babel/preset-react'],
    filename,
    sourceMaps: false,
    compact: false,
  });

  // 3. Replace <script type="text/babel"…> with a plain <script>, but
  // with its body wrapped in a DOMContentLoaded listener rather than run
  // immediately. This has to happen because step 5 below defers the
  // React/ReactDOM vendor scripts, and `defer` has NO EFFECT on inline
  // scripts (only ones with a src attribute) per the HTML spec — a plain
  // inline script always runs the instant the parser reaches it,
  // regardless of a defer attribute on the tag. Without this wrapper the
  // compiled app code would run before the deferred React/ReactDOM
  // scripts had actually executed, throwing "React is not defined".
  // DOMContentLoaded fires only after every deferred script has run, so
  // wrapping in that guarantees the same effective ordering `defer` would
  // have given an external script.
  let out = src.replace(babelRe, `<script>\ndocument.addEventListener('DOMContentLoaded', function () {\n${code}\n});\n</script>`);

  // 4. Remove Babel standalone <script> tag entirely
  out = out.replace(
    /<script\s[^>]*unpkg\.com\/@babel\/standalone[^>]*><\/script>\s*/i,
    ''
  );

  // 5. Replace CDN React/ReactDOM with local vendor files, deferred so
  // they don't block initial render (see the comment on step 3 above for
  // why the compiled app script also has to be deferred for this to be
  // safe).
  out = out.replace(
    /<script\s[^>]*unpkg\.com\/react@[^/]+\/umd\/react\.[^"]*"[^>]*><\/script>/i,
    '<script defer src="vendor/react.min.js"></script>'
  );
  out = out.replace(
    /<script\s[^>]*unpkg\.com\/react-dom@[^/]+\/umd\/react-dom\.[^"]*"[^>]*><\/script>/i,
    '<script defer src="vendor/react-dom.min.js"></script>'
  );

  fs.writeFileSync(path.join(DIST, filename), out);
  console.log(`  ✓ ${filename}`);
}

// ── Notes data generator ──────────────────────────────────────────
const SUBJECT_META = {
  'linear-algebra':   { name: 'Linear Algebra',          accent: 'linear-gradient(135deg,#8B5CF6,#4D8BFF)', color: '#8B5CF6' },
  'probability':      { name: 'Probability',             accent: 'linear-gradient(135deg,#FF7FB7,#8B5CF6)', color: '#FF7FB7' },
  'statistics':       { name: 'Statistics',              accent: 'linear-gradient(135deg,#4D8BFF,#06b6d4)', color: '#4D8BFF' },
  'machine-learning': { name: 'Machine Learning',        accent: 'linear-gradient(135deg,#8B5CF6,#ec4899)', color: '#8B5CF6' },
  'calculus':         { name: 'Calculus',                accent: 'linear-gradient(135deg,#f59e0b,#ef4444)', color: '#f59e0b' },
  'ai':               { name: 'Artificial Intelligence', accent: 'linear-gradient(135deg,#06b6d4,#4D8BFF)', color: '#06b6d4' },
  'python':           { name: 'Python',                  accent: 'linear-gradient(135deg,#10b981,#06b6d4)', color: '#10b981' },
  'data-structures':  { name: 'Data Structures',         accent: 'linear-gradient(135deg,#4D8BFF,#8B5CF6)', color: '#4D8BFF' },
  'algorithms':       { name: 'Algorithms',               accent: 'linear-gradient(135deg,#f97316,#FF7FB7)', color: '#f97316' },
  'dbms':             { name: 'DBMS',                    accent: 'linear-gradient(135deg,#f97316,#ef4444)', color: '#f97316' },
};

function toTitle(filename) {
  return filename
    .replace(/\.pdf$/i, '')
    .replace(/[-_]/g, ' ')
    .replace(/\b\w/g, c => c.toUpperCase());
}

function generateNotesData() {
  const notesDir = path.join(SRC, 'notes');
  const subjects = Object.entries(SUBJECT_META).map(([id, meta]) => {
    const folder = path.join(notesDir, id);
    const notes = fs.existsSync(folder)
      ? fs.readdirSync(folder)
          .filter(f => f.toLowerCase().endsWith('.pdf'))
          .map(f => ({ title: toTitle(f), file: `notes/${id}/${f}` }))
      : [];
    return { id, ...meta, notes };
  });
  const json = JSON.stringify({ subjects }, null, 2);
  fs.writeFileSync(path.join(DIST, 'notes-data.json'), json);
  console.log('  ✓ notes-data.json');
}

// ── Blog generator ────────────────────────────────────────────────
// Reads Markdown posts from content/blog/, written via Decap CMS (/admin),
// and renders them as static pages matching the rest of the site's design.

// Dropdown contents mirror index.html's COURSE_DROPDOWN / TESTIMONIALS_DROPDOWN
// / RESOURCES_DROPDOWN exactly — keep in sync by hand if those ever change,
// same "no bundler to share a JS module between plain-HTML pages and this
// build script" constraint as everything else duplicated across pages here.
const BLOG_NAV_LINKS = [
  { label: 'Courses', href: '/gate-da-courses', dropdown: [
      { label: 'Bundled Courses', href: '/gate-da-courses#combos' },
      { label: 'Individual Courses', href: '/gate-da-courses#individual', dividerBefore: true },
      { label: 'Interview Prep', href: '/gate-da-courses#interview', dividerBefore: true },
    ] },
  { label: 'Test Series', href: '/gate-da-test-series' },
  { label: 'Testimonials', href: '/gate-da-toppers', dropdown: [
      { label: 'Batch of 2026', href: '/gate-da-toppers#batch-2026' },
      { label: 'Batch of 2025', href: '/gate-da-toppers#batch-2025', dividerBefore: true },
    ] },
  { label: 'Resources', href: '/gate-da-free-notes', dropdown: [
      { label: 'Free Notes & Lectures', href: '/gate-da-free-notes' },
      { label: 'Blogs', href: '/blogs', dividerBefore: true, blogActive: true },
    ] },
  { label: 'Progress Tracker', href: '/gate-da-progress-tracker' },
];

const BLOG_MENU_ICONS = {
  '/': '<svg width="17" height="17" viewBox="0 0 24 24" fill="none"><path d="M3 12L12 4L21 12V20C21 20.6 20.6 21 20 21H15V16H9V21H4C3.4 21 3 20.6 3 20V12Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" /></svg>',
  '/gate-da-courses': '<svg width="17" height="17" viewBox="0 0 24 24" fill="none"><path d="M4 5C4 4 4.5 3 6 3H11V20H6C4.5 20 4 19 4 18V5Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" /><path d="M20 5C20 4 19.5 3 18 3H13V20H18C19.5 20 20 19 20 18V5Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" /></svg>',
  '/gate-da-test-series': '<svg width="17" height="17" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="8" stroke="currentColor" stroke-width="1.7" /><circle cx="12" cy="12" r="4" stroke="currentColor" stroke-width="1.7" /><circle cx="12" cy="12" r="1.5" fill="currentColor" /></svg>',
  '/gate-da-toppers': '<svg width="17" height="17" viewBox="0 0 24 24" fill="none"><circle cx="8" cy="9" r="3" stroke="currentColor" stroke-width="1.7" /><circle cx="16" cy="9" r="3" stroke="currentColor" stroke-width="1.7" /><path d="M3 19C3 16 5 14 8 14C11 14 13 16 13 19" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" /><path d="M13 19C13 16 15 14 18 14C19 14 20 14.3 21 15" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" /></svg>',
  '/gate-da-free-notes': '<svg width="17" height="17" viewBox="0 0 24 24" fill="none"><path d="M14 2H6C5.4 2 5 2.4 5 3V21C5 21.6 5.4 22 6 22H18C18.6 22 19 21.6 19 21V7L14 2Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" /><path d="M14 2V7H19" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" /><path d="M9 13H15M9 17H13" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" /></svg>',
  '/blogs': '<svg width="17" height="17" viewBox="0 0 24 24" fill="none"><path d="M12 20h9" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round" /></svg>',
  '/gate-da-progress-tracker': '<svg width="17" height="17" viewBox="0 0 24 24" fill="none"><path d="M9 12L11 14L15 9" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" /><path d="M21 12C21 16.9706 16.9706 21 12 21C7.02944 21 3 16.9706 3 12C3 7.02944 7.02944 3 12 3C13.4106 3 14.7461 3.32229 15.9376 3.89746" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" /></svg>',
};

// Keep in sync with admin/config.yml's tags options (and, for the
// academic ones, /gate-da-subjects.js — see CLAUDE.md).
const TAG_LABELS = {
  'linear-algebra': 'Linear Algebra', 'probability': 'Probability',
  'statistics': 'Statistics', 'calculus': 'Calculus',
  'machine-learning': 'Machine Learning', 'ai': 'AI', 'dbms': 'DBMS',
  'python': 'Python', 'data-structures': 'Data Structures', 'algorithms': 'Algorithms',
  'gate-strategy': 'GATE Strategy',
  'announcement': 'Announcement', 'career': 'Career', 'tips': 'Tips',
};

function renderTags(tags) {
  if (!tags || !tags.length) return '';
  return `<div class="blog-tags">${tags.map(t => `<span class="blog-tag">${escapeHtml(TAG_LABELS[t] || t)}</span>`).join('')}</div>`;
}

function escapeHtml(str) {
  return String(str || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function formatDate(dateStr) {
  if (!dateStr) return '';
  const d = new Date(dateStr);
  if (isNaN(d)) return dateStr;
  return d.toLocaleDateString('en-US', { day: 'numeric', month: 'long', year: 'numeric' });
}

// Renders Markdown with KaTeX math support.
// Strategy: extract $...$ and $$...$$ before marked runs (so marked doesn't
// mangle them), replace with unique tokens, restore as KaTeX HTML after.
function renderMarkdown(content) {
  const blocks = [];

  let src = content
    // Display math $$...$$ (extract first to avoid matching inner $)
    .replace(/\$\$([\s\S]*?)\$\$/g, (_, tex) => {
      const i = blocks.length;
      try {
        blocks.push(`<div class="math-display">${katex.renderToString(tex.trim(), { displayMode: true, throwOnError: false })}</div>`);
      } catch { blocks.push(`<div class="math-display math-error">${tex}</div>`); }
      return `MATHPLACEHOLDER_${i}_`;
    })
    // Inline math $...$
    .replace(/\$([^$\n]+?)\$/g, (_, tex) => {
      const i = blocks.length;
      try {
        blocks.push(`<span class="math-inline">${katex.renderToString(tex.trim(), { displayMode: false, throwOnError: false })}</span>`);
      } catch { blocks.push(`<span class="math-inline math-error">${tex}</span>`); }
      return `MATHPLACEHOLDER_${i}_`;
    });

  let html = marked.parse(src);

  // Restore KaTeX HTML
  html = html.replace(/MATHPLACEHOLDER_(\d+)_/g, (_, i) => blocks[+i]);
  return html;
}

// Real YAML parsing (js-yaml), not the hand-rolled flat-list regex parser
// this used to be — needed once frontmatter could hold genuinely nested
// structures (Blocks: a list of objects, some containing their own nested
// lists of objects — see admin/config.yml's "blocks" field). The old
// parser only ever understood a flat list of scalar strings under one
// key; it would have silently mis-parsed or dropped anything nested.
function parseFrontmatter(raw) {
  const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/);
  if (!m) return { data: {}, content: raw };
  const data = yaml.load(m[1]) || {};
  return { data, content: m[2] };
}

function renderHead({ title, description, canonicalPath, ogImage }) {
  const url = `${SITE_URL}${canonicalPath}`;
  const img = ogImage || `${SITE_URL}/og-banner.webp`;
  // Dimensions only for the fallback site banner (a known, fixed
  // 1200x630 asset) — a per-post cover comes from Cloudinary at whatever
  // size the writer uploaded, unknown at build time, so guessing wrong
  // dimensions here would be worse than omitting them (some crawlers,
  // notably WhatsApp/Facebook's, use these to decide whether to render a
  // large-image preview at all — matches the width/height tags index.html
  // already sends for the same banner).
  const imgDims = ogImage ? '' : `
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">`;
  return `<meta charset="UTF-8">
<script src="/remember.js"></script>
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="theme-color" content="#6d28d9">
<link rel="manifest" href="/manifest.json">
<link rel="icon" type="image/png" sizes="16x16" href="/favicon-16.png">
<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png">
<link rel="icon" href="/favicon.ico?v=6" sizes="any">
<link rel="icon" type="image/webp" sizes="192x192" href="/favicon-192.webp">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<meta name="description" content="${escapeHtml(description)}">
<title>${escapeHtml(title)}</title>
<link rel="canonical" href="${url}">
<meta property="og:type" content="article">
<meta property="og:site_name" content="TAAI">
<meta property="og:title" content="${escapeHtml(title)}">
<meta property="og:description" content="${escapeHtml(description)}">
<meta property="og:url" content="${url}">
<meta property="og:image" content="${img}">${imgDims}
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${escapeHtml(title)}">
<meta name="twitter:description" content="${escapeHtml(description)}">
<meta name="twitter:image" content="${img}">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=DM+Mono:wght@400;500&family=Inter:wght@400;500;600&family=Poppins:ital,wght@0,300;0,400;0,500;0,600;0,700;1,400;1,500&family=Newsreader:ital,opsz,wght@0,6..72,400;0,6..72,500;0,6..72,600;1,6..72,400&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/blogs/blog.css">
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.css" crossorigin="anonymous">`;
}

function renderNav() {
  // Every link with a dropdown gets the same hover-dropdown wrap — matches
  // index.html's NAV_LINKS.map() structure exactly (trigger is a real,
  // clickable <a>, not a dead label, since none of NAV_LINKS' entries set
  // noClick either). Only relevant on desktop: hover doesn't exist on
  // mobile, so the mobile menu below deliberately does NOT expand these
  // (a tap just goes straight to the trigger's own href, same as the real
  // site's mobile menu) — except Resources, which still gets its own
  // special-cased expansion since /blogs has no other way to be reached
  // from a mobile menu at all (unlike Courses/Testimonials' dropdown
  // items, which are just same-page anchors already reachable by visiting
  // and scrolling).
  const links = BLOG_NAV_LINKS.map(l => l.dropdown
    ? `<div class="nav-dropdown-wrap">
            <a href="${l.href}" class="${l.active ? 'active' : ''}">${l.label}</a>
            <div class="nav-dropdown">
              ${l.dropdown.map(d => (d.dividerBefore ? '<div class="nav-dd-divider"></div>' : '') +
                `<a href="${d.href}" class="nav-dd-item${d.blogActive ? ' active' : ''}">${d.label}</a>`
              ).join('\n              ')}
            </div>
          </div>`
    : `<a href="${l.href}" class="${l.active ? 'active' : ''}">${l.label}</a>`
  ).join('\n          ');
  // mobile menu expands Resources into its two sub-items directly
  const mobileLinks = [{ label: 'Home', href: '/' },
    ...BLOG_NAV_LINKS.flatMap(l => l.href === '/gate-da-free-notes'
      ? [{ href: '/gate-da-free-notes', label: 'Free Notes &amp; Lectures' }]
      : [l]
    )
  ];
  return `<div class="menu-overlay"></div>
    <nav class="nav">
      <div class="nav-inner">
        <a href="/" class="nav-logo"><img src="/logo.webp" alt="TAAI"></a>
        <div class="nav-links">
          ${links}
        </div>
        <div class="nav-cta">
          <a target="_blank" rel="noopener noreferrer" href="https://learn.taai.live/learn/account/signin" class="btn-nav-signin btn-swap" id="blog-signin-btn">
            <span class="swap-default">Sign In</span>
            <span class="swap-hover" id="blog-signin-days">— days</span>
            <span class="swap-hover" id="blog-signin-gate">GATE</span>
          </a>
          <a target="_blank" rel="noopener noreferrer" href="https://learn.taai.live/learn/account/signup" class="btn-nav-signup">Sign Up</a>
          <a href="/contact" class="btn-nav-contact"><span class="phone-icon"><svg width="13" height="13" viewBox="0 0 24 24" fill="none"><path d="M6.6 10.8c1.4 2.8 3.8 5.1 6.6 6.6l2.2-2.2c.3-.3.7-.4 1-.2 1.1.4 2.3.6 3.6.6.6 0 1 .4 1 1V20c0 .6-.4 1-1 1-9.4 0-17-7.6-17-17 0-.6.4-1 1-1h3.5c.6 0 1 .4 1 1 0 1.3.2 2.5.6 3.6.1.3 0 .7-.2 1L6.6 10.8z" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg></span>Contact Us</a>
        </div>
        <button class="nav-hamburger" aria-label="Toggle menu"><span></span><span></span><span></span></button>
      </div>
    </nav>
    <div class="mobile-menu">
      ${mobileLinks.map(l => `<a href="${l.href}" class="mobile-menu-link${l.active ? ' active' : ''}">
        <span class="mobile-menu-link-icon">${BLOG_MENU_ICONS[l.href] || ''}</span>
        <span class="mobile-menu-link-label">${l.label}</span>
        <span class="mobile-menu-link-chevron"><svg width="13" height="13" viewBox="0 0 13 13" fill="none"><path d="M4.5 2.5L8.5 6.5L4.5 10.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></span>
      </a>`).join('\n      ')}
      <div class="mobile-menu-divider"></div>
      <div class="mobile-menu-actions">
        <a target="_blank" rel="noopener noreferrer" href="https://learn.taai.live/learn/account/signin" class="btn-nav-signin"><span>Sign In</span><span class="mobile-btn-arrow"><svg width="15" height="15" viewBox="0 0 16 16" fill="none"><path d="M3 8H13M13 8L8 3M13 8L8 13" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></span></a>
        <a target="_blank" rel="noopener noreferrer" href="https://learn.taai.live/learn/account/signup" class="btn-nav-signup"><span>Sign Up</span><span class="mobile-btn-arrow"><svg width="15" height="15" viewBox="0 0 16 16" fill="none"><path d="M3 8H13M13 8L8 3M13 8L8 13" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></span></a>
      </div>
      <a href="/contact" class="mobile-menu-contact"><svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M6.6 10.8c1.4 2.8 3.8 5.1 6.6 6.6l2.2-2.2c.3-.3.7-.4 1-.2 1.1.4 2.3.6 3.6.6.6 0 1 .4 1 1V20c0 .6-.4 1-1 1-9.4 0-17-7.6-17-17 0-.6.4-1 1-1h3.5c.6 0 1 .4 1 1 0 1.3.2 2.5.6 3.6.1.3 0 .7-.2 1L6.6 10.8z" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>Contact Us</a>
    </div>
    <div class="nav-spacer"></div>`;
}

function renderFooter() {
  return `<footer class="footer">
      <div class="container">
        <div class="footer-inner">
          <div class="footer-copy">© 2026 Tomorrow's Architect of AI</div>
          <div class="footer-socials">
            <a target="_blank" rel="noopener noreferrer" href="https://wa.me/9088553305" aria-label="WhatsApp"><svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884"/></svg></a>
            <a target="_blank" rel="noopener noreferrer" href="/discord" aria-label="Discord"><svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor"><path d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057c.002.022.015.043.031.057a19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994a.076.076 0 0 0-.041-.106 13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.03zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z"/></svg></a>
            <a target="_blank" rel="noopener noreferrer" href="https://t.me/ManojGateDA" aria-label="Telegram"><svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor"><path d="M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.96 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z"/></svg></a>
            <a href="https://www.youtube.com/@Manojkumar_TAAI" target="_blank" rel="noopener noreferrer" aria-label="YouTube"><svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor"><path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z"/></svg></a>
            <a href="https://www.linkedin.com/company/taai-gate-da-placements/?viewAsMember=true" target="_blank" rel="noopener noreferrer" aria-label="LinkedIn"><svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor"><path d="M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433a2.062 2.062 0 0 1-2.063-2.065 2.064 2.064 0 1 1 2.063 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z"/></svg></a>
          </div>
          <span class="footer-legal"><a href="mailto:support@taai.live" class="footer-email">support@taai.live</a><a href="/refund-policy" class="footer-email">Refund policy</a><a href="/privacy" class="footer-email">Privacy</a></span>
        </div>
      </div>
    </footer>`;
}

function renderChrome(bodyHtml) {
  return `<div id="scroll-progress-bar" class="scroll-progress" style="width:0%"></div>
    ${renderNav()}
    ${bodyHtml}
    ${renderFooter()}
    <button class="back-to-top" aria-label="Back to top"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 15l-6-6-6 6"/></svg></button>
    <script src="/blogs/blog.js"></script>
    <script src="/discord-notice.js" defer></script>
    <script src="/nav-autohide.js" defer></script>
  <script src="/clarity.js" defer></script>`;
}

// Article + BreadcrumbList (+ FAQPage, when the post has an faq block)
// structured data, generated automatically for every post — a writer
// using Blocks never hand-writes JSON-LD (that would be exactly the kind
// of hand-coded-HTML the Blocks system exists to avoid). FAQPage mines
// its Q&A straight from the post's own faq block, if any, so there's
// nothing to duplicate/keep in sync by hand either.
function generateJsonLd(post, blocks) {
  const url = `${SITE_URL}/blogs/${post.slug}/`;
  const graph = [
    {
      '@type': 'Article',
      headline: post.title,
      description: post.description,
      author: { '@type': 'Organization', name: 'TAAI', url: `${SITE_URL}/` },
      publisher: { '@type': 'Organization', name: 'TAAI', url: `${SITE_URL}/`, logo: { '@type': 'ImageObject', url: `${SITE_URL}/logo.webp` } },
      datePublished: post.date,
      dateModified: post.updated || post.date,
      mainEntityOfPage: { '@type': 'WebPage', '@id': url },
      image: post.cover ? `${SITE_URL}${post.cover}` : `${SITE_URL}/og-banner.webp`,
    },
    {
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: `${SITE_URL}/` },
        { '@type': 'ListItem', position: 2, name: 'Blog', item: `${SITE_URL}/blogs/` },
        { '@type': 'ListItem', position: 3, name: post.title, item: url },
      ],
    },
  ];
  const faqBlock = blocks.find(b => b.type === 'faq' && Array.isArray(b.items) && b.items.length);
  if (faqBlock) {
    graph.push({
      '@type': 'FAQPage',
      mainEntity: faqBlock.items.map(it => ({
        '@type': 'Question',
        name: it.question,
        acceptedAnswer: { '@type': 'Answer', text: it.answer },
      })),
    });
  }
  return `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@graph': graph })}</script>`;
}

function loadPosts() {
  if (!fs.existsSync(BLOG_CONTENT_DIR)) return [];
  return fs.readdirSync(BLOG_CONTENT_DIR)
    .filter(f => f.toLowerCase().endsWith('.md'))
    .map(f => {
      const raw = fs.readFileSync(path.join(BLOG_CONTENT_DIR, f), 'utf8');
      const { data, content } = parseFrontmatter(raw);
      const slug = data.slug || f.replace(/\.md$/i, '');
      // blocks_json (a pasted-from-LLM JSON array, see admin/config.yml's
      // "code" widget + the LLM prompt in admin/index.html's reference
      // panel) takes priority over the manually-built `blocks` list
      // whenever it's non-empty — this is the easier path for a
      // non-technical writer (one paste instead of clicking "Add" and
      // typing into dozens of fields by hand). Malformed JSON here fails
      // the whole build loudly, with the offending post named, rather
      // than silently shipping a page with blocks missing — this runs at
      // build time, not in front of a live user, so failing fast here is
      // strictly better than a quiet gap discovered later.
      let blocks;
      if (typeof data.blocks_json === 'string' && data.blocks_json.trim()) {
        try {
          blocks = JSON.parse(data.blocks_json);
        } catch (err) {
          throw new Error(`content/blog/${f}: blocks_json is not valid JSON — ${err.message}`);
        }
        if (!Array.isArray(blocks)) {
          throw new Error(`content/blog/${f}: blocks_json must be a JSON array, got ${typeof blocks}`);
        }
      } else {
        blocks = Array.isArray(data.blocks) ? data.blocks : [];
      }
      const post = {
        slug,
        title: data.title || slug,
        date: data.date || '',
        // Optional: when the post's content last changed. Feeds dateModified
        // and the sitemap's lastmod, so search engines see real updates.
        updated: data.updated || '',
        description: data.description || '',
        cover: data.cover || '',
        tags: Array.isArray(data.tags) ? data.tags : (data.tags ? [data.tags] : []),
        html: renderMarkdown(content),
        blocksHtml: renderBlocks(blocks),
      };
      post.jsonLd = generateJsonLd(post, blocks);
      return post;
    })
    .sort((a, b) => new Date(b.date) - new Date(a.date));
}

// ── Blocks: the fill-in-the-blanks system for data-rich posts ──────────
// A non-technical writer picks a block type in the CMS (admin/config.yml's
// "blocks" list, a Decap "variable types" field) and types in plain
// values (labels, numbers, question/answer pairs) — no HTML/CSS. Each
// renderer here turns that structured data into real markup, styled by
// the shared .block-* rules in blog.css, so the writer never touches
// either. Chart bars/lines are sized as percentages computed from the
// data's own min/max, not fixed pixel coordinates (unlike the one-off
// hand-coded gate-da-syllabus-2027 post) — required here since block
// data is arbitrary and unknown ahead of time, not hand-tuned per chart.
//
// A field coming from a Decap list with a single `field:` (not `fields:`)
// serializes as a plain array of values (strings/numbers), not objects —
// e.g. `series`, `x_labels`, `columns`, and any `values` list below. Lists
// built from `fields:` (plural) serialize as arrays of objects — e.g.
// `bars`, `steps[].items`, `faq.items`. Mixing these up silently reads
// undefined off a plain string, so they're deliberately handled
// differently per block below.

function numOr(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

const TREND_COLOR = { rising: 'var(--rise)', falling: 'var(--fall)', steady: 'var(--purple)' };

function renderBlockSectionHeading(f) {
  return `<div class="block-section-heading">
    
    <h2>${escapeHtml(f.heading)}</h2>
  </div>`;
}

function renderBlockText(f) {
  return `<div class="block-text">${renderMarkdown(f.content || '')}</div>`;
}

function renderBlockBarChart(f) {
  const bars = Array.isArray(f.bars) ? f.bars : [];
  if (!bars.length) return '';
  const max = Math.max(1, ...bars.map(b => numOr(b.value)));
  const rows = bars.map(b => {
    const pct = Math.max(2, (numOr(b.value) / max) * 100);
    const color = TREND_COLOR[b.trend] || TREND_COLOR.steady;
    return `<div class="block-bar-row">
      <div class="block-bar-label">${escapeHtml(b.label)}</div>
      <div class="block-bar-track"><div class="block-bar-fill" style="width:${pct}%;background:${color}"></div></div>
      <div class="block-bar-value">${escapeHtml(String(b.value))}</div>
    </div>`;
  }).join('');
  return `<figure class="block-chart-card">
    ${f.title ? `<div class="block-chart-title">${escapeHtml(f.title)}</div>` : ''}
    ${f.subtitle ? `<div class="block-chart-subtitle">${escapeHtml(f.subtitle)}</div>` : ''}
    <div class="block-bar-chart">${rows}</div>
    ${f.caption ? `<figcaption class="block-caption">${escapeHtml(f.caption)}</figcaption>` : ''}
  </figure>`;
}

function renderBlockGroupedBarChart(f) {
  const seriesLabels = Array.isArray(f.series) ? f.series : [];
  const groups = Array.isArray(f.groups) ? f.groups : [];
  if (!seriesLabels.length || !groups.length) return '';
  const allValues = groups.flatMap(g => (Array.isArray(g.values) ? g.values : []).map(v => numOr(v)));
  const max = Math.max(1, ...allValues);
  const legend = seriesLabels.map((s, i) =>
    `<span class="block-legend-item"><i class="block-swatch block-series-${i % 6}"></i>${escapeHtml(s)}</span>`
  ).join('');
  const groupsHtml = groups.map(g => {
    const values = Array.isArray(g.values) ? g.values : [];
    const bars = values.map((v, i) => {
      const pct = Math.max(3, (numOr(v) / max) * 100);
      return `<div class="block-gbar-col"><span class="block-gbar-val">${escapeHtml(String(v))}</span><div class="block-gbar block-series-${i % 6}" style="height:${pct}%"></div></div>`;
    }).join('');
    return `<div class="block-gbar-group"><div class="block-gbar-bars">${bars}</div><div class="block-gbar-label">${escapeHtml(g.label)}</div></div>`;
  }).join('');
  return `<figure class="block-chart-card">
    ${f.title ? `<div class="block-chart-title">${escapeHtml(f.title)}</div>` : ''}
    ${legend ? `<div class="block-legend">${legend}</div>` : ''}
    <div class="block-gbar-chart">${groupsHtml}</div>
    ${f.caption ? `<figcaption class="block-caption">${escapeHtml(f.caption)}</figcaption>` : ''}
  </figure>`;
}

// Each line gets its own color from the same rotating palette
// grouped_bar_chart uses (block-series-0..5), not a 2-way rising/falling
// split — a real bug, reported directly: with more than 2 lines (common —
// e.g. 2 rising + 2 falling), sharing just those 2 colors made lines
// genuinely indistinguishable on the chart itself. Labels moved out of
// the plot into a legend below, for the same real bug this fixes: inline
// end-of-line text has no reliable amount of room to its right — it
// looked fine with 2 short labels (tested), then ran straight off the
// card's edge with more/longer ones (a real post: "Programming & DSA").
// A legend has no such width constraint regardless of label count/length.
function renderBlockLineChart(f) {
  const xLabels = Array.isArray(f.x_labels) ? f.x_labels : [];
  const lines = Array.isArray(f.lines) ? f.lines : [];
  if (xLabels.length < 2 || !lines.length) return '';
  const n = xLabels.length;
  const allValues = lines.flatMap(l => (Array.isArray(l.values) ? l.values : []).map(v => numOr(v)));
  const min = Math.min(0, ...allValues);
  const max = Math.max(1, ...allValues);
  const W = 620, H = 220, padL = 20, padR = 20, padT = 16, padB = 30;
  const xStep = (W - padL - padR) / (n - 1);
  const xFor = i => padL + xStep * i;
  const yFor = v => padT + (H - padT - padB) * (1 - (v - min) / ((max - min) || 1));

  const legend = lines.map((l, i) => {
    const values = Array.isArray(l.values) ? l.values : [];
    const lastVal = values.length ? values[values.length - 1] : '';
    return `<span class="block-legend-item"><i class="block-swatch block-series-${i % 6}"></i>${escapeHtml(l.label)} — ${escapeHtml(String(lastVal))}</span>`;
  }).join('');
  const linesHtml = lines.map((l, i) => {
    const values = Array.isArray(l.values) ? l.values : [];
    const seriesClass = `block-series-${i % 6}`;
    const pts = values.map((v, idx) => `${xFor(idx)},${yFor(numOr(v))}`).join(' ');
    const circles = values.map((v, idx) => `<circle cx="${xFor(idx)}" cy="${yFor(numOr(v))}" r="3.5" class="block-linept ${seriesClass}"/>`).join('');
    return `<polyline points="${pts}" fill="none" stroke-width="2.5" class="block-lineseries ${seriesClass}"/>${circles}`;
  }).join('');
  const xAxisHtml = xLabels.map((lab, i) =>
    `<text x="${xFor(i)}" y="${H - 8}" text-anchor="middle" font-size="12" fill="var(--ink-soft)" font-family="var(--font-mono)">${escapeHtml(lab)}</text>`
  ).join('');

  return `<figure class="block-chart-card">
    ${f.title ? `<div class="block-chart-title">${escapeHtml(f.title)}</div>` : ''}
    ${legend ? `<div class="block-legend">${legend}</div>` : ''}
    <svg class="block-linechart" viewBox="0 0 ${W} ${H}" role="img">${xAxisHtml}${linesHtml}</svg>
    ${f.caption ? `<figcaption class="block-caption">${escapeHtml(f.caption)}</figcaption>` : ''}
  </figure>`;
}

function renderBlockDataTable(f) {
  const columns = Array.isArray(f.columns) ? f.columns : [];
  const rows = Array.isArray(f.rows) ? f.rows : [];
  if (!rows.length) return '';
  const thead = columns.length ? `<thead><tr>${columns.map(c => `<th>${escapeHtml(c)}</th>`).join('')}</tr></thead>` : '';
  const tbody = rows.map(r => {
    const cells = Array.isArray(r.cells) ? r.cells : [];
    return `<tr${r.highlight ? ' class="block-row-highlight"' : ''}>${cells.map(c => `<td>${escapeHtml(c)}</td>`).join('')}</tr>`;
  }).join('');
  return `<div class="block-table-wrap">
    ${f.title ? `<div class="block-chart-title">${escapeHtml(f.title)}</div>` : ''}
    <table class="block-table">${thead}<tbody>${tbody}</tbody></table>
  </div>`;
}

function renderBlockStepDiagram(f) {
  const steps = Array.isArray(f.steps) ? f.steps : [];
  if (!steps.length) return '';
  const stepsHtml = steps.map(s => {
    const items = Array.isArray(s.items) ? s.items : [];
    // Stacked bottom-to-top, so the array order matches reading order —
    // reversed here since flex-direction:column-reverse (in CSS) stacks
    // the FIRST child at the bottom, matching "bottom to top" as labeled
    // in the CMS field hint.
    const itemsHtml = items.map(it =>
      `<div class="block-step-item${it.is_new ? ' block-step-new' : ''}">${escapeHtml(it.label)}</div>`
    ).join('');
    return `<div class="block-step-col"><div class="block-step-items">${itemsHtml}</div><div class="block-step-label">${escapeHtml(s.step_label)}</div></div>`;
  }).join('');
  return `<figure class="block-narrative-card">
    ${f.title ? `<div class="block-chart-title">${escapeHtml(f.title)}</div>` : ''}
    ${f.subtitle ? `<div class="block-chart-subtitle">${escapeHtml(f.subtitle)}</div>` : ''}
    <div class="block-step-diagram">${stepsHtml}</div>
    ${f.caption ? `<figcaption class="block-caption">${escapeHtml(f.caption)}</figcaption>` : ''}
  </figure>`;
}

function renderBlockTwoPathDiagram(f) {
  const left = f.left || {};
  const right = f.right || {};
  const path = (p, side) => `<div class="block-path block-path-${side}">
    ${p.badge ? `<div class="block-path-badge">${escapeHtml(p.badge)}</div>` : ''}
    <div class="block-path-title">${escapeHtml(p.title)}</div>
    <div class="block-path-desc">${escapeHtml(p.description)}</div>
    ${p.action ? `<div class="block-path-action">→ ${escapeHtml(p.action)}</div>` : ''}
  </div>`;
  return `<figure class="block-narrative-card">
    <div class="block-path-root">${escapeHtml(f.root_label)}</div>
    <div class="block-path-pair">${path(left, 'left')}${path(right, 'right')}</div>
  </figure>`;
}

function renderBlockComparisonRows(f) {
  const rows = Array.isArray(f.rows) ? f.rows : [];
  if (!rows.length) return '';
  const rowsHtml = rows.map(r => `<div class="block-comp-row${r.good ? ' block-comp-good' : ' block-comp-bad'}">
    <span class="block-comp-icon">${r.good ? '&#10003;' : '&#10007;'}</span>
    <span class="block-comp-desc">${escapeHtml(r.description)}</span>
    <span class="block-comp-arrow">&rarr;</span>
    <span class="block-comp-result">${escapeHtml(r.result)}</span>
  </div>`).join('');
  return `<figure class="block-narrative-card">
    ${f.title ? `<div class="block-chart-title">${escapeHtml(f.title)}</div>` : ''}
    <div class="block-comp-rows">${rowsHtml}</div>
  </figure>`;
}

function renderBlockConceptComparison(f) {
  return `<div class="block-concept-pair">
    <div class="block-concept-col">
      <div class="block-concept-label">${escapeHtml(f.left_label)}</div>
      <div class="block-concept-desc">${escapeHtml(f.left_description)}</div>
    </div>
    <div class="block-concept-divider"></div>
    <div class="block-concept-col">
      <div class="block-concept-label">${escapeHtml(f.right_label)}</div>
      <div class="block-concept-desc">${escapeHtml(f.right_description)}</div>
    </div>
  </div>`;
}

function renderBlockSyllabusGrid(f) {
  const cells = Array.isArray(f.cells) ? f.cells : [];
  if (!cells.length) return '';
  const cellsHtml = cells.map(c => `<div class="block-syl-cell${c.highlight ? ' block-syl-highlight' : ''}">
    <h3><i>${escapeHtml(c.number)}</i>${escapeHtml(c.title)}</h3>
    <p>${escapeHtml(c.description)}</p>
  </div>`).join('');
  return `<div class="block-syl-wrap">
    ${f.title ? `<div class="block-chart-title">${escapeHtml(f.title)}</div>` : ''}
    <div class="block-syl-grid">${cellsHtml}</div>
  </div>`;
}

function renderBlockFaq(f) {
  const items = Array.isArray(f.items) ? f.items : [];
  if (!items.length) return '';
  const itemsHtml = items.map((it, i) => `<details${i === 0 ? ' open' : ''} class="block-faq-item">
    <summary>${escapeHtml(it.question)}</summary>
    <p>${escapeHtml(it.answer)}</p>
  </details>`).join('');
  return `<div class="block-faq">${itemsHtml}</div>`;
}

function renderBlockResources(f) {
  const items = Array.isArray(f.items) ? f.items : [];
  if (!items.length) return '';
  const itemsHtml = items.map(it => `<a class="block-resource-row" href="${escapeHtml(it.url)}"${/^https?:\/\//.test(it.url || '') ? ' target="_blank" rel="noopener noreferrer"' : ''}>
    <span><span class="block-resource-title">${escapeHtml(it.title)}</span><br><span class="block-resource-sub">${escapeHtml(it.subtitle)}</span></span>
    <span class="block-resource-cta">${escapeHtml(it.cta_text || 'view')} &rarr;</span>
  </a>`).join('');
  return `<div class="block-resources">
    ${f.intro ? `<p class="block-text">${escapeHtml(f.intro)}</p>` : ''}
    <div class="block-resources-list">${itemsHtml}</div>
  </div>`;
}

const BLOCK_RENDERERS = {
  section_heading: renderBlockSectionHeading,
  text: renderBlockText,
  bar_chart: renderBlockBarChart,
  grouped_bar_chart: renderBlockGroupedBarChart,
  line_chart: renderBlockLineChart,
  data_table: renderBlockDataTable,
  step_diagram: renderBlockStepDiagram,
  two_path_diagram: renderBlockTwoPathDiagram,
  comparison_rows: renderBlockComparisonRows,
  concept_comparison: renderBlockConceptComparison,
  syllabus_grid: renderBlockSyllabusGrid,
  faq: renderBlockFaq,
  resources: renderBlockResources,
};

function renderBlocks(blocks) {
  if (!blocks.length) return '';
  // Each block gets the same .fade-in reveal-on-scroll treatment as
  // everything else on the site (blog.js's IntersectionObserver already
  // handles any .fade-in element site-wide — no new JS needed here).
  // Previously blocks had no reveal animation at all, unlike the hero and
  // the listing cards, which read as visibly inconsistent/unfinished on
  // a long, chart-heavy post. Delay is small and capped (not a growing
  // per-block stagger like the listing cards use) since each block only
  // starts animating once it's actually scrolled into view, not all at
  // once on page load — a large cumulative delay would just make later
  // blocks feel laggy to reveal after they're already on screen.
  const html = blocks.map((b, i) => {
    const renderer = BLOCK_RENDERERS[b.type];
    if (!renderer) return '';
    let rendered;
    try { rendered = renderer(b); } catch { rendered = ''; }
    if (!rendered) return '';
    const delay = (i % 3) * 90;
    return `<div class="fade-in" style="--delay:${delay}ms">${rendered}</div>`;
  }).join('\n');
  return `<div class="post-blocks">${html}</div>`;
}

function generateBlog() {
  const posts = loadPosts();
  // Written into the source blog/ folder (not dist/) so the regular dev
  // server — which serves source directly, same as the other pages —
  // can preview it without a build. The generic asset-copy step then
  // carries it into dist/ for the production build.
  const blogDir = path.join(SRC, 'blogs');
  if (!fs.existsSync(blogDir)) fs.mkdirSync(blogDir, { recursive: true });

  // Listing page
  const cardIcon = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none"><path d="M12 20h9" stroke="currentColor" stroke-width="2" stroke-linecap="round" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" /></svg>';
  const cards = posts.length
    ? posts.map((p, i) => `<a href="/blogs/${p.slug}/" class="blog-card fade-in" style="--delay: ${Math.min(i, 5) * 80}ms">
          ${p.cover ? `<img class="blog-card-cover" src="${escapeHtml(p.cover)}" alt="" loading="lazy">` : `<div class="blog-card-icon">${cardIcon}</div>`}
          <div class="blog-card-date">${formatDate(p.date)}</div>
          <div class="blog-card-title">${escapeHtml(p.title)}</div>
          <div class="blog-card-desc">${escapeHtml(p.description)}</div>
          ${renderTags(p.tags)}
          <span class="blog-card-link">Read more →</span>
        </a>`).join('\n        ')
    : '<p class="blog-empty">No posts yet — check back soon.</p>';

  const indexBody = `<section class="blog-hero">
      <div class="container">
        <h1 class="fade-in">GATE DA guides, syllabus<br>breakdowns, <em>and prep tips.</em></h1>
        <p class="blog-hero-sub fade-in">Written by the TAAI team to help you prepare smarter for GATE DA.</p>
      </div>
    </section>
    <section class="blog-list">
      <div class="container">
        <div class="blog-grid">
          ${cards}
        </div>
      </div>
    </section>`;

  const indexHtml = `<!DOCTYPE html>
<html lang="en">
<head>
${renderHead({ title: 'Blogs | TAAI', description: 'GATE DA prep guides, syllabus breakdowns, and study tips from the TAAI team.', canonicalPath: '/blogs/' })}
</head>
<body>
${renderChrome(indexBody)}
</body>
</html>`;
  fs.writeFileSync(path.join(blogDir, 'index.html'), indexHtml);

  // Individual post pages
  for (const post of posts) {
    const postDir = path.join(blogDir, post.slug);
    if (!fs.existsSync(postDir)) fs.mkdirSync(postDir, { recursive: true });
    const postBody = `<article class="blog-post">
      <div class="blog-post-hero">
        <div class="container">
          <a href="/blogs/" class="blog-post-back">← All blogs</a>
          <div class="blog-post-date fade-in">${formatDate(post.date)}</div>
          ${post.tags.length ? `<div class="fade-in">${renderTags(post.tags)}</div>` : ''}
          <h1 class="fade-in">${escapeHtml(post.title)}</h1>
        </div>
      </div>
      <div class="container">
        ${post.cover ? `<img class="blog-post-cover fade-in" src="${escapeHtml(post.cover)}" alt="">` : ''}
        <div class="blog-post-content fade-in">
          ${post.html}
        </div>
        ${post.blocksHtml}
      </div>
    </article>`;
    const postHtml = `<!DOCTYPE html>
<html lang="en">
<head>
${renderHead({ title: `${post.title} | TAAI Blogs`, description: post.description, canonicalPath: `/blogs/${post.slug}/`, ogImage: post.cover ? `${SITE_URL}${post.cover}` : undefined })}
${post.jsonLd}
</head>
<body>
${renderChrome(postBody)}
</body>
</html>`;
    fs.writeFileSync(path.join(postDir, 'index.html'), postHtml);
  }

  console.log(`  ✓ blog (${posts.length} post${posts.length === 1 ? '' : 's'})`);
  return posts;
}

// Refund policy page (2026-10-09, direct request: "a small no refund
// policy ... keeps us safe legally"). Written into source like the blog
// (gitignored, regenerated every build) so it shares the blog's nav/footer
// and the source-serving dev server can show it. Two exceptions, both
// chosen by the user: duplicate/failed payments (refunded after
// verification) and the "100 pe 100% off" challenge the courses page
// promises. Keep that wording in step with the challenge card.
function generateRefundPolicy() {
  const dir = path.join(SRC, 'refund-policy');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const body = `<article class="policy">
      <div class="container">
        <h1>Refund policy</h1>
        <div class="policy-updated">Last updated: 6 November 2026</div>
        <p><strong>All purchases are final.</strong> Payments for TAAI courses, bundles, test series and quiz packs are non-refundable and cannot be cancelled once made. This applies regardless of how much of the content you have used, including if you change your mind, stop studying, or cannot attend live sessions.</p>
        <h2>Try before you buy</h2>
        <p>Free lectures, a free orientation and free notes are available so you can judge the teaching before you pay. Please go through them, and the course details and validity shown on each course, before purchasing.</p>
        <h2>Access and validity</h2>
        <p>Your purchase gives you access to the course on <a href="https://learn.taai.live" target="_blank" rel="noopener noreferrer">learn.taai.live</a> until the validity date shown on that course. Access ends on that date and is not extended or refunded.</p>
        <h2>Exceptions</h2>
        <p>There are only two:</p>
        <p><strong>Duplicate or failed payments.</strong> If you were charged twice for the same purchase, or charged but did not get access to the course, write to us with your payment details. After we verify it with the payment provider, the extra or failed amount is refunded to the original payment method.</p>
        <p><strong>The 100 pe 100% off challenge.</strong> On the GATE DA 2028 Full Course, an AIR under 100 in GATE DA 2027 gets your course fee refunded, as described on the <a href="/gate-da-courses">courses page</a>. It follows its own terms and does not apply to any other purchase. In short:</p>
        <ul>
          <li>You must enrol in the GATE 2028 Full Course <em>and</em> register for the challenge on the courses page by the GATE DA 2027 admit card day (4 January 2027, or the date shown on the courses page if IIT Madras changes it). Enrolments or registrations after that, including after the GATE DA 2027 exam or results, are not eligible.</li>
          <li>Only a GATE DA 2027 result counts. A result from an earlier GATE (2026, 2025 or 2024) can't be used to claim it.</li>
          <li>One registration per person and per GATE enrollment ID. Registration details are locked once submitted.</li>
          <li>To claim, you need an AIR under 100 (AIR 1 to 99). You must show the scorecard from the GOAPS account with the enrollment ID you registered, with matching name and date of birth, and a government photo ID. We may verify on a video call.</li>
          <li>Claims are made by emailing support@taai.live within 30 days of the GATE DA 2027 results, from the email you enrolled with. The refund is the course fee you paid, sent to the UPI ID given in the challenge form, and you keep access to the course.</li>
        </ul>
        <h2>Our decision is final</h2>
        <p>TAAI decides whether a refund applies, including whether a payment counts as a duplicate or failed payment and whether a challenge claim meets its terms. We may ask for any proof we consider necessary, and our decision is final.</p>
        <p>We may change this policy and the challenge terms at any time by updating this page. The version shown here when you make a request is the one that applies.</p>
        <p>To the fullest extent permitted by law, TAAI is not responsible for any loss beyond what this policy provides. The most we will ever refund is the amount you paid for the purchase in question.</p>
        <h2>Questions</h2>
        <p>Write to us at <a href="mailto:support@taai.live">support@taai.live</a>.</p>
      </div>
    </article>`;
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
${renderHead({ title: 'Refund policy | TAAI', description: 'TAAI refund policy: all purchases of courses, bundles and test series are final.', canonicalPath: '/refund-policy/' })}
</head>
<body>
${renderChrome(body)}
</body>
</html>`;
  fs.writeFileSync(path.join(dir, 'index.html'), html);
  console.log('  ✓ refund policy');
}

// Privacy page (added 2026-10-11 with Microsoft Clarity, whose terms ask
// sites to disclose it). Generated like the refund policy above.
function generatePrivacyPolicy() {
  const dir = path.join(SRC, 'privacy');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const body = `<article class="policy">
      <div class="container">
        <h1>Privacy</h1>
        <div class="policy-updated">Last updated: 6 November 2026</div>
        <h2>What we collect</h2>
        <p>If you use the free progress tracker, we store the name and email you sign up with, the tasks you tick, your focus timer sessions and timer settings, and the About line you choose to show. This is what powers your streak, your progress and the leaderboards. We do not ask for passwords. You sign in with your Google account: Google tells us only your name and email address, and the tracker then remembers you with a sign-in cookie on your device.</p>
        <p>The first time you click Sign In, we show a short note about our Discord and set a small cookie (taai_signin_seen) so we do not show it again. It holds no personal information.</p>
        <p>When you close a popup, answer the Resources survey or open a notice, we also keep a small cookie (named tr_...) for up to a year so you are not shown it again on your next visit. These hold only a "seen" mark, no personal information. If you use the progress tracker, your sign-in cookies (taai_user, taai_sess and taai_auth) are also kept for up to a year so you stay signed in.</p>
        <p>To keep the leaderboards friendly, the display name and About line you set are checked automatically by an AI service (Anthropic's Claude) for offensive content. Only that text is sent, not your email.</p>
        <p>If you register for the 100 pe 100% off challenge, we store the name, email, mobile number, date of birth, GATE enrollment ID and UPI ID you enter, and the Google Drive link to your GATE application PDF. We use them only to check eligibility, verify a refund claim against your GATE scorecard, and send the refund.</p>
        <h2>How the site is used</h2>
        <p>We use <a href="https://clarity.microsoft.com" target="_blank" rel="noopener noreferrer">Microsoft Clarity</a> to see how visitors use taai.live, for example which sections get read and where people click, so we can improve the site. Clarity records page activity such as clicks, scrolling and mouse movement. Anything you type into forms is hidden from it, and student names on the leaderboards are hidden too. Clarity sets cookies to do this; see <a href="https://privacy.microsoft.com/privacystatement" target="_blank" rel="noopener noreferrer">Microsoft's privacy statement</a>.</p>
        <p>On the free notes page, the first time you download something or open a video we ask three quick questions (your year, what you are preparing for and how you found us; if you pick Other you can type a word or two). Your answers are only added to totals; they are not linked to you, your name or your device. At the end you can choose to leave your email to be sent a discount code; only then do we keep your email together with your three answers, to send you the code. To have it deleted, write to support@taai.live.</p>
        <h2>What we don't do</h2>
        <p>We don't sell your data. Your display name, focus hours, streak and About line appear on the tracker's public leaderboards; your email never does.</p>
        <h2>Who stores it</h2>
        <p>Your data is kept with the services that run the site: Supabase (database), Netlify (hosting), Microsoft Clarity (site usage) and Anthropic (name and About checks). We share it with no one else.</p>
        <h2>Courses and payments</h2>
        <p>Courses are delivered on <a href="https://learn.taai.live" target="_blank" rel="noopener noreferrer">learn.taai.live</a>, which has its own terms for accounts and payments. See also our <a href="/refund-policy">refund policy</a>.</p>
        <h2>Questions or removal</h2>
        <p>To ask what we hold about you, or to have your tracker or challenge data deleted, write to <a href="mailto:support@taai.live">support@taai.live</a>.</p>
      </div>
    </article>`;
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
${renderHead({ title: 'Privacy | TAAI', description: 'How TAAI handles your data on taai.live and the free progress tracker.', canonicalPath: '/privacy/' })}
</head>
<body>
${renderChrome(body)}
</body>
</html>`;
  fs.writeFileSync(path.join(dir, 'index.html'), html);
  console.log('  ✓ privacy');
}

function generateSitemap(posts) {
  const staticUrls = [
    { loc: '/', priority: '1.0', freq: 'weekly' },
    { loc: '/gate-da-courses', priority: '0.9', freq: 'weekly' },
    { loc: '/gate-da-test-series', priority: '0.8', freq: 'weekly' },
    { loc: '/gate-da-toppers', priority: '0.7', freq: 'weekly' },
    { loc: '/gate-da-free-notes', priority: '0.7', freq: 'weekly' },
    { loc: '/gate-da-progress-tracker', priority: '0.7', freq: 'daily' },
    { loc: '/blogs/', priority: '0.7', freq: 'weekly' },
    { loc: '/contact', priority: '0.5', freq: 'monthly' },
    { loc: '/refund-policy/', priority: '0.3', freq: 'yearly' },
    { loc: '/privacy/', priority: '0.3', freq: 'yearly' },
  ];
  const today = new Date().toISOString().slice(0, 10);
  const postUrls = posts.map(p => ({ loc: `/blogs/${p.slug}/`, priority: '0.6', freq: 'monthly', lastmod: p.updated || p.date || today }));

  const entries = [...staticUrls.map(u => ({ ...u, lastmod: today })), ...postUrls];
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${entries.map(u => `  <url>
    <loc>${SITE_URL}${u.loc}</loc>
    <lastmod>${u.lastmod}</lastmod>
    <changefreq>${u.freq}</changefreq>
    <priority>${u.priority}</priority>
  </url>`).join('\n')}
</urlset>
`;
  fs.writeFileSync(path.join(SRC, 'sitemap.xml'), xml);
  console.log('  ✓ sitemap.xml');
}

function build() {
  // Full clean before every build — dist/ previously only ever had files
  // added/overwritten, never removed, so a renamed or deleted source page
  // left its old compiled output orphaned in dist/ (and thus still live on
  // Netlify, regardless of what netlify.toml's redirects said).
  fs.rmSync(DIST, { recursive: true, force: true });
  fs.mkdirSync(DIST, { recursive: true });

  console.log('Building…');
  // Generate blog pages + sitemap into source first, so the generic
  // copy step below carries the fresh output into dist/ along with
  // everything else.
  const posts = generateBlog();
  generateRefundPolicy();
  generatePrivacyPolicy();
  generateSitemap(posts);

  // Copy static assets (images, etc.) — skip dist/, node_modules/, and
  // anything that's internal tooling/docs rather than something a visitor
  // should ever be able to fetch (this loop has no other allowlist, so
  // anything not named here gets copied and publicly served as-is).
  const SKIP_DIRS = new Set([
    'dist', 'node_modules', '.git', 'content', 'netlify', 'supabase', 'scripts', 'piracy-scanner', '.github',
    'CLAUDE.md', 'build.mjs', 'package.json', 'package-lock.json', 'netlify.toml',
  ]);
  for (const entry of fs.readdirSync(SRC)) {
    if (PAGES.includes(entry)) continue;
    if (SKIP_DIRS.has(entry)) continue;
    const stat = fs.statSync(path.join(SRC, entry));
    if (stat.isDirectory()) {
      fs.cpSync(path.join(SRC, entry), path.join(DIST, entry), { recursive: true });
    } else {
      fs.copyFileSync(path.join(SRC, entry), path.join(DIST, entry));
    }
  }

  generateNotesData();
  for (const page of PAGES) {
    if (fs.existsSync(path.join(SRC, page))) compilePage(page);
  }
  console.log('Done → dist/');
}

build();

// --watch mode
if (process.argv.includes('--watch')) {
  console.log('Watching for changes…');
  for (const page of PAGES) {
    const full = path.join(SRC, page);
    if (!fs.existsSync(full)) continue;
    fs.watch(full, () => {
      console.log(`\n${page} changed, rebuilding…`);
      try { compilePage(page); } catch (e) { console.error(e.message); }
    });
  }
  if (fs.existsSync(BLOG_CONTENT_DIR)) {
    fs.watch(BLOG_CONTENT_DIR, () => {
      console.log('\nblog content changed, rebuilding…');
      try { generateSitemap(generateBlog()); } catch (e) { console.error(e.message); }
    });
  }
}

