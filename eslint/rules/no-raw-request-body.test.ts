/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Linter } from 'eslint'
import { parser } from 'typescript-eslint'
import rule, { BANNED_BODY_READERS } from './no-raw-request-body'

/**
 * Behavioural contract for `sovrium/no-raw-request-body`.
 *
 * The NEGATIVE half carries the allowance: raw byte reads (`text()`,
 * `arrayBuffer()`) are how an inbound webhook verifies its HMAC signature and
 * how a binary upload streams — the rule must stay silent on them, or every
 * signature verifier becomes debt that can never drain.
 */
const linter = new Linter({ configType: 'flat' })

const config = [
  {
    files: ['**/*.{ts,tsx}'],
    plugins: { sovrium: { rules: { 'no-raw-request-body': rule } } },
    rules: { 'sovrium/no-raw-request-body': 'error' },
    languageOptions: { parser, ecmaVersion: 2022 as const, sourceType: 'module' as const },
  },
] as unknown as Linter.Config[]

const lint = (body: string): readonly Linter.LintMessage[] => {
  const source = `async function handler(c, ctx, req) { ${body} }`
  const messages = linter.verify(source, config, 'src/presentation/api/probe/routes.ts')
  const fatal = messages.filter((m) => m.fatal)
  if (fatal.length > 0) {
    throw new Error(`Fixture failed to parse: ${fatal.map((m) => m.message).join('; ')}`)
  }
  return messages
}

const idsOf = (body: string): readonly string[] => lint(body).map((m) => m.messageId ?? '?')

describe('structured body decoders', () => {
  test('flags c.req.json()', () => {
    expect(idsOf(`const body = await c.req.json()`)).toEqual(['rawRequestBody'])
  })

  test('flags c.req.parseBody()', () => {
    expect(idsOf(`const body = await c.req.parseBody()`)).toEqual(['rawRequestBody'])
  })

  test('flags c.req.formData()', () => {
    expect(idsOf(`const body = await c.req.formData()`)).toEqual(['rawRequestBody'])
  })

  test('flags the raw Request route around the wrapper', () => {
    expect(
      idsOf(`const body = await c.req.raw.json(); const f = await c.req.raw.formData()`)
    ).toEqual(['rawRequestBody', 'rawRequestBody'])
  })

  test('does not assume the context is named `c`', () => {
    expect(idsOf(`const body = await ctx.req.json()`)).toEqual(['rawRequestBody'])
  })

  test('flags a typed generic call and a .catch chain', () => {
    expect(idsOf(`const b = await c.req.json<Body>().catch(() => ({}))`)).toEqual([
      'rawRequestBody',
    ])
  })

  test('the message names the method', () => {
    expect(lint(`await c.req.parseBody()`)[0]?.message).toContain('req.parseBody()')
  })

  test('the banned vocabulary is exactly the three decoders', () => {
    expect([...BANNED_BODY_READERS].toSorted()).toEqual(['formData', 'json', 'parseBody'])
  })
})

describe('reads that stay silent', () => {
  test('raw bytes for a signature check', () => {
    expect(idsOf(`const raw = await c.req.text()`)).toEqual([])
  })

  test('raw bytes for a binary upload', () => {
    expect(idsOf(`const bytes = new Uint8Array(await c.req.arrayBuffer())`)).toEqual([])
  })

  test('the validated accessor', () => {
    expect(idsOf(`const body = c.req.valid('json')`)).toEqual([])
  })

  test('a `.json()` on something that is not the request', () => {
    expect(idsOf(`const r = await fetch(u); const j = await r.json(); return c.json(j)`)).toEqual(
      []
    )
  })

  test('a bare `req.json()` — no `.req` member, so not the Hono context', () => {
    expect(idsOf(`const j = await req.json()`)).toEqual([])
  })

  test('query and params accessors', () => {
    expect(idsOf(`c.req.query('q'); c.req.param('id'); c.req.header('x')`)).toEqual([])
  })
})
