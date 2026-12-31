/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { clipVerdict, type ClipRegion } from './clip-check'

const region = (over: Partial<ClipRegion>): ClipRegion => ({
  axis: 'y',
  client: 640,
  scroll: 640,
  chrome: false,
  label: 'div',
  ...over,
})

describe('clipVerdict', () => {
  // The kitchen-sink /users page at 1024 x 768: the sidebar's nav list scrolls
  // (640 of 648 px), the grid fits, so nothing is clipped.
  test('a fill page at tablet whose only scrolling region is the sidebar is not clipped', () => {
    expect(
      clipVerdict(
        [region({ client: 640, scroll: 810, chrome: true, label: 'sidebar-content' })],
        false
      )
    ).toEqual([])
  })

  // The same run, /records: the grid container is 734 px wide over 1312 px of columns.
  test('a grid cut at the right edge is clipped, and says where', () => {
    expect(
      clipVerdict(
        [
          region({ axis: 'x', client: 734, scroll: 1312, label: 'table-container' }),
          region({ client: 640, scroll: 810, chrome: true, label: 'sidebar-content' }),
        ],
        false
      )
    ).toEqual(['x:table-container'])
  })

  test('a content list that scrolls inside the page is clipped on y', () => {
    expect(clipVerdict([region({ client: 400, scroll: 900, label: 'list' })], false)).toEqual([
      'y:list',
    ])
  })

  test('slack, small widgets and a failed unlock', () => {
    expect(clipVerdict([region({ client: 400, scroll: 404 })], false)).toEqual([])
    expect(clipVerdict([region({ axis: 'x', client: 80, scroll: 300 })], false)).toEqual([])
    expect(clipVerdict([], true)).toEqual(['unlock'])
  })
})
