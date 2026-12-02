/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the layout adds to the menus: a header menu's items for the line or
 * the run of lines selected (hide, group or ungroup, resize, freeze or
 * unfreeze), never held by the formula lock; and the Format menu's merges.
 * Each item sends its one-operation batch, or opens its dialog.
 */

import {
  columnLettersOf,
  rangeOf,
  rectanglesOverlap,
  type SheetRectangle,
} from '@/domain/models/app/tables/fields/field-types/advanced/sheet-address-service'
import type { Batch, Sheet } from './sheet-edits'
import type { GridLayout } from './sheet-grid-layout'
import type { HeaderMenuItem, HeaderMenuState } from './sheet-header-menu'
import type { SheetSelection } from './sheet-navigation'
import type { SheetWordKey, SheetWords } from './sheet-words'

/** A run of lines a header menu acts on. */
export interface LineRun {
  readonly axis: 'rows' | 'columns'
  readonly from: number
  readonly count: number
}

const lineName = (axis: LineRun['axis'], line: number): string =>
  axis === 'rows' ? String(line) : columnLettersOf(line)

/** A run's words: the singular key for one line, the plural for a run. */
export const runWordsOf = (words: SheetWords, stem: string, run: LineRun): string => {
  const noun = run.axis === 'rows' ? 'Row' : 'Column'
  if (run.count === 1) {
    return words(`spreadsheet.${stem}${noun}` as SheetWordKey, {
      line: lineName(run.axis, run.from),
    })
  }
  return words(`spreadsheet.${stem}${noun}s` as SheetWordKey, {
    first: lineName(run.axis, run.from),
    last: lineName(run.axis, run.from + run.count - 1),
  })
}

/** Where a run starts, as its operation names it: a row's number, a column's letters. */
const atOf = (run: LineRun): number | string =>
  run.axis === 'rows' ? run.from : columnLettersOf(run.from)

const OPS = {
  rows: { hide: 'hideRows', group: 'groupRows', ungroup: 'ungroupRows' },
  columns: { hide: 'hideColumns', group: 'groupColumns', ungroup: 'ungroupColumns' },
} as const

/** The layout items of a header menu for `run`. */
export function layoutItemsOf(
  run: LineRun,
  context: {
    readonly sheet: Sheet
    readonly layout: GridLayout
    readonly words: SheetWords
    readonly submit: (operations: Batch) => boolean
    readonly openResize: (run: LineRun) => void
  }
): readonly HeaderMenuItem[] {
  const { sheet, words, submit } = context
  const send = (operation: Batch[number]) => () => void submit([operation])
  const where = { sheet: sheet.id, at: atOf(run), count: run.count }
  const ops = OPS[run.axis]
  const grouped = context.layout[run.axis].groups.some(
    (group) => group.from === run.from && group.count === run.count
  )
  const frozen = run.axis === 'rows' ? (sheet.frozen?.rows ?? 0) : (sheet.frozen?.columns ?? 0)
  const last = run.from + run.count - 1
  const freezeKey = run.axis === 'rows' ? 'Rows' : 'Columns'
  return [
    {
      label: runWordsOf(words, 'header.hide', run),
      run: send({ op: ops.hide, ...where } as Batch[number]),
      separated: true,
    },
    grouped
      ? {
          label: runWordsOf(words, 'header.ungroup', run),
          run: send({ op: ops.ungroup, ...where } as Batch[number]),
        }
      : {
          label: runWordsOf(words, 'header.group', run),
          run: send({ op: ops.group, ...where } as Batch[number]),
        },
    { label: runWordsOf(words, 'header.resize', run), run: () => context.openResize(run) },
    frozen > 0
      ? {
          label: words(`spreadsheet.header.unfreeze${freezeKey}`),
          run: send({ op: 'setFrozen', sheet: sheet.id, [run.axis]: 0 } as Batch[number]),
        }
      : {
          label: words(`spreadsheet.header.freeze${freezeKey}`, {
            line: lineName(run.axis, last),
          }),
          run: send({ op: 'setFrozen', sheet: sheet.id, [run.axis]: last } as Batch[number]),
        },
  ]
}

/** How a range is merged, as the Format menu offers it. */
export type MergeHow = 'all' | 'horizontally' | 'vertically'

/** The Format menu, opened at a point, for the range selected. */
export function formatMenuOf(
  point: { readonly x: number; readonly y: number },
  context: {
    readonly at: SheetSelection
    readonly range: SheetRectangle | undefined
    readonly multi: boolean
    readonly merges: readonly SheetRectangle[]
    readonly words: SheetWords
    readonly merge: (how: MergeHow) => void
    readonly unmerge: (range: string) => void
  }
): HeaderMenuState {
  const { words, range, multi } = context
  const merge = (how: MergeHow, key: SheetWordKey): HeaderMenuItem => ({
    label: words(key),
    run: () => context.merge(how),
    ...(multi ? {} : { disabled: true }),
  })
  const touches = range !== undefined && context.merges.some((one) => rectanglesOverlap(one, range))
  return {
    ...point,
    at: context.at,
    label: words('spreadsheet.format'),
    items: [
      merge('all', 'spreadsheet.format.mergeAll'),
      merge('horizontally', 'spreadsheet.format.mergeHorizontally'),
      merge('vertically', 'spreadsheet.format.mergeVertically'),
      {
        label: words('spreadsheet.format.unmerge'),
        run: () => {
          if (range !== undefined) context.unmerge(rangeOf(range))
        },
        ...(touches ? {} : { disabled: true }),
      },
    ],
    ...(multi ? {} : { note: words('spreadsheet.format.mergeNote') }),
  }
}
