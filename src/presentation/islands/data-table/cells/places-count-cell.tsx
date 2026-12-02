/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useId, useState } from 'react'
import type { ToggleEvent } from 'react'

/**
 * A list of configuration places (`Table 'orders' webhook 'relay' auth.token`)
 * drawn as how many things use the value, by kind — « 2 webhooks » — never as
 * the paths themselves, which only the config's author reads. Pressing the
 * count shows each place, as the read names it, in a native popover anchored
 * on the count: no script opens it, and the places are drawn only while it is
 * open, so the cell's own text stays the count.
 *
 * The count is a disclosure: it says whether its places are shown
 * (`aria-expanded`) and names their box (`aria-controls`). Its own box is a
 * 24px target that fits the grid's 36px row — no layer around it, which would
 * add scroll to the grid. The places wrap inside their box, and the box flips
 * to the count's left side rather than run off the screen.
 */
export function PlacesCountCell({
  count,
  places,
}: {
  readonly count: string
  readonly places: readonly string[]
}): React.ReactNode {
  const id = useId()
  const [open, setOpen] = useState(false)
  const onToggle = (event: ToggleEvent<HTMLDivElement>): void => {
    setOpen(event.newState === 'open')
  }
  // One child for the cell: a column's `[&>*]` rules would otherwise reach the
  // popover and draw it while it is closed.
  return (
    <span>
      <button
        type="button"
        popoverTarget={id}
        aria-expanded={open}
        aria-controls={id}
        className="focus-visible:ring-ring/50 inline-flex min-h-6 cursor-pointer items-center rounded-sm text-left underline-offset-4 outline-none hover:underline focus-visible:ring-3"
      >
        {count}
      </button>
      <div
        id={id}
        popover="auto"
        aria-label={count}
        onToggle={onToggle}
        className="bg-popover text-popover-foreground ring-foreground/10 inset-auto m-0 mt-1 w-max max-w-[min(24rem,calc(100vw-1rem))] rounded-md border-0 p-3 text-sm [overflow-wrap:anywhere] whitespace-normal shadow-md ring-1 [position-area:bottom_span-right] [position-try-fallbacks:flip-inline]"
      >
        {open && (
          <ul className="flex flex-col gap-1">
            {places.map((place) => (
              <li key={place}>{place}</li>
            ))}
          </ul>
        )}
      </div>
    </span>
  )
}
