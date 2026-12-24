/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { FetchResult } from '../hooks/use-records-query'
import type { ViewStrings } from '../parts/view-states'
import type { ReactElement } from 'react'

/**
 * The line a timeline draws past the engine's bound: how many items it shows,
 * of the total the server counted ("Showing 500 of 2,400 items"), and, on a
 * page whose control narrows it, the sentence pointing there. One element, so
 * it reads as one sentence; nothing when every item is drawn.
 */
export function BoundLine(props: {
  readonly shown: number
  readonly read: FetchResult | undefined
  /** Its binding: bound to a channel, a control on the page narrows it. */
  readonly source: { readonly bindTo?: string } | undefined
  readonly strings: ViewStrings
}): ReactElement | undefined {
  const { shown, strings } = props
  const total = props.read?.total ?? 0
  if (total <= shown) return undefined
  const line = (strings?.['timeline.showing'] ?? 'Showing {shown} of {total} items')
    .replace('{shown}', shown.toLocaleString())
    .replace('{total}', total.toLocaleString())
  const narrow = strings?.['timeline.narrow'] ?? 'Narrow the filter to see the rest.'
  return (
    <p className="text-muted-foreground px-1 py-2 text-sm">
      {props.source?.bindTo === undefined ? line : `${line}. ${narrow}`}
    </p>
  )
}
