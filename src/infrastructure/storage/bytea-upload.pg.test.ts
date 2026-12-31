/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A replacing write on the database provider is one transaction: the catalog
 * row and its payload land together or not at all. Pinned against a real
 * catalog (a PostgreSQL testcontainer migrated to the current schema), with a
 * transaction handle whose payload statement fails.
 */

import { SQL } from 'bun'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sql'
import { Effect } from 'effect'
import { UNATTRIBUTED_BUCKET } from '@/application/ports/services/storage-service'
import { organizationErasingIn } from '@/domain/errors/organization-erasing-error'
import { runMigrations } from '@/infrastructure/database/drizzle/migrate'
import {
  postgresContainerGate,
  startPostgresTestContainer,
} from '@/infrastructure/database/drizzle/postgres-test-container'
import { byteaUploadCreateOnlyIn } from './bytea-create-only'
import { byteaUploadIn, type ByteaTransactor } from './bytea-upload'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'
import type { RawSqlRunner } from '@/infrastructure/database/sql/dialect-execute'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'

const dockerReachable = postgresContainerGate(
  'bytea-upload.pg',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

const encode = (text: string): Uint8Array => new TextEncoder().encode(text)

describe.skipIf(!dockerReachable)('byteaUpload — the row and its payload are one write', () => {
  let container: StartedPostgreSqlContainer
  let client: SQL
  let database: ByteaTransactor
  let priorDatabaseUrl: string | undefined

  beforeAll(async () => {
    container = await startPostgresTestContainer()
    const url = container.getConnectionUri()
    await Effect.runPromise(runMigrations({ dialect: 'postgres', databaseUrl: url }))
    // `executeRaw` picks its dialect from DATABASE_URL on every call.
    priorDatabaseUrl = process.env['DATABASE_URL']
    process.env['DATABASE_URL'] = url
    client = new SQL(url)
    database = drizzle({ client }) as unknown as ByteaTransactor
  }, 180_000)

  afterAll(async () => {
    if (priorDatabaseUrl === undefined) delete process.env['DATABASE_URL']
    else process.env['DATABASE_URL'] = priorDatabaseUrl
    await client?.close()
    await container?.stop()
  })

  /** The same database, whose third statement in a transaction — the payload — fails. */
  const payloadFails = (): ByteaTransactor => ({
    transaction: (run) =>
      database.transaction((tx) => {
        let statements = 0
        const execute: RawSqlRunner['execute'] = (query) => {
          statements += 1
          return statements === 3
            ? Promise.reject(new Error('payload write failed'))
            : tx.execute?.(query)
        }
        return run(Object.assign(Object.create(tx) as typeof tx, { execute }))
      }),
  })

  const stored = async (key: string) => {
    const rows = (await client.unsafe(
      `SELECT m.size, m.mime_type, b.content
         FROM system.file_storage_metadata m
         LEFT JOIN system.file_storage_bytea b ON b.metadata_id = m.id
        WHERE m.key = $1`,
      [key]
    )) as { size: number; mime_type: string; content: Uint8Array | null }[]
    const row = rows[0]
    return row === undefined
      ? undefined
      : {
          size: Number(row.size),
          mimeType: row.mime_type,
          content: row.content === null ? null : new TextDecoder().decode(row.content),
        }
  }

  test('a replace whose payload fails leaves the previous row and bytes unchanged', async () => {
    const key = 'handovers/rota-week-42.txt'
    const target = { bucket: 'handovers', uploadedById: undefined }
    await byteaUploadIn(database)(key, encode('v1'), 'text/plain', target)

    await expect(
      byteaUploadIn(payloadFails())(key, encode('version two'), 'text/csv', target)
    ).rejects.toThrow('payload write failed')

    expect(await stored(key)).toEqual({ size: 2, mimeType: 'text/plain', content: 'v1' })
  })

  test('a fresh key whose payload fails leaves no row behind', async () => {
    const key = 'handovers/rota-week-43.txt'
    const target = { bucket: 'handovers', uploadedById: undefined }

    await expect(
      byteaUploadIn(payloadFails())(key, encode('new'), 'text/plain', target)
    ).rejects.toThrow('payload write failed')

    expect(await stored(key)).toBeUndefined()
  })

  test('a replace of a file another store keeps owes its delete there, for the organisation of the file', async () => {
    const store = 'local:2b1a0f9e-8d7c-4b6a-9e5d-4c3b2a1f0e9d'
    const keys = ['plans/site.pdf', 'plans/roof.pdf']
    for (const key of keys) {
      await client.unsafe(
        `INSERT INTO system.file_storage_metadata
           (id, key, filename, mime_type, size, storage_provider, store, bucket, organization_id)
         VALUES ($1, $1, $1, 'application/pdf', 2, 'local', $2, 'plans', $3)`,
        [key, store, key === 'plans/site.pdf' ? 'org-a' : null]
      )
    }
    // Already owed for another organisation: a file naming none keeps that name.
    await client.unsafe(
      `INSERT INTO system.owed_object_deletes (store, key, token, organization_id)
       VALUES ($1, 'plans/roof.pdf', 'earlier', 'org-b')`,
      [store]
    )
    for (const key of keys) {
      await byteaUploadIn(database)(key, encode('v2'), 'application/pdf', 'plans')
    }
    const owed = (await client.unsafe(
      `SELECT key, organization_id FROM system.owed_object_deletes
        WHERE store = $1 AND token <> 'earlier' ORDER BY key`,
      [store]
    )) as readonly { readonly key: string; readonly organization_id: string }[]
    expect(owed.map((row) => [row.key, row.organization_id])).toEqual([
      ['plans/roof.pdf', 'org-b'],
      ['plans/site.pdf', 'org-a'],
    ])
  })

  test('a file of an organisation being erased is refused, new or replaced, and another one’s is kept', async () => {
    await client.unsafe(
      `INSERT INTO auth.organization (id, name, slug, erasing_since)
       VALUES ('leaving', 'Leaving', 'leaving', now()), ('staying', 'Staying', 'staying', NULL)`
    )
    const createOnly = byteaUploadCreateOnlyIn(database as unknown as PortableDb)
    const write = { bytes: encode('v1'), type: 'text/plain' }
    for (const organization of ['leaving', 'staying']) {
      const target = { bucket: 'briefs', uploadedById: undefined, organizationId: organization }
      const [created, replaced] = [`briefs/${organization}-1.txt`, `briefs/${organization}-2.txt`]
      const outcomes = [
        await Effect.runPromise(
          Effect.result(createOnly(created, write.bytes, write.type, target))
        ).then((result) => (result._tag === 'Failure' ? result.failure : undefined)),
        await byteaUploadIn(database)(replaced, write.bytes, write.type, target).catch(
          (error: unknown) => error
        ),
      ]
      const refused = organization === 'leaving'
      expect(outcomes.map(organizationErasingIn)).toEqual([refused, refused])
      expect((await stored(created))?.content).toBe(refused ? undefined : 'v1')
      expect((await stored(replaced))?.content).toBe(refused ? undefined : 'v1')
    }
  })

  /** The row's bucket beside what {@link stored} reads: what a refused write must not move. */
  const storedWithBucket = async (key: string) => {
    const rows = (await client.unsafe(
      `SELECT bucket FROM system.file_storage_metadata WHERE key = $1`,
      [key]
    )) as { bucket: string | null }[]
    return { ...(await stored(key)), bucket: rows[0]?.bucket ?? null }
  }

  describe('a replace onto a key the catalog binds to another bucket is refused as not found', () => {
    test('a write in another bucket leaves the row and its bytes unchanged', async () => {
      const key = 'handovers/payslip-2026-09.txt'
      await byteaUploadIn(database)(key, encode('v1'), 'text/plain', 'handovers')

      await expect(
        byteaUploadIn(database)(key, encode('payroll copy'), 'text/csv', 'payroll')
      ).rejects.toMatchObject({ _tag: 'StorageObjectNotFound', key })

      expect(await storedWithBucket(key)).toEqual({
        size: 2,
        mimeType: 'text/plain',
        content: 'v1',
        bucket: 'handovers',
      })
    })

    test('a write naming no bucket leaves a bucket-bound row and its bytes unchanged', async () => {
      const key = 'handovers/rota-week-44.txt'
      await byteaUploadIn(database)(key, encode('v1'), 'text/plain', 'handovers')

      await expect(
        byteaUploadIn(database)(key, encode('overwritten'), 'text/csv', UNATTRIBUTED_BUCKET)
      ).rejects.toMatchObject({ _tag: 'StorageObjectNotFound', key })

      expect(await storedWithBucket(key)).toEqual({
        size: 2,
        mimeType: 'text/plain',
        content: 'v1',
        bucket: 'handovers',
      })
    })

    test('a bucket write leaves a row no bucket records, and its bytes, unchanged', async () => {
      const key = 'automations/export-week-44.csv'
      await byteaUploadIn(database)(key, encode('v1'), 'text/csv', UNATTRIBUTED_BUCKET)

      await expect(
        byteaUploadIn(database)(key, encode('claimed'), 'text/plain', 'handovers')
      ).rejects.toMatchObject({ _tag: 'StorageObjectNotFound', key })

      expect(await storedWithBucket(key)).toEqual({
        size: 2,
        mimeType: 'text/csv',
        content: 'v1',
        bucket: null,
      })
    })
  })
})
