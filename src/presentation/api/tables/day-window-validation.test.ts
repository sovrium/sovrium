/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { dayWindowRefusal } from './day-window-validation'
import { validateGroupByParam } from './field-permission-validation'
import type { App } from '@/domain/models/app'
import type { Context } from 'hono'

/**
 * A day window (`?dayField=`, `?days=`, `?dayLimit=`, `?day=`) is judged where
 * a grouping is: each field it names must be one the reader reads unmasked,
 * else the hidden-field 404 a grouping on it gets; then its shape, else a 400.
 */

type Answer = { readonly status: number; readonly body: unknown }

const app = {
  name: 'test-app',
  tables: [
    {
      id: 1,
      name: 'shifts',
      fields: [
        { id: 1, name: 'starts', type: 'datetime' },
        { id: 2, name: 'ends', type: 'datetime' },
        { id: 3, name: 'reviewed_on', type: 'date' },
        { id: 4, name: 'contact', type: 'email' },
        { id: 5, name: 'title', type: 'single-line-text' },
      ],
      permissions: {
        read: 'all',
        fields: [
          { field: 'ends', read: ['admin'] },
          { field: 'reviewed_on', read: ['admin'] },
        ],
      },
      dataProtection: [{ detect: 'email', fields: ['contact'], action: 'mask', revealTo: [] }],
    },
  ],
} as unknown as App

/** The answer `validateGroupByParam` gives a member asking `query` (and `groupBy`). */
const ask = (
  query: Readonly<Record<string, string>>,
  role = 'member',
  groupBy?: string
): Answer | undefined => {
  const answers: Answer[] = []
  const c = {
    req: { query: (name: string) => query[name] },
    json: (body: unknown, status: number) => {
      answers.push({ status, body })
      return { status, body } as unknown as Response
    },
  } as unknown as Context
  validateGroupByParam(groupBy, { app, tableName: 'shifts', userRole: role, userGroups: [], c })
  return answers[0]
}

const WINDOW = { days: '2026-03-02/2026-04-13' }

describe('a day window names only fields the reader reads', () => {
  test('a readable date-time, alone or with a readable end, is answered', () => {
    expect(ask({ ...WINDOW, dayField: 'starts' })).toBeUndefined()
    expect(ask({ ...WINDOW, dayField: 'starts,ends' }, 'admin')).toBeUndefined()
  })

  test('a start she may not read gets the 404 a grouping on it gets, byte for byte', () => {
    const grouped = ask({}, 'member', 'reviewed_on')
    expect(grouped?.status).toBe(404)
    expect(ask({ ...WINDOW, dayField: 'reviewed_on' })).toEqual(grouped)
  })

  test('an end she may not read is refused though the start is readable', () => {
    expect(ask({ ...WINDOW, dayField: 'starts,ends' })).toEqual(ask({}, 'member', 'ends'))
    expect(ask({ ...WINDOW, dayField: 'starts,ends' })?.status).toBe(404)
  })

  test('a field the table does not have is the same 404', () => {
    expect(ask({ ...WINDOW, dayField: 'starts,nope' })).toEqual(ask({}, 'member', 'ends'))
  })

  test('a field she reads masked is refused before its type is judged', () => {
    expect(ask({ ...WINDOW, dayField: 'contact' })?.status).toBe(404)
  })

  test('a window missing its days is one 400, whatever field it names: no answer tells the fields apart', () => {
    const missing = ask({ dayField: 'starts' })
    expect(missing?.status).toBe(400)
    ;['reviewed_on', 'nope', 'contact'].forEach((dayField) => {
      expect(ask({ dayField })).toEqual(missing)
      expect(ask({ dayField, days: 'x' })).toEqual(missing)
    })
  })

  test('a malformed window naming a field she may not read gets the 404, not the shape refusal', () => {
    expect(ask({ dayField: 'reviewed_on', days: '2026-03-02/2026-05-02' })?.status).toBe(404)
    expect(
      ask({ dayField: 'reviewed_on', days: '2026-03-02/2026-03-09', dayLimit: '0' })?.status
    ).toBe(404)
  })
})

/** The status a member's day window on `starts` gets: 200 when it is answered. */
const status = (query: Readonly<Record<string, string>>) =>
  ask({ dayField: 'starts', ...query })?.status ?? 200

describe('a day window has the bounds the server sets', () => {
  test('at most 42 days, real and in order', () => {
    expect(status({ days: '2026-03-02/2026-04-13' })).toBe(200)
    expect(status({ days: '2026-03-02/2026-04-14' })).toBe(400)
    expect(status({ days: '2026-03-02/2026-03-02' })).toBe(400)
    expect(status({ days: '2026-02-30/2026-03-02' })).toBe(400)
  })

  test('at most 100 records a day, a whole number from 1', () => {
    expect(status({ ...WINDOW, dayLimit: '100' })).toBe(200)
    ;['101', '0', '1.5', 'abc'].forEach((dayLimit) =>
      expect(status({ ...WINDOW, dayLimit })).toBe(400)
    )
  })

  test('one day of the window, asked without a per-day limit', () => {
    expect(status({ ...WINDOW, day: '2026-03-10' })).toBe(200)
    expect(status({ ...WINDOW, day: '2026-04-13' })).toBe(400)
    expect(status({ ...WINDOW, day: '2026-03-10', dayLimit: '12' })).toBe(400)
  })

  test('a date or date-time field, at most two', () => {
    expect(status({ ...WINDOW, dayField: 'title' })).toBe(400)
    expect(status({ ...WINDOW, dayField: 'starts,starts,starts' })).toBe(400)
  })
})

/** The refusal a window over `table` gets, as `dayWindowRefusal` answers it. */
const refusalOver = (table: Readonly<Record<string, unknown>>) => {
  const answers: { readonly status: number; readonly body: unknown }[] = []
  const query: Readonly<Record<string, string>> = {
    dayField: 'arrives',
    days: '2026-12-14/2026-12-21',
  }
  const c = {
    req: { query: (name: string) => query[name] },
    json: (body: unknown, status: number) => {
      answers.push({ status, body })
      return { status, body } as unknown as Response
    },
  } as unknown as Context
  const fields = [
    { id: 1, name: 'berth', type: 'single-line-text' },
    { id: 2, name: 'arrives', type: 'datetime' },
  ]
  const tables = [{ id: 1, name: 'bookings', fields, ...table }]
  dayWindowRefusal(c, { name: 'harbour', tables } as unknown as App, 'bookings')
  return answers[0]
}

describe('a day window names its records by id', () => {
  test('a table keyed by a composite key with no id is refused as malformed, naming the id', () => {
    const refused = refusalOver({ primaryKey: { type: 'composite', fields: ['berth', 'arrives'] } })
    expect(refused?.status).toBe(400)
    expect(refused?.body).toMatchObject({ code: 'VALIDATION_ERROR' })
    expect(String((refused?.body as { readonly message?: string }).message)).toMatch(/\bid\b/)
  })

  test('a table with its automatic id, or a composite key naming id, is answered', () => {
    expect(refusalOver({})).toBeUndefined()
    expect(
      refusalOver({ primaryKey: { type: 'composite', fields: ['id', 'berth'] } })
    ).toBeUndefined()
  })
})
