/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { summariseRunError } from './failure-summary-service'

describe('summariseRunError', () => {
  test('keeps only the first line', () => {
    expect(summariseRunError('Request failed\n    at step 2\n    at run')).toBe('Request failed')
  })

  test('drops the DETAIL block, in any case, keeping only its redacted Key references', () => {
    expect(
      summariseRunError(
        'duplicate key value violates unique constraint "users_email_key" DETAIL: Key (email)=(a@b.test) already exists.'
      )
    ).toBe(
      'duplicate key value violates unique constraint "users_email_key" DETAIL: Key (email)=(…)'
    )
    expect(summariseRunError('insert failed Detail: something private')).toBe('insert failed')
    expect(
      summariseRunError(
        'null value in column "x" violates not-null constraint DETAIL: Failing row contains (1, secret).'
      )
    ).toBe('null value in column "x" violates not-null constraint')
  })

  test('an upstream body wrapping the driver text keeps the column, never the value', () => {
    const line = summariseRunError(
      'HTTP 500 upstream_error — {"error":"duplicate key value violates unique constraint \\"subscribers_email_key\\" DETAIL: Key (email)=(leak@private.example) already exists."}'
    )
    expect(line).toContain('unique constraint')
    expect(line).toContain('Key (email)=(…)')
    expect(line).not.toContain('leak@private.example')
  })

  test('a DETAIL block on a later line is gone with the line', () => {
    expect(
      summariseRunError(
        'duplicate key value violates unique constraint "u"\nDETAIL:  Key (email)=(x@y.test) already exists.'
      )
    ).toBe('duplicate key value violates unique constraint "u"')
  })

  test('replaces every Key payload, keeping the column', () => {
    expect(
      summariseRunError('Key (email)=(a@b.test) already exists; Key (org_id, slug)=(7, acme) too')
    ).toBe('Key (email)=(…) already exists; Key (org_id, slug)=(…) too')
    expect(summariseRunError('Key (range)=([1,5)) conflicts')).toBe('Key (range)=(…) conflicts')
    expect(summariseRunError('Key (owner_id)=(42) is not present in table "users".')).toBe(
      'Key (owner_id)=(…) is not present in table "users".'
    )
  })

  test('a value carrying its own parentheses, a line break or a quoted row never leaks', () => {
    expect(summariseRunError('Key (email)=(foo) bar@secret.test) already exists')).toBe(
      'Key (email)=(…) already exists'
    )
    expect(summariseRunError('Key (bio)=(first line\nsecond secret) already exists')).toBe(
      'Key (bio)=(…)'
    )
    expect(summariseRunError('null value in column "x" Failing row contains (1, secret).')).toBe(
      'null value in column "x"'
    )
    const conflict = summariseRunError(
      'Key (room, during)=(7, [1,5)) conflicts with existing key (room, during)=(7, [2,6)).'
    )
    expect(conflict).not.toContain('[1,5')
    expect(conflict).not.toContain('[2,6')
  })

  test('masks a password inside a connection URL and nothing else', () => {
    expect(
      summariseRunError('connect failed to postgres://admin:hunter2@db:5432/app for a@b.test')
    ).toBe('connect failed to postgres://admin:***@db:5432/app for a@b.test')
  })

  test('truncates to max with a trailing ellipsis', () => {
    const line = summariseRunError('x'.repeat(500))
    expect(line.length).toBe(200)
    expect(line.endsWith('…')).toBe(true)
    expect(summariseRunError('abcdefghij', 5)).toBe('abcd…')
    expect(summariseRunError('short', 5)).toBe('short')
  })

  test('an empty or blank error is the empty string', () => {
    expect(summariseRunError('')).toBe('')
    expect(summariseRunError('   \n  ')).toBe('')
    expect(summariseRunError('   \nsecond')).toBe('')
  })

  test('the first line is trimmed, CRLF included', () => {
    expect(summariseRunError('  HTTP 500: upstream unavailable \n  at fetch (x.ts:1)')).toBe(
      'HTTP 500: upstream unavailable'
    )
    expect(summariseRunError('first\r\nsecond')).toBe('first')
  })
})
