/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Inline JS source for a one-question form's progress bar, concatenated into
 * the one-question fragment, whose `oqState` and `getProgressBar` it reads:
 * the share of questions passed as `aria-valuenow` and the fill's width, and
 * the bar's words (`data-question-of`, "Question 2 of 4") as `aria-valuetext`.
 */
export const FORM_RUNTIME_ONE_QUESTION_PROGRESS_SCRIPT = `
  function updateProgress() {
    var bar = getProgressBar()
    if (!bar) return
    if (oqState.total === 0) {
      bar.setAttribute('aria-valuenow', '0')
      return
    }
    var pct = Math.round((oqState.current / oqState.total) * 100)
    if (pct < 0) pct = 0
    if (pct > 100) pct = 100
    bar.setAttribute('aria-valuenow', String(pct))
    var fill = bar.querySelector('[data-form-progress-fill]')
    if (fill) fill.style.width = pct + '%'
    var words = bar.getAttribute('data-question-of')
    if (words) {
      var at = Math.min(oqState.current + 1, oqState.total)
      var passed = Math.min(100, Math.floor((oqState.current * 100) / oqState.total))
      bar.setAttribute('aria-valuetext', words.replace('{current}', String(at)).replace('{total}', String(oqState.total)).replace('{percent}', String(passed)))
    }
  }
`
