/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { prefetchAllowed } from '../runtime/prefetch-policy'

/**
 * Read the next page of a paged element before the reader turns to it: `read`
 * runs once the element the returned ref is put on (beside the pager) comes
 * into view, and again whenever `read` changes while it stays in view (after a
 * turn, the page after). `read` itself reads one page and nothing past the
 * last. Nothing is read ahead when the reader asked the browser to save data,
 * on a 2g connection, or in the server's low-data mode (`prefetch-policy.ts`).
 */
export function useReadAhead(read: (() => void) | undefined): (node: HTMLElement | null) => void {
  const [inView, setInView] = useState(false)
  const observer = useRef<IntersectionObserver | undefined>(undefined)

  useEffect(() => () => observer.current?.disconnect(), [])

  useEffect(() => {
    if (inView && read !== undefined && prefetchAllowed()) read()
  }, [inView, read])

  return useCallback((node: HTMLElement | null) => {
    observer.current?.disconnect()
    if (node === null || typeof IntersectionObserver === 'undefined') return
    observer.current = new IntersectionObserver((entries) =>
      setInView(entries.some((entry) => entry.isIntersecting))
    )
    observer.current.observe(node)
  }, [])
}
