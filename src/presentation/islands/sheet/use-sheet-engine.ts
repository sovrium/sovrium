/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * When the sheet island loads its engine chunk ahead of a change: right after
 * it mounts, for a writer whose document holds a layout; and when a writer's
 * pointer goes down on a header or the Format button, before an item is
 * chosen. Find loads it itself when it opens (`use-sheet-find.ts`).
 */

import { useCallback, useEffect, type PointerEvent } from 'react'
import { loadSheetEngine } from './sheet-edits'
import { isLayoutGesture, loadsEngineOnMount } from './sheet-engine-queue'
import type { SheetDocument } from '@/domain/models/app/tables/fields/field-types/advanced/sheet-field-document'

/** Loads the engine chunk, a failed load left to the change that needs it (it waits and loads again). */
const preload = (): void => {
  loadSheetEngine().then(
    () => undefined,
    () => undefined
  )
}

/** Loads the engine ahead of a writer's change; answers the pointer handler of the editor's root. */
export function useSheetEngine(
  document: SheetDocument,
  writable: boolean
): (event: PointerEvent) => void {
  const laidOut = loadsEngineOnMount(document, writable)
  useEffect(() => {
    if (laidOut) preload()
  }, [laidOut])
  return useCallback(
    (event: PointerEvent) => {
      if (writable && isLayoutGesture(event.target)) preload()
    },
    [writable]
  )
}
