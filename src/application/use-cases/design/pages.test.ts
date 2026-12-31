/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  DesignSystemPageDrawError,
  isUnansweredPageError,
  pageDrawRefusal,
  redirectOf,
} from './pages'

describe('pageDrawRefusal', () => {
  test('a render answering no page fails with a cause naming the address', () => {
    const error = pageDrawRefusal('records', '/records/1', undefined)
    expect(error).toBeInstanceOf(DesignSystemPageDrawError)
    expect(error.page).toBe('records')
    expect(error.cause).toBeDefined()
    expect(error.cause).toEqual({
      reason: 'the renderer answered no page at /records/1, drawn as the sample administrator',
      path: '/records/1',
    })
  })

  test('names the seeded account the board was drawn as', () => {
    expect(
      pageDrawRefusal('vessel', '/vessels/2', undefined, 'bruno@harbour.example').cause
    ).toEqual({
      reason: 'the renderer answered no page at /vessels/2, drawn as bruno@harbour.example',
      path: '/vessels/2',
    })
  })

  test('a render answering a redirect keeps the answer in its cause', () => {
    const answer = { redirect: '/login' }
    const error = pageDrawRefusal('settings', '/settings', answer)
    expect(error.cause).toEqual({
      reason: 'the renderer answered /settings with no document, drawn as the sample administrator',
      path: '/settings',
      answer,
    })
  })
})

describe('redirectOf', () => {
  test('a redirect answer names its target, so the page is skipped', () => {
    expect(redirectOf({ redirect: '/home' })).toBe('/home')
  })

  test('every other answer that is not a document names none, so the export still fails', () => {
    for (const answer of [undefined, null, {}, { status: 404 }, { redirect: 42 }, 'html']) {
      expect(redirectOf(answer)).toBeUndefined()
    }
  })
})

describe('isUnansweredPageError', () => {
  test('a page the renderer answered no page at is skippable', () => {
    expect(isUnansweredPageError(pageDrawRefusal('account', '/account', undefined))).toBe(true)
    expect(isUnansweredPageError(pageDrawRefusal('account', '/account', null))).toBe(true)
  })

  test('an answer that is not a document still stops the export', () => {
    expect(isUnansweredPageError(pageDrawRefusal('account', '/account', { status: 500 }))).toBe(
      false
    )
  })

  test('a render that failed still stops the export', () => {
    const failed = new DesignSystemPageDrawError({ page: 'account', cause: new Error('boom') })
    expect(isUnansweredPageError(failed)).toBe(false)
  })
})
