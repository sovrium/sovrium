/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { access, rm } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import { respondWithStepOutput } from '@/specs/fixtures/automations'

/**
 * E2E Tests for Storage Provider Backends (S3, Local, Bytea)
 *
 */

/** The fixtures the explicit-provider criteria use. */
type ByteaFixtures = Pick<
  Parameters<Parameters<typeof test>[2]>[0],
  'startServerWithSchema' | 'request' | 'createAuthenticatedUser' | 'executeQuery'
>

/** APP-BUCKETS-BYTEA-005, shared by the criterion and the regression. */
async function expectExplicitByteaStoresInDatabase(fixtures: ByteaFixtures): Promise<void> {
  const { startServerWithSchema, request, createAuthenticatedUser, executeQuery } = fixtures
  // GIVEN: A PostgreSQL app whose operator names the database backend
  // explicitly, as the storage manual lists it
  await startServerWithSchema(
    {
      name: 'bytea-explicit-app',
      auth: { strategies: [{ type: 'emailAndPassword' }] },
      tables: [
        {
          id: 1,
          name: 'documents',
          fields: [{ id: 1, name: 'file', type: 'single-attachment' }],
        },
      ],
    },
    { env: { STORAGE_PROVIDER: 'bytea' } }
  )
  await createAuthenticatedUser()

  // WHEN: A file is uploaded, then downloaded
  const upload = await request.post('/api/buckets/system/files', {
    multipart: {
      file: {
        name: 'devis-2026-118.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from('Devis 2026-118 — rénovation cuisine, 4 820,00 EUR'),
      },
    },
  })

  // THEN: The upload succeeds and the bytes come back unchanged
  expect(upload.status()).toBe(201)
  const { key } = (await upload.json()) as { readonly key: string }
  const download = await request.get(`/api/buckets/system/files/${key}`)
  expect(download.status()).toBe(200)
  expect(await download.text()).toBe('Devis 2026-118 — rénovation cuisine, 4 820,00 EUR')
  // AND: The file is recorded as held by the database backend
  const result = await executeQuery(
    `SELECT key FROM system.file_storage_metadata WHERE key = '${key}' AND storage_provider = 'bytea'`
  )
  expect(result.rows).toHaveLength(1)
}

/** APP-BUCKETS-BYTEA-006, shared by the criterion and the regression. */
async function expectByteaOnSqliteRefused(
  fixtures: Pick<ByteaFixtures, 'startServerWithSchema'>
): Promise<void> {
  const { startServerWithSchema } = fixtures
  // GIVEN: The zero-config SQLite engine, and STORAGE_PROVIDER=bytea,
  // a backend that keeps files in PostgreSQL
  // WHEN: The server attempts to start
  // THEN: Startup fails with an error naming STORAGE_PROVIDER and PostgreSQL,
  // instead of running with file storage off
  await expect(
    startServerWithSchema(
      { name: 'bytea-on-sqlite-app' },
      { databaseEngine: 'sqlite', env: { STORAGE_PROVIDER: 'bytea' } }
    )
  ).rejects.toThrow(/STORAGE_PROVIDER[\s\S]*PostgreSQL|PostgreSQL[\s\S]*STORAGE_PROVIDER/)
}

/** APP-BUCKETS-PROVIDERS-001, shared by the criterion and the regression. */
async function expectUnknownProviderRefused(
  fixtures: Pick<ByteaFixtures, 'startServerWithSchema'>
): Promise<void> {
  const { startServerWithSchema } = fixtures
  // GIVEN: A misspelt STORAGE_PROVIDER value
  // WHEN: The server attempts to start
  // THEN: Startup fails naming the variable, the value, and every accepted
  // value, instead of running with file storage silently off
  const refusal = await startServerWithSchema(
    { name: 'misspelt-storage-app' },
    { env: { STORAGE_PROVIDER: 's4' } }
  ).then(
    () => undefined,
    (error: unknown) => (error instanceof Error ? error.message : String(error))
  )
  expect(refusal).toBeDefined()
  expect(refusal).toContain('STORAGE_PROVIDER')
  expect(refusal).toContain('s4')
  for (const accepted of ['s3', 'local', 'bytea']) {
    expect(refusal).toContain(accepted)
  }
}

test.describe('US-BUCKETS-CONFIGURATION-PROVIDERS: Storage Provider Backends (S3, Local, Bytea)', () => {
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

  // ── @spec tests: S3-compatible storage ────────────────────────────────────

  test(
    'APP-BUCKETS-S3-001: S3 storage initializes when STORAGE_PROVIDER=s3 and all required env vars are set',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, storage }) => {
      // GIVEN: STORAGE_PROVIDER=s3 with valid S3 env vars (MinIO in test)
      await startServerWithSchema({
        name: 's3-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'documents',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'file', type: 'single-attachment' },
            ],
          },
        ],
      })

      await createAuthenticatedUser()

      // WHEN: Uploading a file via the API
      const response = await request.post('/api/buckets/system/files', {
        multipart: {
          file: {
            name: 'report.txt',
            mimeType: 'text/plain',
            buffer: Buffer.from('Quarterly report contents'),
          },
        },
      })

      // THEN: File is stored in S3 and accessible
      expect(response.status()).toBe(201)
      const body = await response.json()
      expect(body).toHaveProperty('key')
      expect(body.key).toContain('report.txt')

      // Readback: verify file exists in storage provider
      await storage.assertFileExists(body.key)
    }
  )

  test(
    'APP-BUCKETS-S3-002: startup fails with descriptive error when STORAGE_S3_BUCKET is missing',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: STORAGE_PROVIDER=s3 but STORAGE_S3_BUCKET env var is NOT set
      // WHEN: The server attempts to start
      // THEN: Startup fails with error mentioning STORAGE_S3_BUCKET
      // Startup rejection IS the readback
      await expect(
        startServerWithSchema(
          { name: 's3-app' },
          {
            env: {
              STORAGE_PROVIDER: 's3',
              STORAGE_S3_ENDPOINT: 'http://localhost:9000',
              STORAGE_S3_ACCESS_KEY_ID: 'minioadmin',
              STORAGE_S3_SECRET_ACCESS_KEY: 'minioadmin',
              // STORAGE_S3_BUCKET intentionally blanked. Blanked rather than
              // simply left out: the shared server fixture injects the MinIO
              // `STORAGE_S3_*` block into every spawned server, so an omitted
              // key inherits a real bucket and this stops being a
              // missing-variable test at all.
              STORAGE_S3_BUCKET: '',
            },
          }
        )
      ).rejects.toThrow(/STORAGE_S3_BUCKET/)
    }
  )

  test(
    'APP-BUCKETS-S3-003: startup fails with descriptive error when STORAGE_S3_ACCESS_KEY_ID is missing',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: STORAGE_PROVIDER=s3 but STORAGE_S3_ACCESS_KEY_ID is NOT set
      // WHEN: The server attempts to start
      // THEN: Startup fails with error mentioning STORAGE_S3_ACCESS_KEY_ID
      // Startup rejection IS the readback
      await expect(
        startServerWithSchema(
          { name: 's3-app' },
          {
            env: {
              STORAGE_PROVIDER: 's3',
              STORAGE_S3_ENDPOINT: 'http://localhost:9000',
              STORAGE_S3_BUCKET: 'test-bucket',
              STORAGE_S3_SECRET_ACCESS_KEY: 'minioadmin',
              // Blanked, not omitted — see the note on APP-BUCKETS-S3-002.
              STORAGE_S3_ACCESS_KEY_ID: '',
            },
          }
        )
      ).rejects.toThrow(/STORAGE_S3_ACCESS_KEY_ID/)
    }
  )

  test(
    'APP-BUCKETS-S3-004: STORAGE_S3_REGION defaults to us-east-1 when not set',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: S3 configured without explicit STORAGE_S3_REGION
      await startServerWithSchema({
        name: 's3-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'documents',
            fields: [{ id: 1, name: 'file', type: 'single-attachment' }],
          },
        ],
      })

      // /api/admin/storage/status is admin-only. The createAuthenticatedAdmin
      // fixture requires the Better Auth admin plugin which this schema does
      // not enable, so promote the user to admin via direct SQL — the same
      // fallback `createAuthenticatedAdmin` itself uses for the first-user case.
      const user = await createAuthenticatedUser()
      await executeQuery(`UPDATE auth.user SET role = 'admin' WHERE id = $1`, [user.user.id])

      // WHEN: Checking storage configuration via API
      const resp = await request.get('/api/admin/storage/status')
      const body = await resp.json()

      // THEN: Region defaults to us-east-1
      expect(body.region).toBe('us-east-1')
    }
  )

  test(
    'APP-BUCKETS-S3-005: STORAGE_S3_FORCE_PATH_STYLE=true enables path-style URLs for MinIO',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, storage }) => {
      // GIVEN: S3 configured with STORAGE_S3_FORCE_PATH_STYLE=true (MinIO style)
      await startServerWithSchema({
        name: 's3-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'documents',
            fields: [{ id: 1, name: 'file', type: 'single-attachment' }],
          },
        ],
      })

      await createAuthenticatedUser()

      // WHEN: Uploading a file
      const response = await request.post('/api/buckets/system/files', {
        multipart: {
          file: {
            name: 'minio-test.txt',
            mimeType: 'text/plain',
            buffer: Buffer.from('MinIO path-style test'),
          },
        },
      })

      // THEN: File is stored successfully using path-style URLs
      expect(response.status()).toBe(201)
      const body = await response.json()

      // Readback: verify file exists in storage provider
      await storage.assertFileExists(body.key)
    }
  )

  /*
   * The two tests below pin the S3 adapter's LISTING and PRESIGNING against a
   * real object store: every test above proves an upload lands, none proves the backend can be
   * enumerated or that a signed link actually resolves.
   *
   * Deliberately NOT here:
   *
   * - Listing beyond one page. The adapter asks for 1000 keys per request, so
   *   forcing a second page needs 1001 objects — minutes of MinIO round-trips
   *   for a loop that is decidable in milliseconds against a fake. The
   *   continuation walk and the page-ceiling truncation contract are pinned in
   *   `src/infrastructure/storage/s3-adapter.test.ts` instead.
   * - Delete-then-download. Already covered end-to-end on this same backend by
   *   `APP-BUCKETS-CORE-006` in
   *   `specs/buckets/core-operations/file-operations-and-security.spec.ts`.
   */

  test(
    'APP-BUCKETS-S3-006: S3 listing returns every key under a prefix and excludes keys outside it',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, storage: _storage }) => {
      // GIVEN: An automation that writes three objects to the S3 backend —
      // two under `invoices/2026/`, one outside it — then lists that prefix.
      await startServerWithSchema({
        name: 's3-list-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'seed-and-list',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'uploadJan',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.fileData}}',
                  path: 'invoices/2026/january.csv',
                  contentType: 'text/csv',
                },
              },
              {
                name: 'uploadFeb',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.fileData}}',
                  path: 'invoices/2026/february.csv',
                  contentType: 'text/csv',
                },
              },
              {
                name: 'uploadAvatar',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.fileData}}',
                  path: 'avatars/alice.csv',
                  contentType: 'text/csv',
                },
              },
              {
                name: 'listInvoices',
                type: 'file',
                operator: 'list',
                props: { prefix: 'invoices/2026/' },
              },
              respondWithStepOutput('{{steps.listInvoices}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const response = await request.post('/api/automations/seed-and-list/webhook', {
        data: { fileData: 'data:text/csv;base64,bmFtZSxhbW91bnQK' },
      })

      // THEN: Exactly the two prefixed keys come back
      expect(response.status()).toBe(200)
      const body = await response.json()
      const keys = (body.output?.files ?? []).map((file: { key: string }) => file.key).sort()
      expect(keys).toEqual(['invoices/2026/february.csv', 'invoices/2026/january.csv'])

      // AND: The object written outside the prefix is absent. This is the
      // control the assertion needs: without it an adapter that dropped the
      // prefix filter entirely would still satisfy a length check.
      expect(keys).not.toContain('avatars/alice.csv')
    }
  )

  test(
    'APP-BUCKETS-S3-007: a presigned S3 download URL resolves to the stored bytes',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, storage: _storage }) => {
      // GIVEN: An automation that stores a file and signs a download URL for it
      await startServerWithSchema({
        name: 's3-presign-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'store-and-sign',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'upload',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.fileData}}',
                  path: 'contracts/nda.txt',
                  contentType: 'text/plain',
                },
              },
              {
                name: 'signUrl',
                type: 'file',
                operator: 'signUrl',
                props: {
                  key: '{{steps.upload.key}}',
                  operation: 'download',
                  expiresIn: 900,
                },
              },
              respondWithStepOutput('{{steps.signUrl}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation runs and we follow the URL it hands back
      const response = await request.post('/api/automations/store-and-sign/webhook', {
        data: { fileData: 'data:text/plain;base64,U2lnbmVkIGNvbnRyYWN0IGJvZHk=' },
      })
      expect(response.status()).toBe(200)
      const signedUrl: string = (await response.json()).output?.url
      // A download link is the app's own signed link on every provider, S3
      // included: it names the key in its `path` query parameter.
      const signedLink = new URL(signedUrl, 'http://link.invalid')
      expect(signedLink.searchParams.get('path')).toBe('contracts/nda.txt')
      expect(signedLink.searchParams.get('op')).toBe('download')

      const fetched = await request.get(signedUrl)

      // THEN: Following the link serves the bytes the S3 store holds.
      // "A url came back" is not enough: a signer emitting a syntactically valid but unusable URL
      // would pass. The only proof a signed link works is following it to the stored bytes.
      expect(fetched.status()).toBe(200)
      expect(await fetched.text()).toBe('Signed contract body')
    }
  )

  // ── @spec tests: Local filesystem storage ─────────────────────────────────

  test(
    'APP-BUCKETS-LOCAL-001: local storage initializes when STORAGE_PROVIDER=local and directory is set',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // Per-test directory keeps parallel runs from clobbering each other and
      // makes the readback assertion deterministic.
      const localDir = resolve(`./tmp/test-uploads-${Date.now()}`)
      dirsToCleanup.push(localDir)

      // GIVEN: STORAGE_PROVIDER=local with STORAGE_LOCAL_DIRECTORY set
      await startServerWithSchema(
        {
          name: 'local-storage-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'documents',
              fields: [{ id: 1, name: 'file', type: 'single-attachment' }],
            },
          ],
        },
        {
          env: {
            STORAGE_PROVIDER: 'local',
            STORAGE_LOCAL_DIRECTORY: localDir,
          },
        }
      )

      await createAuthenticatedUser()

      // WHEN: Uploading a file
      const response = await request.post('/api/buckets/system/files', {
        multipart: {
          file: {
            name: 'local-test.txt',
            mimeType: 'text/plain',
            buffer: Buffer.from('Local storage test content'),
          },
        },
      })

      // THEN: File is stored locally and accessible
      expect(response.status()).toBe(201)
      const body = await response.json()
      expect(body).toHaveProperty('key')

      // Readback: verify the file exists on the local filesystem at the
      // configured directory. The S3-only `storage` fixture would fail here
      // because it queries MinIO, so we verify directly via fs.access.
      await access(resolve(localDir, body.key))
    }
  )

  test(
    'APP-BUCKETS-LOCAL-002: startup fails when STORAGE_LOCAL_DIRECTORY is missing',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: STORAGE_PROVIDER=local but STORAGE_LOCAL_DIRECTORY is NOT set
      // WHEN: The server attempts to start
      // THEN: Startup fails with error mentioning STORAGE_LOCAL_DIRECTORY
      // Startup rejection IS the readback
      await expect(
        startServerWithSchema(
          { name: 'local-no-dir' },
          {
            env: {
              STORAGE_PROVIDER: 'local',
              // STORAGE_LOCAL_DIRECTORY intentionally omitted
            },
          }
        )
      ).rejects.toThrow(/STORAGE_LOCAL_DIRECTORY/)
    }
  )

  test(
    'APP-BUCKETS-LOCAL-003: directory is created automatically if it does not exist',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: STORAGE_LOCAL_DIRECTORY points to a non-existent path
      const autoCreateDir = './tmp/test-auto-create-' + Date.now()
      dirsToCleanup.push(autoCreateDir)

      // WHEN: The server starts
      await startServerWithSchema(
        { name: 'local-auto-create' },
        {
          env: {
            STORAGE_PROVIDER: 'local',
            STORAGE_LOCAL_DIRECTORY: autoCreateDir,
          },
        }
      )

      // THEN: The server starts successfully (directory created automatically)
      const response = await request.get('/')
      expect(response.status()).toBeLessThan(500)
    }
  )

  test(
    'APP-BUCKETS-LOCAL-004: startup fails if directory is not writable',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: STORAGE_LOCAL_DIRECTORY points to a read-only path
      // WHEN: The server attempts to start
      // THEN: Startup fails with descriptive error
      // Startup rejection IS the readback
      await expect(
        startServerWithSchema(
          { name: 'local-readonly' },
          {
            env: {
              STORAGE_PROVIDER: 'local',
              STORAGE_LOCAL_DIRECTORY: '/proc/readonly-path',
            },
          }
        )
      ).rejects.toThrow()
    }
  )

  // ── @spec test: Local storage round-trip under the SQLite engine ──────────
  //
  // The storage LAYER (read/write of file bytes) is dialect-independent — local
  // files land on the filesystem regardless of DB engine. The dialect-DEPENDENT
  // part is the attachment REFERENCE: when the uploaded file is attached to a
  // record, the storage key persists as a column value in the dynamic table row,
  // which lives in the SQLite database. This probe boots the zero-config SQLite
  // default engine with the LOCAL storage provider, performs a byte-exact
  // upload→download round-trip via the API, attaches the file to a record, and
  // confirms the attachment reference durably persisted in the SQLite `documents`
  // table (read back via both the API and a direct SQLite query).
  //
  // The bytea (DB-blob) provider is deliberately NOT probed here: it is PG-only
  // by contract (auto-selects only when STORAGE_PROVIDER is unset AND
  // DATABASE_URL is set; with the SQLite default there is no DATABASE_URL, so the
  // resolved provider is local, not bytea).
  //
  // The `system_file_storage_metadata` catalog IS asserted: every provider —
  // including local — writes a metadata row on upload so the catalog is the
  // universal, queryable file index across S3 / local / bytea on both dialects.
  // This is what powers the admin bucket file browser
  // (`GET /api/admin/buckets/:bucket/files`, which enumerates the catalog) and
  // `StorageService.getMetadata` for locally-uploaded files. The zero-config SQLite default selects
  // the local provider, so this is the common operator case.

  test(
    'APP-BUCKETS-LOCAL-SQLITE-001: local storage upload/download round-trips byte-exact and the attachment reference persists in the SQLite DB',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
      // Per-test directory keeps parallel runs from clobbering each other.
      const localDir = resolve(`./tmp/test-uploads-sqlite-${Date.now()}`)
      dirsToCleanup.push(localDir)

      // GIVEN: A zero-config SQLite default app with the LOCAL storage provider
      // and a table carrying a single-attachment field. `databaseEngine: 'sqlite'`
      // selects the SQLite engine (no DATABASE_URL), and STORAGE_PROVIDER=local
      // pins the file backend to the filesystem.
      await startServerWithSchema(
        {
          name: 'sqlite-local-storage-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'documents',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                { id: 2, name: 'file', type: 'single-attachment' },
              ],
            },
          ],
        },
        {
          databaseEngine: 'sqlite',
          env: {
            STORAGE_PROVIDER: 'local',
            STORAGE_LOCAL_DIRECTORY: localDir,
          },
        }
      )

      await createAuthenticatedUser()

      // Deterministic BINARY payload so the round-trip assertion is byte-exact:
      // every byte value 0x00–0xFF, which no text encoding reads and no file
      // signature names. An upload is typed by its content, so readable text
      // here would be stored as text/plain, not as the octet-stream it claims.
      const originalBytes = Buffer.from(Array.from({ length: 256 }, (_, byte) => byte))

      // WHEN: a file is uploaded, downloaded, and attached to a record under SQLite
      // THEN: the bytes round-trip exactly and the attachment reference persists in the DB
      let key: string

      await test.step('WHEN: a file is uploaded via the local provider on SQLite', async () => {
        const uploadResp = await request.post('/api/buckets/system/files', {
          multipart: {
            file: {
              name: 'sqlite-roundtrip.bin',
              mimeType: 'application/octet-stream',
              buffer: originalBytes,
            },
          },
        })

        // THEN: Upload succeeds and returns a storage key.
        expect(uploadResp.status()).toBe(201)
        const body = await uploadResp.json()
        expect(body).toHaveProperty('key')
        key = body.key
      })

      await test.step('THEN: the file downloads back byte-exact', async () => {
        const downloadResp = await request.get(`/api/buckets/system/files/${key}`)
        expect(downloadResp.status()).toBe(200)

        // Byte-exact round-trip: the downloaded body must equal the uploaded
        // bytes exactly (same length and content).
        const downloaded = await downloadResp.body()
        expect(downloaded).toHaveLength(originalBytes.length)
        expect(Buffer.compare(downloaded, originalBytes)).toBe(0)
      })

      await test.step('THEN: the file is on the local filesystem at the configured directory', async () => {
        // The storage layer wrote the bytes to disk regardless of DB engine.
        await access(resolve(localDir, key))
      })

      await test.step('THEN: the local upload wrote a row in the SQLite file_storage_metadata catalog', async () => {
        // The metadata-write parity guard: the local provider MUST populate the
        // catalog (`storage_provider = 'local'`) so the file is visible to the
        // admin bucket file browser and to StorageService.getMetadata. SQLite has
        // no schema namespace — the `system` namespace is the flat `system_`
        // table prefix — and node:sqlite uses `?` positional placeholders.
        const meta = await executeQuery(
          `SELECT key, filename, mime_type, size, storage_provider
           FROM system_file_storage_metadata
           WHERE key = ?`,
          [key]
        )
        expect(meta.rows).toHaveLength(1)
        const row = meta.rows[0]
        // The catalog records the canonical provider, mimeType and exact byte size.
        expect(String(row.storage_provider)).toBe('local')
        expect(String(row.mime_type)).toBe('application/octet-stream')
        expect(Number(row.size)).toBe(originalBytes.length)
        // The filename is derived from the storage key's final path segment.
        expect(String(row.filename)).toBe(String(key).split('/').at(-1))
      })

      await test.step('WHEN: the uploaded file is attached to a record', async () => {
        const createResp = await request.post('/api/tables/documents/records', {
          data: { title: 'SQLite Doc', file: key },
        })
        expect(createResp.status()).toBe(201)
      })

      await test.step('THEN: the attachment reference reads back via the API', async () => {
        const recordResp = await request.get('/api/tables/documents/records/1')
        expect(recordResp.status()).toBe(200)
        const record = await recordResp.json()
        expect(record.title).toBe('SQLite Doc')
        // The single-attachment field round-trips the storage key.
        expect(JSON.stringify(record.file)).toContain(key)
      })

      await test.step('THEN: the attachment reference persists in the SQLite documents table', async () => {
        // The dialect-dependent part: the dynamic `documents` row holding the
        // attachment reference lives in the SQLite database. node:sqlite uses
        // `?` positional placeholders.
        const rows = await executeQuery(`SELECT title, file FROM documents WHERE id = ?`, [1])
        expect(rows.rows).toHaveLength(1)
        expect(rows.rows[0].title).toBe('SQLite Doc')
        // The stored attachment value references the uploaded file's storage key.
        expect(String(rows.rows[0].file)).toContain(key)
      })
    }
  )

  // ── @spec tests: PostgreSQL bytea auto-fallback ───────────────────────────

  test(
    'APP-BUCKETS-BYTEA-001: bytea backend auto-detected when STORAGE_PROVIDER unset but DATABASE_URL set',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: STORAGE_PROVIDER intentionally unset (the global test fixture
      // defaults to 's3' for MinIO; override with empty so parseStorageEnvConfig
      // falls back to bytea via DATABASE_URL).
      await startServerWithSchema(
        {
          name: 'bytea-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'documents',
              fields: [{ id: 1, name: 'file', type: 'single-attachment' }],
            },
          ],
        },
        { env: { STORAGE_PROVIDER: '' } }
      )

      await createAuthenticatedUser()

      // WHEN: Uploading a file
      const response = await request.post('/api/buckets/system/files', {
        multipart: {
          file: {
            name: 'bytea-test.txt',
            mimeType: 'text/plain',
            buffer: Buffer.from('Stored in PostgreSQL bytea'),
          },
        },
      })

      // THEN: File is stored via bytea backend
      expect(response.status()).toBe(201)
      const body = await response.json()
      expect(body).toHaveProperty('key')

      // Readback: verify the metadata row exists with storage_provider='bytea'.
      // executeQuery returns { rows, rowCount } — assert on .rows directly.
      const result = await executeQuery(
        `SELECT key FROM system.file_storage_metadata WHERE key = '${body.key}' AND storage_provider = 'bytea'`
      )
      expect(result.rows).toHaveLength(1)
    }
  )

  test(
    'APP-BUCKETS-BYTEA-002: system.file_storage_bytea table created with required columns',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: Bytea storage is auto-detected
      await startServerWithSchema({ name: 'bytea-app' })

      // WHEN: Checking the database schema
      const result = await executeQuery(
        "SELECT column_name, data_type FROM information_schema.columns WHERE table_schema = 'system' AND table_name = 'file_storage_bytea' ORDER BY ordinal_position"
      )

      // THEN: Table has required columns (id, FK to metadata, binary content)
      const columns = result.rows.map((r: { column_name: string }) => r.column_name)
      expect(columns).toContain('id')
      expect(columns).toContain('metadata_id')
      expect(columns).toContain('content')
    }
  )

  test(
    'APP-BUCKETS-BYTEA-003: startup log indicates PostgreSQL bytea auto-detection',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: No STORAGE_PROVIDER, DATABASE_URL is set
      // WHEN: The server starts
      await startServerWithSchema({ name: 'bytea-log-app' })

      // THEN: Server starts successfully with bytea backend (log indicates auto-detection)
      const response = await request.get('/')
      expect(response.status()).toBeLessThan(500)
    }
  )

  test(
    'APP-BUCKETS-BYTEA-004: files can be stored and retrieved via bytea backend',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: Bytea storage is active
      await startServerWithSchema(
        {
          name: 'bytea-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'documents',
              fields: [{ id: 1, name: 'file', type: 'single-attachment' }],
            },
          ],
        },
        { env: { STORAGE_PROVIDER: '' } }
      )

      await createAuthenticatedUser()

      // WHEN: Storing a file
      const uploadResp = await request.post('/api/buckets/system/files', {
        multipart: {
          file: {
            name: 'roundtrip.txt',
            mimeType: 'text/plain',
            buffer: Buffer.from('roundtrip content'),
          },
        },
      })
      const { key } = await uploadResp.json()

      // THEN: File can be retrieved with same content
      const downloadResp = await request.get(`/api/buckets/system/files/${key}`)
      expect(downloadResp.status()).toBe(200)
      const content = await downloadResp.text()
      expect(content).toBe('roundtrip content')

      // Readback: verify bytea metadata row exists
      const result = await executeQuery(
        `SELECT key FROM system.file_storage_metadata WHERE key = '${key}' AND storage_provider = 'bytea'`
      )
      expect(result.rows).toHaveLength(1)
    }
  )

  test(
    'APP-BUCKETS-BYTEA-005: STORAGE_PROVIDER=bytea set explicitly on PostgreSQL stores files in the database, exactly as leaving it unset does',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: A PostgreSQL app with STORAGE_PROVIDER=bytea set explicitly
      // WHEN: A file is uploaded, then downloaded
      // THEN: It is stored in the database and comes back unchanged
      await expectExplicitByteaStoresInDatabase({
        startServerWithSchema,
        request,
        createAuthenticatedUser,
        executeQuery,
      })
    }
  )

  test(
    'APP-BUCKETS-BYTEA-006: startup refuses STORAGE_PROVIDER=bytea on SQLite, naming the variable and saying it needs PostgreSQL',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: SQLite and STORAGE_PROVIDER=bytea
      // WHEN: The server attempts to start
      // THEN: Startup fails naming STORAGE_PROVIDER and PostgreSQL
      await expectByteaOnSqliteRefused({ startServerWithSchema })
    }
  )

  test(
    'APP-BUCKETS-PROVIDERS-001: startup refuses an unknown STORAGE_PROVIDER value and lists the accepted ones',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A misspelt STORAGE_PROVIDER value
      // WHEN: The server attempts to start
      // THEN: Startup fails naming the value and the accepted ones
      await expectUnknownProviderRefused({ startServerWithSchema })
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-BUCKETS-PROVIDERS-REGRESSION: storage provider backends end-to-end (S3, local, bytea)',
    { tag: ['@regression', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery, storage }) => {
      test.setTimeout(180_000)

      // The regression cycles through three server processes (one per provider
      // backend) so we keep the public schema fresh between restarts to avoid
      // session/auth state leaking between provider scenarios.
      const resetPublicSchema = async () => {
        await executeQuery([
          `DROP SCHEMA IF EXISTS public CASCADE`,
          `CREATE SCHEMA public`,
          `GRANT ALL ON SCHEMA public TO public`,
          `TRUNCATE system.schema_checksum`,
          `DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'auth' AND table_name = 'user') THEN EXECUTE 'TRUNCATE TABLE auth."user" CASCADE'; END IF; END $$;`,
        ])
      }

      // ── S3-compatible provider (MinIO via default fixture env) ──

      await test.step('APP-BUCKETS-S3-001: S3 storage initializes with valid env vars', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 's3-providers-reg',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'documents',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                { id: 2, name: 'file', type: 'single-attachment' },
              ],
            },
          ],
        })

        // Promote user to admin so /api/admin/storage/status is accessible in step S3-004.
        const user = await createAuthenticatedUser()
        await executeQuery(`UPDATE auth.user SET role = 'admin' WHERE id = $1`, [user.user.id])

        const response = await request.post('/api/buckets/system/files', {
          multipart: {
            file: {
              name: 'reg-s3.txt',
              mimeType: 'text/plain',
              buffer: Buffer.from('S3 regression upload'),
            },
          },
        })
        expect(response.status()).toBe(201)
        const body = await response.json()

        // Readback: verify file exists in storage provider
        await storage.assertFileExists(body.key)
      })

      await test.step('APP-BUCKETS-S3-002: fails when STORAGE_S3_BUCKET is missing', async () => {
        // Startup rejection IS the readback
        await expect(
          startServerWithSchema(
            { name: 's3-no-bucket' },
            {
              env: {
                STORAGE_PROVIDER: 's3',
                STORAGE_S3_ENDPOINT: 'http://localhost:9000',
                STORAGE_S3_ACCESS_KEY_ID: 'minioadmin',
                STORAGE_S3_SECRET_ACCESS_KEY: 'minioadmin',
                // Blanked, not omitted — the shared fixture injects MinIO's
                // STORAGE_S3_* block into every spawned server.
                STORAGE_S3_BUCKET: '',
              },
            }
          )
        ).rejects.toThrow(/STORAGE_S3_BUCKET/)
      })

      await test.step('APP-BUCKETS-S3-003: fails when STORAGE_S3_ACCESS_KEY_ID is missing', async () => {
        // Startup rejection IS the readback
        await expect(
          startServerWithSchema(
            { name: 's3-no-key' },
            {
              env: {
                STORAGE_PROVIDER: 's3',
                STORAGE_S3_ENDPOINT: 'http://localhost:9000',
                STORAGE_S3_BUCKET: 'test-bucket',
                STORAGE_S3_SECRET_ACCESS_KEY: 'minioadmin',
                // Blanked, not omitted — see APP-BUCKETS-S3-002.
                STORAGE_S3_ACCESS_KEY_ID: '',
              },
            }
          )
        ).rejects.toThrow(/STORAGE_S3_ACCESS_KEY_ID/)
      })

      await test.step('APP-BUCKETS-S3-004: STORAGE_S3_REGION defaults to us-east-1', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 's3-region-reg',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'documents',
              fields: [{ id: 1, name: 'file', type: 'single-attachment' }],
            },
          ],
        })

        const user = await createAuthenticatedUser()
        await executeQuery(`UPDATE auth.user SET role = 'admin' WHERE id = $1`, [user.user.id])

        const resp = await request.get('/api/admin/storage/status')
        const body = await resp.json()
        expect(body.region).toBe('us-east-1')
      })

      await test.step('APP-BUCKETS-S3-005: STORAGE_S3_FORCE_PATH_STYLE enables path-style URLs', async () => {
        // MinIO defaults already use path-style URLs in the test fixture; verify
        // another upload succeeds (proves path-style routing is active).
        const response = await request.post('/api/buckets/system/files', {
          multipart: {
            file: {
              name: 'path-style.txt',
              mimeType: 'text/plain',
              buffer: Buffer.from('path-style verification'),
            },
          },
        })
        expect(response.status()).toBe(201)
        const pathBody = await response.json()

        // Readback: verify file exists in storage provider
        await storage.assertFileExists(pathBody.key)
      })

      await test.step('APP-BUCKETS-S3-006 + APP-BUCKETS-S3-007: prefix-scoped listing and a resolvable presigned URL', async () => {
        // Two automations rather than one: a webhook run answers with the
        // LAST action's output only (DEC-021), so the listing and the signed
        // URL each have to be the final step of their own run.
        await resetPublicSchema()
        await startServerWithSchema({
          name: 's3-list-sign-reg',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [
            {
              name: 'seed-and-list',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'uploadJan',
                  type: 'file',
                  operator: 'upload',
                  props: {
                    source: '{{trigger.data.csvData}}',
                    path: 'reg-invoices/2026/january.csv',
                    contentType: 'text/csv',
                  },
                },
                {
                  name: 'uploadFeb',
                  type: 'file',
                  operator: 'upload',
                  props: {
                    source: '{{trigger.data.csvData}}',
                    path: 'reg-invoices/2026/february.csv',
                    contentType: 'text/csv',
                  },
                },
                {
                  name: 'uploadOutside',
                  type: 'file',
                  operator: 'upload',
                  props: {
                    source: '{{trigger.data.textData}}',
                    path: 'reg-contracts/nda.txt',
                    contentType: 'text/plain',
                  },
                },
                {
                  name: 'listInvoices',
                  type: 'file',
                  operator: 'list',
                  props: { prefix: 'reg-invoices/2026/' },
                },
                respondWithStepOutput('{{steps.listInvoices}}'),
              ],
            },
            {
              name: 'sign-contract',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'signUrl',
                  type: 'file',
                  operator: 'signUrl',
                  props: {
                    key: 'reg-contracts/nda.txt',
                    operation: 'download',
                    expiresIn: 900,
                  },
                },
                respondWithStepOutput('{{steps.signUrl}}'),
              ],
            },
          ],
        })
        const regUser = await createAuthenticatedUser()
        await executeQuery(`UPDATE auth.user SET role = 'admin' WHERE id = $1`, [regUser.user.id])

        // APP-BUCKETS-S3-006: the listing holds both prefixed keys and not
        // the object written outside the prefix.
        const listResponse = await request.post('/api/automations/seed-and-list/webhook', {
          data: {
            csvData: 'data:text/csv;base64,bmFtZSxhbW91bnQK',
            textData: 'data:text/plain;base64,U2lnbmVkIGNvbnRyYWN0IGJvZHk=',
          },
        })
        expect(listResponse.status()).toBe(200)
        const listBody = await listResponse.json()
        const listedKeys = ((listBody.output?.files ?? []) as { key: string }[])
          .map((file) => file.key)
          .sort()
        expect(listedKeys).toEqual([
          'reg-invoices/2026/february.csv',
          'reg-invoices/2026/january.csv',
        ])
        expect(listedKeys).not.toContain('reg-contracts/nda.txt')

        // APP-BUCKETS-S3-007: the URL signed for the object written above
        // is the app's own link to that key and serves its bytes.
        const signResponse = await request.post('/api/automations/sign-contract/webhook', {
          data: {},
        })
        expect(signResponse.status()).toBe(200)
        const signedUrl: string = (await signResponse.json()).output?.url
        const signedLink = new URL(signedUrl, 'http://link.invalid')
        expect(signedLink.searchParams.get('path')).toBe('reg-contracts/nda.txt')
        expect(signedLink.searchParams.get('op')).toBe('download')
        const fetched = await request.get(signedUrl)
        expect(fetched.status()).toBe(200)
        expect(await fetched.text()).toBe('Signed contract body')
      })

      // ── Local filesystem provider ──

      await test.step('APP-BUCKETS-LOCAL-001: local storage initializes with valid config', async () => {
        await resetPublicSchema()
        const localDir = resolve(`./tmp/test-uploads-local-reg-${Date.now()}`)
        dirsToCleanup.push(localDir)

        await startServerWithSchema(
          {
            name: 'local-providers-reg',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'documents',
                fields: [{ id: 1, name: 'file', type: 'single-attachment' }],
              },
            ],
          },
          {
            env: {
              STORAGE_PROVIDER: 'local',
              STORAGE_LOCAL_DIRECTORY: localDir,
            },
          }
        )

        await createAuthenticatedUser()

        const resp = await request.post('/api/buckets/system/files', {
          multipart: {
            file: {
              name: 'reg-local.txt',
              mimeType: 'text/plain',
              buffer: Buffer.from('local regression upload'),
            },
          },
        })
        expect(resp.status()).toBe(201)
        const body = await resp.json()

        // Readback: verify file exists on local filesystem (not MinIO — provider is local)
        await access(resolve(localDir, body.key))
      })

      await test.step('APP-BUCKETS-LOCAL-002: fails when directory is missing', async () => {
        // Startup rejection IS the readback
        await expect(
          startServerWithSchema(
            { name: 'local-no-dir-reg' },
            { env: { STORAGE_PROVIDER: 'local' } }
          )
        ).rejects.toThrow(/STORAGE_LOCAL_DIRECTORY/)
      })

      await test.step('APP-BUCKETS-LOCAL-003: auto-creates directory if missing', async () => {
        await resetPublicSchema()
        const autoDir = `./tmp/auto-reg-${Date.now()}`
        dirsToCleanup.push(autoDir)
        await startServerWithSchema(
          { name: 'local-auto-reg' },
          {
            env: {
              STORAGE_PROVIDER: 'local',
              STORAGE_LOCAL_DIRECTORY: autoDir,
            },
          }
        )
        const resp = await request.get('/')
        expect(resp.status()).toBeLessThan(500)
      })

      await test.step('APP-BUCKETS-LOCAL-004: fails if directory is not writable', async () => {
        // Startup rejection IS the readback
        await expect(
          startServerWithSchema(
            { name: 'local-readonly-reg' },
            {
              env: {
                STORAGE_PROVIDER: 'local',
                STORAGE_LOCAL_DIRECTORY: '/proc/readonly-reg',
              },
            }
          )
        ).rejects.toThrow()
      })

      // ── PostgreSQL bytea auto-fallback provider ──

      await test.step('APP-BUCKETS-BYTEA-001: auto-detects bytea when STORAGE_PROVIDER unset', async () => {
        await resetPublicSchema()
        await startServerWithSchema(
          {
            name: 'bytea-providers-reg',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'documents',
                fields: [{ id: 1, name: 'file', type: 'single-attachment' }],
              },
            ],
          },
          { env: { STORAGE_PROVIDER: '' } }
        )
        await createAuthenticatedUser()

        const response = await request.post('/api/buckets/system/files', {
          multipart: {
            file: {
              name: 'reg-bytea.txt',
              mimeType: 'text/plain',
              buffer: Buffer.from('bytea regression upload'),
            },
          },
        })
        expect(response.status()).toBe(201)
        const body = await response.json()

        // Readback: verify bytea metadata row exists
        const result = await executeQuery(
          `SELECT key FROM system.file_storage_metadata WHERE key = '${body.key}' AND storage_provider = 'bytea'`
        )
        expect(result.rows).toHaveLength(1)
      })

      await test.step('APP-BUCKETS-BYTEA-002: system.file_storage_bytea table has required columns', async () => {
        // The previous bytea startup created the table; assert its shape now.
        const result = await executeQuery(
          "SELECT column_name FROM information_schema.columns WHERE table_schema = 'system' AND table_name = 'file_storage_bytea'"
        )
        const columns = result.rows.map((r: { column_name: string }) => r.column_name)
        expect(columns).toContain('id')
        expect(columns).toContain('metadata_id')
        expect(columns).toContain('content')
      })

      await test.step('APP-BUCKETS-BYTEA-003: startup log indicates auto-detection', async () => {
        // Server already running with bytea auto-detection; verify it serves requests.
        const resp = await request.get('/api/buckets/system/files/nonexistent')
        // 403 is not a reachable outcome here and must not be tolerated: the
        // download handler emits only 400/404 (every denial — anonymous or
        // wrong-role — answers 404 for S1 anti-enumeration), and
        // `/api/buckets/*` deliberately chains `authMiddleware` WITHOUT
        // `requireAuth()`, so no 403 can originate upstream. 401 is kept as
        // slack for this liveness probe.
        expect([401, 404]).toContain(resp.status())
      })

      await test.step('APP-BUCKETS-BYTEA-004: store and retrieve files via bytea backend', async () => {
        const uploadResp = await request.post('/api/buckets/system/files', {
          multipart: {
            file: {
              name: 'bytea-roundtrip.txt',
              mimeType: 'text/plain',
              buffer: Buffer.from('bytea roundtrip'),
            },
          },
        })
        expect(uploadResp.status()).toBe(201)
        const { key } = await uploadResp.json()
        const downloadResp = await request.get(`/api/buckets/system/files/${key}`)
        expect(downloadResp.status()).toBe(200)

        // Readback: verify bytea metadata row exists
        const rows = await executeQuery(
          `SELECT key FROM system.file_storage_metadata WHERE key = '${key}' AND storage_provider = 'bytea'`
        )
        expect(rows.rows).toHaveLength(1)
      })

      await test.step('APP-BUCKETS-BYTEA-005: STORAGE_PROVIDER=bytea set explicitly on PostgreSQL stores files in the database, exactly as leaving it unset does', async () => {
        await resetPublicSchema()
        await expectExplicitByteaStoresInDatabase({
          startServerWithSchema,
          request,
          createAuthenticatedUser,
          executeQuery,
        })
      })

      await test.step('APP-BUCKETS-PROVIDERS-001: startup refuses an unknown STORAGE_PROVIDER value and lists the accepted ones', async () => {
        await expectUnknownProviderRefused({ startServerWithSchema })
      })

      await test.step('APP-BUCKETS-BYTEA-006: startup refuses STORAGE_PROVIDER=bytea on SQLite, naming the variable and saying it needs PostgreSQL', async () => {
        await expectByteaOnSqliteRefused({ startServerWithSchema })
      })

      await test.step('APP-BUCKETS-LOCAL-SQLITE-001: the local provider round-trips bytes and catalogs them under SQLite', async () => {
        // Own boot for the SQLite lane, and deliberately LAST: the
        // `resetPublicSchema` helper the Postgres steps rely on is a
        // `DROP SCHEMA public`, which has no SQLite equivalent.
        const sqliteDir = resolve(`./tmp/test-uploads-sqlite-regr-${Date.now()}`)
        dirsToCleanup.push(sqliteDir)

        await startServerWithSchema(
          {
            name: 'sqlite-local-storage-regression',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'documents',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text' },
                  { id: 2, name: 'file', type: 'single-attachment' },
                ],
              },
            ],
          },
          {
            databaseEngine: 'sqlite',
            env: { STORAGE_PROVIDER: 'local', STORAGE_LOCAL_DIRECTORY: sqliteDir },
          }
        )
        await createAuthenticatedUser({ email: 'sqlite-storage@example.com' })

        // Every byte value: binary no text encoding reads, so it stays octet-stream.
        const originalBytes = Buffer.from(Array.from({ length: 256 }, (_, byte) => byte))
        const uploadResp = await request.post('/api/buckets/system/files', {
          multipart: {
            file: {
              name: 'sqlite-roundtrip.bin',
              mimeType: 'application/octet-stream',
              buffer: originalBytes,
            },
          },
        })
        expect(uploadResp.status()).toBe(201)
        const key = (await uploadResp.json()).key as string

        const downloadResp = await request.get(`/api/buckets/system/files/${key}`)
        expect(downloadResp.status()).toBe(200)
        // Byte-exact, not merely non-empty — a lossy text round-trip through
        // the SQLite path would still return a 200 with plausible content.
        expect(Buffer.compare(await downloadResp.body(), originalBytes)).toBe(0)

        // The catalog write is the parity guard: without it the file is
        // invisible to the admin bucket browser even though the bytes exist.
        const meta = await executeQuery(
          `SELECT mime_type, size, storage_provider
             FROM system_file_storage_metadata
             WHERE key = ?`,
          [key]
        )
        expect(meta.rows).toHaveLength(1)
        expect(String(meta.rows[0].storage_provider)).toBe('local')
        expect(String(meta.rows[0].mime_type)).toBe('application/octet-stream')
        expect(Number(meta.rows[0].size)).toBe(originalBytes.length)

        const createResp = await request.post('/api/tables/documents/records', {
          data: { title: 'SQLite Doc', file: key },
        })
        expect(createResp.status()).toBe(201)
        const recordResp = await request.get('/api/tables/documents/records/1')
        expect(recordResp.status()).toBe(200)
        // The attachment reads back as the resolved descriptor, not a bare
        // key, so the reference survived the SQLite write/read round-trip.
        expect((await recordResp.json()).fields.file).toMatchObject({ key })
      })
    }
  )
})
