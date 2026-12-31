/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { SqliteTestManager } from '@/specs/fixtures/database'
import {
  LOOPBACK_OPT_IN,
  makeHome,
  removeHome,
  startCli,
  writeCredentials,
} from './fixtures/cloud-cli'
import {
  NO_LIVE_DEPLOYMENT_MESSAGE,
  NO_SEED_MESSAGE,
  cloudIntakeApp,
  jsonColumn,
  seedApp,
  seedLiveDeployment,
  seedRunRows,
  setSeedRun,
  waitForSeedRuns,
} from './fixtures/cloud-intake'
import type { RunningCli } from './fixtures/cloud-cli'
import type { SeedReportWrite } from './fixtures/cloud-intake'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for `sovrium seed --app` — seeding a hosted app
 *
 * Source story: docs/user-stories/as-developer/cli/commands/seed-remote.md
 * Wire contract: src/domain/models/api/automations/cloud/seed-run.ts
 * Stub cloud: specs/cli/commands/fixtures/cloud-intake.ts
 *
 * A plain `sovrium seed` stays local even in a linked project (014); a hosted
 * app is seeded only under `--app` or `--remote` (002, 015).
 *
 * The cloud is a real Sovrium app: the stub's `seed` session webhook records a
 * `queued` row in `seed_runs`. In the real cloud the machine hosting the app
 * then runs `instance/seed` and writes the run's status and report; here THE
 * TEST is that machine: it writes the row with `executeQuery`, waiting for the
 * CLI to print one state before writing the next.
 *
 * Every project below holds a config AND seed files, and points `DATABASE_URL`
 * at a file inside it, so a command that wrongly seeds locally leaves a
 * database behind for the test to find.
 */

const DEVELOPER = {
  name: 'Amara Diallo',
  email: 'amara.diallo@example.com',
  password: 'CedarHarbor42!',
} as const

const APP_SLUG = 'atelier-crm'

const ANOTHER_ACCOUNT = 'qR7tY2uI9oP4aS6dF1gH3jK8lZ5xC0vB'

const APP_YAML = [
  "name: '@atelier/crm'",
  'tables:',
  '  - id: 1',
  '    name: companies',
  '    fields:',
  '      - id: 1',
  '        name: name',
  '        type: single-line-text',
  '        unique: true',
  '  - id: 2',
  '    name: contacts',
  '    fields:',
  '      - id: 1',
  '        name: name',
  '        type: single-line-text',
  '',
].join('\n')

const COMPANIES_SEED = [
  'records:',
  '  - key: lumen',
  '    fields:',
  '      name: Lumen Ateliers',
  '  - key: ferro',
  '    fields:',
  '      name: Ferro & Fils',
  '',
].join('\n')

const CONTACTS_SEED = [
  'records:',
  '  - key: ines',
  '    fields:',
  '      name: Inès Moreau',
  '',
].join('\n')

/** The seed files the live bundle of the app carries, as its manifest lists them. */
const LIVE_SEED_FILES = ['seed/companies.yaml', 'seed/contacts.yaml'] as const

/** What the host reports once it seeded both tables. */
const SEEDED_REPORT: SeedReportWrite = {
  mode: 'if-empty',
  dryRun: false,
  tables: [
    { table: 'companies', outcome: 'seeded', created: 2, updated: 0 },
    { table: 'contacts', outcome: 'seeded', created: 1, updated: 0 },
  ],
  lines: ['companies: created 2 records', 'contacts: created 1 records'],
  revision: '41',
}

/** A project on the developer's machine: a config, its seed files, and where a local database would go. */
interface Project {
  readonly dir: string
  readonly localDataDir: string
  readonly localDatabase: string
}

const makeProject = async (): Promise<Project> => {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-seed-remote-'))
  await writeFile(join(dir, 'app.yaml'), APP_YAML)
  await mkdir(join(dir, 'seed'))
  await writeFile(join(dir, 'seed', 'companies.yaml'), COMPANIES_SEED)
  await writeFile(join(dir, 'seed', 'contacts.yaml'), CONTACTS_SEED)
  const localDataDir = join(dir, '.local-data')
  return { dir, localDataDir, localDatabase: join(localDataDir, 'database.db') }
}

const exists = (path: string): Promise<boolean> =>
  access(path).then(
    () => true,
    () => false
  )

/** Link a project to the app, as `sovrium deploy` writes the link once a deployment is accepted. */
const writeLink = async (project: Project, host: string): Promise<void> => {
  await mkdir(join(project.dir, '.sovrium'), { recursive: true })
  await writeFile(
    join(project.dir, '.sovrium', 'cloud.json'),
    `${JSON.stringify({ version: 1, host, app: APP_SLUG, linkedAt: '2026-10-09T16:20:00.000Z' }, undefined, 2)}\n`
  )
}

/** Rows a table holds in this machine's database; none when there is no database. */
const localRows = async (project: Project, table: string): Promise<number> => {
  if (!(await exists(project.localDatabase))) return 0
  const db = new SqliteTestManager(project.localDatabase)
  const result = await db.executeQuery(`SELECT COUNT(*) AS n FROM ${table}`)
  return Number(result.rows[0]?.n ?? 0)
}

/**
 * The environment of every run: its own home, loopback allowed, and a local
 * database addressed explicitly inside the project — never the harness's.
 */
const seedEnv = (home: string, project: Project): Record<string, string> => ({
  HOME: home,
  ...LOOPBACK_OPT_IN,
  SOVRIUM_DATA_DIR: project.localDataDir,
  DATABASE_URL: `file:${project.localDatabase}`,
})

/** Origin of the stub cloud this test booted. */
const originOf = async (page: Page): Promise<string> => {
  await page.goto('/')
  return new URL(page.url()).origin
}

/**
 * Sign the developer up on the cloud, mint them a key, store it as the
 * machine's sign-in, and give them the app — live, its bundle carrying
 * `seedFiles` (default: both tables').
 */
const signInWithLiveApp = async (
  page: Page,
  signUp: (user: typeof DEVELOPER) => Promise<{ readonly user: { readonly id: string } }>,
  home: string,
  cloud: {
    readonly host: string
    readonly executeQuery: ExecuteQueryFn
    readonly seedFiles?: readonly string[]
    readonly live?: boolean
  }
): Promise<{ readonly userId: string; readonly deploymentId: string | undefined }> => {
  const { user } = await signUp(DEVELOPER)
  const minted = await page.request.post('/api/auth/api-key/create', { data: { name: 'Laptop' } })
  expect(minted.status()).toBe(200)
  const { key, id } = (await minted.json()) as { readonly key: string; readonly id: string }
  await writeCredentials(home, {
    host: cloud.host,
    apiKey: key,
    keyId: id,
    createdAt: new Date().toISOString(),
  })
  await seedApp(cloud.executeQuery, { slug: APP_SLUG, ownerId: user.id, url: cloud.host })
  const deploymentId =
    cloud.live === false
      ? undefined
      : await seedLiveDeployment(cloud.executeQuery, {
          app: APP_SLUG,
          ownerId: user.id,
          url: cloud.host,
          seedFiles: cloud.seedFiles ?? LIVE_SEED_FILES,
        })
  return { userId: user.id, deploymentId }
}

/** The finished run, or a failure naming what it printed when it has not ended within `ms`. */
const exitedWithin = (running: RunningCli, ms: number): Promise<Awaited<RunningCli['exited']>> => {
  let watchdog: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => {
    watchdog = setTimeout(
      () => reject(new Error(`still running after ${ms} ms:\n${running.output()}`)),
      ms
    )
  })
  return Promise.race([running.exited, late]).finally(() => clearTimeout(watchdog))
}

/** A run in one go, for the commands expected to end without waiting on the host. */
const seedOnce = (args: readonly string[], home: string, project: Project) =>
  captureCliCommand('seed', [...args], {
    cwd: project.dir,
    env: seedEnv(home, project),
    timeout: 60_000,
  })

/** What the seeder on the host says about an upsert on a table with no merge key. */
const UPSERT_WITHOUT_MERGE_KEY =
  'Error: seed data was refused:\n  contacts: --mode upsert needs a merge key. Declare mergeOn in contacts.yaml, or give "contacts" exactly one unique: true field (it has 0).'

test.describe('US-CLI-COMMANDS-SEED-REMOTE: Seed my hosted app with the data I deployed', () => {
  test(
    'CLI-SEED-REMOTE-001: sovrium seed --app with --yes seeds the hosted app from its live deployment, prints the host report, and opens no local database',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: the developer's app, live on the cloud with a bundle carrying seed
      // files, and their project — with its own config and seed files — on this machine
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makeProject()
      const { userId, deploymentId } = await signInWithLiveApp(page, signUp, home, {
        host,
        executeQuery,
      })
      let seed: RunningCli | undefined
      try {
        // WHEN: the developer seeds the hosted app, without a terminal, confirming with --yes
        seed = startCli('seed', ['--app', APP_SLUG, '--yes'], {
          cwd: project.dir,
          env: seedEnv(home, project),
        })

        // THEN: the cloud records one if-empty seed run of the live deployment, as the developer
        const [run] = await waitForSeedRuns(executeQuery, 1)
        expect(run).toMatchObject({
          app: APP_SLUG,
          deployment: deploymentId,
          mode: 'if-empty',
          status: 'queued',
          created_by: userId,
        })
        expect(Boolean(run?.dry_run)).toBe(false)
        await seed.waitForOutput(/queued/i)

        // WHEN: the machine hosting the app runs the seed and reports it
        await setSeedRun(executeQuery, run?.id ?? '', { status: 'running' })
        await seed.waitForOutput(/running/i)
        await setSeedRun(executeQuery, run?.id ?? '', { status: 'done', report: SEEDED_REPORT })

        // THEN: the command prints the report the host wrote, line for line, and succeeds
        const finished = await exitedWithin(seed, 30_000)
        expect(finished.exitCode).toBe(0)
        expect(finished.stdout).toContain('companies: created 2 records')
        expect(finished.stdout).toContain('contacts: created 1 records')

        // AND: nothing was opened on this machine: no local data directory, no database file
        expect(await exists(project.localDatabase)).toBe(false)
        expect(await exists(project.localDataDir)).toBe(false)
      } finally {
        seed?.kill()
        await removeHome(home)
        await rm(project.dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-SEED-REMOTE-002: --remote in a project linked to an app seeds that hosted app with no --app, and opens no local database',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a project that `sovrium deploy` linked to the developer's live app
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makeProject()
      await signInWithLiveApp(page, signUp, home, { host, executeQuery })
      await mkdir(join(project.dir, '.sovrium'), { recursive: true })
      await writeFile(
        join(project.dir, '.sovrium', 'cloud.json'),
        `${JSON.stringify({ version: 1, host, app: APP_SLUG, linkedAt: '2026-10-09T16:20:00.000Z' }, undefined, 2)}\n`
      )
      let seed: RunningCli | undefined
      try {
        // WHEN: the developer runs `sovrium seed --remote --yes` in the project, naming no app
        seed = startCli('seed', ['--remote', '--yes'], {
          cwd: project.dir,
          env: seedEnv(home, project),
        })

        // THEN: the seed run is recorded for the linked app
        const [run] = await waitForSeedRuns(executeQuery, 1)
        expect(run?.app).toBe(APP_SLUG)

        // WHEN: the host finishes it
        await setSeedRun(executeQuery, run?.id ?? '', { status: 'done', report: SEEDED_REPORT })

        // THEN: the command prints the report and succeeds, and no local database exists
        const finished = await exitedWithin(seed, 30_000)
        expect(finished.exitCode).toBe(0)
        expect(finished.stdout).toContain('companies: created 2 records')
        expect(await exists(project.localDatabase)).toBe(false)
      } finally {
        seed?.kill()
        await removeHome(home)
        await rm(project.dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-SEED-REMOTE-003: without a terminal, a seed of a hosted app is not sent unless --yes is given',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: the developer's live app
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makeProject()
      await signInWithLiveApp(page, signUp, home, { host, executeQuery })
      try {
        // WHEN: the developer seeds it from a script, with no terminal and no --yes
        const result = await seedOnce(['--app', APP_SLUG], home, project)

        // THEN: the command refuses, naming --yes
        expect(result.exitCode).toBe(1)
        expect(`${result.stdout}${result.stderr}`).toContain('--yes')

        // AND: no seed run reached the cloud, and nothing was seeded locally either
        expect(await seedRunRows(executeQuery)).toEqual([])
        expect(await exists(project.localDatabase)).toBe(false)
      } finally {
        await removeHome(home)
        await rm(project.dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-SEED-REMOTE-004: --dry-run prints the plan the host computed, skipping the tables that already hold rows, and needs no confirmation',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: the developer's live app
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makeProject()
      await signInWithLiveApp(page, signUp, home, { host, executeQuery })
      let seed: RunningCli | undefined
      try {
        // WHEN: the developer previews the seed, with no --yes
        seed = startCli('seed', ['--app', APP_SLUG, '--dry-run'], {
          cwd: project.dir,
          env: seedEnv(home, project),
        })

        // THEN: a dry-run seed run is recorded
        const [run] = await waitForSeedRuns(executeQuery, 1)
        expect(Boolean(run?.dry_run)).toBe(true)
        expect(run?.mode).toBe('if-empty')

        // WHEN: the host computes the plan against the app's data — contacts
        // already holds five rows
        await setSeedRun(executeQuery, run?.id ?? '', {
          status: 'done',
          report: {
            mode: 'if-empty',
            dryRun: true,
            tables: [
              { table: 'companies', outcome: 'seeded', created: 2, updated: 0 },
              { table: 'contacts', outcome: 'skipped', created: 0, updated: 0, present: 5 },
            ],
            lines: [
              '[dry-run] companies: would create 2 records',
              '[dry-run] contacts: would skip (5 rows already present)',
              '[dry-run] no changes written',
            ],
            revision: '41',
          },
        })

        // THEN: the command prints the plan under the dry-run header, as the local command does
        const finished = await exitedWithin(seed, 30_000)
        expect(finished.exitCode).toBe(0)
        expect(finished.stdout).toContain('Dry run — nothing was written.')
        expect(finished.stdout).toContain('companies: would create 2 records')
        expect(finished.stdout).toContain('contacts: would skip (5 rows already present)')
        expect(await exists(project.localDatabase)).toBe(false)
      } finally {
        seed?.kill()
        await removeHome(home)
        await rm(project.dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-SEED-REMOTE-005: without a terminal, a replace is sent only with --yes --confirm naming the app, and a confirmation naming another address is refused',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: the developer's live app
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makeProject()
      await signInWithLiveApp(page, signUp, home, { host, executeQuery })
      let seed: RunningCli | undefined
      try {
        // WHEN: a script replaces with --yes alone
        const unconfirmed = await seedOnce(
          ['--app', APP_SLUG, '--mode', 'replace', '--yes'],
          home,
          project
        )

        // THEN: it is refused, naming the confirmation it needs, and nothing is sent
        expect(unconfirmed.exitCode).toBe(1)
        expect(`${unconfirmed.stdout}${unconfirmed.stderr}`).toContain(`--confirm ${APP_SLUG}`)
        expect(await seedRunRows(executeQuery)).toEqual([])

        // WHEN: the confirmation names another address
        const mistyped = await seedOnce(
          ['--app', APP_SLUG, '--mode', 'replace', '--yes', '--confirm', 'atelier-cms'],
          home,
          project
        )

        // THEN: it is refused, naming the address it expected, and nothing is sent
        expect(mistyped.exitCode).toBe(1)
        expect(`${mistyped.stdout}${mistyped.stderr}`).toContain(APP_SLUG)
        expect(await seedRunRows(executeQuery)).toEqual([])

        // WHEN: the confirmation names the app
        seed = startCli(
          'seed',
          ['--app', APP_SLUG, '--mode', 'replace', '--yes', '--confirm', APP_SLUG],
          { cwd: project.dir, env: seedEnv(home, project) }
        )

        // THEN: the replace is recorded — the cloud accepted the address it was sent
        const [run] = await waitForSeedRuns(executeQuery, 1)
        expect(run?.mode).toBe('replace')
        await setSeedRun(executeQuery, run?.id ?? '', {
          status: 'done',
          backupKey: 'seed-backups/atelier-crm/1.tar.gz',
          report: { ...SEEDED_REPORT, mode: 'replace' },
        })
        const finished = await exitedWithin(seed, 30_000)
        expect(finished.exitCode).toBe(0)
        expect(await exists(project.localDatabase)).toBe(false)
      } finally {
        seed?.kill()
        await removeHome(home)
        await rm(project.dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-SEED-REMOTE-006: a replace prints the backup the host took before deleting anything, then the result',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: the developer's live app, and a confirmed replace on its way
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makeProject()
      await signInWithLiveApp(page, signUp, home, { host, executeQuery })
      let seed: RunningCli | undefined
      try {
        seed = startCli(
          'seed',
          ['--app', APP_SLUG, '--mode', 'replace', '--yes', '--confirm', APP_SLUG],
          { cwd: project.dir, env: seedEnv(home, project) }
        )
        const [run] = await waitForSeedRuns(executeQuery, 1)

        // WHEN: the host takes the backup first and records where it put it
        await setSeedRun(executeQuery, run?.id ?? '', {
          status: 'running',
          backupKey: 'seed-backups/atelier-crm/1.tar.gz',
        })

        // THEN: the command says where the backup is, before any result
        await seed.waitForOutput(/Backup taken: seed-backups\/atelier-crm\/1\.tar\.gz/)

        // WHEN: the host then replaces the rows
        await setSeedRun(executeQuery, run?.id ?? '', {
          status: 'done',
          backupKey: 'seed-backups/atelier-crm/1.tar.gz',
          report: { ...SEEDED_REPORT, mode: 'replace' },
        })

        // THEN: the result follows the backup line, which is printed once
        const finished = await exitedWithin(seed, 30_000)
        expect(finished.exitCode).toBe(0)
        const backupAt = finished.stdout.indexOf('Backup taken:')
        const resultAt = finished.stdout.indexOf('companies: created 2 records')
        expect(backupAt).toBeGreaterThanOrEqual(0)
        expect(resultAt).toBeGreaterThan(backupAt)
        expect(finished.stdout.split('Backup taken:')).toHaveLength(2)
      } finally {
        seed?.kill()
        await removeHome(home)
        await rm(project.dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-SEED-REMOTE-007: an upsert the host seeder refuses for want of a merge key prints the seeder message and exits 1',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: the developer's live app
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makeProject()
      await signInWithLiveApp(page, signUp, home, { host, executeQuery })
      let seed: RunningCli | undefined
      try {
        // WHEN: the developer replays the seed with upsert
        seed = startCli('seed', ['--app', APP_SLUG, '--mode', 'upsert', '--yes'], {
          cwd: project.dir,
          env: seedEnv(home, project),
        })
        const [run] = await waitForSeedRuns(executeQuery, 1)
        expect(run?.mode).toBe('upsert')

        // AND: the seeder on the host refuses it — contacts has no merge key
        await setSeedRun(executeQuery, run?.id ?? '', {
          status: 'failed',
          error: UPSERT_WITHOUT_MERGE_KEY,
        })

        // THEN: the command prints the refusal as the seeder wrote it, and fails
        const finished = await exitedWithin(seed, 30_000)
        expect(finished.exitCode).toBe(1)
        expect(`${finished.stdout}${finished.stderr}`).toContain(
          'contacts: --mode upsert needs a merge key. Declare mergeOn in contacts.yaml'
        )
      } finally {
        seed?.kill()
        await removeHome(home)
        await rm(project.dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-SEED-REMOTE-008: an app with no live deployment is refused with the cloud message, and no seed run is recorded',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: the developer's app, created but never deployed
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makeProject()
      await signInWithLiveApp(page, signUp, home, { host, executeQuery, live: false })
      try {
        // WHEN: the developer seeds it
        const result = await seedOnce(['--app', APP_SLUG, '--yes'], home, project)

        // THEN: the cloud's refusal is printed, and the command fails
        expect(result.exitCode).toBe(1)
        expect(`${result.stdout}${result.stderr}`).toContain(NO_LIVE_DEPLOYMENT_MESSAGE)

        // AND: no seed run was recorded, and nothing was seeded locally
        expect(await seedRunRows(executeQuery)).toEqual([])
        expect(await exists(project.localDatabase)).toBe(false)
      } finally {
        await removeHome(home)
        await rm(project.dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-SEED-REMOTE-009: an app whose live bundle has no seed folder is refused with the cloud message, and no seed run is recorded',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: the developer's app, live with a bundle that carries no seed files
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makeProject()
      await signInWithLiveApp(page, signUp, home, { host, executeQuery, seedFiles: [] })
      try {
        // WHEN: the developer seeds it
        const result = await seedOnce(['--app', APP_SLUG, '--yes'], home, project)

        // THEN: the cloud's refusal is printed, and the command fails
        expect(result.exitCode).toBe(1)
        expect(`${result.stdout}${result.stderr}`).toContain(NO_SEED_MESSAGE)

        // AND: no seed run was recorded, and nothing was seeded locally
        expect(await seedRunRows(executeQuery)).toEqual([])
        expect(await exists(project.localDatabase)).toBe(false)
      } finally {
        await removeHome(home)
        await rm(project.dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-SEED-REMOTE-010: an address that is not one of the apps of the developer is refused naming the address and the cloud',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a signed-in developer, and an app at `lumen-crm` that another account owns
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makeProject()
      await signInWithLiveApp(page, signUp, home, { host, executeQuery })
      await seedApp(executeQuery, { slug: 'lumen-crm', ownerId: ANOTHER_ACCOUNT, url: host })
      await seedLiveDeployment(executeQuery, {
        app: 'lumen-crm',
        ownerId: ANOTHER_ACCOUNT,
        url: host,
        seedFiles: LIVE_SEED_FILES,
      })
      try {
        // WHEN: the developer seeds the other account's app
        const result = await seedOnce(['--app', 'lumen-crm', '--yes'], home, project)

        // THEN: the command answers as for an app that does not exist, naming the cloud
        expect(result.exitCode).toBe(1)
        expect(`${result.stdout}${result.stderr}`).toContain(
          `No app lumen-crm on your account at ${host}`
        )

        // AND: nothing was recorded, and nothing was seeded locally
        expect(await seedRunRows(executeQuery)).toEqual([])
        expect(await exists(project.localDatabase)).toBe(false)
      } finally {
        await removeHome(home)
        await rm(project.dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-SEED-REMOTE-011: --table and --today travel to the host with the seed run',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: the developer's live app
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makeProject()
      await signInWithLiveApp(page, signUp, home, { host, executeQuery })
      let seed: RunningCli | undefined
      try {
        // WHEN: the developer seeds one table, with dates pinned to a given day
        seed = startCli(
          'seed',
          ['--app', APP_SLUG, '--table', 'companies', '--today', '2026-10-12', '--yes'],
          { cwd: project.dir, env: seedEnv(home, project) }
        )

        // THEN: the seed run carries the table and the day for the host
        const [run] = await waitForSeedRuns(executeQuery, 1)
        expect(jsonColumn(run?.tables)).toEqual(['companies'])
        expect(run?.today).toBe('2026-10-12')

        // WHEN: the host seeds that table
        await setSeedRun(executeQuery, run?.id ?? '', {
          status: 'done',
          report: {
            mode: 'if-empty',
            dryRun: false,
            tables: [{ table: 'companies', outcome: 'seeded', created: 2, updated: 0 }],
            lines: ['companies: created 2 records'],
          },
        })

        // THEN: only that table is reported
        const finished = await exitedWithin(seed, 30_000)
        expect(finished.exitCode).toBe(0)
        expect(finished.stdout).toContain('companies: created 2 records')
        expect(finished.stdout).not.toContain('contacts')
      } finally {
        seed?.kill()
        await removeHome(home)
        await rm(project.dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-SEED-REMOTE-012: against a cloud with no seed intake, the command says the cloud cannot seed hosted apps yet and exits 1',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a cloud released before the seed intake, and the developer's live app on it
      await startServerWithSchema(cloudIntakeApp({ seedIntake: false }))
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makeProject()
      await signInWithLiveApp(page, signUp, home, { host, executeQuery })
      try {
        // CONTROL: the intake is not there
        const intake = await page.request.post('/api/automations/seed/webhook', {
          data: { app: APP_SLUG, mode: 'if-empty' },
        })
        expect(intake.status()).toBe(404)

        // WHEN: the developer seeds the app
        const result = await seedOnce(['--app', APP_SLUG, '--yes'], home, project)

        // THEN: the command says this cloud cannot seed hosted apps yet, and fails
        expect(result.exitCode).toBe(1)
        expect(`${result.stdout}${result.stderr}`).toContain('cannot seed hosted apps yet')

        // AND: it did not fall back to seeding this machine
        expect(await exists(project.localDatabase)).toBe(false)
      } finally {
        await removeHome(home)
        await rm(project.dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-SEED-REMOTE-013: without a sign-in for the cloud, a seed of a hosted app tells the developer to sign in and sends nothing',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: the developer's live app on the cloud, and a machine that never signed in
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const signedIn = await makeHome()
      const home = await makeHome()
      const project = await makeProject()
      await signInWithLiveApp(page, signUp, signedIn, { host, executeQuery })
      try {
        // WHEN: the developer seeds the app from the machine with no sign-in
        const result = await seedOnce(['--app', APP_SLUG, '--host', host, '--yes'], home, project)

        // THEN: it says to sign in first
        expect(result.exitCode).toBe(1)
        expect(`${result.stdout}${result.stderr}`).toContain('sovrium login')

        // AND: nothing reached the cloud, and nothing was seeded locally
        expect(await seedRunRows(executeQuery)).toEqual([])
        expect(await exists(project.localDatabase)).toBe(false)
      } finally {
        await removeHome(signedIn)
        await removeHome(home)
        await rm(project.dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-SEED-REMOTE-014: in a linked project, a plain sovrium seed seeds the local database and sends nothing to the cloud',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: the developer's live app, and a project `sovrium deploy` linked to it
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makeProject()
      await signInWithLiveApp(page, signUp, home, { host, executeQuery })
      await writeLink(project, host)
      try {
        // WHEN: the developer runs a plain `sovrium seed` in the project
        const result = await seedOnce([], home, project)

        // THEN: this machine's database is seeded from the project's own seed files
        expect(result.exitCode).toBe(0)
        expect(await localRows(project, 'companies')).toBe(2)
        expect(await localRows(project, 'contacts')).toBe(1)

        // AND: nothing reached the cloud
        expect(await seedRunRows(executeQuery)).toEqual([])
      } finally {
        await removeHome(home)
        await rm(project.dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-SEED-REMOTE-015: --remote in a project with no link for the signed-in cloud is refused and sends nothing',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: the developer's live app, a project with no link, and a project
      // linked to an app on another cloud
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const home = await makeHome()
      const unlinked = await makeProject()
      const elsewhere = await makeProject()
      await signInWithLiveApp(page, signUp, home, { host, executeQuery })
      await writeLink(elsewhere, 'https://cloud.sovrium.com')
      try {
        for (const project of [unlinked, elsewhere]) {
          // WHEN: the developer asks for the linked app
          const result = await seedOnce(['--remote', '--yes'], home, project)

          // THEN: the command refuses, pointing at --app
          expect(result.exitCode).toBe(1)
          expect(`${result.stdout}${result.stderr}`).toContain('--app')

          // AND: nothing reached the cloud, and nothing was seeded locally
          expect(await seedRunRows(executeQuery)).toEqual([])
          expect(await exists(project.localDatabase)).toBe(false)
        }
      } finally {
        await removeHome(home)
        await rm(unlinked.dir, { recursive: true, force: true })
        await rm(elsewhere.dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-SEED-REMOTE-REGRESSION: a developer seeds a hosted app, previews a replace, replaces it after a backup, and every refusal holds',
    { tag: ['@regression', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: the developer's live app with seed files, a never-deployed app,
      // a live app with no seed files, another account's app, and a project
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const home = await makeHome()
      const unsignedHome = await makeHome()
      const project = await makeProject()
      const { userId, deploymentId } = await signInWithLiveApp(page, signUp, home, {
        host,
        executeQuery,
      })
      await seedApp(executeQuery, { slug: 'atelier-draft', ownerId: userId, url: host })
      await seedApp(executeQuery, { slug: 'atelier-bare', ownerId: userId, url: host })
      await seedLiveDeployment(executeQuery, {
        app: 'atelier-bare',
        ownerId: userId,
        url: host,
        seedFiles: [],
      })
      await seedApp(executeQuery, { slug: 'lumen-crm', ownerId: ANOTHER_ACCOUNT, url: host })
      const running: RunningCli[] = []
      const follow = (args: readonly string[]): RunningCli => {
        const cli = startCli('seed', [...args], { cwd: project.dir, env: seedEnv(home, project) })
        running.push(cli)
        return cli
      }
      let recorded = 0
      const nextRun = async () => {
        recorded += 1
        const runs = await waitForSeedRuns(executeQuery, recorded)
        return runs[recorded - 1]
      }
      try {
        await test.step('CLI-SEED-REMOTE-013: no sign-in, nothing sent', async () => {
          const result = await seedOnce(
            ['--app', APP_SLUG, '--host', host, '--yes'],
            unsignedHome,
            project
          )
          expect(result.exitCode).toBe(1)
          expect(`${result.stdout}${result.stderr}`).toContain('sovrium login')
          expect(await seedRunRows(executeQuery)).toEqual([])
        })

        await test.step('CLI-SEED-REMOTE-003: no terminal and no --yes, nothing sent', async () => {
          const result = await seedOnce(['--app', APP_SLUG], home, project)
          expect(result.exitCode).toBe(1)
          expect(`${result.stdout}${result.stderr}`).toContain('--yes')
          expect(await seedRunRows(executeQuery)).toEqual([])
        })

        await test.step('CLI-SEED-REMOTE-001: seed the hosted app, print the host report', async () => {
          const seed = follow(['--app', APP_SLUG, '--yes'])
          const run = await nextRun()
          expect(run).toMatchObject({
            app: APP_SLUG,
            deployment: deploymentId,
            mode: 'if-empty',
            created_by: userId,
          })
          await setSeedRun(executeQuery, run?.id ?? '', { status: 'running' })
          await seed.waitForOutput(/running/i)
          await setSeedRun(executeQuery, run?.id ?? '', { status: 'done', report: SEEDED_REPORT })
          const finished = await exitedWithin(seed, 30_000)
          expect(finished.exitCode).toBe(0)
          expect(finished.stdout).toContain('companies: created 2 records')
          expect(await exists(project.localDatabase)).toBe(false)
        })

        await test.step('CLI-SEED-REMOTE-011: --table and --today travel to the host', async () => {
          const seed = follow([
            '--app',
            APP_SLUG,
            '--table',
            'companies',
            '--today',
            '2026-10-12',
            '--yes',
          ])
          const run = await nextRun()
          expect(jsonColumn(run?.tables)).toEqual(['companies'])
          expect(run?.today).toBe('2026-10-12')
          await setSeedRun(executeQuery, run?.id ?? '', {
            status: 'done',
            report: {
              mode: 'if-empty',
              dryRun: false,
              tables: [
                { table: 'companies', outcome: 'skipped', created: 0, updated: 0, present: 2 },
              ],
              lines: ['companies: skipped (2 rows already present)'],
            },
          })
          expect((await exitedWithin(seed, 30_000)).stdout).toContain(
            'companies: skipped (2 rows already present)'
          )
        })

        await test.step('CLI-SEED-REMOTE-004: a dry run of a replace prints the plan of the host, unconfirmed', async () => {
          const seed = follow(['--app', APP_SLUG, '--mode', 'replace', '--dry-run'])
          const run = await nextRun()
          expect(Boolean(run?.dry_run)).toBe(true)
          await setSeedRun(executeQuery, run?.id ?? '', {
            status: 'done',
            report: {
              mode: 'replace',
              dryRun: true,
              tables: [
                { table: 'companies', outcome: 'seeded', created: 2, updated: 0 },
                { table: 'contacts', outcome: 'seeded', created: 1, updated: 0 },
              ],
              lines: [
                '[dry-run] companies: would create 2 records',
                '[dry-run] contacts: would create 1 records',
                '[dry-run] no changes written',
              ],
            },
          })
          const finished = await exitedWithin(seed, 30_000)
          expect(finished.exitCode).toBe(0)
          expect(finished.stdout).toContain('Dry run — nothing was written.')
        })

        await test.step('CLI-SEED-REMOTE-005: a replace needs --yes --confirm naming the app', async () => {
          const unconfirmed = await seedOnce(
            ['--app', APP_SLUG, '--mode', 'replace', '--yes'],
            home,
            project
          )
          expect(unconfirmed.exitCode).toBe(1)
          expect(`${unconfirmed.stdout}${unconfirmed.stderr}`).toContain(`--confirm ${APP_SLUG}`)
          const mistyped = await seedOnce(
            ['--app', APP_SLUG, '--mode', 'replace', '--yes', '--confirm', 'atelier-cms'],
            home,
            project
          )
          expect(mistyped.exitCode).toBe(1)
          expect(await seedRunRows(executeQuery)).toHaveLength(recorded)
        })

        await test.step('CLI-SEED-REMOTE-006: the replace prints the backup before the result', async () => {
          const seed = follow([
            '--app',
            APP_SLUG,
            '--mode',
            'replace',
            '--yes',
            '--confirm',
            APP_SLUG,
          ])
          const run = await nextRun()
          expect(run?.mode).toBe('replace')
          await setSeedRun(executeQuery, run?.id ?? '', {
            status: 'running',
            backupKey: 'seed-backups/atelier-crm/5.tar.gz',
          })
          await seed.waitForOutput(/Backup taken: seed-backups\/atelier-crm\/5\.tar\.gz/)
          await setSeedRun(executeQuery, run?.id ?? '', {
            status: 'done',
            backupKey: 'seed-backups/atelier-crm/5.tar.gz',
            report: { ...SEEDED_REPORT, mode: 'replace' },
          })
          const finished = await exitedWithin(seed, 30_000)
          expect(finished.exitCode).toBe(0)
          expect(finished.stdout.indexOf('companies: created 2 records')).toBeGreaterThan(
            finished.stdout.indexOf('Backup taken:')
          )
        })

        await test.step('CLI-SEED-REMOTE-007: an upsert refused on the host prints the seeder message', async () => {
          const seed = follow(['--app', APP_SLUG, '--mode', 'upsert', '--yes'])
          const run = await nextRun()
          await setSeedRun(executeQuery, run?.id ?? '', {
            status: 'failed',
            error: UPSERT_WITHOUT_MERGE_KEY,
          })
          const finished = await exitedWithin(seed, 30_000)
          expect(finished.exitCode).toBe(1)
          expect(`${finished.stdout}${finished.stderr}`).toContain('needs a merge key')
        })

        await test.step('CLI-SEED-REMOTE-015: --remote with no link is refused', async () => {
          const result = await seedOnce(['--remote', '--yes'], home, project)
          expect(result.exitCode).toBe(1)
          expect(`${result.stdout}${result.stderr}`).toContain('--app')
          expect(await seedRunRows(executeQuery)).toHaveLength(recorded)
          expect(await exists(project.localDatabase)).toBe(false)
        })

        await test.step('CLI-SEED-REMOTE-002: --remote in a linked project seeds its linked app', async () => {
          await mkdir(join(project.dir, '.sovrium'), { recursive: true })
          await writeFile(
            join(project.dir, '.sovrium', 'cloud.json'),
            `${JSON.stringify({ version: 1, host, app: APP_SLUG, linkedAt: '2026-10-09T16:20:00.000Z' })}\n`
          )
          const seed = follow(['--remote', '--yes'])
          const run = await nextRun()
          expect(run?.app).toBe(APP_SLUG)
          await setSeedRun(executeQuery, run?.id ?? '', { status: 'done', report: SEEDED_REPORT })
          expect((await exitedWithin(seed, 30_000)).exitCode).toBe(0)
          expect(await exists(project.localDatabase)).toBe(false)
        })

        await test.step('CLI-SEED-REMOTE-014: a plain seed in the linked project stays local', async () => {
          const local = await seedOnce([], home, project)
          expect(local.exitCode).toBe(0)
          expect(await localRows(project, 'companies')).toBe(2)
          expect(await seedRunRows(executeQuery)).toHaveLength(recorded)
          await rm(project.localDataDir, { recursive: true, force: true })
        })

        await test.step('CLI-SEED-REMOTE-008: an app never deployed is refused', async () => {
          const result = await seedOnce(['--app', 'atelier-draft', '--yes'], home, project)
          expect(result.exitCode).toBe(1)
          expect(`${result.stdout}${result.stderr}`).toContain(NO_LIVE_DEPLOYMENT_MESSAGE)
        })

        await test.step('CLI-SEED-REMOTE-009: a live bundle with no seed folder is refused', async () => {
          const result = await seedOnce(['--app', 'atelier-bare', '--yes'], home, project)
          expect(result.exitCode).toBe(1)
          expect(`${result.stdout}${result.stderr}`).toContain(NO_SEED_MESSAGE)
        })

        await test.step('CLI-SEED-REMOTE-010: another account app is refused naming the cloud', async () => {
          const result = await seedOnce(['--app', 'lumen-crm', '--yes'], home, project)
          expect(result.exitCode).toBe(1)
          expect(`${result.stdout}${result.stderr}`).toContain(
            `No app lumen-crm on your account at ${host}`
          )
          expect(await seedRunRows(executeQuery)).toHaveLength(recorded)
        })

        await test.step('CLI-SEED-REMOTE-012: a cloud with no seed intake says it cannot seed yet', async () => {
          await startServerWithSchema(cloudIntakeApp({ seedIntake: false }), {
            freshDatabase: true,
          })
          const olderHost = await originOf(page)
          const olderHome = await makeHome()
          try {
            await signInWithLiveApp(page, signUp, olderHome, { host: olderHost, executeQuery })
            const result = await seedOnce(['--app', APP_SLUG, '--yes'], olderHome, project)
            expect(result.exitCode).toBe(1)
            expect(`${result.stdout}${result.stderr}`).toContain('cannot seed hosted apps yet')
            expect(await exists(project.localDatabase)).toBe(false)
          } finally {
            await removeHome(olderHome)
          }
        })
      } finally {
        for (const cli of running) cli.kill()
        await removeHome(home)
        await removeHome(unsignedHome)
        await rm(project.dir, { recursive: true, force: true })
      }
    }
  )
})
