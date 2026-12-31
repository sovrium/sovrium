/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { eventually, postgresOnlyRefusal, writeFileAtomically } from './process-group-core'

describe('postgresOnlyRefusal', () => {
  test('accepts a postgres:// and a postgresql:// URL', () => {
    expect(postgresOnlyRefusal('postgres://u:p@127.0.0.1:5432/db')).toBeUndefined()
    expect(
      postgresOnlyRefusal('postgresql://u:p@127.0.0.1:5432/db?sslmode=disable')
    ).toBeUndefined()
  })

  test('refuses every SQLite spelling, naming ADR-065 D2', () => {
    for (const url of ['file:/tmp/a.db', 'sqlite:/tmp/a.db', ':memory:', 'FILE:/tmp/a.db']) {
      expect(postgresOnlyRefusal(url)).toContain('refuses SQLite')
      expect(postgresOnlyRefusal(url)).toContain('ADR-065 D2')
    }
  })

  test('refuses a missing database, pointing at the global setup', () => {
    expect(postgresOnlyRefusal(undefined)).toContain('TEST_DATABASE_CONTAINER_URL')
    expect(postgresOnlyRefusal('  ')).toContain('TEST_DATABASE_CONTAINER_URL')
  })

  test('refuses an unknown scheme instead of booting two default-SQLite processes', () => {
    expect(postgresOnlyRefusal('mysql://u@h/db')).toContain('unknown scheme')
  })

  test('never echoes a query string, which may carry a password', () => {
    expect(postgresOnlyRefusal('file:/tmp/a.db?key=secret')).not.toContain('secret')
  })
})

describe('eventually', () => {
  test('returns the first accepted value', async () => {
    const values = [[], [], ['row']]
    const seen = await eventually(async () => values.shift() ?? [], {
      description: 'B sees the row',
      until: (rows: readonly string[]) => rows.length > 0,
      intervalMs: 1,
    })
    expect(seen).toEqual(['row'])
  })

  test('counts a throwing probe as "not yet"', async () => {
    const attempts = { n: 0 }
    const seen = await eventually(
      async () => {
        attempts.n += 1
        if (attempts.n < 3) throw new Error('ECONNREFUSED')
        return 'up'
      },
      { description: 'B answers', intervalMs: 1 }
    )
    expect(seen).toBe('up')
    expect(attempts.n).toBe(3)
  })

  test('names the description, the last value and the last error on timeout', async () => {
    const attempts = { n: 0 }
    const outcome = await eventually(
      async () => {
        attempts.n += 1
        if (attempts.n % 2 === 0) throw new Error('socket hang up')
        return { rows: [] }
      },
      {
        description: 'process B lists the record',
        until: (body: { readonly rows: readonly unknown[] }) => body.rows.length > 0,
        timeoutMs: 30,
        intervalMs: 5,
      }
    ).then(
      () => 'resolved',
      (error: unknown) => (error instanceof Error ? error.message : String(error))
    )
    expect(outcome).toContain('process B lists the record')
    expect(outcome).toContain('{"rows":[]}')
    expect(outcome).toContain('socket hang up')
  })

  test('probes at least once even with a zero budget', async () => {
    const seen = await eventually(async () => 1, { description: 'x', timeoutMs: 0 })
    expect(seen).toBe(1)
  })
})

describe('writeFileAtomically', () => {
  test('writes a sibling temporary file, then renames it over the target', async () => {
    const calls: string[] = []
    await writeFileAtomically(
      '/cfg/app.json',
      '{}',
      {
        writeFile: async (path, content) => {
          calls.push(`write ${path} ${content}`)
        },
        rename: async (from, to) => {
          calls.push(`rename ${from} ${to}`)
        },
      },
      'x'
    )
    expect(calls).toEqual([
      'write /cfg/app.json.x.tmp {}',
      'rename /cfg/app.json.x.tmp /cfg/app.json',
    ])
  })
})
