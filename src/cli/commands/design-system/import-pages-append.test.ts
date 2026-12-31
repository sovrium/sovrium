/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { plannedAppends, type PageAppend } from './import-pages-append'
import type { MergedPage } from './import-pages-apply'

const ROOT = '/app/app.ts'

const only = (text: string) => ({ root: ROOT, files: new Map([[ROOT, text]]) })

/** A new page as the merge hands it over: its entry is the patch. */
const created = (entry: Readonly<Record<string, unknown>>): MergedPage =>
  ({ name: String(entry['name']), plan: { patch: entry } }) as unknown as MergedPage

/** The module with the append spliced in, as the writer splices it. */
const spliced = (text: string, append: PageAppend): string =>
  `${text.slice(0, append.insertAt)}${append.text}${text.slice(append.insertAt)}`

/** The `pages` array a spliced module's default export evaluates to. */
const pagesOf = (module: string): readonly unknown[] => {
  const body = new Bun.Transpiler({ loader: 'ts' })
    .transformSync(module)
    .replace('export default', 'return')
  // Evaluates the test's own fixture, to prove the written text evaluates to the entry.
  return (new Function(body) as () => { readonly pages: readonly unknown[] })().pages
}

const APP =
  "export default {\n  name: 'desk',\n  pages: [\n    { name: 'home', path: '/' },\n  ],\n}\n"

describe('plannedAppends', () => {
  test('a value carrying quotes, a backtick and ${ is written as data, never as code', async () => {
    const hostile = {
      name: 'usage',
      path: '/usage',
      components: [{ type: 'text', content: 'a\'b"c`d${globalThis.pwned = 1}e\\f g' }],
    }
    const [append] = await plannedAppends(only(APP), [created(hostile)])
    if (append === undefined) throw new Error('no append')
    const pages = pagesOf(spliced(APP, append))
    expect(pages).toEqual([{ name: 'home', path: '/' }, hostile])
    expect((globalThis as { pwned?: unknown }).pwned).toBeUndefined()
  })

  test('a __proto__ key is written as an own property, as the import validated it', async () => {
    const entry = JSON.parse(
      '{"name":"usage","path":"/usage","meta":{"__proto__":{"polluted":true}}}'
    ) as Record<string, unknown>
    const [append] = await plannedAppends(only(APP), [created(entry)])
    if (append === undefined) throw new Error('no append')
    expect(append.text).toContain('["__proto__"]:')
    const page = pagesOf(spliced(APP, append))[1] as { readonly meta: object }
    expect(Object.hasOwn(page.meta, '__proto__')).toBe(true)
    expect(Object.getPrototypeOf(page.meta)).toBe(Object.prototype)
  })

  test('a CRLF module gets CRLF lines, an empty array included', async () => {
    const crlf = 'export default {\r\n  pages: [],\r\n}\r\n'
    const [append] = await plannedAppends(only(crlf), [created({ name: 'usage', path: '/usage' })])
    if (append === undefined) throw new Error('no append')
    const written = spliced(crlf, append)
    expect(written.replaceAll('\r\n', '')).not.toContain('\n')
    expect(pagesOf(written)).toEqual([{ name: 'usage', path: '/usage' }])
  })

  test('a trailing comma and a comment after the last page keep the module valid', async () => {
    const text =
      "export default {\n  pages: [\n    { name: 'home', path: '/' }, // the home page\n  ] as const,\n}\n"
    const [append] = await plannedAppends(only(text), [created({ name: 'usage', path: '/usage' })])
    if (append === undefined) throw new Error('no append')
    expect(pagesOf(spliced(text, append))).toEqual([
      { name: 'home', path: '/' },
      { name: 'usage', path: '/usage' },
    ])
  })

  test('a string or a comment that spells pages: [ is never where the page goes', async () => {
    const text =
      "// pages: [ is where pages go\nconst note = 'pages: [ ]'\nexport default {\n  name: note,\n  nested: { pages: [] },\n  pages: [{ name: 'home', path: '/' }],\n}\n"
    const [append] = await plannedAppends(only(text), [created({ name: 'usage', path: '/usage' })])
    if (append === undefined) throw new Error('no append')
    expect(append.line).toBe(6)
    expect(pagesOf(spliced(text, append))).toEqual([
      { name: 'home', path: '/' },
      { name: 'usage', path: '/usage' },
    ])
  })
})
