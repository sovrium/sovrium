/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One-question runtime: the OK button and the sets of checkboxes, as inline JS
 * interpolated at the top of `FORM_RUNTIME_ONE_QUESTION_SCRIPT`.
 *
 * - A question that does not move on by itself (a text, a number, a checkbox,
 *   a set of choices) carries an OK button (`data-question-ok`) that advances
 *   as Enter does, so a respondent with no Enter key in view can move on.
 * - A set of choices (a `data-checklist` fieldset, one checkbox per option, all
 *   of one name) keeps every ticked box: stashed as an array, carried to the
 *   summary as one hidden input per value (`data-summary-set`), and sent as an
 *   array. A required set (`data-checklist-required`) asks for one box ticked.
 * - The summary writes its labels in only when it shows, so the hidden summary
 *   never repeats a question's label while the questions are on screen.
 *
 * - The summary sets the question wrappers aside rather than dropping them, so
 *   a refused answer reopens its question with every answer kept
 *   (`reopenQuestionHolding`, read by the shared `reopenRefused`).
 *
 * Relies on the surrounding IIFE's `form`, `isOneQuestion`, `stashedAnswers`,
 * `advance`, `getActiveQuestion`, `getQuestions`, `showQuestion`,
 * `removeIfPresent`, `showFieldError` and `requiredMessage`, read at call time.
 */
export const FORM_RUNTIME_ONE_QUESTION_SETS_SCRIPT = `
  // A ticked box: a set of choices keeps every box of its name, by its label.
  function stashCheckedBox(input) {
    var inSet = !!input.closest('[data-checklist]')
    var prior = stashedAnswers[input.name]
    var boxLabel = inSet && form.querySelector('label[for="' + input.id + '"]')
    var shown = boxLabel ? (boxLabel.textContent || '').trim() : input.value || 'on'
    stashedAnswers[input.name] = prior
      ? { value: [].concat(prior.value, [input.value]), label: prior.label + ', ' + shown }
      : { value: inSet ? [input.value] : input.value || 'on', label: shown }
  }
  // One hidden input per kept value, so the summary submit still sends every answer.
  function appendStashInputs(name) {
    var answer = stashedAnswers[name]
    ;[].concat(answer.value).forEach(function (value) {
      var h = document.createElement('input')
      h.type = 'hidden'
      h.name = name
      h.value = value
      h.setAttribute('data-summary-stash', name)
      if (Array.isArray(answer.value)) h.setAttribute('data-summary-set', '')
      form.insertBefore(h, form.firstChild)
    })
  }
  function writeSummaryLabels(summary) {
    summary.querySelectorAll('[data-summary-label]').forEach(function (dt) {
      dt.textContent = recallInText(dt.getAttribute('data-summary-label') || '')
    })
  }
  // A required set of choices asks for one box ticked, not every box.
  function requiredSetError(active) {
    var set = active.querySelector('[data-checklist-required]')
    if (!set || set.querySelector('input[type="checkbox"]:checked')) return null
    var first = set.querySelector('input[type="checkbox"]')
    if (first) showFieldError(first, requiredMessage())
    return first
  }
  // The questions the summary sets aside, each with where it stood (its parent and
  // its next sibling), so that a refused answer can bring them back.
  var setAside = []
  function setQuestionsAside(qs) {
    setAside = Array.prototype.map.call(qs, function (q) {
      var spot = { node: q, parent: q.parentNode, next: q.nextSibling }
      if (q.parentNode) q.parentNode.removeChild(q)
      return spot
    })
  }
  // A refused answer reopens its question: the questions come back where they stood,
  // the answers the summary carried go, and that question is shown again.
  function reopenQuestionHolding(name) {
    // The question holding the refused answer is found first: when none does (a hidden
    // field, say), the summary stays as it is and only the form's notice speaks.
    var at = -1
    setAside.some(function (spot, i) {
      var holds = Array.prototype.some.call(spot.node.querySelectorAll('[name]'), function (control) {
        return control.name === name
      })
      if (holds) at = i
      return holds
    })
    if (!isOneQuestion || at < 0) return null
    setAside.slice().reverse().forEach(function (spot) {
      if (spot.parent) spot.parent.insertBefore(spot.node, spot.next)
    })
    setAside = []
    form.querySelectorAll('[data-summary-stash]').forEach(removeIfPresent)
    showQuestion(at)
    return Promise.resolve(getQuestions()[at])
  }
  // OK moves on as Enter does.
  function bindQuestionOk() {
    form.addEventListener('click', function (event) {
      var ok = event.target && event.target.closest && event.target.closest('[data-question-ok]')
      var active = getActiveQuestion()
      if (!ok || !active || !active.contains(ok)) return
      event.preventDefault()
      advance()
    })
  }
`
