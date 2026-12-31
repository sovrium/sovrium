/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@playwright/test'
import { captureCliCommand, startCliWithConfigFile } from '@/specs/fixtures/cli'
import { makeHome, removeHome, writeBrowserStub } from './fixtures/cloud-cli'

/**
 * E2E Tests for `sovrium report` and for the report a failure of Sovrium itself offers
 *
 * Source story: docs/user-stories/as-developer/cli/commands/report.md (US-CLI-COMMANDS-REPORT)
 * Decision: DEC-770
 *
 * A refused config prints no issue link. This file lives under `specs/cli`, so every run is a
 * spawned CLI and the file stays on the spawned server mode.
 *
 * The FORM CONTRACT these specs pin is the one the repository's issue forms
 * declare: `bug.yml` has the field ids `version`, `install-channel`, `database`,
 * `os`, `steps`, `repro-config` and `logs` (among others), and the three feature
 * forms are `feature-config-option.yml`, `feature-engine-primitive.yml` and
 * `feature-recipe.yml`. A field id renamed in a form must be renamed here.
 *
 * The ADDRESS CONTRACT is the shared report-address builder's
 * (`src/domain/kernel/url/issue-report-url.ts`): the dropdown values are mirrored
 * as an `Environment:` block of `- <field id>: <value>` lines at the head of
 * `steps`; the address is held to 6,000 characters by cutting `logs` first, then
 * the longest remaining field, each cut ending with `…[truncated]`; and every
 * value is redacted to `[redacted]`. The literals below are those constants
 * (`MAX_ISSUE_REPORT_URL_LENGTH`, `TRUNCATION_MARKER`, `REDACTED_REPORT_VALUE`,
 * `ENVIRONMENT_BLOCK_HEADING`): change one there and here together.
 *
 * Every invocation runs with `clearEnv: true`: the child sees PATH, HOME and
 * TMPDIR plus exactly what the test passes. A developer's own `DATABASE_URL`,
 * the harness's Postgres, or an exported secret would otherwise decide what the
 * report says, and a redaction test would pass on a value that was never there.
 *
 * Two failures are reached through the non-production `SOVRIUM_FAULT_INJECTION`
 * seam the story names (`start`, `crash`); the build failure is a real one, a
 * `DATABASE_URL` naming a file that is not a SQLite database.
 */

// ─── Constants ────────────────────────────────────────────────────────────────

const NEW_ISSUE = 'https://github.com/sovrium/sovrium/issues/new'
const ADVISORY = 'https://github.com/sovrium/sovrium/security/advisories/new'

/** The ceiling for the whole address (the builder's MAX_ISSUE_REPORT_URL_LENGTH). */
const MAX_URL_LENGTH = 6000

/** What a cut field ends with (the builder's TRUNCATION_MARKER). */
const TRUNCATED = '…[truncated]'

/** What a removed value reads (the builder's REDACTED_REPORT_VALUE). */
const REDACTED = '[redacted]'

/** Query keys the address must never carry: GitHub 404s a non-triager who opens one. */
const PRIVILEGED_KEYS = ['labels', 'assignees', 'milestone', 'projects'] as const

/** The three feature forms, by the `--feature` kind that selects each. */
const FEATURE_KINDS = ['config-option', 'engine-primitive', 'recipe'] as const

/**
 * A value an operator keeps in a secret-named variable, and that must never leave.
 * A fake signing-secret shape, assembled at runtime so no key-shaped literal is committed.
 */
const WEBHOOK_SECRET = ['whsec', '7Qm2LkV9pXe4'].join('_')

/** The encryption key every run is given: a `_KEY` variable, so a secret by name. */
const ENCRYPTION_KEY = 'report-spec-encryption-key-0123456789abcdef'

/** A config that validates, with nothing secret in it. */
const ORDERS_APP_YAML = `name: bakery-orders
tables:
  - id: 1
    name: orders
    fields:
      - id: 1
        name: customer
        type: single-line-text
      - id: 2
        name: pickup_on
        type: date
`

/**
 * A config that validates and holds every shape the redaction must handle: a
 * credential literal (`password`), `$env` references, an `env` default that is
 * secret by default and one declared `secret: false`, and a description that
 * carries, by mistake, the value of a secret-named variable. Its `auth` block
 * is a secret-looking key holding structure, which must travel as written.
 */
const SECRETS_APP_YAML = `name: bakery-orders
description: Orders for the bakery. Webhook signing value ${WEBHOOK_SECRET} kept here by mistake.
env:
  - { key: ACCOUNTING_USER, description: Accounting login, required: false }
  - { key: PAYMENTS_TOKEN, description: Payments API token, required: false, default: tok_default_Zr81Kq }
  - { key: REGION, description: Default region, required: false, default: eu-west, secret: false }
auth:
  strategies:
    - type: emailAndPassword
tables:
  - id: 1
    name: orders
    fields:
      - id: 1
        name: customer
        type: single-line-text
connections:
  - name: accounting
    type: basic
    props:
      username: $env.ACCOUNTING_USER
      password: hunter2-Lumen-77
  - name: payments
    type: bearer
    props:
      token: $env.PAYMENTS_TOKEN
`

/** A seed file whose row must never reach a report. */
const ORDERS_SEED_YAML = `orders:
  - customer: grace.hopper@navy.example
`

/** A config that validates and requires a variable the start will not be given. */
const REQUIRED_ENV_APP_YAML = `name: bakery-orders
env:
  - { key: LEADS_WEBHOOK_TOKEN, description: Signs the lead-capture webhook, required: true }
tables:
  - id: 1
    name: orders
    fields:
      - id: 1
        name: customer
        type: single-line-text
`

/** A config that validates and whose orders anyone may read, so a read needs no session. */
const PUBLIC_ORDERS_APP_YAML = `name: bakery-orders
tables:
  - id: 1
    name: orders
    fields:
      - id: 1
        name: customer
        type: single-line-text
    permissions:
      read: all
`

/** A config `sovrium validate` refuses: `colour` is not a property of an app. */
const REFUSED_APP_YAML = `name: bakery-orders
colour: blue
`

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** One throwaway project: a directory with an `app.yaml` and its own `.sovrium/`. */
interface Project {
  readonly dir: string
  readonly dataDir: string
  readonly configPath: string
}

/** `null` makes a project with no config at all (an explicit `undefined` would take the default). */
async function makeProject(appYaml: string | null = ORDERS_APP_YAML): Promise<Project> {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-report-'))
  const dataDir = join(dir, '.sovrium')
  await mkdir(dataDir, { recursive: true })
  const configPath = join(dir, 'app.yaml')
  if (appYaml !== null) await writeFile(configPath, appYaml)
  return { dir, dataDir, configPath }
}

const removeProject = (project: Project): Promise<void> =>
  rm(project.dir, { recursive: true, force: true })

/** The environment every run starts from: the project's data dir and a known key. */
const baseEnv = (project: Project): Record<string, string> => ({
  SOVRIUM_DATA_DIR: project.dataDir,
  SOVRIUM_ENCRYPTION_KEY: ENCRYPTION_KEY,
})

/** Run `sovrium <command> …args` inside `project`, with nothing ambient. */
const runIn = (
  project: Project,
  command: string,
  args: readonly string[] = [],
  env: Record<string, string> = {}
) =>
  captureCliCommand(command, args, {
    cwd: project.dir,
    clearEnv: true,
    env: { ...baseEnv(project), ...env },
    timeout: 60_000,
  })

/** `sovrium report …args` inside `project`. */
const report = (project: Project, args: readonly string[] = [], env: Record<string, string> = {}) =>
  runIn(project, 'report', args, env)

/** The one line `report` prints on stdout, parsed; fails when it printed anything else. */
function onlyAddress(stdout: string): URL {
  const lines = stdout.split('\n').filter((line) => line.trim() !== '')
  expect(lines, `stdout must be exactly one line, got: ${stdout}`).toHaveLength(1)
  return new URL(lines[0]!.trim())
}

/** The first prefilled new-issue address inside a block of output, if any. */
function issueAddressIn(text: string): URL | undefined {
  const match = text.match(/https:\/\/github\.com\/sovrium\/sovrium\/issues\/new\?\S+/)
  return match === null ? undefined : new URL(match[0])
}

/** The two spellings of a temp directory on macOS (`/var/…` and `/private/var/…`). */
const spellingsOf = (dir: string): readonly string[] => [dir, realpathSync(dir)]

/** The version `sovrium --version` reports — the value `version` must carry. */
async function runningVersion(): Promise<string> {
  const { stdout, exitCode } = await captureCliCommand('--version')
  expect(exitCode).toBe(0)
  return stdout.trim()
}

/** The install channel this run should report when nothing overrides it. */
const UNMARKED_CHANNEL = process.env.SOVRIUM_E2E_BINARY ? 'Binary' : 'Built from source'

/** A file that is not a SQLite database, for a build that cannot open its database. */
async function writeCorruptDatabase(project: Project): Promise<string> {
  const file = join(project.dir, 'broken.db')
  await writeFile(file, Buffer.from('this is not a sqlite database, only text\n'.repeat(128)))
  return file
}

/** Run `sovrium build` against a database file it cannot open: a genuine failure. */
async function failBuild(project: Project, env: Record<string, string> = {}) {
  const broken = await writeCorruptDatabase(project)
  return runIn(project, 'build', [project.configPath, '--output', join(project.dir, 'dist')], {
    DATABASE_URL: `file:${broken}`,
    ...env,
  })
}

/** The lines of a text field, trimmed. */
const linesOf = (value: string | null): readonly string[] =>
  (value ?? '').split('\n').map((line) => line.trim())

/**
 * The install channel and the database are DROPDOWNS on the bug form, and
 * GitHub documents address prefill for text fields only, so the address may
 * set them and still show them unselected. The same facts therefore travel in
 * a text field too: the `Environment:` block that opens `steps` — at the head
 * of a field that is not `logs` (cut first), and a cut keeps the head. Asserting both keeps
 * the report useful whichever way GitHub treats the dropdown.
 */
function expectEnvironmentMirrored(url: URL, channel: string, database: string): void {
  expect(url.searchParams.get('install-channel')).toBe(channel)
  expect(url.searchParams.get('database')).toBe(database)
  const steps = linesOf(url.searchParams.get('steps'))
  expect(steps[0]).toBe('Environment:')
  expect(steps).toContain(`- install-channel: ${channel}`)
  expect(steps).toContain(`- database: ${database}`)
}

/** The title of a failure report, split into its command, error class and signature. */
function parseFailureTitle(url: URL): { command: string; errorClass: string; sig: string } {
  const title = url.searchParams.get('title') ?? ''
  const match = title.match(/^([a-z]+): ([A-Z][A-Za-z0-9]*) \[sig:([0-9a-f]{8})\]$/)
  expect(match, `title "${title}" is not "<command>: <error class> [sig:<8 hex>]"`).not.toBeNull()
  return { command: match![1]!, errorClass: match![2]!, sig: match![3]! }
}

/** Every file under `dir`, read as text — what Sovrium kept on disk. */
function filesUnder(dir: string): readonly string[] {
  return readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .map((name) => join(dir, name))
    .filter((path) => statSync(path).isFile())
    .map((path) => readFileSync(path, 'utf8'))
}

/** A local listener counting every connection made to it, used as a proxy for everything. */
async function startConnectionCounter(): Promise<{
  readonly url: string
  readonly connections: () => number
  readonly close: () => Promise<void>
}> {
  let count = 0
  const server = createServer((socket) => {
    count += 1
    socket.destroy()
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  const port = typeof address === 'object' && address !== null ? address.port : 0
  return {
    url: `http://127.0.0.1:${port}`,
    connections: () => count,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}

// ─── Criterion assertions (shared by each @spec and the regression) ─────────────

/** CLI-COMMANDS-REPORT-001 */
async function expectBugAddressPrefilled(project: Project): Promise<void> {
  // WHEN: `sovrium report` runs in a project whose config validates
  const { stdout, exitCode } = await report(project)

  // THEN: one line, the bug form's new-issue address, exit 0
  expect(exitCode).toBe(0)
  const url = onlyAddress(stdout)
  expect(`${url.origin}${url.pathname}`).toBe(NEW_ISSUE)
  expect(url.searchParams.get('template')).toBe('bug.yml')

  // AND: the four installation facts are filled in
  expect(url.searchParams.get('version')).toBe(await runningVersion())
  expect(url.searchParams.get('os')).toBe(`${process.platform} ${process.arch}`)
  expectEnvironmentMirrored(url, UNMARKED_CHANNEL, 'SQLite')

  // AND: nothing that would make GitHub refuse the address to a stranger
  for (const key of PRIVILEGED_KEYS) expect(url.searchParams.has(key)).toBe(false)

  // AND: no title — the person names their own problem
  expect(url.searchParams.has('title')).toBe(false)
}

/** CLI-COMMANDS-REPORT-002 */
async function expectInstallChannelNamed(project: Project): Promise<void> {
  // GIVEN: the marker each install sets for itself
  const marked = [
    ['docker', 'Docker'],
    ['homebrew', 'Homebrew'],
    ['desktop', 'Desktop app'],
    ['scoop', 'Scoop'],
  ] as const

  for (const [method, channel] of marked) {
    // WHEN: the verb runs under that install's marker
    const { stdout, exitCode } = await report(project, [], { SOVRIUM_INSTALL_METHOD: method })

    // THEN: the channel is the form's own wording for it
    expect(exitCode, method).toBe(0)
    expectEnvironmentMirrored(onlyAddress(stdout), channel, 'SQLite')
  }

  // AND: with no marker, a run from the source tree says so
  const unmarked = await report(project)
  expectEnvironmentMirrored(onlyAddress(unmarked.stdout), UNMARKED_CHANNEL, 'SQLite')
}

/** CLI-COMMANDS-REPORT-003 */
async function expectDatabaseReadWithoutConnecting(project: Project): Promise<void> {
  // GIVEN: a Postgres address on an unroutable host (TEST-NET-1), holding a password
  const password = 'S3cr3t-Pa55word-q41'
  const databaseUrl = `postgres://ops:${password}@192.0.2.1:5432/shop`

  // WHEN: the verb runs with it
  const started = Date.now()
  const { stdout, stderr, exitCode } = await report(project, [], { DATABASE_URL: databaseUrl })

  // THEN: PostgreSQL, read off the scheme — a connection attempt to 192.0.2.1 would
  // hang for the TCP timeout, so a fast answer is the proof nothing dialled it
  expect(exitCode).toBe(0)
  expect(Date.now() - started).toBeLessThan(15_000)
  expectEnvironmentMirrored(onlyAddress(stdout), UNMARKED_CHANNEL, 'PostgreSQL')

  // AND: neither the address nor anything printed carries the password or the host
  expect(`${stdout}${stderr}`).not.toContain(password)
  expect(decodeURIComponent(stdout)).not.toContain(password)
  expect(decodeURIComponent(stdout)).not.toContain('192.0.2.1')

  // AND: with no DATABASE_URL at all, SQLite
  const sqlite = await report(project)
  expectEnvironmentMirrored(onlyAddress(sqlite.stdout), UNMARKED_CHANNEL, 'SQLite')
}

/** CLI-COMMANDS-REPORT-004 */
async function expectConfigurationErrorsAreNotBugs(): Promise<void> {
  // GIVEN: a project whose config validates
  const valid = await makeProject(ORDERS_APP_YAML)
  // AND: one whose config does not
  const refused = await makeProject(REFUSED_APP_YAML)
  // AND: one with no config at all
  const empty = await makeProject(null)
  try {
    // WHEN: the verb runs in the valid project
    const passed = await report(valid)
    // THEN: the validation result opens the logs field
    expect(passed.exitCode).toBe(0)
    expect(linesOf(onlyAddress(passed.stdout).searchParams.get('logs'))).toContain(
      'sovrium validate: passed'
    )

    // WHEN: the verb runs in the refused project
    const failed = await report(refused)
    // THEN: no address, the problem named, and where to look instead
    expect(failed.exitCode).toBe(1)
    expect(failed.stdout.trim()).toBe('')
    expect(failed.stderr).toContain('colour')
    expect(failed.stderr).toContain('sovrium validate')
    expect(failed.stderr).toContain('sovrium docs')
    expect(failed.stderr).not.toContain(NEW_ISSUE)

    // WHEN: the verb runs where there is no config
    const none = await report(empty)
    // THEN: still an address, saying no config was found
    expect(none.exitCode).toBe(0)
    expect(linesOf(onlyAddress(none.stdout).searchParams.get('logs'))).toContain(
      'sovrium validate: no configuration found'
    )
  } finally {
    await Promise.all([removeProject(valid), removeProject(refused), removeProject(empty)])
  }
}

/** CLI-COMMANDS-REPORT-005 */
async function expectConfigAttachedRedacted(): Promise<void> {
  // GIVEN: a project whose config holds a credential literal, $env references, a
  // secret env default, a non-secret one and a secret value pasted by mistake
  const project = await makeProject(SECRETS_APP_YAML)
  // AND: a seed file holding a customer's address
  await mkdir(join(project.dir, 'seed'), { recursive: true })
  await writeFile(join(project.dir, 'seed', 'orders.yaml'), ORDERS_SEED_YAML)
  try {
    // WHEN: the verb attaches the config, with the pasted value set in a secret-named variable
    const { stdout, stderr, exitCode } = await report(project, ['--config', 'app.yaml'], {
      SHOP_WEBHOOK_SECRET: WEBHOOK_SECRET,
    })

    // THEN: the config travels in repro-config
    expect(exitCode).toBe(0)
    const attached = onlyAddress(stdout).searchParams.get('repro-config') ?? ''
    expect(attached).toContain('name: bakery-orders')
    expect(attached).toContain('name: orders')

    // AND: the credential literal, the secret default and the pasted value are gone
    expect(attached).not.toContain('hunter2-Lumen-77')
    expect(attached).not.toContain('tok_default_Zr81Kq')
    expect(attached).not.toContain(WEBHOOK_SECRET)
    expect(attached.split(REDACTED).length - 1).toBeGreaterThanOrEqual(3)

    // AND: what names a value without being one stays
    expect(attached).toContain('$env.ACCOUNTING_USER')
    expect(attached).toContain('$env.PAYMENTS_TOKEN')
    expect(attached).toContain('eu-west')
    // AND: a secret-looking key holding structure keeps the key on its next line
    expect(attached).toContain('auth:\n  strategies:\n    - type: emailAndPassword')
    // AND: a connection typed `basic` keeps the `props:` key on its next line
    expect(attached).toContain('type: basic\n    props:')

    // AND: no record data, and no secret anywhere in what was printed
    expect(decodeURIComponent(stdout)).not.toContain('grace.hopper@navy.example')
    expect(`${stdout}${stderr}`).not.toContain(WEBHOOK_SECRET)
    expect(`${stdout}${stderr}`).not.toContain(ENCRYPTION_KEY)
  } finally {
    await removeProject(project)
  }
}

/** CLI-COMMANDS-REPORT-006 */
async function expectAddressCapped(): Promise<void> {
  // GIVEN: a config that validates and runs to many times the address budget
  const tables = Array.from({ length: 240 }, (_, index) => {
    const n = String(index + 1).padStart(3, '0')
    return `  - id: ${index + 1}
    name: warehouse_bin_${n}
    fields:
      - id: 1
        name: shelf_label_for_bin_${n}
        type: single-line-text
`
  }).join('')
  const project = await makeProject(`name: warehouse-stock\ntables:\n${tables}`)
  try {
    // WHEN: the verb attaches it
    const { stdout, exitCode } = await report(project, ['--config', 'app.yaml'])

    // THEN: the address fits
    expect(exitCode).toBe(0)
    const line = stdout.trim()
    expect(line.length).toBeLessThanOrEqual(MAX_URL_LENGTH)
    const url = onlyAddress(stdout)

    // AND: logs was cut first, then the attachment, each saying so
    expect((url.searchParams.get('logs') ?? '').endsWith(TRUNCATED)).toBe(true)
    const attached = url.searchParams.get('repro-config') ?? ''
    expect(attached.startsWith('name: warehouse-stock')).toBe(true)
    expect(attached.endsWith(TRUNCATED)).toBe(true)

    // AND: the short fields, and the Environment block heading steps, are whole
    expect(url.searchParams.get('version')).toBe(await runningVersion())
    expectEnvironmentMirrored(url, UNMARKED_CHANNEL, 'SQLite')
  } finally {
    await removeProject(project)
  }
}

/** CLI-COMMANDS-REPORT-007 */
async function expectFeatureFormsSelected(project: Project): Promise<void> {
  for (const kind of FEATURE_KINDS) {
    // WHEN: the verb is asked for that kind of idea
    const { stdout, exitCode } = await report(project, ['--feature', kind])

    // THEN: that form, and nothing about the installation
    expect(exitCode, kind).toBe(0)
    const url = onlyAddress(stdout)
    expect(`${url.origin}${url.pathname}`, kind).toBe(NEW_ISSUE)
    expect([...url.searchParams.keys()], kind).toEqual(['template'])
    expect(url.searchParams.get('template'), kind).toBe(`feature-${kind}.yml`)
  }

  // WHEN: a kind that is not one of the three
  const unknown = await report(project, ['--feature', 'widget'])

  // THEN: refused, naming the three, with nothing on stdout
  expect(unknown.exitCode).toBe(1)
  expect(unknown.stdout.trim()).toBe('')
  for (const kind of FEATURE_KINDS) expect(unknown.stderr).toContain(kind)
}

/** CLI-COMMANDS-REPORT-008 */
async function expectSecurityAttachesNothing(project: Project): Promise<void> {
  // WHEN: the verb is asked for the security path
  const plain = await report(project, ['--security'])

  // THEN: the advisory address alone, with no query
  expect(plain.exitCode).toBe(0)
  expect(plain.stdout.trim()).toBe(ADVISORY)

  // WHEN: the same is asked beside flags that would attach the config and an error
  const loaded = await report(project, ['--security', '--config', 'app.yaml', '--last-error'], {
    SHOP_WEBHOOK_SECRET: WEBHOOK_SECRET,
  })

  // THEN: still the bare advisory address, and stderr says nothing was attached
  expect(loaded.exitCode).toBe(0)
  expect(loaded.stdout.trim()).toBe(ADVISORY)
  expect(loaded.stderr).toMatch(/attached nothing|nothing (is|was) attached/i)
  expect(loaded.stderr).not.toContain('bakery-orders')
}

/** CLI-COMMANDS-REPORT-009 */
async function expectOpenHandsTheSameAddress(project: Project): Promise<void> {
  // GIVEN: a browser that records the page it is asked to open
  const home = await makeHome()
  try {
    const browser = await writeBrowserStub(home)

    // WHEN: the verb is asked to open the report
    const opened = await report(project, ['--open'], { ...browser.env })

    // THEN: the browser was handed exactly the address printed
    expect(opened.exitCode).toBe(0)
    const printed = onlyAddress(opened.stdout).toString()
    expect(await browser.waitForOpenedUrl(10_000)).toBe(printed)
    expect(await browser.openedUrls()).toHaveLength(1)

    // WHEN: there is no browser to open
    const headless = await report(project, ['--open'], { BROWSER: 'none' })

    // THEN: the address is printed all the same, and the run succeeds
    expect(headless.exitCode).toBe(0)
    expect(onlyAddress(headless.stdout).searchParams.get('template')).toBe('bug.yml')
  } finally {
    await removeHome(home)
  }
}

/** CLI-COMMANDS-REPORT-010 */
async function expectNoNetworkConnection(project: Project): Promise<void> {
  // GIVEN: a proxy configured for every request, counting what reaches it
  const counter = await startConnectionCounter()
  const proxied = {
    HTTP_PROXY: counter.url,
    HTTPS_PROXY: counter.url,
    ALL_PROXY: counter.url,
    http_proxy: counter.url,
    https_proxy: counter.url,
    SOVRIUM_UPDATE_API_HOST: counter.url.replace('http://', ''),
    BROWSER: 'none',
  }
  try {
    // WHEN: every form of the verb runs
    const runs = [
      await report(project, [], proxied),
      await report(project, ['--config', 'app.yaml'], proxied),
      await report(project, ['--feature', 'recipe'], proxied),
      await report(project, ['--security'], proxied),
      await report(project, ['--open'], proxied),
    ]

    // THEN: each answered, and not one connection was opened
    for (const run of runs) expect(run.exitCode).toBe(0)
    expect(counter.connections()).toBe(0)
  } finally {
    await counter.close()
  }
}

/** CLI-COMMANDS-REPORT-011 — returns the address the failed build printed. */
async function expectBuildFailureOffersReport(project: Project): Promise<URL> {
  // WHEN: a build cannot open its database
  const { stderr, exitCode } = await failBuild(project)

  // THEN: the headline is kept, and the bare link is gone
  expect(exitCode).toBe(1)
  expect(stderr).toContain('Sovrium failed to build')
  expect(stderr).not.toMatch(/issues\/new\s*$/m)

  // AND: a prefilled bug report is offered in its place
  const url = issueAddressIn(stderr)
  expect(url, 'a prefilled issue address in the build output').toBeDefined()
  expect(url!.searchParams.get('template')).toBe('bug.yml')
  expect(url!.searchParams.get('version')).toBe(await runningVersion())
  expect(url!.searchParams.get('os')).toBe(`${process.platform} ${process.arch}`)
  expectEnvironmentMirrored(url!, UNMARKED_CHANNEL, 'SQLite')
  const title = parseFailureTitle(url!)
  expect(title.command).toBe('build')
  expect(title.errorClass).toBe('DatabaseConnectionError')

  // AND: the logs hold the error, without the project's absolute path
  const logs = url!.searchParams.get('logs') ?? ''
  expect(logs).toContain('DatabaseConnectionError')
  for (const spelling of spellingsOf(project.dir)) expect(logs).not.toContain(spelling)
  expect(logs).not.toContain(homedir())
  expect(Buffer.byteLength(url!.toString(), 'utf8')).toBeLessThanOrEqual(MAX_URL_LENGTH)

  // AND: the way back to it is named
  expect(stderr).toContain('sovrium report --last-error')
  return url!
}

/** CLI-COMMANDS-REPORT-012 */
async function expectSignatureStable(): Promise<void> {
  // GIVEN: two projects in two different directories
  const first = await makeProject()
  const second = await makeProject()
  try {
    // WHEN: the same build failure happens in each
    const firstSig = parseFailureTitle(issueAddressIn((await failBuild(first)).stderr)!).sig
    const secondSig = parseFailureTitle(issueAddressIn((await failBuild(second)).stderr)!).sig

    // THEN: one signature
    expect(secondSig).toBe(firstSig)

    // WHEN: a different failure happens — a start that fails inside its startup
    const start = await runIn(first, 'start', [first.configPath], {
      SOVRIUM_FAULT_INJECTION: 'start',
      PORT: '0',
    })

    // THEN: a different signature
    const startSig = parseFailureTitle(issueAddressIn(start.stderr)!).sig
    expect(startSig).not.toBe(firstSig)
  } finally {
    await Promise.all([removeProject(first), removeProject(second)])
  }
}

/** CLI-COMMANDS-REPORT-013 */
async function expectStartFailureOffersReport(project: Project): Promise<void> {
  // WHEN: `sovrium start` fails inside its startup, after the config validated
  const { stderr, exitCode } = await runIn(project, 'start', [project.configPath], {
    SOVRIUM_FAULT_INJECTION: 'start',
    PORT: '0',
  })

  // THEN: the start headline, and a prefilled bug report in place of the bare link
  expect(exitCode).toBe(1)
  expect(stderr).toContain('Sovrium failed to start')
  const url = issueAddressIn(stderr)
  expect(url, 'a prefilled issue address in the start output').toBeDefined()
  expect(url!.searchParams.get('template')).toBe('bug.yml')
  const title = parseFailureTitle(url!)
  expect(title.command).toBe('start')
  expect(title.errorClass).toBe('InjectedFaultError')
  expect(stderr).toContain('sovrium report --last-error')
}

/** CLI-COMMANDS-REPORT-014 — returns the address the crash printed. */
async function expectCrashOffersRedactedReport(project: Project): Promise<URL> {
  // WHEN: `sovrium validate` crashes, its error text holding a secret value
  const { stderr, exitCode } = await runIn(project, 'validate', ['app.yaml'], {
    SOVRIUM_FAULT_INJECTION: 'crash',
    SOVRIUM_FAULT_INJECTION_DETAIL: `while signing with ${WEBHOOK_SECRET}`,
    SHOP_WEBHOOK_SECRET: WEBHOOK_SECRET,
  })

  // THEN: the crash headline, and a report titled with the command that crashed
  expect(exitCode).toBe(1)
  expect(stderr).toContain('Unexpected failure — Sovrium changed nothing.')
  const url = issueAddressIn(stderr)
  expect(url, 'a prefilled issue address in the crash output').toBeDefined()
  const title = parseFailureTitle(url!)
  expect(title.command).toBe('validate')
  expect(title.errorClass).toBe('InjectedFaultError')

  // AND: the error text is there, minus the secret and the absolute directory
  const logs = url!.searchParams.get('logs') ?? ''
  expect(logs).toContain('Injected fault (crash) while running "validate"')
  expect(logs).toContain(REDACTED)
  expect(logs).not.toContain(WEBHOOK_SECRET)
  for (const spelling of spellingsOf(project.dir)) expect(logs).not.toContain(spelling)

  // AND: no secret anywhere in the output
  expect(stderr).not.toContain(WEBHOOK_SECRET)
  expect(stderr).not.toContain(ENCRYPTION_KEY)
  return url!
}

/** CLI-COMMANDS-REPORT-015 */
async function expectRefusalOffersNoReport(): Promise<void> {
  // GIVEN: a project whose config Sovrium refuses
  const project = await makeProject(REFUSED_APP_YAML)
  try {
    // WHEN: the operator starts it, then builds it
    const start = await runIn(project, 'start', [project.configPath], { PORT: '0' })
    const build = await runIn(project, 'build', [project.configPath])

    // THEN: both refuse, naming the problem, with no issue address and no hint
    for (const run of [start, build]) {
      expect(run.exitCode).toBe(1)
      expect(run.stderr).toContain('colour')
      expect(`${run.stdout}${run.stderr}`).not.toContain('github.com/sovrium/sovrium/issues')
      expect(`${run.stdout}${run.stderr}`).not.toContain('--last-error')
    }

    // AND: nothing was kept for --last-error to find
    const last = await report(project, ['--last-error'])
    expect(last.exitCode).toBe(1)
    expect(last.stdout.trim()).toBe('')
    expect(last.stderr).toMatch(/no failure/i)
  } finally {
    await removeProject(project)
  }
}

/** CLI-COMMANDS-REPORT-019 */
async function expectMissingEnvOffersNoReport(): Promise<void> {
  // GIVEN: a project whose config requires LEADS_WEBHOOK_TOKEN, started without it
  const project = await makeProject(REQUIRED_ENV_APP_YAML)
  try {
    // WHEN: the operator starts it
    const start = await runIn(project, 'start', [project.configPath], { PORT: '0' })

    // THEN: it does not start, and says which variable to set
    expect(start.exitCode).toBe(1)
    expect(start.stderr).toContain('LEADS_WEBHOOK_TOKEN')

    // AND: it is the operator's to fix, so no bug report is offered for it
    const output = `${start.stdout}${start.stderr}`
    expect(output).not.toContain('github.com/sovrium/sovrium/issues')
    expect(output).not.toContain('--last-error')
    expect(output).not.toMatch(/report it/i)

    // AND: nothing was kept for --last-error to find
    const last = await report(project, ['--last-error'])
    expect(last.exitCode).toBe(1)
    expect(last.stdout.trim()).toBe('')
  } finally {
    await removeProject(project)
  }
}

/** CLI-COMMANDS-REPORT-016 */
async function expectLastErrorReprints(project: Project, printed: URL): Promise<void> {
  // WHEN: the operator asks for the last failure again
  const { stdout, exitCode } = await report(project, ['--last-error'])

  // THEN: the very address the failure printed
  expect(exitCode).toBe(0)
  expect(onlyAddress(stdout).toString()).toBe(printed.toString())

  // AND: what Sovrium kept holds no secret and no absolute directory
  const kept = filesUnder(project.dataDir).join('\n')
  expect(kept).not.toContain(WEBHOOK_SECRET)
  expect(kept).not.toContain(ENCRYPTION_KEY)
  for (const spelling of spellingsOf(project.dir)) expect(kept).not.toContain(spelling)
}

/** CLI-COMMANDS-REPORT-017 */
async function expectRequestIdFindsServerError(project: Project): Promise<void> {
  // GIVEN: a running server whose error page route throws outside production
  const server = await startCliWithConfigFile(project.configPath, { dataDir: project.dataDir })
  // The log line for the request is written after it, so listening from here on is enough.
  const logged: string[] = []
  server.process.stdout?.on('data', (data: Buffer) => logged.push(data.toString()))
  server.process.stderr?.on('data', (data: Buffer) => logged.push(data.toString()))
  try {
    // WHEN: a request meets that internal error
    const response = await fetch(`${server.url}/test/error`, {
      headers: { Accept: 'text/html' },
    })
    expect(response.status).toBe(500)
    const requestId = response.headers.get('x-request-id') ?? ''
    expect(requestId).not.toBe('')

    // AND: the operator reports it by its id, where the server runs
    const { stdout, exitCode } = await report(project, ['--request-id', requestId])

    // THEN: a prefilled report of that server error, naming the request id
    expect(exitCode).toBe(0)
    const url = onlyAddress(stdout)
    expect(url.searchParams.get('template')).toBe('bug.yml')
    // (The title's first word names where the failure happened; which word a
    // request report carries is ADMIN-REPORTS-ADDRESSES-009's, the console's
    // twin of this address.)
    const title = parseFailureTitle(url)
    expect(title.errorClass).toBe('Error')
    expect(url.searchParams.get('logs') ?? '').toContain(requestId)

    // AND: its signature is the one the server log printed for the same request
    await expect.poll(() => logged.join('').includes(requestId), { timeout: 10_000 }).toBe(true)
    const logLine = logged
      .join('')
      .split('\n')
      .find((line: string) => line.includes(requestId) && line.includes('[sig:'))
    expect(logLine, 'the server log line for this request').toBeDefined()
    expect(logLine).toContain(`[sig:${title.sig}]`)

    // WHEN: an id the server never answered
    const unknown = await report(project, ['--request-id', 'not-a-recorded-request'])

    // THEN: refused, with nothing on stdout
    expect(unknown.exitCode).toBe(1)
    expect(unknown.stdout.trim()).toBe('')
  } finally {
    await server.cleanup()
  }
}

/** CLI-COMMANDS-REPORT-020 */
async function expectRequestIdPrintsOperatorFix(): Promise<void> {
  // GIVEN: a served project whose orders anyone may read, on a SQLite file it owns
  const project = await makeProject(PUBLIC_ORDERS_APP_YAML)
  const databaseFile = join(project.dir, 'orders.db')
  const server = await startCliWithConfigFile(project.configPath, {
    dataDir: project.dataDir,
    databaseUrl: `file:${databaseFile}`,
  })
  try {
    // AND: the control — the table is readable before anything is dropped
    expect((await fetch(`${server.url}/api/tables/orders/records`)).status).toBe(200)

    // AND: the table dropped outside Sovrium, under the running server
    const { Database } = await import('bun:sqlite')
    const db = new Database(databaseFile)
    try {
      db.run('DROP TABLE orders')
    } finally {
      db.close()
    }

    // WHEN: a read meets the missing table, and the operator reports it by its id
    const failed = await fetch(`${server.url}/api/tables/orders/records`)
    expect(failed.status).toBe(500)
    const requestId = failed.headers.get('x-request-id') ?? ''
    expect(requestId).not.toBe('')
    const { stdout, stderr, exitCode } = await report(project, ['--request-id', requestId])

    // THEN: no address — it is the operator's to fix, not a bug
    expect(exitCode).toBe(1)
    expect(stdout.trim()).toBe('')
    expect(`${stdout}${stderr}`).not.toContain('github.com/sovrium/sovrium/issues')

    // AND: stderr names the request and says what to do about the missing table
    expect(stderr).toContain(requestId)
    expect(stderr).toMatch(/missing from its database/i)
  } finally {
    await server.cleanup()
    await removeProject(project)
  }
}

/** A loopback port nothing listens on: bound, read, released. */
async function closedPort(): Promise<number> {
  const probe = createServer()
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve))
  const address = probe.address()
  const port = typeof address === 'object' && address !== null ? address.port : 0
  await new Promise<void>((resolve) => probe.close(() => resolve()))
  return port
}

/**
 * A start the operator can fix: it names what to correct, offers no issue
 * address and no `--last-error` hint, and keeps nothing for `--last-error`.
 */
async function expectStartOffersNoReport(
  env: Record<string, string>,
  names: string
): Promise<void> {
  const project = await makeProject()
  try {
    // WHEN: the operator starts the project
    const start = await runIn(project, 'start', [project.configPath], { PORT: '0', ...env })

    // THEN: it does not start, and names what to correct
    expect(start.exitCode).toBe(1)
    expect(start.stderr).toContain(names)

    // AND: no bug report is offered for it, nor the way back to one
    const output = `${start.stdout}${start.stderr}`
    expect(output).not.toContain('github.com/sovrium/sovrium/issues')
    expect(output).not.toContain('--last-error')

    // AND: nothing was kept for --last-error to find
    const last = await report(project, ['--last-error'])
    expect(last.exitCode).toBe(1)
    expect(last.stdout.trim()).toBe('')
  } finally {
    await removeProject(project)
  }
}

/** CLI-COMMANDS-REPORT-021 */
async function expectInvalidEnvOffersNoReport(): Promise<void> {
  // GIVEN: an operator timezone that names no zone
  await expectStartOffersNoReport({ SOVRIUM_TIMEZONE: 'Mars/Olympus_Mons' }, 'SOVRIUM_TIMEZONE')
}

/** CLI-COMMANDS-REPORT-026 */
async function expectFaultInjectionRefusedOnPublicOrigin(): Promise<void> {
  // GIVEN: the failure seam asked for on a deployment whose public origin is
  // not loopback — a test setting that reached a real server
  await expectStartOffersNoReport(
    { SOVRIUM_FAULT_INJECTION: 'start', BASE_URL: 'https://app.example.com' },
    'SOVRIUM_FAULT_INJECTION'
  )

  // AND: the refusal names the origin that made the deployment public, so the
  // operator knows the variable is a local setting rather than a broken one
  const project = await makeProject()
  try {
    const start = await runIn(project, 'start', [project.configPath], {
      PORT: '0',
      SOVRIUM_FAULT_INJECTION: 'start',
      BASE_URL: 'https://app.example.com',
    })
    expect(start.stderr).toContain('BASE_URL')
    expect(start.stderr).not.toContain('InjectedFaultError')
  } finally {
    await removeProject(project)
  }
}

/** CLI-COMMANDS-REPORT-022 */
async function expectUnreachableDatabaseOffersNoReport(): Promise<void> {
  // GIVEN: a PostgreSQL DATABASE_URL nobody listens on
  const port = String(await closedPort())
  await expectStartOffersNoReport(
    { DATABASE_URL: `postgres://bakery:bakery-pw@127.0.0.1:${port}/orders` },
    'DATABASE_URL'
  )
}

/** CLI-COMMANDS-REPORT-018 */
async function expectHelpNamesEveryFlag(): Promise<void> {
  // WHEN: the verb's own help is asked for
  const help = await captureCliCommand('report', ['--help'])

  // THEN: its usage names every flag
  expect(help.exitCode).toBe(0)
  for (const flag of [
    '--config',
    '--feature',
    '--security',
    '--last-error',
    '--request-id',
    '--open',
  ]) {
    expect(help.stdout).toContain(flag)
  }
  for (const kind of FEATURE_KINDS) expect(help.stdout).toContain(kind)

  // AND: the CLI's help lists the verb
  const top = await captureCliCommand('--help')
  expect(top.exitCode).toBe(0)
  expect(top.stdout).toMatch(/^\s+sovrium report\b/m)
}

/** The kind every crash report is filed under (the bug form's `bug-kind` option). */
const CRASH_KIND = 'crash-or-data-loss'

/**
 * The search address a crash report names beside its form address, parsed:
 * the repository's issue list, every state, for that signature. It must NOT
 * be the new-issue page, and it must not filter on `is:open` — a closed match
 * fixed in a released version is how a regression is recognised.
 */
function signatureSearchIn(text: string): URL | undefined {
  const match = text.match(/https:\/\/github\.com\/sovrium\/sovrium\/issues\?q=\S+/)
  return match === null ? undefined : new URL(match[0])
}

/** The query a signature's search carries: issues only, every state, the signature as a phrase. */
const signatureQuery = (sig: string): string => `is:issue "sig:${sig}"`

/**
 * A crash report's two required choices, filled in: the address sets `domain`
 * and `bug-kind`, and the `Environment:` block at the head of `steps` repeats
 * them, since GitHub documents address prefill for text fields only.
 */
function expectCrashChoicesPrefilled(url: URL, domain: string): void {
  expect(url.searchParams.get('domain')).toBe(domain)
  expect(url.searchParams.get('bug-kind')).toBe(CRASH_KIND)
  const steps = linesOf(url.searchParams.get('steps'))
  expect(steps[0]).toBe('Environment:')
  expect(steps).toContain(`- domain: ${domain}`)
  expect(steps).toContain(`- bug-kind: ${CRASH_KIND}`)
}

/**
 * What a person reads on stderr beside a crash report's address: where to
 * search for the signature first, and the Domain and the Kind of bug to pick
 * on the page — an address may set the two dropdowns and still show them
 * unselected. The wording is free; the line must name the field and the value.
 */
function expectChoicesAndSearchNamed(stderr: string, domain: string, sig: string): void {
  const search = signatureSearchIn(stderr)
  expect(search, 'a signature search address on stderr').toBeDefined()
  expect(search!.pathname).toBe('/sovrium/sovrium/issues')
  expect(search!.searchParams.get('q')).toBe(signatureQuery(sig))
  expect(stderr).toMatch(new RegExp(`Domain\\b[^\\n]*\\b${domain}\\b`))
  expect(stderr).toMatch(new RegExp(`Kind of bug\\b[^\\n]*\\b${CRASH_KIND}\\b`))
}

/** CLI-COMMANDS-REPORT-023 */
async function expectFailureReportPrefillsChoices(project: Project): Promise<void> {
  // WHEN: a build cannot open its database
  const { stderr, exitCode } = await failBuild(project)
  expect(exitCode).toBe(1)
  const url = issueAddressIn(stderr)
  expect(url, 'a prefilled issue address in the build output').toBeDefined()
  const { sig } = parseFailureTitle(url!)

  // THEN: the bug form's Domain and Kind of bug are chosen — `build` has no
  // domain of its own, so it reports under `cli`; a failure with a signature
  // is a crash
  expectCrashChoicesPrefilled(url!, 'cli')

  // AND: the verification says how to check the fix
  expect(url!.searchParams.get('verification')).toBe(
    `Re-run \`sovrium build\`; the \`[sig:${sig}]\` failure no longer appears.`
  )

  // AND: the output says where to look for an existing report of it first
  const search = signatureSearchIn(stderr)
  expect(search, 'a signature search address in the build output').toBeDefined()
  expect(search!.searchParams.get('q')).toBe(signatureQuery(sig))

  // AND (control): with nothing failed, `sovrium report` chooses neither and
  // writes no verification — it cannot know them
  const plain = onlyAddress((await report(project)).stdout)
  expect(plain.searchParams.has('domain')).toBe(false)
  expect(plain.searchParams.has('bug-kind')).toBe(false)
  expect(plain.searchParams.has('verification')).toBe(false)
}

/** CLI-COMMANDS-REPORT-024 */
async function expectLastErrorNamesChoicesAndSearch(project: Project): Promise<void> {
  // GIVEN: a build failed in this project
  const failed = issueAddressIn((await failBuild(project)).stderr)
  expect(failed, 'a prefilled issue address in the build output').toBeDefined()
  const { sig } = parseFailureTitle(failed!)

  // WHEN: the operator asks for that report again
  const { stdout, stderr, exitCode } = await report(project, ['--last-error'])

  // THEN: stdout is still the address alone, the one the build printed
  expect(exitCode).toBe(0)
  const url = onlyAddress(stdout)
  expect(url.toString()).toBe(failed!.toString())
  expectCrashChoicesPrefilled(url, 'cli')

  // AND: stderr names the search for its signature, and the two choices to
  // check on the page
  expectChoicesAndSearchNamed(stderr, 'cli', sig)
}

/** CLI-COMMANDS-REPORT-025 */
async function expectRequestIdReportPrefillsChoices(project: Project): Promise<void> {
  // GIVEN: a running server whose error page route throws outside production
  const server = await startCliWithConfigFile(project.configPath, { dataDir: project.dataDir })
  try {
    // AND: a request met that internal error
    const response = await fetch(`${server.url}/test/error`, { headers: { Accept: 'text/html' } })
    expect(response.status).toBe(500)
    const requestId = response.headers.get('x-request-id') ?? ''
    expect(requestId).not.toBe('')

    // WHEN: the operator reports it by its id
    const { stdout, stderr, exitCode } = await report(project, ['--request-id', requestId])

    // THEN: a server answer reports under `api`, as a crash
    expect(exitCode).toBe(0)
    const url = onlyAddress(stdout)
    const { sig } = parseFailureTitle(url)
    expectCrashChoicesPrefilled(url, 'api')

    // AND: the verification says how to check the fix
    expect(url.searchParams.get('verification')).toBe(
      `Repeat the request; the server no longer answers an internal error with \`[sig:${sig}]\`.`
    )

    // AND: stderr names the search for its signature and the two choices
    expectChoicesAndSearchNamed(stderr, 'api', sig)
  } finally {
    await server.cleanup()
  }
}

// ─── Tests ────────────────────────────────────────────────────────────────────

test.describe('US-CLI-COMMANDS-REPORT: `sovrium report` and the report a failure offers', () => {
  // A project most criteria share: a valid config and its own data dir.
  let project: Project

  test.beforeEach(async () => {
    project = await makeProject()
  })

  test.afterEach(async () => {
    await removeProject(project)
  })

  test(
    'CLI-COMMANDS-REPORT-001: `sovrium report` prints the bug form address with version, os, install channel and database, and no privileged keys',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a project whose config validates (beforeEach)
      // WHEN/THEN: see expectBugAddressPrefilled
      await expectBugAddressPrefilled(project)
    }
  )

  test(
    'CLI-COMMANDS-REPORT-002: the install channel names Docker, Homebrew, Scoop, Desktop app, or Built from source',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a project whose config validates (beforeEach)
      // WHEN/THEN: see expectInstallChannelNamed
      await expectInstallChannelNamed(project)
    }
  )

  test(
    'CLI-COMMANDS-REPORT-003: a Postgres DATABASE_URL reads PostgreSQL without connecting and without its password',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a project whose config validates (beforeEach)
      // WHEN/THEN: see expectDatabaseReadWithoutConnecting
      await expectDatabaseReadWithoutConnecting(project)
    }
  )

  test(
    'CLI-COMMANDS-REPORT-004: a validating config opens logs with the validate result; a refused one prints no address',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a valid, a refused and an empty project
      // WHEN/THEN: see expectConfigurationErrorsAreNotBugs
      await expectConfigurationErrorsAreNotBugs()
    }
  )

  test(
    'CLI-COMMANDS-REPORT-005: --config attaches the config with credentials and secret values redacted and no seed data',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a config holding secrets and a seed file holding a customer
      // WHEN/THEN: see expectConfigAttachedRedacted
      await expectConfigAttachedRedacted()
    }
  )

  test(
    'CLI-COMMANDS-REPORT-006: an oversized report cuts logs first, then the attachment, each with a marker, and stays within 6,000 characters',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a 240-table config
      // WHEN/THEN: see expectAddressCapped
      await expectAddressCapped()
    }
  )

  test(
    'CLI-COMMANDS-REPORT-007: --feature selects the config-option, engine-primitive or recipe form and fills nothing in',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a project whose config validates (beforeEach)
      // WHEN/THEN: see expectFeatureFormsSelected
      await expectFeatureFormsSelected(project)
    }
  )

  test(
    'CLI-COMMANDS-REPORT-008: --security prints the bare advisory address and attaches nothing, whatever else is asked',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a project whose config validates (beforeEach)
      // WHEN/THEN: see expectSecurityAttachesNothing
      await expectSecurityAttachesNothing(project)
    }
  )

  test(
    'CLI-COMMANDS-REPORT-009: --open hands the browser the printed address, and without a browser still prints it',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a project whose config validates (beforeEach)
      // WHEN/THEN: see expectOpenHandsTheSameAddress
      await expectOpenHandsTheSameAddress(project)
    }
  )

  test(
    'CLI-COMMANDS-REPORT-010: no form of the verb opens a network connection',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a project whose config validates (beforeEach)
      // WHEN/THEN: see expectNoNetworkConnection
      await expectNoNetworkConnection(project)
    }
  )

  test(
    'CLI-COMMANDS-REPORT-011: a failed build keeps its headline and offers a prefilled report titled build: <class> [sig:…]',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a project whose database file is not a SQLite database
      // WHEN/THEN: see expectBuildFailureOffersReport
      await expectBuildFailureOffersReport(project)
    }
  )

  test(
    'CLI-COMMANDS-REPORT-012: one failure gives one signature across directories, another failure another',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: two projects in two directories
      // WHEN/THEN: see expectSignatureStable
      await expectSignatureStable()
    }
  )

  test(
    'CLI-COMMANDS-REPORT-013: a failed start keeps its headline and offers a prefilled report titled start: <class> [sig:…]',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a project whose config validates (beforeEach)
      // WHEN/THEN: see expectStartFailureOffersReport
      await expectStartFailureOffersReport(project)
    }
  )

  test(
    'CLI-COMMANDS-REPORT-014: a crash keeps its headline and offers a report titled with the command, without secrets or paths',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a project whose config validates (beforeEach)
      // WHEN/THEN: see expectCrashOffersRedactedReport
      await expectCrashOffersRedactedReport(project)
    }
  )

  test(
    'CLI-COMMANDS-REPORT-015: a refused config prints no issue address, no hint, and leaves nothing for --last-error',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a project whose config Sovrium refuses
      // WHEN/THEN: see expectRefusalOffersNoReport
      await expectRefusalOffersNoReport()
    }
  )

  test(
    'CLI-COMMANDS-REPORT-016: --last-error reprints the last failure address, keeps no secret, and exits 1 with none kept',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: no failure has happened in this project yet
      const before = await report(project, ['--last-error'])
      expect(before.exitCode).toBe(1)
      expect(before.stdout.trim()).toBe('')

      // WHEN: a command crashes in it, then the operator asks again
      const printed = await expectCrashOffersRedactedReport(project)

      // THEN: see expectLastErrorReprints
      await expectLastErrorReprints(project, printed)
    }
  )

  test(
    'CLI-COMMANDS-REPORT-017: --request-id reports a recorded server error by its id, with the log signature, and refuses an unknown id',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a project whose config validates (beforeEach), served
      // WHEN/THEN: see expectRequestIdFindsServerError
      await expectRequestIdFindsServerError(project)
    }
  )

  test(
    'CLI-COMMANDS-REPORT-018: report --help names every flag, and sovrium --help lists report',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the CLI
      // WHEN/THEN: see expectHelpNamesEveryFlag
      await expectHelpNamesEveryFlag()
    }
  )

  test(
    'CLI-COMMANDS-REPORT-019: a start missing a required environment variable names the variable, offers no issue address and no hint, and leaves nothing for --last-error',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a project whose config requires a variable the start is not given
      // WHEN/THEN: see expectMissingEnvOffersNoReport
      await expectMissingEnvOffersNoReport()
    }
  )

  test(
    'CLI-COMMANDS-REPORT-020: --request-id with the id of a server error the operator can fix prints that fix on stderr, no address, and exits 1',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a served project whose table is dropped under it
      // WHEN/THEN: see expectRequestIdPrintsOperatorFix
      await expectRequestIdPrintsOperatorFix()
    }
  )

  test(
    'CLI-COMMANDS-REPORT-021: a start refused for an invalid environment variable names the variable, offers no issue address and no hint, and leaves nothing for --last-error',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a project started with a timezone that names no zone
      // WHEN/THEN: see expectInvalidEnvOffersNoReport
      await expectInvalidEnvOffersNoReport()
    }
  )

  test(
    'CLI-COMMANDS-REPORT-022: a start that cannot reach its PostgreSQL database names DATABASE_URL, offers no issue address and no hint, and leaves nothing for --last-error',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a project whose DATABASE_URL names a port nobody listens on
      // WHEN/THEN: see expectUnreachableDatabaseOffersNoReport
      await expectUnreachableDatabaseOffersNoReport()
    }
  )

  test(
    'CLI-COMMANDS-REPORT-023: a failure report chooses the Domain and Kind of bug, says how to verify the fix, and names the search for its signature; a plain report chooses neither',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a project whose build cannot open its database
      // WHEN/THEN: see expectFailureReportPrefillsChoices
      await expectFailureReportPrefillsChoices(project)
    }
  )

  test(
    'CLI-COMMANDS-REPORT-024: --last-error names on stderr the search for the failure signature and the Domain and Kind of bug to pick, and prints the same address alone on stdout',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a build failed in this project
      // WHEN/THEN: see expectLastErrorNamesChoicesAndSearch
      await expectLastErrorNamesChoicesAndSearch(project)
    }
  )

  test(
    'CLI-COMMANDS-REPORT-025: --request-id reports a server error under the api domain as a crash, with a verification line, and names its signature search and the two choices on stderr',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a served project whose error route throws
      // WHEN/THEN: see expectRequestIdReportPrefillsChoices
      await expectRequestIdReportPrefillsChoices(project)
    }
  )

  test(
    'CLI-COMMANDS-REPORT-026: a start whose public origin is not loopback refuses SOVRIUM_FAULT_INJECTION, naming the variable and BASE_URL, and offers no issue address',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a project started behind a public https origin with the seam set
      // WHEN/THEN: see expectFaultInjectionRefusedOnPublicOrigin
      await expectFaultInjectionRefusedOnPublicOrigin()
    }
  )

  // ─── @regression ────────────────────────────────────────────────────────────

  test(
    'CLI-COMMANDS-REPORT-REGRESSION: a person checks their config, reports a bug with it attached, finds the private form, and reports a failed build from its stored copy',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      test.setTimeout(300_000)

      await test.step('CLI-COMMANDS-REPORT-001: the bug form address, prefilled', async () => {
        await expectBugAddressPrefilled(project)
      })

      await test.step('CLI-COMMANDS-REPORT-002: the install channel named', async () => {
        await expectInstallChannelNamed(project)
      })

      await test.step('CLI-COMMANDS-REPORT-003: the database read without connecting', async () => {
        await expectDatabaseReadWithoutConnecting(project)
      })

      await test.step('CLI-COMMANDS-REPORT-004: a configuration error is not a bug', async () => {
        await expectConfigurationErrorsAreNotBugs()
      })

      await test.step('CLI-COMMANDS-REPORT-005: --config attached, redacted', async () => {
        await expectConfigAttachedRedacted()
      })

      await test.step('CLI-COMMANDS-REPORT-006: the address stays within 6,000 characters', async () => {
        await expectAddressCapped()
      })

      await test.step('CLI-COMMANDS-REPORT-007: the three feature forms', async () => {
        await expectFeatureFormsSelected(project)
      })

      await test.step('CLI-COMMANDS-REPORT-008: --security attaches nothing', async () => {
        await expectSecurityAttachesNothing(project)
      })

      await test.step('CLI-COMMANDS-REPORT-009: --open hands the same address', async () => {
        await expectOpenHandsTheSameAddress(project)
      })

      await test.step('CLI-COMMANDS-REPORT-010: no network connection', async () => {
        await expectNoNetworkConnection(project)
      })

      await test.step('CLI-COMMANDS-REPORT-013: a failed start offers a report', async () => {
        await expectStartFailureOffersReport(project)
      })

      await test.step('CLI-COMMANDS-REPORT-015: a refusal offers none', async () => {
        await expectRefusalOffersNoReport()
      })

      await test.step('CLI-COMMANDS-REPORT-019: a missing required variable offers none', async () => {
        await expectMissingEnvOffersNoReport()
      })

      await test.step('CLI-COMMANDS-REPORT-021: an invalid variable offers none', async () => {
        await expectInvalidEnvOffersNoReport()
      })

      await test.step('CLI-COMMANDS-REPORT-022: an unreachable database offers none', async () => {
        await expectUnreachableDatabaseOffersNoReport()
      })

      await test.step('CLI-COMMANDS-REPORT-026: the failure seam on a public origin is refused, offering none', async () => {
        await expectFaultInjectionRefusedOnPublicOrigin()
      })

      await test.step('CLI-COMMANDS-REPORT-020: --request-id prints the fix of an operator-fixable error', async () => {
        await expectRequestIdPrintsOperatorFix()
      })

      // The build failure, the crash and their stored copies run last: each
      // replaces the failure the project keeps, so 016 must read the crash's.
      let buildAddress: URL | undefined

      await test.step('CLI-COMMANDS-REPORT-011: a failed build offers a report', async () => {
        buildAddress = await expectBuildFailureOffersReport(project)
      })

      await test.step('CLI-COMMANDS-REPORT-012: one failure, one signature', async () => {
        await expectSignatureStable()
      })

      await test.step('CLI-COMMANDS-REPORT-016: --last-error reprints the build report', async () => {
        await expectLastErrorReprints(project, buildAddress!)
      })

      await test.step('CLI-COMMANDS-REPORT-023: a failure report chooses the Domain and Kind of bug', async () => {
        await expectFailureReportPrefillsChoices(project)
      })

      await test.step('CLI-COMMANDS-REPORT-024: --last-error names the search and the choices', async () => {
        await expectLastErrorNamesChoicesAndSearch(project)
      })

      await test.step('CLI-COMMANDS-REPORT-014: a crash offers a redacted report', async () => {
        const crashAddress = await expectCrashOffersRedactedReport(project)
        await expectLastErrorReprints(project, crashAddress)
      })

      await test.step('CLI-COMMANDS-REPORT-017: --request-id finds a server error', async () => {
        await expectRequestIdFindsServerError(project)
      })

      await test.step('CLI-COMMANDS-REPORT-025: --request-id reports under api, as a crash', async () => {
        await expectRequestIdReportPrefillsChoices(project)
      })

      await test.step('CLI-COMMANDS-REPORT-018: the help names every flag', async () => {
        await expectHelpNamesEveryFlag()
      })
    }
  )
})
