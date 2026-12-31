/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { markdownFeedArticlePath } from './rss-feed-article-path'
import type { Page } from '@/domain/models/app/pages'

const page = (fields: Record<string, unknown>): Page =>
  ({ name: 'changelog', path: '/en/changelog/:slug', ...fields }) as unknown as Page

const contentDir = { directory: 'content/changelog', slugFrom: 'filename', index: 'en' }

describe('markdownFeedArticlePath', () => {
  test('a page with no folder of articles is served at its own path', () => {
    expect(
      markdownFeedArticlePath({
        name: 'notes',
        path: '/changelog',
        markdown: { file: 'CHANGELOG.md' },
      } as unknown as Page)
    ).toBe('/changelog')
  })

  test('the index article links to the bare path', () => {
    expect(
      markdownFeedArticlePath(page({ contentDir, markdown: { file: 'content/changelog/en.md' } }))
    ).toBe('/en/changelog')
  })

  test('any other article links to its own address, the slug filled in', () => {
    expect(
      markdownFeedArticlePath(
        page({ contentDir, markdown: { file: './content/changelog/v0-40.md' } })
      )
    ).toBe('/en/changelog/v0-40')
  })

  test('a slug carrying a replacement pattern is inserted verbatim', () => {
    expect(
      markdownFeedArticlePath(
        page({ contentDir, markdown: { file: 'content/changelog/price-$&.md' } })
      )
    ).toBe('/en/changelog/price-$&')
  })

  test('a filepath slug keeps the folders under the directory', () => {
    expect(
      markdownFeedArticlePath(
        page({
          path: '/docs/:slug*',
          contentDir: { directory: './content/docs', slugFrom: 'filepath' },
          markdown: { file: 'content/docs/guides/setup.md' },
        })
      )
    ).toBe('/docs/guides/setup')
  })
})
