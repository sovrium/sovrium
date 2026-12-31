/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { computeFormFieldErrorClasses } from '@/presentation/design/form-layout-classes'

/**
 * Inline JS source for the field errors of the standalone form runtime,
 * concatenated into the IIFE, whose `form`, `formName` and `removeIfPresent`
 * locals it reuses.
 *
 * A reason is drawn under the field it concerns — from the browser's own
 * validity check or from the server's `fieldErrors` — and the field itself is
 * marked: `aria-invalid`, and an `aria-describedby` pointing at the reason, so
 * a screen reader landing on the field announces why. Both marks are undone
 * when the reason is cleared. A reason names the field by its LABEL, the name
 * the visitor reads, never by its column.
 *
 * Regular expressions in this template are written with doubled backslashes:
 * the source is a template literal, which would otherwise swallow them.
 */
export const FORM_RUNTIME_FIELD_ERRORS_SCRIPT = `
  // ---- Inline validation -----------------------------------------------------
  // A refused field is marked on its control: aria-invalid, and an
  // aria-describedby pointing at the reason, so a screen reader landing on the
  // field announces why. Both are undone when the reason is cleared.
  // A matrix row's control posts under name[row]; its errors are its question's.
  function answerNameOf(input) {
    return input.getAttribute('data-answer-of') || input.getAttribute('data-other-box') || input.name || ''
  }
  // On a page drawing several forms, the form names the scope its ids take.
  function errorIdOf(input) {
    return (form.getAttribute('data-id-scope') || '') + 'field-error-' + formName + '-' + answerNameOf(input)
  }
  function answerControl(name) {
    return form.querySelector('[name="' + name + '"], [data-answer-of="' + name + '"]')
  }
  // The control a reader focuses: the named input, or — when that input only
  // carries the value out of reach (a Select's, a date picker's) — the control
  // the field's label names.
  function controlOf(input) {
    if (input.type !== 'hidden' && input.getAttribute('aria-hidden') !== 'true') return input
    var wrapper = input.closest('.form-field')
    var label = wrapper && wrapper.querySelector('label[for]')
    var control = label && document.getElementById(label.getAttribute('for'))
    return control && wrapper.contains(control) ? control : input
  }
  // Where a refusal is marked: a matrix's group, a ranking's list, else the control.
  function markedOf(input) {
    var list = input.closest('[data-ranking-list]')
    if (list) return list
    var group = input.hasAttribute('data-answer-of') && input.closest('.form-field[role="group"]')
    return group || controlOf(input)
  }
  // Where the focus goes for a refusal: a matrix's first statement left
  // unanswered, a ranking's first button that can be pressed, else the control.
  function focusOf(input) {
    var list = input.closest('[data-ranking-list]')
    if (list) return list.querySelector('[data-ranking-move]:not(:disabled)') || input
    var group = input.hasAttribute('data-answer-of') && input.closest('.form-field[role="group"]')
    if (!group) return controlOf(input)
    var rows = group.querySelectorAll('[aria-labelledby][role="radiogroup"], [aria-labelledby][role="group"]')
    for (var i = 0; i < rows.length; i++) {
      if (!rows[i].querySelector('input:checked')) return rows[i].querySelector('input') || input
    }
    return input
  }
  // A duration's, a range's, an address's or a location's boxes are marked with their group.
  function markBoxes(control, invalid) {
    if (!control.hasAttribute('data-date-parts') && !control.hasAttribute('data-place-parts')) return
    control.querySelectorAll('input').forEach(function (box) {
      if (invalid) box.setAttribute('aria-invalid', 'true')
      else box.removeAttribute('aria-invalid')
    })
  }
  function unmarkInvalid(input) {
    var control = markedOf(input)
    control.removeAttribute('aria-invalid')
    markBoxes(control, false)
    var errId = errorIdOf(input)
    var rest = (control.getAttribute('aria-describedby') || '').split(/\\s+/).filter(function (t) {
      return t && t !== errId
    })
    if (rest.length > 0) control.setAttribute('aria-describedby', rest.join(' '))
    else control.removeAttribute('aria-describedby')
  }
  function clearFieldErrors() {
    var errs = form.querySelectorAll('[data-field-error]')
    errs.forEach(function (err) {
      var name = err.getAttribute('data-field-error')
      var input = name ? answerControl(name) : null
      if (input) unmarkInvalid(input)
      removeIfPresent(err)
    })
    removeIfPresent(form.parentNode && form.parentNode.querySelector('[data-form-error-message]'))
    removeIfPresent(document.querySelector('[data-form-toast="' + formName + '"]'))
  }
  // The field as the visitor reads it: its label, less the aria-hidden
  // required mark and its number; the column name only when it has no label.
  function labelOf(input) {
    var label = input.id ? form.querySelector('label[for="' + input.id + '"]') : null
    if (!label) label = input.closest('label')
    // A Select's or a date picker's value input has no id: its field's label names it.
    var wrapper = input.closest('.form-field')
    if (!label && wrapper) label = wrapper.querySelector('label')
    if (!label) return input.name || 'Field'
    var copy = label.cloneNode(true)
    copy.querySelectorAll('[aria-hidden="true"], [data-question-number]').forEach(removeIfPresent)
    return (copy.textContent || '').trim() || input.name || 'Field'
  }
  function showFieldError(input, message) {
    var wrapper = input.closest('.form-field')
    if (!wrapper) return
    removeIfPresent(wrapper.querySelector('[data-field-error]'))
    var err = document.createElement('div')
    var errId = errorIdOf(input)
    err.id = errId
    err.setAttribute('data-field-error', answerNameOf(input))
    err.setAttribute('role', 'alert')
    // The page node's 'error' part, carried on the form since this element is
    // made here; without one, the error recipe every other form draws with.
    var errorPart = form.getAttribute('data-error-class')
    err.className = 'field-error ' + (errorPart || '${computeFormFieldErrorClasses()}')
    // A server reason leads with the column name; the visitor reads the label.
    // A row of a repeating group names the group and the row, as the server does.
    err.textContent = repeatRefusal(
      input,
      input.name && message.indexOf(input.name + ' ') === 0
        ? labelOf(input) + message.slice(input.name.length)
        : message
    )
    wrapper.appendChild(err)
    var control = markedOf(input)
    control.setAttribute('aria-invalid', 'true')
    markBoxes(control, true)
    var described = (control.getAttribute('aria-describedby') || '').split(/\\s+/).filter(function (t) {
      return t && t !== errId
    })
    control.setAttribute('aria-describedby', described.concat([errId]).join(' '))
  }
  // A reason naming the field, in the page language when the server sent one.
  function namedMessage(key, label, english) {
    var t = S[key]
    return t ? t.split('{label}').join(label) : label + english
  }
  // The label already sits above the field and names it, so the reason does
  // not quote it: a consent sentence or a question makes a poor subject.
  function requiredMessage() {
    return S['form.required'] || 'This field is required'
  }
  // A required rich-text question is answered when its editor holds text:
  // its value rides a hidden input, which the browser's own check passes over.
  function refuseRichText(errors) {
    var first = null
    form.querySelectorAll('[data-rich-text-field]').forEach(function (box) {
      var text = box.querySelector('[aria-required="true"][aria-multiline="true"]')
      var input = box.querySelector('input[type="hidden"][name]')
      if (!text || !input || input.disabled || input.closest('[data-condition-hidden]')) return
      if ((text.textContent || '').trim() !== '') return
      showFieldError(input, requiredMessage())
      errors.push({ name: input.name, message: requiredMessage() })
      first = first || input
    })
    return first
  }
  function fieldErrorMessage(input) {
    var v = input.validity
    var label = labelOf(input)
    // An Other picked with its box empty: named by the Other choice's own label.
    if (v.valueMissing && input.hasAttribute('data-other-box')) {
      return (S['form.otherEmpty'] || 'Type your answer for {label}').split('{label}').join(input.getAttribute('data-other-label') || '')
    }
    if (v.valueMissing) return requiredMessage()
    if (v.typeMismatch) {
      if (input.type === 'email') {
        return namedMessage('form.invalidEmailNamed', label, ' must be a valid email address')
      }
      if (input.type === 'url') return namedMessage('form.invalidUrlNamed', label, ' must be a valid URL')
      return label + ' is invalid'
    }
    // A masked answer names its format, as the server's refusal does.
    var mask = input.getAttribute('data-mask')
    if (v.patternMismatch && mask) {
      return (S['form.maskRefused'] || '{label} must be written in the format {mask}')
        .split('{mask}')
        .join(mask)
        .split('{label}')
        .join(label)
    }
    if (v.patternMismatch) return label + ' does not match the required pattern'
    // A number out of its column's range, in the words the server refuses it with.
    if (v.rangeOverflow) return boundMessage('form.aboveMaxNamed', label, '{label} must be at most {max}', 'max', input.max)
    if (v.rangeUnderflow) return boundMessage('form.belowMinNamed', label, '{label} must be at least {min}', 'min', input.min)
    if (v.badInput && input.type === 'number') return namedMessage('form.invalidNumberNamed', label, ' must be a number')
    return label + ' is invalid'
  }
  function boundMessage(key, label, english, bound, value) {
    return (S[key] || english).split('{' + bound + '}').join(value).split('{label}').join(label)
  }
`
