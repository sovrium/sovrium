/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { SCOPED_VAR_CHAIN_SOURCE } from '@/domain/models/app/pages/substitute-record-vars'
import { FORM_CONFIG_READ_MARK, FORM_RUNTIME_MARK } from '@/presentation/design/runtime-ready-marks'
import { FORM_RUNTIME_AUDIO_RECORDER_SCRIPT } from './form-runtime-audio-recorder'
import { FORM_RUNTIME_COLOUR_SCRIPT } from './form-runtime-colour'
import {
  FORM_RUNTIME_CONDITION_EVALUATOR_SCRIPT,
  FORM_RUNTIME_CONDITIONS_SCRIPT,
} from './form-runtime-conditions'
import { FORM_RUNTIME_DATE_PARTS_SCRIPT } from './form-runtime-date-parts'
import { FORM_RUNTIME_EDIT_LINK_SCRIPT } from './form-runtime-edit-link'
import { FORM_RUNTIME_EMBED_SCRIPT } from './form-runtime-embed'
import { FORM_RUNTIME_FIELD_ERRORS_SCRIPT } from './form-runtime-field-errors'
import { FORM_RUNTIME_FIELD_STATE_SCRIPT } from './form-runtime-field-state'
import { FORM_RUNTIME_FILE_HANDLERS_SCRIPT } from './form-runtime-file-handlers'
import { FORM_RUNTIME_MASK_SCRIPT } from './form-runtime-mask'
import { FORM_RUNTIME_MULTI_STEP_SCRIPT } from './form-runtime-multi-step'
import { FORM_RUNTIME_NOTICE_SCRIPT } from './form-runtime-notice'
import { FORM_RUNTIME_ONE_QUESTION_SCRIPT } from './form-runtime-one-question'
import { FORM_RUNTIME_OPTIONS_SCRIPT } from './form-runtime-options'
import { FORM_RUNTIME_OTHER_SCRIPT } from './form-runtime-other'
import { FORM_RUNTIME_PENDING_SCRIPT } from './form-runtime-pending'
import { FORM_RUNTIME_PLACE_SCRIPT } from './form-runtime-place'
import { FORM_RUNTIME_QUIZ_SCRIPT } from './form-runtime-quiz'
import { FORM_RUNTIME_RANKING_SCRIPT } from './form-runtime-ranking'
import { FORM_RUNTIME_RATING_SCRIPT } from './form-runtime-rating'
import { FORM_RUNTIME_RECALL_SCRIPT } from './form-runtime-recall'
import { FORM_RUNTIME_RECORD_WRITTEN_SCRIPT } from './form-runtime-record-written'
import { FORM_RUNTIME_REPEAT_SCRIPT } from './form-runtime-repeat'
import { FORM_RUNTIME_REVIEW_SCRIPT } from './form-runtime-review'
import { FORM_RUNTIME_SAVE_BAR_SCRIPT } from './form-runtime-save-bar'
import { FORM_RUNTIME_STEP_END_SCRIPT } from './form-runtime-step-end'
import { FORM_RUNTIME_SUBMIT_SCRIPT } from './form-runtime-submit'
import { FORM_RUNTIME_SUCCESS_ADDRESS_SCRIPT } from './form-runtime-success-address'
import { FORM_RUNTIME_SUCCESS_PAGE_SCRIPT } from './form-runtime-success-page'
import { FORM_RUNTIME_TIMER_SCRIPT } from './form-runtime-timer'

/**
 * How long a redirect to ANOTHER site waits when its success carries a toast,
 * so the toast can be read on the form's page: the other site cannot show it.
 * The engine's figure, not the config's. Every other redirect leaves at once.
 */
const OFF_SITE_TOAST_REDIRECT_MS = 2000

/**
 * Inline runtime. Wrapped in an IIFE so it neither leaks identifiers nor
 * collides with any host-page globals when the form is embedded. Uses
 * only ECMAScript features supported by every evergreen browser. Compact on
 * purpose: it ships verbatim on every form page (~1.5 KB gzipped).
 *
 * Because the string ships to the browser verbatim, its inline comments
 * describe behavior only and carry no internal spec ids — those belong in
 * TypeScript comments like this one, which the build strips. The mapping
 * lives here instead: the `$record.<column>` interpolation covered below
 * is specified by a forms spec, and the "unresolved refs collapse to the
 * empty string" rule by a forms spec.
 */
export const FORM_RUNTIME_SCRIPT = `(function () {
  // Prefer the config and form beside THIS script's config, never the page's first one: a
  // single copy of the runtime serves the page and binds each form whose config it has not read.
  function bindForm(configEl) {
  configEl.setAttribute('${FORM_CONFIG_READ_MARK}', '')
  var scope = configEl.parentNode || document
  var config
  try {
    config = JSON.parse(configEl.textContent || '{}')
  } catch (_err) {
    return
  }
  var formName = config.formName
  if (!formName) return
  var sel = 'form[data-form-name="' + formName + '"]', form = scope.querySelector(sel) || document.querySelector(sel)
  if (!form || form.hasAttribute('${FORM_RUNTIME_MARK}')) return // bind once, however often this runs
  form.setAttribute('${FORM_RUNTIME_MARK}', '')
  // The runtime owns validation; set here, not in the markup, so no-JS keeps native tooltips.
  form.setAttribute('novalidate', '')
  // The runtime's own messages in the page language, resolved on the server;
  // absent where they read as the English written here.
  var S = config.strings || {}
  var FAILED = S['form.submissionFailed'] || 'Submission failed.'
  var SENT = S['form.submitted'] || 'Submitted.', onSuccess = config.onSuccess || { type: 'toast', message: SENT }
  var onError = config.onError || { type: 'toast', message: FAILED }
  var stepIds = Array.isArray(config.stepIds) ? config.stepIds : []
  var isMultiStep = config.multiStep === true && stepIds.length > 0
  var isOneQuestion = config.oneQuestion === true
  // Single source of truth for the named-inputs selector.
  var INPUT_SELECTOR = 'input[name], textarea[name], select[name]'
  function namedInputs() {
    return form.querySelectorAll(INPUT_SELECTOR)
  }
  // The one null-guarded removal every cleanup site shares.
  function removeIfPresent(el) {
    if (el && el.parentNode) el.parentNode.removeChild(el)
  }
  var initialValues = collectInitialValues(form)
${FORM_RUNTIME_MULTI_STEP_SCRIPT}
${FORM_RUNTIME_REVIEW_SCRIPT}
${FORM_RUNTIME_ONE_QUESTION_SCRIPT}
${FORM_RUNTIME_CONDITION_EVALUATOR_SCRIPT}${FORM_RUNTIME_OPTIONS_SCRIPT}
${FORM_RUNTIME_CONDITIONS_SCRIPT}${FORM_RUNTIME_FIELD_STATE_SCRIPT}${FORM_RUNTIME_STEP_END_SCRIPT}
${FORM_RUNTIME_FIELD_ERRORS_SCRIPT}${FORM_RUNTIME_EDIT_LINK_SCRIPT}${FORM_RUNTIME_PENDING_SCRIPT}${FORM_RUNTIME_NOTICE_SCRIPT}
  function validateForm() {
    var inputs = namedInputs()
    var firstError = null
    var errors = []
    for (var i = 0; i < inputs.length; i++) {
      var input = inputs[i]
      // A grid's statements and a ranking are refused as one question below.
      if (input.type === 'hidden' || input.hasAttribute('data-answer-of')) continue
      input.setCustomValidity('')
      var msg = invalidMessageOf(input)
      if (msg !== null) {
        showFieldError(input, msg)
        errors.push({ name: input.name, message: msg })
        if (!firstError) firstError = input
      }
    }
    var question = refuseQuestions(errors)
    var place = refusePlaces(errors)
    var richText = refuseRichText(errors)
    return { ok: errors.length === 0, errors: errors, firstError: firstError || question || place || richText }
  }

  // ---- Banner / Toast UI -----------------------------------------------------
  // Three near-identical "remove old, create div, set attrs, insert" blocks
  // collapsed into one helper. Saves ~30 lines, removes a class of bug
  // where one site forgets to remove the previous instance and stacks
  // them on retry.
  function renderBanner(opts) {
    removeIfPresent(form.parentNode && form.parentNode.querySelector(opts.selector))
    var box = document.createElement('div')
    box.setAttribute(opts.attr, formName)
    box.setAttribute('role', opts.role)
    box.className = opts.className
    box.textContent = opts.message
    form.parentNode.insertBefore(box, form)
  }
  function renderOnError(message) {
    // An answer with no words is one the page has already shown.
    if (message === '') return
    var msg = message || onError.message || FAILED
    if (onError.type === 'message' || onError.type === 'errorPage') {
      renderBanner({
        selector: '[data-form-error-message]',
        attr: 'data-form-error-message',
        role: 'alert',
        className: 'form-error-banner ' + (form.getAttribute('data-summary-class') || ''),
        message: msg,
      })
    } else {
      renderToast(msg, onError.variant || 'error')
    }
  }

  // ---- onSuccess interpolation ----------------------------------------------
  // Substitutes the submit-time template variables against the submission
  // response: \`$submission.id\` (ledger row), \`$record.id\` (bound row),
  // \`$record.<column>\` (any submitter-supplied bound-table column), and
  // \`$form.<field>\` (what was typed), each a dotted path into an object where
  // it holds one; unresolved refs collapse to ''. With \`encode\` (URL contexts)
  // each substituted VALUE is percent-encoded so a value like an email's \`@\`
  // rides safely in a query string; the template text is untouched. The grammar
  // is the shared reader's source: a \`|\` chain picks the first non-empty token,
  // and a backslash directly before a token prints the token itself.
  var TOKEN_CHAIN = /${SCOPED_VAR_CHAIN_SOURCE}/g
  var LEADS_OFF_SITE = /^[\\/\\\\]{2}/
  function interpolate(template, response, encode) {
    if (typeof template !== 'string') return ''
    var record = Object.assign({}, response.record || {}, { id: response.linkedRecordId })
    var scopes = { submission: { id: response.submissionId }, record: record, form: response.form }
    function scopeOf(ns) {
      return Object.prototype.hasOwnProperty.call(scopes, ns) ? scopes[ns] : undefined
    }
    function read(v, p) {
      if (v === undefined || v === null) return ''
      return !p.length || typeof v !== 'object' ? [String(v)].concat(p).join('.') : read(v[p[0]], p.slice(1))
    }
    var out = template.replace(TOKEN_CHAIN, function (m, escaped, ns) {
      if (escaped !== undefined) return scopeOf(escaped) ? m.slice(1) : m
      var scope = scopeOf(ns)
      if (!scope) return m
      var picked = m
        .split('|')
        .map(function (token) {
          return read(scope, token.slice(ns.length + 2).replace(/[.]raw$/, '').split('.'))
        })
        .filter(function (s) {
          return s.length > 0
        })[0] || ''
      return encode ? encodeURIComponent(picked) : picked
    })
    // An empty value must not join two of the template's slashes into an
    // address on another site (\`/$record.a/$record.b\` with no \`a\`): such a
    // result goes to this site's home page instead.
    return encode && LEADS_OFF_SITE.test(out) ? '/' : out
  }

  // ---- onSuccess UI ----------------------------------------------------------
${FORM_RUNTIME_SUCCESS_PAGE_SCRIPT}${FORM_RUNTIME_SUCCESS_ADDRESS_SCRIPT}
  function applyReset(response, force) {
    // indexOf on the source array, not a lookup object: a field named
    // "__proto__" or "hasOwnProperty" would collide with Object.prototype.
    var preserve = onSuccess.preserveFields || []
    var inputs = namedInputs()
    inputs.forEach(function (input) {
      if (input.type === 'hidden') return
      if (preserve.indexOf(input.name) >= 0) return
      if (input.type === 'checkbox' || input.type === 'radio') {
        input.checked = false
      } else {
        input.value = initialValues[input.name] || ''
      }
    })
    // Multi-step: the DOM holds only the active step, so clearing the inputs
    // above is not enough — the flow itself has to rewind to step 1, and the
    // server-side draft has to stop prefilling later steps with the answers
    // just submitted. \`showStep\` does both; \`preserve\` is what survives.
    // The design system's controls (a Select, a date picker) read back what was written.
    form.dispatchEvent(new Event('sovrium:values-reset'))
    applyConditions()
    paintRatings()
    if (isMultiStep) showStep(0, preserve)
    if (!force && onSuccess.message) renderToast(onSuccess.message, 'success')
  }

  function applyOnSuccess(response) {
    // The page hears that an answer was accepted (an embedding site's frame relays it).
    var ending = config.endings ? config.endings.indexOf(onSuccess) + 1 : 0
    document.dispatchEvent(new CustomEvent('sovrium:form-accepted', { detail: ending > 0 ? { form: formName, ending: ending } : { form: formName } }))
    var type = onSuccess.type || 'toast'
    // A sent multi-step form has no step left to count, unless it rewinds.
    if (isMultiStep && type !== 'reset') removeIfPresent(getProgressEl())
    if (type === 'successPage') {
      renderSuccessPage(response)
      return
    }
    if (type === 'redirect') {
      // The answers filled in, then held to the site its author wrote.
      var url = successAddress(onSuccess.url || '/', interpolate(onSuccess.url || '/', response, true))
      // Another site cannot show the toast beside it, so it is read here first.
      var offSite = new URL(url, window.location.href).origin !== window.location.origin
      if (offSite && onSuccess.toast && onSuccess.toast.message) {
        window.setTimeout(function () {
          window.location.assign(url)
        }, ${OFF_SITE_TOAST_REDIRECT_MS})
      } else {
        goTo(url)
      }
      return
    }
    if (type === 'reset') {
      applyReset(response, false)
      return
    }
    if (type === 'message') {
      renderBanner({
        selector: '[data-form-success-message]',
        attr: 'data-form-success-message',
        role: 'status',
        className: 'form-success-banner',
        message: interpolate(printedMessage || onSuccess.message || SENT, response),
      })
      return
    }
    // Default: toast
    renderToast(
      interpolate(printedMessage || onSuccess.message || SENT, response),
      onSuccess.variant || 'success'
    )
  }

  // ---- File-input handling (sliced into form-runtime-file-handlers.ts) ----
${FORM_RUNTIME_FILE_HANDLERS_SCRIPT}
${FORM_RUNTIME_AUDIO_RECORDER_SCRIPT}
${FORM_RUNTIME_EMBED_SCRIPT}${FORM_RUNTIME_MASK_SCRIPT}${FORM_RUNTIME_DATE_PARTS_SCRIPT}${FORM_RUNTIME_PLACE_SCRIPT}${FORM_RUNTIME_RATING_SCRIPT}${FORM_RUNTIME_OTHER_SCRIPT}${FORM_RUNTIME_RANKING_SCRIPT}${FORM_RUNTIME_RECALL_SCRIPT}${FORM_RUNTIME_COLOUR_SCRIPT}${FORM_RUNTIME_REPEAT_SCRIPT}${FORM_RUNTIME_RECORD_WRITTEN_SCRIPT}${FORM_RUNTIME_SAVE_BAR_SCRIPT}
  // ---- Submit interception ---------------------------------------------------
  function collectInitialValues(formEl) {
    var snapshot = {}
    var inputs = formEl.querySelectorAll(INPUT_SELECTOR)
    inputs.forEach(function (input) {
      if (input.type === 'hidden') return
      if (snapshot[input.name] === undefined) snapshot[input.name] = input.defaultValue || ''
    })
    return snapshot
  }

${FORM_RUNTIME_SUBMIT_SCRIPT}${FORM_RUNTIME_TIMER_SCRIPT}${FORM_RUNTIME_QUIZ_SCRIPT}}
  // Every config not read yet: the page's forms at load, then, through one observer per
  // page, a dialog's or a panel's as its markup is inserted, before a click can reach it.
  var unread = 'script[data-form-config]:not([${FORM_CONFIG_READ_MARK}])'
  function bindWithin(root) {
    if (root.matches && root.matches(unread)) return bindForm(root)
    var configs = root.querySelectorAll ? root.querySelectorAll(unread) : []
    for (var c = 0; c < configs.length; c++) bindForm(configs[c])
  }
  bindWithin(document)
  if (window.__sovriumFormWatch) return
  window.__sovriumFormWatch = new MutationObserver(function (records) {
    records.forEach(function (record) { record.addedNodes.forEach(bindWithin) })
  })
  window.__sovriumFormWatch.observe(document.documentElement, { childList: true, subtree: true })
})()`
