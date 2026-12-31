/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { FORM_TIMER_MARK } from '@/presentation/design/runtime-ready-marks'

/**
 * The countdown of a timed form (`availability.timeLimit`): a fragment of the
 * one form runtime, run once for each form it binds, so a timed form in a panel
 * opened later starts its own countdown as the panel's form is bound.
 *
 * It reads the form's time-limit block (`form-time-limit.tsx`), reveals the
 * timer and counts down from the time the server said was left (or, on a page
 * placing the form, from the clock it asks the server for, which also gives the
 * block the signed start every request then carries). It announces five
 * minutes and one minute left in the block's status line, never every second,
 * and never moves the focus. At zero it marks the form `data-time-up` and asks
 * it to submit; the form's own runtime then sends what it holds. A form with no
 * block does nothing here.
 */
export const FORM_RUNTIME_TIMER_SCRIPT = `
  ;(function () {
    var block = form.parentNode && form.parentNode.querySelector('[data-form-time-limit]')
    if (!block || block.hasAttribute('${FORM_TIMER_MARK}')) return
    block.setAttribute('${FORM_TIMER_MARK}', '')
    var timer = block.querySelector('[data-form-timer]')
    var status = block.querySelector('[data-form-timer-status]')
    if (!timer || !status) return
    function start(remaining) {
      var deadline = Date.now() + remaining
      // A warning already past when the page opens is not said: the timer shows it.
      var told = { 'data-five-left': remaining <= 300000, 'data-one-left': remaining <= 60000 }
      timer.removeAttribute('hidden')
      function say(attribute, from, to, seconds) {
        if (told[attribute] || seconds > from || seconds <= to) return
        told[attribute] = true
        status.textContent = block.getAttribute(attribute)
      }
      var id = setInterval(tick, 1000)
      function tick() {
        var left = deadline - Date.now()
        var seconds = Math.max(0, Math.ceil(left / 1000))
        timer.textContent = Math.floor(seconds / 60) + ':' + ('0' + (seconds % 60)).slice(-2)
        say('data-five-left', 300, 240, seconds)
        say('data-one-left', 60, 0, seconds)
        if (left > 0) return
        clearInterval(id)
        form.setAttribute('data-time-up', 'true')
        if (form.requestSubmit) form.requestSubmit()
        else form.dispatchEvent(new Event('submit', { cancelable: true }))
      }
      tick()
    }
    if (block.hasAttribute('data-form-started')) {
      start(Number(block.getAttribute('data-form-remaining')) || 0)
      return
    }
    fetch('/api/forms/' + encodeURIComponent(form.getAttribute('data-form-name')) + '/clock', {
      headers: { Accept: 'application/json' },
    })
      .then(function (response) { return response.ok ? response.json() : null })
      .then(function (clock) {
        if (!clock || typeof clock.started !== 'string') return
        block.setAttribute('data-form-started', clock.started)
        start(Number(clock.remainingMs) || 0)
      })
      .catch(function () {})
  })()
`
