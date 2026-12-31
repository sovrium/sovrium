/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { realpathSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Database } from 'bun:sqlite'
import { test, expect } from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for `sovrium storage owed` and `sovrium storage forget-owed`
 *
 * Source: docs/user-stories/as-developer/cli/commands/storage-owed.md
 *
 * A file delete is owed on the store that held the bytes until that store
 * confirms it. A store the server will never be configured with again keeps
 * its count in the log forever; the operator lists the debts per store and,
 * once she has emptied a store herself, forgets that store's debts. The store
 * the server uses can never be forgotten.
 *
 * Every test spawns the CLI against a SQLite data directory migrated by
 * `sovrium migrate`; none boots a server. The ledger rows are written straight
 * into the database, as an install that changed stores would hold them, and
 * every assertion reads what an operator sees (exit code, printed lines) or
 * what the database keeps (the ledger, the audit log).
 */

const AUTH_SECRET = 'spec-auth-secret-spec-auth-secret-000000'

/** The photo studio's app: one bucket of client proofs. */
const STUDIO_APP = `name: studio-lumiere
buckets:
  - name: proofs
`

/** The bucket the studio retired, emptied by hand after the move to the local disk. */
const RETIRED_BUCKET = 's3:minio.studio-lumiere.example/proofs-2025'

/** A debt recorded before files remembered their store: no server can reach it. */
const UNREACHABLE = 'local:unknown-location'

/** Keys of proofs whose deletes are owed. They carry client names, so none may be printed. */
const RETIRED_KEYS = [
  '1f0c9a2e-7b3d-4e5f-8a6b-9c0d1e2f3a41-epreuves-mariage-durand.jpg',
  '2a1b0c3d-8e4f-4a5b-9c6d-0e1f2a3b4c52-portrait-famille-nguyen.jpg',
] as const
const UNREACHABLE_KEY = '3b2c1d0e-9f5a-4b6c-8d7e-1f2a3b4c5d63-book-modele-ambre-roux.jpg'
const CONFIGURED_KEY = '4c3d2e1f-0a6b-4c7d-9e8f-2a3b4c5d6e74-tirage-annule-martin.jpg'

interface Studio {
  readonly scratch: string
  readonly projectDir: string
  readonly dataDir: string
  readonly uploadsDir: string
  /** The identity the server gives its own local store. */
  readonly configuredStore: string
}

/** The studio's project, its data directory migrated, its uploads on the local disk. */
async function migratedStudio(): Promise<Studio> {
  const scratch = await mkdtemp(join(tmpdir(), 'sovrium-storage-owed-'))
  const projectDir = join(scratch, 'project')
  const dataDir = join(scratch, 'data')
  const uploadsDir = join(scratch, 'uploads')
  await mkdir(projectDir, { recursive: true })
  await mkdir(dataDir, { recursive: true })
  await mkdir(uploadsDir, { recursive: true })
  await writeFile(join(projectDir, 'app.yaml'), STUDIO_APP)
  const studio = {
    scratch,
    projectDir,
    dataDir,
    uploadsDir,
    configuredStore: `local:${realpathSync(uploadsDir)}`,
  }
  const migrated = await storageCommand(studio, 'migrate', [join(projectDir, 'app.yaml')])
  expect(migrated.exitCode, migrated.stderr).toBe(0)
  return studio
}

/** The environment the studio's server runs with: SQLite in its data directory, files on the local disk. */
const studioEnv = (studio: Studio): Record<string, string> => ({
  SOVRIUM_DATA_DIR: studio.dataDir,
  DATABASE_URL: '',
  AUTH_SECRET,
  STORAGE_PROVIDER: 'local',
  STORAGE_LOCAL_DIRECTORY: studio.uploadsDir,
})

/** Run a `sovrium` command from the studio's project directory, with its environment. */
function storageCommand(
  studio: Studio,
  subcommand: string,
  args: readonly string[],
  env: Record<string, string> = {}
) {
  return captureCliCommand(subcommand, args, {
    cwd: studio.projectDir,
    env: { ...studioEnv(studio), ...env },
    timeout: 60_000,
  })
}

/** Owe the deletes of `keys` on `store`, as the server would have recorded them. */
function oweDeletes(studio: Studio, store: string, keys: readonly string[]): void {
  const db = new Database(join(studio.dataDir, 'database.db'))
  try {
    const insert = db.prepare(
      'INSERT INTO system_owed_object_deletes (store, key, token, created_at) VALUES (?, ?, ?, ?)'
    )
    keys.forEach((key, index) =>
      insert.run(store, key, crypto.randomUUID(), Date.now() - (index + 1) * 3_600_000)
    )
  } finally {
    db.close()
  }
}

/** Every owed delete the database still holds, by store. */
function debtsByStore(studio: Studio): Readonly<Record<string, number>> {
  const db = new Database(join(studio.dataDir, 'database.db'), { readonly: true })
  try {
    const rows = db
      .query<{ store: string; owed: number }, []>(
        'SELECT store, count(*) AS owed FROM system_owed_object_deletes GROUP BY store'
      )
      .all()
    return Object.fromEntries(rows.map((row) => [row.store, row.owed]))
  } finally {
    db.close()
  }
}

/** The audit entries a forget wrote. */
function forgetAuditEntries(studio: Studio) {
  const db = new Database(join(studio.dataDir, 'database.db'), { readonly: true })
  try {
    return db
      .query<
        {
          resource_type: string
          resource_id: string
          transport: string
          metadata: string | null
        },
        []
      >(
        "SELECT resource_type, resource_id, transport, metadata FROM system_audit_log WHERE action = 'storage.owed-deletes.forgotten'"
      )
      .all()
      .map((row) => ({
        resourceType: row.resource_type,
        resourceId: row.resource_id,
        transport: row.transport,
        metadata: row.metadata === null ? null : (JSON.parse(row.metadata) as unknown),
      }))
  } finally {
    db.close()
  }
}

/** Owe deletes on the retired bucket, an unreachable store and the configured one. */
function oweTheStudioDebts(studio: Studio): void {
  oweDeletes(studio, RETIRED_BUCKET, RETIRED_KEYS)
  oweDeletes(studio, UNREACHABLE, [UNREACHABLE_KEY])
  oweDeletes(studio, studio.configuredStore, [CONFIGURED_KEY])
}

/** Nothing the command printed names a key or a client. */
function expectNamesNoFile(printed: string): void {
  for (const key of [...RETIRED_KEYS, UNREACHABLE_KEY, CONFIGURED_KEY]) {
    expect(printed).not.toContain(key)
  }
  expect(printed).not.toContain('durand')
  expect(printed).not.toContain('nguyen')
}

/** CLI-STORAGE-OWED-001, shared by the criterion and the regression. */
async function expectOwedListedPerStore(studio: Studio): Promise<void> {
  // WHEN: The operator lists the owed deletes
  const listed = await storageCommand(studio, 'storage', ['owed'])

  // THEN: Each store is listed with its count and what happens to its
  // deletes, the largest count first
  expect(listed.exitCode, listed.stderr).toBe(0)
  const lines = listed.stdout.split('\n').filter((line) => /^\s+(s3|local):/.test(line))
  expect(lines).toHaveLength(3)
  expect(lines[0]).toMatch(
    new RegExp(
      `^\\s+${escapeRegExp(RETIRED_BUCKET)}\\s+2\\s+another store: carried out once it is configured again$`
    )
  )
  expect(lines.slice(1).join('\n')).toMatch(
    new RegExp(
      `^\\s+${escapeRegExp(studio.configuredStore)}\\s+1\\s+configured: carried out by the next sweep$`,
      'm'
    )
  )
  expect(lines.slice(1).join('\n')).toMatch(
    new RegExp(
      `^\\s+${escapeRegExp(UNREACHABLE)}\\s+1\\s+unreachable: delete these files yourself`,
      'm'
    )
  )
  // AND: The JSON listing says the same, by state
  const json = await storageCommand(studio, 'storage', ['owed', '--json'])
  expect(json.exitCode, json.stderr).toBe(0)
  const parsed = JSON.parse(json.stdout) as {
    readonly stores: readonly {
      readonly store: string
      readonly owed: number
      readonly state: string
    }[]
  }
  expect(parsed.stores[0]).toEqual({ store: RETIRED_BUCKET, owed: 2, state: 'elsewhere' })
  expect([...parsed.stores].sort((a, b) => a.store.localeCompare(b.store))).toEqual(
    [
      { store: RETIRED_BUCKET, owed: 2, state: 'elsewhere' },
      { store: studio.configuredStore, owed: 1, state: 'configured' },
      { store: UNREACHABLE, owed: 1, state: 'unreachable' },
    ].sort((a, b) => a.store.localeCompare(b.store))
  )
  // AND: Neither listing names a file
  expectNamesNoFile(`${listed.stdout}\n${listed.stderr}\n${json.stdout}\n${json.stderr}`)
}

/** CLI-STORAGE-OWED-002, shared by the criterion and the regression. */
async function expectRetiredStoreForgotten(studio: Studio): Promise<void> {
  // WHEN: Having emptied the retired bucket by hand, the operator forgets its deletes
  const forgot = await storageCommand(studio, 'storage', ['forget-owed', RETIRED_BUCKET, '--yes'])

  // THEN: The command says how many it forgot, on which store, and names no file
  expect(forgot.exitCode, forgot.stderr).toBe(0)
  expect(forgot.stdout).toContain(`Forgot 2 owed file deletes on ${RETIRED_BUCKET}.`)
  expectNamesNoFile(`${forgot.stdout}\n${forgot.stderr}`)
  // AND: Exactly that store's deletes are gone; the others are still owed
  expect(debtsByStore(studio)).toEqual({ [UNREACHABLE]: 1, [studio.configuredStore]: 1 })
  // AND: The audit log records the forget with its count, made from the command line
  expect(forgetAuditEntries(studio)).toEqual([
    {
      resourceType: 'storage.store',
      resourceId: RETIRED_BUCKET,
      transport: 'cli',
      metadata: { count: 2 },
    },
  ])
  // AND: The listing no longer shows the retired bucket
  const listed = await storageCommand(studio, 'storage', ['owed'])
  expect(listed.exitCode, listed.stderr).toBe(0)
  expect(listed.stdout).not.toContain(RETIRED_BUCKET)
  expect(listed.stdout).toContain(UNREACHABLE)
}

/** CLI-STORAGE-OWED-003, shared by the criterion and the regression. */
async function expectConfiguredStoreRefused(studio: Studio): Promise<void> {
  // WHEN: The operator tries to forget the deletes of the store the server uses
  const refused = await storageCommand(studio, 'storage', [
    'forget-owed',
    studio.configuredStore,
    '--yes',
  ])

  // THEN: It is refused, naming that store as the configured one
  expect(refused.exitCode).toBe(1)
  expect(`${refused.stdout}\n${refused.stderr}`).toContain(studio.configuredStore)
  expect(`${refused.stdout}\n${refused.stderr}`).toMatch(/configured/)
  // AND: Its delete is still owed, and nothing was audited for it
  expect(debtsByStore(studio)[studio.configuredStore]).toBe(1)
  expect(
    forgetAuditEntries(studio).filter((entry) => entry.resourceId === studio.configuredStore)
  ).toEqual([])
}

/** The bucket of client proofs, as the server named it before its endpoint was renamed. */
const PROOFS_BEFORE_RENAME = 's3:minio.studio-lumiere.example:9000/proofs'

/** The same bucket under the endpoint the studio uses now. */
const PROOFS_NOW = 's3:storage.studio-lumiere.example/proofs'

/** The storage variables that reach the proofs bucket through its new endpoint. */
const RENAMED_ENDPOINT_ENV: Record<string, string> = {
  STORAGE_PROVIDER: 's3',
  STORAGE_S3_ENDPOINT: 'https://storage.studio-lumiere.example',
  STORAGE_S3_BUCKET: 'proofs',
  STORAGE_S3_ACCESS_KEY_ID: 'studio-access-key',
  STORAGE_S3_SECRET_ACCESS_KEY: 'studio-secret-key',
}

/** Proofs written before the rename, with client names in their keys. */
const PROOF_KEYS = [
  '5d4e3f2a-1b7c-4d8e-9f0a-3b4c5d6e7f85-epreuves-bapteme-lefebvre.jpg',
  '6e5f4a3b-2c8d-4e9f-8a1b-4c5d6e7f8a96-seance-studio-garnier.jpg',
  '7f6a5b4c-3d9e-4f0a-9b2c-5d6e7f8a9ba7-portrait-corporate-moreau.jpg',
] as const

/** A proof deleted after the rename, owed on the bucket's old name. */
const DELETED_PROOF_KEY = '8a7b6c5d-4e0f-4a1b-8c3d-6e7f8a9bacb8-tirage-refuse-petit.jpg'

/** Record `keys` as files written to `store`, as the server would have catalogued them. */
function recordFiles(studio: Studio, store: string, keys: readonly string[]): void {
  const db = new Database(join(studio.dataDir, 'database.db'))
  try {
    const insert = db.prepare(
      `INSERT INTO system_file_storage_metadata
         (id, key, filename, mime_type, size, storage_provider, bucket, store, created_at)
       VALUES (?, ?, ?, 'image/jpeg', 48213, ?, 'proofs', ?, ?)`
    )
    keys.forEach((key, index) =>
      insert.run(
        crypto.randomUUID(),
        key,
        key.slice(37),
        store.startsWith('s3:') ? 's3' : 'local',
        store,
        Date.now() - (index + 1) * 86_400_000
      )
    )
  } finally {
    db.close()
  }
}

/** How many file rows record each store. */
function filesByStore(studio: Studio): Readonly<Record<string, number>> {
  const db = new Database(join(studio.dataDir, 'database.db'), { readonly: true })
  try {
    const rows = db
      .query<{ store: string; files: number }, []>(
        'SELECT store, count(*) AS files FROM system_file_storage_metadata GROUP BY store'
      )
      .all()
    return Object.fromEntries(rows.map((row) => [row.store, row.files]))
  } finally {
    db.close()
  }
}

/** The audit entries a move wrote. */
function moveAuditEntries(studio: Studio) {
  const db = new Database(join(studio.dataDir, 'database.db'), { readonly: true })
  try {
    return db
      .query<
        { resource_type: string; resource_id: string; transport: string; metadata: string | null },
        []
      >(
        "SELECT resource_type, resource_id, transport, metadata FROM system_audit_log WHERE action = 'storage.store.moved'"
      )
      .all()
      .map((row) => ({
        resourceType: row.resource_type,
        resourceId: row.resource_id,
        transport: row.transport,
        metadata: row.metadata === null ? null : (JSON.parse(row.metadata) as unknown),
      }))
  } finally {
    db.close()
  }
}

/** The proofs bucket before and after its endpoint was renamed, and a retired bucket beside it. */
function recordTheRenamedBucket(studio: Studio): void {
  recordFiles(studio, PROOFS_BEFORE_RENAME, PROOF_KEYS)
  recordFiles(studio, RETIRED_BUCKET, [RETIRED_KEYS[0]])
  oweDeletes(studio, PROOFS_BEFORE_RENAME, [DELETED_PROOF_KEY])
  oweDeletes(studio, RETIRED_BUCKET, [RETIRED_KEYS[1]])
}

/** Nothing the command printed names a proof or its client. */
function expectNamesNoProof(printed: string): void {
  for (const key of [...PROOF_KEYS, DELETED_PROOF_KEY, ...RETIRED_KEYS]) {
    expect(printed).not.toContain(key)
  }
  for (const client of ['lefebvre', 'garnier', 'moreau', 'petit']) {
    expect(printed).not.toContain(client)
  }
}

/** CLI-STORAGE-OWED-006, shared by the criterion and the regression. */
async function expectRenamedBucketMoved(): Promise<void> {
  // GIVEN: The studio's proofs bucket, renamed from minio.studio-lumiere.example:9000
  // to storage.studio-lumiere.example: three proofs recorded under the old
  // name, one delete owed there, and a retired bucket that must not change
  const studio = await migratedStudio()
  try {
    recordTheRenamedBucket(studio)

    // WHEN: The operator, on the server's new storage variables, says the
    // bucket under its old name is the one it uses now
    const moved = await storageCommand(
      studio,
      'storage',
      ['moved', PROOFS_BEFORE_RENAME, '--yes'],
      RENAMED_ENDPOINT_ENV
    )

    // THEN: It succeeds, counting the files and the owed delete it moved,
    // and naming the store it took for the server's
    expect(moved.exitCode, moved.stderr).toBe(0)
    expect(moved.stdout).toContain(
      `Moved 3 files and 1 owed delete from ${PROOFS_BEFORE_RENAME} to ${PROOFS_NOW}.`
    )
    expect(moved.stdout).toContain(PROOFS_NOW)
    // AND: Every proof and the owed delete are recorded on the configured
    // store now; the retired bucket keeps its file and its debt
    expect(filesByStore(studio)).toEqual({ [PROOFS_NOW]: 3, [RETIRED_BUCKET]: 1 })
    expect(debtsByStore(studio)).toEqual({ [PROOFS_NOW]: 1, [RETIRED_BUCKET]: 1 })
    // AND: The audit log records the move from the command line, with its counts
    expect(moveAuditEntries(studio)).toEqual([
      {
        resourceType: 'storage.store',
        resourceId: PROOFS_NOW,
        transport: 'cli',
        metadata: { from: PROOFS_BEFORE_RENAME, files: 3, owed: 1 },
      },
    ])
    // AND: Nothing printed names a proof, a client or a credential
    expectNamesNoProof(`${moved.stdout}\n${moved.stderr}`)
    expect(`${moved.stdout}\n${moved.stderr}`).not.toContain('studio-secret-key')
  } finally {
    await rm(studio.scratch, { recursive: true, force: true })
  }
}

/** CLI-STORAGE-OWED-007, shared by the criterion and the regression. */
async function expectMoveRefusedChangingNothing(): Promise<void> {
  // GIVEN: The renamed proofs bucket, its old name still on its records
  const studio = await migratedStudio()
  try {
    recordTheRenamedBucket(studio)
    const run = (args: readonly string[]) =>
      storageCommand(studio, 'storage', ['moved', ...args], RENAMED_ENDPOINT_ENV)

    // WHEN: The operator names the store the server uses
    const configured = await run([PROOFS_NOW, '--yes'])
    // THEN: It is refused as the configured store
    expect(configured.exitCode).toBe(1)
    expect(`${configured.stdout}\n${configured.stderr}`).toMatch(/configured/)

    // WHEN: The operator names a folder on the local disk while the server uses a bucket
    const otherProvider = await run(['local:/srv/studio-lumiere/uploads', '--yes'])
    // THEN: It is refused: a move between providers is not a re-key
    expect(otherProvider.exitCode).toBe(1)
    expect(`${otherProvider.stdout}\n${otherProvider.stderr}`).toContain('provider')

    // WHEN: The operator mistypes the old name
    const typo = await run(['s3:minio.studio-lumiere.example:9000/proof', '--yes'])
    // THEN: It is refused, listing the stores that files or deletes are recorded on
    expect(typo.exitCode).toBe(1)
    expect(`${typo.stdout}\n${typo.stderr}`).toContain(PROOFS_BEFORE_RENAME)

    // WHEN: The operator names the right store from a script, without --yes
    const unconfirmed = await run([PROOFS_BEFORE_RENAME])
    // THEN: It is refused, since there is no terminal to confirm in
    expect(unconfirmed.exitCode).toBe(1)
    expect(`${unconfirmed.stdout}\n${unconfirmed.stderr}`).toContain('--yes')

    // AND: No file and no debt changed store, and nothing was audited
    expect(filesByStore(studio)).toEqual({ [PROOFS_BEFORE_RENAME]: 3, [RETIRED_BUCKET]: 1 })
    expect(debtsByStore(studio)).toEqual({ [PROOFS_BEFORE_RENAME]: 1, [RETIRED_BUCKET]: 1 })
    expect(moveAuditEntries(studio)).toEqual([])
    expectNamesNoProof(
      [configured, otherProvider, typo, unconfirmed]
        .map((result) => `${result.stdout}\n${result.stderr}`)
        .join('\n')
    )
  } finally {
    await rm(studio.scratch, { recursive: true, force: true })
  }
}

/** CLI-STORAGE-OWED-008, shared by the criterion and the regression. */
async function expectMarklessFolderTakesTheMark(): Promise<void> {
  // GIVEN: The studio's proofs written to a local store whose folder was
  // copied to the configured upload folder without its hidden mark file,
  // before any server started on the copy
  const studio = await migratedStudio()
  const lostMark = 'local:9b8c7d6e-5f4a-4b3c-8d2e-1f0a9b8c7d6e'
  try {
    recordFiles(studio, lostMark, PROOF_KEYS)
    oweDeletes(studio, lostMark, [DELETED_PROOF_KEY])
    await Promise.all(
      PROOF_KEYS.map((key) => writeFile(join(studio.uploadsDir, key), 'proof bytes'))
    )

    // WHEN: The operator says the configured folder is that store
    const moved = await storageCommand(studio, 'storage', ['moved', lostMark, '--yes'])

    // THEN: It succeeds, saying the folder is now that store
    expect(moved.exitCode, moved.stderr).toBe(0)
    expect(moved.stdout).toContain(` is now the store ${lostMark}.`)
    // AND: The folder carries the mark, as its first line
    const mark = await readFile(join(studio.uploadsDir, '.sovrium-store'), 'utf8')
    expect(`local:${mark.split('\n')[0]?.trim() ?? ''}`).toBe(lostMark)
    // AND: No record changed: the files and the owed delete are that store's already
    expect(filesByStore(studio)).toEqual({ [lostMark]: 3 })
    expect(debtsByStore(studio)).toEqual({ [lostMark]: 1 })
    // AND: The listing names the configured store by that mark now
    const listed = await storageCommand(studio, 'storage', ['owed'])
    expect(listed.exitCode, listed.stderr).toBe(0)
    expect(listed.stdout).toMatch(
      new RegExp(`^\\s+${escapeRegExp(lostMark)}\\s+1\\s+configured:`, 'm')
    )
    expectNamesNoProof(`${moved.stdout}\n${moved.stderr}\n${listed.stdout}`)
  } finally {
    await rm(studio.scratch, { recursive: true, force: true })
  }
}

/** The store the studio's proofs were written to, whose mark the configured folder lost in a copy. */
const PROOFS_MARK = 'local:9b8c7d6e-5f4a-4b3c-8d2e-1f0a9b8c7d6e'

/** The studio's archive of contracts, another local store kept in its own folder. */
const CONTRACTS_MARK = 'local:2e3f4a5b-6c7d-4e8f-9a0b-1c2d3e4f5a6b'

/** Signed contracts of the archive store, with client names in their keys. */
const CONTRACT_KEYS = [
  '9b8c7d6e-5f0a-4b2c-9d4e-7f8a9bacbdc9-contrat-signe-lefebvre.pdf',
  'ac9d8e7f-6a1b-4c3d-8e5f-8a9bacbdceda-contrat-signe-garnier.pdf',
] as const

/** No file of the configured folder carries a mark yet. */
async function expectNoMark(studio: Studio): Promise<void> {
  await expect(readFile(join(studio.uploadsDir, '.sovrium-store'), 'utf8')).rejects.toThrow()
}

/** CLI-STORAGE-OWED-009, shared by the criterion and the regression. */
async function expectFolderOfAnotherStoreRefused(): Promise<void> {
  // GIVEN: A configured upload folder with no mark yet, into which the
  // operator copied one proof of the proofs store and, by mistake, two signed
  // contracts of the contracts archive
  const studio = await migratedStudio()
  try {
    recordFiles(studio, PROOFS_MARK, PROOF_KEYS)
    recordFiles(studio, CONTRACTS_MARK, CONTRACT_KEYS)
    oweDeletes(studio, PROOFS_MARK, [DELETED_PROOF_KEY])
    await writeFile(join(studio.uploadsDir, PROOF_KEYS[0]), 'proof bytes')
    await Promise.all(
      CONTRACT_KEYS.map((key) => writeFile(join(studio.uploadsDir, key), 'contract bytes'))
    )

    // WHEN: The operator says the configured folder is the proofs store
    const moved = await storageCommand(studio, 'storage', ['moved', PROOFS_MARK, '--yes'])

    // THEN: It is refused, naming the store whose files the folder holds and
    // how many of them were found, with what to do about it
    const printed = `${moved.stdout}\n${moved.stderr}`
    expect(moved.exitCode).toBe(1)
    expect(printed).toContain('holds files of another store')
    expect(printed).toContain(`${CONTRACTS_MARK} (2 files)`)
    expect(printed).toContain('.sovrium-store')
    // AND: The folder was given no mark, so the contracts' deletes never reach it
    await expectNoMark(studio)
    // AND: No record changed, and nothing was audited
    expect(filesByStore(studio)).toEqual({ [PROOFS_MARK]: 3, [CONTRACTS_MARK]: 2 })
    expect(debtsByStore(studio)).toEqual({ [PROOFS_MARK]: 1 })
    expect(moveAuditEntries(studio)).toEqual([])
    // AND: Nothing printed names a proof, a contract or a client
    expectNamesNoProof(printed)
    for (const key of CONTRACT_KEYS) expect(printed).not.toContain(key)
  } finally {
    await rm(studio.scratch, { recursive: true, force: true })
  }
}

/** CLI-STORAGE-OWED-010, shared by the criterion and the regression. */
async function expectFolderMarkAudited(): Promise<void> {
  // GIVEN: A configured upload folder with no mark yet, holding the three
  // proofs of the proofs store and a file no record describes
  const studio = await migratedStudio()
  try {
    recordFiles(studio, PROOFS_MARK, PROOF_KEYS)
    oweDeletes(studio, PROOFS_MARK, [DELETED_PROOF_KEY])
    await Promise.all(
      PROOF_KEYS.map((key) => writeFile(join(studio.uploadsDir, key), 'proof bytes'))
    )
    await writeFile(
      join(studio.uploadsDir, 'bd0e9f8a-7b2c-4d4e-9f6a-9bacbdcedfeb-planche-contact.jpg'),
      'stray bytes'
    )

    // WHEN: The operator says the configured folder is the proofs store
    const moved = await storageCommand(studio, 'storage', ['moved', PROOFS_MARK, '--yes'])

    // THEN: It succeeds, and the folder carries the proofs store's mark
    expect(moved.exitCode, moved.stderr).toBe(0)
    expect(moved.stdout).toContain(` is now the store ${PROOFS_MARK}.`)
    const mark = await readFile(join(studio.uploadsDir, '.sovrium-store'), 'utf8')
    expect(`local:${mark.split('\n')[0]?.trim() ?? ''}`).toBe(PROOFS_MARK)
    // AND: The audit log records which folder became that store, from the
    // command line, with the files and owed deletes that now reach it
    expect(moveAuditEntries(studio)).toEqual([
      {
        resourceType: 'storage.store',
        resourceId: studio.configuredStore,
        transport: 'cli',
        metadata: { from: PROOFS_MARK, files: 3, owed: 1, marked: true },
      },
    ])
    // AND: No record changed
    expect(filesByStore(studio)).toEqual({ [PROOFS_MARK]: 3 })
    expect(debtsByStore(studio)).toEqual({ [PROOFS_MARK]: 1 })
    expectNamesNoProof(`${moved.stdout}\n${moved.stderr}`)
  } finally {
    await rm(studio.scratch, { recursive: true, force: true })
  }
}

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

test.describe('US-CLI-COMMANDS-STORAGE-OWED: An operator sees the file deletes still owed per store, and forgets those of a store she has emptied herself', () => {
  test(
    'CLI-STORAGE-OWED-001: sovrium storage owed lists each store that has file deletes owed, with its count and whether it is the configured store, another store or unreachable, and never a file',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A studio that moved from an object store to the local disk:
      // two deletes owed on the retired bucket, one on a store no server can
      // name, and one on the local disk it uses now
      const studio = await migratedStudio()
      try {
        oweTheStudioDebts(studio)
        // WHEN: The operator lists the owed deletes
        // THEN: Each store shows its count and state, and no file is named
        await expectOwedListedPerStore(studio)
      } finally {
        await rm(studio.scratch, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-STORAGE-OWED-002: sovrium storage forget-owed <store> --yes removes exactly that store’s owed deletes, prints their count, and records the count in the audit log',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The studio's three stores with deletes owed
      const studio = await migratedStudio()
      try {
        oweTheStudioDebts(studio)
        // WHEN: The operator forgets the retired bucket's deletes
        // THEN: Only those go, counted, and the audit log says so
        await expectRetiredStoreForgotten(studio)
      } finally {
        await rm(studio.scratch, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-STORAGE-OWED-003: sovrium storage forget-owed refuses the configured store and removes nothing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The studio, whose local disk still owes a delete
      const studio = await migratedStudio()
      try {
        oweTheStudioDebts(studio)
        // WHEN: The operator names the local disk the server uses
        // THEN: The command refuses, and the delete stays owed
        await expectConfiguredStoreRefused(studio)
      } finally {
        await rm(studio.scratch, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-STORAGE-OWED-004: sovrium storage forget-owed refuses a store that owes nothing, listing the stores that do, and refuses without a terminal or --yes, removing nothing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The studio's three stores with deletes owed
      const studio = await migratedStudio()
      try {
        oweTheStudioDebts(studio)

        // WHEN: The operator mistypes the retired bucket
        const typo = await storageCommand(studio, 'storage', [
          'forget-owed',
          's3:minio.studio-lumiere.example/proofs-2024',
          '--yes',
        ])
        // THEN: It is refused, and the refusal lists the stores that do owe deletes
        expect(typo.exitCode).toBe(1)
        expect(`${typo.stdout}\n${typo.stderr}`).toContain(RETIRED_BUCKET)

        // WHEN: The operator names the right store from a script, without --yes
        const unconfirmed = await storageCommand(studio, 'storage', ['forget-owed', RETIRED_BUCKET])
        // THEN: It is refused, since there is no terminal to confirm in
        expect(unconfirmed.exitCode).toBe(1)
        expect(`${unconfirmed.stdout}\n${unconfirmed.stderr}`).toContain('--yes')

        // AND: Every delete is still owed, and nothing was audited
        expect(debtsByStore(studio)).toEqual({
          [RETIRED_BUCKET]: 2,
          [UNREACHABLE]: 1,
          [studio.configuredStore]: 1,
        })
        expect(forgetAuditEntries(studio)).toEqual([])
        expectNamesNoFile(
          `${typo.stdout}\n${typo.stderr}\n${unconfirmed.stdout}\n${unconfirmed.stderr}`
        )
      } finally {
        await rm(studio.scratch, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-STORAGE-OWED-005: sovrium storage owed says no file deletes are owed when there are none, and forget-owed refuses when the storage variables cannot be read',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The studio, freshly migrated, with no delete owed anywhere
      const studio = await migratedStudio()
      try {
        // WHEN: The operator lists the owed deletes
        const empty = await storageCommand(studio, 'storage', ['owed'])
        // THEN: It says there are none, and exits 0
        expect(empty.exitCode, empty.stderr).toBe(0)
        expect(empty.stdout).toContain('No file deletes are owed.')

        // GIVEN: The retired bucket owes deletes again
        oweDeletes(studio, RETIRED_BUCKET, RETIRED_KEYS)
        // WHEN: The operator forgets them with storage variables that name an
        // object store without its bucket, so the configured store is unknown
        const unreadable = await storageCommand(
          studio,
          'storage',
          ['forget-owed', RETIRED_BUCKET, '--yes'],
          {
            STORAGE_PROVIDER: 's3',
            STORAGE_S3_ENDPOINT: 'https://minio.studio-lumiere.example',
            STORAGE_S3_BUCKET: '',
            STORAGE_S3_ACCESS_KEY_ID: 'studio-access-key',
            STORAGE_S3_SECRET_ACCESS_KEY: 'studio-secret-key',
          }
        )
        // THEN: It is refused, the deletes stay owed, and no credential is printed
        expect(unreadable.exitCode).toBe(1)
        expect(debtsByStore(studio)).toEqual({ [RETIRED_BUCKET]: 2 })
        expect(`${unreadable.stdout}\n${unreadable.stderr}`).not.toContain('studio-secret-key')
      } finally {
        await rm(studio.scratch, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-STORAGE-OWED-006: sovrium storage moved <store> --yes records that the files and owed deletes of a store reached under an old endpoint name are in the configured store, prints their counts, and records the move in the audit log',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A bucket's files and an owed delete recorded under its old endpoint name
      // WHEN: The operator names the old store, on the server's new variables
      // THEN: Its records move to the configured store, counted and audited
      await expectRenamedBucketMoved()
    }
  )

  test(
    'CLI-STORAGE-OWED-007: sovrium storage moved refuses the configured store, a store of another provider, a store nothing is recorded on and a run without a terminal or --yes, changing nothing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The renamed bucket, its old name still on its records
      // WHEN: The operator names the configured store, another provider, a typo, or runs without --yes
      // THEN: Each run is refused, and no record or audit entry changes
      await expectMoveRefusedChangingNothing()
    }
  )

  test(
    'CLI-STORAGE-OWED-008: sovrium storage moved <local store> --yes makes a configured upload folder that has no store mark yet that store, by writing its mark, without changing any record',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A configured folder with no mark, holding the named store's files
      // WHEN: The operator names that store
      // THEN: The folder takes its mark, and no record changes
      await expectMarklessFolderTakesTheMark()
    }
  )

  test(
    'CLI-STORAGE-OWED-009: sovrium storage moved <local store> refuses to mark a configured upload folder that holds files of another store, naming that store and how many of its files are there, and changes nothing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An unmarked configured folder holding files of two stores
      // WHEN: The operator names one of them
      // THEN: The other store is named with its count, and nothing changes
      await expectFolderOfAnotherStoreRefused()
    }
  )

  test(
    'CLI-STORAGE-OWED-010: sovrium storage moved <local store> --yes that marks a configured upload folder records in the audit log which folder became that store, with its files and owed deletes',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An unmarked configured folder holding only the named store's files
      // WHEN: The operator names that store
      // THEN: The folder takes its mark, and the audit log says so
      await expectFolderMarkAudited()
    }
  )

  test(
    'CLI-STORAGE-OWED-011: sovrium storage --help says exit code 1 means refused or failed, with nothing changed unless the output says the audit entry was recorded',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The studio's project, whose `moved` can fail after writing its
      // audit entry (the folder's mark cannot be written), and then exits 1
      const studio = await migratedStudio()
      try {
        // WHEN: The operator reads the command's help before scripting it
        const help = await storageCommand(studio, 'storage', ['--help'])

        // THEN: The help is printed, and its exit-code section still lists 0 and 2
        expect(help.exitCode, help.stderr).toBe(0)
        expect(help.stdout).toMatch(/^\s+0\s+Listed, forgotten, moved, or transferred$/m)
        expect(help.stdout).toMatch(/^\s+2\s+Bad usage$/m)

        // AND: Exit code 1 says a failure may have recorded the audit entry
        expect(help.stdout).toMatch(
          /^\s+1\s+Refused or failed\. Nothing was changed, unless the output says the audit entry was recorded\.$/m
        )
        expect(help.stdout).not.toContain('Refused: nothing was changed')
      } finally {
        await rm(studio.scratch, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-STORAGE-OWED-REGRESSION: an operator lists the owed deletes, forgets those of a retired store, and the store the server uses keeps its own',
    { tag: '@regression' },
    async () => {
      const studio = await migratedStudio()
      try {
        await test.step('CLI-STORAGE-OWED-005: sovrium storage owed says no file deletes are owed when there are none', async () => {
          const empty = await storageCommand(studio, 'storage', ['owed'])
          expect(empty.exitCode, empty.stderr).toBe(0)
          expect(empty.stdout).toContain('No file deletes are owed.')
        })

        oweTheStudioDebts(studio)

        await test.step('CLI-STORAGE-OWED-001: sovrium storage owed lists each store with its count and state, and never a file', async () => {
          await expectOwedListedPerStore(studio)
        })

        await test.step('CLI-STORAGE-OWED-003: sovrium storage forget-owed refuses the configured store and removes nothing', async () => {
          await expectConfiguredStoreRefused(studio)
        })

        await test.step('CLI-STORAGE-OWED-004: sovrium storage forget-owed refuses without a terminal or --yes', async () => {
          const unconfirmed = await storageCommand(studio, 'storage', [
            'forget-owed',
            RETIRED_BUCKET,
          ])
          expect(unconfirmed.exitCode).toBe(1)
          expect(debtsByStore(studio)[RETIRED_BUCKET]).toBe(2)
        })

        await test.step('CLI-STORAGE-OWED-002: sovrium storage forget-owed removes exactly that store’s deletes and audits the count', async () => {
          await expectRetiredStoreForgotten(studio)
        })

        await test.step('CLI-STORAGE-OWED-006: sovrium storage moved carries a renamed bucket’s files and owed deletes to the configured store, and audits the move', async () => {
          await expectRenamedBucketMoved()
        })

        await test.step('CLI-STORAGE-OWED-007: sovrium storage moved refuses the configured store, another provider, a store with no records and a run without --yes', async () => {
          await expectMoveRefusedChangingNothing()
        })

        await test.step('CLI-STORAGE-OWED-008: sovrium storage moved gives a configured folder with no mark the mark of the store named', async () => {
          await expectMarklessFolderTakesTheMark()
        })

        await test.step('CLI-STORAGE-OWED-009: sovrium storage moved refuses to mark a folder holding files of another store, and changes nothing', async () => {
          await expectFolderOfAnotherStoreRefused()
        })

        await test.step('CLI-STORAGE-OWED-010: sovrium storage moved records in the audit log which folder took the mark', async () => {
          await expectFolderMarkAudited()
        })

        await test.step('CLI-STORAGE-OWED-011: sovrium storage --help says exit code 1 means refused or failed, with nothing changed unless the output says the audit entry was recorded', async () => {
          const help = await storageCommand(studio, 'storage', ['--help'])
          expect(help.exitCode, help.stderr).toBe(0)
          expect(help.stdout).toMatch(
            /^\s+1\s+Refused or failed\. Nothing was changed, unless the output says the audit entry was recorded\.$/m
          )
          expect(help.stdout).not.toContain('Refused: nothing was changed')
        })
      } finally {
        await rm(studio.scratch, { recursive: true, force: true })
      }
    }
  )
})
