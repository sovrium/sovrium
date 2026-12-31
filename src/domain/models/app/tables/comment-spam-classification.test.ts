/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { classifyCommentBySpam, countLinks, hasBlockedWord } from './comment-spam-classification'

describe('countLinks', () => {
  test('returns 0 for empty content', () => {
    expect(countLinks('')).toBe(0)
  })

  test('returns 0 for content without URLs', () => {
    expect(countLinks('Just a friendly comment, no links here.')).toBe(0)
  })

  test('counts http:// links', () => {
    expect(countLinks('Check http://example.com today!')).toBe(1)
  })

  test('counts https:// links', () => {
    expect(countLinks('Visit https://a.example and https://b.example')).toBe(2)
  })

  test('counts www. prefix links', () => {
    expect(countLinks('Go to www.example.com for more')).toBe(1)
  })

  test('counts mixed prefixes', () => {
    expect(countLinks('http://a.example https://b.example www.c.com')).toBe(3)
  })

  test('is case-insensitive', () => {
    expect(countLinks('HTTP://A.COM and WWW.B.COM')).toBe(2)
  })
})

describe('hasBlockedWord', () => {
  test('returns false for empty word list', () => {
    expect(hasBlockedWord('anything', [])).toBe(false)
  })

  test('returns true on case-insensitive substring match', () => {
    expect(hasBlockedWord('Visit our CASINO!', ['casino'])).toBe(true)
  })

  test('matches multi-word phrases', () => {
    expect(hasBlockedWord('buy crypto-scam coins', ['crypto-scam'])).toBe(true)
  })

  test('returns false when no word matches', () => {
    expect(hasBlockedWord('A clean comment', ['casino', 'viagra'])).toBe(false)
  })

  test('ignores empty word entries', () => {
    expect(hasBlockedWord('A comment', ['', 'unmatched'])).toBe(false)
  })
})

describe('classifyCommentBySpam', () => {
  test('returns approved when config is undefined', () => {
    expect(classifyCommentBySpam('Hi there http://a.example', undefined)).toBe('approved')
  })

  test('returns approved for clean content within thresholds', () => {
    expect(
      classifyCommentBySpam('Nice post!', {
        maxLinksBeforeModeration: 2,
        blockedWords: ['casino'],
      })
    ).toBe('approved')
  })

  test('returns rejected for blocked word match', () => {
    expect(
      classifyCommentBySpam('Visit our casino!', {
        maxLinksBeforeModeration: 2,
        blockedWords: ['casino', 'viagra'],
      })
    ).toBe('rejected')
  })

  test('returns pending when link count exceeds threshold', () => {
    expect(
      classifyCommentBySpam('See https://a.example https://b.example https://c.example', {
        maxLinksBeforeModeration: 2,
        blockedWords: [],
      })
    ).toBe('pending')
  })

  test('returns approved when link count equals threshold', () => {
    expect(
      classifyCommentBySpam('See https://a.example https://b.example', {
        maxLinksBeforeModeration: 2,
        blockedWords: [],
      })
    ).toBe('approved')
  })

  test('blocked word wins over link threshold (rejected, not pending)', () => {
    expect(
      classifyCommentBySpam(
        'Visit https://a.example https://b.example https://c.example casino bonuses',
        {
          maxLinksBeforeModeration: 2,
          blockedWords: ['casino'],
        }
      )
    ).toBe('rejected')
  })

  test('ignores link threshold when undefined', () => {
    expect(
      classifyCommentBySpam('many https://a.example https://b.example links', {
        blockedWords: [],
      })
    ).toBe('approved')
  })
})
