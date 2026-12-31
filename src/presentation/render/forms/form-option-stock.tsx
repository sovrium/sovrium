/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Options that run out (an option's `limit`), as the page draws them: what
 * each has left (« 3 left », with `showRemaining`) and, once none is left,
 * « Sold out » beside its label with its control disabled. A list control (a
 * Select, a set of choices) leaves a sold-out option out instead. The counts
 * are read for this render (`withOptionStock`); the server refuses a sold-out
 * choice whatever the page drew.
 */

import type { ReactElement } from 'react'

/** The note beside an option's label: what it has left, or that it is sold out. */
export function OptionStockNote({
  note,
}: {
  readonly note: string | undefined
}): ReactElement | undefined {
  if (note === undefined) return undefined
  return <span className="form-option-stock text-muted-foreground ms-2 text-sm">{note}</span>
}
