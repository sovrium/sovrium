/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useId, useLayoutEffect, useRef } from 'react'
import type { ReactElement } from 'react'

/**
 * Call `gone` once the panel `id` has left the document: at once, or when a
 * panel that is closing has played its exit and given the focus back.
 */
function whenGone(id: string, gone: () => void): void {
  if (document.getElementById(id) === null) return gone()
  const exit = new MutationObserver(() => {
    if (document.getElementById(id) !== null) return
    exit.disconnect()
    gone()
  })
  exit.observe(document.body, { childList: true, subtree: true })
}

/**
 * Point the island host at the open panel.
 *
 * The panel is portaled to `<body>`, out of the hidden host that names the
 * dialog. While open, the host carries `aria-controls` with the panel's id
 * (the author's `id`, or a generated one); once the panel is gone, it carries
 * nothing. The host is reached through `anchor`, a hidden element rendered in
 * place inside it.
 *
 * It is also how the page knows which of its parts an open overlay belongs to:
 * a part holding a host that points at a panel waits before it is drawn again
 * (`navigation/spa-nav-held.ts`). Drawing it before the panel is gone would
 * lose the focus the panel gives back to its opener. Every overlay that opens
 * over the page as a component of it (dialog, alert dialog, sheet, drawer)
 * calls this.
 */
export function useHostControls(
  open: boolean,
  authorId: string | undefined
): { readonly id: string; readonly anchor: ReactElement } {
  const generated = useId()
  const id = authorId ?? generated
  const ref = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const host = ref.current?.closest('[data-island]')
    if (!open || !host) return undefined
    host.setAttribute('aria-controls', id)
    return () => whenGone(id, () => host.removeAttribute('aria-controls'))
  }, [id, open])
  return {
    id,
    anchor: (
      <span
        ref={ref}
        hidden
      />
    ),
  }
}
