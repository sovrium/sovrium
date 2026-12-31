/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Linter } from 'eslint'
import { parser } from 'typescript-eslint'
import rule, { ALLOWLIST, resolveSpecifier } from './no-raw-record-write-import'

/**
 * Behavioural contract for `sovrium/no-raw-record-write-import`.
 *
 * The config carries an explicit `files` glob and the TypeScript parser: a
 * `.ts` filename with neither lints NOTHING, and every silence assertion below
 * would then pass vacuously. `lint` throws on a parse error for the same
 * reason. Filenames are repo-relative — the rule resolves them against
 * `context.cwd`, which `linter.verify` sets to `process.cwd()`.
 */
const linter = new Linter({ configType: 'flat' })

const config = [
  {
    files: ['**/*.{js,ts,tsx}'],
    plugins: { sovrium: { rules: { 'no-raw-record-write-import': rule } } },
    rules: { 'sovrium/no-raw-record-write-import': 'error' },
    languageOptions: { parser, ecmaVersion: 2022 as const, sourceType: 'module' as const },
  },
] as unknown as Linter.Config[]

const TABLES = 'src/application/use-cases/tables'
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

describe('an importer outside the allowlist is flagged', () => {
  test('a relative import from a sibling use-case', () => {
    expect(
      idsOf(
        `import { createRecordProgram } from './write-record-programs'`,
        `${TABLES}/table-operations.ts`
      )
    ).toEqual(['rawImport'])
  })

  test('an `@/` alias import from an automation handler', () => {
    expect(
      idsOf(
        `import { updateRecordProgram } from '@/application/use-cases/tables/write-record-programs'`
      )
    ).toEqual(['rawImport'])
  })

  test('a deep relative climb from presentation', () => {
    expect(
      idsOf(
        `import { batchCreateProgram } from '../../../application/use-cases/tables/batch-operations'`,
        'src/presentation/api/tables/records.ts'
      )
    ).toEqual(['rawImport'])
  })

  test('each lifecycle program is caught', () => {
    expect(
      idsOf(
        `import { deleteRecordProgram, restoreRecordProgram } from '@/application/use-cases/tables/record-lifecycle-programs'`
      )
    ).toEqual(['rawImport', 'rawImport'])
  })

  test('a namespace import is flagged — its names cannot be checked', () => {
    expect(idsOf(`import * as P from '@/application/use-cases/tables/batch-operations'`)).toEqual([
      'opaqueImport',
    ])
  })

  test('a dynamic import is flagged', () => {
    expect(
      idsOf(`const m = () => import('@/application/use-cases/tables/batch-operations')`)
    ).toEqual(['opaqueImport'])
  })

  test('the message names the intent in plain words', () => {
    const [message] = lint(
      `import { upsertProgram } from '@/application/use-cases/tables/batch-operations'`,
      OUTSIDER
    )
    expect(message?.message).toContain('Write through the record orchestrations')
    expect(message?.message).toContain('so webhooks and record automations fire')
    expect(message?.message).toContain('upsertProgram')
  })
})

describe('an allowlisted importer passes', () => {
  test.each(Object.entries(ALLOWLIST))('%s may import its own programs', (file, names) => {
    const source = `import { ${names.join(', ')} } from '@/application/use-cases/tables/write-record-programs'`
    // The specifier is irrelevant to the allowlist (it is per NAME), so one
    // defining module stands for all three.
    expect(idsOf(source, file)).toEqual([])
  })

  test('the create orchestration with its real relative specifier', () => {
    expect(
      idsOf(
        `import { createRecordProgram } from './write-record-programs'`,
        `${TABLES}/record-create-orchestration.ts`
      )
    ).toEqual([])
  })

  test('the seed writer — the named silent exception', () => {
    expect(
      idsOf(
        `import { upsertProgram } from '@/application/use-cases/tables/batch-operations'\nimport { createRecordProgram, updateRecordProgram } from '@/application/use-cases/tables/write-record-programs'`,
        'src/cli/commands/seed/write.ts'
      )
    ).toEqual([])
  })

  test('the allowlist is per NAME: an orchestration taking a program it does not wrap is flagged', () => {
    expect(
      idsOf(
        `import { deleteRecordProgram } from './record-lifecycle-programs'`,
        `${TABLES}/record-create-orchestration.ts`
      )
    ).toEqual(['rawImport'])
  })

  test('the defining modules are exempt', () => {
    expect(
      idsOf(`export * from './write-record-programs'`, `${TABLES}/batch-operations.ts`)
    ).toEqual([])
  })
})

describe('re-export laundering is caught', () => {
  test('a barrel re-exporting a raw program by name', () => {
    expect(
      idsOf(
        `export { createRecordProgram } from './tables/write-record-programs'`,
        'src/application/use-cases/index.ts'
      )
    ).toEqual(['reExport'])
  })

  test('a barrel re-exporting a defining module wholesale', () => {
    expect(
      idsOf(`export * from './tables/batch-operations'`, 'src/application/use-cases/index.ts')
    ).toEqual(['opaqueImport'])
  })

  test('an allowlisted orchestration re-exporting from the defining module', () => {
    expect(
      idsOf(
        `export { createRecordProgram as create } from './write-record-programs'`,
        `${TABLES}/record-create-orchestration.ts`
      )
    ).toEqual(['reExport'])
  })

  test('an allowlisted orchestration re-exporting its imported binding', () => {
    expect(
      idsOf(
        `import { createRecordProgram } from './write-record-programs'\nexport { createRecordProgram }`,
        `${TABLES}/record-create-orchestration.ts`
      )
    ).toEqual(['reExport'])
  })

  test('an allowlisted orchestration aliasing it into an export', () => {
    expect(
      idsOf(
        `import { createRecordProgram } from './write-record-programs'\nexport const create = createRecordProgram`,
        `${TABLES}/record-create-orchestration.ts`
      )
    ).toEqual(['reExport'])
  })
})

describe('negative controls', () => {
  test('a type-only import writes nothing', () => {
    expect(
      idsOf(
        `import type { createRecordProgram } from '@/application/use-cases/tables/write-record-programs'`
      )
    ).toEqual([])
  })

  test('an inline type specifier writes nothing', () => {
    expect(
      idsOf(`import { type upsertProgram } from '@/application/use-cases/tables/batch-operations'`)
    ).toEqual([])
  })

  test('the orchestrations themselves are the supported road', () => {
    expect(
      idsOf(
        `import { createRecordVia } from '@/application/use-cases/tables/record-create-orchestration'`
      )
    ).toEqual([])
  })

  test('a same-named module elsewhere is a different module', () => {
    expect(
      idsOf(`import { x } from './batch-operations'`, 'src/presentation/api/tables/records.ts')
    ).toEqual([])
  })

  test('a bare package specifier is never resolved', () => {
    expect(idsOf(`import x from 'batch-operations'`)).toEqual([])
  })
})

describe('resolveSpecifier', () => {
  test.each([
    ['./write-record-programs', `${TABLES}/x.ts`, `${TABLES}/write-record-programs`],
    [
      '../tables/batch-operations.ts',
      'src/application/use-cases/seed/x.ts',
      `${TABLES}/batch-operations`,
    ],
    ['@/application/use-cases/tables/index', 'src/cli/x.ts', `${TABLES}`],
  ])('%s from %s → %s', (specifier, from, expected) => {
    expect(resolveSpecifier(specifier, from)).toBe(expected)
  })

  test('a bare specifier does not resolve', () => {
    expect(resolveSpecifier('effect', 'src/x.ts')).toBeUndefined()
  })
})
