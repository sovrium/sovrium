/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import { junctionKeyColumns } from '@/infrastructure/database/sql/sql-junction-tables'
import {
  beyondOrganizations,
  type TenantTransactionOn,
} from '@/infrastructure/database/table-queries/statement/tenant-relation'
import {
  removeManyToManyLinksInTransaction,
  writeManyToManyLinksInTransaction,
} from './many-to-many-helpers'
import type { PortableTx } from '@/infrastructure/database/drizzle/db'

/** A database holding the link table of `posts.tags`, and the mirror of `tags.posts`. */
const linked = () => {
  const sqlite = new Database(':memory:')
  const [post, tag] = junctionKeyColumns('posts', 'tags')
  const [mirrorTag, mirrorPost] = junctionKeyColumns('tags', 'posts')
  sqlite.run(
    `CREATE TABLE posts_tags (${post} INTEGER, ${tag} INTEGER, PRIMARY KEY (${post}, ${tag}))`
  )
  sqlite.run(
    `CREATE TABLE tags_posts (${mirrorTag} INTEGER, ${mirrorPost} INTEGER, PRIMARY KEY (${mirrorTag}, ${mirrorPost}))`
  )
  const on: TenantTransactionOn = {
    tx: drizzle({ client: sqlite }) as unknown as Readonly<PortableTx>,
    dialect: beyondOrganizations(dialectOf('sqlite')),
  }
  const rows = (table: string) =>
    (sqlite.query(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n
  return { on, rows }
}

const tags = (relatedIds: readonly number[], mirrored = false) => ({
  sourceTable: 'posts',
  sourceId: 1,
  links: [
    {
      relatedTable: 'tags',
      relatedIds,
      linkTable: 'posts_tags',
      ...(mirrored ? { mirrorLinkTable: 'tags_posts' } : {}),
    },
  ],
})

describe('writeManyToManyLinksInTransaction', () => {
  test('answers how many links it added: none for a pair linked already', async () => {
    const { on, rows } = linked()
    expect(await writeManyToManyLinksInTransaction(on, tags([7, 8]))).toBe(2)
    expect(await writeManyToManyLinksInTransaction(on, tags([7, 8]))).toBe(0)
    expect(await writeManyToManyLinksInTransaction(on, tags([8, 9]))).toBe(1)
    expect(rows('posts_tags')).toBe(3)
  })

  test('a list naming no record adds nothing', async () => {
    const { on } = linked()
    expect(await writeManyToManyLinksInTransaction(on, tags([]))).toBe(0)
    expect(await writeManyToManyLinksInTransaction(on, { ...tags([]), links: [] })).toBe(0)
  })

  test('a mirrored link counts on both sides, and neither when both stand', async () => {
    const { on, rows } = linked()
    expect(await writeManyToManyLinksInTransaction(on, tags([7], true))).toBe(2)
    expect(await writeManyToManyLinksInTransaction(on, tags([7], true))).toBe(0)
    expect(rows('tags_posts')).toBe(1)
  })
})

describe('removeManyToManyLinksInTransaction', () => {
  test('answers how many links it removed: none for a pair that was not linked', async () => {
    const { on, rows } = linked()
    await writeManyToManyLinksInTransaction(on, tags([7, 8]))
    expect(await removeManyToManyLinksInTransaction(on, tags([8, 9]))).toBe(1)
    expect(await removeManyToManyLinksInTransaction(on, tags([8, 9]))).toBe(0)
    expect(await removeManyToManyLinksInTransaction(on, tags([]))).toBe(0)
    expect(rows('posts_tags')).toBe(1)
  })
})
