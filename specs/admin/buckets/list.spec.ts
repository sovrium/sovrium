/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for `GET /api/admin/buckets`.
 *
 * Source story: docs/user-stories/as-business-admin/admin/buckets/list.md
 * Schemas:
 *   - Response — src/domain/models/api/admin/buckets/list.ts
 *   - Shared envelope — src/domain/models/api/admin/envelope/admin-envelope.ts
 *   - Audit emit — src/domain/models/api/admin/audit-log/action-catalog.ts (`bucket.list.queried`)
 * Note: spec ids run 001..011, with 003 never allocated.
 *
 * **Resource type**: the audit entry's type is `bucket` (singular, matching the overview endpoint
 * and every other bucket-domain action), so these specs assert `resource.type === 'bucket'`.
 *
 * Two RBAC tiers — admin / operator.
 * All unauthorized paths return 404, never 401/403.
 */

import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  bucketsListResponseSchema,
  type BucketAdminItem,
} from '@/domain/models/api/admin/buckets/list'
import { saveConsoleLanguage } from '@/specs/admin/console/_helpers'
import { test, expect } from '@/specs/fixtures'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/** One page of the bucket list, reduced to what `?include_deleted` could change. */
async function readBucketsPage(request: APIRequestContext, query: string) {
  const response = await request.get(`/api/admin/buckets?${query}`)
  expect(response.status(), `?${query} is accepted`).toBe(200)
  const { items, nextCursor } = decodeOrThrow(bucketsListResponseSchema)(await response.json())
  return {
    ids: items.map((item) => item.id),
    names: items.map((item) => item.name),
    deletedAt: items.map((item) => item._admin.deletedAt),
    nextCursor,
  }
}

test.describe('US-ADMIN-BUCKETS-LIST: list storage buckets with admin envelope', () => {
  test(
    'ADMIN-BUCKETS-LIST-001: admin role receives 200 with the canonical list shape',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: A Sovrium app with auth enabled and an admin bootstrapped via
      // the Better Auth admin plugin's first-user-admin path. The test
      // environment configures STORAGE_PROVIDER=local so the system bucket
      // is provisioned and the projection has at least one row to enumerate.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Buckets Admin',
          },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: Admin reads `/api/admin/buckets`
      const response = await page.request.get('/api/admin/buckets')

      // THEN: 200 with a body that parses cleanly against the canonical
      // cursor-paginated list schema.
      expect(response.status()).toBe(200)
      const body = await response.json()
      const parsed = decodeOrThrow(bucketsListResponseSchema)(body)

      // AND: The list is non-empty (the system bucket is present) and
      // every item carries the canonical `_admin` envelope with the
      // bucket-domain narrowed `metadata.fileCount` and `metadata.totalBytes`.
      expect(parsed.items.length).toBeGreaterThanOrEqual(1)
      const first = parsed.items[0]!
      expect(first._admin.metadata).toBeDefined()
      expect(typeof first._admin.metadata!['fileCount']).toBe('number')
      expect(typeof first._admin.metadata!['totalBytes']).toBe('number')
    }
  )

  test(
    'ADMIN-BUCKETS-LIST-002: operator role receives 200 with the same canonical shape',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, adminSetRole }) => {
      // GIVEN: An admin bootstraps the app and promotes a freshly-created
      // user to `operator` so the operator's read of /api/admin/buckets
      // exercises the keystone's three-tier RBAC accept-list.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Buckets Admin',
          },
        }
      )
      const opAuth = await signUp({
        email: 'operator@example.com',
        password: 'OperatorPass123!',
        name: 'Buckets Operator',
      })
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
      await adminSetRole(opAuth.user.id, 'operator')

      // WHEN: Operator signs in and lists buckets
      await signIn({ email: 'operator@example.com', password: 'OperatorPass123!' })
      const response = await page.request.get('/api/admin/buckets')

      // THEN: 200 with the same canonical list shape — operators can read.
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(bucketsListResponseSchema)(await response.json())
      expect(Array.isArray(parsed.items)).toBe(true)
      // AND: nextCursor is either null (single page) or a string token.
      expect(parsed.nextCursor === null || typeof parsed.nextCursor === 'string').toBe(true)
    }
  )

  test(
    'ADMIN-BUCKETS-LIST-004: unauthenticated and member callers receive 404 (not 401/403)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signOut, createAuthenticatedMember }) => {
      // GIVEN: A running Sovrium app with auth enabled. We exercise both
      // reject paths in the same test (anti-enumeration applies identically
      // to unauthenticated callers and to signed-in non-admin tiers). Two
      // assertions in one test keeps the spec count aligned with one AC ID
      // (-004) per the user story.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })

      // Defensive sign-out: the test session may carry over from a previous
      // test in the same Playwright worker.
      await signOut()

      // WHEN: Unauthenticated caller hits the endpoint
      const anonResponse = await page.request.get('/api/admin/buckets')

      // THEN: 404 — anti-enum rule (keystone §6.4) forbids 401/403 because
      // either would leak the existence of the admin route surface.
      expect(anonResponse.status()).toBe(404)

      // AND: A signed-in `member` (the default app role) hits the same route
      await createAuthenticatedMember({
        email: 'member@example.com',
        password: 'MemberPass123!',
        name: 'App Member',
      })
      const memberResponse = await page.request.get('/api/admin/buckets')

      // THEN: 404 again — non-admin tiers receive 404, never 403.
      expect(memberResponse.status()).toBe(404)
    }
  )

  test(
    'ADMIN-BUCKETS-LIST-005: cursor pagination works end-to-end',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: A Sovrium app with admin bootstrapped. The system-bucket
      // projection guarantees at least one bucket; this spec uses ?limit=1
      // to force pagination behaviour even when the total count is small.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Buckets Admin',
          },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: Admin requests the first page with limit=1
      const firstPage = await page.request.get('/api/admin/buckets?limit=1')
      expect(firstPage.status()).toBe(200)
      const firstParsed = decodeOrThrow(bucketsListResponseSchema)(await firstPage.json())

      // THEN: At most one item is returned — exactly one when the bucket
      // count is >=1, zero only if the projection is empty (which cannot
      // happen here because the system bucket exists).
      expect(firstParsed.items).toHaveLength(1)

      // AND: When `nextCursor` is non-null, passing it back as `?cursor=...`
      // returns the next page. When null, the stream is fully consumed.
      if (firstParsed.nextCursor !== null) {
        const secondPage = await page.request.get(
          `/api/admin/buckets?limit=1&cursor=${encodeURIComponent(firstParsed.nextCursor)}`
        )
        expect(secondPage.status()).toBe(200)
        const secondParsed = decodeOrThrow(bucketsListResponseSchema)(await secondPage.json())
        expect(secondParsed.items.length).toBeGreaterThanOrEqual(0)
        // AND: The second page's items do not duplicate the first page's
        // items (cursor stability — distinct ids).
        const firstIds = new Set(firstParsed.items.map((i) => i.id))
        for (const item of secondParsed.items) {
          expect(firstIds.has(item.id)).toBe(false)
        }
      } else {
        // Single-page collection: assert the explicit end-of-stream contract.
        expect(firstParsed.nextCursor).toBeNull()
      }
    }
  )

  test(
    'ADMIN-BUCKETS-LIST-006: each item carries _admin envelope with metadata.fileCount and metadata.totalBytes',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, request, startServerWithSchema, signIn }) => {
      // GIVEN: A Sovrium app with admin bootstrapped, plus a known-size file
      // uploaded to the system bucket so the projection's fileCount and
      // totalBytes are non-zero. The 1024-byte payload is large enough that
      // the totalBytes assertion catches a "always returns 0" regression.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Buckets Admin',
          },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // Upload a 1KB file so the system bucket has non-zero usage.
      const buffer = Buffer.alloc(1024, 'A')
      const uploadResp = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'envelope-test.bin', mimeType: 'application/octet-stream', buffer },
        },
      })
      expect(uploadResp.ok()).toBe(true)

      // WHEN: Admin lists buckets
      const response = await page.request.get('/api/admin/buckets')
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(bucketsListResponseSchema)(await response.json())

      // THEN: The system-bucket item has the canonical envelope plus
      // bucket-domain narrowed metadata. We locate the bucket by name
      // ("system") rather than relying on order — a future projection
      // change that re-orders the list does not break this assertion.
      const systemBucket = parsed.items.find((i: BucketAdminItem) => i.name === 'system')
      expect(systemBucket).toBeDefined()

      // AND: The four canonical envelope fields are present.
      expect(
        systemBucket!._admin.lastModifiedBy === null ||
          typeof systemBucket!._admin.lastModifiedBy === 'object'
      ).toBe(true)
      expect(systemBucket!._admin.deletedAt).toBeNull() // live bucket

      // AND: The domain-narrowed metadata is populated and reflects the
      // upload — fileCount >= 1, totalBytes >= 1024.
      expect(systemBucket!._admin.metadata).toBeDefined()
      expect(systemBucket!._admin.metadata!['fileCount']).toBeGreaterThanOrEqual(1)
      expect(systemBucket!._admin.metadata!['totalBytes']).toBeGreaterThanOrEqual(1024)
    }
  )

  test(
    'ADMIN-BUCKETS-LIST-007: include_deleted is accepted and changes nothing: same buckets, same order, every deletedAt null',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app declaring three buckets beside the built-in one, so a
      // flag that added, dropped or reordered a bucket would show.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          buckets: [{ name: 'invoices' }, { name: 'contracts' }, { name: 'avatars' }],
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Buckets Admin',
          },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: Admin lists the buckets without the flag, then with each value
      const withoutFlag = await readBucketsPage(page.request, 'limit=3')
      const withTrue = await readBucketsPage(page.request, 'limit=3&include_deleted=true')
      const withFalse = await readBucketsPage(page.request, 'limit=3&include_deleted=false')

      // THEN: The page without the flag holds the first three of the four
      // buckets, and a cursor to the fourth.
      expect(withoutFlag.names).toEqual(['system', 'invoices', 'contracts'])
      expect(withoutFlag.nextCursor).not.toBeNull()

      // AND: Either value answers that same page: a bucket is built in or
      // declared and cannot be soft-deleted, so the flag has nothing to change.
      expect(withTrue).toEqual(withoutFlag)
      expect(withFalse).toEqual(withoutFlag)
      expect(withTrue.deletedAt).toEqual([null, null, null])
    }
  )

  test(
    'ADMIN-BUCKETS-LIST-008: provider filter narrows the list to a single backend',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: A Sovrium app with admin bootstrapped and the storage backend
      // explicitly forced to STORAGE_PROVIDER=local (with a per-test temp
      // directory). The default test fixture configures S3 via MinIO
      // (StorageTestHelper.getEnv() → STORAGE_PROVIDER=s3); this spec opts
      // out via `useStorage: false` and supplies its own env so the bucket
      // projection has at least one row with provider='local' to enumerate.
      const localStorageDir = await mkdtemp(join(tmpdir(), 'sovrium-storage-local-'))
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          useStorage: false,
          env: {
            STORAGE_PROVIDER: 'local',
            STORAGE_LOCAL_DIRECTORY: localStorageDir,
          },
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Buckets Admin',
          },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: Admin filters by the active provider
      const localResp = await page.request.get('/api/admin/buckets?provider=local')
      expect(localResp.status()).toBe(200)
      const localParsed = decodeOrThrow(bucketsListResponseSchema)(await localResp.json())

      // THEN: Every returned item has provider='local'.
      for (const item of localParsed.items) {
        expect(item.provider).toBe('local')
      }
      expect(localParsed.items.length).toBeGreaterThanOrEqual(1)

      // AND: Filtering by an absent provider returns an empty page with
      // nextCursor: null (clean end-of-stream).
      const s3Resp = await page.request.get('/api/admin/buckets?provider=s3')
      expect(s3Resp.status()).toBe(200)
      const s3Parsed = decodeOrThrow(bucketsListResponseSchema)(await s3Resp.json())
      expect(s3Parsed.items).toHaveLength(0)
      expect(s3Parsed.nextCursor).toBeNull()
    }
  )

  test(
    'ADMIN-BUCKETS-LIST-009: emits bucket.list.queried with resource.type === "bucket"',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, adminSetRole }) => {
      // GIVEN: A Sovrium app with admin bootstrapped and an operator promoted.
      // The emit-and-cross-check pattern uses a dedicated operator (not the
      // bootstrap admin) so the `actorId` filter on the audit-log query is
      // unambiguous — the bootstrap admin's prior actions don't pollute it.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Buckets Admin',
          },
        }
      )
      const opAuth = await signUp({
        email: 'list-op@example.com',
        password: 'OperatorPass123!',
        name: 'List Operator',
      })
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
      await adminSetRole(opAuth.user.id, 'operator')

      // WHEN: Operator signs in and lists buckets
      await signIn({ email: 'list-op@example.com', password: 'OperatorPass123!' })
      const listResponse = await page.request.get('/api/admin/buckets')
      expect(listResponse.status()).toBe(200)

      // AND: Operator queries the audit log filtered by their actorId so the
      // assertion does not depend on what other audit entries the test
      // setup produced (signups, role changes, sign-ins).
      const auditResponse = await page.request.get(
        `/api/admin/audit-log?actorId=${encodeURIComponent(opAuth.user.id)}&action=bucket.list.queried`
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
      const matching = auditBody.items.filter((e) => e.action === 'bucket.list.queried')
      expect(matching.length).toBeGreaterThanOrEqual(1)

      // AND: The emit's resource block uses the **canonical** type
      // `bucket` (singular), never `bucket.list`.
      const emit = matching[0]!
      expect(emit.action).toBe('bucket.list.queried')
      expect(emit.actor.id).toBe(opAuth.user.id)
      expect(emit.actor.type).toBe('user')
      expect(emit.actor.role).toBe('operator')
      expect(emit.resource.type).toBe('bucket') // NOT 'bucket.list'
      expect(emit.severity).toBe('info')
      expect(emit.result).toBe('success')
    }
  )

  test(
    'ADMIN-BUCKETS-LIST-010: items list the built-in system bucket first, then one item per declared bucket in declaration order',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: A Sovrium app declaring THREE named buckets. Every app also
      // carries the built-in `system` bucket, which it never declares: it is
      // where attachment fields naming no bucket store their files, and it is
      // the console's view of every file linked to a record. So the list is
      // FOUR items, not three — the built-in one first, because it is the only
      // bucket guaranteed to exist and the one the Buckets page lands on.
      //
      // Sibling of ADMIN-BUCKETS-OVERVIEW-011, which pins the same fact as a
      // scalar (`totals.buckets`); this one pins the enumeration those totals
      // are supposed to summarise, so the two cannot drift apart.
      const DECLARED_BUCKETS = ['avatars', 'documents', 'exports'] as const

      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          buckets: DECLARED_BUCKETS.map((name) => ({ name })),
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Buckets Admin',
          },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: Admin lists buckets with a limit wide enough for the whole set
      const response = await page.request.get('/api/admin/buckets?limit=50')
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(bucketsListResponseSchema)(await response.json())

      // THEN: The built-in `system` bucket leads, then every declared bucket
      // in the order the config wrote them — an ORDERED comparison, because a
      // sorted one would pass a list that buried the system bucket last. No row is
      // named `default`.
      const names = parsed.items.map((i: BucketAdminItem) => i.name)
      expect(names).toEqual(['system', ...DECLARED_BUCKETS])
      expect(names).not.toContain('default')

      // AND: Ids are distinct, so the dashboard's bucket-detail links address
      // four different buckets rather than four links to the same page. The
      // system bucket keeps the fixed id its audit entries already carry.
      const ids = new Set(parsed.items.map((i: BucketAdminItem) => i.id))
      expect(ids.size).toBe(DECLARED_BUCKETS.length + 1)
      expect(parsed.items[0]!.id).toBe('00000000-0000-4000-8000-000000000001')

      // AND: Every item resolves to the SAME storage provider. Buckets share
      // the one backend the env configures — they do not each get their own —
      // so a per-item provider that varies would be reporting a backend the
      // deployment does not have.
      const providers = new Set(parsed.items.map((i: BucketAdminItem) => i.provider))
      expect(providers.size).toBe(1)
    }
  )

  test(
    'ADMIN-BUCKETS-LIST-011: each item counts only its own files — a declared bucket nobody uploaded to reports zero',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, request, startServerWithSchema, signIn }) => {
      // GIVEN: An app declaring two buckets, `avatars` and `documents`, with
      // two files uploaded to `avatars` and none to `documents`. With the system bucket
      // listed beside the declared ones, a usage figure shared by every row visibly
      // contradicts itself: four rows each claiming the whole instance's bytes.
      await startServerWithSchema(
        {
          name: 'per-bucket-usage-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          buckets: [{ name: 'avatars' }, { name: 'documents' }],
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Buckets Admin',
          },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
      for (const [name, size] of [
        ['marie-portrait.png', 1024],
        ['jules-portrait.png', 2048],
      ] as const) {
        const upload = await request.post('/api/buckets/avatars/files', {
          multipart: {
            file: { name, mimeType: 'image/png', buffer: Buffer.alloc(size, 'P') },
          },
        })
        expect(upload.status()).toBe(201)
      }

      // WHEN: Admin lists buckets
      const response = await page.request.get('/api/admin/buckets?limit=50')
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(bucketsListResponseSchema)(await response.json())
      const byName = new Map(parsed.items.map((item: BucketAdminItem) => [item.name, item]))

      // THEN: `avatars` reports exactly its two files and their bytes.
      expect(byName.get('avatars')?._admin.metadata?.['fileCount']).toBe(2)
      expect(byName.get('avatars')?._admin.metadata?.['totalBytes']).toBe(3072)

      // AND: `documents`, which nobody uploaded to, reports zero rather than
      // the instance total — the half a shared counter gets wrong.
      expect(byName.get('documents')?._admin.metadata?.['fileCount']).toBe(0)
      expect(byName.get('documents')?._admin.metadata?.['totalBytes']).toBe(0)
    }
  )

  // ADMIN-BUCKETS-LIST-014 — the key is DEC-796.
  test(
    'ADMIN-BUCKETS-LIST-014: a bucket declaring a description carries it on its list item, and a bucket declaring none carries no description key',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: two buckets, contracts saying what it holds and photos saying nothing
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          buckets: [
            { name: 'contracts', description: 'Signed client contracts, one PDF each.' },
            { name: 'photos' },
          ],
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Console Admin',
          },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: the admin lists the buckets
      const response = await page.request.get('/api/admin/buckets')
      expect(response.status()).toBe(200)
      const items = ((await response.json()) as { items: ReadonlyArray<Record<string, unknown>> })
        .items
      const byName = new Map(items.map((item) => [item['name'], item]))

      // THEN: the contracts bucket carries its sentence
      expect(byName.get('contracts')?.['description']).toBe(
        'Signed client contracts, one PDF each.'
      )
      // AND: photos, which declares none, has no description key
      expect(byName.get('photos')).toBeDefined()
      expect(Object.keys(byName.get('photos') ?? {})).not.toContain('description')
    }
  )

  test(
    'ADMIN-BUCKETS-LIST-REGRESSION: operator can list buckets, drill into per-bucket detail, and find their audit entry',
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
    }) => {
      // Consolidated workflow for the bucket list endpoint: operator signs
      // in, lists buckets, reads the per-bucket metadata from the `_admin`
      // envelope, then verifies the audit emit was produced and is queryable
      // via the canonical audit-log filter.
      //
      // Coverage map — this regression exercises every @spec test in this file:
      //   ADMIN-BUCKETS-LIST-001 (admin 200 canonical shape) — covered by the list-read step
      //   ADMIN-BUCKETS-LIST-002 (operator 200 same shape) — operator is the actor running the entire workflow
      //   ADMIN-BUCKETS-LIST-004 (unauth + member 404 anti-enum) — anti-enum gate is asserted by the dedicated @spec
      //   ADMIN-BUCKETS-LIST-005 (cursor pagination round-trip) — verified by the ?limit=1 + cursor-walk step
      //   ADMIN-BUCKETS-LIST-006 (`_admin.metadata.fileCount` + `totalBytes`) — verified by reading the envelope after upload
      //   ADMIN-BUCKETS-LIST-007 (?include_deleted changes nothing) — asserted on the same multi-bucket boot
      //   ADMIN-BUCKETS-LIST-008 (?provider filter narrows backend) — covered by the provider-filter step
      //   ADMIN-BUCKETS-LIST-009 (audit emit `bucket.list.queried`, resource.type='bucket') — verified by the audit-log lookup step
      //   ADMIN-BUCKETS-LIST-010 (system bucket first, then declared app.buckets) — needs a multi-bucket app config, asserted by the dedicated @spec
      //   ADMIN-BUCKETS-LIST-011 (per-bucket fileCount/totalBytes) — asserted on the same multi-bucket boot
      //   ADMIN-BUCKETS-LIST-013 (built-in bucket label in the console language) — its own reboot step
      //   ADMIN-BUCKETS-LIST-014 (a declared description on its item) — asserted on the multi-bucket boot
      let opUserId = ''
      let bucketName = ''

      await test.step('GIVEN: admin bootstraps + operator promoted + 1KB file uploaded', async () => {
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
          },
          {
            adminBootstrap: {
              email: 'admin@example.com',
              password: 'AdminPass123!',
              name: 'Buckets Admin',
            },
          }
        )
        const opAuth = await signUp({
          email: 'regression-list@example.com',
          password: 'OperatorPass123!',
          name: 'Regression Operator',
        })
        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
        await adminSetRole(opAuth.user.id, 'operator')
        opUserId = opAuth.user.id

        // Upload a 1KB file (as admin) so the system bucket has non-zero usage.
        const buffer = Buffer.alloc(1024, 'R')
        const uploadResp = await request.post('/api/buckets/system/files', {
          multipart: {
            file: { name: 'regression.bin', mimeType: 'application/octet-stream', buffer },
          },
        })
        expect(uploadResp.ok()).toBe(true)
      })

      await test.step('ADMIN-BUCKETS-LIST-001: the admin tier lists /api/admin/buckets and gets 200 with the canonical list shape', async () => {
        // The admin session from the GIVEN step is still live — the canonical
        // shape is asserted for the admin tier itself, not inferred from the
        // operator read below.
        const adminResponse = await page.request.get('/api/admin/buckets')
        expect(adminResponse.status()).toBe(200)
        const adminParsed = decodeOrThrow(bucketsListResponseSchema)(await adminResponse.json())
        expect(adminParsed.items.length).toBeGreaterThanOrEqual(1)
        expect(adminParsed.items.some((i: BucketAdminItem) => i.name === 'system')).toBe(true)
      })

      await test.step('ADMIN-BUCKETS-LIST-002 + ADMIN-BUCKETS-LIST-006: the operator tier gets the SAME canonical shape, each item carrying the _admin envelope with metadata.fileCount and metadata.totalBytes', async () => {
        await signIn({ email: 'regression-list@example.com', password: 'OperatorPass123!' })
        const response = await page.request.get('/api/admin/buckets')
        expect(response.status()).toBe(200)
        const parsed = decodeOrThrow(bucketsListResponseSchema)(await response.json())

        // THEN: The list contains the system bucket with non-zero usage
        // surfaced via _admin.metadata.
        const systemBucket = parsed.items.find((i: BucketAdminItem) => i.name === 'system')
        expect(systemBucket).toBeDefined()
        expect(systemBucket!._admin.metadata!['fileCount']).toBeGreaterThanOrEqual(1)
        expect(systemBucket!._admin.metadata!['totalBytes']).toBeGreaterThanOrEqual(1024)
        expect(systemBucket!._admin.deletedAt).toBeNull()
        expect(['s3', 'local', 'bytea']).toContain(systemBucket!.provider)
        bucketName = systemBucket!.name
      })

      await test.step('ADMIN-BUCKETS-LIST-005: cursor pagination round-trips — ?limit=1 returns one item and the cursor either yields non-overlapping ids or declares end-of-stream', async () => {
        const firstPage = await page.request.get('/api/admin/buckets?limit=1')
        expect(firstPage.status()).toBe(200)
        const firstParsed = decodeOrThrow(bucketsListResponseSchema)(await firstPage.json())
        expect(firstParsed.items).toHaveLength(1)

        if (firstParsed.nextCursor !== null) {
          const secondPage = await page.request.get(
            `/api/admin/buckets?limit=1&cursor=${encodeURIComponent(firstParsed.nextCursor)}`
          )
          expect(secondPage.status()).toBe(200)
          const secondParsed = decodeOrThrow(bucketsListResponseSchema)(await secondPage.json())
          const firstIds = new Set(firstParsed.items.map((i: BucketAdminItem) => i.id))
          for (const item of secondParsed.items) {
            expect(firstIds.has(item.id)).toBe(false)
          }
        } else {
          expect(firstParsed.nextCursor).toBeNull()
        }
      })

      await test.step('ADMIN-BUCKETS-LIST-009: the bucket.list.queried emit is queryable and carries the canonical resource.type === "bucket"', async () => {
        const auditResponse = await page.request.get(
          `/api/admin/audit-log?actorId=${encodeURIComponent(opUserId)}&action=bucket.list.queried`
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
          (e) => e.action === 'bucket.list.queried' && e.actor.id === opUserId
        )
        expect(matching).toBeDefined()
        expect(matching!.actor.role).toBe('operator')
        expect(matching!.resource.type).toBe('bucket') // canonical, not 'bucket.list'
        expect(matching!.severity).toBe('info')
        expect(matching!.result).toBe('success')
      })

      // Trace the bucket name through the whole flow — the regression test
      // is a single coherent story, not a checklist of independent steps.
      expect(bucketName).toBe('system')

      // The remaining criteria need a DIFFERENT app config (declared buckets,
      // a local storage backend) or no session at all, so they re-boot. They
      // run last, after every assertion above has completed.
      await test.step('ADMIN-BUCKETS-LIST-010 + ADMIN-BUCKETS-LIST-008: a config declaring three buckets enumerates the system bucket then those three on one provider, and ?provider= narrows to that backend', async () => {
        const localStorageDir = await mkdtemp(join(tmpdir(), 'sovrium-storage-regression-'))
        const DECLARED_BUCKETS = ['avatars', 'documents', 'exports'] as const
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            buckets: DECLARED_BUCKETS.map((name) =>
              name === 'documents'
                ? { name, description: 'Signed client contracts, one PDF each.' }
                : { name }
            ),
          },
          {
            useStorage: false,
            env: { STORAGE_PROVIDER: 'local', STORAGE_LOCAL_DIRECTORY: localStorageDir },
            adminBootstrap: {
              email: 'admin@example.com',
              password: 'AdminPass123!',
              name: 'Buckets Admin',
            },
          }
        )
        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

        const response = await page.request.get('/api/admin/buckets?limit=50')
        expect(response.status()).toBe(200)
        const parsed = decodeOrThrow(bucketsListResponseSchema)(await response.json())
        // The built-in `system` bucket leads, then every declared bucket in
        // declaration order, and none is named `default`.
        expect(parsed.items.map((i: BucketAdminItem) => i.name)).toEqual([
          'system',
          ...DECLARED_BUCKETS,
        ])
        expect(new Set(parsed.items.map((i: BucketAdminItem) => i.id)).size).toBe(
          DECLARED_BUCKETS.length + 1
        )
        // Buckets share the ONE backend the env configures, so a varying
        // per-item provider would name a backend the deployment does not have.
        expect(new Set(parsed.items.map((i: BucketAdminItem) => i.provider)).size).toBe(1)

        const localResp = await page.request.get('/api/admin/buckets?provider=local')
        expect(localResp.status()).toBe(200)
        const localParsed = decodeOrThrow(bucketsListResponseSchema)(await localResp.json())
        expect(localParsed.items.length).toBeGreaterThanOrEqual(1)
        for (const item of localParsed.items) {
          expect(item.provider).toBe('local')
        }

        const s3Resp = await page.request.get('/api/admin/buckets?provider=s3')
        expect(s3Resp.status()).toBe(200)
        const s3Parsed = decodeOrThrow(bucketsListResponseSchema)(await s3Resp.json())
        expect(s3Parsed.items).toHaveLength(0)
        expect(s3Parsed.nextCursor).toBeNull()
      })

      await test.step('ADMIN-BUCKETS-LIST-007: include_deleted, true or false, answers the same four buckets in the same order, every deletedAt null', async () => {
        const withoutFlag = await readBucketsPage(page.request, 'limit=50')
        expect(withoutFlag.names).toEqual(['system', 'avatars', 'documents', 'exports'])
        expect(withoutFlag.deletedAt).toEqual([null, null, null, null])
        expect(await readBucketsPage(page.request, 'limit=50&include_deleted=true')).toEqual(
          withoutFlag
        )
        expect(await readBucketsPage(page.request, 'limit=50&include_deleted=false')).toEqual(
          withoutFlag
        )
      })

      await test.step('ADMIN-BUCKETS-LIST-014: a bucket declaring a description carries it on its list item, and a bucket declaring none carries no description key', async () => {
        // Still booted on the three-bucket config above, signed in as admin.
        const items = (
          (await (await page.request.get('/api/admin/buckets')).json()) as {
            items: ReadonlyArray<Record<string, unknown>>
          }
        ).items
        const byName = new Map(items.map((item) => [item['name'], item]))
        expect(byName.get('documents')?.['description']).toBe(
          'Signed client contracts, one PDF each.'
        )
        expect(byName.get('avatars')).toBeDefined()
        expect(Object.keys(byName.get('avatars') ?? {})).not.toContain('description')
      })

      await test.step('ADMIN-BUCKETS-LIST-011: each declared bucket counts only its own files', async () => {
        // Still booted on the three-bucket config above, signed in as admin.
        const upload = await request.post('/api/buckets/avatars/files', {
          multipart: {
            file: {
              name: 'marie-portrait.png',
              mimeType: 'image/png',
              buffer: Buffer.alloc(1024, 'P'),
            },
          },
        })
        expect(upload.status()).toBe(201)
        const response = await page.request.get('/api/admin/buckets?limit=50')
        const parsed = decodeOrThrow(bucketsListResponseSchema)(await response.json())
        const byName = new Map(parsed.items.map((item: BucketAdminItem) => [item.name, item]))
        expect(byName.get('avatars')?._admin.metadata?.['fileCount']).toBe(1)
        expect(byName.get('avatars')?._admin.metadata?.['totalBytes']).toBe(1024)
        expect(byName.get('documents')?._admin.metadata?.['fileCount']).toBe(0)
        expect(byName.get('exports')?._admin.metadata?.['totalBytes']).toBe(0)
      })

      await test.step('ADMIN-BUCKETS-LIST-004: signed out AND as a plain member, the same URL answers 404 — never 401/403', async () => {
        await signOut()
        const anonResponse = await page.request.get('/api/admin/buckets')
        expect(anonResponse.status()).toBe(404)

        await createAuthenticatedMember({
          email: 'regression-member@example.com',
          password: 'MemberPass123!',
          name: 'Regression Member',
        })
        const memberResponse = await page.request.get('/api/admin/buckets')
        expect(memberResponse.status()).toBe(404)
      })

      // ── Story: each bucket states the upload rules it declares ──
      await test.step('ADMIN-BUCKETS-LIST-012: declared upload rules ride each item; undeclared ones read false, null, null', async () => {
        await startServerWithSchema(
          {
            name: 'bucket-rules-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            buckets: [
              {
                name: 'avatars',
                public: true,
                maxFileSize: 2_097_152,
                allowedMimeTypes: ['image/*'],
              },
            ],
          },
          {
            adminBootstrap: {
              email: 'admin@example.com',
              password: 'AdminPass123!',
              name: 'Buckets Admin',
            },
            freshDatabase: true,
          }
        )
        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
        const parsed = decodeOrThrow(bucketsListResponseSchema)(
          await (await page.request.get('/api/admin/buckets?limit=50')).json()
        )
        const byName = new Map(parsed.items.map((item: BucketAdminItem) => [item.name, item]))
        expect(byName.get('avatars')).toMatchObject({
          public: true,
          maxFileSize: 2_097_152,
          allowedMimeTypes: ['image/*'],
        })
        expect(byName.get('system')).toMatchObject({
          public: false,
          maxFileSize: null,
          allowedMimeTypes: null,
        })
      })

      // ── Story: the built-in bucket reads in the operator's console language ──
      await test.step('ADMIN-BUCKETS-LIST-013: the built-in bucket reads System in English and Système in French on the index, the one-bucket read and the sidebar row; a declared bucket keeps its readable name', async () => {
        await startServerWithSchema(
          {
            name: 'bucket-language-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            buckets: [{ name: 'quote-documents', allowedMimeTypes: ['application/pdf'] }],
          },
          {
            adminBootstrap: {
              email: 'admin@example.com',
              password: 'AdminPass123!',
              name: 'Buckets Admin',
            },
            freshDatabase: true,
          }
        )
        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
        const labels = async (): Promise<ReadonlyMap<string, string>> => {
          const response = await page.request.get('/api/admin/buckets?limit=50')
          expect(response.status()).toBe(200)
          const body = (await response.json()) as {
            readonly items: ReadonlyArray<{ readonly name: string; readonly label: string }>
          }
          return new Map(body.items.map(({ name, label }) => [name, label]))
        }
        const english = await labels()
        expect(english.get('system')).toBe('System')
        expect(english.get('quote-documents')).toBe('Quote documents')

        await page.goto('/_admin/profile')
        await saveConsoleLanguage(page, 'fr-FR')
        const french = await labels()
        expect(french.get('system')).toBe('Système')
        expect(french.get('quote-documents')).toBe('Quote documents')

        const one = await page.request.get('/api/admin/buckets/system')
        expect(one.status()).toBe(200)
        expect(((await one.json()) as { readonly label: string }).label).toBe('Système')

        await page.goto('/_admin/files/system')
        const dataNav = page.getByRole('navigation', { name: 'Console' })
        await expect(dataNav.getByTestId('data-nav-files-system')).toHaveText('Système')
        await expect(dataNav.getByTestId('data-nav-files-quote-documents')).toHaveText(
          'Quote documents'
        )
      })
    }
  )
})

test.describe('US-ADMIN-BUCKETS-LIST: each bucket states the upload rules it declares', () => {
  test(
    'ADMIN-BUCKETS-LIST-012: each item carries public, maxFileSize and allowedMimeTypes as declared, and a bucket declaring none reads false, null and null — as the system bucket always does',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an app declaring a public avatar bucket capped at 2 MiB that takes
      // images only, a private contracts bucket that takes PDFs and CSVs with no
      // size cap of its own, and a scratch bucket declaring no rule at all
      await startServerWithSchema(
        {
          name: 'bucket-rules-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          buckets: [
            {
              name: 'avatars',
              public: true,
              maxFileSize: 2_097_152,
              allowedMimeTypes: ['image/*'],
            },
            { name: 'contracts', allowedMimeTypes: ['application/pdf', 'text/csv'] },
            { name: 'scratch' },
          ],
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Buckets Admin',
          },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: the operator lists the buckets
      const response = await page.request.get('/api/admin/buckets?limit=50')
      expect(response.status()).toBe(200)
      const items = (
        (await response.json()) as {
          readonly items: ReadonlyArray<{
            readonly name: string
            readonly public?: boolean
            readonly maxFileSize?: number | null
            readonly allowedMimeTypes?: readonly string[] | null
          }>
        }
      ).items
      const rules = (name: string) => {
        const item = items.find((candidate) => candidate.name === name)
        expect(item, `bucket ${name} is listed`).toBeDefined()
        return {
          public: item!.public,
          maxFileSize: item!.maxFileSize,
          allowedMimeTypes: item!.allowedMimeTypes,
        }
      }

      // THEN: each declared rule is stated verbatim — the wildcard is not expanded
      expect(rules('avatars')).toEqual({
        public: true,
        maxFileSize: 2_097_152,
        allowedMimeTypes: ['image/*'],
      })

      // AND: a rule a bucket leaves out reads as its documented default, explicitly
      expect(rules('contracts')).toEqual({
        public: false,
        maxFileSize: null,
        allowedMimeTypes: ['application/pdf', 'text/csv'],
      })
      expect(rules('scratch')).toEqual({ public: false, maxFileSize: null, allowedMimeTypes: null })

      // AND: the built-in system bucket declares nothing, and is never public
      expect(rules('system')).toEqual({ public: false, maxFileSize: null, allowedMimeTypes: null })
    }
  )
})

test.describe('US-ADMIN-BUCKETS-LIST: the built-in bucket reads in the operator’s console language', () => {
  test(
    'ADMIN-BUCKETS-LIST-013: the built-in system bucket is labelled System for an English operator and Système for an operator reading the console in French, on the index, the one-bucket read and the sidebar row; a declared bucket keeps its readable name',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an app declaring one bucket for signed quotes, beside the built-in
      // system bucket it never declares
      await startServerWithSchema(
        {
          name: 'bucket-language-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          buckets: [{ name: 'quote-documents', allowedMimeTypes: ['application/pdf'] }],
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Buckets Admin',
          },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
      const labels = async (): Promise<ReadonlyMap<string, string>> => {
        const response = await page.request.get('/api/admin/buckets?limit=50')
        expect(response.status()).toBe(200)
        const body = (await response.json()) as {
          readonly items: ReadonlyArray<{ readonly name: string; readonly label: string }>
        }
        return new Map(body.items.map(({ name, label }) => [name, label]))
      }

      // WHEN: an English operator lists the buckets
      // THEN: the built-in bucket reads System, the declared one its readable name
      const english = await labels()
      expect(english.get('system')).toBe('System')
      expect(english.get('quote-documents')).toBe('Quote documents')

      // WHEN: the operator switches the console to French
      await page.goto('/_admin/profile')
      await saveConsoleLanguage(page, 'fr-FR')

      // THEN: the index labels the built-in bucket Système, as the agents index
      // labels the built-in agent; the declared bucket keeps its readable name
      const french = await labels()
      expect(french.get('system')).toBe('Système')
      expect(french.get('quote-documents')).toBe('Quote documents')

      // AND: the one-bucket read agrees with the index
      const one = await page.request.get('/api/admin/buckets/system')
      expect(one.status()).toBe(200)
      expect(((await one.json()) as { readonly label: string }).label).toBe('Système')

      // AND: the console sidebar's Files row for the built-in bucket reads Système,
      // matching the page's breadcrumb
      await page.goto('/_admin/files/system')
      const dataNav = page.getByRole('navigation', { name: 'Console' })
      await expect(dataNav.getByTestId('data-nav-files-system')).toHaveText('Système')
      await expect(dataNav.getByTestId('data-nav-files-quote-documents')).toHaveText(
        'Quote documents'
      )
    }
  )
})
