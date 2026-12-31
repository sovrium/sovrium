/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Linter } from 'eslint'
import { parser } from 'typescript-eslint'
import rule from './no-raw-db-transaction'

const linter = new Linter({ configType: 'flat' })

const config = [
  {
    files: ['**/*.ts'],
    plugins: { sovrium: { rules: { 'no-raw-db-transaction': rule } } },
    rules: { 'sovrium/no-raw-db-transaction': 'error' },
    languageOptions: { parser, ecmaVersion: 2022 as const, sourceType: 'module' as const },
  },
] as unknown as Linter.Config[]

const count = (source: string): number => {
  const messages = linter.verify(source, config, 'src/infrastructure/database/probe.ts')
  const fatal = messages.filter((m) => m.fatal)
  if (fatal.length > 0) throw new Error(fatal.map((m) => m.message).join('; '))
  return messages.length
}

describe('reports a raw transaction on the client', () => {
  test.each([
    ['db', 'await db.transaction(async (tx) => tx.select())'],
    ['database', 'await database.transaction(async (tx) => tx.select())'],
    ['a member ending in .db', 'await this.db.transaction(async (tx) => tx.select())'],
    ['a member ending in .database', 'await ctx.database.transaction(fn)'],
  ])('%s', (_label, source) => {
    expect(count(source)).toBe(1)
  })
})

describe('SILENT', () => {
  test.each([
    ['withTransaction', 'yield* withTransaction(program)'],
    ['a transaction method on something else', 'await idb.transaction(["store"], "readwrite")'],
    ['a property read, not a call', 'const t = db.transaction'],
    ['a computed member', 'await db["transaction"](fn)'],
  ])('%s', (_label, source) => {
    expect(count(source)).toBe(0)
  })
})
