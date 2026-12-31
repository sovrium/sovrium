/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The guard over a record sheet's ways out: with nothing edited a way out is
 * taken at once; with an unsaved edit it is held until the reader answers
 * « Discard changes? » (`record-drawer-discard-guard.tsx` draws the question).
 */

import { useCallback, useState } from 'react'

/** A way out of the sheet the guard may hold until the reader answers. */
type Leave = () => void

/** The sheet's guard, whether it is asking, and the two answers. */
export interface DiscardGuard {
  /** Take `leave` at once, or ask first when the sheet holds an edit. */
  readonly guard: (leave: Leave) => void
  readonly asking: boolean
  readonly keep: () => void
  readonly discard: () => void
}

/** The guard over a sheet's ways out; `dirty` is whether it holds an unsaved edit. */
export function useDiscardGuard(dirty: boolean): DiscardGuard {
  const [held, setHeld] = useState<{ readonly leave: Leave } | undefined>()
  const guard = useCallback(
    (leave: Leave) => {
      if (dirty) setHeld({ leave })
      else leave()
    },
    [dirty]
  )
  const keep = useCallback(() => setHeld(undefined), [])
  const discard = useCallback(() => {
    setHeld(undefined)
    held?.leave()
  }, [held])
  return { guard, asking: held !== undefined, keep, discard }
}
