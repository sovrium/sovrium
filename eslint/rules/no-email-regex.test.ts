/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Linter } from 'eslint'
import { parser } from 'typescript-eslint'
import rule, { isEmailShapedPattern } from './no-email-regex'

/**
 * Behavioural contract for `sovrium/no-email-regex`. The config carries an
 * explicit `files` glob and the TypeScript parser: a `.ts` filename with
 * neither lints NOTHING, and every silence below would pass vacuously.
 */
const linter = new Linter({ configType: 'flat' })
const config = [
  {
    files: ['**/*.{ts,tsx}'],
    plugins: { sovrium: { rules: { 'no-email-regex': rule } } },
    rules: { 'sovrium/no-email-regex': 'error' },
    languageOptions: { parser, ecmaVersion: 2022 as const, sourceType: 'module' as const },
  },
] as unknown as Linter.Config[]

const ids = (source: string): readonly string[] => {
  const messages = linter.verify(source, config, 'src/application/use-cases/x/y.ts')
  const fatal = messages.filter((m) => m.fatal)
  if (fatal.length > 0) throw new Error(fatal.map((m) => m.message).join('; '))
  return messages.map((m) => m.messageId ?? '?')
}

describe('an email-shaped pattern is reported', () => {
  test('the validator copy, a finder, and a RegExp of a static string', () => {
    expect(
      ids(
        'const a = /^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/\n' +
          'const b = /\\S+@\\S+\\.\\S+/g\n' +
          "const c = new RegExp('[a-z]+@[a-z]+[.][a-z]+')\n" +
          "const d = RegExp('^\\\\w+@\\\\w+$')"
      )
    ).toEqual(['emailRegex', 'emailRegex', 'emailRegex', 'emailRegex'])
  })

  test('the message names the kernel functions and the pattern doc', () => {
    const [message] = linter.verify('const a = /^\\w+@\\w+\\.\\w+$/', config, 'src/x.ts')
    expect(message?.message).toContain('isValidEmail')
    expect(message?.message).toContain('findEmailAddresses')
    expect(message?.message).toContain('docs/architecture/patterns/kernel-parsers.md')
  })
})

describe('silent', () => {
  test('patterns that hold an @ without reading an address', () => {
    expect(
      ids(
        // an autolink detector: no anchor, no domain dot
        'const a = /\\]\\(|<[a-z][a-z\\d+.-]*:|<[^\\s<>@]+@[^\\s<>@]+>/i\n' +
          // an address SUFFIX test: nothing repeated before the @
          'const b = /@[^@]*\\.invalid$/\n' +
          // a character class holding @
          'const c = /email\\s+([\\w.+@-]+)/i\n' +
          // a URL's credentials
          'const d = /^([a-z][a-z0-9+.-]*:\\/\\/[^:/@\\s]*:)[^@/\\s]*@/i\n' +
          // a scoped package, a fixed prefix, a CSS at-rule
          'const e = /^@[^/]+\\//\nconst f = /^sovrium@/\nconst g = /@font-face\\s*\\{[^}]*\\}/g'
      )
    ).toEqual([])
  })

  test('a pattern in a template string or passed by name', () => {
    expect(
      ids(
        'const src = `^[^\\\\s@]+@[^\\\\s@]+\\\\.[^\\\\s@]+$`\n' +
          'const a = new RegExp(EMAIL_PATTERN_SOURCE)\nconst b = new RegExp(`${x}@${y}`)'
      )
    ).toEqual([])
  })
})

describe('isEmailShapedPattern', () => {
  test('an anchored mailbox@domain is a validator even without a dot', () => {
    expect(isEmailShapedPattern('^@user:([^\\s@]+@[^\\s@]+)$')).toBe(true)
  })

  test('an escaped @ is a literal, not an address separator', () => {
    expect(isEmailShapedPattern('\\w+\\@\\w+\\.com')).toBe(false)
  })
})
