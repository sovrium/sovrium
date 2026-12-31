/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Linter } from 'eslint'
import { parser } from 'typescript-eslint'
import rule from './no-response-body-in-listener'

/** Behavioural contract for `sovrium/no-response-body-in-listener`. */
const linter = new Linter({ configType: 'flat' })

const config = [
  {
    files: ['**/*.ts'],
    plugins: { sovrium: { rules: { 'no-response-body-in-listener': rule } } },
    rules: { 'sovrium/no-response-body-in-listener': 'error' },
    languageOptions: { parser, ecmaVersion: 2022 as const, sourceType: 'module' as const },
  },
] as unknown as Linter.Config[]

const idsOf = (source: string): readonly string[] => {
  const messages = linter.verify(source, config, 'specs/probe.spec.ts')
  const fatal = messages.filter((m) => m.fatal)
  if (fatal.length > 0) throw new Error(fatal.map((m) => m.message).join('; '))
  return messages.map((m) => m.messageId ?? '?')
}

describe('reports a body read inside a response listener', () => {
  test.each([
    [
      'await json() in an async on listener',
      `page.on('response', async (r) => { seen.push(await r.json()) })`,
    ],
    [
      'text() in a once listener',
      `page.once('response', async (r) => { const t = await r.text() })`,
    ],
    ['body() in a context listener', `context.on('response', async (res) => { await res.body() })`],
    ['a .then read', `page.on('response', (r) => { r.json().then((b) => seen.push(b)) })`],
    [
      'a read in a nested callback',
      `page.on('response', (r) => { if (ok(r)) void (async () => { await r.json() })() })`,
    ],
    [
      'a waitForResponse predicate',
      `const p = page.waitForResponse(async (r) => (await r.json()).ok)`,
    ],
    [
      'a function-expression listener',
      `page.on('response', async function (r) { await r.json() })`,
    ],
    [
      'a named const listener',
      `const record = async (r) => { await r.json() }; page.on('response', record)`,
    ],
    [
      'a named function declaration',
      `async function record(r) { await r.text() } page.on('response', record)`,
    ],
  ])('%s', (_label, source) => {
    expect(idsOf(source)).toEqual(['bodyInListener'])
  })
})

describe('SILENT', () => {
  test.each([
    [
      'capture then read after the action',
      `const rs = []; page.on('response', (r) => rs.push(r)); await act(); const b = await rs[0].json()`,
    ],
    [
      'awaited waitForResponse with a sync predicate',
      `const p = page.waitForResponse((r) => r.url().includes('/api')); await act(); const b = await (await p).json()`,
    ],
    ['a request listener', `page.on('request', async (q) => { await q.response() })`],
    ['a console listener reading text()', `page.on('console', (m) => logs.push(m.text()))`],
    [
      'url()/status() in the listener',
      `page.on('response', (r) => { if (r.status() === 200) urls.push(r.url()) })`,
    ],
    ['text(arg) is not a body read', `page.on('response', (r) => { log.text('x') })`],
    [
      'a read outside any listener',
      `const res = await request.get('/api'); const b = await res.json()`,
    ],
    ['an unresolvable named listener', `page.on('response', helpers.record)`],
  ])('%s', (_label, source) => {
    expect(idsOf(source)).toEqual([])
  })
})
