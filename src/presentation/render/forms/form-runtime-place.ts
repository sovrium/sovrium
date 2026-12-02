/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { FORM_PLACE_BUTTON_MARK } from '@/presentation/design/runtime-ready-marks'

/**
 * Inline JS source for an address question's required parts, checked before
 * sending in the server's own words, and a location question's « Use my location » button,
 * concatenated into the form runtime IIFE, whose `form` local it reuses. The
 * button the server drew hidden is shown; pressed, it asks the browser for the
 * device's position and fills the Latitude and Longitude boxes and the hidden
 * accuracy, in whole metres. A refused or failed reading says so in a polite
 * status under the boxes, which stay editable; a box typed by hand drops the
 * device's accuracy. The server still checks whatever the client sends.
 */
export const FORM_RUNTIME_PLACE_SCRIPT = `
  // ---- Address: a required part left empty is refused before sending ---------
  // Each such box carries its sentence (« Delivery address: enter the city »).
  function refusePlaces(errors) {
    var first = null
    form.querySelectorAll('[data-place-parts="address"]').forEach(function (group) {
      var box = Array.prototype.find.call(group.querySelectorAll('input[data-missing]'), function (input) {
        return !input.disabled && input.value.trim() === ''
      })
      if (!box) return
      showFieldError(box, box.getAttribute('data-missing'))
      errors.push({ name: answerNameOf(box), message: box.getAttribute('data-missing') })
      first = first || box
    })
    return first
  }
  // ---- Location: « Use my location » fills the boxes from the device ----------
  // Each button is bound once, as it arrives: a later step of a multi-step form
  // brings its address question after the page has loaded.
  function bindPlaceDevices() {
    form.querySelectorAll('button[data-place-device]').forEach(function (button) {
      if (button.hasAttribute('${FORM_PLACE_BUTTON_MARK}')) return
      button.setAttribute('${FORM_PLACE_BUTTON_MARK}', '')
      var name = button.getAttribute('data-place-device')
      var box = function (part) { return form.querySelector('[name="' + name + '[' + part + ']"]') }
      var put = function (part, value) {
        var input = box(part)
        if (!input) return
        input.value = value
        input.dispatchEvent(new Event('input', { bubbles: true }))
        input.dispatchEvent(new Event('change', { bubbles: true }))
      }
      var say = function (text) {
        var status = button.parentNode.querySelector('[data-place-status]')
        if (!status) {
          status = document.createElement('p')
          status.setAttribute('role', 'status')
          status.setAttribute('data-place-status', name)
          status.className = 'text-muted-foreground text-sm'
          button.insertAdjacentElement('afterend', status)
        }
        status.textContent = text
      }
      ;['latitude', 'longitude'].forEach(function (part) {
        var input = box(part)
        if (input) input.addEventListener('input', function (event) { if (event.isTrusted) put('accuracy', '') })
      })
      button.hidden = false
      button.addEventListener('click', function () {
        var fail = function () { say(button.getAttribute('data-device-unreadable') || '') }
        if (!navigator.geolocation) return fail()
        navigator.geolocation.getCurrentPosition(function (position) {
          put('latitude', String(position.coords.latitude))
          put('longitude', String(position.coords.longitude))
          var accuracy = position.coords.accuracy
          put('accuracy', typeof accuracy === 'number' && isFinite(accuracy) ? String(Math.round(accuracy)) : '')
        }, fail, { timeout: 10000, maximumAge: 60000 })
      })
    })
  }
  bindPlaceDevices()
`
