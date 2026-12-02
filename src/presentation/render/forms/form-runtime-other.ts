/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Inline JS source for the Other choice of a radio or multi-select question
 * (`OtherChoice` in `form-field-elements-other.tsx`), concatenated into the
 * IIFE, whose `form` local it reuses; `bindForm` runs it once per form.
 *
 * Typing in an Other box picks its choice, and a picked Other asks for its
 * box: the box is required exactly while its choice is checked, so an empty
 * one is refused under the question, the focus in the box (`form.otherEmpty`,
 * in `form-runtime-field-errors.ts`).
 */
export const FORM_RUNTIME_OTHER_SCRIPT = `
  // ---- Other choices -----------------------------------------------------------
  function otherControlOf(box) {
    var choice = box.closest('[data-other-choice]')
    return choice && choice.querySelector('input[value="__other__"]')
  }
  function syncOtherBox(box) {
    var control = otherControlOf(box)
    box.required = !!(control && control.checked && !control.disabled)
  }
  // The answers as the server reads them: an Other picked is the text typed in its box.
  function withOtherAnswers(values) {
    Object.keys(values).forEach(function (key) {
      var name = key.slice(0, -6)
      if (key.slice(-6) !== '.other' || typeof values[key] !== 'string') return
      var typed = values[key].trim()
      var answer = values[name]
      if (answer === '__other__') values[name] = typed
      else if (Array.isArray(answer)) {
        values[name] = answer.filter(function (v) { return v !== '__other__' }).concat(answer.indexOf('__other__') < 0 || typed === '' ? [] : [typed])
      }
      delete values[key]
    })
    return values
  }
  // Each box takes its state as it arrives: a later step of a multi-step form
  // brings its question after the page has loaded. Syncing binds nothing, so a
  // box synced again is left as it was.
  function syncOtherBoxes() {
    form.querySelectorAll('[data-other-box]').forEach(syncOtherBox)
  }
  syncOtherBoxes()
  form.addEventListener('input', function (event) {
    var box = event.target
    if (!box || !box.hasAttribute || !box.hasAttribute('data-other-box')) return
    var control = otherControlOf(box)
    if (control && !control.checked && box.value.trim() !== '') {
      control.checked = true
      control.dispatchEvent(new Event('change', { bubbles: true }))
    }
  })
  form.addEventListener('change', function (event) {
    var name = event.target && event.target.name
    var box = name && form.querySelector('[data-other-box="' + name + '"]')
    if (box) syncOtherBox(box)
  })
`
