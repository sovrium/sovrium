/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, describe, expect, setSystemTime, test } from 'bun:test'
import {
  cleanRichTextCell,
  cleanStoredRichTextRow,
  transformRecord,
  transformRecords,
} from './record-transformer-service'
import type { App } from '@/domain/models/app'

const app = {
  name: 'clock',
  tables: [
    {
      id: 1,
      name: 'events',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'starts', type: 'datetime' },
        { id: 3, name: 'seats', type: 'integer' },
      ],
    },
  ],
} as unknown as App

const row = {
  id: 7,
  title: 'Launch',
  starts: '2026-01-15T12:30:00.000Z',
  seats: '12',
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-02T00:00:00.000Z',
  created_by: 'u1',
}

describe('transformRecord', () => {
  test('nests user fields under `fields` and keeps system fields at the root', () => {
    const record = transformRecord(row, { app, tableName: 'events' })
    expect(record.id).toBe('7')
    expect(record.createdAt).toBe('2026-01-01T00:00:00.000Z')
    expect(record.updatedAt).toBe('2026-01-02T00:00:00.000Z')
    expect(record.createdBy).toBe('u1')
    expect(record.fields['title']).toBe('Launch')
    expect(record.fields['seats']).toBe(12)
    expect(record.fields).not.toHaveProperty('created_at')
  })

  test('a deletion timestamp rides in `fields` only when it holds a value', () => {
    expect(transformRecord({ ...row, deleted_at: null }).fields).not.toHaveProperty('deleted_at')
    expect(
      transformRecord({ ...row, deleted_at: '2026-01-03T00:00:00.000Z' }).fields['deleted_at']
    ).toBe('2026-01-03T00:00:00.000Z')
  })

  test('a display read renders a zone-less date in the operator timezone handed in', () => {
    const record = transformRecord(row, {
      app,
      tableName: 'events',
      format: 'display',
      operatorTimezone: 'Europe/Paris',
    })
    expect(record.fields['starts']).toMatchObject({
      displayValue: '1/15/2026 13:30',
      displayTimezone: 'Europe/Paris',
    })
  })

  test("the request's zone wins over the operator timezone", () => {
    const record = transformRecord(row, {
      app,
      tableName: 'events',
      format: 'display',
      timezone: 'UTC',
      operatorTimezone: 'Europe/Paris',
    })
    expect(record.fields['starts']).toMatchObject({ displayTimezone: 'UTC' })
  })

  test('no operator timezone reads as the variable unset: UTC', () => {
    const record = transformRecord(row, { app, tableName: 'events', format: 'display' })
    expect(record.fields['starts']).toMatchObject({
      displayValue: '1/15/2026 12:30',
      displayTimezone: 'UTC',
    })
  })
})

describe('a stamp the engine cannot read', () => {
  afterEach(() => {
    setSystemTime()
  })

  const unreadable: ReadonlyArray<readonly [string, unknown]> = [
    ['empty text', ''],
    ['null', null],
    ['absent', undefined],
    ['free text', 'sometime last spring'],
    ['a word with a T in it', 'Tuesday'],
    ['a number', 1_700_000_000],
    ['an object', {}],
    ['an invalid date', new Date('not a date')],
  ]

  test.each(unreadable)('a createdAt of %s answers null', (_label, stamp) => {
    const record = transformRecord({ ...row, created_at: stamp })
    expect(record.createdAt).toBeNull()
    expect(record.updatedAt).toBe('2026-01-02T00:00:00.000Z')
  })

  test.each(unreadable)('an updatedAt of %s answers null', (_label, stamp) => {
    const record = transformRecord({ ...row, updated_at: stamp })
    expect(record.updatedAt).toBeNull()
    expect(record.createdAt).toBe('2026-01-01T00:00:00.000Z')
  })

  test('a Date answers its instant', () => {
    const record = transformRecord({ ...row, created_at: new Date('2026-10-02T08:30:00Z') })
    expect(record.createdAt).toBe('2026-10-02T08:30:00.000Z')
  })

  test("SQLite's bare stamp is read as UTC", () => {
    const record = transformRecord({ ...row, created_at: '2026-10-02 08:30:00' })
    expect(record.createdAt).toBe('2026-10-02T08:30:00.000Z')
  })

  test('an ISO 8601 stamp passes through unchanged', () => {
    const record = transformRecord({ ...row, created_at: '2026-10-02T08:30:00.000Z' })
    expect(record.createdAt).toBe('2026-10-02T08:30:00.000Z')
  })

  test('the answer does not depend on the clock', () => {
    const blank = { ...row, created_at: '', updated_at: undefined }
    setSystemTime(new Date('2020-01-01T00:00:00Z'))
    const first = transformRecord(blank)
    setSystemTime(new Date('2030-06-15T12:00:00Z'))
    const second = transformRecord(blank)
    expect([first.createdAt, first.updatedAt]).toEqual([null, null])
    expect([second.createdAt, second.updatedAt]).toEqual([first.createdAt, first.updatedAt])
  })
})

describe('transformRecords', () => {
  test('transforms each record with the same options', () => {
    expect(transformRecords([row, { ...row, id: 8 }]).map((record) => record.id)).toEqual([
      '7',
      '8',
    ])
  })
})

describe('the hand-colour column in a realtime notice', () => {
  test("a notice's record, read from the stored row, carries neither the column nor the colours", () => {
    const row = { id: 7, line: 'Venue', _cell_colors: '{"line":"#fde68a"}' }
    const notice = transformRecord(row)
    expect(JSON.stringify(notice)).not.toContain('cell_colors')
    expect(JSON.stringify(notice)).not.toContain('cellColors')
    expect(JSON.stringify(notice)).not.toContain('#fde68a')
  })
})

describe('a rich-text cell as every read serves it', () => {
  const notesApp = {
    name: 'meetings',
    tables: [
      {
        id: 1,
        name: 'meeting_notes',
        fields: [
          { id: 1, name: 'notes', type: 'rich-text' },
          { id: 2, name: 'transcript', type: 'long-text' },
        ],
      },
    ],
  } as unknown as App
  const read = (fields: Record<string, unknown>) =>
    transformRecord({ id: 1, ...fields }, { app: notesApp, tableName: 'meeting_notes' }).fields

  test('drops a script and its text', () => {
    expect(read({ notes: '<p>Kept</p><script>steal()</script>' })['notes']).toBe('<p>Kept</p>')
  })

  test('drops an event attribute from an image', () => {
    const served = String(
      read({ notes: '<img src="https://a.example/x.png" onerror="steal()">' })['notes']
    )
    expect(served).not.toContain('onerror')
    expect(served).toContain('src="https://a.example/x.png"')
  })

  test('drops a javascript link address and keeps its text', () => {
    const served = String(read({ notes: '<a href="javascript:steal()">open</a>' })['notes'])
    expect(served).not.toContain('javascript:')
    expect(served).toContain('open')
  })

  test('drops an iframe', () => {
    expect(read({ notes: '<p>a</p><iframe src="https://evil.example"></iframe>' })['notes']).toBe(
      '<p>a</p>'
    )
  })

  test('drops a style attribute', () => {
    expect(read({ notes: '<p style="background:url(x)">a</p>' })['notes']).toBe('<p>a</p>')
  })

  test('drops an SVG carrying a script', () => {
    const served = String(read({ notes: '<svg><script>steal()</script></svg><p>a</p>' })['notes'])
    expect(served).not.toContain('script')
    expect(served).not.toContain('svg')
  })

  test('keeps clean formatting byte for byte', () => {
    const clean =
      '<p><strong>Decisions</strong></p><ul><li>Ship it</li></ul><a href="https://a.example" rel="noopener noreferrer nofollow">x</a>'
    expect(read({ notes: clean })['notes']).toBe(clean)
  })

  test('leaves a long text untouched, angle brackets included', () => {
    expect(read({ transcript: 'Nadia: 3 < 5\nLeo: <b>' })['transcript']).toBe(
      'Nadia: 3 < 5\nLeo: <b>'
    )
  })

  test('serves a value holding no tag as stored', () => {
    expect(cleanRichTextCell('Plain words &amp; a > sign')).toBe('Plain words &amp; a > sign')
  })

  test('cleans each language of a translated cell, and leaves an empty one', () => {
    expect(cleanRichTextCell({ en: '<p>a</p><script>x</script>', fr: '<p>b</p>' })).toEqual({
      en: '<p>a</p>',
      fr: '<p>b</p>',
    })
    expect(cleanRichTextCell(null)).toBeNull()
  })
})

describe('cleanStoredRichTextRow', () => {
  const app = {
    name: 'wiki',
    tables: [
      {
        id: 1,
        name: 'pages',
        fields: [
          { id: 1, name: 'body', type: 'rich-text' },
          { id: 3, name: 'raw', type: 'long-text' },
        ],
      },
    ],
  } as unknown as App
  const scope = { app, tableName: 'pages' }

  test('cleans the rich text of a stored row and leaves every other column as stored', () => {
    const row = { id: 7, body: '<p>a</p><script>x()</script>', raw: '<script>kept</script>' }
    expect(cleanStoredRichTextRow(row, scope)).toEqual({
      id: 7,
      body: '<p>a</p>',
      raw: '<script>kept</script>',
    })
  })

  test('hands back a row without rich text as it came', () => {
    const row = { id: 1, raw: 'x' }
    expect(cleanStoredRichTextRow(row, scope)).toBe(row)
  })
})
