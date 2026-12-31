/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { OVER_LIMIT_SENTINEL } from './postgres-statements'
import { constraintKindOf, toSourceError } from './sql-source-failure'

/** A client failure as Bun's PostgreSQL client throws one. */
const failure = (code: string, errno?: string) =>
  Object.assign(new Error('permission denied for table secret_payroll, value 4242'), {
    name: 'PostgresError',
    code,
    ...(errno === undefined ? {} : { errno }),
  })

const kindOf = (error: unknown) => {
  const read = toSourceError('ops-db', error, false)
  return read._tag === 'SourceUnavailable' ? read.kind : read._tag
}

describe('reading a client failure', () => {
  test('a connection that cannot be opened makes the source unavailable, by kind', () => {
    expect(kindOf(failure('ERR_POSTGRES_TLS_NOT_AVAILABLE'))).toBe('tls')
    expect(kindOf(failure('ERR_POSTGRES_CONNECTION_REFUSED'))).toBe('unreachable')
    expect(kindOf(failure('ERR_POSTGRES_CONNECTION_CLOSED'))).toBe('unreachable')
    expect(kindOf(failure('ERR_POSTGRES_SERVER_ERROR', '28P01'))).toBe('sign-in refused')
  })

  test('a certificate the declared authority does not sign is a TLS failure', () => {
    for (const code of [
      'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
      'SELF_SIGNED_CERT_IN_CHAIN',
      'DEPTH_ZERO_SELF_SIGNED_CERT',
      'ERR_TLS_CERT_ALTNAME_INVALID',
    ]) {
      expect(kindOf(failure(code)), code).toBe('tls')
    }
  })

  test('a refused write names its constraint kind, read from the SQLSTATE alone', () => {
    expect(constraintKindOf({ sqlState: '23505' })).toBe('unique')
    expect(constraintKindOf({ sqlState: '23514' })).toBe('check')
    expect(constraintKindOf({ sqlState: '99999' })).toBe('constraint')
    expect(constraintKindOf(undefined)).toBe('constraint')
  })

  test('a cancelled statement is a timeout', () => {
    expect(toSourceError('ops-db', failure('ERR_POSTGRES_SERVER_ERROR', '57014'), false)._tag).toBe(
      'SourceTimedOut'
    )
  })

  test('a constraint refusing a write is the refused write, and refuses nothing on a read', () => {
    const unique = failure('ERR_POSTGRES_SERVER_ERROR', '23505')
    expect(toSourceError('ops-db', unique, true)._tag).toBe('SourceRefusedWrite')
    expect(toSourceError('ops-db', unique, false)._tag).toBe('SourceRefusedStatement')
  })

  test("keeps the code and the SQLSTATE, never the database's message", () => {
    const read = toSourceError('ops-db', failure('ERR_POSTGRES_SERVER_ERROR', '42501'), false)
    expect(read._tag).toBe('SourceRefusedStatement')
    expect(JSON.stringify(read)).not.toContain('secret_payroll')
    expect(JSON.stringify(read)).not.toContain('4242')
  })
})

/** A failure whose message carries the sentinel's text, as the cast of a bounded read's does. */
const withSentinel = (errno: string) =>
  Object.assign(new Error(`invalid input syntax for type integer: "${OVER_LIMIT_SENTINEL}2048"`), {
    name: 'PostgresError',
    code: 'ERR_POSTGRES_SERVER_ERROR',
    errno,
  })

describe('the over-limit sentinel', () => {
  test('a bounded read failing on the sentinel is over limit', () => {
    const read = toSourceError('ops-db', withSentinel('22P02'), false)
    expect(read._tag).toBe('SourceRefusedStatement')
    expect(read._tag === 'SourceRefusedStatement' && read.kind).toBe('over limit')
  })

  test('a read whose message holds the sentinel text under another SQLSTATE is not over limit', () => {
    const read = toSourceError('ops-db', withSentinel('42501'), false)
    expect(read._tag === 'SourceRefusedStatement' && read.kind).toBe('refused statement')
  })

  test('a write failing with a message holding the sentinel text is a refused statement, never over limit', () => {
    for (const errno of ['22P02', '42501']) {
      const written = toSourceError('ops-db', withSentinel(errno), true)
      expect(written._tag, errno).toBe('SourceRefusedStatement')
      expect(written._tag === 'SourceRefusedStatement' && written.kind, errno).toBe(
        'refused statement'
      )
    }
  })

  test('a write a constraint refuses stays a refused write, whatever its message holds', () => {
    expect(toSourceError('ops-db', withSentinel('23505'), true)._tag).toBe('SourceRefusedWrite')
  })
})
