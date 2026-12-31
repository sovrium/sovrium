/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Inline JS source for the ranking questions of the standalone form runtime,
 * concatenated into the IIFE, whose `form` local it reuses.
 *
 * A ranking is server-rendered as a list whose items each carry the option's
 * hidden input and a Move up and a Move down button (`RankingInput` in
 * `form-field-elements-questions.tsx`), so the order posted is the order of
 * the items. A press moves the neighbour past the item (never the item, whose
 * button holds the focus), moves the focus to the item's other button first
 * when the one used can no longer move it, then numbers the list again and
 * disables the ends' buttons. A
 * move sets the ranking: it ticks the "Keep this order" box under the list, and
 * the question's polite status region says where the option landed, in the
 * words the page was served with (`data-ranking-status`), written last, once
 * the focus has settled, so a screen reader announcing the focus keeps it.
 *
 * Before anything is sent, a required ranking left as it is (unmoved and its
 * box unticked) and a required grid with a statement unanswered are refused as
 * one question each: one reason on the list or the grid, said once, and each
 * unanswered statement marked invalid on its own row (`refuseQuestions`).
 */
export const FORM_RUNTIME_RANKING_SCRIPT = `
  // ---- Rankings ------------------------------------------------------------------
  function settleRanking(list) {
    var items = list.querySelectorAll('[data-ranking-item]')
    items.forEach(function (item, index) {
      var position = item.querySelector('[data-ranking-position]')
      if (position) position.textContent = String(index + 1)
      var up = item.querySelector('[data-ranking-move="up"]')
      var down = item.querySelector('[data-ranking-move="down"]')
      if (up) up.disabled = index === 0
      if (down) down.disabled = index === items.length - 1
    })
  }
  function announceRankingMove(list, item) {
    var field = list.closest('.form-field')
    var keep = field && field.querySelector('[data-ranking-keep]')
    if (keep) keep.checked = true
    // A move changes the answer: what listens for changes (autosave, the save bar) hears it.
    if (keep) keep.dispatchEvent(new Event('change', { bubbles: true }))
    var status = field && field.querySelector('[data-ranking-status]')
    var label = item.querySelector('[data-ranking-label]')
    if (!status || !label) return
    var items = list.querySelectorAll('[data-ranking-item]')
    status.textContent = status
      .getAttribute('data-ranking-status')
      .split('{label}').join(label.textContent)
      .split('{position}').join(String(Array.prototype.indexOf.call(items, item) + 1))
      .split('{count}').join(String(items.length))
  }
  form.addEventListener('click', function (event) {
    var button = event.target && event.target.closest ? event.target.closest('[data-ranking-move]') : null
    if (!button || button.disabled) return
    var item = button.closest('[data-ranking-item]')
    var list = item && item.parentNode
    if (!list) return
    var up = button.getAttribute('data-ranking-move') === 'up'
    var neighbour = up ? item.previousElementSibling : item.nextElementSibling
    if (!neighbour) return
    // The neighbour moves, never the item holding the focused button, so the focus stays put.
    list.insertBefore(neighbour, up ? item.nextElementSibling : item)
    var atEnd = up ? !item.previousElementSibling : !item.nextElementSibling
    var other = item.querySelector('[data-ranking-move="' + (up ? 'down' : 'up') + '"]')
    // At an end the focus goes to the other button before the one pressed is disabled.
    if (atEnd && other) other.focus()
    settleRanking(list)
    // Written once the focus has settled, so announcing the focus does not drop the words.
    announceRankingMove(list, item)
  })
  // A required ranking left as it is, or a required grid with a statement
  // unanswered: one reason on the question, each unanswered statement marked,
  // in the order the page draws them.
  function rankingRefusal(list) {
    var keep = list.closest('.form-field').querySelector('[data-ranking-keep]')
    var input = list.querySelector('input[type="hidden"]')
    if (!input || input.disabled || (keep && keep.checked)) return null
    return [input, S['form.rankingUnset'] || 'Put these in your order, or tick Keep this order.']
  }
  function gridRefusal(grid) {
    var unanswered = []
    grid.querySelectorAll('[data-matrix-row]').forEach(function (row) {
      row.removeAttribute('aria-invalid')
      var input = row.querySelector('input')
      if (row.getAttribute('aria-required') !== 'true' || !input || input.disabled) return
      if (!row.querySelector('input:checked')) unanswered.push(row)
    })
    unanswered.forEach(function (row) { row.setAttribute('aria-invalid', 'true') })
    return unanswered.length === 0
      ? null
      : [unanswered[0].querySelector('input'), S['form.matrixUnanswered'] || 'Answer every row.']
  }
  function refuseQuestions(errors) {
    var first = null
    form.querySelectorAll('[data-ranking-list][aria-required="true"], .form-field-matrix').forEach(function (question) {
      var refusal = question.hasAttribute('data-ranking-list') ? rankingRefusal(question) : gridRefusal(question)
      if (!refusal) return
      showFieldError(refusal[0], refusal[1])
      errors.push({ name: answerNameOf(refusal[0]), message: refusal[1] })
      first = first || refusal[0]
    })
    return first
  }
`
