/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Autosave (`saveAndResume.autosave`) on a form's own page: the answers typed
 * so far are kept under the signed-in respondent's account as she types, with
 * no button and no mail, and a page reopened with them says so.
 *
 * The behaviour ships verbatim. It sends the form's own values, read as the
 * submit reads them, and the step (or question) the respondent stands on, to
 * `PUT /api/forms/{name}/autosave` a moment after she stops typing, and at once
 * when the focus leaves the form or the page is put away or closed (sent kept
 * alive, so it outlives the page). It stops for good once the form is submitted, and
 * sends nothing when the focus moves to the submit button, so a late save
 * cannot bring back a draft the submission has just consumed.
 */

/**
 * One autosave at a time, the latest answers last. A save asked for while one
 * is on its way is not sent beside it; once it settles, the answers are read
 * again and sent if they differ from those it carried, so a change made during
 * the request (a ranking moved, which fires no input event) is never lost and
 * an older save never lands after a newer one. Shipped verbatim inside the
 * autosave script; its unit test runs this same source.
 */
export const AUTOSAVE_QUEUE_SCRIPT = `function autosaveQueue(send, read) {
    var inFlight = false, stopped = false, sent = null
    function request() {
      if (stopped || inFlight) return
      var body = read()
      inFlight = true
      sent = body
      Promise.resolve()
        .then(function () { return send(body) })
        .catch(function () {})
        .then(function () {
          inFlight = false
          if (!stopped && read() !== sent) request()
        })
    }
    return { request: request, stop: function () { stopped = true } }
  }`

export const AUTOSAVE_SCRIPT = `(function () {
  var root = document.currentScript && document.currentScript.parentNode
  var cfg = JSON.parse((root && root.querySelector('script[data-autosave-config]') || {}).textContent || '{}')
  var form = root && root.querySelector('form[data-form-name="' + cfg.formName + '"]')
  if (!form || form.hasAttribute('data-autosave-bound')) return
  form.setAttribute('data-autosave-bound', '')
  var timer = null, done = false
  function answers() {
    var out = {}
    new FormData(form).forEach(function (value, key) {
      if (typeof value !== 'string') return
      if (Object.prototype.hasOwnProperty.call(out, key)) out[key] = [].concat(out[key], value)
      else out[key] = value
    })
    return out
  }
  function step() {
    var question = form.querySelector('.form-question[data-question-active="true"]')
    if (question) return question.getAttribute('data-question-index') || undefined
    return form.getAttribute('data-active-step') || undefined
  }
  ${AUTOSAVE_QUEUE_SCRIPT}
  var queue = autosaveQueue(function (body) {
    return fetch('/api/forms/' + encodeURIComponent(cfg.formName) + '/autosave', {
      method: 'PUT',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: body,
      // Outlives the page when it is closed mid-save; a browser refuses a kept-alive body past 64 KiB.
      keepalive: body.length < 60000,
    })
  }, function () {
    return JSON.stringify({ data: answers(), step: step() })
  })
  function save() {
    clearTimeout(timer)
    timer = null
    if (!done) queue.request()
  }
  function later() {
    clearTimeout(timer)
    if (!done) timer = setTimeout(save, 600)
  }
  form.addEventListener('input', later)
  form.addEventListener('change', later)
  // Leaving the form saves at once; moving to another of its fields waits for
  // the pause in typing; moving to the submit leaves the answers to it.
  form.addEventListener('focusout', function (event) {
    var next = event.relatedTarget
    if (next && next.type === 'submit') return clearTimeout(timer)
    if (next && form.contains(next)) return later()
    save()
  })
  // A page put away or closed keeps the change still waiting for the pause in typing.
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden' && timer) save()
  })
  window.addEventListener('pagehide', function () {
    if (timer) save()
  })
  form.addEventListener('submit', function () {
    done = true
    queue.stop()
    clearTimeout(timer)
  }, true)
})()`
