/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Positive control for the `eslint-plugin-drizzle` where-guards.
 *
 * WHY THIS EXISTS
 *
 * `drizzle/enforce-delete-with-where` and `enforce-update-with-where` are the
 * only automated guard against a `db.delete(table)` or `db.update(table)` that
 * forgot its `.where(...)` — a statement that silently rewrites or destroys
 * EVERY row. They are configured at `'error'` in `eslint/drizzle.config.ts`.
 *
 * A silent-green guard is the specific hazard here. The plugin is pinned at
 * `^0.2.3` and was last published against drizzle 0.2x; the repo now runs
 * `drizzle-orm@1.0.0-rc.4`. If a major upgrade had moved the builder shape out
 * from under the plugin's matcher, both rules would stop reporting — and
 * nothing would fail. `bun run quality` would stay green precisely because the
 * rules found nothing, which is indistinguishable from the codebase being
 * clean. This file makes that distinguishable: it asserts the rules still FIRE
 * on the exact shape they exist to catch.
 *
 * WHY IT SURVIVES THE UPGRADE
 *
 * The plugin never imports drizzle. It matches on syntax — a `.delete()` /
 * `.update()` member call whose chain carries no `.where()` — so it is
 * unaffected by drizzle's runtime or type changes. That is a claim worth
 * pinning rather than trusting, which is what these cases do.
 *
 * If a future upgrade DOES make the plugin inert, these tests fail loudly and
 * the replacement is a `sovrium/*` custom rule in `eslint/rules/`, following
 * the `no-dialect-specific-sql` precedent — NOT a `no-restricted-syntax`
 * selector, which `eslint/testing.config.ts` switches off for `specs/**`.
 */

import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it, test } from 'bun:test'
import { Linter, RuleTester } from 'eslint'
import { parser } from 'typescript-eslint'
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- plugin ships no flat-config types
import drizzlePlugin from 'eslint-plugin-drizzle'
import { DRIZZLE_HANDLE_NAMES, RAW_TRANSACTION_ALLOWANCES } from './drizzle.config'
import noRawDbTransaction from './rules/no-raw-db-transaction'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const plugin = drizzlePlugin as any

const ruleTester = new RuleTester({
  languageOptions: { ecmaVersion: 2022, sourceType: 'module' },
})

// Bun's `describe`/`it` are NOT globals here, so RuleTester would fall back to
// asserting inline while the module loads: a clean run then reports `Ran 0
// tests`, indistinguishable from a file that ran nothing. Binding them makes
// every case a named Bun test that counts, passes and fails on its own.
RuleTester.describe = describe
RuleTester.it = it
// `itOnly` is deliberately left unbound: under CI=true merely READING `it.only`
// throws in Bun, and no case here sets `only: true`.

// `RuleTester` registers its own `describe`/`it` blocks (bound to Bun's above),
// so it runs at module scope rather than inside a `test()`. Each valid and
// invalid case is one counted Bun test; moving the where-less `db.delete(t)`
// into `valid` fails that one case by name.
// The delete rule runs with the SHIPPED `drizzleObjectName` list, so a change to
// `DRIZZLE_HANDLE_NAMES` that drops `db` or `tx` turns the positive controls
// red instead of silently un-guarding every real delete. The negative cases pin
// the other half: a `Map`/`URLSearchParams`/port `.delete` is not a Drizzle
// call and must not need a disable comment.
const deleteOptions = [{ drizzleObjectName: [...DRIZZLE_HANDLE_NAMES] }]

ruleTester.run('drizzle/enforce-delete-with-where', plugin.rules['enforce-delete-with-where'], {
  valid: [
    {
      name: 'a delete carrying a where clause is the correct shape',
      code: 'export const run = async (db, t, id) => db.delete(t).where(eq(t.id, id))',
      options: deleteOptions,
    },
    {
      name: 'a Map delete is not a Drizzle delete',
      code: 'export const run = (map, k) => map.delete(k)',
      options: deleteOptions,
    },
    {
      name: 'a URLSearchParams delete is not a Drizzle delete',
      code: 'export const run = (url) => url.searchParams.delete("page")',
      options: deleteOptions,
    },
    {
      name: 'a repository port delete is not a Drizzle delete',
      code: 'export const run = (repo, id) => repo.delete(id)',
      options: deleteOptions,
    },
  ],
  invalid: [
    {
      name: 'POSITIVE CONTROL: a where-less delete still reports under drizzle v1',
      code: 'export const run = async (db, t) => db.delete(t)',
      options: deleteOptions,
      errors: 1,
    },
    {
      name: 'POSITIVE CONTROL: a where-less delete inside a transaction reports',
      code: 'export const run = async (db, t) => db.transaction(async (tx) => tx.delete(t))',
      options: deleteOptions,
      errors: 1,
    },
    {
      name: 'POSITIVE CONTROL: a member-held handle reports by its last property',
      code: 'export const run = async (self, t) => self.db.delete(t)',
      options: deleteOptions,
      errors: 1,
    },
  ],
})

ruleTester.run('drizzle/enforce-update-with-where', plugin.rules['enforce-update-with-where'], {
  valid: [
    {
      name: 'an update carrying a where clause is the correct shape',
      code: 'export const run = async (db, t, id) => db.update(t).set({ a: 1 }).where(eq(t.id, id))',
    },
  ],
  invalid: [
    {
      name: 'POSITIVE CONTROL: a where-less update still reports under drizzle v1',
      code: 'export const run = async (db, t) => db.update(t).set({ a: 1 })',
      errors: 1,
    },
  ],
})

// The raw-transaction allowance list only shrinks: every row must still name a
// file on disk that still opens a raw transaction. A drained site whose row
// stayed would silently re-admit the next raw transaction written there.
describe('sovrium/no-raw-db-transaction allowances', () => {
  const linter = new Linter({ configType: 'flat' })
  const rawSitesIn = (file: string): number =>
    linter
      .verify(
        readFileSync(file, 'utf8'),
        [
          {
            files: ['**/*.ts'],
            plugins: { sovrium: { rules: { 'no-raw-db-transaction': noRawDbTransaction } } },
            languageOptions: { parser, ecmaVersion: 2022, sourceType: 'module' },
            rules: { 'sovrium/no-raw-db-transaction': 'error' },
          },
        ],
        file
      )
      .filter((message) => message.ruleId === 'sovrium/no-raw-db-transaction').length

  test('every allowance is a distinct file with a dated reason', () => {
    const files = RAW_TRANSACTION_ALLOWANCES.map((allowance) => allowance.file)
    expect(new Set(files).size).toBe(files.length)
    expect(
      RAW_TRANSACTION_ALLOWANCES.filter(
        (allowance) => !/^\d{4}-\d{2}-\d{2}: /.test(allowance.reason)
      )
    ).toEqual([])
  })

  test('every allowance still exists and still opens a raw transaction', () => {
    const stale = RAW_TRANSACTION_ALLOWANCES.filter(
      (allowance) => !existsSync(allowance.file) || rawSitesIn(allowance.file) === 0
    ).map((allowance) => allowance.file)
    expect(stale).toEqual([])
  })
})
