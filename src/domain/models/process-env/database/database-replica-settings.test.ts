/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  DEFAULT_READ_YOUR_WRITES_SECONDS,
  DEFAULT_REPLICA_MAX_LAG_SECONDS,
  parseDatabaseReplicaSettings,
  readReplicaUrlsOf,
  replicaDialectRefusal,
} from './database-replica-settings'

const SECRET = 'Rpl-s3cret-77'

/** The refusal message of `env`, or `undefined` when it is accepted. */
const refusalOf = (env: Record<string, string>): string | undefined => {
  const result = parseDatabaseReplicaSettings(env)
  return result.ok ? undefined : result.message
}

describe('parseDatabaseReplicaSettings', () => {
  test('nothing set: no replica and the defaults', () => {
    expect(parseDatabaseReplicaSettings({})).toEqual({
      ok: true,
      settings: {
        replicaUrls: [],
        replicaMaxLagSeconds: DEFAULT_REPLICA_MAX_LAG_SECONDS,
        readYourWritesSeconds: DEFAULT_READ_YOUR_WRITES_SECONDS,
      },
    })
  })

  test('decodes each variable to its URL list or its positive whole number', () => {
    expect(
      parseDatabaseReplicaSettings({
        DATABASE_READ_REPLICA_URLS: ` postgresql://reader:${SECRET}@r1:5432/app , postgres://r2/app`,
        DATABASE_POOL_IDLE_TIMEOUT_SECONDS: '30',
        DATABASE_STATEMENT_TIMEOUT_MS: '15000',
        DATABASE_REPLICA_MAX_LAG_SECONDS: '3',
        DATABASE_READ_YOUR_WRITES_SECONDS: '20',
      })
    ).toEqual({
      ok: true,
      settings: {
        replicaUrls: [`postgresql://reader:${SECRET}@r1:5432/app`, 'postgres://r2/app'],
        poolIdleTimeoutSeconds: 30,
        statementTimeoutMs: 15_000,
        replicaMaxLagSeconds: 3,
        readYourWritesSeconds: 20,
      },
    })
  })

  test('bounds the lag ceiling to 1-60 and the window to 1-300, naming the variable', () => {
    expect(refusalOf({ DATABASE_REPLICA_MAX_LAG_SECONDS: '61' })).toContain(
      'DATABASE_REPLICA_MAX_LAG_SECONDS'
    )
    expect(refusalOf({ DATABASE_REPLICA_MAX_LAG_SECONDS: '0' })).toContain(
      'DATABASE_REPLICA_MAX_LAG_SECONDS'
    )
    expect(
      refusalOf({
        DATABASE_REPLICA_MAX_LAG_SECONDS: '60',
        DATABASE_READ_YOUR_WRITES_SECONDS: '301',
      })
    ).toContain('DATABASE_READ_YOUR_WRITES_SECONDS')
    expect(
      refusalOf({
        DATABASE_REPLICA_MAX_LAG_SECONDS: '60',
        DATABASE_READ_YOUR_WRITES_SECONDS: '300',
      })
    ).toBeUndefined()
  })

  test('a window shorter than the lag ceiling is refused naming both', () => {
    const result = parseDatabaseReplicaSettings({
      DATABASE_REPLICA_MAX_LAG_SECONDS: '10',
      DATABASE_READ_YOUR_WRITES_SECONDS: '5',
    })
    expect(result.ok).toBe(false)
    const message = result.ok ? '' : result.message
    expect(message).toContain('DATABASE_REPLICA_MAX_LAG_SECONDS')
    expect(message).toContain('DATABASE_READ_YOUR_WRITES_SECONDS')
    // The default window (10) against a ceiling above it is refused too.
    expect(parseDatabaseReplicaSettings({ DATABASE_REPLICA_MAX_LAG_SECONDS: '30' }).ok).toBe(false)
  })

  test('a blank variable reads as unset', () => {
    expect(readReplicaUrlsOf({ DATABASE_READ_REPLICA_URLS: '  ' })).toEqual([])
  })

  test('refuses a URL that is not PostgreSQL by position, never printing it', () => {
    const result = parseDatabaseReplicaSettings({
      DATABASE_READ_REPLICA_URLS: `postgres://r1/app,mysql://reader:${SECRET}@db.internal/catalog`,
    })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.message).toContain('DATABASE_READ_REPLICA_URLS')
    expect(result.message).toContain('replica 2 of 2')
    expect(result.message).not.toContain(SECRET)
    expect(result.message).not.toContain('reader')
    expect(result.message).not.toContain('db.internal')
  })

  test('refuses more than eight replicas and an empty entry', () => {
    const nine = Array.from({ length: 9 }, (_, i) => `postgres://r${String(i)}/app`).join(',')
    expect(parseDatabaseReplicaSettings({ DATABASE_READ_REPLICA_URLS: nine }).ok).toBe(false)
    expect(
      parseDatabaseReplicaSettings({ DATABASE_READ_REPLICA_URLS: 'postgres://r1/app,,' }).ok
    ).toBe(false)
  })

  test('refuses zero, negative, fractional and worded values, naming the variable', () => {
    ;['0', '-1', '1.5', '30s'].forEach((value) => {
      const result = parseDatabaseReplicaSettings({ DATABASE_STATEMENT_TIMEOUT_MS: value })
      expect(result).toEqual({
        ok: false,
        message: 'DATABASE_STATEMENT_TIMEOUT_MS must be a whole number above zero.',
      })
    })
  })
})

describe('replicaDialectRefusal', () => {
  test('refuses replicas on SQLite naming DATABASE_URL, without the URL', () => {
    const message = replicaDialectRefusal('sqlite', {
      DATABASE_READ_REPLICA_URLS: `postgresql://reader:${SECRET}@127.0.0.1:5432/catalog`,
    })
    expect(message).toContain('DATABASE_URL')
    expect(message).not.toContain(SECRET)
  })

  test('leaves SQLite without replicas, and PostgreSQL, alone', () => {
    expect(replicaDialectRefusal('sqlite', {})).toBeUndefined()
    expect(
      replicaDialectRefusal('postgres', { DATABASE_READ_REPLICA_URLS: 'postgres://r/app' })
    ).toBeUndefined()
  })
})
