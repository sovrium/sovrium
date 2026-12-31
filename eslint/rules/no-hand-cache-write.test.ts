/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Linter } from 'eslint'
import { parser } from 'typescript-eslint'
import rule from './no-hand-cache-write'

/**
 * Behavioural contract for `sovrium/no-hand-cache-write`. An explicit `files`
 * glob and the TypeScript parser, so a silence is a real silence.
 */
const linter = new Linter({ configType: 'flat' })
const config = [
  {
    files: ['**/*.ts'],
    plugins: { sovrium: { rules: { 'no-hand-cache-write': rule } } },
    rules: { 'sovrium/no-hand-cache-write': 'error' },
    languageOptions: { parser, ecmaVersion: 2022 as const, sourceType: 'module' as const },
  },
] as unknown as Linter.Config[]

const ids = (source: string): readonly string[] => {
  const messages = linter.verify(source, config, 'src/presentation/islands/x/use-x.ts')
  const fatal = messages.filter((m) => m.fatal)
  if (fatal.length > 0) throw new Error(fatal.map((m) => m.message).join('; '))
  return messages.map((m) => m.messageId ?? '?')
}

describe('a hand cache write is reported', () => {
  test('each of the three methods, on any client name', () => {
    expect(
      ids(
        `queryClient.setQueryData(['a'], 1)\n` +
          `press.queryClient.invalidateQueries({ queryKey: ['a'] })\n` +
          `client.setQueriesData({}, () => 1)`
      )
    ).toEqual(['handWrite', 'handWrite', 'handWrite'])
  })

  test('a string-keyed member', () => {
    expect(ids(`client['invalidateQueries']({})`)).toEqual(['handWrite'])
  })
})

describe('silent', () => {
  test('reads of the cache and a computed key', () => {
    expect(
      ids(
        `client.getQueryData(['a']); client.getQueryCache().findAll(); const k = 'setQueryData'; client[k](1)`
      )
    ).toEqual([])
  })
})
