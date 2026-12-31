/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useCallback, useMemo, useRef, useState } from 'react'
import type { RefObject } from 'react'

/** How far in from a side edge, in px, a held card scrolls the board. */
const STRIP = 64

/** The most of the board one strip may take: a fifth, which is also dnd-kit's own share. */
const MOST = 0.2

export interface SideScroll {
  /** The element that scrolls sideways, on a board of either shape. */
  readonly boardRef: RefObject<HTMLDivElement | null>
  /** dnd-kit's `autoScroll`, whose threshold is a share of the element that scrolls. */
  readonly autoScroll: { readonly threshold: { readonly x: number; readonly y: number } }
  readonly onDragStart: () => void
}

/**
 * When a dragged card scrolls the board sideways: held within {@link STRIP} px of
 * a side edge. The strip is a width and not a share, because it has to stay
 * narrower than half an open column, so that a card held over the middle of one
 * that shows whole lands in it, and yet be wide enough for a finger on a phone.
 *
 * The board is measured as each drag starts, so a turned phone or a resized
 * window is right at the next drag. dnd-kit calls `onDragStart` in the batch that
 * starts the drag, so the new share is drawn with it and serves that same drag.
 */
export function useSideScroll(): SideScroll {
  const boardRef = useRef<HTMLDivElement>(null)
  const [side, setSide] = useState(MOST)
  const onDragStart = useCallback((): void => {
    const board = boardRef.current
    if (board) setSide(Math.min(MOST, STRIP / board.clientWidth))
  }, [])
  const autoScroll = useMemo(() => ({ threshold: { x: side, y: MOST } }), [side])
  return { boardRef, autoScroll, onDragStart }
}
