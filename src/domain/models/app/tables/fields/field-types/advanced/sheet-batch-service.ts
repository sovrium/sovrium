/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The operation algebra of a sheet: a batch applied to a document, whole or
 * not at all, and the rule deciding whether a batch made on an older version
 * may be applied on top of a newer one.
 *
 * - A batch is judged before any of it is done ({@link sheetBatchPrecheck}):
 *   more than 5000 operations, more cells written than the field's
 *   `maxCells`, or more work than {@link SHEET_MAX_WORK} refuses it whole. Then it applies its operations
 *   in order on one working copy of the document. Any operation that cannot
 *   apply (an unknown sheet, a cell outside its sheet, the last sheet
 *   deleted, a name taken) refuses the whole batch, and so does a ceiling
 *   the result would cross: the field's `maxCells` and `maxBytes`, 200 sheets.
 * - `setCells`, `clearRange`, the clean-up operations (`splitText`,
 *   `removeDuplicates`, `trimWhitespace`, `randomizeRange`), `setSettings` and
 *   `goalSeek` (which writes its one changing cell) change content; every other operation moves rows, columns, cells or
 *   sheets and is structural. A batch made on an older version is applied on
 *   top of the current one only when it changes content alone and none of the
 *   batches since moved anything or touched one of its cells.
 *
 * The server and the editor run this one module, so they cannot disagree.
 * Pure: no I/O, no Effect.
 */

import {
  boundingRectangleOf,
  rangeOf,
  rectangleOf,
  rectanglesOverlap,
  type SheetRectangle,
} from './sheet-address-service'
import {
  SHEET_EDIT_LOG_SIZE,
  SHEET_MAX_COLUMNS,
  SHEET_MAX_MERGES,
  SHEET_MAX_OPERATIONS,
  SHEET_MAX_ROWS,
  SHEET_MAX_SPANS,
  SHEET_MAX_WORK,
} from './sheet-ceilings'
import { splitShapeRefusal } from './sheet-clean-up-service'
import { sheetCellCount, type SheetEdit, type StoredSheetDocument } from './sheet-document-service'
import { layoutUnitsOf } from './sheet-layout-copy-service'
import { applyOperation, findCannotRun } from './sheet-operation-service'
import {
  CHARACTERS_PER_UNIT,
  NO_TEXT,
  replaceReadOf,
  sheetTextMeasures,
  unitsOf,
  type TextMeasures,
} from './sheet-text-read-service'
import {
  closeWorkingCopy,
  openWorkingCopy,
  refuse,
  type SheetBatchRefusal,
  type SheetEngines,
  type SheetFindEngine,
  type WorkingCopy,
} from './sheet-working-copy-service'
import type { SheetCell, SheetDocument } from './sheet-field-document'
import type { SheetOperation } from './sheet-field-operations'

export type { SheetBatchRefusal, SheetEngines } from './sheet-working-copy-service'

/**
 * A batch applied: the document to store, its JSON text and that text's
 * weight in UTF-8 bytes (serialised once, here), and every cell it reached as
 * stored after it.
 */
export interface SheetBatchApplied {
  readonly kind: 'applied'
  readonly document: StoredSheetDocument
  readonly serialized: string
  readonly bytes: number
  readonly reached: Readonly<Record<string, Readonly<Record<string, SheetCell | null>>>>
}

/** The bounds one document is held to. */
export interface SheetLimits {
  readonly maxCells: number
  readonly maxBytes: number
}

/**
 * What computes a batch's formulas on its working copy after its last
 * operation (`recalculateSheet`, on the server, {@link keepFormulasAsStored}
 * in the browser): the refusal of the whole batch at a formula ceiling, or
 * nothing. Required, so no caller stores formulas without deciding how they
 * are computed. Passed in, never imported here, so
 * the editor in the browser, which applies batches with this module, loads no
 * formula language: it shows the values the server computed.
 */
export type SheetRecalculation = (
  // eslint-disable-next-line functional/prefer-immutable-types -- the batch's own working copy, written in place by design (sheet-working-copy-service.ts)
  copy: WorkingCopy,
  operations: readonly SheetOperation[]
) => SheetBatchRefusal | undefined

/**
 * The recalculation that computes nothing: every formula keeps the value it
 * was stored with. The editor in the browser passes it, since it shows what
 * the server computed; the server passes `recalculateSheet`.
 */
export const keepFormulasAsStored: SheetRecalculation = () => undefined

/** The most cells one batch may reach: see {@link sheetBatchWork}. */
export { SHEET_MAX_WORK }

/** Addresses of one sheet kept one by one in the edits log; past this, their bounding range. */
const LOGGED_ADDRESSES_PER_SHEET = 64

/** The refusal of a batch holding more operations than one batch may. */
export const tooManyOperationsRefusal = (count: number): SheetBatchRefusal | undefined =>
  count > SHEET_MAX_OPERATIONS
    ? refuse(
        `A batch holds at most ${SHEET_MAX_OPERATIONS} operations; this one holds ${count}`,
        'sheet-max-operations'
      )
    : undefined

/** The operations that move cells: rows, columns and cells inserted, deleted or moved. */
const MOVES_CELLS: ReadonlySet<SheetOperation['op']> = new Set([
  'insertRows',
  'deleteRows',
  'moveRows',
  'insertColumns',
  'deleteColumns',
  'moveColumns',
  'insertCells',
  'deleteCells',
  'moveRange',
])

/** The cells a batch's `setCells` write, a cell written twice counting twice, and a goal seek's one. */
const setCellsWritten = (operations: readonly SheetOperation[]): number =>
  operations.reduce((total, op) => {
    if (op.op === 'setCells') return total + Object.keys(op.cells).length
    return op.op === 'goalSeek' ? total + 1 : total
  }, 0)

/** The cells a range covers, rows times columns; 0 for a range that does not read as one. */
const areaOf = (range: string): number => {
  const box = rectangleOf(range)
  return box === undefined ? 0 : (box.bottom - box.top + 1) * (box.right - box.left + 1)
}

/** The rows a range covers; 0 for a range that does not read as one. */
const rowsOf = (range: string): number => {
  const box = rectangleOf(range)
  return box === undefined ? 0 : box.bottom - box.top + 1
}

type Op<T extends SheetOperation['op']> = Extract<SheetOperation, { readonly op: T }>

/** The operations that clear or clean the cells of one range. */
type CleaningOperation = Op<
  'clearRange' | 'splitText' | 'removeDuplicates' | 'trimWhitespace' | 'randomizeRange'
>

const CLEANS_CELLS: ReadonlySet<SheetOperation['op']> = new Set([
  'clearRange',
  'splitText',
  'removeDuplicates',
  'trimWhitespace',
  'randomizeRange',
])

const isCleaning = (op: SheetOperation): op is CleaningOperation => CLEANS_CELLS.has(op.op)

/**
 * The cells a batch writes, judged before any of it is done (W): each cell
 * of its `setCells`, a cell written twice counting twice, and for each
 * `splitText` the most its pieces may write beside the source column: the
 * smaller of its range's area and the document's cells plus the `setCells`
 * cells, times `columns - 1`.
 */
export const sheetCellsWritten = (
  stored: SheetDocument,
  operations: readonly SheetOperation[]
): number => {
  const direct = setCellsWritten(operations)
  const carried = sheetCellCount(stored) + direct
  return operations.reduce(
    (total, op) =>
      op.op === 'splitText'
        ? total + Math.min(areaOf(op.range), carried) * (op.columns - 1)
        : total,
    direct
  )
}

/** The operations that read the text of their range: their charge counts the document's text. */
const READS_TEXT: ReadonlySet<SheetOperation['op']> = new Set([
  'splitText',
  'removeDuplicates',
  'trimWhitespace',
])

type FindReplace = Op<'findReplace'>

/** The cells a replace's scope covers: its range, its sheet, or every sheet of the document. */
const scopeAreaOf = (stored: SheetDocument, op: FindReplace): number => {
  if (op.range !== undefined) return areaOf(op.range)
  const sheets =
    op.sheet === undefined ? stored.sheets : stored.sheets.filter((sheet) => sheet.id === op.sheet)
  return sheets.reduce((total, sheet) => total + sheet.rowCount * sheet.columnCount, 0)
}

/** The merges a `mergeCells` makes: one, or one per row or per column of its range (k). */
const mergesMadeBy = (op: Op<'mergeCells'>): number => {
  const box = rectangleOf(op.range)
  if (box === undefined || op.how === 'all') return 1
  return op.how === 'horizontally' ? box.bottom - box.top + 1 : box.right - box.left + 1
}

/** The most merges and spans an operation may add to its sheet: what later operations of the batch carry. */
const layoutAddedBy = (op: SheetOperation, layoutOn: number): number => {
  if (op.op === 'mergeCells') return mergesMadeBy(op)
  // A move's three cut lines each split at most one hidden span and one sized span; on a sheet
  // holding no merge and no span (stored or made earlier in the batch) it has none to split.
  if (op.op === 'moveRows' || op.op === 'moveColumns') return layoutOn > 0 ? 6 : 0
  return ADDS_SPANS.has(op.op) ? 2 : 0
}

const ADDS_SPANS: ReadonlySet<SheetOperation['op']> = new Set([
  'hideRows',
  'showRows',
  'hideColumns',
  'showColumns',
  'groupRows',
  'groupColumns',
  'resizeRows',
  'resizeColumns',
])

/** The sheet an operation works on; none for one on the document or on every sheet. */
const sheetOfOperation = (op: SheetOperation): string | undefined =>
  'sheet' in op && typeof op.sheet === 'string' ? op.sheet : undefined

/** What a batch's work is made of, counted as {@link sheetBatchWork} says. */
interface Work {
  readonly moving: number
  readonly cleaning: number
  readonly layout: number
  readonly carried: number
  readonly reads: boolean
  readonly text: number
  readonly work: number
}

/** The work one operation adds, and which count it adds to. */
const chargeOf = (
  op: SheetOperation,
  context: {
    readonly stored: SheetDocument
    readonly carried: number
    readonly textUnits: number
    readonly measures: TextMeasures
    readonly layoutOn: number
    /** M: the merges the operation's sheet holds, stored and made earlier in the batch. */
    readonly mergesOn: number
    readonly find: SheetFindEngine | undefined
  }
):
  | { readonly kind: 'moving' | 'cleaning' | 'layout' | 'none'; readonly work: number }
  | undefined => {
  const { carried, layoutOn, mergesOn } = context
  // A write checks the merges it might land in: M, and nothing on a sheet without one.
  if (op.op === 'setCells') return mergesOn === 0 ? undefined : { kind: 'none', work: mergesOn }
  if (MOVES_CELLS.has(op.op)) return { kind: 'moving', work: carried + layoutOn }
  if (op.op === 'findReplace') {
    const read = replaceReadOf(op, context.measures, context.find)
    return { kind: 'cleaning', work: Math.min(scopeAreaOf(context.stored, op), carried) + read }
  }
  if (op.op === 'mergeCells') {
    const cleared = Math.min(areaOf(op.range), carried)
    return { kind: 'layout', work: cleared + layoutOn + mergesMadeBy(op) }
  }
  if (LAYS_OUT.has(op.op)) return { kind: 'layout', work: 1 + layoutOn }
  return isCleaning(op) ? { kind: 'cleaning', work: cleaningWorkOf(op, context) } : undefined
}

/** A clean-up's work: the cells of its range, a shuffle's rows, the text it reads, the merges it checks. */
const cleaningWorkOf = (
  op: CleaningOperation,
  context: { readonly carried: number; readonly textUnits: number; readonly mergesOn: number }
): number => {
  const shuffled = op.op === 'randomizeRange' ? rowsOf(op.range) : 0
  const read = READS_TEXT.has(op.op) ? context.textUnits : 0
  const merges = CHECKS_MERGES.has(op.op) ? context.mergesOn : 0
  return Math.min(areaOf(op.range), context.carried) + shuffled + read + merges
}

/** The clean-up operations that check the merges of their sheet: a split's pieces, a removal, a shuffle. */
const CHECKS_MERGES: ReadonlySet<SheetOperation['op']> = new Set([
  'splitText',
  'removeDuplicates',
  'randomizeRange',
])

const LAYS_OUT: ReadonlySet<SheetOperation['op']> = new Set([
  ...ADDS_SPANS,
  'unmergeCells',
  'setFrozen',
  'ungroupRows',
  'ungroupColumns',
  'setGroupCollapsed',
])

/** The merged ranges and spans each sheet of the stored document holds, by id. */
const storedLayoutUnits = (stored: SheetDocument): ReadonlyMap<string, number> =>
  new Map(stored.sheets.map((sheet) => [sheet.id, layoutUnitsOf(sheet)]))

/** The merged ranges each sheet of the stored document holds, by id. */
const storedMerges = (stored: SheetDocument): ReadonlyMap<string, number> =>
  new Map(stored.sheets.map((sheet) => [sheet.id, sheet.merges?.length ?? 0]))

/** `map` with `by` added to `key`'s count; the same map when `by` is 0. */
const plus = (
  map: ReadonlyMap<string, number>,
  key: string | undefined,
  by: number
): ReadonlyMap<string, number> =>
  key === undefined || by === 0 ? map : new Map([...map, [key, (map.get(key) ?? 0) + by]])

/**
 * What a batch's work is made of: its moving, cleaning and layout
 * operations, the cells they reach, the merges and spans they carry, and the
 * text the splits, trims, removals and replaces read.
 */
const workOf = (
  stored: SheetDocument,
  operations: readonly SheetOperation[],
  find: SheetFindEngine | undefined
): Work => {
  const carried = sheetCellCount(stored) + sheetCellsWritten(stored, operations)
  const reads = operations.some((op) => READS_TEXT.has(op.op) || op.op === 'findReplace')
  const measures = reads ? sheetTextMeasures(stored, operations) : NO_TEXT
  const textUnits = Math.ceil(measures.text / CHARACTERS_PER_UNIT)
  const units = storedLayoutUnits(stored)
  const merges = storedMerges(stored)
  const start: Work = {
    moving: 0,
    cleaning: 0,
    layout: 0,
    carried,
    reads,
    text: measures.text,
    work: 0,
  }
  const none: ReadonlyMap<string, number> = new Map()
  return operations.reduce(
    ({ total, added, made }, op) => {
      const sheet = sheetOfOperation(op)
      const layoutOn = sheet === undefined ? 0 : (units.get(sheet) ?? 0) + (added.get(sheet) ?? 0)
      const mergesOn = sheet === undefined ? 0 : (merges.get(sheet) ?? 0) + (made.get(sheet) ?? 0)
      const next = {
        added: plus(added, sheet, layoutAddedBy(op, layoutOn)),
        made: plus(made, sheet, op.op === 'mergeCells' ? mergesMadeBy(op) : 0),
      }
      const charge = chargeOf(op, {
        ...{ stored, carried, textUnits, measures },
        ...{ layoutOn, mergesOn, find },
      })
      if (charge === undefined) return { total, ...next }
      const counted =
        charge.kind === 'none' ? total : { ...total, [charge.kind]: total[charge.kind] + 1 }
      return { total: { ...counted, work: total.work + charge.work }, ...next }
    },
    { total: start, added: none, made: none }
  ).total
}

/** The merged ranges and spans the operations' sheets hold as stored, each sheet counted once. */
const layoutOfSheetsNamed = (
  stored: SheetDocument,
  operations: readonly SheetOperation[]
): number => {
  const units = storedLayoutUnits(stored)
  const named = new Set(
    operations.flatMap((op) =>
      op.op === 'findReplace' && op.allSheets === true
        ? [...units.keys()]
        : (sheetOfOperation(op) ?? [])
    )
  )
  return [...named].reduce((total, sheet) => total + (units.get(sheet) ?? 0), 0)
}

/** The `sheet-max-work` sentence; the text clause only when an operation reads text. */
const workSentenceOf = (
  stored: SheetDocument,
  operations: readonly SheetOperation[],
  { moving, cleaning, layout, carried, reads, text, work }: Work
): string => {
  const today =
    layout === 0 &&
    !operations.some((op) => op.op === 'findReplace') &&
    stored.sheets.every((sheet) => layoutUnitsOf(sheet) === 0)
  const tools = today ? 'trims or removes duplicates' : 'trims, removes duplicates or replaces'
  const clause = reads
    ? `; each that splits, ${tools} also counts one cell for every ${CHARACTERS_PER_UNIT} of the document's ${text} characters of text`
    : ''
  const head = `A batch may reach at most ${SHEET_MAX_WORK} cells; this one would reach ${work}`
  return today
    ? `${head} (${moving} operations that move cells and ${cleaning} that clear or clean them, in a document of ${carried} cells${clause})`
    : `${head} (${moving} operations that move cells, ${cleaning} that clear, clean or replace them and ${layout} that lay out rows, columns or merged cells, in a document of ${carried} cells and ${layoutOfSheetsNamed(stored, operations)} merged ranges and spans${clause})`
}

/**
 * A batch's work, judged before any of it is done: for each operation that
 * moves cells, the cells the stored document holds plus the cells the batch
 * writes (C + W, see {@link sheetCellsWritten}) plus the merged ranges and
 * spans its sheet holds (X: those stored, and the most each earlier
 * operation of the batch on that sheet may add); for each `clearRange`,
 * `splitText`, `removeDuplicates` and `trimWhitespace`, the smaller of the
 * range's area and C + W; for each `randomizeRange`, its range's rows plus
 * that; for each layout operation 1 + X, a `mergeCells` instead the smaller
 * of its area and C + W, plus X, plus the merges it makes; for each
 * `findReplace`, the smaller of its scope's area and C + W plus the text it
 * may read (one unit for every 32 characters of the document's text, and of
 * its formulas when they are searched; for a pattern, each text's units
 * read in (L + 1) × P steps, P its pattern's compiled size); and the merges
 * of its sheet (M) for a `setCells`, a `splitText`, a `removeDuplicates` and a
 * `randomizeRange`, nothing on a sheet without merges; nothing for any other operation. Each `splitText`,
 * `trimWhitespace` and `removeDuplicates` also counts one unit for every 32
 * characters of the document's text (T, `sheetTextMeasures`), whatever its
 * range. A batch whose work is above {@link SHEET_MAX_WORK} is refused.
 */
export const sheetBatchWork = (
  stored: SheetDocument,
  operations: readonly SheetOperation[],
  engines: SheetEngines
): number => workOf(stored, operations, engines.find).work

/** The refusal a request's shape alone gives: a split that cannot apply, a find pattern that cannot run. */
const shapeRefusalOf = (
  op: SheetOperation,
  find: SheetFindEngine | undefined
): SheetBatchRefusal | undefined => {
  if (op.op === 'splitText') return splitShapeRefusal(op)
  if (op.op !== 'findReplace') return undefined
  return find === undefined ? findCannotRun() : find.refusalOf(op)
}

/** {@link sheetBatchPrecheck}, answering the work it counted when it refuses nothing. */
const judgedBatch = (
  stored: SheetDocument,
  operations: readonly SheetOperation[],
  limits: SheetLimits,
  find: SheetFindEngine | undefined
): SheetBatchRefusal | { readonly work: number } => {
  const tooMany = tooManyOperationsRefusal(operations.length)
  if (tooMany !== undefined) return tooMany
  if (operations.length > 1 && operations.some((op) => op.op === 'goalSeek'))
    return refuse('A goal seek is sent in a batch of its own', 'sheet-goal-alone')
  const shape = operations.reduce<SheetBatchRefusal | undefined>(
    (refusal, op) => refusal ?? shapeRefusalOf(op, find),
    undefined
  )
  if (shape !== undefined) return shape
  const written = sheetCellsWritten(stored, operations)
  if (written > limits.maxCells) {
    return refuse(
      `A batch writes at most ${limits.maxCells} cells, the field's maxCells; this one writes ${written}`,
      'sheet-max-cells'
    )
  }
  const work = workOf(stored, operations, find)
  return work.work > SHEET_MAX_WORK
    ? refuse(workSentenceOf(stored, operations, work), 'sheet-max-work')
    : { work: work.work }
}

/**
 * The checks that refuse a batch before any of it is done, in order: more
 * operations than one batch may hold, a goal seek sharing its batch, a request whose shape alone cannot
 * apply (a split over more than one column or reaching past XFD, a find
 * pattern that cannot run), more cells written than the field's `maxCells`
 * (a cell written twice counting twice), more work than
 * {@link SHEET_MAX_WORK}. The operations use-case runs it on every attempt
 * before deciding whether the batch may land on the stored version, so a
 * batch that would be refused is answered 400, never 409.
 */
export const sheetBatchPrecheck = (
  stored: SheetDocument,
  operations: readonly SheetOperation[],
  limits: SheetLimits,
  engines: SheetEngines
): SheetBatchRefusal | undefined => {
  const judged = judgedBatch(stored, operations, limits, engines.find)
  return 'kind' in judged ? judged : undefined
}

/** The operations that change content: the cells they touch are known before they run. */
const CHANGES_CONTENT: ReadonlySet<SheetOperation['op']> = new Set([
  'setCells',
  ...CLEANS_CELLS,
  'setSettings',
  ...LAYS_OUT,
  'mergeCells',
  'findReplace',
  'goalSeek',
])

/** Whether an operation moves rows, columns, cells or sheets rather than changing content. */
export const isStructuralOperation = (op: SheetOperation): boolean => !CHANGES_CONTENT.has(op.op)

/** A split's range widened to the right by the columns its pieces may fill. */
const splitReachOf = (op: Op<'splitText'>): string => {
  const box = rectangleOf(op.range)
  if (box === undefined) return op.range
  return rangeOf({ ...box, right: Math.min(box.right + op.columns - 1, SHEET_MAX_COLUMNS) })
}

/** Every cell a sheet may have, as one range. */
const WHOLE_SHEET = rangeOf({ top: 1, left: 1, bottom: SHEET_MAX_ROWS, right: SHEET_MAX_COLUMNS })

/** The cells a replace may write: its range, its sheet whole, or every sheet whole. */
const replaceReachOf = (
  op: Op<'findReplace'>,
  sheetIds: readonly string[]
): readonly (readonly [string, string])[] => {
  if (op.sheet !== undefined) return [[op.sheet, op.range ?? WHOLE_SHEET]]
  return sheetIds.map((sheet) => [sheet, WHOLE_SHEET])
}

/**
 * The cells a batch's content operations touch, by sheet id: addresses and
 * ranges. A `Map`, so a sheet id is only ever a key of its own, whatever it
 * spells (`__proto__`, `constructor`, `toString`).
 */
const touchedRanges = (
  operations: readonly SheetOperation[],
  sheetIds: readonly string[]
): ReadonlyMap<string, readonly string[]> => {
  const pairs = operations.flatMap((op): readonly (readonly [string, string])[] => {
    if (op.op === 'setCells') return Object.keys(op.cells).map((address) => [op.sheet, address])
    if (op.op === 'splitText') return [[op.sheet, splitReachOf(op)]]
    if (op.op === 'mergeCells' || op.op === 'unmergeCells') return [[op.sheet, op.range]]
    if (op.op === 'findReplace') return replaceReachOf(op, sheetIds)
    if (op.op === 'goalSeek') return [[op.sheet, op.changing]]
    return isCleaning(op) ? [[op.sheet, op.range]] : []
  })
  return new Map(
    [...Map.groupBy(pairs, ([sheet]) => sheet)].map(([sheet, touched]) => [
      sheet,
      touched.map(([, range]) => range),
    ])
  )
}

/** One sheet's ranges as the log keeps them: one by one up to a bound, else their bounding range. */
const loggedRanges = (ranges: readonly string[]): readonly string[] => {
  const distinct = [...new Set(ranges)]
  if (distinct.length <= LOGGED_ADDRESSES_PER_SHEET) return distinct
  const corners = distinct.flatMap((range) => {
    const box = rectangleOf(range)
    return box === undefined
      ? []
      : [
          { row: box.top, column: box.left },
          { row: box.bottom, column: box.right },
        ]
  })
  const box = boundingRectangleOf(corners)
  return box === undefined ? [] : [rangeOf(box)]
}

/** What the edits log records of a batch that gave the document `version`. */
export const sheetEditOf = (
  operations: readonly SheetOperation[],
  version: number,
  sheetIds: readonly string[] = []
): SheetEdit => {
  const touched = touchedRanges(operations, sheetIds)
  return {
    version,
    structural: operations.some(isStructuralOperation),
    ranges: Object.fromEntries(
      [...touched].map(([sheet, ranges]) => [sheet, loggedRanges(ranges)] as const)
    ),
  }
}

/** The rectangles of a list of ranges; a range that does not read as one is left out. */
const rectanglesOf = (ranges: readonly string[]): readonly SheetRectangle[] =>
  ranges.flatMap((range) => rectangleOf(range) ?? [])

const overlaps = (a: readonly SheetRectangle[], b: readonly SheetRectangle[]): boolean =>
  a.some((one) => b.some((other) => rectanglesOverlap(one, other)))

/** The ranges an edit logged on the sheet `sheet`, read as the log's own key. */
const loggedOn = (edit: SheetEdit, sheet: string): readonly string[] =>
  Object.hasOwn(edit.ranges, sheet) ? (edit.ranges[sheet] ?? []) : []

/**
 * Whether a batch made on version `madeOn` may be applied to `stored`: always
 * on the version it was made on; on a newer one only when it changes content
 * alone, the log still holds every batch since, and none of them moved
 * anything or touched one of its cells.
 */
export const mayApplyOn = (
  stored: StoredSheetDocument,
  madeOn: number,
  operations: readonly SheetOperation[]
): boolean => {
  if (madeOn === stored.version) return true
  if (madeOn > stored.version || operations.some(isStructuralOperation)) return false
  const since = stored.edits.filter((edit) => edit.version > madeOn)
  if (since.length !== stored.version - madeOn) return false
  const ids = stored.sheets.map((sheet) => sheet.id)
  const mine = [...touchedRanges(operations, ids)].map(
    ([sheet, ranges]) => [sheet, rectanglesOf(ranges)] as const
  )
  return since.every(
    (edit) =>
      !edit.structural &&
      mine.every(
        ([sheet, rectangles]) => !overlaps(rectangles, rectanglesOf(loggedOn(edit, sheet)))
      )
  )
}

/** The operations that read the text of their scope again: what earlier replaces grew, they pay for. */
const READS_AGAIN: ReadonlySet<SheetOperation['op']> = new Set([
  'findReplace',
  'trimWhitespace',
  'splitText',
  'removeDuplicates',
])

/**
 * What an operation reading text pays, before it reads, for the text earlier
 * operations of the batch grew (G) or added (N): ⌈G / 32⌉, or for a pattern
 * ⌈(G + N) × P / 32⌉, drawn from what is left of the batch's work; the
 * refusal of the whole batch when it cannot be paid. Nothing when the batch
 * grew nothing.
 */
/* eslint-disable functional/immutable-data, functional/no-expression-statements, functional/prefer-immutable-types -- the draw comes from the batch's one working copy, the budget the writes draw from (sheet-working-copy-service.ts) */
export const sheetRereadRefusal = (
  copy: WorkingCopy,
  op: SheetOperation,
  index: number
): SheetBatchRefusal | undefined => {
  if (!READS_AGAIN.has(op.op) || (copy.grown === 0 && copy.added === 0)) return undefined
  const units =
    op.op === 'findReplace' && op.searchByRegex === true
      ? unitsOf((copy.grown + copy.added) * (copy.find?.programSize(op) ?? 0))
      : unitsOf(copy.grown)
  if (units <= copy.replaceUnits) {
    copy.replaceUnits -= units
    return undefined
  }
  return refuse(
    `A batch may reach at most ${SHEET_MAX_WORK} cells; operation ${index + 1} of this one would pass it reading again the text earlier replacements of the batch wrote, each ${CHARACTERS_PER_UNIT} characters read, or ${CHARACTERS_PER_UNIT} steps of a regular expression's search, counting one`,
    'sheet-max-work'
  )
}
/* eslint-enable functional/immutable-data, functional/no-expression-statements, functional/prefer-immutable-types -- back to the pure algebra */

/** The layout lists a stored sheet keeps, each with what it is called in a refusal. */
const LAYOUT_LISTS = [
  ['hiddenRows', 'hidden rows'],
  ['hiddenColumns', 'hidden columns'],
  ['rowGroups', 'row groups'],
  ['columnGroups', 'column groups'],
  ['rowHeights', 'row heights'],
  ['columnWidths', 'column widths'],
] as const

/**
 * The backstop before a document is written: no sheet keeps more merges or
 * spans than its schema reads, one comparison per list. The layout check
 * after each operation refuses first; this holds whatever else might.
 */
const overfullLayoutRefusal = (
  sheets: readonly SheetDocument['sheets'][number][]
): SheetBatchRefusal | undefined => {
  const refusalOf = (sheet: SheetDocument['sheets'][number]): SheetBatchRefusal | undefined => {
    const merges = sheet.merges?.length ?? 0
    if (merges > SHEET_MAX_MERGES) {
      return refuse(
        `A sheet holds at most ${SHEET_MAX_MERGES} merged ranges; this change would give sheet ${sheet.id} ${merges}`,
        'sheet-max-merges'
      )
    }
    const over = LAYOUT_LISTS.find(([key]) => (sheet[key]?.length ?? 0) > SHEET_MAX_SPANS)
    return over === undefined
      ? undefined
      : refuse(
          `A sheet holds at most ${SHEET_MAX_SPANS} spans of ${over[1]}; this change would give sheet ${sheet.id} ${sheet[over[0]]?.length ?? 0}`,
          'sheet-max-spans'
        )
  }
  return sheets.reduce<SheetBatchRefusal | undefined>(
    (refusal, sheet) => refusal ?? refusalOf(sheet),
    undefined
  )
}

/**
 * Apply `operations` to `stored`, giving the document version `stored.version + 1`.
 * Refused whole, before any operation applies, when it holds too many
 * operations, writes more cells than the field's `maxCells` or would move more
 * than {@link SHEET_MAX_WORK} cells ({@link sheetBatchPrecheck}); then when an operation cannot apply,
 * when `recalculate` refuses its formulas (a formula ceiling, the step
 * ceiling), or when the result crosses a ceiling. The batch is applied on one
 * working copy of the document, never a copy per operation.
 */
/* eslint-disable max-params -- how formulas are computed and the engines a batch is given (find, layout), side by side */
export const applySheetBatch = (
  stored: StoredSheetDocument,
  operations: readonly SheetOperation[],
  limits: SheetLimits,
  recalculate: SheetRecalculation,
  engines: SheetEngines
): SheetBatchApplied | SheetBatchRefusal => {
  /* eslint-enable max-params -- the parameters above only */
  const before = judgedBatch(stored, operations, limits, engines.find)
  if ('kind' in before) return before
  const copy = openWorkingCopy(
    stored.sheets,
    stored.settings,
    SHEET_MAX_WORK - before.work,
    engines
  )
  const refused = operations.reduce<SheetBatchRefusal | undefined>(
    (refusal, op, index) =>
      refusal ?? sheetRereadRefusal(copy, op, index) ?? applyOperation(copy, op),
    undefined
  )
  if (refused !== undefined) return refused
  const uncomputed = recalculate(copy, operations)
  if (uncomputed !== undefined) return uncomputed
  const result = closeWorkingCopy(copy)
  const overfull = overfullLayoutRefusal(result.sheets)
  if (overfull !== undefined) return overfull
  const version = stored.version + 1
  const next: SheetDocument = {
    version,
    sheets: result.sheets,
    ...(result.settings === undefined ? {} : { settings: result.settings }),
  }
  if (sheetCellCount(next) > limits.maxCells) {
    return refuse(
      `The document would hold more than ${limits.maxCells} cells, the field's maxCells`,
      'sheet-max-cells'
    )
  }
  const ids = [...new Set([...stored.sheets, ...next.sheets].map((sheet) => sheet.id))]
  const edits = [...stored.edits, sheetEditOf(operations, version, ids)].slice(-SHEET_EDIT_LOG_SIZE)
  const document = { ...next, edits }
  const serialized = JSON.stringify(document)
  const bytes = new TextEncoder().encode(serialized).length
  if (bytes > limits.maxBytes) {
    return refuse(
      `The document would weigh more than ${limits.maxBytes} bytes, the field's maxBytes`,
      'sheet-max-bytes'
    )
  }
  return { kind: 'applied', document, serialized, bytes, reached: result.reached }
}
