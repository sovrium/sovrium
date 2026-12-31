/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { PEER_ENV_NOT_INHERITED, peerEnvFrom, peerServerRefusal } from './peer-server-core'

const POSTGRES = 'postgres://u:p@127.0.0.1:5432/sovrium_test_0'
const APP = { name: 'peer-self-test' }

describe('peerServerRefusal', () => {
  test('accepts a first server on PostgreSQL', () => {
    expect(peerServerRefusal({ app: APP, databaseUrl: POSTGRES }, undefined)).toBeUndefined()
    expect(
      peerServerRefusal({ app: APP, databaseUrl: POSTGRES }, { SOVRIUM_DB_QUERY_HEADER: 'on' })
    ).toBeUndefined()
  })

  test('refuses when no server was started first, naming the call to make', () => {
    expect(peerServerRefusal(undefined, undefined)).toContain('startServerWithSchema')
    expect(peerServerRefusal({ app: undefined, databaseUrl: POSTGRES }, undefined)).toContain(
      'startServerWithSchema'
    )
  })

  test('refuses a first server on SQLite, in every spelling', () => {
    for (const databaseUrl of ['file:/tmp/a.db', 'sqlite:/tmp/a.db', ':memory:']) {
      const refusal = peerServerRefusal({ app: APP, databaseUrl }, undefined)
      expect(refusal).toContain('does not run on PostgreSQL')
      expect(refusal).toContain('refuses SQLite')
    }
  })

  test('refuses a first server with no database at all', () => {
    expect(peerServerRefusal({ app: APP, databaseUrl: undefined }, undefined)).toContain(
      'does not run on PostgreSQL'
    )
  })

  test('refuses a DATABASE_URL of the peer’s own: it is the first server’s or nothing', () => {
    expect(
      peerServerRefusal({ app: APP, databaseUrl: POSTGRES }, { DATABASE_URL: POSTGRES })
    ).toContain('owns DATABASE_URL')
  })

  test('never echoes the database URL, which carries a password', () => {
    const refusal = peerServerRefusal({ app: APP, databaseUrl: 'file:/tmp/a.db?key=secret' }, {})
    expect(refusal).not.toContain('secret')
  })
})

describe('peerEnvFrom', () => {
  test('inherits the first server’s env, so a boot-time instrument holds on both', () => {
    expect(peerEnvFrom({ SOVRIUM_DB_QUERY_HEADER: 'on' }, undefined)).toEqual({
      SOVRIUM_DB_QUERY_HEADER: 'on',
    })
  })

  test('inherits an overridden encryption key', () => {
    expect(peerEnvFrom({ SOVRIUM_ENCRYPTION_KEY: 'k' }, undefined)).toEqual({
      SOVRIUM_ENCRYPTION_KEY: 'k',
    })
  })

  test('never inherits what one process owns alone', () => {
    const first = Object.fromEntries(PEER_ENV_NOT_INHERITED.map((key) => [key, 'first']))
    expect(peerEnvFrom({ ...first, KEPT: 'yes' }, undefined)).toEqual({ KEPT: 'yes' })
  })

  test('the peer’s own entries win over the inherited ones', () => {
    expect(peerEnvFrom({ A: 'first', B: 'first' }, { B: 'peer', C: 'peer' })).toEqual({
      A: 'first',
      B: 'peer',
      C: 'peer',
    })
  })

  test('a peer may pin what it does not inherit (a port, say)', () => {
    expect(peerEnvFrom({ PORT: '4000' }, { PORT: '4001' })).toEqual({ PORT: '4001' })
  })

  test('inherit: false starts from nothing but the peer’s own', () => {
    expect(peerEnvFrom({ A: 'first' }, { B: 'peer' }, false)).toEqual({ B: 'peer' })
    expect(peerEnvFrom({ A: 'first' }, undefined, false)).toEqual({})
  })
})
