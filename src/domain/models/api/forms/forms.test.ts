/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { Schema } from 'effect'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  addressSuggestionsQuerySchema,
  addressSuggestionsResponseSchema,
  addressSuggestionsUnavailableSchema,
  formNameSchema,
  formLayoutSchema,
  formSummarySchema,
  bookingAnswerSchema,
  bookingManageResponseSchema,
  bookingSlotsQuerySchema,
  bookingSlotsResponseSchema,
  bookingSlotTakenSchema,
  bookingTimesUnavailableSchema,
} from './forms'

describe('formNameSchema', () => {
  test('accepts valid kebab-case names', () => {
    expect(decodeOrThrow(formNameSchema)('contact')).toBe('contact')
    expect(decodeOrThrow(formNameSchema)('lead-magnet')).toBe('lead-magnet')
    expect(decodeOrThrow(formNameSchema)('a1')).toBe('a1')
    expect(decodeOrThrow(formNameSchema)('partner-application-2026')).toBe(
      'partner-application-2026'
    )
  })

  test('rejects names starting with a number or hyphen', () => {
    expect(() => decodeOrThrow(formNameSchema)('1-form')).toThrow()
    expect(() => decodeOrThrow(formNameSchema)('-contact')).toThrow()
  })

  test('rejects names with uppercase or underscores', () => {
    expect(() => decodeOrThrow(formNameSchema)('Contact')).toThrow()
    expect(() => decodeOrThrow(formNameSchema)('contact_form')).toThrow()
  })

  test('rejects empty and overlong names', () => {
    expect(() => decodeOrThrow(formNameSchema)('')).toThrow()
    expect(() => decodeOrThrow(formNameSchema)('a'.repeat(65))).toThrow()
  })
})

describe('formLayoutSchema', () => {
  test('accepts the three layout modes', () => {
    expect(decodeOrThrow(formLayoutSchema)('single-page')).toBe('single-page')
    expect(decodeOrThrow(formLayoutSchema)('multi-step')).toBe('multi-step')
    expect(decodeOrThrow(formLayoutSchema)('one-question')).toBe('one-question')
  })

  test('rejects unknown layouts', () => {
    expect(() => decodeOrThrow(formLayoutSchema)('wizard')).toThrow()
    expect(() => decodeOrThrow(formLayoutSchema)('')).toThrow()
  })
})

describe('formSummarySchema', () => {
  test('parses a compact summary', () => {
    const summary = decodeOrThrow(formSummarySchema)({
      id: 1,
      name: 'contact',
      title: 'Contact',
      accessLevel: 'public',
      isOpen: true,
    })
    expect(summary.title).toBe('Contact')
  })
})

const decode = <S extends Schema.Top>(schema: S) => Schema.decodeUnknownExit(schema as never)

describe('addressSuggestionsQuerySchema', () => {
  test('takes a query of 3 to 200 characters', () => {
    expect(decode(addressSuggestionsQuerySchema)({ q: '12 rue' })._tag).toBe('Success')
    expect(decode(addressSuggestionsQuerySchema)({ q: 'ru' })._tag).toBe('Failure')
    expect(decode(addressSuggestionsQuerySchema)({ q: 'r'.repeat(201) })._tag).toBe('Failure')
  })
})

/** How the response schema decodes an answer holding one `suggestion`. */
const answer = (suggestion: Readonly<Record<string, unknown>>) =>
  decode(addressSuggestionsResponseSchema)({ suggestions: [suggestion] })._tag

describe('addressSuggestionsResponseSchema', () => {
  const paris = {
    label: '12 Rue de la Pantoufle Rêveuse, 75002 Paris, France',
    street: '12 Rue de la Pantoufle Rêveuse',
    city: 'Paris',
    postalCode: '75002',
    country: 'France',
    latitude: 48.8693,
    longitude: 2.3315,
  }

  test('takes up to five suggestions, parts optional', () => {
    const result = decode(addressSuggestionsResponseSchema)({
      suggestions: [paris, { label: 'Paris, France', latitude: 48.85, longitude: 2.35 }],
    })
    expect(result._tag).toBe('Success')
  })

  test('refuses a sixth suggestion and coordinates off the globe', () => {
    expect(
      decode(addressSuggestionsResponseSchema)({ suggestions: Array(6).fill(paris) })._tag
    ).toBe('Failure')
    expect(
      decode(addressSuggestionsResponseSchema)({ suggestions: [{ ...paris, latitude: 91 }] })._tag
    ).toBe('Failure')
  })

  test('holds a label of at most 300 characters and parts of at most 200', () => {
    expect(answer({ ...paris, label: 'L'.repeat(300) })).toBe('Success')
    expect(answer({ ...paris, label: 'L'.repeat(301) })).toBe('Failure')
    expect(answer({ ...paris, city: 'C'.repeat(200) })).toBe('Success')
    expect(answer({ ...paris, street: 'S'.repeat(201) })).toBe('Failure')
  })
})

describe('addressSuggestionsUnavailableSchema', () => {
  test('carries fixed words only', () => {
    const fixed = {
      success: false,
      error: 'address_suggestions_unavailable',
      message: 'Address suggestions are unavailable.',
      code: 'SERVICE_UNAVAILABLE',
    }
    expect(decode(addressSuggestionsUnavailableSchema)(fixed)._tag).toBe('Success')
    expect(
      decode(addressSuggestionsUnavailableSchema)({
        ...fixed,
        message: 'connect ECONNREFUSED 10.0.0.4:8080',
      })._tag
    ).toBe('Failure')
  })
})

describe('bookingSlotsQuerySchema', () => {
  test('decodes a window with a visitor time zone', () => {
    const query = Schema.decodeSync(bookingSlotsQuerySchema)({
      question: 'slot',
      from: '2026-10-26',
      to: '2026-11-01',
      tz: 'America/New_York',
    })
    expect(query.tz).toBe('America/New_York')
  })

  test('decodes a window without a time zone', () => {
    const query = Schema.decodeSync(bookingSlotsQuerySchema)({
      question: 'slot',
      from: '2026-10-26',
      to: '2026-10-26',
    })
    expect(query.tz).toBeUndefined()
  })

  test.each(['26/10/2026', '2026-10-32', ''])('refuses the date %s', (from) => {
    expect(() =>
      Schema.decodeSync(bookingSlotsQuerySchema)({
        question: 'slot',
        from,
        to: '2026-11-01',
      })
    ).toThrow()
  })
})

describe('bookingSlotsResponseSchema', () => {
  test('decodes the two slots of a morning the clocks go back', () => {
    const answer = Schema.decodeSync(bookingSlotsResponseSchema)({
      timezone: 'Europe/Paris',
      hostTimezone: 'Europe/Paris',
      slots: [
        {
          start: '2026-10-25T00:30:00Z',
          end: '2026-10-25T01:00:00Z',
          date: '2026-10-25',
          time: '02:30',
          offset: '+02:00',
        },
        {
          start: '2026-10-25T01:30:00Z',
          end: '2026-10-25T02:00:00Z',
          date: '2026-10-25',
          time: '02:30',
          offset: '+01:00',
        },
      ],
    })
    expect(answer.slots.map((slot) => slot.offset)).toEqual(['+02:00', '+01:00'])
  })

  test('refuses an instant that is not in UTC', () => {
    expect(() =>
      Schema.decodeSync(bookingSlotsResponseSchema)({
        timezone: 'Europe/Paris',
        hostTimezone: 'Europe/Paris',
        slots: [
          {
            start: '2026-10-26T09:00:00+01:00',
            end: '2026-10-26T09:30:00Z',
            date: '2026-10-26',
            time: '09:00',
            offset: '+01:00',
          },
        ],
      })
    ).toThrow()
  })
})

describe('bookingAnswerSchema', () => {
  test('decodes a start with the visitor time zone', () => {
    expect(
      Schema.decodeSync(bookingAnswerSchema)({
        start: '2026-10-26T08:00:00Z',
        timezone: 'America/New_York',
      }).start
    ).toBe('2026-10-26T08:00:00Z')
  })

  test('refuses a local time with no zone', () => {
    expect(() => Schema.decodeSync(bookingAnswerSchema)({ start: '2026-10-26T09:00' })).toThrow()
  })
})

describe('bookingManageResponseSchema', () => {
  test('decodes a cancellation', () => {
    expect(
      Schema.decodeSync(bookingManageResponseSchema)({
        status: 'cancelled',
        start: '2026-10-26T08:00:00Z',
        end: '2026-10-26T08:30:00Z',
      }).status
    ).toBe('cancelled')
  })

  test('refuses another status', () => {
    expect(() =>
      Schema.decodeUnknownSync(bookingManageResponseSchema)({
        status: 'confirmed',
        start: '2026-10-26T08:00:00Z',
        end: '2026-10-26T08:30:00Z',
      })
    ).toThrow()
  })
})

describe('bookingManageResponseSchema after a move', () => {
  test('carries the new link', () => {
    const token = 'A'.repeat(43)
    expect(
      Schema.decodeSync(bookingManageResponseSchema)({
        status: 'rescheduled',
        start: '2026-10-26T09:30:00Z',
        end: '2026-10-26T10:00:00Z',
        manageUrl: `/forms/consultation/booking/${token}`,
      }).manageUrl
    ).toBe(`/forms/consultation/booking/${token}`)
  })

  test('refuses a link of another shape', () => {
    expect(() =>
      Schema.decodeSync(bookingManageResponseSchema)({
        status: 'rescheduled',
        start: '2026-10-26T09:30:00Z',
        end: '2026-10-26T10:00:00Z',
        manageUrl: 'https://elsewhere.example/forms/consultation/booking/short',
      })
    ).toThrow()
  })
})

describe('bookingSlotTakenSchema', () => {
  test('holds the fixed words only', () => {
    const body = {
      success: false,
      error: 'slot_taken',
      message: 'This time was just booked. Choose another one.',
      code: 'CONFLICT',
    } as const
    expect(Schema.decodeSync(bookingSlotTakenSchema)(body)).toEqual(body)
    expect(() =>
      Schema.decodeUnknownSync(bookingSlotTakenSchema)({
        ...body,
        message: 'Taken by alice@example.com',
      })
    ).toThrow()
  })
})

describe('bookingTimesUnavailableSchema', () => {
  test('holds the fixed words only, naming no calendar', () => {
    const body = {
      success: false,
      error: 'booking_times_unavailable',
      message: 'The free times cannot be read right now. Try again in a few minutes.',
      code: 'SERVICE_UNAVAILABLE',
    } as const
    expect(Schema.decodeSync(bookingTimesUnavailableSchema)(body)).toEqual(body)
    expect(() =>
      Schema.decodeUnknownSync(bookingTimesUnavailableSchema)({
        ...body,
        message: "The calendar 'work' timed out",
      })
    ).toThrow()
  })
})
