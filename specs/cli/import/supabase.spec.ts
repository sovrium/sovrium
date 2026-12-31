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
import { test, expect } from '@playwright/test'
import { Schema } from 'effect'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { importReportSchema, type ImportReport } from '@/domain/models/import/import-report'
import {
  ImportSnapshotManifestSchema,
  type ImportSnapshotManifest,
} from '@/domain/models/import/snapshot-manifest'
import { captureCliCommand, startCliWithConfigFile } from '@/specs/fixtures/cli'
import { SqliteTestManager } from '@/specs/fixtures/database'
import { readConfigText } from '@/specs/helpers/app-layout'
import {
  PLANTED_PASSWORD_HASH,
  SERVICE_ROLE_KEY,
  SUPABASE_PROJECT,
  objectBytes,
  startSupabaseProject,
  type SupabaseProject,
} from './_supabase-project'

/**
 * E2E Tests for `sovrium import` — a Supabase project
 *
 * Source: docs/user-stories/as-developer/cli/import/supabase.md
 *
 * A Supabase project is moved in the two usual stages. `fetch` reads the
 * database over its connection URL inside one read-only transaction (the
 * `public` catalogue and rows, the RLS flags, `pg_policies`, `auth.users`,
 * `storage.buckets` and `storage.objects`), then downloads each object's bytes
 * through the Storage API with the service-role key. The conversion turns the
 * snapshot into tables, row-level permissions, accounts and buckets, offline.
 *
 * NO REAL SUPABASE. `startSupabaseProject()` (`./_supabase-project.ts`) builds
 * a scratch PostgreSQL database shaped like a Supabase project on the test
 * container and a loopback stand-in for its Storage API.
 *
 * Decision: ADR-022 amendment A14.
 */

const SOURCE_URI = 'supabase:$env.SUPABASE_DB_URL'

/** An app with sign-in, so imported accounts have somewhere to land. */
const APP_CONFIG = `name: tasks-app
auth:
  strategies:
    - type: emailAndPassword
`

const decodeManifest = Schema.decodeUnknownSync(ImportSnapshotManifestSchema)

interface Workspace {
  readonly dir: string
  readonly configPath: string
  readonly dataDir: string
  readonly db: SqliteTestManager
  readonly env: Record<string, string>
  readonly cleanup: () => Promise<void>
}

/** A project directory with a config and its own SQLite file. */
async function workspace(): Promise<Workspace> {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-import-supabase-'))
  const configPath = join(dir, 'app.yaml')
  await writeFile(configPath, APP_CONFIG, 'utf-8')
  const dataDir = join(dir, '.sovrium')
  await mkdir(dataDir, { recursive: true })
  const dbPath = join(dataDir, 'database.db')
  return {
    dir,
    configPath,
    dataDir,
    db: new SqliteTestManager(dbPath),
    env: {
      DATABASE_URL: `file:${dbPath}`,
      SOVRIUM_DATA_DIR: dataDir,
      AUTH_SECRET: 'supabase-import-spec-secret-at-least-16-chars',
    },
    cleanup: () => rm(dir, { recursive: true, force: true }),
  }
}

type CliResult = {
  readonly stdout: string
  readonly stderr: string
  readonly exitCode: number | null
}

/** `sovrium import fetch supabase:$env.SUPABASE_DB_URL --out <dir>/<folder>`, with the given env. */
async function fetchProject(
  ws: Workspace,
  env: Readonly<Record<string, string>>,
  extra: readonly string[] = [],
  folder = 'snapshot'
): Promise<CliResult & { readonly out: string }> {
  const out = join(ws.dir, folder)
  const result = await captureCliCommand('import', ['fetch', SOURCE_URI, '--out', out, ...extra], {
    cwd: ws.dir,
    env: { ...env },
    timeout: 60_000,
  })
  return { ...result, out }
}

/** Fetch, expecting success, and return the snapshot folder. */
async function snapshotOf(ws: Workspace, project: SupabaseProject): Promise<string> {
  const fetched = await fetchProject(ws, project.env)
  expect(fetched.exitCode, fetched.stderr).toBe(0)
  return fetched.out
}

/** Convert a snapshot with `--json`, expecting success, and decode the report. */
async function convert(
  ws: Workspace,
  snapshot: string,
  args: readonly string[] = []
): Promise<ImportReport & { readonly stdout: string; readonly stderr: string }> {
  const result = await captureCliCommand(
    'import',
    [snapshot, '--config', ws.configPath, ...args, '--json'],
    { cwd: ws.dir, env: ws.env, timeout: 120_000 }
  )
  expect(result.exitCode, result.stderr).toBe(0)
  const report = decodeOrThrow(importReportSchema)(JSON.parse(result.stdout))
  return { ...report, stdout: result.stdout, stderr: result.stderr }
}

async function readManifest(snapshot: string): Promise<ImportSnapshotManifest> {
  return decodeManifest(JSON.parse(await readFile(join(snapshot, 'snapshot.json'), 'utf-8')))
}

interface WrittenTable {
  readonly name: string
  readonly fields: readonly Record<string, unknown>[]
  readonly permissions?: Record<string, unknown>
  readonly rowLevelPermissions?: Record<string, unknown>
}

interface WrittenConfig {
  readonly tables?: readonly WrittenTable[]
  readonly buckets?: readonly Record<string, unknown>[]
}

async function readConfig(ws: Workspace): Promise<WrittenConfig> {
  return Bun.YAML.parse(await readConfigText(ws.configPath)) as WrittenConfig
}

function tableOf(config: WrittenConfig, name: string): WrittenTable {
  const table = config.tables?.find((candidate) => candidate.name === name)
  expect(table, `table ${name} in the written config`).toBeDefined()
  return table as WrittenTable
}

function fieldOf(table: WrittenTable, name: string): Record<string, unknown> {
  const field = table.fields.find((candidate) => candidate.name === name)
  expect(field, `field ${table.name}.${name}`).toBeDefined()
  return field as Record<string, unknown>
}

/** The four operations of a table closed to admins, the fail-closed shape. */
const CLOSED = { read: ['admin'], create: ['admin'], update: ['admin'], delete: ['admin'] }

/** The row rule an owner policy on `field` becomes. */
const ownerRule = (field: string) => ({
  when: { field, operator: 'eq', value: '$currentUser.id' },
})

/** Every file under a directory, relative, sorted. */
async function listTree(dir: string): Promise<readonly string[]> {
  return (await readdir(dir, { recursive: true })).map(String).toSorted()
}

/**
 * The text of every file under a directory, concatenated, to grep for a secret;
 * paths under `exclude` left out.
 */
async function allText(dir: string, exclude?: string): Promise<string> {
  const files = (await listTree(dir)).filter(
    (path) => exclude === undefined || !path.startsWith(exclude)
  )
  const contents = await Promise.all(
    files.map(async (file) => {
      const full = join(dir, file)
      return (await stat(full)).isFile() ? readFile(full, 'latin1') : ''
    })
  )
  return contents.join('\n')
}

/** A SHA-256 per file under the project, the database excluded. */
async function fingerprint(dir: string): Promise<Readonly<Record<string, string>>> {
  const entries = (await listTree(dir)).filter((path) => !path.startsWith('.sovrium'))
  const files = await Promise.all(
    entries.map(async (path) => {
      const full = join(dir, path)
      if (!(await stat(full)).isFile()) return undefined
      return [
        path,
        createHash('sha256')
          .update(await readFile(full))
          .digest('hex'),
      ] as const
    })
  )
  return Object.fromEntries(files.filter((entry) => entry !== undefined))
}

/** The password part of a connection URL: what must never be written. */
const passwordOf = (url: string): string => decodeURIComponent(new URL(url).password)

test.describe('US-CLI-IMPORT-SUPABASE: sovrium import from a Supabase project', () => {
  test(
    'CLI-IMPORT-SUPABASE-001: Fetching a Supabase project snapshots its public catalogue, rows, RLS flags, policies, users and buckets, recording the connection only as a variable name',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: a Supabase project with seven public tables under RLS, six auth users and two buckets
      const project = await startSupabaseProject()
      const ws = await workspace()
      try {
        // WHEN: it is fetched with the connection URL in SUPABASE_DB_URL
        const fetched = await fetchProject(ws, project.env)
        expect(fetched.exitCode, fetched.stderr).toBe(0)

        // THEN: the manifest describes a Postgres read of a Supabase project, by variable name
        const manifest = await readManifest(fetched.out)
        expect(manifest).toMatchObject({ tool: 'supabase', exportKind: 'postgres' })
        expect(manifest.source.uri).toBe(SOURCE_URI)
        expect(manifest.domains).toEqual(['tables', 'data', 'auth', 'buckets'])

        // AND: the RLS flags, the policies, the users and the storage rows each have their file
        const files = await listTree(fetched.out)
        for (const file of [
          'raw/rls.json',
          'raw/policies.json',
          'raw/auth-users.json',
          'raw/storage/buckets.json',
          'raw/storage/objects.json',
        ])
          expect(files).toContain(file)

        // AND: the policies are kept verbatim, as pg_policies deparsed them
        const policies = JSON.parse(
          await readFile(join(fetched.out, 'raw', 'policies.json'), 'utf-8')
        ) as readonly Record<string, unknown>[]
        const read = policies.find((policy) => policy.policyname === 'Owners read their tasks')
        expect(read).toMatchObject({
          tablename: 'tasks',
          cmd: 'SELECT',
          permissive: 'PERMISSIVE',
          roles: ['authenticated'],
        })
        expect(String(read?.qual)).toContain('auth.uid()')
        expect(policies.map((policy) => policy.tablename)).not.toContain('objects')

        // AND: RLS is recorded per public table, on for six of them and off for audit_events
        const rls = JSON.parse(
          await readFile(join(fetched.out, 'raw', 'rls.json'), 'utf-8')
        ) as readonly { readonly table: string; readonly enabled: boolean }[]
        expect(rls.map((row) => row.table).toSorted()).toEqual([...SUPABASE_PROJECT.tables])
        expect(rls.find((row) => row.table === 'audit_events')?.enabled).toBe(false)
        expect(rls.find((row) => row.table === 'tasks')?.enabled).toBe(true)

        // AND: the auth users are read, without their password hash
        const users = await readFile(join(fetched.out, 'raw', 'auth-users.json'), 'utf-8')
        expect(users).toContain(SUPABASE_PROJECT.users.maya.email)
        expect(users).not.toContain('encrypted_password')
        expect(users).not.toContain(PLANTED_PASSWORD_HASH)

        // AND: no table of Supabase's own schemas is read as a public table
        expect(files.some((file) => file.includes('realtime'))).toBe(false)
      } finally {
        await ws.cleanup()
        await project.close()
      }
    }
  )

  test(
    'CLI-IMPORT-SUPABASE-002: Each storage object is downloaded with GET requests carrying the service-role key from the environment, into the snapshot assets',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: a project whose two buckets hold three objects
      const project = await startSupabaseProject()
      const ws = await workspace()
      try {
        // WHEN: it is fetched with SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY set
        const fetched = await fetchProject(ws, project.env)
        expect(fetched.exitCode, fetched.stderr).toBe(0)

        // THEN: the Storage API received one authorised GET per object, and nothing else
        const requests = project.storageRequests()
        expect(requests.map((request) => request.path).toSorted()).toEqual(
          [
            '/storage/v1/object/avatars/leo/face.png',
            '/storage/v1/object/avatars/maya/face.png',
            '/storage/v1/object/invoices/2026/INV-0042.pdf',
          ].toSorted()
        )
        for (const request of requests) {
          expect(request.method).toBe('GET')
          expect(request.authorised).toBe(true)
          expect(request.status).toBe(200)
        }

        // AND: each object's bytes sit in assets/, named by their hash
        const manifest = await readManifest(fetched.out)
        const assets = manifest.files.filter((file) => file.path.startsWith('assets/'))
        expect(assets).toHaveLength(3)
        expect(manifest.attachments).toEqual({ downloaded: 3, skipped: 0 })
        const expected = [
          objectBytes('avatars', 'maya/face.png'),
          objectBytes('avatars', 'leo/face.png'),
          objectBytes('invoices', '2026/INV-0042.pdf'),
        ].map((bytes) => createHash('sha256').update(bytes).digest('hex'))
        expect(assets.map((asset) => asset.sha256).toSorted()).toEqual(expected.toSorted())
      } finally {
        await ws.cleanup()
        await project.close()
      }
    }
  )

  test(
    'CLI-IMPORT-SUPABASE-003: Neither the database URL nor the service-role key appears in the snapshot, the written files, the report or the output',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: a project reached with a password-bearing URL and a service-role key
      const project = await startSupabaseProject()
      const ws = await workspace()
      const password = passwordOf(project.dbUrl)
      expect(password.length).toBeGreaterThan(0)
      try {
        // WHEN: it is fetched, then converted and written
        const fetched = await fetchProject(ws, project.env)
        expect(fetched.exitCode, fetched.stderr).toBe(0)
        const report = await convert(ws, fetched.out, ['--write'])

        // THEN: the fetch printed neither secret
        for (const secret of [project.dbUrl, password, SERVICE_ROLE_KEY]) {
          expect(fetched.stdout + fetched.stderr).not.toContain(secret)
          // AND: the conversion's report and output hold neither
          expect(report.stdout + report.stderr).not.toContain(secret)
        }

        // AND: no file of the snapshot or of the project carries either, nor the password hash
        const everything = (await allText(fetched.out)) + (await allText(ws.dir))
        for (const secret of [project.dbUrl, password, SERVICE_ROLE_KEY, PLANTED_PASSWORD_HASH])
          expect(everything).not.toContain(secret)

        // AND: the report names the snapshot it read, whose manifest names the connection only by its variable
        expect(report.source.snapshot).toBe(fetched.out)
        expect((await readManifest(fetched.out)).source.uri).toBe(SOURCE_URI)
      } finally {
        await ws.cleanup()
        await project.close()
      }
    }
  )

  test(
    'CLI-IMPORT-SUPABASE-004: Downloading objects without SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is refused naming both, and skipping attachments fetches the buckets without them',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: a project, and an environment holding only the database URL
      const project = await startSupabaseProject()
      const ws = await workspace()
      try {
        const databaseOnly = { SUPABASE_DB_URL: project.dbUrl }

        // WHEN: a full fetch is attempted without the storage variables
        const refused = await fetchProject(ws, databaseOnly, [], 'refused')

        // THEN: it is refused, naming both variables, and nothing is written
        expect(refused.exitCode).toBe(1)
        expect(refused.stderr).toContain('SUPABASE_URL')
        expect(refused.stderr).toContain('SUPABASE_SERVICE_ROLE_KEY')
        expect(
          await stat(refused.out).then(
            () => true,
            () => false
          )
        ).toBe(false)

        // WHEN: the same fetch skips attachments
        const skipped = await fetchProject(ws, databaseOnly, ['--skip-attachments'], 'skipped')

        // THEN: it succeeds, reads the buckets and records each object as skipped
        expect(skipped.exitCode, skipped.stderr).toBe(0)
        const manifest = await readManifest(skipped.out)
        expect(manifest.attachments).toEqual({ downloaded: 0, skipped: 3 })
        expect(manifest.files.some((file) => file.path.startsWith('assets/'))).toBe(false)
        const buckets = JSON.parse(
          await readFile(join(skipped.out, 'raw', 'storage', 'buckets.json'), 'utf-8')
        ) as readonly Record<string, unknown>[]
        expect(buckets.map((bucket) => bucket.id).toSorted()).toEqual(['avatars', 'invoices'])

        // AND: the Storage API was never called
        expect(project.storageRequests()).toHaveLength(0)
      } finally {
        await ws.cleanup()
        await project.close()
      }
    }
  )

  test(
    'CLI-IMPORT-SUPABASE-005: A SUPABASE_URL over plain http off the loopback host, or carrying credentials or a query, is refused without its value being repeated',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: a project, and three project URLs a key must never be sent to
      const project = await startSupabaseProject()
      const ws = await workspace()
      try {
        const unsafe = [
          'http://abcdefghijklmnop.supabase.co',
          'https://admin:hunter2@abcdefghijklmnop.supabase.co',
          'https://abcdefghijklmnop.supabase.co/?apikey=leaked',
        ]
        for (const [index, url] of unsafe.entries()) {
          // WHEN: the fetch reads one of them from SUPABASE_URL
          const result = await fetchProject(
            ws,
            { ...project.env, SUPABASE_URL: url },
            [],
            `unsafe-${index}`
          )

          // THEN: it is refused, naming the variable and not its value
          expect(result.exitCode, url).toBe(1)
          expect(result.stderr).toContain('SUPABASE_URL')
          expect(result.stdout + result.stderr).not.toContain(url)
          expect(result.stdout + result.stderr).not.toContain('hunter2')
        }

        // AND: the service-role key was sent nowhere
        expect(project.storageRequests()).toHaveLength(0)
      } finally {
        await ws.cleanup()
        await project.close()
      }
    }
  )

  test(
    'CLI-IMPORT-SUPABASE-006: The public tables become tables, an enum a single-select, a key to auth.users a user field and any other foreign key a relationship; no Supabase schema is imported',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: a snapshot of the Tasks app
      const project = await startSupabaseProject()
      const ws = await workspace()
      try {
        const snapshot = await snapshotOf(ws, project)

        // WHEN: it is converted and written
        const report = await convert(ws, snapshot, ['--write'])

        // THEN: exactly the seven public tables are created, none of Supabase's own
        const config = await readConfig(ws)
        expect((config.tables ?? []).map((table) => table.name).toSorted()).toEqual([
          ...SUPABASE_PROJECT.tables,
        ])
        expect(report.tables?.created.map((table) => table.source).toSorted()).toEqual([
          ...SUPABASE_PROJECT.tables,
        ])
        for (const name of ['users', 'buckets', 'objects', 'messages'])
          expect(config.tables?.some((table) => table.name === name)).toBe(false)

        // AND: the enum column is a single-select offering its three labels
        const tasks = tableOf(config, 'tasks')
        const status = fieldOf(tasks, 'status')
        expect(status.type).toBe('single-select')
        expect(JSON.stringify(status.options)).toContain('todo')
        expect(JSON.stringify(status.options)).toContain('doing')
        expect(JSON.stringify(status.options)).toContain('done')

        // AND: the key to auth.users is a user field, and the key to projects a relationship
        expect(fieldOf(tasks, 'owner_id').type).toBe('user')
        expect(fieldOf(tasks, 'project_id')).toMatchObject({
          type: 'relationship',
          relatedTable: 'projects',
        })
        expect(fieldOf(tableOf(config, 'memberships'), 'user_id').type).toBe('user')

        // AND: every mapping is reported as mapped
        const owner = report.tables?.fields.find(
          (field) => field.table === 'tasks' && field.field === 'owner_id'
        )
        expect(owner).toMatchObject({ sourceType: 'auth.users', type: 'user', outcome: 'mapped' })
      } finally {
        await ws.cleanup()
        await project.close()
      }
    }
  )

  test(
    'CLI-IMPORT-SUPABASE-007: The rows are seeded with each user field naming the imported account by email',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: a snapshot whose three tasks belong to Maya and Léo
      const project = await startSupabaseProject()
      const ws = await workspace()
      try {
        const snapshot = await snapshotOf(ws, project)

        // WHEN: it is converted, written and applied
        const report = await convert(ws, snapshot, ['--write', '--apply'])

        // THEN: the tasks seed file names each owner by the email of the account
        const seed = Bun.YAML.parse(
          await readFile(join(ws.dir, 'seed', 'import', 'tasks.yaml'), 'utf-8')
        ) as { readonly records: readonly { readonly fields: Record<string, unknown> }[] }
        const owners = Object.fromEntries(
          seed.records.map((record) => [record.fields.title, record.fields.owner_id])
        )
        expect(owners).toEqual({
          'Draft the hero copy': `@user:${SUPABASE_PROJECT.users.maya.email}`,
          'Pick the launch date': `@user:${SUPABASE_PROJECT.users.leo.email}`,
          'Order the banners': `@user:${SUPABASE_PROJECT.users.maya.email}`,
        })
        expect(JSON.stringify(seed)).not.toContain(SUPABASE_PROJECT.users.maya.id)

        // AND: applying seeds every task, owned by the account created for its owner
        expect(report.written?.applied?.find((entry) => entry.table === 'tasks')?.inserted).toBe(3)
        const seeded = (
          await ws.db.executeQuery(
            `SELECT t.title AS title, u.email AS email FROM tasks t JOIN auth_user u ON u.id = t.owner_id ORDER BY t.title`
          )
        ).rows as readonly Record<string, unknown>[]
        expect(seeded).toEqual([
          { title: 'Draft the hero copy', email: SUPABASE_PROJECT.users.maya.email },
          { title: 'Order the banners', email: SUPABASE_PROJECT.users.maya.email },
          { title: 'Pick the launch date', email: SUPABASE_PROJECT.users.leo.email },
        ])
      } finally {
        await ws.cleanup()
        await project.close()
      }
    }
  )

  test(
    'CLI-IMPORT-SUPABASE-008: An owner policy in any of its three spellings becomes an authenticated gate and a row rule on the owner column equal to the signed-in person',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: tasks, whose four policies spell the owner rule three ways
      const project = await startSupabaseProject()
      const ws = await workspace()
      try {
        const snapshot = await snapshotOf(ws, project)

        // WHEN: it is converted and written
        const report = await convert(ws, snapshot, ['--write'])

        // THEN: every operation of tasks is open to signed-in users only
        const tasks = tableOf(await readConfig(ws), 'tasks')
        expect(tasks.permissions).toMatchObject({
          read: 'authenticated',
          create: 'authenticated',
          update: 'authenticated',
          delete: 'authenticated',
        })

        // AND: each one is narrowed to the rows the signed-in person owns
        expect(tasks.rowLevelPermissions).toEqual({
          read: ownerRule('owner_id'),
          create: ownerRule('owner_id'),
          write: ownerRule('owner_id'),
          delete: ownerRule('owner_id'),
        })

        // AND: the report shows all four policies mapped, and memberships' owner read too
        const reported = report.permissions?.tables.find((table) => table.table === 'tasks')
        expect(reported?.policies.map((policy) => policy.outcome)).toEqual([
          'mapped',
          'mapped',
          'mapped',
          'mapped',
        ])
        expect(reported?.operations).toContainEqual({
          operation: 'read',
          outcome: 'translated',
          grant: 'authenticated',
          ownerField: 'owner_id',
        })
        const memberships = tableOf(await readConfig(ws), 'memberships')
        expect(memberships.rowLevelPermissions?.read).toEqual(ownerRule('user_id'))
      } finally {
        await ws.cleanup()
        await project.close()
      }
    }
  )

  test(
    'CLI-IMPORT-SUPABASE-009: A policy that is true for anon opens the operation to everyone, and one for authenticated users opens it to signed-in users',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: announcements readable by anon, projects readable and creatable by signed-in users
      const project = await startSupabaseProject()
      const ws = await workspace()
      try {
        const snapshot = await snapshotOf(ws, project)

        // WHEN: it is converted and written
        await convert(ws, snapshot, ['--write'])
        const config = await readConfig(ws)

        // THEN: announcements are readable by everyone, and nothing else is opened
        expect(tableOf(config, 'announcements').permissions).toEqual({
          read: 'all',
          create: ['admin'],
          update: ['admin'],
          delete: ['admin'],
        })

        // AND: projects are read by signed-in users (TO authenticated) and created by them (auth.role())
        const projects = tableOf(config, 'projects')
        expect(projects.permissions).toEqual({
          read: 'authenticated',
          create: 'authenticated',
          update: ['admin'],
          delete: ['admin'],
        })

        // AND: no row rule narrows either table, since neither policy names an owner
        expect(tableOf(config, 'announcements').rowLevelPermissions).toBeUndefined()
        expect(projects.rowLevelPermissions).toBeUndefined()
      } finally {
        await ws.cleanup()
        await project.close()
      }
    }
  )

  test(
    'CLI-IMPORT-SUPABASE-010: A policy with any other expression is reported unmapped and quoted, and its operation is left closed to admins',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: team_notes under a sub-select policy for every command, and a restrictive delete on memberships
      const project = await startSupabaseProject()
      const ws = await workspace()
      try {
        const snapshot = await snapshotOf(ws, project)

        // WHEN: it is converted and written
        const report = await convert(ws, snapshot, ['--write'])
        const config = await readConfig(ws)

        // THEN: every operation of team_notes is closed to admins
        expect(tableOf(config, 'team_notes').permissions).toEqual(CLOSED)

        // AND: the report quotes the policy as Supabase stored it, and says what to do
        const notes = report.permissions?.tables.find((table) => table.table === 'team_notes')
        const policy = notes?.policies.find((entry) => entry.policy === 'Team members manage notes')
        expect(policy).toMatchObject({
          command: 'ALL',
          roles: ['authenticated'],
          outcome: 'unmapped',
        })
        expect(policy?.expression).toContain('memberships')
        expect(policy?.expression).toContain('auth.uid()')
        expect(policy?.reason).toMatch(/closed/i)
        expect(notes?.operations.every((operation) => operation.outcome === 'closed')).toBe(true)

        // AND: the restrictive delete on memberships closes delete there, and only delete
        const memberships = tableOf(config, 'memberships')
        expect(memberships.permissions).toMatchObject({ read: 'authenticated', delete: ['admin'] })
        const restrictive = report.permissions?.tables
          .find((table) => table.table === 'memberships')
          ?.policies.find((entry) => entry.policy === 'Memberships are never deleted')
        expect(restrictive?.outcome).toBe('unmapped')
      } finally {
        await ws.cleanup()
        await project.close()
      }
    }
  )

  test(
    'CLI-IMPORT-SUPABASE-011: A table with RLS disabled, or with RLS enabled and no policy, is imported closed to admins and the report says why',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: audit_events with RLS off, internal_flags with RLS on and no policy
      const project = await startSupabaseProject()
      const ws = await workspace()
      try {
        const snapshot = await snapshotOf(ws, project)

        // WHEN: it is converted and written
        const report = await convert(ws, snapshot, ['--write'])
        const config = await readConfig(ws)

        // THEN: both tables are closed to admins, the open one included
        expect(tableOf(config, 'audit_events').permissions).toEqual(CLOSED)
        expect(tableOf(config, 'internal_flags').permissions).toEqual(CLOSED)

        // AND: the report records RLS off for audit_events and on for internal_flags
        const audit = report.permissions?.tables.find((table) => table.table === 'audit_events')
        const flags = report.permissions?.tables.find((table) => table.table === 'internal_flags')
        expect(audit?.rowSecurity).toBe('disabled')
        expect(flags?.rowSecurity).toBe('enabled')
        expect(flags?.policies).toEqual([])
        for (const table of [audit, flags])
          expect(table?.operations.every((operation) => operation.outcome === 'closed')).toBe(true)

        // AND: the RLS-off table is a TODO telling the operator to open it deliberately
        const todo = report.todo.find((item) => item.target.includes('audit_events'))
        expect(todo?.reason).toMatch(/row-level security/i)
      } finally {
        await ws.cleanup()
        await project.close()
      }
    }
  )

  test(
    'CLI-IMPORT-SUPABASE-012: Users become member accounts, confirmed ones unclaimed and invited ones pending invitations, and anonymous, phone-only and deleted users are skipped and counted',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: Maya and Léo confirmed, Nora invited, plus an anonymous, a phone-only and a deleted user
      const project = await startSupabaseProject()
      const ws = await workspace()
      try {
        const snapshot = await snapshotOf(ws, project)

        // WHEN: it is converted, written and applied
        const report = await convert(ws, snapshot, ['--write', '--apply'])

        // THEN: users.yaml lists the three people with an email, as members named from their metadata
        const users = Bun.YAML.parse(
          await readFile(join(ws.dir, 'seed', 'import', 'users.yaml'), 'utf-8')
        ) as { readonly users: readonly Record<string, unknown>[] }
        const byEmail = Object.fromEntries(users.users.map((user) => [user.email, user]))
        expect(Object.keys(byEmail).toSorted()).toEqual(
          [
            SUPABASE_PROJECT.users.leo.email,
            SUPABASE_PROJECT.users.maya.email,
            SUPABASE_PROJECT.users.nora.email,
          ].toSorted()
        )
        expect(byEmail[SUPABASE_PROJECT.users.maya.email]).toMatchObject({
          name: 'Maya Chen',
          role: 'member',
          unclaimed: true,
        })
        expect(byEmail[SUPABASE_PROJECT.users.leo.email]).toMatchObject({
          name: 'Léo Martin',
          role: 'member',
          unclaimed: true,
        })
        expect(byEmail[SUPABASE_PROJECT.users.nora.email]).toMatchObject({
          name: 'nora',
          role: 'member',
          invited: true,
        })
        for (const user of users.users) expect(user.password).toBeUndefined()

        // AND: the report counts them, and the three left out by reason
        expect(report.auth).toMatchObject({ accounts: 2, invitations: 1 })
        expect(report.auth?.skipped.toSorted((a, b) => a.reason.localeCompare(b.reason))).toEqual([
          { reason: 'anonymous', count: 1 },
          { reason: 'deleted', count: 1 },
          { reason: 'no-email', count: 1 },
        ])

        // AND: applying creates the accounts, one pending invitation and no credential
        const accounts = (await ws.db.executeQuery('SELECT email FROM auth_user ORDER BY email'))
          .rows as readonly Record<string, unknown>[]
        expect(accounts.map((account) => account.email)).toEqual([
          SUPABASE_PROJECT.users.leo.email,
          SUPABASE_PROJECT.users.maya.email,
          SUPABASE_PROJECT.users.nora.email,
        ])
        const invitations = (
          await ws.db.executeQuery(
            `SELECT COUNT(*) AS n FROM auth_verification WHERE identifier LIKE 'invitation:%'`
          )
        ).rows as readonly Record<string, unknown>[]
        expect(Number(invitations[0]?.n)).toBe(1)
        const credentials = (
          await ws.db.executeQuery(
            `SELECT COUNT(*) AS n FROM auth_account WHERE provider_id = 'credential'`
          )
        ).rows as readonly Record<string, unknown>[]
        expect(Number(credentials[0]?.n)).toBe(0)
      } finally {
        await ws.cleanup()
        await project.close()
      }
    }
  )

  test(
    'CLI-IMPORT-SUPABASE-013: The report says no password was carried over and counts the accounts that must set one',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: a snapshot whose two confirmed users had passwords in Supabase
      const project = await startSupabaseProject()
      const ws = await workspace()
      try {
        const snapshot = await snapshotOf(ws, project)

        // WHEN: it is converted (a dry run), as JSON and as text
        const report = await convert(ws, snapshot)
        const text = await captureCliCommand('import', [snapshot, '--config', ws.configPath], {
          cwd: ws.dir,
          env: ws.env,
          timeout: 120_000,
        })
        expect(text.exitCode, text.stderr).toBe(0)

        // THEN: the JSON report says passwords were not imported, and how each person signs in
        expect(report.auth?.passwords).toBe('not-imported')
        expect(report.auth?.message).toMatch(/password/i)
        expect(report.auth?.message).toMatch(/reset/i)

        // AND: the printed report says it too, with the number of accounts concerned
        expect(text.stdout).toMatch(/no password/i)
        expect(text.stdout).toMatch(/\b2\b[^\n]*accounts?/i)
      } finally {
        await ws.cleanup()
        await project.close()
      }
    }
  )

  test(
    'CLI-IMPORT-SUPABASE-014: Buckets become bucket entries keeping their visibility, size limit and types, and applying stores their objects under the same paths',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(240_000)
      // GIVEN: a public avatars bucket limited to 2 MiB of PNG and JPEG, and a private invoices bucket
      const project = await startSupabaseProject()
      const ws = await workspace()
      try {
        const snapshot = await snapshotOf(ws, project)

        // WHEN: it is converted, written and applied
        const report = await convert(ws, snapshot, ['--write', '--apply'])

        // THEN: the config declares both buckets with their settings
        const config = await readConfig(ws)
        expect(config.buckets).toEqual([
          {
            name: 'avatars',
            public: true,
            maxFileSize: SUPABASE_PROJECT.buckets.avatars.maxFileSize,
            allowedMimeTypes: [...SUPABASE_PROJECT.buckets.avatars.allowedMimeTypes],
          },
          { name: 'invoices', public: false },
        ])

        // AND: each file is written under seed/import/buckets/<bucket>/<path>
        expect(
          await readFile(
            join(ws.dir, 'seed', 'import', 'buckets', 'avatars', 'maya', 'face.png'),
            'utf-8'
          )
        ).toBe(objectBytes('avatars', 'maya/face.png'))
        expect(report.buckets?.created).toContainEqual({
          name: 'avatars',
          source: 'avatars',
          public: true,
          files: 2,
          skipped: 0,
        })
        expect(report.buckets?.storagePolicies).toEqual(['Avatar owners upload'])

        // AND: the running app serves the public file at the same path, and keeps the private one from a visitor
        const server = await startCliWithConfigFile(ws.configPath, {
          port: 0,
          databaseUrl: ws.env.DATABASE_URL,
          dataDir: ws.dataDir,
          env: { AUTH_SECRET: ws.env.AUTH_SECRET ?? '' },
        })
        try {
          const avatar = await fetch(`${server.url}/api/buckets/avatars/files/maya/face.png`)
          expect(avatar.status).toBe(200)
          expect(await avatar.text()).toBe(objectBytes('avatars', 'maya/face.png'))
          const invoice = await fetch(`${server.url}/api/buckets/invoices/files/2026/INV-0042.pdf`)
          expect(invoice.status).toBe(404)
        } finally {
          await server.cleanup()
        }
      } finally {
        await ws.cleanup()
        await project.close()
      }
    }
  )

  test(
    'CLI-IMPORT-SUPABASE-015: Importing only auth writes the accounts and no table, and importing only tables writes the tables with their permissions and no account',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: a snapshot of the whole project
      const project = await startSupabaseProject()
      const ws = await workspace()
      try {
        const snapshot = await snapshotOf(ws, project)

        // WHEN: only the accounts are imported
        const auth = await convert(ws, snapshot, ['--only', 'auth', '--write'])

        // THEN: users.yaml is written and the config gains no table and no bucket
        expect(auth.auth?.accounts).toBe(2)
        expect(auth.tables).toBeUndefined()
        const afterAuth = await readConfig(ws)
        expect(afterAuth.tables).toBeUndefined()
        expect(afterAuth.buckets).toBeUndefined()
        await readFile(join(ws.dir, 'seed', 'import', 'users.yaml'), 'utf-8')

        // WHEN: only the tables are imported, into a fresh project
        const other = await workspace()
        try {
          const tables = await convert(other, snapshot, ['--only', 'tables', '--write'])

          // THEN: the tables arrive with their translated permissions, and no account and no bucket
          const config = await readConfig(other)
          expect(tableOf(config, 'tasks').rowLevelPermissions?.read).toEqual(ownerRule('owner_id'))
          expect(tables.permissions?.tables.length).toBe(SUPABASE_PROJECT.tables.length)
          expect(tables.auth).toBeUndefined()
          expect(config.buckets).toBeUndefined()
          expect(
            await stat(join(other.dir, 'seed', 'import', 'users.yaml')).then(
              () => true,
              () => false
            )
          ).toBe(false)
        } finally {
          await other.cleanup()
        }
      } finally {
        await ws.cleanup()
        await project.close()
      }
    }
  )

  test(
    'CLI-IMPORT-SUPABASE-016: The written config validates, and a second run on the same snapshot changes no file',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(240_000)
      // GIVEN: a snapshot of the whole project, written once
      const project = await startSupabaseProject()
      const ws = await workspace()
      try {
        const snapshot = await snapshotOf(ws, project)
        await convert(ws, snapshot, ['--write'])

        // WHEN: the config is validated
        const validated = await captureCliCommand('validate', [ws.configPath], {
          cwd: ws.dir,
          env: ws.env,
        })

        // THEN: it is valid
        expect(validated.exitCode, validated.stdout + validated.stderr).toBe(0)

        // WHEN: the same snapshot is written again
        const before = await fingerprint(ws.dir)
        await convert(ws, snapshot, ['--write'])

        // THEN: no file changed
        expect(await fingerprint(ws.dir)).toEqual(before)
      } finally {
        await ws.cleanup()
        await project.close()
      }
    }
  )

  // ---------------------------------------------------------------------------
  // The file's one @regression: a step per criterion, every one GREEN. One
  // project and one snapshot serve every step.
  // ---------------------------------------------------------------------------

  test(
    'CLI-IMPORT-SUPABASE-REGRESSION: A developer fetches a Supabase project, converts it, and gets tables, permissions, accounts and buckets, no secret',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      test.setTimeout(480_000)
      const project = await startSupabaseProject()
      const ws = await workspace()
      try {
        let snapshot = ''

        await test.step('CLI-IMPORT-SUPABASE-005: an unsafe SUPABASE_URL is refused without being repeated', async () => {
          const result = await fetchProject(
            ws,
            { ...project.env, SUPABASE_URL: 'http://abcdefghijklmnop.supabase.co' },
            [],
            'unsafe'
          )
          expect(result.exitCode).toBe(1)
          expect(result.stderr).toContain('SUPABASE_URL')
          expect(result.stderr).not.toContain('abcdefghijklmnop')
        })

        await test.step('CLI-IMPORT-SUPABASE-004: without the storage variables the fetch is refused naming both', async () => {
          const refused = await fetchProject(ws, { SUPABASE_DB_URL: project.dbUrl }, [], 'refused')
          expect(refused.exitCode).toBe(1)
          expect(refused.stderr).toContain('SUPABASE_SERVICE_ROLE_KEY')
          expect(project.storageRequests()).toHaveLength(0)
        })

        await test.step('CLI-IMPORT-SUPABASE-001: the project is snapshotted, recorded by variable name', async () => {
          const fetched = await fetchProject(ws, project.env)
          expect(fetched.exitCode, fetched.stderr).toBe(0)
          snapshot = fetched.out
          const manifest = await readManifest(snapshot)
          expect(manifest).toMatchObject({ tool: 'supabase', exportKind: 'postgres' })
          expect(manifest.source.uri).toBe(SOURCE_URI)
        })

        await test.step('CLI-IMPORT-SUPABASE-002: each object was downloaded by an authorised GET', async () => {
          const requests = project.storageRequests()
          expect(requests).toHaveLength(3)
          for (const request of requests) {
            expect(request.method).toBe('GET')
            expect(request.authorised).toBe(true)
          }
        })

        let report: Awaited<ReturnType<typeof convert>> | undefined

        await test.step('CLI-IMPORT-SUPABASE-006: the public tables are written with their types', async () => {
          report = await convert(ws, snapshot, ['--write', '--apply'])
          const config = await readConfig(ws)
          expect((config.tables ?? []).map((table) => table.name).toSorted()).toEqual([
            ...SUPABASE_PROJECT.tables,
          ])
          expect(fieldOf(tableOf(config, 'tasks'), 'owner_id').type).toBe('user')
          expect(fieldOf(tableOf(config, 'tasks'), 'status').type).toBe('single-select')
        })

        await test.step('CLI-IMPORT-SUPABASE-007: the tasks are seeded owned by the imported accounts', async () => {
          const owned = (
            await ws.db.executeQuery(
              `SELECT COUNT(*) AS n FROM tasks t JOIN auth_user u ON u.id = t.owner_id`
            )
          ).rows as readonly Record<string, unknown>[]
          expect(Number(owned[0]?.n)).toBe(3)
        })

        await test.step('CLI-IMPORT-SUPABASE-008: the owner policies become a row rule on owner_id', async () => {
          const tasks = tableOf(await readConfig(ws), 'tasks')
          expect(tasks.rowLevelPermissions?.read).toEqual(ownerRule('owner_id'))
          expect(tasks.permissions?.read).toBe('authenticated')
        })

        await test.step('CLI-IMPORT-SUPABASE-009: a true policy for anon opens the read to everyone', async () => {
          expect(tableOf(await readConfig(ws), 'announcements').permissions?.read).toBe('all')
        })

        await test.step('CLI-IMPORT-SUPABASE-010: an untranslatable policy is reported and its table closed', async () => {
          expect(tableOf(await readConfig(ws), 'team_notes').permissions).toEqual(CLOSED)
          const notes = report?.permissions?.tables.find((table) => table.table === 'team_notes')
          expect(notes?.policies[0]?.outcome).toBe('unmapped')
        })

        await test.step('CLI-IMPORT-SUPABASE-011: a table with RLS off is closed', async () => {
          expect(tableOf(await readConfig(ws), 'audit_events').permissions).toEqual(CLOSED)
        })

        await test.step('CLI-IMPORT-SUPABASE-012: the users become member accounts, one invited', async () => {
          expect(report?.auth).toMatchObject({ accounts: 2, invitations: 1 })
        })

        await test.step('CLI-IMPORT-SUPABASE-013: the report says no password came across', async () => {
          expect(report?.auth?.passwords).toBe('not-imported')
        })

        await test.step('CLI-IMPORT-SUPABASE-014: the buckets are declared and their files written', async () => {
          const config = await readConfig(ws)
          expect(config.buckets?.map((bucket) => bucket.name)).toEqual(['avatars', 'invoices'])
          expect(report?.buckets?.created.map((bucket) => bucket.files)).toEqual([2, 1])
        })

        await test.step('CLI-IMPORT-SUPABASE-003: no secret was written or printed anywhere', async () => {
          const everything =
            (await allText(snapshot)) + (await allText(ws.dir, '.sovrium')) + (report?.stdout ?? '')
          for (const secret of [
            project.dbUrl,
            passwordOf(project.dbUrl),
            SERVICE_ROLE_KEY,
            PLANTED_PASSWORD_HASH,
          ])
            expect(everything).not.toContain(secret)
          // The applied database holds the engine's own DDL text, where the test
          // container's four-letter password occurs by chance: it is searched for
          // the secrets that cannot.
          const database = await allText(ws.dataDir)
          for (const secret of [project.dbUrl, SERVICE_ROLE_KEY, PLANTED_PASSWORD_HASH])
            expect(database).not.toContain(secret)
        })

        await test.step('CLI-IMPORT-SUPABASE-016: the config validates and a re-run changes nothing', async () => {
          const validated = await captureCliCommand('validate', [ws.configPath], {
            cwd: ws.dir,
            env: ws.env,
          })
          expect(validated.exitCode, validated.stdout + validated.stderr).toBe(0)
          const before = await fingerprint(ws.dir)
          await convert(ws, snapshot, ['--write'])
          expect(await fingerprint(ws.dir)).toEqual(before)
        })

        await test.step('CLI-IMPORT-SUPABASE-015: only the accounts can be imported, alone', async () => {
          const other = await workspace()
          try {
            const auth = await convert(other, snapshot, ['--only', 'auth', '--write'])
            expect(auth.tables).toBeUndefined()
            expect((await readConfig(other)).tables).toBeUndefined()
          } finally {
            await other.cleanup()
          }
        })
      } finally {
        await ws.cleanup()
        await project.close()
      }
    }
  )
})
