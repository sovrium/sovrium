/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { importReportSchema, type ImportReport } from '@/domain/models/import/import-report'
import { expect, test } from '@/specs/fixtures'
import { writeBaserowExportZip } from '@/specs/fixtures/baserow-export'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { SqliteTestManager } from '@/specs/fixtures/database'
import { startImportVendorServer } from '@/specs/fixtures/import-vendor-server'
import { readConfigText, readProject } from '@/specs/helpers/app-layout'
import type { AppEncoded } from '@/domain/models/app'
import type { TenantAppOptions, TenantScene } from '@/specs/fixtures/organizations'

/**
 * E2E Tests for `sovrium import` — data
 *
 * Source: docs/user-stories/as-developer/cli/import/data.md
 *
 * The importer writes FILES only: a table's records become a seed file under
 * the gitignored `seed/import/` layer, and `--apply` hands them to the existing
 * seed path in `upsert` mode. A re-run on the same input changes no file and no
 * row, because every imported table carries a unique `source_id` field its seed
 * file merges on.
 *
 * Each workspace has its own SQLite file addressed by an explicit
 * `DATABASE_URL=file:`, as in `specs/cli/commands/seed.spec.ts`, so parallel
 * workers never share a database.
 *
 * Decision: ADR-022 amendment A14.
 */

/** The shape `startImportVendorServer()` resolves to. */
interface FakeVendor {
  readonly url: string
  readonly env: Readonly<Record<string, string>>
  readonly close: () => Promise<void>
}

const startFakeVendor = async (): Promise<FakeVendor> => {
  return startImportVendorServer()
}

/**
 * What the REAL Airtable capture holds — the `sovrium-fixture-airtable` sandbox
 * base (`airtable/2026-10-19/samples/*.real.json`). The real capture is the
 * contract; the synthetic "all types" samples are not.
 *
 * - `linkedProject`: "Mobile app" links two clients, Acme and Globex, and Acme
 *   links two projects, so the link is many-to-many.
 * - `attachedProject`: "Website redesign" carries `logo.png` and `brief.pdf`.
 * - `collaborators`: the sandbox's one collaborator, whose email the capture
 *   scrubs to `operator@example.com`, named in Owner and Team.
 */
const AIRTABLE_FIXTURE = {
  baseId: 'appX9kQ2vLmN7',
  linkedProject: {
    id: 'recBfVWoKurSLD28J',
    name: 'Mobile app',
    clients: ['recUcQkAPCl2212UR', 'recnb8iqZMCFWbrMG'],
  },
  attachedProject: { id: 'recXBObf73LRULNAw', name: 'Website redesign' },
  attachment: { field: 'files', filename: 'logo.png' },
  collaborators: ['operator@example.com'],
  /** The collaborator's display name, as every Owner, Team and Created by cell carries it. */
  collaboratorName: 'Fixture Operator',
  /** Each record's `createdTime`: the three clients were made two seconds before the projects. */
  createdTime: { clients: '2026-10-19T22:23:03.000Z', projects: '2026-10-19T22:23:05.000Z' },
  /** The Code autonumber, in the source's order: Website redesign was numbered before Mobile app. */
  codes: [
    { id: 'recXBObf73LRULNAw', code: 1 },
    { id: 'recBfVWoKurSLD28J', code: 2 },
    { id: 'recXp43aOKRr0ElRK', code: 3 },
  ],
} as const

/** The JSON Lines threshold: above it a table is written as `.jsonl`. */
const JSONL_THRESHOLD = 5000

/** Three invoices, keyed by the invoicing tool's own id column. */
const INVOICES_CSV = `id,Number,Customer,Amount,Issued,Paid
inv_8812,F-2026-0141,Harbour Logistics,4800.00,2026-08-03,true
inv_8813,F-2026-0142,Vogt Design,1250.50,2026-08-11,false
inv_8820,F-2026-0149,Northwind Traders,9900.00,2026-09-02,true
`

/** The same kind of export with no id column: rows can only be keyed by position. */
const LEADS_CSV = `Name,Email,Source
Inès Moreau,ines@northwind.example,Webinar
Ahmed Benali,ahmed@harbour-logistics.example,Referral
`

/** An app with one record-triggered automation, to prove seeding fires none. */
const APP_CONFIG = `name: northwind-ops
tables:
  - id: 1
    name: audit_log
    fields:
      - id: 1
        name: entry
        type: single-line-text
automations:
  - name: log-new-invoice
    trigger:
      type: record
      table: invoices
      events: [create]
    actions:
      - name: log
        type: record
        operator: create
        props:
          table: audit_log
          data:
            entry: 'invoice created'
`

/**
 * An app with no automation, for an import of a table other than `invoices`:
 * APP_CONFIG's trigger names `invoices`, so it only validates once that table
 * is imported.
 */
const PLAIN_CONFIG = 'name: northwind-ops\n'

interface Workspace {
  readonly dir: string
  readonly configPath: string
  readonly db: SqliteTestManager
  readonly env: Record<string, string>
  readonly cleanup: () => Promise<void>
}

/** A project with a config, an isolated SQLite file and the given CSV files. */
async function workspace(
  csvFiles: Readonly<Record<string, string>>,
  config = APP_CONFIG
): Promise<Workspace> {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-import-data-'))
  const configPath = join(dir, 'app.yaml')
  await writeFile(configPath, config, 'utf-8')
  await Promise.all(
    Object.entries(csvFiles).map(([name, body]) => writeFile(join(dir, name), body, 'utf-8'))
  )
  const dataDir = join(dir, '.sovrium')
  await mkdir(dataDir, { recursive: true })
  const dbPath = join(dataDir, 'database.db')
  return {
    dir,
    configPath,
    db: new SqliteTestManager(dbPath),
    env: {
      DATABASE_URL: `file:${dbPath}`,
      SOVRIUM_DATA_DIR: dataDir,
      AUTH_SECRET: 'spec-auth-secret-at-least-16-chars',
    },
    cleanup: () => rm(dir, { recursive: true, force: true }),
  }
}

async function runImport(
  ws: Workspace,
  args: readonly string[],
  env: Record<string, string> = {}
): Promise<{ readonly stdout: string; readonly stderr: string; readonly exitCode: number | null }> {
  return captureCliCommand('import', [...args, '--config', ws.configPath], {
    cwd: ws.dir,
    env: { ...ws.env, ...env },
  })
}

async function expectReport(
  ws: Workspace,
  args: readonly string[],
  env: Record<string, string> = {}
): Promise<ImportReport> {
  const result = await runImport(ws, [...args, '--json'], env)
  expect(result.exitCode, result.stderr).toBe(0)
  return decodeOrThrow(importReportSchema)(JSON.parse(result.stdout))
}

async function rows(ws: Workspace, sql: string): Promise<readonly Record<string, unknown>[]> {
  const result = await ws.db.executeQuery(sql)
  return result.rows as readonly Record<string, unknown>[]
}

/** Row count, a missing table counting as zero rows. */
async function countRows(ws: Workspace, table: string): Promise<number> {
  try {
    return Number((await rows(ws, `SELECT COUNT(*) AS n FROM ${table}`))[0]?.n ?? 0)
  } catch (error) {
    if (String(error).includes('no such table')) return 0
    throw error
  }
}

/** A SHA-256 per file under the project, the database excluded — to prove a re-run rewrote nothing. */
async function fingerprint(dir: string): Promise<Readonly<Record<string, string>>> {
  const entries = (await readdir(dir, { recursive: true }))
    .map(String)
    .filter((path) => !path.startsWith('.sovrium'))
    .toSorted()
  const files = await Promise.all(
    entries.map(async (path) => {
      const full = join(dir, path)
      if (!(await stat(full)).isFile()) return undefined
      const hash = createHash('sha256')
        .update(await readFile(full))
        .digest('hex')
      return [path, hash] as const
    })
  )
  return Object.fromEntries(files.filter((entry) => entry !== undefined))
}

async function fetchAirtableSnapshot(ws: Workspace, vendor: FakeVendor): Promise<string> {
  const out = join(ws.dir, 'snapshot')
  const fetched = await captureCliCommand(
    'import',
    ['fetch', `airtable:${AIRTABLE_FIXTURE.baseId}`, '--out', out],
    { cwd: ws.dir, env: { ...vendor.env, AIRTABLE_TOKEN: 'patEXAMPLE.not-a-real-token' } }
  )
  expect(fetched.exitCode, fetched.stderr).toBe(0)
  return out
}

/** Fetch a source URI from the fake vendor server into `<dir>/<folder>`. */
async function fetchSnapshot(
  ws: Workspace,
  vendor: FakeVendor,
  source: { readonly uri: string; readonly env: Readonly<Record<string, string>> },
  folder = 'snapshot'
): Promise<string> {
  const { uri, env } = source
  const out = join(ws.dir, folder)
  const fetched = await captureCliCommand('import', ['fetch', uri, '--out', out], {
    cwd: ws.dir,
    env: { ...vendor.env, ...env },
  })
  expect(fetched.exitCode, fetched.stderr).toBe(0)
  return out
}

/**
 * What the pinned Notion data source holds
 * (`notion/2025-09-03/samples/query-data-source.synthetic.json`): three
 * projects; "Website redesign" names one person in Owner, whose email Notion
 * shared, and carries a Notion-hosted `mockup.png` in Files & media.
 */
const NOTION_FIXTURE = {
  uri: 'notion:7d1e2f3a-4b5c-4d6e-8f90-a1b2c3d4e5f6',
  env: { NOTION_TOKEN: 'ntn_EXAMPLE_not_a_real_token' },
  person: { email: 'owner@example.com', name: 'Example Owner' },
  page: { id: '61616161-0000-4000-8000-000000000001', name: 'Website redesign' },
  file: 'mockup.png',
  /** Its Client relation holds 27 links, past the 25 a query returns inline. */
  clients: 27,
  /** The links' rollup, read in full from the page-property endpoint. */
  clientBudget: 189_000,
  /** Archive 2025 holds 5 rows; the fake caps a query at 2, as Notion caps at 10,000. */
  archive: { id: '33333333-3333-4333-8333-333333333333', rows: 5, windows: 4 },
} as const

/** The pinned Google spreadsheet: a Contacts sheet of three rows, with no id column. */
const SHEETS_FIXTURE = {
  uri: 'sheets:1SyntheticSpreadsheetId0000000000000000000000',
  env: { GOOGLE_TOKEN: 'ya29.EXAMPLE-not-a-real-token' },
  table: 'contacts',
  names: ['Ada Example', 'Grace Example', 'Linus Example'],
} as const

/** An app with accounts, so a Notion person can become a user value. */
/**
 * The pinned Baserow workspace export (`baserow/2.4.1/samples/export-zip-real/`):
 * Companies and Contacts, three records each, linked many-to-many (Acme to Ada
 * and Bob, Globex to Bob, Initech to Carol), Companies counting its contacts and
 * summing their scores, and one automation.
 */
const BASEROW_FIXTURE = {
  tables: ['companies', 'contacts'],
  records: 3,
  links: 4,
  automations: 1,
  companies: [
    { name: 'Acme', contacts: 2, score: 6.5 },
    { name: 'Globex', contacts: 1, score: 2 },
    { name: 'Initech', contacts: 1, score: 5 },
  ],
} as const

const ACCOUNTS_CONFIG = 'name: northwind-ops\nauth:\n  strategies:\n    - type: emailAndPassword\n'

/** The JSON objects of a `--ci` run's standard output, one per line, failing on any other line. */
function ciEvents(stdout: string): readonly Record<string, unknown>[] {
  return stdout
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => {
      let parsed: unknown
      try {
        parsed = JSON.parse(line)
      } catch {
        parsed = undefined
      }
      expect(
        typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed),
        `a --ci line is not one JSON event: ${line}`
      ).toBe(true)
      return parsed as Record<string, unknown>
    })
}

/** An accountant's app serving two client companies, before their invoices are imported. */
const CLIENTS_APP: AppEncoded = {
  name: 'northwind-books',
  auth: { strategies: [{ type: 'emailAndPassword' }], organizations: {} },
  tables: [
    {
      id: 1,
      name: 'invoices',
      fields: [
        { id: 1, name: 'number', type: 'single-line-text' },
        { id: 2, name: 'customer', type: 'single-line-text' },
        { id: 3, name: 'amount', type: 'decimal' },
        { id: 4, name: 'issued', type: 'date' },
        { id: 5, name: 'paid', type: 'checkbox' },
        { id: 6, name: 'source_id', type: 'single-line-text', unique: true },
      ],
      permissions: { read: ['admin', 'organization:member'] },
    },
  ],
}

type StartTenantApp = (app: AppEncoded, options: TenantAppOptions) => Promise<TenantScene>

/**
 * -022: beside a server, since an organisation needs an owner with an account.
 * The second client's import of the same file matches none of the first's rows.
 */
async function expectImportForOneOrganization(startTenantApp: StartTenantApp): Promise<void> {
  const scene = await startTenantApp(CLIENTS_APP, {
    databaseEngine: 'sqlite',
    people: ['ownerA', 'ownerB'],
  })
  const { a, b } = scene.organizations
  const ws = await workspace({ 'invoices.csv': INVOICES_CSV }, Bun.YAML.stringify(CLIENTS_APP))
  const { databaseUrl, dataDir } = scene.server
  const served = {
    ...(databaseUrl === undefined ? {} : { DATABASE_URL: databaseUrl }),
    ...(dataDir === undefined ? {} : { SOVRIUM_DATA_DIR: dataDir }),
  }
  const apply = ['invoices.csv', '--only', 'data', '--write', '--apply']
  const heldBy = async (organization: string) =>
    (await scene.rows('invoices', { organization_id: organization })).map((row) => row['number'])
  try {
    const before = await fingerprint(ws.dir)
    const refused = await runImport(ws, apply, served)
    expect(refused.exitCode, refused.stderr).toBe(1)
    expect(refused.stderr).toContain('--organization <id>')
    expect(await fingerprint(ws.dir), 'no file written').toEqual(before)
    expect(await scene.rows('invoices')).toEqual([])

    await expectReport(ws, [...apply, '--organization', a.id], served)
    expect((await heldBy(a.id)).toSorted()).toEqual(['F-2026-0141', 'F-2026-0142', 'F-2026-0149'])
    expect(await heldBy(b.id)).toEqual([])

    const second = await expectReport(ws, [...apply, '--organization', b.id], served)
    expect(second.written?.applied).toEqual([
      { table: 'invoices', inserted: 3, updated: 0, unchanged: 0 },
    ])
    expect(await heldBy(b.id)).toHaveLength(3)
    expect(await heldBy(a.id)).toHaveLength(3)
  } finally {
    await ws.cleanup()
  }
}

test.describe('US-CLI-IMPORT-DATA: sovrium import — data', () => {
  test(
    'CLI-IMPORT-DATA-001: Writing a CSV puts its rows in a seed file under seed/import keyed by source id, and adds seed/import to .gitignore',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an invoices export whose `id` column is the invoicing tool's own id
      const ws = await workspace({ 'invoices.csv': INVOICES_CSV })
      try {
        // WHEN: it is written
        const result = await runImport(ws, ['invoices.csv', '--write'])
        expect(result.exitCode, result.stderr).toBe(0)

        // THEN: the rows are in seed/import/invoices.yaml, keyed and merged by source id
        const seed = Bun.YAML.parse(
          await readFile(join(ws.dir, 'seed', 'import', 'invoices.yaml'), 'utf-8')
        ) as {
          readonly mergeOn: readonly string[]
          readonly records: readonly {
            readonly key: string
            readonly fields: Record<string, unknown>
          }[]
        }
        expect(seed.mergeOn).toEqual(['source_id'])
        expect(seed.records.map((record) => record.key)).toEqual([
          'inv_8812',
          'inv_8813',
          'inv_8820',
        ])
        expect(seed.records[0]?.fields).toMatchObject({
          source_id: 'inv_8812',
          number: 'F-2026-0141',
          customer: 'Harbour Logistics',
          amount: 4800,
          issued: '2026-08-03',
          paid: true,
        })

        // AND: nothing landed in the hand-written seed/ folder, and seed/import/ is gitignored
        expect(await readdir(join(ws.dir, 'seed'))).toEqual(['import'])
        const gitignore = await readFile(join(ws.dir, '.gitignore'), 'utf-8')
        expect(gitignore.split('\n')).toContain('seed/import/')
      } finally {
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-DATA-002: Applying writes the files then seeds them, so the database holds every source row and no automation runs',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an app whose record trigger on invoices would write an audit row
      const ws = await workspace({ 'invoices.csv': INVOICES_CSV })
      try {
        // WHEN: the invoices are imported with --write --apply
        const report = await expectReport(ws, ['invoices.csv', '--write', '--apply'])

        // THEN: the database holds the three invoices, and the report says they were inserted
        expect(await countRows(ws, 'invoices')).toBe(3)
        expect(report.written?.applied).toEqual([
          { table: 'invoices', inserted: 3, updated: 0, unchanged: 0 },
        ])
        const paid = await rows(ws, `SELECT number FROM invoices WHERE paid = 1 ORDER BY number`)
        expect(paid.map((row) => row.number)).toEqual(['F-2026-0141', 'F-2026-0149'])

        // AND: seeding fired no automation
        expect(await countRows(ws, 'audit_log')).toBe(0)
      } finally {
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-DATA-003: Running write and apply again on the same input changes no file and no row',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an invoices export already imported with --write --apply
      const ws = await workspace({ 'invoices.csv': INVOICES_CSV })
      try {
        await expectReport(ws, ['invoices.csv', '--write', '--apply'])
        const filesBefore = await fingerprint(ws.dir)
        const rowsBefore = await rows(ws, 'SELECT * FROM invoices ORDER BY id')

        // WHEN: the same command runs again
        const report = await expectReport(ws, ['invoices.csv', '--write', '--apply'])

        // THEN: no file changed and no row changed
        expect(await fingerprint(ws.dir)).toEqual(filesBefore)
        expect(await rows(ws, 'SELECT * FROM invoices ORDER BY id')).toEqual(rowsBefore)

        // AND: the report says so
        expect(report.written?.unchanged).toBe(true)
        expect(report.written?.applied).toEqual([
          { table: 'invoices', inserted: 0, updated: 0, unchanged: 3 },
        ])
      } finally {
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-DATA-004: A table above the JSON Lines threshold is written as JSON Lines under seed/import and seeded in full',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a meter-readings export one row above the threshold
      const readings = Array.from({ length: JSONL_THRESHOLD + 1 }, (_, index) => {
        const day = String((index % 28) + 1).padStart(2, '0')
        return `rd_${index + 1},MTR-${String((index % 40) + 1).padStart(3, '0')},2026-09-${day},${(index * 1.5).toFixed(1)}`
      })
      const ws = await workspace(
        { 'meter_readings.csv': `id,Meter,Read on,Kwh\n${readings.join('\n')}\n` },
        PLAIN_CONFIG
      )
      try {
        // WHEN: it is imported with --write --apply
        const report = await expectReport(ws, ['meter_readings.csv', '--write', '--apply'])

        // THEN: it is written as seed/import/meter_readings.jsonl, header first
        expect(report.data?.tables).toEqual([
          {
            table: 'meter_readings',
            records: JSONL_THRESHOLD + 1,
            file: 'seed/import/meter_readings.jsonl',
            format: 'jsonl',
            identity: 'source-id',
          },
        ])
        const lines = (
          await readFile(join(ws.dir, 'seed', 'import', 'meter_readings.jsonl'), 'utf-8')
        )
          .trim()
          .split('\n')
        expect(JSON.parse(lines[0] ?? '{}')).toEqual({
          format: 'sovrium.seed',
          version: 1,
          mergeOn: ['source_id'],
        })
        expect(lines).toHaveLength(JSONL_THRESHOLD + 2)

        // AND: every row is in the database
        expect(await countRows(ws, 'meter_readings')).toBe(JSONL_THRESHOLD + 1)
      } finally {
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-DATA-005: A plain seed run loads the seed/import layer beside seed, and refuses a table seeded in both',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: imported invoices under seed/import, and a hand-written audit_log seed under seed/
      const ws = await workspace({ 'invoices.csv': INVOICES_CSV })
      try {
        expect((await runImport(ws, ['invoices.csv', '--write'])).exitCode).toBe(0)
        await writeFile(
          join(ws.dir, 'seed', 'audit_log.yaml'),
          `records:\n  - key: opening\n    fields:\n      entry: Ledger opened\n`,
          'utf-8'
        )

        // WHEN: a plain `sovrium seed` runs
        const seeded = await captureCliCommand('seed', [ws.configPath], {
          cwd: ws.dir,
          env: ws.env,
        })

        // THEN: both layers are seeded
        expect(seeded.exitCode, seeded.stderr).toBe(0)
        expect(await countRows(ws, 'invoices')).toBe(3)
        expect(await countRows(ws, 'audit_log')).toBe(1)

        // WHEN: the same table gets a hand-written seed file too
        await writeFile(
          join(ws.dir, 'seed', 'invoices.yaml'),
          `records:\n  - key: manual\n    fields:\n      number: F-2026-0001\n`,
          'utf-8'
        )
        const refused = await captureCliCommand('seed', [ws.configPath, '--mode', 'replace'], {
          cwd: ws.dir,
          env: ws.env,
        })

        // THEN: the run is refused, naming both files, and the table is left as it was
        expect(refused.exitCode).toBe(1)
        expect(refused.stderr).toContain('seed/invoices.yaml')
        expect(refused.stderr).toContain('seed/import/invoices.yaml')
        expect(await countRows(ws, 'invoices')).toBe(3)
      } finally {
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-DATA-006: Links between Airtable records are written as seed references and resolve to the linked rows',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a snapshot of the real Airtable base, whose "Mobile app" project links two clients
      const ws = await workspace({}, 'name: northwind-ops\n')
      const vendor = await startFakeVendor()
      try {
        const snapshot = await fetchAirtableSnapshot(ws, vendor)

        // WHEN: it is imported with --write --apply
        await expectReport(ws, [snapshot, '--write', '--apply'])

        // THEN: the project's link is a list of seed references to the clients' source ids
        const seed = Bun.YAML.parse(
          await readFile(join(ws.dir, 'seed', 'import', 'projects.yaml'), 'utf-8')
        ) as {
          readonly records: readonly {
            readonly key: string
            readonly fields: Record<string, unknown>
          }[]
        }
        const { id, clients } = AIRTABLE_FIXTURE.linkedProject
        const project = seed.records.find((record) => record.key === id)
        expect(project?.fields.client).toEqual(clients.map((client) => `@clients.${client}`))

        // AND: in the database the project is linked to exactly the client rows with those source ids
        const linked = await rows(
          ws,
          `SELECT c.source_id AS client FROM projects_clients j JOIN projects p ON p.id = j.project_id JOIN clients c ON c.id = j.client_id WHERE p.source_id = '${id}' ORDER BY c.source_id`
        )
        expect(linked.map((row) => row.client)).toEqual([...clients].toSorted())
      } finally {
        await vendor.close()
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-DATA-007: Attachments are copied into seed/import/assets and referenced from the seeded rows',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a snapshot whose "Website redesign" project carries a logo.png attachment
      const ws = await workspace({}, 'name: northwind-ops\n')
      const vendor = await startFakeVendor()
      try {
        const snapshot = await fetchAirtableSnapshot(ws, vendor)

        // WHEN: it is imported with --write --apply
        const report = await expectReport(ws, [snapshot, '--write', '--apply'])

        // THEN: the asset is copied byte for byte under seed/import/assets/<sha256>/<source filename>
        const { filename } = AIRTABLE_FIXTURE.attachment
        const assets = (
          await readdir(join(ws.dir, 'seed', 'import', 'assets'), { recursive: true })
        )
          .map(String)
          .filter((path) => path.includes('/'))
        expect(report.written?.assets).toBe(assets.length)
        const logo = assets.find((path) => path.endsWith(`/${filename}`)) ?? ''
        const [digest] = logo.split('/')
        expect(digest).toMatch(/^[0-9a-f]{64}$/)
        const snapshotAssets = (await readdir(join(snapshot, 'assets'))).map(String)
        const original = snapshotAssets.find((name) => name.startsWith(`${digest}.`)) ?? ''
        expect(await readFile(join(ws.dir, 'seed', 'import', 'assets', logo))).toEqual(
          await readFile(join(snapshot, 'assets', original))
        )

        // AND: the seed row references it as @asset:<sha256>/<source filename>, and the seeded row shows the source filename
        const seedText = await readFile(join(ws.dir, 'seed', 'import', 'projects.yaml'), 'utf-8')
        expect(seedText).toContain(`@asset:${logo}`)
        const project = await rows(
          ws,
          `SELECT ${AIRTABLE_FIXTURE.attachment.field} AS files FROM projects WHERE source_id = '${AIRTABLE_FIXTURE.attachedProject.id}'`
        )
        expect(String(project[0]?.files)).toContain(`-${filename}`)
        expect(String(project[0]?.files)).not.toContain(digest ?? '')
      } finally {
        await vendor.close()
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-DATA-008: Collaborators become user values and unclaimed accounts with no password and no invitation',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a snapshot whose projects name a collaborator in Owner and Team, and no SOVRIUM_SEED_PASSWORD
      const ws = await workspace(
        {},
        'name: northwind-ops\nauth:\n  strategies:\n    - type: emailAndPassword\n'
      )
      const vendor = await startFakeVendor()
      try {
        const snapshot = await fetchAirtableSnapshot(ws, vendor)

        // WHEN: it is imported with --write --apply
        const report = await expectReport(ws, [snapshot, '--write', '--apply'])

        // THEN: each collaborator is an unclaimed account in seed/import/users.yaml
        const users = Bun.YAML.parse(
          await readFile(join(ws.dir, 'seed', 'import', 'users.yaml'), 'utf-8')
        ) as { readonly users: readonly Record<string, unknown>[] }
        expect(users.users.map((user) => user.email).toSorted()).toEqual([
          ...AIRTABLE_FIXTURE.collaborators,
        ])
        for (const user of users.users) {
          expect(user.unclaimed).toBe(true)
          expect(user.password).toBeUndefined()
          expect(user.invited).toBeUndefined()
        }
        expect(report.data?.users).toBe(AIRTABLE_FIXTURE.collaborators.length)

        // AND: the accounts exist, with no credential and no pending invitation
        const accounts = await rows(ws, 'SELECT email FROM auth_user ORDER BY email')
        expect(accounts.map((account) => account.email)).toEqual([
          ...AIRTABLE_FIXTURE.collaborators,
        ])
        expect(await countRows(ws, `auth_account WHERE provider_id = 'credential'`)).toBe(0)
        expect(await countRows(ws, `auth_verification WHERE identifier LIKE 'invitation:%'`)).toBe(
          0
        )
      } finally {
        await vendor.close()
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-DATA-009: Importing only data writes the seed files and leaves the config untouched',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: invoices whose table definition was imported earlier
      const ws = await workspace({ 'invoices.csv': INVOICES_CSV })
      try {
        expect(
          (await runImport(ws, ['invoices.csv', '--write', '--only', 'tables'])).exitCode
        ).toBe(0)
        const filesAfterTables = await readProject(ws.dir)
        expect(await readConfigText(ws.configPath)).toContain('name: invoices')

        // WHEN: the data is imported on its own
        const report = await expectReport(ws, ['invoices.csv', '--write', '--only', 'data'])

        // THEN: the seed file is written and the config is byte-for-byte unchanged
        expect(report.written?.seedFiles).toEqual(['seed/import/invoices.yaml'])
        expect(report.tables).toBeUndefined()
        expect(await readProject(ws.dir)).toEqual(filesAfterTables)
      } finally {
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-DATA-010: A CSV with no id column is keyed by row position and the report says so',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a leads export with no id column
      const ws = await workspace({ 'leads.csv': LEADS_CSV }, PLAIN_CONFIG)
      try {
        // WHEN: it is written
        const report = await expectReport(ws, ['leads.csv', '--write'])

        // THEN: the rows are keyed by position
        const seed = Bun.YAML.parse(
          await readFile(join(ws.dir, 'seed', 'import', 'leads.yaml'), 'utf-8')
        ) as {
          readonly records: readonly {
            readonly key: string
            readonly fields: Record<string, unknown>
          }[]
        }
        expect(seed.records.map((record) => [record.key, record.fields.source_id])).toEqual([
          ['row-1', 'row-1'],
          ['row-2', 'row-2'],
        ])

        // AND: the report says the identity is the row position, and why that matters
        expect(report.data?.tables[0]?.identity).toBe('row-position')
        expect(report.unmapped).toContainEqual(
          expect.objectContaining({ domain: 'data', kind: 'identity', fallback: 'row position' })
        )
      } finally {
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-DATA-011: Running write and apply again on an Airtable snapshot with attachments changes no file and no row',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the real Airtable snapshot, whose projects carry attachments, already imported with --write --apply
      const ws = await workspace({}, 'name: northwind-ops\n')
      const vendor = await startFakeVendor()
      try {
        const snapshot = await fetchAirtableSnapshot(ws, vendor)
        await expectReport(ws, [snapshot, '--write', '--apply'])
        const filesBefore = await fingerprint(ws.dir)
        const projectsBefore = await rows(ws, 'SELECT * FROM projects ORDER BY id')

        // WHEN: the same command runs again on the same snapshot
        const report = await expectReport(ws, [snapshot, '--write', '--apply'])

        // THEN: no file changed, and every row — attachment columns included — is unchanged
        expect(await fingerprint(ws.dir)).toEqual(filesBefore)
        expect(await rows(ws, 'SELECT * FROM projects ORDER BY id')).toEqual(projectsBefore)
        expect(report.written?.unchanged).toBe(true)
        for (const applied of report.written?.applied ?? []) {
          expect(applied).toMatchObject({ inserted: 0, updated: 0 })
        }
      } finally {
        await vendor.close()
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-DATA-012: Zite records are written to seed/import keyed by their Zite record id, and a re-run changes no row',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a snapshot of the pinned Zite database, fetched from the fake vendor server
      const ws = await workspace({}, PLAIN_CONFIG)
      const vendor = await startFakeVendor()
      try {
        const snapshot = join(ws.dir, 'zite-snapshot')
        const fetched = await captureCliCommand(
          'import',
          ['fetch', 'zite:db_northwind_ops', '--out', snapshot],
          { cwd: ws.dir, env: { ...vendor.env, ZITE_TOKEN: 'zite_spec_key_7d3f0b9a2c41e8' } }
        )
        expect(fetched.exitCode, fetched.stderr).toBe(0)

        // WHEN: it is imported with --write --apply
        const report = await expectReport(ws, [snapshot, '--write', '--apply'])

        // THEN: each table's records are in seed/import, keyed and merged by the Zite record id
        const tables = report.data?.tables ?? []
        expect(tables.length).toBeGreaterThan(0)
        for (const table of tables) {
          expect(table.identity).toBe('source-id')
          expect(table.records).toBeGreaterThan(0)
          expect(await countRows(ws, table.table)).toBe(table.records)
        }

        // AND: running it again inserts and updates nothing
        const again = await expectReport(ws, [snapshot, '--write', '--apply'])
        for (const applied of again.written?.applied ?? []) {
          expect(applied).toMatchObject({ inserted: 0, updated: 0 })
        }
      } finally {
        await vendor.close()
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-DATA-013: Notion people become unclaimed accounts and Notion files are copied into seed/import/assets',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a snapshot of the pinned Notion database, for an app with accounts
      const ws = await workspace({}, ACCOUNTS_CONFIG)
      const vendor = await startFakeVendor()
      try {
        const snapshot = await fetchSnapshot(ws, vendor, NOTION_FIXTURE)

        // WHEN: it is imported with --write --apply
        const report = await expectReport(ws, [snapshot, '--write', '--apply'])

        // THEN: the person in Owner is an unclaimed account with no password and no invitation
        const users = Bun.YAML.parse(
          await readFile(join(ws.dir, 'seed', 'import', 'users.yaml'), 'utf-8')
        ) as { readonly users: readonly Record<string, unknown>[] }
        expect(users.users).toEqual([
          expect.objectContaining({ email: NOTION_FIXTURE.person.email, unclaimed: true }),
        ])
        expect(users.users[0]?.password).toBeUndefined()
        expect(report.data?.users).toBe(1)
        const accounts = await rows(ws, 'SELECT email FROM auth_user')
        expect(accounts.map((account) => account.email)).toEqual([NOTION_FIXTURE.person.email])
        expect(await countRows(ws, `auth_account WHERE provider_id = 'credential'`)).toBe(0)

        // AND: the seed row names the person and references the downloaded file
        const seed = await readFile(join(ws.dir, 'seed', 'import', 'projects.yaml'), 'utf-8')
        expect(seed).toContain(`@user:${NOTION_FIXTURE.person.email}`)
        const assets = (
          await readdir(join(ws.dir, 'seed', 'import', 'assets'), { recursive: true })
        ).map(String)
        const mockup = assets.find((path) => path.endsWith(`/${NOTION_FIXTURE.file}`)) ?? ''
        expect(mockup).toMatch(/^[0-9a-f]{64}\//)
        expect(seed).toContain(`@asset:${mockup}`)

        // AND: the seeded project is linked to the account and holds the file
        const project = await rows(
          ws,
          `SELECT owner, attachments FROM projects WHERE source_id = '${NOTION_FIXTURE.page.id}'`
        )
        expect(String(project[0]?.owner)).not.toBe('')
        expect(String(project[0]?.attachments)).toContain(`-${NOTION_FIXTURE.file}`)
      } finally {
        await vendor.close()
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-DATA-014: Google Sheets rows are keyed by row position, the report says so, and they seed in full',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a snapshot of the pinned spreadsheet, whose Contacts sheet has no id column
      const ws = await workspace({}, PLAIN_CONFIG)
      const vendor = await startFakeVendor()
      try {
        const snapshot = await fetchSnapshot(ws, vendor, SHEETS_FIXTURE)

        // WHEN: it is imported with --write --apply
        const report = await expectReport(ws, [snapshot, '--write', '--apply'])

        // THEN: each row is keyed by its position
        const seed = Bun.YAML.parse(
          await readFile(join(ws.dir, 'seed', 'import', `${SHEETS_FIXTURE.table}.yaml`), 'utf-8')
        ) as { readonly records: readonly { readonly key: string }[] }
        expect(seed.records.map((record) => record.key)).toEqual(['row-1', 'row-2', 'row-3'])

        // AND: the report names the identity and why a re-import depends on row order
        expect(report.data?.tables).toContainEqual(
          expect.objectContaining({ table: SHEETS_FIXTURE.table, identity: 'row-position' })
        )
        expect(report.unmapped).toContainEqual(
          expect.objectContaining({ domain: 'data', kind: 'identity', fallback: 'row position' })
        )

        // AND: every row is in the database
        const seeded = await rows(ws, `SELECT name FROM ${SHEETS_FIXTURE.table} ORDER BY source_id`)
        expect(seeded.map((row) => row.name)).toEqual([...SHEETS_FIXTURE.names])
      } finally {
        await vendor.close()
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-DATA-015: Every link of a Notion relation past 25 links and every row past the query cap reach the database',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a snapshot of the pinned Notion database: "Website redesign" links 27 clients,
      // and Archive 2025 holds more rows than one query returns
      const ws = await workspace({}, ACCOUNTS_CONFIG)
      const vendor = await startFakeVendor()
      try {
        const snapshot = await fetchSnapshot(ws, vendor, NOTION_FIXTURE)

        // WHEN: it is imported with --write --apply
        await expectReport(ws, [snapshot, '--write', '--apply'])

        // THEN: the archive was read in creation-time windows, and every row was seeded
        const windows = (
          await readdir(join(snapshot, 'raw', 'data_sources', NOTION_FIXTURE.archive.id))
        ).filter((file) => String(file).startsWith('query-'))
        expect(windows).toHaveLength(NOTION_FIXTURE.archive.windows)
        expect(await countRows(ws, 'archive_2025')).toBe(NOTION_FIXTURE.archive.rows)

        // AND: all 27 links of the project are links in the database, not the first 25
        const links = await rows(
          ws,
          `SELECT COUNT(*) AS n FROM projects_clients j JOIN projects p ON p.id = j.project_id WHERE p.source_id = '${NOTION_FIXTURE.page.id}'`
        )
        expect(Number(links[0]?.n)).toBe(NOTION_FIXTURE.clients)

        // AND: the rollup through those links sums every linked client
        const project = await rows(
          ws,
          `SELECT client_budget FROM projects WHERE source_id = '${NOTION_FIXTURE.page.id}'`
        )
        expect(Number(project[0]?.client_budget)).toBe(NOTION_FIXTURE.clientBudget)
      } finally {
        await vendor.close()
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-DATA-016: A Baserow workspace export is seeded with its links, its count and rollup read through them, and a re-run changes no row',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the pinned Baserow workspace export ZIP
      const ws = await workspace({}, PLAIN_CONFIG)
      try {
        const zip = await writeBaserowExportZip(ws.dir)

        // WHEN: it is converted (dry run)
        const dry = await expectReport(ws, [zip, '--from', 'baserow'])

        // THEN: the report finds both tables, three records in each, and the automation
        expect(dry.tables?.created.map((table) => table.name)).toEqual([...BASEROW_FIXTURE.tables])
        expect(dry.data?.tables.map((table) => [table.table, table.records])).toEqual(
          BASEROW_FIXTURE.tables.map((table) => [table, BASEROW_FIXTURE.records])
        )
        expect(dry.automations?.created).toHaveLength(BASEROW_FIXTURE.automations)
        expect(dry.written).toBeUndefined()

        // WHEN: it is written and applied
        await expectReport(ws, [zip, '--from', 'baserow', '--write', '--apply'])

        // THEN: every record is seeded, and every many-to-many link is in the database
        for (const table of BASEROW_FIXTURE.tables) {
          expect(await countRows(ws, table), table).toBe(BASEROW_FIXTURE.records)
        }
        expect(await countRows(ws, 'companies_contacts')).toBe(BASEROW_FIXTURE.links)

        // AND: the count and the rollup read the linked contacts
        const companies = await rows(
          ws,
          'SELECT name, contact_count, total_score FROM companies ORDER BY name'
        )
        expect(
          companies.map((row) => ({
            name: row.name,
            contacts: Number(row.contact_count),
            score: Number(row.total_score),
          }))
        ).toEqual([...BASEROW_FIXTURE.companies])

        // AND: a re-run changes no row
        const again = await expectReport(ws, [zip, '--from', 'baserow', '--write', '--apply'])
        for (const applied of again.written?.applied ?? []) {
          expect(applied).toMatchObject({ inserted: 0, updated: 0 })
        }
      } finally {
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-DATA-017: An imported row keeps the creation instant its source record carries, in created_at and in a created-at field',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the real Airtable snapshot, whose clients were created at 22:23:03 and projects at 22:23:05 on 2026-10-19
      const ws = await workspace({}, PLAIN_CONFIG)
      const vendor = await startFakeVendor()
      try {
        const snapshot = await fetchAirtableSnapshot(ws, vendor)

        // WHEN: it is imported with --write --apply, after the source records were made
        await expectReport(ws, [snapshot, '--write', '--apply'])

        // THEN: each seed record writes its source createdTime as created_at
        const seed = Bun.YAML.parse(
          await readFile(join(ws.dir, 'seed', 'import', 'projects.yaml'), 'utf-8')
        ) as { readonly records: readonly { readonly fields: Record<string, unknown> }[] }
        const { createdTime } = AIRTABLE_FIXTURE
        expect(seed.records.map((record) => String(record.fields.created_at))).toEqual(
          seed.records.map(() => createdTime.projects)
        )

        // AND: every imported row's created_at is the source instant, not the import instant
        const projects = await rows(ws, 'SELECT created_at, created FROM projects ORDER BY id')
        expect(projects).toHaveLength(3)
        expect(projects.map((row) => row.created_at)).toEqual(
          projects.map(() => createdTime.projects)
        )
        const clients = await rows(ws, 'SELECT created_at FROM clients ORDER BY id')
        expect(clients).toHaveLength(3)
        expect(clients.map((row) => row.created_at)).toEqual(clients.map(() => createdTime.clients))

        // AND: the Created field (Airtable createdTime, a Sovrium created-at field) reads the same source instant
        expect(projects.map((row) => row.created)).toEqual(projects.map(() => createdTime.projects))
      } finally {
        await vendor.close()
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-DATA-018: An imported autonumber keeps the value the source gave each record, and the next row continues after the highest',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the real Airtable snapshot, whose Code autonumber gave Website redesign 1, Mobile app 2 and
      // Data warehouse 3, while the API lists Mobile app first
      const ws = await workspace({}, PLAIN_CONFIG)
      const vendor = await startFakeVendor()
      try {
        const snapshot = await fetchAirtableSnapshot(ws, vendor)

        // WHEN: it is imported with --write --apply
        await expectReport(ws, [snapshot, '--write', '--apply'])

        // THEN: each project holds exactly the number the source gave it
        const numbered = await rows(ws, 'SELECT source_id, code FROM projects ORDER BY code')
        expect(numbered.map((row) => ({ id: row.source_id, code: Number(row.code) }))).toEqual(
          AIRTABLE_FIXTURE.codes.map(({ id, code }) => ({ id, code }))
        )

        // AND: a re-run leaves every number where it was
        await expectReport(ws, [snapshot, '--write', '--apply'])
        expect(await rows(ws, 'SELECT source_id, code FROM projects ORDER BY code')).toEqual(
          numbered
        )

        // AND: a project created after the import is numbered after the highest imported value
        await ws.db.executeQuery(
          "INSERT INTO projects (name, source_id) VALUES ('Intranet', 'local-intranet')"
        )
        const next = await rows(ws, "SELECT code FROM projects WHERE source_id = 'local-intranet'")
        expect(Number(next[0]?.code)).toBe(4)
      } finally {
        await vendor.close()
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-DATA-019: A collaborator account keeps the name the source gives it, rather than the local part of its email',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an app with accounts, and the real Airtable snapshot whose Owner and Team cells name "Fixture Operator"
      const ws = await workspace({}, ACCOUNTS_CONFIG)
      const vendor = await startFakeVendor()
      try {
        const snapshot = await fetchAirtableSnapshot(ws, vendor)

        // WHEN: it is imported with --write --apply
        await expectReport(ws, [snapshot, '--write', '--apply'])

        // THEN: seed/import/users.yaml lists the collaborator under its source name, not "operator"
        const users = Bun.YAML.parse(
          await readFile(join(ws.dir, 'seed', 'import', 'users.yaml'), 'utf-8')
        ) as { readonly users: readonly Record<string, unknown>[] }
        expect(users.users.map((user) => [user.email, user.name])).toEqual([
          [AIRTABLE_FIXTURE.collaborators[0], AIRTABLE_FIXTURE.collaboratorName],
        ])

        // AND: the unclaimed account carries that name
        const accounts = await rows(ws, 'SELECT email, name FROM auth_user ORDER BY email')
        expect(accounts).toEqual([
          { email: AIRTABLE_FIXTURE.collaborators[0], name: AIRTABLE_FIXTURE.collaboratorName },
        ])
      } finally {
        await vendor.close()
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-DATA-020: Re-running write and apply on an Airtable snapshot with attachments and collaborators, in an app with accounts, updates no row',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an app with accounts, and the real Airtable snapshot already imported with --write --apply:
      // "Website redesign" carries logo.png and brief.pdf and names the collaborator in Owner and Team
      const ws = await workspace({}, ACCOUNTS_CONFIG)
      const vendor = await startFakeVendor()
      try {
        const snapshot = await fetchAirtableSnapshot(ws, vendor)
        await expectReport(ws, [snapshot, '--write', '--apply'])
        const projectsBefore = await rows(ws, 'SELECT * FROM projects ORDER BY id')

        // WHEN: the same command runs again on the same snapshot
        const report = await expectReport(ws, [snapshot, '--write', '--apply'])

        // THEN: every table reports no row inserted and no row updated, the attached project included
        expect(report.written?.applied?.map((applied) => applied.table).toSorted()).toEqual([
          'clients',
          'projects',
        ])
        for (const applied of report.written?.applied ?? []) {
          expect(applied).toMatchObject({ inserted: 0, updated: 0 })
        }

        // AND: no project row was rewritten: its updated_at, its files and its owner are what they were
        expect(await rows(ws, 'SELECT * FROM projects ORDER BY id')).toEqual(projectsBefore)
      } finally {
        await vendor.close()
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-DATA-021: With --ci, an import prints one JSON event per line from started to done, naming each table as it lands, and its human lines on standard error',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the invoicing tool's export of three invoices, for the desktop app to import
      const ws = await workspace({ 'invoices.csv': INVOICES_CSV })
      try {
        // WHEN: it is written and applied with --ci, as the desktop app runs it
        const result = await runImport(ws, ['invoices.csv', '--write', '--apply', '--ci'])

        // THEN: it succeeds, and the three invoices are in the database (positive control)
        expect(result.exitCode, result.stderr).toBe(0)
        expect(await countRows(ws, 'invoices')).toBe(3)

        // AND: every line of standard output is one JSON event
        const events = ciEvents(result.stdout)
        expect(events.length).toBeGreaterThanOrEqual(3)
        // AND: the first says it started, the last that it is done, with the total landed
        expect(events[0]?.event).toBe('started')
        expect(events.at(-1)).toMatchObject({ event: 'done', records: 3 })
        // AND: the invoices are announced as they land, with how many came across
        expect(events).toContainEqual(
          expect.objectContaining({ event: 'table', table: 'invoices', records: 3 })
        )
        // AND: the report a person reads went to standard error
        expect(result.stderr).toMatch(/invoices/i)

        // WHEN: the file named does not exist
        const missing = await runImport(ws, ['quotes.csv', '--write', '--apply', '--ci'])

        // THEN: it fails with one error event naming the file, and nothing else on standard output
        expect(missing.exitCode).toBe(1)
        const failed = ciEvents(missing.stdout)
        expect(failed.map((event) => event.event)).toEqual(['error'])
        expect(failed[0]?.code).toEqual(expect.any(String))
        expect(String(failed[0]?.message)).toContain('quotes.csv')
      } finally {
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-DATA-022: Importing into an app serving customer organisations refuses to apply without naming one, and files every record under the one named',
    { tag: ['@spec', '@domain:cli'] },
    async ({ startTenantApp }) => {
      // GIVEN: an app serving two client companies, and an export of invoices
      // WHEN: it is applied naming none, then for each of the two
      // THEN: the first writes nothing, and each client holds its own three invoices
      await expectImportForOneOrganization(startTenantApp)
    }
  )

  // ==========================================================================
  // REGRESSION TEST (@regression) ONE test for the file.
  // ==========================================================================
  test(
    'CLI-IMPORT-DATA-REGRESSION: A developer migrates a CSV export into the database and re-runs it with no change',
    { tag: ['@regression', '@domain:cli'] },
    async ({ startTenantApp }) => {
      const ws = await workspace({ 'invoices.csv': INVOICES_CSV })
      try {
        await test.step('CLI-IMPORT-DATA-001: rows land in seed/import, gitignored', async () => {
          expect((await runImport(ws, ['invoices.csv', '--write'])).exitCode).toBe(0)
          expect(await readFile(join(ws.dir, '.gitignore'), 'utf-8')).toContain('seed/import/')
        })

        await test.step('CLI-IMPORT-DATA-002: apply seeds every row and runs no automation', async () => {
          await expectReport(ws, ['invoices.csv', '--write', '--apply'])
          expect(await countRows(ws, 'invoices')).toBe(3)
          expect(await countRows(ws, 'audit_log')).toBe(0)
        })

        await test.step('CLI-IMPORT-DATA-003: a re-run changes no file and no row', async () => {
          const files = await fingerprint(ws.dir)
          const before = await rows(ws, 'SELECT * FROM invoices ORDER BY id')
          await expectReport(ws, ['invoices.csv', '--write', '--apply'])
          expect(await fingerprint(ws.dir)).toEqual(files)
          expect(await rows(ws, 'SELECT * FROM invoices ORDER BY id')).toEqual(before)
        })

        await test.step('CLI-IMPORT-DATA-010: a CSV with no id column is keyed by row position', async () => {
          await writeFile(join(ws.dir, 'leads.csv'), LEADS_CSV, 'utf-8')
          const report = await expectReport(ws, ['leads.csv', '--write'])
          expect(report.data?.tables[0]?.identity).toBe('row-position')
          expect(report.unmapped).toContainEqual(
            expect.objectContaining({ domain: 'data', kind: 'identity', fallback: 'row position' })
          )
        })

        await test.step('CLI-IMPORT-DATA-009: importing only data leaves the config untouched', async () => {
          const config = await readFile(ws.configPath, 'utf-8')
          const report = await expectReport(ws, ['leads.csv', '--write', '--only', 'data'])
          expect(report.written?.seedFiles).toEqual(['seed/import/leads.yaml'])
          expect(report.tables).toBeUndefined()
          expect(await readFile(ws.configPath, 'utf-8')).toBe(config)
        })

        await test.step('CLI-IMPORT-DATA-004: a table above the threshold is written as JSON Lines', async () => {
          const readings = Array.from(
            { length: JSONL_THRESHOLD + 1 },
            (_, index) =>
              `rd_${index + 1},MTR-${String((index % 40) + 1)},${(index * 1.5).toFixed(1)}`
          )
          await writeFile(
            join(ws.dir, 'meter_readings.csv'),
            `id,Meter,Kwh\n${readings.join('\n')}\n`,
            'utf-8'
          )
          const report = await expectReport(ws, ['meter_readings.csv', '--write', '--apply'])
          expect(report.data?.tables[0]?.format).toBe('jsonl')
          expect(await countRows(ws, 'meter_readings')).toBe(JSONL_THRESHOLD + 1)
        })

        await test.step('CLI-IMPORT-DATA-012: Zite records are seeded by their Zite id, and a re-run changes no row', async () => {
          const vendor = await startFakeVendor()
          try {
            const snapshot = join(ws.dir, 'zite-snapshot')
            const fetched = await captureCliCommand(
              'import',
              ['fetch', 'zite:db_northwind_ops', '--out', snapshot],
              { cwd: ws.dir, env: { ...vendor.env, ZITE_TOKEN: 'zite_spec_key_7d3f0b9a2c41e8' } }
            )
            expect(fetched.exitCode, fetched.stderr).toBe(0)
            const report = await expectReport(ws, [snapshot, '--write', '--apply'])
            for (const table of report.data?.tables ?? []) {
              expect(table.identity).toBe('source-id')
              expect(await countRows(ws, table.table)).toBe(table.records)
            }
            const again = await expectReport(ws, [snapshot, '--write', '--apply'])
            for (const applied of again.written?.applied ?? []) {
              expect(applied).toMatchObject({ inserted: 0, updated: 0 })
            }
          } finally {
            await vendor.close()
          }
        })

        await test.step('CLI-IMPORT-DATA-005: a plain seed reads both layers and refuses a table in both', async () => {
          await writeFile(
            join(ws.dir, 'seed', 'invoices.yaml'),
            `records:\n  - key: manual\n    fields:\n      number: F-2026-0001\n`,
            'utf-8'
          )
          const refused = await captureCliCommand('seed', [ws.configPath], {
            cwd: ws.dir,
            env: ws.env,
          })
          expect(refused.exitCode).toBe(1)
          expect(refused.stderr).toContain('seed/invoices.yaml')
          expect(refused.stderr).toContain('seed/import/invoices.yaml')
        })
      } finally {
        await ws.cleanup()
      }

      const airtable = await workspace({}, 'name: northwind-ops\n')
      const accounts = await workspace({}, ACCOUNTS_CONFIG)
      const vendor = await startFakeVendor()
      try {
        const snapshot = await fetchAirtableSnapshot(airtable, vendor)
        await expectReport(airtable, [snapshot, '--write', '--apply'])

        await test.step('CLI-IMPORT-DATA-017: a row keeps its source creation instant, in created_at and a created-at field', async () => {
          const { createdTime } = AIRTABLE_FIXTURE
          const projects = await rows(airtable, 'SELECT created_at, created FROM projects')
          expect(projects.map((row) => [row.created_at, row.created])).toEqual(
            projects.map(() => [createdTime.projects, createdTime.projects])
          )
          const clients = await rows(airtable, 'SELECT created_at FROM clients')
          expect(clients.map((row) => row.created_at)).toEqual(
            clients.map(() => createdTime.clients)
          )
        })

        await test.step('CLI-IMPORT-DATA-006: a many-to-many link is a list of references, linked in the database', async () => {
          const { id, clients } = AIRTABLE_FIXTURE.linkedProject
          const seedText = await readFile(
            join(airtable.dir, 'seed', 'import', 'projects.yaml'),
            'utf-8'
          )
          const seed = Bun.YAML.parse(seedText) as {
            readonly records: readonly {
              readonly key: string
              readonly fields: Record<string, unknown>
            }[]
          }
          const project = seed.records.find((record) => record.key === id)
          expect(project?.fields.client).toEqual(clients.map((client) => `@clients.${client}`))
          const linked = await rows(
            airtable,
            `SELECT c.source_id AS client FROM projects_clients j JOIN projects p ON p.id = j.project_id JOIN clients c ON c.id = j.client_id WHERE p.source_id = '${id}' ORDER BY c.source_id`
          )
          expect(linked.map((row) => row.client)).toEqual([...clients].toSorted())
        })

        await test.step('CLI-IMPORT-DATA-007: an attachment is copied under its hash folder and keeps its filename', async () => {
          const { filename, field } = AIRTABLE_FIXTURE.attachment
          const seedText = await readFile(
            join(airtable.dir, 'seed', 'import', 'projects.yaml'),
            'utf-8'
          )
          expect(seedText).toMatch(
            new RegExp(`@asset:[0-9a-f]{64}/${filename.replace('.', '\\.')}`)
          )
          const project = await rows(
            airtable,
            `SELECT ${field} AS files FROM projects WHERE source_id = '${AIRTABLE_FIXTURE.attachedProject.id}'`
          )
          expect(String(project[0]?.files)).toContain(`-${filename}`)
        })

        await test.step('CLI-IMPORT-DATA-011: re-running write and apply changes no file and no row', async () => {
          const filesBefore = await fingerprint(airtable.dir)
          const projectsBefore = await rows(airtable, 'SELECT * FROM projects ORDER BY id')
          const report = await expectReport(airtable, [snapshot, '--write', '--apply'])
          expect(await fingerprint(airtable.dir)).toEqual(filesBefore)
          expect(await rows(airtable, 'SELECT * FROM projects ORDER BY id')).toEqual(projectsBefore)
          for (const applied of report.written?.applied ?? []) {
            expect(applied).toMatchObject({ inserted: 0, updated: 0 })
          }
        })

        await test.step('CLI-IMPORT-DATA-018: an autonumber keeps its source value, and the next row continues after the highest', async () => {
          const numbered = await rows(
            airtable,
            'SELECT source_id, code FROM projects ORDER BY code'
          )
          expect(numbered.map((row) => ({ id: row.source_id, code: Number(row.code) }))).toEqual(
            AIRTABLE_FIXTURE.codes.map(({ id, code }) => ({ id, code }))
          )
          await airtable.db.executeQuery(
            "INSERT INTO projects (name, source_id) VALUES ('Intranet', 'local-intranet')"
          )
          const next = await rows(
            airtable,
            "SELECT code FROM projects WHERE source_id = 'local-intranet'"
          )
          expect(Number(next[0]?.code)).toBe(AIRTABLE_FIXTURE.codes.length + 1)
        })

        const fetched = await fetchAirtableSnapshot(accounts, vendor)

        await test.step('CLI-IMPORT-DATA-008: collaborators are unclaimed accounts with no credential', async () => {
          const report = await expectReport(accounts, [fetched, '--write', '--apply'])
          expect(report.data?.users).toBe(AIRTABLE_FIXTURE.collaborators.length)
          const users = await rows(accounts, 'SELECT email FROM auth_user ORDER BY email')
          expect(users.map((user) => user.email)).toEqual([...AIRTABLE_FIXTURE.collaborators])
          expect(await countRows(accounts, `auth_account WHERE provider_id = 'credential'`)).toBe(0)
        })

        await test.step('CLI-IMPORT-DATA-019: a collaborator account keeps its source name', async () => {
          const users = Bun.YAML.parse(
            await readFile(join(accounts.dir, 'seed', 'import', 'users.yaml'), 'utf-8')
          ) as { readonly users: readonly Record<string, unknown>[] }
          const { collaborators, collaboratorName } = AIRTABLE_FIXTURE
          expect(users.users.map((user) => [user.email, user.name])).toEqual([
            [collaborators[0], collaboratorName],
          ])
          expect(await rows(accounts, 'SELECT email, name FROM auth_user')).toEqual([
            { email: collaborators[0], name: collaboratorName },
          ])
        })

        await test.step('CLI-IMPORT-DATA-020: a re-run with attachments and collaborators, in an app with accounts, updates no row', async () => {
          const projectsBefore = await rows(accounts, 'SELECT * FROM projects ORDER BY id')
          const report = await expectReport(accounts, [fetched, '--write', '--apply'])
          expect(report.written?.applied?.map((applied) => applied.table).toSorted()).toEqual([
            'clients',
            'projects',
          ])
          for (const applied of report.written?.applied ?? []) {
            expect(applied).toMatchObject({ inserted: 0, updated: 0 })
          }
          expect(await rows(accounts, 'SELECT * FROM projects ORDER BY id')).toEqual(projectsBefore)
        })
      } finally {
        await vendor.close()
        await airtable.cleanup()
        await accounts.cleanup()
      }

      // ── Notion and Google Sheets snapshots, each in its own workspace ──
      const sources = await startFakeVendor()
      const notion = await workspace({}, ACCOUNTS_CONFIG)
      const sheets = await workspace({}, PLAIN_CONFIG)
      try {
        await test.step('CLI-IMPORT-DATA-013: Notion people are unclaimed accounts and Notion files are assets', async () => {
          const snapshot = await fetchSnapshot(notion, sources, NOTION_FIXTURE)
          const report = await expectReport(notion, [snapshot, '--write', '--apply'])
          expect(report.data?.users).toBe(1)
          const accounts = await rows(notion, 'SELECT email FROM auth_user')
          expect(accounts.map((account) => account.email)).toEqual([NOTION_FIXTURE.person.email])
          const project = await rows(
            notion,
            `SELECT attachments FROM projects WHERE source_id = '${NOTION_FIXTURE.page.id}'`
          )
          expect(String(project[0]?.attachments)).toContain(`-${NOTION_FIXTURE.file}`)
        })

        await test.step('CLI-IMPORT-DATA-015: every link past 25 and every row past the query cap are seeded', async () => {
          expect(await countRows(notion, 'archive_2025')).toBe(NOTION_FIXTURE.archive.rows)
          const budget = await rows(
            notion,
            `SELECT client_budget FROM projects WHERE source_id = '${NOTION_FIXTURE.page.id}'`
          )
          expect(Number(budget[0]?.client_budget)).toBe(NOTION_FIXTURE.clientBudget)
        })

        await test.step('CLI-IMPORT-DATA-014: Google Sheets rows are keyed by row position and seed in full', async () => {
          const snapshot = await fetchSnapshot(sheets, sources, SHEETS_FIXTURE)
          const report = await expectReport(sheets, [snapshot, '--write', '--apply'])
          expect(report.data?.tables.map((table) => table.identity)).toContain('row-position')
          expect(await countRows(sheets, SHEETS_FIXTURE.table)).toBe(SHEETS_FIXTURE.names.length)
        })
      } finally {
        await sources.close()
        await notion.cleanup()
        await sheets.cleanup()
      }

      const baserow = await workspace({}, PLAIN_CONFIG)
      try {
        await test.step('CLI-IMPORT-DATA-016: a Baserow export is seeded with its links, count and rollup, and a re-run changes no row', async () => {
          const zip = await writeBaserowExportZip(baserow.dir)
          const dry = await expectReport(baserow, [zip, '--from', 'baserow'])
          expect(dry.data?.tables.map((table) => table.records)).toEqual([3, 3])
          expect(dry.automations?.created).toHaveLength(BASEROW_FIXTURE.automations)
          await expectReport(baserow, [zip, '--from', 'baserow', '--write', '--apply'])
          expect(await countRows(baserow, 'companies_contacts')).toBe(BASEROW_FIXTURE.links)
          const acme = await rows(
            baserow,
            "SELECT contact_count, total_score FROM companies WHERE name = 'Acme'"
          )
          expect(Number(acme[0]?.contact_count)).toBe(2)
          expect(Number(acme[0]?.total_score)).toBe(6.5)
          const again = await expectReport(baserow, [
            zip,
            '--from',
            'baserow',
            '--write',
            '--apply',
          ])
          for (const applied of again.written?.applied ?? []) {
            expect(applied).toMatchObject({ inserted: 0, updated: 0 })
          }
        })
      } finally {
        await baserow.cleanup()
      }

      await test.step('CLI-IMPORT-DATA-021: with --ci, one JSON event per line from started to done, each table as it lands, and one error event for a missing file', async () => {
        // GIVEN: the invoicing tool's export of three invoices, for the desktop app to import
        const ws = await workspace({ 'invoices.csv': INVOICES_CSV })
        try {
          // WHEN: it is written and applied with --ci, as the desktop app runs it
          const result = await runImport(ws, ['invoices.csv', '--write', '--apply', '--ci'])

          // THEN: it succeeds, and the three invoices are in the database (positive control)
          expect(result.exitCode, result.stderr).toBe(0)
          expect(await countRows(ws, 'invoices')).toBe(3)

          // AND: every line of standard output is one JSON event
          const events = ciEvents(result.stdout)
          expect(events.length).toBeGreaterThanOrEqual(3)
          // AND: the first says it started, the last that it is done, with the total landed
          expect(events[0]?.event).toBe('started')
          expect(events.at(-1)).toMatchObject({ event: 'done', records: 3 })
          // AND: the invoices are announced as they land, with how many came across
          expect(events).toContainEqual(
            expect.objectContaining({ event: 'table', table: 'invoices', records: 3 })
          )
          // AND: the report a person reads went to standard error
          expect(result.stderr).toMatch(/invoices/i)

          // WHEN: the file named does not exist
          const missing = await runImport(ws, ['quotes.csv', '--write', '--apply', '--ci'])

          // THEN: it fails with one error event naming the file, and nothing else on standard output
          expect(missing.exitCode).toBe(1)
          const failed = ciEvents(missing.stdout)
          expect(failed.map((event) => event.event)).toEqual(['error'])
          expect(failed[0]?.code).toEqual(expect.any(String))
          expect(String(failed[0]?.message)).toContain('quotes.csv')
        } finally {
          await ws.cleanup()
        }
      })

      await test.step('CLI-IMPORT-DATA-022: an app serving organisations takes the import for the one named', async () => {
        await expectImportForOneOrganization(startTenantApp)
      })
    }
  )
})
