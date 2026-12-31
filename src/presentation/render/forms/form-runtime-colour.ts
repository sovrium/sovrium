/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A colour question's picker and its box, kept in step: the picker (unnamed,
 * `data-colour-picker`) writes what it picks into the box, as if typed, and a
 * box filled by hand with a colour moves the picker. The box is what the form
 * posts; without this script it answers alone. Concatenated verbatim into the
 * runtime's IIFE; assumes the surrounding IIFE provides `form`.
 */
export const FORM_RUNTIME_COLOUR_SCRIPT = `
  // ---- Colour: the picker fills its box ------------------------------------
  form.addEventListener('input', function (event) {
    var target = event.target
    if (!target || !target.getAttribute) return
    var named = target.getAttribute('data-colour-picker')
    if (named) {
      var box = form.elements.namedItem(named)
      if (box && box.value !== target.value) {
        box.value = target.value
        box.dispatchEvent(new Event('input', { bubbles: true }))
      }
      return
    }
    if (!target.name || !/^#[0-9a-fA-F]{6}$/.test(target.value)) return
    var picker = form.querySelector('[data-colour-picker="' + target.name + '"]')
    if (picker) picker.value = target.value.toLowerCase()
  })
`
