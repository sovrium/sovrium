/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Linter } from 'eslint'
import { parser } from 'typescript-eslint'
import rule from './no-island-named-global-read'

const linter = new Linter({ configType: 'flat' })

const config = [
  {
    files: ['**/*.ts', '**/*.tsx'],
    plugins: { sovrium: { rules: { 'no-island-named-global-read': rule } } },
    rules: { 'sovrium/no-island-named-global-read': 'error' },
    languageOptions: { parser, ecmaVersion: 2022 as const, sourceType: 'module' as const },
  },
] as unknown as Linter.Config[]

const count = (source: string): number => {
  const messages = linter.verify(source, config, 'src/presentation/islands/probe.ts')
  const fatal = messages.filter((m) => m.fatal)
  if (fatal.length > 0) throw new Error(fatal.map((m) => m.message).join('; '))
  return messages.length
}

describe('reports a named global read through an assertion', () => {
  test.each([
    ['the typing ledger shape', 'const t = (window as TypingLedger).sovriumTyping ?? {}'],
    [
      'an inline type literal',
      'const p = (window as { __sovriumOpenModals?: Record<string, boolean> }).__sovriumOpenModals',
    ],
    ['globalThis', 'const v = (globalThis as Holder).sovriumThing'],
    ['self', 'const v = (self as Holder).thing'],
    ['a string-literal key', "const v = (window as Holder)['sovriumTyping']"],
    ['an angle-bracket assertion', 'const v = (<Holder>window).thing'],
    [
      'a hand-typed binding of the global',
      'const flag = window as { __sovriumOpenCommandPalette?: boolean }',
    ],
  ])('%s', (_label, source) => {
    expect(count(source)).toBeGreaterThanOrEqual(1)
  })
})

describe('SILENT', () => {
  test.each([
    ['a symbol-keyed holder', "const v = (globalThis as Holder)[Symbol.for('sovrium-join')]"],
    ['a key held in a constant', 'const v = (globalThis as Holder)[LATEST_SESSION_READ]'],
    ['a platform member', 'const href = window.location.href'],
    ['a publish under a name', ';(window as { SovriumSearch?: unknown }).SovriumSearch = api'],
    ['a local named window', 'const start = window.start'],
    [
      'an assertion to an intersection, read by symbol',
      'const s = globalThis as typeof globalThis & Record<symbol, string | undefined>',
    ],
  ])('%s', (_label, source) => {
    expect(count(source)).toBe(0)
  })
})
