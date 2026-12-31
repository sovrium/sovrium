/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isSessionEndedQuery, withSessionEndedMarker } from './session-ended-marker'

describe('withSessionEndedMarker', () => {
  test('adds the marker to an address with no query', () => {
    expect(withSessionEndedMarker('/sign-in')).toBe('/sign-in?session=ended')
  })

  test('appends the marker to an existing query', () => {
    expect(withSessionEndedMarker('/sign-in?redirect=%2Fapps')).toBe(
      '/sign-in?redirect=%2Fapps&session=ended'
    )
  })

  test('keeps a fragment after the query', () => {
    expect(withSessionEndedMarker('/sign-in#form')).toBe('/sign-in?session=ended#form')
  })
})

describe('isSessionEndedQuery', () => {
  test('reads the marker', () => {
    expect(isSessionEndedQuery({ session: 'ended' })).toBe(true)
  })

  test('is false for any other query or none', () => {
    expect(isSessionEndedQuery({ session: 'open' })).toBe(false)
    expect(isSessionEndedQuery({})).toBe(false)
    expect(isSessionEndedQuery(undefined)).toBe(false)
  })
})
