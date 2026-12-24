/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Submit interception: inline JS source for the standalone form runtime's
 * submit path, sliced out of `form-runtime.tsx` so that file stays under its
 * size ceiling; concatenated verbatim at the end of the IIFE.
 *
 * The native submit is replaced by a JSON (or multipart) POST whose answer
 * drives the configured feedback. While the POST is in flight the button that
 * sent it is pending (`holdWhile`, the pending fragment): disabled, busy, the
 * spinner and the in-flight word — `display.pendingLabel` or the built-in
 * `form.sending` — and a second press or Enter is ignored. A refusal shows the
 * field errors, puts the focus on the first refused field (else on the submit,
 * given back by then), and only then shows `onError` — a refusal the engine
 * names by its `error` slug (`forms.*`) in the page language, any other by the
 * server's own message; a busy answer says, in the page language, how many
 * seconds its `Retry-After` asks to wait. A refusal before sending
 * (a required field left empty) shows the field errors and focuses the first,
 * and announces no generic failure: only an `onError` message the form declares.
 *
 * Assumes the surrounding IIFE provides `form`, `config`, `S`, `FAILED`,
 * `onError`, `clearFieldErrors`, `validateForm`, `showFieldError`, `focusOf`,
 * `renderOnError`, `announceRecordWritten`, `applyOnSuccess`, `snapshotValues`,
 * `renderEditLink`, `hasFileInputs`, `buildMultipartBody`, `interpolate`,
 * `isMultiStep`, `advanceFromEnter`, `submitButtonOf`, `holdWhile` and
 * `leavesPage`.
 *
 * A form with endings (`forms[].endings`) draws the success the server names
 * by its position in the answer (`ending`), else its own; the page never
 * chooses one. A copy of the answers asked for is said in the success's status.
 *
 * A success that redirects to another document keeps the submit pending until
 * the page leaves (the redirect may wait a few seconds); a success that stays
 * gives it back with the focus on it.
 *
 * The form tells its page when it sends (`sovrium:form-sending`, the values in
 * `detail`) and when the send is refused or fails (`sovrium:form-refused`), so
 * a composer can draw the turn at once and withdraw it; a success is the
 * `sovrium:crud-success` the record-written fragment already dispatches.
 *
 * The idempotency key (`_idempotency`, `form-idempotency-key.tsx`) rides with
 * every submission, in the body and as the `Idempotency-Key` header. A form
 * drawn on a page carries none, so it is minted here as the page loads; a
 * success mints the next one, so a further submission is a new one.
 *
 * On a multi-step form the step draft's token (`withDraft`, the multi-step
 * fragment) rides as a header with the submission, so the earlier steps reach
 * it where the browser keeps no draft cookie.
 */
export const FORM_RUNTIME_SUBMIT_SCRIPT = `
  var idempotencyInput = form.querySelector('input[name="_idempotency"]')
  function mintIdempotencyKey() {
    if (!idempotencyInput) return
    var bytes = crypto.getRandomValues(new Uint8Array(16))
    var key = Array.prototype.map.call(bytes, function (b) { return ('0' + b.toString(16)).slice(-2) }).join('')
    idempotencyInput.value = key
    idempotencyInput.setAttribute('value', key)
  }
  if (idempotencyInput && !idempotencyInput.value) mintIdempotencyKey()
  // The step draft's token rides with the submission too, through withDraft.
  function idempotencyHeaders(headers) {
    if (idempotencyInput && idempotencyInput.value) headers['Idempotency-Key'] = idempotencyInput.value
    if (form.getAttribute('data-time-up') === 'true') headers['X-Sovrium-Form-Time-Up'] = '1'
    return withDraft(headers)
  }
  // A refusal the server words by its machine slug, shown in the page language;
  // the wire keeps its English message for every other client.
  var REFUSAL_KEYS = {
    'submission limit reached': 'forms.limitReached',
    'form closed': 'forms.closed',
    'form not yet open': 'form.notYetOpen',
    'rate limit exceeded': 'forms.rateLimited',
    'invalid request': 'forms.rejected',
    'time is up': 'forms.timeUp',
    busy: 'forms.busy',
  }
  // A write the table refused naming no field has no engine words worth more
  // than the author's: the form's declared onError message is shown instead.
  // A busy answer says how long to wait, in whole seconds read from Retry-After,
  // between 1 and 60: a longer wait, or one given as a date, reads 60.
  function refusalMessage(body, retryAfter) {
    var key = body && REFUSAL_KEYS[body.error]
    if (key === 'forms.busy') {
      var seconds = /^\\d+$/.test(retryAfter || '') ? Math.min(60, Math.max(1, +retryAfter)) : 60
      return (S[key] || 'This app is busy right now. Try again in {seconds} s.').replace('{seconds}', seconds)
    }
    if (key && S[key]) return S[key]
    var unnamed = body && body.error === 'submission_invalid' && !(body.fieldErrors && body.fieldErrors.length)
    return (unnamed && config.onError && config.onError.message) || (body && body.message)
  }
  // A refusal: the field errors, the focus (the first refused field, else the
  // submit, given back by now), then the notice. A question that draws the
  // refusal itself claims it (detail.claim with its name): its own words and
  // focus are the answer, with no field error or notice besides.
  function tellPage(name, detail) {
    form.dispatchEvent(new CustomEvent(name, { bubbles: true, detail: detail }))
  }
  function handleSubmissionResult(result, submitBtn) {
    if (!result.ok) {
      var claimed = []
      tellPage('sovrium:form-refused', {
        status: result.status,
        body: result.body,
        claim: function (name) { claimed.push(name) },
      })
      var drawn = claimed.length > 0
      // Sent from a review: the step holding the refused field reopens, the reason on it.
      if (reopenRefused(result.body)) return
      var refused = (result.body && Array.isArray(result.body.fieldErrors) ? result.body.fieldErrors : [])
        .filter(function (entry) {
          return claimed.indexOf(entry.name) < 0
        })
        .map(function (entry) {
          var input = answerControl(entry.name)
          if (input) showFieldError(input, entry.message)
          return input
        })
        .filter(Boolean)
      if (drawn && !refused[0]) return
      var target = refused[0] ? focusOf(refused[0]) : submitBtn
      if (target) target.focus()
      if (!drawn) renderOnError(refusalMessage(result.body, result.retryAfter))
      return
    }
    // A booking ends on its own page, which says when and holds its private link.
    var manageUrl = result.body.manageUrl
    if (typeof manageUrl === 'string' && /^\\/forms\\/[a-z][a-z0-9-]*\\/booking\\/[A-Za-z0-9_-]{43}$/.test(manageUrl)) {
      return window.location.assign(manageUrl + '?booked=1')
    }
    var response = responseOf(result.body)
    chooseSuccess(result)
    closeReview()
    if (form.getAttribute('data-time-up') === 'true') noteTimeUpSent()
    mintIdempotencyKey()
    announceRecordWritten(result.body, response)
    applyOnSuccess(response)
    noteAnswerCopy(result.body.answerCopy)
    renderEditLink(result.body.editUrl)
    renderResultsLink(result.body.resultsUrl)
    renderQuizResult(result.body)
    // A success that stays: the focus is back on the submit, never on the page;
    // a success page took it to its own title.
    if (submitBtn && !successLeaves(result) && onSuccess.type !== 'successPage') submitBtn.focus()
  }
  function responseOf(body) {
    return {
      submissionId: body.submissionId || '',
      linkedRecordId: body.linkedRecordId || '',
      // Bound-table columns for $record.<column> (absent on table-less forms).
      record: body.record || {},
      form: answersSent(),
    }
  }
  // $form: the answers the form sent, every step's: those a multi-step form kept as it moved
  // on, then those still on the page. An answer never given stays empty.
  function answersSent() {
    return Object.assign({}, accumulatedValues, snapshotValues())
  }
  // The ending the server chose from the answers it kept (its position), else the form's own.
  var formSuccess = onSuccess
  // A quiz's message printing its grade comes printed by the server, which alone grades.
  var printedMessage
  function chooseSuccess(result) {
    var body = result && result.ok && result.body ? result.body : {}
    var at = body.ending
    onSuccess = (typeof at === 'number' && config.endings && config.endings[at - 1]) || formSuccess
    printedMessage = typeof body.message === 'string' ? body.message : undefined
  }
  // Whether the copy she asked for was mailed, said in the success's own status.
  function noteAnswerCopy(state) {
    var scope = form.parentNode || document
    // One note per answer: a form that stays (a reset) says it again for the next one only.
    removeIfPresent(scope.querySelector('[data-answer-copy-note]'))
    if (state !== 'sent' && state !== 'unsent') return
    var note = document.createElement('p')
    note.setAttribute('data-answer-copy-note', '')
    note.textContent = state === 'sent'
      ? S['form.answerCopyNoteSent'] || 'A copy of your answers is on its way to your email address.'
      : S['form.answerCopyNoteUnsent'] || 'A copy of your answers could not be sent this time.'
    var status = scope.querySelector('[data-form-success="' + formName + '"], [data-form-success-message="' + formName + '"]')
    if (status) return status.appendChild(note)
    note.setAttribute('role', 'status')
    if (form.parentNode) form.parentNode.insertBefore(note, form)
  }
  // A success redirecting to another document keeps the submit busy until it goes.
  function successLeaves(result) {
    chooseSuccess(result)
    if (!result.ok || onSuccess.type !== 'redirect') return false
    var filled = interpolate(onSuccess.url || '/', responseOf(result.body || {}), true)
    return leavesPage(successAddress(onSuccess.url || '/', filled))
  }

  // A timed form whose time ran out sends what it holds: a value the form would
  // refuse goes empty rather than holding the rest back, and nothing is checked here.
  function noteTimeUpSent() {
    var block = form.parentNode && form.parentNode.querySelector('[data-form-time-limit]')
    var line = block && block.querySelector('[data-form-timer-status]')
    if (line) line.textContent = block.getAttribute('data-up-sent')
  }
  function emptyRefusedValues() {
    namedInputs().forEach(function (input) {
      if (input.validity && !input.validity.valid && !input.validity.valueMissing) input.value = ''
    })
  }
  form.addEventListener('submit', function (event) {
    event.preventDefault()
    var timeUp = form.getAttribute('data-time-up') === 'true'
    // Enter on a step that is not the last moves on, as Next does.
    if (isMultiStep && !timeUp && !reviewing && advanceFromEnter()) return
    var submitBtn = submitButtonOf(form, event)
    if (submitBtn && submitBtn.getAttribute('data-pending') === 'true') return
    // A form ending on a review: its last step's submit draws the review, which sends.
    if (R && !timeUp && !reviewing && onLastStep()) return reviewFromStep(submitBtn)
    clearFieldErrors()
    if (timeUp) emptyRefusedValues()
    var validation = timeUp ? { ok: true } : validateForm()
    if (!validation.ok) {
      // A refusal before sending is the field errors and the focus on the first
      // one; nothing was sent, so no generic failure is announced over them.
      // An onError message the form declares still shows.
      if (validation.firstError) focusOf(validation.firstError).focus()
      if (config.onError && config.onError.message) renderOnError(config.onError.message)
      return
    }
    tellPage('sovrium:form-sending', snapshotValues())
    var fetchInit
    if (hasFileInputs()) {
      fetchInit = {
        method: 'POST',
        headers: idempotencyHeaders({ Accept: 'application/json' }),
        body: buildMultipartBody(),
      }
    } else {
      fetchInit = {
        method: 'POST',
        headers: idempotencyHeaders({ 'Content-Type': 'application/json', Accept: 'application/json' }),
        body: JSON.stringify(withHeldPasswords(withQuizLeft(snapshotValues()))),
      }
    }
    var held = holdWhile(submitBtn, config.pendingLabel || S['form.sending'] || 'Sending…', function () {
      return fetch(form.action, fetchInit).then(function (response) {
        return response
          .json()
          .catch(function () {
            return {}
          })
          .then(function (body) {
            return {
              ok: response.ok,
              status: response.status,
              body: body || {},
              retryAfter: response.headers.get('Retry-After'),
            }
          })
      })
    }, successLeaves)
    if (!held) return tellPage('sovrium:form-refused', { status: 0 })
    held
      .then(function (result) {
        handleSubmissionResult(result, submitBtn)
      })
      .catch(function (_err) {
        tellPage('sovrium:form-refused', { status: 0 })
        if (submitBtn) submitBtn.focus()
        renderOnError(null)
      })
  })
`
