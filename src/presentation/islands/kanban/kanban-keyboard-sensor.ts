/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { KeyboardSensor } from '@dnd-kit/core'
import type { KeyboardSensorProps } from '@dnd-kit/core'

/**
 * The members of dnd-kit's `KeyboardSensor` (6.3.1) that the `attach()` override below
 * reads. Its typings declare them `private`, so they are reached through this type — see the
 * class docstring for why, and for what an upgrade that renames them would do.
 */
interface KeyboardSensorInternals {
  readonly props: KeyboardSensorProps
  readonly listeners: { add: (name: string, handler: (event: Event) => void) => void }
  readonly windowListeners: { add: (name: string, handler: () => void) => void }
  readonly handleStart: () => void
  readonly handleKeyDown: (event: Event) => void
  readonly handleCancel: () => void
}

/**
 * The board's keyboard drag sensor — dnd-kit's `KeyboardSensor`, minus the
 * deferred listener attachment that loses the FIRST arrow key, and minus its
 * scroll-instead-of-move branch.
 *
 * ─── WHY THIS EXISTS AT ALL ────────────────────────────────────────────────
 *
 * Upstream's `attach()` reads:
 *
 * ```js
 * setTimeout(() => this.listeners.add(EventName.Keydown, this.handleKeyDown))
 * ```
 *
 * The defer is there for a real reason — the activating `Space` is still
 * bubbling toward the document when the sensor is constructed, so a listener
 * added synchronously would see that very keystroke and immediately end the
 * drag it just started. The cost is a window, one macrotask wide, in which the
 * sensor is deaf: any key pressed inside it is dropped on the floor.
 *
 * MEASURED, 10 identical runs of the SC 2.5.7 sequence (focus, `Space`,
 * `ArrowDown`, `Space`) against a two-axis board: **4 of 10** wrote the lane
 * field. Every run started a drag and ended one, but in 6 of them `over` at
 * drag end was still the cell the card started in, because the `ArrowDown`
 * between them had been swallowed. A keyboard alternative that works about
 * half the time is worse than one that never works: its reader cannot tell
 * "the board refused" from "the board did not hear me".
 *
 * ─── HOW THIS ONE AVOIDS THE SAME TRAP WITHOUT THE DEFER ──────────────────
 *
 * By identity. `attach()` is overridden to add the key listener synchronously,
 * wrapped so it ignores exactly the activating event object: the bubbling
 * `Space` passes through harmlessly and every SUBSEQUENT key — including one
 * dispatched in the same millisecond — is heard. Everything else (start, end,
 * cancel, coordinates, the resize and visibility cancels) is upstream's code.
 *
 * `attach` is `private` in dnd-kit's typings, so the override is installed on
 * the prototype with `Object.defineProperty` rather than declared as a method,
 * and reads upstream's private members through a typed `this`. It holds for
 * `@dnd-kit/core` 6.3.1. If an upgrade renames `attach` or one of the members
 * in {@link KeyboardSensorInternals}, re-read upstream's sensor: a renamed
 * `attach` is silently never called, and the sensor falls back to upstream's
 * deferred attach — the drag still works, and the first-arrow-key race returns.
 *
 * The OTHER half of the keyboard race — a drop that outruns dnd-kit's own
 * resolution of where it landed — is fixed once, on the drop path, in
 * `settled-drop-target.tsx`, since a pointer `dragTo` hits it too.
 *
 * ─── AND WHAT IT DELIBERATELY DROPS ───────────────────────────────────────
 *
 * Upstream's scroll handling: when a scrollable ancestor can move in the key's
 * direction it scrolls *instead* of moving the card, with `behavior: 'smooth'`,
 * betting that the scroll's drift will re-resolve the drop target hundreds of
 * milliseconds later. A board's cells are its drop targets and do not move when
 * the page scrolls, so that branch buys nothing here and costs the same race
 * again. The sensor is handed a context whose `scrollableAncestors` is empty,
 * which skips the branch: an arrow key on this board always moves the card.
 */
export class KanbanKeyboardSensor extends KeyboardSensor {
  public constructor(props: KeyboardSensorProps) {
    const { context } = props
    super({
      ...props,
      context: {
        get current() {
          return { ...context.current, scrollableAncestors: [] }
        },
      },
    })
  }
}

// Upstream's `attach()`, with the key listener added synchronously and the activating
// keystroke ignored by identity (see the class docstring). Defined on the prototype rather
// than declared as a method, because the typings make `attach` private.
Object.defineProperty(KanbanKeyboardSensor.prototype, 'attach', {
  writable: true,
  value: function attach(this: KeyboardSensorInternals): void {
    const activatingEvent = this.props.event
    this.handleStart()
    this.windowListeners.add('resize', this.handleCancel)
    this.windowListeners.add('visibilitychange', this.handleCancel)
    this.listeners.add('keydown', (event) => {
      if (event !== activatingEvent) this.handleKeyDown(event)
    })
  },
})
