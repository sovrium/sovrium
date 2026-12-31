/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { goesWhereWritten } from '@/domain/kernel/url/action-address-pin'

/**
 * The address a request of the action is sent to, for a caller whose own
 * failure path catches: an address nothing may be requested from is thrown, as
 * an unreachable server is, so the action fails and nothing is sent.
 *
 * An address with nothing left to fill — every button the server drew, whose
 * values it filled itself — is only checked: it stays on this site, or on the
 * site the config wrote (`goesWhereWritten`). One a row fills in the browser is
 * filled by `requestAddress`, each value as ONE value; that fill is loaded on
 * the first press that needs it, so no page carries it for a press that never
 * comes. The check itself waits for nothing: such a request leaves in the turn
 * of the press that asked for it.
 */
export async function sendableAddress(
  url: string,
  record: Record<string, unknown> | undefined
): Promise<string> {
  const address =
    record === undefined || !url.includes('$')
      ? goesWhereWritten(url) && url
      : (await import('./request-address-fill')).requestAddress(url, record)
  // Thrown bare: the caller's failure path says what the reader is told.
  if (typeof address !== 'string') throw new TypeError()
  return address
}

/**
 * The navigation rule (`recordDestination`) and its follower (`followRecord`),
 * loaded on the first press or the first row that needs them, so no page
 * carries them for a press that never comes.
 */
export const loadNavigationRule = () => import('./request-address-fill')

/**
 * Follow the navigation address `template`, filled from `record` under the one
 * navigation rule. `finish` may complete the judged address (a channel's
 * params) before it is followed. Resolves to whether the reader was sent
 * somewhere: a web address is followed in the browser, and a `mailto:` or `tel:`
 * address the config wrote is handed to her mail or phone program.
 */
export async function followRecordAddress(
  template: string,
  record: Readonly<Record<string, unknown>> | undefined,
  newTab?: boolean,
  finish?: (href: string) => Promise<string>
): Promise<boolean> {
  // A rule that could not be loaded follows nothing.
  const rule = await loadNavigationRule().catch(() => undefined)
  return (await rule?.followRecord(template, record, newTab, finish)) === true
}
