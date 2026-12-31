/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { StorageService } from '@/application/ports/services/storage-service'
import { SYSTEM_USER_ID } from '@/domain/models/app/auth/guest-session'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { attachmentLinkStripFor } from './attachment-link-withholding'
import type { App } from '@/domain/models/app'
import type { TransformedRecord } from '@/domain/models/app/tables/record-transformer-service'

/**
 * The link strip reads the catalogue ONCE per bucket for a page of records,
 * whatever the number of attachments on it, and withholds exactly the links
 * of the files the reader's download condition refuses.
 */

const app = {
  name: 'expense-claims',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  buckets: [
    {
      name: 'receipts',
      permissions: {
        download: 'authenticated',
        fileRules: {
          download: { when: { field: 'uploadedBy', operator: 'eq', value: '$currentUser.id' } },
        },
      },
    },
  ],
  tables: [
    {
      id: 1,
      name: 'claims',
      fields: [{ id: 2, name: 'receipt', type: 'single-attachment', bucket: 'receipts' }],
    },
  ],
} as unknown as App

/** Twenty claims, each with one receipt: the even ones Anna's, the odd ones Bruno's. */
const KEYS = Array.from({ length: 20 }, (_, index) => `receipt-${index}.pdf`)
const ownerOf = (key: string): string => (Number(key.split(/[-.]/)[1]) % 2 === 0 ? 'anna' : 'bruno')

const page: readonly TransformedRecord[] = KEYS.map((key, index) => ({
  id: String(index),
  fields: { receipt: { key, signedUrl: `/signed?path=${key}&token=t`, signedUrlExpiresAt: 'x' } },
  createdAt: '2026-11-16T10:00:00.000Z',
  updatedAt: '2026-11-16T10:00:00.000Z',
}))

/** A catalogue that counts its reads and records every file as uploaded by its owner. */
const countingStorage = () => {
  const reads = { facts: 0, single: 0 }
  const service = {
    catalogFacts: (keys: readonly string[]) =>
      Effect.sync(() => {
        reads.facts += 1
        return new Map(
          keys.map((key) => [key, { contentType: 'application/pdf', uploadedBy: ownerOf(key) }])
        )
      }),
    getMetadata: () =>
      Effect.suspend(() => {
        reads.single += 1
        return Effect.die('a page must not read the catalogue key by key')
      }),
  } as unknown as Effect.Success<typeof StorageService>
  return { reads, service }
}

/** An account store that fails the test if anyone reads a role from it. */
const noRoleReads = {
  getUserRole: () => Effect.die('a reserved id must never have its role looked up'),
} as unknown as Effect.Success<typeof AuthRepository>

/** The strip of the page for `reader`, its role never read from the account store. */
const stripAs = (
  storage: Effect.Success<typeof StorageService>,
  reader: { readonly userId: string; readonly role?: string }
) =>
  Effect.runPromise(
    attachmentLinkStripFor(page, { app, tableName: 'claims', ...reader }).pipe(
      Effect.provideService(StorageService, storage),
      Effect.provideService(AuthRepository, noRoleReads),
      Effect.provideService(
        DataSourceRepository,
        {} as Effect.Success<typeof DataSourceRepository>
      ),
      Effect.provideService(TableRepository, {} as Effect.Success<typeof TableRepository>),
      withinReach(NEUTRAL_REACH)
    )
  )

/** The download link a record's receipt carries after the strip, if any. */
const linkOf = (
  take: (fields: TransformedRecord['fields']) => Readonly<TransformedRecord['fields']>,
  record: TransformedRecord
): unknown => (take(record.fields)['receipt'] as Record<string, unknown>)['signedUrl']

const strip = (storage: Effect.Success<typeof StorageService>) =>
  Effect.runPromise(
    attachmentLinkStripFor(page, {
      app,
      tableName: 'claims',
      userId: 'anna',
      role: 'member',
    }).pipe(
      Effect.provideService(StorageService, storage),
      Effect.provideService(AuthRepository, {} as Effect.Success<typeof AuthRepository>),
      Effect.provideService(
        DataSourceRepository,
        {} as Effect.Success<typeof DataSourceRepository>
      ),
      Effect.provideService(TableRepository, {} as Effect.Success<typeof TableRepository>),
      withinReach(NEUTRAL_REACH)
    )
  )

describe('attachmentLinkStripFor', () => {
  test('reads the catalogue once for a page of twenty records holding twenty keys', async () => {
    const { reads, service } = countingStorage()
    await strip(service)
    expect(reads).toEqual({ facts: 1, single: 0 })
  })

  test('withholds the links of the files the condition refuses, and only those', async () => {
    const { service } = countingStorage()
    const take = await strip(service)
    const linked = page
      .map((record) => take(record.fields)['receipt'] as Record<string, unknown>)
      .filter((value) => value['signedUrl'] !== undefined)
      .map((value) => value['key'])
    expect(linked).toEqual(KEYS.filter((key) => ownerOf(key) === 'anna'))
  })

  test('the engine reader its call site names an administrator keeps every link', async () => {
    const { reads, service } = countingStorage()
    const take = await stripAs(service, { userId: SYSTEM_USER_ID, role: 'admin' })
    expect(page.every((record) => linkOf(take, record) !== undefined)).toBe(true)
    expect(reads.single).toBe(0)
  })

  test('the reserved system id, with no role or a narrowed one, is judged as a visitor and its role is never read', async () => {
    for (const role of [undefined, 'member'] as const) {
      const { service } = countingStorage()
      const take = await stripAs(service, {
        userId: SYSTEM_USER_ID,
        ...(role === undefined ? {} : { role }),
      })
      expect(page.filter((record) => linkOf(take, record) !== undefined)).toEqual([])
    }
  })
})
