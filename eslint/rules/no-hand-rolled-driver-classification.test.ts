/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Linter } from 'eslint'
import rule from './no-hand-rolled-driver-classification'

/**
 * Behavioural contract for `sovrium/no-hand-rolled-driver-classification`.
 *
 * A lint rule that never fires is worse than no rule: it reads as coverage. Both
 * directions are pinned, and the NEGATIVE half is the load-bearing one — this
 * rule's whole design bet is that the driver vocabulary is narrow enough to flag
 * unconditionally. The allowed cases below are taken verbatim from real `src/`
 * shapes that an earlier, wider draft swept in: `CustomEvent.detail` in the
 * islands, `failure.detail` in CLI output, `<entity>.detail.queried` in the
 * audit-log catalogue, and `code` used for HTTP and postal codes. If a future
 * widening breaks these, it is the widening that is wrong.
 *
 * Snippets are wrapped in a function because a bare top-level `return` is a
 * parse error, and a fatal parse message would otherwise be mistaken for
 * "no violation" — hence the assertion on `fatal`.
 */
const linter = new Linter({ configType: 'flat' })

const config = [
  {
    plugins: { sovrium: { rules: { 'no-hand-rolled-driver-classification': rule } } },
    rules: { 'sovrium/no-hand-rolled-driver-classification': 'error' },
  },
] as unknown as Linter.Config[]

const countViolations = (body: string): number => {
  const source = `function f(error, err, node, e, cause, failure, line, event, zip, response, status, SQLiteError, PostgresError, payload) { ${body} }`
  const messages = linter.verify(source, config, 't.js')

  const fatal = messages.filter((m) => m.fatal)
  expect(fatal.map((m) => m.message)).toEqual([])

  return messages.filter((m) => m.ruleId === 'sovrium/no-hand-rolled-driver-classification').length
}

describe('no-hand-rolled-driver-classification', () => {
  describe('reports driver-only property reads', () => {
    const violations: readonly (readonly [string, string])[] = [
      ['constraint off an error', 'return error.constraint'],
      ['optional chain', 'return node?.constraint'],
      ['errno', 'return error.errno'],
      ['sqlstate', 'return error.sqlstate'],
      ['nested cause chain', 'return error.cause.constraint'],
      ['string subscript', "return error['constraint']"],
      ['typeof guard', "return typeof node.constraint === 'string'"],
      ['destructured', 'const { constraint } = error; return constraint'],
      ['renamed destructure', 'const { errno: n } = error; return n'],
    ]

    for (const [name, body] of violations) {
      test(name, () => {
        expect(countViolations(body)).toBe(1)
      })
    }
  })

  describe('reports driver vocabulary literals', () => {
    const violations: readonly (readonly [string, string])[] = [
      ['PostgresError by name', "if (node.name === 'PostgresError') return true"],
      ['SQLiteError by name', "if (node.name === 'SQLiteError') return true"],
      ['negated', "if (node.name !== 'SQLiteError') return false"],
      ['literal on the left', "if ('PostgresError' === node.name) return true"],
      ['SQLITE_ prefix probe', "return code.startsWith('SQLITE_')"],
      ['full SQLite result code', "if (c === 'SQLITE_CONSTRAINT_UNIQUE') return true"],
      ['switch case on result code', "switch (x) { case 'SQLITE_MISMATCH': return 1 }"],
      ['instanceof driver class', 'return error instanceof SQLiteError'],
    ]

    for (const [name, body] of violations) {
      test(name, () => {
        expect(countViolations(body)).toBe(1)
      })
    }
  })

  describe('reports SQLSTATE literals against a result-code operand', () => {
    const violations: readonly (readonly [string, string])[] = [
      ['unique violation', "if (error.code === '23505') return true"],
      ['check violation', "if (code === '23514') return true"],
      // The real `drizzle-store.ts` shape: a local named for the driver field.
      ['undefined_table via local', "if (pgErrno === '42P01') return true"],
      ['switch over a code', "switch (error.code) { case '23503': return 1 }"],
    ]

    for (const [name, body] of violations) {
      test(name, () => {
        const source = `function f(error, code, pgErrno) { ${body} }`
        const messages = linter.verify(source, config, 't.js')
        expect(messages.filter((m) => m.fatal).map((m) => m.message)).toEqual([])
        expect(
          messages.filter((m) => m.ruleId === 'sovrium/no-hand-rolled-driver-classification').length
        ).toBe(1)
      })
    }
  })

  describe('leaves non-driver code alone', () => {
    const allowed: readonly (readonly [string, string])[] = [
      // Real `.detail` uses from src/ — the reason `detail` is not in the set.
      ['CustomEvent detail', 'const d = event.detail; return d'],
      ['CLI output detail', 'return failure.detail.length > 0'],
      ['audit action name', "return 'form.detail.queried'"],
      ['line detail', 'return line.detail ?? []'],
      // `code` is generic: HTTP, currency, country, postal.
      ['http status code', 'if (response.code === 404) return true'],
      ['currency code', "if (payload.code === 'EUR') return true"],
      // A five-char literal that is NOT compared against a result code.
      ['french postcode', "if (zip === '75001') return true"],
      ['postcode via member', "if (payload.zipCode === '75001') return true"],
      // Plural `constraints` is Sovrium's own DDL config, not driver detail.
      ['schema constraints array', 'return payload.constraints.length'],
      ['constraint name we generated', "return 'check_' + name + '_enum'"],
      // Using the canonical seam is the whole point.
      ['classifier call', 'return classifyDriverFailure(error).origin'],
      ['field-name helper', 'return findConstraintFieldName(error, fields)'],
      ['catch factory', "return wrapWriteStatementError('failed')(error)"],
      // A plain wrap with no classification at all is legitimate.
      ['plain rewrap', "return new DatabaseError('failed to read', error)"],
    ]

    for (const [name, body] of allowed) {
      test(name, () => {
        expect(countViolations(body)).toBe(0)
      })
    }
  })

  test('the exact pre-fix crud-write ladder is reported', () => {
    // Reduced from `extractFkFieldName` as it stood before 0.23.0.
    const source = `
      function extractFkFieldName(error) {
        const err = error
        const fromDetail = firstCapture(/Key \\(([^)]+)\\)=/, [
          err.detail,
          err.message,
          err.cause?.detail,
        ])
        if (fromDetail !== undefined) return fromDetail
        return firstCapture(/_([a-z][a-z0-9_]*)_fk(?:ey)?$/i, [err.constraint, err.cause?.constraint])
      }
    `
    const messages = linter.verify(source, config, 't.js')
    expect(messages.filter((m) => m.fatal).map((m) => m.message)).toEqual([])
    const hits = messages.filter((m) => m.ruleId === 'sovrium/no-hand-rolled-driver-classification')
    // Both `err.constraint` and `err.cause?.constraint` are driver vocabulary.
    expect(hits.length).toBe(2)
  })

  test('names the offending token in the message', () => {
    const source = 'function f(error) { return error.constraint }'
    const [message] = linter.verify(source, config, 't.js')
    expect(message?.message).toContain('`constraint`')
    expect(message?.message).toContain('classifyDriverFailure')
  })
})
