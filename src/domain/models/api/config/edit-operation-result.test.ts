/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  EditOperationResultSchema,
  LIVE_WAITS,
  OPEN_TO_ANYONE,
  OperationDoneSchema,
  OperationNeedsConsentSchema,
  OperationRefusedSchema,
  OperationSummarySchema,
  REFUSAL_REASONS,
  SUGGESTIONS_MAX,
  CHOICES_MAX,
  SUMMARY_MAX_BYTES,
} from './edit-operation-result'

const strict = { onExcessProperty: 'error' } as const
const decodeResult = Schema.decodeUnknownSync(EditOperationResultSchema, strict)

/** One choice standing for a page of the kind called `label`. */
const pageChoice = (label: string) => ({
  label,
  call: { name: 'add_page', args: { entity: label } },
})

/** A refusal of an unknown kind offering `count` choices. */
const refusalWithChoices = (count: number) => ({
  status: 'refused',
  reason: 'unknown-name',
  summary: 'This app has no Customers.',
  choices: Array.from({ length: count }, (_, i) => pageChoice(`Kind ${i}`)),
})

describe('OperationSummarySchema', () => {
  test('counts bytes, not characters', () => {
    // "é" is two bytes in UTF-8: 250 of them are 500 bytes, 251 are 502.
    expect(Schema.decodeSync(OperationSummarySchema)('é'.repeat(250))).toHaveLength(250)
    expect(() => Schema.decodeSync(OperationSummarySchema)('é'.repeat(251))).toThrow()
    expect(SUMMARY_MAX_BYTES).toBe(500)
  })
})

describe('EditOperationResultSchema', () => {
  test('decodes a done answer that a running app already took', () => {
    const decoded = decodeResult({
      status: 'done',
      summary: 'Invoices now have a due date. It shows on the Invoices page.',
      changed: [{ kind: 'field', name: 'Due date', entity: 'Invoices' }],
      live: true,
      showMe: '/invoices',
    })
    expect(decoded.status).toBe('done')
  })

  test('decodes what anyone can still do with a page for signed-in people, and refuses another fact', () => {
    const answer = {
      status: 'done',
      summary: 'Added a list of Bookings at /bookings. Every signed-in member can open it.',
      changed: [{ kind: 'page', name: 'Bookings', showMe: '/bookings' }],
      live: true,
      openToAnyone: ['records', 'sign-up'],
    }
    expect(Schema.decodeUnknownSync(OperationDoneSchema, strict)(answer).openToAnyone).toEqual([
      'records',
      'sign-up',
    ])
    expect(() =>
      Schema.decodeUnknownSync(OperationDoneSchema, strict)({ ...answer, openToAnyone: ['edit'] })
    ).toThrow()
    expect(OPEN_TO_ANYONE).toEqual(['records', 'sign-up'])
  })

  test('decodes a done answer that waits for a restart, and refuses an unknown wait', () => {
    const answer = {
      status: 'done',
      summary: 'Clients now have a phone number. It shows once the app is restarted.',
      changed: [{ kind: 'field', name: 'Phone', entity: 'Clients' }],
      live: false,
      waitsFor: 'restart',
    }
    expect(Schema.decodeUnknownSync(OperationDoneSchema, strict)(answer).waitsFor).toBe('restart')
    expect(() =>
      Schema.decodeUnknownSync(OperationDoneSchema, strict)({ ...answer, waitsFor: 'later' })
    ).toThrow()
    expect(LIVE_WAITS).toEqual(['start', 'restart', 'reload'])
  })

  test('decodes a found answer', () => {
    const decoded = decodeResult({
      status: 'found',
      summary: 'Due date is a detail of Invoices, shown on the Invoices page.',
      places: [{ kind: 'field', name: 'Due date', entity: 'Invoices', showMe: '/invoices' }],
    })
    expect(decoded.status).toBe('found')
  })

  test('decodes a refusal with its nearest names', () => {
    const decoded = Schema.decodeSync(
      OperationRefusedSchema,
      strict
    )({
      status: 'refused',
      reason: 'unknown-name',
      summary: 'The app has nothing called Invoces. Did you mean Invoices?',
      suggestions: ['Invoices'],
    })
    expect(decoded.suggestions).toEqual(['Invoices'])
  })

  test('a refusal reason is one of the closed list', () => {
    expect(REFUSAL_REASONS).toContain('missing-prerequisite')
    expect(REFUSAL_REASONS).toContain('out-of-reach')
    expect(() =>
      decodeResult({ status: 'refused', reason: 'oops', summary: 'Something went wrong.' })
    ).toThrow()
  })

  test('bounds the suggestions', () => {
    const many = Array.from({ length: SUGGESTIONS_MAX + 1 }, (_, i) => `Kind ${i}`)
    expect(() =>
      decodeResult({
        status: 'refused',
        reason: 'ambiguous-name',
        summary: 'Several things are called Status.',
        suggestions: many,
      })
    ).toThrow()
  })

  test('decodes a refusal with its choices, each a complete call', () => {
    const decoded = Schema.decodeSync(
      OperationRefusedSchema,
      strict
    )({
      status: 'refused',
      reason: 'invalid-arguments',
      summary: 'Customers is a kind of thing: "unique" is set on one of its details.',
      choices: [
        {
          label: 'Name',
          call: {
            name: 'change',
            args: { thing: 'Name', in: 'Customers', setting: 'unique', value: true },
          },
        },
        {
          label: 'Email',
          call: {
            name: 'change',
            args: { thing: 'Email', in: 'Customers', setting: 'unique', value: true },
          },
        },
      ],
    })
    expect(decoded.choices?.map((choice) => choice.label)).toEqual(['Name', 'Email'])
  })

  test('offers between one and six choices, never none and never seven', () => {
    expect(() => decodeResult(refusalWithChoices(0))).toThrow()
    expect(() => decodeResult(refusalWithChoices(1))).not.toThrow()
    expect(() => decodeResult(refusalWithChoices(CHOICES_MAX))).not.toThrow()
    expect(() => decodeResult(refusalWithChoices(CHOICES_MAX + 1))).toThrow()
  })

  test('a needs-consent answer carries the counted losses and the plan digest', () => {
    const decoded = Schema.decodeSync(
      OperationNeedsConsentSchema,
      strict
    )({
      status: 'needs-consent',
      summary: 'Removing Phone from Clients deletes 212 phone numbers.',
      losses: [{ what: 'phone numbers', count: 212 }],
      planHash: 'a'.repeat(64),
    })
    expect(decoded.losses[0]?.count).toBe(212)
    expect(() =>
      Schema.decodeSync(
        OperationNeedsConsentSchema,
        strict
      )({
        ...decoded,
        planHash: 'not-a-digest',
      })
    ).toThrow()
  })

  test('a done answer names its page by path, never by file', () => {
    expect(() =>
      Schema.decodeSync(
        OperationDoneSchema,
        strict
      )({
        status: 'done',
        summary: 'Done.',
        changed: [],
        live: false,
        showMe: 'config/pages/invoices.yaml',
      })
    ).toThrow()
  })
})

const foundAt = (showMe: string) => ({ status: 'found', summary: 'Here.', places: [], showMe })
const doneAt = (showMe: string) => ({
  status: 'done',
  summary: 'Done.',
  changed: [{ kind: 'page', name: 'Invoices', showMe }],
  live: true,
  showMe,
})

describe('a page path an answer hands out', () => {
  test.each(['/login', '/', '/fr/connexion', '/clients/:id', '/fr/connexi%C3%B3n'])(
    'takes %p, a path on this app',
    (path) => {
      expect(decodeResult(foundAt(path))).toMatchObject({ showMe: path })
      expect(decodeResult(doneAt(path))).toMatchObject({ showMe: path })
    }
  )

  test.each(['//evil.example', '/\\evil.example', '/login?next=/', '/login#top', '/a b', 'login'])(
    'refuses %p, which a browser would read as another host or which is not a bare path',
    (path) => {
      expect(() => decodeResult(foundAt(path))).toThrow()
      expect(() => decodeResult(doneAt(path))).toThrow()
    }
  )
})
