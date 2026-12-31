/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Linter } from 'eslint'
import { parser } from 'typescript-eslint'
import rule from './no-transaction-on-read-path'

const linter = new Linter({ configType: 'flat' })

const config = [
  {
    files: ['**/*.ts'],
    plugins: { sovrium: { rules: { 'no-transaction-on-read-path': rule } } },
    rules: { 'sovrium/no-transaction-on-read-path': 'error' },
    languageOptions: { parser, ecmaVersion: 2022 as const, sourceType: 'module' as const },
  },
] as unknown as Linter.Config[]

const count = (source: string): number => {
  const messages = linter.verify(
    source,
    config,
    'src/infrastructure/database/table-queries/crud/probe.ts'
  )
  const fatal = messages.filter((m) => m.fatal)
  if (fatal.length > 0) throw new Error(fatal.map((m) => m.message).join('; '))
  return messages.length
}

describe('reports the transaction door on a read path', () => {
  test.each([
    ['the alias import', "import { withTransaction } from '@/infrastructure/database/transaction'"],
    ['a relative import', "import { withTransaction } from '../../transaction'"],
    ['a long relative import', "import { x } from '../../../database/transaction'"],
    ['a type-only import', "import type { Tx } from '@/infrastructure/database/transaction'"],
    ['a re-export', "export { withTransaction } from '@/infrastructure/database/transaction'"],
    ['a dynamic import', "const m = await import('@/infrastructure/database/transaction')"],
    ['a call by name', 'yield* withTransaction(read)'],
    ['the promise door by name', 'await withPromiseTransaction(read)'],
  ])('%s', (_label, source) => {
    expect(count(source)).toBeGreaterThanOrEqual(1)
  })
})

describe('SILENT', () => {
  test.each([
    [
      'readInOneSnapshot',
      "import { readInOneSnapshot } from '@/infrastructure/database/read-in-one-snapshot'",
    ],
    [
      'a write helper',
      "import { runDeleteTransaction } from '../mutation-helpers/delete-transaction'",
    ],
    [
      'a port type named for transactions',
      "import type { J } from '@/application/ports/repositories/tables/in-transaction-rule-judge'",
    ],
    ['a method named like the door', 'yield* helpers.withTransaction(read)'],
  ])('%s', (_label, source) => {
    expect(count(source)).toBe(0)
  })
})
