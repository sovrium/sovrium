/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/*
 * The drawer's address pass, run over a slot parsed by parse5 and serialised
 * back: whatever the record holds, the slot keeps its elements and attribute
 * names, an address the record begins is a web address or a site path or is
 * gone, and an address the author begins is filled as written.
 */

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { parseFragment, serialize, type DefaultTreeAdapterMap } from 'parse5'
import { toSafeAssetUrl } from '@/domain/kernel/url/asset-url-safety'
import { resolveSlotAddresses, type PristineAddresses } from './record-drawer-addresses'

type P5Element = DefaultTreeAdapterMap['element']
type P5Node = DefaultTreeAdapterMap['childNode'] | DefaultTreeAdapterMap['documentFragment']

const isElement = (node: P5Node): node is P5Element => 'tagName' in node

/** The slice of the DOM `Element` the pass reads, over a parse5 element. */
const views = new WeakMap<P5Element, Element>()
const viewOf = (node: P5Element): Element => {
  const known = views.get(node)
  if (known !== undefined) return known
  const find = (name: string) => node.attrs.find((attr) => attr.name === name)
  const view = {
    nodeType: 1,
    get children() {
      return node.childNodes.filter(isElement).map(viewOf)
    },
    getAttribute: (name: string) => find(name)?.value ?? null,
    hasAttribute: (name: string) => find(name) !== undefined,
    setAttribute: (name: string, value: string) => {
      const attr = find(name)
      if (attr === undefined) node.attrs.push({ name, value })
      else attr.value = value
    },
    removeAttribute: (name: string) => {
      node.attrs = node.attrs.filter((attr) => attr.name !== name)
    },
  } as unknown as Element
  views.set(node, view)
  return view
}

/** A slot's elements as tag names and attribute names, in document order. */
const shapeOf = (node: P5Node): readonly string[] =>
  'childNodes' in node
    ? [
        ...(isElement(node) ? [`${node.tagName}[${node.attrs.map((a) => a.name).join(',')}]`] : []),
        ...node.childNodes.flatMap(shapeOf),
      ]
    : [`#${node.nodeName}`]

const SLOT = [
  '<div data-drawer-children="">',
  '<a href="$record.site">Site</a>',
  '<a href=" $record.site">Spaced</a>',
  '<a href="/rooms/$record.site">Room</a>',
  '<img src="$record.site" srcset="$record.site 1x, /static/b.png 2x" alt="">',
  '<form action="$record.site"><button formaction="$record.site">Go</button></form>',
  '<object data="$record.site"></object>',
  '<video poster="$record.site"></video>',
  '<blockquote cite="$record.site">q</blockquote>',
  '<svg><a xlink:href="$record.site"><text>s</text></a></svg>',
  '<p title="$record.site">kept for the text pass</p>',
  '<div data-repeat-record="steps"><a href="$record.site">step</a></div>',
  '</div>',
].join('')

/** Stored values a record may hold, the hostile ones first. */
const VALUES: readonly unknown[] = [
  'javascript:alert(1)',
  'JaVaScRiPt:alert(1)',
  '\tjavascript:alert(1)',
  'data:text/html,<script>alert(1)</script>',
  'vbscript:x',
  '//evil.test/x',
  '/\\evil.test',
  '" onmouseover="alert(1)',
  "'><img src=x onerror=alert(1)>",
  '</a><script>alert(1)</script>',
  'https://user:pass@evil.test/',
  '',
  null,
  42,
  'https://meet.example.com/r/42',
  '/rooms/b?x=<y>',
]

const ADDRESS_NAMES = new Set([
  'href',
  'src',
  'srcset',
  'action',
  'formaction',
  'data',
  'poster',
  'cite',
  'xlink:href',
])

/** Every address attribute the record begins, with its value, after the pass. */
const recordLed = (node: P5Node): readonly string[] =>
  'childNodes' in node
    ? [
        ...(isElement(node)
          ? node.attrs.filter((a) => ADDRESS_NAMES.has(a.name)).map((a) => a.value)
          : []),
        ...node.childNodes.flatMap(recordLed),
      ]
    : []

const ADDED_NODE = globalThis.Node === undefined
beforeAll(() => {
  if (ADDED_NODE) Object.assign(globalThis, { Node: { ELEMENT_NODE: 1 } })
})
afterAll(() => {
  if (ADDED_NODE) Reflect.deleteProperty(globalThis, 'Node')
})

/** The slot, filled from `record`, serialised and parsed again. */
const filled = (record: Readonly<Record<string, unknown>>) => {
  const fragment = parseFragment(SLOT)
  const root = fragment.childNodes.find(isElement)
  if (root === undefined) throw new Error('no slot root')
  resolveSlotAddresses(viewOf(root) as HTMLElement, record, new WeakMap() as PristineAddresses)
  return { html: serialize(fragment), reparsed: parseFragment(serialize(fragment)) }
}

describe('resolveSlotAddresses: a record value fills an address and never markup', () => {
  const written = shapeOf(parseFragment(SLOT))

  test.each(VALUES.map((value) => [String(value), value] as const))(
    'the slot keeps its structure under %p',
    (_label, value) => {
      const { reparsed } = filled({ site: value })
      // Same elements, in the same order; an attribute is only ever taken away.
      const after = shapeOf(reparsed)
      expect(after.map((entry) => entry.replace(/\[.*\]$/, ''))).toEqual(
        written.map((entry) => entry.replace(/\[.*\]$/, ''))
      )
      after.forEach((entry, index) => {
        const names = (entry.match(/\[(.*)\]$/)?.[1] ?? '').split(',').filter(Boolean)
        const before = new Set((written[index]?.match(/\[(.*)\]$/)?.[1] ?? '').split(','))
        expect(names.every((name) => before.has(name))).toBe(true)
      })
    }
  )

  test.each(VALUES.map((value) => [String(value), value] as const))(
    'every address is a web address, a site path, the author-led fill or the repeat token under %p',
    (_label, value) => {
      const { reparsed } = filled({ site: value })
      recordLed(reparsed).forEach((address) => {
        const authorLed = address.startsWith('/rooms/')
        const repeatToken = address === '$record.site'
        const candidates = address.split(',').map((c) => c.trim().split(/\s+/)[0] ?? '')
        expect(
          authorLed || repeatToken || candidates.every((c) => toSafeAssetUrl(c) !== undefined)
        ).toBe(true)
      })
    }
  )

  test('a web address fills every address attribute, the repeat left to its copies', () => {
    const { html } = filled({ site: 'https://meet.example.com/r/42' })
    expect(html).toContain('<a href="https://meet.example.com/r/42">Site</a>')
    expect(html).toContain('<object data="https://meet.example.com/r/42">')
    expect(html).toContain('srcset="https://meet.example.com/r/42 1x, /static/b.png 2x"')
    expect(html).toContain('<a href="/rooms/https://meet.example.com/r/42">Room</a>')
    expect(html).toContain('<a href="$record.site">step</a>')
    expect(html).toContain('title="$record.site"')
  })

  test('a script address leaves the link with no address, never the token', () => {
    const { html } = filled({ site: 'javascript:alert(1)' })
    expect(html).toContain('<a>Site</a>')
    expect(html).toContain('<a>Spaced</a>')
    expect(html).toContain('<object></object>')
    expect(html).toContain('srcset="/static/b.png 2x"')
    expect(html).not.toMatch(/="\s*javascript:/i)
  })

  test('a drawer re-opened on another record fills from what the author wrote', () => {
    const fragment = parseFragment(SLOT)
    const root = fragment.childNodes.find(isElement)
    if (root === undefined) throw new Error('no slot root')
    const pristine: PristineAddresses = new WeakMap()
    const host = viewOf(root) as HTMLElement
    resolveSlotAddresses(host, { site: 'javascript:alert(1)' }, pristine)
    resolveSlotAddresses(host, { site: 'https://a.example/' }, pristine)
    expect(serialize(fragment)).toContain('<a href="https://a.example/">Site</a>')
    resolveSlotAddresses(host, { site: '/b' }, pristine)
    expect(serialize(fragment)).toContain('<a href="/b">Site</a>')
    expect(serialize(fragment)).toContain('<a href="/rooms//b">Room</a>')
  })
})
