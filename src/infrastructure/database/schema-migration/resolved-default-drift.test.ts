/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { getColumnDefaultExpression } from '../sql/sql-column-generators'
import {
  resolvedDefaultStatements,
  sameDefault,
  staleResolvedDefaults,
} from './resolved-default-drift'
import type { Table } from '@/domain/models/app/tables'

const guestbook = (field: Readonly<Record<string, unknown>>): Table =>
  ({
    id: 1,
    name: 'entries',
    fields: [{ id: 2, name: 'signed_at', type: 'datetime', ...field }],
  }) as unknown as Table

const live = (columnDefault: string | null) => new Map([['signed_at', { columnDefault }]])

describe('staleResolvedDefaults', () => {
  test('config text unchanged, clause changed: a column holding the old text gets one change', () => {
    const table = guestbook({ default: '$now' })
    for (const dialect of ['sqlite', 'postgres'] as const) {
      const stale = staleResolvedDefaults(table, live("'$now'"), dialect)
      expect(stale).toEqual([
        { column: 'signed_at', expression: getColumnDefaultExpression(table.fields[0]!, dialect)! },
      ])
    }
  })

  test('clause unchanged: a column already holding it gets none, so a second start does nothing', () => {
    const table = guestbook({ default: '$now' })
    const sqlite = getColumnDefaultExpression(table.fields[0]!, 'sqlite')!
    expect(staleResolvedDefaults(table, live(sqlite), 'sqlite')).toEqual([])
    expect(staleResolvedDefaults(table, live('now()'), 'postgres')).toEqual([])
    expect(
      staleResolvedDefaults(
        guestbook({ type: 'date', default: 'today' }),
        live('CURRENT_DATE'),
        'postgres'
      )
    ).toEqual([])
  })

  test('a formatted date default the column holds as the old text is migrated to its ISO date', () => {
    const table = guestbook({ type: 'date', format: 'DD/MM/YYYY', default: '15/03/2026' })
    expect(staleResolvedDefaults(table, live("'15/03/2026'"), 'sqlite')).toEqual([
      { column: 'signed_at', expression: "'2026-03-15'" },
    ])
    expect(staleResolvedDefaults(table, live("'2026-03-15'::date"), 'postgres')).toEqual([])
  })

  test('a default that resolves to no date clause, and a column the table lacks, are left alone', () => {
    expect(
      staleResolvedDefaults(guestbook({ default: 'tomorrow' }), live("'x'"), 'sqlite')
    ).toEqual([])
    expect(staleResolvedDefaults(guestbook({ default: '$now' }), new Map(), 'sqlite')).toEqual([])
  })
})

describe('sameDefault', () => {
  test('a timestamp literal the catalog rewrote in its own form is the same moment', () => {
    expect(
      sameDefault(
        "'2026-03-15 09:30:00+00'::timestamp with time zone",
        "'2026-03-15T09:30:00.000Z'"
      )
    ).toBe(true)
    expect(sameDefault("'2026-03-16'", "'2026-03-15'")).toBe(false)
  })
})

describe('resolvedDefaultStatements', () => {
  test('sets each stale column default on PostgreSQL', () => {
    const [statement] = resolvedDefaultStatements('entries', [
      { column: 'signed_at', expression: 'NOW()' },
    ])
    expect(statement).toStartWith('ALTER TABLE entries ALTER COLUMN ')
    expect(statement).toContain('signed_at')
    expect(statement).toEndWith(' SET DEFAULT NOW()')
  })
})
