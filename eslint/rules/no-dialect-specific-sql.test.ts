/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for `sovrium/no-dialect-specific-sql`.
 *
 * The rule is the prevention artifact for a production defect — an
 * unconditional `ilike` predicate that returned 500 on EVERY authenticated
 * request to `/api/users/directory` on SQLite, the zero-config default engine.
 *
 * Its boundaries carry as much weight as its hits. The portable idiom
 * `lower(col) LIKE lower(pattern)` is what the codebase is being steered TOWARD
 * and appears in at least four modules, so a rule that flags it would be
 * disabled within a day. That negative case is pinned first and deliberately.
 */

import { describe, it } from 'bun:test'
import { RuleTester } from 'eslint'
import rule from './no-dialect-specific-sql'

// Bun's `describe`/`it` are NOT globals here, so RuleTester would fall back to
// asserting inline while the module loads: a clean run then reports `Ran 0
// tests`, indistinguishable from a file that ran nothing. Binding them makes
// every case a named Bun test that counts, passes and fails on its own.
RuleTester.describe = describe
RuleTester.it = it
// `itOnly` is deliberately left unbound: under CI=true merely READING `it.only`
// throws in Bun, and no case here sets `only: true`.

const ruleTester = new RuleTester({
  languageOptions: {
    ecmaVersion: 2022,
    sourceType: 'module',
  },
})

// `RuleTester` registers its own `describe`/`it` blocks (bound to Bun's above),
// so it runs at module scope rather than inside a `test()`.
ruleTester.run('sovrium/no-dialect-specific-sql', rule, {
  valid: [
    {
      name: 'THE STEER-TO TARGET: the portable lower()/LIKE idiom must never flag',
      code: 'export const q = sql`SELECT * FROM t WHERE lower(name) LIKE lower(${p})`',
    },
    {
      name: 'unqualified LIKE is legal on both engines and is out of scope',
      code: 'export const q = sql`SELECT * FROM t WHERE key LIKE ${p}`',
    },
    {
      name: 'NOT LIKE (the notEndsWithInsensitive spelling) is not a match',
      code: 'export const q = sql`SELECT * FROM t WHERE lower(a) NOT LIKE lower(${p})`',
    },
    {
      name: 'an identifier merely CONTAINING the token is not a match (word-bounded)',
      code: 'export const isILikeSupported = true',
    },
    {
      name: "ILIKE inside a NON-sql template literal is not this rule's business",
      code: 'export const doc = `use ILIKE on postgres`',
    },
    {
      name: 'other drizzle operators from the same module are untouched',
      code: "import { eq, and, like } from 'drizzle-orm'",
    },
    {
      name: 'ilike imported from somewhere that is not drizzle-orm',
      code: "import { ilike } from './my-own-helpers'",
    },
    {
      name: 'a token is only banned when configured — empty list disables text matching',
      code: 'export const q = sql`SELECT * FROM t WHERE a ILIKE ${p}`',
      options: [{ tokens: [] }],
    },
  ],

  invalid: [
    {
      name: 'the failure vector: a named ilike import from drizzle-orm',
      code: "import { ilike } from 'drizzle-orm'",
      errors: [{ messageId: 'bannedImport' }],
    },
    {
      name: 'notIlike is banned for the same reason',
      code: "import { notIlike } from 'drizzle-orm'",
      errors: [{ messageId: 'bannedImport' }],
    },
    {
      name: 'the banned name is reported even alongside legitimate ones',
      code: "import { eq, ilike, and } from 'drizzle-orm'",
      errors: [{ messageId: 'bannedImport' }],
    },
    {
      name: 'raw ILIKE inside a sql template',
      code: 'export const q = sql`SELECT * FROM t WHERE name ILIKE ${p}`',
      errors: [{ messageId: 'bannedToken' }],
    },
    {
      name: 'matching is case-insensitive — lowercase ilike in raw SQL',
      code: 'export const q = sql`SELECT * FROM t WHERE name ilike ${p}`',
      errors: [{ messageId: 'bannedToken' }],
    },
    {
      name: 'sql.raw is the other drizzle tag spelling and is covered too',
      code: "export const q = sql.raw`SELECT * FROM t WHERE name ILIKE '%x%'`",
      errors: [{ messageId: 'bannedToken' }],
    },
    {
      name: 'a token after an interpolation is still seen (all quasis are scanned)',
      code: 'export const q = sql`SELECT * FROM t WHERE a = ${x} AND b ILIKE ${p}`',
      errors: [{ messageId: 'bannedToken' }],
    },
    {
      name: 'both vectors in one file report independently',
      code: [
        "import { ilike } from 'drizzle-orm'",
        'export const q = sql`SELECT * FROM t WHERE name ILIKE ${p}`',
      ].join('\n'),
      errors: [{ messageId: 'bannedImport' }, { messageId: 'bannedToken' }],
    },
    {
      name: 'the tokens option extends the ban to another single-dialect construct',
      code: "export const q = sql`SELECT now() - INTERVAL '1 day'`",
      options: [{ tokens: ['INTERVAL'] }],
      errors: [{ messageId: 'bannedToken' }],
    },
  ],
})
