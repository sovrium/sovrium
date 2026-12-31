/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Linter } from 'eslint'
import { parser } from 'typescript-eslint'
import rule from './no-unbounded-http-client'

/**
 * The filename carries an explicit `files` glob that matches it: a `.ts`
 * filename with no matching glob lints ZERO files, and every "silent" case
 * below would then pass vacuously. The canary at the bottom guards that.
 */
const linter = new Linter({ configType: 'flat' })

const config = [
  {
    files: ['**/*.ts'],
    plugins: { sovrium: { rules: { 'no-unbounded-http-client': rule } } },
    rules: { 'sovrium/no-unbounded-http-client': 'error' },
    languageOptions: { parser, ecmaVersion: 2022 as const, sourceType: 'module' as const },
  },
] as unknown as Linter.Config[]

const idsOf = (source: string): readonly string[] => {
  const messages = linter.verify(source, config, 'src/infrastructure/ai/probe.ts')
  const fatal = messages.filter((m) => m.fatal)
  if (fatal.length > 0) {
    throw new Error(`Fixture failed to parse: ${fatal.map((m) => m.message).join('; ')}`)
  }
  return messages.map((m) => m.messageId ?? '?')
}

const HIT = ['unboundedHttpClient']

describe('constructing a fetch-backed HttpClient', () => {
  test('flags a namespace import of the FetchHttpClient module', () => {
    expect(idsOf(`import * as FetchHttpClient from 'effect/http/FetchHttpClient'`)).toEqual(HIT)
  })

  test('flags a named import from the FetchHttpClient module', () => {
    expect(idsOf(`import { layer } from 'effect/http/FetchHttpClient'`)).toEqual(HIT)
  })

  test('flags a named import of FetchHttpClient from the http barrel', () => {
    expect(idsOf(`import { FetchHttpClient, HttpClient } from 'effect/http'`)).toEqual(HIT)
  })

  test('flags a renamed import of FetchHttpClient from the http barrel', () => {
    expect(idsOf(`import { FetchHttpClient as F } from 'effect/http'`)).toEqual(HIT)
  })

  test('flags member access through a namespace import of the http barrel', () => {
    expect(
      idsOf(`import * as Http from 'effect/http'\nexport const l = Http.FetchHttpClient.layer`)
    ).toEqual(HIT)
  })

  test('flags a dynamic import of the FetchHttpClient module', () => {
    expect(idsOf(`export const m = () => import('effect/http/FetchHttpClient')`)).toEqual(HIT)
  })

  test('flags re-exports', () => {
    expect(idsOf(`export * from 'effect/http/FetchHttpClient'`)).toEqual(HIT)
    expect(idsOf(`export { FetchHttpClient } from 'effect/http'`)).toEqual(HIT)
  })
})

describe('what stays silent', () => {
  test('the HttpClient service itself is the consumer side, not a construction', () => {
    expect(idsOf(`import * as HttpClient from 'effect/http/HttpClient'`)).toEqual([])
    expect(idsOf(`import { HttpClient, HttpClientRequest } from 'effect/http'`)).toEqual([])
  })

  test('a namespace import of the barrel that never touches FetchHttpClient', () => {
    expect(
      idsOf(
        `import * as Http from 'effect/http'\nexport const r = Http.HttpClientRequest.get('/x')`
      )
    ).toEqual([])
  })

  test('an unrelated object with a FetchHttpClient property', () => {
    expect(idsOf(`declare const o: any\nexport const l = o.FetchHttpClient`)).toEqual([])
  })

  test('canary: the harness lints this filename at all', () => {
    expect(idsOf(`import 'effect/http/FetchHttpClient'`)).toEqual(HIT)
  })
})
