/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Linter } from 'eslint'
import { parser } from 'typescript-eslint'
import shapes from '../architecture-shapes.config'
import rule from './no-inline-dialect-branch'

/**
 * Behavioural contract for `sovrium/no-inline-dialect-branch`. The config
 * carries an explicit `files` glob and the TypeScript parser: without them
 * nothing is linted and every silence would pass vacuously.
 */
const linter = new Linter({ configType: 'flat' })
const config = [
  {
    files: ['**/*.ts'],
    plugins: { sovrium: { rules: { 'no-inline-dialect-branch': rule } } },
    rules: { 'sovrium/no-inline-dialect-branch': 'error' },
    languageOptions: { parser, ecmaVersion: 2022 as const, sourceType: 'module' as const },
  },
] as unknown as Linter.Config[]

const lint = (source: string): readonly Linter.LintMessage[] => {
  const messages = linter.verify(
    source,
    config,
    'src/infrastructure/database/repositories/x/y-repository-live.ts'
  )
  const fatal = messages.filter((m) => m.fatal)
  if (fatal.length > 0) throw new Error(fatal.map((m) => m.message).join('; '))
  return messages
}

describe('an engine branch is reported', () => {
  test('every spelling of the comparison, and a switch case', () => {
    expect(
      lint(
        "const a = dialect.kind === 'sqlite' ? 1 : 2\nif (kind !== 'postgres') {}\n" +
          "const b = 'postgresql' == config.dialect\n" +
          "switch (dialect.kind) { case 'sqlite': break; case 'postgres': break }"
      ).map((m) => m.messageId)
    ).toEqual(['dialectBranch', 'dialectBranch', 'dialectBranch', 'dialectBranch', 'dialectBranch'])
  })

  test('the message names DialectSqlStrategy and the doc', () => {
    const [message] = lint("const a = dialect.kind === 'sqlite'")
    expect(message?.message).toContain('DialectSqlStrategy')
    expect(message?.message).toContain('docs/architecture/patterns/database-access-strategy.md')
  })
})

describe('silent', () => {
  test('a strategy call, another kind, and an engine name that is not compared', () => {
    expect(
      lint(
        "const a = strategy.bindTimestamp(at)\nconst b = row.kind === 'role'\n" +
          "const c = { sqlite: 1, postgres: 2 }[dialect.kind]\nlog('sqlite')"
      )
    ).toEqual([])
  })
})

/**
 * Scope: the REAL entry of `eslint/architecture-shapes.config.ts`, not a
 * synthetic `**\/*.ts` glob, so a narrowed `files:` fails here instead of
 * silently exempting a tree.
 */
describe('where the shipped config applies it', () => {
  const entry = shapes.find(
    (c) => c.rules !== undefined && 'sovrium/no-inline-dialect-branch' in c.rules
  )
  if (entry === undefined) throw new Error('no architecture-shapes entry runs the rule')
  const scoped = [
    {
      ...entry,
      plugins: { sovrium: { rules: { 'no-inline-dialect-branch': rule } } },
      languageOptions: { parser, ecmaVersion: 2022 as const, sourceType: 'module' as const },
    },
  ] as unknown as Linter.Config[]
  const reported = (path: string): number =>
    linter
      .verify("const a = dialect.kind === 'sqlite' ? 1 : 2", scoped, path)
      .filter((m) => m.ruleId === 'sovrium/no-inline-dialect-branch').length

  test('a repository and a table-queries builder are both held', () => {
    expect(reported('src/infrastructure/database/repositories/x/y-repository-live.ts')).toBe(1)
    expect(reported('src/infrastructure/database/table-queries/read-model-query-sql.ts')).toBe(1)
    expect(reported('src/infrastructure/database/table-queries/query-helpers/z.ts')).toBe(1)
  })

  test('their tests and the strategy itself are not', () => {
    expect(reported('src/infrastructure/database/table-queries/filter-tree.test.ts')).toBe(0)
    expect(reported('src/infrastructure/database/sql/dialect-sql-strategy.ts')).toBe(0)
  })
})
