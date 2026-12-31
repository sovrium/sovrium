/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { request as playwrightRequest } from '@playwright/test'
import { Database } from 'bun:sqlite'
import { Pool } from 'pg'
import { test, expect } from '@/specs/fixtures'
import { captureCliCommand, startCliWithConfigFile } from '@/specs/fixtures/cli'
import { childBaseEnv } from '@/specs/fixtures/inprocess-env'
import { sovriumArgv } from '@/specs/fixtures/spawn-sovrium'
import {
  ADMIN_EMAIL,
  BACKED_UP_CLIENTS,
  ENGINE_VERSION,
  INVOICE_BYTES,
  atelierOnPostgres,
  craftArchive,
  craftPostgresArchive,
  craftedEntries,
  describedUpload,
  emptyTarget,
  listTree,
  pgRows,
  postgresClients,
  readArchive,
  relationExists,
  restore,
  restoreIntoPostgres,
  sha256,
  sqliteBytes,
  sqliteEnv,
  userRelationCount,
} from '@/specs/helpers/backup-archives'
import { postgresClientTools } from '@/specs/helpers/postgres-client-tools'
import { createEmptyDatabase, dropReleasedBaseline } from '@/specs/helpers/released-baseline'
import type { MockServer } from '@/specs/fixtures/mock-server'
import type { CliServerResult } from '@/specs/fixtures/types'
import type { BackupManifest, Project } from '@/specs/helpers/backup-archives'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for `sovrium backup` and `sovrium restore`
 *
 * Source: docs/user-stories/as-developer/cli/commands/backup-restore.md
 * User Story: US-CLI-COMMANDS-BACKUP-RESTORE
 *
 * The archive is the contract under test: one gzipped tar holding
 * `manifest.json`, `database/database.db` (SQLite) or `database/dump.sql`
 * (PostgreSQL), `encryption-key` when the key lives in the data directory,
 * `project/<config tree>` and `storage/<local uploads>`. The manifest records
 * every other entry with its size and sha256, and restore verifies all of them
 * before it writes a single byte.
 *
 * The round trip (CLI-BACKUP-RESTORE-004) is the criterion that matters: a
 * backup that cannot boot a server, or that brings the rows back without the
 * key that decrypts them, is worse than no backup because it is trusted. So it
 * stores a real OAuth credential through the real flow, restores into empty
 * directories, boots, and proves the mock provider receives the SAME bearer
 * token afterwards — which only happens if the restored key decrypts the
 * restored ciphertext.
 *
 * Every spawned command runs on SQLite with the key in the data directory
 * (`SOVRIUM_ENCRYPTION_KEY` blanked), because that is the zero-config install
 * this command exists for, and the only layout where the key file has to
 * travel with the database.
 */

const ADMIN_PASSWORD = 'Atelier-Marceau-Backup-2026'
/** A secret sitting in the project's `.env`, which must never reach an archive. */
const ENV_FILE_SECRET = 'atelier-bank-api-token-9f31c2e0'

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** What `populate` stored, to be found again after a restore. */
interface Populated {
  readonly bearer: string
  readonly fileKey: string
}

/** The first boot names the operator's admin; a restored boot must not need to. */
const adminEnv = {
  AUTH_ADMIN_EMAIL: ADMIN_EMAIL,
  AUTH_ADMIN_PASSWORD: ADMIN_PASSWORD,
  AUTH_ADMIN_NAME: 'Claire Marceau',
}

const APP_YAML = (mock: MockServer): string =>
  [
    'name: atelier-marceau',
    'auth:',
    '  strategies:',
    '    - type: emailAndPassword',
    'tables:',
    '  $ref: ./config/tables.yaml',
    'buckets:',
    '  - name: invoices',
    'connections:',
    '  - name: bank',
    '    type: oauth2',
    `    baseUrl: ${mock.getApiUrl('')}`,
    '    props:',
    '      clientId: atelier-bank-client',
    '      clientSecret: atelier-bank-secret',
    `      authorizationUrl: ${mock.getAuthorizationUrl()}`,
    `      tokenUrl: ${mock.getTokenUrl()}`,
    '      scopes:',
    '        - accounts.read',
    '      scope: user',
    'automations:',
    '  - name: sync-invoices',
    '    trigger:',
    '      type: manual',
    '    actions:',
    '      - name: fetch',
    '        type: http',
    '        operator: get',
    '        props:',
    `          url: ${mock.getApiUrl('v2/accounts/fr76-3000/transactions')}`,
    '          connection: bank',
    '',
  ].join('\n')

const TABLES_YAML = [
  '- id: 1',
  '  name: clients',
  '  fields:',
  '    - id: 1',
  '      name: name',
  '      type: single-line-text',
  '  permissions:',
  '    read:',
  '      - admin',
  '    create:',
  '      - admin',
  '',
].join('\n')

/** Write the Atelier Marceau project: an `app.yaml`, its `$ref` target, and a `.env`. */
async function writeProject(mock: MockServer): Promise<Project> {
  const scratch = await mkdtemp(join(tmpdir(), 'sovrium-backup-'))
  const projectDir = join(scratch, 'project')
  const dataDir = join(scratch, 'data')
  await mkdir(join(projectDir, 'config'), { recursive: true })
  await mkdir(dataDir, { recursive: true })
  await writeFile(join(projectDir, 'app.yaml'), APP_YAML(mock))
  await writeFile(join(projectDir, 'config', 'tables.yaml'), TABLES_YAML)
  await writeFile(join(projectDir, '.env'), `ATELIER_BANK_TOKEN=${ENV_FILE_SECRET}\n`)
  return { scratch, projectDir, configPath: join(projectDir, 'app.yaml'), dataDir }
}

/** Boot the project on its own data directory. */
async function boot(project: Project, env: Record<string, string> = {}): Promise<CliServerResult> {
  return startCliWithConfigFile(project.configPath, {
    port: 0,
    dataDir: project.dataDir,
    env: { ...sqliteEnv(project.dataDir), ...env },
  })
}

/** A standalone API client signed in as Claire. */
async function signedIn(url: string): Promise<APIRequestContext> {
  const api = await playwrightRequest.newContext({ baseURL: url })
  const response = await api.post('/api/auth/sign-in/email', {
    data: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD },
  })
  if (!response.ok()) {
    throw new Error(
      `sign-in as ${ADMIN_EMAIL} answered ${response.status()}: ${await response.text()}`
    )
  }
  return api
}

/** Run the bank sync and return the bearer token the provider received. */
async function syncInvoices(api: APIRequestContext, mock: MockServer): Promise<string> {
  const trigger = await api.post('/api/automations/sync-invoices/trigger')
  expect(trigger.status()).toBe(200)
  const { id } = (await trigger.json()) as { readonly id: string }
  const detail = await api.get(`/api/automations/runs/${id}`)
  const { steps } = (await detail.json()) as {
    readonly steps: readonly {
      readonly name: string
      readonly status: string
      readonly error?: string
    }[]
  }
  const fetchStep = steps.find((step) => step.name === 'fetch')
  expect(fetchStep?.error ?? null).toBeNull()
  expect(fetchStep?.status).toBe('completed')
  const received = await mock.getApiRequests()
  const authorization = received.at(-1)?.headers['authorization'] ?? ''
  expect(authorization).toMatch(/^Bearer \S+$/)
  return authorization.replace(/^Bearer /, '')
}

/**
 * Give the running app something worth restoring: a client row, an uploaded
 * invoice, and an OAuth credential stored encrypted through the real flow.
 */
async function populate(server: CliServerResult, mock: MockServer): Promise<Populated> {
  const api = await signedIn(server.url)
  try {
    const created = await api.post('/api/tables/clients/records', {
      data: { fields: { name: 'Boulangerie Marceau' } },
    })
    expect(created.status()).toBe(201)

    const upload = await api.post('/api/buckets/invoices/files', {
      multipart: {
        file: { name: 'facture-F-2026-0412.txt', mimeType: 'text/plain', buffer: INVOICE_BYTES },
      },
    })
    expect(upload.status()).toBe(201)
    const { key: fileKey } = (await upload.json()) as { readonly key: string }

    const authorize = await api.get('/api/connections/bank/authorize', { maxRedirects: 0 })
    expect(authorize.status()).toBe(302)
    const state = new URL(authorize.headers()['location'] ?? '').searchParams.get('state') ?? ''
    const callback = await api.get(
      `/api/connections/bank/callback?code=test-auth-code&state=${encodeURIComponent(state)}`,
      { maxRedirects: 0 }
    )
    expect(callback.status()).toBeLessThan(400)

    const bearer = await syncInvoices(api, mock)
    return { bearer, fileKey }
  } finally {
    await api.dispose()
  }
}

const manifestOf = (entries: Map<string, Uint8Array>): BackupManifest =>
  JSON.parse(new TextDecoder().decode(entries.get('manifest.json'))) as BackupManifest

/** A database whose file records describe one stored upload, under `key`. */
async function sqliteBytesDescribingUpload(scratch: string, key: string): Promise<Uint8Array> {
  const path = join(scratch, `described-${Date.now()}.db`)
  const db = new Database(path)
  db.run(
    `CREATE TABLE system_file_storage_metadata (id TEXT PRIMARY KEY, key TEXT, filename TEXT,
       mime_type TEXT, size INTEGER, storage_provider TEXT, bucket TEXT, created_at INTEGER)`
  )
  db.query(
    `INSERT INTO system_file_storage_metadata VALUES ('file_ticket_12', ?, '.env', 'text/plain', 54, 'local', 'tickets', 1759687800000)`
  ).run(key)
  db.close()
  return new Uint8Array(await readFile(path))
}

/** The mark a local upload folder keeps at its root, naming the store it is. */
const STORE_MARK = '.sovrium-store'

/** A store id: the mark's first line, a lowercase UUID. */
const STORE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** The store id the backup's own copy of the folder mark carries. */
async function archivedStoreId(archivePath: string): Promise<string> {
  const mark = (await readArchive(archivePath)).get(`storage/${STORE_MARK}`)
  return new TextDecoder().decode(mark).split('\n')[0] ?? ''
}

/**
 * A restored local upload folder holds exactly `files`, plus the mark the
 * restore wrote for it: a store id of its own, never the backup's.
 */
async function expectRestoredUploadFolder(
  dir: string,
  files: readonly string[],
  backupStoreId: string
): Promise<void> {
  const listed = await listTree(dir)
  expect(listed.filter((path) => path !== STORE_MARK)).toEqual(files)
  expect(listed).toContain(STORE_MARK)
  const storeId = (await readFile(join(dir, STORE_MARK), 'utf8')).split('\n')[0]
  expect(storeId).toMatch(STORE_ID)
  expect(backupStoreId).toMatch(STORE_ID)
  expect(storeId).not.toBe(backupStoreId)
}

/**
 * A config whose one table has a text field: the engine keeps a full-text
 * search index for it, which on SQLite is an FTS5 table plus its shadow tables.
 */
const SEARCH_APP_YAML = [
  'name: atelier-marceau',
  'auth:',
  '  allowSignUp: true',
  '  strategies:',
  '    - type: emailAndPassword',
  'tables:',
  '  - id: 1',
  '    name: clients',
  '    fields:',
  '      - id: 1',
  '        name: name',
  '        type: single-line-text',
  '    permissions:',
  '      read:',
  '        - admin',
  '      create:',
  '        - admin',
  '',
].join('\n')

/** The next version of {@link SEARCH_APP_YAML}: `clients` gains a `city` field. */
const SEARCH_APP_YAML_NEXT_VERSION = SEARCH_APP_YAML.replace(
  '        type: single-line-text\n',
  [
    '        type: single-line-text',
    '      - id: 2',
    '        name: city',
    '        type: single-line-text',
    '',
  ].join('\n')
)

/** Write a project holding {@link SEARCH_APP_YAML} and nothing else. */
async function writeSearchProject(): Promise<Project> {
  const scratch = await mkdtemp(join(tmpdir(), 'sovrium-backup-search-'))
  const projectDir = join(scratch, 'project')
  const dataDir = join(scratch, 'data')
  await mkdir(projectDir, { recursive: true })
  await mkdir(dataDir, { recursive: true })
  await writeFile(join(projectDir, 'app.yaml'), SEARCH_APP_YAML)
  return { scratch, projectDir, configPath: join(projectDir, 'app.yaml'), dataDir }
}

/** The record labels the command palette answers for `query`, sorted. */
async function paletteRecordLabels(
  api: APIRequestContext,
  query: string
): Promise<readonly string[]> {
  const response = await api.get(`/api/command-search?q=${encodeURIComponent(query)}`)
  expect(response.status()).toBe(200)
  const results = (await response.json()) as readonly {
    readonly entityType: string
    readonly label: string
  }[]
  return results
    .filter((result) => result.entityType === 'record')
    .map((result) => result.label)
    .sort()
}

/**
 * CLI-BACKUP-RESTORE-010, shared by the criterion and the regression: back up a
 * SQLite install that keeps a full-text search index, restore it into empty
 * directories, start it on the next config version, and prove the migration
 * completes, the palette still finds the restored record and a new one, and the
 * index is back.
 */
async function expectRestoredInstallTakesNextConfigVersion(): Promise<void> {
  // GIVEN: Atelier Marceau on SQLite with one searchable table — so the
  // engine keeps a full-text search index for `clients` — holding a client
  // the palette finds before the backup (positive control)
  const project = await writeSearchProject()
  const archivePath = join(project.scratch, 'atelier-search.tar.gz')
  const target = await emptyTarget(project.scratch, 'restored-search')
  let restored: CliServerResult | undefined
  try {
    const server = await boot(project, adminEnv)
    try {
      const api = await signedIn(server.url)
      try {
        const created = await api.post('/api/tables/clients/records', {
          data: { fields: { name: 'Boulangerie Marceau' } },
        })
        expect(created.status()).toBe(201)
        expect(await paletteRecordLabels(api, 'boulang')).toEqual(['Boulangerie Marceau'])
      } finally {
        await api.dispose()
      }
      const backup = await captureCliCommand(
        'backup',
        [project.configPath, '--output', archivePath],
        { env: sqliteEnv(project.dataDir), timeout: 60_000 }
      )
      expect(backup.exitCode).toBe(0)
    } finally {
      await server.cleanup()
    }

    // AND: The archive restores into empty directories
    const restoreResult = await restore(archivePath, target)
    expect(restoreResult.exitCode).toBe(0)

    // WHEN: The operator deploys the next version of the config on the
    // restored install — `clients` gains a `city` field — and starts it, so
    // the boot runs a real schema migration on the restored database
    await writeFile(target.configPath, SEARCH_APP_YAML_NEXT_VERSION)
    restored = await boot(target)

    // THEN: The server boots (the migration completes) and the restored
    // client is still found by the palette, by word prefix
    const api = await signedIn(restored.url)
    try {
      expect(await paletteRecordLabels(api, 'boulang')).toEqual(['Boulangerie Marceau'])

      // AND: The new field takes writes, and a client written after the
      // restore is searchable at once — the index follows writes again
      const added = await api.post('/api/tables/clients/records', {
        data: { fields: { name: 'Fromagerie Vasseur', city: 'Lyon' } },
      })
      expect(added.status()).toBe(201)
      expect(await paletteRecordLabels(api, 'fromag')).toEqual(['Fromagerie Vasseur'])
    } finally {
      await api.dispose()
    }

    // AND: The search index for `clients` is back on the restored
    // database — the full-text table and the triggers that keep it fresh
    const db = new Database(join(target.dataDir, 'database.db'), { readonly: true })
    try {
      const objects = db
        .query(
          "SELECT type, name FROM sqlite_master WHERE name IN ('fts__clients', 'fts__clients_ai', 'fts__clients_ad', 'fts__clients_au') ORDER BY name"
        )
        .all()
      expect(objects).toEqual([
        { type: 'table', name: 'fts__clients' },
        { type: 'trigger', name: 'fts__clients_ad' },
        { type: 'trigger', name: 'fts__clients_ai' },
        { type: 'trigger', name: 'fts__clients_au' },
      ])
    } finally {
      db.close()
    }
  } finally {
    await restored?.cleanup()
    await rm(project.scratch, { recursive: true, force: true })
  }
}

// ─── A monorepo app reading a brand kit it lists as a shared folder ──────────

/** The brand kit's design tokens, read by the crm app. */
const SHARED_DESIGN_YAML = "colors:\n  primary: '#1d4ed8'\n  accent: '#f59e0b'\n"

/** A secret held in the brand kit's own `.env`, which no backup may carry. */
const SHARED_KIT_SECRET = 'kit-figma-token-5d2c8e'

/**
 * `atelier-suite/` with a brand kit (design tokens, a `.env`, a file nobody
 * reads) and `apps/crm/`, which lists the kit and reads its design, plus a
 * data directory, under a fresh temp folder resolved to its real path.
 */
async function writeSharedBackupMonorepo(): Promise<Project & { readonly root: string }> {
  const scratch = await realpath(await mkdtemp(join(tmpdir(), 'sovrium-backup-shared-')))
  const root = join(scratch, 'atelier-suite')
  const projectDir = join(root, 'apps', 'crm')
  const dataDir = join(scratch, 'data')
  await mkdir(join(root, 'brand-kit'), { recursive: true })
  await mkdir(projectDir, { recursive: true })
  await mkdir(dataDir, { recursive: true })
  await writeFile(join(root, 'brand-kit', 'design.yaml'), SHARED_DESIGN_YAML)
  await writeFile(join(root, 'brand-kit', 'unused.yaml'), '- name: archived-palette\n')
  await writeFile(join(root, 'brand-kit', '.env'), `FIGMA_TOKEN=${SHARED_KIT_SECRET}\n`)
  await writeFile(
    join(projectDir, 'app.yaml'),
    [
      'name: crm',
      'sharedFolders:',
      '  - ../../brand-kit',
      'design:',
      '  $ref: ../../brand-kit/design.yaml',
      '',
    ].join('\n')
  )
  const project = { scratch, projectDir, configPath: join(projectDir, 'app.yaml'), dataDir, root }
  // A backup reads the app's database, so the app is started once to create it.
  const server = await boot(project)
  await server.cleanup()
  return project
}

// ─── Cross-dialect restore: a SQLite backup into an empty PostgreSQL ──────────

/** Boot a restored project on PostgreSQL, with its data directory for the key and uploads. */
async function bootOnPostgres(
  project: Project,
  databaseUrl: string,
  env: Record<string, string> = {}
): Promise<CliServerResult> {
  return boot(project, { DATABASE_URL: databaseUrl, ...env })
}

/** The ids of a table's rows, as text, sorted — comparable across the two engines. */
function sqliteIds(databasePath: string, table: string): readonly string[] {
  const db = new Database(databasePath, { readonly: true })
  try {
    return db
      .query(`SELECT CAST(id AS TEXT) AS id FROM "${table}" ORDER BY 1`)
      .all()
      .map((row) => (row as { readonly id: string }).id)
  } finally {
    db.close()
  }
}

async function postgresIds(databaseUrl: string, table: string): Promise<readonly string[]> {
  const rows = await pgRows<{ readonly id: string }>(
    databaseUrl,
    // `COLLATE "C"`: PostgreSQL otherwise sorts by the database locale, while
    // SQLite's default collation compares bytes — the same ids, ordered apart.
    `SELECT id::text AS id FROM ${table} ORDER BY id::text COLLATE "C"`
  )
  return rows.map((row) => row.id)
}

/** The Atelier Marceau backup the cross-dialect criteria restore, with what it held. */
interface AtelierBackup {
  readonly project: Project
  readonly archivePath: string
  readonly populated: Populated
  readonly clients: readonly { readonly id: string; readonly name: unknown }[]
}

/**
 * Back up Atelier Marceau on SQLite after `populate` gave it a client, an
 * invoice, a stored bank credential and an automation run. The server is
 * stopped on return, so the source database file can be read.
 */
async function backUpAtelier(mock: MockServer): Promise<AtelierBackup> {
  const project = await writeProject(mock)
  const archivePath = join(project.scratch, 'atelier-to-postgres.tar.gz')
  const server = await boot(project, adminEnv)
  try {
    const populated = await populate(server, mock)
    const api = await signedIn(server.url)
    const clients = await (async () => {
      try {
        const listing = await api.get('/api/tables/clients/records')
        const { records } = (await listing.json()) as {
          readonly records: readonly {
            readonly id: string
            readonly fields: Readonly<Record<string, unknown>>
          }[]
        }
        return records.map((record) => ({ id: record.id, name: record.fields['name'] }))
      } finally {
        await api.dispose()
      }
    })()
    const backup = await captureCliCommand(
      'backup',
      [project.configPath, '--output', archivePath],
      { env: sqliteEnv(project.dataDir), timeout: 60_000 }
    )
    expect(backup.exitCode).toBe(0)
    return { project, archivePath, populated, clients }
  } finally {
    await server.cleanup()
  }
}

/**
 * A bakery's order book: one field of every type whose SQLite storage differs
 * from its PostgreSQL one (0/1 booleans, text dates and instants, numeric
 * affinity, JSON and lists as text, durations as seconds), plus an autonumber.
 */
const ORDERS_APP_YAML = [
  'name: atelier-marceau',
  'auth:',
  '  strategies:',
  '    - type: emailAndPassword',
  'tables:',
  '  - id: 1',
  '    name: orders',
  '    fields:',
  '      - id: 1',
  '        name: customer',
  '        type: single-line-text',
  '      - id: 2',
  '        name: paid',
  '        type: checkbox',
  '      - id: 3',
  '        name: delivery_date',
  '        type: date',
  '      - id: 4',
  '        name: picked_up_at',
  '        type: datetime',
  '      - id: 5',
  '        name: amount',
  '        type: decimal',
  '      - id: 6',
  '        name: tags',
  '        type: multi-select',
  '        options: [gluten-free, express, gift]',
  '      - id: 7',
  '        name: details',
  '        type: json',
  '      - id: 8',
  '        name: prep_time',
  '        type: duration',
  '      - id: 9',
  '        name: notes',
  '        type: long-text',
  '      - id: 10',
  '        name: stage',
  '        type: single-select',
  '        options: [ordered, baked, delivered]',
  '      - id: 11',
  '        name: order_number',
  '        type: autonumber',
  '    permissions:',
  '      read: [admin]',
  '      create: [admin]',
  '      update: [admin]',
  '      delete: [admin]',
  '',
].join('\n')

/** Fields of the wedding order the typed-value criterion carries across. */
const WEDDING_ORDER = {
  customer: 'Mariage Vasseur-Lemoine',
  paid: true,
  delivery_date: '2026-11-14',
  picked_up_at: '2026-11-14T07:45:00.000Z',
  amount: '1284.60',
  tags: ['gluten-free', 'gift'],
  details: {
    tiers: 3,
    fragile: true,
    contact: { name: 'Inès Lemoine', phone: '+33 6 39 98 56 78' },
  },
  prep_time: 5400,
  notes: 'Livrer par la porte de service.\nSonner deux fois.',
  stage: 'baked',
} as const

/** Write a project holding {@link ORDERS_APP_YAML}. */
async function writeOrdersProject(): Promise<Project> {
  const scratch = await mkdtemp(join(tmpdir(), 'sovrium-backup-orders-'))
  const projectDir = join(scratch, 'project')
  const dataDir = join(scratch, 'data')
  await mkdir(projectDir, { recursive: true })
  await mkdir(dataDir, { recursive: true })
  await writeFile(join(projectDir, 'app.yaml'), ORDERS_APP_YAML)
  return { scratch, projectDir, configPath: join(projectDir, 'app.yaml'), dataDir }
}

/** One order as the records API answers it. */
interface OrderRecord {
  readonly id: string
  readonly fields: Readonly<Record<string, unknown>>
}

async function createOrder(
  api: APIRequestContext,
  fields: Readonly<Record<string, unknown>>
): Promise<OrderRecord> {
  const created = await api.post('/api/tables/orders/records', { data: { fields } })
  expect(created.status()).toBe(201)
  return (await created.json()) as OrderRecord
}

async function listOrderIds(api: APIRequestContext): Promise<readonly string[]> {
  const listing = await api.get('/api/tables/orders/records')
  expect(listing.status()).toBe(200)
  const { records } = (await listing.json()) as { readonly records: readonly OrderRecord[] }
  return records.map((record) => record.id).sort()
}

/** Back up a project on SQLite with the CLI, its server already stopped or still running. */
async function backUp(project: Project, archivePath: string): Promise<void> {
  const backup = await captureCliCommand('backup', [project.configPath, '--output', archivePath], {
    env: sqliteEnv(project.dataDir),
    timeout: 60_000,
  })
  expect(backup.exitCode).toBe(0)
}

/**
 * Rewrite the SQLite database inside a real backup with `statement`, and
 * re-record its size and sha256 in the manifest — a genuine archive whose
 * checksums hold, carrying a row the copy into PostgreSQL cannot convert.
 */
async function rewriteArchivedDatabase(
  archivePath: string,
  scratch: string,
  statement: string
): Promise<string> {
  const entries = await readArchive(archivePath)
  const manifest = manifestOf(entries)
  const databasePath = join(scratch, `rewritten-${Date.now()}.db`)
  await writeFile(databasePath, entries.get('database/database.db') ?? new Uint8Array())
  const db = new Database(databasePath)
  db.run('PRAGMA journal_mode = DELETE')
  db.run(statement)
  db.close()
  const bytes = new Uint8Array(await readFile(databasePath))
  const rewrittenManifest: BackupManifest = {
    ...manifest,
    files: manifest.files.map((file) =>
      file.path === 'database/database.db'
        ? { path: file.path, size: bytes.byteLength, sha256: sha256(bytes) }
        : file
    ),
  }
  const rewrittenPath = join(scratch, `rewritten-${Date.now()}.tar.gz`)
  const files: Record<string, Uint8Array | string> = Object.fromEntries(entries)
  await Bun.Archive.write(
    rewrittenPath,
    {
      ...files,
      'database/database.db': bytes,
      'manifest.json': JSON.stringify(rewrittenManifest, null, 2),
    },
    { compress: 'gzip' }
  )
  return rewrittenPath
}

/** The frozen SQLite migration tree a v0.22.2 install was created with. */
const V0_22_2_SQLITE = join(
  process.cwd(),
  'src/infrastructure/database/drizzle/__fixtures__/v0.22.2/sqlite'
)

/**
 * A SQLite database exactly as a v0.22.2 install left it — the released
 * migration files applied the way that release's migrator applied them, with
 * its three-column journal — holding Claire's account as that release stored
 * it: no `issuer` on the account, a column later engines added and backfilled.
 */
async function v0222SqliteBytes(scratch: string): Promise<Uint8Array> {
  const path = join(scratch, `v0.22.2-${Date.now()}.db`)
  const db = new Database(path, { create: true })
  db.run('PRAGMA foreign_keys = ON')
  db.run(
    'CREATE TABLE IF NOT EXISTS `__drizzle_migrations` (id SERIAL PRIMARY KEY, hash text NOT NULL, created_at numeric)'
  )
  const journal = JSON.parse(
    await readFile(join(V0_22_2_SQLITE, 'meta', '_journal.json'), 'utf8')
  ) as { readonly entries: readonly { readonly tag: string; readonly when: number }[] }
  for (const entry of journal.entries) {
    const text = await readFile(join(V0_22_2_SQLITE, `${entry.tag}.sql`), 'utf8')
    for (const statement of text.split('--> statement-breakpoint')) {
      if (statement.trim().length > 0) db.run(statement)
    }
    db.query('INSERT INTO `__drizzle_migrations` (hash, created_at) VALUES (?, ?)').run(
      sha256(Buffer.from(text, 'utf8')),
      entry.when
    )
  }
  db.run(
    `INSERT INTO auth_user (id, name, email, email_verified, created_at, updated_at, role)
     VALUES ('usr_claire_marceau', 'Claire Marceau', '${ADMIN_EMAIL}', 1, 1759680000000, 1759680000000, 'admin')`
  )
  db.run(
    `INSERT INTO auth_account (id, account_id, provider_id, user_id, password, created_at, updated_at)
     VALUES ('acc_claire_marceau', 'usr_claire_marceau', 'credential', 'usr_claire_marceau',
             'b7c1a0e4d2f3:9d1e8c7b6a5f4e3d2c1b0a9f8e7d6c5b', 1759680000000, 1759680000000)`
  )
  db.close()
  return new Uint8Array(await readFile(path))
}

/**
 * A SQLite install with one searchable client, backed up with the CLI — the
 * smallest genuine archive the cross-dialect cleanup criteria restore.
 */
async function backUpSearchInstall(): Promise<{
  readonly project: Project
  readonly archivePath: string
}> {
  const project = await writeSearchProject()
  const archivePath = join(project.scratch, 'atelier-search.tar.gz')
  const server = await boot(project, adminEnv)
  try {
    const api = await signedIn(server.url)
    try {
      const created = await api.post('/api/tables/clients/records', {
        data: { fields: { name: 'Boulangerie Marceau' } },
      })
      expect(created.status()).toBe(201)
    } finally {
      await api.dispose()
    }
  } finally {
    await server.cleanup()
  }
  await backUp(project, archivePath)
  return { project, archivePath }
}

/** Whether a schema exists in a PostgreSQL database. */
async function schemaExists(databaseUrl: string, schema: string): Promise<boolean> {
  const rows = await pgRows<{ readonly present: boolean }>(
    databaseUrl,
    `SELECT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = '${schema}') AS present`
  )
  return rows[0]?.present ?? false
}

/** Poll until `probe` holds or the deadline passes; whether it held. */
async function eventually(probe: () => Promise<boolean>, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await probe()) return true
    await new Promise((resolveWait) => setTimeout(resolveWait, 50))
  }
  return false
}

/** CLI-BACKUP-RESTORE-012, shared by the criterion and the regression. */
async function expectSystemTablesKeepTheirIdsOnPostgres(mockServer: MockServer): Promise<void> {
  // GIVEN: Atelier Marceau backed up on SQLite, its system tables holding
  // Claire's account and sessions, the bank credential, the sync run and
  // its steps, the activity of the client she created, and the invoice's
  // file record — each one non-empty (positive control)
  const { project, archivePath } = await backUpAtelier(mockServer)
  const source = join(project.dataDir, 'database.db')
  const tables = [
    ['auth_user', 'auth."user"'],
    ['auth_account', 'auth.account'],
    ['auth_session', 'auth.session'],
    ['system_connection_tokens', 'system.connection_tokens'],
    ['system_automation_runs', 'system.automation_runs'],
    ['system_automation_run_steps', 'system.automation_run_steps'],
    ['system_activity_logs', 'system.activity_logs'],
    ['system_file_storage_metadata', 'system.file_storage_metadata'],
  ] as const
  const expected = tables.map(([sqliteTable]) => ({
    table: sqliteTable,
    ids: sqliteIds(source, sqliteTable),
  }))
  for (const { table, ids } of expected) {
    expect(ids.length, `${table} holds rows before the backup`).toBeGreaterThan(0)
  }
  const databaseUrl = await createEmptyDatabase()
  const target = await emptyTarget(project.scratch, 'system-tables')
  try {
    // WHEN: The backup is restored into an empty PostgreSQL database
    const result = await restoreIntoPostgres(archivePath, target, databaseUrl)
    expect(result.exitCode).toBe(0)

    // THEN: Every one of those tables holds the same rows, under the same
    // ids, in its PostgreSQL schema
    const actual = await Promise.all(
      tables.map(async ([sqliteTable, postgresTable]) => ({
        table: sqliteTable,
        ids: await postgresIds(databaseUrl, postgresTable),
      }))
    )
    expect(actual).toEqual(expected)
  } finally {
    await dropReleasedBaseline(databaseUrl)
    await rm(project.scratch, { recursive: true, force: true })
  }
}

/** CLI-BACKUP-RESTORE-013, shared by the criterion and the regression. */
async function expectFieldValuesSurviveOnPostgres(): Promise<void> {
  // GIVEN: The bakery's order book on SQLite, holding a wedding order with
  // a value in every field whose SQLite storage differs from PostgreSQL's
  const project = await writeOrdersProject()
  const archivePath = join(project.scratch, 'orders.tar.gz')
  const target = await emptyTarget(project.scratch, 'orders-on-postgres')
  const databaseUrl = await createEmptyDatabase()
  let restored: CliServerResult | undefined
  try {
    const server = await boot(project, adminEnv)
    const before = await (async (): Promise<OrderRecord> => {
      try {
        const api = await signedIn(server.url)
        try {
          const { id } = await createOrder(api, WEDDING_ORDER)
          const read = await api.get(`/api/tables/orders/records/${id}`)
          expect(read.status()).toBe(200)
          return (await read.json()) as OrderRecord
        } finally {
          await api.dispose()
        }
      } finally {
        await server.cleanup()
      }
    })()
    // Positive control: SQLite answers the values it was given
    expect(before.fields).toMatchObject({
      paid: true,
      delivery_date: '2026-11-14',
      picked_up_at: '2026-11-14T07:45:00.000Z',
      tags: ['gluten-free', 'gift'],
      details: WEDDING_ORDER.details,
      prep_time: 5400,
      notes: WEDDING_ORDER.notes,
      stage: 'baked',
      order_number: 1,
    })
    expect(Number(before.fields['amount'])).toBe(1284.6)
    await backUp(project, archivePath)

    // WHEN: The backup is restored into an empty PostgreSQL database and
    // the order book starts there
    const result = await restoreIntoPostgres(archivePath, target, databaseUrl)
    expect(result.exitCode).toBe(0)
    restored = await bootOnPostgres(target, databaseUrl)

    // THEN: The order is served under its id with every value it had on SQLite
    const api = await signedIn(restored.url)
    try {
      const read = await api.get(`/api/tables/orders/records/${before.id}`)
      expect(read.status()).toBe(200)
      const after = (await read.json()) as OrderRecord
      expect(after.id).toBe(before.id)
      expect(after.fields).toEqual(before.fields)
    } finally {
      await api.dispose()
    }
    // AND: The duration is stored as a whole number of seconds, as on SQLite
    expect(
      await pgRows(
        databaseUrl,
        `SELECT prep_time AS seconds FROM public.orders WHERE id = ${Number(before.id)}`
      )
    ).toEqual([{ seconds: 5400 }])
  } finally {
    await restored?.cleanup()
    await dropReleasedBaseline(databaseUrl)
    await rm(project.scratch, { recursive: true, force: true })
  }
}

/** CLI-BACKUP-RESTORE-014, shared by the criterion and the regression. */
async function expectNumberingContinuesOnPostgres(): Promise<void> {
  // GIVEN: The order book on SQLite issued orders 1, 2 and 3; order 2 was
  // deleted (it stays in the trash) and order 3 was deleted for good, so
  // the highest id ever issued (3) is above the highest id still stored (2)
  const project = await writeOrdersProject()
  const archivePath = join(project.scratch, 'orders-numbering.tar.gz')
  const target = await emptyTarget(project.scratch, 'numbering-on-postgres')
  const databaseUrl = await createEmptyDatabase()
  let restored: CliServerResult | undefined
  try {
    const server = await boot(project, adminEnv)
    try {
      const api = await signedIn(server.url)
      try {
        const issued = [
          await createOrder(api, { customer: 'Boulangerie Marceau' }),
          await createOrder(api, { customer: 'Fromagerie Vasseur' }),
          await createOrder(api, { customer: 'Café des Halles' }),
        ]
        expect(issued.map((order) => order.id)).toEqual(['1', '2', '3'])
        expect(issued.map((order) => order.fields['order_number'])).toEqual([1, 2, 3])
        expect((await api.delete('/api/tables/orders/records/2')).status()).toBe(204)
        expect((await api.delete('/api/tables/orders/records/3?permanent=true')).status()).toBe(200)
        // Positive control: only order 1 is listed on SQLite
        expect(await listOrderIds(api)).toEqual(['1'])
      } finally {
        await api.dispose()
      }
    } finally {
      await server.cleanup()
    }
    await backUp(project, archivePath)

    // WHEN: The backup is restored into an empty PostgreSQL database, the
    // order book starts there, and the bakery takes a new order
    const result = await restoreIntoPostgres(archivePath, target, databaseUrl)
    expect(result.exitCode).toBe(0)
    restored = await bootOnPostgres(target, databaseUrl)
    const api = await signedIn(restored.url)
    try {
      const next = await createOrder(api, { customer: 'Épicerie Lemoine' })

      // THEN: The new order takes id 4 — never 1, which a fresh sequence
      // would issue, nor 3, which once belonged to a deleted order
      expect(next.id).toBe('4')
      // AND: Its order number continues after the highest one stored
      expect(next.fields['order_number']).toBe(3)
      // AND: The order deleted before the backup is still deleted
      expect(await listOrderIds(api)).toEqual(['1', '4'])
    } finally {
      await api.dispose()
    }
  } finally {
    await restored?.cleanup()
    await dropReleasedBaseline(databaseUrl)
    await rm(project.scratch, { recursive: true, force: true })
  }
}

/** CLI-BACKUP-RESTORE-015, shared by the criterion and the regression. */
async function expectPaletteFindsRecordsOnPostgres(): Promise<void> {
  // GIVEN: Atelier Marceau on SQLite with a searchable `clients` table,
  // holding a client the palette finds before the backup (positive control)
  const project = await writeSearchProject()
  const archivePath = join(project.scratch, 'atelier-search-to-postgres.tar.gz')
  const target = await emptyTarget(project.scratch, 'search-on-postgres')
  const databaseUrl = await createEmptyDatabase()
  let restored: CliServerResult | undefined
  try {
    const server = await boot(project, adminEnv)
    try {
      const api = await signedIn(server.url)
      try {
        const created = await api.post('/api/tables/clients/records', {
          data: { fields: { name: 'Boulangerie Marceau' } },
        })
        expect(created.status()).toBe(201)
        expect(await paletteRecordLabels(api, 'boulang')).toEqual(['Boulangerie Marceau'])
      } finally {
        await api.dispose()
      }
    } finally {
      await server.cleanup()
    }
    await backUp(project, archivePath)

    // WHEN: The backup is restored into an empty PostgreSQL database and
    // the app starts there
    const result = await restoreIntoPostgres(archivePath, target, databaseUrl)
    expect(result.exitCode).toBe(0)
    restored = await bootOnPostgres(target, databaseUrl)

    // THEN: The palette finds the restored client by word prefix
    const api = await signedIn(restored.url)
    try {
      expect(await paletteRecordLabels(api, 'boulang')).toEqual(['Boulangerie Marceau'])
      // AND: A client added afterwards is found too, beside it
      const added = await api.post('/api/tables/clients/records', {
        data: { fields: { name: 'Boulangerie Vasseur' } },
      })
      expect(added.status()).toBe(201)
      expect(await paletteRecordLabels(api, 'boulang')).toEqual([
        'Boulangerie Marceau',
        'Boulangerie Vasseur',
      ])
    } finally {
      await api.dispose()
    }
  } finally {
    await restored?.cleanup()
    await dropReleasedBaseline(databaseUrl)
    await rm(project.scratch, { recursive: true, force: true })
  }
}

/** CLI-BACKUP-RESTORE-016, shared by the criterion and the regression. */
async function expectNonEmptyPostgresRefused(): Promise<void> {
  // GIVEN: A SQLite backup of Atelier Marceau, and a PostgreSQL database
  // that already holds another application's table and one of its rows
  const scratch = await mkdtemp(join(tmpdir(), 'sovrium-backup-occupied-'))
  const archivePath = await craftArchive(scratch, {
    engineVersion: ENGINE_VERSION,
    entries: await craftedEntries(scratch),
  })
  const databaseUrl = await createEmptyDatabase()
  await pgRows(
    databaseUrl,
    'CREATE TABLE public.legacy_invoices (id integer PRIMARY KEY, total numeric)'
  )
  await pgRows(databaseUrl, 'INSERT INTO public.legacy_invoices VALUES (412, 1284.60)')
  const target = await emptyTarget(scratch, 'occupied')
  try {
    // WHEN: The operator restores into it, even forcing
    const result = await restoreIntoPostgres(archivePath, target, databaseUrl, {
      args: ['--force'],
    })

    // THEN: The restore refuses, says what it found, and that nothing was restored
    expect(result.exitCode).toBe(1)
    expect(result.stderr).toMatch(
      /^Error: DATABASE_URL names a PostgreSQL database that is not empty \(it holds 1 table, among them public\.legacy_invoices\) — nothing was restored\.$/m
    )
    // AND: The guidance points at an empty database and says --force does not apply
    expect(result.stderr).toContain('empty database')
    expect(result.stderr).toContain('--force')
    // AND: The database is untouched: still the one table, still its row
    expect(await userRelationCount(databaseUrl)).toBe(1)
    expect(await pgRows(databaseUrl, 'SELECT id FROM public.legacy_invoices')).toEqual([
      { id: 412 },
    ])
    // AND: No key, config file or upload was written
    expect(await listTree(target.dataDir)).toEqual([])
    expect(await listTree(target.projectDir)).toEqual([])
  } finally {
    await dropReleasedBaseline(databaseUrl)
    await rm(scratch, { recursive: true, force: true })
  }
}

/** CLI-BACKUP-RESTORE-017, shared by the criterion and the regression. */
async function expectFailedCopyLeavesPostgresEmpty(): Promise<void> {
  // GIVEN: A genuine SQLite backup of the order book whose wedding order's
  // `details` holds text that is not JSON — SQLite stores it, PostgreSQL's
  // JSON column cannot — with the archive's checksums re-recorded, so the
  // archive passes every check and the copy itself is what fails
  const project = await writeOrdersProject()
  const archivePath = join(project.scratch, 'orders-damaged-row.tar.gz')
  const target = await emptyTarget(project.scratch, 'failed-copy')
  const databaseUrl = await createEmptyDatabase()
  try {
    const server = await boot(project, adminEnv)
    try {
      const api = await signedIn(server.url)
      try {
        await createOrder(api, { customer: 'Boulangerie Marceau', paid: true })
        await createOrder(api, WEDDING_ORDER)
      } finally {
        await api.dispose()
      }
    } finally {
      await server.cleanup()
    }
    await backUp(project, archivePath)
    const damaged = await rewriteArchivedDatabase(
      archivePath,
      project.scratch,
      "UPDATE orders SET details = 'tiers: 3, fragile' WHERE id = 2"
    )
    expect(await userRelationCount(databaseUrl)).toBe(0)

    // WHEN: The operator restores it into an empty PostgreSQL database
    const result = await restoreIntoPostgres(damaged, target, databaseUrl)

    // THEN: The restore fails and names the table, the column and the row
    expect(result.exitCode).toBe(1)
    expect(result.stderr).toMatch(/^Error: .*orders.*$/m)
    expect(result.stderr).toContain('details')
    expect(result.stderr).toMatch(/\b2\b/)
    // AND: The PostgreSQL database is empty again — no schema, table or
    // sequence left behind, so the operator can fix the row and retry
    expect(await userRelationCount(databaseUrl)).toBe(0)
    // AND: No key, config file or upload was written
    expect(await listTree(target.dataDir)).toEqual([])
    expect(await listTree(target.projectDir)).toEqual([])
  } finally {
    await dropReleasedBaseline(databaseUrl)
    await rm(project.scratch, { recursive: true, force: true })
  }
}

/** CLI-BACKUP-RESTORE-018, shared by the criterion and the regression. */
async function expectOlderBackupBroughtForwardIntoPostgres(): Promise<void> {
  // GIVEN: A backup taken by Sovrium v0.22.2, whose SQLite database holds
  // Claire's password account as that release stored it — before engines
  // gained the account `issuer` and backfilled it to `local:credential`
  const scratch = await mkdtemp(join(tmpdir(), 'sovrium-backup-older-'))
  const archivePath = await craftArchive(scratch, {
    engineVersion: '0.22.2',
    entries: {
      'database/database.db': await v0222SqliteBytes(scratch),
      'encryption-key': Buffer.from(`${'ab'.repeat(32)}\n`),
      'project/app.yaml': Buffer.from(
        'name: atelier-marceau\nauth:\n  strategies:\n    - type: emailAndPassword\n'
      ),
    },
  })
  const databaseUrl = await createEmptyDatabase()
  const target = await emptyTarget(scratch, 'older-on-postgres')
  try {
    // WHEN: The operator restores it into an empty PostgreSQL database
    const result = await restoreIntoPostgres(archivePath, target, databaseUrl)

    // THEN: The restore succeeds
    expect(result.stderr).not.toMatch(/^Error:/m)
    expect(result.exitCode).toBe(0)
    // AND: Claire's account arrives under its id
    expect(
      await pgRows(databaseUrl, 'SELECT id, email, role FROM auth."user" ORDER BY id')
    ).toEqual([{ id: 'usr_claire_marceau', email: ADMIN_EMAIL, role: 'admin' }])
    // AND: Her credential arrives brought forward: the issuer an older
    // engine never wrote is the one the current engine backfills
    expect(
      await pgRows(
        databaseUrl,
        'SELECT id, user_id, provider_id, issuer FROM auth.account ORDER BY id'
      )
    ).toEqual([
      {
        id: 'acc_claire_marceau',
        user_id: 'usr_claire_marceau',
        provider_id: 'credential',
        issuer: 'local:credential',
      },
    ])
  } finally {
    await dropReleasedBaseline(databaseUrl)
    await rm(scratch, { recursive: true, force: true })
  }
}

/** CLI-BACKUP-RESTORE-011, shared by the criterion and the regression. */
async function expectRoundTripOntoPostgres(mockServer: MockServer): Promise<void> {
  // GIVEN: Atelier Marceau on SQLite, backed up after it stored a client,
  // an uploaded invoice and a bank credential encrypted under its own key
  const { project, archivePath, populated, clients } = await backUpAtelier(mockServer)
  expect(clients).toEqual([{ id: expect.any(String), name: 'Boulangerie Marceau' }])
  // AND: An empty PostgreSQL database — only the `vector` extension the
  // host installed, no table, view or sequence (positive control)
  const databaseUrl = await createEmptyDatabase()
  expect(await userRelationCount(databaseUrl)).toBe(0)
  const target = await emptyTarget(project.scratch, 'on-postgres')
  let restored: CliServerResult | undefined
  try {
    // WHEN: The operator restores the backup with DATABASE_URL naming it
    const result = await restoreIntoPostgres(archivePath, target, databaseUrl)

    // THEN: The restore succeeds and its summary names the move
    expect(result.stderr).not.toMatch(/^Error:/m)
    expect(result.exitCode).toBe(0)
    expect(result.stdout).toMatch(/^\s*Database: SQLite backup → PostgreSQL$/m)
    // AND: The uploads go where a PostgreSQL server with no storage
    // setting keeps them — the database — and the summary says so
    expect(result.stdout).toMatch(/^\s*Storage: 1 file \(PostgreSQL database\)$/m)
    // AND: The data directory receives the key alone: no SQLite database
    // file, because the rows now live in PostgreSQL, and no `storage/`
    // folder, because the uploads do too
    expect(await listTree(target.dataDir)).toEqual(['encryption-key'])
    expect(await listTree(target.projectDir)).toEqual(['app.yaml', 'config/tables.yaml'])

    // WHEN: The restored config starts on PostgreSQL
    restored = await bootOnPostgres(target, databaseUrl)

    // THEN: Claire signs in with the password she had on SQLite
    const api = await signedIn(restored.url)
    try {
      // AND: The client is served under the id it had
      const listing = await api.get('/api/tables/clients/records')
      const { records } = (await listing.json()) as {
        readonly records: readonly {
          readonly id: string
          readonly fields: Readonly<Record<string, unknown>>
        }[]
      }
      expect(records.map((record) => ({ id: record.id, name: record.fields['name'] }))).toEqual(
        clients
      )
      // AND: The uploaded invoice downloads byte for byte
      const download = await api.get(`/api/buckets/invoices/files/${populated.fileKey}`)
      expect(download.status()).toBe(200)
      expect(Buffer.from(await download.body())).toEqual(INVOICE_BYTES)
      // AND: The stored credential decrypts: the provider receives the
      // same bearer token it issued before the backup
      expect(await syncInvoices(api, mockServer)).toBe(populated.bearer)
    } finally {
      await api.dispose()
    }
  } finally {
    await restored?.cleanup()
    await dropReleasedBaseline(databaseUrl)
    await rm(project.scratch, { recursive: true, force: true })
  }
}

/** CLI-BACKUP-RESTORE-019, shared by the criterion and the regression. */
async function expectFailedBuildKeepsHostSchema(): Promise<void> {
  // GIVEN: A SQLite backup of Atelier Marceau, and a PostgreSQL database
  // that counts as empty — no table, view or sequence — but where the host
  // already created an `auth` schema holding a function of its own, and a
  // composite type `auth."user"` that the engine's migrations cannot
  // create a table over, so the PostgreSQL schema build fails part-way
  const { project, archivePath } = await backUpSearchInstall()
  const databaseUrl = await createEmptyDatabase()
  await pgRows(databaseUrl, 'CREATE SCHEMA auth')
  await pgRows(
    databaseUrl,
    "CREATE FUNCTION auth.host_uid() RETURNS text LANGUAGE sql AS $$ SELECT 'host-owned'::text $$"
  )
  await pgRows(databaseUrl, 'CREATE TYPE auth."user" AS (reserved_by_host text)')
  expect(await userRelationCount(databaseUrl)).toBe(0)
  const target = await emptyTarget(project.scratch, 'host-schema')
  try {
    // WHEN: The operator restores the backup into it
    const result = await restoreIntoPostgres(archivePath, target, databaseUrl)

    // THEN: The restore fails at the PostgreSQL schema build
    expect(result.exitCode).toBe(1)
    expect(result.stderr).toMatch(/^Error: .*PostgreSQL schema.* — nothing was restored\.$/m)
    // AND: The host's schema, function and type are all still there
    expect(await schemaExists(databaseUrl, 'auth')).toBe(true)
    expect(await pgRows(databaseUrl, 'SELECT auth.host_uid() AS uid')).toEqual([
      { uid: 'host-owned' },
    ])
    expect(
      await pgRows(databaseUrl, `SELECT to_regtype('auth."user"') IS NOT NULL AS present`)
    ).toEqual([{ present: true }])
    // AND: What the restore created is gone: the database is empty again
    expect(await schemaExists(databaseUrl, 'system')).toBe(false)
    expect(await schemaExists(databaseUrl, 'drizzle')).toBe(false)
    expect(await userRelationCount(databaseUrl)).toBe(0)
  } finally {
    await dropReleasedBaseline(databaseUrl)
    await rm(project.scratch, { recursive: true, force: true })
  }
}

/** CLI-BACKUP-RESTORE-020, shared by the criterion and the regression. */
async function expectCodeConfigRefused(): Promise<void> {
  // GIVEN: A SQLite backup whose config is `app.ts`, a TypeScript file
  // that leaves a mark on disk the moment anything runs it
  const scratch = await mkdtemp(join(tmpdir(), 'sovrium-backup-code-config-'))
  const marker = join(scratch, 'config-was-executed')
  const entries = await craftedEntries(scratch)
  const { ['project/app.yaml']: _yaml, ...rest } = entries
  const archivePath = await craftArchive(scratch, {
    engineVersion: ENGINE_VERSION,
    appConfig: 'project/app.ts',
    entries: {
      ...rest,
      'project/app.ts': Buffer.from(
        [
          `await Bun.write(${JSON.stringify(marker)}, 'executed')`,
          "export default { name: 'atelier-marceau' }",
          '',
        ].join('\n')
      ),
    },
  })
  const databaseUrl = await createEmptyDatabase()
  const target = await emptyTarget(scratch, 'code-config')
  try {
    // WHEN: The operator restores it with DATABASE_URL naming an empty
    // PostgreSQL database
    const result = await restoreIntoPostgres(archivePath, target, databaseUrl)

    // THEN: The restore refuses, naming the config and saying why
    expect(result.exitCode).toBe(1)
    expect(result.stderr).toMatch(
      /^Error: The backup's config project\/app\.ts is code, .*YAML or JSON.* — nothing was restored\.$/m
    )
    // AND: The guidance offers the route that runs no code
    expect(result.stderr).toContain('unset DATABASE_URL')
    // AND: Nothing in the archive ran
    await expect(stat(marker)).rejects.toThrow()
    // AND: Nothing was written: the database is still empty, and so are
    // the project and data directories
    expect(await userRelationCount(databaseUrl)).toBe(0)
    expect(await listTree(target.dataDir)).toEqual([])
    expect(await listTree(target.projectDir)).toEqual([])
  } finally {
    await dropReleasedBaseline(databaseUrl)
    await rm(scratch, { recursive: true, force: true })
  }
}

/** CLI-BACKUP-RESTORE-021, shared by the criterion and the regression. */
async function expectInterruptedRestoreCleansUp(): Promise<void> {
  // GIVEN: A SQLite backup of Atelier Marceau, an empty PostgreSQL
  // database, and a temporary directory of the restore's own, so the
  // copy of the data it extracts there can be looked for afterwards
  const { project, archivePath } = await backUpSearchInstall()
  const databaseUrl = await createEmptyDatabase()
  const target = await emptyTarget(project.scratch, 'interrupted')
  const temporary = join(project.scratch, 'tmp')
  await mkdir(temporary)
  try {
    // WHEN: The operator starts the restore and presses Ctrl-C once it has
    // started building the PostgreSQL schema
    const [command, args] = sovriumArgv(['restore', archivePath, '--data-dir', target.dataDir])
    const child = spawn(command, [...args], {
      cwd: target.projectDir,
      env: {
        ...childBaseEnv(),
        ...sqliteEnv(target.dataDir),
        DATABASE_URL: databaseUrl,
        TMPDIR: temporary,
      },
      stdio: 'pipe',
    })
    const output: string[] = []
    child.stdout.on('data', (chunk: Buffer) => output.push(chunk.toString()))
    child.stderr.on('data', (chunk: Buffer) => output.push(chunk.toString()))
    const exited = new Promise<number | null>((resolveExit) =>
      child.once('exit', (code) => resolveExit(code))
    )
    const building = await eventually(() => schemaExists(databaseUrl, 'drizzle'), 120_000)
    expect(building, `the restore began building the schema:\n${output.join('')}`).toBe(true)
    child.kill('SIGINT')
    const exitCode = await exited

    // THEN: The command stops, says it was interrupted and that nothing was restored
    expect(exitCode).toBe(130)
    expect(output.join('')).toMatch(/interrupted.* — nothing was restored\./)
    // AND: The database is empty again, so a retry is not refused
    expect(await userRelationCount(databaseUrl)).toBe(0)
    expect(await schemaExists(databaseUrl, 'drizzle')).toBe(false)
    // AND: The temporary copy of the data is gone
    expect(await listTree(temporary)).toEqual([])
    // AND: No key, config file or upload was written
    expect(await listTree(target.dataDir)).toEqual([])
    expect(await listTree(target.projectDir)).toEqual([])
  } finally {
    await dropReleasedBaseline(databaseUrl)
    await rm(project.scratch, { recursive: true, force: true })
  }
}

/** CLI-BACKUP-RESTORE-022, shared by the criterion and the regression. */
async function expectPostCommitFailureEmptiesDatabase(): Promise<void> {
  // GIVEN: A SQLite backup of Atelier Marceau, an empty PostgreSQL
  // database, and a project directory where `app.yaml` is a directory, so
  // the config file cannot be written once the rows have been copied
  const { project, archivePath } = await backUpSearchInstall()
  const databaseUrl = await createEmptyDatabase()
  const target = await emptyTarget(project.scratch, 'write-fails')
  await mkdir(join(target.projectDir, 'app.yaml'))
  await writeFile(join(target.projectDir, 'app.yaml', 'notes.txt'), 'draft')
  try {
    // WHEN: The operator restores with --force (which allows replacing an
    // existing config path)
    const failed = await restoreIntoPostgres(archivePath, target, databaseUrl, {
      args: ['--force'],
    })

    // THEN: The restore fails, naming the file it could not write
    expect(failed.exitCode).toBe(1)
    expect(failed.stderr).toMatch(/^Error: .*$/m)
    expect(failed.stderr).toContain('app.yaml')
    // AND: The advice is to run it again with --force
    expect(failed.stderr).toContain('--force')
    // AND: The database is empty again, so that advice can be followed
    expect(await userRelationCount(databaseUrl)).toBe(0)

    // WHEN: The operator removes the obstacle and follows the advice
    await rm(join(target.projectDir, 'app.yaml'), { recursive: true, force: true })
    const retried = await restoreIntoPostgres(archivePath, target, databaseUrl, {
      args: ['--force'],
    })

    // THEN: The retry succeeds
    expect(retried.stderr).not.toMatch(/^Error:/m)
    expect(retried.exitCode).toBe(0)
    expect(await pgRows(databaseUrl, 'SELECT name FROM public.clients ORDER BY id')).toEqual([
      { name: 'Boulangerie Marceau' },
    ])
  } finally {
    await dropReleasedBaseline(databaseUrl)
    await rm(project.scratch, { recursive: true, force: true })
  }
}

/**
 * Rewrite the uploads of a real backup: add `storage/` entries and drop
 * others, re-recording the manifest so every checksum still holds — a genuine
 * archive whose uploads and file records no longer match.
 */
async function rewriteArchivedUploads(
  archivePath: string,
  scratch: string,
  change: {
    readonly add?: Readonly<Record<string, Uint8Array>>
    readonly remove?: readonly string[]
  }
): Promise<string> {
  const entries = await readArchive(archivePath)
  const manifest = manifestOf(entries)
  const removed = new Set(change.remove ?? [])
  const added = Object.entries(change.add ?? {})
  const rewrittenManifest: BackupManifest = {
    ...manifest,
    files: [
      ...manifest.files.filter((file) => !removed.has(file.path)),
      ...added.map(([path, bytes]) => ({ path, size: bytes.byteLength, sha256: sha256(bytes) })),
    ],
  }
  const kept: Record<string, Uint8Array | string> = Object.fromEntries(
    [...entries].filter(([path]) => !removed.has(path))
  )
  const rewrittenPath = join(scratch, `uploads-rewritten-${Date.now()}.tar.gz`)
  await Bun.Archive.write(
    rewrittenPath,
    {
      ...kept,
      ...Object.fromEntries(added),
      'manifest.json': JSON.stringify(rewrittenManifest, null, 2),
    },
    { compress: 'gzip' }
  )
  return rewrittenPath
}

/** How many uploads the PostgreSQL database holds as bytes of its own. */
async function bytesStoredInPostgres(databaseUrl: string): Promise<number> {
  const [row] = await pgRows<{ readonly n: number }>(
    databaseUrl,
    'SELECT count(*)::int AS n FROM system.file_storage_bytea'
  )
  return row?.n ?? -1
}

/** CLI-BACKUP-RESTORE-023, shared by the criterion and the regression. */
async function expectLocalStorageUploadsOnDiskAfterPostgresRestore(
  mockServer: MockServer
): Promise<void> {
  // GIVEN: Atelier Marceau backed up on SQLite with its uploaded invoice
  const { project, archivePath, populated } = await backUpAtelier(mockServer)
  // AND: An empty PostgreSQL database, and an operator who keeps uploads in a
  // folder of her own on the new machine (STORAGE_PROVIDER=local)
  const databaseUrl = await createEmptyDatabase()
  const target = await emptyTarget(project.scratch, 'pg-local-storage')
  const uploadsDir = join(project.scratch, 'atelier-uploads')
  const localStorage = { STORAGE_PROVIDER: 'local', STORAGE_LOCAL_DIRECTORY: uploadsDir }
  let restored: CliServerResult | undefined
  try {
    // WHEN: She restores the backup into PostgreSQL with that storage setting
    const result = await restoreIntoPostgres(archivePath, target, databaseUrl, {
      env: localStorage,
    })

    // THEN: The restore succeeds, and the summary names her folder
    expect(result.stderr).not.toMatch(/^Error:/m)
    expect(result.exitCode).toBe(0)
    expect(result.stdout).toMatch(/^\s*Database: SQLite backup → PostgreSQL$/m)
    expect(result.stdout).toMatch(
      new RegExp(`^\\s*Storage: 1 file \\(${escapeRegExp(uploadsDir)}\\)$`, 'm')
    )
    // AND: No warning: the files are where her server will look for them
    expect(result.stderr).not.toMatch(/^Warning:/m)
    // AND: The invoice is on disk in that folder, under its storage key,
    // byte for byte — and not loaded into the database; beside it, the mark
    // the restore wrote for this new folder
    await expectRestoredUploadFolder(
      uploadsDir,
      [populated.fileKey],
      await archivedStoreId(archivePath)
    )
    expect(await readFile(join(uploadsDir, populated.fileKey))).toEqual(INVOICE_BYTES)
    expect(await bytesStoredInPostgres(databaseUrl)).toBe(0)
    // AND: The data directory receives the key alone
    expect(await listTree(target.dataDir)).toEqual(['encryption-key'])

    // WHEN: The restored config starts on PostgreSQL with the same storage setting
    restored = await bootOnPostgres(target, databaseUrl, localStorage)

    // THEN: The invoice downloads through the API, byte for byte
    const api = await signedIn(restored.url)
    try {
      const download = await api.get(`/api/buckets/invoices/files/${populated.fileKey}`)
      expect(download.status()).toBe(200)
      expect(Buffer.from(await download.body())).toEqual(INVOICE_BYTES)
    } finally {
      await api.dispose()
    }
  } finally {
    await restored?.cleanup()
    await dropReleasedBaseline(databaseUrl)
    await rm(project.scratch, { recursive: true, force: true })
  }
}

/** CLI-BACKUP-RESTORE-024, shared by the criterion and the regression. */
async function expectS3UploadsLandLocallyWithWarning(mockServer: MockServer): Promise<void> {
  // GIVEN: Atelier Marceau backed up on SQLite with its uploaded invoice
  const { project, archivePath, populated } = await backUpAtelier(mockServer)
  // AND: An empty PostgreSQL database, and a new machine configured to keep
  // uploads in an S3 bucket — which a restore does not upload to
  const databaseUrl = await createEmptyDatabase()
  const target = await emptyTarget(project.scratch, 'pg-s3-storage')
  const s3Storage = {
    STORAGE_PROVIDER: 's3',
    STORAGE_S3_ENDPOINT: 'https://s3.atelier-marceau.example',
    STORAGE_S3_BUCKET: 'atelier-marceau-invoices',
    STORAGE_S3_REGION: 'eu-west-3',
    STORAGE_S3_ACCESS_KEY_ID: 'test-access-key-id',
    STORAGE_S3_SECRET_ACCESS_KEY: 'test-secret-access-key',
  }
  const localFolder = join(target.dataDir, 'storage')
  try {
    // WHEN: The operator restores the backup into PostgreSQL with that setting
    const result = await restoreIntoPostgres(archivePath, target, databaseUrl, { env: s3Storage })

    // THEN: The restore succeeds, and the summary names the local folder
    expect(result.stderr).not.toMatch(/^Error:/m)
    expect(result.exitCode).toBe(0)
    expect(result.stdout).toMatch(
      new RegExp(`^\\s*Storage: 1 file \\(${escapeRegExp(localFolder)}\\)$`, 'm')
    )
    // AND: The invoice is in that folder, byte for byte, and not in the database
    expect(await listTree(localFolder)).toEqual([populated.fileKey])
    expect(await readFile(join(localFolder, populated.fileKey))).toEqual(INVOICE_BYTES)
    expect(await bytesStoredInPostgres(databaseUrl)).toBe(0)
    // AND: A warning says the bucket was not uploaded to, and what to do
    expect(result.stderr).toContain(
      `Warning: The uploads were written to ${localFolder}, not to the S3 bucket STORAGE_PROVIDER=s3 names: upload them there before 'sovrium start'.`
    )
  } finally {
    await dropReleasedBaseline(databaseUrl)
    await rm(project.scratch, { recursive: true, force: true })
  }
}

/**
 * A bank statement uploaded while a live backup was being taken: its bytes
 * reached the backup's storage folder after the backup had read the database,
 * so no file record, no upload in progress and no pending delete describes it.
 */
const UNDESCRIBED_KEY = '7f2e9c14-3a5b-4d6e-8f01-2b3c4d5e6f70-releve-bancaire-2026-09.pdf'
const UNDESCRIBED_BYTES = Buffer.from(
  'Relevé de compte — Atelier Marceau — septembre 2026\nSolde : 14 208,77 EUR\n',
  'utf8'
)

/** The summary line counting the files nothing in the backup describes. */
const UNDESCRIBED_LEFT_LINE = /^\s*Left in the backup: 1 file \(described by no file record\)$/m

/** CLI-BACKUP-RESTORE-025, shared by the criterion and the regression. */
async function expectUndescribedFileLeftInBackup(mockServer: MockServer): Promise<void> {
  // GIVEN: A genuine Atelier Marceau backup carrying, beside the invoice, a
  // bank statement that no file record, no upload in progress and no pending
  // delete of the backup describes — checksums re-recorded, so the archive
  // passes every check
  const { project, archivePath, populated } = await backUpAtelier(mockServer)
  const rewritten = await rewriteArchivedUploads(archivePath, project.scratch, {
    add: { [`storage/${UNDESCRIBED_KEY}`]: UNDESCRIBED_BYTES },
  })
  const databaseUrl = await createEmptyDatabase()
  const target = await emptyTarget(project.scratch, 'undescribed-upload')
  try {
    // WHEN: It is restored into an empty PostgreSQL database that will keep
    // the uploads itself (no STORAGE_PROVIDER)
    const result = await restoreIntoPostgres(rewritten, target, databaseUrl)

    // THEN: The restore succeeds instead of stopping on the statement
    expect(result.stderr).not.toMatch(/^Error:/m)
    expect(result.exitCode).toBe(0)
    // AND: The summary counts the invoice as restored, and the statement on a
    // line of its own, apart from uploads in progress and pending deletes
    expect(result.stdout).toMatch(/^\s*Storage: 1 file \(PostgreSQL database\)$/m)
    expect(result.stdout).toMatch(UNDESCRIBED_LEFT_LINE)
    expect(result.stdout).not.toMatch(/owed a delete or still being uploaded/)
    // AND: The statement has no file record and its bytes were not loaded; the
    // invoice's were (positive control)
    expect(await restoredFileRecords(databaseUrl, [UNDESCRIBED_KEY])).toEqual([])
    expect(await restoredFileRecords(databaseUrl, [populated.fileKey])).toEqual([
      { key: populated.fileKey, provider: 'bytea' },
    ])
    expect(await bytesStoredInPostgres(databaseUrl)).toBe(1)
    // AND: Nothing is owed for it on the new install, which never received it
    expect(
      await pgRows(
        databaseUrl,
        `SELECT store, key FROM system.owed_object_deletes WHERE key = '${UNDESCRIBED_KEY}'`
      )
    ).toEqual([])
    // AND: Nothing the restore printed names the statement
    const printed = `${result.stdout}\n${result.stderr}`
    expect(printed).not.toContain(UNDESCRIBED_KEY)
    expect(printed).not.toContain('releve-bancaire')
  } finally {
    await dropReleasedBaseline(databaseUrl)
    await rm(project.scratch, { recursive: true, force: true })
  }
}

/** CLI-BACKUP-RESTORE-026, shared by the criterion and the regression. */
async function expectLocalRecordWithoutFileAborts(mockServer: MockServer): Promise<void> {
  // GIVEN: A genuine Atelier Marceau backup whose invoice file record is
  // there but whose `storage/` folder lost the invoice — checksums
  // re-recorded, so the archive passes every check
  const { project, archivePath, populated } = await backUpAtelier(mockServer)
  const rewritten = await rewriteArchivedUploads(archivePath, project.scratch, {
    remove: [`storage/${populated.fileKey}`],
  })
  const databaseUrl = await createEmptyDatabase()
  const target = await emptyTarget(project.scratch, 'missing-upload')
  try {
    // WHEN: It is restored into an empty PostgreSQL database that will keep
    // the uploads itself
    const result = await restoreIntoPostgres(rewritten, target, databaseUrl)

    // THEN: The restore aborts, naming the record whose file is missing —
    // never a success that later serves the invoice as missing
    expect(result.exitCode).toBe(1)
    expect(result.stderr).toMatch(/^Error: .* — nothing was restored\.$/m)
    expect(result.stderr).toContain(populated.fileKey)
    // AND: The database is empty again, and nothing was written
    expect(await userRelationCount(databaseUrl)).toBe(0)
    expect(await listTree(target.dataDir)).toEqual([])
    expect(await listTree(target.projectDir)).toEqual([])
  } finally {
    await dropReleasedBaseline(databaseUrl)
    await rm(project.scratch, { recursive: true, force: true })
  }
}

/**
 * The store a SQLite install's pending deletes were owed on: its local storage
 * folder, as the ledger names it. Any directory works; the restore must carry
 * it unchanged.
 */
const SOURCE_STORE = 'local:/srv/atelier-marceau/.sovrium/storage'

/** A quote for the shop refit, still uploading when the backup was taken. */
const IN_FLIGHT_KEY = '3c2b9a4e-5f61-4d0a-9b7e-2a1c8d6e4f10-devis-renovation-boutique.pdf'
const IN_FLIGHT_BYTES = Buffer.from(
  'Devis D-2026-118\nRénovation boutique\nTotal HT : 8 450,00 EUR\n',
  'utf8'
)

/** A second upload in progress whose writer had not sent anything yet. */
const UNSENT_CLAIM_KEY = '8e4d1f2a-6b3c-4e5d-a7f8-9c0b1d2e3f40-planning-livraisons.csv'

/** Ines's payslip, uploaded, then erased with her account: its delete was still owed. */
const OWED_KEY = '5a7c3e91-2d4b-4f6a-8c1e-0b9d7f5a3c22-bulletin-paie-ines-lemoine-2026-09.pdf'
const OWED_BYTES = Buffer.from(
  'Bulletin de paie — Inès Lemoine — septembre 2026\nNet : 2 112,40 EUR\n',
  'utf8'
)

/**
 * Rewrite a real backup so it holds what an install looks like mid-flight: the
 * SQLite database gains `statements` (run one at a time) and `storage/` gains
 * `uploads`, every checksum re-recorded so the archive passes every check.
 */
async function rewriteArchivedInstall(
  archivePath: string,
  scratch: string,
  statements: readonly string[],
  uploads: Readonly<Record<string, Uint8Array>>
): Promise<string> {
  const entries = await readArchive(archivePath)
  const manifest = manifestOf(entries)
  const databasePath = join(scratch, `in-flight-${crypto.randomUUID()}.db`)
  await writeFile(databasePath, entries.get('database/database.db') ?? new Uint8Array())
  const db = new Database(databasePath)
  db.run('PRAGMA journal_mode = DELETE')
  for (const statement of statements) db.run(statement)
  db.close()
  const databaseBytes = new Uint8Array(await readFile(databasePath))
  const added = Object.entries(uploads).map(([key, bytes]) => [`storage/${key}`, bytes] as const)
  const rewrittenManifest: BackupManifest = {
    ...manifest,
    files: [
      ...manifest.files.map((file) =>
        file.path === 'database/database.db'
          ? { path: file.path, size: databaseBytes.byteLength, sha256: sha256(databaseBytes) }
          : file
      ),
      ...added.map(([path, bytes]) => ({ path, size: bytes.byteLength, sha256: sha256(bytes) })),
    ],
  }
  const rewrittenPath = join(scratch, `in-flight-${crypto.randomUUID()}.tar.gz`)
  const kept: Record<string, Uint8Array | string> = Object.fromEntries(entries)
  await Bun.Archive.write(
    rewrittenPath,
    {
      ...kept,
      ...Object.fromEntries(added),
      'database/database.db': databaseBytes,
      'manifest.json': JSON.stringify(rewrittenManifest, null, 2),
    },
    { compress: 'gzip' }
  )
  return rewrittenPath
}

/** The catalog row of an upload still in progress, as the SQLite install holds it. */
const inFlightClaimRow = (key: string, marker: string, size: number): string =>
  `INSERT INTO system_file_storage_metadata (id, key, filename, mime_type, size, storage_provider, bucket, created_at)
   VALUES ('${crypto.randomUUID()}', '${key}', '${key.slice(37)}', 'application/octet-stream', ${String(size)}, '${marker}', 'invoices', ${String(Date.now() - 60_000)})`

/** The ledger entry of a delete the SQLite install still owed on its local store. */
const owedDeleteRow = (key: string): string =>
  `INSERT INTO system_owed_object_deletes (store, key, token, created_at)
   VALUES ('${SOURCE_STORE}', '${key}', 'owed-token-ines-payslip', ${String(Date.now() - 3_600_000)})`

/** The rows of the restored file catalog among `keys`, and every claim it holds. */
async function restoredFileRecords(
  databaseUrl: string,
  keys: readonly string[]
): Promise<readonly { readonly key: string; readonly provider: string }[]> {
  return pgRows(
    databaseUrl,
    `SELECT key, storage_provider AS provider FROM system.file_storage_metadata
      WHERE key IN (${keys.map((key) => `'${key}'`).join(', ')}) OR storage_provider LIKE 'claim:%'
      ORDER BY key`
  )
}

/** CLI-BACKUP-RESTORE-033, shared by the criterion and the regression. */
async function expectInFlightUploadsNotRestoredAsFiles(mockServer: MockServer): Promise<void> {
  // GIVEN: Atelier Marceau backed up on SQLite while two uploads were in
  // progress: one whose writer had sent the quote's bytes (they are in the
  // backup's storage folder), and one whose writer had sent nothing yet
  const { project, archivePath, populated } = await backUpAtelier(mockServer)
  const rewritten = await rewriteArchivedInstall(
    archivePath,
    project.scratch,
    [
      inFlightClaimRow(
        IN_FLIGHT_KEY,
        'claim:local:0d6c2f8e-41a7-4b9e-9f3a-6c5d2e1b7a90:sent',
        IN_FLIGHT_BYTES.byteLength
      ),
      inFlightClaimRow(UNSENT_CLAIM_KEY, 'claim:local:b2e47a1c-93d5-4f08-8a6b-1e7c9d0f2a35', 0),
    ],
    { [IN_FLIGHT_KEY]: IN_FLIGHT_BYTES }
  )
  const databaseUrl = await createEmptyDatabase()
  const target = await emptyTarget(project.scratch, 'in-flight-uploads')
  let restored: CliServerResult | undefined
  try {
    // WHEN: It is restored into an empty PostgreSQL database that will keep
    // the uploads itself (no STORAGE_PROVIDER)
    const result = await restoreIntoPostgres(rewritten, target, databaseUrl)

    // THEN: The restore succeeds, counting the invoice alone as restored, and
    // one file left in the backup
    expect(result.stderr).not.toMatch(/^Error:/m)
    expect(result.exitCode).toBe(0)
    expect(result.stdout).toMatch(/^\s*Storage: 1 file \(PostgreSQL database\)$/m)
    expect(result.stdout).toMatch(
      /^\s*Left in the backup: 1 file \(owed a delete or still being uploaded\)$/m
    )
    // AND: Neither upload in progress has a file record, nor a claim, in
    // PostgreSQL; the invoice's record is there (positive control)
    expect(await restoredFileRecords(databaseUrl, [IN_FLIGHT_KEY, UNSENT_CLAIM_KEY])).toEqual([])
    expect(await restoredFileRecords(databaseUrl, [populated.fileKey])).toEqual([
      { key: populated.fileKey, provider: 'bytea' },
    ])
    // AND: Only the invoice's bytes were loaded into the database
    expect(await bytesStoredInPostgres(databaseUrl)).toBe(1)

    // WHEN: The restored server starts and Claire asks for the quote
    restored = await bootOnPostgres(target, databaseUrl)
    const api = await signedIn(restored.url)
    try {
      // THEN: The quote is not a file of the bucket; the invoice still is
      const quote = await api.get(`/api/buckets/invoices/files/${IN_FLIGHT_KEY}`)
      expect(quote.status()).toBe(404)
      const invoice = await api.get(`/api/buckets/invoices/files/${populated.fileKey}`)
      expect(invoice.status()).toBe(200)
      expect(Buffer.from(await invoice.body())).toEqual(INVOICE_BYTES)
    } finally {
      await api.dispose()
    }
  } finally {
    await restored?.cleanup()
    await dropReleasedBaseline(databaseUrl)
    await rm(project.scratch, { recursive: true, force: true })
  }
}

/** CLI-BACKUP-RESTORE-034, shared by the criterion and the regression. */
async function expectOwedFileLeftInBackupWithItsDebt(mockServer: MockServer): Promise<void> {
  // GIVEN: Atelier Marceau backed up on SQLite after Ines's account was
  // erased: her payslip's record is gone, its delete is still owed on the
  // install's local store, and its bytes are in the backup's storage folder
  const { project, archivePath, populated } = await backUpAtelier(mockServer)
  const rewritten = await rewriteArchivedInstall(
    archivePath,
    project.scratch,
    [owedDeleteRow(OWED_KEY)],
    { [OWED_KEY]: OWED_BYTES }
  )
  const databaseUrl = await createEmptyDatabase()
  const target = await emptyTarget(project.scratch, 'owed-delete')
  try {
    // WHEN: It is restored into an empty PostgreSQL database that will keep
    // the uploads itself
    const result = await restoreIntoPostgres(rewritten, target, databaseUrl)

    // THEN: The restore succeeds instead of stopping on the payslip
    expect(result.stderr).not.toMatch(/^Error:/m)
    expect(result.exitCode).toBe(0)
    expect(result.stdout).toMatch(/^\s*Storage: 1 file \(PostgreSQL database\)$/m)
    expect(result.stdout).toMatch(
      /^\s*Left in the backup: 1 file \(owed a delete or still being uploaded\)$/m
    )
    // AND: The payslip has no record and its bytes were not loaded; the
    // invoice's were (positive control)
    expect(await restoredFileRecords(databaseUrl, [OWED_KEY])).toEqual([])
    expect(await restoredFileRecords(databaseUrl, [populated.fileKey])).toHaveLength(1)
    expect(await bytesStoredInPostgres(databaseUrl)).toBe(1)
    // AND: Its delete is still owed, on the store it was owed on, never
    // re-keyed to the new install
    expect(
      await pgRows(
        databaseUrl,
        `SELECT store, key FROM system.owed_object_deletes WHERE key = '${OWED_KEY}'`
      )
    ).toEqual([{ store: SOURCE_STORE, key: OWED_KEY }])
    // AND: Nothing the restore printed names the payslip
    const printed = `${result.stdout}\n${result.stderr}`
    expect(printed).not.toContain(OWED_KEY)
    expect(printed).not.toContain('bulletin-paie-ines-lemoine')
  } finally {
    await dropReleasedBaseline(databaseUrl)
    await rm(project.scratch, { recursive: true, force: true })
  }
}

/** CLI-BACKUP-RESTORE-035, shared by the criterion and the regression. */
async function expectLocalFolderReceivesOnlyStoredFiles(mockServer: MockServer): Promise<void> {
  // GIVEN: Atelier Marceau backed up on SQLite holding, beside the invoice,
  // Ines's payslip still owed a delete and the quote still being uploaded,
  // both with their bytes in the backup's storage folder
  const { project, archivePath, populated } = await backUpAtelier(mockServer)
  const rewritten = await rewriteArchivedInstall(
    archivePath,
    project.scratch,
    [
      owedDeleteRow(OWED_KEY),
      inFlightClaimRow(
        IN_FLIGHT_KEY,
        'claim:local:0d6c2f8e-41a7-4b9e-9f3a-6c5d2e1b7a90:sent',
        IN_FLIGHT_BYTES.byteLength
      ),
    ],
    { [OWED_KEY]: OWED_BYTES, [IN_FLIGHT_KEY]: IN_FLIGHT_BYTES }
  )
  // AND: An operator who keeps uploads in a folder of her own on the new machine
  const databaseUrl = await createEmptyDatabase()
  const target = await emptyTarget(project.scratch, 'pg-local-in-flight')
  const uploadsDir = join(project.scratch, 'atelier-uploads-in-flight')
  try {
    // WHEN: She restores the backup into PostgreSQL with STORAGE_PROVIDER=local
    const result = await restoreIntoPostgres(rewritten, target, databaseUrl, {
      env: { STORAGE_PROVIDER: 'local', STORAGE_LOCAL_DIRECTORY: uploadsDir },
    })

    // THEN: The restore succeeds, and the summary counts the invoice alone
    expect(result.stderr).not.toMatch(/^Error:/m)
    expect(result.exitCode).toBe(0)
    expect(result.stdout).toMatch(
      new RegExp(`^\\s*Storage: 1 file \\(${escapeRegExp(uploadsDir)}\\)$`, 'm')
    )
    expect(result.stdout).toMatch(
      /^\s*Left in the backup: 2 files \(owed a delete or still being uploaded\)$/m
    )
    // AND: Her folder holds the invoice and nothing else: neither the payslip
    // nor the quote reached the new store (only the mark naming it is beside)
    await expectRestoredUploadFolder(
      uploadsDir,
      [populated.fileKey],
      await archivedStoreId(archivePath)
    )
    // AND: The payslip's delete is still owed on the old store, nothing is
    // owed on the new one, and neither file has a record
    expect(
      await pgRows(databaseUrl, 'SELECT store, key FROM system.owed_object_deletes ORDER BY key')
    ).toEqual([{ store: SOURCE_STORE, key: OWED_KEY }])
    expect(await restoredFileRecords(databaseUrl, [OWED_KEY, IN_FLIGHT_KEY])).toEqual([])
  } finally {
    await dropReleasedBaseline(databaseUrl)
    await rm(project.scratch, { recursive: true, force: true })
  }
}

/** CLI-BACKUP-RESTORE-036, shared by the criterion and the regression. */
async function expectLocalFolderSkipsUndescribedFile(mockServer: MockServer): Promise<void> {
  // GIVEN: A genuine Atelier Marceau backup carrying, beside the invoice, a
  // bank statement nothing in the backup describes
  const { project, archivePath, populated } = await backUpAtelier(mockServer)
  const rewritten = await rewriteArchivedUploads(archivePath, project.scratch, {
    add: { [`storage/${UNDESCRIBED_KEY}`]: UNDESCRIBED_BYTES },
  })
  // AND: An operator who keeps uploads in a folder of her own on the new machine
  const databaseUrl = await createEmptyDatabase()
  const target = await emptyTarget(project.scratch, 'pg-local-undescribed')
  const uploadsDir = join(project.scratch, 'atelier-uploads-undescribed')
  try {
    // WHEN: She restores the backup into PostgreSQL with STORAGE_PROVIDER=local
    const result = await restoreIntoPostgres(rewritten, target, databaseUrl, {
      env: { STORAGE_PROVIDER: 'local', STORAGE_LOCAL_DIRECTORY: uploadsDir },
    })

    // THEN: The restore succeeds, counting the invoice as restored and the
    // statement as left in the backup
    expect(result.stderr).not.toMatch(/^Error:/m)
    expect(result.exitCode).toBe(0)
    expect(result.stdout).toMatch(
      new RegExp(`^\\s*Storage: 1 file \\(${escapeRegExp(uploadsDir)}\\)$`, 'm')
    )
    expect(result.stdout).toMatch(UNDESCRIBED_LEFT_LINE)
    // AND: Her folder holds the invoice and nothing else: the statement did
    // not reach the new store (only the mark naming it is beside)
    await expectRestoredUploadFolder(
      uploadsDir,
      [populated.fileKey],
      await archivedStoreId(archivePath)
    )
    // AND: Nothing is owed for it there, it has no record, and nothing the
    // restore printed names it
    expect(
      await pgRows(databaseUrl, 'SELECT store, key FROM system.owed_object_deletes ORDER BY key')
    ).toEqual([])
    expect(await restoredFileRecords(databaseUrl, [UNDESCRIBED_KEY])).toEqual([])
    expect(`${result.stdout}\n${result.stderr}`).not.toContain('releve-bancaire')
  } finally {
    await dropReleasedBaseline(databaseUrl)
    await rm(project.scratch, { recursive: true, force: true })
  }
}

/** Every owed delete the restored SQLite database holds, as `(store, key)`. */
function restoredSqliteDebts(dataDir: string): readonly { store: string; key: string }[] {
  const db = new Database(join(dataDir, 'database.db'), { readonly: true })
  try {
    return db
      .query<{ store: string; key: string }, []>(
        'SELECT store, key FROM system_owed_object_deletes ORDER BY key'
      )
      .all()
  } finally {
    db.close()
  }
}

/** CLI-BACKUP-RESTORE-037, shared by the criterion and the regression. */
async function expectSqliteRestoreElsewhereLeavesOwedAndInFlightBytes(
  mockServer: MockServer
): Promise<void> {
  // GIVEN: Atelier Marceau backed up on SQLite holding, beside the invoice,
  // Ines's payslip still owed a delete on the old store and the quote still
  // being uploaded, both with their bytes in the backup's storage folder
  const { project, archivePath, populated } = await backUpAtelier(mockServer)
  const rewritten = await rewriteArchivedInstall(
    archivePath,
    project.scratch,
    [
      owedDeleteRow(OWED_KEY),
      inFlightClaimRow(
        IN_FLIGHT_KEY,
        'claim:local:0d6c2f8e-41a7-4b9e-9f3a-6c5d2e1b7a90:sent',
        IN_FLIGHT_BYTES.byteLength
      ),
    ],
    { [OWED_KEY]: OWED_BYTES, [IN_FLIGHT_KEY]: IN_FLIGHT_BYTES }
  )
  // AND: A new machine whose data directory, and so its storage folder, is
  // not the one the backup was taken from
  const target = await emptyTarget(project.scratch, 'sqlite-elsewhere')
  const uploadsDir = join(target.dataDir, 'storage')
  let restored: CliServerResult | undefined
  try {
    // WHEN: Claire restores the backup into SQLite there
    const result = await restore(rewritten, target)

    // THEN: The restore succeeds, counting the invoice alone as restored and
    // the payslip and the quote as left in the backup
    expect(result.stderr).not.toMatch(/^Error:/m)
    expect(result.exitCode).toBe(0)
    expect(result.stdout).toMatch(
      new RegExp(`^\\s*Storage: 1 file \\(${escapeRegExp(uploadsDir)}\\)$`, 'm')
    )
    expect(result.stdout).toMatch(
      /^\s*Left in the backup: 2 files \(owed a delete or still being uploaded\)$/m
    )
    // AND: The new storage folder holds the invoice and nothing else, beside
    // the mark the restore wrote for it
    const backupStoreId = await archivedStoreId(archivePath)
    await expectRestoredUploadFolder(uploadsDir, [populated.fileKey], backupStoreId)
    // AND: The payslip's delete is still owed on the store that holds its
    // bytes, never re-keyed to the new folder
    expect(restoredSqliteDebts(target.dataDir)).toEqual([{ store: SOURCE_STORE, key: OWED_KEY }])
    // AND: Nothing the restore printed names either file
    const printed = `${result.stdout}\n${result.stderr}`
    expect(printed).not.toContain('bulletin-paie-ines-lemoine')
    expect(printed).not.toContain('devis-renovation-boutique')

    // WHEN: The restored server starts, and Claire looks for the quote, then
    // deletes the invoice
    restored = await boot(target)
    const api = await signedIn(restored.url)
    try {
      // THEN: The quote is not a file of the bucket
      const quote = await api.get(`/api/buckets/invoices/files/${IN_FLIGHT_KEY}`)
      expect(quote.status()).toBe(404)
      // AND: The invoice is served from the new folder, and once deleted its
      // bytes leave that folder: the restored file is owed on the store the
      // restore wrote it to
      const invoice = await api.get(`/api/buckets/invoices/files/${populated.fileKey}`)
      expect(Buffer.from(await invoice.body())).toEqual(INVOICE_BYTES)
      const removed = await api.delete(`/api/buckets/invoices/files/${populated.fileKey}`)
      expect(removed.ok()).toBe(true)
      await expectRestoredUploadFolder(uploadsDir, [], backupStoreId)
    } finally {
      await api.dispose()
    }
  } finally {
    await restored?.cleanup()
    await rm(project.scratch, { recursive: true, force: true })
  }
}

/** CLI-BACKUP-RESTORE-038, shared by the criterion and the regression. */
async function expectSqliteRestoreLeavesUndescribedFile(mockServer: MockServer): Promise<void> {
  // GIVEN: A genuine Atelier Marceau backup carrying, beside the invoice, a
  // bank statement nothing in the backup describes
  const { project, archivePath, populated } = await backUpAtelier(mockServer)
  const rewritten = await rewriteArchivedUploads(archivePath, project.scratch, {
    add: { [`storage/${UNDESCRIBED_KEY}`]: UNDESCRIBED_BYTES },
  })
  const target = await emptyTarget(project.scratch, 'sqlite-undescribed')
  const uploadsDir = join(target.dataDir, 'storage')
  try {
    // WHEN: Claire restores it into SQLite on a new machine
    const result = await restore(rewritten, target)

    // THEN: The restore succeeds, counting the invoice as restored and the
    // statement as left in the backup
    expect(result.stderr).not.toMatch(/^Error:/m)
    expect(result.exitCode).toBe(0)
    expect(result.stdout).toMatch(
      new RegExp(`^\\s*Storage: 1 file \\(${escapeRegExp(uploadsDir)}\\)$`, 'm')
    )
    expect(result.stdout).toMatch(UNDESCRIBED_LEFT_LINE)
    // AND: The new folder holds the invoice alone, nothing is owed for the
    // statement, and nothing the restore printed names it (the mark the
    // restore wrote for the folder sits beside the invoice)
    await expectRestoredUploadFolder(
      uploadsDir,
      [populated.fileKey],
      await archivedStoreId(archivePath)
    )
    expect(restoredSqliteDebts(target.dataDir)).toEqual([])
    expect(`${result.stdout}\n${result.stderr}`).not.toContain('releve-bancaire')
  } finally {
    await rm(project.scratch, { recursive: true, force: true })
  }
}

const MEMBER_EMAIL = 'ines.lemoine@atelier-marceau.example'
const MEMBER_PASSWORD = 'Ines-Lemoine-Atelier-2026'
const SCHEDULER_TOKEN = 'atelier-marceau-scheduler-token-2026'

/** CLI-BACKUP-RESTORE-027, shared by the criterion and the regression. */
async function expectScheduledErasureCarriedIntoPostgres(): Promise<void> {
  // GIVEN: Atelier Marceau on SQLite, where Inès — a member — asked for her
  // account to be erased: it is scheduled for erasure at the end of the
  // grace period, and her sessions were revoked
  const project = await writeSearchProject()
  const archivePath = join(project.scratch, 'atelier-erasure.tar.gz')
  const server = await boot(project, adminEnv)
  const scheduledAt = await (async () => {
    try {
      const member = await playwrightRequest.newContext({ baseURL: server.url })
      try {
        const signUp = await member.post('/api/auth/sign-up/email', {
          data: { email: MEMBER_EMAIL, password: MEMBER_PASSWORD, name: 'Inès Lemoine' },
        })
        expect(signUp.ok(), await signUp.text()).toBe(true)
        const scheduled = await member.post('/api/account/delete', { data: { confirm: true } })
        expect(scheduled.status()).toBe(202)
        const body = (await scheduled.json()) as { readonly scheduledErasureAt: string }
        return body.scheduledErasureAt
      } finally {
        await member.dispose()
      }
    } finally {
      await server.cleanup()
    }
  })()
  expect(Date.parse(scheduledAt)).toBeGreaterThan(Date.now())
  await backUp(project, archivePath)
  const databaseUrl = await createEmptyDatabase()
  const target = await emptyTarget(project.scratch, 'pg-erasure')
  let restored: CliServerResult | undefined
  try {
    // WHEN: The backup is restored into an empty PostgreSQL database
    const result = await restoreIntoPostgres(archivePath, target, databaseUrl)
    expect(result.stderr).not.toMatch(/^Error:/m)
    expect(result.exitCode).toBe(0)

    // THEN: Inès's account arrives still scheduled, for the same instant
    const [account] = await pgRows<{ readonly scheduled: string | null }>(
      databaseUrl,
      `SELECT to_char("scheduledErasureAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS scheduled
         FROM auth."user" WHERE email = '${MEMBER_EMAIL}'`
    )
    expect(account?.scheduled).toBe(scheduledAt)
    // AND: None of the sessions her request revoked is back
    expect(
      await pgRows(
        databaseUrl,
        `SELECT s.id FROM auth.session s JOIN auth."user" u ON u.id = s.user_id
          WHERE u.email = '${MEMBER_EMAIL}'`
      )
    ).toEqual([])

    // WHEN: Her grace period runs out on the new database (the schedule is
    // moved into the past, standing in for thirty days of waiting) and the
    // erasure sweep of the restored server runs
    await pgRows(
      databaseUrl,
      `UPDATE auth."user" SET "scheduledErasureAt" = now() - interval '1 minute'
        WHERE email = '${MEMBER_EMAIL}'`
    )
    restored = await bootOnPostgres(target, databaseUrl, {
      INTERNAL_SCHEDULER_TOKEN: SCHEDULER_TOKEN,
    })
    const scheduler = await playwrightRequest.newContext({ baseURL: restored.url })
    try {
      const sweep = await scheduler.post('/api/account/purge-due', {
        headers: { 'X-Internal-Scheduler-Token': SCHEDULER_TOKEN },
      })
      expect(sweep.status()).toBe(200)
      expect(((await sweep.json()) as { readonly purgedCount: number }).purgedCount).toBe(1)
    } finally {
      await scheduler.dispose()
    }

    // THEN: Her account is erased; Claire's, never scheduled, stays
    expect(await pgRows(databaseUrl, 'SELECT email FROM auth."user" ORDER BY email')).toEqual([
      { email: ADMIN_EMAIL },
    ])
  } finally {
    await restored?.cleanup()
    await dropReleasedBaseline(databaseUrl)
    await rm(project.scratch, { recursive: true, force: true })
  }
}

/** The routines a PostgreSQL database holds outside its catalogue that no extension owns. */
async function userRoutines(databaseUrl: string): Promise<readonly string[]> {
  const rows = await pgRows<{ readonly routine: string }>(
    databaseUrl,
    `SELECT ns.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' AS routine
       FROM pg_proc p
       JOIN pg_namespace ns ON ns.oid = p.pronamespace
      WHERE ns.nspname NOT IN ('pg_catalog', 'information_schema')
        AND NOT EXISTS (
          SELECT 1 FROM pg_depend d
           WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e'
        )
      ORDER BY 1`
  )
  return rows.map((row) => row.routine)
}

/** CLI-BACKUP-RESTORE-028, shared by the criterion and the regression. */
async function expectFailedCopyRemovesCreatedFunctions(): Promise<void> {
  // GIVEN: A genuine SQLite backup of the order book whose wedding order's
  // `details` is not JSON, so the copy fails AFTER the PostgreSQL schema —
  // with the per-table functions it creates in `public` — was built
  const project = await writeOrdersProject()
  const archivePath = join(project.scratch, 'orders-functions.tar.gz')
  const target = await emptyTarget(project.scratch, 'failed-copy-functions')
  const databaseUrl = await createEmptyDatabase()
  try {
    const server = await boot(project, adminEnv)
    try {
      const api = await signedIn(server.url)
      try {
        await createOrder(api, { customer: 'Boulangerie Marceau', paid: true })
        await createOrder(api, WEDDING_ORDER)
      } finally {
        await api.dispose()
      }
    } finally {
      await server.cleanup()
    }
    await backUp(project, archivePath)
    const damaged = await rewriteArchivedDatabase(
      archivePath,
      project.scratch,
      "UPDATE orders SET details = 'tiers: 3, fragile' WHERE id = 2"
    )
    // AND: The database still counts as empty, but its owner already keeps
    // a function of her own in `public`
    await pgRows(
      databaseUrl,
      'CREATE FUNCTION public.atelier_fiscal_year(d date) RETURNS int LANGUAGE sql IMMUTABLE AS $$ SELECT extract(year FROM d)::int $$'
    )
    expect(await userRelationCount(databaseUrl)).toBe(0)
    expect(await userRoutines(databaseUrl)).toEqual(['public.atelier_fiscal_year(d date)'])

    // WHEN: The operator restores it and the copy fails
    const result = await restoreIntoPostgres(damaged, target, databaseUrl)
    expect(result.exitCode).toBe(1)
    expect(result.stderr).toContain('The PostgreSQL database is empty again.')

    // THEN: No function the restore created is left behind — only the
    // owner's own function remains, and it still answers
    expect(await userRelationCount(databaseUrl)).toBe(0)
    expect(await userRoutines(databaseUrl)).toEqual(['public.atelier_fiscal_year(d date)'])
    expect(
      await pgRows(databaseUrl, "SELECT public.atelier_fiscal_year('2026-11-14') AS year")
    ).toEqual([{ year: 2026 }])

    // WHEN: The operator fixes the row at the source and retries
    const fixed = await rewriteArchivedDatabase(
      archivePath,
      project.scratch,
      'UPDATE orders SET details = NULL WHERE id = 2'
    )
    const retried = await restoreIntoPostgres(fixed, target, databaseUrl)

    // THEN: The retry succeeds as before
    expect(retried.stderr).not.toMatch(/^Error:/m)
    expect(retried.exitCode).toBe(0)
  } finally {
    await dropReleasedBaseline(databaseUrl)
    await rm(project.scratch, { recursive: true, force: true })
  }
}

// ─── Ids an earlier SQLite engine wrote as 32 hex characters ─────────────────

/**
 * A studio's client book keyed by UUID: clients, and invoices that each name a
 * client. Every table is searchable by the command palette.
 */
const UUID_KEYED_APP_YAML = [
  'name: atelier-marceau',
  'auth:',
  '  strategies:',
  '    - type: emailAndPassword',
  'tables:',
  '  - id: 1',
  '    name: clients',
  '    primaryKey:',
  '      type: uuid',
  '    fields:',
  '      - id: 1',
  '        name: name',
  '        type: single-line-text',
  '      - id: 2',
  '        name: city',
  '        type: single-line-text',
  '    permissions:',
  '      read: [admin]',
  '      create: [admin]',
  '      update: [admin]',
  '  - id: 2',
  '    name: invoices',
  '    fields:',
  '      - id: 1',
  '        name: number',
  '        type: single-line-text',
  '      - id: 2',
  '        name: client',
  '        type: relationship',
  '        relatedTable: clients',
  '        relationType: many-to-one',
  '    permissions:',
  '      read: [admin]',
  '      create: [admin]',
  '      update: [admin]',
  '',
].join('\n')

/** The 8-4-4-4-12 spelling PostgreSQL gives a UUID written as 32 hex characters. */
const hyphenatedUuid = (hex: string): string =>
  `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`

/** A SQLite install of the UUID-keyed client book, backed up with what it held. */
interface UuidKeyedBackup {
  readonly project: Project
  readonly archivePath: string
  /** Each client's id as the SQLite install stores it: 32 hex characters. */
  readonly clientIds: Readonly<Record<'marceau' | 'vasseur', string>>
}

/**
 * Rewrite every id of `clients`, and every reference to one, into the
 * 32-hex-character form the SQLite default of earlier engines gave a UUID key
 * (`lower(hex(randomblob(16)))`): the id itself, the invoices' link, and every
 * system table that names a client by `table_name` and `record_id` (activity,
 * search index). A no-op on ids already in that form.
 */
function rewriteClientIdsAsSqliteHex(databasePath: string): void {
  const db = new Database(databasePath)
  try {
    db.run('PRAGMA foreign_keys = OFF')
    db.run("UPDATE invoices SET client = replace(client, '-', '') WHERE client LIKE '%-%'")
    db.run("UPDATE clients SET id = replace(id, '-', '') WHERE id LIKE '%-%'")
    const referencing = db
      .query(
        `SELECT m.name AS name FROM sqlite_master m
          WHERE m.type = 'table'
            AND EXISTS (SELECT 1 FROM pragma_table_info(m.name) WHERE name = 'record_id')
            AND EXISTS (SELECT 1 FROM pragma_table_info(m.name) WHERE name = 'table_name')`
      )
      .all() as readonly { readonly name: string }[]
    for (const { name } of referencing) {
      db.run(
        `UPDATE "${name}" SET record_id = replace(record_id, '-', '')
          WHERE table_name = 'clients' AND record_id LIKE '%-%'`
      )
    }
  } finally {
    db.close()
  }
}

/**
 * Back up the UUID-keyed client book on SQLite: two clients created through
 * the records API without an id (one of them edited since), and an invoice
 * naming the first, every client id in the 32-hex form an earlier engine's
 * SQLite default wrote. The server is stopped on return.
 */
async function backUpUuidKeyedInstall(): Promise<UuidKeyedBackup> {
  const scratch = await mkdtemp(join(tmpdir(), 'sovrium-backup-uuid-'))
  const projectDir = join(scratch, 'project')
  const dataDir = join(scratch, 'data')
  await mkdir(projectDir, { recursive: true })
  await mkdir(dataDir, { recursive: true })
  await writeFile(join(projectDir, 'app.yaml'), UUID_KEYED_APP_YAML)
  const project: Project = {
    scratch,
    projectDir,
    configPath: join(projectDir, 'app.yaml'),
    dataDir,
  }
  const archivePath = join(scratch, 'atelier-uuid-to-postgres.tar.gz')
  const server = await boot(project, adminEnv)
  try {
    const api = await signedIn(server.url)
    try {
      const marceau = await api.post('/api/tables/clients/records', {
        data: { fields: { name: 'Boulangerie Marceau', city: 'Lyon' } },
      })
      const vasseur = await api.post('/api/tables/clients/records', {
        data: { fields: { name: 'Fromagerie Vasseur', city: 'Annecy' } },
      })
      expect(marceau.status()).toBe(201)
      expect(vasseur.status()).toBe(201)
      const marceauId = ((await marceau.json()) as { readonly id: string }).id
      const moved = await api.patch(`/api/tables/clients/records/${marceauId}`, {
        data: { fields: { city: 'Villeurbanne' } },
      })
      expect(moved.status()).toBe(200)
      const invoice = await api.post('/api/tables/invoices/records', {
        data: { fields: { number: 'F-2026-0412', client: marceauId } },
      })
      expect(invoice.status()).toBe(201)
    } finally {
      await api.dispose()
    }
  } finally {
    await server.cleanup()
  }
  const databasePath = join(dataDir, 'database.db')
  rewriteClientIdsAsSqliteHex(databasePath)
  const db = new Database(databasePath, { readonly: true })
  const stored = (() => {
    try {
      return db.query('SELECT id, name FROM clients ORDER BY name').all() as readonly {
        readonly id: string
        readonly name: string
      }[]
    } finally {
      db.close()
    }
  })()
  // Positive control: both clients are stored under 32-hex-character ids
  expect(stored.map((row) => row.name)).toEqual(['Boulangerie Marceau', 'Fromagerie Vasseur'])
  for (const row of stored) expect(row.id).toMatch(/^[0-9a-f]{32}$/)
  await backUp(project, archivePath)
  return {
    project,
    archivePath,
    clientIds: { marceau: stored[0]?.id ?? '', vasseur: stored[1]?.id ?? '' },
  }
}

/** CLI-BACKUP-RESTORE-039, the criterion's body. */
async function expectSqliteHexIdsRestoredOnPostgres(): Promise<void> {
  // GIVEN: The client book backed up on SQLite, its two clients keyed by
  // the 32-hex-character ids the SQLite default gave them, an invoice naming
  // the first
  const { project, archivePath, clientIds } = await backUpUuidKeyedInstall()
  const databaseUrl = await createEmptyDatabase()
  const target = await emptyTarget(project.scratch, 'uuid-on-postgres')
  let restored: CliServerResult | undefined
  try {
    // WHEN: The backup is restored into an empty PostgreSQL database
    const result = await restoreIntoPostgres(archivePath, target, databaseUrl)

    // THEN: The restore succeeds and its summary names the move
    expect(result.stderr).not.toMatch(/^Error:/m)
    expect(result.exitCode).toBe(0)
    expect(result.stdout).toMatch(/^\s*Database: SQLite backup → PostgreSQL$/m)
    // AND: Each client keeps its id, in the 8-4-4-4-12 form
    const marceau = hyphenatedUuid(clientIds.marceau)
    const vasseur = hyphenatedUuid(clientIds.vasseur)
    expect(await postgresIds(databaseUrl, 'clients')).toEqual([marceau, vasseur].sort())
    // AND: The invoice still names the first client
    expect(
      await pgRows<{ readonly number: string; readonly client: string }>(
        databaseUrl,
        'SELECT number, client::text AS client FROM invoices'
      )
    ).toEqual([{ number: 'F-2026-0412', client: marceau }])

    // WHEN: The restored install starts on PostgreSQL
    restored = await bootOnPostgres(target, databaseUrl)
    const api = await signedIn(restored.url)
    try {
      // THEN: Each client answers on its id through the records API
      const read = await api.get(`/api/tables/clients/records/${marceau}`)
      expect(read.status()).toBe(200)
      expect(
        ((await read.json()) as { readonly fields: Record<string, unknown> }).fields
      ).toMatchObject({ name: 'Boulangerie Marceau', city: 'Villeurbanne' })
      expect((await api.get(`/api/tables/clients/records/${vasseur}`)).status()).toBe(200)
      // AND: The invoice links to it
      const invoices = await api.get('/api/tables/invoices/records')
      const { records } = (await invoices.json()) as {
        readonly records: readonly { readonly fields: Readonly<Record<string, unknown>> }[]
      }
      expect(records.map((record) => record.fields['client'])).toEqual([marceau])
    } finally {
      await api.dispose()
    }
  } finally {
    await restored?.cleanup()
    await dropReleasedBaseline(databaseUrl)
    await rm(project.scratch, { recursive: true, force: true })
  }
}

/** CLI-BACKUP-RESTORE-040, the criterion's body. */
async function expectSqliteHexIdReferencesFollowOnPostgres(): Promise<void> {
  // GIVEN: The client book backed up on SQLite, whose activity and search
  // index name each client by its 32-hex-character id
  const { project, archivePath, clientIds } = await backUpUuidKeyedInstall()
  const databaseUrl = await createEmptyDatabase()
  const target = await emptyTarget(project.scratch, 'uuid-references-on-postgres')
  let restored: CliServerResult | undefined
  try {
    // WHEN: The backup is restored into an empty PostgreSQL database and the
    // install starts there
    const result = await restoreIntoPostgres(archivePath, target, databaseUrl)
    expect(result.exitCode).toBe(0)
    restored = await bootOnPostgres(target, databaseUrl)
    const marceau = hyphenatedUuid(clientIds.marceau)
    const api = await signedIn(restored.url)
    try {
      // THEN: The client's history, read on its restored id, holds its
      // creation and the change of city made on SQLite
      const history = await api.get(`/api/tables/clients/records/${marceau}/history`)
      expect(history.status()).toBe(200)
      const { history: entries } = (await history.json()) as {
        readonly history: readonly {
          readonly action: string
          readonly changes?: { readonly after?: Readonly<Record<string, unknown>> }
        }[]
      }
      expect(entries.map((entry) => entry.action).sort()).toEqual(['create', 'update'])
      expect(entries.find((entry) => entry.action === 'update')?.changes?.after?.['city']).toBe(
        'Villeurbanne'
      )
      // AND: The command palette finds the client
      expect(await paletteRecordLabels(api, 'boulang')).toEqual(['Boulangerie Marceau'])
    } finally {
      await api.dispose()
    }
    // AND: No system table names a client by its 32-hex-character form any more
    expect(
      await pgRows<{ readonly record_id: string }>(
        databaseUrl,
        `SELECT record_id FROM system.activity_logs
          WHERE table_name = 'clients' AND record_id !~ '-'`
      )
    ).toEqual([])
  } finally {
    await restored?.cleanup()
    await dropReleasedBaseline(databaseUrl)
    await rm(project.scratch, { recursive: true, force: true })
  }
}

// ─── Every engine reference to a record SQLite keyed in 32 hex characters ─────

/** Lucie Garnier, an account manager granted one client of the desk. */
const LUCIE = {
  email: 'lucie.garnier@atelier-marceau.example',
  password: 'Lucie-Garnier-Atelier-2026',
  name: 'Lucie Garnier',
} as const

/** A UUID an old CRM gave a client, kept as text in the desk's own import log. */
const IMPORTED_CRM_ID = 'f39c1c217b53d2b520750e2187b8a337'

/**
 * The atelier's client desk: clients keyed by UUID, each read by an account
 * manager only when a grant assigns it to her; comments that notify the people
 * they mention; a review that freezes a client while it waits; a public form
 * that adds a client; and an import log of the desk's own whose text columns
 * happen to be called `table_name` and `record_id`.
 */
const CLIENT_DESK_APP_YAML = `name: atelier-marceau
auth:
  allowSignUp: true
  strategies:
    - type: emailAndPassword
  roles:
    - name: account-manager
      level: 15
  scopeTables:
    - clients
tables:
  - id: 1
    name: clients
    primaryKey:
      type: uuid
    fields:
      - id: 1
        name: name
        type: single-line-text
      - id: 2
        name: city
        type: single-line-text
      - id: 3
        name: request_review
        type: button
        label: Request review
        action: automation
        automation: review-client
    permissions:
      read: [admin, member]
      create: [admin]
      update: [admin]
      comment: [admin, member]
    comments:
      readTracking: true
    rowLevelPermissions:
      read:
        when:
          field: id
          operator: in
          value: $currentUser.assignments.clients
        exemptRoles: [admin]
  - id: 2
    name: import_log
    fields:
      - id: 1
        name: table_name
        type: single-line-text
      - id: 2
        name: record_id
        type: single-line-text
      - id: 3
        name: note
        type: single-line-text
    permissions:
      read: [admin]
      create: [admin]
forms:
  - id: 1
    name: new-client
    title: New client
    path: /new-client
    submitTo:
      table: clients
    fields:
      - kind: table-field
        column: name
        label: Business name
      - kind: table-field
        column: city
        label: City
notifications:
  kinds:
    - name: mention
      label: Mentions
      channels:
        inApp: true
automations:
  - name: review-client
    trigger:
      type: manual
      requiredRole: admin
    actions:
      - name: review
        type: approval
        operator: request
        props:
          approvers: [${ADMIN_EMAIL}]
          message: Please review client {{trigger.data.input.recordId}}
          record:
            table: clients
            id: '{{trigger.data.input.recordId}}'
            lock: true
  - name: notify-mentions
    trigger:
      type: comment
      table: clients
      filter:
        mentionsOnly: true
    actions:
      - name: notify
        type: notification
        operator: create
        props:
          kind: mention
          recipients: '{{trigger.mentions}}'
          source:
            table: clients
            recordId: '{{trigger.record.id}}'
          title: '{{trigger.comment.author.name}} mentioned you on {{trigger.record.name}}'
`

/**
 * Every engine column that names a record of `clients` by text, as
 * `[SQLite table, PostgreSQL table, table column, id column, extra condition]`:
 * the place a restore must carry the record's new spelling to.
 */
const CLIENT_REFERENCE_COLUMNS = [
  ['system_record_comments', 'system.record_comments', 'table_id', 'record_id', ''],
  ['system_comment_read_state', 'system.comment_read_state', 'table_id', 'record_id', ''],
  [
    'system_automation_approval_requests',
    'system.automation_approval_requests',
    'record_table',
    'record_id',
    '',
  ],
  ['system_notifications', 'system.notifications', 'source_table', 'source_record_id', ''],
  [
    'system_form_submissions',
    'system.form_submissions',
    'linked_record_table',
    'linked_record_id',
    '',
  ],
  [
    'system_user_favorites',
    'system.user_favorites',
    'table_id',
    'entity_id',
    "entity_type = 'record'",
  ],
  [
    'system_user_recent_items',
    'system.user_recent_items',
    'table_id',
    'entity_id',
    "entity_type = 'record'",
  ],
] as const

/** The reference tables the desk's own story writes a row into (the control reads them). */
const WRITTEN_BY_THE_DESK: ReadonlySet<string> = new Set([
  'system_record_comments',
  'system_automation_approval_requests',
  'system_notifications',
  'system_form_submissions',
  'system_user_favorites',
])

/**
 * Rewrite every client id the desk stores, and every engine reference to one,
 * into the 32 hex characters the SQLite default of earlier engines wrote, as an
 * install made before that default changed holds them, under the table's name
 * or, for what was posted through `/api/tables/1/...`, its id. The references move
 * first; the review's lock triggers are set aside while the key itself moves.
 * The desk's own import log is a table of the app and is left as it is.
 */
function rewriteClientDeskAsSqliteHex(databasePath: string): void {
  const db = new Database(databasePath)
  const exists = (table: string): boolean =>
    db.query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table) !== null
  try {
    db.run('PRAGMA foreign_keys = OFF')
    const engineTables = db
      .query(
        `SELECT m.name AS name FROM sqlite_master m
          WHERE m.type = 'table' AND m.name LIKE 'system\\_%' ESCAPE '\\'
            AND EXISTS (SELECT 1 FROM pragma_table_info(m.name) WHERE name = 'record_id')
            AND EXISTS (SELECT 1 FROM pragma_table_info(m.name) WHERE name = 'table_name')`
      )
      .all() as readonly { readonly name: string }[]
    for (const { name } of engineTables) {
      db.run(
        `UPDATE "${name}" SET record_id = replace(record_id, '-', '')
          WHERE table_name = 'clients' AND record_id LIKE '%-%'`
      )
    }
    for (const [table, , tableColumn, idColumn, extra] of CLIENT_REFERENCE_COLUMNS) {
      if (!exists(table)) continue
      db.run(
        `UPDATE "${table}" SET "${idColumn}" = replace("${idColumn}", '-', '')
          WHERE "${tableColumn}" IN ('clients', '1') AND "${idColumn}" LIKE '%-%'${extra === '' ? '' : ` AND ${extra}`}`
      )
    }
    if (exists('system_user_access')) {
      db.run(
        "UPDATE system_user_access SET record_ids = replace(record_ids, '-', '') WHERE table_slug = 'clients'"
      )
    }
    // The engine's audit trail is `system_audit_log` on SQLite. Every install
    // boots it, so a missing table means the trail moved again: stop here rather
    // than leave its record ids unrewritten without a word.
    if (!exists('system_audit_log')) {
      throw new Error(
        'rewriteClientDeskAsSqliteHex: no system_audit_log table, so the audit trail record ids cannot be rewritten'
      )
    }
    db.run(
      `UPDATE system_audit_log SET resource_id = replace(resource_id, '-', '')
        WHERE resource_type = 'table.record' AND length(resource_id) = 36`
    )
    // The review's lock refuses any write to Marceau, this one included: the
    // lock triggers are set aside for the rewrite and put back as they were.
    const locks = db
      .query(
        "SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'clients' AND name LIKE '%approval_lock%'"
      )
      .all() as readonly { readonly name: string; readonly sql: string }[]
    for (const { name } of locks) db.run(`DROP TRIGGER "${name}"`)
    db.run("UPDATE clients SET id = replace(id, '-', '') WHERE id LIKE '%-%'")
    for (const { sql } of locks) db.run(sql)
  } finally {
    db.close()
  }
}

/** A SQLite install of the client desk, backed up with what it held. */
interface ClientDeskBackup {
  readonly project: Project
  readonly archivePath: string
  /** Each client's id as the SQLite install stores it: 32 hex characters. */
  readonly clientIds: Readonly<Record<'marceau' | 'vasseur' | 'lemoine', string>>
  /** The comment Claire left on Boulangerie Marceau. */
  readonly note: string
  /** The comment Claire posted on Marceau through the table's id, when asked for. */
  readonly noteThroughTableId?: string | undefined
}

/** A standalone API client signed in as `person`. */
async function signedInAs(
  url: string,
  person: { readonly email: string; readonly password: string }
): Promise<APIRequestContext> {
  const api = await playwrightRequest.newContext({ baseURL: url })
  const response = await api.post('/api/auth/sign-in/email', {
    data: { email: person.email, password: person.password },
  })
  if (!response.ok()) {
    throw new Error(`sign-in as ${person.email} answered ${response.status()}`)
  }
  return api
}

/** The names of the clients `api` lists, sorted. */
async function listedClientNames(api: APIRequestContext): Promise<readonly string[]> {
  const listing = await api.get('/api/tables/clients/records')
  expect(listing.status()).toBe(200)
  const { records } = (await listing.json()) as {
    readonly records: readonly { readonly fields: Readonly<Record<string, unknown>> }[]
  }
  return records.map((record) => String(record.fields['name'])).sort()
}

/** The notifications of whoever `api` is signed in as. */
async function notificationsOf(api: APIRequestContext): Promise<
  readonly {
    readonly kind: string
    readonly source: { readonly table: string; readonly recordId: string } | null
  }[]
> {
  const listed = await api.get('/api/notifications')
  expect(listed.status()).toBe(200)
  return ((await listed.json()) as { readonly notifications: [] }).notifications
}

/**
 * Back up the client desk on SQLite, every client id and every engine
 * reference to one in the 32-hex form earlier engines wrote:
 * - Lucie, an account manager, is granted Boulangerie Marceau alone and lists it alone;
 * - Claire comments on Marceau mentioning Lucie, who is notified about it;
 * - Claire keeps Marceau among her favorites;
 * - a visitor adds Épicerie Lemoine through the public form;
 * - Claire requests a review of Marceau, which freezes it while it waits;
 * - the import log notes an old CRM's id for a client.
 * The server is stopped on return.
 */
async function backUpClientDesk(
  options: {
    /**
     * Also: Claire posts a second comment on Marceau through the table's id
     * (`/api/tables/1/...`), and Lucie marks Marceau's thread read through it.
     */
    readonly throughTableId?: boolean
  } = {}
): Promise<ClientDeskBackup> {
  const scratch = await mkdtemp(join(tmpdir(), 'sovrium-backup-desk-'))
  const projectDir = join(scratch, 'project')
  const dataDir = join(scratch, 'data')
  await mkdir(projectDir, { recursive: true })
  await mkdir(dataDir, { recursive: true })
  await writeFile(join(projectDir, 'app.yaml'), CLIENT_DESK_APP_YAML)
  const project: Project = {
    scratch,
    projectDir,
    configPath: join(projectDir, 'app.yaml'),
    dataDir,
  }
  const archivePath = join(scratch, 'atelier-desk-to-postgres.tar.gz')
  const note = 'The Villeurbanne delivery moves to Thursday morning.'
  const noteThroughTableId =
    options.throughTableId === true
      ? 'Marceau asks for the croissant order to double on Saturdays.'
      : undefined
  const server = await boot(project, adminEnv)
  try {
    const visitor = await playwrightRequest.newContext({ baseURL: server.url })
    const signUp = await visitor.post('/api/auth/sign-up/email', { data: LUCIE })
    expect(signUp.ok(), await signUp.text()).toBe(true)
    const lucieId = ((await signUp.json()) as { readonly user: { readonly id: string } }).user.id
    const submitted = await visitor.post('/api/forms/new-client/submissions', {
      data: { name: 'Épicerie Lemoine', city: 'Annecy' },
    })
    expect(submitted.status(), await submitted.text()).toBeLessThan(300)
    await visitor.dispose()

    const claire = await signedIn(server.url)
    try {
      const created: Record<string, string> = {}
      for (const [key, name, city] of [
        ['marceau', 'Boulangerie Marceau', 'Villeurbanne'],
        ['vasseur', 'Fromagerie Vasseur', 'Annecy'],
      ] as const) {
        const response = await claire.post('/api/tables/clients/records', {
          data: { fields: { name, city } },
        })
        expect(response.status(), await response.text()).toBe(201)
        created[key] = ((await response.json()) as { readonly id: string }).id
      }
      const marceau = created['marceau'] ?? ''
      const grant = await claire.post('/api/tables/user_access/records', {
        data: {
          fields: {
            user_id: lucieId,
            table_slug: 'clients',
            record_ids: [marceau],
            role: 'account-manager',
          },
        },
      })
      expect(grant.status(), await grant.text()).toBe(201)
      const commented = await claire.post(`/api/tables/clients/records/${marceau}/comments`, {
        data: { content: `@[${lucieId}] ${note}`, mentions: [lucieId] },
      })
      expect(commented.status(), await commented.text()).toBe(201)
      const favorite = await claire.post('/api/favorites', {
        data: { entityType: 'record', entityId: marceau, tableName: 'clients' },
      })
      expect(favorite.status(), await favorite.text()).toBe(201)
      const logged = await claire.post('/api/tables/import_log/records', {
        data: {
          fields: {
            table_name: 'clients',
            record_id: IMPORTED_CRM_ID,
            note: 'Old CRM id of Marceau',
          },
        },
      })
      expect(logged.status(), await logged.text()).toBe(201)
      const pressed = await claire.post(
        `/api/tables/clients/records/${marceau}/buttons/request_review`
      )
      expect(pressed.status(), await pressed.text()).toBe(200)

      // Positive controls on SQLite: the review freezes Marceau, Lucie lists
      // Marceau alone and is notified about it
      await expect
        .poll(async () =>
          (
            await claire.patch(`/api/tables/clients/records/${marceau}`, {
              data: { fields: { city: 'Lyon' } },
            })
          ).status()
        )
        .toBe(409)
      const lucie = await signedInAs(server.url, LUCIE)
      try {
        if (noteThroughTableId !== undefined) {
          const throughId = await claire.post(`/api/tables/1/records/${marceau}/comments`, {
            data: { content: noteThroughTableId },
          })
          expect(throughId.status(), await throughId.text()).toBe(201)
          const marked = await lucie.post(`/api/tables/1/records/${marceau}/comments/read`)
          expect(marked.status(), await marked.text()).toBe(200)
          // Positive control on SQLite: the thread read by the table's name
          // holds both comments, and Lucie has read them all
          const thread = await claire.get(`/api/tables/clients/records/${marceau}/comments`)
          expect(thread.status()).toBe(200)
          expect(await thread.text()).toContain(noteThroughTableId)
          const lucieThread = await lucie.get(`/api/tables/clients/records/${marceau}/comments`)
          expect(lucieThread.status(), await lucieThread.text()).toBe(200)
          expect(
            ((await lucieThread.json()) as { readonly unreadCount?: number }).unreadCount
          ).toBe(0)
        }
        expect(await listedClientNames(lucie)).toEqual(['Boulangerie Marceau'])
        await expect
          .poll(async () => (await notificationsOf(lucie)).map((n) => n.source))
          .toEqual([{ table: 'clients', recordId: marceau }])
      } finally {
        await lucie.dispose()
      }
    } finally {
      await claire.dispose()
    }
  } finally {
    await server.cleanup()
  }
  const databasePath = join(dataDir, 'database.db')
  rewriteClientDeskAsSqliteHex(databasePath)
  const stored = (() => {
    const db = new Database(databasePath, { readonly: true })
    try {
      return db.query('SELECT id, name FROM clients ORDER BY name').all() as readonly {
        readonly id: string
        readonly name: string
      }[]
    } finally {
      db.close()
    }
  })()
  // Positive control: each engine column names a client, in the 32-hex form
  const references = (() => {
    const db = new Database(databasePath, { readonly: true })
    try {
      return CLIENT_REFERENCE_COLUMNS.filter(([table]) => WRITTEN_BY_THE_DESK.has(table)).map(
        ([table, , tableColumn, idColumn]) =>
          `${table}: ${JSON.stringify(
            db
              .query(
                `SELECT "${idColumn}" AS id FROM "${table}" WHERE "${tableColumn}" = 'clients'`
              )
              .all()
              .map((row) => /^[0-9a-f]{32}$/.test(String((row as { readonly id: unknown }).id)))
          )}`
      )
    } finally {
      db.close()
    }
  })()
  expect(references).toEqual(
    CLIENT_REFERENCE_COLUMNS.filter(([table]) => WRITTEN_BY_THE_DESK.has(table)).map(
      ([table]) => `${table}: [true]`
    )
  )
  // Positive control: every client is stored under a 32-hex-character id
  expect(stored.map((row) => row.name)).toEqual([
    'Boulangerie Marceau',
    'Fromagerie Vasseur',
    'Épicerie Lemoine',
  ])
  for (const row of stored) expect(row.id).toMatch(/^[0-9a-f]{32}$/)
  await backUp(project, archivePath)
  const idOf = (name: string): string => stored.find((row) => row.name === name)?.id ?? ''
  return {
    project,
    archivePath,
    note,
    noteThroughTableId,
    clientIds: {
      marceau: idOf('Boulangerie Marceau'),
      vasseur: idOf('Fromagerie Vasseur'),
      lemoine: idOf('Épicerie Lemoine'),
    },
  }
}

/** Restore the client desk into an empty PostgreSQL database, start it there, and run `check`. */
async function withClientDeskOnPostgres(
  check: (restored: CliServerResult, desk: ClientDeskBackup, databaseUrl: string) => Promise<void>,
  options: Parameters<typeof backUpClientDesk>[0] = {}
): Promise<void> {
  const desk = await backUpClientDesk(options)
  const databaseUrl = await createEmptyDatabase()
  const target = await emptyTarget(desk.project.scratch, 'desk-on-postgres')
  let restored: CliServerResult | undefined
  try {
    const result = await restoreIntoPostgres(desk.archivePath, target, databaseUrl)
    expect(result.stderr).not.toMatch(/^Error:/m)
    expect(result.exitCode).toBe(0)
    restored = await bootOnPostgres(target, databaseUrl)
    await check(restored, desk, databaseUrl)
  } finally {
    await restored?.cleanup()
    await dropReleasedBaseline(databaseUrl)
    await rm(desk.project.scratch, { recursive: true, force: true })
  }
}

/** CLI-BACKUP-RESTORE-041, the criterion's body. */
async function expectRecordRulesFollowHexIdsOnPostgres(): Promise<void> {
  // GIVEN: The client desk backed up on SQLite, every client id and every
  // engine reference to one in the 32-hex form
  // WHEN: It is restored into an empty PostgreSQL database and starts there
  await withClientDeskOnPostgres(async (restored, { clientIds, note }) => {
    const marceau = hyphenatedUuid(clientIds.marceau)
    const claire = await signedIn(restored.url)
    const lucie = await signedInAs(restored.url, LUCIE)
    try {
      // THEN: The review still freezes Marceau: a change is refused naming it,
      // and the review is listed on the record, waiting and locking
      const edit = await claire.patch(`/api/tables/clients/records/${marceau}`, {
        data: { fields: { city: 'Lyon' } },
      })
      expect.soft(edit.status()).toBe(409)
      expect.soft((await edit.text()).toLowerCase()).toContain('approval')
      const approvals = await claire.get(`/api/tables/clients/records/${marceau}/approvals`)
      expect(approvals.status()).toBe(200)
      expect
        .soft(((await approvals.json()) as { readonly approvals: readonly unknown[] }).approvals)
        .toEqual([expect.objectContaining({ status: 'pending', locked: true })])
      // AND: Claire's comment is still on Marceau
      const comments = await claire.get(`/api/tables/clients/records/${marceau}/comments`)
      expect(comments.status()).toBe(200)
      expect.soft(await comments.text()).toContain(note)
      // AND: Lucie still lists the client she is granted, and reads it
      expect.soft(await listedClientNames(lucie)).toEqual(['Boulangerie Marceau'])
      expect.soft((await lucie.get(`/api/tables/clients/records/${marceau}`)).status()).toBe(200)
      // AND (control): the other client stays out of her reach
      const vasseur = hyphenatedUuid(clientIds.vasseur)
      expect.soft((await lucie.get(`/api/tables/clients/records/${vasseur}`)).status()).toBe(404)
    } finally {
      await lucie.dispose()
      await claire.dispose()
    }
  })
}

/** CLI-BACKUP-RESTORE-042, the criterion's body. */
async function expectRecordLinksFollowHexIdsOnPostgres(): Promise<void> {
  // GIVEN: The client desk backed up on SQLite, every client id and every
  // engine reference to one in the 32-hex form
  // WHEN: It is restored into an empty PostgreSQL database and starts there
  await withClientDeskOnPostgres(async (restored, { clientIds }, databaseUrl) => {
    const marceau = hyphenatedUuid(clientIds.marceau)
    const lemoine = hyphenatedUuid(clientIds.lemoine)
    const claire = await signedIn(restored.url)
    const lucie = await signedInAs(restored.url, LUCIE)
    try {
      // THEN: Lucie's notification names Marceau under its id, and the id answers
      expect
        .soft((await notificationsOf(lucie)).map((n) => n.source))
        .toEqual([{ table: 'clients', recordId: marceau }])
      expect.soft((await lucie.get(`/api/tables/clients/records/${marceau}`)).status()).toBe(200)
      // AND: The form's submission names the client it created under its id,
      // and the id answers
      const inbox = await claire.get('/api/admin/forms/new-client/submissions')
      expect(inbox.status()).toBe(200)
      const { items } = (await inbox.json()) as {
        readonly items: readonly {
          readonly _admin: {
            readonly linkedRecord?: { readonly table: string; readonly id: string } | null
          }
        }[]
      }
      expect
        .soft(items.map((item) => item._admin.linkedRecord))
        .toEqual([{ table: 'clients', id: lemoine }])
      const created = await claire.get(`/api/tables/clients/records/${lemoine}`)
      expect.soft(created.status()).toBe(200)
      // AND: Claire's favorite names Marceau under its id
      const favorites = await claire.get('/api/favorites')
      expect(favorites.status()).toBe(200)
      expect.soft(await favorites.text()).toContain(marceau)
    } finally {
      await lucie.dispose()
      await claire.dispose()
    }
    // AND: No engine column names a client in the 32-hex form any more
    const leftovers: string[] = []
    for (const [, table, tableColumn, idColumn, extra] of CLIENT_REFERENCE_COLUMNS) {
      // A table the engine creates on first use may not exist on this database
      const [present] = await pgRows<{ readonly present: boolean }>(
        databaseUrl,
        `SELECT to_regclass('${table}') IS NOT NULL AS present`
      )
      if (present?.present !== true) continue
      const rows = await pgRows<{ readonly n: number }>(
        databaseUrl,
        `SELECT count(*)::int AS n FROM ${table}
          WHERE ${tableColumn} = 'clients' AND ${idColumn} ~ '^[0-9a-f]{32}$'${extra === '' ? '' : ` AND ${extra}`}`
      )
      if ((rows[0]?.n ?? 0) > 0) leftovers.push(`${table}.${idColumn}`)
    }
    const grants = await pgRows<{ readonly n: number }>(
      databaseUrl,
      `SELECT count(*)::int AS n FROM system.user_access
        WHERE table_slug = 'clients'
          AND EXISTS (SELECT 1 FROM unnest(record_ids) AS r(id) WHERE r.id ~ '^[0-9a-f]{32}$')`
    )
    if ((grants[0]?.n ?? 0) > 0) leftovers.push('system.user_access.record_ids')
    expect.soft(leftovers).toEqual([])
  })
}

/** CLI-BACKUP-RESTORE-043, the criterion's body. */
async function expectAppTableValuesUntouchedOnPostgres(): Promise<void> {
  // GIVEN: The client desk backed up on SQLite, whose own import log keeps an
  // old CRM's 32-hex id for a client in text fields named `table_name` and
  // `record_id`
  // WHEN: It is restored into an empty PostgreSQL database
  await withClientDeskOnPostgres(async (restored) => {
    const claire = await signedIn(restored.url)
    try {
      // THEN: The import log reads exactly what was written into it
      const listing = await claire.get('/api/tables/import_log/records')
      expect(listing.status()).toBe(200)
      const { records } = (await listing.json()) as {
        readonly records: readonly { readonly fields: Readonly<Record<string, unknown>> }[]
      }
      expect(records.map((record) => record.fields)).toEqual([
        expect.objectContaining({
          table_name: 'clients',
          record_id: IMPORTED_CRM_ID,
          note: 'Old CRM id of Marceau',
        }),
      ])
    } finally {
      await claire.dispose()
    }
  })
}

/** CLI-BACKUP-RESTORE-044, the criterion's body. */
async function expectTableIdAddressedThreadFollowsOnPostgres(): Promise<void> {
  // GIVEN: The client desk backed up on SQLite, where Claire also posted a
  // comment on Marceau through the table's id and Lucie marked Marceau's thread
  // read through it, both stored under the id "1" and the 32-hex record id
  // WHEN: It is restored into an empty PostgreSQL database and starts there
  await withClientDeskOnPostgres(
    async (restored, { clientIds, note, noteThroughTableId }) => {
      const marceau = hyphenatedUuid(clientIds.marceau)
      const claire = await signedIn(restored.url)
      const lucie = await signedInAs(restored.url, LUCIE)
      try {
        // THEN: Marceau's thread holds both comments, read by the table's name
        const byName = await claire.get(`/api/tables/clients/records/${marceau}/comments`)
        expect(byName.status()).toBe(200)
        const byNameText = await byName.text()
        expect.soft(byNameText).toContain(note)
        expect.soft(byNameText).toContain(noteThroughTableId ?? '(no note)')
        // AND: the same thread, read through the table's id
        const byId = await claire.get(`/api/tables/1/records/${marceau}/comments`)
        expect(byId.status()).toBe(200)
        expect.soft(await byId.text()).toContain(noteThroughTableId ?? '(no note)')
        // AND: Lucie has still read every comment on Marceau
        const lucieThread = await lucie.get(`/api/tables/clients/records/${marceau}/comments`)
        expect(lucieThread.status()).toBe(200)
        expect
          .soft(((await lucieThread.json()) as { readonly unreadCount?: number }).unreadCount)
          .toBe(0)
      } finally {
        await lucie.dispose()
        await claire.dispose()
      }
    },
    { throughTableId: true }
  )
}

// ─── A PostgreSQL backup onto a PostgreSQL database that already holds the app ─

/** Run a multi-statement SQL script on its own connection. */
async function pgScript(databaseUrl: string, script: string): Promise<void> {
  const pool = new Pool({ connectionString: databaseUrl })
  try {
    await pool.query(script)
  } finally {
    await pool.end()
  }
}

/**
 * A PostgreSQL database holding Atelier Marceau as it stands after the backup:
 * a third client, and a table a later release added. When `withNeighbour`, a
 * reporting schema another tool keeps sits beside it.
 */
async function populatedAtelierDatabase(withNeighbour: boolean): Promise<string> {
  const databaseUrl = await createEmptyDatabase()
  await pgScript(
    databaseUrl,
    atelierOnPostgres(
      [...BACKED_UP_CLIENTS, [3, 'Fromagerie Dubois']],
      [
        'CREATE TABLE public.waitlist (id serial PRIMARY KEY, email text NOT NULL);',
        "INSERT INTO public.waitlist (email) VALUES ('hello@fromagerie-dubois.example');",
        ...(withNeighbour
          ? [
              'CREATE SCHEMA reporting;',
              'CREATE TABLE reporting.monthly_totals (month text PRIMARY KEY, total numeric NOT NULL);',
              "INSERT INTO reporting.monthly_totals VALUES ('2026-09', 18420.50);",
            ]
          : []),
      ]
    )
  )
  return databaseUrl
}

/** CLI-BACKUP-RESTORE-029, shared by the criterion and the regression. */
async function expectPopulatedPostgresRefusedWithoutForce(): Promise<void> {
  // GIVEN: A PostgreSQL backup of Atelier Marceau taken with two clients, and
  // the database it came from, which has since gained a third client
  const scratch = await mkdtemp(join(tmpdir(), 'sovrium-restore-pg-occupied-'))
  const archivePath = await craftPostgresArchive(scratch, atelierOnPostgres(BACKED_UP_CLIENTS))
  const databaseUrl = await populatedAtelierDatabase(false)
  const emptyUrl = await createEmptyDatabase()
  const psql = await postgresClientTools(scratch)
  const target = await emptyTarget(scratch, 'occupied')
  try {
    // WHEN: The operator restores the backup into it without --force
    const result = await restoreIntoPostgres(archivePath, target, databaseUrl, {
      env: { PATH: psql.path },
    })

    // THEN: The restore refuses up front, saying what the database holds
    expect(result.exitCode).toBe(1)
    expect(result.stderr).toMatch(
      /^Error: DATABASE_URL names a PostgreSQL database that is not empty \(it holds 6 tables, among them auth\.user\) — nothing was restored\.$/m
    )
    // AND: The guidance names the two ways forward: --force, or an empty database
    expect(result.stderr).toContain('--force')
    expect(result.stderr).toContain('empty database')
    // AND: psql never ran, and the database still holds today's data
    expect(await psql.replays()).toEqual([])
    expect(await postgresClients(databaseUrl)).toEqual([
      'Boulangerie Marceau',
      'Librairie des Halles',
      'Fromagerie Dubois',
    ])
    // AND: No key or config file was written
    expect(await listTree(target.dataDir)).toEqual([])
    expect(await listTree(target.projectDir)).toEqual([])

    // WHEN: The same backup is restored into an empty database, without --force
    const intoEmpty = await restoreIntoPostgres(
      archivePath,
      await emptyTarget(scratch, 'empty'),
      emptyUrl,
      { env: { PATH: psql.path } }
    )

    // THEN: That restore succeeds and brings back the two clients
    expect(intoEmpty.stderr).not.toMatch(/^Error:/m)
    expect(intoEmpty.exitCode).toBe(0)
    expect(intoEmpty.stdout).toContain('Database: PostgreSQL')
    expect(await postgresClients(emptyUrl)).toEqual(['Boulangerie Marceau', 'Librairie des Halles'])
  } finally {
    await dropReleasedBaseline(databaseUrl)
    await dropReleasedBaseline(emptyUrl)
    await rm(scratch, { recursive: true, force: true })
  }
}

/** CLI-BACKUP-RESTORE-030, shared by the criterion and the regression. */
async function expectForcedRestoreReplacesPostgres(): Promise<void> {
  // GIVEN: The same backup, and the database it came from: a third client, a
  // table a later release added, and a reporting schema another tool keeps
  const scratch = await mkdtemp(join(tmpdir(), 'sovrium-restore-pg-force-'))
  const archivePath = await craftPostgresArchive(scratch, atelierOnPostgres(BACKED_UP_CLIENTS))
  const databaseUrl = await populatedAtelierDatabase(true)
  const psql = await postgresClientTools(scratch)
  const target = await emptyTarget(scratch, 'forced')
  try {
    // WHEN: The operator restores it with --force
    const result = await restoreIntoPostgres(archivePath, target, databaseUrl, {
      args: ['--force'],
      env: { PATH: psql.path },
    })

    // THEN: The restore succeeds
    expect(result.stderr).not.toMatch(/^Error:/m)
    expect(result.exitCode).toBe(0)
    expect(result.stdout).toContain('Database: PostgreSQL')
    // AND: The database holds exactly the backup's data: two clients, the
    // backup's invoice, one account, and no trace of the later release's table
    expect(await postgresClients(databaseUrl)).toEqual([
      'Boulangerie Marceau',
      'Librairie des Halles',
    ])
    expect(await pgRows(databaseUrl, 'SELECT count(*)::int AS n FROM public.invoices')).toEqual([
      { n: 1 },
    ])
    expect(await pgRows(databaseUrl, 'SELECT email FROM auth."user"')).toEqual([
      { email: ADMIN_EMAIL },
    ])
    expect(await relationExists(databaseUrl, 'public.waitlist')).toBe(false)
    // AND: psql ran once, in one transaction
    const calls = await psql.replays()
    expect(calls).toHaveLength(1)
    expect(calls[0]).toContain('--single-transaction')
    // AND: What is not the app's is kept: the other tool's schema and its row,
    // and the installed vector extension
    expect(await pgRows(databaseUrl, 'SELECT month FROM reporting.monthly_totals')).toEqual([
      { month: '2026-09' },
    ])
    expect(
      await pgRows(databaseUrl, "SELECT extname FROM pg_extension WHERE extname = 'vector'")
    ).toEqual([{ extname: 'vector' }])
    // AND: The key and the config file were written
    expect(await listTree(target.dataDir)).toEqual(['encryption-key'])
    expect(await listTree(target.projectDir)).toEqual(['app.yaml'])
  } finally {
    await dropReleasedBaseline(databaseUrl)
    await rm(scratch, { recursive: true, force: true })
  }
}

/** CLI-BACKUP-RESTORE-031, shared by the criterion and the regression. */
async function expectFailedForcedReplayLeavesPostgres(): Promise<void> {
  // GIVEN: A backup whose dump fails at its very last statement (an invoice
  // for a client the dump never wrote), and the populated database
  const scratch = await mkdtemp(join(tmpdir(), 'sovrium-restore-pg-rollback-'))
  const archivePath = await craftPostgresArchive(
    scratch,
    atelierOnPostgres(BACKED_UP_CLIENTS, [
      "INSERT INTO public.invoices (client_id, status) VALUES (99, 'sent');",
    ])
  )
  const databaseUrl = await populatedAtelierDatabase(false)
  const psql = await postgresClientTools(scratch)
  const target = await emptyTarget(scratch, 'rolled-back')
  try {
    // WHEN: The operator restores it with --force
    const result = await restoreIntoPostgres(archivePath, target, databaseUrl, {
      args: ['--force'],
      env: { PATH: psql.path },
    })

    // THEN: The restore fails, naming psql's error
    expect(result.exitCode).toBe(1)
    expect(result.stderr).toMatch(
      /^Error: Sovrium could not replay the PostgreSQL dump with psql, and the restore stopped there\.$/m
    )
    expect(result.stderr).toContain('violates foreign key constraint')
    // AND: It says the database was left as it was
    expect(result.stderr).toContain('The PostgreSQL database was left as it was')
    // AND: It does not recommend --force, the flag that was already given
    expect(result.stderr).not.toContain('--force')
    // AND: The database is exactly as it was before the restore
    expect(await postgresClients(databaseUrl)).toEqual([
      'Boulangerie Marceau',
      'Librairie des Halles',
      'Fromagerie Dubois',
    ])
    expect(await relationExists(databaseUrl, 'public.waitlist')).toBe(true)
    expect(await pgRows(databaseUrl, 'SELECT count(*)::int AS n FROM auth."user"')).toEqual([
      { n: 1 },
    ])
  } finally {
    await dropReleasedBaseline(databaseUrl)
    await rm(scratch, { recursive: true, force: true })
  }
}

/** CLI-BACKUP-RESTORE-032, shared by the criterion and the regression. */
async function expectRestoreHelpSaysWhatForceReplaces(): Promise<void> {
  // GIVEN: The installed binary
  // WHEN: The operator reads the restore command's help
  const help = await captureCliCommand('restore', ['--help'], { timeout: 30_000 })

  // THEN: The --force option says what it replaces on PostgreSQL, before the
  // next option starts: the app's schemas and tables, in one transaction
  expect(help.exitCode).toBe(0)
  const force = help.stdout.slice(help.stdout.indexOf('--force'), help.stdout.indexOf('--help'))
  expect(force).toContain('PostgreSQL')
  expect(force).toContain('one transaction')
  expect(force).toContain('never a running server')
}

/** The settings of a server that keeps its uploads in `folder`. */
const uploadsInto = (folder: string) => ({
  STORAGE_PROVIDER: 'local',
  STORAGE_LOCAL_DIRECTORY: folder,
})

/** Every file below a directory with its sha256, to tell whether a command changed any of them. */
async function treeDigests(dir: string): Promise<Readonly<Record<string, string>>> {
  const paths = await listTree(dir)
  const digests = await Promise.all(
    paths.map(async (path) => [path, sha256(await readFile(join(dir, path)))] as const)
  )
  return Object.fromEntries(digests)
}

/**
 * CLI-BACKUP-RESTORE-047 on PostgreSQL, where the uploads are matched with the
 * records of the database once the dump is replayed.
 */
async function expectPostgresRestoreLeavesEnvironmentFilesOut(
  scratch: string,
  archivedEnv: Buffer
): Promise<void> {
  // GIVEN: a PostgreSQL backup that holds an environment file in its project,
  // and an upload a customer named .env, described by the database
  const { 'database/database.db': _sqlite, ...others } = await craftedEntries(scratch)
  const dump = atelierOnPostgres(BACKED_UP_CLIENTS, describedUpload('tickets/.env'))
  const archivePath = await craftArchive(scratch, {
    engineVersion: ENGINE_VERSION,
    database: { dialect: 'postgres', path: 'database/dump.sql' },
    entries: {
      ...others,
      'database/dump.sql': Buffer.from(dump),
      'project/.env': archivedEnv,
      'storage/tickets/.env': archivedEnv,
    },
  })
  const target = await emptyTarget(scratch, 'env-postgres')
  const ownEnv = `BANK_API_TOKEN=${ENV_FILE_SECRET}\n`
  await writeFile(join(target.projectDir, '.env'), ownEnv)
  const databaseUrl = await createEmptyDatabase()
  const { path } = await postgresClientTools(scratch)
  try {
    for (const flags of [[], ['--force']]) {
      // WHEN: the operator restores it over their own .env, then again with --force
      const restored = await restoreIntoPostgres(archivePath, target, databaseUrl, {
        args: flags,
        env: { PATH: path },
      })
      const output = `${flags.join(' ')}\n${restored.stdout}\n${restored.stderr}`

      // THEN: the rows are back, their .env is as they wrote it, and the other is named
      expect(restored.exitCode, output).toBe(0)
      expect(await postgresClients(databaseUrl), output).toEqual(
        BACKED_UP_CLIENTS.map(([, name]) => name)
      )
      expect(await readFile(join(target.projectDir, '.env'), 'utf8'), output).toBe(ownEnv)
      expect(output).toMatch(/left out \.env(?![\w-]|\.\w)/i)
      expect(output).not.toContain('hugo.lambert')

      // AND: the customer's upload is back, whatever its name
      const upload = await readFile(join(target.dataDir, 'storage', 'tickets', '.env'))
      expect(upload, output).toEqual(archivedEnv)
    }
  } finally {
    await dropReleasedBaseline(databaseUrl)
  }
}

/** CLI-BACKUP-RESTORE-047: shared by its @spec and the @regression. */
async function expectRestoreLeavesEnvironmentFilesOut(): Promise<void> {
  // GIVEN: an archive whose config files hold two environment files and an
  // example, and whose uploads hold a file a customer named .env
  const scratch = await mkdtemp(join(tmpdir(), 'sovrium-backup-env-'))
  const archivedEnv = Buffer.from('AUTH_ADMIN_EMAIL=hugo.lambert@atelier-lambert.example\n')
  const example = 'BANK_API_TOKEN=\n'
  const archivePath = await craftArchive(scratch, {
    engineVersion: ENGINE_VERSION,
    entries: {
      ...(await craftedEntries(scratch)),
      'database/database.db': await sqliteBytesDescribingUpload(scratch, 'tickets/.env'),
      'project/.env': archivedEnv,
      'project/config/.ENV.production': archivedEnv,
      'project/.env.example': Buffer.from(example),
      'storage/tickets/.env': archivedEnv,
    },
  })
  const target = await emptyTarget(scratch, 'env')
  const occupied = await emptyTarget(scratch, 'own-env')
  const ownEnv = `BANK_API_TOKEN=${ENV_FILE_SECRET}\n`

  try {
    // WHEN: the operator restores the archive into a new folder
    const restored = await restore(archivePath, target)
    const output = `${restored.stdout}\n${restored.stderr}`

    // THEN: the folder holds the config and the example, and no other
    // environment file
    expect(restored.exitCode, output).toBe(0)
    expect(await listTree(target.projectDir)).toEqual(['.env.example', 'app.yaml'])
    expect(await readFile(join(target.projectDir, '.env.example'), 'utf8')).toBe(example)

    // AND: the report names both files it left out, without their content
    expect(output).toMatch(/left out/i)
    expect(output).toMatch(/(?<![\w.-])\.env(?![\w-]|\.\w)/)
    expect(output).toContain('config/.ENV.production')
    expect(output).not.toContain('hugo.lambert')
    expect(output).toContain('Config: 2 files')

    // AND: the customer's upload is back, whatever its name
    const upload = await readFile(join(target.dataDir, 'storage', 'tickets', '.env'))
    expect(upload).toEqual(archivedEnv)

    // WHEN: the operator writes their own .env, then restores again with --force
    await writeFile(join(target.projectDir, '.env'), ownEnv)
    const forced = await restore(archivePath, target, ['--force'])

    // THEN: the archive is restored again and their .env is as they wrote it
    expect(forced.exitCode, `${forced.stdout}\n${forced.stderr}`).toBe(0)
    expect(await readFile(join(target.projectDir, '.env'), 'utf8')).toBe(ownEnv)

    // WHEN: they restore into a folder that holds nothing but such a .env,
    // without --force
    await writeFile(join(occupied.projectDir, '.env'), ownEnv)
    const beside = await restore(archivePath, occupied)

    // THEN: it is not in the way, and it is kept
    expect(beside.exitCode, `${beside.stdout}\n${beside.stderr}`).toBe(0)
    expect(await readFile(join(occupied.projectDir, '.env'), 'utf8')).toBe(ownEnv)

    // AND: a backup of an app on PostgreSQL comes back by the same rule
    await expectPostgresRestoreLeavesEnvironmentFilesOut(scratch, archivedEnv)
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}

/** CLI-BACKUP-RESTORE-050: shared by its @spec and the @regression. */
async function expectUploadsRefusedInProjectFolder(): Promise<void> {
  // GIVEN: an operator's project folder, inside a folder of apps, holding
  // their .env and a page they wrote after the backup
  const scratch = await mkdtemp(join(tmpdir(), 'sovrium-restore-own-folder-'))
  const target = await emptyTarget(join(scratch, 'srv'), 'atelier')
  const linked = join(scratch, 'linked-atelier')
  const archivedEnv = 'ATELIER_NOTE=from the archive\n'
  const ownEnv = `BANK_API_TOKEN=${ENV_FILE_SECRET}\n`
  await writeFile(join(target.projectDir, '.env'), ownEnv)
  await mkdir(join(target.projectDir, 'content'))
  await writeFile(join(target.projectDir, 'content', 'hours.md'), '# Open on Monday\n')
  await symlink(target.projectDir, linked)

  // AND: an archive whose uploads hold a file named .env
  const archivePath = await craftArchive(scratch, {
    engineVersion: ENGINE_VERSION,
    entries: {
      ...(await craftedEntries(scratch)),
      'database/database.db': await sqliteBytesDescribingUpload(scratch, '.env'),
      'storage/.env': Buffer.from(archivedEnv),
    },
  })
  const before = await treeDigests(join(scratch, 'srv'))
  expect(Object.keys(before)).toHaveLength(2)

  /** The restore is refused, names the setting, and every file is as it was. */
  const expectRefused = async (folder: string, flags: readonly string[]): Promise<void> => {
    const refused = await restore(archivePath, target, flags, uploadsInto(folder))
    const output = `${refused.stdout}\n${refused.stderr}`
    expect(await treeDigests(join(scratch, 'srv')), output).toEqual(before)
    expect(refused.exitCode, output).toBe(1)
    expect(output).toContain('STORAGE_LOCAL_DIRECTORY')
    expect(output).toMatch(/nothing was restored/i)
    // The way out is another folder, never a flag they would add or gave
    expect(output).not.toContain('--force')
  }

  try {
    // WHEN: they restore with the uploads set to go to the project folder
    // THEN: it is refused and no file changed
    await expectRefused(target.projectDir, [])

    // WHEN: they pass --force
    // THEN: it is refused all the same
    await expectRefused(target.projectDir, ['--force'])

    // WHEN: the uploads folder is a link that leads to the project folder
    // THEN: it is refused
    await expectRefused(linked, ['--force'])

    // WHEN: the uploads folder is the one that holds the project folder
    // THEN: it is refused
    await expectRefused(join(scratch, 'srv'), ['--force'])

    // WHEN: they give the uploads a folder of their own inside the project
    const uploads = join(target.projectDir, 'uploads')
    const restored = await restore(archivePath, target, ['--force'], uploadsInto(uploads))

    // THEN: the backup is restored, the upload is in that folder, and what
    // they wrote is as it was
    expect(restored.exitCode, `${restored.stdout}\n${restored.stderr}`).toBe(0)
    expect(await readFile(join(uploads, '.env'), 'utf8')).toBe(archivedEnv)
    expect(await readFile(target.configPath, 'utf8')).toBe('name: atelier-marceau\n')
    expect(await readFile(join(target.projectDir, '.env'), 'utf8')).toBe(ownEnv)
    expect(await readFile(join(target.projectDir, 'content', 'hours.md'), 'utf8')).toBe(
      '# Open on Monday\n'
    )
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}

/** CLI-BACKUP-RESTORE-051: shared by its @spec and the @regression. */
async function expectBackupLeavesProjectEnvOut(): Promise<void> {
  // GIVEN: a small install whose uploads go to the project folder itself,
  // which holds its .env, with one invoice uploaded
  const scratch = await mkdtemp(join(tmpdir(), 'sovrium-backup-own-folder-'))
  const project = await emptyTarget(scratch, 'atelier')
  await writeFile(project.configPath, 'name: atelier-marceau\n')
  await writeFile(join(project.projectDir, '.env'), `BANK_API_TOKEN=${ENV_FILE_SECRET}\n`)
  await mkdir(join(project.projectDir, 'invoices'))
  await writeFile(join(project.projectDir, 'invoices', 'facture-F-2026-0412.txt'), INVOICE_BYTES)
  await writeFile(join(project.dataDir, 'database.db'), await sqliteBytes(scratch))
  await writeFile(join(project.dataDir, 'encryption-key'), `${'ab'.repeat(32)}\n`)
  const archivePath = join(scratch, 'atelier.tar.gz')

  try {
    // WHEN: the operator backs it up
    const backup = await captureCliCommand(
      'backup',
      [project.configPath, '--output', archivePath],
      {
        cwd: project.projectDir,
        env: {
          ...sqliteEnv(project.dataDir),
          STORAGE_PROVIDER: 'local',
          STORAGE_LOCAL_DIRECTORY: project.projectDir,
        },
        timeout: 60_000,
      }
    )
    expect(backup.exitCode, `${backup.stdout}\n${backup.stderr}`).toBe(0)

    // THEN: the invoice is in the archive
    const entries = await readArchive(archivePath)
    expect([...entries.keys()]).toContain('storage/invoices/facture-F-2026-0412.txt')

    // AND: no entry is the .env, and none holds what it says
    expect([...entries.keys()].filter((path) => /(^|\/)\.env$/.test(path))).toEqual([])
    expect(
      [...entries.values()].some((bytes) =>
        new TextDecoder().decode(bytes).includes(ENV_FILE_SECRET)
      )
    ).toBe(false)
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}

test.describe('US-CLI-COMMANDS-BACKUP-RESTORE: Back up and restore a whole install with one command', () => {
  // ─── @spec tests ──────────────────────────────────────────────────────────

  test(
    'CLI-BACKUP-RESTORE-001: sovrium backup writes one archive holding the database, the key, the config tree and the uploads, each listed in manifest.json with its sha256',
    { tag: ['@spec', '@domain:cli'] },
    async ({ mockServer }) => {
      test.setTimeout(120_000)

      // GIVEN: Atelier Marceau running on SQLite, with a client row, an uploaded
      // invoice and a stored bank credential, and a `.env` holding a secret
      const project = await writeProject(mockServer)
      const server = await boot(project, adminEnv)
      try {
        await populate(server, mockServer)
        const archivePath = join(project.scratch, 'atelier-2026-10-06.tar.gz')
        const before = Date.now()

        // WHEN: The operator backs it up while the server keeps serving
        const backup = await captureCliCommand(
          'backup',
          [project.configPath, '--output', archivePath],
          { env: sqliteEnv(project.dataDir), timeout: 60_000 }
        )

        // THEN: One archive is written and the command says where, with its size
        expect(backup.exitCode).toBe(0)
        expect(backup.stdout).toMatch(
          new RegExp(
            `^Backup written to ${escapeRegExp(archivePath)} \\(\\d+ files, \\d+(\\.\\d)? (KB|MB)\\)\\.$`,
            'm'
          )
        )
        // AND: It says, on stderr, that the secrets file is not in it
        expect(backup.stderr).toContain('.env')

        // AND: The manifest identifies the engine, the dialect and the moment
        const entries = await readArchive(archivePath)
        const manifest = manifestOf(entries)
        expect(manifest.format).toBe('sovrium-backup')
        expect(manifest.formatVersion).toBe(1)
        expect(manifest.engineVersion).toBe(ENGINE_VERSION)
        expect(manifest.app).toEqual({ name: 'atelier-marceau', config: 'project/app.yaml' })
        expect(manifest.database).toEqual({ dialect: 'sqlite', path: 'database/database.db' })
        const createdAt = Date.parse(manifest.createdAt)
        expect(createdAt).toBeGreaterThanOrEqual(before - 1000)
        expect(createdAt).toBeLessThanOrEqual(Date.now())

        // AND: The database is a consistent SQLite copy taken online
        const database = entries.get('database/database.db')
        expect(new TextDecoder().decode(database?.slice(0, 15))).toBe('SQLite format 3')

        // AND: The key that decrypts the stored credential travels with it
        expect(manifest.encryptionKey).toEqual({ source: 'file', path: 'encryption-key' })
        expect(Buffer.from(entries.get('encryption-key') ?? [])).toEqual(
          await readFile(join(project.dataDir, 'encryption-key'))
        )

        // AND: The config tree comes whole — the `$ref` target with the entry file
        expect(Buffer.from(entries.get('project/app.yaml') ?? []).toString('utf8')).toBe(
          APP_YAML(mockServer)
        )
        expect(Buffer.from(entries.get('project/config/tables.yaml') ?? []).toString('utf8')).toBe(
          TABLES_YAML
        )

        // AND: The uploaded invoice is in it, byte for byte, beside the mark
        // naming the store the folder is
        expect(manifest.storage).toEqual({ provider: 'local', path: 'storage/' })
        const mark = new TextDecoder().decode(entries.get(`storage/${STORE_MARK}`))
        expect(mark.split('\n')[0]).toMatch(STORE_ID)
        const uploads = [...entries].filter(
          ([path]) => path.startsWith('storage/') && path !== `storage/${STORE_MARK}`
        )
        expect(uploads).toHaveLength(1)
        expect(Buffer.from(uploads[0]?.[1] ?? [])).toEqual(INVOICE_BYTES)

        // AND: Every entry but the manifest is listed, and every size and sha256 is true
        const listed = manifest.files.map((file) => file.path).sort()
        const archived = [...entries.keys()].filter((path) => path !== 'manifest.json').sort()
        expect(listed).toEqual(archived)
        for (const file of manifest.files) {
          const bytes = entries.get(file.path) ?? new Uint8Array()
          expect(file.size, file.path).toBe(bytes.byteLength)
          expect(file.sha256, file.path).toBe(sha256(bytes))
        }

        // AND: The `.env` is excluded, says so, and its secret appears nowhere
        expect(manifest.excluded.map((entry) => entry.path)).toContain('.env')
        expect(archived.some((path) => path.endsWith('.env'))).toBe(false)
        for (const bytes of entries.values()) {
          expect(Buffer.from(bytes).includes(ENV_FILE_SECRET)).toBe(false)
        }

        // WHEN: The operator backs up without naming a file
        const outDir = join(project.scratch, 'out')
        await mkdir(outDir)
        const unnamed = await captureCliCommand('backup', [project.configPath], {
          cwd: outDir,
          env: sqliteEnv(project.dataDir),
          timeout: 60_000,
        })

        // THEN: A dated archive lands in the current directory, and its path is printed
        expect(unnamed.exitCode).toBe(0)
        const written = await readdir(outDir)
        expect(written).toHaveLength(1)
        expect(written[0]).toMatch(/^sovrium-backup-atelier-marceau-\d{8}-\d{6}\.tar\.gz$/)
        expect(unnamed.stdout).toContain(written[0])
      } finally {
        await server.cleanup()
        await rm(project.scratch, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-BACKUP-RESTORE-002: when the encryption key comes from SOVRIUM_ENCRYPTION_KEY, the archive records that and carries no key',
    { tag: ['@spec', '@domain:cli'] },
    async ({ mockServer }) => {
      test.setTimeout(90_000)

      // GIVEN: Atelier Marceau running with its key supplied by the environment,
      // so no key file exists in the data directory
      const envKey = 'cd'.repeat(32)
      const project = await writeProject(mockServer)
      const server = await boot(project, { ...adminEnv, SOVRIUM_ENCRYPTION_KEY: envKey })
      try {
        const archivePath = join(project.scratch, 'atelier-env-key.tar.gz')

        // WHEN: The operator backs it up with the same environment
        const backup = await captureCliCommand(
          'backup',
          [project.configPath, '--output', archivePath],
          {
            env: { ...sqliteEnv(project.dataDir), SOVRIUM_ENCRYPTION_KEY: envKey },
            timeout: 60_000,
          }
        )

        // THEN: The backup succeeds without a key entry, and the manifest says
        // where the key lives instead of pretending it is included
        expect(backup.exitCode).toBe(0)
        const entries = await readArchive(archivePath)
        expect(entries.has('encryption-key')).toBe(false)
        expect(manifestOf(entries).encryptionKey).toEqual({
          source: 'environment',
          variable: 'SOVRIUM_ENCRYPTION_KEY',
          included: false,
        })
        // AND: The value itself is nowhere in the archive
        for (const bytes of entries.values()) {
          expect(Buffer.from(bytes).includes(envKey)).toBe(false)
        }

        // AND: The operator is told, on stderr, which variable to keep safe
        expect(backup.stderr).toContain('SOVRIUM_ENCRYPTION_KEY')
      } finally {
        await server.cleanup()
        await rm(project.scratch, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-BACKUP-RESTORE-003: on PostgreSQL without pg_dump on PATH, sovrium backup refuses, names the tool and writes nothing',
    { tag: ['@spec', '@domain:cli'] },
    async ({ mockServer }) => {
      // GIVEN: A project pointed at PostgreSQL, and a PATH holding only bun —
      // no pg_dump. The database address is unreachable on purpose: the
      // refusal must come from the missing tool, before any connection.
      const project = await writeProject(mockServer)
      const bin = join(project.scratch, 'bin')
      await mkdir(bin)
      await symlink(process.execPath, join(bin, 'bun'))
      const archivePath = join(project.scratch, 'atelier-postgres.tar.gz')

      try {
        // WHEN: The operator backs it up
        const backup = await captureCliCommand(
          'backup',
          [project.configPath, '--output', archivePath],
          {
            env: {
              ...sqliteEnv(project.dataDir),
              DATABASE_URL: 'postgresql://atelier:atelier@127.0.0.1:1/atelier',
              PATH: bin,
            },
            timeout: 60_000,
          }
        )

        // THEN: It refuses, saying what is missing and that nothing was written
        expect(backup.exitCode).toBe(1)
        expect(backup.stderr).toMatch(/^Error: .*pg_dump.* — nothing was written\.$/m)
        // AND: The guidance names a way forward rather than leaving the operator stuck
        expect(backup.stderr).toMatch(/PostgreSQL client/)
        // AND: No partial archive is left behind
        await expect(stat(archivePath)).rejects.toThrow()
      } finally {
        await rm(project.scratch, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-BACKUP-RESTORE-004: sovrium restore into empty directories brings back a server that boots, serves the rows and files, and decrypts the stored credential',
    { tag: ['@spec', '@domain:cli'] },
    async ({ mockServer }) => {
      test.setTimeout(180_000)

      // GIVEN: A backup of Atelier Marceau holding a client row, an uploaded
      // invoice and an OAuth credential stored encrypted under the generated key
      const project = await writeProject(mockServer)
      const server = await boot(project, adminEnv)
      const archivePath = join(project.scratch, 'atelier-roundtrip.tar.gz')
      const populated = await (async (): Promise<Populated> => {
        try {
          const stored = await populate(server, mockServer)
          const backup = await captureCliCommand(
            'backup',
            [project.configPath, '--output', archivePath],
            { env: sqliteEnv(project.dataDir), timeout: 60_000 }
          )
          expect(backup.exitCode).toBe(0)
          return stored
        } finally {
          await server.cleanup()
        }
      })()
      const originalKey = await readFile(join(project.dataDir, 'encryption-key'))
      const target = await emptyTarget(project.scratch, 'restored')
      let restored: CliServerResult | undefined

      try {
        // WHEN: The operator restores it on a fresh machine — empty project
        // directory, empty data directory
        const result = await restore(archivePath, target)

        // THEN: It exits 0 and lists what it restored, with every checksum verified
        expect(result.exitCode).toBe(0)
        expect(result.stdout).toMatch(/^Restored /m)
        expect(result.stdout).toMatch(/^\s*Database: SQLite \(.*database\.db\)$/m)
        expect(result.stdout).toMatch(/^\s*Encryption key: .*encryption-key$/m)
        expect(result.stdout).toMatch(/^\s*Config: 2 files /m)
        expect(result.stdout).toMatch(/^\s*Storage: 1 file /m)
        expect(result.stdout).toMatch(/^\s*Checksums: (\d+) of \1 verified$/m)

        // AND: The config tree is back where it was, `$ref` target included
        expect(await readFile(target.configPath, 'utf8')).toBe(APP_YAML(mockServer))
        expect(await readFile(join(target.projectDir, 'config', 'tables.yaml'), 'utf8')).toBe(
          TABLES_YAML
        )
        // AND: The key is back, byte for byte, readable by its owner only
        const keyPath = join(target.dataDir, 'encryption-key')
        expect(await readFile(keyPath)).toEqual(originalKey)
        expect((await stat(keyPath)).mode & 0o777).toBe(0o600)

        // WHEN: The next `sovrium start` boots on what was restored — with no
        // admin named in the environment, so the account must come from the backup
        restored = await boot(target)
        const api = await signedIn(restored.url)
        try {
          // THEN: The client row is served
          const listing = await api.get('/api/tables/clients/records')
          expect(listing.status()).toBe(200)
          const { records } = (await listing.json()) as {
            readonly records: readonly { readonly fields: Readonly<Record<string, unknown>> }[]
          }
          expect(records.map((record) => record.fields['name'])).toEqual(['Boulangerie Marceau'])

          // AND: The uploaded invoice downloads byte for byte
          const download = await api.get(`/api/buckets/invoices/files/${populated.fileKey}`)
          expect(download.status()).toBe(200)
          expect(Buffer.from(await download.body())).toEqual(INVOICE_BYTES)

          // AND: The stored credential decrypts — the provider receives the very
          // token it issued before the backup, which no other key could produce
          const bearer = await syncInvoices(api, mockServer)
          expect(bearer).toBe(populated.bearer)
        } finally {
          await api.dispose()
        }
      } finally {
        await restored?.cleanup()
        await rm(project.scratch, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-BACKUP-RESTORE-005: sovrium restore refuses an archive taken by a newer engine and restores nothing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A well-formed backup whose manifest says it was taken by Sovrium v99.0.0
      const scratch = await mkdtemp(join(tmpdir(), 'sovrium-restore-newer-'))
      try {
        const archivePath = await craftArchive(scratch, {
          engineVersion: '99.0.0',
          entries: await craftedEntries(scratch),
        })
        const target = await emptyTarget(scratch, 'newer')

        // WHEN: This older binary is asked to restore it
        const result = await restore(archivePath, target)

        // THEN: It refuses, naming both versions, and says nothing was restored
        expect(result.exitCode).toBe(1)
        expect(result.stderr).toMatch(/^Error: .*v99\.0\.0.* — nothing was restored\.$/m)
        expect(result.stderr).toContain(`v${ENGINE_VERSION}`)
        // AND: The guidance names the version that can restore it
        expect(result.stderr).toMatch(/sovrium v99\.0\.0 or later/)
        // AND: Neither directory was touched
        expect(await listTree(target.dataDir)).toEqual([])
        expect(await listTree(target.projectDir)).toEqual([])
      } finally {
        await rm(scratch, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-BACKUP-RESTORE-006: sovrium restore refuses a non-empty data directory or an existing config file unless --force is passed',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A backup taken by this engine, and a data directory that already
      // holds a database
      const scratch = await mkdtemp(join(tmpdir(), 'sovrium-restore-force-'))
      try {
        const entries = await craftedEntries(scratch)
        const archivePath = await craftArchive(scratch, { engineVersion: ENGINE_VERSION, entries })
        const target = await emptyTarget(scratch, 'occupied')
        const existingDb = join(target.dataDir, 'database.db')
        const existingBytes = Buffer.from('the database someone is still using')
        await writeFile(existingDb, existingBytes)

        // WHEN: The operator restores without --force
        const refused = await restore(archivePath, target)

        // THEN: It refuses, naming the directory and the flag, and touches nothing
        expect(refused.exitCode).toBe(1)
        expect(refused.stderr).toMatch(/^Error: .* — nothing was restored\.$/m)
        expect(refused.stderr).toContain(target.dataDir)
        expect(refused.stderr).toContain('--force')
        expect(await readFile(existingDb)).toEqual(existingBytes)
        expect(await listTree(target.projectDir)).toEqual([])

        // GIVEN: An empty data directory, but a project directory whose app.yaml
        // the archive would overwrite
        const configClash = await emptyTarget(scratch, 'config-clash')
        const ownConfig = 'name: someone-elses-app\n'
        await writeFile(configClash.configPath, ownConfig)

        // WHEN: The operator restores without --force
        const clash = await restore(archivePath, configClash)

        // THEN: It refuses on the config file too, naming it
        expect(clash.exitCode).toBe(1)
        expect(clash.stderr).toContain('app.yaml')
        expect(clash.stderr).toContain('--force')
        expect(await readFile(configClash.configPath, 'utf8')).toBe(ownConfig)
        expect(await listTree(configClash.dataDir)).toEqual([])

        // WHEN: The operator restores over the occupied directory with --force
        const forced = await restore(archivePath, target, ['--force'])

        // THEN: The archive's database replaces the old one
        expect(forced.exitCode).toBe(0)
        expect(sha256(await readFile(existingDb))).toBe(
          sha256(entries['database/database.db'] ?? new Uint8Array())
        )
        expect(await readFile(target.configPath, 'utf8')).toBe('name: atelier-marceau\n')
      } finally {
        await rm(scratch, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-BACKUP-RESTORE-007: sovrium restore refuses while a server is running on the data directory, even with --force',
    { tag: ['@spec', '@domain:cli'] },
    async ({ mockServer }) => {
      test.setTimeout(90_000)

      // GIVEN: Atelier Marceau running on its data directory, and a valid backup
      const project = await writeProject(mockServer)
      const server = await boot(project, adminEnv)
      try {
        const archivePath = await craftArchive(project.scratch, {
          engineVersion: ENGINE_VERSION,
          entries: await craftedEntries(project.scratch),
        })
        const liveDb = join(project.dataDir, 'database.db')
        const liveHash = sha256(await readFile(liveDb))

        // WHEN: The operator restores over it, forcing — the same lock `sovrium
        // stop` reads says the server is up
        const result = await restore(archivePath, project, ['--force'], {
          SOVRIUM_LOCK_DIR: server.lockDir,
        })

        // THEN: It refuses and tells the operator how to stop the server first
        expect(result.exitCode).toBe(1)
        expect(result.stderr).toMatch(/^Error: .*running.* — nothing was restored\.$/m)
        expect(result.stderr).toContain("'sovrium stop'")
        // AND: The live database is untouched and the server still answers
        expect(sha256(await readFile(liveDb))).toBe(liveHash)
        const api = await signedIn(server.url)
        await api.dispose()
      } finally {
        await server.cleanup()
        await rm(project.scratch, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-BACKUP-RESTORE-008: sovrium restore refuses a damaged or foreign archive before writing anything',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A backup whose app.yaml was altered after its checksum was recorded
      const scratch = await mkdtemp(join(tmpdir(), 'sovrium-restore-damaged-'))
      try {
        const entries = await craftedEntries(scratch)
        const tampered = await craftArchive(scratch, {
          engineVersion: ENGINE_VERSION,
          entries,
          tamper: { 'project/app.yaml': Buffer.from('name: atelier-marceau-altered\n') },
        })
        const target = await emptyTarget(scratch, 'damaged')

        // WHEN: The operator restores it
        const result = await restore(tampered, target)

        // THEN: It names the entry whose checksum does not match, and restores nothing —
        // not even the entries that DO match, which were checked first
        expect(result.exitCode).toBe(1)
        expect(result.stderr).toMatch(
          /^Error: .*project\/app\.yaml.*checksum.* — nothing was restored\.$/m
        )
        expect(await listTree(target.dataDir)).toEqual([])
        expect(await listTree(target.projectDir)).toEqual([])

        // GIVEN: A gzipped tar that is not a Sovrium backup at all
        const foreign = join(scratch, 'holiday-photos.tar.gz')
        await Bun.Archive.write(
          foreign,
          { 'photos/plage.txt': 'Biarritz, août 2026' },
          { compress: 'gzip' }
        )

        // WHEN: The operator restores it by mistake
        const wrong = await restore(foreign, target)

        // THEN: It says the file is not a Sovrium backup, and restores nothing
        expect(wrong.exitCode).toBe(1)
        expect(wrong.stderr).toMatch(/^Error: .*not a Sovrium backup.* — nothing was restored\.$/m)
        expect(await listTree(target.dataDir)).toEqual([])
        expect(await listTree(target.projectDir)).toEqual([])
      } finally {
        await rm(scratch, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-BACKUP-RESTORE-009: sovrium backup writes the archive readable and writable by its owner only, not what the umask leaves',
    { tag: ['@spec', '@domain:cli'] },
    async ({ mockServer }) => {
      test.setTimeout(90_000)

      // GIVEN: Atelier Marceau running on SQLite with its key in the data
      // directory — the archive will carry that key
      const project = await writeProject(mockServer)
      const server = await boot(project, adminEnv)
      try {
        const archivePath = join(project.scratch, 'atelier-private.tar.gz')

        // WHEN: The operator backs it up
        const backup = await captureCliCommand(
          'backup',
          [project.configPath, '--output', archivePath],
          { env: sqliteEnv(project.dataDir), timeout: 60_000 }
        )

        // THEN: The archive holds the key…
        expect(backup.exitCode).toBe(0)
        expect((await readArchive(archivePath)).has('encryption-key')).toBe(true)

        // …AND only its owner may read it: mode 0600, as the key file itself
        // is, rather than whatever the shell's umask leaves (0644 under 022)
        expect((await stat(archivePath)).mode & 0o777).toBe(0o600)
        expect((await stat(join(project.dataDir, 'encryption-key'))).mode & 0o777).toBe(0o600)
      } finally {
        await server.cleanup()
        await rm(project.scratch, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-BACKUP-RESTORE-010: a restored SQLite install takes the next config version, keeps its search index, and the palette still finds its records',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)

      // GIVEN: A SQLite install whose `clients` table keeps a full-text search
      // index, backed up and restored into empty directories
      // WHEN: The restored install starts on the next version of its config
      // THEN: The migration completes, the palette finds the restored client
      // and a new one, and the search index is back
      await expectRestoredInstallTakesNextConfigVersion()
    }
  )

  test(
    'CLI-BACKUP-RESTORE-011: sovrium restore of a SQLite backup into an empty PostgreSQL database brings back a server that boots on PostgreSQL, serves the same records under the same ids, serves the uploaded files, signs the operator in and decrypts the stored credential',
    { tag: ['@spec', '@domain:cli'] },
    async ({ mockServer }) => {
      test.setTimeout(300_000)

      // GIVEN: Atelier Marceau on SQLite with a client, an upload and a stored
      // credential, backed up, and an empty PostgreSQL database
      // WHEN: The backup is restored into it and the app starts on PostgreSQL
      // THEN: Records, uploads, sign-in and the credential all come back
      await expectRoundTripOntoPostgres(mockServer)
    }
  )

  test(
    'CLI-BACKUP-RESTORE-012: restoring a SQLite backup into PostgreSQL copies the accounts, sessions, connections, automation runs, activity entries and file records with their ids',
    { tag: ['@spec', '@domain:cli'] },
    async ({ mockServer }) => {
      test.setTimeout(240_000)
      // GIVEN: Atelier Marceau backed up on SQLite, its system tables holding rows
      // WHEN: The backup is restored into an empty PostgreSQL database
      // THEN: Every one of those tables holds the same rows under the same ids
      await expectSystemTablesKeepTheirIdsOnPostgres(mockServer)
    }
  )

  test(
    "CLI-BACKUP-RESTORE-013: restoring a SQLite backup into PostgreSQL keeps every field's value: checkboxes, dates, date-times, decimals, multiple choices, JSON, durations and long text",
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(240_000)
      // GIVEN: An order on SQLite with a value in every field whose storage differs
      // WHEN: The backup is restored into an empty PostgreSQL database and boots
      // THEN: The order is served under its id with the values it had
      await expectFieldValuesSurviveOnPostgres()
    }
  )

  test(
    'CLI-BACKUP-RESTORE-014: after restoring a SQLite backup into PostgreSQL, new records and autonumbers continue after the highest number ever issued, and a deleted record stays deleted',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(240_000)
      // GIVEN: Orders 1-3 issued on SQLite, 2 deleted to the trash, 3 for good
      // WHEN: The backup is restored into PostgreSQL and a new order is taken
      // THEN: It takes id 4 and the next order number, and order 2 stays deleted
      await expectNumberingContinuesOnPostgres()
    }
  )

  test(
    'CLI-BACKUP-RESTORE-015: after restoring a SQLite backup into PostgreSQL, the command palette finds the restored records',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(240_000)
      // GIVEN: A searchable client the palette finds on SQLite
      // WHEN: The backup is restored into PostgreSQL and the app starts there
      // THEN: The palette finds the restored client, and a new one beside it
      await expectPaletteFindsRecordsOnPostgres()
    }
  )

  test(
    'CLI-BACKUP-RESTORE-016: sovrium restore refuses to put a SQLite backup into a PostgreSQL database that is not empty, even with --force, and writes nothing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A SQLite backup and a PostgreSQL database holding another table
      // WHEN: The operator restores into it, even with --force
      // THEN: The restore refuses, names what it found, and writes nothing
      await expectNonEmptyPostgresRefused()
    }
  )

  test(
    'CLI-BACKUP-RESTORE-017: when the copy into PostgreSQL fails part-way, the database is left empty, no file is written, and the message names the table',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(240_000)
      // GIVEN: A genuine backup carrying a row PostgreSQL cannot convert
      // WHEN: The operator restores it into an empty PostgreSQL database
      // THEN: It fails naming the table, column and row; the database is empty again
      await expectFailedCopyLeavesPostgresEmpty()
    }
  )

  test(
    'CLI-BACKUP-RESTORE-018: a SQLite backup taken by an older engine is brought forward before its rows are copied into PostgreSQL',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(240_000)
      // GIVEN: A backup taken by Sovrium v0.22.2, before the account issuer existed
      // WHEN: The operator restores it into an empty PostgreSQL database
      // THEN: The account arrives brought forward, its issuer backfilled
      await expectOlderBackupBroughtForwardIntoPostgres()
    }
  )

  test(
    'CLI-BACKUP-RESTORE-019: when a restore into PostgreSQL fails, emptying the database again removes only what the restore created and keeps a schema the database already had',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(240_000)
      // GIVEN: An empty PostgreSQL database holding a host-created auth schema
      // WHEN: The restore fails at the PostgreSQL schema build
      // THEN: The host's schema stays; what the restore created is gone
      await expectFailedBuildKeepsHostSchema()
    }
  )

  test(
    'CLI-BACKUP-RESTORE-020: sovrium restore refuses to put a SQLite backup whose config is code into PostgreSQL, runs none of it, and writes nothing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A SQLite backup whose config is a TypeScript file
      // WHEN: The operator restores it into PostgreSQL
      // THEN: The restore refuses, runs none of it, and writes nothing
      await expectCodeConfigRefused()
    }
  )

  test(
    'CLI-BACKUP-RESTORE-021: an interrupted restore into PostgreSQL empties the database again, removes its temporary copy of the data and says nothing was restored',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(240_000)
      // GIVEN: A restore into PostgreSQL under way
      // WHEN: The operator presses Ctrl-C
      // THEN: The database is empty again and the temporary copy is gone
      await expectInterruptedRestoreCleansUp()
    }
  )

  test(
    'CLI-BACKUP-RESTORE-022: when writing a file fails after the rows reached PostgreSQL, the database is emptied again so the advised retry with --force succeeds',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(300_000)
      // GIVEN: A project where the config file cannot be written
      // WHEN: The restore copies the rows, then fails writing the file
      // THEN: The database is emptied again and the advised --force retry succeeds
      await expectPostCommitFailureEmptiesDatabase()
    }
  )

  test(
    'CLI-BACKUP-RESTORE-023: restoring a SQLite backup into PostgreSQL with STORAGE_PROVIDER=local writes the uploads into that folder, where the restored server serves them',
    { tag: ['@spec', '@domain:cli'] },
    async ({ mockServer }) => {
      test.setTimeout(300_000)
      // GIVEN: A SQLite backup holding an uploaded invoice
      // WHEN: It is restored into PostgreSQL with STORAGE_PROVIDER=local
      // THEN: The invoice is on disk in that folder and downloads after start
      await expectLocalStorageUploadsOnDiskAfterPostgresRestore(mockServer)
    }
  )

  test(
    'CLI-BACKUP-RESTORE-024: restoring a SQLite backup into PostgreSQL with STORAGE_PROVIDER=s3 writes the uploads to the local folder and warns that the bucket was not uploaded to',
    { tag: ['@spec', '@domain:cli'] },
    async ({ mockServer }) => {
      test.setTimeout(300_000)
      // GIVEN: A SQLite backup holding an uploaded invoice
      // WHEN: It is restored into PostgreSQL with STORAGE_PROVIDER=s3
      // THEN: The invoice lands in the local folder and a warning says so
      await expectS3UploadsLandLocallyWithWarning(mockServer)
    }
  )

  test(
    'CLI-BACKUP-RESTORE-025: when a SQLite backup restored into PostgreSQL holds an uploaded file nothing in the backup describes, the restore succeeds without loading it, counts it on its own line and names it nowhere in its output',
    { tag: ['@spec', '@domain:cli'] },
    async ({ mockServer }) => {
      test.setTimeout(300_000)
      // GIVEN: A backup carrying an upload no record, claim or pending delete describes
      // WHEN: It is restored into PostgreSQL keeping uploads in the database
      // THEN: The restore succeeds, the file is left behind and counted, and
      // the output never names it
      await expectUndescribedFileLeftInBackup(mockServer)
    }
  )

  test(
    'CLI-BACKUP-RESTORE-026: when a SQLite backup restored into PostgreSQL holds a file record whose file is missing from the backup, the restore stops naming it, and the database is left empty',
    { tag: ['@spec', '@domain:cli'] },
    async ({ mockServer }) => {
      test.setTimeout(300_000)
      // GIVEN: A backup whose invoice record has lost its file
      // WHEN: It is restored into PostgreSQL keeping uploads in the database
      // THEN: The restore stops naming the record, and nothing is kept
      await expectLocalRecordWithoutFileAborts(mockServer)
    }
  )

  test(
    'CLI-BACKUP-RESTORE-027: an account scheduled for erasure arrives in PostgreSQL still scheduled for the same instant, with no session back, and the restored server erases it when its grace period ends',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(300_000)
      // GIVEN: A SQLite backup holding a member's account scheduled for erasure
      // WHEN: It is restored into PostgreSQL
      // THEN: The schedule is kept, nothing is resurrected, and the sweep erases it
      await expectScheduledErasureCarriedIntoPostgres()
    }
  )

  test(
    'CLI-BACKUP-RESTORE-028: when a restore into PostgreSQL fails after the schema was built, emptying the database again also removes the functions the restore created and keeps a function the database already had',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(300_000)
      // GIVEN: An empty PostgreSQL database holding a function of its owner's
      // WHEN: The restore fails after building the schema
      // THEN: Only the owner's function remains, and a retry succeeds
      await expectFailedCopyRemovesCreatedFunctions()
    }
  )

  // ─── Shared folders (CLI-BACKUP-RESTORE-045/046) ───────────────────────────
  // An app lists, under `sharedFolders`, the folders outside its own that it
  // may read. The backup carries the shared files the config uses under
  // `shared/<folder name>/`; a restore never writes into a shared folder.

  test(
    'CLI-BACKUP-RESTORE-045: sovrium backup of an app listing a shared folder carries the shared files it uses under shared/<folder>/, checksummed, and never the folder’s .env',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the crm app of a monorepo, reading its design from the brand
      //        kit it lists; the kit also holds a `.env` and a file the app
      //        never reads
      const repo = await writeSharedBackupMonorepo()
      const archivePath = join(repo.scratch, 'crm-backup.tar.gz')

      try {
        // WHEN: the operator backs the app up
        await backUp(repo, archivePath)
        const entries = await readArchive(archivePath)
        const manifest = manifestOf(entries)

        // THEN: the design the config reads travels as shared/brand-kit/design.yaml,
        //       byte for byte, and the manifest records its size and sha256
        const design = entries.get('shared/brand-kit/design.yaml')
        expect(Buffer.from(design ?? []).toString('utf8')).toBe(SHARED_DESIGN_YAML)
        const recorded = manifest.files.find((file) => file.path === 'shared/brand-kit/design.yaml')
        expect(recorded).toEqual({
          path: 'shared/brand-kit/design.yaml',
          size: Buffer.byteLength(SHARED_DESIGN_YAML),
          sha256: createHash('sha256').update(SHARED_DESIGN_YAML).digest('hex'),
        })

        // AND: the app's own config travels as before
        expect(entries.has('project/app.yaml')).toBe(true)

        // AND: neither the kit's .env nor the file the app never reads travels,
        //      and the secret appears in no entry
        expect(entries.has('shared/brand-kit/.env')).toBe(false)
        expect(entries.has('shared/brand-kit/unused.yaml')).toBe(false)
        for (const bytes of entries.values()) {
          expect(Buffer.from(bytes).toString('utf8')).not.toContain(SHARED_KIT_SECRET)
        }
      } finally {
        await rm(repo.scratch, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-BACKUP-RESTORE-046: sovrium restore writes the app’s files, leaves a shared file that changed since the backup as it is, and names it',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a backup of the crm app, after which the brand kit's design
      //        changed its primary colour
      const repo = await writeSharedBackupMonorepo()
      const archivePath = join(repo.scratch, 'crm-backup.tar.gz')
      await backUp(repo, archivePath)
      const changedDesign = SHARED_DESIGN_YAML.replace('#1d4ed8', '#be123c')
      const kitDesign = join(repo.root, 'brand-kit', 'design.yaml')
      await writeFile(kitDesign, changedDesign)

      // AND: an empty app folder beside it in the same monorepo, so the
      //      restored config's `../../brand-kit` names the same kit
      const target: Project = {
        scratch: repo.scratch,
        projectDir: join(repo.root, 'apps', 'crm-restored'),
        configPath: join(repo.root, 'apps', 'crm-restored', 'app.yaml'),
        dataDir: join(repo.scratch, 'restored-data'),
      }
      await mkdir(target.projectDir, { recursive: true })
      await mkdir(target.dataDir, { recursive: true })

      try {
        // WHEN: the operator restores the archive into it
        const result = await restore(archivePath, target)
        const output = `${result.stdout}\n${result.stderr}`

        // THEN: the restore succeeds and writes the app's own config
        expect(result.exitCode, output).toBe(0)
        expect(await readFile(target.configPath, 'utf8')).toContain('sharedFolders')

        // AND: the shared design keeps today's content: the restore never
        //      writes into a shared folder
        expect(await readFile(kitDesign, 'utf8')).toBe(changedDesign)

        // AND: the report names the shared file it left as it is
        expect(output).toContain(kitDesign)
        expect(output).toMatch(/left as it is/i)

        // AND: no copy of the shared folder was written into the app's folder
        const restoredFiles = await listTree(target.projectDir)
        expect(restoredFiles).toContain('app.yaml')
        expect(restoredFiles.filter((path) => path.endsWith('design.yaml'))).toEqual([])
      } finally {
        await rm(repo.scratch, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-BACKUP-RESTORE-047: sovrium restore never writes an environment file an archive holds, names it as left out, and keeps the .env of the folder as it is, --force included, while a stored upload of that name comes back',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: an archive that holds environment files and an upload named .env
      // WHEN: the operator restores it into a new folder, then over their own .env
      // THEN: each file left out is named, the upload is back, and their .env is as it was
      await expectRestoreLeavesEnvironmentFilesOut()
    }
  )

  test(
    'CLI-BACKUP-RESTORE-050: sovrium restore refuses to write uploads into the project folder, or into a folder that holds it, --force included, changes no file, and restores once the uploads have a folder of their own',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(240_000)
      // GIVEN: a project folder with files of its own, and an archive with an upload
      // WHEN: the operator restores it with the uploads set to that folder, or one that holds it
      // THEN: it is refused with every file as it was, and restores into a folder of its own
      await expectUploadsRefusedInProjectFolder()
    }
  )

  test(
    'CLI-BACKUP-RESTORE-051: sovrium backup leaves the .env of the project out of the archive when the uploads folder is the project folder too, and still carries the uploads',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: an install whose uploads folder is the project folder, with a .env in it
      // WHEN: the operator backs it up
      // THEN: the archive holds the uploads and not the .env
      await expectBackupLeavesProjectEnvOut()
    }
  )

  // ─── @regression test (consolidates all @spec behaviours) ─────────────────

  test(
    'CLI-BACKUP-RESTORE-029: sovrium restore of a PostgreSQL backup refuses a PostgreSQL database that already holds data unless --force is passed, before psql runs, and writes nothing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: A PostgreSQL backup, and the populated database it came from
      // WHEN: The operator restores it without --force
      // THEN: The restore refuses before psql runs, offers --force or an empty
      // database, and an empty database still restores without --force
      await expectPopulatedPostgresRefusedWithoutForce()
    }
  )

  test(
    "CLI-BACKUP-RESTORE-030: sovrium restore --force of a PostgreSQL backup replaces the app's schemas and tables in a populated PostgreSQL database, in one transaction, and keeps what is not the app's",
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: A PostgreSQL backup, and the database it came from with newer
      // rows, a newer table, and another tool's schema beside it
      // WHEN: The operator restores it with --force
      // THEN: The database holds exactly the backup's data, the other tool's
      // schema and the vector extension are kept
      await expectForcedRestoreReplacesPostgres()
    }
  )

  test(
    'CLI-BACKUP-RESTORE-031: when the replay of a PostgreSQL dump fails under --force, the database is left exactly as it was and the message does not recommend --force again',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: A backup whose dump fails at its last statement, and a populated database
      // WHEN: The operator restores it with --force
      // THEN: The restore fails naming psql's error, the database is
      // unchanged, and the guidance does not offer the flag already given
      await expectFailedForcedReplayLeavesPostgres()
    }
  )

  test(
    'CLI-BACKUP-RESTORE-032: sovrium restore --help says what --force replaces on PostgreSQL',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The installed binary
      // WHEN: The operator reads sovrium restore --help
      // THEN: The --force option describes the PostgreSQL replace and its one transaction
      await expectRestoreHelpSaysWhatForceReplaces()
    }
  )

  test(
    'CLI-BACKUP-RESTORE-033: restoring a SQLite backup into PostgreSQL creates no file record for an upload that was still in progress, whether or not its bytes are in the backup, and serves no such file',
    { tag: ['@spec', '@domain:cli'] },
    async ({ mockServer }) => {
      test.setTimeout(300_000)
      // GIVEN: A SQLite backup taken while two uploads were in progress, one
      // with its bytes in the backup
      // WHEN: It is restored into PostgreSQL keeping uploads in the database
      // THEN: Neither upload becomes a file record or a served file
      await expectInFlightUploadsNotRestoredAsFiles(mockServer)
    }
  )

  test(
    'CLI-BACKUP-RESTORE-034: a SQLite backup holding a file still owed a delete restores into PostgreSQL without that file, keeps the pending delete owed on its original store, and names the file nowhere in its output',
    { tag: ['@spec', '@domain:cli'] },
    async ({ mockServer }) => {
      test.setTimeout(300_000)
      // GIVEN: A SQLite backup holding an erased person's file still owed a delete
      // WHEN: It is restored into PostgreSQL keeping uploads in the database
      // THEN: The restore completes, the file is left behind, its debt travels
      // unchanged, and the output never names it
      await expectOwedFileLeftInBackupWithItsDebt(mockServer)
    }
  )

  test(
    'CLI-BACKUP-RESTORE-035: restoring a SQLite backup into PostgreSQL with STORAGE_PROVIDER=local writes neither a file still owed a delete nor an upload that was in progress into the storage folder',
    { tag: ['@spec', '@domain:cli'] },
    async ({ mockServer }) => {
      test.setTimeout(300_000)
      // GIVEN: A SQLite backup holding a file owed a delete and an upload in
      // progress, both with their bytes
      // WHEN: It is restored into PostgreSQL with STORAGE_PROVIDER=local
      // THEN: The storage folder receives the stored invoice alone
      await expectLocalFolderReceivesOnlyStoredFiles(mockServer)
    }
  )

  test(
    'CLI-BACKUP-RESTORE-036: restoring a SQLite backup into PostgreSQL with STORAGE_PROVIDER=local does not write an uploaded file that nothing in the backup describes into the storage folder',
    { tag: ['@spec', '@domain:cli'] },
    async ({ mockServer }) => {
      test.setTimeout(300_000)
      // GIVEN: A SQLite backup carrying an upload nothing in it describes
      // WHEN: It is restored into PostgreSQL with STORAGE_PROVIDER=local
      // THEN: The storage folder receives the stored invoice alone, and the
      // file is counted as left in the backup without being named
      await expectLocalFolderSkipsUndescribedFile(mockServer)
    }
  )

  test(
    'CLI-BACKUP-RESTORE-037: restoring a SQLite backup into SQLite in another data directory writes neither a file still owed a delete nor an upload that was in progress into the new storage folder, keeps the pending delete owed on its original store, and a restored file is deleted from the new folder',
    { tag: ['@spec', '@domain:cli'] },
    async ({ mockServer }) => {
      test.setTimeout(300_000)
      // GIVEN: A SQLite backup holding a file owed a delete and an upload in
      // progress, both with their bytes, beside a stored invoice
      // WHEN: It is restored into SQLite in another data directory, and the
      // restored server deletes the invoice
      // THEN: The new folder receives the invoice alone, the debt stays on the
      // old store, nothing is named, and the deleted invoice leaves the folder
      await expectSqliteRestoreElsewhereLeavesOwedAndInFlightBytes(mockServer)
    }
  )

  test(
    'CLI-BACKUP-RESTORE-038: restoring a SQLite backup into SQLite does not write an uploaded file that nothing in the backup describes into the storage folder, counts it on its own line and names it nowhere',
    { tag: ['@spec', '@domain:cli'] },
    async ({ mockServer }) => {
      test.setTimeout(300_000)
      // GIVEN: A SQLite backup carrying an upload nothing in it describes
      // WHEN: It is restored into SQLite on a new machine
      // THEN: The storage folder receives the stored invoice alone, and the
      // file is counted as left in the backup without being named
      await expectSqliteRestoreLeavesUndescribedFile(mockServer)
    }
  )

  test(
    'CLI-BACKUP-RESTORE-039: restoring a SQLite backup into PostgreSQL keeps the records whose UUID ids SQLite wrote as 32 hex characters, each under the same id in the 8-4-4-4-12 form, and the links to them',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(300_000)
      // GIVEN: A SQLite backup whose UUID-keyed clients carry the ids the
      // SQLite default wrote, and an invoice linking to one of them
      // WHEN: It is restored into an empty PostgreSQL database and starts there
      // THEN: Every client is restored under its id in the 8-4-4-4-12 form,
      // answers on it through the records API, and the invoice still links to it
      await expectSqliteHexIdsRestoredOnPostgres()
    }
  )

  test(
    'CLI-BACKUP-RESTORE-040: after restoring a SQLite backup into PostgreSQL, the history and the command palette still find a record whose UUID id SQLite wrote as 32 hex characters',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(300_000)
      // GIVEN: A SQLite backup whose activity and search index name a client
      // by the 32-hex-character id the SQLite default wrote
      // WHEN: It is restored into an empty PostgreSQL database and starts there
      // THEN: The client's history is read on its restored id, the palette
      // finds it, and no activity entry keeps the old spelling
      await expectSqliteHexIdReferencesFollowOnPostgres()
    }
  )

  test(
    'CLI-BACKUP-RESTORE-041: after restoring a SQLite backup into PostgreSQL, a record whose UUID id SQLite wrote as 32 hex characters keeps the review that freezes it, its comments and the readers its grants admit',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(360_000)
      // GIVEN: A SQLite backup of the client desk, a waiting review freezing a
      // client, a comment on it and a grant assigning it to an account manager,
      // each naming the client by the 32-hex id the SQLite default wrote
      // WHEN: It is restored into an empty PostgreSQL database and starts there
      // THEN: The client still refuses a change while the review waits, keeps
      // its comment, and the account manager still reads it and no other client
      await expectRecordRulesFollowHexIdsOnPostgres()
    }
  )

  test(
    'CLI-BACKUP-RESTORE-042: after restoring a SQLite backup into PostgreSQL, a notification, a form submission and a favorite still lead to the record whose UUID id SQLite wrote as 32 hex characters, and no engine column keeps that spelling',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(360_000)
      // GIVEN: A SQLite backup of the client desk whose notification, form
      // submission and favorite name a client by the 32-hex id SQLite wrote
      // WHEN: It is restored into an empty PostgreSQL database and starts there
      // THEN: Each names the client under its restored id, the id answers, and
      // no engine column holds a client id in the old spelling
      await expectRecordLinksFollowHexIdsOnPostgres()
    }
  )

  test(
    "CLI-BACKUP-RESTORE-043: restoring a SQLite backup into PostgreSQL leaves an app table's own values as they were, even in text fields named table_name and record_id that hold a 32-hex value naming a UUID-keyed table",
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(360_000)
      // GIVEN: A SQLite backup whose app table keeps an old CRM's 32-hex id for
      // a client in its own `table_name` and `record_id` text fields
      // WHEN: It is restored into an empty PostgreSQL database and starts there
      // THEN: The table reads back exactly what was written into it
      await expectAppTableValuesUntouchedOnPostgres()
    }
  )

  test(
    "CLI-BACKUP-RESTORE-044: after restoring a SQLite backup into PostgreSQL, a comment posted through the table's id and a thread marked read through it stay on the record whose UUID id SQLite wrote as 32 hex characters",
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(360_000)
      // GIVEN: A SQLite backup of the client desk where a comment was posted
      // on a client through the table's id, and an account manager marked the
      // client's thread read through it
      // WHEN: It is restored into an empty PostgreSQL database and starts there
      // THEN: The client's thread holds that comment, read by the table's name
      // or its id, and the account manager has still read every comment
      await expectTableIdAddressedThreadFollowsOnPostgres()
    }
  )

  test(
    'CLI-BACKUP-RESTORE-REGRESSION: an operator backs up a running install, restores it elsewhere, and every refusal holds',
    { tag: ['@regression', '@domain:cli'] },
    async ({ mockServer }) => {
      test.setTimeout(1_200_000)

      // ── Story 1: the zero-config install, key in the data directory ─────────
      const project = await writeProject(mockServer)
      try {
        const server = await boot(project, adminEnv)
        const archivePath = join(project.scratch, 'atelier-regression.tar.gz')
        const populated = await populate(server, mockServer)

        try {
          await test.step('CLI-BACKUP-RESTORE-001: backup writes one archive whose manifest lists every entry with a true sha256', async () => {
            const backup = await captureCliCommand(
              'backup',
              [project.configPath, '--output', archivePath],
              { env: sqliteEnv(project.dataDir), timeout: 60_000 }
            )
            expect(backup.exitCode).toBe(0)
            expect(backup.stdout).toContain(`Backup written to ${archivePath}`)
            expect(backup.stderr).toContain('.env')
            const entries = await readArchive(archivePath)
            const manifest = manifestOf(entries)
            expect(manifest.format).toBe('sovrium-backup')
            expect(manifest.engineVersion).toBe(ENGINE_VERSION)
            expect(manifest.database).toEqual({ dialect: 'sqlite', path: 'database/database.db' })
            expect(manifest.encryptionKey).toEqual({ source: 'file', path: 'encryption-key' })
            expect(entries.has('project/config/tables.yaml')).toBe(true)
            expect([...entries.keys()].some((path) => path.startsWith('storage/'))).toBe(true)
            for (const file of manifest.files) {
              const bytes = entries.get(file.path) ?? new Uint8Array()
              expect(file.sha256, file.path).toBe(sha256(bytes))
            }
            expect(manifest.excluded.map((entry) => entry.path)).toContain('.env')
          })

          // This step reads the archive CLI-BACKUP-RESTORE-001 wrote
          await test.step('CLI-BACKUP-RESTORE-REGRESSION-2: the archive an operator writes is private to its owner — CLI-BACKUP-RESTORE-009: sovrium backup writes the archive readable and writable by its owner only, not what the umask leaves', async () => {
            expect((await stat(archivePath)).mode & 0o777).toBe(0o600)
          })

          await test.step('CLI-BACKUP-RESTORE-007: restore refuses while the server runs, even with --force', async () => {
            const liveHash = sha256(await readFile(join(project.dataDir, 'database.db')))
            const result = await restore(archivePath, project, ['--force'], {
              SOVRIUM_LOCK_DIR: server.lockDir,
            })
            expect(result.exitCode).toBe(1)
            expect(result.stderr).toMatch(/^Error: .*running.* — nothing was restored\.$/m)
            expect(result.stderr).toContain("'sovrium stop'")
            expect(sha256(await readFile(join(project.dataDir, 'database.db')))).toBe(liveHash)
          })
        } finally {
          await server.cleanup()
        }

        const target = await emptyTarget(project.scratch, 'restored')

        await test.step('CLI-BACKUP-RESTORE-004: restore into empty directories boots, serves, and decrypts the credential', async () => {
          const result = await restore(archivePath, target)
          expect(result.exitCode).toBe(0)
          expect(result.stdout).toMatch(/^\s*Checksums: (\d+) of \1 verified$/m)
          expect(await readFile(join(target.dataDir, 'encryption-key'))).toEqual(
            await readFile(join(project.dataDir, 'encryption-key'))
          )
          const restored = await boot(target)
          try {
            const api = await signedIn(restored.url)
            try {
              const listing = await api.get('/api/tables/clients/records')
              const { records } = (await listing.json()) as {
                readonly records: readonly { readonly fields: Readonly<Record<string, unknown>> }[]
              }
              expect(records.map((record) => record.fields['name'])).toEqual([
                'Boulangerie Marceau',
              ])
              const download = await api.get(`/api/buckets/invoices/files/${populated.fileKey}`)
              expect(Buffer.from(await download.body())).toEqual(INVOICE_BYTES)
              expect(await syncInvoices(api, mockServer)).toBe(populated.bearer)
            } finally {
              await api.dispose()
            }
          } finally {
            await restored.cleanup()
          }
        })

        await test.step('CLI-BACKUP-RESTORE-006: restore refuses the now-occupied target without --force, and --force replaces it', async () => {
          const before = sha256(await readFile(join(target.dataDir, 'database.db')))
          const refused = await restore(archivePath, target)
          expect(refused.exitCode).toBe(1)
          expect(refused.stderr).toContain('--force')
          expect(sha256(await readFile(join(target.dataDir, 'database.db')))).toBe(before)
          const forced = await restore(archivePath, target, ['--force'])
          expect(forced.exitCode).toBe(0)
        })

        await test.step('CLI-BACKUP-RESTORE-005: restore refuses an archive from a newer engine', async () => {
          const newer = await craftArchive(project.scratch, {
            engineVersion: '99.0.0',
            entries: await craftedEntries(project.scratch),
          })
          const empty = await emptyTarget(project.scratch, 'newer')
          const result = await restore(newer, empty)
          expect(result.exitCode).toBe(1)
          expect(result.stderr).toMatch(/^Error: .*v99\.0\.0.* — nothing was restored\.$/m)
          expect(await listTree(empty.dataDir)).toEqual([])
        })

        await test.step('CLI-BACKUP-RESTORE-008: restore refuses a damaged or foreign archive before writing anything', async () => {
          const tampered = await craftArchive(project.scratch, {
            engineVersion: ENGINE_VERSION,
            entries: await craftedEntries(project.scratch),
            tamper: { 'project/app.yaml': Buffer.from('name: atelier-marceau-altered\n') },
          })
          const empty = await emptyTarget(project.scratch, 'damaged')
          const damaged = await restore(tampered, empty)
          expect(damaged.exitCode).toBe(1)
          expect(damaged.stderr).toMatch(/project\/app\.yaml.*checksum/)
          const foreign = join(project.scratch, 'holiday-photos.tar.gz')
          await Bun.Archive.write(foreign, { 'photos/plage.txt': 'Biarritz' }, { compress: 'gzip' })
          const wrong = await restore(foreign, empty)
          expect(wrong.exitCode).toBe(1)
          expect(wrong.stderr).toContain('not a Sovrium backup')
          expect(await listTree(empty.dataDir)).toEqual([])
          expect(await listTree(empty.projectDir)).toEqual([])
        })

        await test.step('CLI-BACKUP-RESTORE-003: backup on PostgreSQL without pg_dump refuses and writes nothing', async () => {
          const bin = join(project.scratch, 'bin')
          await mkdir(bin)
          await symlink(process.execPath, join(bin, 'bun'))
          const pgArchive = join(project.scratch, 'atelier-postgres.tar.gz')
          const backup = await captureCliCommand(
            'backup',
            [project.configPath, '--output', pgArchive],
            {
              env: {
                ...sqliteEnv(project.dataDir),
                DATABASE_URL: 'postgresql://atelier:atelier@127.0.0.1:1/atelier',
                PATH: bin,
              },
              timeout: 60_000,
            }
          )
          expect(backup.exitCode).toBe(1)
          expect(backup.stderr).toMatch(/^Error: .*pg_dump.* — nothing was written\.$/m)
          await expect(stat(pgArchive)).rejects.toThrow()
        })
      } finally {
        await rm(project.scratch, { recursive: true, force: true })
      }

      // ── Story 2: the key supplied by the environment ────────────────────────
      {
        const envKey = 'cd'.repeat(32)
        const envProject = await writeProject(mockServer)
        const server = await boot(envProject, { ...adminEnv, SOVRIUM_ENCRYPTION_KEY: envKey })
        try {
          await test.step('CLI-BACKUP-RESTORE-002: an environment-supplied key is recorded, never archived', async () => {
            const archivePath = join(envProject.scratch, 'atelier-env-key.tar.gz')
            const backup = await captureCliCommand(
              'backup',
              [envProject.configPath, '--output', archivePath],
              {
                env: { ...sqliteEnv(envProject.dataDir), SOVRIUM_ENCRYPTION_KEY: envKey },
                timeout: 60_000,
              }
            )
            expect(backup.exitCode).toBe(0)
            expect(backup.stderr).toContain('SOVRIUM_ENCRYPTION_KEY')
            const entries = await readArchive(archivePath)
            expect(entries.has('encryption-key')).toBe(false)
            expect(manifestOf(entries).encryptionKey).toEqual({
              source: 'environment',
              variable: 'SOVRIUM_ENCRYPTION_KEY',
              included: false,
            })
          })
        } finally {
          await server.cleanup()
          await rm(envProject.scratch, { recursive: true, force: true })
        }
      }

      // ── Story 3: a restored install with a search index migrates ────────────
      await test.step('CLI-BACKUP-RESTORE-010: a restored SQLite install takes the next config version, keeps its search index, and the palette still finds its records', async () => {
        await expectRestoredInstallTakesNextConfigVersion()
      })

      // ── Story 4: a SQLite backup into an empty PostgreSQL database ──────────
      await test.step('CLI-BACKUP-RESTORE-011: sovrium restore of a SQLite backup into an empty PostgreSQL database brings back a server that boots on PostgreSQL, serves the same records under the same ids, serves the uploaded files, signs the operator in and decrypts the stored credential', async () => {
        await expectRoundTripOntoPostgres(mockServer)
      })

      await test.step('CLI-BACKUP-RESTORE-016: sovrium restore refuses to put a SQLite backup into a PostgreSQL database that is not empty, even with --force, and writes nothing', async () => {
        await expectNonEmptyPostgresRefused()
      })

      await test.step('CLI-BACKUP-RESTORE-017: when the copy into PostgreSQL fails part-way, the database is left empty, no file is written, and the message names the table', async () => {
        await expectFailedCopyLeavesPostgresEmpty()
      })

      await test.step('CLI-BACKUP-RESTORE-018: a SQLite backup taken by an older engine is brought forward before its rows are copied into PostgreSQL', async () => {
        await expectOlderBackupBroughtForwardIntoPostgres()
      })

      await test.step('CLI-BACKUP-RESTORE-012: restoring a SQLite backup into PostgreSQL copies the accounts, sessions, connections, automation runs, activity entries and file records with their ids', async () => {
        await expectSystemTablesKeepTheirIdsOnPostgres(mockServer)
      })

      await test.step("CLI-BACKUP-RESTORE-013: restoring a SQLite backup into PostgreSQL keeps every field's value: checkboxes, dates, date-times, decimals, multiple choices, JSON, durations and long text", async () => {
        await expectFieldValuesSurviveOnPostgres()
      })

      await test.step('CLI-BACKUP-RESTORE-014: after restoring a SQLite backup into PostgreSQL, new records and autonumbers continue after the highest number ever issued, and a deleted record stays deleted', async () => {
        await expectNumberingContinuesOnPostgres()
      })

      await test.step('CLI-BACKUP-RESTORE-015: after restoring a SQLite backup into PostgreSQL, the command palette finds the restored records', async () => {
        await expectPaletteFindsRecordsOnPostgres()
      })

      await test.step('CLI-BACKUP-RESTORE-039: restoring a SQLite backup into PostgreSQL keeps records whose UUID ids SQLite wrote as 32 hex characters, under the 8-4-4-4-12 form, with their links', async () => {
        await expectSqliteHexIdsRestoredOnPostgres()
      })

      await test.step('CLI-BACKUP-RESTORE-040: after that restore, the history and the command palette still find such a record', async () => {
        await expectSqliteHexIdReferencesFollowOnPostgres()
      })

      await test.step('CLI-BACKUP-RESTORE-041: such a record keeps the review that freezes it, its comments and the readers its grants admit', async () => {
        await expectRecordRulesFollowHexIdsOnPostgres()
      })

      await test.step('CLI-BACKUP-RESTORE-042: a notification, a form submission and a favorite still lead to it, and no engine column keeps the old spelling', async () => {
        await expectRecordLinksFollowHexIdsOnPostgres()
      })

      await test.step("CLI-BACKUP-RESTORE-043: an app table's own values are copied as they were, even in fields named table_name and record_id", async () => {
        await expectAppTableValuesUntouchedOnPostgres()
      })

      await test.step("CLI-BACKUP-RESTORE-044: a comment posted and a thread marked read through the table's id stay on such a record", async () => {
        await expectTableIdAddressedThreadFollowsOnPostgres()
      })

      await test.step('CLI-BACKUP-RESTORE-020: sovrium restore refuses to put a SQLite backup whose config is code into PostgreSQL, runs none of it, and writes nothing', async () => {
        await expectCodeConfigRefused()
      })

      await test.step('CLI-BACKUP-RESTORE-019: when a restore into PostgreSQL fails, emptying the database again removes only what the restore created and keeps a schema the database already had', async () => {
        await expectFailedBuildKeepsHostSchema()
      })

      await test.step('CLI-BACKUP-RESTORE-022: when writing a file fails after the rows reached PostgreSQL, the database is emptied again so the advised retry with --force succeeds', async () => {
        await expectPostCommitFailureEmptiesDatabase()
      })

      await test.step('CLI-BACKUP-RESTORE-021: an interrupted restore into PostgreSQL empties the database again, removes its temporary copy of the data and says nothing was restored', async () => {
        await expectInterruptedRestoreCleansUp()
      })

      // ── Story 5: where the uploads go, and what stays erased ────────────────
      await test.step('CLI-BACKUP-RESTORE-023: restoring a SQLite backup into PostgreSQL with STORAGE_PROVIDER=local writes the uploads into that folder, where the restored server serves them', async () => {
        await expectLocalStorageUploadsOnDiskAfterPostgresRestore(mockServer)
      })

      await test.step('CLI-BACKUP-RESTORE-024: restoring a SQLite backup into PostgreSQL with STORAGE_PROVIDER=s3 writes the uploads to the local folder and warns that the bucket was not uploaded to', async () => {
        await expectS3UploadsLandLocallyWithWarning(mockServer)
      })

      await test.step('CLI-BACKUP-RESTORE-025: when a SQLite backup restored into PostgreSQL holds an uploaded file nothing in the backup describes, the restore succeeds without loading it, counts it on its own line and names it nowhere in its output', async () => {
        await expectUndescribedFileLeftInBackup(mockServer)
      })

      await test.step('CLI-BACKUP-RESTORE-026: when a SQLite backup restored into PostgreSQL holds a file record whose file is missing from the backup, the restore stops naming it, and the database is left empty', async () => {
        await expectLocalRecordWithoutFileAborts(mockServer)
      })

      await test.step('CLI-BACKUP-RESTORE-033: restoring a SQLite backup into PostgreSQL creates no file record for an upload that was still in progress, whether or not its bytes are in the backup, and serves no such file', async () => {
        await expectInFlightUploadsNotRestoredAsFiles(mockServer)
      })

      await test.step('CLI-BACKUP-RESTORE-034: a SQLite backup holding a file still owed a delete restores into PostgreSQL without that file, keeps the pending delete owed on its original store, and names the file nowhere in its output', async () => {
        await expectOwedFileLeftInBackupWithItsDebt(mockServer)
      })

      await test.step('CLI-BACKUP-RESTORE-035: restoring a SQLite backup into PostgreSQL with STORAGE_PROVIDER=local writes neither a file still owed a delete nor an upload that was in progress into the storage folder', async () => {
        await expectLocalFolderReceivesOnlyStoredFiles(mockServer)
      })

      await test.step('CLI-BACKUP-RESTORE-036: restoring a SQLite backup into PostgreSQL with STORAGE_PROVIDER=local does not write an uploaded file that nothing in the backup describes into the storage folder', async () => {
        await expectLocalFolderSkipsUndescribedFile(mockServer)
      })

      await test.step('CLI-BACKUP-RESTORE-037: restoring a SQLite backup into SQLite in another data directory writes neither a file still owed a delete nor an upload that was in progress into the new storage folder, keeps the pending delete owed on its original store, and a restored file is deleted from the new folder', async () => {
        await expectSqliteRestoreElsewhereLeavesOwedAndInFlightBytes(mockServer)
      })

      await test.step('CLI-BACKUP-RESTORE-038: restoring a SQLite backup into SQLite does not write an uploaded file that nothing in the backup describes into the storage folder, counts it on its own line and names it nowhere', async () => {
        await expectSqliteRestoreLeavesUndescribedFile(mockServer)
      })

      await test.step('CLI-BACKUP-RESTORE-027: an account scheduled for erasure arrives in PostgreSQL still scheduled for the same instant, with no session back, and the restored server erases it when its grace period ends', async () => {
        await expectScheduledErasureCarriedIntoPostgres()
      })

      await test.step('CLI-BACKUP-RESTORE-028: when a restore into PostgreSQL fails after the schema was built, emptying the database again also removes the functions the restore created and keeps a function the database already had', async () => {
        await expectFailedCopyRemovesCreatedFunctions()
      })

      // ── Story 6: a PostgreSQL backup into a populated PostgreSQL database ───
      await test.step('CLI-BACKUP-RESTORE-029: sovrium restore of a PostgreSQL backup refuses a PostgreSQL database that already holds data unless --force is passed, before psql runs, and writes nothing', async () => {
        await expectPopulatedPostgresRefusedWithoutForce()
      })

      await test.step("CLI-BACKUP-RESTORE-030: sovrium restore --force of a PostgreSQL backup replaces the app's schemas and tables in a populated PostgreSQL database, in one transaction, and keeps what is not the app's", async () => {
        await expectForcedRestoreReplacesPostgres()
      })

      await test.step('CLI-BACKUP-RESTORE-031: when the replay of a PostgreSQL dump fails under --force, the database is left exactly as it was and the message does not recommend --force again', async () => {
        await expectFailedForcedReplayLeavesPostgres()
      })

      await test.step('CLI-BACKUP-RESTORE-032: sovrium restore --help says what --force replaces on PostgreSQL', async () => {
        await expectRestoreHelpSaysWhatForceReplaces()
      })

      // ── Story: an app of a monorepo reading its design from a shared folder ──
      const shared = await writeSharedBackupMonorepo()
      const sharedArchive = join(shared.scratch, 'crm-backup.tar.gz')
      try {
        await test.step('CLI-BACKUP-RESTORE-045: the backup carries the shared file it uses under shared/<folder>/, never the folder’s .env', async () => {
          await backUp(shared, sharedArchive)
          const entries = await readArchive(sharedArchive)
          expect(
            Buffer.from(entries.get('shared/brand-kit/design.yaml') ?? []).toString('utf8')
          ).toBe(SHARED_DESIGN_YAML)
          expect(entries.has('shared/brand-kit/.env')).toBe(false)
          expect(entries.has('shared/brand-kit/unused.yaml')).toBe(false)
        })

        await test.step('CLI-BACKUP-RESTORE-046: restore writes the app’s files and names a shared file it left as it is', async () => {
          const kitDesign = join(shared.root, 'brand-kit', 'design.yaml')
          const changedDesign = SHARED_DESIGN_YAML.replace('#1d4ed8', '#be123c')
          await writeFile(kitDesign, changedDesign)
          const target: Project = {
            scratch: shared.scratch,
            projectDir: join(shared.root, 'apps', 'crm-restored'),
            configPath: join(shared.root, 'apps', 'crm-restored', 'app.yaml'),
            dataDir: join(shared.scratch, 'restored-data'),
          }
          await mkdir(target.projectDir, { recursive: true })
          await mkdir(target.dataDir, { recursive: true })
          const result = await restore(sharedArchive, target)
          const output = `${result.stdout}\n${result.stderr}`
          expect(result.exitCode, output).toBe(0)
          expect(await readFile(kitDesign, 'utf8')).toBe(changedDesign)
          expect(output).toContain(kitDesign)
          expect(output).toMatch(/left as it is/i)
        })
      } finally {
        await rm(shared.scratch, { recursive: true, force: true })
      }

      await test.step('CLI-BACKUP-RESTORE-047: sovrium restore never writes an environment file an archive holds, names it as left out, keeps the .env of the folder, --force included, and brings back a stored upload of that name', async () => {
        await expectRestoreLeavesEnvironmentFilesOut()
      })

      await test.step('CLI-BACKUP-RESTORE-050: sovrium restore refuses to write uploads into the project folder, or into a folder that holds it, --force included, changes no file, and restores once the uploads have a folder of their own', async () => {
        await expectUploadsRefusedInProjectFolder()
      })

      await test.step('CLI-BACKUP-RESTORE-051: sovrium backup leaves the .env of the project out of the archive when the uploads folder is the project folder too, and still carries the uploads', async () => {
        await expectBackupLeavesProjectEnvOut()
      })
    }
  )
})
