/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Inline JS source for answer recall, concatenated into the form runtime's
 * IIFE, whose `form`, `formName`, `isMultiStep` and `conditionValues()` it reuses.
 *
 * The server drew each `{{name}}` of a label, a help text or a step as a
 * `<span class="form-recall form-recall--name">` holding the answer as served
 * (`form-answer-recall.tsx`). As the respondent answers, each span inside the
 * form is refilled with the answer's TEXT: written through `textContent`, so
 * nothing typed is ever parsed as markup. A choice prints its option's label
 * (`config.recallOptions`), a list of them is joined by ", ", and an unanswered
 * field prints nothing, or the author's fallback (`{{name|fallback}}`), carried
 * as the hex of its UTF-8 bytes in the span's `form-recall-or-<hex>` class. A choice drawn by the design system posts through named
 * inputs it writes without an input event, so the form's mutations are watched
 * too; a span's own refill is not one of them.
 */
export const FORM_RUNTIME_RECALL_SCRIPT = `
  // ---- Answer recall -------------------------------------------------------------
  var recallOptions = config.recallOptions || {}
  function recallTextOf(name, values) {
    // A password is never recalled, whatever the page holds.
    var control = form.elements && form.elements.namedItem ? form.elements.namedItem(name) : null
    if (control && control.type === 'password') return ''
    var value = Object.prototype.hasOwnProperty.call(values, name) ? values[name] : undefined
    var labels = recallOptions && Object.prototype.hasOwnProperty.call(recallOptions, name) ? recallOptions[name] : {}
    return (Array.isArray(value) ? value : [value])
      .filter(function (entry) {
        var kind = typeof entry
        return (kind === 'string' && entry !== '') || kind === 'number' || kind === 'boolean'
      })
      .map(function (entry) {
        var key = String(entry)
        return Object.prototype.hasOwnProperty.call(labels, key) ? String(labels[key]) : key
      })
      .join(', ')
  }
  // A text with each {{name}} printed as the answer now given: the summary of a
  // one-question form writes its questions' labels with it.
  function recallInText(text) {
    if (text.indexOf('{{') < 0) return text
    var values = conditionValues()
    return text.replace(/\\{\\{\\s*([A-Za-z][A-Za-z0-9_-]*)\\s*(?:\\|([^{}|]*))?\\}\\}/g, function (_token, name, fallback) {
      return recallTextOf(name, values) || (fallback || '').trim()
    })
  }
  // The fallback a span's class carries as hex: none when the class holds no
  // whole bytes, or bytes that are not UTF-8 (a class the author wrote by hand).
  function recallFallbackOf(className) {
    var or = /(?:^| )form-recall-or-((?:[0-9a-f]{2})+)(?: |$)/.exec(className)
    try {
      return or ? decodeURIComponent(or[1].replace(/../g, '%$&')) : ''
    } catch (_malformed) {
      return ''
    }
  }
  function applyRecalls() {
    var spans = form.querySelectorAll('.form-recall')
    if (spans.length === 0) return
    var values = conditionValues()
    spans.forEach(function (span) {
      var named = /(?:^| )form-recall--([A-Za-z][A-Za-z0-9_-]*)/.exec(span.className)
      if (!named) return
      var text = recallTextOf(named[1], values) || recallFallbackOf(span.className)
      if (span.textContent !== text) span.textContent = text
    })
  }
  form.addEventListener('input', applyRecalls)
  form.addEventListener('change', applyRecalls)
  // A design-system choice (a multi-select's chips) writes its named inputs
  // without an input event: their coming and going is watched instead. A
  // multi-step form is watched even with no recall on its first step: a later
  // step's fragment may bring one.
  if ((isMultiStep || form.querySelector('.form-recall')) && typeof MutationObserver === 'function') {
    new MutationObserver(function (records) {
      var moved = records.some(function (record) {
        return !(record.target.closest && record.target.closest('.form-recall'))
      })
      if (moved) applyRecalls()
    }).observe(form, { childList: true, subtree: true, attributes: true, attributeFilter: ['value'] })
  }
`
