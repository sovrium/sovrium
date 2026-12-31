/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Linter } from 'eslint'
import { parser } from 'typescript-eslint'
import noAuthorisedQueryAssertion from './no-authorised-query-assertion'
import noBareUriDecode from './no-bare-uri-decode'
import noUnsanctionedSocketClient from './no-unsanctioned-socket-client'

/**
 * Behavioural contract for the three rules on outside tables.
 *
 * The config carries a `files` glob and the TypeScript parser: without the
 * glob a `.ts` name lints nothing and every silence below would pass
 * vacuously; without the parser an `as` expression is a parse error.
 */
const linter = new Linter({ configType: 'flat' })

const configFor = (name: string, rule: unknown) =>
  [
    {
      files: ['**/*.{ts,tsx}'],
      plugins: { sovrium: { rules: { [name]: rule } } },
      rules: { [`sovrium/${name}`]: 'error' },
      languageOptions: { parser, ecmaVersion: 2022 as const, sourceType: 'module' as const },
    },
  ] as unknown as Linter.Config[]

const idsOf = (name: string, rule: unknown, source: string): readonly string[] => {
  const messages = linter.verify(source, configFor(name, rule), 'src/presentation/api/probe.ts')
  const fatal = messages.filter((m) => m.fatal)
  if (fatal.length > 0) throw new Error(`Fixture failed to parse: ${fatal[0]?.message}`)
  return messages.map((m) => m.messageId ?? '?')
}

describe('sovrium/no-authorised-query-assertion', () => {
  const ids = (source: string) =>
    idsOf('no-authorised-query-assertion', noAuthorisedQueryAssertion, source)

  test('an as-assertion to the brand is reported, with or without arguments', () => {
    expect(ids(`const q = raw as AuthorisedQuery<'list'>`)).toEqual(['brandAssertion'])
    expect(ids(`const q = raw as AuthorisedQuery`)).toEqual(['brandAssertion'])
  })

  test('a double assertion through unknown is reported once, on the brand', () => {
    expect(ids(`const q = raw as unknown as AuthorisedQuery<'get'>`)).toEqual(['brandAssertion'])
  })

  test('an angle-bracket assertion and a qualified name are reported', () => {
    expect(ids(`const q = <AuthorisedQuery<'list'>>raw`)).toEqual(['brandAssertion'])
    expect(ids(`const q = raw as ports.AuthorisedQuery<'list'>`)).toEqual(['brandAssertion'])
  })

  test('satisfies, another type and a typed parameter are silent', () => {
    expect(ids(`const q = raw satisfies AuthorisedOperation`)).toEqual([])
    expect(ids(`const q = raw as AuthorisedOperation`)).toEqual([])
    expect(ids(`const f = (q: AuthorisedQuery<'list'>) => q`)).toEqual([])
  })
})

describe('sovrium/no-unsanctioned-socket-client', () => {
  const ids = (source: string) =>
    idsOf('no-unsanctioned-socket-client', noUnsanctionedSocketClient, source)

  test('new SQL from bun is reported, under its own name or a renamed import', () => {
    expect(ids(`import { SQL } from 'bun'\nconst c = new SQL({ url })`)).toEqual([
      'unsanctionedClient',
    ])
    expect(ids(`import { SQL as Db } from 'bun'\nconst c = new Db({ url })`)).toEqual([
      'unsanctionedClient',
    ])
  })

  test('an ssh2, basic-ftp or pg client is reported', () => {
    expect(ids(`import { Client } from 'ssh2'\nconst c = new Client()`)).toEqual([
      'unsanctionedClient',
    ])
    expect(ids(`import { Client } from 'basic-ftp'\nconst c = new Client(1)`)).toEqual([
      'unsanctionedClient',
    ])
    expect(ids(`import { Pool } from 'pg'\nconst c = new Pool({})`)).toEqual(['unsanctionedClient'])
  })

  test('a type-only import, another Client and another bun export are silent', () => {
    expect(ids(`import type { SQL } from 'bun'\nlet c: SQL`)).toEqual([])
    expect(ids(`import { type SQL } from 'bun'\nlet c: SQL`)).toEqual([])
    expect(ids(`import { Client } from './client'\nconst c = new Client()`)).toEqual([])
    expect(ids(`import { Glob } from 'bun'\nconst g = new Glob('*')`)).toEqual([])
  })
})

describe('sovrium/no-bare-uri-decode', () => {
  const ids = (source: string) => idsOf('no-bare-uri-decode', noBareUriDecode, source)

  test('a bare or global decode is reported, even inside a try', () => {
    expect(ids(`const s = decodeURIComponent(raw)`)).toEqual(['bareDecode'])
    expect(ids(`const s = decodeURI(raw)`)).toEqual(['bareDecode'])
    expect(ids(`const s = globalThis.decodeURIComponent(raw)`)).toEqual(['bareDecode'])
    expect(ids(`try { decodeURIComponent(raw) } catch { /* a 500 avoided by hand */ }`)).toEqual([
      'bareDecode',
    ])
  })

  test('the shared decoder and an encoder are silent', () => {
    expect(ids(`const s = decodeRecordId(raw) ?? raw`)).toEqual([])
    expect(ids(`const s = encodeURIComponent(raw)`)).toEqual([])
    expect(ids(`const s = codec.decodeURIComponent(raw)`)).toEqual([])
  })
})
