/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  parseHtmlElementTree,
  type HtmlElementNode,
} from '@/domain/kernel/sanitize/html-element-tree'
import { lockedDigestOf } from './claude-design-canvas-digest'

const elementOf = (html: string): HtmlElementNode => {
  const parsed = parseHtmlElementTree(html)
  const [first] = parsed.ok ? parsed.nodes : []
  if (first?.kind !== 'element') throw new Error('no element')
  return first
}

const slotted = (element: HtmlElementNode): string | undefined =>
  element.attributes['data-sovrium-id'] === undefined ? undefined : 'text'

const digestOf = (html: string): unknown => JSON.parse(lockedDigestOf(elementOf(html), slotted))

describe('lockedDigestOf', () => {
  test('reads tags, attributes and text, a slotted page node by its type alone', () => {
    expect(
      digestOf(
        '<div class="card" data-kit="card"><p class="label">Open</p><h1 data-sovrium-id="p:/components/0/children/0">Hi</h1></div>'
      )
    ).toEqual({
      additive: true,
      attributes: { class: 'card' },
      children: [
        { tag: 'p', attributes: { class: 'label' }, children: ['Open'] },
        { slotted: 'text' },
      ],
    })
  })

  test("leaves out the prototype layer's attributes and reads through its wrappers", () => {
    const exported = digestOf('<div class="card"><a href="#">Runs</a></div>')
    const prototyped = digestOf(
      '<div class="card" onClick="{{op.open}}" aria-expanded="{{ov.cmd}}"><div data-proto-when="loaded"><a href="../runs/Runs.dc.html" data-proto-tab="">Runs</a></div></div>'
    )
    expect(prototyped).toEqual(exported)
  })

  test('leaves out what a record page stamps on its main region, which follows the page', () => {
    const exported = digestOf('<main id="main-content" class="flex-1"><p>Record</p></main>')
    const onARecordPage = digestOf(
      '<main id="main-content" class="flex-1" data-reads="projects" data-record="201"><p>Record</p></main>'
    )
    expect(onARecordPage).toEqual(exported)
  })

  test('never reads the text a session template fills', () => {
    expect(
      digestOf('<div><p data-session-template="Welcome[, [name]]">Welcome, Ada</p></div>')
    ).toEqual({
      additive: true,
      attributes: {},
      children: [
        {
          tag: 'p',
          attributes: { 'data-session-template': 'Welcome[, [name]]' },
          children: [],
        },
      ],
    })
  })
})
