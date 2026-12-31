/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Linter } from 'eslint'
import { parser } from 'typescript-eslint'
import rule from './planned-query-only'

/**
 * Behavioural contract for `sovrium/planned-query-only`. The config carries an
 * explicit `files` glob and the TypeScript parser: a `.tsx` filename with
 * neither lints NOTHING, and every silence below would pass vacuously.
 */
const linter = new Linter({ configType: 'flat' })
const config = [
  {
    files: ['**/*.{ts,tsx}'],
    plugins: { sovrium: { rules: { 'planned-query-only': rule } } },
    rules: { 'sovrium/planned-query-only': 'error' },
    languageOptions: {
      parser,
      ecmaVersion: 2022 as const,
      sourceType: 'module' as const,
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
  },
] as unknown as Linter.Config[]

const ids = (source: string): readonly string[] => {
  const messages = linter.verify(source, config, 'src/presentation/islands/x/use-x.tsx')
  const fatal = messages.filter((m) => m.fatal)
  if (fatal.length > 0) throw new Error(fatal.map((m) => m.message).join('; '))
  return messages.map((m) => m.messageId ?? '?')
}

describe('a raw TanStack read is reported, one report per call', () => {
  test('useQuery, with and without a type argument', () => {
    expect(
      ids(
        `import { useQuery } from '@tanstack/react-query'\n` +
          `const a = useQuery({ queryKey: ['a'] })\n` +
          `const b = useQuery<number>({ queryKey: ['b'] })`
      )
    ).toEqual(['rawRead', 'rawRead'])
  })

  test('every read hook, renamed or through a namespace', () => {
    expect(
      ids(
        `import { useInfiniteQuery as pages, useQueries, useSuspenseQuery } from '@tanstack/react-query'\n` +
          `import * as RQ from '@tanstack/react-query'\n` +
          `pages({}); useQueries({}); useSuspenseQuery({}); RQ.useSuspenseInfiniteQuery({})`
      )
    ).toEqual(['rawRead', 'rawRead', 'rawRead', 'rawRead'])
  })
})

describe('silent', () => {
  test('the planned wrapper, a mutation, and a same-named local hook', () => {
    expect(
      ids(
        `import { useMutation, useQueryClient } from '@tanstack/react-query'\n` +
          `import { usePlannedQuery } from '../runtime/planned-query'\n` +
          `const useQuery = (x: unknown) => x\n` +
          `usePlannedQuery({ meta: { reads: [], class: 'derived' } }); useMutation({}); useQueryClient(); useQuery(1)`
      )
    ).toEqual([])
  })

  test('a type-only import', () => {
    expect(
      ids(`import type { useQuery } from '@tanstack/react-query'\ntype T = typeof useQuery`)
    ).toEqual([])
  })
})
