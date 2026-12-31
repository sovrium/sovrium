/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { appSeedReportSchema } from './app-seed'

const decode = Schema.decodeUnknownSync(appSeedReportSchema)

describe('appSeedReportSchema', () => {
  test('accepts a nightly reset: seeded tables, an emptied table, and what it removed', () => {
    const report = decode({
      mode: 'reset',
      dryRun: false,
      tables: [
        { table: 'companies', outcome: 'seeded', created: 2, updated: 0, deleted: 3 },
        { table: 'notes', outcome: 'emptied', created: 0, updated: 0, deleted: 1 },
      ],
      removed: { accounts: 1, sessions: 2, files: 1 },
      lines: ['accounts: 2 kept, 1 removed', 'companies: 2 created', 'notes: emptied'],
    })
    expect(report.tables.map((t) => t.outcome)).toEqual(['seeded', 'emptied'])
    expect(report.removed?.accounts).toBe(1)
  })

  test('accepts an if-empty run with a skipped table and no removed part', () => {
    const report = decode({
      mode: 'if-empty',
      dryRun: true,
      tables: [{ table: 'companies', outcome: 'skipped', created: 0, updated: 0, present: 4 }],
      lines: ['companies: skipped (4 rows)'],
    })
    expect(report.removed).toBeUndefined()
  })

  test('refuses an outcome or a mode the step does not have, and a negative count', () => {
    const base = { mode: 'reset', dryRun: false, tables: [], lines: [] }
    expect(() =>
      decode({ ...base, tables: [{ table: 'a', outcome: 'truncated', created: 0, updated: 0 }] })
    ).toThrow()
    expect(() => decode({ ...base, mode: 'wipe' })).toThrow()
    expect(() =>
      decode({ ...base, tables: [{ table: 'a', outcome: 'seeded', created: -1, updated: 0 }] })
    ).toThrow()
  })
})
