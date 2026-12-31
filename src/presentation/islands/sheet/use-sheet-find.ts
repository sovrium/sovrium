/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Find on the grid, as the island holds it when it mounts: whether the find
 * bar or the find and replace dialog is open, the matches the grid marks, and
 * the kit (the matcher, the find services, the replace) once the engine chunk
 * has loaded; it loads when find opens. The find logic itself runs in the find
 * chunk (`use-sheet-find-state.ts`), which receives this as props, so the
 * island's mount carries only the open state and the marks.
 */

import { useCallback, useState } from 'react'
import { engineNow, loadSheetEngine, type Batch, type Sheet, type SheetEngine } from './sheet-edits'
import type { GridLayout } from './sheet-grid-layout'
import type { SheetWords } from './sheet-words'
import type { SheetCursor } from './use-sheet-cursor'
import type { SheetDocument } from '@/domain/models/app/tables/fields/field-types/advanced/sheet-field-document'

/** The engine chunk's find kit: the matcher, the find services, the replace and the address helpers. */
export type SheetFindKit = SheetEngine['find']

/** What the find state reads from the island. */
export interface SheetFindInput {
  readonly document: SheetDocument
  readonly sheet: Sheet
  readonly layout: GridLayout
  readonly cursor: SheetCursor
  readonly writable: boolean
  readonly words: SheetWords
  readonly show: (id: string) => void
  readonly submit: (operations: Batch, saying?: string) => boolean
}

/** Find as the island holds it: open or not, the marks, the kit, and what the find chunk reads. */
export interface SheetFindOpen {
  readonly open: boolean
  readonly replacing: boolean
  /** The addresses the grid marks: the find chunk sets them as the matches change. */
  readonly marks: ReadonlySet<string>
  readonly setMarks: (marks: ReadonlySet<string>) => void
  /** The engine chunk's find kit once it has loaded. */
  readonly kit: SheetFindKit | undefined
  readonly input: SheetFindInput
  readonly openFind: () => void
  readonly close: () => void
  readonly openReplace: () => void
  readonly closeReplace: () => void
}

const NO_MARKS: ReadonlySet<string> = new Set()

/** The engine chunk's find kit: loaded when find opens; the matcher reaches the island only with it. */
function useFindKit() {
  const [kit, setKit] = useState<SheetFindKit | undefined>(() => engineNow()?.find)
  const loadKit = useCallback(() => {
    loadSheetEngine().then(
      (engine) => setKit(engine.find),
      // A failed load leaves the bar without a count; opening find again loads again.
      () => undefined
    )
  }, [])
  return { kit, loadKit }
}

export function useSheetFind(input: SheetFindInput): SheetFindOpen {
  const { kit, loadKit } = useFindKit()
  const [open, setOpen] = useState(false)
  const [replacing, setReplacing] = useState(false)
  const [marks, setMarks] = useState<ReadonlySet<string>>(NO_MARKS)
  return {
    ...{ open, replacing, marks, setMarks, kit, input },
    openFind: () => {
      loadKit()
      setOpen(true)
    },
    close: () => {
      setOpen(false)
      setReplacing(false)
      setMarks(NO_MARKS)
      input.cursor.refocus()
    },
    openReplace: () => {
      if (!input.writable) return
      loadKit()
      setOpen(true)
      setReplacing(true)
    },
    closeReplace: () => setReplacing(false),
  }
}
