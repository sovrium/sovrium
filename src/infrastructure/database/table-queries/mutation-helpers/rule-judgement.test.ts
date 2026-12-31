/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import { beyondOrganizations } from '@/infrastructure/database/table-queries/statement/tenant-relation'
import { canonicalRecordId, holdRecords, readJudgedRows } from './rule-judgement'
import type { App } from '@/domain/models/app'
import type { PortableTx } from '@/infrastructure/database/drizzle/db'

/**
 * A transaction answering its first `locks` statements with nothing and the
 * read after them with `rows`. The per-record lock is PostgreSQL's alone, so
 * the transaction runs on PostgreSQL unless `kind` says otherwise.
 */
const recordingTx = (
  locks: number,
  rows: readonly Record<string, unknown>[],
  kind: 'postgres' | 'sqlite' = 'postgres'
) => {
  const state = { statements: 0 }
  const answer = async () => {
    state.statements += 1
    return state.statements === locks + 1 ? rows : []
  }
  // The driver call of the engine the transaction runs on, and that one only.
  const tx = kind === 'postgres' ? { execute: answer } : { all: answer }
  return {
    state,
    tx: {
      tx: tx as unknown as Readonly<PortableTx>,
      dialect: beyondOrganizations(dialectOf(kind)),
    },
  }
}

describe('canonicalRecordId', () => {
  test('folds every spelling of one serial id to one form', () => {
    expect(canonicalRecordId('5')).toBe('5')
    expect(canonicalRecordId('05')).toBe('5')
    expect(canonicalRecordId('+0005')).toBe('5')
    expect(canonicalRecordId(' 5 ')).toBe('5')
    expect(canonicalRecordId('000')).toBe('0')
  })

  test('folds every spelling of one UUID to one form', () => {
    const plain = '3f2504e0-4f89-11d3-9a0c-0305e82c3301'
    const folded = canonicalRecordId(plain)
    expect(canonicalRecordId(plain.toUpperCase())).toBe(folded)
    expect(canonicalRecordId(`{${plain}}`)).toBe(folded)
    expect(canonicalRecordId(plain.replaceAll('-', ''))).toBe(folded)
  })

  test('keeps any other text id as it is', () => {
    expect(canonicalRecordId('Invoice-A')).toBe('Invoice-A')
    expect(canonicalRecordId('5a')).toBe('5a')
  })
})

describe('readJudgedRows', () => {
  test('takes one lock for two spellings of one record, and answers the row under each', async () => {
    const recording = recordingTx(1, [{ id: 5, status: 'paid', deleted_at: null }])
    const rows = await readJudgedRows(recording.tx, 'invoices', ['05', '5'])
    expect(recording.state.statements).toBe(2)
    expect(rows.get('05')?.['status']).toBe('paid')
    expect(rows.get('5')?.['status']).toBe('paid')
  })

  test('leaves out a row in the trash', async () => {
    const recording = recordingTx(1, [{ id: 7, deleted_at: '2026-01-01T00:00:00Z' }])
    const rows = await readJudgedRows(recording.tx, 'invoices', ['7'])
    expect(rows.size).toBe(0)
  })

  test('keeps a row in the trash, as it is stored, for a permanent delete', async () => {
    const trashed = { id: 7, status: 'paid', deleted_at: '2026-01-01T00:00:00Z' }
    const recording = recordingTx(1, [trashed])
    const rows = await readJudgedRows(recording.tx, 'invoices', ['7'], 'any')
    expect(rows.get('7')).toEqual(trashed)
  })

  test('keeps a live row for a permanent delete too', async () => {
    const recording = recordingTx(1, [{ id: 8, status: 'draft', deleted_at: null }])
    const rows = await readJudgedRows(recording.tx, 'invoices', ['8'], 'any')
    expect(rows.get('8')?.['status']).toBe('draft')
  })

  test('takes no lock on SQLite, which has a single writer', async () => {
    const recording = recordingTx(0, [{ id: 5, status: 'paid', deleted_at: null }], 'sqlite')
    const rows = await readJudgedRows(recording.tx, 'invoices', ['5'])
    expect(recording.state.statements).toBe(1)
    expect(rows.get('5')?.['status']).toBe('paid')
  })
})

describe('holdRecords', () => {
  const tables = [
    { id: 1, name: 'invoices', fields: [{ id: 1, name: 'status', type: 'single-line-text' }] },
  ] as unknown as App['tables']

  test('takes the shared lock, then the stored rows, on PostgreSQL', async () => {
    const recording = recordingTx(2, [])
    await holdRecords(recording.tx, tables, 'invoices', ['5', '6'])
    expect(recording.state.statements).toBe(2)
  })

  test('issues nothing on SQLite, for no id, or for a table the app does not have', async () => {
    const sqlite = recordingTx(0, [], 'sqlite')
    await holdRecords(sqlite.tx, tables, 'invoices', ['5'])
    expect(sqlite.state.statements).toBe(0)
    const postgres = recordingTx(0, [])
    await holdRecords(postgres.tx, tables, 'invoices', [])
    await holdRecords(postgres.tx, tables, 'missing', ['5'])
    expect(postgres.state.statements).toBe(0)
  })
})
