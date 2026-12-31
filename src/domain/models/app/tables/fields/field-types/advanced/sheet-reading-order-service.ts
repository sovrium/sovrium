/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The order a sheet batch reads its formulas in (`sheet-recalculation-service.ts`):
 * the cells the batch writes with a formula first, in the order it writes
 * them, then those a replace searching formulas rewrote, then every other in
 * document order. Pure, no I/O.
 */

/* eslint-disable functional/immutable-data, functional/no-expression-statements, functional/prefer-immutable-types -- the cells already ordered, kept in one set local to the call so each is read once */

import { positionOf } from './sheet-address-service'
import {
  cellsOf,
  keyOf,
  workingSheetOf,
  type WorkingCopy,
  type WorkingSheet,
} from './sheet-working-copy-service'
import type { SheetOperation } from './sheet-field-operations'

/** The keys of one sheet's formula cells, in document order (row by row, left to right). */
const formulaKeysOf = (sheet: Readonly<WorkingSheet>): readonly number[] => {
  if (sheet.copy !== undefined) {
    return [...sheet.copy]
      .filter(([, cell]) => cell.f !== undefined)
      .map(([key]) => key)
      .toSorted((left, right) => left - right)
  }
  return Object.keys(sheet.stored)
    .flatMap((address) => {
      const position = sheet.stored[address]?.f === undefined ? undefined : positionOf(address)
      return position === undefined ? [] : [keyOf(position.row, position.column)]
    })
    .toSorted((left, right) => left - right)
}

/** A formula cell to read: its sheet, its key, and whether the batch writes it. */
export interface ToRead {
  readonly sheet: WorkingSheet
  readonly key: number
  readonly written: boolean
}

/** The cells of the batch's operations written with a formula that still holds one, in the order written. */
const writtenFormulasOf = (
  copy: WorkingCopy,
  operations: readonly SheetOperation[],
  seen: Set<string>
): readonly ToRead[] =>
  operations.flatMap((op) => {
    const sheet = op.op === 'setCells' ? workingSheetOf(copy, op.sheet) : undefined
    if (sheet === undefined || op.op !== 'setCells') return []
    return Object.entries(op.cells).flatMap(([address, input]) => {
      const position = input.formula === undefined ? undefined : positionOf(address)
      if (position === undefined) return []
      const key = keyOf(position.row, position.column)
      const id = `${sheet.id}\u0000${key}`
      if (seen.has(id) || cellsOf(sheet).get(key)?.f === undefined) return []
      seen.add(id)
      return [{ sheet, key, written: true }]
    })
  })

/**
 * The formulas a `findReplace` searching formulas rewrote: the cells of its
 * sheets the batch reached that hold a formula, each read as written.
 */
const replacedFormulasOf = (
  copy: WorkingCopy,
  operations: readonly SheetOperation[],
  seen: Set<string>
): readonly ToRead[] =>
  operations.flatMap((op) => {
    if (op.op !== 'findReplace' || op.includeFormulas !== true) return []
    const sheets = copy.sheets.filter((sheet) => op.sheet === undefined || sheet.id === op.sheet)
    return sheets.flatMap((sheet) =>
      [...(copy.reached.get(sheet.id) ?? [])].flatMap((key) => {
        const id = `${sheet.id}\u0000${key}`
        if (seen.has(id) || cellsOf(sheet).get(key)?.f === undefined) return []
        seen.add(id)
        return [{ sheet, key, written: true }]
      })
    )
  })

/**
 * Every formula cell of the working copy in the order it is read: the ones
 * the batch writes first, in the order it writes them, then every other in
 * document order.
 */
export const readingOrderOf = (
  copy: WorkingCopy,
  operations: readonly SheetOperation[]
): readonly ToRead[] => {
  const seen = new Set<string>()
  const written = [
    ...writtenFormulasOf(copy, operations, seen),
    ...replacedFormulasOf(copy, operations, seen),
  ]
  const others = copy.sheets.flatMap((sheet) =>
    formulaKeysOf(sheet)
      .filter((key) => !seen.has(`${sheet.id}\u0000${key}`))
      .map((key) => ({ sheet, key, written: false }))
  )
  return [...written, ...others]
}
