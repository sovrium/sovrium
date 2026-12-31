/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useCallback, useRef } from 'react'
import { waitForDropToSettle } from './wait-for-drop-to-settle'
import type { DropTargetRef } from './settled-drop-target'
import type { CancelDrop, DragEndEvent, UniqueIdentifier } from '@dnd-kit/core'

export interface SettledDrop {
  /** Handed to `<SettledDropTarget>`, which publishes dnd-kit's target into it. */
  readonly overIdRef: DropTargetRef
  /** `undefined` when the board does not settle — dnd-kit then drops at once. */
  readonly cancelDrop: CancelDrop | undefined
  readonly handleDragEnd: (event: DragEndEvent) => void
}

/**
 * Wire the drop path so the target a drop applies is the one that has SETTLED.
 *
 * `settle` is the whole switch, and it is armed for the TWO-AXIS board only.
 * The race it answers is not exclusive to swimlanes — a single-axis board can
 * outrun dnd-kit's drop resolution too, and the symptom there is a card that
 * springs back to the column it came from. But the contract of that board
 * (`APP-PAGES-KANBAN-007`) is a DOM that has moved the instant the drop
 * returns, which two more frames on its drop path would break.
 *
 * `cancelDrop` is dnd-kit's only AWAITED hook on the drop path. It exists to
 * let a board veto a drop, and returning `false` vetoes nothing — the wait is
 * the whole point, and it is what buys the collision chain its frames before
 * the target is read. See `settled-drop-target.tsx` for what that chain is.
 */
export function useSettledDrop(
  settle: boolean,
  onDragEnd: (event: DragEndEvent, overId: UniqueIdentifier | undefined) => void
): SettledDrop {
  const overIdRef = useRef<UniqueIdentifier | undefined>(undefined)

  const cancelDrop = useCallback<CancelDrop>(async () => {
    await waitForDropToSettle()
    return false
  }, [])

  const handleDragEnd = useCallback(
    (event: DragEndEvent) => onDragEnd(event, settle ? overIdRef.current : event.over?.id),
    [onDragEnd, settle]
  )

  return { overIdRef, cancelDrop: settle ? cancelDrop : undefined, handleDragEnd }
}
