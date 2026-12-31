/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for `GET /api/admin/buckets/:bucketName/files`.
 *
 * The bucket **file browser** read endpoint — powers the admin dashboard's
 * `/_admin/files` file browser. Drill-in sibling to the bucket index
 * (`list.spec.ts`) and the aggregate chart (`overview.spec.ts`).
 *
 * The contract is `{ items: [{ key, filename, size, mimeType, createdAt }], nextCursor, totalBytes
 * }`, read from `system.file_storage_metadata`, with a cursor, a sort, a mimeType filter and an
 * audit emit.
 *
 * Source story: docs/user-stories/as-business-admin/admin/buckets/files.md
 * Schemas:
 *   - Response — src/domain/models/api/admin/buckets/files.ts
 *   - Shared cursor — src/domain/models/api/cursor-pagination.ts
 *   - Audit emit — src/domain/models/api/admin/audit-log/action-catalog.ts (`bucket.files.queried`)
 *
 * Admin / operator read tiers (auditor inherits read).
 * All unauthorized paths return 404, never 401/403.
 */

import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { bucketFilesResponseSchema } from '@/domain/models/api/admin/buckets/files'
import { bucketFileUploadResponseSchema } from '@/domain/models/api/admin/buckets/upload'
import { SYSTEM_BUCKET_ID, bucketIdForName } from '@/domain/models/app/buckets/bucket-identity'
import { clickRowAction } from '@/specs/admin/_row-actions'
import { saveConsoleLanguage } from '@/specs/admin/console/_helpers'
import { test, expect, eachDialect } from '@/specs/fixtures'
import { makeTestPdf } from '@/specs/fixtures/documents'
import { makeTestPng } from '@/specs/fixtures/image'
import {
  holdInsertsOn,
  releaseInsertsOn,
  waitForHeldInserts,
} from '@/specs/helpers/held-database-writes'
import type { APIRequestContext, Locator, Page } from '@playwright/test'

/**
 * Upload `count` distinct files (each a known size + mimeType) to the default
 * bucket so the file-browser projection has deterministic rows to enumerate.
 * Returns nothing — the specs read the rows back through the admin endpoint.
 */
/**
 * Bytes that ARE what `name` says. An upload is typed by its content, so a
 * `.png` must carry PNG bytes and a `.pdf` PDF bytes, or it is stored as the
 * text its filler reads as. The real file is padded to `size` (never cut below
 * it), so the size-ordering criteria keep their spread; any other name gets
 * `size` bytes of `fill`.
 */
const fileBytes = (name: string, size: number, fill = 'x'): Buffer => {
  const real = name.endsWith('.png')
    ? makeTestPng(2, 1)
    : name.endsWith('.pdf')
      ? makeTestPdf([name])
      : name.endsWith('.svg')
        ? Buffer.from('<svg/>')
        : Buffer.alloc(0)
  const padding = Math.max(0, size - real.length)
  return Buffer.concat([real, Buffer.alloc(padding, real.length === 0 ? fill : ' ')])
}

const FILES_FIXTURE = [
  { name: 'alpha.txt', mimeType: 'text/plain', bytes: 100 },
  { name: 'beta.png', mimeType: 'image/png', bytes: 2048 },
  { name: 'gamma.png', mimeType: 'image/png', bytes: 512 },
  { name: 'delta.pdf', mimeType: 'application/pdf', bytes: 4096 },
] as const

test.describe('US-ADMIN-BUCKETS-FILES: browse the files inside a storage bucket', () => {
  test(
    'ADMIN-BUCKETS-FILES-001: admin role receives 200 with the canonical file-browser shape',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, request, startServerWithSchema, signIn }) => {
      // GIVEN: A Sovrium app with auth enabled and an admin bootstrapped, plus
      // one known file uploaded to the default bucket so the projection has at
      // least one row whose key/filename/size/mimeType/createdAt the canonical
      // shape can be asserted against.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Files Admin',
          },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      const buffer = Buffer.alloc(256, 'A')
      const uploadResp = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'first-file.txt', mimeType: 'text/plain', buffer },
        },
      })
      expect(uploadResp.ok()).toBe(true)

      // WHEN: Admin reads /api/admin/buckets/system/files
      const response = await page.request.get('/api/admin/buckets/system/files')

      // THEN: 200 with a body that parses cleanly against the canonical
      // cursor-paginated file-browser schema (items + nextCursor + totalBytes).
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(bucketFilesResponseSchema)(await response.json())

      // AND: At least one file is present and carries the full row shape.
      expect(parsed.items.length).toBeGreaterThanOrEqual(1)
      const first = parsed.items[0]!
      expect(typeof first.key).toBe('string')
      expect(first.key.length).toBeGreaterThan(0)
      expect(typeof first.filename).toBe('string')
      expect(first.size).toBeGreaterThanOrEqual(0)
      expect(typeof first.mimeType).toBe('string')
      // createdAt is a round-trippable ISO 8601 timestamp.
      expect(new Date(first.createdAt).toISOString()).toBe(first.createdAt)

      // AND: totalBytes accompanies the page (>= the 256-byte upload) so the
      // file-browser quota bar renders without a second round-trip.
      expect(parsed.totalBytes).toBeGreaterThanOrEqual(256)
    }
  )

  test(
    'ADMIN-BUCKETS-FILES-002: operator role receives 200 with the same canonical shape',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, request, startServerWithSchema, signIn, signUp, adminSetRole }) => {
      // GIVEN: An admin bootstraps + promotes a fresh user to `operator`, then
      // uploads one file so the operator's read returns a non-empty page.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Files Admin',
          },
        }
      )
      const opAuth = await signUp({
        email: 'operator@example.com',
        password: 'OperatorPass123!',
        name: 'Files Operator',
      })
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
      await adminSetRole(opAuth.user.id, 'operator')

      const buffer = Buffer.alloc(128, 'B')
      const uploadResp = await request.post('/api/buckets/system/files', {
        multipart: { file: { name: 'op-file.txt', mimeType: 'text/plain', buffer } },
      })
      expect(uploadResp.ok()).toBe(true)

      // WHEN: Operator signs in and browses the bucket files
      await signIn({ email: 'operator@example.com', password: 'OperatorPass123!' })
      const response = await page.request.get('/api/admin/buckets/system/files')

      // THEN: 200 with the same canonical shape — operators can read.
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(bucketFilesResponseSchema)(await response.json())
      expect(Array.isArray(parsed.items)).toBe(true)
      // AND: nextCursor is either null (single page) or an opaque string token.
      expect(parsed.nextCursor === null || typeof parsed.nextCursor === 'string').toBe(true)
    }
  )

  test(
    'ADMIN-BUCKETS-FILES-004: unauthenticated and member callers receive 404 (not 401/403)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signOut, createAuthenticatedMember }) => {
      // GIVEN: A running Sovrium app with auth enabled. Both reject paths are
      // exercised in one test (anti-enumeration applies identically to
      // unauthenticated callers and to signed-in non-admin tiers) — one AC ID
      // (-004), one spec, two assertions.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })

      // Defensive sign-out: the session may carry over from a previous test in
      // the same Playwright worker.
      await signOut()

      // WHEN: Unauthenticated caller hits the endpoint
      const anonResponse = await page.request.get('/api/admin/buckets/system/files')

      // THEN: 404 — anti-enum rule (S1, keystone §6.4) forbids 401/403 because
      // either leaks the existence of the admin route surface.
      expect(anonResponse.status()).toBe(404)

      // AND: A signed-in `member` (the default app role) hits the same route
      await createAuthenticatedMember({
        email: 'member@example.com',
        password: 'MemberPass123!',
        name: 'App Member',
      })
      const memberResponse = await page.request.get('/api/admin/buckets/system/files')

      // THEN: 404 again — non-admin tiers receive 404, never 403.
      expect(memberResponse.status()).toBe(404)
    }
  )

  test(
    'ADMIN-BUCKETS-FILES-005: cursor pagination works end-to-end',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, request, startServerWithSchema, signIn }) => {
      // GIVEN: A Sovrium app with admin bootstrapped and FOUR files uploaded so
      // that ?limit=2 forces a genuine multi-page walk (not a degenerate
      // single-page case).
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Files Admin',
          },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      for (const f of FILES_FIXTURE) {
        const buffer = fileBytes(f.name, f.bytes, 'x')
        const uploadResp = await request.post('/api/buckets/system/files', {
          multipart: { file: { name: f.name, mimeType: f.mimeType, buffer } },
        })
        expect(uploadResp.ok()).toBe(true)
      }

      // WHEN: Admin requests the first page with limit=2
      const firstPage = await page.request.get('/api/admin/buckets/system/files?limit=2')
      expect(firstPage.status()).toBe(200)
      const firstParsed = decodeOrThrow(bucketFilesResponseSchema)(await firstPage.json())

      // THEN: Exactly two items on the first page and a non-null cursor (four
      // files total means a second page exists).
      expect(firstParsed.items).toHaveLength(2)
      expect(firstParsed.nextCursor).not.toBeNull()
      // AND: totalBytes is the bucket total (all four files), invariant across
      // pages — NOT the current page's 2-file sum.
      const expectedTotal = FILES_FIXTURE.reduce((sum, f) => sum + f.bytes, 0)
      expect(firstParsed.totalBytes).toBeGreaterThanOrEqual(expectedTotal)

      // AND: Passing the cursor back returns the next page with distinct keys.
      const secondPage = await page.request.get(
        `/api/admin/buckets/system/files?limit=2&cursor=${encodeURIComponent(firstParsed.nextCursor!)}`
      )
      expect(secondPage.status()).toBe(200)
      const secondParsed = decodeOrThrow(bucketFilesResponseSchema)(await secondPage.json())
      expect(secondParsed.items.length).toBeGreaterThanOrEqual(1)

      const firstKeys = new Set(firstParsed.items.map((i) => i.key))
      for (const item of secondParsed.items) {
        expect(firstKeys.has(item.key)).toBe(false)
      }
      // AND: totalBytes is identical across pages (the bucket total does not
      // change as you paginate).
      expect(secondParsed.totalBytes).toBe(firstParsed.totalBytes)
    }
  )

  test(
    'ADMIN-BUCKETS-FILES-006: sort=size and sort=date order the page (asc + desc)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, request, startServerWithSchema, signIn }) => {
      // GIVEN: A Sovrium app with admin bootstrapped and four files of distinct
      // sizes uploaded, so both sort keys have a non-trivial ordering to assert.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Files Admin',
          },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      for (const f of FILES_FIXTURE) {
        const buffer = fileBytes(f.name, f.bytes, 'x')
        const uploadResp = await request.post('/api/buckets/system/files', {
          multipart: { file: { name: f.name, mimeType: f.mimeType, buffer } },
        })
        expect(uploadResp.ok()).toBe(true)
      }

      // WHEN: Admin sorts by size descending (largest first)
      const sizeDesc = await page.request.get(
        '/api/admin/buckets/system/files?sort=size&order=desc&limit=200'
      )
      expect(sizeDesc.status()).toBe(200)
      const sizeDescParsed = decodeOrThrow(bucketFilesResponseSchema)(await sizeDesc.json())

      // THEN: Sizes are monotonically non-increasing.
      const sizes = sizeDescParsed.items.map((i) => i.size)
      for (let i = 1; i < sizes.length; i++) {
        expect(sizes[i]!).toBeLessThanOrEqual(sizes[i - 1]!)
      }
      // AND: The largest fixture file (delta.pdf, 4096) is first.
      expect(sizeDescParsed.items[0]!.size).toBe(4096)

      // WHEN: Admin sorts by size ascending (smallest first)
      const sizeAsc = await page.request.get(
        '/api/admin/buckets/system/files?sort=size&order=asc&limit=200'
      )
      expect(sizeAsc.status()).toBe(200)
      const sizeAscParsed = decodeOrThrow(bucketFilesResponseSchema)(await sizeAsc.json())

      // THEN: Sizes are monotonically non-decreasing (the reverse ordering).
      const ascSizes = sizeAscParsed.items.map((i) => i.size)
      for (let i = 1; i < ascSizes.length; i++) {
        expect(ascSizes[i]!).toBeGreaterThanOrEqual(ascSizes[i - 1]!)
      }
      expect(sizeAscParsed.items[0]!.size).toBe(100)

      // WHEN: Admin sorts by date descending (newest first, the default key)
      const dateDesc = await page.request.get(
        '/api/admin/buckets/system/files?sort=date&order=desc&limit=200'
      )
      expect(dateDesc.status()).toBe(200)
      const dateDescParsed = decodeOrThrow(bucketFilesResponseSchema)(await dateDesc.json())

      // THEN: createdAt timestamps are monotonically non-increasing.
      const stamps = dateDescParsed.items.map((i) => new Date(i.createdAt).getTime())
      for (let i = 1; i < stamps.length; i++) {
        expect(stamps[i]!).toBeLessThanOrEqual(stamps[i - 1]!)
      }
    }
  )

  test(
    'ADMIN-BUCKETS-FILES-007: type filter narrows by mimeType prefix and exact match',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, request, startServerWithSchema, signIn }) => {
      // GIVEN: A Sovrium app with admin bootstrapped and a mix of file types
      // uploaded (two image/png, one text/plain, one application/pdf) so the
      // prefix and exact filters each return a known subset.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Files Admin',
          },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      for (const f of FILES_FIXTURE) {
        const buffer = fileBytes(f.name, f.bytes, 'x')
        const uploadResp = await request.post('/api/buckets/system/files', {
          multipart: { file: { name: f.name, mimeType: f.mimeType, buffer } },
        })
        expect(uploadResp.ok()).toBe(true)
      }

      // WHEN: Admin filters by the `image/` prefix
      const prefixResp = await page.request.get(
        '/api/admin/buckets/system/files?type=image/&limit=200'
      )
      expect(prefixResp.status()).toBe(200)
      const prefixParsed = decodeOrThrow(bucketFilesResponseSchema)(await prefixResp.json())

      // THEN: Only image rows are returned (the two PNGs).
      expect(prefixParsed.items.length).toBeGreaterThanOrEqual(2)
      for (const item of prefixParsed.items) {
        expect(item.mimeType.startsWith('image/')).toBe(true)
      }

      // WHEN: Admin filters by the exact `application/pdf` type
      const exactResp = await page.request.get(
        '/api/admin/buckets/system/files?type=application/pdf&limit=200'
      )
      expect(exactResp.status()).toBe(200)
      const exactParsed = decodeOrThrow(bucketFilesResponseSchema)(await exactResp.json())

      // THEN: Every returned row is exactly application/pdf, and there is at
      // least the one we uploaded.
      expect(exactParsed.items.length).toBeGreaterThanOrEqual(1)
      for (const item of exactParsed.items) {
        expect(item.mimeType).toBe('application/pdf')
      }

      // AND: Filtering by an absent type returns an empty page with a null
      // cursor (clean end-of-stream), while totalBytes stays the bucket total
      // (the filter narrows `items`, not the bucket-wide quota figure).
      const absentResp = await page.request.get(
        '/api/admin/buckets/system/files?type=video/mp4&limit=200'
      )
      expect(absentResp.status()).toBe(200)
      const absentParsed = decodeOrThrow(bucketFilesResponseSchema)(await absentResp.json())
      expect(absentParsed.items).toHaveLength(0)
      expect(absentParsed.nextCursor).toBeNull()
      expect(absentParsed.totalBytes).toBeGreaterThanOrEqual(
        FILES_FIXTURE.reduce((sum, f) => sum + f.bytes, 0)
      )
    }
  )

  test(
    'ADMIN-BUCKETS-FILES-008: an empty bucket returns an empty page, not an error',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: A Sovrium app with admin bootstrapped and NO files uploaded. A
      // fresh install opens the file browser to an empty bucket; the contract
      // is "empty list", never a 404/500 surface error.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Files Admin',
          },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: Admin browses the (empty) default bucket
      const response = await page.request.get('/api/admin/buckets/system/files')

      // THEN: 200 with an empty, fully-formed page — the dashboard renders the
      // empty state, not an error banner.
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(bucketFilesResponseSchema)(await response.json())
      expect(parsed.items).toHaveLength(0)
      expect(parsed.nextCursor).toBeNull()
      expect(parsed.totalBytes).toBe(0)
    }
  )

  test(
    'ADMIN-BUCKETS-FILES-034: the page names in sortKeys the columns the file browser orders by',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an admin signed in to a fresh install
      await startServerWithSchema(
        { name: 'test-app', auth: { strategies: [{ type: 'emailAndPassword' }] } },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Files Admin',
          },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: the admin reads the default bucket
      const response = await page.request.get('/api/admin/buckets/system/files')

      // THEN: the page names the keys `?sort=` accepts, so a grid over it
      // offers a sort on exactly those columns
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(bucketFilesResponseSchema)(await response.json())
      expect([...parsed.sortKeys].sort()).toEqual(['createdAt', 'filename', 'mimeType', 'size'])
    }
  )

  test(
    'ADMIN-BUCKETS-FILES-009: emits bucket.files.queried with resource.type === "bucket"',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, adminSetRole }) => {
      // GIVEN: A Sovrium app with admin bootstrapped and an operator promoted.
      // The dedicated-operator pattern (not the bootstrap admin) keeps the
      // actorId filter on the audit-log query unambiguous.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Files Admin',
          },
        }
      )
      const opAuth = await signUp({
        email: 'files-op@example.com',
        password: 'OperatorPass123!',
        name: 'Files Audit Operator',
      })
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
      await adminSetRole(opAuth.user.id, 'operator')

      // WHEN: Operator signs in and browses the bucket files
      await signIn({ email: 'files-op@example.com', password: 'OperatorPass123!' })
      const filesResponse = await page.request.get('/api/admin/buckets/system/files')
      expect(filesResponse.status()).toBe(200)

      // AND: Operator queries the audit log filtered by their actorId
      const auditResponse = await page.request.get(
        `/api/admin/audit-log?actorId=${encodeURIComponent(opAuth.user.id)}&action=bucket.files.queried`
      )

      // THEN: 200 with at least one matching entry
      expect(auditResponse.status()).toBe(200)
      const auditBody = (await auditResponse.json()) as {
        items: Array<{
          action: string
          actor: { id: string | null; type: string; role: string }
          resource: { type: string; id: string }
          severity: string
          result: string
        }>
      }
      const matching = auditBody.items.filter((e) => e.action === 'bucket.files.queried')
      expect(matching.length).toBeGreaterThanOrEqual(1)

      // AND: The emit's resource.type is the canonical singular `bucket`
      // (matching the list + overview endpoints) — a uniform type across the
      // bucket domain lets `/api/admin/audit-log?resourceType=bucket` return
      // every bucket-domain action (list, overview, files) with one filter.
      const emit = matching[0]!
      expect(emit.action).toBe('bucket.files.queried')
      expect(emit.actor.id).toBe(opAuth.user.id)
      expect(emit.actor.type).toBe('user')
      expect(emit.actor.role).toBe('operator')
      expect(emit.resource.type).toBe('bucket') // NOT 'bucket.files'
      expect(emit.severity).toBe('info')
      expect(emit.result).toBe('success')
    }
  )

  test(
    'ADMIN-BUCKETS-FILES-030: browsing a declared bucket records an audit entry naming that bucket, while browsing the system bucket still names the system bucket',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an app declaring a `documents` bucket beside the built-in
      // `system` one, and an admin signed in.
      await startServerWithSchema(
        {
          name: 'audited-buckets-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          buckets: [{ name: 'documents' }],
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Audit Admin',
          },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: the admin browses the `documents` bucket, then the `system` one.
      const documentsResponse = await page.request.get('/api/admin/buckets/documents/files')
      expect(documentsResponse.status()).toBe(200)
      const systemResponse = await page.request.get('/api/admin/buckets/system/files')
      expect(systemResponse.status()).toBe(200)

      // AND: reads back the file-listing entries from the audit log.
      const auditResponse = await page.request.get(
        '/api/admin/audit-log?action=bucket.files.queried'
      )
      expect(auditResponse.status()).toBe(200)
      const entries = (
        (await auditResponse.json()) as {
          items: Array<{ action: string; resource: { type: string; id: string } }>
        }
      ).items.filter((e) => e.action === 'bucket.files.queried')

      // THEN: exactly two entries, both of type `bucket`.
      expect(entries).toHaveLength(2)
      expect(entries.map((e) => e.resource.type)).toEqual(['bucket', 'bucket'])

      // AND: one names the `documents` bucket by its own id — the id the bucket
      // list publishes for it — and the other keeps the system bucket's id. An
      // entry naming the system bucket for a `documents` browse would tell an
      // auditor the wrong bucket was read.
      const ids = entries.map((e) => e.resource.id).toSorted()
      expect(ids).toEqual([bucketIdForName('documents'), SYSTEM_BUCKET_ID].toSorted())
    }
  )

  test(
    'ADMIN-BUCKETS-FILES-031: a console upload to a declared bucket records an audit entry naming that bucket, while an upload to the system bucket still names the system bucket',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an app declaring a `documents` bucket, and an admin signed in.
      await startServerWithSchema(
        {
          name: 'audited-uploads-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          buckets: [{ name: 'documents' }],
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Upload Audit Admin',
          },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: the admin uploads a contract to `documents` through the console,
      // then a logo to `system`.
      const toDocuments = await page.request.post('/api/admin/buckets/documents/files', {
        multipart: {
          file: {
            name: 'signed-contract.pdf',
            mimeType: 'application/pdf',
            buffer: fileBytes('signed-contract.pdf', 512, 'D'),
          },
        },
      })
      expect(toDocuments.status()).toBe(201)
      const toSystem = await page.request.post('/api/admin/buckets/system/files', {
        multipart: {
          file: {
            name: 'company-logo.png',
            mimeType: 'image/png',
            buffer: fileBytes('company-logo.png', 256),
          },
        },
      })
      expect(toSystem.status()).toBe(201)

      // AND: reads back the upload entries from the audit log.
      const auditResponse = await page.request.get(
        '/api/admin/audit-log?action=bucket.file.uploaded'
      )
      expect(auditResponse.status()).toBe(200)
      const entries = (
        (await auditResponse.json()) as {
          items: Array<{ action: string; resource: { type: string; id: string } }>
        }
      ).items.filter((e) => e.action === 'bucket.file.uploaded')

      // THEN: one entry per upload, each naming the bucket that received the
      // file — `documents` by its own id, `system` by the system bucket's.
      expect(entries).toHaveLength(2)
      const ids = entries.map((e) => e.resource.id).toSorted()
      expect(ids).toEqual([bucketIdForName('documents'), SYSTEM_BUCKET_ID].toSorted())
    }
  )

  eachDialect('ADMIN-BUCKETS-FILES-REGRESSION', (dialect) => {
    test(
      'ADMIN-BUCKETS-FILES-REGRESSION: operator browses a bucket — list, sort, filter, paginate, and find the audit entry',
      { tag: ['@regression', '@domain:admin'] },
      async ({
        page,
        request,
        startServerWithSchema,
        signIn,
        signUp,
        adminSetRole,
        signOut,
        createAuthenticatedMember,
        executeQuery,
      }) => {
        test.setTimeout(150_000)

        if (dialect === 'postgres') {
          // Consolidated workflow for the bucket file-browser endpoint: operator
          // signs in, lists files in the default bucket, sorts by size, filters by
          // mimeType, walks a cursor page, then verifies the audit emit.
          //
          // Coverage map — this regression exercises every @spec test in this file:
          //   ADMIN-BUCKETS-FILES-001 (admin 200 canonical shape) — covered by the list-read step
          //   ADMIN-BUCKETS-FILES-002 (operator 200 same shape) — operator is the actor running the entire workflow
          //   ADMIN-BUCKETS-FILES-004 (unauth + member 404 anti-enum) — anti-enum gate asserted by the dedicated @spec
          //   ADMIN-BUCKETS-FILES-005 (cursor pagination round-trip) — verified by the ?limit=2 + cursor-walk step
          //   ADMIN-BUCKETS-FILES-006 (sort=size/date asc/desc) — verified by the size-desc ordering step
          //   ADMIN-BUCKETS-FILES-007 (type filter prefix + exact) — verified by the image/ prefix-filter step
          //   ADMIN-BUCKETS-FILES-008 (empty bucket empty page) — the empty-page contract is asserted by the dedicated @spec
          //   ADMIN-BUCKETS-FILES-009 (audit emit `bucket.files.queried`, resource.type='bucket') — verified by the audit-log lookup step
          //   ADMIN-BUCKETS-FILES-UPLOAD-001 (console upload returns 201 + surfaces in the list) — the write/upload flow, asserted by the dedicated @spec
          //   ADMIN-BUCKETS-FILES-UPLOAD-002 (unauthenticated + member upload 404 anti-enum) — asserted by the dedicated @spec
          let opUserId = ''
          const expectedTotal = FILES_FIXTURE.reduce((sum, f) => sum + f.bytes, 0)

          await test.step('GIVEN: admin bootstraps + operator promoted + 4 distinct files uploaded', async () => {
            await startServerWithSchema(
              {
                name: 'test-app',
                auth: { strategies: [{ type: 'emailAndPassword' }] },
              },
              {
                adminBootstrap: {
                  email: 'admin@example.com',
                  password: 'AdminPass123!',
                  name: 'Files Admin',
                },
              }
            )
            const opAuth = await signUp({
              email: 'regression-files@example.com',
              password: 'OperatorPass123!',
              name: 'Regression Files Operator',
            })
            await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
            await adminSetRole(opAuth.user.id, 'operator')
            opUserId = opAuth.user.id
          })

          await test.step('ADMIN-BUCKETS-FILES-008: before anything is uploaded, the bucket answers with an empty but fully-formed page — never an error', async () => {
            // A fresh install opens the file browser onto nothing, and the console
            // has to render an empty state rather than an error banner. This runs
            // BEFORE the fixture uploads, which is the only moment the bucket is
            // genuinely empty.
            const response = await page.request.get('/api/admin/buckets/system/files')
            expect(response.status()).toBe(200)
            const parsed = decodeOrThrow(bucketFilesResponseSchema)(await response.json())
            expect(parsed.items).toHaveLength(0)
            expect(parsed.nextCursor).toBeNull()
            expect(parsed.totalBytes).toBe(0)
          })

          await test.step('ADMIN-BUCKETS-FILES-034: the page names the columns it orders by', async () => {
            const response = await page.request.get('/api/admin/buckets/system/files')
            const parsed = decodeOrThrow(bucketFilesResponseSchema)(await response.json())
            expect([...parsed.sortKeys].sort()).toEqual([
              'createdAt',
              'filename',
              'mimeType',
              'size',
            ])
          })

          await test.step('GIVEN: four distinct files are uploaded into the default bucket', async () => {
            for (const f of FILES_FIXTURE) {
              const buffer = fileBytes(f.name, f.bytes, 'R')
              const uploadResp = await request.post('/api/buckets/system/files', {
                multipart: { file: { name: f.name, mimeType: f.mimeType, buffer } },
              })
              expect(uploadResp.ok()).toBe(true)
            }
          })

          await test.step('ADMIN-BUCKETS-FILES-001: the admin tier lists the bucket and gets 200 with the canonical file-browser shape', async () => {
            // The admin session from the GIVEN step is still live, so the canonical
            // shape is asserted for the admin tier itself rather than inferred from
            // the operator read below.
            const adminResponse = await page.request.get(
              '/api/admin/buckets/system/files?limit=200'
            )
            expect(adminResponse.status()).toBe(200)
            const adminParsed = decodeOrThrow(bucketFilesResponseSchema)(await adminResponse.json())
            expect(adminParsed.items).toHaveLength(FILES_FIXTURE.length)
            expect(adminParsed.totalBytes).toBe(expectedTotal)
          })

          await test.step('ADMIN-BUCKETS-FILES-UPLOAD-001: the console upload endpoint returns 201 and the file surfaces in the browser list at the same key', async () => {
            // The console drives its own admin-tier endpoint, NOT the public
            // /api/buckets route.
            const buffer = fileBytes('console-upload.png', 321)
            const uploadResp = await page.request.post('/api/admin/buckets/system/files', {
              multipart: { file: { name: 'console-upload.png', mimeType: 'image/png', buffer } },
            })
            expect(uploadResp.status()).toBe(201)
            const parsed = decodeOrThrow(bucketFileUploadResponseSchema)(await uploadResp.json())
            expect(parsed.success).toBe(true)
            expect(parsed.file.filename).toBe('console-upload.png')
            expect(parsed.file.mimeType).toBe('image/png')
            expect(parsed.file.size).toBe(321)
            expect(new Date(parsed.file.createdAt).toISOString()).toBe(parsed.file.createdAt)

            // The upload registered the row the list reads, and the echoed key
            // matches the list row exactly — no drift between the two projections.
            const listResp = await page.request.get('/api/admin/buckets/system/files?limit=200')
            expect(listResp.status()).toBe(200)
            const listParsed = decodeOrThrow(bucketFilesResponseSchema)(await listResp.json())
            const found = listParsed.items.find((i) => i.key === parsed.file.key)
            expect(found).toBeDefined()
            expect(found!.size).toBe(321)
          })

          await test.step('ADMIN-BUCKETS-FILES-002: the operator tier lists /api/admin/buckets/system/files and gets the SAME canonical shape', async () => {
            await signIn({ email: 'regression-files@example.com', password: 'OperatorPass123!' })
            const response = await page.request.get('/api/admin/buckets/system/files?limit=200')
            expect(response.status()).toBe(200)
            const parsed = decodeOrThrow(bucketFilesResponseSchema)(await response.json())

            // THEN: All four uploaded files surface, and totalBytes is the bucket
            // total (sum of every uploaded file).
            expect(parsed.items.length).toBeGreaterThanOrEqual(FILES_FIXTURE.length)
            expect(parsed.totalBytes).toBeGreaterThanOrEqual(expectedTotal)
          })

          await test.step('ADMIN-BUCKETS-FILES-006: sort=size and sort=date order the page, and reversing order actually reverses it', async () => {
            const sizeDesc = await page.request.get(
              '/api/admin/buckets/system/files?sort=size&order=desc&limit=200'
            )
            expect(sizeDesc.status()).toBe(200)
            const descParsed = decodeOrThrow(bucketFilesResponseSchema)(await sizeDesc.json())
            expect(descParsed.items[0]!.size).toBe(4096)
            const descSizes = descParsed.items.map((i) => i.size)
            expect(descSizes).toEqual([...descSizes].sort((a, b) => b - a))

            // asc is the mirror image — a sort that ignored `order` would return the
            // same page twice and pass a one-direction assertion.
            const sizeAsc = await page.request.get(
              '/api/admin/buckets/system/files?sort=size&order=asc&limit=200'
            )
            expect(sizeAsc.status()).toBe(200)
            const ascSizes = decodeOrThrow(bucketFilesResponseSchema)(
              await sizeAsc.json()
            ).items.map((i) => i.size)
            expect(ascSizes).toEqual([...ascSizes].sort((a, b) => a - b))
            expect(ascSizes).toEqual([...descSizes].reverse())

            // The date axis orders too, on the same two directions.
            const dateAsc = await page.request.get(
              '/api/admin/buckets/system/files?sort=date&order=asc&limit=200'
            )
            expect(dateAsc.status()).toBe(200)
            const ascDates = decodeOrThrow(bucketFilesResponseSchema)(
              await dateAsc.json()
            ).items.map((i) => new Date(i.createdAt).getTime())
            expect(ascDates).toEqual([...ascDates].sort((a, b) => a - b))
          })

          await test.step('ADMIN-BUCKETS-FILES-007: the type filter narrows by mimeType prefix AND by an exact mimeType', async () => {
            const imagesResp = await page.request.get(
              '/api/admin/buckets/system/files?type=image/&limit=200'
            )
            expect(imagesResp.status()).toBe(200)
            const prefixParsed = decodeOrThrow(bucketFilesResponseSchema)(await imagesResp.json())
            expect(prefixParsed.items.length).toBeGreaterThanOrEqual(2)
            for (const item of prefixParsed.items) {
              expect(item.mimeType.startsWith('image/')).toBe(true)
            }

            // An exact mimeType is narrower than its prefix — a filter that only
            // ever prefix-matched would return the same set for both.
            const exactResp = await page.request.get(
              '/api/admin/buckets/system/files?type=image/png&limit=200'
            )
            expect(exactResp.status()).toBe(200)
            const exactParsed = decodeOrThrow(bucketFilesResponseSchema)(await exactResp.json())
            expect(exactParsed.items.length).toBeGreaterThanOrEqual(1)
            for (const item of exactParsed.items) {
              expect(item.mimeType).toBe('image/png')
            }
            expect(exactParsed.items.length).toBeLessThanOrEqual(prefixParsed.items.length)
          })

          await test.step('AND: a ?limit=2 cursor walk returns distinct keys across pages (ADMIN-BUCKETS-FILES-005)', async () => {
            const firstPage = await page.request.get('/api/admin/buckets/system/files?limit=2')
            expect(firstPage.status()).toBe(200)
            const firstParsed = decodeOrThrow(bucketFilesResponseSchema)(await firstPage.json())
            expect(firstParsed.items).toHaveLength(2)
            expect(firstParsed.nextCursor).not.toBeNull()

            const secondPage = await page.request.get(
              `/api/admin/buckets/system/files?limit=2&cursor=${encodeURIComponent(firstParsed.nextCursor!)}`
            )
            expect(secondPage.status()).toBe(200)
            const secondParsed = decodeOrThrow(bucketFilesResponseSchema)(await secondPage.json())
            const firstKeys = new Set(firstParsed.items.map((i) => i.key))
            for (const item of secondParsed.items) {
              expect(firstKeys.has(item.key)).toBe(false)
            }
            // totalBytes is invariant across pages.
            expect(secondParsed.totalBytes).toBe(firstParsed.totalBytes)
          })

          await test.step('THEN: the audit emit is queryable with the canonical resource.type === "bucket" (ADMIN-BUCKETS-FILES-009)', async () => {
            const auditResponse = await page.request.get(
              `/api/admin/audit-log?actorId=${encodeURIComponent(opUserId)}&action=bucket.files.queried`
            )
            expect(auditResponse.status()).toBe(200)
            const auditBody = (await auditResponse.json()) as {
              items: Array<{
                action: string
                actor: { id: string | null; role: string }
                resource: { type: string; id: string }
                severity: string
                result: string
              }>
            }
            const matching = auditBody.items.find(
              (e) => e.action === 'bucket.files.queried' && e.actor.id === opUserId
            )
            expect(matching).toBeDefined()
            expect(matching!.actor.role).toBe('operator')
            expect(matching!.resource.type).toBe('bucket') // canonical, not 'bucket.files'
            expect(matching!.severity).toBe('info')
            expect(matching!.result).toBe('success')
          })

          await test.step('ADMIN-BUCKETS-FILES-004 + ADMIN-BUCKETS-FILES-UPLOAD-002: a plain member AND a signed-out caller get 404 on both the list and the upload — never 403 or 401', async () => {
            // Runs last: these end the operator session the steps above depend on.
            const buffer = Buffer.alloc(64, 'X')

            await createAuthenticatedMember({
              email: 'regression-files-member@example.com',
              password: 'MemberPass123!',
              name: 'Regression Files Member',
            })
            expect((await page.request.get('/api/admin/buckets/system/files')).status()).toBe(404)
            expect(
              (
                await page.request.post('/api/admin/buckets/system/files', {
                  multipart: { file: { name: 'member.txt', mimeType: 'text/plain', buffer } },
                })
              ).status()
            ).toBe(404)

            await signOut()
            expect((await page.request.get('/api/admin/buckets/system/files')).status()).toBe(404)
            expect(
              (
                await page.request.post('/api/admin/buckets/system/files', {
                  multipart: { file: { name: 'anon.txt', mimeType: 'text/plain', buffer } },
                })
              ).status()
            ).toBe(404)
          })
        }

        // ── Story: ADMIN-BUCKETS-FILES-AUDIT-REGRESSION ──
        if (dialect === 'postgres') {
          const auditIds = async (action: string): Promise<string[]> => {
            const response = await page.request.get(`/api/admin/audit-log?action=${action}`)
            expect(response.status()).toBe(200)
            return (
              (await response.json()) as {
                items: Array<{ action: string; resource: { id: string } }>
              }
            ).items
              .filter((e) => e.action === action)
              .map((e) => e.resource.id)
              .toSorted()
          }

          const { expectedIds } =
            await test.step('ADMIN-BUCKETS-FILES-AUDIT-REGRESSION: an admin browses and uploads to a declared bucket and to the system bucket, and each audit entry names the bucket it touched', async () => {
              await startServerWithSchema(
                {
                  name: 'audited-buckets-app',
                  auth: { strategies: [{ type: 'emailAndPassword' }] },
                  buckets: [{ name: 'documents' }],
                },
                {
                  freshDatabase: true,
                  adminBootstrap: {
                    email: 'admin@example.com',
                    password: 'AdminPass123!',
                    name: 'Audit Admin',
                  },
                }
              )
              await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
              const expectedIds = [bucketIdForName('documents'), SYSTEM_BUCKET_ID].toSorted()
              return { expectedIds }
            })

          await test.step('ADMIN-BUCKETS-FILES-030: browsing each bucket records an entry naming that bucket', async () => {
            expect((await page.request.get('/api/admin/buckets/documents/files')).status()).toBe(
              200
            )
            expect((await page.request.get('/api/admin/buckets/system/files')).status()).toBe(200)
            expect(await auditIds('bucket.files.queried')).toEqual(expectedIds)
          })

          await test.step('ADMIN-BUCKETS-FILES-031: uploading to each bucket records an entry naming that bucket', async () => {
            for (const bucket of ['documents', 'system']) {
              const response = await page.request.post(`/api/admin/buckets/${bucket}/files`, {
                multipart: {
                  file: {
                    name: `${bucket}-note.pdf`,
                    mimeType: 'application/pdf',
                    buffer: fileBytes(`${bucket}-note.pdf`, 128),
                  },
                },
              })
              expect(response.status()).toBe(201)
            }
            expect(await auditIds('bucket.file.uploaded')).toEqual(expectedIds)
          })
        }

        // ── Story: ADMIN-BUCKETS-FILES-REGRESSION-2 ──
        if (dialect === 'postgres') {
          const get = async (query: string) =>
            decodeOrThrow(bucketFilesResponseSchema)(
              await (await page.request.get(`/api/admin/buckets/system/files${query}`)).json()
            )

          await test.step('ADMIN-BUCKETS-FILES-REGRESSION-2: an operator finds a buried file by name, pages through the matches, and narrows further by type', async () => {
            // GIVEN: a bucket whose oldest file carries the term, buried under 40
            // newer ones, plus six `report` files and a mixed-case / percent-bearing
            // pair — one bucket exercising every search behaviour in sequence.
            await startServerWithSchema(
              { name: 'test-app', auth: { strategies: [{ type: 'emailAndPassword' }] } },
              {
                freshDatabase: true,
                adminBootstrap: {
                  email: 'admin@example.com',
                  password: 'AdminPass123!',
                  name: 'Search Admin',
                },
              }
            )
            await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

            await uploadFile(request, 'quarterly-forecast-needle.txt')
            for (let index = 0; index < 40; index++) {
              await uploadFile(request, `bulk-${String(index).padStart(3, '0')}.txt`)
            }
            for (let index = 0; index < 6; index++) await uploadFile(request, `report-${index}.txt`)
            await uploadFile(request, 'discount-50%-off.txt')
            const logo = await request.post('/api/buckets/system/files', {
              multipart: {
                file: {
                  name: 'logo.png',
                  mimeType: 'image/png',
                  buffer: fileBytes('logo.png', 32),
                },
              },
            })
            expect(logo.ok()).toBe(true)
          })

          await test.step('ADMIN-BUCKETS-FILES-010: a file beyond the first page is found', async () => {
            const firstPage = await get('?limit=25')
            expect(firstPage.items.some((f) => f.filename.includes('needle'))).toBe(false)
            const found = await get('?q=needle&limit=25')
            expect(found.items.map((f) => f.filename)).toEqual(['quarterly-forecast-needle.txt'])
          })

          await test.step('ADMIN-BUCKETS-FILES-011: the cursor walks matches only', async () => {
            const first = await get('?q=report&limit=4')
            expect(first.items).toHaveLength(4)
            expect(first.nextCursor).not.toBeNull()
            const second = await get(
              `?q=report&limit=4&cursor=${encodeURIComponent(first.nextCursor!)}`
            )
            expect(second.items).toHaveLength(2)
            expect(second.nextCursor).toBeNull()
          })

          await test.step('ADMIN-BUCKETS-FILES-012: an absent term yields nothing, quota intact', async () => {
            const none = await get('?q=nonexistent-zzz')
            expect(none.items).toEqual([])
            expect(none.totalBytes).toBeGreaterThan(0)
          })

          await test.step('ADMIN-BUCKETS-FILES-013: q composes with type; empty q is no search', async () => {
            expect((await get('?type=image/&q=logo')).items.map((f) => f.filename)).toEqual([
              'logo.png',
            ])
            const empty = await get('?type=image/&q=')
            expect(empty.items.map((f) => f.filename)).toEqual(['logo.png'])
            expect(empty.appliedQuery).toBeNull()
          })

          await test.step('ADMIN-BUCKETS-FILES-014: case-insensitive, literal %, echoed term', async () => {
            expect((await get('?q=QUARTERLY')).items.map((f) => f.filename)).toEqual([
              'quarterly-forecast-needle.txt',
            ])
            const percent = await get('?q=50%25')
            expect(percent.items.map((f) => f.filename)).toEqual(['discount-50%-off.txt'])
            expect(percent.appliedQuery).toBe('50%')
          })

          // Last step: it re-authenticates as a member, so it must not precede the
          // admin reads above.
          await test.step('ADMIN-BUCKETS-FILES-015: a non-admin still gets 404 with q present', async () => {
            await signUp({
              email: 'member@example.com',
              password: 'MemberPass123!',
              name: 'App Member',
            })
            await signIn({ email: 'member@example.com', password: 'MemberPass123!' })
            const res = await page.request.get('/api/admin/buckets/system/files?q=needle')
            expect(res.status()).toBe(404)
          })
        }

        // ── Story: ADMIN-BUCKETS-FILES-TYPE-FILTER-REGRESSION ──
        {
          const filenamesFor = async (type: string): Promise<readonly string[]> => {
            const response = await page.request.get(
              `/api/admin/buckets/system/files?type=${encodeURIComponent(type)}&limit=200`
            )
            expect(response.status()).toBe(200)
            const parsed = decodeOrThrow(bucketFilesResponseSchema)(await response.json())
            return parsed.items.map((file) => file.filename).sort()
          }

          await test.step('ADMIN-BUCKETS-FILES-TYPE-FILTER-REGRESSION: an operator narrows a bucket by content type and gets the same answer on either engine', async () => {
            await startServerWithSchema(
              { name: 'test-app', auth: { strategies: [{ type: 'emailAndPassword' }] } },
              {
                freshDatabase: true,
                databaseEngine: dialect,
                adminBootstrap: {
                  email: 'admin@example.com',
                  password: 'AdminPass123!',
                  name: 'Files Admin',
                },
              }
            )
            await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
            for (const name of ['alpha.png', 'beta.png', 'gamma.txt'])
              await uploadFile(request, name)
          })

          await test.step('ADMIN-BUCKETS-FILES-016: the type knob is case-sensitive and literal on both engines', async () => {
            // The control first: the knob must actually narrow, or every negative
            // assertion below is satisfied by a predicate that matches nothing.
            expect(await filenamesFor('image/')).toEqual(['alpha.png', 'beta.png'])
            expect(await filenamesFor('text/')).toEqual(['gamma.txt'])
            // Case-sensitive on both engines: on SQLite, bare `LIKE` would fold ASCII
            // case.
            expect(await filenamesFor('IMAGE/')).toEqual([])
            // The exact arm, which is the reference the prefix arm must agree with.
            expect(await filenamesFor('image/png')).toEqual(['alpha.png', 'beta.png'])
            expect(await filenamesFor('IMAGE/PNG')).toEqual([])
            // The escaping guard: empty while the escaping holds, both PNGs without it.
            expect(await filenamesFor('image%/')).toEqual([])
          })
        }

        // ── Story: ADMIN-BUCKETS-FILES-SORT-DIALECT-REGRESSION ──
        if (dialect === 'postgres') {
          await test.step('ADMIN-BUCKETS-FILES-SORT-DIALECT-REGRESSION: an operator sorts the file browser from its column headers, both directions, and an unsupported key is refused', async () => {
            await startServerWithSchema(bucketsApp, {
              freshDatabase: true,
              adminBootstrap: BUCKET_ADMIN,
            })
            await signIn({ email: BUCKET_ADMIN.email, password: BUCKET_ADMIN.password })
            for (const f of FILES_FIXTURE) {
              await request.post('/api/buckets/system/files', {
                multipart: {
                  file: { name: f.name, mimeType: f.mimeType, buffer: fileBytes(f.name, f.bytes) },
                },
              })
            }
          })

          await test.step('ADMIN-BUCKETS-FILES-017: size:desc then size:asc are honoured', async () => {
            const desc = await page.request.get(
              '/api/admin/buckets/system/files?sort=size:desc&limit=200'
            )
            expect(desc.status()).toBe(200)
            const sizes = decodeOrThrow(bucketFilesResponseSchema)(await desc.json()).items.map(
              (f) => f.size
            )
            expect(sizes).toEqual([...sizes].sort((a, b) => b - a))
            const asc = await page.request.get(
              '/api/admin/buckets/system/files?sort=size:asc&limit=200'
            )
            const ascSizes = decodeOrThrow(bucketFilesResponseSchema)(await asc.json()).items.map(
              (f) => f.size
            )
            expect(ascSizes).toEqual([...sizes].reverse())
          })

          await test.step('ADMIN-BUCKETS-FILES-018: an unsupported key is a 400, not a silent 200', async () => {
            const res = await page.request.get(
              '/api/admin/buckets/system/files?sort=nosuchfield:asc'
            )
            expect(res.status()).toBe(400)
          })
        }

        // ── Story: ADMIN-BUCKETS-FILES-SORT-VOCABULARY-REGRESSION ──
        if (dialect === 'postgres') {
          const filenamesFor = async (query: string): Promise<readonly string[]> => {
            const res = await page.request.get(`/api/admin/buckets/system/files?${query}&limit=200`)
            expect(res.status()).toBe(200)
            return decodeOrThrow(bucketFilesResponseSchema)(await res.json()).items.map(
              (f) => f.filename
            )
          }

          await test.step('ADMIN-BUCKETS-FILES-SORT-VOCABULARY-REGRESSION: an operator sorts the file browser by every column it offers, and pages through the result', async () => {
            await startServerWithSchema(bucketsApp, {
              freshDatabase: true,
              adminBootstrap: BUCKET_ADMIN,
            })
            await signIn({ email: BUCKET_ADMIN.email, password: BUCKET_ADMIN.password })
            await seedSortFixture(request)
          })

          await test.step('ADMIN-BUCKETS-FILES-019: File and Modified sort in both directions', async () => {
            expect(await filenamesFor('sort=filename:asc')).toEqual([...BY_NAME_ASC])
            expect(await filenamesFor('sort=filename:desc')).toEqual([...BY_NAME_ASC].reverse())
            expect(await filenamesFor('sort=createdAt:asc')).toEqual([...BY_UPLOAD_ORDER])
          })

          await test.step('ADMIN-BUCKETS-FILES-020: the legacy `date` spelling is an alias of createdAt', async () => {
            const canonical = await filenamesFor('sort=createdAt:desc')
            expect(await filenamesFor('sort=date:desc')).toEqual(canonical)
            expect(await filenamesFor('sort=date&order=desc')).toEqual(canonical)
          })

          await test.step('ADMIN-BUCKETS-FILES-021: the name ordering is case-insensitive', async () => {
            expect(await filenamesFor('sort=filename:asc')).toEqual([...BY_NAME_ASC])
          })

          await test.step('ADMIN-BUCKETS-FILES-022: paging the name-sorted browser yields each file once', async () => {
            const seen: string[] = []
            let cursor: string | null = null
            for (let requestCount = 0; requestCount < 10; requestCount += 1) {
              const suffix: string = cursor === null ? '' : `&cursor=${encodeURIComponent(cursor)}`
              const res = await page.request.get(
                `/api/admin/buckets/system/files?sort=filename:asc&limit=2${suffix}`
              )
              expect(res.status()).toBe(200)
              const parsed = decodeOrThrow(bucketFilesResponseSchema)(await res.json())
              seen.push(...parsed.items.map((f) => f.filename))
              cursor = parsed.nextCursor
              if (cursor === null) break
            }
            expect(seen).toEqual([...BY_NAME_ASC])
          })
        }

        // ── Story: ADMIN-BUCKETS-FILES-SYSTEM-REGRESSION ──
        if (dialect === 'postgres') {
          const { browser } =
            await test.step('ADMIN-BUCKETS-FILES-SYSTEM-REGRESSION: an operator finds a record attachment in the system bucket, with where it belongs, and loses it once the record lets go of it', async () => {
              await startServerWithSchema(
                { ...CONTRACTS_APP, languages: CONSOLE_LANGUAGES },
                { freshDatabase: true, adminBootstrap: FILES_ADMIN }
              )
              await signIn({ email: FILES_ADMIN.email, password: FILES_ADMIN.password })
              await page.goto('/_admin/profile')
              await saveConsoleLanguage(page, 'en-US')
              const browser = page.getByRole('region', { name: 'File browser' })
              return { browser }
            })

          await test.step('ADMIN-BUCKETS-FILES-027: the empty system bucket page says where its files will come from', async () => {
            await page.goto('/_admin/files/system')
            await expect(browser.getByText(SYSTEM_EMPTY_MESSAGE)).toBeVisible()
            await expect(
              page.locator('#admin-bucket-upload').locator('input[type="file"]')
            ).toHaveAttribute('aria-label', 'Upload files')
          })

          await test.step('ADMIN-BUCKETS-FILES-028: the page paints its description as the built-in bucket', async () => {
            await expect(headingBlurb(page, 'Files')).toHaveText(SYSTEM_BUCKET_BLURB_EN)
            await expectPainted(headingBlurb(page, 'Files'))
          })

          const attachedKey = await uploadPdf(request, 'documents', 'lease-rue-oberkampf.pdf')
          const looseKey = await uploadPdf(request, 'documents', 'draft-unsigned.pdf')
          const recordId = await createContract(
            request,
            'Bail commercial — rue Oberkampf',
            attachedKey
          )

          await test.step('ADMIN-BUCKETS-FILES-023: the attachment is listed with its table, record, field and owning bucket; the loose file is not', async () => {
            const listing = await systemListing(request)
            expect(listing.items.find((item) => item.key === attachedKey)).toMatchObject({
              bucket: 'documents',
              table: 'contracts',
              recordId,
              field: 'signed_copy',
            })
            expect(listing.items.some((item) => item.key === looseKey)).toBe(false)
          })

          await test.step('ADMIN-BUCKETS-FILES-025: the system bucket page shows where the attachment belongs', async () => {
            await page.goto('/_admin/files/system')
            for (const header of PROVENANCE_HEADERS) {
              await expect(
                browser.getByRole('columnheader', { name: header, exact: true })
              ).toBeVisible()
            }
            const row = browser.getByRole('row', { name: /lease-rue-oberkampf\.pdf/ })
            await expect(row.getByRole('cell', { name: 'contracts', exact: true })).toBeVisible()
            await expect(row.getByRole('cell', { name: recordCellName(recordId) })).toBeVisible()
          })

          await test.step('ADMIN-BUCKETS-FILES-026: Download reaches the bucket that holds the file', async () => {
            const fileResponse = page.waitForResponse((res) =>
              /\/api\/buckets\/[^/]+\/files\//.test(res.url())
            )
            const download = page.waitForEvent('download')
            await clickRowAction(
              browser.getByRole('row', { name: /lease-rue-oberkampf\.pdf/ }),
              'Download'
            )
            const response = await fileResponse
            expect(response.url()).toContain('/api/buckets/documents/files/')
            expect(response.status()).toBe(200)
            expect((await download).suggestedFilename()).toBe('lease-rue-oberkampf.pdf')
          })

          await test.step('ADMIN-BUCKETS-FILES-029: the declared bucket holding the file paints its own description', async () => {
            await page.goto('/_admin/files/documents')
            await expect(headingBlurb(page, 'Files')).toHaveText(DECLARED_BUCKET_BLURB_EN)
            await expectPainted(headingBlurb(page, 'Files'))
          })

          await test.step('ADMIN-BUCKETS-FILES-024: deleting the record drops the file from the system listing', async () => {
            const deleted = await request.delete(`/api/tables/contracts/records/${recordId}`)
            expect(deleted.ok()).toBe(true)
            const after = (await systemListing(request)).items.map((item) => item.key)
            expect(after).not.toContain(attachedKey)
          })
        }

        await test.step('ADMIN-BUCKETS-FILES-032: the system bucket names the record an attachment belongs to by the record’s display name — the listing carries it as recordLabel and the Record column reads it, never the record id', async () => {
          // GIVEN: a quote numbered DV-2026-0124, with a note and its PDF attached
          await startServerWithSchema(QUOTES_APP, {
            freshDatabase: true,
            adminBootstrap: FILES_ADMIN,
          })
          await signIn({ email: FILES_ADMIN.email, password: FILES_ADMIN.password })
          const key = await uploadPdf(page.request, 'system', 'devis-dv-2026-0124.pdf')
          const created = await page.request.post('/api/tables/quotes/records', {
            data: {
              notes: 'Rénovation cuisine — relance prévue lundi',
              number: 'DV-2026-0124',
              quote_pdf: key,
            },
          })
          expect(created.status()).toBe(201)
          const recordId = String(((await created.json()) as { id: number | string }).id)

          // WHEN: the system bucket's listing is read
          const response = await page.request.get('/api/admin/buckets/system/files?limit=200')
          expect(response.status()).toBe(200)
          const body = (await response.json()) as {
            items: ReadonlyArray<{ key: string; recordId?: string; recordLabel?: string | null }>
          }
          const item = body.items.find((candidate) => candidate.key === key)

          // THEN: the row keeps the record id it links to, and carries the name the
          // record's sheet heads itself with — the quote's number, not its note
          expect(item).toBeDefined()
          expect(item?.recordId).toBe(recordId)
          expect(item?.recordLabel).toBe('DV-2026-0124')

          // WHEN: the operator opens the system bucket in the console
          await page.goto('/_admin/files/system')
          const browser = page.getByRole('region', { name: 'File browser' })
          const row = browser.getByRole('row', { name: /devis-dv-2026-0124\.pdf/ })
          await expect(row).toBeVisible()

          // THEN: the cell under the Record header reads the quote's number
          const headers = await browser.getByRole('columnheader').allInnerTexts()
          const recordIndex = headers.findIndex((text) => text.trim() === 'Record')
          expect(recordIndex).toBeGreaterThanOrEqual(0)
          await expect(row.getByRole('cell').nth(recordIndex)).toHaveText('DV-2026-0124')

          // AND: no cell of the row prints the record id in its place
          await expect(row.getByRole('cell', { name: recordId, exact: true })).toHaveCount(0)
        })

        await test.step('ADMIN-BUCKETS-FILES-033: the system bucket names the bucket, table and field an attachment belongs to by the names a person reads, in the operator’s language', async () => {
          // GIVEN: quotes read « Quotes » / « Devis », a PDF stored in
          // `quote-documents`, and a site report whose field declares no label
          await startServerWithSchema(LABELLED_QUOTES_APP, {
            freshDatabase: true,
            adminBootstrap: FILES_ADMIN,
          })
          await signIn({ email: FILES_ADMIN.email, password: FILES_ADMIN.password })
          await page.goto('/_admin/profile')
          await saveConsoleLanguage(page, 'en-US')
          const pdfKey = await uploadPdf(page.request, 'quote-documents', 'devis-dv-2026-0131.pdf')
          const reportKey = await uploadPdf(page.request, 'system', 'rapport-visite-lefevre.pdf')
          const created = await page.request.post('/api/tables/quotes/records', {
            data: { number: 'DV-2026-0131', files: pdfKey, site_report: reportKey },
          })
          expect(created.status()).toBe(201)

          // WHEN: the listing is read in English
          const listed = await labelledRows(page.request, [pdfKey, reportKey])

          // THEN: each row carries the names beside its identifiers
          expect(listed.get(pdfKey)).toEqual({
            bucket: 'quote-documents',
            bucketLabel: 'Quote documents',
            table: 'quotes',
            tableLabel: 'Quotes',
            field: 'files',
            fieldLabel: 'Files',
          })
          expect(listed.get(reportKey)).toEqual({
            bucket: 'system',
            bucketLabel: 'System',
            table: 'quotes',
            tableLabel: 'Quotes',
            field: 'site_report',
            fieldLabel: 'site_report',
          })

          // AND: the console's Bucket, Table and Field cells read those names
          await page.goto('/_admin/files/system')
          const browser = page.getByRole('region', { name: 'File browser' })
          const row = browser.getByRole('row', { name: /devis-dv-2026-0131\.pdf/ })
          await expect(row).toBeVisible()
          const headers = (await browser.getByRole('columnheader').allInnerTexts()).map((text) =>
            text.trim()
          )
          for (const [header, name] of [
            ['Bucket', 'Quote documents'],
            ['Table', 'Quotes'],
            ['Field', 'Files'],
          ] as const) {
            const index = headers.indexOf(header)
            expect(index, `the ${header} column`).toBeGreaterThanOrEqual(0)
            await expect(row.getByRole('cell').nth(index), `the ${header} cell`).toHaveText(name)
          }

          // AND: in French, the table's translated name follows
          await page.goto('/_admin/profile')
          await saveConsoleLanguage(page, 'fr-FR')
          expect((await labelledRows(page.request, [pdfKey])).get(pdfKey)?.tableLabel).toBe('Devis')
        })

        // ── Story: ADMIN-BUCKETS-FILES-UPLOAD-003 ──
        if (dialect === 'postgres') {
          await test.step('ADMIN-BUCKETS-FILES-UPLOAD-003: a console upload answered 504 while its file is being stored leaves no file once the answer is sent', async () => {
            // A spawned server: its 2-second API deadline is read at boot.
            await startServerWithSchema(
              {
                name: 'late-console-upload-app',
                auth: { strategies: [{ type: 'emailAndPassword' }] },
              },
              {
                adminBootstrap: {
                  email: 'admin@example.com',
                  password: 'AdminPass123!',
                  name: 'Files Admin',
                },
                env: { API_TIMEOUT_MS: '2000' },
                mode: 'spawn',
                freshDatabase: true,
              }
            )
            await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
            await holdInsertsOn(executeQuery, 'system.file_storage_metadata', 4)
            const cut = await page.request.post('/api/admin/buckets/system/files', {
              timeout: 15_000,
              multipart: {
                file: {
                  name: 'delivery-note.png',
                  mimeType: 'image/png',
                  buffer: fileBytes('delivery-note.png', 2048),
                },
              },
            })
            expect(cut.status(), await cut.text()).toBe(504)
            await waitForHeldInserts(executeQuery)
            await releaseInsertsOn(executeQuery, 'system.file_storage_metadata')
            const listed = await page.request.get('/api/admin/buckets/system/files?limit=200')
            expect(listed.status()).toBe(200)
            const parsed = decodeOrThrow(bucketFilesResponseSchema)(await listed.json())
            expect(parsed.items.map((item) => item.filename)).not.toContain('delivery-note.png')
            const catalogued = await executeQuery(
              "SELECT count(*)::int AS n FROM system.file_storage_metadata WHERE bucket = 'system'"
            )
            expect(catalogued.rows[0]?.['n']).toBe(0)
          })
        }
      }
    )
  })

  test(
    'ADMIN-BUCKETS-FILES-UPLOAD-001: admin uploads a file via the console; it returns 201 and surfaces in the list',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: A Sovrium app with auth enabled and an admin bootstrapped. The
      // admin uses the bucket file browser's « Upload files », which
      // POSTs multipart/form-data to the admin upload endpoint (NOT the public
      // /api/buckets route — the console drives its own admin-tier endpoint).
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Upload Admin',
          },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: Admin uploads a small PNG blob via the admin endpoint.
      const buffer = fileBytes('console-upload.png', 321)
      const uploadResp = await page.request.post('/api/admin/buckets/system/files', {
        multipart: {
          file: { name: 'console-upload.png', mimeType: 'image/png', buffer },
        },
      })

      // THEN: 201 with the `{ success, file }` envelope, the `file` block being
      // the SAME flat row shape (`{ key, filename, size, mimeType, createdAt }`)
      // the file browser's list returns.
      expect(uploadResp.status()).toBe(201)
      const parsed = decodeOrThrow(bucketFileUploadResponseSchema)(await uploadResp.json())
      expect(parsed.success).toBe(true)
      expect(parsed.file.filename).toBe('console-upload.png')
      expect(parsed.file.mimeType).toBe('image/png')
      expect(parsed.file.size).toBe(321)
      expect(parsed.file.key.length).toBeGreaterThan(0)
      // createdAt is a round-trippable ISO 8601 timestamp.
      expect(new Date(parsed.file.createdAt).toISOString()).toBe(parsed.file.createdAt)

      // AND: The just-uploaded file surfaces in the file-browser list — the
      // upload registered it in `system.file_storage_metadata`, which the list
      // reads. The returned `key` matches the list row exactly (no drift between
      // the upload echo and the list projection). The list row's byte `size`
      // matches the uploaded payload, and `totalBytes` accounts for it.
      const listResp = await page.request.get('/api/admin/buckets/system/files?limit=200')
      expect(listResp.status()).toBe(200)
      const listParsed = decodeOrThrow(bucketFilesResponseSchema)(await listResp.json())
      const found = listParsed.items.find((i) => i.key === parsed.file.key)
      expect(found).toBeDefined()
      expect(found!.size).toBe(321)
      expect(listParsed.totalBytes).toBeGreaterThanOrEqual(321)
    }
  )

  test(
    'ADMIN-BUCKETS-FILES-UPLOAD-002: unauthenticated and member callers receive 404 (not 401/403)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signOut, createAuthenticatedMember }) => {
      // GIVEN: A running Sovrium app with auth enabled. Both reject paths are
      // exercised in one test (anti-enumeration applies identically to
      // unauthenticated callers and to signed-in non-admin tiers) — one AC ID,
      // one spec, two assertions. The admin upload endpoint must never leak its
      // existence with a 401/403 (S1).
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })

      // Defensive sign-out: the session may carry over from a previous test in
      // the same Playwright worker.
      await signOut()

      const buffer = Buffer.alloc(64, 'X')

      // WHEN: An unauthenticated caller POSTs a multipart upload
      const anonResponse = await page.request.post('/api/admin/buckets/system/files', {
        multipart: { file: { name: 'anon.txt', mimeType: 'text/plain', buffer } },
      })

      // THEN: 404 — anti-enum rule (S1) forbids 401/403 because either leaks the
      // existence of the admin upload surface.
      expect(anonResponse.status()).toBe(404)

      // AND: A signed-in `member` (the default app role) hits the same route
      await createAuthenticatedMember({
        email: 'member@example.com',
        password: 'MemberPass123!',
        name: 'App Member',
      })
      const memberResponse = await page.request.post('/api/admin/buckets/system/files', {
        multipart: { file: { name: 'member.txt', mimeType: 'text/plain', buffer } },
      })

      // THEN: 404 again — non-admin tiers receive 404, never 403.
      expect(memberResponse.status()).toBe(404)
    }
  )

  test(
    'ADMIN-BUCKETS-FILES-UPLOAD-003: a console upload answered 504 while its file is being stored leaves no file once the answer is sent',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      test.setTimeout(60_000)
      // GIVEN: an operator signed in to the console, on an instance whose API
      // deadline is 2 seconds
      await startServerWithSchema(
        { name: 'late-console-upload-app', auth: { strategies: [{ type: 'emailAndPassword' }] } },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Files Admin',
          },
          env: { API_TIMEOUT_MS: '2000' },
          mode: 'spawn',
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
      // AND: a database slow enough that recording a stored file takes 4 seconds
      await holdInsertsOn(executeQuery, 'system.file_storage_metadata', 4)

      // WHEN: the operator uploads a delivery note through the console
      const cut = await page.request.post('/api/admin/buckets/system/files', {
        timeout: 15_000,
        multipart: {
          file: {
            name: 'delivery-note.png',
            mimeType: 'image/png',
            buffer: fileBytes('delivery-note.png', 2048),
          },
        },
      })

      // THEN: the API deadline answers 504
      expect(cut.status(), await cut.text()).toBe(504)

      // AND: once the database has finished, the bucket holds no file from it
      await waitForHeldInserts(executeQuery)
      await releaseInsertsOn(executeQuery, 'system.file_storage_metadata')
      const listed = await page.request.get('/api/admin/buckets/system/files?limit=200')
      expect(listed.status()).toBe(200)
      const parsed = decodeOrThrow(bucketFilesResponseSchema)(await listed.json())
      expect(parsed.items.map((item) => item.filename)).not.toContain('delivery-note.png')
      const catalogued = await executeQuery(
        "SELECT count(*)::int AS n FROM system.file_storage_metadata WHERE bucket = 'system'"
      )
      expect(catalogued.rows[0]?.['n']).toBe(0)
    }
  )
})

// ============================================================================
// SERVER-SIDE FILE SEARCH — `GET /api/admin/buckets/:name/files?q=`
//
// The endpoint is cursor-paginated and the grid holds one page, so an in-memory filter
// could only see that page. `?q=` is answered by the server, over the whole bucket: a
// file further down is found, not reported as absent.
//
// The decisive spec below is ADMIN-BUCKETS-FILES-010. A search whose match sits
// on the FIRST page would prove nothing.
// ============================================================================

/**
 * Upload one text file to the default bucket.
 *
 * Upload ORDER is load-bearing in these specs. The browser's default ordering is
 * `date desc`, so the file uploaded FIRST is the oldest and lands at the far end
 * of the list. A spec that needs its needle beyond the first page therefore
 * uploads the needle first and lets the bulk files bury it; uploading it last
 * would place it on page one, where the client-side filter can already see it, and the
 * spec would prove nothing.
 */
const uploadFile = async (request: Readonly<APIRequestContext>, name: string): Promise<void> => {
  const res = await request.post('/api/buckets/system/files', {
    multipart: { file: { name, mimeType: 'text/plain', buffer: fileBytes(name, 32, 'A') } },
  })
  if (!res.ok()) throw new Error(`upload of ${name} failed`)
}

test.describe('US-ADMIN-BUCKETS-FILES: the file browser searches server-side', () => {
  test(
    'ADMIN-BUCKETS-FILES-010: ?q= finds a file that lies beyond the first page — the case the client-side filter cannot reach',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, request, startServerWithSchema, signIn }) => {
      // GIVEN: an admin, and a bucket holding 60 files where the ONE file whose
      // name carries the search term was uploaded FIRST. Under the endpoint's
      // default `date desc` ordering that file is the OLDEST — it sits at
      // position 60, three pages down at the grid's page size of 25, and is
      // therefore absent from every page the client ever holds.
      //
      // The seed size is the entire point of this spec. A needle on page one
      // would be found by the in-memory filter and this test would prove nothing.
      await startServerWithSchema(
        { name: 'test-app', auth: { strategies: [{ type: 'emailAndPassword' }] } },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Search Admin',
          },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      await uploadFile(request, 'quarterly-forecast-needle.txt')
      for (let index = 0; index < 59; index++) {
        await uploadFile(request, `bulk-${String(index).padStart(3, '0')}.txt`)
      }

      // Establish that the needle really is out of reach: the first page at the
      // grid's page size does NOT contain it. Without this control the spec
      // could pass for the wrong reason (a needle that happened to be on page
      // one all along), which is precisely the trap it exists to avoid.
      const firstPage = decodeOrThrow(bucketFilesResponseSchema)(
        await (await page.request.get('/api/admin/buckets/system/files?limit=25')).json()
      )
      expect(firstPage.items).toHaveLength(25)
      expect(firstPage.items.some((f) => f.filename.includes('needle'))).toBe(false)
      expect(firstPage.nextCursor).not.toBeNull()

      // WHEN: the operator searches for the file by name, at that same page size
      const res = await page.request.get('/api/admin/buckets/system/files?q=needle&limit=25')

      // THEN: the file is found. The search ran over the whole bucket rather
      // than over the page the caller happened to be holding, so a file three
      // pages down is reachable in one query.
      expect(res.status()).toBe(200)
      const parsed = decodeOrThrow(bucketFilesResponseSchema)(await res.json())
      expect(parsed.items.map((f) => f.filename)).toEqual(['quarterly-forecast-needle.txt'])
    }
  )

  test(
    'ADMIN-BUCKETS-FILES-011: search composes with pagination — the page is a page of MATCHES, and the cursor walks only matches',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, request, startServerWithSchema, signIn }) => {
      // GIVEN: 40 files of which exactly 6 carry the term `report`
      await startServerWithSchema(
        { name: 'test-app', auth: { strategies: [{ type: 'emailAndPassword' }] } },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Search Admin',
          },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      for (let index = 0; index < 34; index++) {
        await uploadFile(request, `misc-${String(index).padStart(3, '0')}.txt`)
      }
      for (let index = 0; index < 6; index++) {
        await uploadFile(request, `report-${index}.txt`)
      }

      // WHEN: the operator searches with a page size smaller than the match count
      const firstRes = await page.request.get('/api/admin/buckets/system/files?q=report&limit=4')
      expect(firstRes.status()).toBe(200)
      const first = decodeOrThrow(bucketFilesResponseSchema)(await firstRes.json())

      // THEN: the page is filled with MATCHES, not with whatever 4 files were
      // newest. A pager that counted the unfiltered table would offer pages of a
      // result set that no longer has them — the operator is told "1 of 40" for
      // a search that found 6.
      expect(first.items).toHaveLength(4)
      for (const file of first.items) expect(file.filename).toContain('report')
      expect(first.nextCursor).not.toBeNull()

      // AND: following the cursor stays inside the match set and terminates
      const secondRes = await page.request.get(
        `/api/admin/buckets/system/files?q=report&limit=4&cursor=${encodeURIComponent(first.nextCursor!)}`
      )
      const second = decodeOrThrow(bucketFilesResponseSchema)(await secondRes.json())
      expect(second.items).toHaveLength(2)
      for (const file of second.items) expect(file.filename).toContain('report')
      expect(second.nextCursor).toBeNull()

      // AND: the two pages together are the whole match set, with no repeats —
      // the cursor seeks the filtered stream rather than the unfiltered one.
      const walked = [...first.items, ...second.items].map((f) => f.filename).sort()
      expect(walked).toEqual([
        'report-0.txt',
        'report-1.txt',
        'report-2.txt',
        'report-3.txt',
        'report-4.txt',
        'report-5.txt',
      ])
    }
  )

  test(
    'ADMIN-BUCKETS-FILES-012: a term matching nothing returns zero files, and totalBytes still describes the whole bucket',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, request, startServerWithSchema, signIn }) => {
      // GIVEN: a bucket with three files, none matching the term
      await startServerWithSchema(
        { name: 'test-app', auth: { strategies: [{ type: 'emailAndPassword' }] } },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Search Admin',
          },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
      for (const name of ['alpha.txt', 'beta.txt', 'gamma.txt']) await uploadFile(request, name)

      // WHEN: the operator searches for something absent
      const res = await page.request.get('/api/admin/buckets/system/files?q=nonexistent-zzz')

      // THEN: an empty page, never the unfiltered bucket
      expect(res.status()).toBe(200)
      const parsed = decodeOrThrow(bucketFilesResponseSchema)(await res.json())
      expect(parsed.items).toEqual([])
      expect(parsed.nextCursor).toBeNull()

      // AND: the quota bar still answers "how full is this bucket". `totalBytes`
      // is a property of the bucket, not of the current search — a quota that
      // fell to zero because a search matched nothing would tell the operator
      // their storage had emptied.
      expect(parsed.totalBytes).toBeGreaterThan(0)
    }
  )

  test(
    'ADMIN-BUCKETS-FILES-013: search composes with the type filter rather than replacing it, and empty q means no search',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, request, startServerWithSchema, signIn }) => {
      // GIVEN: files that cross the two knobs — a PNG and a TXT both named
      // `logo`, plus an unrelated PNG
      await startServerWithSchema(
        { name: 'test-app', auth: { strategies: [{ type: 'emailAndPassword' }] } },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Search Admin',
          },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      for (const file of [
        { name: 'logo.png', mimeType: 'image/png' },
        { name: 'logo-notes.txt', mimeType: 'text/plain' },
        { name: 'banner.png', mimeType: 'image/png' },
      ]) {
        const res = await request.post('/api/buckets/system/files', {
          multipart: {
            file: {
              name: file.name,
              mimeType: file.mimeType,
              buffer: fileBytes(file.name, 32, 'A'),
            },
          },
        })
        expect(res.ok()).toBe(true)
      }

      // WHEN: both knobs are supplied
      const both = decodeOrThrow(bucketFilesResponseSchema)(
        await (await page.request.get('/api/admin/buckets/system/files?type=image/&q=logo')).json()
      )

      // THEN: they AND together — "images whose name contains logo" — rather
      // than one silently winning. `q` narrowing away the type filter, or the
      // type filter ignoring `q`, would each answer a different question than
      // the one the toolbar shows the operator asking.
      expect(both.items.map((f) => f.filename)).toEqual(['logo.png'])

      // AND: an empty term is "no search", so the type filter still stands alone
      const emptyTerm = decodeOrThrow(bucketFilesResponseSchema)(
        await (await page.request.get('/api/admin/buckets/system/files?type=image/&q=')).json()
      )
      expect(emptyTerm.items.map((f) => f.filename).sort()).toEqual(['banner.png', 'logo.png'])
      expect(emptyTerm.appliedQuery).toBeNull()
    }
  )

  test(
    'ADMIN-BUCKETS-FILES-014: matching is case-insensitive and literal in % / _, and the applied term is echoed back',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, request, startServerWithSchema, signIn }) => {
      // GIVEN: a bucket holding a mixed-case filename and one containing a
      // literal percent sign
      await startServerWithSchema(
        { name: 'test-app', auth: { strategies: [{ type: 'emailAndPassword' }] } },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Search Admin',
          },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
      for (const name of ['Quarterly-Report.txt', 'discount-50%-off.txt', 'plain.txt']) {
        await uploadFile(request, name)
      }

      // WHEN: the operator types the name in the wrong case
      const lower = decodeOrThrow(bucketFilesResponseSchema)(
        await (await page.request.get('/api/admin/buckets/system/files?q=quarterly')).json()
      )

      // THEN: case does not decide whether the file exists. Bare `LIKE` would
      // answer this differently on Postgres (case-sensitive) than on SQLite
      // (ASCII-insensitive), so the same search would find the file on one
      // deployment and not the other.
      expect(lower.items.map((f) => f.filename)).toEqual(['Quarterly-Report.txt'])

      // WHEN: the term carries a SQL metacharacter
      const percent = decodeOrThrow(bucketFilesResponseSchema)(
        await (await page.request.get('/api/admin/buckets/system/files?q=50%25')).json()
      )

      // THEN: `%` is a character, not a wildcard. Unescaped it would match every
      // file in the bucket — a search that answers "everything" answers nothing.
      expect(percent.items.map((f) => f.filename)).toEqual(['discount-50%-off.txt'])

      // AND: the response reports the term it applied, which is how the grid
      // knows the filtering is already done and must not be repeated in memory.
      expect(percent.appliedQuery).toBe('50%')
    }
  )

  test(
    'ADMIN-BUCKETS-FILES-015: a non-admin caller still gets the anti-enumeration 404 when ?q= is present',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, createAuthenticatedMember }) => {
      // GIVEN: a signed-in member — the default app role, not an operator
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedMember({
        email: 'member@example.com',
        password: 'MemberPass123!',
        name: 'App Member',
      })

      // WHEN: they probe the file browser WITH a search term
      const res = await page.request.get('/api/admin/buckets/system/files?q=invoice')

      // THEN: 404, never 403 and never a filtered body. A new query parameter
      // must not become a new channel for learning what a bucket contains.
      expect(res.status()).toBe(404)
    }
  )
})

/**
 * Parallel regression sibling for the server-side search contract.
 *
 * A separate `-REGRESSION-2`: it walks the search over its own seeded bucket.
 */

// ============================================================================
// The `?type=` mimeType filter answers the SAME question on the two engines
//
// Bare `LIKE` is not a neutral operator: it is case-SENSITIVE on PostgreSQL and
// ASCII-case-INSENSITIVE on SQLite. The knob has two modes that differ only in
// prefix-vs-exact (src/domain/models/api/admin/buckets/files.ts), and its exact arm is
// `eq()`, case-sensitive on both engines. So the prefix arm built by `buildTypeConditions`
// (src/infrastructure/database/repositories/buckets/admin-bucket-files-repository-live.ts)
// is case-sensitive on both engines too: `?type=IMAGE/` matches nothing, as
// `?type=IMAGE/PNG` does.
//
// The spec is dual-dialect so that a divergence cannot hide on the engine the suite does
// not default to.
//
// LIKE-metacharacter escaping is not observable through this API: the stored `mimeType` is
// drawn from a fixed extension→MIME table (src/domain/kernel/identity/mime-types.ts) that
// contains no `%` or `_`, so a prefix carrying one matches nothing on EITHER engine. It is
// proved where it is observable — a rendered-SQL unit test beside `containsInsensitive` in
// src/infrastructure/database/sql/dialect-sql-helpers.test.ts.
//
// What -016 does guard is that the escaping stays: the `?type=image%/` arm below is `[]`
// and stays `[]` while the escaping holds, but returns both PNGs the moment it is dropped
// (`%` becomes a live wildcard and `image` + `%` + `/` spans `image/png`). It is the one
// assertion here that is about escaping, and it is not vacuous.
// ============================================================================

eachDialect(
  'US-ADMIN-BUCKETS-FILES: the type filter means the same thing on both engines',
  (dialect) => {
    test(
      'ADMIN-BUCKETS-FILES-016: the ?type= prefix filter is case-sensitive and literal, identically on SQLite and PostgreSQL',
      { tag: ['@spec', '@domain:admin'] },
      async ({ page, request, startServerWithSchema, signIn }) => {
        // GIVEN: a bucket holding two PNGs and one text file. The extensions are
        // what decide the stored `mimeType` (the upload route records
        // `file.type`, which arrives derived from the filename), so this fixture
        // produces exactly the ordinary `image/png` + `text/plain` rows an
        // operator's bucket holds.
        await startServerWithSchema(
          { name: 'test-app', auth: { strategies: [{ type: 'emailAndPassword' }] } },
          {
            databaseEngine: dialect,
            adminBootstrap: {
              email: 'admin@example.com',
              password: 'AdminPass123!',
              name: 'Files Admin',
            },
          }
        )
        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
        for (const name of ['alpha.png', 'beta.png', 'gamma.txt']) await uploadFile(request, name)

        // WHEN: the operator drives the toolbar's type knob across every shape it
        // accepts — an ordinary prefix, the same prefix mis-cased, an exact type,
        // and a prefix carrying a LIKE metacharacter
        const filenamesFor = async (type: string): Promise<readonly string[]> => {
          const response = await page.request.get(
            `/api/admin/buckets/system/files?type=${encodeURIComponent(type)}&limit=200`
          )
          expect(response.status()).toBe(200)
          const parsed = decodeOrThrow(bucketFilesResponseSchema)(await response.json())
          return parsed.items.map((file) => file.filename).sort()
        }

        // THEN: the ordinary prefix narrows to the images, on both engines. The
        // control: a filter that made the predicate match nothing would satisfy every
        // negative assertion below and fail here.
        expect(await filenamesFor('image/')).toEqual(['alpha.png', 'beta.png'])
        expect(await filenamesFor('text/')).toEqual(['gamma.txt'])

        // AND: a prefix typed in the wrong case matches NOTHING. Bare `LIKE` would fold
        // ASCII case on SQLite and hand back both PNGs.
        expect(await filenamesFor('IMAGE/')).toEqual([])
        expect(await filenamesFor('Image/')).toEqual([])

        // AND: the EXACT arm behaves the same way on both engines, and the prefix arm
        // follows it. One knob cannot hold two case rules.
        expect(await filenamesFor('image/png')).toEqual(['alpha.png', 'beta.png'])
        expect(await filenamesFor('IMAGE/PNG')).toEqual([])

        // AND: a `%` inside the prefix stays the character the operator typed. No
        // stored mimeType contains one, so the honest expectation is an empty
        // page — but `image` + wildcard + `/` spans `image/png`, so this returns
        // the two PNGs the moment the escaping is dropped. This is the guard that
        // makes removing it a failing change rather than a silent one.
        expect(await filenamesFor('image%/')).toEqual([])
      }
    )
  }
)

/**
 * SORT PARAM DIALECT — the grid and the endpoint speak the same wire format.
 *
 * `ADMIN-BUCKETS-FILES-006` above proves the endpoint sorts, asked with a bare key
 * (`?sort=size&order=desc`). Every table column header emits `field:direction` instead:
 * `buildSortParam` (`islands/hooks/use-records-query.ts`) returns `sort.map(s =>
 * \`${s.field}:${s.direction}\`).join(',')`. The endpoint reads both.
 *
 * `-016` locks the wire format the UI emits; `-017` locks the answer for a column the
 * endpoint cannot sort by, which is an honest 400 the grid can report, never a silent
 * 200 over unsorted rows.
 */
const bucketsApp = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
} as const
const BUCKET_ADMIN = {
  email: 'admin@example.com',
  password: 'AdminPass123!',
  name: 'Files Admin',
}

test.describe('US-ADMIN-BUCKETS-FILES: the file browser accepts the sort spelling its own grid emits', () => {
  test(
    'ADMIN-BUCKETS-FILES-017: ?sort=size:desc — the field:direction spelling a column header emits — sorts, rather than failing validation',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, request, startServerWithSchema, signIn }) => {
      // GIVEN: four files of distinct sizes in the default bucket
      await startServerWithSchema(bucketsApp, { adminBootstrap: BUCKET_ADMIN })
      await signIn({ email: BUCKET_ADMIN.email, password: BUCKET_ADMIN.password })
      for (const f of FILES_FIXTURE) {
        const uploadResp = await request.post('/api/buckets/system/files', {
          multipart: {
            file: { name: f.name, mimeType: f.mimeType, buffer: fileBytes(f.name, f.bytes) },
          },
        })
        expect(uploadResp.ok()).toBe(true)
      }

      // WHEN: the operator clicks the Size column header — the island serialises
      // that as `size:desc`, NOT as the `sort=size&order=desc` pair -006 sends
      const res = await page.request.get('/api/admin/buckets/system/files?sort=size:desc&limit=200')

      // THEN: 200, and genuinely ordered largest-first. `parseSortSpec`
      // (src/domain/kernel/format/sort-spec.ts) splits the field from its direction.
      expect(res.status()).toBe(200)
      const sizes = decodeOrThrow(bucketFilesResponseSchema)(await res.json()).items.map(
        (f) => f.size
      )
      expect(sizes).toEqual([...sizes].sort((a, b) => b - a))

      // AND: the ascending direction is the reverse, so `:asc` is read too and
      // not merely tolerated and ignored.
      const asc = await page.request.get('/api/admin/buckets/system/files?sort=size:asc&limit=200')
      expect(asc.status()).toBe(200)
      const ascSizes = decodeOrThrow(bucketFilesResponseSchema)(await asc.json()).items.map(
        (f) => f.size
      )
      expect(ascSizes).toEqual([...sizes].reverse())
    }
  )

  test(
    'ADMIN-BUCKETS-FILES-018: a sort key the endpoint cannot serve is refused with 400 — never a 200 over unsorted rows',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, request, startServerWithSchema, signIn }) => {
      // GIVEN: the same four files
      await startServerWithSchema(bucketsApp, { adminBootstrap: BUCKET_ADMIN })
      await signIn({ email: BUCKET_ADMIN.email, password: BUCKET_ADMIN.password })
      for (const f of FILES_FIXTURE) {
        await request.post('/api/buckets/system/files', {
          multipart: {
            file: { name: f.name, mimeType: f.mimeType, buffer: fileBytes(f.name, f.bytes) },
          },
        })
      }

      // WHEN: a sort key outside the supported set arrives
      const res = await page.request.get('/api/admin/buckets/system/files?sort=nosuchfield:asc')

      // THEN: an explicit 400. Passing an unknown key through would answer 200 with
      // rows in whatever order the store happened to yield — a grid painting an arrow
      // over an arbitrary order is worse than one painting an error, because the
      // operator believes it.
      expect(res.status()).toBe(400)

      // AND: the refusal survives; it must not become a 200 by retry.
      const repeat = await page.request.get('/api/admin/buckets/system/files?sort=nosuchfield:asc')
      expect(repeat.status()).toBe(400)
    }
  )
})

// ============================================================================
// The sort VOCABULARY — every column the grid offers must be a key the endpoint
// can serve (ADMIN-BUCKETS-FILES-019 … -022).
//
// The grid declares four sortable columns (`data-buckets-surface.ts`: File · Type · Size
// · Modified), and the endpoint serves each of them in both directions. `Modified` is the
// grid's DEFAULT ordering.
//
// VOCABULARY DECISION (pinned by -020): the COLUMN NAMES are canonical —
// `filename` | `mimeType` | `size` | `createdAt`. `date` is retained as an
// accepted LEGACY ALIAS of `createdAt`, so a bookmarked address that spells `?sort=date`
// (-006) keeps working. It is an alias, not a peer, and not the default: -020 proves it
// means the SAME sort, not a parallel one.
//
// THREE sites pick the column, across two files, and they must not drift:
//   1. `bucket-files.ts` -> `cursorValueForItem`      (the cursor VALUE)
//   2. `admin-bucket-files-repository-live.ts` -> `buildCursorConditions` (the seek)
//   3. `admin-bucket-files-repository-live.ts` -> `listFilesImpl`         (the ORDER BY)
// Site 1 is the dangerous one: the other two fail loudly, while a cursor value
// that disagrees with the ORDER BY silently skips or repeats rows. -022 is the
// assertion that catches it.
// ============================================================================

/**
 * Sort fixture: four files whose case-insensitive alphabetical order, raw byte
 * order, size order and upload order are all DIFFERENT.
 *
 * That is the whole point of the shape. A sort key that is silently ignored
 * falls back to the default (`createdAt desc` = reverse upload order); a string
 * sort that runs under the wrong collation lands in byte order; a mis-wired
 * column lands in size order. Each failure mode produces a visibly different
 * sequence, so an assertion on the exact order can distinguish them instead of
 * merely noticing "not what I expected".
 *
 *   upload order            Zulu · alpha · Bravo · mike
 *   case-insensitive alpha  alpha · Bravo · mike · Zulu
 *   raw byte order          Bravo · Zulu · alpha · mike   (B=0x42 Z=0x5A a=0x61 m=0x6D)
 *   size ascending          Zulu(10) · Bravo(20) · mike(30) · alpha(40)
 */
const SORT_FIXTURE = [
  { name: 'Zulu-archive.txt', mimeType: 'text/plain', bytes: 10 },
  { name: 'alpha-notes.txt', mimeType: 'text/plain', bytes: 40 },
  { name: 'Bravo-image.svg', mimeType: 'image/svg+xml', bytes: 20 },
  { name: 'mike-data.csv', mimeType: 'text/csv', bytes: 30 },
] as const

/** Case-insensitive alphabetical order — the ordering -019/-021 pin. */
const BY_NAME_ASC = [
  'alpha-notes.txt',
  'Bravo-image.svg',
  'mike-data.csv',
  'Zulu-archive.txt',
] as const

/** Upload order, which is `createdAt` ASCENDING (the `id` tie-break preserves it). */
const BY_UPLOAD_ORDER = [
  'Zulu-archive.txt',
  'alpha-notes.txt',
  'Bravo-image.svg',
  'mike-data.csv',
] as const

const seedSortFixture = async (request: Readonly<APIRequestContext>): Promise<void> => {
  for (const file of SORT_FIXTURE) {
    const res = await request.post('/api/buckets/system/files', {
      multipart: {
        file: {
          name: file.name,
          mimeType: file.mimeType,
          buffer: fileBytes(file.name, file.bytes),
        },
      },
    })
    if (!res.ok()) throw new Error(`upload of ${file.name} failed`)
  }
}

test.describe('US-ADMIN-BUCKETS-FILES: every column the grid offers is a column the endpoint sorts', () => {
  test(
    'ADMIN-BUCKETS-FILES-019: File, Type and Modified sort in both directions, like Size already does',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, request, startServerWithSchema, signIn }) => {
      // GIVEN: an admin, and the four-file fixture whose name / size / upload
      // orders all differ
      await startServerWithSchema(bucketsApp, { adminBootstrap: BUCKET_ADMIN })
      await signIn({ email: BUCKET_ADMIN.email, password: BUCKET_ADMIN.password })
      await seedSortFixture(request)

      const filenamesFor = async (sort: string): Promise<readonly string[]> => {
        const res = await page.request.get(
          `/api/admin/buckets/system/files?sort=${encodeURIComponent(sort)}&limit=200`
        )
        expect(res.status()).toBe(200)
        return decodeOrThrow(bucketFilesResponseSchema)(await res.json()).items.map(
          (f) => f.filename
        )
      }

      // WHEN/THEN: the operator clicks File. The grid emits `filename:asc`, and the
      // endpoint serves it.
      expect(await filenamesFor('filename:asc')).toEqual([...BY_NAME_ASC])

      // AND: the second click reverses it, so `:desc` is genuinely read rather
      // than tolerated and discarded.
      expect(await filenamesFor('filename:desc')).toEqual([...BY_NAME_ASC].reverse())

      // AND: Modified — the grid's DEFAULT column, `createdAt`. Ascending is upload
      // order; the `(sortKey, id)` tie-break keeps it stable even when two uploads
      // share a millisecond.
      expect(await filenamesFor('createdAt:asc')).toEqual([...BY_UPLOAD_ORDER])
      expect(await filenamesFor('createdAt:desc')).toEqual([...BY_UPLOAD_ORDER].reverse())

      // AND: Type. The two `text/plain` rows tie, so this asserts the property
      // that survives a tie — non-decreasing order — plus the leading value,
      // which proves the page genuinely reordered away from upload order
      // (whose first row is `text/plain`) rather than being left untouched.
      const ascTypes = await page.request.get(
        '/api/admin/buckets/system/files?sort=mimeType:asc&limit=200'
      )
      expect(ascTypes.status()).toBe(200)
      const types = decodeOrThrow(bucketFilesResponseSchema)(await ascTypes.json()).items.map(
        (f) => f.mimeType
      )
      expect(types[0]).toBe('image/svg+xml')
      expect(types).toEqual([...types].sort((a, b) => a.localeCompare(b)))
    }
  )

  test(
    'ADMIN-BUCKETS-FILES-020: createdAt is canonical and the legacy `date` spelling is an alias for it, not a second sort',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, request, startServerWithSchema, signIn }) => {
      // GIVEN: the same fixture
      await startServerWithSchema(bucketsApp, { adminBootstrap: BUCKET_ADMIN })
      await signIn({ email: BUCKET_ADMIN.email, password: BUCKET_ADMIN.password })
      await seedSortFixture(request)

      const filenamesFor = async (query: string): Promise<readonly string[]> => {
        const res = await page.request.get(`/api/admin/buckets/system/files?${query}&limit=200`)
        expect(res.status()).toBe(200)
        return decodeOrThrow(bucketFilesResponseSchema)(await res.json()).items.map(
          (f) => f.filename
        )
      }

      // WHEN: the same ordering is asked for in all four spellings the endpoint accepts
      // — the canonical column name, the legacy enum key, the legacy key/direction PAIR
      // that -006 already pins, and nothing at all.
      const canonical = await filenamesFor('sort=createdAt:desc')
      const legacyCombined = await filenamesFor('sort=date:desc')
      const legacyPair = await filenamesFor('sort=date&order=desc')
      const defaulted = await filenamesFor('limit=200')

      // THEN: all four are the SAME sequence. This is the assertion that keeps
      // the alias an alias: two spellings that merely both return 200 could
      // still be wired to different columns.
      expect(canonical).toEqual([...BY_UPLOAD_ORDER].reverse())
      expect(legacyCombined).toEqual(canonical)
      expect(legacyPair).toEqual(canonical)

      // AND: the DEFAULT is still newest-first. An operator who sorts nothing sees the
      // latest upload on top.
      expect(defaulted).toEqual(canonical)
    }
  )

  test(
    'ADMIN-BUCKETS-FILES-022: paging a filename-sorted bucket returns every file exactly once',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, request, startServerWithSchema, signIn }) => {
      // GIVEN: the same fixture, walked two rows at a time so the cursor is
      // exercised rather than short-circuited by a single full page
      await startServerWithSchema(bucketsApp, { adminBootstrap: BUCKET_ADMIN })
      await signIn({ email: BUCKET_ADMIN.email, password: BUCKET_ADMIN.password })
      await seedSortFixture(request)

      // WHEN: the operator pages all the way through the name-sorted browser.
      // The guard is a hard iteration cap, not a `while (cursor)` — a cursor
      // that fails to advance is one of the failure modes under test, and it
      // would hang the spec rather than fail it.
      const seen: string[] = []
      let cursor: string | null = null
      for (let requestCount = 0; requestCount < 10; requestCount += 1) {
        const suffix: string = cursor === null ? '' : `&cursor=${encodeURIComponent(cursor)}`
        const res = await page.request.get(
          `/api/admin/buckets/system/files?sort=filename:asc&limit=2${suffix}`
        )
        expect(res.status()).toBe(200)
        const parsed = decodeOrThrow(bucketFilesResponseSchema)(await res.json())
        seen.push(...parsed.items.map((f) => f.filename))
        cursor = parsed.nextCursor
        if (cursor === null) break
      }

      // THEN: the walk reproduces the single-page ordering EXACTLY — every file
      // once, none skipped, none repeated.
      //
      // This is the assertion that catches the third, quiet column-pick site.
      // `cursorValueForItem` (bucket-files.ts) encodes the cursor VALUE and
      // `listFilesImpl` builds the ORDER BY; if a new sort key is added to one
      // and not the other, both still answer 200 and a single page still looks
      // perfectly sorted. Only walking the pages reveals that the seek and the
      // ordering disagree — and a `filename` sort is where it bites hardest,
      // for a reason beyond collation: `file_storage_metadata.filename` stores
      // the UUID-PREFIXED basename, and `buildFileItem` strips that prefix
      // before returning it. So the name the operator sorts by is not the value
      // the column holds. A naive `ORDER BY files.filename` sorts by a random
      // prefix, and `cursorValueForItem` — which reads the STRIPPED `lastItem`
      // — would then hand the seek a value from a different vocabulary than the
      // column it is compared against. The strip has to happen on both sides of
      // that comparison, and case-folded too (see -021).
      expect(seen).toEqual([...BY_NAME_ASC])
    }
  )
})

// ============================================================================
// -021: the string sorts must mean the SAME thing on both engines.
//
// The two dialects disagree on COLLATION by default:
//
//   SQLite  `ORDER BY filename`  -> BINARY collation, i.e. raw byte order:
//                                   Bravo(0x42) · Zulu(0x5A) · alpha(0x61) · mike(0x6D)
//   Postgres`ORDER BY filename`  -> the database collation; under the usual
//                                   `en_US.UTF-8` this is dictionary order:
//                                   alpha · Bravo · mike · Zulu
//
// So an `ORDER BY` with no folding would list one bucket in two different orders, and a
// spec written on one engine would not see it.
//
// The ordering this pins is CASE-INSENSITIVE (`lower(filename)`), for three
// reasons. It is what an operator reading an alphabetical file list expects —
// `README.md` belongs next to `readme-old.md`, not in a separate uppercase
// block before every lowercase name. It is portable: `lower(col)` is the one
// spelling both engines agree on, exactly as the search path already
// established (`searchAnyColumn` folds case for the same reason — see
// `buildSearchConditions`). And it means the browser does not silently change
// its ordering when an operator moves from SQLite to Postgres.
//
// The `(sortKey, id)` tie-break carries the rest: two names equal under
// `lower()` (`README.txt` / `readme.txt`) still order deterministically by id,
// so the cursor stays strictly monotonic. The seek in `buildCursorConditions`
// must compare the SAME `lower()` expression the ORDER BY uses, or the pages
// disagree with the ordering — which -022 is what catches.
// ============================================================================

eachDialect(
  'US-ADMIN-BUCKETS-FILES: the file browser sorts names the same way on both engines',
  (dialect) => {
    test(
      'ADMIN-BUCKETS-FILES-021: filename and mimeType order case-insensitively, identically on SQLite and PostgreSQL',
      { tag: ['@spec', '@domain:admin'] },
      async ({ page, request, startServerWithSchema, signIn }) => {
        // GIVEN: a bucket whose filenames mix upper and lower case initials, so
        // byte order and dictionary order are DIFFERENT sequences rather than
        // the same one. An all-lowercase fixture would pass under either
        // collation and prove nothing.
        await startServerWithSchema(
          { name: 'test-app', auth: { strategies: [{ type: 'emailAndPassword' }] } },
          {
            databaseEngine: dialect,
            adminBootstrap: {
              email: 'admin@example.com',
              password: 'AdminPass123!',
              name: 'Files Admin',
            },
          }
        )
        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
        await seedSortFixture(request)

        const filenamesFor = async (sort: string): Promise<readonly string[]> => {
          const res = await page.request.get(
            `/api/admin/buckets/system/files?sort=${encodeURIComponent(sort)}&limit=200`
          )
          expect(res.status()).toBe(200)
          return decodeOrThrow(bucketFilesResponseSchema)(await res.json()).items.map(
            (f) => f.filename
          )
        }

        // WHEN: the operator sorts by name on this engine
        const ascending = await filenamesFor('filename:asc')

        // THEN: dictionary order, case folded — the SAME sequence on both
        // engines. The negative control below is what gives this assertion its
        // teeth: it is not merely "some order", it is "not the byte order the
        // default collation would have produced".
        expect(ascending).toEqual([...BY_NAME_ASC])

        // AND: explicitly NOT raw byte order. On SQLite an unfolded
        // `ORDER BY filename` yields exactly this sequence, so asserting its
        // absence names the failure rather than leaving it to be inferred from a
        // mismatch.
        expect(ascending).not.toEqual([
          'Bravo-image.svg',
          'Zulu-archive.txt',
          'alpha-notes.txt',
          'mike-data.csv',
        ])

        // AND: descending is the exact reverse on both engines — a collation
        // applied in one direction only would pass the ascending assertion and
        // fail here.
        expect(await filenamesFor('filename:desc')).toEqual([...BY_NAME_ASC].reverse())

        // AND: the type column folds case too. Stored mimeTypes are lowercase by
        // convention, so this cannot be observed through the values themselves —
        // what it pins is that `mimeType` went through the same portable
        // ordering expression as `filename`, rather than being left to whichever
        // collation the engine happened to supply.
        const types = await page.request.get(
          '/api/admin/buckets/system/files?sort=mimeType:asc&limit=200'
        )
        expect(types.status()).toBe(200)
        const ordered = decodeOrThrow(bucketFilesResponseSchema)(await types.json()).items.map(
          (f) => f.mimeType
        )
        expect(ordered[0]).toBe('image/svg+xml')
        expect(ordered).toEqual([...ordered].sort((a, b) => a.localeCompare(b)))
      }
    )
  }
)

/**
 * The built-in `system` bucket's listing is not one bucket's contents: it is
 * the console's view of every file LINKED TO A RECORD, whichever bucket holds
 * it, plus whatever was stored in the `system` bucket itself. Each linked row
 * names the table, record and field it belongs to and the bucket that holds it.
 */
const CONTRACTS_APP = {
  name: 'contracts-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  buckets: [{ name: 'documents' }],
  tables: [
    {
      id: 1,
      name: 'contracts',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'signed_copy', type: 'single-attachment', bucket: 'documents' },
      ],
    },
  ],
} as const

const FILES_ADMIN = {
  email: 'admin@example.com',
  password: 'AdminPass123!',
  name: 'Files Admin',
} as const

/** Upload a PDF to `bucket` and return its storage key. */
const uploadPdf = async (
  request: APIRequestContext,
  bucket: string,
  name: string
): Promise<string> => {
  const response = await request.post(`/api/buckets/${bucket}/files`, {
    multipart: {
      file: { name, mimeType: 'application/pdf', buffer: fileBytes(name, 2048, 'C') },
    },
  })
  expect(response.status()).toBe(201)
  return ((await response.json()) as { key: string }).key
}

/** Create a contract carrying `key` in `signed_copy`; return the record id as a string. */
const createContract = async (
  request: APIRequestContext,
  title: string,
  key: string
): Promise<string> => {
  const response = await request.post('/api/tables/contracts/records', {
    data: { title, signed_copy: key },
  })
  expect(response.status()).toBe(201)
  return String(((await response.json()) as { id: number | string }).id)
}

/** The system bucket's listing, decoded. */
const systemListing = async (request: APIRequestContext) => {
  const response = await request.get('/api/admin/buckets/system/files?limit=200')
  expect(response.status()).toBe(200)
  return decodeOrThrow(bucketFilesResponseSchema)(await response.json())
}

/** The title `createContract` gives the contract the provenance specs attach a lease to. */
const LEASE_TITLE = 'Bail commercial — rue Oberkampf'

/**
 * The Record cell of the lease's row: its display name, or — for a record the
 * console cannot name — its id. ADMIN-BUCKETS-FILES-032 pins the name.
 */
const recordCellName = (recordId: string): RegExp => new RegExp(`^(${recordId}|${LEASE_TITLE})$`)

/**
 * The Bucket cell of a row stored in `documents`: its identifier, or the name
 * the console's Files list reads it by. A bucket declares no label, so that
 * name is its identifier made readable. ADMIN-BUCKETS-FILES-033 pins it.
 */
const DOCUMENTS_BUCKET_CELL = /^(documents|Documents)$/

/** The four columns only the system bucket's grid carries. */
const PROVENANCE_HEADERS = ['Bucket', 'Table', 'Record', 'Field'] as const

/** The system bucket's empty state, verbatim from the console config. */
const SYSTEM_EMPTY_MESSAGE =
  'No files yet. Documents and images appear here once a record’s attachment field holds one, or use Upload files.'

/** `admin.buckets.blurbSystem`, English and French, verbatim from the console catalogs. */
const SYSTEM_BUCKET_BLURB_EN =
  'Files Sovrium keeps for your app: record attachments, exports and generated documents.'
const SYSTEM_BUCKET_BLURB_FR =
  'Les fichiers que Sovrium garde pour ton app : pièces jointes des enregistrements, exports et documents générés.'

/** `admin.buckets.blurbBucket`, English and French — the sentence a DECLARED bucket's page paints. */
const DECLARED_BUCKET_BLURB_EN = 'The files stored in this bucket.'
const DECLARED_BUCKET_BLURB_FR = 'Les fichiers rangés dans ce bucket.'

/** English and French, so the operator's profile can choose between them. */
const CONSOLE_LANGUAGES = {
  default: 'en',
  supported: [
    { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
    { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
  ],
} as const

/**
 * The orienting sentence under a data page's `h1`, its next sibling.
 *
 * On the Files pages the sentence is PAINTED while the `h1` stays `sr-only`
 * (the chrome trail already names the page); every other data page keeps both
 * for assistive technology only. Reaching the sentence THROUGH the heading's
 * accessible name is what keeps the `h1` honest: a page that dropped it from
 * the accessibility tree would leave this locator nothing to resolve.
 */
const headingBlurb = (page: Page, _section: string): Locator =>
  // The page's `h1` names the bucket it is about, not the section, so the
  // sentence is found under whatever the one `h1` says.
  page.getByRole('heading', { level: 1 }).locator('xpath=following-sibling::p[1]')

/**
 * Asserts a sentence is PAINTED, not merely present for a screen reader.
 *
 * `toBeVisible()` cannot tell the two apart: Playwright calls an element
 * visible when its box is non-empty, and the `sr-only` utility clips to a
 * 1×1px box — so an unpainted sentence passes it. A painted line of text is
 * wider than any clipped box, and that width is what an operator can read.
 *
 * The `expect` prefix is load-bearing: `check-progress.ts` detects assertions
 * textually, and a helper named otherwise makes its callers read as
 * assertion-free.
 */
const expectPainted = async (sentence: Locator): Promise<void> => {
  await expect(sentence).toBeVisible()
  const box = await sentence.boundingBox()
  expect(box?.width ?? 0, 'the sentence is clipped to an sr-only box').toBeGreaterThan(100)
}

/**
 * A quotes table whose first field is a note and whose name is its NUMBER: the
 * record sheet heads itself with the first text field holding a value, so a
 * quote reads « DV-2026-0124 », not its note and not its id. Its PDF field names
 * no bucket, so the attachment is stored in the system bucket itself. The app
 * declares one bucket all the same: the console's Files section, and with it
 * the system bucket's page, is offered to an app that declares buckets.
 */
const QUOTES_APP = {
  name: 'quotes-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  buckets: [{ name: 'documents' }],
  tables: [
    {
      id: 1,
      name: 'quotes',
      fields: [
        { id: 1, name: 'notes', type: 'long-text' },
        { id: 2, name: 'number', type: 'single-line-text' },
        { id: 3, name: 'quote_pdf', type: 'single-attachment' },
      ],
    },
  ],
} as const

/**
 * A joinery's quotes, named the way its operators read them: the table by a
 * translated label (« Quotes » / « Devis »), the PDF field by its label, and a
 * site-report field that declares none. The PDF is stored in the
 * `quote-documents` bucket; the site report names no bucket, so it is stored in
 * the system bucket itself.
 */
const LABELLED_QUOTES_APP = {
  name: 'labelled-quotes-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  languages: {
    ...CONSOLE_LANGUAGES,
    translations: {
      en: { 'table.quotes.one': 'Quote', 'table.quotes.many': 'Quotes' },
      fr: { 'table.quotes.one': 'Devis', 'table.quotes.many': 'Devis' },
    },
  },
  buckets: [{ name: 'quote-documents' }],
  tables: [
    {
      id: 1,
      name: 'quotes',
      label: '$t:table.quotes.one',
      labelPlural: '$t:table.quotes.many',
      fields: [
        { id: 1, name: 'number', type: 'single-line-text' },
        {
          id: 2,
          name: 'files',
          label: 'Files',
          type: 'single-attachment',
          bucket: 'quote-documents',
        },
        { id: 3, name: 'site_report', type: 'single-attachment' },
      ],
    },
  ],
} as const

/** The provenance identifiers and display names the system listing gives each of `keys`. */
const labelledRows = async (request: APIRequestContext, keys: readonly string[]) => {
  const response = await request.get('/api/admin/buckets/system/files?limit=200')
  expect(response.status()).toBe(200)
  const body = (await response.json()) as {
    items: ReadonlyArray<Readonly<Record<string, unknown>> & { key: string }>
  }
  return new Map(
    body.items
      .filter((item) => keys.includes(item.key))
      .map((item) => [
        item.key,
        {
          bucket: item['bucket'],
          bucketLabel: item['bucketLabel'],
          table: item['table'],
          tableLabel: item['tableLabel'],
          field: item['field'],
          fieldLabel: item['fieldLabel'],
        },
      ])
  )
}

test.describe('US-ADMIN-BUCKETS-FILES: the system bucket lists every file linked to a record', () => {
  test(
    'ADMIN-BUCKETS-FILES-023: the system bucket lists a record attachment stored in a declared bucket, with its table, record, field and owning bucket',
    { tag: ['@spec', '@domain:admin'] },
    async ({ request, startServerWithSchema, signIn }) => {
      // GIVEN: an app declaring a `documents` bucket and a `contracts` table
      // whose `signed_copy` attachment field stores into `documents`. Two PDFs
      // are uploaded to `documents`; only ONE is attached to a contract — the
      // other is a loose file that belongs to no record.
      await startServerWithSchema(CONTRACTS_APP, { adminBootstrap: FILES_ADMIN })
      await signIn({ email: FILES_ADMIN.email, password: FILES_ADMIN.password })
      const attachedKey = await uploadPdf(request, 'documents', 'lease-rue-oberkampf.pdf')
      const looseKey = await uploadPdf(request, 'documents', 'draft-unsigned.pdf')
      const recordId = await createContract(request, 'Bail commercial — rue Oberkampf', attachedKey)

      // WHEN: the operator opens the system bucket's file listing.
      const listing = await systemListing(request)

      // THEN: the attached file is there, although the `documents` bucket
      // holds it, and the row says exactly where it belongs.
      const attached = listing.items.find((item) => item.key === attachedKey)
      expect(attached).toBeDefined()
      expect(attached).toMatchObject({
        filename: 'lease-rue-oberkampf.pdf',
        bucket: 'documents',
        table: 'contracts',
        recordId,
        field: 'signed_copy',
      })

      // AND: the loose file, linked to no record and stored elsewhere, is NOT
      // listed — the system bucket is a view of record-linked files, not a
      // second copy of every bucket.
      expect(listing.items.some((item) => item.key === looseKey)).toBe(false)

      // AND: the declared bucket's own listing is unchanged — both files, in
      // the bucket that actually holds them.
      const documents = await request.get('/api/admin/buckets/documents/files?limit=200')
      expect(documents.status()).toBe(200)
      const documentKeys = decodeOrThrow(bucketFilesResponseSchema)(
        await documents.json()
      ).items.map((item) => item.key)
      expect(documentKeys).toEqual(expect.arrayContaining([attachedKey, looseKey]))
    }
  )

  test(
    'ADMIN-BUCKETS-FILES-024: a file stops appearing in the system bucket once its record no longer references it — cell cleared or record deleted',
    { tag: ['@spec', '@domain:admin'] },
    async ({ request, startServerWithSchema, signIn }) => {
      // GIVEN: two contracts, each carrying one attached PDF stored in
      // `documents`, both listed by the system bucket.
      await startServerWithSchema(CONTRACTS_APP, { adminBootstrap: FILES_ADMIN })
      await signIn({ email: FILES_ADMIN.email, password: FILES_ADMIN.password })
      const leaseKey = await uploadPdf(request, 'documents', 'lease-2026.pdf')
      const ndaKey = await uploadPdf(request, 'documents', 'nda-atelier-nord.pdf')
      const leaseId = await createContract(request, 'Bail 2026', leaseKey)
      const ndaId = await createContract(request, 'NDA Atelier Nord', ndaKey)
      const before = (await systemListing(request)).items.map((item) => item.key)
      expect(before).toEqual(expect.arrayContaining([leaseKey, ndaKey]))

      // WHEN: the lease's attachment cell is cleared ...
      const cleared = await request.patch(`/api/tables/contracts/records/${leaseId}`, {
        data: { signed_copy: null },
      })
      expect(cleared.ok()).toBe(true)

      // ... and the NDA record is deleted.
      const deleted = await request.delete(`/api/tables/contracts/records/${ndaId}`)
      expect(deleted.ok()).toBe(true)

      // THEN: neither file is listed by the system bucket any more — a row that
      // still named `contracts` / a record would send the operator to a record
      // that no longer holds the file.
      const after = (await systemListing(request)).items.map((item) => item.key)
      expect(after).not.toContain(leaseKey)
      expect(after).not.toContain(ndaKey)
    }
  )

  test(
    'ADMIN-BUCKETS-FILES-025: the system bucket page shows Bucket, Table, Record and Field columns and fills them for a record attachment; a declared bucket page shows none of the four',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: a contract whose `signed_copy` attachment is stored in the
      // declared `documents` bucket.
      await startServerWithSchema(CONTRACTS_APP, { adminBootstrap: FILES_ADMIN })
      await signIn({ email: FILES_ADMIN.email, password: FILES_ADMIN.password })
      const key = await uploadPdf(page.request, 'documents', 'lease-rue-oberkampf.pdf')
      const recordId = await createContract(page.request, 'Bail commercial — rue Oberkampf', key)

      // WHEN: the operator opens the system bucket's page in the console.
      await page.goto('/_admin/files/system')
      const browser = page.getByRole('region', { name: 'File browser' })

      // THEN: the grid carries the four provenance headers beside the file name.
      await expect(browser.getByRole('columnheader', { name: 'File' })).toBeVisible()
      for (const header of PROVENANCE_HEADERS) {
        await expect(browser.getByRole('columnheader', { name: header, exact: true })).toBeVisible()
      }

      // AND: the attachment's row says where it lives and what holds it.
      const row = browser.getByRole('row', { name: /lease-rue-oberkampf\.pdf/ })
      await expect(row.getByRole('cell', { name: DOCUMENTS_BUCKET_CELL })).toBeVisible()
      await expect(row.getByRole('cell', { name: 'contracts', exact: true })).toBeVisible()
      // The Record cell names the record — by its display name since
      // ADMIN-BUCKETS-FILES-032, which pins that reading; the id is the fallback
      // of a record with no name, so either filling is a filled Record cell here.
      await expect(row.getByRole('cell', { name: recordCellName(recordId) })).toBeVisible()
      await expect(row.getByRole('cell', { name: 'signed_copy', exact: true })).toBeVisible()

      // WHEN: the operator opens the declared bucket that holds the same file.
      await page.goto('/_admin/files/documents')
      const declared = page.getByRole('region', { name: 'File browser' })

      // THEN: the same file is listed — the control that the grid rendered at
      // all — and none of the four provenance headers is painted.
      await expect(declared.getByRole('row', { name: /lease-rue-oberkampf\.pdf/ })).toBeVisible()
      for (const header of PROVENANCE_HEADERS) {
        await expect(declared.getByRole('columnheader', { name: header, exact: true })).toHaveCount(
          0
        )
      }
    }
  )

  test(
    'ADMIN-BUCKETS-FILES-026: downloading a record attachment from the system bucket page reaches the bucket that holds it and returns the file',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: a contract whose signed copy is stored in `documents`, listed on
      // the system bucket's page.
      await startServerWithSchema(CONTRACTS_APP, { adminBootstrap: FILES_ADMIN })
      await signIn({ email: FILES_ADMIN.email, password: FILES_ADMIN.password })
      const key = await uploadPdf(page.request, 'documents', 'nda-atelier-nord.pdf')
      await createContract(page.request, 'NDA Atelier Nord', key)
      await page.goto('/_admin/files/system')
      const browser = page.getByRole('region', { name: 'File browser' })

      // WHEN: the operator clicks Download on that row.
      const fileResponse = page.waitForResponse((res) =>
        /\/api\/buckets\/[^/]+\/files\//.test(res.url())
      )
      const download = page.waitForEvent('download')
      await clickRowAction(browser.getByRole('row', { name: /nda-atelier-nord\.pdf/ }), 'Download')

      // THEN: the request went through the bucket that HOLDS the file — the
      // file route refuses a key addressed through a bucket that does not hold
      // it, so a URL spelling `system` here would answer 404.
      const response = await fileResponse
      expect(response.url()).toContain('/api/buckets/documents/files/')
      expect(response.url()).not.toContain('/api/buckets/system/')
      expect(response.status()).toBe(200)

      // AND: the browser saved the file under its own name.
      const file = await download
      expect(file.suggestedFilename()).toBe('nda-atelier-nord.pdf')
      expect(await file.failure()).toBeNull()
    }
  )

  test(
    'ADMIN-BUCKETS-FILES-027: an empty system bucket page says where its files will come from',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: a fresh app — no record has attached a file and nothing was
      // uploaded to the system bucket.
      await startServerWithSchema(CONTRACTS_APP, { adminBootstrap: FILES_ADMIN })
      await signIn({ email: FILES_ADMIN.email, password: FILES_ADMIN.password })

      // WHEN: the operator opens the system bucket's page.
      await page.goto('/_admin/files/system')
      const browser = page.getByRole('region', { name: 'File browser' })

      // THEN: the empty state names the two ways a file arrives here.
      await expect(browser.getByText(SYSTEM_EMPTY_MESSAGE)).toBeVisible()

      // AND: the « Upload files » it names is really there, in the search row
      // above the list, and its control is named by the same words
      await expect(
        page
          .getByRole('toolbar', { name: 'Search and filters', exact: true })
          .getByRole('button', { name: 'Upload files', exact: true })
      ).toHaveCount(1)
      await expect(
        page.locator('#admin-bucket-upload').locator('input[type="file"]')
      ).toHaveAttribute('aria-label', 'Upload files')

      // AND: a declared bucket that is just as empty keeps its own terse state
      // — the sentence belongs to the system bucket alone.
      await page.goto('/_admin/files/documents')
      const declared = page.getByRole('region', { name: 'File browser' })
      await expect(declared.getByText('No files', { exact: true })).toBeVisible()
      await expect(declared.getByText(SYSTEM_EMPTY_MESSAGE)).toHaveCount(0)
    }
  )

  test(
    'ADMIN-BUCKETS-FILES-028: the system bucket page paints its own description under the page heading, in the operator’s language, English and French',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an app offering English and French, an admin signed in.
      await startServerWithSchema(
        { ...CONTRACTS_APP, languages: CONSOLE_LANGUAGES },
        { adminBootstrap: FILES_ADMIN }
      )
      await signIn({ email: FILES_ADMIN.email, password: FILES_ADMIN.password })
      await page.goto('/_admin/profile')
      await saveConsoleLanguage(page, 'en-US')

      // WHEN: the operator opens the system bucket's page in English.
      await page.goto('/_admin/files/system')

      // THEN: the sentence under the page heading is the system bucket's own
      // blurb, and a sighted operator can read it — it is painted, not merely
      // present for a screen reader.
      const blurb = headingBlurb(page, 'Files')
      await expect(blurb).toHaveText(SYSTEM_BUCKET_BLURB_EN)
      await expectPainted(blurb)

      // AND: the heading it hangs from is still ONE `h1` in the accessibility
      // tree — painting the sentence did not cost the page its heading.
      await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1)

      // AND: a declared bucket's page does not borrow the system bucket's
      // sentence — the control that the sentence is chosen per page.
      await page.goto('/_admin/files/documents')
      await expect(headingBlurb(page, 'Files')).not.toHaveText(SYSTEM_BUCKET_BLURB_EN)

      // WHEN: the operator switches the console to French.
      await page.goto('/_admin/profile')
      await saveConsoleLanguage(page, 'fr-FR')
      await page.goto('/_admin/files/system')

      // THEN: the same description reads, painted, in French.
      await expect(headingBlurb(page, 'Fichiers')).toHaveText(SYSTEM_BUCKET_BLURB_FR)
      await expectPainted(headingBlurb(page, 'Fichiers'))
    }
  )

  test(
    'ADMIN-BUCKETS-FILES-029: a declared bucket page paints the declared-bucket description under its heading, in English and French',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an app declaring a `documents` bucket and offering English and
      // French, an admin signed in with the console in English.
      await startServerWithSchema(
        { ...CONTRACTS_APP, languages: CONSOLE_LANGUAGES },
        { adminBootstrap: FILES_ADMIN }
      )
      await signIn({ email: FILES_ADMIN.email, password: FILES_ADMIN.password })
      await page.goto('/_admin/profile')
      await saveConsoleLanguage(page, 'en-US')

      // WHEN: the operator opens the declared bucket's page.
      await page.goto('/_admin/files/documents')

      // THEN: the sentence under the heading describes ONE bucket — its files,
      // and what the operator can do with them — and it is painted.
      const blurb = headingBlurb(page, 'Files')
      await expect(blurb).toHaveText(DECLARED_BUCKET_BLURB_EN)
      await expectPainted(blurb)

      // AND: the `h1` it hangs from stays in the accessibility tree.
      await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1)

      // WHEN: the operator switches the console to French.
      await page.goto('/_admin/profile')
      await saveConsoleLanguage(page, 'fr-FR')
      await page.goto('/_admin/files/documents')

      // THEN: the same sentence reads, painted, in French.
      await expect(headingBlurb(page, 'Fichiers')).toHaveText(DECLARED_BUCKET_BLURB_FR)
      await expectPainted(headingBlurb(page, 'Fichiers'))
    }
  )

  test(
    'ADMIN-BUCKETS-FILES-032: the system bucket names the record an attachment belongs to by the record’s display name — the listing carries it as recordLabel and the Record column reads it, never the record id',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: a quote numbered DV-2026-0124, with a note and its PDF attached
      await startServerWithSchema(QUOTES_APP, { adminBootstrap: FILES_ADMIN })
      await signIn({ email: FILES_ADMIN.email, password: FILES_ADMIN.password })
      const key = await uploadPdf(page.request, 'system', 'devis-dv-2026-0124.pdf')
      const created = await page.request.post('/api/tables/quotes/records', {
        data: {
          notes: 'Rénovation cuisine — relance prévue lundi',
          number: 'DV-2026-0124',
          quote_pdf: key,
        },
      })
      expect(created.status()).toBe(201)
      const recordId = String(((await created.json()) as { id: number | string }).id)

      // WHEN: the system bucket's listing is read
      const response = await page.request.get('/api/admin/buckets/system/files?limit=200')
      expect(response.status()).toBe(200)
      const body = (await response.json()) as {
        items: ReadonlyArray<{ key: string; recordId?: string; recordLabel?: string | null }>
      }
      const item = body.items.find((candidate) => candidate.key === key)

      // THEN: the row keeps the record id it links to, and carries the name the
      // record's sheet heads itself with — the quote's number, not its note
      expect(item).toBeDefined()
      expect(item?.recordId).toBe(recordId)
      expect(item?.recordLabel).toBe('DV-2026-0124')

      // WHEN: the operator opens the system bucket in the console
      await page.goto('/_admin/files/system')
      const browser = page.getByRole('region', { name: 'File browser' })
      const row = browser.getByRole('row', { name: /devis-dv-2026-0124\.pdf/ })
      await expect(row).toBeVisible()

      // THEN: the cell under the Record header reads the quote's number
      const headers = await browser.getByRole('columnheader').allInnerTexts()
      const recordIndex = headers.findIndex((text) => text.trim() === 'Record')
      expect(recordIndex).toBeGreaterThanOrEqual(0)
      await expect(row.getByRole('cell').nth(recordIndex)).toHaveText('DV-2026-0124')

      // AND: no cell of the row prints the record id in its place
      await expect(row.getByRole('cell', { name: recordId, exact: true })).toHaveCount(0)
    }
  )

  test(
    'ADMIN-BUCKETS-FILES-033: the system bucket names the bucket, table and field an attachment belongs to by the names a person reads — the listing carries bucketLabel, tableLabel and fieldLabel in the operator’s language, and the Bucket, Table and Field columns read them, never the identifiers',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: a joinery whose quotes table reads « Quotes » in English and
      // « Devis » in French, whose `files` field reads « Files », and whose
      // `site_report` field declares no label. The quote PDF is stored in the
      // `quote-documents` bucket; the site report, in the system bucket itself.
      await startServerWithSchema(LABELLED_QUOTES_APP, { adminBootstrap: FILES_ADMIN })
      await signIn({ email: FILES_ADMIN.email, password: FILES_ADMIN.password })
      await page.goto('/_admin/profile')
      await saveConsoleLanguage(page, 'en-US')
      const pdfKey = await uploadPdf(page.request, 'quote-documents', 'devis-dv-2026-0131.pdf')
      const reportKey = await uploadPdf(page.request, 'system', 'rapport-visite-lefevre.pdf')
      const created = await page.request.post('/api/tables/quotes/records', {
        data: { number: 'DV-2026-0131', files: pdfKey, site_report: reportKey },
      })
      expect(created.status()).toBe(201)

      // The name the console's Files list reads each bucket by: a bucket declares
      // no label, so it is its identifier made readable (« Quote documents »)
      const buckets = (await (await page.request.get('/api/admin/buckets')).json()) as {
        readonly items: ReadonlyArray<{ readonly name: string; readonly label?: string }>
      }
      const bucketNames = new Map(buckets.items.map(({ name, label }) => [name, label]))
      expect(bucketNames.get('quote-documents')).toBe('Quote documents')
      expect(bucketNames.get('system')).toBe('System')

      // WHEN: the system bucket's listing is read with the console in English
      const listed = await labelledRows(page.request, [pdfKey, reportKey])

      // THEN: each row keeps its identifiers and carries the names beside them —
      // the bucket as the Files list names it, the table by its collection name,
      // the field by its label, or by its name where it declares none
      expect(listed.get(pdfKey)).toEqual({
        bucket: 'quote-documents',
        bucketLabel: 'Quote documents',
        table: 'quotes',
        tableLabel: 'Quotes',
        field: 'files',
        fieldLabel: 'Files',
      })
      expect(listed.get(reportKey)).toEqual({
        bucket: 'system',
        bucketLabel: 'System',
        table: 'quotes',
        tableLabel: 'Quotes',
        field: 'site_report',
        fieldLabel: 'site_report',
      })

      // WHEN: the operator opens the system bucket in the console
      await page.goto('/_admin/files/system')
      const browser = page.getByRole('region', { name: 'File browser' })
      const row = browser.getByRole('row', { name: /devis-dv-2026-0131\.pdf/ })
      await expect(row).toBeVisible()

      // THEN: the cells under Bucket, Table and Field read those names
      const headers = (await browser.getByRole('columnheader').allInnerTexts()).map((text) =>
        text.trim()
      )
      for (const [header, name] of [
        ['Bucket', 'Quote documents'],
        ['Table', 'Quotes'],
        ['Field', 'Files'],
      ] as const) {
        const index = headers.indexOf(header)
        expect(index, `the ${header} column`).toBeGreaterThanOrEqual(0)
        await expect(row.getByRole('cell').nth(index), `the ${header} cell`).toHaveText(name)
      }

      // AND: no cell of the row prints an identifier in their place
      for (const identifier of ['quote-documents', 'quotes', 'files']) {
        await expect(row.getByRole('cell', { name: identifier, exact: true })).toHaveCount(0)
      }

      // WHEN: the operator switches the console to French
      await page.goto('/_admin/profile')
      await saveConsoleLanguage(page, 'fr-FR')

      // THEN: the table's translated name follows the operator's language
      const french = await labelledRows(page.request, [pdfKey])
      expect(french.get(pdfKey)?.tableLabel).toBe('Devis')
      expect(french.get(pdfKey)?.table).toBe('quotes')
    }
  )
})
