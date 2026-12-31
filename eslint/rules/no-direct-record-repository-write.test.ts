/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Linter } from 'eslint'
import { parser } from 'typescript-eslint'
import rule from './no-direct-record-repository-write'

/**
 * Behavioural contract for `sovrium/no-direct-record-repository-write`.
 *
 * Explicit `files` glob + TypeScript parser, and a throw on parse errors: see
 * `no-vendor-import.test.ts` for why a silent fixture would otherwise pass
 * vacuously.
 */
const linter = new Linter({ configType: 'flat' })

const config = [
  {
    files: ['**/*.{js,ts,tsx}'],
    plugins: { sovrium: { rules: { 'no-direct-record-repository-write': rule } } },
    rules: { 'sovrium/no-direct-record-repository-write': 'error' },
    languageOptions: { parser, ecmaVersion: 2022 as const, sourceType: 'module' as const },
  },
] as unknown as Linter.Config[]

const OUTSIDER = 'src/application/use-cases/automations/action-handlers/record/record.ts'

const lint = (source: string, filename: string): readonly Linter.LintMessage[] => {
  const messages = linter.verify(source, config, filename)
  const fatal = messages.filter((m) => m.fatal)
  if (fatal.length > 0) {
    throw new Error(`Fixture failed to parse: ${fatal.map((m) => m.message).join('; ')}`)
  }
  return messages
}

const idsOf = (source: string, filename: string = OUTSIDER): readonly string[] =>
  lint(source, filename).map((m) => m.messageId ?? '?')

const inGen = (body: string): string => `const p = Effect.gen(function* () {\n${body}\n})`

describe('a direct repository write outside the programs is flagged', () => {
  test('a bound TableRepository service', () => {
    expect(
      idsOf(inGen(`const repo = yield* TableRepository\nyield* repo.createRecord(s, 't', {})`))
    ).toEqual(['directWrite'])
  })

  test('an inline yield', () => {
    expect(idsOf(inGen(`yield* (yield* BatchRepository).upsert(s, 't', [], {})`))).toEqual([
      'directWrite',
    ])
  })

  test('a destructured write method', () => {
    expect(idsOf(inGen(`const { batchCreate, batchDelete } = yield* BatchRepository`))).toEqual([
      'directWrite',
      'directWrite',
    ])
  })

  test("a parameter typed `TableRepository['Service']`", () => {
    expect(
      idsOf(
        `const f = (repo: TableRepository['Service']) => repo.permanentlyDeleteRecord(s, 't', '1')`
      )
    ).toEqual(['directWrite'])
  })

  test('every write method on each tag', () => {
    expect(
      idsOf(
        inGen(
          [
            'const r = yield* TableRepository',
            'const b = yield* BatchRepository',
            'r.createRecord; r.updateRecord; r.deleteRecord; r.permanentlyDeleteRecord; r.restoreRecord',
            'b.batchCreate; b.batchUpdate; b.batchDelete; b.batchRestore; b.upsert',
          ].join('\n')
        )
      )
    ).toHaveLength(10)
  })

  test('the message names the intent in plain words', () => {
    const [message] = lint(
      inGen(`const repo = yield* TableRepository\nrepo.updateRecord(s, 't', '1', {})`),
      OUTSIDER
    )
    expect(message?.message).toContain('TableRepository.updateRecord')
    expect(message?.message).toContain('so webhooks and record automations fire')
  })
})

describe('allowed', () => {
  test.each([
    'src/application/use-cases/tables/write-record-programs.ts',
    'src/application/use-cases/tables/record-lifecycle-programs.ts',
    'src/application/use-cases/tables/batch-operations.ts',
    'src/infrastructure/database/repositories/tables/table-repository-live.ts',
  ])('%s is exempt', (file) => {
    expect(
      idsOf(inGen(`const repo = yield* TableRepository\nrepo.createRecord(s, 't', {})`), file)
    ).toEqual([])
  })

  test('read methods are silent', () => {
    expect(
      idsOf(
        inGen(
          `const repo = yield* TableRepository\nrepo.listRecords({}); repo.getRecord(s, 't', '1')\nconst { listRecords } = yield* TableRepository`
        )
      )
    ).toEqual([])
  })

  test('a write-named method on an untracked object is silent', () => {
    expect(
      idsOf(
        `ctx.updateRecord.mutateAsync({}); api.createRecord(1); actions.record.upsert({})`,
        'src/presentation/islands/crud-form-island/submit-pipeline.ts'
      )
    ).toEqual([])
  })

  test('another service tag is silent', () => {
    expect(idsOf(inGen(`const repo = yield* CommentRepository\nrepo.createRecord()`))).toEqual([])
  })
})
