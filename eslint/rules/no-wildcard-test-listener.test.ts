/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Linter } from 'eslint'
import rule from './no-wildcard-test-listener'

/**
 * Behavioural contract for `sovrium/no-wildcard-test-listener`. Fixtures are
 * linted as `.ts` under an explicit `files` glob: without one a `.ts` filename
 * lints nothing, and every "no report" case would pass vacuously (the first
 * test proves the rule reports at all).
 */
const linter = new Linter({ configType: 'flat' })

const config = [
  {
    files: ['**/*.ts'],
    plugins: { sovrium: { rules: { 'no-wildcard-test-listener': rule } } },
    rules: { 'sovrium/no-wildcard-test-listener': 'error' },
  },
] as unknown as Linter.Config[]

const idsOf = (body: string): readonly string[] => {
  const messages = linter.verify(body, config, 'src/x/server.test.ts')
  const fatal = messages.filter((m) => m.fatal)
  if (fatal.length > 0) throw new Error(`Fixture failed to parse: ${fatal[0]?.message}`)
  return messages.map((m) => m.messageId ?? '?')
}

describe('no-wildcard-test-listener', () => {
  test('flags Bun.serve and Bun.listen with no hostname', () => {
    expect(idsOf(`Bun.serve({ port: 0, fetch: () => new Response('') })`)).toEqual([
      'wildcardServe',
    ])
    expect(idsOf(`Bun.serve({ fetch: () => new Response('') })`)).toEqual(['wildcardServe'])
    expect(idsOf(`Bun.listen({ port: 0, socket: {} })`)).toEqual(['wildcardServe'])
  })

  test('allows Bun.serve naming an address, a unix socket, or built elsewhere', () => {
    expect(idsOf(`Bun.serve({ hostname: '127.0.0.1', port: 0, fetch })`)).toEqual([])
    expect(idsOf(`Bun.serve({ 'hostname': '::', port: 0, fetch })`)).toEqual([])
    expect(idsOf(`Bun.serve({ unix: '/tmp/s.sock', fetch })`)).toEqual([])
    expect(idsOf(`Bun.serve({ ...options, port: 0 })`)).toEqual([])
    expect(idsOf(`Bun.serve(options)`)).toEqual([])
  })

  test('a hostname nested in the fetch handler does not count as naming one', () => {
    expect(idsOf(`Bun.serve({ port: 0, fetch: (r) => Response.json({ hostname: 'x' }) })`)).toEqual(
      ['wildcardServe']
    )
  })

  test("flags Node's listen(0) and listen(0, callback) with no host", () => {
    expect(idsOf(`server.listen(0)`)).toEqual(['wildcardListen'])
    expect(idsOf(`server.listen(0, () => resolve())`)).toEqual(['wildcardListen'])
    expect(idsOf(`server.listen({ port: 0 })`)).toEqual(['wildcardListen'])
  })

  test("allows Node's listen with a host, a named port, or a path", () => {
    expect(idsOf(`server.listen(0, '127.0.0.1', resolve)`)).toEqual([])
    expect(idsOf(`server.listen(0, host, resolve)`)).toEqual([])
    expect(idsOf(`server.listen({ port: 0, host: '127.0.0.1' })`)).toEqual([])
    expect(idsOf(`server.listen(port)`)).toEqual([])
    expect(idsOf(`channels.listen({ kind: 'table' }, handler)`)).toEqual([])
  })
})
