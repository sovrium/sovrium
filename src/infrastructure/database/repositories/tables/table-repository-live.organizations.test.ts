/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { join } from 'node:path'
import { Database as SqliteDatabase } from 'bun:sqlite'
import { beforeEach, describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { migrate } from 'drizzle-orm/bun-sqlite/migrator'
import { Context, Effect } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { AutomationApprovalRepository } from '@/application/ports/repositories/automations/automation-approval-repository'
import { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import { SignatureRequestRepository } from '@/application/ports/repositories/signatures/signature-request-repository'
import { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import {
  withinReach,
  type OrganizationBoundary,
} from '@/application/ports/services/organization-boundary'
import { StorageService, type StorageMembers } from '@/application/ports/services/storage-service'
import { buildSyntheticSession } from '@/application/use-cases/automations/build-guest-session'
import { removeFilesLetGo } from '@/application/use-cases/buckets/remove-files-let-go'
import { judgeAttachmentReferences } from '@/application/use-cases/buckets/validate-attachment-references'
import {
  captureSignature,
  type CaptureSignatureInput,
} from '@/application/use-cases/signatures/capture-signature'
import {
  reachOfOrganization,
  type OrganizationReach,
} from '@/domain/models/app/auth/organization-reach-service'
import { Database, dialectOf } from '@/infrastructure/database/drizzle/layer'
import { confirmReferences } from '@/infrastructure/database/table-queries/mutation-helpers/reference-confirmation'
import { withinReachOf } from '@/infrastructure/database/table-queries/statement/tenant-relation'
import { filesWithinOrganization } from '@/infrastructure/storage/organization-files'
import { TableRepositoryLive } from './table-repository-live'
import type { App } from '@/domain/models/app'
import type { PortableDb, PortableTx } from '@/infrastructure/database/drizzle/db'

/**
 * Two customer organisations of one app, on a real database: what a person of
 * one is answered about a file or a record of the other is what she is answered
 * about one that never existed.
 */

const app = {
  name: 'agency',
  auth: { strategies: [], organizations: {} },
  buckets: [{ name: 'contracts', permissions: { download: 'authenticated' } }],
  tables: [
    {
      id: 1,
      name: 'clients',
      fields: [
        { id: 1, name: 'contract', type: 'single-attachment', bucket: 'contracts' },
        { id: 2, name: 'approval', type: 'signature' },
      ],
    },
  ],
} as unknown as App

const NEVER_STORED = 'never-stored.pdf'
const THEIRS = 'quay.pdf'
const HERS = 'bridge.pdf'
const hers = reachOfOrganization(app, { id: 'org-a', holder: { userId: 'ada', role: 'member' } })
const theirs = reachOfOrganization(app, { id: 'org-b', holder: { userId: 'ben', role: 'member' } })

let client: SqliteDatabase
let db: PortableDb

beforeEach(() => {
  client = new SqliteDatabase(':memory:')
  const orm = drizzle({ client })
  migrate(orm, { migrationsFolder: join(import.meta.dir, '../../../../../drizzle/sqlite') })
  db = orm as unknown as PortableDb
  client.run(
    `CREATE TABLE clients (id INTEGER PRIMARY KEY, contract TEXT, approval TEXT, organization_id TEXT,
       deleted_at TEXT)`
  )
  for (const [key, organization] of [
    [HERS, 'org-a'],
    [THEIRS, 'org-b'],
  ] as const) {
    client.run(
      `INSERT INTO system_file_storage_metadata
         (id, key, filename, mime_type, size, storage_provider, bucket, created_at, organization_id)
       VALUES (?, ?, 'f', 'application/pdf', 1, 'bytea', 'contracts', 0, ?)`,
      [key, key, organization]
    )
  }
})

/** A client of `organization`, naming `contract`; its id. */
const addClient = (organization: string, contract: string | null = null): string =>
  String(
    client.run('INSERT INTO clients (contract, organization_id) VALUES (?, ?)', [
      contract,
      organization,
    ]).lastInsertRowid
  )

const storedKeys = (): readonly string[] =>
  client
    .query<{ key: string }, []>('SELECT key FROM system_file_storage_metadata ORDER BY key')
    .all()
    .map(({ key }) => key)

/** The catalogue as the store reads it, before the organisation of each file is asked. */
const store = {
  catalogFacts: (keys: readonly string[]) =>
    Effect.sync(
      () =>
        new Map(
          keys
            .filter((key) => storedKeys().includes(key))
            .map((key) => [key, { contentType: 'application/pdf', size: 1 }] as const)
        )
    ),
} as unknown as StorageMembers

type Services =
  | TableRepository
  | StorageService
  | AuthRepository
  | AutomationApprovalRepository
  | AutomationRunRepository
  | DataSourceRepository
  | SignatureRequestRepository
  | OrganizationBoundary

const within = <A, E>(reach: OrganizationReach, program: Effect.Effect<A, E, Services>) => {
  const database = { client: db, dialect: dialectOf('sqlite') }
  return Effect.runPromise(
    Effect.result(program).pipe(
      withinReach(reach),
      Effect.provide(TableRepositoryLive),
      Effect.provideService(StorageService, filesWithinOrganization(database, store)),
      Effect.provideService(AuthRepository, {} as AuthRepository['Service']),
      Effect.provideService(DataSourceRepository, {} as DataSourceRepository['Service']),
      Effect.provideService(
        AutomationApprovalRepository,
        {} as AutomationApprovalRepository['Service']
      ),
      Effect.provideService(AutomationRunRepository, {} as AutomationRunRepository['Service']),
      Effect.provideService(
        SignatureRequestRepository,
        {} as SignatureRequestRepository['Service']
      ),
      Effect.provideService(Database, database)
    )
  )
}

const naming = (reach: OrganizationReach, contract: string) =>
  within(
    reach,
    judgeAttachmentReferences({
      app,
      writer: { authenticated: true, role: 'member', userId: 'ada' },
      rows: [{ tableName: 'clients', fields: { contract }, held: [] }],
    })
  )

/** What the write itself answers about a file it names. */
const confirming = (reach: OrganizationReach, key: string) => {
  const dialect = withinReachOf(dialectOf('sqlite'), reach)
  return confirmReferences({ tx: db as unknown as PortableTx, dialect }, 'clients', [
    { names: 'file', field: 'contract', ids: [key] },
  ]).then(
    () => 'confirmed',
    (error: unknown) => String(error)
  )
}

/** A write in which a record stopped naming the file at `key`. */
const letGo = (reach: OrganizationReach, key: string) =>
  within(
    reach,
    removeFilesLetGo({
      app,
      files: [{ key, bucket: 'contracts' }],
      right: { asks: 'nobody', because: 'unattended-run' },
    })
  )

/** What a capture needs once its record was found and its statement compared. */
type BeyondTheRecord = Exclude<Effect.Services<ReturnType<typeof captureSignature>>, Services>

/** Ada, of `org-a`, signing the record. */
const signing = (recordId: string) =>
  within(
    hers,
    captureSignature({
      ...{ app, tableName: 'clients', field: 'approval', recordId },
      session: buildSyntheticSession('ada'),
      ...{ userRole: 'member', userGroups: [], consent: true, method: 'typed' },
      ...{ typedName: 'Ada', statements: ['I approve.'], statementDigest: 'other' },
      forgetDerivedVariants: () => undefined,
    } as CaptureSignatureInput).pipe(
      // The record is looked for first: what the write needs further on is never asked for here.
      Effect.provideContext(Context.empty() as Context.Context<BeyondTheRecord>)
    )
  )

describe('a file of another organisation', () => {
  test('is named by nobody else, refused as one that was never stored', async () => {
    const refused = await naming(hers, THEIRS)
    expect(refused).toMatchObject({ success: [{ _tag: 'AttachmentReferenceRefused' }] })
    expect(refused).toEqual(await naming(hers, NEVER_STORED))
    expect(await naming(hers, HERS)).toMatchObject({ success: [undefined] })
    expect(await naming(theirs, THEIRS)).toMatchObject({ success: [undefined] })
  })

  test('is refused by the write itself too, whatever record of theirs names it', async () => {
    addClient('org-b', THEIRS)
    addClient('org-b', NEVER_STORED)
    expect(await confirming(hers, HERS)).toBe('confirmed')
    expect(await confirming(theirs, THEIRS)).toBe('confirmed')
    const refused = await confirming(hers, THEIRS)
    expect(refused).toContain('contract')
    expect(await confirming(hers, NEVER_STORED)).toBe(refused)
  })

  test('stays when a record of hers stops naming it, and goes when theirs does', async () => {
    await letGo(hers, THEIRS)
    expect(storedKeys()).toEqual([HERS, THEIRS])
    await letGo(theirs, THEIRS)
    expect(storedKeys()).toEqual([HERS])
  })

  test('a record of theirs naming a file of hers keeps it', async () => {
    addClient('org-b', HERS)
    const removed = await within(
      hers,
      TableRepository.use((tables) =>
        tables.removeFileUnlessNamed(app, { key: HERS, bucket: 'contracts' })
      )
    )
    expect(removed).toMatchObject({ success: 'named' })
    expect(storedKeys()).toEqual([HERS, THEIRS])
  })
})

describe('a record of another organisation', () => {
  test('is not signed: it answers as one that does not exist, and nothing is stored', async () => {
    const refused = await signing(addClient('org-b'))
    expect(refused).toMatchObject({ failure: { _tag: 'NotFoundError' } })
    expect(await signing('999')).toMatchObject({ failure: { _tag: 'NotFoundError' } })
    // One of hers is found: only then is what she read compared.
    expect(await signing(addClient('org-a'))).toMatchObject({
      failure: { _tag: 'SignatureCaptureRefusal', code: 'STATEMENT_CHANGED' },
    })
    expect(client.query('SELECT approval FROM clients WHERE approval IS NOT NULL').all()).toEqual(
      []
    )
  })
})
