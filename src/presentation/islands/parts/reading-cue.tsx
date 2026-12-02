/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useEffect, useRef, useState } from 'react'
import type { ReactElement } from 'react'

/**
 * The bar's name in the page language, as the server wrote it among the page's
 * words on `<html>` (`render/page/page-toast-attributes.ts`), else English.
 * Read here rather than through the write runtime's word reader, which would
 * bring its whole catalogue to every element that only reads.
 */
function updatingWord(): string {
  try {
    const words = document.documentElement.getAttribute('data-write-words')
    const named = words
      ? (JSON.parse(words) as Record<string, unknown>)['read.updating']
      : undefined
    return typeof named === 'string' ? named : 'Updating'
  } catch {
    return 'Updating'
  }
}

/** How long a read runs before its bar is drawn: a read that answers sooner shows nothing. */
export const BAR_DELAY_MS = 100

/**
 * What an element says while it reads again for a filter, a sort or a page
 * turn, the rows it showed still on screen: its island host carries
 * `aria-busy="true"` at once, and after {@link BAR_DELAY_MS} a thin bar at its
 * top, a `progressbar` named by the page word `read.updating` (« Updating »).
 * Both go when the answer is drawn or the read fails. A shape and a name,
 * never a colour alone; no live announcement, the rows being where the
 * reader looks.
 */
export function ReadingCue({ reading }: { readonly reading: boolean }): ReactElement {
  const anchor = useRef<HTMLSpanElement>(null)
  const [shown, setShown] = useState(false)

  useEffect(() => {
    if (!reading) return undefined
    const host = anchor.current?.closest('[data-island]')
    host?.setAttribute('aria-busy', 'true')
    const timer = setTimeout(() => setShown(true), BAR_DELAY_MS)
    return () => {
      clearTimeout(timer)
      host?.removeAttribute('aria-busy')
      setShown(false)
    }
  }, [reading])

  return (
    <span
      ref={anchor}
      className="relative block h-0"
    >
      {reading && shown && (
        <span
          role="progressbar"
          aria-label={updatingWord()}
          className="bg-primary absolute inset-x-0 top-0 block h-0.5 animate-pulse"
        />
      )}
    </span>
  )
}
