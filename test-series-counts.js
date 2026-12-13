// The single source of the GATE DA Test Series counts and how they split up
// (2026-12-13). Change a number here and every page that shows it updates:
// the test series page (heading, the four breakdown cards, the plan card's
// "Test breakdown", the FAQ and its Google FAQ data), the home page "tests"
// tile and the contact page Test Series card. Pages load this with a plain
// <script src="/test-series-counts.js"></script> before their own script and
// read window.TEST_SERIES. Totals are worked out below, never typed.
(function () {
  var topicPerSubject = [
    ['LA', 7], ['ML', 5], ['DSA', 5], ['DBMS', 4], ['Probability', 3],
    ['AI', 2], ['Python', 2], ['Stats', 1], ['Calculus', 1], ['Warehousing', 1],
  ];
  var subjects = ['Linear Algebra', 'Probability', 'Statistics', 'Calculus', 'Machine Learning', 'AI', 'Python', 'DSA', 'DBMS', 'Warehousing'];
  var miniCombos = ['Complete Maths', 'Python + DBMS + DSA + Warehousing', 'ML + AI', 'LA + Python + ML', 'Prob + Stats + DSA', 'Calculus + AI + DBMS + Warehousing'];
  var fullLength = { count: 15, minutes: 180, questions: 65 };
  var miniMinutes = 90;

  var topic = topicPerSubject.reduce(function (n, x) { return n + x[1]; }, 0);
  var subject = subjects.length;
  var mini = miniCombos.length;
  var full = fullLength.count;
  var total = topic + subject + mini + full;

  window.TEST_SERIES = {
    total: total,
    topic: topic, subject: subject, mini: mini, full: full,
    topicPerSubject: topicPerSubject,
    subjects: subjects,
    miniCombos: miniCombos,
    miniMinutes: miniMinutes,
    fullMinutes: fullLength.minutes,
    fullQuestions: fullLength.questions,
    // "62 tests: 31 topic-wise, 10 subject-wise, 6 mini full-length and 15 full-length tests"
    summary: total + ' tests: ' + topic + ' topic-wise, ' + subject + ' subject-wise, ' + mini + ' mini full-length and ' + full + ' full-length tests',
    faqAnswer: total + ' tests in four kinds: ' + topic + ' topic-wise tests (one per topic, right after you study it), ' + subject +
      ' subject-wise tests (end-to-end across a full subject), ' + mini + ' mini full-length tests (mixed subjects, ' + miniMinutes +
      ' minutes each) and ' + full + ' full-length tests (three hours, full syllabus, real GATE DA pattern). Every category goes live according to the schedule.',
  };

  // The Google FAQ data in a page's <head> is plain JSON; its "What types of
  // tests are included?" answer is brought in line with the counts above.
  document.addEventListener('DOMContentLoaded', function () {
    var ts = window.TEST_SERIES;
    document.querySelectorAll('script[type="application/ld+json"]').forEach(function (el) {
      try {
        var data = JSON.parse(el.textContent), changed = false;
        var walk = function (o) {
          if (!o || typeof o !== 'object') return;
          if (Array.isArray(o)) { o.forEach(walk); return; }
          if (o['@type'] === 'Question' && o.name === 'What types of tests are included?' && o.acceptedAnswer && o.acceptedAnswer.text !== ts.faqAnswer) {
            o.acceptedAnswer.text = ts.faqAnswer; changed = true;
          }
          Object.keys(o).forEach(function (k) { walk(o[k]); });
        };
        walk(data);
        if (changed) el.textContent = JSON.stringify(data, null, 2);
      } catch (e) { /* leave it as written */ }
    });
  });
})();
