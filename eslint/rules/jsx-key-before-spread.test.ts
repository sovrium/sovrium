/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Linter } from 'eslint'
import { parser } from 'typescript-eslint'
import rule from './jsx-key-before-spread'

/**
 * Behavioural contract for `sovrium/jsx-key-before-spread`. The config carries
 * an explicit `files` glob and the TypeScript parser with JSX on: without the
 * glob a `.tsx` filename lints nothing, and every silence below would pass
 * vacuously.
 */
const linter = new Linter({ configType: 'flat' })

const config = [
  {
    files: ['**/*.tsx'],
    plugins: { sovrium: { rules: { 'jsx-key-before-spread': rule } } },
    rules: { 'sovrium/jsx-key-before-spread': 'error' },
    languageOptions: {
      parser,
      parserOptions: { ecmaFeatures: { jsx: true } },
      ecmaVersion: 2022 as const,
      sourceType: 'module' as const,
    },
  },
] as unknown as Linter.Config[]

const idsOf = (source: string): readonly string[] => {
  const messages = linter.verify(source, config, 'src/presentation/probe.tsx')
  const fatal = messages.filter((m) => m.fatal)
  if (fatal.length > 0) {
    throw new Error(`Fixture failed to parse: ${fatal.map((m) => m.message).join('; ')}`)
  }
  return messages.map((m) => m.messageId ?? '?')
}

describe('harness', () => {
  test('the fixture path is actually linted', () => {
    expect(idsOf(`const a = <b {...p} key="k" />`)).toEqual(['keyAfterSpread'])
  })
})

describe('key after a spread', () => {
  test('flags the shape the button sweep shipped', () => {
    expect(
      idsOf(
        `const a = items.map((i) => <button {...buttonSlotAttributes()} key={i.id} type="button" />)`
      )
    ).toEqual(['keyAfterSpread'])
  })

  test('flags it outside any list too: the fallback does not depend on an iterator', () => {
    expect(idsOf(`const a = <div className="x" {...rest} key="only" />`)).toEqual([
      'keyAfterSpread',
    ])
  })

  test('flags a key between two spreads', () => {
    expect(idsOf(`const a = <div {...a} key="k" {...b} />`)).toEqual(['keyAfterSpread'])
  })

  test('flags a component element as well as a host element', () => {
    expect(idsOf(`const a = <Row {...props} key={id} />`)).toEqual(['keyAfterSpread'])
  })
})

describe('silent', () => {
  test('on a key before the spread', () => {
    expect(idsOf(`const a = <button key={i.id} {...parts} type="button" />`)).toEqual([])
  })

  test('on a spread with no key', () => {
    expect(idsOf(`const a = <button {...parts} type="button" />`)).toEqual([])
  })

  test('on a key with no spread', () => {
    expect(idsOf(`const a = <li key="k" className="x" />`)).toEqual([])
  })

  test('on an attribute merely NAMED like key', () => {
    expect(idsOf(`const a = <div {...p} data-key="k" keyName="k" />`)).toEqual([])
  })
})
