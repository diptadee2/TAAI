// The questions that fill a brand profile (2026-12-17).
//
// Everything brand-specific lives in one brand profile (piracy-brand.js,
// defaults in piracy-brand-default.json = TAAI). Answering these questions
// gives a complete profile; the scanner, notices, legal notices, case packs
// and searches all read it. A form can be built straight from this list.
// Keep the fields in step with
// BRAND_TEXT_FIELDS / BRAND_LIST_FIELDS in piracy-brand.js and BRAND_FORM in
// team/team.js.
//
// Each question: field (brand profile key), ask (plain question), why (shown
// under it), kind (text | area | list | courses), required, example.
// platform: true = filled in by default (the same for every brand); shown
// only to confirm.

export const BRAND_QUESTIONS = [
  {
    step: 'About you',
    intro: 'This goes into every takedown and legal notice we send for you.',
    questions: [
      { field: 'name', ask: 'What do students and pirates call you?', why: 'The short name the scanner looks for, e.g. TAAI.', kind: 'text', required: true },
      { field: 'full_name', ask: 'Your full business name', why: 'Used in notices and legal notices.', kind: 'text', required: true },
      { field: 'owner_name', ask: 'Who signs the notices?', why: 'The rights owner or someone allowed to act for them.', kind: 'text', required: true },
      { field: 'owner_title', ask: 'Their title', kind: 'text', required: true, example: 'Founder' },
      { field: 'email', ask: 'Email for notices and replies', why: 'Platforms reply here. Use one you read.', kind: 'text', required: true },
      { field: 'address', ask: 'Business address', why: 'Needed on a legal notice.', kind: 'area', required: true },
      { field: 'website', ask: 'Your website', kind: 'text', required: true },
      { field: 'about', ask: 'One line about your business', why: 'Opens the case pack for a lawyer or the police.', kind: 'text', required: false },
      { field: 'logo', ask: 'Link to your logo', why: 'Printed on the legal notice letterhead.', kind: 'text', required: false },
    ],
  },
  {
    step: 'What is being pirated',
    intro: 'So we can prove the content is yours.',
    questions: [
      { field: 'content', ask: 'What gets pirated, in a few words?', kind: 'text', required: true, example: 'paid course content' },
      { field: 'works', ask: 'What do you own?', why: 'Courses, videos, notes, test series: listed in the legal notice.', kind: 'area', required: true },
      { field: 'platform_url', ask: 'Where do paying students watch your course?', why: 'Notices point to the original.', kind: 'text', required: true },
      { field: 'lms_name', ask: 'Which course platform (LMS) do you use?', kind: 'text', required: false, example: 'Learnyst, Graphy, Classplus' },
      { field: 'lms_marks', ask: 'Does your platform put a watermark or code in file names?', why: 'A strong sign a leaked file is yours.', kind: 'list', required: false, example: 'lyst' },
      { field: 'courses', ask: 'Your courses (name and link)', why: 'Picked from when writing a notice.', kind: 'courses', required: true },
      { field: 'legal_course', ask: 'The course pirated most', kind: 'text', required: false },
      { field: 'legal_course_desc', ask: 'What that course contains', kind: 'text', required: false, example: '700+ lecture videos, PDFs and notes' },
      { field: 'legal_fee', ask: 'Its official fee', why: 'Shows the loss in a legal notice.', kind: 'text', required: false },
      { field: 'price_hints', ask: 'How are your prices written?', why: 'Catches "selling" posts.', kind: 'list', required: false, example: '25k, 25000' },
    ],
  },
  {
    step: 'How to recognise you',
    intro: 'The scanner reads pirate channels for these.',
    questions: [
      { field: 'aliases', ask: 'Every name your brand goes by', why: 'Disguised spellings (T*AI, T.A.A.I) are caught automatically.', kind: 'list', required: true },
      { field: 'people', ask: 'Teachers or founders whose names pirates use', kind: 'list', required: false },
      { field: 'context_words', ask: 'Your exam or subject words', why: 'Lets the scanner catch disguised names without false alarms.', kind: 'list', required: true, example: 'GATE, DA, data science' },
      { field: 'course_titles', ask: 'Course and lesson titles that are yours', kind: 'list', required: false },
      { field: 'file_words', ask: 'Words that appear in your file names', kind: 'list', required: false },
      { field: 'search_terms', ask: 'What would a student type to find your course for free?', why: 'The scanner searches Telegram for these.', kind: 'list', required: false },
    ],
  },
  {
    step: 'Your own accounts',
    intro: 'So we never report you by mistake.',
    questions: [
      { field: 'own_channels', ask: 'Your Telegram channels and groups', kind: 'list', required: false },
      { field: 'own_youtube', ask: 'Your YouTube channels', why: 'Channel ID (UC...) or link.', kind: 'list', required: false },
      { field: 'own_links', ask: 'Your other pages and apps', why: 'Website pages, app store pages, GitHub and so on.', kind: 'list', required: false },
    ],
  },
  {
    step: 'Filled in by default',
    intro: 'Filled in for you; shown so you know where notices go.',
    questions: [
      { field: 'notice_to', ask: 'Where Telegram notices go', kind: 'text', platform: true },
      { field: 'notice_cc', ask: 'Copied on every notice', kind: 'text', platform: true },
      { field: 'legal_dept', ask: 'Legal notice: issued by', kind: 'text', platform: true },
      { field: 'legal_tagline', ask: 'Legal notice: line under the letterhead', kind: 'text', platform: true },
      { field: 'other_brands', ask: 'Other coaching brands', why: 'Spots channels that pirate many brands; the same list for every brand.', kind: 'list', platform: true },
    ],
  },
];

// Also asked, but not part of the brand profile: documents and
// details kept with the brand's records.
export const BRAND_QUESTIONS_EXTRAS = [
  { key: 'signature', ask: 'Signature block for notices (name, title, email, phone)', required: true },
  { key: 'ownership_docs', ask: 'Proof you own the content: trademark certificate, copyright or ownership papers', required: true },
  { key: 'authorisation', ask: 'If someone else signs: a letter allowing them to act for you', required: false },
  { key: 'sample_files', ask: 'A few real file names and a screenshot of your course player (shows the watermark)', required: false },
  { key: 'known_pirates', ask: 'Pirate channels or sellers you already know about', required: false },
];

// Every brand profile field the questions above cover (for a check in tests).
export const BRAND_QUESTION_FIELDS = BRAND_QUESTIONS.flatMap(s => s.questions.map(q => q.field));
