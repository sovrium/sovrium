/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Options offered on a condition (an option's `visibleWhen`,
 * `form-option-conditions.ts`), applied live with the field rules: each rule
 * of `config.optionRules` names a field, its label and its conditioned
 * options. On every pass the options whose condition no longer holds are
 * withdrawn: a radio's or a checkbox's row is hidden, its control disabled and
 * unchosen; the field's wrapper gets the new list (`data-options-withdrawn`)
 * and hears `sovrium:options-offered`, which the design system's Select and
 * set read to narrow their lists. When a withdrawal takes the option chosen,
 * the field's polite status says its choices changed, in the page language;
 * the focus stays where it is.
 *
 * Assumes the surrounding IIFE provides `form`, `config`, `S`,
 * `evaluateCondition` and `toggleAttr`, and is called by `applyConditionsOnce`
 * with the values the rules read.
 */
export const FORM_RUNTIME_OPTIONS_SCRIPT = `
  // ---- Options offered on a condition ------------------------------------------
  var optionRules = Array.isArray(config.optionRules) ? config.optionRules : []
  var OPTIONS_CHANGED = S['form.optionsChanged'] || 'The choices for {label} changed'
  function chosenOf(value) {
    if (value === undefined || value === null || value === '') return []
    return Array.isArray(value) ? value.map(String) : [String(value)]
  }
  function applyOptionRule(rule, values) {
    var wrapper = form.querySelector('[data-option-field="' + rule.name + '"]')
    if (!wrapper) return false
    var withdrawn = rule.options.filter(function (o) { return !evaluateCondition(o.when, values) })
      .map(function (o) { return o.value })
    var was = wrapper.getAttribute('data-options-withdrawn') || '[]'
    if (JSON.stringify(withdrawn) === was) return false
    var lost = chosenOf(values[rule.name]).some(function (v) { return withdrawn.indexOf(v) >= 0 })
    var off = wrapper.hasAttribute('data-condition-hidden')
    wrapper.querySelectorAll('input[name="' + rule.name + '"]').forEach(function (input) {
      if (input.type !== 'radio' && input.type !== 'checkbox') return
      var gone = withdrawn.indexOf(input.value) >= 0
      var row = input.closest('.form-radio-option, [data-option-row]') || input.parentNode
      row.hidden = gone
      input.disabled = gone || off
      if (gone) input.checked = false
    })
    wrapper.setAttribute('data-options-withdrawn', JSON.stringify(withdrawn))
    wrapper.dispatchEvent(new Event('sovrium:options-offered'))
    var status = wrapper.querySelector('[data-options-status]')
    if (lost && status) status.textContent = OPTIONS_CHANGED.split('{label}').join(rule.label)
    return lost
  }
  function applyOptionRules(values) {
    var changed = false
    optionRules.forEach(function (rule) { if (applyOptionRule(rule, values)) changed = true })
    return changed
  }
`
