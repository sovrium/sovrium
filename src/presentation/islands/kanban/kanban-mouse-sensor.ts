/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { MouseSensor } from '@dnd-kit/core'
import { getEventCoordinates } from '@dnd-kit/utilities'

/** The props dnd-kit constructs a mouse sensor with (`MouseSensorProps`, not re-exported). */
type MouseSensorProps = ConstructorParameters<typeof MouseSensor>[0]

/**
 * The members of dnd-kit's pointer sensor (6.3.1) that the `handleMove()` override below
 * reads. Its typings declare them `private`, so they are reached through this type — see
 * the class docstring.
 */
interface PointerSensorInternals {
  readonly props: MouseSensorProps
  readonly activated: boolean
}

type HandleMove = (this: PointerSensorInternals, event: Event) => void

/** Upstream's own `handleMove`, which the override below runs first. */
const upstreamHandleMove: HandleMove = Reflect.get(MouseSensor.prototype, 'handleMove')

/**
 * The board's mouse drag sensor — dnd-kit's `MouseSensor`, whose activating
 * move also MOVES the drag.
 *
 * ─── WHY THIS EXISTS AT ALL ────────────────────────────────────────────────
 *
 * A press that does not travel must stay a click: with no activation distance
 * the sensor took every mouse press as a drag, and dnd-kit swallows the click
 * that ends a drag, so a card's `onClick` never ran from the mouse. The board
 * therefore declares an activation `distance`.
 *
 * dnd-kit then STARTS the drag on the move that crosses that distance without
 * reporting the move itself. A pointer that travels in steps does not notice —
 * the next step moves the drag — but a pointer that jumps from the card to its
 * destination in ONE move (a quick flick, or an automated drag) starts a drag
 * at the card and drops it there, so the card never leaves its column.
 *
 * ─── HOW ──────────────────────────────────────────────────────────────────
 *
 * `handleMove` is overridden to run upstream's, then — when that very move is
 * the one that activated the drag — report the move's position as the drag's
 * first move. `handleMove` is `private` in dnd-kit's typings, so the override is
 * installed on the prototype with `Object.defineProperty` (upstream binds it
 * from the prototype in its constructor, so the override is the one listening).
 * It holds for `@dnd-kit/core` 6.3.1; if an upgrade renames `handleMove`,
 * `activated` or `props`, re-read upstream's pointer sensor. A renamed
 * `handleMove` makes `upstreamHandleMove` undefined and fails on the first
 * move, which the board's mouse-drag specs catch.
 */
export class KanbanMouseSensor extends MouseSensor {}

// `writable`, because upstream's constructor assigns the bound copy onto the instance
// (`this.handleMove = this.handleMove.bind(this)`), which a read-only prototype property refuses.
Object.defineProperty(KanbanMouseSensor.prototype, 'handleMove', {
  writable: true,
  value: function handleMove(this: PointerSensorInternals, event: Event): void {
    const wasActive = this.activated
    upstreamHandleMove.call(this, event)
    if (wasActive || !this.activated) return
    const coordinates = getEventCoordinates(event)
    if (coordinates) this.props.onMove(coordinates)
  },
})
