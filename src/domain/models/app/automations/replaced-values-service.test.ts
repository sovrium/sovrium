/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  holdsUnkeptValue,
  replacedBetween,
  replacedInStored,
  starredPlaces,
  UNKEPT_VALUE,
  watchingUnkeptValues,
  withoutUnkeptMarks,
  withReplacedMarked,
  withReplacedValues,
} from './replaced-values-service'

const LIVE = {
  password: 'My***Pass9word',
  note: 'Nora *** Petit',
  rows: [{ 'a/b~c': 'Your password is My***Pass9word' }, { n: 1 }],
}
const SHOWN = {
  password: '***',
  note: 'Nora *** Petit',
  rows: [{ 'a/b~c': 'Your password is ***' }, { n: 1 }],
}

describe('the values a masked copy replaced', () => {
  test('are told from a value that contains three stars', () => {
    expect([...replacedBetween(LIVE, SHOWN).keys()]).toEqual(['/password', '/rows/0/a~1b~0c'])
    expect(starredPlaces(SHOWN)).toEqual(['/password', '/note', '/rows/0/a~1b~0c'])
  })

  test('go back to the place each stood at, after a trip through JSON', () => {
    const replaced = replacedBetween(LIVE, SHOWN)
    const stored = JSON.parse(JSON.stringify(SHOWN)) as unknown
    const places = JSON.parse(JSON.stringify([...replaced.keys()])) as readonly string[]
    expect(withReplacedValues(stored, replacedInStored(stored, places, replaced))).toEqual(LIVE)
  })

  test('leave a mark where nothing kept them, and only there', () => {
    const held = withReplacedValues(SHOWN, replacedInStored(SHOWN, ['/password']))
    expect(held).toEqual({ ...SHOWN, password: UNKEPT_VALUE })
    expect(holdsUnkeptValue(held)).toBe(true)
    expect(holdsUnkeptValue(SHOWN)).toBe(false)
    expect(withoutUnkeptMarks(held)).toEqual(SHOWN)
  })

  test('are every starred text of a copy stored without its places', () => {
    expect([...replacedInStored(SHOWN, undefined).keys()]).toEqual([...starredPlaces(SHOWN)])
  })

  test('leave the mark within the sentence around them, for a run to go on from', () => {
    const marked = withReplacedMarked(LIVE, SHOWN)
    expect(marked.rows).toEqual([{ 'a/b~c': `Your password is ${UNKEPT_VALUE}` }, { n: 1 }])
    expect(marked.note).toBe('Nora *** Petit')
    expect(withoutUnkeptMarks(marked)).toEqual(SHOWN)
    expect(withReplacedMarked('My***Pass9word', '***')).toBe(UNKEPT_VALUE)
    expect(withReplacedMarked(LIVE, LIVE)).toEqual(LIVE)
  })

  test('a place that is gone puts nothing back', () => {
    const replaced = new Map([['/rows/4/x', 'gone']])
    expect(withReplacedValues(SHOWN, replaced)).toEqual(SHOWN)
  })
})

describe('watchingUnkeptValues', () => {
  test('tells of a read of the mark, and of nothing else', () => {
    const reads: string[] = []
    const context = { sent: { password: UNKEPT_VALUE, name: 'Nora' }, list: [UNKEPT_VALUE] }
    const watched = watchingUnkeptValues(context, () => reads.push('read')) as typeof context
    expect(watched.sent.name).toBe('Nora')
    expect(reads).toEqual([])
    expect(watched.sent.password).toBe(UNKEPT_VALUE)
    expect(watched.list[0]).toBe(UNKEPT_VALUE)
    expect(watched.list).toHaveLength(1)
    expect(reads).toHaveLength(2)
  })
})
