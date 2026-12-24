/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isAllowedHost } from '@/domain/models/app/automations/actions/browser/browser-host-service'
import type { AgentAction } from './agent-tools'
import type { BrowserPinnedTarget } from '@/application/ports/services/browser-driver'

/**
 * What a typing turn's elements, as found before anything is typed, may
 * receive: a credential only a single-line text field on a host it belongs
 * to, and a field holding a secret only the keys that send, move on or close.
 */

/** The keys a field holding a secret takes: they send, move on or close, and never change its value. */
const KEYS_ON_SECRET: ReadonlySet<string> = new Set(['Enter', 'Tab', 'Shift+Tab', 'Escape'])

/** Whether `key` may be pressed in a field holding a secret. */
export const keyAllowedOnSecret = (key: string): boolean => KEYS_ON_SECRET.has(key)

export const KEY_ON_SECRET_REFUSED =
  'in a field holding a secret, only Enter, Tab, Shift+Tab or Escape is pressed; this key was not, nor the rest of this turn'

/**
 * Whether the turn's last key lands in a field the turn types a credential
 * into, and is not one of the keys such a field takes. A key naming no
 * element lands where the last fill or tick of the turn left the focus.
 */
export const keyOnTypedField = (
  actions: readonly AgentAction[],
  pins: readonly { readonly call: number; readonly position: number }[],
  found: readonly BrowserPinnedTarget[]
): boolean => {
  const last = actions.at(-1)
  if (last?.tool !== 'browser_press' || keyAllowedOnSecret(last.key)) return false
  const elementOf = (call: number): number | undefined => {
    const position = pins.find((pin) => pin.call === call)?.position
    return position === undefined ? undefined : found[position]?.sameAs
  }
  const focusCall =
    last.target === undefined
      ? actions
          .slice(0, -1)
          .findLastIndex(
            (action) => action.tool === 'browser_fill' || action.tool === 'browser_check'
          )
      : actions.length - 1
  const landsOn = focusCall === -1 ? undefined : elementOf(focusCall)
  return actions.some(
    (action, call) =>
      action.tool === 'browser_fill' &&
      'credential' in action.fill &&
      landsOn !== undefined &&
      elementOf(call) === landsOn
  )
}

/**
 * The first credential of the turn its field may not receive: a field that is
 * not a single-line text field, or one on a host the credential does not
 * belong to. Decided on the elements as found, before anything is typed.
 */
export const misplacedCredential = (
  input: { readonly credentialHosts?: Readonly<Record<string, readonly string[]>> },
  actions: readonly AgentAction[],
  pins: readonly { readonly call: number; readonly position: number }[],
  found: readonly BrowserPinnedTarget[]
): { readonly call: number; readonly error: string } | undefined => {
  const refusals = actions.flatMap((action, call) => {
    if (action.tool !== 'browser_fill' || !('credential' in action.fill)) return []
    const name = action.fill.credential
    const position = pins.find((pin) => pin.call === call)?.position
    const error = fieldRefusal(
      name,
      position === undefined ? undefined : found[position],
      input.credentialHosts?.[name]
    )
    return error === undefined ? [] : [{ call, error }]
  })
  return refusals[0]
}

/** Why the credential `name` may not be typed into `field`, or `undefined`. */
const fieldRefusal = (
  name: string,
  field: BrowserPinnedTarget | undefined,
  hosts: readonly string[] | undefined
): string | undefined => {
  if (field === undefined || !field.singleLine) {
    return `${CREDENTIAL_REFUSED}: the credential \`${name}\` was not typed: its field is not a single-line text field`
  }
  const belongs =
    hosts === undefined ||
    (field.host !== undefined && isAllowedHost(`https://${field.host}/`, hosts))
  return belongs
    ? undefined
    : `${CREDENTIAL_REFUSED}: the credential \`${name}\` was not typed: it does not belong to ${field.host ?? 'the host of its field'}`
}

export const CREDENTIAL_REFUSED = 'credential_refused'
