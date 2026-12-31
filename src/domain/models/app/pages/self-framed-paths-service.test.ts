/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { sameOriginFramePath, selfFramedPaths } from './self-framed-paths-service'

describe('sameOriginFramePath', () => {
  test('keeps a root-relative path without its query or fragment', () => {
    expect(sameOriginFramePath('/embeds/booking?from=deliveries')).toBe('/embeds/booking')
    expect(sameOriginFramePath('/mark.svg#top')).toBe('/mark.svg')
  })

  test('grants nothing to another origin, a reference or a non-string', () => {
    expect(sameOriginFramePath('https://example.com/x')).toBeUndefined()
    expect(sameOriginFramePath('//example.com/x')).toBeUndefined()
    expect(sameOriginFramePath('/\\example.com')).toBeUndefined()
    expect(sameOriginFramePath('$app.basePath/x')).toBeUndefined()
    expect(sameOriginFramePath('relative/x')).toBeUndefined()
    expect(sameOriginFramePath(42)).toBeUndefined()
    expect(sameOriginFramePath(undefined)).toBeUndefined()
  })
})

describe('selfFramedPaths', () => {
  test('collects the same-origin iframe targets at any depth, ignoring other components', () => {
    const paths = selfFramedPaths({
      pages: [
        {
          components: [
            {
              type: 'section',
              children: [
                { type: 'iframe', props: { src: '/embeds/booking?from=deliveries' } },
                { type: 'image', props: { src: '/logo.png' } },
              ],
            },
          ],
        },
        { components: [{ type: 'iframe', props: { src: 'https://maps.example.com' } }] },
      ],
    })
    expect([...paths]).toEqual(['/embeds/booking'])
  })

  test('reaches an iframe placed through a component template', () => {
    const paths = selfFramedPaths({
      components: [{ name: 'mark-frame', type: 'iframe', props: { src: '/mark.svg' } }],
      pages: [{ components: [{ $ref: 'mark-frame' }] }],
    })
    expect([...paths]).toEqual(['/mark.svg'])
  })

  test('is empty for an app that frames nothing', () => {
    expect(selfFramedPaths({}).size).toBe(0)
  })

  test("reaches an iframe in a card's footer", () => {
    const frame = { type: 'iframe', props: { src: '/embeds/booking' } }
    const footer = [{ type: 'container', children: [frame] }]
    const paths = selfFramedPaths({ pages: [{ components: [{ type: 'card', footer }] }] })
    expect([...paths]).toEqual(['/embeds/booking'])
  })
})
