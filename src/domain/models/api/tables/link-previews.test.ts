/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  LINK_PREVIEW_FAILURE_TTL_SECONDS,
  LINK_PREVIEW_TTL_SECONDS,
  linkPreviewImageParamsSchema,
  linkPreviewListResponseSchema,
  linkPreviewSchema,
} from './link-previews'

const PREVIEW_ID = 'a'.repeat(64)

const card = {
  id: PREVIEW_ID,
  url: 'https://journal.example/articles/atelier-reliure',
  title: 'Inside a bookbinding workshop',
  description: 'How a small atelier sews, glues and presses forty books a week.',
  siteName: 'Le Journal',
  imageUrl: `/api/tables/messages/records/12/link-previews/${PREVIEW_ID}`,
  fetchedAt: '2026-10-22T08:30:00.000Z',
}

const strict = { onExcessProperty: 'error' } as const

describe('linkPreviewSchema', () => {
  test('decodes a card whose picture is served by the app', () => {
    expect(Schema.decodeSync(linkPreviewSchema)(card).siteName).toBe('Le Journal')
  })

  test("refuses a picture at the third party's address", () => {
    expect(() =>
      Schema.decodeSync(linkPreviewSchema)({
        ...card,
        imageUrl: 'https://journal.example/cover.jpg',
      })
    ).toThrow()
  })

  test('refuses a title past its cap and a key the card does not carry', () => {
    expect(() =>
      Schema.decodeSync(linkPreviewSchema)({ ...card, title: 'x'.repeat(301) })
    ).toThrow()
    expect(() =>
      Schema.decodeUnknownSync(linkPreviewSchema)({ ...card, html: '<script>' }, strict)
    ).toThrow()
  })

  test('a card with no picture, title or description still decodes', () => {
    const bare = { ...card, title: null, description: null, siteName: null, imageUrl: null }
    expect(Schema.decodeSync(linkPreviewSchema)(bare).imageUrl).toBeNull()
  })
})

describe('linkPreviewListResponseSchema', () => {
  test('lists the cards of one record', () => {
    expect(
      Schema.decodeSync(linkPreviewListResponseSchema)({ previews: [card] }).previews
    ).toHaveLength(1)
  })
})

describe('linkPreviewImageParamsSchema', () => {
  test('takes a record and a preview id, never an address', () => {
    expect(
      Schema.decodeSync(linkPreviewImageParamsSchema)({
        table: 'messages',
        id: '12',
        previewId: PREVIEW_ID,
      }).previewId
    ).toBe(PREVIEW_ID)
    expect(() =>
      Schema.decodeSync(linkPreviewImageParamsSchema)({
        table: 'messages',
        id: '12',
        previewId: 'https://journal.example/cover.jpg',
      })
    ).toThrow()
  })
})

describe('cache lifetimes', () => {
  test('a read is reused for a day and a failure remembered for an hour', () => {
    expect(LINK_PREVIEW_TTL_SECONDS).toBe(24 * 3600)
    expect(LINK_PREVIEW_FAILURE_TTL_SECONDS).toBe(3600)
  })
})
