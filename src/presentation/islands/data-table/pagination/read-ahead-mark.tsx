/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useReadAhead } from '../../hooks/use-read-ahead'
import type { ReactElement } from 'react'

/**
 * Where a paged grid reads its next page ahead: an empty mark set just above
 * its pager, which comes into view with it (`hooks/use-read-ahead.ts`). None
 * when there is no page to read ahead.
 */
export function ReadAheadMark({
  read,
}: {
  readonly read: (() => void) | undefined
}): ReactElement | null {
  const ref = useReadAhead(read)
  return read === undefined ? null : (
    <span
      ref={ref}
      aria-hidden="true"
      className="block h-0"
    />
  )
}
