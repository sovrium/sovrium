/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { collapseRepeatedKeys, normalizeFormUpdateFields } from './form-update-fields'
import type { Table } from '@/domain/models/app'

const posts = {
  fields: [
    { id: 1, name: 'title', type: 'single-line-text' },
    {
      id: 2,
      name: 'tags',
      type: 'relationship',
      relatedTable: 'tags',
      relationType: 'many-to-many',
    },
  ],
} as unknown as Pick<Table, 'fields'>

describe('normalizeFormUpdateFields — a link list left as it was loaded', () => {
  test('a list still naming its loaded ids, in another order, is left out of the write', () => {
    const fields = normalizeFormUpdateFields(posts, {
      title: 'Revised',
      tags: '["3","1","2"]',
      '_loaded:tags': '["1","2","3"]',
    })
    expect(fields).toEqual({ title: 'Revised' })
  })

  test('a list that differs from its loaded ids is written whole', () => {
    const fields = normalizeFormUpdateFields(posts, {
      title: 'Revised',
      tags: '["1","3"]',
      '_loaded:tags': '["1","2","3"]',
    })
    expect(fields).toEqual({ title: 'Revised', tags: ['1', '3'] })
  })

  test('a list posted with no loaded mark is written as before', () => {
    const fields = normalizeFormUpdateFields(posts, { title: 'Revised', tags: '["1","2"]' })
    expect(fields).toEqual({ title: 'Revised', tags: ['1', '2'] })
  })

  test('a list on a record that had no links is written once it names one', () => {
    const fields = normalizeFormUpdateFields(posts, { tags: '["4"]', '_loaded:tags': '' })
    expect(fields).toEqual({ tags: ['4'] })
  })

  test('every loaded mark is stripped, even one naming no declared field', () => {
    const fields = normalizeFormUpdateFields(posts, {
      title: 'Revised',
      '_loaded:tags': '["1"]',
      '_loaded:owner': '["9"]',
    })
    expect(fields).toEqual({ title: 'Revised' })
  })

  test('a cleared list is still cleared, whatever its loaded mark says', () => {
    const fields = normalizeFormUpdateFields(posts, {
      tags: '',
      tags__clear: '1',
      '_loaded:tags': '["1","2"]',
    })
    expect(fields).toEqual({ tags: null })
  })

  test('a column named like the old suffix mark keeps its edit', () => {
    const named = {
      fields: [...posts.fields, { id: 3, name: 'tags__loaded', type: 'single-line-text' }],
    } as unknown as Pick<Table, 'fields'>
    const fields = normalizeFormUpdateFields(named, {
      tags: '["1"]',
      tags__loaded: 'kept',
      '_loaded:tags': '["1"]',
    })
    expect(fields).toEqual({ tags__loaded: 'kept' })
  })

  test('a mark can only leave a list out, never add or empty one', () => {
    const fields = normalizeFormUpdateFields(posts, { title: 'Revised', '_loaded:tags': '[]' })
    expect(fields).toEqual({ title: 'Revised' })
  })
})

/**
 * The clear mark is the `_clear:<field>` prefix, not the `<field>__clear`
 * suffix: a field name may end in `__clear`, so the suffix could be a column's
 * own name, while no field name starts with an underscore or holds a colon.
 */
const visits = {
  fields: [
    { id: 1, name: 'title', type: 'single-line-text' },
    { id: 2, name: 'review_on', type: 'date' },
    { id: 3, name: 'review_on__clear', type: 'single-line-text' },
    { id: 4, name: 'priority', type: 'single-select', options: ['High', 'Low'] },
  ],
} as unknown as Pick<Table, 'fields'>

describe('normalizeFormUpdateFields — the clear mark', () => {
  test('`_clear:<field>` clears the field it names', () => {
    const fields = normalizeFormUpdateFields(visits, {
      title: 'Boiler service',
      review_on: '',
      '_clear:review_on': '1',
    })
    expect(fields).toEqual({ title: 'Boiler service', review_on: null })
  })

  test('a column named `<field>__clear` is written as a value, and clears nothing', () => {
    const fields = normalizeFormUpdateFields(visits, {
      review_on: '',
      review_on__clear: 'Client asked to wait',
    })
    expect(fields).toEqual({ review_on__clear: 'Client asked to wait' })
  })

  test('the old `<field>__clear` still clears a field when no column holds that name', () => {
    const fields = normalizeFormUpdateFields(visits, { priority: '', priority__clear: '1' })
    expect(fields).toEqual({ priority: null })
  })

  test('every `_clear:*` mark is stripped, even one naming no declared field', () => {
    const fields = normalizeFormUpdateFields(visits, {
      title: 'Boiler service',
      '_clear:owner': '1',
    })
    expect(fields).toEqual({ title: 'Boiler service' })
  })

  test('a `_clear:` mark posted empty clears nothing, and is stripped', () => {
    const fields = normalizeFormUpdateFields(visits, {
      title: 'Boiler service',
      '_clear:priority': '',
    })
    expect(fields).toEqual({ title: 'Boiler service' })
  })

  test('a mark naming no declared field — empty, nested, colon, system column — clears nothing', () => {
    const fields = normalizeFormUpdateFields(visits, {
      title: 'Boiler service',
      '_clear:': '1',
      '_clear:_clear:title': '1',
      '_clear:title:x': '1',
      '_clear:id': '1',
      '_clear:created_at': '1',
      '_clear:updated_by': '1',
      __clear: '1',
      id__clear: '1',
      created_at__clear: '1',
    })
    expect(fields).toEqual({ title: 'Boiler service' })
  })

  test('a mark posted as a file clears nothing, and is stripped', () => {
    const fields = normalizeFormUpdateFields(visits, {
      title: 'Boiler service',
      '_clear:priority': new File(['1'], 'mark.txt'),
    })
    expect(fields).toEqual({ title: 'Boiler service' })
  })

  test('`_clear:<field>__clear` clears the column of that name', () => {
    const fields = normalizeFormUpdateFields(visits, { '_clear:review_on__clear': '1' })
    expect(fields).toEqual({ review_on__clear: null })
  })
})

const prospects = {
  fields: [
    { id: 1, name: 'name', type: 'single-line-text' },
    { id: 2, name: 'tags', type: 'multi-select', options: ['hot', 'no_code', 'cold'] },
  ],
} as unknown as Pick<Table, 'fields'>

describe('a form body posting a key once per value', () => {
  test('a multi-select keeps every value it was posted with', () => {
    const body = collapseRepeatedKeys(prospects, { name: 'Atelier Brun', tags: ['hot', 'cold'] })
    expect(normalizeFormUpdateFields(prospects, body)).toEqual({
      name: 'Atelier Brun',
      tags: ['hot', 'cold'],
    })
  })

  test('any other repeated key keeps its last value, as before', () => {
    const body = collapseRepeatedKeys(prospects, { name: ['Old', 'New'], _redirect: ['/a', '/b'] })
    expect(body).toEqual({ name: 'New', _redirect: '/b' })
  })

  test('a list posted only with empty entries is left untouched', () => {
    expect(normalizeFormUpdateFields(prospects, { tags: ['', ' '] })).toEqual({})
  })

  test('the JSON list a hydrated form holds still reads as the list', () => {
    expect(normalizeFormUpdateFields(prospects, { tags: '["hot","no_code"]' })).toEqual({
      tags: ['hot', 'no_code'],
    })
  })
})

describe('normalizeFormUpdateFields — the line ends of a multi-line box', () => {
  const visits = {
    fields: [
      { id: 1, name: 'findings', type: 'long-text' },
      { id: 2, name: 'access_notes', type: 'single-line-text' },
    ],
  } as unknown as Pick<Table, 'fields'>

  test('the CRLF a browser posts a textarea with is stored as the LF it was read with', () => {
    expect(
      normalizeFormUpdateFields(visits, {
        findings: 'Handrail loose.\r\nLight flickers.\r\nNo other defects.',
        access_notes: 'Keys at the lodge.\r\nCode 4821.',
      })
    ).toEqual({
      findings: 'Handrail loose.\nLight flickers.\nNo other defects.',
      access_notes: 'Keys at the lodge.\nCode 4821.',
    })
  })

  test('a value already holding LF line ends is written as it is', () => {
    expect(normalizeFormUpdateFields(visits, { findings: 'One.\nTwo.' })).toEqual({
      findings: 'One.\nTwo.',
    })
  })
})

const apps = {
  fields: [
    { id: 1, name: 'client_id', type: 'single-line-text' },
    { id: 2, name: 'client_secret', type: 'single-line-text', writeOnly: true },
  ],
} as unknown as Pick<Table, 'fields'>

describe('normalizeFormUpdateFields — a write-only field', () => {
  test('an empty value keeps the stored one, where any other text field is emptied', () => {
    expect(normalizeFormUpdateFields(apps, { client_id: '', client_secret: '' })).toEqual({
      client_id: '',
    })
  })

  test('a clear mark keeps the stored value too', () => {
    expect(
      normalizeFormUpdateFields(apps, { client_secret: '', '_clear:client_secret': '1' })
    ).toEqual({})
  })

  test('a typed value replaces it', () => {
    expect(normalizeFormUpdateFields(apps, { client_secret: 'cs_new' })).toEqual({
      client_secret: 'cs_new',
    })
  })
})

describe('normalizeFormUpdateFields — a date and time posted without a script', () => {
  const bookings = {
    fields: [
      { id: 1, name: 'starts_at', type: 'datetime' },
      { id: 2, name: 'ends_at', type: 'datetime', timeZone: 'Australia/Sydney' },
      { id: 3, name: 'due_at', type: 'datetime', timeZone: 'local' },
    ],
  } as unknown as Pick<Table, 'fields'>

  test('a reading is the instant it names on the column zone, else the operator zone', () => {
    expect(
      normalizeFormUpdateFields(
        bookings,
        { starts_at: '2026-07-10T10:00', ends_at: '2026-07-10T20:00', due_at: '2026-07-10T10:00' },
        'Europe/Paris'
      )
    ).toEqual({
      starts_at: '2026-07-10T08:00:00.000Z',
      ends_at: '2026-07-10T10:00:00.000Z',
      due_at: '2026-07-10T08:00:00.000Z',
    })
  })

  test('a value naming its own zone is taken as it is, and an empty one is untouched', () => {
    expect(
      normalizeFormUpdateFields(
        bookings,
        { starts_at: '2026-07-10T08:00:00.000Z', ends_at: '2026-07-10T20:00+10:00', due_at: '' },
        'Europe/Paris'
      )
    ).toEqual({ starts_at: '2026-07-10T08:00:00.000Z', ends_at: '2026-07-10T20:00+10:00' })
  })
})
