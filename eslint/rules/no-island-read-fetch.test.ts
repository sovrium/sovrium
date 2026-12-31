/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Linter } from 'eslint'
import { parser } from 'typescript-eslint'
import rule from './no-island-read-fetch'

/**
 * Behavioural contract for `sovrium/no-island-read-fetch`. The config carries
 * an explicit `files` glob and the TypeScript parser: a `.tsx` filename with
 * neither lints NOTHING, and every silence below would pass vacuously.
 */
const linter = new Linter({ configType: 'flat' })
const config = [
  {
    files: ['**/*.{ts,tsx}'],
    plugins: { sovrium: { rules: { 'no-island-read-fetch': rule } } },
    rules: { 'sovrium/no-island-read-fetch': 'error' },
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

describe('a read fetch is reported, one report per call', () => {
  test('no init, an init without a method, a GET and a HEAD', () => {
    expect(
      ids(
        "await fetch('/api/a')\nawait fetch(url, { credentials: 'same-origin' })\n" +
          "await fetch(url, { method: 'GET' })\nawait fetch(url, { method: 'head', signal })"
      )
    ).toEqual(['readFetch', 'readFetch', 'readFetch', 'readFetch'])
  })

  test('through window, globalThis and self', () => {
    expect(
      ids("window.fetch('/a'); globalThis.fetch('/b'); self.fetch('/c', { cache: 'no-store' })")
    ).toEqual(['readFetch', 'readFetch', 'readFetch'])
  })

  test('the message names usePlannedQuery and the pattern doc', () => {
    const [message] = linter.verify("fetch('/a')", config, 'src/presentation/islands/x/y.ts')
    expect(message?.message).toContain('usePlannedQuery')
    expect(message?.message).toContain('docs/architecture/patterns/islands-data-fetching.md')
  })
})

describe('silent', () => {
  test('a write, which no-hand-cache-write and the write primitive own', () => {
    expect(
      ids(
        "await fetch(url, { method: 'POST', body })\nawait fetch(url, { method: 'DELETE' })\n" +
          "await fetch(url, { 'method': 'PATCH' })"
      )
    ).toEqual([])
  })

  test('an init it cannot read, and a fetch that is not the global one', () => {
    expect(
      ids(
        'await fetch(url, init)\nawait fetch(url, { ...JSON_POST, body })\nawait fetch(url, { method })\n' +
          "authClient.$fetch('/x')\nclient.fetch('/y')"
      )
    ).toEqual([])
  })
})
