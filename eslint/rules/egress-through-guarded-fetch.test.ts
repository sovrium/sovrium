/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Linter } from 'eslint'
import { parser } from 'typescript-eslint'
import rule, {
  egressCalleeName,
  isLiteralDestination,
  isResolveHostOptOut,
} from './egress-through-guarded-fetch'

/**
 * Behavioural contract for `sovrium/egress-through-guarded-fetch`.
 *
 * The harness carries an explicit `files` glob: flat config matches only
 * JavaScript extensions by default, so a `.ts` filename would otherwise lint
 * nothing and every "SILENT" assertion below would pass vacuously. The first
 * test proves the fixture path is linted at all.
 */
const linter = new Linter({ configType: 'flat' })

const config = [
  {
    files: ['**/*.{js,ts,tsx}'],
    plugins: { sovrium: { rules: { 'egress-through-guarded-fetch': rule } } },
    rules: { 'sovrium/egress-through-guarded-fetch': 'error' },
    languageOptions: { parser, ecmaVersion: 2022 as const, sourceType: 'module' as const },
  },
] as unknown as Linter.Config[]

const idsOf = (source: string): readonly string[] => {
  const messages = linter.verify(source, config, 'src/infrastructure/webhooks/probe.ts')
  const fatal = messages.filter((m) => m.fatal)
  if (fatal.length > 0) throw new Error(fatal.map((m) => m.message).join('; '))
  return messages.map((m) => m.messageId ?? '?')
}

describe('harness', () => {
  test('the fixture path is actually linted', () => {
    expect(idsOf(`await fetch(url)`)).toEqual(['bareEgress'])
  })
})

describe('reports a request to a chosen address', () => {
  test.each([
    ['bare fetch', `await fetch(url)`],
    ['fetch with init', `await fetch(target.href, { method: 'POST' })`],
    ['globalThis.fetch', `await globalThis.fetch(url)`],
    ['Bun.fetch', `await Bun.fetch(url)`],
    ['withFetchTimeout', `await withFetchTimeout(url, {}, 5000)`],
    ['withFetchStallTimeout', `await withFetchStallTimeout(url, {}, 5000, read)`],
    ['fetchFollowingRedirects', `await fetchFollowingRedirects(url, 5000)`],
    ['interpolated template', 'await fetch(`${base}/hooks`)'],
    ['concatenation', `await fetch(base + '/hooks')`],
    ['a URL object', `await fetch(new URL(path, base))`],
    ['no argument at all', `await fetch()`],
  ])('%s', (_label, source) => {
    expect(idsOf(source)).toEqual(['bareEgress'])
  })
})

describe('SILENT', () => {
  test.each([
    ['guardedFetch', `await guardedFetch(url, { method: 'POST' })`],
    ['a literal destination', `await fetch('https://api.example.com/v1')`],
    ['an interpolation-free template', 'await fetch(`https://api.example.com/v1`)'],
    ['a method named fetch on another object', `await client.fetch(url)`],
    ['a computed fetch member', `await obj['fetch'](url)`],
  ])('%s', (_label, source) => {
    expect(idsOf(source)).toEqual([])
  })
})

const optOutOnly = [
  {
    files: ['**/*.{js,ts,tsx}'],
    plugins: { sovrium: { rules: { 'egress-through-guarded-fetch': rule } } },
    rules: { 'sovrium/egress-through-guarded-fetch': ['error', { bareEgress: false }] },
    languageOptions: { parser, ecmaVersion: 2022 as const, sourceType: 'module' as const },
  },
] as unknown as Linter.Config[]

const optOutIdsOf = (source: string): readonly string[] => {
  const messages = linter.verify(source, optOutOnly, 'src/infrastructure/egress/probe.test.ts')
  const fatal = messages.filter((m) => m.fatal)
  if (fatal.length > 0) throw new Error(fatal.map((m) => m.message).join('; '))
  return messages.map((m) => m.messageId ?? '?')
}

describe('resolveHost: null needs its reason line', () => {
  test.each([
    ['no comment at all', `await guardedFetch(url, { resolveHost: null })`],
    ['a string key', `const o = { 'resolveHost': null }`],
    ['a comment without a reason', `const o = {\n  resolveHost: null, // resolve-host: off\n}`],
    ['a reason two lines above', `// resolve-host: off -- stub\n\nconst o = { resolveHost: null }`],
    ['an unrelated comment', `const o = { resolveHost: null } // fetch is stubbed`],
  ])('%s', (_label, source) => {
    expect(idsOf(source)).toEqual(['missingResolveHostReason'])
  })

  test.each([
    [
      'reason on the same line',
      `const o = { resolveHost: null } // resolve-host: off -- stubbed fetch`,
    ],
    [
      'reason on the line above',
      `const o = {\n  // resolve-host: off -- the test checks the opt-out\n  resolveHost: null,\n}`,
    ],
    ['a block comment reason', `const o = { resolveHost: null /* resolve-host: off -- stub */ }`],
    ['a resolver passed', `const o = { resolveHost: systemResolveHost }`],
    ['resolveHost undefined', `const o = { resolveHost: undefined }`],
    ['another key set to null', `const o = { timeoutMs: null }`],
  ])('SILENT: %s', (_label, source) => {
    expect(idsOf(source)).toEqual([])
  })

  test('the opt-out half runs alone with { bareEgress: false }', () => {
    expect(optOutIdsOf(`await fetch(url, { resolveHost: null })`)).toEqual([
      'missingResolveHostReason',
    ])
    expect(optOutIdsOf(`await fetch(url)`)).toEqual([])
  })
})

describe('helpers', () => {
  test('isResolveHostOptOut reads only the null literal', () => {
    expect(
      isResolveHostOptOut({
        type: 'Property',
        key: { type: 'Identifier', name: 'resolveHost' },
        value: { type: 'Identifier', name: 'resolver' },
      })
    ).toBe(false)
  })

  test('egressCalleeName ignores unrelated identifiers', () => {
    expect(egressCalleeName({ type: 'Identifier', name: 'guardedFetch' })).toBeUndefined()
  })

  test('isLiteralDestination refuses a non-string literal', () => {
    expect(isLiteralDestination({ type: 'Literal', value: 42 })).toBe(false)
  })
})
