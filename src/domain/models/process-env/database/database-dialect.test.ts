/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import * as path from 'node:path'
import { describe, test, expect, beforeEach, afterEach } from 'bun:test'
import { Schema } from 'effect'
import { defaultSqliteDbPath } from '../data-dir'
import {
  databaseDialectOf,
  PostgresDialectSchema,
  SqliteDialectSchema,
  DatabaseDialectSchema,
  SQLITE_MEMORY_PATH,
  parseDatabaseDialectConfig,
  resolveRuntimeLabel,
  sqliteFileOf,
} from './database-dialect'

describe('sqliteFileOf', () => {
  test('gives the path as it is written', () => {
    expect(sqliteFileOf('file:./store/desk.db')).toBe('./store/desk.db')
    expect(sqliteFileOf('sqlite:///srv/desk.db')).toBe('/srv/desk.db')
    expect(sqliteFileOf('sqlite:desk.db')).toBe('desk.db')
  })

  test('names no file for any other address, and never throws', () => {
    const others = ['', ':memory:', 'postgres://localhost/desk', 'store/desk.db', 'file:', '%%%']
    expect(others.map(sqliteFileOf)).toEqual(others.map(() => undefined))
  })
})

describe('DatabaseDialectSchema', () => {
  describe('PostgresDialectSchema', () => {
    test('accepts a valid postgresql:// connection string', () => {
      const result = Schema.decodeSync(PostgresDialectSchema)({
        dialect: 'postgres',
        databaseUrl: 'postgresql://user:pass@localhost:5432/sovrium',
      })
      expect(result.dialect).toBe('postgres')
      expect(result.databaseUrl).toBe('postgresql://user:pass@localhost:5432/sovrium')
    })

    test('accepts the postgres:// scheme variant', () => {
      const result = Schema.decodeSync(PostgresDialectSchema)({
        dialect: 'postgres',
        databaseUrl: 'postgres://localhost/db',
      })
      expect(result.dialect).toBe('postgres')
    })

    test('rejects a non-postgres scheme', () => {
      expect(() =>
        Schema.decodeSync(PostgresDialectSchema)({
          dialect: 'postgres',
          databaseUrl: 'mysql://localhost/db',
        })
      ).toThrow()
    })
  })

  describe('SqliteDialectSchema', () => {
    test('accepts a file path', () => {
      const result = Schema.decodeSync(SqliteDialectSchema)({
        dialect: 'sqlite',
        path: '/var/data/sovrium.db',
      })
      expect(result.dialect).toBe('sqlite')
      expect(result.path).toBe('/var/data/sovrium.db')
    })

    test('accepts the :memory: sentinel', () => {
      const result = Schema.decodeSync(SqliteDialectSchema)({
        dialect: 'sqlite',
        path: ':memory:',
      })
      expect(result.path).toBe(':memory:')
    })

    test('rejects an empty path', () => {
      expect(() =>
        Schema.decodeSync(SqliteDialectSchema)({ dialect: 'sqlite', path: '' })
      ).toThrow()
    })
  })

  test('union rejects an unknown dialect', () => {
    expect(() =>
      Schema.decodeUnknownSync(DatabaseDialectSchema)({ dialect: 'mongodb', path: '/db' })
    ).toThrow()
  })
})

describe('parseDatabaseDialectConfig', () => {
  const ENV_KEYS = ['DATABASE_URL', 'SOVRIUM_DATA_DIR'] as const
  const saved: Record<string, string | undefined> = {}

  beforeEach(() => {
    for (const k of ENV_KEYS) {
      saved[k] = process.env[k]
      delete process.env[k]
    }
  })

  afterEach(() => {
    for (const k of ENV_KEYS) {
      if (saved[k] === undefined) delete process.env[k]
      else process.env[k] = saved[k]
    }
  })

  test('resolves to postgres when DATABASE_URL is set', () => {
    process.env.DATABASE_URL = 'postgresql://user:pass@localhost:5432/sovrium'
    const config = parseDatabaseDialectConfig(process.env)
    expect(config.dialect).toBe('postgres')
    if (config.dialect === 'postgres') {
      expect(config.databaseUrl).toBe('postgresql://user:pass@localhost:5432/sovrium')
    }
  })

  test('defaults to sqlite under the data dir when no DATABASE_URL is set', () => {
    const config = parseDatabaseDialectConfig(process.env)
    expect(config.dialect).toBe('sqlite')
    if (config.dialect === 'sqlite') {
      expect(config.path).toBe(defaultSqliteDbPath(process.env))
      expect(config.path.endsWith('/.sovrium/database.db')).toBe(true)
    }
  })

  test('honors SOVRIUM_DATA_DIR for the default sqlite path', () => {
    process.env.SOVRIUM_DATA_DIR = './mydata'
    const config = parseDatabaseDialectConfig(process.env)
    expect(config.dialect).toBe('sqlite')
    if (config.dialect === 'sqlite') {
      expect(config.path).toBe(defaultSqliteDbPath(process.env))
      expect(config.path.endsWith('/mydata/database.db')).toBe(true)
    }
  })

  test('treats an empty DATABASE_URL as unset and falls through to sqlite', () => {
    process.env.DATABASE_URL = ''
    const config = parseDatabaseDialectConfig(process.env)
    expect(config.dialect).toBe('sqlite')
  })

  test('resolves a file: DATABASE_URL to an absolute path', () => {
    process.env.DATABASE_URL = 'file:./data/custom.db'
    const config = parseDatabaseDialectConfig(process.env)
    expect(config.dialect).toBe('sqlite')
    if (config.dialect === 'sqlite') {
      expect(config.path).toBe(path.resolve('./data/custom.db'))
      expect(path.isAbsolute(config.path)).toBe(true)
    }
  })

  test('resolves an absolute file: DATABASE_URL', () => {
    process.env.DATABASE_URL = 'file:/var/data/sovrium.db'
    const config = parseDatabaseDialectConfig(process.env)
    expect(config.dialect).toBe('sqlite')
    if (config.dialect === 'sqlite') {
      expect(config.path).toBe(path.resolve('/var/data/sovrium.db'))
    }
  })

  test('resolves a sqlite: DATABASE_URL (alias)', () => {
    process.env.DATABASE_URL = 'sqlite:./data/app.db'
    const config = parseDatabaseDialectConfig(process.env)
    expect(config.dialect).toBe('sqlite')
    if (config.dialect === 'sqlite') {
      expect(config.path).toBe(path.resolve('./data/app.db'))
    }
  })

  test('resolves a sqlite:// triple-slash DATABASE_URL to an absolute path', () => {
    process.env.DATABASE_URL = 'sqlite:///var/data/app.db'
    const config = parseDatabaseDialectConfig(process.env)
    expect(config.dialect).toBe('sqlite')
    if (config.dialect === 'sqlite') {
      expect(config.path).toBe(path.resolve('/var/data/app.db'))
    }
  })

  test('passes a :memory: DATABASE_URL through verbatim', () => {
    process.env.DATABASE_URL = SQLITE_MEMORY_PATH
    const config = parseDatabaseDialectConfig(process.env)
    expect(config.dialect).toBe('sqlite')
    if (config.dialect === 'sqlite') {
      expect(config.path).toBe(SQLITE_MEMORY_PATH)
    }
  })

  test('throws for a bare filesystem path (no scheme)', () => {
    process.env.DATABASE_URL = './sovrium.db'
    expect(() => parseDatabaseDialectConfig(process.env)).toThrow(/Unsupported DATABASE_URL scheme/)
  })

  test('throws for an unknown scheme', () => {
    process.env.DATABASE_URL = 'mysql://localhost/db'
    expect(() => parseDatabaseDialectConfig(process.env)).toThrow(/Unsupported DATABASE_URL scheme/)
  })

  // ── the DATABASE_URL redaction rule: case-insensitive scheme routing
  //
  // URI schemes are case-insensitive (RFC 3986), so a mixed-case PostgreSQL scheme selects
  // PostgreSQL.

  test('routes a mixed-case Postgres:// scheme to PostgreSQL', () => {
    process.env.DATABASE_URL = 'Postgres://user:pw@localhost:5432/app'
    const config = parseDatabaseDialectConfig(process.env)
    expect(config.dialect).toBe('postgres')
  })

  test('routes an upper-case POSTGRESQL:// scheme to PostgreSQL', () => {
    process.env.DATABASE_URL = 'POSTGRESQL://user:pw@localhost:5432/app'
    const config = parseDatabaseDialectConfig(process.env)
    expect(config.dialect).toBe('postgres')
  })

  test('keeps postgresql+psycopg:// UNSUPPORTED: a DSN dialect is refused, not aliased', () => {
    // Other tools' DSN dialects are refused, not aliased.
    process.env.DATABASE_URL = 'postgresql+psycopg://user:pw@localhost:5432/app'
    expect(() => parseDatabaseDialectConfig(process.env)).toThrow(/Unsupported DATABASE_URL scheme/)
  })

  test('keeps jdbc:postgresql:// UNSUPPORTED', () => {
    process.env.DATABASE_URL = 'jdbc:postgresql://user:pw@localhost:5432/app'
    expect(() => parseDatabaseDialectConfig(process.env)).toThrow(/Unsupported DATABASE_URL scheme/)
  })

  // ── the DATABASE_URL redaction rule: the refusal must not echo the password ───────────────────────

  test('redacts the password out of the unsupported-scheme refusal', () => {
    // The message is one an operator may paste into a public report, so it
    // never carries the password.
    process.env.DATABASE_URL =
      'postgresql+psycopg://sovrium:hunter2SECRET@db.prod.internal:5432/appdb'
    expect(() => parseDatabaseDialectConfig(process.env)).toThrow(/Unsupported DATABASE_URL scheme/)
    expect(() => parseDatabaseDialectConfig(process.env)).not.toThrow(/hunter2SECRET/)
  })

  test('keeps the refusal diagnosable — scheme, host, port and database survive', () => {
    // The diagnosability floor: the password alone is redacted, and the rest of
    // the address stays readable.
    process.env.DATABASE_URL =
      'postgresql+psycopg://sovrium:hunter2SECRET@db.prod.internal:5432/appdb'
    expect(() => parseDatabaseDialectConfig(process.env)).toThrow(
      /postgresql\+psycopg:\/\/sovrium:\*\*\*@db\.prod\.internal:5432\/appdb/
    )
  })

  test('throws for an empty path after a file: scheme', () => {
    process.env.DATABASE_URL = 'file:'
    expect(() => parseDatabaseDialectConfig(process.env)).toThrow(/Empty path in DATABASE_URL/)
  })
})

describe('databaseDialectOf', () => {
  test('a postgres address selects PostgreSQL, whatever the scheme case', () => {
    expect(databaseDialectOf({ DATABASE_URL: 'postgresql://u:p@db:5432/app' })).toBe('postgres')
    expect(databaseDialectOf({ DATABASE_URL: 'Postgres://u:p@db/app' })).toBe('postgres')
  })

  test('anything else, unset included, selects SQLite without throwing', () => {
    expect(databaseDialectOf({})).toBe('sqlite')
    expect(databaseDialectOf({ DATABASE_URL: 'file:./data.db' })).toBe('sqlite')
    expect(databaseDialectOf({ DATABASE_URL: 'mysql://nope' })).toBe('sqlite')
  })
})

describe('resolveRuntimeLabel', () => {
  const saved: Record<string, string | undefined> = {}

  beforeEach(() => {
    saved.DATABASE_URL = process.env.DATABASE_URL
    delete process.env.DATABASE_URL
  })

  afterEach(() => {
    if (saved.DATABASE_URL === undefined) delete process.env.DATABASE_URL
    else process.env.DATABASE_URL = saved.DATABASE_URL
  })

  test('reports "postgres" when DATABASE_URL is set', () => {
    process.env.DATABASE_URL = 'postgresql://localhost/db'
    expect(resolveRuntimeLabel(process.env)).toBe('postgres')
  })

  test('reports "sqlite-aio" when running on the SQLite default', () => {
    expect(resolveRuntimeLabel(process.env)).toBe('sqlite-aio')
  })
})
