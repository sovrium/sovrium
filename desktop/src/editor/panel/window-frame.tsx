/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The window once an app is in it: the panel (or its rail) on the left, and the
 * app, a native view, filling the rest.
 *
 * The panel says how wide it is (`app_pane_layout { panelWidth }`, [internal ref]
 * point 9) when it first shows and whenever that width changes (the panel
 * folded to its rail or opened again), so the native side puts the app exactly
 * beside it. Until the first report, the app covers the window, by design.
 *
 * The width reported is the panel's own (or the rail's), measured on the
 * element that holds it, never what the window leaves beside it: the native
 * side sizes this webview to the width reported, so a measure taken against
 * the webview's width could never grow again once the rail had shrunk it, and
 * the panel would stay squeezed into the rail's width.
 */

import { useLayoutEffect, useRef } from 'react'
import { appPaneLayout, quietly } from '../ipc'
import type { ReactElement, ReactNode } from 'react'

export function WindowFrame({ children }: { readonly children: ReactNode }): ReactElement {
  const panelPlace = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const place = panelPlace.current
    if (place === null) return undefined
    let reported: number | undefined
    const report = (): void => {
      const width = Math.round(place.getBoundingClientRect().width)
      if (width === reported) return
      reported = width
      quietly(appPaneLayout(width))
    }
    // Reported at once, in the same task that drew the panel; then on every change of size.
    report()
    const observer = new ResizeObserver(report)
    observer.observe(place)
    return () => observer.disconnect()
  }, [])

  return (
    <div className="bg-background text-foreground flex h-screen">
      <div
        ref={panelPlace}
        className="flex h-full shrink-0"
      >
        {children}
      </div>
      <div
        aria-hidden="true"
        className="min-w-0 flex-1"
      />
    </div>
  )
}
