/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { drawInlineSvgs, inlineDrawingOf } from './inline-svg-resolver'
import type { Page } from '@/domain/models/app/pages'

const FILE = '<svg viewBox="0 0 1 1"><path d="M1 1h1"></path></svg>'
const page = (components: readonly unknown[]) => ({ name: 'p', path: '/p', components }) as Page
const image = (inlineSvg: string, extra: object = {}) => ({ type: 'image', inlineSvg, ...extra })

/** A reader that serves every path and remembers which it was asked for. */
const reader = () => {
  const asked: string[] = []
  return {
    asked,
    read: async (path: string) => {
      asked.push(path)
      return FILE
    },
  }
}

const nodesOf = (drawn: Page) => drawn.components as unknown as readonly object[]

describe('drawInlineSvgs', () => {
  test('draws a path the config wrote, on every node holding it, reading it once', async () => {
    const { asked, read } = reader()
    const written = page([image('/a.svg')])
    const drawn = await drawInlineSvgs(page([image('/a.svg'), image('/a.svg')]), written, read)
    expect(asked).toEqual(['/a.svg'])
    expect(nodesOf(drawn).map((node) => inlineDrawingOf(node)?.markup)).toEqual([
      '<path d="M1 1h1"></path>',
      '<path d="M1 1h1"></path>',
    ])
  })

  test('a path only the resolved page holds is neither read nor drawn', async () => {
    const { asked, read } = reader()
    const written = page([image('$record.plan'), image('/a.svg')])
    const resolved = page([image('/private.svg'), image('/a.svg')])
    const [fromRecord] = nodesOf(await drawInlineSvgs(resolved, written, read))
    expect(asked).toEqual(['/a.svg'])
    expect(inlineDrawingOf(fromRecord ?? {})).toBeUndefined()
  })

  test.each([
    '$record.plan',
    '$query.plan',
    '/a/../b.svg',
    'https://x.example/a.svg',
    '/api/a.svg',
  ])('the config value %s is never read', async (value) => {
    const { asked, read } = reader()
    await drawInlineSvgs(page([image(value)]), page([image(value)]), read)
    expect(asked).toEqual([])
  })

  test('a key spelled like the stamp is not a drawing', async () => {
    const forged = { attributes: {}, markup: '<script>x</script>' }
    for (const name of ['_inlineDrawing', 'inlineDrawing', 'Symbol(inlineDrawing)']) {
      const node = image('/missing.svg', { [name]: forged })
      const drawn = await drawInlineSvgs(page([node]), page([node]), async () => undefined)
      expect(inlineDrawingOf(nodesOf(drawn)[0] ?? {})).toBeUndefined()
      expect(inlineDrawingOf(node)).toBeUndefined()
    }
  })

  test('the stamp does not survive a JSON payload', async () => {
    const written = page([image('/a.svg')])
    const drawn = await drawInlineSvgs(written, written, reader().read)
    expect(JSON.stringify(drawn)).not.toContain('M1 1h1')
  })

  test('no reader, and a refused or missing page, come back as they arrived', async () => {
    const written = page([image('/a.svg')])
    expect(await drawInlineSvgs(written, written, undefined)).toBe(written)
    expect(await drawInlineSvgs(undefined, written, reader().read)).toBeUndefined()
    const refused = { unauthorized: true }
    expect(await drawInlineSvgs(refused, written, reader().read)).toBe(refused)
  })
})
