/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { fillActionUrl, mapStringsFillingAddresses } from '@/domain/kernel/url/action-url'
import { destinationOf, type RecordDestination } from '@/domain/kernel/url/record-destination'
import {
  substituteRecordVars,
  substituteScopedVars,
} from '@/domain/models/app/pages/substitute-record-vars'
import { followDestination } from './follow-address'
import { followContact } from './follow-contact'

/**
 * The address a request of the action is sent to: its `url` with the row's
 * `$record.<field>` values filled in, each as ONE value (`fillActionUrl`), on
 * the site the config wrote. `undefined` when a value cannot stay one value or
 * the address names a site the config did not: nothing is requested, and the
 * action fails as a failed request does.
 */
export function requestAddress(
  url: string,
  record: Record<string, unknown> | undefined
): string | undefined {
  return fillActionUrl(url, (part, encode) =>
    record === undefined ? part : substituteRecordVars(part, record, encode)
  )
}

/**
 * Where a navigation of the action sends its reader: its address with the row's
 * `$record.<field>` values filled in under the one navigation rule
 * (`destinationOf`). `undefined` when it leads nowhere: nothing is followed, and
 * a row drawn as a link holds no link.
 */
export function recordDestination(
  template: string,
  record: Readonly<Record<string, unknown>> | undefined
): RecordDestination | undefined {
  return destinationOf(
    template,
    (part, encode) => (record === undefined ? part : substituteRecordVars(part, record, encode)),
    typeof location === 'undefined' ? {} : { site: location.origin }
  )
}

/**
 * Where a navigation address a drawer `repeat` copy carries sends its reader:
 * its tokens filled from the copy's scopes (`$record.`, and the name a repeat
 * gives its element) under the one navigation rule. `''` when it leads nowhere,
 * so the press goes nowhere.
 */
export function scopedDestinationHref(
  template: string,
  scopes: Readonly<Record<string, Readonly<Record<string, unknown>>>>
): string {
  return (
    destinationOf(
      template,
      (part, encode) => substituteScopedVars(part, scopes, encode),
      typeof location === 'undefined' ? {} : { site: location.origin }
    )?.href ?? ''
  )
}

/**
 * A button's action a drawer `repeat` copy carries (`data-action-config`), its
 * tokens filled from the copy's scopes the way the server fills an action for a
 * record (`mapStringsFillingAddresses`): every string a value, a request
 * address taking it as one encoded part, a navigating `url` the destination the
 * navigation rule gives it. `''` when the action does not parse, so a press does
 * nothing.
 */
export function scopedActionConfig(
  source: string,
  scopes: Readonly<Record<string, Readonly<Record<string, unknown>>>>
): string {
  try {
    return JSON.stringify(
      mapStringsFillingAddresses(JSON.parse(source) as unknown, (part, encode) =>
        substituteScopedVars(part, scopes, encode)
      )
    )
  } catch {
    return ''
  }
}

/**
 * Follow where `template`, filled from `record`, sends its reader. `finish` may
 * complete the judged address (a channel's params) before it is followed. A web
 * address is followed in the browser (`followDestination`), in a new tab when
 * it opens apart from the app or `newTab` asks for one; a `mailto:` or `tel:`
 * address the config wrote is handed to the reader's mail or phone program
 * (`followContact`). Resolves to whether she was sent somewhere.
 */
export async function followRecord(
  template: string,
  record: Readonly<Record<string, unknown>> | undefined,
  newTab?: boolean,
  finish?: (href: string) => Promise<string>
): Promise<boolean> {
  const judged = recordDestination(template, record)
  const to =
    judged === undefined || finish === undefined
      ? judged
      : { ...judged, href: await finish(judged.href) }
  return followDestination(to, newTab) || followContact(to?.href)
}
