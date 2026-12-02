/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The review page of a multi-step form (`review.enabled`): inline JS source
 * concatenated into the form runtime, inert unless the config carries `review`.
 *
 * On the last step the submit reads "Review answers": pressing it checks the
 * step as Next does (here, then on the server, which keeps it in the step
 * draft) and draws the review in the form's place, its heading focused: every
 * question of the steps the answers went through (not one a condition hides
 * or turns off, which is not sent), by its label, each answer as
 * the respondent read it (a choice by its label, several joined by commas, a
 * file by its name, a grid row by row, a repeating group one line per row
 * « Label: value; Label: value », an empty one as "Not answered"), always
 * written as text, never as markup. Each has a Change button named after its
 * question, which reopens its step with every answer kept and offers "Back to
 * review" beside Next. The form is sent from the review, its button carrying
 * the form's submit label; a refusal naming a field reopens the step that holds
 * it, the reason on the field and the focus on it. The same reader reopens a
 * one-question form's question (`reopenQuestionHolding`) when it is sent from
 * its summary.
 *
 * Assumes the surrounding IIFE provides `config`, `form`, `formName`,
 * `isMultiStep`, `stepIds`, `accumulatedValues`, `keepStepValues`,
 * `collectStepValues`, `getActiveStepEl`, `getActiveStepId`, `getProgressEl`, `writeProgress`,
 * `replaceActiveStep`, `stepUrl`, `withDraft`, `noteDraft`, `showStepRefusal`,
 * `validateForm`, `clearFieldErrors`, `showFieldError`, `answerControl`,
 * `focusOf`, `holdWhile`, `S`, `reopenQuestionHolding`, and the conditions' `conditions`,
 * `conditionValues` and `evaluateCondition`.
 */
export const FORM_RUNTIME_REVIEW_SCRIPT = `
  // ---- Review page -----------------------------------------------------------
  var R = isMultiStep && config.review ? config.review : null
  var visited = {}
  var reviewing = false
  var reviewEl = null
  var reviewStatusEl = null
  if (R) labelSubmit(formSendButton(), onLastStep())
  function noteVisited(id) {
    if (id) visited[id] = true
  }
  function onLastStep() {
    return stepEndsPath(getActiveStepId())
  }
  // The last step's submit reads "Review answers" until the review is drawn.
  function labelSubmit(btn, isLast) {
    if (!R || !btn) return
    if (!btn.hasAttribute('data-submit-label')) btn.setAttribute('data-submit-label', btn.textContent)
    btn.textContent = isLast && !reviewing ? R.review : btn.getAttribute('data-submit-label')
  }
  function reviewNode(tag, className, text) {
    var node = document.createElement(tag)
    if (className) node.className = className
    if (text !== undefined) node.textContent = text
    return node
  }
  function shownValue(q, value) {
    var text = String(value)
    if (q.choices && Object.prototype.hasOwnProperty.call(q.choices, text)) return q.choices[text]
    var at = text.lastIndexOf('fakepath')
    return at >= 0 ? text.slice(at + 9) : text
  }
  // A group's rows, one line each: « Label: value; Label: value », from the keys « name.row.column ».
  function groupText(q) {
    var rows = {}
    Object.keys(accumulatedValues).forEach(function (key) {
      var m = key.indexOf(q.name + '.') === 0 && /^(\\d+)\\.(\\w+)$/.exec(key.slice(q.name.length + 1))
      if (m) (rows[m[1]] = rows[m[1]] || {})[m[2]] = accumulatedValues[key]
    })
    var lines = Object.keys(rows).sort(function (a, b) { return a - b }).map(function (at) {
      return q.group.filter(function (c) { var v = rows[at][c.name]; return v !== undefined && v !== '' })
        .map(function (c) { return c.label + ': ' + shownValue(c, rows[at][c.name]) }).join('; ')
    }).filter(function (line) { return line !== '' })
    return lines.length > 0 ? lines.join('\\n') : R.notAnswered
  }
  // A duration and a range read from their two boxes, in the words the page gives (« 1 h 30 min »).
  function partsText(q) {
    var a = q.duration ? ['hours', 'minutes'] : ['start', 'end']
    var x = accumulatedValues[q.name + '[' + a[0] + ']'] || ''
    var y = accumulatedValues[q.name + '[' + a[1] + ']'] || ''
    if (x === '' && y === '') return R.notAnswered
    if (q.duration) return q.duration.split('{hours}').join(Number(x) || 0).split('{minutes}').join(Number(y) || 0)
    return q.range.split('{start}').join(x).split('{end}').join(y)
  }
  // An address on one line (« 12 Rue de la Paix, 75002 Paris, France »), a location as its coordinates.
  function placeText(q) {
    var at = function (p) { return String(accumulatedValues[q.name + '[' + p + ']'] || '').trim() }
    var town = [at('postalCode'), at('city')].filter(Boolean).join(' ')
    var line = q.place === 'address'
      ? [at('street'), at('line2'), town, at('region'), at('country')]
      : [at('latitude'), at('longitude')]
    line = line.filter(Boolean)
    return line.length > 0 ? line.join(', ') : R.notAnswered
  }
  function answerText(q) {
    if (q.group) return groupText(q)
    if (q.duration || q.range) return partsText(q)
    if (q.place) return placeText(q)
    var value = accumulatedValues[q.name]
    // A signature reads as signed, under the name typed when it was typed; never a file name.
    if (q.signature) {
      var typed = accumulatedValues[q.name + '.typedName']
      if (typeof typed === 'string' && typed.trim() !== '') return R.signedAs.split('{name}').join(typed.trim())
      return value === undefined || value === null || value === '' ? R.notAnswered : R.signed
    }
    var list = Array.isArray(value) ? value : value === undefined || value === null ? [] : [value]
    var shown = list.filter(function (entry) { return entry !== '' && entry !== false })
      .map(function (entry) { return shownValue(q, entry) })
    // A grid answers row by row, each under its own name, read as « row: column ».
    if (value === undefined) {
      Object.keys(accumulatedValues).forEach(function (key) {
        if (key.indexOf(q.name + '[') === 0 && accumulatedValues[key] !== '') {
          var row = key.slice(q.name.length + 1, -1)
          shown.push(((q.rows && q.rows[row]) || row) + ': ' + shownValue(q, accumulatedValues[key]))
        }
      })
    }
    return shown.length > 0 ? shown.join(', ') : R.notAnswered
  }
  // A question a condition hides or turns off is not sent, so it is not listed.
  function onPath(q, values) {
    return !conditions.some(function (rule) {
      if (rule.section || rule.name !== q.name) return false
      if (rule.visibleWhen && !evaluateCondition(rule.visibleWhen, values)) return true
      return !!rule.enabledWhen && !evaluateCondition(rule.enabledWhen, values)
    })
  }
  function closeReview() {
    reviewing = false
    if (reviewEl) reviewEl.setAttribute('hidden', '')
  }
  function showReview() {
    reviewing = true
    var stepEl = getActiveStepEl()
    if (stepEl) stepEl.setAttribute('hidden', '')
    // A line counting in percent reads 100% on the review; a count has nothing to say there.
    var progress = getProgressEl()
    var inPercent = progress && (progress.getAttribute('data-step-of') || '').indexOf('{percent}') >= 0
    if (inPercent) writeProgress(stepIds.length + 1, stepIds.length)
    else if (progress) progress.setAttribute('hidden', '')
    if (!reviewEl) {
      reviewEl = reviewNode('section', R.classes.region)
      reviewEl.setAttribute('role', 'region')
      reviewEl.setAttribute('aria-labelledby', formName + '-review-title')
      form.appendChild(reviewEl)
    }
    // The box asking for a copy of the answers sits beside the send, on the review; kept across redraws.
    var copyBox = form.querySelector('[data-answer-copy]')
    reviewEl.textContent = ''
    var heading = reviewNode('h2', R.classes.heading, R.title)
    heading.id = formName + '-review-title'
    heading.setAttribute('tabindex', '-1')
    reviewEl.appendChild(heading)
    if (R.description) reviewEl.appendChild(reviewNode('p', R.classes.answer, R.description))
    // Why a step could not be reopened, said where the review stays.
    reviewStatusEl = reviewNode('p', R.classes.answer)
    reviewStatusEl.setAttribute('role', 'status')
    reviewEl.appendChild(reviewStatusEl)
    var list = reviewNode('ul', R.classes.list)
    var values = conditionValues()
    R.steps.forEach(function (step) {
      if (!visited[step.id]) return
      step.questions.forEach(function (q) {
        if (!onPath(q, values)) return
        var row = reviewNode('li', R.classes.row)
        row.appendChild(reviewNode('span', R.classes.term, q.label))
        // Named after its question for assistive technology, by text it reads, not a label.
        var change = reviewNode('button', R.classes.change, R.change)
        change.type = 'button'
        change.appendChild(reviewNode('span', 'sr-only', ' ' + q.label))
        change.addEventListener('click', function () { changeStep(step.id, change) })
        row.appendChild(change)
        // One line per group row, each written as text.
        var answer = reviewNode('span', R.classes.answer)
        answerText(q).split('\\n').forEach(function (line, at) {
          if (at > 0) answer.appendChild(document.createElement('br'))
          answer.appendChild(document.createTextNode(line))
        })
        row.appendChild(answer)
        list.appendChild(row)
      })
    })
    reviewEl.appendChild(list)
    if (copyBox) reviewEl.appendChild(copyBox)
    var send = formSendButton()
    if (send) {
      send.textContent = R.submit
      send.removeAttribute('hidden')
      reviewEl.appendChild(send)
    }
    reviewEl.removeAttribute('hidden')
    heading.focus()
  }
  // Check the step on screen as Next does, keep its answers, then draw the review.
  function reviewFromStep(button) {
    var stepId = getActiveStepId()
    if (!stepId) return
    clearFieldErrors()
    var validation = validateForm()
    if (!validation.ok) {
      if (validation.firstError) focusOf(validation.firstError).focus()
      return
    }
    var values = collectStepValues()
    keepStepValues(values)
    // The button is given back before the review is drawn, so the review's label stays.
    var held = holdWhile(button, S['form.sending'] || 'Sending…', function () {
      return fetch(stepUrl(stepId, 'advance'), {
        method: 'POST',
        headers: withDraft({ 'Content-Type': 'application/json', Accept: 'application/json' }),
        body: JSON.stringify(values),
      }).then(function (response) {
        noteDraft(response)
        return response.json().catch(function () { return {} }).then(function (body) {
          return { ok: response.ok, body: body }
        })
      })
    })
    if (!held) return
    held.then(function (result) {
      if (!result.ok) return showStepRefusal(result.body)
      noteVisited(stepId)
      // A step the change opened, never reached before, is shown instead of the review.
      var next = result.body && result.body.nextStepId
      if (next && !visited[next]) return changeStep(next)
      showReview()
    })
  }
  // Why a step could not be reopened: time up (403), the form gone (404), else the connection.
  // Asked from a step (one Back to review reached), the review is drawn again to say so.
  // The focus stays on the button pressed, else goes to the review's heading.
  function stepUnopened(status, trigger) {
    if (!reviewing) showReview()
    if (reviewStatusEl) reviewStatusEl.textContent = status === 403 ? R.timeUp : status === 404 ? R.gone : R.unavailable
    var heading = reviewEl && reviewEl.querySelector('h2')
    var target = trigger && trigger.isConnected ? trigger : heading
    if (target) target.focus()
    return null
  }
  // Reopen a step from the review, every answer kept, with "Back to review" beside Next.
  // The review stays, the focus on the button pressed, until the step has come back.
  function openStep(stepId, trigger) {
    return fetch(stepUrl(stepId), { method: 'GET', headers: withDraft({ Accept: 'text/html' }) })
      .then(function (response) {
        noteDraft(response)
        if (!response.ok) return { status: response.status }
        return response.text().then(function (html) { return { html: html } })
      }, function () { return { status: 0 } })
      .then(function (got) {
        if (got.html === undefined) return stepUnopened(got.status, trigger)
        closeReview()
        replaceActiveStep(got.html, stepId)
        var progress = getProgressEl()
        if (progress) progress.removeAttribute('hidden')
        var stepEl = getActiveStepEl()
        var nav = stepEl && stepEl.querySelector('.form-step-nav')
        var next = nav && nav.querySelector('.step-next')
        if (nav && !onLastStep()) {
          var back = reviewNode('button', next ? next.className : '', R.back)
          back.type = 'button'
          back.addEventListener('click', function () { reviewFromStep(back) })
          nav.appendChild(back)
        }
        return stepEl
      })
  }
  function changeStep(stepId, trigger) {
    openStep(stepId, trigger).then(function (stepEl) {
      var first = stepEl && stepEl.querySelector('input:not([type="hidden"]), textarea, select')
      if (first) first.focus()
    })
  }
  // A refusal sent from the review: the step holding the first refused field, the reasons on its fields.
  // A refusal naming a field, sent from a review or a one-question summary, reopens
  // the step or the question holding it: the reasons on its fields, the focus on the first.
  function reopenRefused(body) {
    var errors = body && Array.isArray(body.fieldErrors) ? body.fieldErrors : []
    if (errors.length === 0) return false
    var opening = R && reviewing ? openStepHolding(errors[0].name) : reopenQuestionHolding(errors[0].name)
    if (!opening) return false
    opening.then(function (stepEl) {
      if (!stepEl) return
      var refused = errors.map(function (entry) {
        var input = answerControl(entry.name)
        if (input) showFieldError(input, entry.message)
        return input
      }).filter(Boolean)
      if (refused[0]) focusOf(refused[0]).focus()
    })
    return true
  }
  function openStepHolding(name) {
    var holder = R.steps.filter(function (step) {
      return step.questions.some(function (q) { return q.name === name })
    })[0]
    return holder ? openStep(holder.id) : null
  }
`
