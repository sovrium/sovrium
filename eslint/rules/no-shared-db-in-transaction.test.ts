/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Linter } from 'eslint'
import { parser } from 'typescript-eslint'
import rule from './no-shared-db-in-transaction'

/**
 * Behavioural contract for `sovrium/no-shared-db-in-transaction`.
 *
 * The last test is the rule's stated blind spot, pinned on purpose: an
 * indirect use (a helper that reaches `db` itself) is silent. If that test ever
 * starts failing, the rule has grown inter-procedural reach and its header and
 * the effect-conventions doc must be updated together.
 */
const linter = new Linter({ configType: 'flat' })

const config = [
  {
    files: ['**/*.{ts,tsx}'],
    plugins: { sovrium: { rules: { 'no-shared-db-in-transaction': rule } } },
    rules: { 'sovrium/no-shared-db-in-transaction': 'error' },
    languageOptions: { parser, ecmaVersion: 2022 as const, sourceType: 'module' as const },
  },
] as unknown as Linter.Config[]

const lint = (source: string): readonly Linter.LintMessage[] => {
  const messages = linter.verify(source, config, 'src/infrastructure/database/probe.ts')
  const fatal = messages.filter((m) => m.fatal)
  if (fatal.length > 0) {
    throw new Error(`Fixture failed to parse: ${fatal.map((m) => m.message).join('; ')}`)
  }
  return messages
}

const idsOf = (source: string): readonly string[] => lint(source).map((m) => m.messageId ?? '?')

const IMPORTS = `import { db } from '@/infrastructure/database'\nimport { Database } from '@/infrastructure/database/drizzle/layer'\n`

describe('the shared handle inside a transaction body', () => {
  test('flags the imported db inside db.transaction', () => {
    expect(
      idsOf(
        `${IMPORTS}await db.transaction(async (tx) => { await tx.insert(a); await db.select() })`
      )
    ).toEqual(['sharedDbInTransaction'])
  })

  test('flags the receiver whatever its name', () => {
    expect(
      idsOf(
        `function f(database) { return database.transaction(async (tx) => database.execute(q)) }`
      )
    ).toEqual(['sharedDbInTransaction'])
  })

  test('flags the receiver inside withTransaction', () => {
    expect(
      idsOf(
        `${IMPORTS}withTransaction(db, (tx) => Effect.gen(function* () { yield* run(db) }), onFail)`
      )
    ).toEqual(['sharedDbInTransaction'])
  })

  test('flags `yield* Database` inside an Effect transaction body', () => {
    expect(
      idsOf(
        `${IMPORTS}withTransaction(conn, (tx) => Effect.gen(function* () { const d = yield* Database; return d }), onFail)`
      )
    ).toEqual(['sharedDbInTransaction'])
  })

  test('reports every reference, in nested closures too', () => {
    expect(
      idsOf(`${IMPORTS}db.transaction(async (tx) => { await db.a(); await xs.map(() => db.b()) })`)
    ).toEqual(['sharedDbInTransaction', 'sharedDbInTransaction'])
  })

  test('the message names the handle', () => {
    expect(lint(`${IMPORTS}db.transaction(async (tx) => db.x())`)[0]?.message).toContain('`db`')
  })
})

describe('shapes that stay silent', () => {
  test('a body that only uses tx', () => {
    expect(idsOf(`${IMPORTS}await db.transaction(async (tx) => { await tx.insert(a) })`)).toEqual(
      []
    )
  })

  test('the shared handle before and after the transaction', () => {
    expect(
      idsOf(`${IMPORTS}await db.select(); await db.transaction(async (tx) => tx.x()); await db.y()`)
    ).toEqual([])
  })

  test('a nested savepoint opened on tx', () => {
    expect(
      idsOf(`${IMPORTS}db.transaction(async (tx) => tx.transaction(async (sp) => sp.insert(a)))`)
    ).toEqual([])
  })

  test('a local variable that merely shares the name `db`', () => {
    expect(
      idsOf(`function f(conn) { const db = 1; return conn.transaction(async (tx) => db + 1) }`)
    ).toEqual([])
  })

  test('a body passed by name is not followed', () => {
    expect(idsOf(`${IMPORTS}db.transaction(runBody)`)).toEqual([])
  })

  test('KNOWN BLIND SPOT: a helper that uses db internally is invisible', () => {
    expect(
      idsOf(
        `${IMPORTS}const logActivity = () => db.insert(log)\ndb.transaction(async (tx) => { await tx.insert(a); await logActivity() })`
      )
    ).toEqual([])
  })
})
