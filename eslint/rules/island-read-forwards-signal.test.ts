/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Linter } from 'eslint'
import { parser } from 'typescript-eslint'
import rule from './island-read-forwards-signal'

/**
 * Behavioural contract for `sovrium/island-read-forwards-signal`. The config
 * carries an explicit `files` glob and the TypeScript parser: a `.tsx` filename
 * with neither lints NOTHING, and every silence below would pass vacuously.
 */
const linter = new Linter({ configType: 'flat' })
const config = [
  {
    files: ['**/*.{ts,tsx}'],
    plugins: { sovrium: { rules: { 'island-read-forwards-signal': rule } } },
    rules: { 'sovrium/island-read-forwards-signal': 'error' },
    languageOptions: {
      parser,
      ecmaVersion: 2022 as const,
      sourceType: 'module' as const,
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
  },
] as unknown as Linter.Config[]

const count = (source: string): number => {
  const messages = linter.verify(source, config, 'src/presentation/islands/x/use-x.tsx')
  const fatal = messages.filter((m) => m.fatal)
  if (fatal.length > 0) throw new Error(fatal.map((m) => m.message).join('; '))
  return messages.filter((m) => m.messageId === 'noSignal').length
}

describe('a queryFn that never takes the signal is reported', () => {
  test('no parameter, a parameter without signal, an unused signal', () => {
    expect(
      count(
        [
          'useQuery({ queryKey: k, queryFn: () => readIsland(url) })',
          'useQuery({ queryKey: k, queryFn: ({ pageParam }) => page(pageParam) })',
          'useQuery({ queryKey: k, queryFn: ({ signal }) => readIsland(url) })',
          'useQuery({ queryKey: k, queryFn: (context) => readIsland(url, context.meta) })',
        ].join('\n')
      )
    ).toBe(4)
  })

  test('an imported function and a call of an imported wrapper', () => {
    expect(
      count(
        "import { loadHistory, nullable } from './a'\n" +
          'useQuery({ queryFn: loadHistory })\nuseQuery({ queryFn: nullable(() => read()) })'
      )
    ).toBe(2)
  })

  test('a same-module function or factory that drops it', () => {
    expect(
      count(
        'const load = async () => fetch(url)\n' +
          'const make = (url) => () => fetch(url)\n' +
          'useQuery({ queryFn: load })\nuseQuery({ queryFn: make(u) })'
      )
    ).toBe(2)
  })
})

describe('a queryFn that takes and uses the signal is silent', () => {
  test('destructured, renamed, defaulted, and read off the context', () => {
    expect(
      count(
        [
          'useQuery({ queryFn: ({ signal }) => readIsland(url, { signal }) })',
          'useQuery({ queryFn: async ({ pageParam, signal: abort }) => page(pageParam, abort) })',
          'useQuery({ queryFn: ({ signal } = {}) => fetch(url, { signal }) })',
          'useQuery({ queryFn: (context) => fetch(url, { signal: context.signal }) })',
          'useQuery({ queryFn: function ({ signal }) { return fetch(url, { signal }) } })',
        ].join('\n')
      )
    ).toBe(0)
  })

  test('a same-module function, and a factory returning one, that forward it', () => {
    expect(
      count(
        'function load({ signal }) { return fetch(url, { signal }) }\n' +
          'const recordsQueryFn = (request) => ({ signal }) => read({ ...request, signal })\n' +
          'const block = (u) => { return ({ signal }) => fetch(u, { signal }) }\n' +
          'useQuery({ queryFn: load })\nuseQuery({ queryFn: recordsQueryFn(r) })\n' +
          'useQuery({ queryFn: block(u) })'
      )
    ).toBe(0)
  })

  test('a typed parameter is read like an untyped one', () => {
    expect(
      count(
        'useQuery({ queryFn: ({ signal }: { readonly signal?: AbortSignal }): Promise<R> => ' +
          'read(url, signal) })'
      )
    ).toBe(0)
  })

  test('a queryFn key outside an object literal is not a read', () => {
    expect(count('type O = { queryFn: () => void }\nconst queryFn = () => 1')).toBe(0)
  })
})

describe('the message', () => {
  test('names the rule id and the fix', () => {
    const [message] = linter.verify(
      'useQuery({ queryFn: () => read() })',
      config,
      'src/presentation/islands/x/y.ts'
    )
    expect(message?.message).toContain('DL4.3')
    expect(message?.message).toContain('({ signal })')
  })
})
