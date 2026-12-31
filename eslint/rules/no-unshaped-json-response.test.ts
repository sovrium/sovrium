/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync } from 'node:fs'
import { describe, expect, test } from 'bun:test'
import { Linter } from 'eslint'
import { parser } from 'typescript-eslint'
import { UNSHAPED_JSON_ALLOWANCES } from '../security.config'
import rule from './no-unshaped-json-response'

const linter = new Linter({ configType: 'flat' })

const config = [
  {
    files: ['**/*.ts'],
    plugins: { sovrium: { rules: { 'no-unshaped-json-response': rule } } },
    rules: { 'sovrium/no-unshaped-json-response': 'error' },
    languageOptions: { parser, ecmaVersion: 2022 as const, sourceType: 'module' as const },
  },
] as unknown as Linter.Config[]

const count = (body: string): number => {
  const source = `async function handler(c, ctx) { ${body} }`
  const messages = linter.verify(source, config, 'src/presentation/api/probe/routes.ts')
  const fatal = messages.filter((m) => m.fatal)
  if (fatal.length > 0) throw new Error(fatal.map((m) => m.message).join('; '))
  return messages.length
}

describe('reports an unshaped 2xx', () => {
  test.each([
    ['no status', 'return c.json(team)'],
    ['a literal 200', 'return c.json(rows, 200)'],
    ['a literal 201', 'return c.json({ id }, 201)'],
    ['any receiver name', 'return ctx.json(result)'],
    ['a let bound to a codec is not a proof', 'let v = Schema.encodeSync(S)(x); return c.json(v)'],
  ])('%s', (_label, body) => {
    expect(count(body)).toBe(1)
  })
})

describe('the allow option', () => {
  const FILE = 'src/presentation/api/probe/routes.ts'
  const verify = (body: string, sites: number) =>
    linter
      .verify(
        `async function handler(c) { ${body} }`,
        [
          {
            ...config[0],
            rules: {
              'sovrium/no-unshaped-json-response': [
                'error',
                { allow: [{ file: FILE, sites, reason: 'a probe' }] },
              ],
            },
          },
        ] as unknown as Linter.Config[],
        { filename: `${process.cwd()}/${FILE}` }
      )
      .map((message) => message.messageId)

  test('the exact count is silent', () => {
    expect(verify('c.json(a); c.json(b)', 2)).toEqual([])
  })

  test('one more site reports every site in the file', () => {
    expect(verify('c.json(a); c.json(b)', 1)).toEqual(['unshapedJson', 'unshapedJson'])
  })

  test('a drained site reports the row as stale', () => {
    expect(verify('c.json(a)', 2)).toEqual(['staleAllowance'])
    expect(verify('const x = 1', 1)).toEqual(['staleAllowance'])
  })
})

describe('the enforced allowances (eslint/security.config.ts)', () => {
  test('every row names a file on disk, a positive count and a reason', () => {
    expect(UNSHAPED_JSON_ALLOWANCES.length).toBeGreaterThan(0)
    for (const { file, sites, reason } of UNSHAPED_JSON_ALLOWANCES) {
      expect(existsSync(file)).toBe(true)
      expect(sites).toBeGreaterThan(0)
      expect(reason.length).toBeGreaterThan(10)
    }
  })
})

describe('SILENT', () => {
  test.each([
    ['an error status', "return c.json({ error: 'x' }, 404)"],
    ['a 500', 'return c.json(envelope, 500)'],
    ['a non-literal status', 'return c.json(body, status)'],
    ['an inline codec', 'return c.json(Schema.encodeSync(TeamSchema)(team))'],
    [
      'a const bound to a codec',
      'const body = Schema.encodeUnknownSync(S)(x); return c.json(body)',
    ],
    ['a decodeSafe result .data', 'const v = decodeSafe(S)(x); return c.json(v.data)'],
    ['Response.json', 'return Response.json(x)'],
    ['a no-argument json() read', 'const b = await res.json()'],
  ])('%s', (_label, body) => {
    expect(count(body)).toBe(0)
  })
})
