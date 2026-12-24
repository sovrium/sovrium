/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { fieldsUnderGroupRules } from '@/domain/models/app/forms/field-groups-flow'
import { fieldSubmitIdentifier } from '@/domain/models/app/forms/form-field-helpers'
import { computeFormRequiredMarkClasses } from '@/presentation/design/form-layout-classes'
import { groupHeadingRules, type RuleForm } from './form-group-conditions'
import {
  FORM_RUNTIME_CALCULATIONS_SCRIPT,
  runtimeCalculationsConfig,
  type RuntimeCalculationsConfig,
} from './form-runtime-calculations'
import type { Form } from '@/domain/models/app/forms'
import type { VisibleWhenCondition } from '@/domain/models/app/forms/visible-when'

/**
 * Live conditions: inline JS source that applies `visibleWhen` and
 * `requiredWhen` in the browser, concatenated into the standalone form
 * runtime IIFE like its sibling fragments.
 *
 * Two parts, exported separately so the evaluator can be compiled on its own
 * by the parity test:
 *
 *   - `FORM_RUNTIME_CONDITION_EVALUATOR_SCRIPT` — a hand-written ES5 port of
 *     `evaluateVisibleWhen` (`domain/models/app/forms/visible-when-evaluator.ts`):
 *     all eleven operators plus recursive `and` / `or`, with the same string
 *     comparison for `eq`/`neq`/`in`/`notIn`, the same numeric-then-date
 *     coercion for the ordered operators, and the same "absent" definition.
 *     `Function.prototype.toString` on the domain function is not an option:
 *     it closes over module-scope helpers, and the binary's minifier renames
 *     them. `form-runtime-conditions.test.ts` pins the two against each other.
 *   - `FORM_RUNTIME_CONDITIONS_SCRIPT` — the DOM half. A field hidden by its
 *     rule gets `hidden` + `data-condition-hidden="true"` on its `.form-field`
 *     wrapper and `disabled` on every control inside, so the browser itself
 *     leaves it out of `FormData` and out of constraint validation — the same
 *     drop-and-skip the server applies on submit (`submit-form-field-shaping.ts`).
 *     `requiredWhen` sets each control's `required`.
 *
 * The DOM fragment assumes the surrounding IIFE provides `form`, `config` and
 * `namedInputs`. It defines `snapshotValues()` — the form's values exactly as
 * the submit handler posts them, so what a rule reads is what is sent — and
 * `applyConditions()`, plus
 * the `accumulatedValues` map the multi-step fragment folds each advanced
 * step into (earlier steps are no longer in the DOM, but their answers still
 * decide what a later step shows).
 *
 * A hosted form field takes no `disabledWhen`: validation refuses a config
 * that sets one, so there is nothing to apply here or on the server.
 */
export const FORM_RUNTIME_CONDITION_EVALUATOR_SCRIPT = `
  // ---- Condition evaluator (mirrors the server's rule semantics) ------------
  function condIsAbsent(v) {
    if (v === undefined || v === null) return true
    if (typeof v === 'string' && v === '') return true
    if (Array.isArray(v) && v.length === 0) return true
    return false
  }
  // Only a time question (listed under $clocks) reads a clock: text shaped 14:30 does not.
  function condToNumber(v, clock) {
    if (typeof v === 'number' && isFinite(v)) return v
    if (typeof v === 'string' && v !== '') {
      var reading = clock && /^(\\d{2}):(\\d{2})(?::\\d{2})?$/.exec(v)
      if (reading) return Number(reading[1]) * 60 + Number(reading[2])
      var n = Number(v)
      if (isFinite(n)) return n
      var d = Date.parse(v)
      if (isFinite(d)) return d
    }
    return undefined
  }
  function condToString(v) {
    if (v === undefined || v === null) return ''
    if (Array.isArray(v)) return v.map(function (e) { return String(e) }).join(',')
    return String(v)
  }
  function condContains(v, expected) {
    if (expected === undefined) return false
    if (Array.isArray(v)) {
      return v.some(function (e) { return String(e) === String(expected) })
    }
    if (typeof v === 'string') return v.indexOf(String(expected)) >= 0
    return false
  }
  function condMembership(v, expected, positive) {
    if (!Array.isArray(expected)) return !positive
    var s = condToString(v)
    var matched = expected.some(function (e) { return String(e) === s })
    return positive ? matched : !matched
  }
  function condOrdered(v, expected, compare, clock) {
    var left = condToNumber(v, clock)
    if (left === undefined) return false
    var right = Array.isArray(expected) || expected === undefined ? undefined : condToNumber(expected, clock)
    if (right === undefined) return false
    return compare(left, right)
  }
  var CONDITION_OPERATORS = {
    eq: function (v, x) { return condToString(v) === condToString(x) },
    neq: function (v, x) { return condToString(v) !== condToString(x) },
    contains: function (v, x) { return condContains(v, x) },
    empty: function (v) { return condIsAbsent(v) },
    notEmpty: function (v) { return !condIsAbsent(v) },
    gt: function (v, x, c) { return condOrdered(v, x, function (a, b) { return a > b }, c) },
    gte: function (v, x, c) { return condOrdered(v, x, function (a, b) { return a >= b }, c) },
    lt: function (v, x, c) { return condOrdered(v, x, function (a, b) { return a < b }, c) },
    lte: function (v, x, c) { return condOrdered(v, x, function (a, b) { return a <= b }, c) },
    in: function (v, x) { return condMembership(v, x, true) },
    notIn: function (v, x) { return condMembership(v, x, false) },
  }
  function evaluateCondition(condition, values) {
    if (!condition || typeof condition !== 'object') return false
    if ('or' in condition) {
      return condition.or.some(function (c) { return evaluateCondition(c, values) })
    }
    if ('and' in condition) {
      return condition.and.every(function (c) { return evaluateCondition(c, values) })
    }
    var op = Object.prototype.hasOwnProperty.call(CONDITION_OPERATORS, condition.operator)
      ? CONDITION_OPERATORS[condition.operator]
      : undefined
    if (!op) return false
    var value = Object.prototype.hasOwnProperty.call(values, condition.field)
      ? values[condition.field]
      : undefined
    var clocks = values.$clocks
    return op(value, condition.value, Array.isArray(clocks) && clocks.indexOf(condition.field) >= 0)
  }
`

export const FORM_RUNTIME_CONDITIONS_SCRIPT = `
  // ---- Live conditions ---------------------------------------------------------
  // A field whose rule is false is taken off screen and its controls are
  // disabled: the browser then neither validates nor sends it, which is what
  // the server does with it on submit. Rules read the same values the
  // submission is built from, plus the answers of earlier steps.
  // The form's current values, exactly as the submission posts them: the
  // live conditions evaluate this same snapshot, so what is evaluated is
  // what is sent. A disabled control is absent from FormData by the browser.
  function snapshotValues() {
    var formData = new FormData(form)
    var payload = {}
    // Repeated keys (multi-select / checkbox groups / array hidden inputs) must
    // collect into an array — a plain overwrite keeps only the last value.
    // A textarea's value as typed: FormData spells its line breaks CRLF.
    formData.forEach(function (raw, key) {
      var value = typeof raw === 'string' ? raw.replace(/\\r\\n/g, '\\n') : raw
      if (Object.prototype.hasOwnProperty.call(payload, key)) {
        if (Array.isArray(payload[key])) payload[key].push(value)
        else payload[key] = [payload[key], value]
      } else {
        payload[key] = value
      }
    })
    return payload
  }

  var conditions = Array.isArray(config.conditions) ? config.conditions : []
  var accumulatedValues = {}
  // The passwords of steps already left: never sent to the step draft, added
  // to the final submission when its last step does not carry them.
  var heldPasswords = {}
  function withHeldPasswords(values) {
    Object.keys(heldPasswords).forEach(function (k) {
      if (!values[k]) values[k] = heldPasswords[k]
    })
    return values
  }
  function conditionValues() {
    var merged = {}
    var snapshot = snapshotValues()
    Object.keys(accumulatedValues).forEach(function (k) { merged[k] = accumulatedValues[k] })
    Object.keys(snapshot).forEach(function (k) { merged[k] = snapshot[k] })
    if (config.clocks) merged.$clocks = config.clocks
    // A duration's boxes read as its seconds, as the server folds them: whole
    // hours and minutes (59 at most), an empty box beside a filled one as 0,
    // and the kept starting value while the boxes still say it; else no answer.
    Object.keys(merged).forEach(function (k) {
      var m = /^(.+)\\[hours\\]$/.exec(k)
      if (!m) return
      var h = merged[k], mins = merged[m[1] + '[minutes]'], kept = Number(merged[m[1] + '[kept]'])
      if (!h && !mins) return
      if ((h && !/^\\d{1,4}$/.test(h)) || (mins && !/^\\d{1,4}$/.test(mins)) || Number(mins) > 59) return
      var s = Number(h || 0) * 3600 + Number(mins || 0) * 60
      merged[m[1]] = kept >= 0 && kept % 1 === 0 && kept - (kept % 60) === s ? kept : s
    })
    return withOtherAnswers(merged)
  }
  function conditionControls(name) {
    var found = []
    namedInputs().forEach(function (input) {
      if (input.name === name && input.type !== 'hidden') found.push(input)
    })
    return found
  }
  // Every control a field's visibility turns on and off: its own, a matrix's
  // statements and a ranking's set marker (posted under \`name[...]\`), and a
  // ranking's options, which ride in hidden inputs inside its list.
  function visibilityControls(name) {
    var found = []
    namedInputs().forEach(function (input) {
      var own = input.name === name && (input.type !== 'hidden' || input.closest('[data-ranking-list]'))
      if (own || input.name.indexOf(name + '[') === 0) found.push(input)
    })
    return found
  }
  // A field required by a rule is announced and marked as one required by
  // config is: aria-required on its control (on the group for radios) and the
  // mark after its label, both added and removed as the rule turns.
  function setRequired(controls, required, wrapper) {
    controls.forEach(function (control) {
      control.required = required
      if (control.type !== 'radio') toggleAttr(control, 'aria-required', required)
    })
    if (!wrapper) return
    var group = wrapper.matches('[role="radiogroup"]') ? wrapper : wrapper.querySelector('[role="radiogroup"]')
    if (group) toggleAttr(group, 'aria-required', required)
    // A group's name may be a span (a signature's, a booking's): \`field-<name>-legend\`.
    var label = wrapper.querySelector('label, .form-field-legend, [id^="field-"][id$="-legend"]')
    if (config.marksOptional) return setOptionalWord(label, required)
    var mark = label && label.querySelector('[data-required-mark]')
    if (required && label && !mark) {
      mark = document.createElement('span')
      mark.className = config.requiredMarkClass || ''
      mark.setAttribute('data-required-mark', 'true')
      mark.setAttribute('aria-hidden', 'true')
      mark.textContent = ' *'
      label.appendChild(mark)
    } else if (!required && mark) {
      removeIfPresent(mark)
    }
  }
  // A form marking its optional fields drops the word while a rule requires the
  // field and puts the same node, its classes with it, back when the rule lets go.
  function setOptionalWord(label, required) {
    if (!label) return
    var word = label.querySelector('[data-form-optional-mark]')
    if (required && word) {
      label._optionalWord = word
      removeIfPresent(word)
    } else if (!required && !word && label._optionalWord) {
      label.appendChild(label._optionalWord)
    }
  }
  function toggleAttr(el, name, on) {
    if (on) el.setAttribute(name, 'true')
    else el.removeAttribute(name)
  }
  // A section has no control: its wrapper alone is shown or hidden.
  function setSectionVisible(rule, values) {
    var section = form.querySelector('[data-form-section="' + rule.name + '"]')
    if (!section) return
    var visible = evaluateCondition(rule.visibleWhen, values)
    section.hidden = !visible
    toggleAttr(section, 'data-condition-hidden', !visible)
  }
  function applyConditionsOnce() {
    var values = conditionValues()
    var changed = false
    conditions.forEach(function (rule) {
      if (rule.section) return setSectionVisible(rule, values)
      var shown = visibilityControls(rule.name)
      var wrapper = fieldWrapper(rule.name, shown)
      if (shown.length === 0 && !wrapper) return
      var visible = rule.visibleWhen ? evaluateCondition(rule.visibleWhen, values) : true
      var enabled = rule.enabledWhen ? evaluateCondition(rule.enabledWhen, values) : true
      if ((rule.visibleWhen || rule.enabledWhen) && setVisible(shown, visible, enabled, wrapper)) changed = true
      var controls = conditionControls(rule.name)
      if (rule.requiredWhen && (controls.length > 0 || wrapper)) {
        setRequired(controls, evaluateCondition(rule.requiredWhen, values), wrapper)
      }
    })
    // An option a rule withdraws is unchosen, which can flip another rule.
    return applyOptionRules(values) || changed
  }
  // Hiding a field removes its value, which can flip a rule that reads it;
  // repeat until nothing moves (bounded by the number of rules).
  function applyConditions() {
    for (var pass = 0; pass <= conditions.length + optionRules.length; pass++) {
      if (!applyConditionsOnce()) break
    }
    numberQuestions()
  }
  // Numbered questions count only those shown, in the order drawn, from where
  // the step on screen starts (the questions of the steps before it).
  function numberQuestions() {
    var slots = form.querySelectorAll('[data-question-number]')
    if (slots.length === 0) return
    var from = form.querySelector('.form-step[data-step-active="true"][data-question-numbers-from]')
    var n = from ? Number(from.getAttribute('data-question-numbers-from')) || 0 : 0
    slots.forEach(function (slot) {
      var hidden = slot.closest('[data-condition-hidden]')
      var text = hidden ? '' : ++n + '. '
      if (slot.textContent !== text) slot.textContent = text
    })
  }
  if (conditions.length > 0 || optionRules.length > 0) {
    form.addEventListener('input', applyConditions)
    form.addEventListener('change', applyConditions)
    // A Select or a date picker mounted over its skeleton: its input is new,
    // so the rules are applied to it again (a hidden field's is disabled).
    form.addEventListener('sovrium:control-ready', applyConditions)
    applyConditions()
  }
${FORM_RUNTIME_CALCULATIONS_SCRIPT}`

/** One field's live rules, as the inline runtime reads them. */
export interface FormRuntimeCondition {
  readonly name: string
  /** A section's rule: its wrapper (`data-form-section`) is shown or hidden. */
  readonly section?: true
  readonly visibleWhen?: VisibleWhenCondition
  readonly requiredWhen?: VisibleWhenCondition
  readonly enabledWhen?: VisibleWhenCondition
}

/**
 * Collect the live rules of every input-bearing field (under its group's rule
 * too) and of each conditional group's heading. A config-`hidden` field is
 * skipped: it has no on-screen wrapper to toggle; its rules stay with the server.
 */
export function collectFormRuntimeConditions(form: RuleForm): ReadonlyArray<FormRuntimeCondition> {
  const headings = groupHeadingRules(form)
  const fields = fieldsUnderGroupRules(form, fieldSubmitIdentifier)
  return [
    ...headings,
    ...fields.flatMap((field, index): readonly FormRuntimeCondition[] => {
      if (field.kind === 'section') {
        // Named as its resolved item is (`form-field-resolver.ts`).
        const { visibleWhen } = field
        return visibleWhen === undefined
          ? []
          : [{ name: `.section-${index}`, section: true as const, visibleWhen }]
      }
      const name = fieldSubmitIdentifier(field)
      return name === undefined ? [] : fieldRulesOf(name, field)
    }),
  ]
}

/** A field's live rules under `name`, or none (a config-`hidden` field keeps them on the server). */
function fieldRulesOf(name: string, field: object): readonly FormRuntimeCondition[] {
  const { visibleWhen, requiredWhen, enabledWhen, hidden } = field as {
    readonly visibleWhen?: VisibleWhenCondition
    readonly requiredWhen?: VisibleWhenCondition
    readonly enabledWhen?: VisibleWhenCondition
    readonly hidden?: boolean
  }
  if (hidden === true) return []
  const rules = {
    ...(visibleWhen !== undefined ? { visibleWhen } : {}),
    ...(requiredWhen !== undefined ? { requiredWhen } : {}),
    ...(enabledWhen !== undefined ? { enabledWhen } : {}),
  }
  return Object.keys(rules).length === 0 ? [] : [{ name, ...rules }]
}

/** The live rules a hosted form's runtime applies, and what it draws them with. */
export interface RuntimeConditionsConfig extends RuntimeCalculationsConfig {
  /**
   * The `visibleWhen` / `requiredWhen` rules the runtime applies live
   * keyed by the field's submitted name. Present only
   * when at least one field carries a rule, so a form without any pays
   * nothing on the wire. A hosted form field takes no `disabledWhen`;
   * validation refuses one.
   */
  readonly conditions?: ReadonlyArray<FormRuntimeCondition>
  /** The required mark's classes; present only when a `requiredWhen` rule exists. */
  readonly requiredMarkClass?: string
  /** The form marks its optional fields: a `requiredWhen` rule moves the word, never a `*`. */
  readonly marksOptional?: true
}

/**
 * The runtime config slice for a form's live rules: the rules, and — when one
 * can require a field — the classes of the mark drawn beside its label.
 */
export function runtimeConditionsConfig(
  form: RuleForm & Readonly<Pick<Form, 'display'>>
): RuntimeConditionsConfig {
  const conditions = collectFormRuntimeConditions(form)
  // Calculations are live derived state too: listed here, applied after the rules.
  const calculations = runtimeCalculationsConfig(form)
  if (conditions.length === 0) return calculations
  if (!conditions.some((rule) => rule.requiredWhen !== undefined)) {
    return { ...calculations, conditions }
  }
  return form.display?.requiredMark === 'optional'
    ? { ...calculations, conditions, marksOptional: true }
    : { ...calculations, conditions, requiredMarkClass: computeFormRequiredMarkClasses() }
}
