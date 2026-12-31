/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { destinationOf } from '@/domain/kernel/url/record-destination'
import { substituteRecordVars } from '@/domain/models/app/pages/substitute-record-vars'

/** A `url` button's address on one record, as the page receives it. */
export interface ResolvedButtonUrl {
  /** The finished address, empty when the button leads nowhere on this record. */
  readonly url: string
  /** The record holds an address on another site: it opens in a new tab. */
  readonly opensApart?: true
}

/**
 * The address a `url` button opens on one record: each `$record.<field>` in
 * its `url` replaced by that field's value on `record`, under the one rule
 * every navigation follows (`destinationOf`).
 *
 * A value placed INSIDE the address is one value of it — one path segment, one
 * query value — so a reference such as `Dossier Martin & fils` cannot break out
 * of its query parameter or path segment. A token that is the WHOLE `url` is
 * the address itself, so a `url` field can hold the destination: a page of the
 * app, or an address on another site, which opens apart from the app. An
 * address that leads nowhere is the empty string, and the button opens nothing.
 *
 * `record` is the record as its reader may read it: a field she may not read
 * is absent from it, so its token resolves to the empty string.
 *
 * Run where the record is finished for its reader, on the server: taking a
 * field out of a template for her is `button-url-redaction-service.ts`. A
 * button filled in the browser asks the same rule at the press, on every
 * surface that draws one: a grid, a record sheet and an edit form.
 */
export const resolveButtonUrl = (
  template: string,
  record: Readonly<Record<string, unknown>>
): ResolvedButtonUrl => {
  const to = destinationOf(template, (part, encode) => substituteRecordVars(part, record, encode))
  return { url: to?.href ?? '', ...(to?.apart && { opensApart: true as const }) }
}
