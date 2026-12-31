/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Linter } from 'eslint'
import { parser } from 'typescript-eslint'
import rule from './no-record-cast-in-render'

/**
 * Behavioural contract for `sovrium/no-record-cast-in-render`. The config
 * carries an explicit `files` glob and the TypeScript parser: without them a
 * type assertion does not even parse, and every silence would pass vacuously.
 */
const linter = new Linter({ configType: 'flat' })
const config = [
  {
    files: ['**/*.{ts,tsx}'],
    plugins: { sovrium: { rules: { 'no-record-cast-in-render': rule } } },
    rules: { 'sovrium/no-record-cast-in-render': 'error' },
    languageOptions: { parser, ecmaVersion: 2022 as const, sourceType: 'module' as const },
  },
] as unknown as Linter.Config[]

const lint = (source: string): readonly Linter.LintMessage[] => {
  const messages = linter.verify(source, config, 'src/presentation/render/elements/x.ts')
  const fatal = messages.filter((m) => m.fatal)
  if (fatal.length > 0) throw new Error(fatal.map((m) => m.message).join('; '))
  return messages
}

describe('a record-bag cast is reported', () => {
  test('as Record, as Readonly<Record> and the angle-bracket form', () => {
    expect(
      lint(
        'const a = props as Record<string, unknown>\n' +
          'const b = (props as Readonly<Record<string, unknown>>).title\n' +
          'const c = <Record<string, unknown>>props'
      ).map((m) => m.messageId)
    ).toEqual(['recordCast', 'recordCast', 'recordCast'])
  })

  test('the message names the decoded type and the doc', () => {
    const [message] = lint('const a = x as Record<string, unknown>')
    expect(message?.message).toContain('Schema.Schema.Type')
    expect(message?.message).toContain('docs/architecture/claude-md/coding-standards.md')
  })
})

describe('silent', () => {
  test('an annotation, another record type, and a decoded type', () => {
    expect(
      lint(
        'const a: Record<string, unknown> = {}\nconst b = x as Record<string, string>\n' +
          'const c = x as ButtonProps\nconst d = x as Record<string, any>'
      )
    ).toEqual([])
  })
})
