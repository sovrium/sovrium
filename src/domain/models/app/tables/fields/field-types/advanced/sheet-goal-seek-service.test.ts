/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { applySheetBatch, type SheetBatchApplied } from './sheet-batch-service'
import { SHEET_ENGINES } from './sheet-engines-service'
import { GOAL_SEEK_MAX_TRIES } from './sheet-field-operations'
import { seekGoal } from './sheet-goal-seek-service'
import {
  goalModelOf,
  recalculateSheet,
  recalculateWorkingCopy,
  type SheetRecalculated,
} from './sheet-recalculation-service'
import { openWorkingCopy, type SheetBatchRefusal } from './sheet-working-copy-service'
import type { StoredSheetDocument } from './sheet-document-service'
import type { SheetCell } from './sheet-field-document'
import type { SheetOperation } from './sheet-field-operations'

const goal = (to: number, tries?: number) => ({
  set: 'B5',
  to,
  changing: 'B2',
  ...(tries === undefined ? {} : { tries }),
})

/** A model as a function, counting its computations. */
const counted = (f: (x: number) => number | undefined) => {
  const seen: number[] = []
  return {
    seen,
    compute: (x: number) => {
      seen.push(x)
      return f(x)
    },
  }
}

/** A model whose second point moves so little that the secant step overflows. */
const tiny = (x: number) => (x === 1e308 ? 0 : 1e-300)

const refusalOf = (result: ReturnType<typeof seekGoal>): SheetBatchRefusal => {
  if (result.kind !== 'refused') throw new Error(`found at ${result.x}`)
  return result
}

describe('the search', () => {
  test('a linear model from 25 to 1200 is found at 35 in three computations', () => {
    const model = counted((x) => x * 120 - 3000)
    expect(seekGoal(goal(1200), 25, model.compute)).toEqual({
      kind: 'found',
      x: 35,
      computations: 3,
    })
    expect(model.seen).toEqual([25, 25.25, 35])
  })

  test('with two tries it is not found after two', () => {
    const refused = refusalOf(seekGoal(goal(1200, 2), 25, (x) => x * 120 - 3000))
    expect(refused.code).toBe('sheet-goal-not-found')
    expect(refused.message).toBe(
      'Goal seek found no value of B2 for which B5 gives 1200, in 2 tries'
    )
  })

  test('150 guests give 28 in three', () => {
    expect(seekGoal(goal(1200), 25, (x) => x * 150 - 3000)).toEqual({
      kind: 'found',
      x: 28,
      computations: 3,
    })
  })

  test('a square from 1 to 2 is found at the seventh computation within 2e-7', () => {
    const found = seekGoal(goal(2), 1, (x) => x * x)
    if (found.kind !== 'found') throw new Error(found.message)
    expect(found.computations).toBe(7)
    expect(Math.abs(found.x * found.x - 2)).toBeLessThanOrEqual(2e-7)
    expect(refusalOf(seekGoal(goal(2, 4), 1, (x) => x * x)).message).toContain('in 4 tries')
  })

  test('four times x from an empty cell (0) to 100 gives 25 in three', () => {
    expect(seekGoal(goal(100), 0, (x) => x * 4)).toEqual({ kind: 'found', x: 25, computations: 3 })
  })

  test('a constant is not found after two: f₁ = f₀', () => {
    expect(refusalOf(seekGoal(goal(5000), 25, () => 1200)).message).toContain('in 2 tries')
  })

  test('a first value that is not a finite number is not found after one', () => {
    expect(refusalOf(seekGoal(goal(10), 25, () => undefined)).message).toContain('in 1 tries')
    expect(refusalOf(seekGoal(goal(10), 25, () => Number.NaN)).message).toContain('in 1 tries')
  })

  test('a model already at its target is found at x₀ in one computation', () => {
    expect(seekGoal(goal(0), 25, (x) => x * 120 - 3000)).toEqual({
      kind: 'found',
      x: 25,
      computations: 1,
    })
  })

  test('an x that overflows to infinity is not found', () => {
    expect(refusalOf(seekGoal(goal(1e308), 1e308, tiny)).code).toBe('sheet-goal-not-found')
  })

  test('a refusal of the computation ends the search with it', () => {
    const stepped = { kind: 'refused', message: 'out', code: 'sheet-max-steps' } as const
    expect(seekGoal(goal(2), 1, () => stepped)).toBe(stepped)
  })
})

const LIMITS = { maxCells: 200_000, maxBytes: 10 * 1024 * 1024 }

const documentOf = (cells: Readonly<Record<string, SheetCell>>): StoredSheetDocument => ({
  version: 1,
  edits: [],
  sheets: [{ id: 'sheet1', name: 'Sheet1', rowCount: 1000, columnCount: 26, cells }],
})

const PROFIT = documentOf({
  B2: { v: 25 },
  B3: { v: 120 },
  B4: { v: 3000 },
  B5: { f: '=B2*B3-B4', v: 0 },
})
const SQUARE = documentOf({ B2: { v: 1 }, C2: { f: '=B2*B2', v: 1 } })

/** R: the recalculation of a one-operation batch on the same document, as the server applies it. */
const recalculatedOf = (stored: StoredSheetDocument, write: SheetOperation): SheetRecalculated => {
  const seen: SheetRecalculated[] = []
  const applied = applySheetBatch(
    stored,
    [write],
    LIMITS,
    (working, operations) => {
      const result = recalculateWorkingCopy(working, operations, stored.settings)
      if (result.kind === 'refused') return result
      seen.push(result)
      return undefined
    },
    SHEET_ENGINES
  )
  if (applied.kind !== 'applied') throw new Error(applied.message)
  return seen[0]!
}

/** R: the recalculation of `setCells { <changing>: x₀ }`. */
const recalculatedAt = (stored: StoredSheetDocument, x0: number, changing = 'B2') =>
  recalculatedOf(stored, { op: 'setCells', sheet: 'sheet1', cells: { [changing]: { value: x0 } } })

/**
 * The goal seek's steps on a document: the counter factory's calls, every
 * cell written, and the writes and steps of each computation.
 */
const goalStepsOf = (
  stored: StoredSheetDocument,
  set: string,
  to: number,
  goal: { readonly changing?: string; readonly tries?: number } = {}
) => {
  const { changing = 'B2' } = goal
  const copy = openWorkingCopy(stored.sheets, stored.settings)
  let counters = 0
  let writes = 0
  const model = goalModelOf(copy, { sheet: 'sheet1', set, changing }, stored.settings, {
    onCounter: () => (counters += 1),
    onWrite: () => (writes += 1),
  })
  if ('kind' in model) throw new Error(model.message)
  const perTry: { readonly writes: number; readonly steps: number }[] = []
  const found = seekGoal({ set, to, changing, tries: goal.tries }, model.start, (x) => {
    const [writesBefore, stepsBefore] = [writes, model.steps()]
    const computed = model.compute(x)
    perTry.push({ writes: writes - writesBefore, steps: model.steps() - stepsBefore })
    return computed
  })
  return { found, steps: model.steps(), counters, writes, perTry }
}

describe('the charge, in counts', () => {
  test('the linear model uses R.steps + 2 × R.parts.evaluating steps, under one counter', () => {
    const r = recalculatedAt(PROFIT, 25)
    const sought = goalStepsOf(PROFIT, 'B5', 1200)
    expect(sought.found).toMatchObject({ kind: 'found', x: 35, computations: 3 })
    expect(sought.steps).toBe(r.steps + 2 * r.parts.evaluating)
    expect(sought.counters).toBe(1)
  })

  test('the square uses R.steps + 6 × R.parts.evaluating steps', () => {
    const r = recalculatedAt(SQUARE, 1)
    const sought = goalStepsOf(SQUARE, 'C2', 2)
    expect(sought.found).toMatchObject({ kind: 'found', computations: 7 })
    expect(sought.steps).toBe(r.steps + 6 * r.parts.evaluating)
  })

  test('definitions a formula calls are read once per application, not per try', () => {
    const stored: StoredSheetDocument = {
      ...PROFIT,
      settings: {
        functions: [
          { name: 'PROFIT', params: ['price', 'seats', 'costs'], formula: '=price*seats-costs' },
        ],
      },
      sheets: [
        {
          ...PROFIT.sheets[0]!,
          cells: { ...PROFIT.sheets[0]!.cells, D5: { f: '=PROFIT(B2,B3,B4)', v: 0 } },
        },
      ],
    }
    const r = recalculatedAt(stored, 25)
    const sought = goalStepsOf(stored, 'D5', 1200)
    expect(sought.found).toMatchObject({ kind: 'found', computations: 3 })
    expect(sought.steps).toBe(r.steps + 2 * r.parts.evaluating)
  })

  test('the step past 1,000,000 is never taken: refused at the first k whose charge passes it', () => {
    const stored: StoredSheetDocument = {
      ...SQUARE,
      sheets: [
        {
          ...SQUARE.sheets[0]!,
          rowCount: 100_000,
          cells: {
            B2: { v: 1 },
            E2: { f: '=B2*B2+SUM(C1:C100000)*0+SUM(D1:D100000)*0', v: 1 },
          },
        },
      ],
    }
    const r = recalculatedAt(stored, 1)
    const evaluating = r.parts.evaluating
    const k = Array.from({ length: 100 }, (_, index) => index + 1).find(
      (tries) => r.steps + (tries - 1) * evaluating > 1_000_000
    )!
    const sought = goalStepsOf(stored, 'E2', 2)
    console.log(`costly square: R.steps ${r.steps}, E ${evaluating}, k ${k}, used ${sought.steps}`)
    expect(sought.found).toMatchObject({ kind: 'refused', code: 'sheet-max-steps' })
    expect(sought.steps).toBeLessThanOrEqual(1_000_000)
    expect(sought.steps).toBeGreaterThanOrEqual(r.steps + (k - 2) * evaluating)
    expect(sought.steps).toBeLessThan(r.steps + (k - 1) * evaluating)
    const four = applySheetBatch(
      stored,
      [{ op: 'goalSeek', sheet: 'sheet1', set: 'E2', to: 2, changing: 'B2', tries: 4 }],
      LIMITS,
      recalculateSheet(stored),
      SHEET_ENGINES
    )
    expect(four).toMatchObject({ kind: 'refused', code: 'sheet-goal-not-found' })
    expect(k).toBe(5)
  })
})

const seek = (stored: StoredSheetDocument, operation: Record<string, unknown>) =>
  applySheetBatch(
    stored,
    [{ op: 'goalSeek', sheet: 'sheet1', ...operation } as SheetOperation],
    LIMITS,
    recalculateSheet(stored),
    SHEET_ENGINES
  )

describe('a goal seek applied', () => {
  test('stores the value found and the formula computed again, one version higher', () => {
    const result = seek(PROFIT, { set: 'B5', to: 1200, changing: 'B2' }) as SheetBatchApplied
    expect(result.kind).toBe('applied')
    expect(result.document.version).toBe(2)
    expect(result.reached['sheet1']).toEqual({ B2: { v: 35 }, B5: { f: '=B2*B3-B4', v: 1200 } })
    expect(result.document.edits.at(-1)).toEqual({
      version: 2,
      structural: false,
      ranges: { sheet1: ['B2'] },
    })
  })

  test('an empty changing cell found at x₀ holds 0, and the version still moves', () => {
    const stored = documentOf({ E2: { f: '=D2*4', v: 0 } })
    const result = seek(stored, { set: 'E2', to: 0, changing: 'D2' }) as SheetBatchApplied
    expect(result.document.version).toBe(2)
    expect(result.document.sheets[0]!.cells['D2']).toEqual({ v: 0 })
  })

  test.each([
    [{ set: 'B3', to: 1, changing: 'B2' }, 'sheet-goal-set', 'Cell B3 holds no formula'],
    [{ set: 'C9', to: 1, changing: 'B2' }, 'sheet-goal-set', 'Cell C9 holds no formula'],
    [{ set: 'B5', to: 1, changing: 'B5' }, 'sheet-goal-changing', 'Cell B5 holds a formula'],
    [{ set: 'B5', to: 1, changing: 'A1' }, 'sheet-goal-changing', 'Cell A1 holds a formula'],
    [{ set: 'B5', to: 1, changing: 'A2' }, 'sheet-goal-changing', 'Cell A2 holds a formula'],
    [{ set: 'B5', to: 1, changing: 'B2000' }, 'sheet-outside', 'Cell B2000 is outside'],
    [{ sheet: 'gone', set: 'B5', to: 1, changing: 'B2' }, 'sheet-not-found', 'no sheet'],
  ])('is judged before any computation (%#)', (operation, code, words) => {
    const stored = documentOf({ ...PROFIT.sheets[0]!.cells, A1: { v: 'Budget' }, A2: { v: true } })
    const result = seek(stored, operation)
    expect(result).toMatchObject({ kind: 'refused', code })
    expect((result as SheetBatchRefusal).message).toContain(words)
  })
})

/** A circle of 1,000 formulas reading B1 (A1 reads A2 … A1000 reads A1), and `d1` in D1. */
const circleOf = (d1: string): StoredSheetDocument =>
  documentOf({
    ...Object.fromEntries(
      Array.from({ length: 1000 }, (_, index) => [
        `A${index + 1}`,
        { f: `=A${index === 999 ? 1 : index + 2}+B1`, v: 0 },
      ])
    ),
    D1: { f: d1, v: 1 },
  })

describe('a circle reading the changing cell', () => {
  test('is written by the first computation only: 100 tries write 1,200 cells', () => {
    const stored = circleOf('=B1*B1+1')
    const r = recalculatedAt(stored, 0, 'B1')
    const sought = goalStepsOf(stored, 'D1', 0, { changing: 'B1' })
    expect(sought.found).toMatchObject({ kind: 'refused', code: 'sheet-goal-not-found' })
    expect((sought.found as SheetBatchRefusal).message).toContain('in 100 tries')
    expect(sought.steps).toBe(r.steps + 99 * r.parts.evaluating)
    expect(sought.writes).toBe(1200)
    expect(sought.perTry[0]?.writes).toBe(1002)
    expect(sought.perTry.slice(1).every((one) => one.writes <= one.steps)).toBe(true)
  })

  test('a linear model beside it is found at 25 in three, 1,006 writes, the circle answered as an error', () => {
    const stored = circleOf('=B1*4')
    const sought = goalStepsOf(stored, 'D1', 100, { changing: 'B1' })
    expect(sought.found).toEqual({ kind: 'found', x: 25, computations: 3 })
    expect(sought.writes).toBe(1006)
    const applied = seek(stored, { set: 'D1', to: 100, changing: 'B1' }) as SheetBatchApplied
    const reached = applied.reached['sheet1'] ?? {}
    expect(reached['D1']).toMatchObject({ v: 100 })
    expect(
      Array.from({ length: 1000 }, (_, index) => reached[`A${index + 1}`]?.e).every(
        (code) => code === 'cycle'
      )
    ).toBe(true)
  })
})

describe('the formula of set is computed, never read as stored', () => {
  // C1 holds 7 and D1 doubles it, stored with a stale 99; D1 does not read B1
  const stale = documentOf({ C1: { v: 7 }, D1: { f: '=C1*2', v: 99 } })

  test('the stale 99 is not found, in two tries; 14 is found at x₀ in one', () => {
    const notFound = goalStepsOf(stale, 'D1', 99, { changing: 'B1' })
    expect((notFound.found as SheetBatchRefusal).message).toContain('in 2 tries')
    const found = goalStepsOf(stale, 'D1', 14, { changing: 'B1' })
    expect(found.found).toEqual({ kind: 'found', x: 0, computations: 1 })
    const rD = recalculatedOf(stale, {
      op: 'setCells',
      sheet: 'sheet1',
      cells: { D1: { formula: '=C1*2' } },
    })
    expect(notFound.steps - found.steps).toBe(rD.parts.evaluating)
  })

  test('found, the version moves and the answer carries D1 computed and B1 at 0', () => {
    const applied = seek(stale, { set: 'D1', to: 14, changing: 'B1' }) as SheetBatchApplied
    expect(applied.document.version).toBe(2)
    expect(applied.reached['sheet1']).toMatchObject({ D1: { v: 14 }, B1: { v: 0 } })
    expect(seek(stale, { set: 'D1', to: 99, changing: 'B1' })).toMatchObject({
      kind: 'refused',
      code: 'sheet-goal-not-found',
    })
  })
})

describe('the bounds of a goal seek', () => {
  test('an empty text starts from 0; a lone space is refused', () => {
    const stored = documentOf({ D2: { v: '' }, E2: { f: '=D2*4', v: 0 }, F2: { v: ' ' } })
    const found = seek(stored, { set: 'E2', to: 100, changing: 'D2' }) as SheetBatchApplied
    expect(found.document.sheets[0]!.cells['D2']).toEqual({ v: 25 })
    expect(seek(stored, { set: 'E2', to: 100, changing: 'F2' })).toMatchObject({
      code: 'sheet-goal-changing',
    })
  })

  test('tries past the most a goal seek makes are held to it', () => {
    const model = counted((x) => x * x + 1)
    const refused = refusalOf(seekGoal({ ...goal(0), tries: 101 }, 1, model.compute))
    expect(refused.message).toContain('in 100 tries')
    expect(model.seen).toHaveLength(GOAL_SEEK_MAX_TRIES)
  })
})

describe('the figures of the unit contract', () => {
  test('are printed for the report', () => {
    const figures = [
      ['linear', recalculatedAt(PROFIT, 25)],
      ['square', recalculatedAt(SQUARE, 1)],
    ] as const
    for (const [name, r] of figures) {
      console.log(`${name}: R.steps ${r.steps}, R.parts ${JSON.stringify(r.parts)}`)
    }
    expect(figures).toHaveLength(2)
  })
})
