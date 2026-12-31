/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { locateConfigValue, rewrittenLiteral } from './ts-config-literals'

const APP = `import { footer } from './shell'

const COUNT = 42

export default {
  pages: [
    {
      name: 'home',
      components: [
        { type: 'text', content: 'Hello' },
        { type: 'text', content: \`\${COUNT} open\` },
        footer(),
      ],
    },
  ],
} satisfies object
`

const SHELL = `export const footer = () => ({
  type: 'text',
  content: 'Bye',
})
`

const SOURCES = {
  root: '/app/app.ts',
  files: new Map([
    ['/app/app.ts', APP],
    ['/app/shell.ts', SHELL],
  ]),
}

const at = (index: number) => ['pages', 0, 'components', index, 'content'] as const

describe('locateConfigValue', () => {
  test('finds a literal of the root module reached through literals alone', async () => {
    const site = await locateConfigValue(SOURCES, at(0))
    expect(site).toMatchObject({ kind: 'literal', file: 'app.ts', line: 10, text: "'Hello'" })
    if (site?.kind !== 'literal') throw new Error('not a literal')
    expect(APP.slice(site.start, site.end)).toBe("'Hello'")
  })

  test('names where a computed value is: a template, or the literal a helper returns', async () => {
    expect(await locateConfigValue(SOURCES, at(1))).toEqual({
      kind: 'computed',
      file: 'app.ts',
      line: 11,
    })
    expect(await locateConfigValue(SOURCES, at(2))).toEqual({
      kind: 'computed',
      file: 'shell.ts',
      line: 3,
    })
  })

  test('follows nothing in a module with no default export', async () => {
    const bare = { root: '/app/app.ts', files: new Map([['/app/app.ts', 'export const a = 1\n']]) }
    expect(await locateConfigValue(bare, ['pages'])).toBeUndefined()
  })
})

const only = (text: string) => ({ root: '/app/app.ts', files: new Map([['/app/app.ts', text]]) })

describe('locateConfigValue — what is never a literal to rewrite', () => {
  const content = ['pages', 0, 'components', 0, 'content'] as const

  test('a tagged template is computed', async () => {
    const site = await locateConfigValue(
      only(
        'const t = String.raw\nexport default { pages: [{ components: [{ content: t`Hi` }] }] }\n'
      ),
      content
    )
    expect(site?.kind).toBe('computed')
  })

  test('a value a later spread may set again is computed, never the earlier literal', async () => {
    const site = await locateConfigValue(
      only(
        "const more = {}\nexport default { pages: [{ components: [{ content: 'Hi', ...more }] }] }\n"
      ),
      content
    )
    expect(site?.kind).toBe('computed')
  })

  test('the same value at two paths is located at the asked path only', async () => {
    const text =
      "export default { pages: [{ components: [{ content: 'Hi' }, { content: 'Hi' }] }] }\n"
    const first = await locateConfigValue(only(text), content)
    const second = await locateConfigValue(only(text), ['pages', 0, 'components', 1, 'content'])
    if (first?.kind !== 'literal' || second?.kind !== 'literal') throw new Error('not literals')
    expect(second.start).toBeGreaterThan(first.end)
    expect(text.slice(second.start, second.end)).toBe("'Hi'")
  })

  test('a CRLF source is located by offsets into its own text, every other byte kept', async () => {
    const text = 'export default {\r\n  pages: [{ components: [{ content: "Hi" }] }],\r\n}\r\n'
    const site = await locateConfigValue(only(text), content)
    if (site?.kind !== 'literal') throw new Error('not a literal')
    const next = `${text.slice(0, site.start)}${rewrittenLiteral(site.text, 'Bye')}${text.slice(site.end)}`
    expect(site.line).toBe(2)
    expect(next).toBe(text.replace('"Hi"', '"Bye"'))
  })
})

describe('rewrittenLiteral', () => {
  test('keeps the quote the literal was written with, escaping what it must', () => {
    expect(rewrittenLiteral("'a'", "it's")).toBe("'it\\'s'")
    expect(rewrittenLiteral('"a"', 'say "hi"')).toBe('"say \\"hi\\""')
    expect(rewrittenLiteral('`a`', 'cost ${x}')).toBe('`cost \\${x}`')
    expect(rewrittenLiteral('4', 8)).toBe('8')
  })
})
