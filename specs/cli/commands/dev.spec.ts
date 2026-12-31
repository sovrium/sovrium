/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { spawn, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { test, expect } from '@playwright/test'
import { Pool } from 'pg'
import { writeBrowserStub, type BrowserStub } from '@/specs/cli/commands/fixtures/cloud-cli'
import { awaitCliServerReady } from '@/specs/fixtures/cli-server-readiness'
import { childBaseEnv } from '@/specs/fixtures/inprocess-env'
import { sovriumArgv } from '@/specs/fixtures/spawn-sovrium'
import { createEmptyDatabase, dropReleasedBaseline } from '@/specs/helpers/released-baseline'

/**
 * E2E Tests for `sovrium dev`
 *
 * User Story: US-CLI-COMMANDS-DEV
 * Source: docs/user-stories/as-developer/cli/commands/dev.md
 *
 * `sovrium dev` is the development loop in one command: it wipes and reseeds a
 * dedicated data directory (`.sovrium/dev/`), creates a predictable admin
 * account, boots the watcher, turns dev mode on (the panel showing that account
 * on every page), prints a block an AI agent can act on, and opens the sign-in
 * page in the browser. A second run while one is live attaches to it instead.
 *
 * Every run here is a REAL child process in a throwaway project directory, so
 * the data directory, the lock and the discovery of `app.yaml` are the
 * product's own — `startCliWithConfigFile` cannot stand in: it hard-codes the
 * `start` verb and forces its own lock and data dirs, which `dev` decides
 * itself. `spawnDev` blanks every variable that would decide them for it.
 *
 * The client always dials 127.0.0.1, never `localhost`: a peer worktree's server
 * on `[::1]` answers a `localhost` fetch. The printed URL may still say
 * `localhost`; the spec takes its PORT and dials IPv4.
 *
 * Test Organization:
 * 1. @spec tests - One per acceptance criterion (23 tests)
 * 2. @regression test - ONE consolidated workflow test
 */

// ============================================================================
// FIXTURES
// ============================================================================

/** An app with `auth`, two tables and a `/login` page — the shape `sovrium dev` is for. */
const CRM_APP = `name: crm
auth:
  allowSignUp: false
  defaultRole: member
  strategies:
    - type: emailAndPassword
tables:
  - id: 1
    name: contacts
    fields:
      - id: 1
        name: name
        type: single-line-text
        required: true
        unique: true
      - id: 2
        name: company
        type: single-line-text
    permissions:
      read: authenticated
      create:
        - admin
        - member
  - id: 2
    name: notes
    fields:
      - id: 1
        name: title
        type: single-line-text
        required: true
        unique: true
    permissions:
      read: authenticated
pages:
  - name: home
    path: /
    meta:
      title: Contacts
    components:
      - type: text
        element: h1
        content: Contacts
  - name: login
    path: /login
    meta:
      title: Sign in
    components:
      - type: form
        action:
          type: auth
          method: login
          strategy: email
          onSuccess:
            navigate: /
`

/** The `seed/` folder of the CRM: one sales rep, two contacts, one note. No password anywhere. */
const CRM_SEED: Readonly<Record<string, string>> = {
  'users.yaml': `users:
  - email: ines.moreau@crm.example
    name: Inès Moreau
    role: member
`,
  'contacts.yaml': `records:
  - key: alice
    fields:
      name: Alice Okonjo
      company: Acme Corporation
  - key: bruno
    fields:
      name: Bruno Lefèvre
      company: Globex Industries
`,
  'notes.yaml': `records:
  - key: kickoff
    fields:
      title: Kickoff call with Acme
`,
}

/** The CRM mid-edit: a field type that does not exist. Refused by validation. */
const BROKEN_CRM_APP = CRM_APP.replace(
  'name: company\n        type: single-line-text',
  'name: company\n        type: not-a-field-type'
)

/** A brochure site: no `auth`, no account to show, no `seed/`. */
const BROCHURE_APP = `name: brochure
pages:
  - name: home
    path: /
    meta:
      title: Orchard Bakery
    components:
      - type: text
        element: h1
        content: Orchard Bakery
`

/**
 * A design-system site in two languages: pages only, no form, no automation,
 * no auth. Nothing any sweep or hourly job could touch, and no `BASE_URL` in a
 * dev session (CLI-COMMANDS-DEV-027).
 */
const SITE_APP = `name: atelier-design-system
languages:
  default: en
  supported:
    - code: en
      locale: en-US
      label: English
      direction: ltr
    - code: fr
      locale: fr-FR
      label: Français
      direction: ltr
pages:
  - name: home
    path: /
    meta:
      title: Atelier design system
    components:
      - type: text
        element: h1
        content: Atelier design system
`

/** The account `sovrium dev` creates for an app named `crm`, and the one password every dev run uses. */
const DEV_EMAIL = 'admin@crm.local'
const DEV_PASSWORD = 'sovrium-dev-password'
/** The seeded rep from `seed/users.yaml`, who takes the same password. */
const SEEDED_REP = 'ines.moreau@crm.example'

/** Every boot here runs admin creation, a seed and a server from source. */
const DEV_BOOT_TIMEOUT_MS = 120_000

interface DevProject {
  /** The project directory, real path (macOS `/var` → `/private/var`). */
  readonly dir: string
  readonly configPath: string
  /** `<dir>/.sovrium/dev`, which `sovrium dev` owns. */
  readonly devDir: string
}

/** A throwaway project: `app.yaml`, and a `seed/` folder when one is given. */
const makeProject = async (
  config: string,
  seed?: Readonly<Record<string, string>>
): Promise<DevProject> => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'sovrium-dev-')))
  const configPath = join(dir, 'app.yaml')
  await writeFile(configPath, config, 'utf-8')
  if (seed !== undefined) {
    await mkdir(join(dir, 'seed'), { recursive: true })
    await Promise.all(
      Object.entries(seed).map(([name, body]) => writeFile(join(dir, 'seed', name), body, 'utf-8'))
    )
  }
  return { dir, configPath, devDir: join(dir, '.sovrium', 'dev') }
}

/**
 * The child's environment. Every variable that would decide the port, the lock,
 * the data dir, the database or dev mode for `sovrium dev` is blanked — empty is
 * the product's "unset", and an absent key would be re-read from a worktree's
 * `.env.local` by the `bun run` child. The bind is pinned to IPv4 loopback, and
 * `BROWSER=none` keeps a run on a developer's machine from opening real tabs.
 */
const devEnv = (extra: Readonly<Record<string, string>> = {}): Record<string, string> => ({
  ...childBaseEnv(),
  PORT: '',
  INVOCATION_ID: '',
  SOVRIUM_STRICT_PORT: '',
  SOVRIUM_LOCK_DIR: '',
  SOVRIUM_DATA_DIR: '',
  SOVRIUM_PROJECT_DIR: '',
  SOVRIUM_CONFIG_FILE: '',
  APP_SCHEMA: '',
  APP_SCHEMA_FILE: '',
  DATABASE_URL: '',
  BASE_URL: '',
  SOVRIUM_BASE_URL: '',
  AUTH_ADMIN_EMAIL: '',
  AUTH_ADMIN_PASSWORD: '',
  SOVRIUM_SEED_PASSWORD: '',
  SOVRIUM_DEV_MODE: '',
  SOVRIUM_DEV_NAME: '',
  SOVRIUM_DEV_URL: '',
  SOVRIUM_DEV_EMAIL: '',
  SOVRIUM_DEV_PASSWORD: '',
  SOVRIUM_BIND_HOST: '127.0.0.1',
  HOSTNAME: '',
  BROWSER: 'none',
  ...(process.env.TEST_PRECOMPILED_CSS_PATH !== undefined && {
    SOVRIUM_CSS_FILE: process.env.TEST_PRECOMPILED_CSS_PATH,
  }),
  ...extra,
})

interface SpawnedCli {
  readonly child: ChildProcess
  /** stdout and stderr so far, interleaved as received. */
  readonly output: () => string
  /** Resolves with the exit code once the child has exited. */
  readonly exited: Promise<number | null>
}

/** Spawn `sovrium <args>` in `cwd` with {@link devEnv}. */
const spawnCli = (
  cwd: string,
  args: readonly string[],
  env: Readonly<Record<string, string>> = {}
): SpawnedCli => {
  const child = spawn(...sovriumArgv(args), { cwd, env: devEnv(env), stdio: 'pipe' })
  const chunks: string[] = []
  child.stdout?.on('data', (data: Buffer) => chunks.push(data.toString()))
  child.stderr?.on('data', (data: Buffer) => chunks.push(data.toString()))
  const exited = new Promise<number | null>((resolve) => {
    child.once('exit', (code) => resolve(code))
  })
  return { child, output: () => chunks.join(''), exited }
}

/** Every child a test started, killed in `afterEach` whatever the test did. */
const liveChildren = new Set<ChildProcess>()

interface DevSession extends SpawnedCli {
  /** The port the `→ App:` row names. */
  readonly port: number
  /** `http://127.0.0.1:<port>` — what the client dials. */
  readonly origin: string
  /** Send SIGTERM and wait for the exit. */
  readonly stop: () => Promise<number | null>
}

/**
 * The `Data` row of a fresh session whose admin was created and whose seed
 * loaded. Its tail (`: 3 records in 0.4s`, CLI-COMMANDS-DEV-024) is a reading
 * that changes every run, so a criterion about the fresh state matches the
 * row's start and leaves the cost to the criterion that owns it.
 */
const freshSeededDataRow = (devDir: string): RegExp =>
  new RegExp(
    `^${devDir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\(fresh: admin created, seed loaded(: [^)]*)?\\)$`
  )

/** The value of one printed `→ <label>: …` (or `⚠ …`) row, or undefined. */
const rowOf = (output: string, label: string): string | undefined =>
  output
    .split('\n')
    .find((line) => line.includes(`${label}:`))
    ?.split(`${label}:`)
    .slice(1)
    .join(`${label}:`)
    .trim()

/** Wait until `predicate(output)` holds, or fail with the output. */
const waitForOutput = async (
  cli: SpawnedCli,
  predicate: (output: string) => boolean,
  timeoutMs: number
): Promise<void> => {
  const deadline = Date.now() + timeoutMs
  while (!predicate(cli.output())) {
    if (cli.child.exitCode !== null || Date.now() > deadline) {
      throw new Error(`sovrium dev never printed what was awaited. Output:\n${cli.output()}`)
    }
    await new Promise((wake) => setTimeout(wake, 100))
  }
}

/**
 * `sovrium dev` in `project.dir`, held until it serves AND has printed its
 * session block (the block comes after the server is up).
 */
const spawnDev = async (
  project: DevProject,
  args: readonly string[] = [],
  env: Readonly<Record<string, string>> = {}
): Promise<DevSession> => {
  const cli = spawnCli(project.dir, ['dev', ...args], env)
  liveChildren.add(cli.child)
  await awaitCliServerReady({
    child: cli.child,
    output: cli.output,
    host: '127.0.0.1',
    timeoutMs: DEV_BOOT_TIMEOUT_MS,
  })
  await waitForOutput(cli, (output) => output.includes('Dev session:'), DEV_BOOT_TIMEOUT_MS)
  const app = rowOf(cli.output(), '→ App')
  if (app === undefined) throw new Error(`No "→ App:" row. Output:\n${cli.output()}`)
  const port = Number(new URL(app.split(' ')[0] ?? app).port)
  return {
    ...cli,
    port,
    origin: `http://127.0.0.1:${String(port)}`,
    stop: async () => {
      cli.child.kill('SIGTERM')
      return cli.exited
    },
  }
}

/** `sovrium <args>` in `cwd`, to its exit. */
const runCli = async (
  cwd: string,
  args: readonly string[],
  env: Readonly<Record<string, string>> = {}
): Promise<{ readonly exitCode: number | null; readonly output: string }> => {
  const cli = spawnCli(cwd, args, env)
  liveChildren.add(cli.child)
  const timer = setTimeout(() => cli.child.kill('SIGKILL'), DEV_BOOT_TIMEOUT_MS)
  const exitCode = await cli.exited
  clearTimeout(timer)
  return { exitCode, output: cli.output() }
}

/** `GET /api/health` status on 127.0.0.1, or 0 when nothing answers. */
const healthOf = async (origin: string): Promise<number> => {
  try {
    return (await fetch(`${origin}/api/health`, { signal: AbortSignal.timeout(3000) })).status
  } catch {
    return 0
  }
}

/** Sign in with an email and password; the session cookie, or the failing status. */
const signIn = async (
  origin: string,
  email: string,
  password: string,
  pageOrigin: string = origin
): Promise<{ readonly status: number; readonly cookie: string | undefined }> => {
  const response = await fetch(`${origin}/api/auth/sign-in/email`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: pageOrigin },
    body: JSON.stringify({ email, password }),
  })
  const cookie = response.headers
    .getSetCookie()
    .map((line) => line.split(';')[0])
    .join('; ')
  return { status: response.status, cookie: cookie === '' ? undefined : cookie }
}

/** The names of the contacts the signed-in caller can read. */
const contactNames = async (origin: string, cookie: string): Promise<readonly string[]> => {
  const response = await fetch(`${origin}/api/tables/contacts/records`, {
    headers: { Cookie: cookie },
  })
  expect(response.status).toBe(200)
  const body = (await response.json()) as {
    readonly records: ReadonlyArray<{ readonly fields: { readonly name?: string } }>
  }
  return body.records.map((record) => record.fields.name ?? '')
}

/**
 * How many tables `databaseUrl` holds outside PostgreSQL's own schemas. A dev
 * session that refused before touching the database leaves it at 0: no
 * migration ran, so no account table exists, let alone an account.
 */
const tableCount = async (databaseUrl: string): Promise<number> => {
  const pool = new Pool({ connectionString: databaseUrl })
  try {
    const result = await pool.query<{ readonly count: string }>(
      `SELECT count(*)::text AS count FROM information_schema.tables
       WHERE table_schema NOT IN ('pg_catalog', 'information_schema')`
    )
    return Number(result.rows[0]?.count ?? '0')
  } finally {
    await pool.end()
  }
}

/** Add a contact through the records API, as the signed-in caller. */
const createContact = async (origin: string, cookie: string, name: string): Promise<void> => {
  const response = await fetch(`${origin}/api/tables/contacts/records`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie, Origin: origin },
    body: JSON.stringify({ fields: { name, company: 'Initech' } }),
  })
  expect(response.status).toBe(201)
}

/** The first `<button>` tag carrying `data-testid="dev-notice-prefill"`, or undefined. */
const prefillTagOf = (html: string): string | undefined =>
  html.match(/<button[^>]*data-testid="dev-notice-prefill"[^>]*>/)?.[0]

/** A content hash of every file under `dir`, keyed by relative path. */
const snapshotTree = async (dir: string): Promise<Record<string, string>> => {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true })
  const files = entries.filter((entry) => entry.isFile())
  const pairs = await Promise.all(
    files.map(async (entry) => {
      const path = join(entry.parentPath, entry.name)
      const digest = createHash('sha256')
        .update(await readFile(path))
        .digest('hex')
      return [relative(dir, path), digest] as const
    })
  )
  return Object.fromEntries(pairs.toSorted(([a], [b]) => a.localeCompare(b)))
}

/** Whether a path exists. */
const exists = async (path: string): Promise<boolean> =>
  stat(path).then(
    () => true,
    () => false
  )

/** Whether a process with `pid` exists (signal 0 sends nothing). */
const isAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/** A loopback port that was free a moment ago, and that nothing listens on now. */
const freePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const probe = createServer()
    probe.once('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address()
      const port = typeof address === 'object' && address !== null ? address.port : 0
      probe.close(() => resolve(port))
    })
  })

/** The `seq` of the dev session's `status.json`. */
const statusSeq = async (project: DevProject): Promise<number> => {
  const document = JSON.parse(await readFile(join(project.devDir, 'status.json'), 'utf-8')) as {
    readonly seq: number
  }
  return document.seq
}

const projects: DevProject[] = []

/** A project removed in `afterEach`. */
const project = async (
  config: string,
  seed?: Readonly<Record<string, string>>
): Promise<DevProject> => {
  const created = await makeProject(config, seed)
  projects.push(created)
  return created
}

test.afterEach(async () => {
  for (const child of liveChildren) {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
  }
  liveChildren.clear()
  await Promise.all(projects.splice(0).map((p) => rm(p.dir, { recursive: true, force: true })))
})

// ============================================================================
// SPECIFICATION TESTS (@spec)
// ============================================================================

test.describe('US-CLI-COMMANDS-DEV: sovrium dev', () => {
  test(
    'CLI-COMMANDS-DEV-001: should boot the app with the watcher on, its lock in .sovrium/dev/',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(240_000)
      // GIVEN: a project with an app.yaml and a seed/ folder, nothing running
      const crm = await project(CRM_APP, CRM_SEED)

      // WHEN: the developer runs `sovrium dev` in it, with no argument
      const dev = await spawnDev(crm)

      // THEN: the app answers on the printed port
      expect(await healthOf(dev.origin)).toBe(200)

      // THEN: the watcher is on, on the discovered config
      expect(dev.output()).toContain(`Watching ${crm.configPath}`)

      // THEN: the server's lock sits in the dev data dir, not in the project's own .sovrium/
      expect(await exists(join(crm.devDir, 'lock'))).toBe(true)
      expect(await exists(join(crm.dir, '.sovrium', 'lock'))).toBe(false)
    }
  )

  test(
    'CLI-COMMANDS-DEV-002: should print the session block and publish status.json as serving',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(240_000)
      // GIVEN: a CRM project with auth and seed data
      const crm = await project(CRM_APP, CRM_SEED)

      // WHEN: `sovrium dev` has booted
      const dev = await spawnDev(crm)
      const output = dev.output()

      // THEN: the block names the session and how to end it
      expect(output).toMatch(/✓ Dev session: crm — Ctrl-C stops it/)

      // THEN: it names where the app and the console answer, on the same port
      expect(rowOf(output, '→ App')).toMatch(new RegExp(`^http://[^\\s/]+:${String(dev.port)}`))
      expect(rowOf(output, '→ Admin')).toMatch(
        new RegExp(`^http://[^\\s/]+:${String(dev.port)}/_admin`)
      )

      // THEN: it names the config and the status file by absolute path
      expect(rowOf(output, '→ Config')).toBe(crm.configPath)
      expect(rowOf(output, '→ Status')).toBe(join(crm.devDir, 'status.json'))

      // THEN: the next step names the status file and the config MCP's status tool
      const next = rowOf(output, '→ Next') ?? ''
      expect(next).toContain('status.json')
      expect(next).toContain('crm_config_status')

      // THEN: the status file says the instance serves
      const status = JSON.parse(await readFile(join(crm.devDir, 'status.json'), 'utf-8')) as {
        readonly state: string
      }
      expect(status.state).toBe('serving')
    }
  )

  test(
    'CLI-COMMANDS-DEV-003: should attach to a live session instead of booting a second one, leaving its data in place',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(240_000)
      // GIVEN: a live `sovrium dev`, with a file of the developer's in its data dir
      const crm = await project(CRM_APP, CRM_SEED)
      const first = await spawnDev(crm)
      const marker = join(crm.devDir, 'notes-to-self.txt')
      await writeFile(marker, 'keep me', 'utf-8')
      const databaseInode = (await stat(join(crm.devDir, 'database.db'))).ino

      // WHEN: `sovrium dev` runs again in the same project
      const second = await runCli(crm.dir, ['dev'])

      // THEN: it exits 0 at once, naming the instance already serving
      expect(second.exitCode).toBe(0)
      expect(second.output).toMatch(/✓ Already serving this project \(PID \d+\)/)

      // THEN: it prints the same URL and repeats the sign-in pair
      expect(rowOf(second.output, '→ App')).toBe(rowOf(first.output(), '→ App'))
      expect(rowOf(second.output, '→ Sign in')).toBe(`${DEV_EMAIL} / ${DEV_PASSWORD}`)

      // THEN: it says the data was kept and how to get a fresh state
      expect(second.output).toMatch(/⚠ Data kept/)

      // THEN: the first instance still serves, on the same database file
      expect(await healthOf(first.origin)).toBe(200)
      expect(await readFile(marker, 'utf-8')).toBe('keep me')
      expect((await stat(join(crm.devDir, 'database.db'))).ino).toBe(databaseInode)
    }
  )

  test(
    'CLI-COMMANDS-DEV-004: should treat a dev lock left by a dead process as stale and boot',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(240_000)
      // GIVEN: a project whose dev data dir holds the lock of a process that died
      const crm = await project(CRM_APP, CRM_SEED)
      await mkdir(crm.devDir, { recursive: true })
      await writeFile(
        join(crm.devDir, 'lock'),
        JSON.stringify({
          pid: 2_147_480_000,
          port: 3999,
          configHash: 'stale',
          configPath: crm.configPath,
        }),
        'utf-8'
      )

      // WHEN: the developer runs `sovrium dev`
      const dev = await spawnDev(crm)

      // THEN: it boots a new session rather than reporting the dead one as serving
      expect(dev.output()).toContain('Dev session:')
      expect(dev.output()).not.toContain('Already serving')
      expect(await healthOf(dev.origin)).toBe(200)

      // THEN: the lock now names the live process, not the dead one
      const lock = JSON.parse(await readFile(join(crm.devDir, 'lock'), 'utf-8')) as {
        readonly pid: number
      }
      expect(lock.pid).not.toBe(2_147_480_000)
    }
  )

  test(
    'CLI-COMMANDS-DEV-026: should treat a dev lock whose process is alive but no longer serves as stale and boot',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(240_000)
      // GIVEN: a process that is alive but serves nothing — what a half-exited
      // dev session (closed terminal, `ps` state E) or a recycled pid looks like
      // to `kill(pid, 0)`. A Bun process, so a check on the program's name cannot
      // tell it from a real session either.
      const bystander = spawn('bun', ['-e', 'setInterval(() => {}, 1 << 30)'], { stdio: 'ignore' })
      liveChildren.add(bystander)
      const bystanderPid = bystander.pid ?? 0
      expect(bystanderPid).toBeGreaterThan(0)
      const deadPort = await freePort()

      // GIVEN: a project whose dev data dir names that process as serving on a
      // port nobody listens on, its lock and status.json left from a day before
      const crm = await project(CRM_APP, CRM_SEED)
      await mkdir(crm.devDir, { recursive: true })
      await writeFile(
        join(crm.devDir, 'lock'),
        JSON.stringify({
          pid: bystanderPid,
          port: deadPort,
          configHash: 'abandoned',
          configPath: crm.configPath,
        }),
        'utf-8'
      )
      await writeFile(
        join(crm.devDir, 'status.json'),
        JSON.stringify({
          seq: 1,
          state: 'serving',
          pid: bystanderPid,
          port: deadPort,
          configHash: 'abandoned',
          configPath: crm.configPath,
          updatedAt: new Date(Date.now() - 86_400_000).toISOString(),
        }),
        'utf-8'
      )
      // The setup itself: the pid exists, its port does not answer.
      expect(isAlive(bystanderPid)).toBe(true)
      expect(await healthOf(`http://127.0.0.1:${String(deadPort)}`)).toBe(0)

      // WHEN: the developer runs `sovrium dev`
      const dev = await spawnDev(crm)

      // THEN: it boots a new session rather than reporting the silent one as serving
      expect(dev.output()).toContain('Dev session:')
      expect(dev.output()).not.toContain('Already serving')
      expect(await healthOf(dev.origin)).toBe(200)

      // THEN: the lock and status.json now name the new session, which serves
      const lock = JSON.parse(await readFile(join(crm.devDir, 'lock'), 'utf-8')) as {
        readonly pid: number
        readonly port?: number
      }
      expect(lock.pid).not.toBe(bystanderPid)
      expect(lock.port).toBe(dev.port)
      const status = JSON.parse(await readFile(join(crm.devDir, 'status.json'), 'utf-8')) as {
        readonly pid: number
        readonly state: string
      }
      expect(status.pid).toBe(lock.pid)
      expect(status.state).toBe('serving')

      // THEN: the process the stale lock named was left alone: nothing was signalled
      expect(isAlive(bystanderPid)).toBe(true)

      await dev.stop()
    }
  )

  test(
    'CLI-COMMANDS-DEV-005: should reload on a saved edit and advance the status seq',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(240_000)
      // GIVEN: a live dev session serving the "Contacts" home page
      const crm = await project(CRM_APP, CRM_SEED)
      const dev = await spawnDev(crm)
      const seqBefore = await statusSeq(crm)
      expect(await (await fetch(`${dev.origin}/`)).text()).toContain('Contacts')

      // WHEN: the developer (or an agent) saves an edit to app.yaml
      await writeFile(crm.configPath, CRM_APP.replace('content: Contacts', 'content: Clients'))

      // THEN: the watcher reloads the server
      await waitForOutput(dev, (output) => output.includes('[watch] Server reloaded'), 60_000)

      // THEN: status.json advanced its seq, which is what an agent polls
      await expect.poll(() => statusSeq(crm), { timeout: 30_000 }).toBeGreaterThan(seqBefore)

      // THEN: the edit is served
      expect(await (await fetch(`${dev.origin}/`)).text()).toContain('Clients')
    }
  )

  test(
    'CLI-COMMANDS-DEV-006: should open the sign-in page in the browser by default, and say why it did not',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(360_000)
      // GIVEN: a CRM project with a /login page, and a stand-in for the browser
      const crm = await project(CRM_APP, CRM_SEED)
      const browserHome = await mkdtemp(join(tmpdir(), 'sovrium-dev-browser-'))
      try {
        const browser: BrowserStub = await writeBrowserStub(browserHome)

        // WHEN: `sovrium dev` boots with nothing said about the browser
        const opened = await spawnDev(crm, [], browser.env)

        // THEN: the browser was asked to open the app's sign-in page, on the served port
        const url = new URL(await browser.waitForOpenedUrl())
        expect(url.pathname).toBe('/login')
        expect(Number(url.port)).toBe(opened.port)
        expect(rowOf(opened.output(), '→ Open')).toMatch(/\/login \(opened\)$/)
        await opened.stop()

        // WHEN: it boots with --no-open
        const notOpened = await spawnDev(crm, ['--no-open'], browser.env)

        // THEN: nothing more was opened, and the row says why
        expect(await browser.openedUrls()).toHaveLength(1)
        expect(rowOf(notOpened.output(), '→ Open')).toMatch(/\/login \(not opened: --no-open\)$/)
        await notOpened.stop()

        // WHEN: it boots where no browser can open (BROWSER=none)
        const headless = await spawnDev(crm, [], { BROWSER: 'none' })

        // THEN: the row prints the URL and says it is headless
        expect(rowOf(headless.output(), '→ Open')).toMatch(/\/login \(not opened: headless\)$/)
      } finally {
        await rm(browserHome, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-DEV-007: should answer --help with its usage and create nothing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a project nothing has run in
      const crm = await project(CRM_APP, CRM_SEED)

      // WHEN: the developer asks for help
      const { exitCode, output } = await runCli(crm.dir, ['dev', '--help'])

      // THEN: it prints the usage, names the opt-out flag, and exits 0
      expect(exitCode).toBe(0)
      expect(output).toContain('Usage: sovrium dev')
      expect(output).toContain('--no-open')

      // THEN: no data dir, no lock — nothing was wiped, created or booted
      expect(await exists(join(crm.dir, '.sovrium'))).toBe(false)
    }
  )

  test(
    'CLI-COMMANDS-DEV-008: should stop on SIGTERM and on stop pointed at the dev data dir, while plain stop finds nothing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(360_000)
      // GIVEN: a live dev session
      const crm = await project(CRM_APP, CRM_SEED)
      const viaSignal = await spawnDev(crm)

      // WHEN: it receives SIGTERM (what Ctrl-C's terminal and a supervisor send)
      const signalExit = await viaSignal.stop()

      // THEN: it exits cleanly, stops answering, and releases its lock
      expect(signalExit).toBe(0)
      expect(await healthOf(viaSignal.origin)).toBe(0)
      expect(await exists(join(crm.devDir, 'lock'))).toBe(false)

      // GIVEN: a new dev session
      const viaStop = await spawnDev(crm)

      // WHEN: plain `sovrium stop` runs in the project
      const plain = await runCli(crm.dir, ['stop'])

      // THEN: it reads the project's own .sovrium/ and finds nothing running
      expect(plain.output).toContain('No server is running.')
      expect(await healthOf(viaStop.origin)).toBe(200)

      // WHEN: `stop` runs pointed at the dev data dir
      const pointed = await runCli(crm.dir, ['stop'], { SOVRIUM_DATA_DIR: '.sovrium/dev' })

      // THEN: the dev session stops
      expect(pointed.exitCode).toBe(0)
      expect(await viaStop.exited).not.toBeNull()
      expect(await healthOf(viaStop.origin)).toBe(0)
    }
  )

  test(
    'CLI-COMMANDS-DEV-009: should boot an app without auth with no account, no sign-in row and a panel without credentials',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(240_000)
      // GIVEN: a brochure site — no auth, so no account to create or show
      const brochure = await project(BROCHURE_APP)

      // WHEN: `sovrium dev` boots it
      const dev = await spawnDev(brochure)
      const output = dev.output()

      // THEN: it serves, and the block has no sign-in and no admin row
      expect(await healthOf(dev.origin)).toBe(200)
      expect(output).toContain('Dev session: brochure')
      expect(rowOf(output, '→ Sign in')).toBeUndefined()
      expect(rowOf(output, '→ Admin')).toBeUndefined()
      expect(rowOf(output, '→ Data')).not.toContain('admin created')

      // THEN: the dev panel shows on the home page, without a credentials block
      const html = await (await fetch(`${dev.origin}/`)).text()
      expect(html).toContain('data-testid="dev-notice"')
      expect(html).not.toContain('data-testid="dev-notice-credentials"')

      // THEN: the open URL is the home page, since there is no sign-in page
      expect(rowOf(output, '→ Open')).toMatch(/:\d+\/? \(not opened: headless\)$/)
    }
  )

  test(
    'CLI-COMMANDS-DEV-010: should start every run from a fresh dev data dir and never touch the project .sovrium/',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(360_000)
      // GIVEN: a first dev session in which the developer added a contact and
      // left a file in the dev data dir
      const crm = await project(CRM_APP, CRM_SEED)
      const first = await spawnDev(crm)
      const admin = await signIn(first.origin, DEV_EMAIL, DEV_PASSWORD)
      expect(admin.status).toBe(200)
      await createContact(first.origin, admin.cookie ?? '', 'Zoé Marchand')
      await writeFile(join(crm.devDir, 'scratch.txt'), 'from run 1', 'utf-8')
      await first.stop()

      // WHEN: the developer runs `sovrium dev` again
      const second = await spawnDev(crm)

      // THEN: the file is gone and the data is the seed again — the added
      // contact is not there, the seeded ones are
      expect(await exists(join(crm.devDir, 'scratch.txt'))).toBe(false)
      const again = await signIn(second.origin, DEV_EMAIL, DEV_PASSWORD)
      const names = await contactNames(second.origin, again.cookie ?? '')
      expect(names).toContain('Alice Okonjo')
      expect(names).not.toContain('Zoé Marchand')
      expect(rowOf(second.output(), '→ Data')).toMatch(freshSeededDataRow(crm.devDir))

      // THEN: the project's own .sovrium/ holds no lock and no database of its own
      expect(await exists(join(crm.dir, '.sovrium', 'lock'))).toBe(false)
      expect(await exists(join(crm.dir, '.sovrium', 'database.db'))).toBe(false)
    }
  )

  test(
    'CLI-COMMANDS-DEV-011: should sign in with the printed pair, and give every seeded account the same password',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(240_000)
      // GIVEN: a dev session on the CRM, whose seed/users.yaml holds a rep with no password
      const crm = await project(CRM_APP, CRM_SEED)
      const dev = await spawnDev(crm)

      // WHEN: a client signs in with the pair the block printed
      const [email, password] = (rowOf(dev.output(), '→ Sign in') ?? '').split(' / ')
      expect(email).toBe(DEV_EMAIL)
      expect(password).toBe(DEV_PASSWORD)
      const admin = await signIn(dev.origin, email ?? '', password ?? '')

      // THEN: it is signed in, with a session cookie
      expect(admin.status).toBe(200)
      expect(admin.cookie).toBeDefined()

      // THEN: the seeded rep signs in with the same password
      const rep = await signIn(dev.origin, SEEDED_REP, DEV_PASSWORD)
      expect(rep.status).toBe(200)
    }
  )

  test(
    'CLI-COMMANDS-DEV-012: should show the printed account on the sign-in page, ready to prefill',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(240_000)
      // GIVEN: a dev session on the CRM
      const crm = await project(CRM_APP, CRM_SEED)
      const dev = await spawnDev(crm)

      // WHEN: a browser (an agent's, or a person's) loads the sign-in page
      const html = await (await fetch(`${dev.origin}/login`)).text()

      // THEN: the dev panel carries the prefill button holding the printed pair
      const prefill = prefillTagOf(html)
      expect(prefill).toBeDefined()
      expect(prefill).toContain(`data-dev-email="${DEV_EMAIL}"`)
      expect(prefill).toContain(`data-dev-password="${DEV_PASSWORD}"`)
    }
  )

  test(
    'CLI-COMMANDS-DEV-013: should boot without a seed/ folder and say so, the dev admin still created',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(240_000)
      // GIVEN: the CRM config with no seed/ folder beside it
      const crm = await project(CRM_APP)

      // WHEN: `sovrium dev` boots it
      const dev = await spawnDev(crm)

      // THEN: the Data row says there was nothing to load
      expect(rowOf(dev.output(), '→ Data')).toBe(`${crm.devDir} (fresh: no seed/ folder)`)

      // THEN: it serves, and the dev admin signs in
      expect(await healthOf(dev.origin)).toBe(200)
      expect((await signIn(dev.origin, DEV_EMAIL, DEV_PASSWORD)).status).toBe(200)
    }
  )

  test(
    'CLI-COMMANDS-DEV-014: should boot beside a live sovrium start on another port and its own database',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(360_000)
      // GIVEN: the project already served by a plain `sovrium start`, holding .sovrium/lock
      const crm = await project(CRM_APP, CRM_SEED)
      const start = spawnCli(crm.dir, ['start'])
      liveChildren.add(start.child)
      const startPort = await awaitCliServerReady({
        child: start.child,
        output: start.output,
        host: '127.0.0.1',
        timeoutMs: DEV_BOOT_TIMEOUT_MS,
      })
      expect(await exists(join(crm.dir, '.sovrium', 'lock'))).toBe(true)

      // WHEN: the developer runs `sovrium dev` in the same project
      const dev = await spawnDev(crm)

      // THEN: dev serves on another port, and says the other instance exists
      expect(dev.port).not.toBe(startPort)
      const also = rowOf(dev.output(), '→ Also serving') ?? ''
      expect(also).toContain(`port ${String(startPort)}`)
      expect(also).toContain('a separate database')

      // THEN: both answer
      expect(await healthOf(dev.origin)).toBe(200)
      expect(await healthOf(`http://127.0.0.1:${String(startPort)}`)).toBe(200)
    }
  )

  test(
    'CLI-COMMANDS-DEV-015: should refuse a DATABASE_URL database without --external-database, before creating anything in it',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(240_000)
      // GIVEN: the CRM, and a project whose .env points at a database that is
      // not the disposable one under .sovrium/dev/ (a production one, say)
      const databaseUrl = await createEmptyDatabase()
      const crm = await project(CRM_APP, CRM_SEED)
      try {
        // WHEN: `sovrium dev` runs without saying the database is meant
        const refused = await runCli(crm.dir, ['dev'], { DATABASE_URL: databaseUrl })

        // THEN: it exits 1, naming DATABASE_URL and the flag that accepts it
        expect(refused.exitCode).toBe(1)
        expect(refused.output).toContain('DATABASE_URL')
        expect(refused.output).toContain('--external-database')

        // THEN: it never printed the dev password nor offered a sign-in pair
        expect(refused.output).not.toContain(DEV_PASSWORD)
        expect(rowOf(refused.output, '→ Sign in')).toBeUndefined()

        // THEN: the database is exactly as it was: no table, so no account
        expect(await tableCount(databaseUrl)).toBe(0)
      } finally {
        await dropReleasedBaseline(databaseUrl)
      }
    }
  )

  test(
    'CLI-COMMANDS-DEV-016: should refuse an invalid config before touching the previous dev data',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(240_000)
      // GIVEN: a dev data dir left by a finished session
      const crm = await project(CRM_APP, CRM_SEED)
      const first = await spawnDev(crm)
      await first.stop()
      const before = await snapshotTree(crm.devDir)

      // WHEN: the config is broken mid-edit and `sovrium dev` runs
      await writeFile(crm.configPath, BROKEN_CRM_APP, 'utf-8')
      const refused = await runCli(crm.dir, ['dev'])

      // THEN: it exits 1 with the validation refusal
      expect(refused.exitCode).toBe(1)
      expect(refused.output).toContain('not-a-field-type')

      // THEN: the previous dev data is byte-identical — an invalid config never wipes it
      expect(await snapshotTree(crm.devDir)).toEqual(before)
    }
  )

  test(
    'CLI-COMMANDS-DEV-017: should use an ambient SOVRIUM_DEV_PASSWORD as the printed and working password',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(240_000)
      // GIVEN: a project that pins its own dev password (a `.env.local` line, say)
      const crm = await project(CRM_APP, CRM_SEED)
      const pinned = 'Orchard-Lantern-58'

      // WHEN: `sovrium dev` boots with it in the environment
      const dev = await spawnDev(crm, [], { SOVRIUM_DEV_PASSWORD: pinned })

      // THEN: the block prints that password
      expect(rowOf(dev.output(), '→ Sign in')).toBe(`${DEV_EMAIL} / ${pinned}`)

      // THEN: it signs in, for the dev admin and the seeded rep alike; the default does not
      expect((await signIn(dev.origin, DEV_EMAIL, pinned)).status).toBe(200)
      expect((await signIn(dev.origin, SEEDED_REP, pinned)).status).toBe(200)
      expect((await signIn(dev.origin, DEV_EMAIL, DEV_PASSWORD)).status).not.toBe(200)
    }
  )

  test(
    'CLI-COMMANDS-DEV-018: should set every SOVRIUM_DEV_* variable for the panel, an ambient value winning key by key',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(360_000)
      // GIVEN: a CRM project, nothing about dev mode in the environment
      const crm = await project(CRM_APP, CRM_SEED)

      // WHEN: `sovrium dev` boots
      const prefilled = await spawnDev(crm)
      const html = await (await fetch(`${prefilled.origin}/`)).text()

      // THEN: the panel is on, titled with the app's name, linking to the public manual
      expect(html).toContain('data-testid="dev-notice"')
      expect(html).toContain('crm — development')
      const href =
        html.match(/data-testid="dev-notice-cta"[^>]*href="([^"]+)"/)?.[1] ??
        html.match(/href="([^"]+)"[^>]*data-testid="dev-notice-cta"/)?.[1]
      expect(href).toMatch(/^https:\/\/sovrium\.com\//)
      await prefilled.stop()

      // WHEN: it boots with the project's own name and link in the environment
      const pinned = await spawnDev(crm, [], {
        SOVRIUM_DEV_NAME: 'Kestrel CRM',
        SOVRIUM_DEV_URL: 'https://intranet.kestrel.example/dev-guide',
      })
      const pinnedHtml = await (await fetch(`${pinned.origin}/`)).text()

      // THEN: those win, and the email still comes from the dev session
      expect(pinnedHtml).toContain('Kestrel CRM — development')
      expect(pinnedHtml).toContain('https://intranet.kestrel.example/dev-guide')
      expect(pinnedHtml).toContain(DEV_EMAIL)
    }
  )

  test(
    'CLI-COMMANDS-DEV-019: should refuse --external-database without SOVRIUM_DEV_PASSWORD, so the known default password never reaches that database',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(240_000)
      // GIVEN: the CRM pointed at an external database the developer means to use
      const databaseUrl = await createEmptyDatabase()
      const crm = await project(CRM_APP, CRM_SEED)
      try {
        // WHEN: `sovrium dev --external-database` runs with no password of their own
        const refused = await runCli(crm.dir, ['dev', '--external-database'], {
          DATABASE_URL: databaseUrl,
        })

        // THEN: it exits 1, naming the variable to set
        expect(refused.exitCode).toBe(1)
        expect(refused.output).toContain('SOVRIUM_DEV_PASSWORD')
        expect(refused.output).not.toContain(DEV_PASSWORD)

        // THEN: nothing was created in the database
        expect(await tableCount(databaseUrl)).toBe(0)
      } finally {
        await dropReleasedBaseline(databaseUrl)
      }
    }
  )

  test(
    'CLI-COMMANDS-DEV-020: with --external-database and SOVRIUM_DEV_PASSWORD, should keep the database, seed only its empty tables, and give the dev accounts that password only',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(360_000)
      // GIVEN: the CRM pointed at a Postgres database. An in-memory SQLite URL
      // cannot stand in: `admin create` and `seed` run as their own processes,
      // and each would get a database of its own that the server never sees.
      const databaseUrl = await createEmptyDatabase()
      const crm = await project(CRM_APP, CRM_SEED)
      const chosen = 'Harbour-Quill-2741'
      const env = { DATABASE_URL: databaseUrl, SOVRIUM_DEV_PASSWORD: chosen }
      try {
        // AND: a first session filled it, then the developer added a contact
        // and emptied the notes table
        const first = await spawnDev(crm, ['--external-database'], env)
        const firstAdmin = await signIn(first.origin, DEV_EMAIL, chosen)
        expect(firstAdmin.status).toBe(200)
        await createContact(first.origin, firstAdmin.cookie ?? '', 'Zoé Marchand')
        await first.stop()
        const pool = new Pool({ connectionString: databaseUrl })
        try {
          await pool.query('DELETE FROM notes')
        } finally {
          await pool.end()
        }

        // WHEN: `sovrium dev --external-database` runs again on the same database
        const dev = await spawnDev(crm, ['--external-database'], env)
        const output = dev.output()

        // THEN: the Data row says the database was kept, and a warning says how to reset it
        expect(rowOf(output, '→ Data')).toMatch(
          /\(kept: DATABASE_URL is set, empty tables seeded\)$/
        )
        expect(output).toMatch(/⚠ DATABASE_URL is set — dev did not reset this database/)

        // THEN: the printed pair is the chosen password, and it signs in for
        // the dev admin and the seeded rep alike
        expect(rowOf(output, '→ Sign in')).toBe(`${DEV_EMAIL} / ${chosen}`)
        const admin = await signIn(dev.origin, DEV_EMAIL, chosen)
        expect(admin.status).toBe(200)
        expect((await signIn(dev.origin, SEEDED_REP, chosen)).status).toBe(200)

        // THEN: the default dev password signs in as nobody
        expect((await signIn(dev.origin, DEV_EMAIL, DEV_PASSWORD)).status).not.toBe(200)
        expect((await signIn(dev.origin, SEEDED_REP, DEV_PASSWORD)).status).not.toBe(200)

        // THEN: the added contact survived, and the emptied table was seeded again
        expect(await contactNames(dev.origin, admin.cookie ?? '')).toContain('Zoé Marchand')
        const notes = await fetch(`${dev.origin}/api/tables/notes/records`, {
          headers: { Cookie: admin.cookie ?? '' },
        })
        expect(JSON.stringify(await notes.json())).toContain('Kickoff call with Acme')
      } finally {
        for (const child of liveChildren) child.kill('SIGKILL')
        await dropReleasedBaseline(databaseUrl)
      }
    }
  )

  test(
    'CLI-COMMANDS-DEV-021: with --external-database, should boot an app without auth when SOVRIUM_DEV_PASSWORD is unset, since no account takes a password',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(240_000)
      // GIVEN: a brochure site — no auth, so no account — pointed at an
      // external database the developer means to use, with no dev password set
      const databaseUrl = await createEmptyDatabase()
      const brochure = await project(BROCHURE_APP)
      try {
        // WHEN: `sovrium dev --external-database` runs
        const dev = await spawnDev(brochure, ['--external-database'], {
          DATABASE_URL: databaseUrl,
        })
        const output = dev.output()

        // THEN: it boots and serves the site instead of asking for a password
        expect(output).not.toContain('needs SOVRIUM_DEV_PASSWORD')
        expect(await healthOf(dev.origin)).toBe(200)
        expect(await (await fetch(`${dev.origin}/`)).text()).toContain('Orchard Bakery')

        // THEN: no password is printed and no sign-in pair is offered — there is no account
        expect(output).not.toContain(DEV_PASSWORD)
        expect(rowOf(output, '→ Sign in')).toBeUndefined()
        await dev.stop()
      } finally {
        for (const child of liveChildren) child.kill('SIGKILL')
        await dropReleasedBaseline(databaseUrl)
      }
    }
  )

  test(
    'CLI-COMMANDS-DEV-022: with --as <email>, should load seed/ as that account, so the rows naming no author are hers',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(240_000)
      // GIVEN: the CRM, whose notes record who wrote them, and whose
      // seed/users.yaml holds the rep Ines
      const authoredCrm = CRM_APP.replace(
        '    name: notes\n    fields:\n',
        '    name: notes\n    fields:\n      - id: 9\n        name: created_by\n        type: created-by\n'
      )
      expect(authoredCrm).toContain('type: created-by')
      const crm = await project(authoredCrm, CRM_SEED)

      // WHEN: the developer runs `sovrium dev --as` the rep
      const dev = await spawnDev(crm, ['--as', SEEDED_REP])

      // THEN: the session serves, and the seeded note was written by Ines
      expect(await healthOf(dev.origin)).toBe(200)
      const rep = await signIn(dev.origin, SEEDED_REP, DEV_PASSWORD)
      expect(rep.status).toBe(200)
      const session = await fetch(`${dev.origin}/api/auth/get-session`, {
        headers: { Cookie: rep.cookie ?? '' },
      })
      const inesId = ((await session.json()) as { user: { id: string } }).user.id
      const admin = await signIn(dev.origin, DEV_EMAIL, DEV_PASSWORD)
      const notes = await fetch(`${dev.origin}/api/tables/notes/records`, {
        headers: { Cookie: admin.cookie ?? '' },
      })
      expect(notes.status).toBe(200)
      const [kickoff] = (
        (await notes.json()) as {
          readonly records: readonly {
            readonly fields: Readonly<Record<string, unknown>>
            readonly createdBy?: string
          }[]
        }
      ).records
      expect(kickoff?.fields['title']).toBe('Kickoff call with Acme')
      expect(kickoff?.createdBy).toBe(inesId)
      await dev.stop()
    }
  )

  test(
    'CLI-COMMANDS-DEV-023: should print one startup block, the boot summary and the session merged, each address and the account once',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(240_000)
      // GIVEN: the CRM, with auth, the operator console and a seed/ folder
      const crm = await project(CRM_APP, CRM_SEED)

      // WHEN: the developer runs `sovrium dev` in it
      const dev = await spawnDev(crm, ['--no-open'])
      const lines = dev.output().split('\n')
      const at = (predicate: (line: string) => boolean): number => lines.findIndex(predicate)
      const count = (predicate: (line: string) => boolean): number => lines.filter(predicate).length

      // THEN: the identity header is printed once, and the session row closes its ✓ checks
      const header = at((line) => /^\s+crm v\S+ \(Sovrium v\S+\)$/.test(line))
      expect(header).toBeGreaterThanOrEqual(0)
      expect(count((line) => line.includes('(Sovrium v'))).toBe(1)
      const ready = at((line) => /✓ Server ready in \d+/.test(line))
      const session = at((line) => line.includes('✓ Dev session: crm — Ctrl-C stops it'))
      const firstLocator = at((line) => /^\s+→ /.test(line))
      expect(ready).toBeGreaterThan(header)
      expect(session).toBeGreaterThan(ready)
      expect(firstLocator).toBeGreaterThan(session)

      // THEN: the watcher is reported inside the block, as a check, not as a journal line after it
      const watching = at((line) => /^\s+✓ Watching /.test(line))
      expect(lines[watching]).toContain(`Watching ${crm.configPath}`)
      expect(watching).toBeGreaterThan(header)
      expect(watching).toBeLessThan(firstLocator)
      expect(count((line) => line.includes('[watch] Watching'))).toBe(0)

      // THEN: from the header to the `Next` row nothing else is interleaved: every
      // non-empty line is an indented row of the one block, no timestamped journal line
      const next = at((line) => /^\s+→ Next: /.test(line))
      expect(next).toBeGreaterThan(firstLocator)
      const inside = lines.slice(header, next + 1).filter((line) => line.trim() !== '')
      expect(inside.filter((line) => !line.startsWith('  '))).toEqual([])

      // THEN: the app address, the console address and the account are each printed once
      // — the block carries no bare URL, `Admin console:` or `✓ Admin:` row
      const appUrl = rowOf(dev.output(), '→ App') ?? ''
      expect(appUrl).toMatch(new RegExp(`^http://[^\\s/]+:${String(dev.port)}$`))
      expect(count((line) => /^\s+→ https?:\/\//.test(line))).toBe(0)
      expect(count((line) => line.includes('Admin console:'))).toBe(0)
      expect(count((line) => /^\s+→ .*\/_admin\/login/.test(line))).toBe(1)
      expect(count((line) => line.includes(DEV_EMAIL))).toBe(1)
      expect(rowOf(dev.output(), '→ Sign in')).toBe(`${DEV_EMAIL} / ${DEV_PASSWORD}`)

      // THEN: the machine-readable `listening on` record is still printed, once,
      // above the block, so supervisors and readiness probes keep reading it
      const listening = at((line) => line.includes('[server] listening on'))
      expect(count((line) => line.includes('[server] listening on'))).toBe(1)
      expect(lines[listening]).toContain(`:${String(dev.port)}`)
      expect(listening).toBeLessThan(header)

      await dev.stop()
    }
  )

  test(
    'CLI-COMMANDS-DEV-024: should state on the Data row how many records the seed wrote and how long it took',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(240_000)
      // GIVEN: the CRM, whose seed/ folder holds one account, two contacts and one note
      const crm = await project(CRM_APP, CRM_SEED)

      // WHEN: the developer runs `sovrium dev` in it
      const dev = await spawnDev(crm, ['--no-open'])
      const data = rowOf(dev.output(), '→ Data') ?? ''

      // THEN: the Data row says the seed loaded, with a record count and a duration
      // carrying its unit. The duration's value is a reading, never bounded here.
      const shape = data.match(
        /\(fresh: admin created, seed loaded: (\d{1,3}(?:,\d{3})*) (records?) in (\d+ms|\d+\.\d+s)\)$/
      )
      expect(shape, `Data row: ${data}`).not.toBeNull()
      expect(data.startsWith(`${crm.devDir} (`)).toBe(true)

      // THEN: the count is the records the seed report says it created: two
      // contacts and one note. The account from users.yaml is not a record.
      const report = JSON.parse(
        await readFile(join(crm.devDir, 'dev-seed-report.json'), 'utf-8')
      ) as { readonly tables: ReadonlyArray<{ readonly created: number }> }
      const created = report.tables.reduce((sum, table) => sum + table.created, 0)
      expect(created).toBe(3)
      expect(Number((shape?.[1] ?? '').replaceAll(',', ''))).toBe(created)
      expect(shape?.[2]).toBe('records')

      await dev.stop()
    }
  )

  test(
    'CLI-COMMANDS-DEV-025: for an app named like a scoped npm package, the next step names the config status tool as an AI client lists it',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(240_000)
      // GIVEN: the CRM project published as the scoped package `@acme/crm`
      const crm = await project(CRM_APP.replace('name: crm', "name: '@acme/crm'"))

      // WHEN: `sovrium dev` has booted
      const dev = await spawnDev(crm)
      const next = rowOf(dev.output(), '→ Next') ?? ''

      // THEN: the next step names the status tool by the name the config MCP lists
      expect(next).toContain('acme_crm_config_status')

      // AND: never by the raw package name, which an AI client refuses
      expect(next).not.toContain('@acme/crm_config_status')

      await dev.stop()
    }
  )

  test(
    'CLI-COMMANDS-DEV-027: on a site-only app, the only journal line before the block is the listening record: no sweep, scheduler or seo line',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(240_000)
      // GIVEN: a design-system site in two languages, pages only, and no BASE_URL
      const site = await project(SITE_APP)

      // WHEN: the developer runs `sovrium dev` in it, and it idles a moment. It
      // is given a port nothing holds: with the default port busy on the machine
      // the engine rightly says it fell back, and that line is about the machine,
      // not about what a quiet session prints
      const dev = await spawnDev(site, ['--no-open'], {
        NODE_ENV: '',
        LOG_LEVEL: '',
        PORT: String(await freePort()),
      })
      await new Promise((wake) => setTimeout(wake, 2000))
      const lines = dev.output().split('\n')
      const header = lines.findIndex((line) =>
        /^\s+atelier-design-system v\S+ \(Sovrium v\S+\)$/.test(line)
      )

      // THEN: the session booted, its block printed (the positive control)
      expect(header).toBeGreaterThanOrEqual(0)
      expect(await healthOf(dev.origin)).toBe(200)

      // AND: the only journal line (a clock-stamped one) printed before the block
      // is the listening record; the discovery notice is not a journal line
      const before = lines.slice(0, header).filter((line) => /^\d{2}:\d{2}:\d{2} /.test(line))
      expect(before).toHaveLength(1)
      expect(before[0]).toContain(`[server] listening on`)
      expect(before[0]).toContain(`:${String(dev.port)}`)

      // AND: nothing about housekeeping or deployment advice anywhere in the session
      expect(dev.output()).not.toContain('[form-drafts]')
      expect(dev.output()).not.toContain('[scheduler]')
      expect(dev.output()).not.toContain('[seo]')
      expect(dev.output()).not.toContain('hreflang')
      await dev.stop()

      // WHEN: the same session runs with NODE_ENV=development, which resolves
      // the log level to debug — the setting a developer is most likely to have
      const verbose = await spawnDev(site, ['--no-open'], {
        NODE_ENV: 'development',
        LOG_LEVEL: '',
        PORT: String(await freePort()),
      })
      await new Promise((wake) => setTimeout(wake, 2000))

      // THEN: it booted, and still no sweep zero, scheduler or seo line is printed
      expect(verbose.output()).toContain('Dev session:')
      expect(verbose.output()).not.toContain('[form-drafts]')
      expect(verbose.output()).not.toMatch(/sweep deleted 0 /)
      expect(verbose.output()).not.toContain('[scheduler]')
      expect(verbose.output()).not.toContain('[seo]')

      await verbose.stop()
    }
  )

  test(
    'CLI-COMMANDS-DEV-028: should refuse to serve an app people sign in to off loopback with the published password, and serve it with a password of its own',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(240_000)
      // GIVEN: the CRM, whose people sign in, to be served on every address of the machine
      const crm = await project(CRM_APP, CRM_SEED)
      const everyAddress = { SOVRIUM_BIND_HOST: '0.0.0.0', PORT: String(await freePort()) }

      // WHEN: `sovrium dev` runs with no password of the developer's own
      const refused = await runCli(crm.dir, ['dev'], everyAddress)

      // THEN: it exits 1, naming the variable to set and never printing the published password
      expect(refused.exitCode).toBe(1)
      expect(refused.output).toContain('SOVRIUM_DEV_PASSWORD')
      expect(refused.output).not.toContain(DEV_PASSWORD)
      // AND: nothing was created
      expect(await exists(join(crm.devDir, 'database.db'))).toBe(false)

      // WHEN: it runs again with a password of the developer's own
      const chosen = 'Kestrel-Harbour-5823'
      const dev = await spawnDev(crm, [], {
        ...everyAddress,
        PORT: String(await freePort()),
        SOVRIUM_DEV_PASSWORD: chosen,
      })

      // THEN: it serves, and only that password signs the dev account in
      // (off loopback with no BASE_URL, the app's own page origin is https on its host)
      const page = `https://127.0.0.1:${String(dev.port)}`
      expect((await signIn(dev.origin, DEV_EMAIL, chosen, page)).status).toBe(200)
      expect((await signIn(dev.origin, DEV_EMAIL, DEV_PASSWORD, page)).status).toBe(401)
      await dev.stop()

      // AND: POSITIVE CONTROL: a brochure nobody signs in to is served off loopback with
      //      no password at all
      const brochure = await project(BROCHURE_APP)
      const site = await spawnDev(brochure, [], {
        SOVRIUM_BIND_HOST: '0.0.0.0',
        PORT: String(await freePort()),
      })
      expect(await healthOf(site.origin)).toBe(200)
      await site.stop()
    }
  )

  test(
    'CLI-COMMANDS-DEV-030: should refuse the published password for an app people sign in to when it is served through a Unix socket, a declared proxy or a BASE_URL other machines use, and serve it at a loopback BASE_URL',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(600_000)
      // GIVEN: the CRM, whose people sign in, and no password of the developer's own
      const crm = await project(CRM_APP, CRM_SEED)
      const socketDir = await mkdtemp(join(tmpdir(), 'sovrium-dev-socket-'))
      const roads: ReadonlyArray<{
        readonly variable: string
        readonly env: Readonly<Record<string, string>>
      }> = [
        { variable: 'BASE_URL', env: { BASE_URL: 'https://crm.ines-moreau.example' } },
        { variable: 'TRUSTED_PROXY_HOPS', env: { TRUSTED_PROXY_HOPS: '1' } },
        {
          variable: 'SOVRIUM_LISTEN_UNIX',
          env: { SOVRIUM_LISTEN_UNIX: join(socketDir, 'crm.sock') },
        },
      ]
      try {
        for (const road of roads) {
          // WHEN: `sovrium dev` runs on that road
          const refused = await runCli(crm.dir, ['dev'], {
            ...road.env,
            PORT: String(await freePort()),
          })

          // THEN: it exits 1, naming the variable it read and the one to set
          expect(refused.exitCode, road.variable).toBe(1)
          expect(refused.output, road.variable).toContain(road.variable)
          expect(refused.output, road.variable).toContain('SOVRIUM_DEV_PASSWORD')
          // AND: never prints the published password, and creates nothing
          expect(refused.output, road.variable).not.toContain(DEV_PASSWORD)
          expect(await exists(join(crm.devDir, 'database.db')), road.variable).toBe(false)
        }

        // AND: POSITIVE CONTROL: at a loopback BASE_URL the session starts, and the
        //      published password signs the dev account in
        const port = await freePort()
        const dev = await spawnDev(crm, [], {
          BASE_URL: `http://localhost:${String(port)}`,
          PORT: String(port),
        })
        expect((await signIn(dev.origin, DEV_EMAIL, DEV_PASSWORD)).status).toBe(200)
        await dev.stop()
      } finally {
        await rm(socketDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-DEV-031: should ask for a password of its own when the declared address cannot be read or is declared by SOVRIUM_BASE_URL, and name the address without its user name or password',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(600_000)
      // GIVEN: the CRM, whose people sign in, and no password of the developer's own
      const crm = await project(CRM_APP, CRM_SEED)
      const loopback = await freePort()
      const roads: ReadonlyArray<{
        readonly case: string
        readonly variable: string
        readonly env: Readonly<Record<string, string>>
      }> = [
        {
          case: 'an address written without its scheme',
          variable: 'BASE_URL',
          env: { BASE_URL: 'crm.ines-moreau.example' },
        },
        {
          case: 'a public address declared by SOVRIUM_BASE_URL alone',
          variable: 'SOVRIUM_BASE_URL',
          env: { SOVRIUM_BASE_URL: 'https://crm.ines-moreau.example' },
        },
        {
          case: 'a loopback BASE_URL beside a public SOVRIUM_BASE_URL',
          variable: 'SOVRIUM_BASE_URL',
          env: {
            BASE_URL: `http://localhost:${String(loopback)}`,
            SOVRIUM_BASE_URL: 'https://crm.ines-moreau.example',
          },
        },
      ]

      for (const road of roads) {
        // WHEN: `sovrium dev` runs with that declared address
        const refused = await runCli(crm.dir, ['dev'], {
          ...road.env,
          PORT: String(await freePort()),
        })

        // THEN: it exits 1, naming the variable it read and the one to set
        expect(refused.exitCode, road.case).toBe(1)
        expect(refused.output, road.case).toContain(road.variable)
        expect(refused.output, road.case).toContain('SOVRIUM_DEV_PASSWORD')
        // AND: never prints the published password, and creates nothing
        expect(refused.output, road.case).not.toContain(DEV_PASSWORD)
        expect(await exists(join(crm.devDir, 'database.db')), road.case).toBe(false)
      }

      // WHEN: the public address carries a user name and a password of a preview proxy
      const withCredentials = await runCli(crm.dir, ['dev'], {
        BASE_URL: 'https://preview-team:Harbour-Gate-4410@crm.ines-moreau.example',
        PORT: String(await freePort()),
      })

      // THEN: it is refused, naming the variable and the address's host
      expect(withCredentials.exitCode).toBe(1)
      expect(withCredentials.output).toContain('BASE_URL')
      expect(withCredentials.output).toContain('crm.ines-moreau.example')
      // AND: the refusal prints neither the user name nor the password of the address
      expect(withCredentials.output).not.toContain('preview-team')
      expect(withCredentials.output).not.toContain('Harbour-Gate-4410')
      expect(await exists(join(crm.devDir, 'database.db'))).toBe(false)

      // AND: POSITIVE CONTROL: at a loopback SOVRIUM_BASE_URL the session starts, and the
      //      published password signs the dev account in
      const dev = await spawnDev(crm, [], {
        SOVRIUM_BASE_URL: `http://localhost:${String(loopback)}`,
        PORT: String(loopback),
      })
      expect((await signIn(dev.origin, DEV_EMAIL, DEV_PASSWORD)).status).toBe(200)
      await dev.stop()
    }
  )
})

// ============================================================================
// REGRESSION TEST (@regression)
// ============================================================================

test(
  'CLI-COMMANDS-DEV-REGRESSION: a developer and an agent run the whole dev loop from one command',
  { tag: ['@regression', '@domain:cli'] },
  async () => {
    test.setTimeout(900_000)
    const browserHome = await mkdtemp(join(tmpdir(), 'sovrium-dev-browser-'))
    const databaseUrl = await createEmptyDatabase()
    try {
      // GIVEN: the CRM project and a stand-in for the browser
      const crm = await project(CRM_APP, CRM_SEED)
      const browser = await writeBrowserStub(browserHome)

      // ---- Boot A: the first run, browser stub, everything default ----
      const help = await runCli(crm.dir, ['dev', '--help'])

      await test.step('CLI-COMMANDS-DEV-007: --help prints the usage and creates nothing', async () => {
        expect(help.exitCode).toBe(0)
        expect(help.output).toContain('Usage: sovrium dev')
        expect(await exists(join(crm.dir, '.sovrium'))).toBe(false)
      })

      const a = await spawnDev(crm, [], browser.env)

      await test.step('CLI-COMMANDS-DEV-001: boots with the watcher on, lock in .sovrium/dev/', async () => {
        expect(await healthOf(a.origin)).toBe(200)
        expect(a.output()).toContain(`Watching ${crm.configPath}`)
        expect(await exists(join(crm.devDir, 'lock'))).toBe(true)
      })

      await test.step('CLI-COMMANDS-DEV-002: prints the session block, status.json serving', async () => {
        expect(a.output()).toMatch(/✓ Dev session: crm — Ctrl-C stops it/)
        expect(rowOf(a.output(), '→ Config')).toBe(crm.configPath)
        expect(rowOf(a.output(), '→ Status')).toBe(join(crm.devDir, 'status.json'))
        expect(rowOf(a.output(), '→ Next')).toContain('crm_config_status')
      })

      await test.step('CLI-COMMANDS-DEV-023: one startup block, each address and the account once', async () => {
        const lines = a.output().split('\n')
        const at = (predicate: (line: string) => boolean): number => lines.findIndex(predicate)
        const count = (predicate: (line: string) => boolean): number =>
          lines.filter(predicate).length
        const header = at((line) => /^\s+crm v\S+ \(Sovrium v\S+\)$/.test(line))
        const session = at((line) => line.includes('✓ Dev session: crm — Ctrl-C stops it'))
        const watching = at((line) => /^\s+✓ Watching /.test(line))
        const next = at((line) => /^\s+→ Next: /.test(line))
        expect(count((line) => line.includes('(Sovrium v'))).toBe(1)
        expect(at((line) => /✓ Server ready in \d+/.test(line))).toBeGreaterThan(header)
        expect(watching).toBeGreaterThan(header)
        expect(session).toBeGreaterThan(watching)
        expect(count((line) => line.includes('[watch] Watching'))).toBe(0)
        const inside = lines.slice(header, next + 1).filter((line) => line.trim() !== '')
        expect(inside.filter((line) => !line.startsWith('  '))).toEqual([])
        expect(count((line) => /^\s+→ https?:\/\//.test(line))).toBe(0)
        expect(count((line) => line.includes('Admin console:'))).toBe(0)
        expect(count((line) => line.includes(DEV_EMAIL))).toBe(1)
        const listening = at((line) => line.includes('[server] listening on'))
        expect(count((line) => line.includes('[server] listening on'))).toBe(1)
        expect(listening).toBeLessThan(header)
      })

      await test.step('CLI-COMMANDS-DEV-024: the Data row states the records seeded and the time taken', async () => {
        const data = rowOf(a.output(), '→ Data') ?? ''
        const shape = data.match(
          /\(fresh: admin created, seed loaded: (\d{1,3}(?:,\d{3})*) records? in (\d+ms|\d+\.\d+s)\)$/
        )
        expect(shape, `Data row: ${data}`).not.toBeNull()
        const report = JSON.parse(
          await readFile(join(crm.devDir, 'dev-seed-report.json'), 'utf-8')
        ) as { readonly tables: ReadonlyArray<{ readonly created: number }> }
        const created = report.tables.reduce((sum, table) => sum + table.created, 0)
        expect(Number((shape?.[1] ?? '').replaceAll(',', ''))).toBe(created)
      })

      await test.step('CLI-COMMANDS-DEV-006: opens the sign-in page by default', async () => {
        expect(new URL(await browser.waitForOpenedUrl()).pathname).toBe('/login')
        expect(rowOf(a.output(), '→ Open')).toMatch(/\/login \(opened\)$/)
      })

      await test.step('CLI-COMMANDS-DEV-011: the printed pair and the seeded rep sign in', async () => {
        expect((await signIn(a.origin, DEV_EMAIL, DEV_PASSWORD)).status).toBe(200)
        expect((await signIn(a.origin, SEEDED_REP, DEV_PASSWORD)).status).toBe(200)
      })

      await test.step('CLI-COMMANDS-DEV-012: the sign-in page carries the prefill pair', async () => {
        const prefill = prefillTagOf(await (await fetch(`${a.origin}/login`)).text())
        expect(prefill).toContain(`data-dev-email="${DEV_EMAIL}"`)
      })

      await test.step('CLI-COMMANDS-DEV-018: the panel is titled with the app name and links to the manual', async () => {
        expect(await (await fetch(`${a.origin}/`)).text()).toContain('crm — development')
      })

      await test.step('CLI-COMMANDS-DEV-005: a saved edit reloads and advances the seq', async () => {
        const seq = await statusSeq(crm)
        await writeFile(crm.configPath, CRM_APP.replace('content: Contacts', 'content: Clients'))
        await waitForOutput(a, (output) => output.includes('[watch] Server reloaded'), 60_000)
        await expect.poll(() => statusSeq(crm), { timeout: 30_000 }).toBeGreaterThan(seq)
        expect(await (await fetch(`${a.origin}/`)).text()).toContain('Clients')
        await writeFile(crm.configPath, CRM_APP)
      })

      await test.step('CLI-COMMANDS-DEV-003: a second run attaches and keeps the data', async () => {
        await writeFile(join(crm.devDir, 'scratch.txt'), 'from boot A', 'utf-8')
        const second = await runCli(crm.dir, ['dev'])
        expect(second.exitCode).toBe(0)
        expect(second.output).toMatch(/✓ Already serving this project/)
        expect(rowOf(second.output, '→ Sign in')).toBe(`${DEV_EMAIL} / ${DEV_PASSWORD}`)
        expect(await exists(join(crm.devDir, 'scratch.txt'))).toBe(true)
        expect(await healthOf(a.origin)).toBe(200)
      })

      await test.step('CLI-COMMANDS-DEV-008: plain stop finds nothing, stop on the dev dir stops it', async () => {
        expect((await runCli(crm.dir, ['stop'])).output).toContain('No server is running.')
        expect(
          (await runCli(crm.dir, ['stop'], { SOVRIUM_DATA_DIR: '.sovrium/dev' })).exitCode
        ).toBe(0)
        await a.exited
        expect(await healthOf(a.origin)).toBe(0)
      })

      // ---- Boot B: a fresh state, --no-open, the project's own password and name ----
      const b = await spawnDev(crm, ['--no-open'], {
        ...browser.env,
        SOVRIUM_DEV_PASSWORD: 'Orchard-Lantern-58',
        SOVRIUM_DEV_NAME: 'Kestrel CRM',
      })

      await test.step('CLI-COMMANDS-DEV-010: every run starts fresh; .sovrium/ itself untouched', async () => {
        expect(await exists(join(crm.devDir, 'scratch.txt'))).toBe(false)
        expect(rowOf(b.output(), '→ Data')).toMatch(freshSeededDataRow(crm.devDir))
        expect(await exists(join(crm.dir, '.sovrium', 'database.db'))).toBe(false)
      })

      await test.step('CLI-COMMANDS-DEV-006: --no-open opens nothing and says so', async () => {
        expect(await browser.openedUrls()).toHaveLength(1)
        expect(rowOf(b.output(), '→ Open')).toMatch(/\(not opened: --no-open\)$/)
      })

      await test.step('CLI-COMMANDS-DEV-017: an ambient password is printed and works', async () => {
        expect(rowOf(b.output(), '→ Sign in')).toBe(`${DEV_EMAIL} / Orchard-Lantern-58`)
        expect((await signIn(b.origin, DEV_EMAIL, 'Orchard-Lantern-58')).status).toBe(200)
      })

      await test.step('CLI-COMMANDS-DEV-018: an ambient name wins over the prefill', async () => {
        expect(await (await fetch(`${b.origin}/`)).text()).toContain('Kestrel CRM — development')
      })

      await test.step('CLI-COMMANDS-DEV-008: SIGTERM stops it and releases the lock', async () => {
        expect(await b.stop()).toBe(0)
        expect(await exists(join(crm.devDir, 'lock'))).toBe(false)
      })

      await test.step('CLI-COMMANDS-DEV-016: an invalid config is refused, the dev data untouched', async () => {
        const before = await snapshotTree(crm.devDir)
        await writeFile(crm.configPath, BROKEN_CRM_APP, 'utf-8')
        expect((await runCli(crm.dir, ['dev'])).exitCode).toBe(1)
        expect(await snapshotTree(crm.devDir)).toEqual(before)
        await writeFile(crm.configPath, CRM_APP, 'utf-8')
      })

      // ---- Boot C: no auth, no seed, a stale lock, headless ----
      const brochure = await project(BROCHURE_APP)
      await mkdir(brochure.devDir, { recursive: true })
      await writeFile(
        join(brochure.devDir, 'lock'),
        JSON.stringify({
          pid: 2_147_480_000,
          port: 3999,
          configHash: 'stale',
          configPath: brochure.configPath,
        }),
        'utf-8'
      )
      const c = await spawnDev(brochure)

      await test.step('CLI-COMMANDS-DEV-004: a dead lock is stale and the run boots', async () => {
        expect(c.output()).not.toContain('Already serving')
        expect(await healthOf(c.origin)).toBe(200)
      })

      await test.step('CLI-COMMANDS-DEV-009: no auth, no account, a panel without credentials', async () => {
        expect(rowOf(c.output(), '→ Sign in')).toBeUndefined()
        expect(rowOf(c.output(), '→ Admin')).toBeUndefined()
        const html = await (await fetch(`${c.origin}/`)).text()
        expect(html).toContain('data-testid="dev-notice"')
        expect(html).not.toContain('data-testid="dev-notice-credentials"')
      })

      await test.step('CLI-COMMANDS-DEV-006: headless prints the URL instead of opening it', async () => {
        expect(rowOf(c.output(), '→ Open')).toMatch(/\(not opened: headless\)$/)
      })

      await c.stop()

      // ---- Boots D: a live `sovrium start`, then dev beside it, with no seed/,
      //      the app published as the scoped package `@acme/crm`, over a dev
      //      lock naming a live process that serves nothing ----
      const bare = await project(CRM_APP.replace('name: crm', "name: '@acme/crm'"))
      const start = spawnCli(bare.dir, ['start'])
      liveChildren.add(start.child)
      const startPort = await awaitCliServerReady({
        child: start.child,
        output: start.output,
        host: '127.0.0.1',
        timeoutMs: DEV_BOOT_TIMEOUT_MS,
      })
      const bystander = spawn('bun', ['-e', 'setInterval(() => {}, 1 << 30)'], { stdio: 'ignore' })
      liveChildren.add(bystander)
      const bystanderPid = bystander.pid ?? 0
      const deadPort = await freePort()
      const silent = {
        pid: bystanderPid,
        port: deadPort,
        configHash: 'abandoned',
        configPath: bare.configPath,
      }
      await mkdir(bare.devDir, { recursive: true })
      await writeFile(join(bare.devDir, 'lock'), JSON.stringify(silent), 'utf-8')
      await writeFile(
        join(bare.devDir, 'status.json'),
        JSON.stringify({
          ...silent,
          seq: 1,
          state: 'serving',
          updatedAt: new Date(Date.now() - 86_400_000).toISOString(),
        }),
        'utf-8'
      )
      const d = await spawnDev(bare)

      await test.step('CLI-COMMANDS-DEV-026: a dev lock whose process is alive but serves nothing is stale', async () => {
        expect(bystanderPid).toBeGreaterThan(0)
        expect(d.output()).toContain('Dev session:')
        expect(d.output()).not.toContain('Already serving')
        expect(await healthOf(d.origin)).toBe(200)
        const lock = JSON.parse(await readFile(join(bare.devDir, 'lock'), 'utf-8')) as {
          readonly pid: number
          readonly port?: number
        }
        expect(lock.pid).not.toBe(bystanderPid)
        expect(lock.port).toBe(d.port)
        const status = JSON.parse(await readFile(join(bare.devDir, 'status.json'), 'utf-8')) as {
          readonly pid: number
          readonly state: string
        }
        expect(status.pid).toBe(lock.pid)
        expect(status.state).toBe('serving')
        expect(isAlive(bystanderPid)).toBe(true)
      })

      await test.step('CLI-COMMANDS-DEV-014: dev boots beside a live start, on another port', async () => {
        expect(d.port).not.toBe(startPort)
        expect(rowOf(d.output(), '→ Also serving')).toContain(`port ${String(startPort)}`)
        expect(await healthOf(`http://127.0.0.1:${String(startPort)}`)).toBe(200)
      })

      await test.step('CLI-COMMANDS-DEV-013: no seed/ folder is said, the dev admin still signs in', async () => {
        expect(rowOf(d.output(), '→ Data')).toBe(`${bare.devDir} (fresh: no seed/ folder)`)
        expect((await signIn(d.origin, DEV_EMAIL, DEV_PASSWORD)).status).toBe(200)
      })

      await test.step('CLI-COMMANDS-DEV-025: a scoped npm app name: the next step names the status tool as an AI client lists it', async () => {
        const next = rowOf(d.output(), '→ Next') ?? ''
        expect(next).toContain('acme_crm_config_status')
        expect(next).not.toContain('@acme/crm_config_status')
      })

      await d.stop()
      start.child.kill('SIGTERM')
      await start.exited

      // ---- Boots G: Postgres, refused until meant, then kept between runs ----
      const pg = await project(CRM_APP, CRM_SEED)
      const chosen = 'Harbour-Quill-2741'

      await test.step('CLI-COMMANDS-DEV-015: a DATABASE_URL database is refused without --external-database', async () => {
        const refused = await runCli(pg.dir, ['dev'], { DATABASE_URL: databaseUrl })
        expect(refused.exitCode).toBe(1)
        expect(refused.output).toContain('--external-database')
        expect(refused.output).not.toContain(DEV_PASSWORD)
        expect(await tableCount(databaseUrl)).toBe(0)
      })

      await test.step('CLI-COMMANDS-DEV-019: --external-database without SOVRIUM_DEV_PASSWORD is refused', async () => {
        const refused = await runCli(pg.dir, ['dev', '--external-database'], {
          DATABASE_URL: databaseUrl,
        })
        expect(refused.exitCode).toBe(1)
        expect(refused.output).toContain('SOVRIUM_DEV_PASSWORD')
        expect(refused.output).not.toContain(DEV_PASSWORD)
        expect(await tableCount(databaseUrl)).toBe(0)
      })

      const external = { DATABASE_URL: databaseUrl, SOVRIUM_DEV_PASSWORD: chosen }
      const g1 = await spawnDev(pg, ['--external-database'], external)
      const g1Admin = await signIn(g1.origin, DEV_EMAIL, chosen)
      await createContact(g1.origin, g1Admin.cookie ?? '', 'Zoé Marchand')
      await g1.stop()
      const g2 = await spawnDev(pg, ['--external-database'], external)

      await test.step('CLI-COMMANDS-DEV-020: the external database is kept, and only the chosen password signs in', async () => {
        expect(rowOf(g2.output(), '→ Data')).toMatch(
          /\(kept: DATABASE_URL is set, empty tables seeded\)$/
        )
        expect(rowOf(g2.output(), '→ Sign in')).toBe(`${DEV_EMAIL} / ${chosen}`)
        const admin = await signIn(g2.origin, DEV_EMAIL, chosen)
        expect(admin.status).toBe(200)
        expect((await signIn(g2.origin, DEV_EMAIL, DEV_PASSWORD)).status).not.toBe(200)
        expect(await contactNames(g2.origin, admin.cookie ?? '')).toContain('Zoé Marchand')
      })

      await g2.stop()

      await test.step('CLI-COMMANDS-DEV-021: an app without auth boots with --external-database and no SOVRIUM_DEV_PASSWORD', async () => {
        const brochureDatabaseUrl = await createEmptyDatabase()
        try {
          const brochure = await project(BROCHURE_APP)
          const dev = await spawnDev(brochure, ['--external-database'], {
            DATABASE_URL: brochureDatabaseUrl,
          })
          expect(dev.output()).not.toContain('needs SOVRIUM_DEV_PASSWORD')
          expect(await healthOf(dev.origin)).toBe(200)
          expect(await (await fetch(`${dev.origin}/`)).text()).toContain('Orchard Bakery')
          expect(rowOf(dev.output(), '→ Sign in')).toBeUndefined()
          await dev.stop()
        } finally {
          await dropReleasedBaseline(brochureDatabaseUrl)
        }
      })

      // ---- Boots I: a two-language site, pages only: a quiet journal ----
      await test.step('CLI-COMMANDS-DEV-027: on a site-only app, the only journal line before the block is the listening record: no sweep, scheduler or seo line', async () => {
        const site = await project(SITE_APP)
        const quiet = await spawnDev(site, ['--no-open'], {
          NODE_ENV: '',
          LOG_LEVEL: '',
          PORT: String(await freePort()),
        })
        await new Promise((wake) => setTimeout(wake, 2000))
        const lines = quiet.output().split('\n')
        const header = lines.findIndex((line) =>
          /^\s+atelier-design-system v\S+ \(Sovrium v\S+\)$/.test(line)
        )
        expect(header).toBeGreaterThanOrEqual(0)
        expect(await healthOf(quiet.origin)).toBe(200)
        const before = lines.slice(0, header).filter((line) => /^\d{2}:\d{2}:\d{2} /.test(line))
        expect(before).toHaveLength(1)
        expect(before[0]).toContain(`[server] listening on`)
        expect(before[0]).toContain(`:${String(quiet.port)}`)
        expect(quiet.output()).not.toContain('[form-drafts]')
        expect(quiet.output()).not.toContain('[scheduler]')
        expect(quiet.output()).not.toContain('[seo]')
        expect(quiet.output()).not.toContain('hreflang')
        await quiet.stop()

        const verbose = await spawnDev(site, ['--no-open'], {
          NODE_ENV: 'development',
          LOG_LEVEL: '',
          PORT: String(await freePort()),
        })
        await new Promise((wake) => setTimeout(wake, 2000))
        expect(verbose.output()).toContain('Dev session:')
        expect(verbose.output()).not.toContain('[form-drafts]')
        expect(verbose.output()).not.toMatch(/sweep deleted 0 /)
        expect(verbose.output()).not.toContain('[scheduler]')
        expect(verbose.output()).not.toContain('[seo]')
        await verbose.stop()
      })

      // ---- Boot H: seed/ loaded as the seeded rep, with --as ----
      await test.step("CLI-COMMANDS-DEV-022: with --as, the seeded rows naming no author are the rep's", async () => {
        const authoredCrm = CRM_APP.replace(
          '    name: notes\n    fields:\n',
          '    name: notes\n    fields:\n      - id: 9\n        name: created_by\n        type: created-by\n'
        )
        expect(authoredCrm).toContain('type: created-by')
        const dev = await spawnDev(await project(authoredCrm, CRM_SEED), ['--as', SEEDED_REP])
        expect(await healthOf(dev.origin)).toBe(200)
        const rep = await signIn(dev.origin, SEEDED_REP, DEV_PASSWORD)
        const session = await fetch(`${dev.origin}/api/auth/get-session`, {
          headers: { Cookie: rep.cookie ?? '' },
        })
        const inesId = ((await session.json()) as { user: { id: string } }).user.id
        const admin = await signIn(dev.origin, DEV_EMAIL, DEV_PASSWORD)
        const notes = await fetch(`${dev.origin}/api/tables/notes/records`, {
          headers: { Cookie: admin.cookie ?? '' },
        })
        const [kickoff] = (
          (await notes.json()) as { readonly records: readonly { readonly createdBy?: string }[] }
        ).records
        expect(kickoff?.createdBy).toBe(inesId)
        await dev.stop()
      })

      // ---- Boot I: served on every address of the machine ----
      await test.step('CLI-COMMANDS-DEV-028: off loopback, an app people sign in to needs a password of its own', async () => {
        const served = await project(CRM_APP, CRM_SEED)
        const everyAddress = { SOVRIUM_BIND_HOST: '0.0.0.0', PORT: String(await freePort()) }
        const refused = await runCli(served.dir, ['dev'], everyAddress)
        expect(refused.exitCode).toBe(1)
        expect(refused.output).toContain('SOVRIUM_DEV_PASSWORD')
        expect(refused.output).not.toContain(DEV_PASSWORD)
        expect(await exists(join(served.devDir, 'database.db'))).toBe(false)
        const chosen = 'Kestrel-Harbour-5823'
        const dev = await spawnDev(served, [], {
          ...everyAddress,
          PORT: String(await freePort()),
          SOVRIUM_DEV_PASSWORD: chosen,
        })
        const page = `https://127.0.0.1:${String(dev.port)}`
        expect((await signIn(dev.origin, DEV_EMAIL, chosen, page)).status).toBe(200)
        expect((await signIn(dev.origin, DEV_EMAIL, DEV_PASSWORD, page)).status).toBe(401)
        await dev.stop()
        const brochure = await project(BROCHURE_APP)
        const site = await spawnDev(brochure, [], {
          SOVRIUM_BIND_HOST: '0.0.0.0',
          PORT: String(await freePort()),
        })
        expect(await healthOf(site.origin)).toBe(200)
        await site.stop()
      })

      // ---- Boot J: published through a socket, a proxy or a public address ----
      await test.step('CLI-COMMANDS-DEV-030: a socket, a declared proxy or a public BASE_URL needs a password of its own', async () => {
        const crm = await project(CRM_APP, CRM_SEED)
        const socketDir = await mkdtemp(join(tmpdir(), 'sovrium-dev-socket-'))
        try {
          const roads: ReadonlyArray<readonly [string, Readonly<Record<string, string>>]> = [
            ['BASE_URL', { BASE_URL: 'https://crm.ines-moreau.example' }],
            ['TRUSTED_PROXY_HOPS', { TRUSTED_PROXY_HOPS: '1' }],
            ['SOVRIUM_LISTEN_UNIX', { SOVRIUM_LISTEN_UNIX: join(socketDir, 'crm.sock') }],
          ]
          for (const [variable, env] of roads) {
            const refused = await runCli(crm.dir, ['dev'], {
              ...env,
              PORT: String(await freePort()),
            })
            expect(refused.exitCode, variable).toBe(1)
            expect(refused.output, variable).toContain(variable)
            expect(refused.output, variable).toContain('SOVRIUM_DEV_PASSWORD')
            expect(refused.output, variable).not.toContain(DEV_PASSWORD)
            expect(await exists(join(crm.devDir, 'database.db')), variable).toBe(false)
          }
          const port = await freePort()
          const dev = await spawnDev(crm, [], {
            BASE_URL: `http://localhost:${String(port)}`,
            PORT: String(port),
          })
          expect((await signIn(dev.origin, DEV_EMAIL, DEV_PASSWORD)).status).toBe(200)
          await dev.stop()
        } finally {
          await rm(socketDir, { recursive: true, force: true })
        }
      })

      // ---- Boot K: an address it cannot read, SOVRIUM_BASE_URL, and an address's credentials ----
      await test.step('CLI-COMMANDS-DEV-031: an unreadable address or a public SOVRIUM_BASE_URL needs a password of its own, named without credentials', async () => {
        const crm = await project(CRM_APP, CRM_SEED)
        const loopback = await freePort()
        const roads: ReadonlyArray<readonly [string, string, Readonly<Record<string, string>>]> = [
          ['no scheme', 'BASE_URL', { BASE_URL: 'crm.ines-moreau.example' }],
          [
            'SOVRIUM_BASE_URL alone',
            'SOVRIUM_BASE_URL',
            { SOVRIUM_BASE_URL: 'https://crm.ines-moreau.example' },
          ],
          [
            'loopback BASE_URL beside a public SOVRIUM_BASE_URL',
            'SOVRIUM_BASE_URL',
            {
              BASE_URL: `http://localhost:${String(loopback)}`,
              SOVRIUM_BASE_URL: 'https://crm.ines-moreau.example',
            },
          ],
        ]
        for (const [label, variable, env] of roads) {
          const refused = await runCli(crm.dir, ['dev'], {
            ...env,
            PORT: String(await freePort()),
          })
          expect(refused.exitCode, label).toBe(1)
          expect(refused.output, label).toContain(variable)
          expect(refused.output, label).toContain('SOVRIUM_DEV_PASSWORD')
          expect(refused.output, label).not.toContain(DEV_PASSWORD)
          expect(await exists(join(crm.devDir, 'database.db')), label).toBe(false)
        }
        const withCredentials = await runCli(crm.dir, ['dev'], {
          BASE_URL: 'https://preview-team:Harbour-Gate-4410@crm.ines-moreau.example',
          PORT: String(await freePort()),
        })
        expect(withCredentials.exitCode).toBe(1)
        expect(withCredentials.output).toContain('BASE_URL')
        expect(withCredentials.output).toContain('crm.ines-moreau.example')
        expect(withCredentials.output).not.toContain('preview-team')
        expect(withCredentials.output).not.toContain('Harbour-Gate-4410')
        expect(await exists(join(crm.devDir, 'database.db'))).toBe(false)
        const dev = await spawnDev(crm, [], {
          SOVRIUM_BASE_URL: `http://localhost:${String(loopback)}`,
          PORT: String(loopback),
        })
        expect((await signIn(dev.origin, DEV_EMAIL, DEV_PASSWORD)).status).toBe(200)
        await dev.stop()
      })
    } finally {
      for (const child of liveChildren) child.kill('SIGKILL')
      await rm(browserHome, { recursive: true, force: true })
      await dropReleasedBaseline(databaseUrl)
    }
  }
)
