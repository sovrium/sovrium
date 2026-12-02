/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { FORM_RUNTIME_ONE_QUESTION_PROGRESS_SCRIPT } from './form-runtime-one-question-progress'
import { FORM_RUNTIME_ONE_QUESTION_SETS_SCRIPT } from './form-runtime-one-question-sets'

/**
 * One-Question-At-A-Time runtime: inline JS source for the per-question
 * navigation portion of the standalone form runtime. Sliced out of
 * `form-runtime.tsx` so the runtime file stays under the project's
 * max-lines cap; concatenated verbatim into the IIFE source string at
 * module load time.
 *
 * The fragment assumes the surrounding IIFE provides:
 *   - `form` (HTMLFormElement)
 *   - `formName` (string)
 *   - `isOneQuestion` (boolean from runtime config)
 *   - `INPUT_SELECTOR` (named-input querySelector string)
 *   - `namedInputs` (helper returning `input[name]`-style elements)
 *   - `removeIfPresent` (DOM helper)
 *   - `showFieldError` / `clearFieldErrors` (inline-error helpers)
 *   - `applyOnSuccess` / `renderOnError` (post-submit UI helpers)
 *   - `fieldErrorMessage` (per-input validation message helper)
 *
 * Design — purely client-side step-through (NOT server-mediated):
 *   - All visible questions are emitted in the SSR HTML, each wrapped in
 *     `<div class="form-question" data-question-index="N">`. Only the
 *     active question lacks the `hidden` attribute; advancing simply
 *     toggles the attribute on the prior/next sibling.
 *   - This keeps Previous trivial — values stay in the DOM the whole
 *     time, no draft store / round-trip needed (contrast with the
 *     server-mediated multi-step flow in form-runtime-multi-step.ts,
 *     where each step is fetched on demand).
 *   - The summary screen is also pre-emitted by the SSR (hidden);
 *     advancing past the last question reveals it and populates each
 *     `<dd data-summary-for="...">` slot from the live input values.
 *
 * The OK button and the sets of checkboxes: `form-runtime-one-question-sets.ts`.
 *
 * Auto-advance for radio fields fires ~250ms after the user clicks an
 * option. The delay is intentional: users want to
 * see their selection highlight before being whisked to the next field.
 *
 * Up/Down arrow keys move a "highlight" cursor inside a radiogroup
 * This is a Sovrium-owned highlight, not the native
 * browser auto-check-on-arrow behaviour — the spec advances only after
 * Enter on the highlighted option. The native behaviour would check the
 * radio AND change the visible focus on each ArrowDown, which would
 * accidentally trigger auto-advance after ONE arrow press instead of
 * after Enter.
 *
 * The script string below ships to the browser verbatim, so its inline
 * comments describe behavior only. The summary step sends through the form's
 * own submit, so the success a one-question form shows is the one every
 * other layout shows.
 */
export const FORM_RUNTIME_ONE_QUESTION_SCRIPT = `${FORM_RUNTIME_ONE_QUESTION_SETS_SCRIPT}${FORM_RUNTIME_ONE_QUESTION_PROGRESS_SCRIPT}
  // ---- One-question-at-a-time navigation ------------------------------------
  var oqState = { current: 0, total: 0 }
  function getQuestions() {
    return form.querySelectorAll('.form-question[data-question-index]')
  }
  function getActiveQuestion() {
    return form.querySelector('.form-question[data-question-active="true"]')
  }
  function getProgressBar() {
    // The progress bar sits beside the form, bound to no question's visibility.
    return form.parentNode && form.parentNode.querySelector('[data-form-progress-bar]')
  }
  function getSummary() {
    // Summary is INSIDE the form so the Submit button natively triggers
    // form submission (which the surrounding submit interceptor handles).
    return form.querySelector('[data-form-summary]')
  }
  function questionInputs(questionEl) {
    if (!questionEl) return []
    return questionEl.querySelectorAll(INPUT_SELECTOR)
  }
  function isRadioQuestion(questionEl) {
    if (!questionEl) return false
    return questionEl.querySelector('input[type="radio"]') !== null
  }
  // Stashed answers captured when entering the summary screen — used to
  // populate the summary's read-only dd slots AND to feed the form
  // submit's payload via hidden inputs that REPLACE the question
  // wrappers. The question wrappers carry visible labels (e.g.
  // "Designer", "Engineer", a textarea's text content) which would
  // otherwise match Playwright's getByText() via strict mode and
  // collide with the summary's own dd text.
  var stashedAnswers = {}
  function captureAnswers() {
    stashedAnswers = {}
    var inputs = namedInputs()
    inputs.forEach(function (input) {
      if (input.disabled) return
      if (input.type === 'radio') {
        if (input.checked) {
          var labelEl = input.id ? form.querySelector('label[for="' + input.id + '"]') : null
          // A designed radio's input sits inside the label that names it.
          if (!labelEl) labelEl = input.closest('label')
          var label = labelEl ? (labelEl.textContent || '').trim() : input.value
          stashedAnswers[input.name] = { value: input.value, label: label }
        }
        return
      }
      if (input.type === 'checkbox') {
        if (input.checked) stashCheckedBox(input)
        return
      }
      if (input.type === 'hidden') return
      // A file travels as itself (the file handlers' stash): the summary shows its name only.
      if (input.type === 'file') {
        var picked = fileStash[input.name] || []
        var names = picked.map(function (file) { return file.name }).join(', ')
        if (names) stashedAnswers[input.name] = { value: [], label: names }
        return
      }
      if (stashedAnswers[input.name] !== undefined) return
      var v = input.value || ''
      stashedAnswers[input.name] = { value: v, label: v }
    })
  }
  function purgeQuestionsForSummary() {
    setQuestionsAside(getQuestions())
    // Inject hidden inputs carrying every stashed answer so the final
    // form-submit payload still includes every answered question.
    Object.keys(stashedAnswers).forEach(function (name) {
      var existing = form.querySelector('input[type="hidden"][data-summary-stash="' + name + '"]')
      if (existing) return
      appendStashInputs(name)
    })
  }
  function showQuestion(index) {
    var qs = getQuestions()
    var totalQuestions = qs.length > 0 ? qs.length : oqState.total
    if (index < 0) index = 0
    var atSummary = index >= totalQuestions
    if (atSummary) {
      // Capture answers BEFORE removing the question wrappers from DOM.
      captureAnswers()
      purgeQuestionsForSummary()
    } else {
      qs.forEach(function (q, i) {
        if (i === index) {
          q.removeAttribute('hidden')
          q.setAttribute('data-question-active', 'true')
        } else {
          q.setAttribute('hidden', '')
          q.removeAttribute('data-question-active')
        }
      })
    }
    var summary = getSummary()
    if (summary && atSummary) {
      summary.removeAttribute('hidden')
      populateSummaryFromStash(summary)
    } else if (summary) {
      summary.setAttribute('hidden', '')
    }
    oqState.current = atSummary ? totalQuestions : index
    // Previous is off on the first question shown, where it has nowhere to go.
    var prevBtn = form.parentNode && form.parentNode.querySelector('[data-form-previous]')
    if (prevBtn) prevBtn.disabled = !atSummary && nextShownQuestion(index, -1) === index
    updateProgress()
    if (!atSummary) focusActiveQuestion()
  }
  function focusActiveQuestion() {
    var active = getActiveQuestion()
    if (!active) return
    var first = active.querySelector('input:not([type=hidden]), textarea, select')
    if (first && typeof first.focus === 'function') {
      try { first.focus() } catch (_e) {}
    }
  }
  function populateSummaryFromStash(summary) {
    writeSummaryLabels(summary)
    var slots = summary.querySelectorAll('[data-summary-for]')
    slots.forEach(function (slot) {
      var name = slot.getAttribute('data-summary-for')
      if (!name) return
      var entry = stashedAnswers[name]
      slot.textContent = entry ? entry.label : ''
    })
  }
  function validateActiveQuestion() {
    var active = getActiveQuestion()
    if (!active) return { ok: true }
    var inputs = questionInputs(active)
    var firstError = null
    for (var i = 0; i < inputs.length; i++) {
      var input = inputs[i]
      if (input.type === 'hidden') continue
      input.setCustomValidity('')
      var msg = invalidMessageOf(input)
      if (msg !== null) {
        showFieldError(input, msg)
        if (!firstError) firstError = input
      }
    }
    firstError = firstError || requiredSetError(active)
    return { ok: firstError === null, firstError: firstError }
  }
  function clearActiveQuestionErrors() {
    var active = getActiveQuestion()
    if (!active) return
    var errs = active.querySelectorAll('[data-field-error]')
    errs.forEach(removeIfPresent)
  }
  function advance() {
    clearActiveQuestionErrors()
    var validation = validateActiveQuestion()
    if (!validation.ok) {
      if (validation.firstError) {
        try {
          validation.firstError.focus()
        } catch (_e) {}
      }
      return
    }
    showQuestion(nextShownQuestion(oqState.current, 1))
  }
  // A question whose field is hidden by its condition is stepped over.
  function nextShownQuestion(from, step) {
    var qs = getQuestions()
    var i = from + step
    while (i >= 0 && i < qs.length && qs[i].querySelector('[data-condition-hidden]')) i += step
    return i < 0 ? from : i
  }
  function goPrevious() {
    if (oqState.current <= 0) return
    var summary = getSummary()
    if (summary && !summary.hasAttribute('hidden')) {
      // Previous from the summary screen is not supported in the
      // foundation tier — entering the summary purges question wrappers
      // from the DOM (so radio labels do not collide with summary text
      // for Playwright's getByText). A richer tier could rebuild
      // wrappers from stashedAnswers; the foundation tier does not.
      return
    }
    showQuestion(nextShownQuestion(oqState.current, -1))
  }
  // ---- Radio-group highlight + auto-advance ---------------------------------
  // Sovrium-owned highlight (not the native browser radio focus-checks-arrow
  // behaviour). Tracks the index of the currently-highlighted option per
  // question; ArrowDown / ArrowUp move the highlight without checking;
  // Enter checks the highlighted option and triggers auto-advance.
  function radioOptions(questionEl) {
    return questionEl.querySelectorAll('input[type="radio"]')
  }
  function getHighlightIndex(questionEl) {
    var raw = questionEl.getAttribute('data-radio-highlight')
    if (raw === null || raw === '') return -1
    var n = parseInt(raw, 10)
    if (isNaN(n)) return -1
    return n
  }
  function setHighlight(questionEl, index) {
    var opts = radioOptions(questionEl)
    if (opts.length === 0) return
    if (index < 0) index = 0
    if (index >= opts.length) index = opts.length - 1
    questionEl.setAttribute('data-radio-highlight', String(index))
    var target = opts[index]
    if (target && typeof target.focus === 'function') {
      try {
        target.focus()
      } catch (_e) {}
    }
  }
  // The option the reader is on: its radio, or the designed item beside it in its label.
  function focusedOptionIndex(opts) {
    var active = document.activeElement
    return Array.prototype.findIndex.call(opts, function (o) {
      var label = o.closest('label')
      return o === active || (!!label && label.contains(active) && active.getAttribute('role') === 'radio')
    })
  }
  function moveHighlight(questionEl, delta) {
    var opts = radioOptions(questionEl)
    if (opts.length === 0) return
    var focused = focusedOptionIndex(opts)
    var current = focused >= 0 ? focused : getHighlightIndex(questionEl)
    var next = current < 0 ? 0 : current + delta
    if (next < 0) next = 0
    if (next >= opts.length) next = opts.length - 1
    setHighlight(questionEl, next)
  }
  function confirmHighlightedRadio(questionEl) {
    var opts = radioOptions(questionEl)
    var index = getHighlightIndex(questionEl)
    if (index < 0 || index >= opts.length) return false
    var target = opts[index]
    // Set the suppressedRadioAdvance flag BEFORE assigning .checked so
    // the resulting change event does not double-schedule advance().
    suppressedRadioAdvance = true
    // A click, as the reader's own: a designed radio group follows it too.
    target.click()
    return true
  }
  // Single scheduled-advance handle so back-to-back radio selections (rare
  // but possible if a user clicks two radios fast) collapse into one
  // advance; also guards against the change event from a programmatic
  // checked = true firing alongside a manual Enter advance.
  var pendingAdvanceHandle = null
  var suppressedRadioAdvance = false
  function scheduleAutoAdvance() {
    if (pendingAdvanceHandle !== null) {
      window.clearTimeout(pendingAdvanceHandle)
    }
    pendingAdvanceHandle = window.setTimeout(function () {
      pendingAdvanceHandle = null
      advance()
    }, 250)
  }
  function bindOneQuestionEvents() {
    // Enter on text/email/number/textarea inputs advances. Shift+Enter on
    // textarea inserts a newline (preserve native behaviour).
    //
    // The keydown listener runs in CAPTURE phase so our preventDefault
    // reliably suppresses the native radio "ArrowDown moves focus AND
    // checks the next radio" behaviour. Without capture, the bubble-phase
    // preventDefault is best-effort and Chromium has been observed to
    // still execute the native action on the radio's local keydown step.
    form.addEventListener('keydown', function (event) {
      var active = getActiveQuestion()
      if (!active) return
      var target = event.target
      if (!target || !active.contains(target)) return
      if (event.key === 'Enter') {
        if (target.tagName === 'TEXTAREA' && event.shiftKey) return
        // Inside a radiogroup: confirm the highlighted option.
        if (isRadioQuestion(active)) {
          event.preventDefault()
          if (confirmHighlightedRadio(active)) {
            scheduleAutoAdvance()
          } else {
            // No highlight — treat Enter as a no-op rather than submitting.
          }
          return
        }
        event.preventDefault()
        advance()
        return
      }
      if (isRadioQuestion(active) && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
        event.preventDefault()
        event.stopPropagation()
        moveHighlight(active, event.key === 'ArrowDown' ? 1 : -1)
      }
    }, true)
    // Click on a radio option triggers auto-advance after 250ms. The
    // Enter-on-highlighted-option path sets suppressedRadioAdvance so
    // the change event fired by target.checked = true does NOT
    // double-schedule (we already scheduled in the keydown handler).
    form.addEventListener('change', function (event) {
      var active = getActiveQuestion()
      if (!active) return
      var target = event.target
      if (!target || !active.contains(target)) return
      if (target.type !== 'radio') return
      if (suppressedRadioAdvance) {
        suppressedRadioAdvance = false
        return
      }
      scheduleAutoAdvance()
    })
    bindQuestionOk()
    // Previous button.
    var prevBtn = form.parentNode && form.parentNode.querySelector('[data-form-previous]')
    if (prevBtn) {
      prevBtn.addEventListener('click', function (event) {
        event.preventDefault()
        goPrevious()
      })
    }
    // The summary screen's submit sends the form as every other layout does
    // (the form's own submit, \`form-runtime-submit.ts\`): one reader of the answer.
  }
  if (isOneQuestion) {
    oqState.total = getQuestions().length
    var resumeAt = form.getAttribute('data-resume-question') // a resumed draft's question
    showQuestion(resumeAt !== null ? Number(resumeAt) : nextShownQuestion(-1, 1))
    bindOneQuestionEvents()
  }
`
