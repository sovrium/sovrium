/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Linter } from 'eslint'
import { parser } from 'typescript-eslint'
import rule from './no-domain-clock'

/**
 * Behavioural contract for `sovrium/no-domain-clock`. The config carries an
 * explicit `files` glob and the TypeScript parser: without them nothing is
 * linted and every silence below would pass vacuously.
 */
const linter = new Linter({ configType: 'flat' })
const config = [
  {
    files: ['**/*.ts'],
    plugins: { sovrium: { rules: { 'no-domain-clock': rule } } },
    rules: { 'sovrium/no-domain-clock': 'error' },
    languageOptions: { parser, ecmaVersion: 2022 as const, sourceType: 'module' as const },
  },
] as unknown as Linter.Config[]

const lint = (source: string): readonly Linter.LintMessage[] => {
  const messages = linter.verify(source, config, 'src/domain/models/app/x/y-service.ts')
  const fatal = messages.filter((m) => m.fatal)
  if (fatal.length > 0) throw new Error(fatal.map((m) => m.message).join('; '))
  return messages
}

describe('a clock read is reported', () => {
  test('new Date(), Date() and Date.now(), one report each', () => {
    const messages = lint(
      'const a = new Date().toISOString()\nconst b = Date()\nconst c = Date.now()\n' +
        'const d = (x?: string) => x ?? new Date().toISOString()'
    )
    expect(messages.map((m) => m.messageId)).toEqual([
      'clockRead',
      'clockRead',
      'clockRead',
      'clockRead',
    ])
  })

  test('the message says "now" is a parameter and names the doc', () => {
    const [message] = lint('const a = Date.now()')
    expect(message?.message).toContain('serverNow(env)')
    expect(message?.message).toContain('docs/architecture/patterns/domain-clock.md')
  })
})

describe('silent', () => {
  test('parsing a value, a parameter, and a mention in a generated script', () => {
    expect(
      lint(
        'const a = (iso: string) => new Date(iso)\n' +
          'const b = (now: Date) => now.getTime()\n' +
          "const c = `Date.now()-Date.parse(${x}.at)<864e5`\nconst d = 'new Date()'\n" +
          'const e = Date.parse(x)\nconst f = (D: { now(): number }) => D.now()'
      )
    ).toEqual([])
  })
})
