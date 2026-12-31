/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the Data menu of a writer's grid holds (`sheet-data-tools.tsx` draws
 * it): whether its menu is open and where, the clean-up tool whose dialog is
 * open and the range it proposes, and each tool's batch, made with the domain
 * module the island applies batches with: a split's columns, a shuffle's seed,
 * and what the status line says once it is saved. A goal seek is sent as the
 * server computes it, and its dialog hears the answer. Closing the menu or a
 * dialog gives the keyboard back to the Data button.
 */

import { useMemo, useRef, useState, type RefObject } from 'react'
import {
  columnLettersOf,
  positionOf,
  rectangleOf,
} from '@/domain/models/app/tables/fields/field-types/advanced/sheet-address-service'
import {
  SHEET_MAX_COLUMNS,
  SHEET_MAX_ROWS,
} from '@/domain/models/app/tables/fields/field-types/advanced/sheet-ceilings'
import {
  duplicateRowsOf,
  splitColumnsOf,
  splitReplacesOf,
  trimmedCellsOf,
} from '@/domain/models/app/tables/fields/field-types/advanced/sheet-clean-up-service'
import { rangePrefillOf, valueTextOf, type Batch, type Sheet } from './sheet-edits'
import { dataMenuOf, type SheetTool } from './sheet-menus'
import type { CleanUpRequest, GoalAnswer, GoalHeard, ReadRange } from './sheet-clean-up-dialog'
import type { Separator } from './sheet-clean-up-fields'
import type { BatchAnswer } from './sheet-client'
import type { HeaderMenuState } from './sheet-header-menu'
import type { SheetSelection } from './sheet-navigation'
import type { SheetWords } from './sheet-words'
import type { Heard } from './use-sheet-document'
import type { SheetDocument } from '@/domain/models/app/tables/fields/field-types/advanced/sheet-field-document'

/** The range typed into a dialog's Range box, read: its columns' letters, up to 26. */
export const readRange = (range: string): ReadRange | undefined => {
  const box = rectangleOf(range)
  if (box === undefined) return undefined
  const width = box.right - box.left + 1
  return {
    letters:
      width > 26
        ? undefined
        : Array.from({ length: width }, (_column, c) => columnLettersOf(box.left + c)),
  }
}

/** A cell typed into a goal seek's box, read as one address (`b2 ` → `B2`); `undefined` when it is not one or lies past the last row or column. */
export const readCell = (text: string): string | undefined => {
  const address = text.trim().toUpperCase()
  const position = positionOf(address)
  return position === undefined ||
    position.row > SHEET_MAX_ROWS ||
    position.column > SHEET_MAX_COLUMNS
    ? undefined
    : address
}

/** A tool's request as the batch it sends, and what the status line says once it is saved. */
const batchOf = (
  request: Exclude<CleanUpRequest, { tool: 'goal' }>,
  context: { readonly document: SheetDocument; readonly sheet: string; readonly words: SheetWords }
): { readonly operations: Batch; readonly saying?: string } => {
  const { document, sheet, words } = context
  const { range } = request
  switch (request.tool) {
    case 'split': {
      const { separator, custom, asText } = request
      const split = { op: 'splitText' as const, sheet, range, separator, custom, asText }
      const columns = Math.min(1000, splitColumnsOf(document, split))
      return { operations: [{ ...split, columns }] }
    }
    case 'dedupe': {
      const op = { op: 'removeDuplicates' as const, sheet, range, header: request.header }
      const removal = request.columns === undefined ? op : { ...op, columns: request.columns }
      const counts = duplicateRowsOf(document, removal)
      const saying =
        counts &&
        words('spreadsheet.dedupe.done', {
          removed: String(counts.removed),
          remaining: String(counts.remaining),
        })
      return { operations: [removal], saying }
    }
    case 'trim': {
      const op = { op: 'trimWhitespace' as const, sheet, range }
      const count = trimmedCellsOf(document, op)
      const saying =
        count === undefined ? undefined : words('spreadsheet.trim.done', { count: String(count) })
      return { operations: [op], saying }
    }
    case 'randomize': {
      const seed = crypto.getRandomValues(new Uint32Array(1))[0] ?? 0
      return { operations: [{ op: 'randomizeRange', sheet, range, seed }] }
    }
  }
}

/** A goal seek's request as its batch, which the server computes. */
const goalBatchOf = (request: Extract<CleanUpRequest, { tool: 'goal' }>, sheet: string): Batch => [
  { op: 'goalSeek', sheet, set: request.set, to: request.to, changing: request.changing },
]

/** The answer of a goal seek as its dialog hears it: the changing cell drawn as the grid draws it. */
const goalAnswerOf = (answer: BatchAnswer, sheet: string, changing: string): GoalAnswer => {
  if (answer.kind === 'refused' || answer.kind === 'conflict') return answer
  if (answer.kind !== 'stored') return { kind: 'other' }
  return { kind: 'stored', value: valueTextOf(answer.cells[sheet]?.[changing] ?? undefined) }
}

/** The Set cell a goal seek's dialog proposes: the selected cell when it holds a formula. */
const goalPrefillOf = (sheet: Sheet, at: SheetSelection): string => {
  const address = `${columnLettersOf(at.column)}${at.row}`
  return at.row > 0 && at.column > 0 && sheet.cells[address]?.f !== undefined ? address : ''
}

/** A dialog's request made into its batch and applied; a goal seek's answer heard by its dialog. */
const sendRequest = (
  request: CleanUpRequest,
  heard: GoalHeard | undefined,
  context: Pick<SheetDataToolsInput, 'document' | 'words' | 'submit'> & { readonly sheet: string }
): void => {
  const { document, sheet, words, submit } = context
  if (request.tool !== 'goal') {
    const { operations, saying } = batchOf(request, { document, sheet, words })
    submit(operations, saying)
    return
  }
  const { changing } = request
  submit(
    goalBatchOf(request, sheet),
    undefined,
    heard && ((answer) => heard(goalAnswerOf(answer, sheet, changing)))
  )
}

export interface SheetDataToolsInput {
  readonly document: SheetDocument
  readonly sheet: Sheet
  readonly selection: SheetSelection
  /** The range selected, when it holds more than one cell: what the Range box proposes. */
  readonly selected?: string | undefined
  readonly words: SheetWords
  readonly strings: Readonly<Record<string, string>> | undefined
  /** Apply a batch, the status line saying `saying` once it is saved (`Saved.` otherwise); `heard` hears its answer. */
  readonly submit: (operations: Batch, saying?: string, heard?: Heard) => boolean
  readonly announce: (notice: string | undefined) => void
}

/** The Data menu's state, and what its button, menu and dialog do. */
export interface SheetDataTools {
  readonly buttonRef: RefObject<HTMLButtonElement | null>
  readonly menu: HeaderMenuState | undefined
  readonly dialog: { readonly tool: SheetTool; readonly prefill: string } | undefined
  readonly openMenu: () => void
  readonly closeMenu: () => void
  readonly closeDialog: () => void
  readonly send: (request: CleanUpRequest, heard?: GoalHeard) => void
  /** How many cells to the right a split of `range` would replace, counted as the server splits. */
  readonly replacesOf: (range: string, separator: Separator, custom: string) => number
}

export function useSheetDataTools(input: SheetDataToolsInput): SheetDataTools {
  const { document, sheet, selection, words, submit } = input
  const buttonRef = useRef<HTMLButtonElement | null>(null)
  const [point, setPoint] = useState<{ readonly x: number; readonly y: number } | undefined>()
  const [dialog, setDialog] = useState<SheetDataTools['dialog']>()
  const spellcheck = document.settings?.spellcheck !== false
  const menu = useMemo(
    () =>
      point &&
      dataMenuOf(selection, point, {
        words,
        spellcheck,
        open: (tool) =>
          setDialog({
            tool,
            prefill:
              tool === 'goal'
                ? goalPrefillOf(sheet, selection)
                : (input.selected ?? rangePrefillOf(sheet, selection)),
          }),
        toggleSpelling: () =>
          void submit([{ op: 'setSettings', settings: { spellcheck: !spellcheck } }]),
      }),
    [point, selection, input.selected, words, spellcheck, sheet, submit]
  )
  return {
    ...{ buttonRef, menu, dialog },
    openMenu: () => {
      const box = buttonRef.current?.getBoundingClientRect()
      input.announce(undefined)
      setPoint(box === undefined ? { x: 0, y: 0 } : { x: box.left, y: box.bottom })
    },
    closeMenu: () => {
      setPoint(undefined)
      buttonRef.current?.focus()
    },
    closeDialog: () => {
      setDialog(undefined)
      buttonRef.current?.focus()
    },
    replacesOf: (range, separator, custom) =>
      separator === 'custom' && custom === ''
        ? 0
        : splitReplacesOf(document, {
            ...{ op: 'splitText', sheet: sheet.id, range, separator },
            ...(separator === 'custom' ? { custom } : {}),
          }),
    send: (request, heard) => sendRequest(request, heard, { ...input, sheet: sheet.id }),
  }
}
