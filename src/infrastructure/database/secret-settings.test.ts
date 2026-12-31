/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { PgDialect } from 'drizzle-orm/pg-core'
import { secretSettingsSql, stampTriggerSecrets } from './secret-settings'
import type { SQL } from 'drizzle-orm'

const KEY = 'crr_seal_9Lw4tQ7bVn2Xk5Hd'

const settings = [
  { setting: 'sovrium_secret.seal_key', value: KEY },
  { setting: 'sovrium_secret.other', value: '' },
] as const

/** A runner keeping every statement it is handed. */
const recording = () => {
  const statements: SQL[] = []
  return {
    statements,
    runner: {
      execute: (query: Readonly<SQL>) => {
        statements.push(query as SQL)
        return []
      },
    },
  }
}

describe('secretSettingsSql', () => {
  test('binds the names and the values as two arrays, never in the text', () => {
    const compiled = new PgDialect().sqlToQuery(secretSettingsSql(settings))
    expect(compiled.sql).toBe(
      'SELECT set_config(s.name, s.value, true) FROM unnest($1::text[], $2::text[]) AS s(name, value)'
    )
    expect(compiled.params).toEqual([
      ['sovrium_secret.seal_key', 'sovrium_secret.other'],
      [KEY, ''],
    ])
    expect(compiled.sql).not.toContain(KEY)
    expect(compiled.sql).not.toContain('seal_key')
  })
})

describe('stampTriggerSecrets', () => {
  test('hands a write one statement when its route resolved secrets', async () => {
    const { statements, runner } = recording()
    await stampTriggerSecrets(runner, 'postgres', settings)
    expect(statements).toHaveLength(1)
    expect(new PgDialect().sqlToQuery(statements[0] as SQL).params[1]).toEqual([KEY, ''])
  })

  test('costs no statement when there are none, or on SQLite', async () => {
    const { statements, runner } = recording()
    await stampTriggerSecrets(runner, 'postgres', [])
    await stampTriggerSecrets(runner, 'sqlite', settings)
    expect(statements).toHaveLength(0)
  })
})
