/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { serializeJsonForScript } from '@/domain/kernel/sanitize/json-script-serialization'
import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import {
  computeButtonDefaultClasses,
  buttonSlotAttributes,
} from '@/presentation/design/button-default-classes'
import type { SaveForLaterLabels } from './form-save-for-later-labels'
import type { Languages } from '@/domain/models/app/languages'

/**
 * The control's behaviour, shipped verbatim. It posts the answers typed so far
 * — the form's own values, read as the submit reads them — with the address to
 * `POST /api/forms/{name}/drafts`, and says whether the link went out. The
 * address input carries no `name`, so it never rides along with a submission.
 * The toggle says whether its panel is open (`aria-expanded`); an empty
 * address is refused in the browser and a failed save is an alert, both tied
 * to the field; once the link is sent the focus moves to the message.
 */
const SAVE_FOR_LATER_SCRIPT = `(function () {
  var root = document.currentScript && document.currentScript.parentNode
  var form = root && root.closest('form')
  if (!root || !form || root.hasAttribute('data-bound')) return
  root.setAttribute('data-bound', '')
  var cfg = JSON.parse(root.querySelector('script[data-save-later-config]').textContent || '{}')
  var panel = root.querySelector('[data-save-later-panel]')
  var email = root.querySelector('[data-save-later-email]')
  var error = root.querySelector('[data-save-later-error]')
  var status = root.querySelector('[data-save-later-status]')
  var toggle = root.querySelector('[data-save-later-open]')
  function answers() {
    var out = {}
    new FormData(form).forEach(function (value, key) {
      if (typeof value !== 'string') return
      if (Object.prototype.hasOwnProperty.call(out, key)) out[key] = [].concat(out[key], value)
      else out[key] = value
    })
    return out
  }
  // Where the respondent stands: the question on screen, or the active step.
  function step() {
    var question = form.querySelector('.form-question[data-question-active="true"]')
    if (question) return question.getAttribute('data-question-index') || undefined
    return form.getAttribute('data-active-step') || undefined
  }
  // A refusal is an alert on the address field, which it describes.
  function refuse(text) {
    error.textContent = text
    error.removeAttribute('hidden')
    email.setAttribute('aria-invalid', 'true')
    email.setAttribute('aria-describedby', error.id)
    email.focus()
  }
  function clearRefusal() {
    error.textContent = ''
    error.setAttribute('hidden', '')
    email.removeAttribute('aria-invalid')
    email.removeAttribute('aria-describedby')
  }
  toggle.addEventListener('click', function () {
    var opening = panel.hasAttribute('hidden')
    if (opening) panel.removeAttribute('hidden')
    else panel.setAttribute('hidden', '')
    toggle.setAttribute('aria-expanded', opening ? 'true' : 'false')
    if (opening) email.focus()
  })
  root.querySelector('[data-save-later-send]').addEventListener('click', function () {
    if (!email.value.trim()) return refuse(cfg.emailRequired)
    fetch('/api/forms/' + encodeURIComponent(cfg.formName) + '/drafts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ email: email.value, data: answers(), step: step() }),
    })
      .then(function (response) {
        if (!response.ok) return refuse(cfg.failed)
        clearRefusal()
        panel.setAttribute('hidden', '')
        toggle.setAttribute('aria-expanded', 'false')
        status.textContent = cfg.sent
        status.removeAttribute('hidden')
        // The focus follows the panel that closed, onto the words saying the link went out.
        status.focus()
      })
      .catch(function () {
        refuse(cfg.failed)
      })
  })
})()`

/** The address input and its send button, revealed by the action. */
function SaveForLaterPanel({
  inputId,
  labels,
}: {
  readonly inputId: string
  readonly labels: SaveForLaterLabels
}) {
  return (
    <div
      id={`${inputId}-panel`}
      className="flex flex-col gap-2 sm:flex-row sm:items-end"
      data-save-later-panel=""
      hidden
    >
      <label
        htmlFor={inputId}
        className="flex flex-col gap-1 text-sm"
      >
        {labels.email}
        <input
          id={inputId}
          type="email"
          autoComplete="email"
          data-save-later-email=""
        />
      </label>
      <button
        {...buttonSlotAttributes()}
        type="button"
        data-component-type="button"
        data-save-later-send=""
        className={computeButtonDefaultClasses({ variant: 'secondary' })}
      >
        {labels.send}
      </button>
    </div>
  )
}

/** The notice an expired, used or unknown resume link opens the form with — never which. */
export function ResumeUnavailableNotice({
  link,
  lang,
  languages,
}: {
  readonly link: { readonly unavailable?: boolean } | undefined
  readonly lang: string | undefined
  readonly languages: Languages | undefined
}) {
  if (link?.unavailable !== true) return undefined
  return (
    <p
      className="form-notice text-sm"
      role="status"
      data-form-notice="resume-unavailable"
    >
      {resolveInterpreterString('form.resumeUnavailable', lang, languages)}
    </p>
  )
}

/**
 * "Save and continue later", beside a single-page form's submit
 * (`saveAndResume.enabled`). It sits inside the `<form>` but submits nothing:
 * both its buttons are `type="button"` and its address input has no name.
 *
 * @cssPart form:save-for-later
 */
export function SaveForLater({
  formName,
  labels,
}: {
  readonly formName: string
  readonly labels: SaveForLaterLabels
}) {
  const config = serializeJsonForScript({
    formName,
    sent: labels.sent,
    failed: labels.failed,
    emailRequired: labels.emailRequired,
  })
  const inputId = `save-later-email-${formName}`
  return (
    <div
      className="form-save-later flex flex-col gap-2"
      data-form-save-later={formName}
    >
      <button
        {...buttonSlotAttributes()}
        type="button"
        data-component-type="button"
        data-save-later-open=""
        aria-expanded="false"
        aria-controls={`${inputId}-panel`}
        className={`${computeButtonDefaultClasses({ variant: 'secondary' })} w-full sm:w-auto sm:self-start`}
      >
        {labels.action}
      </button>
      <SaveForLaterPanel
        inputId={inputId}
        labels={labels}
      />
      <p
        id={`${inputId}-error`}
        role="alert"
        className="text-destructive text-sm"
        data-save-later-error=""
        hidden
      />
      <p
        className="text-sm"
        role="status"
        tabIndex={-1}
        data-save-later-status=""
        hidden
      />
      <script
        type="application/json"
        data-save-later-config=""
        dangerouslySetInnerHTML={{ __html: config }}
      />
      <script dangerouslySetInnerHTML={{ __html: SAVE_FOR_LATER_SCRIPT }} />
    </div>
  )
}
