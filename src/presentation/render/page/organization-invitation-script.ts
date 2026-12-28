/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { serializeJsonForScript } from '@/domain/kernel/sanitize/json-script-serialization'
import { beginPending } from '@/presentation/design/pending-state'
import { SPINNER_MARK } from '@/presentation/design/spinner-mark-markup'

/** The attribute a form of the page carries what its press sends in. */
export const INVITATION_PRESS_ATTRIBUTE = 'data-invitation-press'

/** The place under the button where the page says a press did nothing. */
export const INVITATION_REFUSAL_ID = 'invitation-refusal'

/** The fields a person with no account fills in, by id. */
export const INVITATION_FIELDS = {
  name: 'name',
  password: 'password',
  confirmation: 'confirm-password',
} as const

/** The id of the place under a field where the page says why it is refused. */
export const refusalIdOf = (field: string): string => `${field}-refusal`

/** What the one button of the page sends, and what it says when it is refused. */
export interface InvitationPress {
  readonly url: string
  readonly body: Readonly<Record<string, string>>
  /** Where the press leads, an address of this site; absent, the page is asked again. */
  readonly goesTo?: string
  /** Said when the press did nothing, whatever the reason. */
  readonly failed: string
  /** For the form that opens an account: the length of a password, and each refusal's words. */
  readonly password?: {
    readonly min: number
    readonly max: number
    readonly tooShort: string
    readonly tooLong: string
    readonly differs: string
    /** The words of a password the server refused, by its code. */
    readonly refused: Readonly<Record<string, string>>
  }
}

/**
 * The page's own script: it sends the press as JSON, never through the form,
 * so nothing typed can reach the address. Its button is drawn disabled and
 * wakes here: a press before that would do nothing.
 *
 * An invitation that ended since the page was drawn, an address that has an
 * account by now, or a person signed out meanwhile asks the page again: the
 * server draws the view that is true. Somebody who belongs to the organisation
 * already is led where a joining leads.
 */
export const ORGANIZATION_INVITATION_SCRIPT = `(function () {
  var SPINNER_MARK = ${serializeJsonForScript(SPINNER_MARK)}
  var beginPending = ${String(beginPending)}
  var form = document.querySelector('form[${INVITATION_PRESS_ATTRIBUTE}]')
  if (!form) return
  var press = JSON.parse(form.getAttribute('${INVITATION_PRESS_ATTRIBUTE}'))
  var button = form.querySelector('button[type="submit"]')
  var refusal = document.getElementById('${INVITATION_REFUSAL_ID}')
  var name = document.getElementById('${INVITATION_FIELDS.name}')
  var password = document.getElementById('${INVITATION_FIELDS.password}')
  var confirmation = document.getElementById('${INVITATION_FIELDS.confirmation}')
  function say(field, reason) {
    var place = document.getElementById(field.id + '${refusalIdOf('')}')
    place.textContent = reason
    if (!reason) {
      field.removeAttribute('aria-invalid')
      field.removeAttribute('aria-describedby')
      return
    }
    field.setAttribute('aria-invalid', 'true')
    field.setAttribute('aria-describedby', place.id)
    field.focus()
  }
  function refusedPassword() {
    var rules = press.password
    var length = password.value.length
    var reason = length < rules.min ? rules.tooShort : length > rules.max ? rules.tooLong : ''
    var differs = !reason && password.value !== confirmation.value ? rules.differs : ''
    say(password, reason)
    say(confirmation, differs)
    return Boolean(reason || differs)
  }
  function leave(address) {
    if (address) window.location.assign(address)
    else window.location.reload()
  }
  ;[password, confirmation].forEach(function (field) {
    if (field) field.addEventListener('input', function () { say(field, '') })
  })
  form.addEventListener('submit', async function (event) {
    event.preventDefault()
    if (button.getAttribute('data-pending') === 'true') return
    refusal.textContent = ''
    if (password && refusedPassword()) return
    var body = Object.assign({}, press.body)
    if (password) {
      body.password = password.value
      if (name.value.trim()) body.name = name.value.trim()
    }
    var restore = beginPending(button, { spinner: SPINNER_MARK })
    if (!restore) return
    try {
      var response = await fetch(press.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(body),
      })
      if (response.ok) return leave(press.goesTo)
      var answer = await response.json().catch(function () { return {} })
      if (answer.reason === 'already-member') return leave(press.goesTo)
      if ([401, 404, 409].indexOf(response.status) !== -1) return leave()
      var reason = press.password && press.password.refused[answer.code]
      restore()
      if (reason) say(password, reason)
      else refusal.textContent = press.failed
    } catch (error) {
      restore()
      refusal.textContent = press.failed
    }
  })
  button.disabled = false
})()`
