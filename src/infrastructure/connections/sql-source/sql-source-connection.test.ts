/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { connectionStartRefusal, resolveSqlConnection } from './sql-source-connection'

const declared = {
  name: 'ops-db',
  type: 'postgres' as const,
  props: {
    host: '$env.OPS_DB_HOST',
    database: 'operations',
    username: '$env.OPS_DB_USER',
    password: '$env.OPS_DB_PASSWORD',
  },
}

const env = { OPS_DB_HOST: 'db.example', OPS_DB_USER: 'reader', OPS_DB_PASSWORD: 'secret' }

/** The statement bound a connection resolves to under the operator's variable. */
const bound = (value: string) =>
  resolveSqlConnection(declared, { ...env, SOVRIUM_SQL_SOURCE_STATEMENT_TIMEOUT_MS: value })
    .statementBoundMs

describe('a declared SQL connection', () => {
  test('reads its variables and fills its defaults', () => {
    expect(resolveSqlConnection(declared, env)).toEqual({
      name: 'ops-db',
      kind: 'postgres',
      host: 'db.example',
      port: 5432,
      database: 'operations',
      username: 'reader',
      password: 'secret',
      tls: 'verify-full',
      ca: undefined,
      poolMax: 5,
      idleTimeoutSeconds: 30,
      statementBoundMs: 10_000,
    })
  })

  test('reads a variable the server keeps for itself as unset', () => {
    const props = { ...declared.props, password: '$env.SMTP_PASS' }
    const read = resolveSqlConnection({ ...declared, props }, { ...env, SMTP_PASS: 'mail' })
    expect(read.password).toBe('')
  })

  test("bounds a statement by the operator's variable, capped, never by the connection", () => {
    expect(bound('2500')).toBe(2500)
    expect(bound('600000')).toBe(60_000)
  })

  test('refuses clear text toward a host the operator has not listed, naming no password', () => {
    const clear = resolveSqlConnection(
      { ...declared, props: { ...declared.props, tls: { mode: 'disable' as const } } },
      env
    )
    const refusal = connectionStartRefusal(clear)
    expect(refusal).toBe(
      "Connection 'ops-db' disables TLS toward db.example, which is not listed in SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: the database password would cross the network in clear text."
    )
    expect(refusal).not.toContain('secret')
  })

  test('starts a TLS connection, and refuses a mysql one this version does not read', () => {
    expect(connectionStartRefusal(resolveSqlConnection(declared, env))).toBeUndefined()
    expect(
      connectionStartRefusal(resolveSqlConnection({ ...declared, type: 'mysql' }, env))
    ).toContain('reads outside tables from PostgreSQL only')
  })
})
