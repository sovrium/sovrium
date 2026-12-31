/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A field's state as its conditions set it, as inline JS concatenated into the
 * form runtime after the conditions fragment, which calls it
 * (`applyConditionsOnce`).
 *
 * - `fieldWrapper(name, controls)` → the field's wrapper: its controls' own,
 *   else the wrapper naming the field (`data-field-for`), so a control drawn
 *   with no named input (a set of chips with nothing chosen) still answers.
 * - `setVisible(controls, visible, enabled, wrapper)` → shows or hides the
 *   wrapper, disables or enables the named controls, and marks the wrapper off
 *   (`data-field-off`) while the field is hidden or turned off. Every control an
 *   island draws reads that mark live (`useFieldTurnedOff`), so the runtime's
 *   switch is the one source of a field's state, whatever draws it.
 *
 * Relies on the surrounding IIFE's `form` and the conditions fragment's
 * `toggleAttr`, read at call time.
 */
export const FORM_RUNTIME_FIELD_STATE_SCRIPT = `
  // A field's wrapper: its controls', else the one naming it (a control drawn with no named input).
  function fieldWrapper(name, controls) {
    return (controls[0] && controls[0].closest('.form-field')) || form.querySelector('[data-field-for="' + name + '"]')
  }
  // A field off by its \`enabledWhen\` stays on screen with its value; its controls are disabled
  // like a hidden field's, so it is neither checked nor sent, and its wrapper is marked off for
  // the controls an island draws, which read that mark.
  function setVisible(controls, visible, enabled, wrapper) {
    var changed = false
    if (wrapper) {
      var wasHidden = wrapper.hasAttribute('data-condition-hidden')
      if (visible && wasHidden) {
        wrapper.removeAttribute('hidden')
        wrapper.removeAttribute('data-condition-hidden')
        changed = true
      } else if (!visible && !wasHidden) {
        wrapper.setAttribute('hidden', '')
        wrapper.setAttribute('data-condition-hidden', 'true')
        changed = true
      }
    }
    var off = !visible || enabled === false
    if (wrapper) toggleAttr(wrapper, 'data-field-off', off)
    controls.forEach(function (control) {
      if (control.disabled !== off) {
        control.disabled = off
        changed = true
      }
    })
    return changed
  }
`
