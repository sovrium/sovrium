/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { AppSchema } from './app'
import {
  comparedPlace,
  LAYOUT_FOLDERS,
  LAYOUT_MEMBER_KEYS,
  LAYOUT_ROOT_KEYS,
  LAYOUT_SINGLE_KEYS,
  memberPlaceOf,
  singlePlaceOf,
} from './app-file-layout'

const taking =
  (...places: readonly string[]) =>
  (place: string): boolean =>
    places.map(comparedPlace).includes(comparedPlace(place))

describe('the three groups', () => {
  test('hold every first key of the app, each once: a new key is given its place here', () => {
    const placed: readonly string[] = [
      ...LAYOUT_MEMBER_KEYS,
      ...LAYOUT_SINGLE_KEYS,
      ...LAYOUT_ROOT_KEYS,
    ]
    expect(placed.toSorted()).toEqual(Object.keys(AppSchema.fields).toSorted())
  })
})

describe('memberPlaceOf', () => {
  test('gives a member the file of its own name, in the folder of its key', () => {
    expect(memberPlaceOf('tables', 'site_visits')).toBe('config/tables/site_visits.yaml')
    expect(memberPlaceOf('pages', 'About Us')).toBe('config/pages/About Us.yaml')
    expect(memberPlaceOf('forms', 'Été 2026')).toBe('config/forms/Été 2026.yaml')
  })

  test.each([
    ['a/b', 'config/pages/a-b.yaml'],
    ['../x', 'config/pages/x.yaml'],
    ['..\\..\\etc', 'config/pages/etc.yaml'],
    ['_rows', 'config/pages/rows.yaml'],
    ['.env', 'config/pages/env.yaml'],
    ['Who?', 'config/pages/who.yaml'],
    ['ends.', 'config/pages/ends.yaml'],
    ['line\nbreak', 'config/pages/line-break.yaml'],
    ['***', 'config/pages/page.yaml'],
    ['2026/plan', 'config/pages/page.yaml'],
    ['', 'config/pages/page.yaml'],
  ])('makes safe the file of a thing called %j', (name, place) => {
    expect(memberPlaceOf('pages', name)).toBe(place)
  })

  test('takes the next name for one Windows reserves', () => {
    expect(memberPlaceOf('tables', 'aux')).toBe('config/tables/aux-2.yaml')
    expect(memberPlaceOf('tables', 'CON')).toBe('config/tables/con-2.yaml')
    expect(memberPlaceOf('tables', 'aux.notes')).toBe('config/tables/aux-notes.yaml')
    expect(memberPlaceOf('tables', 'auxiliary')).toBe('config/tables/auxiliary.yaml')
  })

  test('takes the next free name, letter case aside', () => {
    const isTaken = taking('config/tables/Person.yaml', 'config/tables/person-2.yaml')
    expect(memberPlaceOf('tables', 'person', isTaken)).toBe('config/tables/person-3.yaml')
  })

  test('cuts a name no file could hold, between two characters', () => {
    const place = memberPlaceOf('pages', 'é'.repeat(400))
    expect(place).toBe(`config/pages/${'é'.repeat(100)}.yaml`)
  })
})

describe('singlePlaceOf', () => {
  test('gives one file to a key, the next name when one stands there', () => {
    expect(singlePlaceOf('glossary')).toBe('config/glossary.yaml')
    expect(singlePlaceOf('auth')).toBe('config/auth.yaml')
    expect(singlePlaceOf('design', taking('config/design.yaml'))).toBe('config/design-2.yaml')
  })
})

describe('LAYOUT_FOLDERS', () => {
  test('names the folder of every place given', () => {
    const folders = [memberPlaceOf('agents', 'helper'), singlePlaceOf('languages')].map((place) =>
      place.slice(0, place.lastIndexOf('/'))
    )
    expect(LAYOUT_FOLDERS).toEqual(expect.arrayContaining(folders))
  })
})
