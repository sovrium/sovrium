/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What reading a sheet's layout needs, whatever the batch does: which
 * operations lay a sheet out, whether a sheet has a layout, the batch's copy
 * of it opened on first use, its merged ranges read without opening the
 * spans, and the refusal of a removal or a shuffle over a merge. The layout
 * operations themselves, their carry and the cover sweep are passed in as an
 * engine (`SheetLayoutEngine`), so the spreadsheet editor in the browser
 * loads them only when a sheet is laid out or edited.
 * Pure for its callers: no I/O, no Effect.
 */

import {
  positionOf,
  rangeOf,
  rectanglesOverlap,
  type SheetRectangle,
} from './sheet-address-service'
import {
  holdsLayout,
  openLayout,
  storedMergesOf,
  type WorkingLayout,
} from './sheet-layout-copy-service'
import { refuse, type SheetBatchRefusal, type WorkingSheet } from './sheet-working-copy-service'
import type { SheetOperation } from './sheet-field-operations'

/* eslint-disable functional/immutable-data, functional/no-expression-statements, functional/prefer-immutable-types -- the batch's copy of a sheet's layout, opened in place once (see sheet-working-copy-service.ts) */

type Op<T extends SheetOperation['op']> = Extract<SheetOperation, { readonly op: T }>

/** The operations that lay a sheet out and move no cell. */
export type SheetLayoutOperation = Op<
  | 'mergeCells'
  | 'unmergeCells'
  | 'setFrozen'
  | 'hideRows'
  | 'showRows'
  | 'hideColumns'
  | 'showColumns'
  | 'groupRows'
  | 'ungroupRows'
  | 'groupColumns'
  | 'ungroupColumns'
  | 'setGroupCollapsed'
  | 'resizeRows'
  | 'resizeColumns'
>

const LAYOUT: ReadonlySet<SheetOperation['op']> = new Set([
  'mergeCells',
  'unmergeCells',
  'setFrozen',
  'hideRows',
  'showRows',
  'hideColumns',
  'showColumns',
  'groupRows',
  'ungroupRows',
  'groupColumns',
  'ungroupColumns',
  'setGroupCollapsed',
  'resizeRows',
  'resizeColumns',
])

/** Whether an operation lays a sheet out. */
export const isLayoutOperation = (op: SheetOperation): op is SheetLayoutOperation =>
  LAYOUT.has(op.op)

/** Whether a sheet of the working copy has a layout: opened by the batch, or stored. */
export const hasLayout = (sheet: WorkingSheet): boolean =>
  sheet.layout !== undefined || holdsLayout(sheet.storedLayout)

/** The batch's copy of a sheet's layout, opened the first time it is asked for. */
export const layoutOf = (sheet: WorkingSheet): WorkingLayout => {
  if (sheet.layout !== undefined) return sheet.layout
  const opened = openLayout(sheet.storedLayout)
  sheet.layout = opened
  return opened
}

/**
 * A sheet's merged ranges, read without opening its layout: the batch's copy
 * once opened, else the stored merges alone, so a check reading merges never
 * opens the spans.
 */
export const mergesOf = (sheet: WorkingSheet): readonly SheetRectangle[] =>
  sheet.layout?.merges ?? storedMergesOf(sheet.storedLayout)

/** The refusal of rows removed or shuffled over a range holding a merge. */
export const rangeHoldsMergeRefusal = (
  sheet: WorkingSheet,
  box: SheetRectangle,
  range: string
): SheetBatchRefusal | undefined => {
  const merge = mergesOf(sheet).find((candidate) => rectanglesOverlap(candidate, box))
  return merge === undefined
    ? undefined
    : refuse(
        `Range ${range} holds merged cells (${rangeOf(merge)}): its rows cannot be removed or shuffled while it does`,
        'sheet-range-holds-merge'
      )
}

/**
 * Whether a `setCells` writes only cells no merge of its sheet can cover:
 * the box around its cells meets no merged range. Read without the layout
 * engine (the cells once, the merges once), so such a write applies at once.
 */
export const writesBesideMerges = (
  sheet: WorkingSheet,
  op: Extract<SheetOperation, { readonly op: 'setCells' }>
): boolean => {
  const positions = Object.keys(op.cells).flatMap((address) => positionOf(address) ?? [])
  if (positions.length === 0) return true
  const box = positions.reduce(
    (around, at) => ({
      top: Math.min(around.top, at.row),
      bottom: Math.max(around.bottom, at.row),
      left: Math.min(around.left, at.column),
      right: Math.max(around.right, at.column),
    }),
    { top: Infinity, bottom: 0, left: Infinity, right: 0 }
  )
  return !mergesOf(sheet).some((merge) => rectanglesOverlap(merge, box))
}
