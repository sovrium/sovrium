/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { withRenderEnv } from '@/presentation/render/page/render-env'
import {
  hostRecordTableOf,
  prefillColumnsOf,
  resolveRecordPrefillMap,
} from './record-prefill-resolver'

/** 21:00 UTC on the 24th: 09:00 on the 25th in Auckland, 14:00 on the 24th in Los Angeles. */
const VISIT_AT = '2026-09-24T21:00:00.000Z'

const inZone = <T>(zone: string, run: () => T): T =>
  withRenderEnv({ SOVRIUM_TIMEZONE: zone } as never, run)

const columns = {
  visit_day: { type: 'date' },
  visit_day_timed: { type: 'date', includeTime: true },
  visit_day_tokyo: { type: 'date', timeZone: 'Asia/Tokyo' },
  seen: { type: 'datetime' },
}

const prefill = {
  prefill: {
    visit_day: '$record.visited_at',
    visit_day_timed: '$record.visited_at',
    visit_day_tokyo: '$record.visited_at',
    seen: '$record.visited_at',
  },
}

describe('a $record instant prefilled into a date field', () => {
  test('takes its day in the instance zone, read as a Date or as text', () => {
    for (const visited_at of [new Date(VISIT_AT), VISIT_AT]) {
      expect(
        inZone('Pacific/Auckland', () =>
          resolveRecordPrefillMap(prefill, { visited_at }, { columns })
        )
      ).toEqual({
        visit_day: '2026-09-25',
        visit_day_timed: '2026-09-25',
        visit_day_tokyo: '2026-09-25',
        seen: VISIT_AT,
      })
    }
  })

  test("west of UTC it is the earlier day, unless the field's own zone says otherwise", () => {
    expect(
      inZone('America/Los_Angeles', () =>
        resolveRecordPrefillMap(prefill, { visited_at: new Date(VISIT_AT) }, { columns })
      )
    ).toMatchObject({ visit_day: '2026-09-24', visit_day_tokyo: '2026-09-25' })
  })

  test('a day read from a date column stays that day in every zone', () => {
    const dayPrefill = { prefill: { visit_day: '$record.planned_on' } }
    const sourceColumns = { planned_on: { type: 'date' } }
    for (const zone of ['America/Los_Angeles', 'Pacific/Auckland']) {
      expect(
        inZone(zone, () =>
          resolveRecordPrefillMap(
            dayPrefill,
            { planned_on: new Date('2026-12-10T00:00:00.000Z') },
            { columns, sourceColumns }
          )
        )
      ).toEqual({ visit_day: '2026-12-10' })
      expect(
        inZone(zone, () =>
          resolveRecordPrefillMap(dayPrefill, { planned_on: '2026-12-10' }, { columns })
        )
      ).toEqual({ visit_day: '2026-12-10' })
      // An instant an older SQLite row holds in its date column: the day it opens with.
      expect(
        inZone(zone, () =>
          resolveRecordPrefillMap(
            dayPrefill,
            { planned_on: '2026-12-10T22:30:00.000Z' },
            { columns, sourceColumns }
          )
        )
      ).toEqual({ visit_day: '2026-12-10' })
    }
  })

  test('a stamp with no offset is read as UTC, whatever the host zone', () => {
    expect(
      inZone('Pacific/Auckland', () =>
        resolveRecordPrefillMap(prefill, { visited_at: '2026-09-24 21:00:00' }, { columns })
      )
    ).toMatchObject({ visit_day: '2026-09-25', visit_day_tokyo: '2026-09-25' })
    expect(
      inZone('America/Los_Angeles', () =>
        resolveRecordPrefillMap(prefill, { visited_at: '2026-09-24T21:00' }, { columns })
      )
    ).toMatchObject({ visit_day: '2026-09-24' })
  })
})

describe('the table a page reads its host record from', () => {
  test('is a single binding, else the collection, never a list binding', () => {
    expect(hostRecordTableOf({ dataSource: { mode: 'single', table: 'visits' } })).toBe('visits')
    expect(
      hostRecordTableOf({
        dataSource: { mode: 'single', table: 'visits' },
        collection: { table: 'sites' },
      })
    ).toBe('visits')
    expect(hostRecordTableOf({ collection: { table: 'sites' } })).toBe('sites')
    expect(
      hostRecordTableOf({
        dataSource: { mode: 'list', table: 'visits' },
        collection: { table: 'sites' },
      })
    ).toBe('sites')
    expect(hostRecordTableOf({ dataSource: { mode: 'list', table: 'visits' } })).toBeUndefined()
    expect(hostRecordTableOf({})).toBeUndefined()
  })

  test("lets a collection record's day keep its day west of UTC", () => {
    const tables = [
      { id: 1, name: 'sites', fields: [{ id: 1, name: 'opened_on', type: 'date' }] },
    ] as never
    const sourceColumns = prefillColumnsOf(
      tables,
      hostRecordTableOf({ collection: { table: 'sites' } })
    )
    expect(
      inZone('America/New_York', () =>
        resolveRecordPrefillMap(
          { prefill: { visit_day: '$record.opened_on' } },
          { opened_on: new Date('2026-12-10T00:00:00.000Z') },
          { columns, sourceColumns }
        )
      )
    ).toEqual({ visit_day: '2026-12-10' })
  })
})
