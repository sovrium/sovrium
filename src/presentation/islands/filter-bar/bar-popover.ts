/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { FILTER_BAR_POPOVER_PLACEMENT_CLASSES } from '@/presentation/design/filter-bar-default-classes'
import { computePopoverContentClasses } from '../overlays/popover-default-classes'

/**
 * What the bar's popovers are drawn on, « Add filter » and the choice of an
 * organisation, and the panel « Add filter » opens, which is its own chunk, so
 * a bar nobody opens costs none of its code. The choice is a chunk too and is
 * handed the surface: importing this file there would split it from the bar.
 */

/**
 * The popover's surface at another `width` than its own. Without its side slide:
 * the panel is placed by the engine, not by a positioner, and grows from the
 * edge facing its button (`--transform-origin`, set with its side), so that
 * edge sits at its gap from the first frame.
 */
export const barPopoverClasses = (width: string): string =>
  `${computePopoverContentClasses()
    .split(' ')
    .filter((token) => !token.includes(':slide-in-from-') && token !== 'w-72')
    .join(' ')} ${width} ${FILTER_BAR_POPOVER_PLACEMENT_CLASSES}`

/**
 * A panel once its chunk has loaded, and `warm`, which asks for it: on pointing
 * at or focusing its button, and on opening it. Nothing is fetched at mount.
 * `load` keeps its promise, so every bar of the page makes one fetch.
 */
export function useLazyPanel<Panel>(load: () => Promise<Panel>): {
  readonly panel: Panel | undefined
  readonly warm: () => void
} {
  const [panel, setPanel] = useState<Panel | undefined>(undefined)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  const warm = useCallback(() => {
    void load().then((loaded) => {
      if (alive.current) setPanel(() => loaded)
    })
  }, [load])
  return { panel, warm }
}
