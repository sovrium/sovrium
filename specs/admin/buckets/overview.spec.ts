/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for `GET /api/admin/buckets/overview`.
 *
 * The response follows the overview contract: `?period=24h|7d|30d` selects a rolling-window preset,
 * and the body carries a `totals` snapshot (with a per-provider partition) plus a fixed-length
 * `series` of time-bucketed points.
 *
 * Source story: docs/user-stories/as-business-admin/admin/buckets/overview.md
 * Schemas:
 *   - Response — src/domain/models/api/admin/buckets/overview.ts
 *   - Shared period preset — src/domain/models/api/admin/envelope/period-preset.ts
 *   - Audit emit — src/domain/models/api/admin/audit-log/action-catalog.ts (`bucket.overview.queried`)
 * Note: spec ids run 001..013, with 003 never allocated.
 *
 * Two RBAC tiers — admin / operator.
 * All unauthorized paths return 404, never 401/403.
 * Preset → interval mapping (24h→1h, 7d/30d→1d).
 *
 * ## What the figures are read from (009 .. 013)
 *
 * Specs 009-013 pin the claims the figures make. Each is stated as observable HTTP behaviour so it
 * fails for exactly one reason:
 *
 * - **009 / REGRESSION** — `series.points[].uploads` / `.bytes` are DERIVED
 *   from real stored-file data, not a zero stub. The only complete, sized,
 *   timestamped source is `system.file_storage_metadata` (`size` int NOT NULL +
 *   `created_at` timestamptz NOT NULL, written by every provider on every
 *   upload path). The audit log's `bucket.file.uploaded` entries cannot supply this contract: those
 *   entries carry no byte size at all, and the public upload route
 *   (`POST /api/buckets/:name/files`) emits no audit entry, so an audit-derived
 *   series would be both size-less and systematically under-counted.
 * - **010** — a point's `timestamp` is the bucket's **START** edge, as the
 *   response schema states. Independent of 009: an implementation can derive
 *   real counts and still label each bucket by its end edge.
 * - **011** — `totals.buckets` counts the built-in `system` bucket plus the
 *   buckets the app DECLARES (`app.buckets`), not the single env-resolved
 *   storage backend.
 * - **012** — a host that sets no storage variable still resolves a store, so the built-in bucket
 *   is counted and the series reads all-zero.
 * - **013** — `totals.files` / `totalBytes` count the stored files the catalog
 *   records, the corpus the series sums, read without listing every key: an
 *   object written to the store by something other than the app (a deploy
 *   bundle, no catalog row) is not one of the app's files.
 */

import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { bucketsOverviewResponseSchema } from '@/domain/models/api/admin/buckets/overview'
import { test, expect } from '@/specs/fixtures'
import type { StorageTestHelper } from '@/specs/fixtures/storage'
import type { ServerFixtures } from '@/specs/fixtures/types'
import type { APIRequestContext, Page } from '@playwright/test'

/**
 * ADMIN-BUCKETS-OVERVIEW-013, as one callable body shared by its @spec test and
 * the regression. `expect`-prefixed so the progress analyser reads the assertions it
 * holds.
 */
const expectTotalsCountCataloguedFiles = async ({
  page,
  request,
  startServerWithSchema,
  signIn,
  storage,
}: {
  readonly page: Page
  readonly request: APIRequestContext
  readonly startServerWithSchema: ServerFixtures['startServerWithSchema']
  readonly signIn: ServerFixtures['signIn']
  readonly storage: StorageTestHelper
}): Promise<void> => {
  // GIVEN: an app whose admin uploads two invoices and a delivery note through
  // the files API, and a deploy bundle written to the same store by the
  // control plane, which the catalog does not record
  const FILE_SIZES = [1536, 3072, 640] as const
  const EXPECTED_BYTES = FILE_SIZES.reduce((sum, size) => sum + size, 0)
  await startServerWithSchema(
    { name: 'test-app', auth: { strategies: [{ type: 'emailAndPassword' }] } },
    {
      adminBootstrap: {
        email: 'admin@example.com',
        password: 'AdminPass123!',
        name: 'Overview Admin',
      },
    }
  )
  await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
  for (const [index, size] of FILE_SIZES.entries()) {
    const upload = await request.post('/api/buckets/system/files', {
      multipart: {
        file: {
          name: `invoice-2026-10-${index + 1}.pdf`,
          mimeType: 'application/pdf',
          buffer: Buffer.alloc(size, 'I'),
        },
      },
    })
    expect(upload.ok()).toBe(true)
  }
  await storage.uploadFile('deployments/crm/r7.tar.gz', Buffer.alloc(8192, 'B'), 'application/gzip')

  // WHEN: the admin reads the 24h overview
  const response = await page.request.get('/api/admin/buckets/overview?period=24h')
  expect(response.status()).toBe(200)
  const parsed = decodeOrThrow(bucketsOverviewResponseSchema)(await response.json())

  // THEN: the totals count the three files the app stored, and their bytes,
  // not the bundle
  expect(parsed.totals.files).toBe(FILE_SIZES.length)
  expect(parsed.totals.totalBytes).toBe(EXPECTED_BYTES)

  // AND: they still agree with the series, which reads the same catalog
  const sumUploads = parsed.series.points.reduce((sum, p) => sum + p.uploads, 0)
  const sumBytes = parsed.series.points.reduce((sum, p) => sum + p.bytes, 0)
  expect(sumUploads).toBe(parsed.totals.files)
  expect(sumBytes).toBe(parsed.totals.totalBytes)
}

test.describe('US-ADMIN-BUCKETS-OVERVIEW: storage overview with period preset', () => {
  test(
    'ADMIN-BUCKETS-OVERVIEW-001: admin role receives 200 with the canonical overview shape',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: A Sovrium app with auth enabled and an admin bootstrapped.
      // No file uploads needed — the overview's totals can be all-zero and
      // the contract still holds (the dashboard renders an empty chart for
      // a fresh install).
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Overview Admin',
          },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: Admin reads /api/admin/buckets/overview with default period
      const response = await page.request.get('/api/admin/buckets/overview')

      // THEN: 200 with a body that parses cleanly against the canonical
      // overview schema. The response is well-formed even when usage is zero.
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(bucketsOverviewResponseSchema)(await response.json())

      // AND: Both top-level blocks are present.
      expect(parsed.totals).toBeDefined()
      expect(parsed.series).toBeDefined()
      expect(parsed.totals.buckets).toBeGreaterThanOrEqual(1) // system bucket
      expect(parsed.totals.totalBytes).toBeGreaterThanOrEqual(0)
    }
  )

  test(
    'ADMIN-BUCKETS-OVERVIEW-002: operator role receives 200 with the same canonical shape',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, adminSetRole }) => {
      // GIVEN: An admin promotes a freshly-created user to `operator`.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Overview Admin',
          },
        }
      )
      const opAuth = await signUp({
        email: 'operator@example.com',
        password: 'OperatorPass123!',
        name: 'Overview Operator',
      })
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
      await adminSetRole(opAuth.user.id, 'operator')

      // WHEN: Operator signs in and reads the overview endpoint
      await signIn({ email: 'operator@example.com', password: 'OperatorPass123!' })
      const response = await page.request.get('/api/admin/buckets/overview')

      // THEN: 200 with the same canonical shape — operators can read.
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(bucketsOverviewResponseSchema)(await response.json())
      expect(parsed.series.interval).toBe('1h') // default period=24h → 1h
      expect(parsed.series.points).toHaveLength(24) // default = 24h preset
    }
  )

  test(
    'ADMIN-BUCKETS-OVERVIEW-004: unauthenticated and member callers receive 404 (not 401/403)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signOut, createAuthenticatedMember }) => {
      // GIVEN: A running Sovrium app with auth enabled. We exercise both
      // reject paths in the same test (anti-enumeration applies identically
      // to unauthenticated callers and to signed-in non-admin tiers).
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })

      // Defensive sign-out: the session may carry over from a previous test in
      // the same Playwright worker.
      await signOut()

      // WHEN: Unauthenticated caller hits the endpoint
      const anonResponse = await page.request.get('/api/admin/buckets/overview')

      // THEN: 404 — anti-enum forbids 401/403 for the admin route surface.
      expect(anonResponse.status()).toBe(404)

      // AND: A signed-in member also receives 404
      await createAuthenticatedMember({
        email: 'member@example.com',
        password: 'MemberPass123!',
        name: 'App Member',
      })
      const memberResponse = await page.request.get('/api/admin/buckets/overview')
      expect(memberResponse.status()).toBe(404)
    }
  )

  test(
    'ADMIN-BUCKETS-OVERVIEW-005: default 24h period returns 1h-interval series with 24 points',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: A Sovrium app with admin bootstrapped. The default period is
      // 24h — both the explicit query parameter and the omitted parameter
      // path must produce the same response shape (asserted in the same
      // test, two flavours).
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Overview Admin',
          },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: Admin reads with explicit period=24h
      const explicit = await page.request.get('/api/admin/buckets/overview?period=24h')
      expect(explicit.status()).toBe(200)
      const explicitParsed = decodeOrThrow(bucketsOverviewResponseSchema)(await explicit.json())

      // THEN: interval is '1h' and exactly 24 points.
      expect(explicitParsed.series.interval).toBe('1h')
      expect(explicitParsed.series.points).toHaveLength(24)

      // AND: Each point has a valid ISO 8601 UTC timestamp. We also assert the
      // timestamps are monotonically ascending — chart components expect
      // oldest-first ordering.
      const timestamps = explicitParsed.series.points.map((p) => p.timestamp)
      for (let i = 1; i < timestamps.length; i++) {
        expect(new Date(timestamps[i]!).getTime()).toBeGreaterThan(
          new Date(timestamps[i - 1]!).getTime()
        )
      }

      // AND: EVERY point reads exactly zero. Nothing has been uploaded on this
      // fresh install, so a data-derived series has nothing to report.
      //
      // `toBe(0)` is the NEGATIVE control of the pair whose positive half is
      // ADMIN-BUCKETS-OVERVIEW-009 (upload N files, the series reports them). Neither
      // half alone proves the series is derived; together they do.
      for (const point of explicitParsed.series.points) {
        expect(point.uploads).toBe(0)
        expect(point.bytes).toBe(0)
        expect(new Date(point.timestamp).toISOString()).toBe(point.timestamp)
      }

      // AND: Omitting the period parameter produces the same shape (default).
      const defaulted = await page.request.get('/api/admin/buckets/overview')
      expect(defaulted.status()).toBe(200)
      const defaultedParsed = decodeOrThrow(bucketsOverviewResponseSchema)(await defaulted.json())
      expect(defaultedParsed.series.interval).toBe('1h')
      expect(defaultedParsed.series.points).toHaveLength(24)
    }
  )

  test(
    'ADMIN-BUCKETS-OVERVIEW-006: 7d and 30d periods return 1d-interval series with 7 and 30 points',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: A Sovrium app with admin bootstrapped. We exercise both
      // longer presets (7d, 30d) in the same test because they share the
      // interval mapping (`1d`) — testing them together asserts the mapping
      // is stable across preset values, not just for one value.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Overview Admin',
          },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: Admin reads with period=7d
      const sevenDay = await page.request.get('/api/admin/buckets/overview?period=7d')
      expect(sevenDay.status()).toBe(200)
      const sevenParsed = decodeOrThrow(bucketsOverviewResponseSchema)(await sevenDay.json())

      // THEN: interval is '1d' and exactly 7 points.
      expect(sevenParsed.series.interval).toBe('1d')
      expect(sevenParsed.series.points).toHaveLength(7)

      // AND: period=30d returns the same interval with 30 points.
      const thirtyDay = await page.request.get('/api/admin/buckets/overview?period=30d')
      expect(thirtyDay.status()).toBe(200)
      const thirtyParsed = decodeOrThrow(bucketsOverviewResponseSchema)(await thirtyDay.json())
      expect(thirtyParsed.series.interval).toBe('1d')
      expect(thirtyParsed.series.points).toHaveLength(30)
    }
  )

  test(
    'ADMIN-BUCKETS-OVERVIEW-007: by_provider.{s3,local,bytea} sum to totals.buckets exactly',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: A Sovrium app with admin bootstrapped. The partition invariant
      // (per-provider counts sum to total) holds regardless of how many
      // providers are configured — this spec asserts the invariant as a
      // structural property, not a count-of-1 special case.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Overview Admin',
          },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: Admin reads the overview
      const response = await page.request.get('/api/admin/buckets/overview?period=24h')
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(bucketsOverviewResponseSchema)(await response.json())

      // THEN: The three provider counts sum to the live-bucket total. The
      // partition is total — no bucket has two providers, no live bucket is
      // unaccounted for.
      const providerSum =
        parsed.totals.by_provider.s3 +
        parsed.totals.by_provider.local +
        parsed.totals.by_provider.bytea
      expect(providerSum).toBe(parsed.totals.buckets)

      // AND: At least one provider has a non-zero count (the default bucket
      // exists), and the total is at least 1.
      expect(parsed.totals.buckets).toBeGreaterThanOrEqual(1)
      expect(providerSum).toBeGreaterThanOrEqual(1)
    }
  )

  test(
    'ADMIN-BUCKETS-OVERVIEW-008: emits bucket.overview.queried with resource.type === "bucket"',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, adminSetRole }) => {
      // GIVEN: A Sovrium app with admin bootstrapped and an operator promoted.
      // Same dedicated-operator pattern as the list-spec audit emit test,
      // for the same reason: unambiguous actorId on the audit-log filter.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Overview Admin',
          },
        }
      )
      const opAuth = await signUp({
        email: 'overview-op@example.com',
        password: 'OperatorPass123!',
        name: 'Overview Audit Operator',
      })
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
      await adminSetRole(opAuth.user.id, 'operator')

      // WHEN: Operator signs in and reads the overview
      await signIn({ email: 'overview-op@example.com', password: 'OperatorPass123!' })
      const overviewResponse = await page.request.get('/api/admin/buckets/overview?period=7d')
      expect(overviewResponse.status()).toBe(200)

      // AND: Operator queries the audit log filtered by their actorId
      const auditResponse = await page.request.get(
        `/api/admin/audit-log?actorId=${encodeURIComponent(opAuth.user.id)}&action=bucket.overview.queried`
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
      const matching = auditBody.items.filter((e) => e.action === 'bucket.overview.queried')
      expect(matching.length).toBeGreaterThanOrEqual(1)

      // AND: The emit's resource.type is the canonical singular `bucket`
      // (matching the list endpoint's emit) — a uniform type across the
      // bucket domain lets `/api/admin/audit-log?resourceType=bucket` return
      // every bucket-domain action with one filter.
      const emit = matching[0]!
      expect(emit.action).toBe('bucket.overview.queried')
      expect(emit.actor.id).toBe(opAuth.user.id)
      expect(emit.actor.type).toBe('user')
      expect(emit.actor.role).toBe('operator')
      expect(emit.resource.type).toBe('bucket') // NOT 'bucket.overview'
      expect(emit.severity).toBe('info')
      expect(emit.result).toBe('success')
    }
  )

  test(
    'ADMIN-BUCKETS-OVERVIEW-009: series points report the real per-interval upload count and byte sum',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, request, startServerWithSchema, signIn }) => {
      // GIVEN: A Sovrium app with an admin bootstrapped, and three files of
      // DISTINCT known sizes uploaded through the public upload route. The
      // sizes differ so a `bytes` figure fabricated from a count (e.g.
      // `uploads * someConstant`) cannot accidentally match the real sum.
      //
      // The public route is chosen deliberately: it is the upload path that
      // emits NO audit entry. A series read from the audit log would report
      // zero here while the storage catalog holds all three files.
      const FILE_SIZES = [1024, 2048, 4096] as const
      const EXPECTED_BYTES = FILE_SIZES.reduce((sum, size) => sum + size, 0) // 7168

      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Overview Admin',
          },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      for (const [index, size] of FILE_SIZES.entries()) {
        const uploadResp = await request.post('/api/buckets/system/files', {
          multipart: {
            file: {
              name: `overview-series-${index}.bin`,
              mimeType: 'application/octet-stream',
              buffer: Buffer.alloc(size, 'S'),
            },
          },
        })
        expect(uploadResp.ok()).toBe(true)
      }

      // WHEN: Admin reads the 24h overview (1h buckets). Every upload happened
      // seconds ago, so all three fall inside the FINAL bucket — the window's
      // right edge is "now at request time", never a grid-aligned boundary
      // (see `resolvePeriodWindow`), so this attribution is deterministic.
      const response = await page.request.get('/api/admin/buckets/overview?period=24h')
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(bucketsOverviewResponseSchema)(await response.json())

      // THEN: The right-edge point reports all three uploads and their exact
      // byte sum. A zero-filled projection fails here — that is the point.
      const lastPoint = parsed.series.points.at(-1)!
      expect(lastPoint.uploads).toBeGreaterThanOrEqual(FILE_SIZES.length)
      expect(lastPoint.bytes).toBeGreaterThanOrEqual(EXPECTED_BYTES)

      // AND: The window totals live in that ONE bucket, not smeared across
      // every point. Summing the series and comparing to the right-edge point
      // rules out the other obvious wrong implementation — spraying the global
      // storage total into all 24 points, which would satisfy the assertions
      // above while destroying the "when did the spike happen?" signal the
      // series exists to carry.
      const sumUploads = parsed.series.points.reduce((sum, p) => sum + p.uploads, 0)
      const sumBytes = parsed.series.points.reduce((sum, p) => sum + p.bytes, 0)
      expect(sumUploads).toBe(lastPoint.uploads)
      expect(sumBytes).toBe(lastPoint.bytes)

      // AND: The series agrees with the totals block — a CROSS-SOURCE check,
      // not two readings of one number. The series comes from the storage
      // catalog (`system.file_storage_metadata`), while `totals` comes from the
      // backend itself (`StorageService.list('')` / `.getTotalBytes()`, i.e. an
      // S3 ListObjectsV2 sum here). Every stored file on this per-test bucket
      // and database was created inside the 24h window, so both readings must
      // describe the same corpus. This is the invariant an operator actually
      // relies on: a chart whose bars do not add up to the headline number is
      // worse than no chart.
      expect(sumUploads).toBe(parsed.totals.files)
      expect(sumBytes).toBe(parsed.totals.totalBytes)
    }
  )

  test(
    'ADMIN-BUCKETS-OVERVIEW-010: each series point timestamp is the bucket START edge',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: A Sovrium app with an admin bootstrapped. No uploads needed —
      // this spec is about how the buckets are LABELLED, not what they hold.
      //
      // `bucketsOverviewSeriesPointSchema.timestamp` documents the value as
      // "the bucket's START edge (the bucket covers `[timestamp, timestamp +
      // interval)`)". A consumer that trusts that sentence and renders a bar at
      // `timestamp` puts every bar one full interval late if the server labels
      // buckets by their END edge instead — and the final bucket then claims to
      // cover a window that has not happened yet.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Overview Admin',
          },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: Admin reads the 24h overview, bracketing the call so the server's
      // notion of "now" is known to lie inside [requestStart, requestEnd].
      const requestStartMs = Date.now()
      const response = await page.request.get('/api/admin/buckets/overview?period=24h')
      const requestEndMs = Date.now()
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(bucketsOverviewResponseSchema)(await response.json())

      const HOUR_MS = 60 * 60 * 1000
      const firstPointMs = new Date(parsed.series.points[0]!.timestamp).getTime()
      const lastPointMs = new Date(parsed.series.points.at(-1)!.timestamp).getTime()

      // THEN: The FIRST point opens the window — it is ~24h before the call,
      // not ~23h. The two candidate conventions are a full hour apart, so a
      // generous half-hour tolerance still separates them cleanly:
      //   start-edge (correct): from            = now - 24h
      //   end-edge   (wrong):   from + 1 interval = now - 23h
      expect(firstPointMs).toBeLessThanOrEqual(requestEndMs - 23.5 * HOUR_MS)
      expect(firstPointMs).toBeGreaterThanOrEqual(requestStartMs - 24.5 * HOUR_MS)

      // AND: The LAST point OPENS the final bucket rather than closing it, so
      // the bucket `[timestamp, timestamp + 1h)` still contains "now" — the
      // interval a just-completed upload has to land in. Under end-edge
      // labelling the last timestamp equals "now", which under the documented
      // reading describes an hour that has not started yet.
      expect(lastPointMs).toBeLessThanOrEqual(requestEndMs - 0.5 * HOUR_MS)
      expect(lastPointMs + HOUR_MS).toBeGreaterThanOrEqual(requestStartMs)
    }
  )

  test(
    'ADMIN-BUCKETS-OVERVIEW-011: totals.buckets counts the built-in system bucket plus the buckets the app declares',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, request, startServerWithSchema, signIn }) => {
      // GIVEN: A Sovrium app declaring THREE named buckets. `app.buckets` is a
      // real, honoured concept everywhere else in the product — the public
      // upload route resolves the bucket by name from it and 404s an
      // undeclared name, and the admin Files surface lists exactly these names
      // in its sidebar — so an operator who declares three buckets and is told
      // "1" by the storage overview is reading a number about their env vars
      // dressed up as a number about their app.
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
            name: 'Overview Admin',
          },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // AND: ONE file is uploaded, into one of the declared buckets.
      const uploadResp = await request.post('/api/buckets/avatars/files', {
        multipart: {
          file: {
            name: 'avatar.bin',
            mimeType: 'application/octet-stream',
            buffer: Buffer.alloc(1024, 'A'),
          },
        },
      })
      expect(uploadResp.ok()).toBe(true)

      // WHEN: Admin reads the overview
      const response = await page.request.get('/api/admin/buckets/overview?period=24h')
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(bucketsOverviewResponseSchema)(await response.json())

      // THEN: The bucket count is the DECLARED count plus the built-in
      // `system` bucket every app carries — the same set the bucket list
      // enumerates (ADMIN-BUCKETS-LIST-010), so the scalar and the list agree.
      expect(parsed.totals.buckets).toBe(DECLARED_BUCKETS.length + 1)

      // AND: The per-provider partition still totals exactly — declared buckets
      // are path prefixes inside the one env-resolved backend, so they all land
      // under the same provider key and the invariant of
      // ADMIN-BUCKETS-OVERVIEW-007 is preserved, not weakened.
      const providerSum =
        parsed.totals.by_provider.s3 +
        parsed.totals.by_provider.local +
        parsed.totals.by_provider.bytea
      expect(providerSum).toBe(DECLARED_BUCKETS.length + 1)

      // AND — the half that stops the obvious wrong fix: file and byte totals
      // are the GLOBAL storage figures, NOT the global figure repeated once per
      // bucket. Sovrium stores every upload under a flat `<uuid>-<filename>`
      // key with no bucket component (`buildUploadStorageKey`), so there is no
      // per-bucket attribution to sum over. An implementation that fans the
      // bucket list out to three items each carrying the global metadata would
      // report 3 files and 3072 bytes for a single 1 KB upload — inflating an
      // operator's storage reading threefold.
      expect(parsed.totals.files).toBe(1)
      expect(parsed.totals.totalBytes).toBeGreaterThanOrEqual(1024)
      expect(parsed.totals.totalBytes).toBeLessThan(2048)
    }
  )

  test(
    'ADMIN-BUCKETS-OVERVIEW-012: a host with no storage settings still reports the built-in bucket, held by the database default backend, never zero buckets',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: A Sovrium app on a host that sets no storage variable at all.
      // Every host resolves a store — PostgreSQL keeps files in the database,
      // SQLite on the local disk — and an unknown STORAGE_PROVIDER stops the
      // server at startup, so "storage disabled" is not a state the console
      // can be in. `useStorage: false` drops the harness's S3 block and the
      // blank STORAGE_PROVIDER leaves the dialect default to resolve.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Overview Admin',
          },
          useStorage: false,
          env: { STORAGE_PROVIDER: '' },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: Admin reads the overview
      const response = await page.request.get('/api/admin/buckets/overview?period=24h')

      // THEN: 200, and the built-in bucket is counted — the store the
      // database default provides is a working one, not an absence
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(bucketsOverviewResponseSchema)(await response.json())
      expect(parsed.totals.buckets).toBe(1)
      // AND: A fresh install holds nothing yet, and nothing on S3
      expect(parsed.totals.files).toBe(0)
      expect(parsed.totals.totalBytes).toBe(0)
      expect(parsed.totals.by_provider.s3).toBe(0)
      // AND: The series keeps its fixed length and reads all-zero
      expect(parsed.series.interval).toBe('1h')
      expect(parsed.series.points).toHaveLength(24)
      for (const point of parsed.series.points) {
        expect(point.uploads).toBe(0)
        expect(point.bytes).toBe(0)
      }
    }
  )

  test(
    'ADMIN-BUCKETS-OVERVIEW-013: totals count the stored files the catalog records and their bytes, never an object the app did not store',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, request, startServerWithSchema, signIn, storage }) => {
      // GIVEN: three files uploaded through the files API and a deploy bundle with no catalog row
      // WHEN: an admin reads the overview
      // THEN: totals.files and totalBytes describe the three files, and equal the series sums
      await expectTotalsCountCataloguedFiles({
        page,
        request,
        startServerWithSchema,
        signIn,
        storage,
      })
    }
  )

  test(
    'ADMIN-BUCKETS-OVERVIEW-REGRESSION: operator workflow — sign in, query 7d overview, find audit entry',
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
      storage,
    }) => {
      // Consolidated workflow for the bucket overview endpoint: operator
      // signs in, queries the 7-day overview (the most common dashboard
      // default for weekly trend review), reads the partition + series, and
      // finds the corresponding audit emit.
      //
      // Coverage map — this regression exercises every @spec test in this file:
      //   ADMIN-BUCKETS-OVERVIEW-001 (admin 200 canonical shape) — covered by the overview-read step
      //   ADMIN-BUCKETS-OVERVIEW-002 (operator 200 same shape) — operator is the actor running the entire workflow
      //   ADMIN-BUCKETS-OVERVIEW-004 (unauth + member 404 anti-enum) — anti-enum gate is asserted by the dedicated @spec
      //   ADMIN-BUCKETS-OVERVIEW-005 (?period=24h default → 1h, 24 points) — covered by the default-period read step
      //   ADMIN-BUCKETS-OVERVIEW-006 (?period=7d → 1d, 7 points; 30d → 1d, 30 points) — covered by the explicit 7d read step (30d follows from the same preset → interval helper)
      //   ADMIN-BUCKETS-OVERVIEW-007 (by_provider partitioning sums to totals.buckets) — verified by the response-shape parse + sum invariant
      //   ADMIN-BUCKETS-OVERVIEW-008 (audit emit `bucket.overview.queried`) — verified by the audit-log lookup step
      //   ADMIN-BUCKETS-OVERVIEW-009 (series reports real uploads + bytes) — verified by the 1KB upload landing in the right-edge 1d bucket
      //   ADMIN-BUCKETS-OVERVIEW-010 (point timestamp is the bucket START edge) — asserted on the 7d window's first point by the same step
      //   ADMIN-BUCKETS-OVERVIEW-011 (totals.buckets counts system + declared app.buckets) — needs a multi-bucket app config, asserted by the dedicated @spec
      //   ADMIN-BUCKETS-OVERVIEW-012 (a host with no storage settings reports the built-in bucket) — needs the S3 block removed, asserted by the dedicated @spec
      //   ADMIN-BUCKETS-OVERVIEW-013 (totals count the catalog, never an uncatalogued object) — the first step, on an empty store
      let opUserId = ''
      let uploadedAtMs = 0

      // Runs first, on the regression's first boot: its totals are absolutes
      // over an empty store, and every later step states its own as a delta or
      // a lower bound.
      await test.step('ADMIN-BUCKETS-OVERVIEW-REGRESSION-2 + ADMIN-BUCKETS-OVERVIEW-013: totals count the stored files the catalog records and their bytes, never an object the app did not store', async () => {
        await expectTotalsCountCataloguedFiles({
          page,
          request,
          startServerWithSchema,
          signIn,
          storage,
        })
      })

      await test.step('GIVEN: admin bootstraps + operator promoted + 1KB upload for non-zero series', async () => {
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
          },
          {
            adminBootstrap: {
              email: 'admin@example.com',
              password: 'AdminPass123!',
              name: 'Overview Admin',
            },
          }
        )
        const opAuth = await signUp({
          email: 'regression-overview@example.com',
          password: 'OperatorPass123!',
          name: 'Regression Overview Operator',
        })
        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
        await adminSetRole(opAuth.user.id, 'operator')
        opUserId = opAuth.user.id

        // Upload a 1KB file as admin so the right-edge series point has
        // non-zero values. The step below asserts it.
        const buffer = Buffer.alloc(1024, 'O')
        const uploadResp = await request.post('/api/buckets/system/files', {
          multipart: {
            file: { name: 'overview-regression.bin', mimeType: 'application/octet-stream', buffer },
          },
        })
        expect(uploadResp.ok()).toBe(true)
        uploadedAtMs = Date.now()
      })

      await test.step('ADMIN-BUCKETS-OVERVIEW-001 + ADMIN-BUCKETS-OVERVIEW-005: the admin tier reads the default 24h window and gets the canonical shape — 1h interval, 24 ascending points, identical with the period parameter omitted', async () => {
        // The admin session from the GIVEN step is still live, so the canonical
        // shape is asserted for the admin tier itself rather than inferred from
        // the operator read below.
        const explicit = await page.request.get('/api/admin/buckets/overview?period=24h')
        expect(explicit.status()).toBe(200)
        const explicitParsed = decodeOrThrow(bucketsOverviewResponseSchema)(await explicit.json())
        expect(explicitParsed.series.interval).toBe('1h')
        expect(explicitParsed.series.points).toHaveLength(24)

        // Chart components consume oldest-first; a point whose ISO round-trip
        // differs is not a UTC instant.
        const timestamps = explicitParsed.series.points.map((point) => point.timestamp)
        for (let i = 1; i < timestamps.length; i++) {
          expect(new Date(timestamps[i]!).getTime()).toBeGreaterThan(
            new Date(timestamps[i - 1]!).getTime()
          )
        }
        for (const point of explicitParsed.series.points) {
          expect(new Date(point.timestamp).toISOString()).toBe(point.timestamp)
        }

        // Omitting the parameter must take the same path as naming the default.
        const defaulted = await page.request.get('/api/admin/buckets/overview')
        expect(defaulted.status()).toBe(200)
        const defaultedParsed = decodeOrThrow(bucketsOverviewResponseSchema)(await defaulted.json())
        expect(defaultedParsed.series.interval).toBe('1h')
        expect(defaultedParsed.series.points).toHaveLength(24)
      })

      await test.step('ADMIN-BUCKETS-OVERVIEW-002 + ADMIN-BUCKETS-OVERVIEW-006 + ADMIN-BUCKETS-OVERVIEW-007 + ADMIN-BUCKETS-OVERVIEW-009 + ADMIN-BUCKETS-OVERVIEW-010: the operator tier queries ?period=7d and reads the same canonical shape — 1d/7 points, a by_provider partition summing to totals.buckets, the real upload bucketed at the right edge, and START-edge timestamps', async () => {
        await signIn({ email: 'regression-overview@example.com', password: 'OperatorPass123!' })
        const response = await page.request.get('/api/admin/buckets/overview?period=7d')
        expect(response.status()).toBe(200)
        const parsed = decodeOrThrow(bucketsOverviewResponseSchema)(await response.json())

        // THEN: The series has the locked 7d shape and the totals reflect
        // the upload (totalBytes >= 1024, files >= 1).
        expect(parsed.series.interval).toBe('1d')
        expect(parsed.series.points).toHaveLength(7)
        expect(parsed.totals.totalBytes).toBeGreaterThanOrEqual(1024)
        expect(parsed.totals.files).toBeGreaterThanOrEqual(1)

        // AND: The per-provider partition is consistent with the live total.
        const providerSum =
          parsed.totals.by_provider.s3 +
          parsed.totals.by_provider.local +
          parsed.totals.by_provider.bytea
        expect(providerSum).toBe(parsed.totals.buckets)

        // AND (ADMIN-BUCKETS-OVERVIEW-009): the series REPORTS that upload.
        // The right-edge 1d bucket carries it, and the window sum equals the
        // right-edge point — so the value is bucketed, not smeared across all
        // seven points, and is not a zero-filled stub.
        const lastPoint = parsed.series.points.at(-1)!
        expect(lastPoint.uploads).toBeGreaterThanOrEqual(1)
        expect(lastPoint.bytes).toBeGreaterThanOrEqual(1024)
        const sumUploads = parsed.series.points.reduce((sum, p) => sum + p.uploads, 0)
        const sumBytes = parsed.series.points.reduce((sum, p) => sum + p.bytes, 0)
        expect(sumUploads).toBe(lastPoint.uploads)
        expect(sumBytes).toBe(lastPoint.bytes)
        expect(sumUploads).toBe(parsed.totals.files)
        expect(sumBytes).toBe(parsed.totals.totalBytes)

        // AND (ADMIN-BUCKETS-OVERVIEW-010): points are labelled by their START
        // edge, so the 7d window opens ~7 days back — not ~6 — and the final
        // bucket still contains the moment the upload happened.
        const DAY_MS = 24 * 60 * 60 * 1000
        const firstPointMs = new Date(parsed.series.points[0]!.timestamp).getTime()
        expect(firstPointMs).toBeLessThanOrEqual(uploadedAtMs - 6.5 * DAY_MS)
        const lastPointMs = new Date(lastPoint.timestamp).getTime()
        expect(lastPointMs).toBeLessThanOrEqual(uploadedAtMs)
        expect(lastPointMs + DAY_MS).toBeGreaterThan(uploadedAtMs)
      })

      await test.step('ADMIN-BUCKETS-OVERVIEW-008: the bucket.overview.queried emit is queryable by actorId + action and carries resource.type === "bucket"', async () => {
        const auditResponse = await page.request.get(
          `/api/admin/audit-log?actorId=${encodeURIComponent(opUserId)}&action=bucket.overview.queried`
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
          (e) => e.action === 'bucket.overview.queried' && e.actor.id === opUserId
        )
        expect(matching).toBeDefined()
        expect(matching!.actor.role).toBe('operator')
        expect(matching!.resource.type).toBe('bucket') // canonical, not 'bucket.overview'
        expect(matching!.severity).toBe('info')
        expect(matching!.result).toBe('success')
      })

      // The remaining criteria need a DIFFERENT app config (declared buckets, no
      // storage settings) or no session at all, so they re-boot. They run last, after
      // every assertion above has completed.
      await test.step('ADMIN-BUCKETS-OVERVIEW-011: a config declaring three buckets reports totals.buckets = 4 (system + 3) without inflating the global file and byte totals', async () => {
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
              name: 'Overview Admin',
            },
          }
        )
        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

        // The store is shared with the earlier steps of this regression, so the
        // file/byte assertions below are stated as a DELTA around one upload
        // rather than as absolutes.
        const before = decodeOrThrow(bucketsOverviewResponseSchema)(
          await (await page.request.get('/api/admin/buckets/overview?period=24h')).json()
        )

        const uploadResp = await request.post('/api/buckets/avatars/files', {
          multipart: {
            file: {
              name: 'avatar.bin',
              mimeType: 'application/octet-stream',
              buffer: Buffer.alloc(1024, 'A'),
            },
          },
        })
        expect(uploadResp.ok()).toBe(true)

        const response = await page.request.get('/api/admin/buckets/overview?period=24h')
        expect(response.status()).toBe(200)
        const parsed = decodeOrThrow(bucketsOverviewResponseSchema)(await response.json())
        expect(parsed.totals.buckets).toBe(DECLARED_BUCKETS.length + 1)
        expect(
          parsed.totals.by_provider.s3 +
            parsed.totals.by_provider.local +
            parsed.totals.by_provider.bytea
        ).toBe(DECLARED_BUCKETS.length + 1)

        // The half that stops the obvious wrong fix: uploads land under a flat
        // key with no bucket component, so fanning the global metadata out over
        // the three declared buckets would move these totals by 3 per upload,
        // inflating an operator's storage reading threefold.
        expect(parsed.totals.files - before.totals.files).toBe(1)
        const byteDelta = parsed.totals.totalBytes - before.totals.totalBytes
        expect(byteDelta).toBeGreaterThanOrEqual(1024)
        expect(byteDelta).toBeLessThan(2048)
      })

      await test.step('ADMIN-BUCKETS-OVERVIEW-012: a host with no storage settings still reports the built-in bucket, held by the database default backend, never zero buckets', async () => {
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
          },
          {
            adminBootstrap: {
              email: 'admin@example.com',
              password: 'AdminPass123!',
              name: 'Overview Admin',
            },
            useStorage: false,
            env: { STORAGE_PROVIDER: '' },
          }
        )
        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

        const response = await page.request.get('/api/admin/buckets/overview?period=24h')
        expect(response.status()).toBe(200)
        const parsed = decodeOrThrow(bucketsOverviewResponseSchema)(await response.json())
        expect(parsed.totals.buckets).toBe(1)
        expect(parsed.series.interval).toBe('1h')
        expect(parsed.series.points).toHaveLength(24)
        // The zero file totals and the all-zero series belong to the
        // standalone @spec, on a fresh install: this regression re-boots
        // against the database the earlier steps already uploaded into.
      })

      await test.step('ADMIN-BUCKETS-OVERVIEW-004: signed out AND as a plain member, the same URL answers 404 — never 401/403', async () => {
        await signOut()
        const anonResponse = await page.request.get('/api/admin/buckets/overview')
        expect(anonResponse.status()).toBe(404)

        await createAuthenticatedMember({
          email: 'regression-overview-member@example.com',
          password: 'MemberPass123!',
          name: 'Regression Overview Member',
        })
        const memberResponse = await page.request.get('/api/admin/buckets/overview')
        expect(memberResponse.status()).toBe(404)
      })
    }
  )
})
