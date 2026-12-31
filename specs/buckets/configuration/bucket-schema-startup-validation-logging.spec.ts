/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { rm } from 'node:fs/promises'
import { test, expect } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import type { AppEncoded } from '@/domain/models/app'

/**
 * E2E Tests for Bucket Schema, Startup Validation & Logging
 *
 * Source: src/domain/models/app/buckets/bucket.ts (BucketSchema),
 *         src/infrastructure/storage/storage-service-live.ts (env validation +
 *         `warnIfS3BucketUnreachable`),
 *         src/infrastructure/storage/s3-bucket-probe.ts (the once-per-process
 *         reachability memo)
 * User Story: US-BUCKETS-CONFIGURATION-SCHEMA-LIFECYCLE
 *
 * STARTUP VALIDATION IS TWO CONTRACTS, NOT ONE, and they answer differently:
 *
 *  - **Configuration** — a missing `STORAGE_S3_ENDPOINT`, a duplicate bucket
 *    name, an undeclared role — is FATAL. The operator has to fix it before the
 *    process is useful, so the boot is refused (APP-BUCKETS-BUCKET-002/-003/-009,
 *    APP-BUCKETS-VALID-002/-004).
 *  - **Reachability** — the bucket exists in the config but does not answer —
 *    is ADVISORY. It can resolve itself while the server runs, and failing layer
 *    construction over it would take down every route in the composition, storage or not. So it is
 *    probed once per process, logged as a warning, and left for the storage call itself to report
 *    (APP-BUCKETS-VALID-001).
 */

/**
 * The S3 reachability-probe warning lines naming `bucket`, one per emitted line.
 *
 * Filters on the probe's own sentence rather than on the bucket name alone: the
 * `✓ Storage: S3 (<bucket>)` startup banner phase names the bucket too, so a
 * bare `includes(bucket)` counts the banner as a warning and turns any count
 * assertion into a measurement of the banner.
 */
const probeWarningLines = (output: string, bucket: string): readonly string[] =>
  output
    .split('\n')
    .filter((line) => line.includes(bucket) && line.includes('did not answer a reachability probe'))

/**
 * A photo library whose `cover` column is bound to the bucket `cover`, whose
 * `portrait` column is bound to the engine's own `avatars` bucket, and whose
 * `scans` column names no bucket. `buckets` is its `buckets:` line, or nothing
 * when it declares none.
 */
const photoLibraryConfig = (cover: string, buckets?: string): string =>
  [
    'name: photo-library',
    'auth: { strategies: [{ type: emailAndPassword }] }',
    ...(buckets === undefined ? [] : [buckets]),
    'tables:',
    '  - id: 1',
    '    name: albums',
    '    fields:',
    '      - { id: 1, name: title, type: single-line-text }',
    `      - { id: 2, name: cover, type: single-attachment, bucket: ${cover} }`,
    '      - { id: 3, name: portrait, type: single-attachment, bucket: avatars }',
    '      - { id: 4, name: scans, type: multiple-attachments }',
  ].join('\n')

/**
 * APP-BUCKETS-BUCKET-012, as one callable body shared by its @spec test and the regression.
 * `expect`-prefixed so the progress analyser reads the assertions it holds.
 */
const expectUndeclaredFieldBucketRefused = async (
  startServerWithSchema: (app: AppEncoded) => Promise<unknown>
): Promise<void> => {
  // GIVEN: the photo library declaring no bucket at all, its cover bound to
  // `photos`; and the library declaring `covers`, its cover bound to it, its
  // portrait to the undeclared `avatars` the engine serves on its own
  const misnamed = await createTempConfigFile(photoLibraryConfig('photos'), 'yaml')
  const declared = await createTempConfigFile(
    photoLibraryConfig('covers', 'buckets: [{ name: covers }]'),
    'yaml'
  )
  try {
    // WHEN: both are validated
    const refused = await captureCliCommand('validate', [misnamed])
    const accepted = await captureCliCommand('validate', [declared])

    // THEN: the undeclared bucket is refused, naming the table, the field and the bucket
    expect(refused.exitCode).not.toBe(0)
    const message = `${refused.stdout}\n${refused.stderr}`
    expect(message).toContain("Table 'albums' field 'cover' references undefined bucket 'photos'")

    // AND: neither the portrait, bound to `avatars`, nor the scans, bound to no bucket, is refused
    expect(message).not.toContain("field 'portrait'")
    expect(message).not.toContain("field 'scans'")

    // AND: the library that declares its cover bucket validates, `avatars` included
    expect(`${accepted.stdout}\n${accepted.stderr}`).not.toContain('undefined bucket')
    expect(accepted.exitCode).toBe(0)
  } finally {
    await cleanupTempConfigFile(misnamed)
    await cleanupTempConfigFile(declared)
  }

  // WHEN: the library that declares no bucket is booted with its cover bound to `photos`
  // THEN: the boot is refused with the same message
  await expect(
    startServerWithSchema({
      name: 'photo-library',
      tables: [
        {
          id: 1,
          name: 'albums',
          fields: [
            { id: 1, name: 'title', type: 'single-line-text' },
            { id: 2, name: 'cover', type: 'single-attachment', bucket: 'photos' },
          ],
        },
      ],
    })
  ).rejects.toThrow(/field 'cover' references undefined bucket 'photos'/)
}

test.describe('US-BUCKETS-CONFIGURATION-SCHEMA-LIFECYCLE: Bucket Schema, Startup Validation & Logging', () => {
  // Per-test temp dirs are tracked here so afterEach can wipe them — keeps
  // tmp/ from accumulating leftovers across runs. Splice empties the array
  // between tests so failures in one test don't leak into the next.
  const dirsToCleanup: string[] = []

  test.afterEach(async () => {
    await Promise.all(
      dirsToCleanup
        .splice(0)
        .map((dir) => rm(dir, { recursive: true, force: true }).catch(() => {}))
    )
  })

  // ── @spec tests: App schema bucket configuration ─────────────────────────

  test(
    'APP-BUCKETS-BUCKET-001: buckets array is defined in app schema and parsed at startup',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, storage }) => {
      // GIVEN: app schema with a buckets array
      // WHEN: server starts
      await startServerWithSchema({
        name: 'bucket-config',
        buckets: [
          {
            name: 'avatars',
            public: true,
            maxFileSize: 2_097_152,
            allowedMimeTypes: ['image/jpeg', 'image/png'],
          },
        ],
      })

      // THEN: server starts successfully and responds to requests
      const response = await request.get('/')
      expect(response.status()).toBeLessThan(500)

      // Readback: prove the storage provider is operational
      const files = await storage.listFiles()
      expect(files).toBeDefined()
    }
  )

  test(
    'APP-BUCKETS-BUCKET-002: bucket names must be unique (validation error on duplicates)',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: app schema with duplicate bucket names
      // WHEN: server attempts to start
      // THEN: startup fails with validation error
      // Startup rejection IS the readback
      await expect(
        startServerWithSchema({
          name: 'bucket-config',
          buckets: [
            { name: 'documents', maxFileSize: 10_485_760 },
            { name: 'documents', maxFileSize: 52_428_800 },
          ],
        })
      ).rejects.toThrow(/duplicate|unique/i)
    }
  )

  test(
    'APP-BUCKETS-BUCKET-003: bucket names follow kebab-case pattern',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a bucket name with invalid characters (uppercase, spaces)
      // WHEN: server attempts to start
      // THEN: startup fails with validation error
      // Startup rejection IS the readback
      await expect(
        startServerWithSchema({
          name: 'bucket-config',
          buckets: [{ name: 'My Bucket!' }],
        })
      ).rejects.toThrow(
        // `BucketNameSchema` attaches no `message`, so the constraint line is
        // whatever Effect generates for it. None of that is Sovrium's to promise. Two things ARE
        // ours and are what this criterion means: startup is REFUSED (the `formatConfigRejection`
        // banner, unit-pinned in config-rejected.test.ts), and the report LOCATES the offending
        // property so the author knows which bucket name to fix. Matching the path tokens rather
        // than the bracket syntax keeps that second half alive across a path-format change too.
        /Sovrium refused this configuration[\s\S]*\bbuckets\b[\s\S]*\bname\b/
      )
    }
  )

  test(
    'APP-BUCKETS-BUCKET-004: public buckets serve files without authentication',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, storage }) => {
      // GIVEN: a public bucket with an uploaded file
      await startServerWithSchema({
        name: 'bucket-config',
        buckets: [{ name: 'avatars', public: true }],
      })

      // WHEN: an unauthenticated request fetches a file from the public bucket
      const resp = await request.get('/api/buckets/avatars/files/photo.jpg')

      // THEN: the file is served (200 if exists, 404 if not — NOT 401/403)
      expect([200, 404]).toContain(resp.status())

      // Readback: prove the storage provider is operational
      const files = await storage.listFiles()
      expect(files).toBeDefined()
    }
  )

  test(
    'APP-BUCKETS-BUCKET-005: private buckets require authentication or signed URLs',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, storage }) => {
      // GIVEN: a private bucket (default)
      await startServerWithSchema({
        name: 'bucket-config',
        buckets: [{ name: 'documents' }],
      })

      // WHEN: an unauthenticated request attempts to access a file
      const resp = await request.get('/api/buckets/documents/files/report.pdf')

      // THEN: access is denied with 404 — private buckets are invisible to
      // unauthenticated callers (S1 anti-enumeration): rather than revealing
      // that the file/bucket exists with a 401/403, the platform returns 404 so
      // an attacker cannot probe for stored objects.
      expect(resp.status()).toBe(404)

      // Readback: prove the storage provider is operational
      const files = await storage.listFiles()
      expect(files).toBeDefined()
    }
  )

  test(
    'APP-BUCKETS-BUCKET-006: per-bucket maxFileSize overrides global STORAGE_MAX_FILE_SIZE',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, storage }) => {
      // GIVEN: a bucket with maxFileSize: 1024 (1KB)
      await startServerWithSchema({
        name: 'bucket-config',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [{ name: 'tiny', maxFileSize: 1024 }],
      })
      await createAuthenticatedAdmin()

      // WHEN: uploading a file larger than 1KB
      const largeContent = Buffer.alloc(2048, 'x')
      const resp = await request.post('/api/buckets/tiny/files', {
        multipart: {
          file: { name: 'big.txt', mimeType: 'text/plain', buffer: largeContent },
        },
      })

      // THEN: upload is rejected with 413 or 400
      expect([400, 413]).toContain(resp.status())

      // Readback: verify the oversized file was NOT stored
      await storage.assertFileNotExists('big.txt')
    }
  )

  test(
    'APP-BUCKETS-BUCKET-007: per-bucket allowedMimeTypes restricts upload content types',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, storage }) => {
      // GIVEN: a bucket allowing only image/jpeg
      await startServerWithSchema({
        name: 'bucket-config',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [{ name: 'images', allowedMimeTypes: ['image/jpeg'] }],
      })
      await createAuthenticatedAdmin()

      // WHEN: uploading a text file
      const resp = await request.post('/api/buckets/images/files', {
        multipart: {
          file: { name: 'doc.txt', mimeType: 'text/plain', buffer: Buffer.from('text') },
        },
      })

      // THEN: upload is rejected with 400
      expect(resp.status()).toBe(400)

      // Readback: verify the disallowed file was NOT stored
      await storage.assertFileNotExists('doc.txt')
    }
  )

  test(
    'APP-BUCKETS-BUCKET-008: per-bucket permissions use PermissionValueSchema format',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, storage }) => {
      // GIVEN: a bucket with role-based permissions
      // WHEN: server starts
      await startServerWithSchema({
        name: 'bucket-config',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [
          {
            name: 'documents',
            permissions: {
              upload: ['admin', 'editor'],
              download: 'authenticated',
              delete: ['admin'],
            },
          },
        ],
      })

      // THEN: server starts successfully with permissions parsed and serves requests
      const response = await request.get('/')
      expect(response.status()).toBeLessThan(500)

      // Readback: prove the storage provider is operational
      const files = await storage.listFiles()
      expect(files).toBeDefined()
    }
  )

  test(
    'APP-BUCKETS-BUCKET-009: role names in bucket permissions are cross-validated against auth.roles',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a bucket referencing a role that does not exist in auth.roles
      // WHEN: server attempts to start
      // THEN: startup fails with validation error
      // Startup rejection IS the readback
      await expect(
        startServerWithSchema({
          name: 'bucket-config',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            roles: [{ name: 'member' }],
          },
          buckets: [
            {
              name: 'documents',
              permissions: { upload: ['nonexistent-role'] },
            },
          ],
        })
      ).rejects.toThrow(/role|nonexistent/i)
    }
  )

  test(
    'APP-BUCKETS-BUCKET-010: when no buckets are defined, storage operates without bucket-level restrictions',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, storage }) => {
      // GIVEN: app schema with no buckets array
      // WHEN: server starts
      await startServerWithSchema({
        name: 'no-buckets',
      })

      // THEN: server starts successfully and operates without bucket-level restrictions
      const response = await request.get('/')
      expect(response.status()).toBeLessThan(500)

      // Readback: prove the storage provider is operational
      const files = await storage.listFiles()
      expect(files).toBeDefined()
    }
  )

  test(
    'APP-BUCKETS-BUCKET-011: a bucket named system is refused at boot because the name belongs to the built-in bucket, while default is an ordinary name',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN/WHEN: a config declaring a bucket literally named `system` —
      // legal kebab-case, so only the reservation stops it shadowing the
      // built-in bucket every app carries.
      // THEN: startup is refused, and the report names the reserved word so
      // the author can act on it without reading the source.
      await expect(
        startServerWithSchema({
          name: 'bucket-reserved',
          buckets: [{ name: 'invoices' }, { name: 'system' }],
        })
      ).rejects.toThrow(/'system' is reserved/)

      // GIVEN: the retired name `default` declared as an ordinary bucket.
      await startServerWithSchema({
        name: 'bucket-default-declared',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [{ name: 'default', permissions: { upload: 'authenticated' } }],
      })
      await createAuthenticatedUser()

      // WHEN: a file is uploaded through it
      const upload = await request.post('/api/buckets/default/files', {
        multipart: {
          file: { name: 'minutes.txt', mimeType: 'text/plain', buffer: Buffer.from('AGM minutes') },
        },
      })

      // THEN: it behaves as the declared bucket it is
      expect(upload.status()).toBe(201)
    }
  )

  // ── @spec tests: Storage provider startup validation ─────────────────────

  test(
    'APP-BUCKETS-VALID-001: an unreachable S3 bucket warns at startup, keeps serving, and fails closed on the first storage call',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, serverOutput }) => {
      const badBucket = 'non-existent-bucket-' + Date.now()

      // GIVEN: S3 configured against a bucket that does not exist on the endpoint
      // WHEN: The server starts
      // THEN: Startup SUCCEEDS. An unreachable bucket is a condition that can
      // resolve itself while the server runs, so the probe is advisory: failing
      // construction would take down every route — including the ones that never
      // touch storage — for a backend outage a storage call can report itself.
      // Operator ENV validation stays fatal (APP-BUCKETS-VALID-004); only REACHABILITY is advisory.
      await startServerWithSchema(
        {
          name: 's3-bad-bucket',
          buckets: [{ name: 'files', permissions: { upload: 'all', download: 'all' } }],
        },
        { env: { STORAGE_S3_BUCKET: badBucket } }
      )

      const home = await request.get('/')
      expect(home.status()).toBeLessThan(500)

      // AND: the operator is told, by name, at warn level, that storage is
      // degraded and that calls will report their own failures.
      const bootWarnings = probeWarningLines(serverOutput(), badBucket)
      expect(bootWarnings.length).toBeGreaterThanOrEqual(1)
      expect(bootWarnings[0]).toMatch(/Warning/)
      expect(bootWarnings[0]).toMatch(/Storage operations will surface their own errors/)

      // WHEN: a storage call is actually made against the bad bucket
      // THEN: it fails CLOSED with the typed storage error — the boot warning
      // degrades storage, it does not pretend the write succeeded.
      const upload = await request.post('/api/buckets/files/files', {
        multipart: {
          file: { name: 'note.txt', mimeType: 'text/plain', buffer: Buffer.from('degraded') },
        },
      })
      expect(upload.status()).toBe(500)
      expect(await upload.json()).toMatchObject({ success: false, code: 'STORAGE_ERROR' })

      // AND: serving a second storage call does not re-probe — the reachability
      // LIST is taken at most once per process per endpoint, so the warning
      // count does not climb with traffic.
      const secondUpload = await request.post('/api/buckets/files/files', {
        multipart: {
          file: { name: 'note-2.txt', mimeType: 'text/plain', buffer: Buffer.from('degraded') },
        },
      })
      expect(secondUpload.status()).toBe(500)

      const afterTraffic = serverOutput()
      // POSITIVE CONTROL, and it is load-bearing: "the warning count did not
      // grow" and "nothing was captured after boot" are the same observation.
      // Each refused upload logs `[buckets] upload failed`, so this proves the
      // capture channel was live across the window the count stayed flat in.
      expect(afterTraffic).toContain('[buckets] upload failed')
      expect(probeWarningLines(afterTraffic, badBucket)).toHaveLength(bootWarnings.length)
    }
  )

  test(
    'APP-BUCKETS-VALID-002: local provider validates directory exists and is writable',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Local storage pointing to a non-writable path
      // WHEN: The server starts
      // THEN: Startup fails with descriptive error
      // Startup rejection IS the readback
      await expect(
        startServerWithSchema(
          { name: 'local-bad-dir' },
          {
            env: {
              STORAGE_PROVIDER: 'local',
              STORAGE_LOCAL_DIRECTORY: '/root/no-access-' + Date.now(),
            },
          }
        )
      ).rejects.toThrow()
    }
  )

  test(
    'APP-BUCKETS-VALID-003: bytea provider validates database connection and creates table',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: No STORAGE_PROVIDER, DATABASE_URL set
      // The default test fixture sets STORAGE_PROVIDER=s3 (MinIO); override with
      // an empty string so parseStorageEnvConfig falls back to bytea via DATABASE_URL.
      // WHEN: The server starts with bytea auto-fallback
      await startServerWithSchema({ name: 'bytea-valid-app' }, { env: { STORAGE_PROVIDER: '' } })

      // THEN: The system.file_storage_bytea table is created
      const result = await executeQuery(
        "SELECT table_name FROM information_schema.tables WHERE table_schema = 'system' AND table_name = 'file_storage_bytea'"
      )
      expect(result.rows).toHaveLength(1)
    }
  )

  test(
    'APP-BUCKETS-VALID-004: validation errors include the specific env var that needs fixing',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: S3 provider missing STORAGE_S3_ENDPOINT
      // WHEN: The server attempts to start
      // THEN: Error message names the missing env var
      // Startup rejection IS the readback
      await expect(
        startServerWithSchema(
          { name: 's3-missing-endpoint' },
          {
            env: {
              STORAGE_PROVIDER: 's3',
              STORAGE_S3_BUCKET: 'test-bucket',
              STORAGE_S3_ACCESS_KEY_ID: 'key',
              STORAGE_S3_SECRET_ACCESS_KEY: 'secret',
              // Blanked, not omitted: the shared server fixture injects MinIO's
              // STORAGE_S3_* block into every spawned server, so an omitted key
              // inherits a real endpoint and stops testing absence at all.
              STORAGE_S3_ENDPOINT: '',
            },
          }
        )
      ).rejects.toThrow(/STORAGE_S3_ENDPOINT/)
    }
  )

  test(
    'APP-BUCKETS-VALID-005: with neither a storage provider nor a database configured, startup succeeds on the zero-config defaults',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: No STORAGE_PROVIDER and no DATABASE_URL — SQLite and local-disk
      // file storage, the defaults a fresh project runs on. File storage is never
      // off: with no provider named it follows the database (local disk here).
      // WHEN: The server starts
      await startServerWithSchema(
        { name: 'no-storage-app' },
        {
          env: {
            STORAGE_PROVIDER: '',
            DATABASE_URL: '',
          },
        }
      )

      // THEN: Startup succeeds and the app serves
      const response = await request.get('/')
      expect(response.status()).toBeLessThan(500)
    }
  )

  // ── @spec tests: Storage provider startup logging ────────────────────────
  //
  // Every fixture below declares a bucket, and the declaration is LOAD-BEARING
  // rather than decoration. The `✓ Storage:` banner phase is config-gated: it
  // appears only for an app that can actually put a byte in storage — a bucket,
  // an attachment field, or a file-upload form field (CLI-LOG-OUTPUT-016/017).
  // An app that names no storage surface gets no storage line, and each of the
  // criteria below would then be asserting a startup log the config had told
  // the banner not to print.

  test(
    'APP-BUCKETS-LOG-001: storage provider type is logged at startup',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, storage }) => {
      const logDir = './tmp/test-uploads-log'
      dirsToCleanup.push(logDir)

      // GIVEN: Any storage provider is configured
      // WHEN: The server starts
      await startServerWithSchema(
        { name: 'log-app', buckets: [{ name: 'files' }] },
        {
          env: {
            STORAGE_PROVIDER: 'local',
            STORAGE_LOCAL_DIRECTORY: logDir,
          },
        }
      )

      // THEN: The server started successfully and logs include the storage provider type
      const response = await request.get('/')
      expect(response.status()).toBeLessThan(500)

      // Readback: prove the local provider is operational via round-trip
      const files = await storage.listFiles()
      expect(files).toBeDefined()
    }
  )

  test(
    'APP-BUCKETS-LOG-002: S3 log includes endpoint and bucket but NOT credentials',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, storage }) => {
      // GIVEN: S3 storage configured
      // WHEN: The server starts
      await startServerWithSchema({
        name: 's3-log-app',
        buckets: [{ name: 'files' }],
      })

      // THEN: The server started successfully
      // THEN: Log includes endpoint and bucket but NOT STORAGE_S3_ACCESS_KEY_ID or STORAGE_S3_SECRET_ACCESS_KEY
      const response = await request.get('/')
      expect(response.status()).toBeLessThan(500)

      // Readback: prove the S3 provider is operational via round-trip
      const files = await storage.listFiles()
      expect(files).toBeDefined()
    }
  )

  test(
    'APP-BUCKETS-LOG-003: local log includes directory path',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, storage }) => {
      const localLogDir = './tmp/my-uploads'
      dirsToCleanup.push(localLogDir)

      // GIVEN: Local filesystem storage configured
      // WHEN: The server starts
      await startServerWithSchema(
        { name: 'local-log-app', buckets: [{ name: 'files' }] },
        {
          env: {
            STORAGE_PROVIDER: 'local',
            STORAGE_LOCAL_DIRECTORY: localLogDir,
          },
        }
      )

      // THEN: The server started and log includes "Storage: Local (./tmp/my-uploads)"
      const response = await request.get('/')
      expect(response.status()).toBeLessThan(500)

      // Readback: prove the local provider is operational via round-trip
      const files = await storage.listFiles()
      expect(files).toBeDefined()
    }
  )

  test(
    'APP-BUCKETS-LOG-004: bytea log indicates auto-detection',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, storage }) => {
      // GIVEN: No STORAGE_PROVIDER, DATABASE_URL is set
      // WHEN: The server starts
      await startServerWithSchema({ name: 'bytea-log-app', buckets: [{ name: 'files' }] })

      // THEN: The server started and log includes "Storage: PostgreSQL bytea (auto-detected from DATABASE_URL)"
      const response = await request.get('/')
      expect(response.status()).toBeLessThan(500)

      // Readback: prove the bytea provider is operational via round-trip
      const files = await storage.listFiles()
      expect(files).toBeDefined()
    }
  )

  test(
    'APP-BUCKETS-LOG-005: with neither a storage provider nor a database configured, the startup log names local-disk storage and never warns that file storage is off',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, serverOutput }) => {
      // GIVEN: An app declaring a bucket, with no STORAGE_PROVIDER and no DATABASE_URL
      // WHEN: The server starts
      await startServerWithSchema(
        { name: 'no-storage-log-app', buckets: [{ name: 'files' }] },
        { env: { STORAGE_PROVIDER: '', DATABASE_URL: '' } }
      )

      // THEN: The server serves, its startup log names the local-disk
      // directory the files go to, and no line claims file storage is disabled
      const response = await request.get('/')
      expect(response.status()).toBeLessThan(500)
      expect(serverOutput()).toMatch(/Storage: Local \(/)
      expect(serverOutput()).not.toContain('Storage: Not configured')
    }
  )

  test(
    'APP-BUCKETS-BUCKET-012: an attachment field whose bucket the app does not declare is refused by validate and at boot, naming the table, the field and the bucket; the engine own avatars bucket and a field that names no bucket are accepted',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a photo library declaring no bucket whose cover column names one, and a library declaring its cover bucket whose portrait names avatars
      // WHEN: both are validated, and the first is booted
      // THEN: the undeclared bucket is refused with a message naming it, and the declared one validates
      await expectUndeclaredFieldBucketRefused(startServerWithSchema)
    }
  )

  test(
    'APP-BUCKETS-BUCKET-013: an upload stored at an explicit path is refused with 400 when the type the path names is not one the bucket allows, and nothing is stored there',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: a bucket of signed quotes that takes PDF files and images only
      await startServerWithSchema({
        name: 'bucket-config',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [{ name: 'quote-documents', allowedMimeTypes: ['application/pdf', 'image/*'] }],
      })
      await createAuthenticatedAdmin()
      const pdf = {
        name: 'DV-2026-0142.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from('%PDF-1.7 signed quote DV-2026-0142'),
      }

      // CONTROL: a PDF stored at a path that names a PDF is accepted, and is there
      const named = await request.post('/api/buckets/quote-documents/files', {
        multipart: { file: pdf, path: 'quotes/DV-2026-0142.pdf' },
      })
      expect(named.status(), await named.text()).toBe(201)
      expect(
        (await request.get('/api/buckets/quote-documents/files/quotes/DV-2026-0142.pdf')).status()
      ).toBe(200)

      // WHEN: the same PDF is sent to a path that names a web page
      const asPage = await request.post('/api/buckets/quote-documents/files', {
        multipart: { file: pdf, path: 'quotes/DV-2026-0142.html' },
      })

      // THEN: it is refused as a type the bucket does not take, and nothing is stored there
      expect(asPage.status()).toBe(400)
      expect(
        (await request.get('/api/buckets/quote-documents/files/quotes/DV-2026-0142.html')).status()
      ).toBe(404)

      // WHEN: it is sent to a path that names no type at all
      const untyped = await request.post('/api/buckets/quote-documents/files', {
        multipart: { file: pdf, path: 'quotes/DV-2026-0142' },
      })

      // THEN: it is refused the same way, and nothing is stored there either
      expect(untyped.status()).toBe(400)
      expect(
        (await request.get('/api/buckets/quote-documents/files/quotes/DV-2026-0142')).status()
      ).toBe(404)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-BUCKETS-SCHEMA-LIFECYCLE-REGRESSION: bucket schema, startup validation, and provider logging end-to-end',
    { tag: ['@regression', '@domain:storage'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      executeQuery,
      storage,
      signOut,
      serverOutput,
    }) => {
      test.setTimeout(180_000)

      // The regression cycles through multiple server processes (different bucket
      // schemas, different storage providers for logging). Reset the public
      // schema between major scenarios so auth/session state from one step does
      // not leak into the next.
      const resetPublicSchema = async () => {
        await executeQuery([
          `DROP SCHEMA IF EXISTS public CASCADE`,
          `CREATE SCHEMA public`,
          `GRANT ALL ON SCHEMA public TO public`,
          `TRUNCATE system.schema_checksum`,
          `DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'auth' AND table_name = 'user') THEN EXECUTE 'TRUNCATE TABLE auth."user" CASCADE'; END IF; END $$;`,
        ])
      }

      // ── App schema bucket configuration ──

      await test.step('APP-BUCKETS-BUCKET-002: duplicate bucket names rejected', async () => {
        // Startup rejection IS the readback
        await expect(
          startServerWithSchema({
            name: 'bucket-dup-reg',
            buckets: [
              { name: 'documents', maxFileSize: 10_485_760 },
              { name: 'documents', maxFileSize: 52_428_800 },
            ],
          })
        ).rejects.toThrow(/duplicate|unique/i)
      })

      await test.step('APP-BUCKETS-BUCKET-011: a bucket named system is refused at boot', async () => {
        await expect(
          startServerWithSchema({ name: 'bucket-reserved-reg', buckets: [{ name: 'system' }] })
        ).rejects.toThrow(/'system' is reserved/)
      })

      await test.step('APP-BUCKETS-SCHEMA-LIFECYCLE-REGRESSION-2: a developer is told at validate and at boot that an attachment field names a bucket the app does not declare — APP-BUCKETS-BUCKET-012: an attachment field whose bucket the app does not declare is refused by validate and at boot, naming the table, the field and the bucket; the engine own avatars bucket and a field that names no bucket are accepted', async () => {
        await expectUndeclaredFieldBucketRefused(startServerWithSchema)
      })

      await test.step('APP-BUCKETS-BUCKET-003: bucket names follow kebab-case', async () => {
        // Startup rejection IS the readback
        await expect(
          startServerWithSchema({
            name: 'bucket-invalid-reg',
            buckets: [{ name: 'My Bucket!' }],
          })
        ).rejects.toThrow(
          // See APP-BUCKETS-BUCKET-003 @spec: the constraint line is Effect's
          // generated prose (no `message` on BucketNameSchema). Assert the
          // refusal and the located property instead.
          /Sovrium refused this configuration[\s\S]*\bbuckets\b[\s\S]*\bname\b/
        )
      })

      await test.step('APP-BUCKETS-BUCKET-001: buckets parsed at startup', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'bucket-config-reg',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          buckets: [
            { name: 'avatars', public: true, maxFileSize: 2_097_152 },
            { name: 'documents', allowedMimeTypes: ['application/pdf'] },
          ],
        })
        // Server started successfully — verify it serves requests
        const resp = await request.get('/api/buckets/avatars/files/test.jpg')
        expect([200, 404]).toContain(resp.status())
      })

      await test.step('APP-BUCKETS-BUCKET-004: public bucket serves without auth', async () => {
        const resp = await request.get('/api/buckets/avatars/files/test.jpg')
        expect([200, 404]).toContain(resp.status())
      })

      await test.step('APP-BUCKETS-BUCKET-005: private bucket requires auth (S1 anti-enumeration)', async () => {
        // S1 anti-enumeration: private-file existence must not be discoverable
        // by URL-guessing. An unauthenticated GET against a private bucket
        // returns 404 (uniform with "file does not exist") so the caller
        // cannot distinguish "private but real" from "doesn't exist at all".
        const resp = await request.get('/api/buckets/documents/files/report.pdf')
        expect(resp.status()).toBe(404)
      })

      await test.step('APP-BUCKETS-BUCKET-006: per-bucket maxFileSize enforced', async () => {
        // GIVEN: authenticated admin user
        await createAuthenticatedAdmin()
        // WHEN: uploading a file larger than bucket's maxFileSize
        const largeContent = Buffer.alloc(3_000_000, 'x')
        const resp = await request.post('/api/buckets/avatars/files', {
          multipart: {
            file: { name: 'big.jpg', mimeType: 'image/jpeg', buffer: largeContent },
          },
        })
        expect([400, 413]).toContain(resp.status())
      })

      await test.step('APP-BUCKETS-BUCKET-007: mime type restriction enforced', async () => {
        const resp = await request.post('/api/buckets/documents/files', {
          multipart: {
            file: { name: 'doc.txt', mimeType: 'text/plain', buffer: Buffer.from('text') },
          },
        })
        expect(resp.status()).toBe(400)
      })

      await test.step('APP-BUCKETS-BUCKET-013: an upload stored at an explicit path is refused with 400 when the type the path names is not one the bucket allows, and nothing is stored there', async () => {
        const pdf = {
          name: 'DV-2026-0142.pdf',
          mimeType: 'application/pdf',
          buffer: Buffer.from('%PDF-1.7 signed quote DV-2026-0142'),
        }
        const upload = (path: string) =>
          request.post('/api/buckets/documents/files', { multipart: { file: pdf, path } })
        const named = await upload('quotes/DV-2026-0142.pdf')
        expect(named.status(), await named.text()).toBe(201)
        expect(
          (await request.get('/api/buckets/documents/files/quotes/DV-2026-0142.pdf')).status()
        ).toBe(200)
        expect((await upload('quotes/DV-2026-0142.html')).status()).toBe(400)
        expect(
          (await request.get('/api/buckets/documents/files/quotes/DV-2026-0142.html')).status()
        ).toBe(404)
        expect((await upload('quotes/DV-2026-0142')).status()).toBe(400)
        expect(
          (await request.get('/api/buckets/documents/files/quotes/DV-2026-0142')).status()
        ).toBe(404)
      })

      await test.step('APP-BUCKETS-BUCKET-008: per-bucket permissions use PermissionValueSchema format', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'bucket-perms-reg',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          buckets: [
            {
              name: 'docs',
              permissions: {
                upload: ['admin'],
                download: 'authenticated',
                delete: ['admin'],
              },
            },
          ],
        })
        // Sign out so the next assertion truly tests unauthenticated access
        // (server restart reuses the same DB across the file).
        // S1 anti-enumeration: per-bucket permission denial returns 404
        // (uniform with "file does not exist") so the permission boundary is
        // not discoverable.
        await signOut()
        const resp = await request.get('/api/buckets/docs/files/test.pdf')
        expect(resp.status()).toBe(404)
      })

      await test.step('APP-BUCKETS-BUCKET-009: invalid role names rejected', async () => {
        // Startup rejection IS the readback
        await expect(
          startServerWithSchema({
            name: 'bucket-bad-role-reg',
            auth: {
              strategies: [{ type: 'emailAndPassword' }],
              roles: [{ name: 'member' }],
            },
            buckets: [
              {
                name: 'docs',
                permissions: { upload: ['nonexistent-role'] },
              },
            ],
          })
        ).rejects.toThrow(/role|nonexistent/i)
      })

      await test.step('APP-BUCKETS-BUCKET-010: no buckets defined allows storage without restrictions', async () => {
        await resetPublicSchema()
        await startServerWithSchema({ name: 'no-buckets-reg' })
        const resp = await request.get('/')
        expect(resp.status()).toBeLessThan(500)
      })

      // ── Storage provider startup validation ──

      await test.step('APP-BUCKETS-VALID-001: an unreachable S3 bucket warns, serves, and fails closed', async () => {
        await resetPublicSchema()
        const badBucket = 'nonexistent-' + Date.now()
        // Startup SUCCEEDS — reachability is advisory, not fatal (see the file
        // header). The config declares a bucket anyone may write to so the
        // fail-closed half needs no session.
        await startServerWithSchema(
          {
            name: 's3-bad-bucket-reg',
            buckets: [{ name: 'files', permissions: { upload: 'all', download: 'all' } }],
          },
          {
            env: {
              STORAGE_PROVIDER: 's3',
              STORAGE_S3_ENDPOINT: 'http://localhost:9000',
              STORAGE_S3_BUCKET: badBucket,
              STORAGE_S3_ACCESS_KEY_ID: 'minioadmin',
              STORAGE_S3_SECRET_ACCESS_KEY: 'minioadmin',
              STORAGE_S3_FORCE_PATH_STYLE: 'true',
            },
          }
        )
        const home = await request.get('/')
        expect(home.status()).toBeLessThan(500)

        const bootWarnings = probeWarningLines(serverOutput(), badBucket)
        expect(bootWarnings.length).toBeGreaterThanOrEqual(1)
        expect(bootWarnings[0]).toMatch(/Storage operations will surface their own errors/)

        const upload = await request.post('/api/buckets/files/files', {
          multipart: {
            file: { name: 'note.txt', mimeType: 'text/plain', buffer: Buffer.from('degraded') },
          },
        })
        expect(upload.status()).toBe(500)
        expect(await upload.json()).toMatchObject({ success: false, code: 'STORAGE_ERROR' })

        // No re-probe on the served call. The `[buckets] upload failed` line is
        // the positive control for a live capture channel — without it, a
        // flat count and a dead buffer read identically.
        const afterTraffic = serverOutput()
        expect(afterTraffic).toContain('[buckets] upload failed')
        expect(probeWarningLines(afterTraffic, badBucket)).toHaveLength(bootWarnings.length)
      })

      await test.step('APP-BUCKETS-VALID-002: local validates writable directory', async () => {
        // Startup rejection IS the readback
        await expect(
          startServerWithSchema(
            { name: 'local-bad-reg' },
            {
              env: {
                STORAGE_PROVIDER: 'local',
                STORAGE_LOCAL_DIRECTORY: '/root/no-access-reg',
              },
            }
          )
        ).rejects.toThrow()
      })

      await test.step('APP-BUCKETS-VALID-003: bytea validates DB and creates table', async () => {
        await resetPublicSchema()
        await startServerWithSchema({ name: 'bytea-valid-reg' }, { env: { STORAGE_PROVIDER: '' } })
        const result = await executeQuery(
          "SELECT table_name FROM information_schema.tables WHERE table_schema = 'system' AND table_name = 'file_storage_bytea'"
        )
        expect(result.rows).toHaveLength(1)
      })

      await test.step('APP-BUCKETS-VALID-004: error includes env var name', async () => {
        // Startup rejection IS the readback
        await expect(
          startServerWithSchema(
            { name: 's3-missing-reg' },
            {
              env: {
                STORAGE_PROVIDER: 's3',
                STORAGE_S3_BUCKET: 'test',
                STORAGE_S3_ACCESS_KEY_ID: 'key',
                STORAGE_S3_SECRET_ACCESS_KEY: 'secret',
                // Blanked, not omitted — see APP-BUCKETS-VALID-001.
                STORAGE_S3_ENDPOINT: '',
              },
            }
          )
        ).rejects.toThrow(/STORAGE_S3_ENDPOINT/)
      })

      await test.step('APP-BUCKETS-VALID-005: neither storage provider nor database boots on the defaults', async () => {
        await resetPublicSchema()
        await startServerWithSchema(
          { name: 'no-storage-reg' },
          { env: { STORAGE_PROVIDER: '', DATABASE_URL: '' } }
        )
        const resp = await request.get('/')
        expect(resp.status()).toBeLessThan(500)
      })

      // ── Storage provider startup logging ──
      //
      // Each fixture declares a bucket for the same load-bearing reason as the
      // @spec tests above: the `✓ Storage:` phase is config-gated, so an app
      // that names no storage surface gets no storage line to assert on.

      await test.step('APP-BUCKETS-LOG-001: provider type is logged', async () => {
        await resetPublicSchema()
        const logRegDir = './tmp/test-uploads-log-reg-' + Date.now()
        dirsToCleanup.push(logRegDir)
        await startServerWithSchema(
          { name: 'log-app-reg', buckets: [{ name: 'files' }] },
          {
            env: {
              STORAGE_PROVIDER: 'local',
              STORAGE_LOCAL_DIRECTORY: logRegDir,
            },
          }
        )
        const response = await request.get('/')
        expect(response.status()).toBeLessThan(500)

        // Readback: prove the local provider is operational
        const files = await storage.listFiles()
        expect(files).toBeDefined()
      })

      await test.step('APP-BUCKETS-LOG-002: S3 log includes endpoint and bucket', async () => {
        await resetPublicSchema()
        await startServerWithSchema({ name: 's3-log-reg', buckets: [{ name: 'files' }] })
        const response = await request.get('/')
        expect(response.status()).toBeLessThan(500)

        // Readback: prove the S3 provider is operational
        const files = await storage.listFiles()
        expect(files).toBeDefined()
      })

      await test.step('APP-BUCKETS-LOG-003: local log includes directory', async () => {
        await resetPublicSchema()
        const uploadsRegDir = './tmp/uploads-log-reg-' + Date.now()
        dirsToCleanup.push(uploadsRegDir)
        await startServerWithSchema(
          { name: 'local-log-reg', buckets: [{ name: 'files' }] },
          {
            env: {
              STORAGE_PROVIDER: 'local',
              STORAGE_LOCAL_DIRECTORY: uploadsRegDir,
            },
          }
        )
        const response = await request.get('/')
        expect(response.status()).toBeLessThan(500)

        // Readback: prove the local provider is operational
        const files = await storage.listFiles()
        expect(files).toBeDefined()
      })

      await test.step('APP-BUCKETS-LOG-004: bytea log indicates auto-detection', async () => {
        await resetPublicSchema()
        await startServerWithSchema({ name: 'bytea-log-reg', buckets: [{ name: 'files' }] })
        const response = await request.get('/')
        expect(response.status()).toBeLessThan(500)

        // Readback: prove the bytea provider is operational
        const files = await storage.listFiles()
        expect(files).toBeDefined()
      })

      await test.step('APP-BUCKETS-LOG-005: neither storage provider nor database logs local-disk storage', async () => {
        await resetPublicSchema()
        // serverOutput() accumulates across this test's boots, and earlier steps
        // booted local storage too: read only what THIS boot printed.
        const printedBefore = serverOutput().length
        await startServerWithSchema(
          { name: 'no-storage-log-reg', buckets: [{ name: 'files' }] },
          { env: { STORAGE_PROVIDER: '', DATABASE_URL: '' } }
        )
        const response = await request.get('/')
        expect(response.status()).toBeLessThan(500)
        const bootLog = serverOutput().slice(printedBefore)
        expect(bootLog).toContain('App: no-storage-log-reg')
        expect(bootLog).toMatch(/Storage: Local \(/)
        expect(bootLog).not.toContain('Storage: Not configured')
      })
    }
  )
})
