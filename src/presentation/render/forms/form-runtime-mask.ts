/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Masked answers (`mask`, `form-mask-field.ts`), as the respondent types: the
 * mask's own characters are written for them, a character that fits no slot
 * is not taken, and nothing past the mask is either. The answer is what the
 * input then holds, which is what is stored. The mask is read from the
 * control's `data-mask`, in the grammar `form-mask-service.ts` reads it on the
 * server: `#` a digit, `@` an ASCII letter, `*` either, `\` makes the next
 * character literal. Bound by delegation, so a field a rule reveals, or a step
 * fetched later, formats what is typed too.
 *
 * Assumes the surrounding IIFE provides `form`.
 */
export const FORM_RUNTIME_MASK_SCRIPT = `
  // ---- Masks: the format written as the respondent types --------------------
  function maskSlotsOf(mask) {
    var slots = [], escaped = false
    for (var i = 0; i < mask.length; i++) {
      var c = mask.charAt(i)
      if (escaped) { slots.push({ lit: c }); escaped = false }
      else if (c === '\\\\') escaped = true
      else if (c === '#') slots.push({ re: /[0-9]/ })
      else if (c === '@') slots.push({ re: /[A-Za-z]/ })
      else if (c === '*') slots.push({ re: /[A-Za-z0-9]/ })
      else slots.push({ lit: c })
    }
    return slots
  }
  function maskedValue(value, slots) {
    var out = '', at = 0
    for (var s = 0; s < slots.length && at < value.length; s++) {
      var slot = slots[s]
      if (slot.lit !== undefined) {
        out += slot.lit
        if (value.charAt(at) === slot.lit) at++
        continue
      }
      while (at < value.length && !slot.re.test(value.charAt(at))) at++
      if (at >= value.length) return out
      out += value.charAt(at++)
    }
    return out
  }
  // How many letters and digits (what the respondent types) lie before \`end\`.
  function typedBefore(value, end) {
    var typed = 0
    for (var i = 0; i < end && i < value.length; i++) {
      if (/[A-Za-z0-9]/.test(value.charAt(i))) typed++
    }
    return typed
  }
  // Where the caret goes once \`typed\` of the respondent's characters are written.
  function caretAfter(next, slots, typed) {
    var at = 0
    while (at < next.length && typed > 0) {
      if (slots[at] && slots[at].lit === undefined) typed--
      at++
    }
    return at
  }
  function applyMask(input) {
    var slots = maskSlotsOf(input.getAttribute('data-mask'))
    var next = maskedValue(input.value, slots)
    if (next === input.value) return
    var end = input.selectionEnd
    var atEnd = end === null || end >= input.value.length
    var typed = atEnd ? 0 : typedBefore(input.value, end)
    input.value = next
    // Editing in the middle keeps the caret after what was typed there.
    if (!atEnd && input.setSelectionRange) {
      var caret = caretAfter(next, slots, typed)
      input.setSelectionRange(caret, caret)
    }
  }
  form.addEventListener('input', function (event) {
    var input = event.target
    if (!input || !input.hasAttribute || !input.hasAttribute('data-mask')) return
    // A word being composed (an input method) is written once it is ended.
    if (event.isComposing) return
    applyMask(input)
  }, true)
  form.addEventListener('compositionend', function (event) {
    var input = event.target
    if (input && input.hasAttribute && input.hasAttribute('data-mask')) applyMask(input)
  }, true)
`
