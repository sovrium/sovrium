/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Schema } from 'effect'
import { AppSchema } from '@/domain/models/app'
import { ContentDirReaderLive } from '@/infrastructure/markdown/content-dir-reader-live'
import {
  generateSitemapChildContent,
  generateSitemapContent,
  generateSitemapDocuments,
} from './sitemap-content'
import { enumerateCollectionRecords } from './sitemap-record-fan-out'
import type { ContentDirReader } from '@/application/ports/services/content-dir-reader'
import type { FetchSitemapRecords } from '@/application/ports/services/page-renderer'

/** Run a sitemap program against the filesystem content-dir reader. */
const run = <A, E>(program: Effect.Effect<A, E, ContentDirReader>): Promise<A> =>
  Effect.runPromise(program.pipe(Effect.provide(ContentDirReaderLive)))

const blogApp = (read: 'all' | 'authenticated') =>
  Schema.decodeSync(AppSchema)({
    name: 'acme-blog',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'posts',
        permissions: { read },
        fields: [
          { name: 'slug', type: 'single-line-text' },
          { name: 'updated_at', type: 'updated-at' },
        ],
      },
    ],
    pages: [
      { name: 'home', path: '/', components: [] },
      {
        name: 'post',
        path: '/blog/:slug',
        collection: { table: 'posts', slugField: 'slug' },
        components: [],
      },
    ],
  })

/** A reader over `count` posts that counts how many times it is called. */
const postsReader = (count: number) => {
  const calls: number[] = []
  const fetchRecords: FetchSitemapRecords = async (_table, options) => {
    calls.push(options.page)
    const start = (options.page - 1) * options.pageSize
    const end = Math.min(count, start + options.pageSize)
    return Array.from({ length: Math.max(0, end - start) }, (_, index) => ({
      slug: `post-${start + index + 1}`,
      updated_at: '2026-03-14T09:26:53.000Z',
    }))
  }
  return { fetchRecords, calls }
}

describe('enumerateCollectionRecords', () => {
  test('lists every record of a public collection page under its route template', async () => {
    const app = blogApp('all')
    const { fetchRecords } = postsReader(2)
    const index = await enumerateCollectionRecords(app.pages ?? [], { app, fetchRecords })
    expect([...index.keys()]).toEqual(['/blog/:slug'])
    expect(index.get('/blog/:slug')).toEqual([
      { path: '/blog/post-1', lastmod: '2026-03-14T09:26:53Z' },
      { path: '/blog/post-2', lastmod: '2026-03-14T09:26:53Z' },
    ])
  })

  test('reads nothing for a collection an anonymous visitor could not open', async () => {
    const app = blogApp('authenticated')
    const { fetchRecords, calls } = postsReader(2)
    const index = await enumerateCollectionRecords(app.pages ?? [], { app, fetchRecords })
    expect(index.size).toBe(0)
    expect(calls).toEqual([])
  })

  test('lists no record, and reads none, of a table whose every field is closed to a visitor', async () => {
    const open = blogApp('all')
    const [posts] = open.tables ?? []
    const app = {
      ...open,
      tables: [
        { ...posts!, permissions: { read: 'all', fields: [{ field: 'slug', read: ['member'] }] } },
      ],
      pages: (open.pages ?? []).map((page) =>
        page.collection === undefined
          ? page
          : { ...page, path: '/blog/:id', collection: { table: 'posts', slugField: 'id' } }
      ),
    } as unknown as typeof open
    const { fetchRecords, calls } = postsReader(2)
    const index = await enumerateCollectionRecords(app.pages ?? [], { app, fetchRecords })
    expect(index.get('/blog/:id')).toEqual([])
    expect(calls).toEqual([])
  })
  test('asks the database for the rows a read rule admits a visitor, and lists those', async () => {
    const open = blogApp('all')
    const [posts] = open.tables ?? []
    const app = {
      ...open,
      tables: [
        {
          ...posts!,
          fields: [...posts!.fields, { id: 9, name: 'status', type: 'single-line-text' }],
          rowLevelPermissions: {
            read: { when: { field: 'status', operator: 'eq', value: 'published' } },
          },
        },
      ],
    } as unknown as typeof open
    const asked: unknown[] = []
    const fetchRecords: FetchSitemapRecords = async (_table, options) => {
      asked.push(options)
      return [{ slug: 'post-1', updated_at: '2026-03-14T09:26:53.000Z' }]
    }
    const index = await enumerateCollectionRecords(app.pages ?? [], { app, fetchRecords })
    expect(asked).toEqual([
      expect.objectContaining({
        fields: ['slug', 'updated_at'],
        rowRule: { field: 'status', operator: 'equals', value: 'published' },
      }),
    ])
    expect(index.get('/blog/:slug')).toEqual([
      { path: '/blog/post-1', lastmod: '2026-03-14T09:26:53Z' },
    ])
  })
})

describe('enumerateCollectionRecords — a read rule on a field holding several values', () => {
  test.each([
    [
      { id: 9, name: 'reviewers', type: 'user', allowMultiple: true },
      { field: 'reviewers', operator: 'neq', value: 'u9' },
      { field: 'reviewers', operator: 'holdsNoListMember', value: ['u9'] },
    ],
    [
      {
        id: 9,
        name: 'labels',
        type: 'relationship',
        relatedTable: 'labels',
        relationType: 'many-to-many',
      },
      { field: 'labels', operator: 'in', value: [4] },
      {
        field: 'labels',
        operator: 'matchesLinkedRecords',
        value: {
          operator: 'in',
          sourceTable: 'posts',
          relatedTable: 'labels',
          linkTable: 'posts_labels',
          ids: ['4'],
          stored: true,
        },
      },
    ],
  ])('asks for the posts whose %p passes it', async (field, when, rowRule) => {
    const open = blogApp('all')
    const [posts] = open.tables ?? []
    const table = {
      ...posts!,
      fields: [...posts!.fields, field],
      rowLevelPermissions: { read: { when } },
    }
    const app = { ...open, tables: [table] } as unknown as typeof open
    const asked: unknown[] = []
    const fetchRecords: FetchSitemapRecords = async (_table, options) => {
      asked.push(options)
      return []
    }
    await enumerateCollectionRecords(app.pages ?? [], { app, fetchRecords })
    expect(asked).toEqual([expect.objectContaining({ rowRule })])
  })
})

describe('generateSitemapDocuments', () => {
  test('matches the served documents byte for byte, index and children included', async () => {
    const app = blogApp('all')
    const pages = app.pages ?? []
    const { fetchRecords } = postsReader(5001)
    const collectionRecords = await enumerateCollectionRecords(pages, { app, fetchRecords })
    const built = await run(
      generateSitemapDocuments(pages, 'https://blog.acme.example', { collectionRecords })
    )
    const live = { app, fetchRecords }
    expect(built.sitemap).toBe(
      await run(generateSitemapContent(pages, 'https://blog.acme.example', live))
    )
    expect(built.children).toHaveLength(2)
    expect(built.children[1]).toBe(
      await run(generateSitemapChildContent(pages, 'https://blog.acme.example', 2, live))
    )
  })

  test('writes no child document when the sitemap fits in one', async () => {
    const app = blogApp('all')
    const pages = app.pages ?? []
    const { fetchRecords } = postsReader(3)
    const collectionRecords = await enumerateCollectionRecords(pages, { app, fetchRecords })
    const built = await run(
      generateSitemapDocuments(pages, 'https://blog.acme.example', { collectionRecords })
    )
    expect(built.children).toEqual([])
    expect(built.sitemap).toContain('<loc>https://blog.acme.example/blog/post-3</loc>')
  })
})
