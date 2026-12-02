/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Inline JS source for a date range's two boxes, concatenated into the form
 * runtime IIFE, whose `form` local it reuses: the End box's earliest date
 * follows the Start box, so the browser's calendar offers no end before the
 * start. The server still refuses one, whatever the client sends.
 */
export const FORM_RUNTIME_DATE_PARTS_SCRIPT = `
  // ---- Date range: the end's earliest date follows the start ------------------
  form.addEventListener('input', function (event) {
    var start = event.target
    if (!start || start.getAttribute('data-date-part') !== 'start') return
    var end = form.querySelector('[name="' + start.getAttribute('data-answer-of') + '[end]"]')
    if (end) end.min = start.value
  })
`
