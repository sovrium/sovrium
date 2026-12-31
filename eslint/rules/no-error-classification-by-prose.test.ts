/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Linter } from 'eslint'
import rule from './no-error-classification-by-prose'

/**
 * Behavioural contract for `sovrium/no-error-classification-by-prose`.
 *
 * A lint rule that never fires is worse than no rule: it reads as coverage. These
 * cases pin BOTH directions — the shapes that must be reported, and the shapes
 * that must not (the ones that made an earlier, broader draft unshippable).
 *
 * Snippets are wrapped in a function because a bare top-level `return` is a parse
 * error, and a fatal parse message would otherwise be mistaken for "no violation".
 * The assertion on `fatal` below exists to keep that failure mode visible.
 */
const linter = new Linter({ configType: 'flat' })

const config = [
  {
    plugins: { sovrium: { rules: { 'no-error-classification-by-prose': rule } } },
    rules: { 'sovrium/no-error-classification-by-prose': 'error' },
  },
] as unknown as Linter.Config[]

const countViolations = (body: string): number => {
  const source = `function f(error, err, errorMessage, message, table, ForbiddenError) { ${body} }`
  const messages = linter.verify(source, config, 't.js')

  const fatal = messages.filter((m) => m.fatal)
  expect(fatal.map((m) => m.message)).toEqual([])

  return messages.filter((m) => m.ruleId === 'sovrium/no-error-classification-by-prose').length
}

describe('no-error-classification-by-prose', () => {
  describe('reports prose-based classification', () => {
    const violations: readonly (readonly [string, string])[] = [
      ['error.message.includes(...)', 'if (error.message.includes("not found")) return 404'],
      ['String(error).includes(...)', 'if (String(error).includes("Session")) return 404'],
      ['err.name === literal', 'if (err.name === "ForbiddenError") return 404'],
      ['regex.test(error.message)', 'if (/denied/.test(error.message)) return 403'],
      ['one-hop errorMessage local', 'if (errorMessage.includes("gone")) return 404'],
      ['switch (error.name)', 'switch (error.name) { case "A": break }'],
      ['error.toString().startsWith(...)', 'if (error.toString().startsWith("X")) return 500'],
    ]

    test.each(violations)('flags %s', (_label, body) => {
      expect(countViolations(body)).toBeGreaterThan(0)
    })
  })

  describe('permits discriminant-based and non-error code', () => {
    const allowed: readonly (readonly [string, string])[] = [
      ['switch on _tag', 'switch (error._tag) { case "NotFoundError": return 404 }'],
      ['instanceof check', 'if (error instanceof ForbiddenError) return 404'],
      ['driver result code', 'if (error.code === "23505") return 409'],
      // The three shapes that must stay quiet or the rule is unshippable:
      // rendering an error, searching non-error prose, and comparing a `.name`
      // that has nothing to do with errors.
      [
        'display-only message read',
        'const t = error instanceof Error ? error.message : String(error); return t',
      ],
      ['non-error message search', 'if (message.includes("yes")) return true'],
      ['unrelated .name comparison', 'if (table.name === "users") return true'],
    ]

    test.each(allowed)('allows %s', (_label, body) => {
      expect(countViolations(body)).toBe(0)
    })
  })
})
