/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readAppParts } from '@/domain/models/app/edit-operation-app-parts-service'
import { findGlossaryEntry, glossaryPlacesFor, renameThroughGlossary } from './glossary-service'
import type { Glossary } from './glossary'

const GLOSSARY: Glossary = [
  {
    term: 'Job',
    meaning: 'A booking of three hours or more',
    table: 'bookings',
    avoid: ['gig'],
  },
  { term: 'Deadline', table: 'invoices', field: 'due_date' },
  { term: 'Board', page: 'bookings' },
  { term: 'Head of team', role: 'manager' },
  { term: 'Quiet week', meaning: 'A week with fewer than five jobs' },
]

const PARTS = readAppParts({
  tables: [
    { id: 1, name: 'bookings', label: 'Booking', fields: [{ id: 1, name: 'title' }] },
    { id: 2, name: 'invoices', fields: [{ id: 1, name: 'due_date', label: 'Due date' }] },
  ],
  pages: [
    {
      name: 'bookings',
      path: '/bookings',
      components: [{ type: 'table', dataSource: { table: 'bookings' } }],
    },
  ],
})

describe('findGlossaryEntry', () => {
  test('finds a term in any letter case and number', () => {
    expect(findGlossaryEntry(GLOSSARY, 'jobs')?.entry.term).toBe('Job')
    expect(findGlossaryEntry(GLOSSARY, 'HEAD OF TEAM')?.entry.term).toBe('Head of team')
  })

  test('finds an entry by a word the business avoids, saying which', () => {
    const match = findGlossaryEntry(GLOSSARY, 'Gigs')
    expect(match?.entry.term).toBe('Job')
    expect(match?.avoided).toBe('gig')
  })

  test('finds nothing for a word the glossary does not hold, or no glossary', () => {
    expect(findGlossaryEntry(GLOSSARY, 'rooms')).toBeUndefined()
    expect(findGlossaryEntry(undefined, 'jobs')).toBeUndefined()
  })
})

describe('glossaryPlacesFor', () => {
  test('answers a term for a table with the table, in the person word and its meaning', () => {
    const found = glossaryPlacesFor(PARTS, GLOSSARY, 'jobs')
    expect(found?.places).toMatchObject([{ kind: 'entity', name: 'Bookings', showMe: '/bookings' }])
    expect(found?.lead).toBe('Job is your word for Bookings: A booking of three hours or more.')
  })

  test('says the avoided word is not the business word', () => {
    expect(glossaryPlacesFor(PARTS, GLOSSARY, 'gig')?.lead).toContain('it says Job')
  })

  test('answers a term for a field with that detail', () => {
    expect(glossaryPlacesFor(PARTS, GLOSSARY, 'deadline')?.places).toEqual([
      { kind: 'field', name: 'Due date', entity: 'Invoices' },
    ])
  })

  test('answers a term for a page with the page', () => {
    expect(glossaryPlacesFor(PARTS, GLOSSARY, 'board')?.places).toEqual([
      { kind: 'page', name: 'Bookings', showMe: '/bookings' },
    ])
  })

  test('answers a role with no place, naming the role', () => {
    const found = glossaryPlacesFor(PARTS, GLOSSARY, 'head of team')
    expect(found?.places).toEqual([])
    expect(found?.lead).toContain('the manager role')
  })

  test('answers a word for nothing with its meaning and no place', () => {
    const found = glossaryPlacesFor(PARTS, GLOSSARY, 'quiet week')
    expect(found?.places).toEqual([])
    expect(found?.lead).toContain('A week with fewer than five jobs.')
  })

  test('answers nothing for an entry naming a table the app no longer has', () => {
    expect(glossaryPlacesFor(PARTS, [{ term: 'Room', table: 'rooms' }], 'room')).toBeUndefined()
  })
})

describe('renameThroughGlossary', () => {
  test('turns a term for a table into its stored name', () => {
    expect(renameThroughGlossary(PARTS, GLOSSARY, { from: 'jobs', to: 'Missions' })).toEqual({
      from: 'bookings',
      to: 'Missions',
    })
  })

  test('turns a term for a field into its stored name, within its table', () => {
    expect(renameThroughGlossary(PARTS, GLOSSARY, { from: 'deadline', to: 'Pay by' })).toEqual({
      from: 'due_date',
      to: 'Pay by',
      in: 'invoices',
    })
  })

  test('reads in through the glossary too', () => {
    expect(
      renameThroughGlossary(PARTS, GLOSSARY, { from: 'title', to: 'Name', in: 'jobs' })
    ).toEqual({ from: 'title', to: 'Name', in: 'bookings' })
  })

  test('leaves a name the app has, and a word it cannot rename, as they are', () => {
    const own = { from: 'Bookings', to: 'Sessions' }
    expect(renameThroughGlossary(PARTS, [{ term: 'Bookings', table: 'invoices' }], own)).toEqual(
      own
    )
    const role = { from: 'head of team', to: 'Lead' }
    expect(renameThroughGlossary(PARTS, GLOSSARY, role)).toEqual(role)
  })
})
