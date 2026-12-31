/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  answeredNatively,
  splitSubmissionSurface,
  storesSubmission,
  submissionSurfaceOf,
} from './submission-ledger-service'

const form = (submitTo: Record<string, unknown>, availability?: Record<string, unknown>) =>
  ({ submitTo, ...(availability === undefined ? {} : { availability }) }) as never

describe('storesSubmission', () => {
  test('omitted: the own route stores, an embed does not', () => {
    expect(storesSubmission(form({ table: 'leads' }), 'route')).toBe(true)
    expect(storesSubmission(form({ table: 'leads' }), 'embed')).toBe(false)
  })

  test('true stores on both surfaces', () => {
    const stored = form({ table: 'leads', storeSubmission: true })
    expect(storesSubmission(stored, 'route')).toBe(true)
    expect(storesSubmission(stored, 'embed')).toBe(true)
  })

  test('false stores on neither surface', () => {
    const optedOut = form({ table: 'leads', storeSubmission: false })
    expect(storesSubmission(optedOut, 'route')).toBe(false)
    expect(storesSubmission(optedOut, 'embed')).toBe(false)
  })

  test('a capped form stores on every surface, whatever the key says', () => {
    const capped = form({ table: 'leads', storeSubmission: false }, { maxSubmissions: 3 })
    expect(storesSubmission(capped, 'route')).toBe(true)
    expect(storesSubmission(capped, 'embed')).toBe(true)
  })

  test('the posted surface is an embed only when it says so', () => {
    expect(submissionSurfaceOf('embed')).toBe('embed')
    expect(submissionSurfaceOf(undefined)).toBe('route')
    expect(submissionSurfaceOf('route')).toBe('route')
    expect(submissionSurfaceOf('anything')).toBe('route')
  })

  test('the surface marker is split off the query the form reads', () => {
    expect(splitSubmissionSurface({ surface: 'embed', campaign: 'spring' })).toEqual({
      surface: 'embed',
      query: { campaign: 'spring' },
    })
    expect(splitSubmissionSurface({ campaign: 'spring' })).toEqual({
      surface: 'route',
      query: { campaign: 'spring' },
    })
  })

  test("the page a redrawn form posts back to is the route's, never a value the form reads", () => {
    expect(splitSubmissionSurface({ returnTo: '/pulse', campaign: 'spring' })).toEqual({
      surface: 'route',
      query: { campaign: 'spring' },
    })
  })
})

describe('answeredNatively', () => {
  const join = { name: 'join', onSuccess: { type: 'successPage', title: 'Thanks' } } as never

  test('a page back from its own form answers with the success page', () => {
    expect(answeredNatively(join, { submitted: 'join' })).toBe(true)
  })

  test('a page back from a form answering with a message draws the message', () => {
    const message = {
      name: 'join',
      onSuccess: { type: 'message', message: 'On the list' },
    } as never
    expect(answeredNatively(message, { submitted: 'join' })).toBe(true)
  })

  test('another form, no marker, or a success that is not a page draws the form', () => {
    expect(answeredNatively(join, { submitted: 'other' })).toBe(false)
    expect(answeredNatively(join, {})).toBe(false)
    expect(answeredNatively(join, undefined)).toBe(false)
    const toast = { name: 'join', onSuccess: { type: 'toast', message: 'Sent' } } as never
    expect(answeredNatively(toast, { submitted: 'join' })).toBe(false)
  })
})
