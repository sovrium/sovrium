/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  collectOverlayTargets,
  overlayIdOf,
  withoutUnopenedOverlays,
} from './overlay-trigger-service'

const opener = {
  type: 'button',
  content: 'Open the year end',
  action: { action: 'openDialog', component: 'year-end' },
}
const dialog = { type: 'dialog', id: 'year-end', children: [{ type: 'text', content: 'Close' }] }
const targetsOf = (...components: readonly unknown[]) => [...collectOverlayTargets(components)]

/** A button opening the overlay `component` names. */
const opens = (component: string) => ({
  type: 'button',
  content: 'Open',
  action: { action: 'openDialog', component },
})

describe('overlayIdOf', () => {
  test('reads props.id, then id, on an overlay alone', () => {
    expect(overlayIdOf({ type: 'sheet', id: 'a', props: { id: 'b' } })).toBe('b')
    expect(overlayIdOf(dialog)).toBe('year-end')
    expect(overlayIdOf({ type: 'card', id: 'year-end' })).toBeUndefined()
  })
})

describe('collectOverlayTargets', () => {
  test('reads a click interaction, an action, a menu item and a row click', () => {
    expect(targetsOf({ type: 'text', interactions: { click: { modal: 'a' } } })).toEqual(['a'])
    expect(targetsOf(opener)).toEqual(['year-end'])
    expect(
      targetsOf({
        type: 'dropdown-menu',
        menuItems: [{ label: 'x', action: { action: 'openSheet', component: 'b' } }],
      })
    ).toEqual(['b'])
    expect(
      targetsOf({ type: 'table', onRowClick: { action: 'openSheet', component: 'c' } })
    ).toEqual(['c'])
  })

  test('reads an opener wherever a component keeps it', () => {
    const inContainer = { type: 'container', children: [opener] }
    for (const host of [
      { type: 'card', footer: [inContainer] },
      { type: 'item', media: inContainer },
      { type: 'gallery', galleryCard: { children: [inContainer] } },
      { type: 'container', responsive: { md: { children: [opener] } } },
    ]) {
      expect(targetsOf(host)).toEqual(['year-end'])
    }
  })

  test('an opener inside the overlay it opens does not count, in its footer either', () => {
    expect(targetsOf({ ...dialog, children: [opener] })).toEqual([])
    expect(targetsOf({ ...dialog, footer: [opener] })).toEqual([])
  })
})

describe('withoutUnopenedOverlays', () => {
  test('drops an overlay whose every opener is gone, wherever it is kept', () => {
    const inFooter = { type: 'card', footer: [dialog] }
    expect(withoutUnopenedOverlays([opener, dialog], [dialog])).toEqual([])
    expect(withoutUnopenedOverlays([opener, inFooter], [inFooter])).toEqual([
      { type: 'card', footer: [] },
    ])
  })

  test('keeps an overlay one opener still opens, and one nothing ever opened', () => {
    const page = [opener, opener, dialog]
    expect(withoutUnopenedOverlays(page, page.slice(1))).toEqual([opener, dialog])
    const alone = [dialog]
    expect(withoutUnopenedOverlays(alone, alone)).toBe(alone)
    expect(withoutUnopenedOverlays(undefined, undefined)).toBeUndefined()
  })

  test('drops a chain of overlays whose first opener is gone, and keeps one still opened', () => {
    const second = { type: 'dialog', id: 'second', children: [{ type: 'text', content: 'Two' }] }
    const first = { type: 'dialog', id: 'first', children: [opens('second')] }
    expect(withoutUnopenedOverlays([opens('first'), first, second], [first, second])).toEqual([])
    const page = [opens('first'), first, second]
    expect(withoutUnopenedOverlays(page, page)).toBe(page)
    // Another way to the second one keeps it alone.
    const direct = [opens('first'), opens('second'), first, second]
    expect(withoutUnopenedOverlays(direct, direct.slice(1))).toEqual([opens('second'), second])
  })

  test('drops two overlays that only open each other once nothing else opens them', () => {
    const left = { type: 'sheet', id: 'left', children: [opens('right'), opens('left')] }
    const right = { type: 'sheet', id: 'right', children: [opens('left')] }
    expect(withoutUnopenedOverlays([opens('left'), left, right], [left, right])).toEqual([])
    // Written with nothing else opening them, they stand on their own.
    const pair = [left, right]
    expect(withoutUnopenedOverlays(pair, pair)).toBe(pair)
  })

  test('counts the opener inside an overlay that waits on no trigger', () => {
    const drawer = { type: 'record-drawer', id: 'record', children: [opener] }
    const page = [drawer, dialog]
    expect(withoutUnopenedOverlays(page, page)).toBe(page)
    const emptied = { ...drawer, children: [] }
    expect(withoutUnopenedOverlays(page, [emptied, dialog])).toEqual([emptied])
  })
})
