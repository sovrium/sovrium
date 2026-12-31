/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Linter } from 'eslint'
import rule from './no-inline-permission-ladder'

/**
 * Behavioural contract for `sovrium/no-inline-permission-ladder`.
 *
 * A lint rule that never fires is worse than no rule: it reads as coverage. The
 * cases below pin BOTH directions, and the negative half is the load-bearing
 * one here — `'all'`, `'authenticated'` and `'admin'` are ordinary words this
 * codebase legitimately compares against for field exposure, approval modes,
 * component visibility and secret scopes. A draft that swept those in would
 * have to be silenced with per-file disables, which is exactly the convention-
 * over-structure failure the rule exists to end.
 *
 * Snippets are wrapped in a function because a bare top-level `return` is a
 * parse error, and a fatal parse message would otherwise be mistaken for
 * "no violation" — hence the assertion on `fatal`.
 */
const linter = new Linter({ configType: 'flat' })

const config = [
  {
    plugins: { sovrium: { rules: { 'no-inline-permission-ladder': rule } } },
    rules: { 'sovrium/no-inline-permission-ladder': 'error' },
  },
] as unknown as Linter.Config[]

const countViolations = (body: string): number => {
  const source = `function f(permission, permissions, perm, read, access, require, role, userRole, mode, exposure, when, normalized, visibility, table, fp, session, actor, status) { ${body} }`
  const messages = linter.verify(source, config, 't.js')

  const fatal = messages.filter((m) => m.fatal)
  expect(fatal.map((m) => m.message)).toEqual([])

  return messages.filter((m) => m.ruleId === 'sovrium/no-inline-permission-ladder').length
}

describe('no-inline-permission-ladder', () => {
  describe('reports hand-rolled ladder rungs', () => {
    const violations: readonly (readonly [string, string])[] = [
      ['bare permission === all', "if (permission === 'all') return true"],
      ['bare permission === authenticated', "if (permission === 'authenticated') return true"],
      ['negated rung', "if (permission !== 'all') return false"],
      ['literal on the left', "if ('all' === permission) return true"],
      ['member access', "if (table.permissions.read === 'all') return true"],
      ['optional chain', "if (permissions?.read === 'all') return true"],
      ['derived name', "if (readPermission === 'authenticated') return true"],
      ['field perm shorthand', "if (fp.read === 'all') return false"],
      ['access require', "if (access.require === 'all') return true"],
      ['bucket sign key', "if (permissions.signUpload === 'all') return true"],
      ['comment grant', "if (table.permissions.comment === 'all') return true"],
      ['computed member', "if (permissions['upload'] === 'all') return true"],
    ]

    for (const [name, body] of violations) {
      test(name, () => {
        expect(countViolations(body)).toBe(1)
      })
    }
  })

  describe('reports bare admin-override literals', () => {
    const violations: readonly (readonly [string, string])[] = [
      ['role identifier', "if (role === 'admin') return true"],
      ['userRole identifier', "if (userRole !== 'admin') return false"],
      ['member access', "if (session.role === 'admin') return true"],
      ['optional chain', "if (actor?.role === 'admin') return true"],
      ['derived name', "if (callerRole === 'admin') return true"],
    ]

    for (const [name, body] of violations) {
      test(name, () => {
        expect(countViolations(body)).toBe(1)
      })
    }
  })

  describe('leaves unrelated string comparisons alone', () => {
    const allowed: readonly (readonly [string, string])[] = [
      // Real non-permission uses of the same words, taken from src/.
      ['field exposure mode', "if (exposure === 'all') return fields"],
      ['approval mode', "if (mode === 'all') return true"],
      ['component visibility', "if (when === 'authenticated') return false"],
      ['nested visibility', "if (visibility.when === 'authenticated') return false"],
      ['secret scope', "if (normalized === 'all') return true"],
      ['webhook status filter', "if (status === 'all') return true"],
      // A role literal that is not the admin override.
      ['viewer role', "if (role === 'viewer') return false"],
      ['owner role', "if (role === 'owner') return true"],
      // Not a comparison at all.
      ['constructing the rung', "return { require: 'all' }"],
      ['passing the rung as an argument', "return hasPermission('all', role)"],
      // Using the canonical predicates is the whole point.
      ['canonical predicate', 'if (isOpenToEveryone(permission)) return true'],
      ['canonical admin predicate', 'if (isAdminRole(role)) return true'],
      // Loose equality is out of scope: the codebase bans it via eqeqeq.
      ['loose equality', "if (permission == 'all') return true"],
    ]

    for (const [name, body] of allowed) {
      test(name, () => {
        expect(countViolations(body)).toBe(0)
      })
    }
  })

  test('names the offending rung in the message', () => {
    const source = "function f(permission) { if (permission === 'authenticated') return true }"
    const [message] = linter.verify(source, config, 't.js')
    expect(message?.message).toContain("'authenticated'")
  })
})
