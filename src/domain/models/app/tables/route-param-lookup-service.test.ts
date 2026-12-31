/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isAdminRole } from '@/domain/models/app/auth/permission-evaluation'
import { columnReadableBy, routeParamLookupOf } from './route-param-lookup-service'

/** A reader who reads every column. */
const everyColumn = (): boolean => true

/** A reader who may read every column but `slug`. */
const withheld = (field: string): boolean => field !== 'slug'

/** The row a segment names for the reader who may not read `slug`. */
const lookup = (param: string, value: string) =>
  routeParamLookupOf(authors, { param, value }, { scopeTables: undefined, readable: withheld })

/** A signed-in reader holding `role`. */
const reader = (role: string) => ({
  userId: `u-${role}`,
  role,
  groups: [],
  accessRoles: [],
  isUnrestricted: isAdminRole(role),
})

const authors = {
  name: 'authors',
  fields: [
    { name: 'name', type: 'single-line-text' },
    { name: 'slug', type: 'single-line-text' },
    { name: 'year', type: 'integer' },
    { name: 'score', type: 'decimal' },
    { name: 'stars', type: 'rating' },
    { name: 'done', type: 'progress' },
    { name: 'spent', type: 'duration' },
    { name: 'born', type: 'date' },
    { name: 'met_at', type: 'datetime' },
    { name: 'opens', type: 'time' },
    { name: 'active', type: 'checkbox' },
    { name: 'meta', type: 'json' },
    { name: 'place', type: 'geolocation' },
    { name: 'tags', type: 'multi-select' },
    { name: 'photo', type: 'single-attachment' },
    { name: 'files', type: 'multiple-attachments' },
    { name: 'sign', type: 'signature' },
    { name: 'summary', type: 'ai-summary' },
  ],
}

/** Whether the segment `value` of the parameter `param` names a row at all. */
const matches = (param: string, value: string): boolean =>
  routeParamLookupOf(
    authors,
    { param: param, value: value },
    { scopeTables: undefined, readable: everyColumn }
  ) !== undefined

describe('routeParamLookupOf', () => {
  test('a parameter named after a declared column matches that column', () => {
    expect(
      routeParamLookupOf(
        authors,
        { param: 'slug', value: 'mary-shelley' },
        { scopeTables: undefined, readable: everyColumn }
      )
    ).toEqual({
      field: 'slug',
      value: 'mary-shelley',
    })
  })

  test('a parameter naming no column matches the record id', () => {
    expect(
      routeParamLookupOf(
        authors,
        { param: 'author', value: '2' },
        { scopeTables: undefined, readable: everyColumn }
      )
    ).toEqual({
      field: 'id',
      value: '2',
    })
    expect(
      routeParamLookupOf(
        authors,
        { param: 'id', value: '7' },
        { scopeTables: undefined, readable: everyColumn }
      )
    ).toEqual({ field: 'id', value: '7' })
  })

  test('a value no serial id can hold names no record', () => {
    expect(
      routeParamLookupOf(
        authors,
        { param: 'author', value: 'abc' },
        { scopeTables: undefined, readable: everyColumn }
      )
    ).toBeUndefined()
    expect(
      routeParamLookupOf(
        authors,
        { param: 'id', value: '1.5' },
        { scopeTables: undefined, readable: everyColumn }
      )
    ).toBeUndefined()
    expect(
      routeParamLookupOf(
        authors,
        { param: 'id', value: '99999999999' },
        { scopeTables: undefined, readable: everyColumn }
      )
    ).toBeUndefined()
  })

  test('a uuid-keyed table takes a uuid and refuses anything else', () => {
    const keyed = { ...authors, primaryKey: { type: 'uuid' } }
    const uuid = '3f2504e0-4f89-11d3-9a0c-0305e82c3301'
    expect(
      routeParamLookupOf(
        keyed,
        { param: 'author', value: uuid },
        { scopeTables: undefined, readable: everyColumn }
      )
    ).toEqual({
      field: 'id',
      value: uuid,
    })
    expect(
      routeParamLookupOf(
        keyed,
        { param: 'author', value: '12' },
        { scopeTables: undefined, readable: everyColumn }
      )
    ).toBeUndefined()
  })

  test('a scope table keyed by text takes any value', () => {
    expect(
      routeParamLookupOf(
        authors,
        { param: 'author', value: 'a1b2' },
        { scopeTables: ['authors'], readable: everyColumn }
      )
    ).toEqual({
      field: 'id',
      value: 'a1b2',
    })
  })

  test('a number column refuses a value that is not a number', () => {
    expect(
      routeParamLookupOf(
        authors,
        { param: 'year', value: '1818' },
        { scopeTables: undefined, readable: everyColumn }
      )
    ).toEqual({
      field: 'year',
      value: '1818',
    })
    expect(
      routeParamLookupOf(
        authors,
        { param: 'year', value: 'later' },
        { scopeTables: undefined, readable: everyColumn }
      )
    ).toBeUndefined()
    expect(
      routeParamLookupOf(
        authors,
        { param: 'year', value: '18.5' },
        { scopeTables: undefined, readable: everyColumn }
      )
    ).toBeUndefined()
    expect(
      routeParamLookupOf(
        authors,
        { param: 'score', value: '4.5' },
        { scopeTables: undefined, readable: everyColumn }
      )
    ).toEqual({
      field: 'score',
      value: '4.5',
    })
    expect(
      routeParamLookupOf(
        authors,
        { param: 'score', value: 'high' },
        { scopeTables: undefined, readable: everyColumn }
      )
    ).toBeUndefined()
  })

  test('a whole-number column takes a 32-bit integer and nothing past it', () => {
    for (const param of ['year', 'stars', 'done', 'spent']) {
      expect(matches(param, '42')).toBe(true)
      expect(matches(param, '-2147483648')).toBe(true)
      expect(matches(param, '2147483647')).toBe(true)
      expect(matches(param, '2147483648')).toBe(false)
      expect(matches(param, '99999999999')).toBe(false)
      expect(matches(param, '4.5')).toBe(false)
    }
  })

  test('a date column takes a real calendar day only', () => {
    expect(matches('born', '2026-03-14')).toBe(true)
    expect(matches('born', '2024-02-29')).toBe(true)
    expect(matches('born', '2026-02-29')).toBe(false)
    expect(matches('born', '2026-02-30')).toBe(false)
    expect(matches('born', '2026-13-01')).toBe(false)
    expect(matches('born', 'garbage')).toBe(false)
  })

  test('a date-time column takes an ISO date-time on a real day', () => {
    expect(matches('met_at', '2026-03-14')).toBe(true)
    expect(matches('met_at', '2026-03-14T09:30:00Z')).toBe(true)
    expect(matches('met_at', '2026-03-14T09:30:00.250+02:00')).toBe(true)
    expect(matches('met_at', '2026-02-30T09:30:00Z')).toBe(false)
    expect(matches('met_at', '2026-03-14T25:00:00Z')).toBe(false)
    expect(matches('met_at', 'yesterday')).toBe(false)
  })

  test('a time column takes a time of day in range', () => {
    expect(matches('opens', '09:30')).toBe(true)
    expect(matches('opens', '23:59:59')).toBe(true)
    expect(matches('opens', '24:00')).toBe(false)
    expect(matches('opens', '09:60')).toBe(false)
    expect(matches('opens', 'noon')).toBe(false)
  })

  test('a checkbox column takes a yes-or-no spelling, compared as 1 or 0', () => {
    expect(
      routeParamLookupOf(
        authors,
        { param: 'active', value: 'true' },
        { scopeTables: undefined, readable: everyColumn }
      )
    ).toEqual({
      field: 'active',
      value: '1',
    })
    expect(
      routeParamLookupOf(
        authors,
        { param: 'active', value: 'f' },
        { scopeTables: undefined, readable: everyColumn }
      )
    ).toEqual({
      field: 'active',
      value: '0',
    })
    expect(matches('active', 'maybe')).toBe(false)
  })

  test('a list, document, file or AI column matches no segment', () => {
    for (const param of ['meta', 'place', 'tags', 'photo', 'files', 'sign', 'summary']) {
      expect(matches(param, 'anything')).toBe(false)
    }
  })

  test('a column the reader may not read names no record, whatever its value', () => {
    expect(lookup('slug', 'mary-shelley')).toBeUndefined()
    expect(lookup('slug', 'nobody')).toBeUndefined()
    expect(lookup('year', '1818')).toEqual({ field: 'year', value: '1818' })
    // A segment naming the id is unchanged: every reader of a record reads its id.
    expect(lookup('author', '2')).toEqual({ field: 'id', value: '2' })
  })
})

describe('columnReadableBy', () => {
  const app = {
    name: 'staff',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'people',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' },
          { id: 2, name: 'email', type: 'email' },
        ],
        permissions: {
          read: 'authenticated',
          fields: [
            { field: 'name', read: 'authenticated' },
            { field: 'email', read: ['admin'] },
          ],
        },
      },
    ],
  } as unknown as Parameters<typeof columnReadableBy>[0]

  test('a member reads the open column and not the one kept for admins', () => {
    const readable = columnReadableBy(app, 'people', reader('member'))
    expect(readable('name')).toBe(true)
    expect(readable('email')).toBe(false)
  })

  test('an admin reads both', () => {
    const readable = columnReadableBy(app, 'people', reader('admin'))
    expect(readable('email')).toBe(true)
  })

  test('a signed-out visitor reads nothing of a table she may not read', () => {
    expect(columnReadableBy(app, 'people', undefined)('name')).toBe(false)
  })
})

describe('columnReadableBy on a masked field', () => {
  const app = {
    name: 'directory',
    auth: {
      strategies: [{ type: 'emailAndPassword' }],
      roles: [{ name: 'billing', level: 50 }],
    },
    tables: [
      {
        id: 1,
        name: 'customers',
        fields: [
          { id: 1, name: 'company', type: 'single-line-text' },
          { id: 2, name: 'card', type: 'single-line-text' },
        ],
        permissions: { read: 'all' },
        dataProtection: [
          { detect: 'card-number', fields: ['card'], action: 'mask', revealTo: ['billing'] },
        ],
      },
    ],
  } as unknown as Parameters<typeof columnReadableBy>[0]

  test('a reader the mask hides the card from compares no route segment with it', () => {
    const readable = columnReadableBy(app, 'customers', undefined)
    expect(readable('company')).toBe(true)
    expect(readable('card')).toBe(false)
  })

  test('a reader the rule reveals the card to compares it', () => {
    expect(columnReadableBy(app, 'customers', reader('billing'))('card')).toBe(true)
  })
})
