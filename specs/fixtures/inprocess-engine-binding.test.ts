/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { rm } from 'node:fs/promises'
import { describe, expect, test } from 'bun:test'
import { engineBindingRefusal, engineOfDatabaseUrl } from './inprocess-engine-binding'
import { buildServerEnv } from './server'

describe('engineOfDatabaseUrl', () => {
  test('a postgres scheme is Postgres, in any case', () => {
    expect(engineOfDatabaseUrl('postgres://u:p@127.0.0.1:5432/db')).toBe('postgres')
    expect(engineOfDatabaseUrl('postgresql://u@h/db')).toBe('postgres')
    expect(engineOfDatabaseUrl('Postgres://u@h/db')).toBe('postgres')
  })

  test('unset, empty and every SQLite form are SQLite', () => {
    expect(engineOfDatabaseUrl(undefined)).toBe('sqlite')
    expect(engineOfDatabaseUrl('')).toBe('sqlite')
    expect(engineOfDatabaseUrl('file:/tmp/x.db')).toBe('sqlite')
    expect(engineOfDatabaseUrl('sqlite:./x.db')).toBe('sqlite')
    expect(engineOfDatabaseUrl(':memory:')).toBe('sqlite')
  })

  test('another tool’s postgres dialect is not Postgres', () => {
    expect(engineOfDatabaseUrl('jdbc:postgresql://h/db')).toBe('sqlite')
  })
})

describe('engineBindingRefusal', () => {
  test('the first boot of a worker binds freely', () => {
    expect(engineBindingRefusal(undefined, 'postgres')).toBeUndefined()
    expect(engineBindingRefusal(undefined, 'sqlite')).toBeUndefined()
  })

  test('the same engine again is allowed', () => {
    expect(engineBindingRefusal('postgres', 'postgres')).toBeUndefined()
    expect(engineBindingRefusal('sqlite', 'sqlite')).toBeUndefined()
  })

  test('the other engine is refused, naming both engines, the seam and the escape', () => {
    const refusal = engineBindingRefusal('postgres', 'sqlite')
    expect(refusal).toContain('cannot boot sqlite')
    expect(refusal).toContain('already booted postgres')
    expect(refusal).toContain('resolveDialectSchema')
    expect(refusal).toContain("mode: 'spawn'")
    expect(engineBindingRefusal('sqlite', 'postgres')).toContain('cannot boot postgres')
  })
})

describe('useDatabase: false in a Postgres-bound worker', () => {
  // `useDatabase: false` does not mean "no database": the fixture still hands the
  // boot a private SQLite file (`sqlitePath`, see `specs/fixtures.ts`), because
  // the server migrates on every boot. That makes it a SQLITE boot, and in a
  // worker that already booted Postgres in-process it must be refused like any
  // other — measured through the same env builder the fixture uses, so a change
  // to how `sqlitePath` reaches `DATABASE_URL` cannot silently exempt it.
  test('the boot resolves to SQLite and is refused, naming the escape', async () => {
    const { env, lockDir } = await buildServerEnv(
      { name: 'no-db' },
      undefined,
      undefined,
      undefined,
      {
        useAi: false,
        useStorage: false,
        sqlitePath: '/tmp/sovrium-no-db-probe.db',
      }
    )
    await rm(lockDir, { recursive: true, force: true })
    expect(env.DATABASE_URL).toBe('file:/tmp/sovrium-no-db-probe.db')
    const requested = engineOfDatabaseUrl(env.DATABASE_URL)
    expect(requested).toBe('sqlite')
    const refusal = engineBindingRefusal('postgres', requested)
    expect(refusal).toContain('cannot boot sqlite')
    expect(refusal).toContain('useDatabase: false')
    expect(refusal).toContain("mode: 'spawn'")
  })
})
