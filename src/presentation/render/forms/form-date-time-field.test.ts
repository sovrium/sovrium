/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A duration not in whole minutes is kept only where the submission can read
 * its starting value again: a page started from an earlier submission posts
 * that submission's id back, and a host record's value (`$record.`) starts
 * empty instead of rounded.
 */

import { describe, expect, test } from 'bun:test'
import { buildFormAttributes } from './form-attributes'
import { lockedDateTimeParts, withoutUncheckableDurations } from './form-date-time-field'
import { bodyLinkOverrides } from './form-link-answers'
import { resolveRecordPrefillMap } from './record-prefill-resolver'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'

const form = {
  id: 1,
  name: 'stay-request',
  submitTo: { table: 'stays' },
  fields: [
    { kind: 'table-field', column: 'cleaning_time' },
    { kind: 'standalone', name: 'break_length', inputType: 'duration' },
    { kind: 'table-field', column: 'room' },
  ],
} as unknown as Form
const app = {
  name: 'guest-house',
  tables: [
    {
      id: 1,
      name: 'stays',
      fields: [
        { id: 1, name: 'cleaning_time', type: 'duration' },
        { id: 2, name: 'room', type: 'single-line-text' },
      ],
    },
  ],
  forms: [form],
} as unknown as App

describe("a host record's duration (`$record.`)", () => {
  test('starts empty when it is not whole minutes, and as it is otherwise', () => {
    expect(
      withoutUncheckableDurations(app, form, {
        cleaning_time: 90,
        break_length: '150',
        room: '12',
      })
    ).toEqual({ room: '12' })
    expect(withoutUncheckableDurations(app, form, { cleaning_time: 5400, room: '90' })).toEqual({
      cleaning_time: 5400,
      room: '90',
    })
  })
})

describe('a page started from an earlier submission', () => {
  const where = { embed: false, embedded: false, lang: 'fr', languages: undefined }

  test('posts its id back with the answers', () => {
    const { post } = bodyLinkOverrides(form, { ...where, link: { from: '7' } })
    const attributes = buildFormAttributes(form, {
      ...post,
      embed: false,
      embedded: false,
      lockPrefill: false,
    })
    expect(attributes['action']).toBe('/api/forms/stay-request/submissions?from=7')
  })

  test('posts no id when it was not started from one', () => {
    const { post } = bodyLinkOverrides(form, { ...where, link: undefined })
    const attributes = buildFormAttributes(form, {
      ...post,
      embed: false,
      embedded: false,
      lockPrefill: false,
    })
    expect(attributes['action']).toBe('/api/forms/stay-request/submissions')
  })
})

/** Each posted part as `name=value`. */
const named = (parts: ReturnType<typeof lockedDateTimeParts>) =>
  parts?.map(({ name, value }) => `${name}=${value}`)

describe('a locked duration or range from a host record', () => {
  test('rides in the parts its control posts, the seconds in the kept part', () => {
    expect(
      named(lockedDateTimeParts({ name: 'cleaning_time', inputElement: 'duration' }, 90))
    ).toEqual(['cleaning_time[hours]=0', 'cleaning_time[minutes]=1', 'cleaning_time[kept]=90'])
    expect(
      named(lockedDateTimeParts({ name: 'cleaning_time', inputElement: 'duration' }, 5400))
    ).toEqual(['cleaning_time[hours]=1', 'cleaning_time[minutes]=30'])
    expect(
      named(
        lockedDateTimeParts(
          { name: 'check_in', inputElement: 'date-range' },
          {
            start: '2027-05-02',
            end: '2027-05-04',
          }
        )
      )
    ).toEqual(['check_in[start]=2027-05-02', 'check_in[end]=2027-05-04'])
    expect(lockedDateTimeParts({ name: 'room', inputElement: 'text' }, '12')).toBeUndefined()
  })

  test("a record's date read as a Date is written as the field's column reads it", () => {
    const record = { check_in: new Date('2027-05-02T00:00:00.000Z') }
    const prefill = { prefill: { check_in: '$record.check_in', seen: '$record.check_in' } }
    expect(
      resolveRecordPrefillMap(prefill, record, {
        columns: { check_in: { type: 'date' }, seen: { type: 'datetime' } },
      })
    ).toEqual({ check_in: '2027-05-02', seen: '2027-05-02T00:00:00.000Z' })
  })
})
