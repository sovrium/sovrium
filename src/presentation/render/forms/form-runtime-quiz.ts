/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A quiz in the browser, bound once per form by `bindForm`: a practice
 * quiz's « Check answer » (`quiz.practice`) sends one question's answer to
 * the server, which alone holds the key, and says what it answered in the
 * question's own status, the explanation a reviewer kept after it, as text; a locked quiz (`quiz.lockdown`) asks for the full
 * screen on « Start the quiz », hides its questions and its send button until
 * then (the server draws them, so without scripts they show at once, and draws
 * the start and return buttons hidden, shown only here), counts each time she leaves it or hides the
 * tab, says so in its status, offers « Return to full screen », and sends the
 * count with the answers as `$quizLeft`. The count is the browser's: it flags
 * and cannot prevent. A browser without the full-screen interface counts tab
 * changes only. Concatenated verbatim into the runtime's IIFE.
 *
 * Assumes the surrounding IIFE provides `form`, `formName` and
 * `snapshotValues`.
 */
export const FORM_RUNTIME_QUIZ_SCRIPT = `
  // ---- Quiz: a practice quiz's « Check answer » ---------------------------
  form.addEventListener('click', function (event) {
    var button = event.target && event.target.closest ? event.target.closest('[data-quiz-check]') : null
    if (!button || !form.contains(button)) return
    var name = button.getAttribute('data-quiz-check')
    var status = form.querySelector('[data-quiz-check-status="' + name + '"]')
    var lang = new URLSearchParams(window.location.search).get('lang')
    var url = '/api/forms/' + encodeURIComponent(formName) + '/check' + (lang ? '?lang=' + encodeURIComponent(lang) : '')
    fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ question: name, answer: snapshotValues()[name] }),
    })
      .then(function (response) { return response.ok ? response.json() : {} })
      .then(function (body) {
        if (!status || !body || typeof body.message !== 'string') return
        var said = status.getAttribute('data-quiz-explanation')
        var kept = typeof body.explanation === 'string' && said ? said.replace('{text}', function () { return body.explanation }) : ''
        status.textContent = kept ? body.message + ' ' + kept : body.message
      })
      .catch(function () {})
  })

  // ---- Quiz: a locked quiz's full screen and its left count ----------------
  var quizLock = form.querySelector('[data-quiz-lockdown]')
  var quizGate = form.querySelector('[data-quiz-questions]')
  var quizLeft = 0
  var quizStarted = false
  // Under the full screen, the send buttons wait with the questions.
  var quizSends = quizGate ? form.querySelectorAll('button[type=submit], input[type=submit]') : []
  function quizShowGated(shown) {
    if (quizGate) quizGate.style.display = shown ? '' : 'none'
    for (var i = 0; i < quizSends.length; i++) quizSends[i].style.display = shown ? '' : 'none'
  }
  quizShowGated(false)
  // Drawn hidden: « Start the quiz » does nothing without scripts.
  var quizStart = quizLock ? quizLock.querySelector('[data-quiz-start]') : null
  if (quizStart) quizStart.hidden = false
  function quizEnterFullscreen() {
    var root = document.documentElement
    if (root.requestFullscreen) root.requestFullscreen().catch(function () {})
  }
  function quizNoteLeft() {
    quizLeft += 1
    var line = quizLock.querySelector('[data-quiz-left]')
    var words = quizLock.getAttribute(quizLeft === 1 ? 'data-left-one' : 'data-left-many') || ''
    if (line) line.textContent = words.replace('{count}', String(quizLeft))
    var back = quizLock.querySelector('[data-quiz-return]')
    if (back && document.fullscreenEnabled) back.hidden = false
  }
  if (quizLock) {
    quizLock.addEventListener('click', function (event) {
      var target = event.target && event.target.closest ? event.target.closest('button') : null
      if (!target) return
      if (target.hasAttribute('data-quiz-start')) {
        quizStarted = true
        target.hidden = true
        quizEnterFullscreen()
        quizShowGated(true)
        if (quizGate) {
          var first = quizGate.querySelector('input:not([type=hidden]), select, textarea, button')
          if (first) first.focus()
        }
      } else if (target.hasAttribute('data-quiz-return')) {
        target.hidden = true
        quizEnterFullscreen()
      }
    })
    document.addEventListener('fullscreenchange', function () {
      if (quizStarted && !document.fullscreenElement) quizNoteLeft()
    })
    // A hidden tab counts, unless leaving the full screen already counted it.
    document.addEventListener('visibilitychange', function () {
      if (quizStarted && document.hidden && !document.fullscreenElement) quizNoteLeft()
    })
  }
  // The answers a locked quiz sends carry her browser's count.
  function withQuizLeft(values) {
    if (!quizLock || !quizStarted) return values
    var sent = Object.assign({}, values)
    sent.$quizLeft = quizLeft
    return sent
  }
`
