/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { DesignSystemPageDrawError } from '@/application/use-cases/design/page-draw-error'
import { pageDrawSentenceOf } from './bundle'

describe('pageDrawSentenceOf', () => {
  test('a page draw error reads as a sentence naming the page and its reason', () => {
    const error = new DesignSystemPageDrawError({
      page: 'records',
      cause: { reason: 'the renderer answered no page at /records/1', path: '/records/1' },
    })
    expect(pageDrawSentenceOf(error)).toBe(
      'The page records could not be drawn: the renderer answered no page at /records/1.'
    )
  })

  test('a page draw error whose cause gives no reason has no sentence', () => {
    const error = new DesignSystemPageDrawError({ page: 'records', cause: new Error('boom') })
    expect(pageDrawSentenceOf(error)).toBeUndefined()
  })

  test('a plain object carrying the same tag is not a page draw error', () => {
    expect(
      pageDrawSentenceOf({
        _tag: 'DesignSystemPageDrawError',
        page: 'records',
        cause: { reason: 'forged' },
      })
    ).toBeUndefined()
  })

  test('any other failure has no sentence', () => {
    expect(pageDrawSentenceOf(new Error('the renderer crashed'))).toBeUndefined()
    expect(pageDrawSentenceOf(undefined)).toBeUndefined()
  })
})
