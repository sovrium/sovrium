/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readAppParts } from './edit-operation-app-parts-service'
import {
  addEntitiesCallWords,
  addEntitiesFirstWords,
  addFieldCall,
  alreadyHasWords,
  alreadyInAppWords,
  appDetailsOf,
  asTextCallWords,
  changeDetailCallWords,
  nameBesideList,
  ownRecordsCall,
  pageWithoutEntityWords,
} from './edit-operation-next-call-service'

describe('addFieldCall', () => {
  test('write the call as a model sends it, the kind of thing first', () => {
    expect(addFieldCall('Bookings', { name: 'Room', kind: 'text' })).toBe(
      '{"entity":"Bookings","name":"Room","kind":"text"}'
    )
  })
})

describe('alreadyHasWords', () => {
  test('among others, say to call again without it, then show the add_field call', () => {
    expect(alreadyHasWords('Bookings', false, { name: 'Room', kind: 'text' })).toBe(
      'This app already has Bookings, so nothing was changed. Call add_entities again without it, then add its details with add_field, as in {"entity":"Bookings","name":"Room","kind":"text"}.'
    )
  })

  test('alone, point to add_field; with no detail sent, show no example', () => {
    expect(alreadyHasWords('Bookings', true, undefined)).toBe(
      'This app already has Bookings, so nothing was changed. To add details to it, call add_field.'
    )
  })
})

describe('alreadyInAppWords and asTextCallWords', () => {
  test('show the detail as text', () => {
    expect(alreadyInAppWords('Bookings', 'Sound engineer')).toBe(
      'Bookings is already in the app: to add a detail to it, call add_field, as in {"entity":"Bookings","name":"Sound engineer","kind":"text"}. Nothing was changed.'
    )
    expect(asTextCallWords('Bookings', 'Sound engineer')).toBe(
      'To record Sound engineer as text instead, call add_field, as in {"entity":"Bookings","name":"Sound engineer","kind":"text"}.'
    )
  })
})

describe('nameBesideList', () => {
  test('read the name beside the list and the first entry name', () => {
    expect(nameBesideList({ name: 'Bookings', entities: [{ name: 'Engineer' }] })).toEqual({
      name: 'Bookings',
      first: 'Engineer',
    })
  })

  test('answer nothing without both names', () => {
    expect(nameBesideList({ entities: [{ name: 'Engineer' }] })).toBeUndefined()
    expect(nameBesideList({ name: 'Bookings', entities: [{ kind: 'text' }] })).toBeUndefined()
    expect(nameBesideList({ name: 'Bookings', entities: [{ name: ' ' }] })).toBeUndefined()
    expect(nameBesideList('Bookings')).toBeUndefined()
  })
})

const ENTITIES = readAppParts(
  Bun.YAML.parse(`tables:
  - id: 1
    name: clients
    fields:
      - { id: 1, name: company, label: Company, type: single-line-text }
  - id: 2
    name: deals
    fields:
      - { id: 1, name: name, label: Name, type: single-line-text }
      - { id: 2, name: owner, label: Owner, type: user }
`)
).entities

describe('the calls a refusal hands over', () => {
  test('add a kind of thing the app lacks by the name it was said', () => {
    expect(addEntitiesCallWords('Suppliers')).toBe(
      'If it is new, add it first: add_entities {"entities":[{"name":"Suppliers"}]}.'
    )
  })

  test('a page of a kind of thing in an app that tracks nothing: add it first, then the page again', () => {
    expect(addEntitiesFirstWords('Suppliers')).toBe(
      'To show it, add it first with add_entities, as in {"entities":[{"name":"Suppliers","fields":[{"name":"Name","kind":"text"}]}]}, then call add_page again.'
    )
  })

  test('set how a detail the app has works with change', () => {
    expect(changeDetailCallWords('Status', 'Projects')).toBe(
      'To set how it works: change {"thing":"Status","in":"Projects","setting":"default"} (or required, unique, choices).'
    )
  })

  test('name every detail by its kind of thing, the latest added first as suggestions', () => {
    expect(appDetailsOf(ENTITIES)).toEqual({
      words: 'Clients have Company. Deals have Name, Owner.',
      latestFirst: ['Owner', 'Name', 'Company'],
    })
  })

  test('keep each person to their own records through the person detail, when there is one', () => {
    expect(ownRecordsCall(ENTITIES[1]!)).toBe(
      '{"who":"signed-in","if":[{"detail":"Owner","is":"equal-to","value":"me"}]}'
    )
    expect(ownRecordsCall(ENTITIES[0]!)).toBeUndefined()
  })
})

describe('pageWithoutEntityWords', () => {
  test('names the missing argument and, for an app that tracks nothing, the call that makes a kind of thing', () => {
    const words = pageWithoutEntityWords([])
    expect(words).toContain('"entity" is missing')
    expect(words).toContain('tracks nothing yet')
    expect(words).toContain('add_entities, as in {"entities":[{"name":"Rooms"')
    expect(words).not.toContain('a value is missing, too long')
  })

  test('names what the app tracks, and a page call with the first of them', () => {
    const words = pageWithoutEntityWords(['Bookings', 'Rooms'])
    expect(words).toContain('This app tracks "Bookings", "Rooms"')
    expect(words).toContain('{"pattern":"list","entity":"Bookings"}')
    expect(words).not.toContain('add_entities')
  })
})
