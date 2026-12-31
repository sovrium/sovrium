/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { PERCENT_PASSED_SCRIPT } from './form-step-progress'

/**
 * Multi-step navigation: inline JS source for the per-step nav portion of
 * the standalone form runtime. Sliced out of `form-runtime.tsx` so the
 * runtime file stays under the project's max-lines cap; concatenated
 * verbatim into the IIFE source string at module load time.
 *
 * The fragment assumes the surrounding IIFE provides:
 *   - `form` (HTMLFormElement)
 *   - `formName` (string)
 *   - `stepIds` (array of step ids in declaration order)
 *   - `isMultiStep` (boolean)
 *   - `namedInputs` (helper returning `input[name]`-style elements)
 *   - `renderOnError` (inline error rendering helper)
 *   - `applyConditions` / `accumulatedValues` (live conditions fragment)
 *   - `S` (page-language strings) and `holdWhile` (pending fragment)
 *
 * Defines a no-arg `bindStepNav` function the surrounding code calls
 * once on mount and again after a step replacement, a
 * `showStep(index, preserveFields)` the `applyReset` call site uses to
 * rewind the flow to its first step, and `withDraft(headers)`, which the
 * submit fragment uses to send the step draft's token with the submission.
 *
 * The draft's token is the one the server hands back in the
 * `X-Sovrium-Form-Draft` response header of every step answer, sent back in
 * the same request header: inside a frame on another site the browser keeps
 * no draft cookie, so the token is the carrier the form controls. It lives in
 * this closure only: never in an address, the DOM or a message to the page
 * embedding the form.
 */
export const FORM_RUNTIME_MULTI_STEP_SCRIPT = `
  // ---- Multi-step navigation -------------------------------------------------
  //
  // Server-mediated multi-step flow:
  //   - Initial GET renders only the active step's fields plus a progress
  //     indicator.
  //   - Next click posts to /api/forms/NAME/steps/STEPID/advance; server
  //     validates the current step and returns { nextStepId } JSON. The
  //     runtime then GETs the next step's HTML fragment and replaces the
  //     active form-step container with the response.
  //   - Previous click posts the step's answers, unchecked, to
  //     /api/forms/NAME/steps/STEPID/keep, then GETs
  //     /api/forms/NAME/steps/PREVIOUSSTEPID; server returns the previous
  //     step's HTML with prefilled values.
  // A step is fetched in the language its page was served in, with the page's
  // query string, so a prefill read from the link fills every step.
  var draftToken = ''
  var DRAFT_HEADER = 'X-Sovrium-Form-Draft'
  // A timed form's signed start rides with every request too, read where the timer keeps it.
  function withDraft(headers) {
    if (isMultiStep && draftToken) headers[DRAFT_HEADER] = draftToken
    var clock = form.parentNode && form.parentNode.querySelector('[data-form-started]')
    if (clock) headers['X-Sovrium-Form-Started'] = clock.getAttribute('data-form-started')
    return headers
  }
  function noteDraft(response) {
    var token = response && response.headers && response.headers.get(DRAFT_HEADER)
    if (token) draftToken = token
    return response
  }
  function stepUrl(id, action) {
    // The query the page opened with, kept on the document when a tracker took it off the address:
    // an advance reads the same starting values (?from=) and words its refusal in the same lang.
    var params = new URLSearchParams(document.documentElement.getAttribute('data-sovrium-query') || window.location.search)
    var lang = document.documentElement.getAttribute('lang')
    if (lang) params.set('lang', lang)
    var query = params.toString()
    return '/api/forms/' + formName + '/steps/' + id + (action ? '/' + action : '') + (query ? '?' + query : '')
  }
  function getActiveStepEl() {
    return form.querySelector('.form-step[data-step-active="true"]')
  }
  function getActiveStepId() {
    var el = getActiveStepEl()
    return el ? el.getAttribute('data-step') : null
  }
  function getProgressEl() {
    return form.parentNode && form.parentNode.querySelector('[data-form-progress]')
  }
  // The progress line carries its own words, in the page language. A served
  // step says where it stands on the path the answers take (a jump passes
  // steps over), else its place among the declared steps counts.
  // In percent, the share of the path passed before the step, rounded down; a
  // bar under the line takes that value and the line's words.
  function setProgressLabel(stepEl, currentIndex) {
    var at = Number(stepEl.getAttribute('data-step-position') || currentIndex + 1)
    var total = Number(stepEl.getAttribute('data-step-total') || stepIds.length)
    writeProgress(at, total)
  }
  ${PERCENT_PASSED_SCRIPT}
  function writeProgress(at, total) {
    var el = getProgressEl()
    if (!el) return
    var percent = percentPassed(at, total)
    var template = el.getAttribute('data-step-of') || 'Step {current} of {total}'
    el.textContent = template
      .split('{current}').join(String(at))
      .split('{total}').join(String(total))
      .split('{percent}').join(String(percent))
    var bar = form.parentNode && form.parentNode.querySelector('[data-form-step-bar]')
    if (!bar) return
    bar.setAttribute('aria-valuenow', String(percent))
    bar.setAttribute('aria-valuetext', el.textContent)
    var fill = bar.querySelector('[data-form-progress-fill]')
    if (fill) fill.style.width = percent + '%'
  }
  // On the last step the submit joins the step's actions row, after the way
  // back, in place of Next; on any other step it waits, hidden, at the end of the form.
  // It moves only when it stands elsewhere: a move between a press and its release loses the click.
  function placeSubmit(stepEl, isLast) {
    var submitBtn = formSendButton()
    if (!submitBtn) return
    var nav = stepEl && stepEl.querySelector('.form-step-nav')
    var next = nav && nav.querySelector('.step-next')
    if (next) next.hidden = isLast
    var home = isLast && nav ? nav : form
    if (submitBtn.parentNode !== home) home.appendChild(submitBtn)
    if (home === nav) submitBtn.removeAttribute('hidden')
    else if (!isLast) submitBtn.setAttribute('hidden', '')
    labelSubmit(submitBtn, isLast)
  }
  function replaceActiveStep(html, newStepId) {
    var oldEl = getActiveStepEl()
    if (!oldEl || !oldEl.parentNode) return
    var wrapper = document.createElement('div')
    wrapper.innerHTML = html
    var newEl = wrapper.firstElementChild
    if (!newEl) return
    // Take the submit out of the leaving step first, or it leaves with it.
    placeSubmit(null, false)
    // An answer carried while its step was not drawn gives way to the step's own control.
    form.querySelectorAll('input[data-carried]').forEach(function (carried) {
      if (newEl.querySelector('[name="' + carried.name + '"]')) removeIfPresent(carried)
    })
    oldEl.parentNode.replaceChild(newEl, oldEl)
    form.setAttribute('data-active-step', newStepId)
    var idx = stepIds.indexOf(newStepId)
    if (idx >= 0) setProgressLabel(newEl, idx)
    placeSubmit(newEl, stepEndsPath(newStepId))
    bindStepNav()
    // The questions on the step that arrived are wired now, not only at load:
    // its files, its groups, its location buttons, its recorders, its Other boxes.
    bindFileInputs()
    bindRepeatGroups()
    bindPlaceDevices()
    bindAudioRecorders()
    syncOtherBoxes()
    applyConditions()
    applyCalculations()
    // The step's Select and date pickers mount over the skeletons it arrived with.
    document.dispatchEvent(new Event('sovrium:mount-islands'))
  }
  // A control disabled by a false visibleWhen is skipped: the field is off
  // screen, so its answer is neither sent nor kept. A radio sends the option
  // checked, and nothing when none is; a name repeated (a set of choices, one
  // input per value) sends every value, not only the last.
  function collectStepValues() {
    var payload = {}
    namedInputs().forEach(function (input) {
      if (input.disabled) return
      if (input.type === 'checkbox') {
        payload[input.name] = input.checked
        return
      }
      if (input.type === 'radio') {
        if (input.checked) payload[input.name] = input.value
        return
      }
      // A password box drawn again empty keeps what she typed before.
      if (input.type === 'password') {
        payload[input.name] = input.value || heldPasswords[input.name] || ''
        return
      }
      payload[input.name] = Object.prototype.hasOwnProperty.call(payload, input.name)
        ? [].concat(payload[input.name], [input.value])
        : input.value
    })
    return payload
  }
  function keepStepValues(stepValues) {
    Object.keys(stepValues).forEach(function (k) {
      // A password stays in the page only, apart from the answers conditions and recalls read.
      var control = form.elements.namedItem(k)
      if (control && control.type === 'password') {
        if (stepValues[k]) heldPasswords[k] = stepValues[k]
        return
      }
      accumulatedValues[k] = stepValues[k]
    })
  }
  // A refused step draws each reason under its field, in the page language,
  // and puts the focus on the first; a refusal naming no field shown here is
  // the form's notice.
  function showStepRefusal(body) {
    var refused = (body && Array.isArray(body.fieldErrors) ? body.fieldErrors : [])
      .map(function (entry) {
        var input = answerControl(entry.name)
        if (!input) return null
        var required = entry.message === entry.name + ' is required'
        showFieldError(input, required ? requiredMessage() : entry.message)
        return input
      })
      .filter(Boolean)
    if (refused.length > 0) return focusOf(refused[0]).focus()
    renderOnError(body && body.message)
  }
  // Next stays pending — disabled, busy, the spinner and the built-in word —
  // until the step is checked AND the next one has arrived, so a second press
  // checks nothing twice.
  function handleNext(event) {
    var stepId = getActiveStepId()
    if (!stepId) return
    clearFieldErrors()
    // The step's own fields are checked here first, as a submit checks the form.
    var validation = validateForm()
    if (!validation.ok) {
      if (validation.firstError) focusOf(validation.firstError).focus()
      return
    }
    var stepValues = collectStepValues()
    keepStepValues(stepValues)
    holdWhile(event && event.currentTarget, S['form.sending'] || 'Sending…', function () {
      return fetch(stepUrl(stepId, 'advance'), {
        method: 'POST',
        headers: withDraft({ 'Content-Type': 'application/json', Accept: 'application/json' }),
        body: JSON.stringify(stepValues),
      })
        .then(function (response) {
          noteDraft(response)
          return response.json().then(function (body) {
            return { ok: response.ok, status: response.status, body: body || {} }
          })
        })
        .then(function (result) {
          if (!result.ok) {
            showStepRefusal(result.body)
            return
          }
          noteVisited(stepId)
          var nextStepId = result.body && result.body.nextStepId
          // No visible step follows: the answers are complete, so Next files
          // the form as its final submit does.
          if (!nextStepId) return fileFromNext()
          return fetch(stepUrl(nextStepId), {
            method: 'GET',
            headers: withDraft({ Accept: 'text/html' }),
          })
            .then(function (r) {
              return noteDraft(r).text()
            })
            .then(function (html) {
              replaceActiveStep(html, nextStepId)
            })
        })
    })
  }
  var filingFromNext = false
  function fileFromNext() {
    filingFromNext = true
    try {
      form.requestSubmit()
    } finally {
      filingFromNext = false
    }
  }
  // Enter in a field of a step that is not the last: advance as Next does
  // (and, while Next is pending, send nothing), never submit the form.
  function advanceFromEnter() {
    if (filingFromNext) return false
    var idx = stepIds.indexOf(getActiveStepId())
    if (idx < 0 || stepEndsPath(stepIds[idx])) return false
    var next = form.querySelector('.step-next')
    if (next) handleNext({ currentTarget: next })
    return true
  }
  function handlePrevious() {
    var stepId = getActiveStepId()
    if (!stepId) return
    var idx = stepIds.indexOf(stepId)
    if (idx <= 0) return
    var previousId = stepIds[idx - 1]
    // The answers of the step left are kept, unchecked, so the way back loses none.
    var stepValues = collectStepValues()
    keepStepValues(stepValues)
    clearFieldErrors()
    fetch('/api/forms/' + formName + '/steps/' + stepId + '/keep', {
      method: 'POST',
      headers: withDraft({ 'Content-Type': 'application/json', Accept: 'application/json' }),
      body: JSON.stringify(stepValues),
    })
      .then(noteDraft)
      .catch(function () {
        return null
      })
      .then(function () {
        return fetch(stepUrl(previousId), {
          method: 'GET',
          headers: withDraft({ Accept: 'text/html' }),
        })
      })
      .then(function (r) {
        return noteDraft(r).text()
      })
      .then(function (html) {
        replaceActiveStep(html, previousId)
      })
  }
  function bindStepNav() {
    var nextBtns = form.querySelectorAll('.step-next')
    nextBtns.forEach(function (btn) {
      btn.addEventListener('click', handleNext)
    })
    var prevBtns = form.querySelectorAll('.step-previous')
    prevBtns.forEach(function (btn) {
      btn.addEventListener('click', handlePrevious)
    })
  }
  // Rewind the flow to \`stepIds[index]\` — the client half of
  // \`onSuccess: { type: 'reset' }\` on a multi-step form.
  //
  // Two things have to happen, and neither is sufficient alone. The DOM only
  // ever holds the ACTIVE step, so returning to step 1 means fetching its
  // fragment and swapping it in; and every later step prefills from the
  // server-side draft, so unless the draft is replaced too the submitter
  // restarts at step 1 only to be handed back the answers they just
  // submitted. \`preserveFields\` is what makes it a replacement rather than a
  // clear: those values are read off the DOM as it stands NOW — before the
  // swap discards it — and posted as the draft's entire new contents.
  function showStep(index, preserveFields) {
    var targetId = stepIds[index]
    if (!targetId) return
    var preserve = preserveFields || []
    var seed = {}
    namedInputs().forEach(function (input) {
      if (preserve.indexOf(input.name) < 0) return
      seed[input.name] = input.type === 'checkbox' ? input.checked : input.value
    })
    accumulatedValues = {}
    Object.keys(seed).forEach(function (k) {
      accumulatedValues[k] = seed[k]
    })
    fetch('/api/forms/' + formName + '/draft/reset', {
      method: 'POST',
      headers: withDraft({ 'Content-Type': 'application/json', Accept: 'application/json' }),
      body: JSON.stringify(seed),
    })
      .then(function (r) {
        noteDraft(r)
        return fetch(stepUrl(targetId), {
          method: 'GET',
          headers: withDraft({ Accept: 'text/html' }),
        })
      })
      .then(function (r) {
        return noteDraft(r).text()
      })
      .then(function (html) {
        replaceActiveStep(html, targetId)
      })
  }
  if (isMultiStep) {
    placeSubmit(getActiveStepEl(), stepEndsPath(getActiveStepId()))
    bindStepNav()
    // Opened on a later step with an email's first answer carried: its first question takes the focus.
    var opener = form.querySelector('input[data-carried]') && getActiveStepEl()
    var firstControl = opener && opener.querySelector('input:not([type="hidden"]), textarea, select')
    if (firstControl) firstControl.focus()
  }
`
