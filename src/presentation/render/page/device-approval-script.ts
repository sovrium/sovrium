/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { serializeJsonForScript } from '@/domain/kernel/sanitize/json-script-serialization'
import { DEVICE_ORGANIZATION_REFUSALS } from '@/domain/models/app/auth/device-approval-page-service'
import { beginPending } from '@/presentation/design/pending-state'
import { SPINNER_MARK } from '@/presentation/design/spinner-mark-markup'

/** The attribute the two answers carry what their press sends in. */
export const DEVICE_PRESS_ATTRIBUTE = 'data-device-press'

/** The attribute of the button that closes the page: where it leads when the tab stays. */
export const DEVICE_CLOSE_ATTRIBUTE = 'data-device-close'

/** The place over the answers where the page says why a press did nothing. */
export const DEVICE_REFUSAL_ID = 'device-refusal'

/** The card, whose content an answer replaces. */
export const DEVICE_CARD_ID = 'device-card'

/** What a press ends in. */
export const DEVICE_OUTCOMES = ['approved', 'denied', 'answered'] as const
export type DeviceOutcome = (typeof DEVICE_OUTCOMES)[number]

/** The id of the template holding the card of an outcome. */
export const outcomeIdOf = (outcome: string): string => `device-outcome-${outcome}`

/** What a press of the page sends, and what it says when it is refused. */
export interface DevicePress {
  readonly userCode: string
  /** Whether the answer sends the browser back to the program, which listens for it. */
  readonly returns: boolean
  /** Whether she picks where it works before she may approve. */
  readonly picks: boolean
  /** The one organisation it may work in, when she has nothing to pick. */
  readonly organization?: string | undefined
  /** Said of a request limited to something she cannot open. */
  readonly unreachable: string
  /** Said when the press did nothing, whatever the reason. */
  readonly failed: string
}

/**
 * Whether `address` is the program's own listener, on the computer the browser
 * runs on: the rule `isLoopbackRedirectUri` holds a request to, asked again of
 * the address an answer carries before the browser follows it.
 *
 * SELF-CONTAINED BY CONTRACT, as `beginPending` is: the script inlines this
 * body, so it refers to nothing declared outside it.
 */
export function leadsToListener(address: unknown): boolean {
  if (typeof address !== 'string') return false
  const found = /^http:\/\/(?:127\.0\.0\.1|\[::1\]):(\d{1,5})\/callback(?:\?[^#]*)?$/.exec(address)
  const port = Number(found?.[1])
  return port >= 1024 && port <= 65_535
}

/**
 * The page's own script: it sends one answer as JSON and draws what came of it
 * in the card. The answers are drawn disabled and wake here, for a press before
 * that would do nothing.
 *
 * A request that ended meanwhile, a person signed out, or one whose
 * organisations changed asks the page again: the server draws what is true.
 */
export const DEVICE_APPROVAL_SCRIPT = `(function () {
  var SPINNER_MARK = ${serializeJsonForScript(SPINNER_MARK)}
  var ORGANIZATION_REFUSALS = ${serializeJsonForScript(Object.values(DEVICE_ORGANIZATION_REFUSALS))}
  var beginPending = ${String(beginPending)}
  var leadsToListener = ${String(leadsToListener)}
  var close = document.querySelector('[${DEVICE_CLOSE_ATTRIBUTE}]')
  if (close) {
    close.addEventListener('click', function () {
      window.close()
      if (!window.closed) window.location.assign(close.getAttribute('${DEVICE_CLOSE_ATTRIBUTE}'))
    })
    close.disabled = false
  }
  var answers = document.querySelector('[${DEVICE_PRESS_ATTRIBUTE}]')
  if (!answers) return
  var press = JSON.parse(answers.getAttribute('${DEVICE_PRESS_ATTRIBUTE}'))
  var approve = answers.querySelector('button[value="approve"]')
  var deny = answers.querySelector('button[value="deny"]')
  var refusal = document.getElementById('${DEVICE_REFUSAL_ID}')
  var busy = false
  function chosen() {
    var picked = document.querySelector('input[type="radio"]:checked')
    return picked ? picked.value : press.organization
  }
  function wake() {
    if (busy) return
    deny.disabled = false
    approve.disabled = press.picks && !chosen()
  }
  function show(outcome) {
    var card = document.getElementById('${DEVICE_CARD_ID}')
    var drawn = document.getElementById('${outcomeIdOf('')}' + outcome)
    card.replaceChildren(drawn.content.cloneNode(true))
    var title = card.querySelector('h1')
    document.title = title.textContent
    title.focus()
  }
  function bodyOf(decision) {
    var body = { userCode: press.userCode }
    if (press.returns) body.decision = decision
    var organization = decision === 'approve' && chosen()
    if (organization) body.organization = organization
    return body
  }
  // What a refusal leaves: another page, or the words to say over the answers.
  function refused(status, answer) {
    var again = [401, 403].indexOf(status) !== -1 || answer.error === 'expired_token'
    if (again || ORGANIZATION_REFUSALS.indexOf(answer.error_description) !== -1) {
      window.location.reload()
      return ''
    }
    if (status === 400) {
      show('answered')
      return ''
    }
    return status === 404 ? press.unreachable : press.failed
  }
  async function send(decision, button, other) {
    if (busy) return
    refusal.textContent = ''
    var restore = beginPending(button, { spinner: SPINNER_MARK })
    if (!restore) return
    busy = true
    other.disabled = true
    var reason = ''
    try {
      var response = await fetch('/api/auth/device/' + (press.returns ? 'decide' : decision), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(bodyOf(decision)),
      })
      var answer = await response.json().catch(function () { return {} })
      if (response.ok && !press.returns) return show(decision === 'approve' ? 'approved' : 'denied')
      if (response.ok && leadsToListener(answer.redirectTo)) {
        return window.location.assign(answer.redirectTo)
      }
      reason = response.ok ? press.failed : refused(response.status, answer)
      if (!reason) return
    } catch (error) {
      reason = press.failed
    }
    busy = false
    restore()
    wake()
    refusal.textContent = reason
  }
  approve.addEventListener('click', function () { return send('approve', approve, deny) })
  deny.addEventListener('click', function () { return send('deny', deny, approve) })
  document.addEventListener('change', wake)
  // Shown again by the browser after an answer led away: the request may have ended.
  window.addEventListener('pageshow', function (event) {
    if (event.persisted) window.location.reload()
  })
  wake()
})()`
