/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { ReactElement } from 'react'

/**
 * The Retry: shadcn/ui's primary button at its default size, written out as
 * the grid's Retry is (`parts/report-read.ts`) rather than computed from the
 * button recipe, so a tab set that may show this mark does not load the recipe
 * for one button.
 */
const RETRY_BUTTON_CLASS =
  "inline-flex shrink-0 items-center justify-center gap-1 border bg-clip-padding font-medium whitespace-nowrap transition-all outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 [&_svg]:pointer-events-none [&_svg]:shrink-0 no-underline h-8 gap-1.5 rounded-lg px-2.5 text-sm has-data-[icon=inline-end]:pr-2 [&_svg:not([class*='size-'])]:size-4 border-transparent bg-primary text-primary-foreground hover:bg-primary/80"

/**
 * The quiet mark of a read the instance answered busy: a grid's rows, a
 * list's next page, a tab's panel. What is on screen stays, the read waits the `Retry-After` it was
 * given, and nothing is an error yet. With `onRetry` (refused twice), it
 * offers Retry instead of asking again. Its words (`datatable.updatingPaused`,
 * `datatable.retry`) come from the host in the page language; English where it
 * sent none.
 */
export function ReadPaused({
  paused = 'Updating paused',
  retry = 'Retry',
  onRetry,
}: {
  readonly paused?: string | undefined
  readonly retry?: string | undefined
  readonly onRetry?: (() => void) | undefined
}): ReactElement {
  return (
    <div
      role="status"
      data-read-paused="true"
      className="text-muted-foreground flex items-center gap-3 py-2 text-sm"
    >
      <p>{paused}</p>
      {onRetry !== undefined && (
        <button
          type="button"
          onClick={onRetry}
          data-slot="button"
          className={RETRY_BUTTON_CLASS}
        >
          {retry}
        </button>
      )}
    </div>
  )
}
