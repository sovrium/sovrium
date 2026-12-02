/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { ShareWords } from './record-drawer-share'
import type { ReactElement } from 'react'

/** « Shared with you · {level} », under the sheet's title, for a reader a share names. */
export function SharedWithYou({
  words,
  level,
}: {
  readonly words: ShareWords
  readonly level: string
}): ReactElement {
  return (
    <p className="text-muted-foreground text-sm">
      {words.line.replace('{level}', words.levels[level] ?? level)}
    </p>
  )
}
