/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { canvasBundleOf, mountedElementOf } from './claude-design-canvas-mount'
import type { HtmlElementNode } from '@/domain/kernel/sanitize/html-element-tree'

const button: HtmlElementNode = {
  kind: 'element',
  tag: 'button',
  attributes: { class: 'btn' },
  children: [{ kind: 'text', text: 'Save' }],
}
const bundle = { namespace: 'Harbour', components: ['Button', 'Text'] }
const stamps = { 'data-kit': 'button', 'data-sovrium-id': 'p:/components/0' }

describe('mountedElementOf', () => {
  test('a button the bundle exports is mounted, with its variant and its stamps', () => {
    const mounted = mountedElementOf(
      bundle,
      { id: 'p:/components/0', type: 'button', variant: 'outline', children: [] },
      button,
      stamps
    )
    expect(mounted.tag).toBe('x-import')
    expect(mounted.attributes).toEqual({
      'component-from-global-scope': 'Harbour.Button',
      variant: 'outline',
      ...stamps,
    })
    expect(mounted.children).toEqual([
      { ...button, attributes: { ...button.attributes, 'data-dc-node': 'p:/components/0' } },
    ])
  })

  test('a text stays markup, stamped, whatever the bundle exports', () => {
    const text = { ...button, tag: 'p' }
    const drawn = mountedElementOf(
      bundle,
      { id: 'p:/components/1', type: 'text', children: [] },
      text,
      stamps
    )
    expect(drawn).toEqual({ ...text, attributes: { class: 'btn', ...stamps } })
  })
})

/** A canvas script whose header holds `json`. */
const header = (json: string) => `/* @ds-bundle: ${json} */\n`

describe('canvasBundleOf', () => {
  test('reads the namespace and the exports from the header', () => {
    const script =
      '/* @ds-bundle: {"format":4,"namespace":"Harbour","components":[{"name":"Button"}]} */\n'
    expect(canvasBundleOf(script)).toEqual({ namespace: 'Harbour', components: ['Button'] })
    expect(canvasBundleOf('(function () {})()')).toBeUndefined()
  })

  test('names no bundle for a header that is no JSON or holds no list of exports', () => {
    expect(canvasBundleOf(header('{"namespace":"Harbour",}'))).toBeUndefined()
    expect(canvasBundleOf(header('{"namespace":7}'))).toBeUndefined()
    expect(canvasBundleOf(header('{"namespace":"Harbour","components":"Button"}'))).toBeUndefined()
    expect(canvasBundleOf(header('{"namespace":"Harbour","components":[null]}'))).toBeUndefined()
  })

  test('keeps only the exports that carry a name', () => {
    const script =
      '/* @ds-bundle: {"namespace":"Harbour","components":[{"name":"Badge"},3,{}]} */\n'
    expect(canvasBundleOf(script)).toEqual({ namespace: 'Harbour', components: ['Badge'] })
    expect(canvasBundleOf('/* @ds-bundle: {"namespace":"Harbour"} */\n')).toEqual({
      namespace: 'Harbour',
      components: [],
    })
  })
})
