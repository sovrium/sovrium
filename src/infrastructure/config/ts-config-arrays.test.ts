/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { locateConfigArray } from './ts-config-arrays'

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

const only = (text: string) => ({ root: '/app/app.ts', files: new Map([['/app/app.ts', text]]) })

describe('locateConfigArray', () => {
  test('finds an array literal of the root module, after its last element and in its indentation', async () => {
    const site = await locateConfigArray(SOURCES, ['pages'])
    expect(site).toMatchObject({
      kind: 'array',
      file: 'app.ts',
      line: 6,
      indent: '    ',
      empty: false,
    })
    if (site?.kind !== 'array') throw new Error('not an array')
    expect(APP.slice(site.insertAt - site.anchor.length, site.insertAt)).toBe(site.anchor)
    expect(APP.slice(site.insertAt, site.insertAt + 4)).toBe(',\n  ')
  })

  test('finds an empty array just inside its bracket', async () => {
    const text = 'export default {\n  pages: [],\n}\n'
    const site = await locateConfigArray(only(text), ['pages'])
    expect(site).toMatchObject({ kind: 'array', empty: true, anchor: '[', indent: '  ' })
    if (site?.kind !== 'array') throw new Error('not an array')
    expect(text.slice(site.insertAt)).toStartWith('],')
  })

  test("names where pages are computed: a helper's return, a spread, a constant", async () => {
    const helper = `import { deskPages } from './desk'\n\nexport default {\n  name: 'desk',\n  pages: deskPages(),\n}\n`
    expect(await locateConfigArray(only(helper), ['pages'])).toEqual({
      kind: 'computed',
      file: 'app.ts',
      line: 5,
    })
    const spread = 'const more = []\nexport default { pages: [...more] }\n'
    expect(await locateConfigArray(only(spread), ['pages'])).toMatchObject({ kind: 'computed' })
    const constant = 'const pages = []\nexport default { pages }\n'
    expect(await locateConfigArray(only(constant), ['pages'])).toMatchObject({ kind: 'computed' })
  })

  test('names as computed pages a concat, a later spread, a computed key or an import; a repeated key is the last one', async () => {
    const shapes = [
      "export default { pages: [{ name: 'home' }].concat([]) }\n",
      "const base = { pages: [] }\nexport default { pages: [{ name: 'home' }], ...base }\n",
      "export default { pages: [{ name: 'home' }], pages: [] }\n",
      "export default { pages: [{ name: 'home' }], ['pa' + 'ges']: [] }\n",
      "import { shared } from './shared'\nexport default shared\n",
      "const make = (name: string) => ({ name, pages: [{ name: 'home' }] })\nexport default make('desk')\n",
    ]
    const sites = await Promise.all(shapes.map((text) => locateConfigArray(only(text), ['pages'])))
    expect(sites.map((site) => site?.kind)).toEqual([
      'computed',
      'computed',
      'array',
      'computed',
      'computed',
      'computed',
    ])
    // The key written last is the one the module evaluates to.
    expect(sites[2]).toMatchObject({ kind: 'array', empty: true })
  })

  test('a name of the module standing for the config object is followed to its literal', async () => {
    const named = "const config = { pages: [{ name: 'home' }] }\nexport default config\n"
    expect(await locateConfigArray(only(named), ['pages'])).toMatchObject({
      kind: 'array',
      line: 1,
    })
  })

  test('follows nothing in a module with no default export', async () => {
    expect(await locateConfigArray(only('export const a = 1\n'), ['pages'])).toBeUndefined()
  })
})
