/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database as SqliteDatabase } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { WriteGenerations } from '@/application/ports/services/write-context'
import { WriteGenerationsLive } from '@/infrastructure/server/cache/write-generations'
import {
  collectRepairTargets,
  rebindDefaultBucketUrl,
  runAttachmentUrlBackfill,
} from './attachment-url-backfill'
import { dialectOf, type DatabaseService } from './drizzle/layer'
import { makeSerializedSqliteClient } from './drizzle/sqlite-serialized-client'
import type { PortableDb } from './drizzle/db'
import type { App } from '@/domain/models/app'

/** A storage key in the shape `buildUploadStorageKey` emits: `<uuid>-<filename>`. */
const KEY = '3f2504e0-4f89-11d3-9a0c-0305e82c3301-portrait.png'

/**
 * A key whose FILENAME carries the literal token `default`. Legal, and the
 * reason the rewrite anchors on the `/api/buckets/default/files/` PREFIX rather
 * than string-replacing `default` anywhere in the URL.
 */
const DECOY_KEY = '886313e1-3b8a-5372-9b90-0c9aee199e5d-default-avatar.png'

const metadata = (url: string): Record<string, unknown> => ({
  filename: 'portrait.png',
  mimeType: 'image/png',
  size: 4096,
  url,
})

describe('rebindDefaultBucketUrl', () => {
  test('rebinds a default-bound url onto the declared bucket', () => {
    const rebound = rebindDefaultBucketUrl(metadata(`/api/buckets/default/files/${KEY}`), 'avatars')
    expect(rebound?.['url']).toBe(`/api/buckets/avatars/files/${KEY}`)
  })

  test('preserves every other property of the stored object', () => {
    const stored = { ...metadata(`/api/buckets/default/files/${KEY}`), caption: 'Team portrait' }
    const rebound = rebindDefaultBucketUrl(stored, 'avatars')
    expect(rebound?.['filename']).toBe('portrait.png')
    expect(rebound?.['mimeType']).toBe('image/png')
    expect(rebound?.['size']).toBe(4096)
    expect(rebound?.['caption']).toBe('Team portrait')
  })

  test('is a no-op for a url already bound to the declared bucket (idempotence)', () => {
    const stored = metadata(`/api/buckets/avatars/files/${KEY}`)
    expect(rebindDefaultBucketUrl(stored, 'avatars')).toBeUndefined()
  })

  test('is a no-op for a url bound to some third bucket', () => {
    const stored = metadata(`/api/buckets/archive/files/${KEY}`)
    expect(rebindDefaultBucketUrl(stored, 'avatars')).toBeUndefined()
  })

  test('never rewrites a filename that merely contains the token "default"', () => {
    // An unanchored replace('default', 'avatars') would corrupt this key into
    // `<uuid>-avatars-avatar.png`, dangling a URL that pointed at a real file.
    const stored = metadata(`/api/buckets/avatars/files/${DECOY_KEY}`)
    expect(rebindDefaultBucketUrl(stored, 'avatars')).toBeUndefined()
  })

  test('rewrites only the bucket segment of a key containing "default"', () => {
    const stored = metadata(`/api/buckets/default/files/${DECOY_KEY}`)
    const rebound = rebindDefaultBucketUrl(stored, 'avatars')
    expect(rebound?.['url']).toBe(`/api/buckets/avatars/files/${DECOY_KEY}`)
  })

  test('is a no-op when the url is not anchored at the start', () => {
    // A url merely CONTAINING the prefix is not one this repair wrote — the SQL
    // LIKE pre-filter would select it, and startsWith is what rejects it.
    const stored = metadata(`https://cdn.example.com/api/buckets/default/files/${KEY}`)
    expect(rebindDefaultBucketUrl(stored, 'avatars')).toBeUndefined()
  })

  test('is a no-op for shapes that are not a metadata object', () => {
    expect(rebindDefaultBucketUrl(undefined, 'avatars')).toBeUndefined()
    expect(rebindDefaultBucketUrl(null, 'avatars')).toBeUndefined()
    expect(rebindDefaultBucketUrl(KEY, 'avatars')).toBeUndefined()
    expect(rebindDefaultBucketUrl(42, 'avatars')).toBeUndefined()
    expect(
      rebindDefaultBucketUrl([metadata(`/api/buckets/default/files/${KEY}`)], 'avatars')
    ).toBeUndefined()
  })

  test('is a no-op for an object carrying no string url', () => {
    expect(rebindDefaultBucketUrl({ filename: 'portrait.png' }, 'avatars')).toBeUndefined()
    expect(rebindDefaultBucketUrl({ url: 42 }, 'avatars')).toBeUndefined()
  })
})

/** Build an App from raw table literals, bypassing schema decoding. */
const makeApp = (tables: readonly unknown[]): App =>
  ({ name: 'Test', buckets: [{ name: 'avatars' }], tables }) as unknown as App

const boundColumn = (name: string) => ({
  id: 2,
  name,
  type: 'single-attachment',
  bucket: 'avatars',
  storeMetadata: true,
})

describe('collectRepairTargets', () => {
  test('targets a bucket-bound storeMetadata column', () => {
    const app = makeApp([{ id: 1, name: 'profiles', fields: [boundColumn('avatar')] }])
    expect(collectRepairTargets(app)).toEqual([
      { relation: 'profiles', primaryKey: 'id', column: 'avatar', bucket: 'avatars' },
    ])
  })

  test('resolves a lookup-bearing table to its PHYSICAL base table, not the view', () => {
    // The assertion a migration attachment URL backfill spec structurally cannot
    // make: the view's INSTEAD OF UPDATE triggers would forward a mis-targeted
    // UPDATE to the base table anyway, so only this can prove the choice.
    const app = makeApp([
      { id: 2, name: 'teams', fields: [{ id: 1, name: 'name', type: 'single-line-text' }] },
      {
        id: 3,
        name: 'members',
        fields: [
          {
            id: 1,
            name: 'team_id',
            type: 'relationship',
            relatedTable: 'teams',
            relationType: 'many-to-one',
          },
          boundColumn('badge'),
          {
            id: 3,
            name: 'team_name',
            type: 'lookup',
            relationshipField: 'team_id',
            relatedField: 'name',
          },
        ],
      },
    ])
    expect(collectRepairTargets(app)).toEqual([
      { relation: 'members_base', primaryKey: 'id', column: 'badge', bucket: 'avatars' },
    ])
  })

  test('honours a declared single-column primary key', () => {
    const app = makeApp([
      {
        id: 1,
        name: 'profiles',
        primaryKey: { type: 'uuid', field: 'profile_id' },
        fields: [boundColumn('avatar')],
      },
    ])
    expect(collectRepairTargets(app)[0]?.primaryKey).toBe('profile_id')
  })

  test('targets a column that declares no bucket onto the built-in system bucket', () => {
    const app = makeApp([
      {
        id: 1,
        name: 'profiles',
        fields: [{ id: 2, name: 'resume', type: 'single-attachment', storeMetadata: true }],
      },
    ])
    expect(collectRepairTargets(app).map((t) => [t.column, t.bucket])).toEqual([
      ['resume', 'system'],
    ])
  })

  test('leaves an unbound column alone when the app declares its own `default` bucket', () => {
    const app = {
      ...makeApp([
        {
          id: 1,
          name: 'profiles',
          fields: [{ id: 2, name: 'resume', type: 'single-attachment', storeMetadata: true }],
        },
      ]),
      buckets: [{ name: 'default' }],
    } as unknown as App
    expect(collectRepairTargets(app)).toEqual([])
  })

  test("never adopts the app's only declared bucket for an unbound column", () => {
    // The app below declares exactly one bucket and it is `avatars`, so an
    // implementation resolving the fallback to `buckets[0].name` would corrupt
    // this column.
    const app = makeApp([
      {
        id: 1,
        name: 'profiles',
        fields: [
          boundColumn('avatar'),
          { id: 3, name: 'resume', type: 'single-attachment', storeMetadata: true },
        ],
      },
    ])
    expect(collectRepairTargets(app).map((t) => [t.column, t.bucket])).toEqual([
      ['avatar', 'avatars'],
      ['resume', 'system'],
    ])
  })

  test('skips a column literally bound to the bucket named `default`', () => {
    const app = makeApp([
      {
        id: 1,
        name: 'profiles',
        fields: [
          {
            id: 2,
            name: 'avatar',
            type: 'single-attachment',
            bucket: 'default',
            storeMetadata: true,
          },
        ],
      },
    ])
    expect(collectRepairTargets(app)).toEqual([])
  })

  test('skips a bound column without storeMetadata — it stores a bare key, never a url', () => {
    const app = makeApp([
      {
        id: 1,
        name: 'profiles',
        fields: [{ id: 2, name: 'avatar', type: 'single-attachment', bucket: 'avatars' }],
      },
    ])
    expect(collectRepairTargets(app)).toEqual([])
  })

  test('skips multiple-attachments, which is no repair target', () => {
    const app = makeApp([
      {
        id: 1,
        name: 'profiles',
        fields: [
          {
            id: 2,
            name: 'papers',
            type: 'multiple-attachments',
            bucket: 'avatars',
            storeMetadata: true,
          },
        ],
      },
    ])
    expect(collectRepairTargets(app)).toEqual([])
  })

  test('returns no targets when the app declares no tables', () => {
    expect(collectRepairTargets({ name: 'Test' } as unknown as App)).toEqual([])
  })
})

/** `profiles` holding one default-bound avatar URL, and `teams` holding none. */
const databaseOf = (): DatabaseService => {
  const sqlite = new SqliteDatabase(':memory:')
  sqlite.run('CREATE TABLE profiles (id INTEGER PRIMARY KEY, avatar TEXT)')
  sqlite.run('CREATE TABLE teams (id INTEGER PRIMARY KEY, logo TEXT)')
  sqlite
    .prepare('INSERT INTO profiles VALUES (1, ?)')
    .run(JSON.stringify(metadata(`/api/buckets/default/files/${KEY}`)))
  sqlite
    .prepare('INSERT INTO teams VALUES (1, ?)')
    .run(JSON.stringify(metadata(`/api/buckets/avatars/files/${KEY}`)))
  return {
    client: makeSerializedSqliteClient(sqlite, {
      logQuery: () => undefined,
    }) as unknown as PortableDb,
    dialect: dialectOf('sqlite'),
  }
}

const generationOf = (appId: string, table: string): number =>
  Effect.runSync(
    Effect.gen(function* () {
      return yield* (yield* WriteGenerations).current(appId, table)
    }).pipe(Effect.provide(WriteGenerationsLive))
  )

describe('runAttachmentUrlBackfill', () => {
  test('moves the generation of the table it rewrote, once, and of no other', async () => {
    const app = {
      ...makeApp([
        { id: 1, name: 'profiles', fields: [boundColumn('avatar')] },
        { id: 2, name: 'teams', fields: [boundColumn('logo')] },
      ]),
      name: 'backfill-generations',
    } as App

    await runAttachmentUrlBackfill(databaseOf(), app)

    // `teams` held nothing to rewrite: it holds what every unwritten table holds.
    const unwritten = generationOf(app.name, 'never_written_by_any_test')
    expect(generationOf(app.name, 'profiles')).toBeGreaterThan(unwritten)
    expect(generationOf(app.name, 'teams')).toBe(unwritten)
  })
})
