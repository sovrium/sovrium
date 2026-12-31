/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'
import type { ExecuteQueryFn, ServerFixtures } from '@/specs/fixtures'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for `sovrium storage transfer`
 *
 * User Story: US-CLI-COMMANDS-STORAGE-TRANSFER
 * Source: docs/user-stories/as-developer/cli/commands/storage-transfer.md
 *
 * Scenario: a notary's office ran its client files on PostgreSQL with the
 * uploaded scans kept in the database. It now stores files in an S3 bucket
 * (`STORAGE_PROVIDER=s3`) and carries the scans already in the database there
 * with `sovrium storage transfer bytea`, on the machine, with the server
 * stopped.
 *
 * Every test boots the real server on PostgreSQL with its files in the
 * database (no storage variable), uploads through the bucket API, then runs the
 * CLI against the same database and the test object store (MinIO), and boots
 * the server on that store to read the files back. Every boot is spawned: a
 * storage provider is read once at boot. Each boot and each command run gets
 * its own lock directory, so a command run between two boots sees no server
 * unless the test hands it the running server's.
 */

/** The notary's app: client files with their scans in one bucket. */
const NOTARY_APP = {
  name: 'etude-roux',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  buckets: [{ name: 'dossiers' as const }],
}

const NOTARY_APP_YAML = `name: etude-roux
auth:
  strategies:
    - type: emailAndPassword
buckets:
  - name: dossiers
`

/** The three scans the office uploaded while its files were in the database. Their names are clients'. */
const SCANS = [
  { name: 'acte-vente-durand.pdf', bytes: scanOf(6400, 1) },
  { name: 'compromis-nguyen.pdf', bytes: scanOf(18_000, 2) },
  { name: 'procuration-lefebvre.pdf', bytes: scanOf(2500, 3) },
] as const

/** A PDF-looking scan of `size` bytes whose content depends on `seed`. */
function scanOf(size: number, seed: number): Buffer {
  const head = Buffer.from('%PDF-1.7\n')
  const body = Buffer.alloc(size - head.length)
  for (let index = 0; index < body.length; index += 1) body[index] = (index * seed + 13) % 256
  return Buffer.concat([head, body])
}

const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex')

interface Office {
  readonly projectDir: string
  /** An empty lock directory: no server holds it. */
  readonly idleLockDir: string
  readonly cleanup: () => Promise<void>
}

async function officeProject(): Promise<Office> {
  const scratch = await mkdtemp(join(tmpdir(), 'sovrium-storage-transfer-'))
  const projectDir = join(scratch, 'project')
  const idleLockDir = join(scratch, 'idle-lock')
  await mkdir(projectDir, { recursive: true })
  await mkdir(idleLockDir, { recursive: true })
  await writeFile(join(projectDir, 'app.yaml'), NOTARY_APP_YAML)
  return {
    projectDir,
    idleLockDir,
    cleanup: () => rm(scratch, { recursive: true, force: true }),
  }
}

interface Fixtures {
  readonly startServerWithSchema: ServerFixtures['startServerWithSchema']
  readonly createAuthenticatedUser: ServerFixtures['createAuthenticatedUser']
  readonly request: APIRequestContext
  readonly executeQuery: ExecuteQueryFn
  readonly storage: ServerFixtures['storage']
}

interface Uploaded {
  readonly key: string
  readonly bytes: Buffer
}

interface DatabaseInstall {
  readonly databaseUrl: string
  readonly dataDir: string
  readonly uploaded: readonly Uploaded[]
}

/** Each boot signs in a person of its own: the database, and its accounts, outlive a boot. */
let operatorCount = 0

/** Boot the office on PostgreSQL with its files in the database, and upload the scans. */
async function officeWithScansInTheDatabase(fixtures: Fixtures): Promise<DatabaseInstall> {
  const server = await fixtures.startServerWithSchema(NOTARY_APP, {
    useStorage: false,
    env: { STORAGE_PROVIDER: '' },
  })
  operatorCount += 1
  await fixtures.createAuthenticatedUser({
    email: `camille.roux+${String(operatorCount)}@etude-roux.example`,
  })
  const uploaded: Uploaded[] = []
  for (const scan of SCANS) {
    const response = await fixtures.request.post('/api/buckets/dossiers/files', {
      multipart: { file: { name: scan.name, mimeType: 'application/pdf', buffer: scan.bytes } },
    })
    expect(response.status(), await response.text()).toBe(201)
    const { key } = (await response.json()) as { readonly key: string }
    uploaded.push({ key, bytes: scan.bytes })
  }
  expect(await providersOf(fixtures.executeQuery, uploaded)).toEqual(['bytea', 'bytea', 'bytea'])
  expect(server.databaseUrl).toBeDefined()
  expect(server.dataDir).toBeDefined()
  return { databaseUrl: server.databaseUrl!, dataDir: server.dataDir!, uploaded }
}

/** The `storage_provider` each uploaded file's record names, in upload order. */
async function providersOf(
  executeQuery: ExecuteQueryFn,
  uploaded: readonly Uploaded[]
): Promise<readonly string[]> {
  const result = await executeQuery(
    'SELECT key, storage_provider FROM system.file_storage_metadata WHERE key = ANY($1)',
    [uploaded.map((file) => file.key)]
  )
  const byKey = new Map(
    (result.rows as readonly { key: string; storage_provider: string }[]).map((row) => [
      row.key,
      row.storage_provider,
    ])
  )
  return uploaded.map((file) => byKey.get(file.key) ?? 'missing')
}

/** How many of the uploaded files still have their bytes in the database. */
async function bytesKeptInTheDatabase(
  executeQuery: ExecuteQueryFn,
  uploaded: readonly Uploaded[]
): Promise<number> {
  const result = await executeQuery(
    `SELECT count(*)::int AS n FROM system.file_storage_bytea b
       JOIN system.file_storage_metadata m ON m.id = b.metadata_id
      WHERE m.key = ANY($1)`,
    [uploaded.map((file) => file.key)]
  )
  return Number((result.rows[0] as { readonly n: number } | undefined)?.n ?? 0)
}

/** The store identity the server gives the test bucket: `s3:<endpoint host>/<bucket>`. */
function bucketStore(storage: Fixtures['storage']): string {
  const env = storage.getEnv()
  return `s3:${new URL(env.STORAGE_S3_ENDPOINT).host}/${env.STORAGE_S3_BUCKET}`
}

/** Run `sovrium storage <args>` from the office's project, on its database, with `env` on top. */
function storageCommand(
  office: Office,
  install: DatabaseInstall,
  args: readonly string[],
  env: Record<string, string>
) {
  return captureCliCommand('storage', args, {
    cwd: office.projectDir,
    env: {
      DATABASE_URL: install.databaseUrl,
      SOVRIUM_DATA_DIR: install.dataDir,
      SOVRIUM_LOCK_DIR: office.idleLockDir,
      ...env,
    },
    timeout: 120_000,
  })
}

/** Boot the office on the test bucket, on the same database, and read every file back. */
async function expectServedFromTheBucket(
  fixtures: Fixtures,
  uploaded: readonly Uploaded[]
): Promise<void> {
  await fixtures.startServerWithSchema(NOTARY_APP)
  operatorCount += 1
  await fixtures.createAuthenticatedUser({
    email: `jules.roux+${String(operatorCount)}@etude-roux.example`,
  })
  for (const file of uploaded) {
    const download = await fixtures.request.get(`/api/buckets/dossiers/files/${file.key}`)
    expect(download.status(), file.key).toBe(200)
    expect(sha256(Buffer.from(await download.body()))).toBe(sha256(file.bytes))
    const object = await fixtures.storage.getFile(file.key)
    expect(sha256(object.content)).toBe(sha256(file.bytes))
  }
}

/** Nothing the command printed names a client's file or a credential. */
function expectNamesNoFile(printed: string, uploaded: readonly Uploaded[]): void {
  for (const file of uploaded) expect(printed).not.toContain(file.key)
  for (const client of ['durand', 'nguyen', 'lefebvre']) expect(printed).not.toContain(client)
  expect(printed).not.toContain('minioadmin')
}

/** CLI-STORAGE-TRANSFER-001, shared by the criterion and the regression. */
async function expectScansTransferredToTheBucket(
  fixtures: Fixtures,
  office: Office
): Promise<DatabaseInstall> {
  // GIVEN: the office's scans kept in the database, and its server now set to
  // store files in the bucket (the server is not running)
  const install = await officeWithScansInTheDatabase(fixtures)
  const target = bucketStore(fixtures.storage)

  // WHEN: the operator transfers the database's files to the server's store
  const transferred = await storageCommand(
    office,
    install,
    ['transfer', 'bytea', '--yes'],
    fixtures.storage.getEnv()
  )

  // THEN: it succeeds, counting the files and naming the store it took for the server's
  expect(transferred.exitCode, transferred.stderr).toBe(0)
  expect(transferred.stdout).toMatch(
    new RegExp(
      `Transferred 3 files \\([\\d.,]+ [kKMG]?B\\) from the database to ${escape(target)}\\.`
    )
  )
  expect(transferred.stdout).toContain(target)

  // AND: every record names the bucket's store, and the database holds none of their bytes
  expect(await providersOf(fixtures.executeQuery, install.uploaded)).toEqual(['s3', 's3', 's3'])
  expect(await bytesKeptInTheDatabase(fixtures.executeQuery, install.uploaded)).toBe(0)

  // AND: nothing printed names a client's file or a credential
  expectNamesNoFile(`${transferred.stdout}\n${transferred.stderr}`, install.uploaded)

  // AND: the server, started on the bucket, serves every scan with its own bytes
  await expectServedFromTheBucket(fixtures, install.uploaded)
  return install
}

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** CLI-STORAGE-TRANSFER-002, run after a transfer. */
async function expectUsageCountsTheTransferredFiles(
  fixtures: Fixtures,
  office: Office,
  install: DatabaseInstall
): Promise<void> {
  // WHEN: the operator measures the install on its new storage variables
  const usage = await captureCliCommand('usage', [join(office.projectDir, 'app.yaml'), '--json'], {
    env: {
      DATABASE_URL: install.databaseUrl,
      SOVRIUM_DATA_DIR: install.dataDir,
      ...fixtures.storage.getEnv(),
    },
    timeout: 60_000,
  })

  // THEN: the transferred scans are the files it counts
  expect(usage.exitCode, usage.stderr).toBe(0)
  const report = JSON.parse(usage.stdout) as { storage?: string; filesBytes?: number | null }
  expect(report.storage).toBe('s3')
  expect(report.filesBytes).toBe(SCANS.reduce((total, scan) => total + scan.bytes.length, 0))
}

/** CLI-STORAGE-TRANSFER-003, shared by the criterion and the regression. */
async function expectAStoppedTransferResumes(fixtures: Fixtures, office: Office): Promise<void> {
  // GIVEN: the office's scans in the database, one of which a transfer that
  // stopped part-way had already written to the bucket — its bytes are there,
  // its record still names the database — and another whose bucket copy is a
  // stale, truncated one
  const install = await officeWithScansInTheDatabase(fixtures)
  const [written, stale] = install.uploaded
  await fixtures.storage.uploadFile(written!.key, written!.bytes, 'application/pdf')
  await fixtures.storage.uploadFile(stale!.key, stale!.bytes.subarray(0, 1000), 'application/pdf')

  // WHEN: the operator runs the transfer again
  const resumed = await storageCommand(
    office,
    install,
    ['transfer', 'bytea', '--yes'],
    fixtures.storage.getEnv()
  )

  // THEN: it carries all three, the half-done one included
  expect(resumed.exitCode, resumed.stderr).toBe(0)
  expect(resumed.stdout).toMatch(/Transferred 3 files/)
  expect(await providersOf(fixtures.executeQuery, install.uploaded)).toEqual(['s3', 's3', 's3'])
  expect(await bytesKeptInTheDatabase(fixtures.executeQuery, install.uploaded)).toBe(0)

  // AND: every file in the bucket is the database's copy, the stale one replaced
  await expectServedFromTheBucket(fixtures, install.uploaded)

  // WHEN: it is run once more, with nothing left on the database
  const again = await storageCommand(
    office,
    install,
    ['transfer', 'bytea', '--yes'],
    fixtures.storage.getEnv()
  )

  // THEN: it refuses, saying nothing is recorded there, and changes nothing
  expect(again.exitCode).toBe(1)
  expect(again.stderr).toMatch(/no files? .*(recorded|kept).*database|nothing .*database/i)
  expect(await providersOf(fixtures.executeQuery, install.uploaded)).toEqual(['s3', 's3', 's3'])
}

/** CLI-STORAGE-TRANSFER-004, shared by the criterion and the regression. */
async function expectRefusalsChangeNothing(fixtures: Fixtures, office: Office): Promise<void> {
  // GIVEN: the office's scans in the database
  const install = await officeWithScansInTheDatabase(fixtures)
  const unchanged = async (): Promise<void> => {
    expect(await providersOf(fixtures.executeQuery, install.uploaded)).toEqual([
      'bytea',
      'bytea',
      'bytea',
    ])
    expect(await bytesKeptInTheDatabase(fixtures.executeQuery, install.uploaded)).toBe(3)
    const inTheBucket = new Set((await fixtures.storage.listFiles()).map((object) => object.key))
    expect(install.uploaded.filter((file) => inTheBucket.has(file.key))).toEqual([])
  }
  const run = (args: readonly string[], env: Record<string, string>) =>
    storageCommand(office, install, ['transfer', ...args], env)

  // WHEN: the server's store is the database itself (no storage variable on PostgreSQL)
  const toItself = await run(['bytea', '--yes'], { STORAGE_PROVIDER: '' })
  // THEN: refused, naming the database as the server's store
  expect(toItself.exitCode).toBe(1)
  expect(toItself.stderr).toMatch(/database/i)
  await unchanged()

  // WHEN: the storage variables cannot be read (S3 with no bucket)
  const unreadable = await run(['bytea', '--yes'], {
    ...fixtures.storage.getEnv(),
    STORAGE_S3_BUCKET: '',
  })
  // THEN: refused, naming the variable
  expect(unreadable.exitCode).toBe(1)
  expect(unreadable.stderr).toContain('STORAGE_S3_BUCKET')
  await unchanged()

  // WHEN: the source is another provider's store
  const fromABucket = await run(['s3:minio.etude-roux.example/archives', '--yes'], {
    ...fixtures.storage.getEnv(),
  })
  // THEN: refused, pointing at `storage moved` for stores of one kind
  expect(fromABucket.exitCode).toBe(1)
  expect(fromABucket.stderr).toContain('bytea')
  await unchanged()

  // WHEN: no source is named, or there is no terminal and no --yes
  const unnamed = await run([], fixtures.storage.getEnv())
  expect(unnamed.exitCode).toBe(1)
  const unconfirmed = await run(['bytea'], fixtures.storage.getEnv())
  expect(unconfirmed.exitCode).toBe(1)
  expect(unconfirmed.stderr).toContain('--yes')
  await unchanged()

  // WHEN: a server is running on the data directory (the lock `sovrium stop` reads)
  const runningLock = await mkdtemp(join(tmpdir(), 'sovrium-storage-transfer-lock-'))
  try {
    await fixtures.startServerWithSchema(NOTARY_APP, {
      useStorage: false,
      env: { STORAGE_PROVIDER: '', SOVRIUM_LOCK_DIR: runningLock },
    })
    const whileRunning = await run(['bytea', '--yes'], {
      ...fixtures.storage.getEnv(),
      SOVRIUM_LOCK_DIR: runningLock,
    })
    // THEN: refused, telling the operator to stop the server first
    expect(whileRunning.exitCode).toBe(1)
    expect(whileRunning.stderr).toMatch(/running/i)
    expect(whileRunning.stderr).toContain('sovrium stop')
    await unchanged()
  } finally {
    await rm(runningLock, { recursive: true, force: true })
  }

  // AND: nothing printed names a client's file or a credential
  for (const result of [toItself, unreadable, fromABucket, unnamed, unconfirmed]) {
    expectNamesNoFile(`${result.stdout}\n${result.stderr}`, install.uploaded)
  }
}

/** CLI-STORAGE-TRANSFER-005, run after a transfer. */
async function expectOneTransferAuditEntry(fixtures: Fixtures): Promise<void> {
  // WHEN: the audit log is read
  const entries = await fixtures.executeQuery(
    "SELECT resource_type, resource_id, transport, metadata FROM system.audit_log WHERE action = 'storage.store.transferred'"
  )

  // THEN: one entry, made from the command line, naming the target and
  // carrying the source and the counts
  const totalBytes = SCANS.reduce((total, scan) => total + scan.bytes.length, 0)
  expect(
    (
      entries.rows as readonly {
        resource_type: string
        resource_id: string
        transport: string
        metadata: unknown
      }[]
    ).map((row) => ({
      resourceType: row.resource_type,
      resourceId: row.resource_id,
      transport: row.transport,
      metadata: typeof row.metadata === 'string' ? JSON.parse(row.metadata) : row.metadata,
    }))
  ).toEqual([
    {
      resourceType: 'storage.store',
      resourceId: bucketStore(fixtures.storage),
      transport: 'cli',
      metadata: { from: 'bytea', files: 3, bytes: totalBytes },
    },
  ])
}

test.describe('US-CLI-COMMANDS-STORAGE-TRANSFER: An operator carries the files kept in the database into the bucket or folder the server now uses', () => {
  test(
    'CLI-STORAGE-TRANSFER-001: with files kept in the database and the server store now S3, storage transfer bytea --yes serves every file from the bucket with identical bytes, records it there, and empties the database of its bytes',
    { tag: ['@spec', '@domain:cli'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, executeQuery, storage }) => {
      test.setTimeout(180_000)
      const office = await officeProject()
      try {
        // GIVEN: the office's scans kept in the database, its server now set to S3
        // WHEN: the operator runs `sovrium storage transfer bytea --yes`
        // THEN: every scan is recorded on, and served from, the bucket (see the helper)
        await expectScansTransferredToTheBucket(
          { startServerWithSchema, createAuthenticatedUser, request, executeQuery, storage },
          office
        )
      } finally {
        await office.cleanup()
      }
    }
  )

  test(
    'CLI-STORAGE-TRANSFER-002: after a transfer, sovrium usage --json counts the transferred files in filesBytes',
    { tag: ['@spec', '@domain:cli'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, executeQuery, storage }) => {
      test.setTimeout(180_000)
      const office = await officeProject()
      try {
        // GIVEN: the office's scans transferred from the database to the bucket
        const fixtures = {
          startServerWithSchema,
          createAuthenticatedUser,
          request,
          executeQuery,
          storage,
        }
        const install = await expectScansTransferredToTheBucket(fixtures, office)

        // WHEN: the operator measures the install
        // THEN: usage counts them
        await expectUsageCountsTheTransferredFiles(fixtures, office, install)
      } finally {
        await office.cleanup()
      }
    }
  )

  test(
    'CLI-STORAGE-TRANSFER-003: a transfer that stopped part-way resumes when run again, and no file is recorded on a store that does not hold it',
    { tag: ['@spec', '@domain:cli'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, executeQuery, storage }) => {
      test.setTimeout(180_000)
      const office = await officeProject()
      try {
        // GIVEN: a transfer stopped part-way, one scan already in the bucket
        // WHEN: the transfer is run again
        // THEN: it carries the rest, and a run after that finds nothing left (see the helper)
        await expectAStoppedTransferResumes(
          { startServerWithSchema, createAuthenticatedUser, request, executeQuery, storage },
          office
        )
      } finally {
        await office.cleanup()
      }
    }
  )

  test(
    'CLI-STORAGE-TRANSFER-004: a running server, unreadable storage variables, a server store that is the database, a source other than bytea or no source: the command exits 1, names the reason and changes nothing',
    { tag: ['@spec', '@domain:cli'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, executeQuery, storage }) => {
      test.setTimeout(180_000)
      const office = await officeProject()
      try {
        // GIVEN: the office's scans kept in the database
        // WHEN: the transfer is run where it cannot run
        // THEN: each run exits 1, names its reason and changes nothing (see the helper)
        await expectRefusalsChangeNothing(
          { startServerWithSchema, createAuthenticatedUser, request, executeQuery, storage },
          office
        )
      } finally {
        await office.cleanup()
      }
    }
  )

  test(
    'CLI-STORAGE-TRANSFER-005: a completed transfer writes one storage.store.transferred audit entry from the command line, with the source, the target and the counts',
    { tag: ['@spec', '@domain:cli'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, executeQuery, storage }) => {
      test.setTimeout(180_000)
      const office = await officeProject()
      try {
        // GIVEN: the office's scans transferred from the database to the bucket
        const fixtures = {
          startServerWithSchema,
          createAuthenticatedUser,
          request,
          executeQuery,
          storage,
        }
        await expectScansTransferredToTheBucket(fixtures, office)

        // WHEN: the audit log is read
        // THEN: one audit entry records it
        await expectOneTransferAuditEntry(fixtures)
      } finally {
        await office.cleanup()
      }
    }
  )

  test(
    'CLI-STORAGE-TRANSFER-REGRESSION: an operator carries an app files from the database to its bucket, resumes after a stop, and is refused where a transfer cannot run',
    { tag: ['@regression', '@domain:cli'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, executeQuery, storage }) => {
      test.setTimeout(420_000)
      const fixtures = {
        startServerWithSchema,
        createAuthenticatedUser,
        request,
        executeQuery,
        storage,
      }
      const office = await officeProject()
      try {
        // One database for the whole story: each step uploads scans of its
        // own, so every assertion reads only the files that step made. The
        // refusals run last: the scans they leave in the database would be
        // counted by any transfer after them.
        const install =
          await test.step('CLI-STORAGE-TRANSFER-001: the scans move to the bucket, byte for byte', async () =>
            expectScansTransferredToTheBucket(fixtures, office))

        await test.step('CLI-STORAGE-TRANSFER-002: usage counts the transferred files', async () => {
          await expectUsageCountsTheTransferredFiles(fixtures, office, install)
        })

        await test.step('CLI-STORAGE-TRANSFER-005: one audit entry records the transfer', async () => {
          await expectOneTransferAuditEntry(fixtures)
        })

        await test.step('CLI-STORAGE-TRANSFER-003: a transfer stopped part-way resumes', async () => {
          await expectAStoppedTransferResumes(fixtures, office)
        })

        await test.step('CLI-STORAGE-TRANSFER-004: every refusal exits 1, names its reason and changes nothing', async () => {
          await expectRefusalsChangeNothing(fixtures, office)
        })
      } finally {
        await office.cleanup()
      }
    }
  )
})
