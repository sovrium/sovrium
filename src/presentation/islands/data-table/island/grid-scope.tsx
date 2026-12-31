/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { GridCaptionContext, type GridCaption } from './grid-caption'
import { GridQueryKeyContext } from './grid-query-key'
import type { ReactElement, ReactNode } from 'react'

/** What the grid's view reads from around it: its caption, and its own query. */
export function GridScope({
  caption,
  queryKey,
  children,
}: {
  readonly caption: GridCaption | undefined
  readonly queryKey: readonly unknown[]
  readonly children: ReactNode
}): ReactElement {
  return (
    <GridCaptionContext.Provider value={caption}>
      <GridQueryKeyContext.Provider value={queryKey}>{children}</GridQueryKeyContext.Provider>
    </GridCaptionContext.Provider>
  )
}
