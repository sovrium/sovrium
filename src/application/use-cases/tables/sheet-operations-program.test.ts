/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Option } from 'effect'
import { emptySheetDocument } from '@/domain/models/app/tables/fields/field-types/advanced/sheet-document-service'
import { sheetWriteMarkOf } from '@/domain/models/app/tables/fields/field-types/advanced/sheet-write-validation'
import {
  runSheetBatch,
  SHEET_MAX_REBASES,
  type SheetDocumentStore,
} from './sheet-operations-program'
import type { SheetOperationsRequest } from '@/domain/models/api/tables/operations'

/**
 * The rebase bound: a batch that loses the version race is applied again on
 * the newer version at most three times before the 409. Two concurrent
 * requests in an end-to-end spec cannot force a fourth loss, so the bound is
 * held here, against a store whose conditional update fails a set number of
 * times, each loss standing for another batch landing on an untouched cell.
 */

const LIMITS = { maxCells: 50_000, maxBytes: 5 * 1024 * 1024 }

const KEYS = { summaryKey: '2', summaryKeys: ['2'] }

const REQUEST: SheetOperationsRequest = {
  version: 0,
  operations: [{ op: 'setCells', sheet: 'sheet1', cells: { A1: { value: 'Rent' } } }],
}

/** A store whose commit loses `losses` races, a peer batch writing a far cell each time. */
const racingStore = (losses: number) => {
  const state = { stored: { ...emptySheetDocument(), edits: [] } as unknown, commits: 0 }
  const peerLands = () => {
    const current = state.stored as { version: number; edits: readonly unknown[] }
    const version = current.version + 1
    state.stored = {
      ...current,
      version,
      edits: [
        ...current.edits,
        { version, structural: false, ranges: { sheet1: [`Z${version}`] } },
      ],
    }
  }
  const store: SheetDocumentStore<never, never> = {
    read: Effect.sync(() => Option.some(state.stored)),
    commit: (document) =>
      Effect.sync(() => {
        state.commits += 1
        if (state.commits <= losses) {
          peerLands()
          return 'stale' as const
        }
        const mark = sheetWriteMarkOf(document)
        const current = state.stored as { version: number }
        if (mark?.expectedVersion !== current.version) return 'stale' as const
        state.stored = document
        return 'stored' as const
      }),
  }
  return { store, state }
}

describe('runSheetBatch', () => {
  test(`three lost races then a win stores the batch, rebased`, async () => {
    const { store, state } = racingStore(SHEET_MAX_REBASES)
    const outcome = await Effect.runPromise(runSheetBatch(store, REQUEST, LIMITS, KEYS))
    expect(outcome).toMatchObject({ kind: 'stored', version: 4, rebased: true })
    expect(state.commits).toBe(4)
  })

  test('four lost races answer the conflict with the current version, storing nothing', async () => {
    const { store, state } = racingStore(SHEET_MAX_REBASES + 1)
    const outcome = await Effect.runPromise(runSheetBatch(store, REQUEST, LIMITS, KEYS))
    expect(outcome).toEqual({ kind: 'conflict', version: 4 })
    expect(state.commits).toBe(4)
    expect(JSON.stringify(state.stored)).not.toContain('Rent')
  })

  test('a batch on the current version is stored at once, not rebased', async () => {
    const { store } = racingStore(0)
    const outcome = await Effect.runPromise(runSheetBatch(store, REQUEST, LIMITS, KEYS))
    expect(outcome).toEqual({
      kind: 'stored',
      version: 1,
      rebased: false,
      cells: { sheet1: { A1: { v: 'Rent' } } },
    })
  })

  test('a batch writing the definitions lands only on the version it was made on: a lost race is a 409', async () => {
    const names: SheetOperationsRequest = {
      version: 0,
      operations: [
        {
          op: 'setSettings',
          settings: { names: [{ name: 'rent', sheet: 'sheet1', range: 'A1' }] },
        },
      ],
    }
    const lost = racingStore(1)
    const outcome = await Effect.runPromise(runSheetBatch(lost.store, names, LIMITS, KEYS))
    expect(outcome).toEqual({ kind: 'conflict', version: 1 })
    expect(lost.state.commits).toBe(1)
    const content = racingStore(1)
    const rebased = await Effect.runPromise(runSheetBatch(content.store, REQUEST, LIMITS, KEYS))
    expect(rebased).toMatchObject({ kind: 'stored', version: 2, rebased: true })
    const fresh = racingStore(0)
    const stored = await Effect.runPromise(runSheetBatch(fresh.store, names, LIMITS, KEYS))
    expect(stored).toMatchObject({ kind: 'stored', version: 1, rebased: false })
  })

  test('a formula is computed on the server: the program applies the batch with recalculateSheet', async () => {
    const { store } = racingStore(0)
    const formula: SheetOperationsRequest = {
      version: 0,
      operations: [{ op: 'setCells', sheet: 'sheet1', cells: { A1: { formula: '=1+1' } } }],
    }
    const outcome = await Effect.runPromise(runSheetBatch(store, formula, LIMITS, KEYS))
    expect(outcome).toMatchObject({
      kind: 'stored',
      cells: { sheet1: { A1: { f: '=1+1', v: 2 } } },
    })
  })

  test('a missing record and a refused batch commit nothing', async () => {
    const missing: SheetDocumentStore<never, never> = {
      read: Effect.succeedNone,
      commit: () => Effect.die('never committed'),
    }
    expect(await Effect.runPromise(runSheetBatch(missing, REQUEST, LIMITS, KEYS))).toEqual({
      kind: 'missing',
    })
    const { store, state } = racingStore(0)
    const refused = await Effect.runPromise(
      runSheetBatch(
        store,
        { version: 0, operations: [{ op: 'deleteSheet', sheet: 'sheet1' }] },
        LIMITS,
        KEYS
      )
    )
    expect(refused.kind).toBe('refused')
    expect(state.commits).toBe(0)
  })

  test('a batch the precheck refuses is answered 400 on any version, never 409', async () => {
    const { store, state } = racingStore(0)
    const stored = state.stored as { version: number }
    state.stored = { ...stored, version: 40 }
    const cells = Object.fromEntries(
      Array.from({ length: 70_000 }, (_, index) => [`A${index + 1}`, { value: index }])
    )
    const outcome = await Effect.runPromise(
      runSheetBatch(
        store,
        { version: 8, operations: [{ op: 'setCells', sheet: 'sheet1', cells }] },
        LIMITS,
        KEYS
      )
    )
    expect(outcome).toMatchObject({ kind: 'refused', refusal: { code: 'sheet-max-cells' } })
    expect(state.commits).toBe(0)
  })
})
