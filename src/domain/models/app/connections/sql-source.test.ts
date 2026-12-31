/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ConnectionsSchema } from './connection'
import { MysqlPropsSchema, PostgresPropsSchema } from './sql-source'

const postgres = (props: Readonly<Record<string, unknown>>) =>
  Schema.decodeResult(PostgresPropsSchema)({
    host: '$env.OPS_DB_HOST',
    database: 'operations',
    username: '$env.OPS_DB_USER',
    password: '$env.OPS_DB_PASSWORD',
    ...props,
  })

describe('PostgresPropsSchema', () => {
  test('accepts the declaration with its defaults left out', () => {
    expect(postgres({})._tag).toBe('Success')
  })

  test('accepts TLS', () => {
    expect(
      postgres({
        port: 6432,
        tls: { mode: 'verify-full', ca: '$env.OPS_DB_CA' },
      })._tag
    ).toBe('Success')
    expect(postgres({ tls: { mode: 'disable' } })._tag).toBe('Success')
  })

  test('refuses a literal password, naming the rule', () => {
    const literal = postgres({ password: 'Ops-Db-7Qx2Rz8v' })
    expect(literal._tag).toBe('Failure')
    expect(String(literal)).toContain('a database credential must be an $env. reference')
  })

  test('refuses a connection without a password', () => {
    expect(
      Schema.decodeUnknownResult(PostgresPropsSchema)({
        host: 'db.operations.example',
        database: 'operations',
        username: 'reader',
      })._tag
    ).toBe('Failure')
  })

  test('refuses a literal certificate authority and an unknown TLS mode', () => {
    expect(postgres({ tls: { ca: '-----BEGIN CERTIFICATE-----' } })._tag).toBe('Failure')
    expect(postgres({ tls: { mode: 'prefer' } })._tag).toBe('Failure')
  })

  test("takes no `statementTimeoutMs`: the statement bound is the operator's", () => {
    const declared = Schema.decodeUnknownResult(PostgresPropsSchema)(
      {
        host: '$env.OPS_DB_HOST',
        database: 'operations',
        username: '$env.OPS_DB_USER',
        password: '$env.OPS_DB_PASSWORD',
        statementTimeoutMs: 5000,
      },
      { onExcessProperty: 'error' }
    )
    expect(declared._tag).toBe('Failure')
  })

  test("takes no `pool`: the pool size is the engine's", () => {
    const declared = Schema.decodeUnknownResult(PostgresPropsSchema)(
      {
        host: '$env.OPS_DB_HOST',
        database: 'operations',
        username: '$env.OPS_DB_USER',
        password: '$env.OPS_DB_PASSWORD',
        pool: { max: 5 },
      },
      { onExcessProperty: 'error' }
    )
    expect(declared._tag).toBe('Failure')
  })

  test('refuses a database name that is not a plain name', () => {
    expect(postgres({ database: 'operations; DROP' })._tag).toBe('Failure')
  })
})

describe('MysqlPropsSchema', () => {
  test('accepts the same declaration as PostgreSQL', () => {
    expect(
      Schema.decodeResult(MysqlPropsSchema)({
        host: 'mysql.operations.example',
        database: 'billing',
        username: 'reader',
        password: '$env.BILLING_DB_PASSWORD',
      })._tag
    ).toBe('Success')
  })
})

describe('postgres and mysql connections in app.connections', () => {
  test('decode, and refuse a key only HTTP API connections read', () => {
    const props = {
      host: 'db.operations.example',
      database: 'operations',
      username: 'reader',
      password: '$env.OPS_DB_PASSWORD',
    }
    expect(
      Schema.decodeResult(ConnectionsSchema)([
        { name: 'ops-db', type: 'postgres', props },
        { name: 'billing-db', type: 'mysql', props },
      ])._tag
    ).toBe('Success')
    expect(
      Schema.decodeResult(ConnectionsSchema)([
        { name: 'ops-db', type: 'postgres', props, operations: [] },
      ])._tag
    ).toBe('Failure')
  })
})
