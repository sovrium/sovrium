/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Linter } from 'eslint'
import { parser } from 'typescript-eslint'
import rule from './no-double-assertion'

/**
 * Behavioural contract for `sovrium/no-double-assertion`.
 *
 * The config carries an explicit `files` glob and the TypeScript parser: a
 * `.ts` filename with no matching `files` lints NOTHING, and espree cannot
 * parse `as` at all — either way every silence assertion below would pass
 * vacuously. `lint` also throws on a fatal parse message for the same reason.
 */
const linter = new Linter({ configType: 'flat' })

const config = [
  {
    files: ['**/*.{ts,tsx}'],
    plugins: { sovrium: { rules: { 'no-double-assertion': rule } } },
    rules: { 'sovrium/no-double-assertion': 'error' },
    languageOptions: { parser, ecmaVersion: 2022 as const, sourceType: 'module' as const },
  },
] as unknown as Linter.Config[]

const idsOf = (source: string, filename = 'src/domain/probe.ts'): readonly string[] => {
  const messages = linter.verify(source, config, filename)
  const fatal = messages.filter((m) => m.fatal)
  if (fatal.length > 0) {
    throw new Error(`Fixture failed to parse: ${fatal.map((m) => m.message).join('; ')}`)
  }
  return messages.map((m) => m.messageId ?? '?')
}

describe('double assertions through unknown', () => {
  test('flags `x as unknown as T`', () => {
    expect(idsOf(`const y = x as unknown as Session`)).toEqual(['doubleAssertion'])
  })

  test('flags the parenthesised form — parentheses are not ESTree nodes', () => {
    expect(idsOf(`const y = (x as unknown) as Session`)).toEqual(['doubleAssertion'])
  })

  test('flags the angle-bracket twin', () => {
    expect(idsOf(`const y = <Session><unknown>x`)).toEqual(['doubleAssertion'])
  })

  test('flags a mixed pair', () => {
    expect(idsOf(`const y = (<unknown>x) as Session`)).toEqual(['doubleAssertion'])
  })

  test('flags it as a call argument and inside a return', () => {
    expect(idsOf(`function f() { g(x as unknown as A); return y as unknown as B }`)).toEqual([
      'doubleAssertion',
      'doubleAssertion',
    ])
  })

  test('flags it in a .tsx file', () => {
    expect(idsOf(`const y = x as unknown as Props`, 'src/presentation/probe.tsx')).toEqual([
      'doubleAssertion',
    ])
  })
})

describe('casts that stay silent', () => {
  test('a single assertion — TS2352 still checks it', () => {
    expect(idsOf(`const y = x as Session`)).toEqual([])
  })

  test('widening to unknown alone is always sound', () => {
    expect(idsOf(`const y = x as unknown`)).toEqual([])
  })

  test('a chain through a type other than unknown — each step is still checked', () => {
    expect(idsOf(`const y = x as Base as Derived`)).toEqual([])
  })

  test('`as const` and `satisfies`', () => {
    expect(idsOf(`const a = [1, 2] as const; const b = c satisfies Shape`)).toEqual([])
  })

  test('a double assertion through `any` is left to no-explicit-any', () => {
    expect(idsOf(`const y = x as any as Session`)).toEqual([])
  })
})
