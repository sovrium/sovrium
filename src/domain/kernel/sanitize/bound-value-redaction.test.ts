/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Cause } from 'effect'
import { REDACTED_BOUND_VALUES, redactBoundQueryValues } from './bound-value-redaction'

const SECRET = '$argon2id$v=19$m=65536$c2VjcmV0'

/** The exact message drizzle builds: `Failed query: ${query}\nparams: ${params}`. */
const dump = (query: string, params: readonly unknown[]): string =>
  `Failed query: ${query}\nparams: ${params.join(',')}`

describe('redactBoundQueryValues', () => {
  test('redacts the PostgreSQL shape and keeps the statement', () => {
    const text = dump('insert into "users" ("email", "password_hash") values ($1, $2)', [
      'someone@example.com',
      SECRET,
    ])
    const redacted = redactBoundQueryValues(text)
    expect(redacted).toBe(
      `Failed query: insert into "users" ("email", "password_hash") values ($1, $2)\nparams: ${REDACTED_BOUND_VALUES}`
    )
    expect(redacted).not.toContain('someone@example.com')
    expect(redacted).not.toContain(SECRET)
  })

  test('redacts the SQLite shape (`?` placeholders)', () => {
    const redacted = redactBoundQueryValues(dump('insert into "t" ("email") values (?)', ['a@b.c']))
    expect(redacted).toBe(`Failed query: insert into "t" ("email") values (?)\nparams: [redacted]`)
  })

  test('a value holding a newline is redacted whole', () => {
    const redacted = redactBoundQueryValues(dump('update t set note = $1', ['line one\nline two']))
    expect(redacted).not.toContain('line one')
    expect(redacted).not.toContain('line two')
  })

  test('a stack keeps its frames after the redacted dump', () => {
    const stack = `DrizzleQueryError: ${dump('insert into t (x) values ($1)', [SECRET])}\n    at run (session.js:77:14)\n    at main (app.ts:7:10)`
    const redacted = redactBoundQueryValues(stack)
    expect(redacted).not.toContain(SECRET)
    expect(redacted).toContain('    at run (session.js:77:14)')
    expect(redacted).toContain('    at main (app.ts:7:10)')
    expect(redacted.startsWith('DrizzleQueryError: Failed query: insert into t (x)')).toBe(true)
  })

  test('every dump in one text is redacted (a wrapper above its cause)', () => {
    const text = [
      'MigrationError: could not apply',
      dump('insert into a values ($1)', ['first-secret']),
      '    at one (a.ts:1:1)',
      `Caused by: DrizzleQueryError: ${dump('insert into b values ($1)', ['second-secret'])}`,
      '    at two (b.ts:2:2)',
    ].join('\n')
    const redacted = redactBoundQueryValues(text)
    expect(redacted).not.toContain('first-secret')
    expect(redacted).not.toContain('second-secret')
    expect(redacted).toContain('Failed query: insert into a values ($1)')
    expect(redacted).toContain('Failed query: insert into b values ($1)')
    expect(redacted).toContain('    at two (b.ts:2:2)')
  })

  test('a dump inside an Effect Cause rendering is redacted', () => {
    const failure = new Error(dump('insert into t (token) values ($1)', ['tok_live_123']))
    const rendered = Cause.pretty(Cause.fail(failure))
    expect(rendered).toContain('tok_live_123')
    expect(redactBoundQueryValues(rendered)).not.toContain('tok_live_123')
  })

  test('text without a dump is returned unchanged', () => {
    const text = 'UNIQUE constraint failed: users.email'
    expect(redactBoundQueryValues(text)).toBe(text)
    expect(redactBoundQueryValues('params: not a query dump')).toBe('params: not a query dump')
    expect(redactBoundQueryValues('')).toBe('')
  })
})
