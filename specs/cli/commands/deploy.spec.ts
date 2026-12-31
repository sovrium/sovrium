/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { execFile } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { countSubmissionsByFormName, test, expect } from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'
import {
  LOOPBACK_OPT_IN,
  makeHome,
  removeHome,
  startCli,
  writeCredentials,
} from './fixtures/cloud-cli'
import {
  NO_SEED_MESSAGE,
  appVarsOf,
  cloudIntakeApp,
  deploymentRecords,
  seedApp,
  seedAppVar,
  seedPreviewDeployment,
  seedRunRows,
  setSeedRun,
  startPublicUrlStub,
  startThrottlingProxy,
  waitForSeedRuns,
} from './fixtures/cloud-intake'
import type { RunningCli } from './fixtures/cloud-cli'
import type { DeploymentRecord, ProxiedRequest, ThrottledRoute } from './fixtures/cloud-intake'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for `sovrium deploy`
 *
 * Source story: docs/user-stories/as-developer/cli/commands/deploy.md
 * Wire contract: src/domain/models/api/automations/automations.ts (deploy intake)
 * Stub cloud: specs/cli/commands/fixtures/cloud-intake.ts
 *
 * The previews that CLI-DEPLOY-044 to 047 promote are recorded by the test, so
 * these criteria do not depend on `sovrium preview` itself.
 *
 * The host is a REAL Sovrium app — the stub cloud's `deployments` bucket,
 * `deployments` table and `deploy` session webhook — so every request the CLI
 * makes lands on an engine primitive. In the real cloud a worker then moves
 * the deployment through its states; here THE TEST is that worker: it writes
 * the row's `status` with `executeQuery`, waiting for the CLI to print one
 * state before writing the next, so no transition can be skipped by timing.
 *
 * `deploy` reads the sign-in `sovrium login` stores. These specs write that
 * file directly (owner-only, the documented shape), so they depend on the
 * file's contract and not on `login` itself.
 */

const DEVELOPER = {
  name: 'Kofi Mensah',
  email: 'kofi.mensah@example.com',
  password: 'HarborLantern9!',
} as const

const APP_SLUG = 'atelier-crm'

const APP_YAML = [
  "name: '@atelier/crm'",
  'tables:',
  '  - id: 1',
  '    name: clients',
  '    fields:',
  '      - id: 1',
  '        name: name',
  '        type: single-line-text',
  '      - id: 2',
  '        name: city',
  '        type: single-line-text',
  '',
].join('\n')

const INDEX_HTML = '<!doctype html><title>Atelier CRM</title><h1>Clients</h1>\n'

/** Two clients, for the projects that deploy seed files with `--seed`. */
const CLIENTS_SEED = [
  'records:',
  '  - key: lumen',
  '    fields:',
  '      name: Lumen Ateliers',
  '      city: Lyon',
  '  - key: ferro',
  '    fields:',
  '      name: Ferro & Fils',
  '      city: Nantes',
  '',
].join('\n')

interface DeploymentRow {
  readonly id: number | string
  readonly app: string
  readonly status: string
  readonly url: string | null
  readonly object_key: string
  readonly sha256: string
  readonly config_hash: string
  readonly engine_version: string
  readonly idempotency_key: string
  readonly created_by: string | null
}

/** A project directory: `app.yaml` (by default the CRM's) and a `public/index.html`. */
const makeProject = async (appYaml: string = APP_YAML): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-deploy-project-'))
  await writeFile(join(dir, 'app.yaml'), appYaml)
  await mkdir(join(dir, 'public'))
  await writeFile(join(dir, 'public', 'index.html'), INDEX_HTML)
  return dir
}

/** Origin of the server this test booted. */
const originOf = async (page: Page): Promise<string> => {
  await page.goto('/')
  return new URL(page.url()).origin
}

/**
 * Sign the developer up in the browser, mint them a key, and store it as the
 * machine's sign-in for `host` — the file `sovrium login` writes. The apps
 * named in `apps` are created on their account first, as they would have been
 * on the cloud's `/apps` page, each served at `host` itself: the stub cloud
 * answers its own `/api/health`, so the address the CLI checks before it says
 * `Live at` answers.
 */
const signInMachine = async (
  page: Page,
  signUp: (user: typeof DEVELOPER) => Promise<{ readonly user: { readonly id: string } }>,
  home: string,
  cloud: {
    readonly host: string
    readonly executeQuery: ExecuteQueryFn
    readonly apps?: readonly string[]
  }
): Promise<{
  readonly userId: string
  readonly apiKey: string
  readonly appIds: Readonly<Record<string, string>>
}> => {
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
  const appIds: Record<string, string> = {}
  for (const slug of cloud.apps ?? [APP_SLUG]) {
    appIds[slug] = await seedApp(cloud.executeQuery, { slug, ownerId: user.id, url: cloud.host })
  }
  return { userId: user.id, apiKey: key, appIds }
}

const deploymentRows = async (executeQuery: ExecuteQueryFn): Promise<DeploymentRow[]> =>
  (
    await executeQuery(
      'SELECT id, app, status, url, object_key, sha256, config_hash, engine_version, idempotency_key, created_by FROM deployments ORDER BY id'
    )
  ).rows as DeploymentRow[]

/** The worker's write: move a deployment to `status`, with an optional report. */
const setStatus = async (
  executeQuery: ExecuteQueryFn,
  id: DeploymentRow['id'],
  status: string,
  report: string | null = null
): Promise<void> => {
  const updated = await executeQuery(
    'UPDATE deployments SET status = $1, report = $2 WHERE id = $3 RETURNING id',
    [status, report, id]
  )
  expect(updated.rows).toHaveLength(1)
}

/** Wait until the intake has recorded `count` deployments, and return them. */
const expectDeployments = async (
  executeQuery: ExecuteQueryFn,
  count: number
): Promise<DeploymentRow[]> => {
  await expect.poll(async () => (await deploymentRows(executeQuery)).length).toBe(count)
  return deploymentRows(executeQuery)
}

const deployEnv = (home: string): Record<string, string> => ({ HOME: home, ...LOOPBACK_OPT_IN })

/** Index of each pattern's first match in `text`, in the order given. */
const positionsOf = (text: string, patterns: readonly RegExp[]): number[] =>
  patterns.map((pattern) => text.search(pattern))

/** A loopback port nothing listens on. */
const closedPort = async (): Promise<number> => {
  const server = createServer()
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  const port = typeof address === 'object' && address !== null ? address.port : 0
  await new Promise<void>((resolve) => server.close(() => resolve()))
  return port
}

const run = promisify(execFile)

/** How the attempt before this one ended, as the cloud writes it on the row. */
interface PreviousAttempt {
  readonly status: string
  readonly error?: string
}

/**
 * The worker's write for a retry, on the row the CLI follows: the status, the
 * attempt it is on, and how the previous attempt ended. The JSON is written as
 * a literal so the same statement runs on SQLite and PostgreSQL; no value here
 * holds a quote.
 */
const setAttempt = async (
  executeQuery: ExecuteQueryFn,
  id: DeploymentRow['id'],
  write: {
    readonly status: string
    readonly attempt: number
    readonly previous: PreviousAttempt | null
  }
): Promise<void> => {
  const { status, attempt, previous } = write
  const previousJson = previous === null ? 'NULL' : `'${JSON.stringify(previous)}'`
  const updated = await executeQuery(
    `UPDATE deployments SET status = $1, attempt = $2, previous_attempt = ${previousJson} WHERE id = $3 RETURNING id`,
    [status, attempt, id]
  )
  expect(updated.rows).toHaveLength(1)
}

/** How many times `needle` appears in `text`. */
const occurrencesOf = (text: string, needle: string): number => text.split(needle).length - 1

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

const NODE_TIMEOUT = 'the node did not answer within 30 s'

/** The first attempt, as the cloud records it once it has failed. */
const FIRST_FAILED: PreviousAttempt = { status: 'failed', error: NODE_TIMEOUT }

// ─── Zero-config deploy: which app, creating it, its variables, its address ──

/** The CRM again, declaring the variables it needs to boot. */
const APP_YAML_WITH_ENV = [
  "name: '@atelier/crm'",
  'env:',
  '  - key: BREVO_API_KEY',
  '    description: Sends the invoice reminders',
  '  - key: HELLOASSO_CLIENT_ID',
  '    required: true',
  '  - key: SUPPORT_EMAIL',
  '    default: support@atelier-crm.example',
  '  - key: ANALYTICS_SITE_ID',
  '    required: false',
  'tables:',
  '  - id: 1',
  '    name: clients',
  '    fields:',
  '      - id: 1',
  '        name: name',
  '        type: single-line-text',
  '',
].join('\n')

/** The config `name` swapped for another, everything else as the CRM's. */
const appYamlNamed = (name: string): string =>
  APP_YAML.replace("name: '@atelier/crm'", `name: '${name}'`)

/** Where `sovrium deploy` remembers the app a project deploys to. */
const linkPathOf = (project: string): string => join(project, '.sovrium', 'cloud.json')

interface CloudLink {
  readonly version: number
  readonly host: string
  readonly app: string
  readonly linkedAt: string
}

const readLink = async (project: string): Promise<CloudLink> =>
  JSON.parse(await readFile(linkPathOf(project), 'utf8')) as CloudLink

const writeLink = async (project: string, link: CloudLink): Promise<void> => {
  await mkdir(join(project, '.sovrium'), { recursive: true })
  await writeFile(linkPathOf(project), `${JSON.stringify(link, undefined, 2)}\n`)
}

interface AppRow {
  readonly name: string
  readonly slug: string
  readonly created_by: string | null
}

const appRows = async (executeQuery: ExecuteQueryFn): Promise<AppRow[]> =>
  (await executeQuery('SELECT name, slug, created_by FROM apps ORDER BY id')).rows as AppRow[]

/** How many archives the cloud's deployments bucket holds. */
const uploadedArchives = async (executeQuery: ExecuteQueryFn): Promise<number> =>
  (
    await executeQuery('SELECT key FROM system.file_storage_metadata WHERE bucket = $1', [
      'deployments',
    ])
  ).rows.length

const ANOTHER_ACCOUNT = 'nW3qT8yLm2Rk5Vd9Xc1Bz7Fh4Jp6Gs0A'

/** The routes a busy cloud throttles (`CLI-DEPLOY-036` to `-040`), and the waits between them. */
const DEPLOYMENT_READ: ThrottledRoute = {
  method: 'GET',
  path: /^\/api\/tables\/deployments\/records\//,
}
const SEED_RUN_READ: ThrottledRoute = {
  method: 'GET',
  path: /^\/api\/tables\/seed_runs\/records\//,
}
const DEPLOY_INTAKE: ThrottledRoute = {
  method: 'POST',
  path: /^\/api\/automations\/deploy\/webhook/,
}

/** Milliseconds between each request and the one after it. */
const gapsBetween = (requests: readonly ProxiedRequest[]): number[] =>
  requests.slice(1).map((request, index) => request.at - (requests[index]?.at ?? request.at))

/** Margin under a requested wait for the two clocks reading it. */
const CLOCK_SLACK_MS = 300

/** The CRM again, with an email template it declares as a private asset. */
const APP_YAML_WITH_ASSET = [
  APP_YAML.trimEnd(),
  'assets:',
  '  - { path: templates/welcome.html }',
  'automations:',
  '  - name: welcome-client',
  '    trigger: { type: manual }',
  '    actions:',
  '      - name: send',
  '        type: email',
  '        operator: send',
  '        props:',
  '          to: contact@atelier-crm.example',
  '          subject: Bienvenue',
  '          template: { asset: templates/welcome.html }',
  '',
].join('\n')

const WELCOME_TEMPLATE = '<p>Bienvenue chez Atelier CRM.</p>\n'

/**
 * The CRM again, with three pages that read markdown from disk: a guide
 * `contentDir`, a changelog `markdown.file`, and an About page through a
 * page-level `source.file` alone.
 */
const APP_YAML_WITH_PAGES = [
  APP_YAML.trimEnd(),
  'pages:',
  '  - name: guide',
  '    path: /guide/:slug',
  '    components: []',
  '    contentDir: { directory: content/guide, slugFrom: filename }',
  '  - name: changelog',
  '    path: /changelog',
  '    components: []',
  '    markdown: { file: content/changelog.md }',
  '  - name: about',
  '    path: /about',
  '    components: []',
  '    source: { file: content/about.md }',
  '',
].join('\n')

/** The markdown those pages read, by path from the config's directory. */
const PAGE_MARKDOWN = {
  'content/guide/import-clients.md':
    '# Import your clients\n\nExport the spreadsheet as CSV, then drop it on the clients table.\n',
  'content/changelog.md': '# Changelog\n\n## v2.3.0\n\nQuotes can now be duplicated.\n',
  'content/about.md': '# About Atelier CRM\n\nBuilt for restoration studios in Lyon and Nantes.\n',
} as const

/** A project whose pages read {@link PAGE_MARKDOWN}, beside its `public/`. */
const makePagesProject = async (): Promise<string> => {
  const dir = await makeProject(APP_YAML_WITH_PAGES)
  for (const [path, text] of Object.entries(PAGE_MARKDOWN)) {
    await mkdir(join(dir, path, '..'), { recursive: true })
    await writeFile(join(dir, path), text)
  }
  return dir
}

/** Download the archive a deployment row names and unpack it under `dir`. */
const extractUploadedArchive = async (
  page: Page,
  row: DeploymentRow | undefined,
  dir: string
): Promise<void> => {
  const object = await page.request.get(`/api/buckets/deployments/files/${row?.object_key ?? ''}`)
  expect(object.status()).toBe(200)
  const archive = join(dir, 'bundle.tar.gz')
  await writeFile(archive, await object.body())
  await run('tar', ['-xzf', archive, '-C', dir])
}

/** The sha256 the cloud's recorded manifest lists for `path`, deployment by deployment. */
const recordedSha256Of = async (
  executeQuery: ExecuteQueryFn,
  deployment: number,
  path: string
): Promise<string | undefined> => {
  const { rows } = await executeQuery('SELECT manifest FROM deployments ORDER BY id')
  const manifest = JSON.parse(
    (rows[deployment] as { readonly manifest: string } | undefined)?.manifest ?? '{}'
  ) as { readonly entries?: ReadonlyArray<{ readonly path: string; readonly sha256: string }> }
  return manifest.entries?.find((entry) => entry.path === path)?.sha256
}

const sha256Hex = (text: string): string => createHash('sha256').update(text).digest('hex')

// ─── --from-preview: promote a preview (CLI-DEPLOY-044 to -047) ──────────────

/** The share address the cloud gave a preview of {@link APP_SLUG}. No spec fetches it. */
const PREVIEW_ADDRESS = 'https://preview-atelier-crm.cloud.sovrium.com'

const FROM_PREVIEW_WITHOUT_ID = '--from-preview is given no deployment id — nothing was sent.'

const ENV_PUSH_HINT = "Set them with 'sovrium env push <file>', then run the command again."

const PREVIEW_HINT = "Run 'sovrium preview' to make one, then deploy from the id it prints."

/** Wait until the cloud has recorded `count` deployments, previews included, and return them. */
const expectPromotions = async (
  executeQuery: ExecuteQueryFn,
  count: number
): Promise<DeploymentRecord[]> => {
  await expect.poll(async () => (await deploymentRecords(executeQuery)).length).toBe(count)
  return deploymentRecords(executeQuery)
}

test.describe('US-CLI-COMMANDS-DEPLOY: sovrium deploy ships an app to a Sovrium Cloud and waits until it is live', () => {
  test(
    'CLI-DEPLOY-001: without a sign-in for the host, sovrium deploy tells the developer to sign in and sends nothing',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a cloud, a project, and a machine that never signed in
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const project = await makeProject()
      const home = await makeHome()
      try {
        // WHEN: the developer deploys
        const unsigned = await captureCliCommand(
          'deploy',
          [join(project, 'app.yaml'), '--app', APP_SLUG, '--host', host],
          { env: deployEnv(home) }
        )

        // THEN: it says to sign in first, and nothing reached the cloud
        expect(unsigned.exitCode).toBe(1)
        expect(`${unsigned.stdout}${unsigned.stderr}`).toContain('sovrium login')
        expect(await deploymentRows(executeQuery)).toEqual([])

        // WHEN: the machine is signed in — but to another cloud
        await writeCredentials(home, {
          host: 'https://cloud.sovrium.com',
          apiKey: 'ypKiPtGbNJyaFvmldrvDQxAFIEtPNjAxkYxkcPzymFlOnalmZylTGwJfmHMrlFvK',
          keyId: 'KDkcNRCCGxbhGFgw5g4WEUa6ZAkLNmXX',
          createdAt: '2026-10-08T09:15:00.000Z',
        })
        const elsewhere = await captureCliCommand(
          'deploy',
          [join(project, 'app.yaml'), '--app', APP_SLUG, '--host', host],
          { env: deployEnv(home) }
        )

        // THEN: the same refusal — a key for one cloud is never sent to another
        expect(elsewhere.exitCode).toBe(1)
        expect(`${elsewhere.stdout}${elsewhere.stderr}`).toContain('sovrium login')
        expect(await deploymentRows(executeQuery)).toEqual([])
      } finally {
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-DEPLOY-002: sovrium deploy uploads the bundle, records the deployment as the signed-in user and prints each state until the app is live at its address',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a signed-in machine and a project
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makeProject()
      const extracted = await mkdtemp(join(tmpdir(), 'sovrium-deploy-object-'))
      const { userId } = await signInMachine(page, signUp, home, { host, executeQuery })
      let deploy: RunningCli | undefined
      try {
        // WHEN: the developer deploys, naming no host — the signed-in one is used
        deploy = startCli('deploy', [join(project, 'app.yaml'), '--app', APP_SLUG], {
          env: deployEnv(home),
        })

        // THEN: the deployment is reported queued, and recorded as the developer's
        await deploy.waitForOutput(/queued/i)
        const [row] = await expectDeployments(executeQuery, 1)
        expect(row?.app).toBe(APP_SLUG)
        expect(row?.status).toBe('queued')
        expect(row?.created_by).toBe(userId)
        expect(row?.idempotency_key).toMatch(/^[0-9a-f]{64}$/)

        // AND: the stored object IS the bundle the request describes — its bytes
        // hash to the request's sha256, and its manifest carries the request's
        // configHash and engine version
        const object = await page.request.get(
          `/api/buckets/deployments/files/${row?.object_key ?? ''}`
        )
        expect(object.status()).toBe(200)
        const bytes = await object.body()
        expect(createHash('sha256').update(bytes).digest('hex')).toBe(row?.sha256)
        const archive = join(extracted, 'bundle.tar.gz')
        await writeFile(archive, bytes)
        await run('tar', ['-xzf', archive, '-C', extracted])
        const manifest = JSON.parse(await readFile(join(extracted, 'manifest.json'), 'utf8')) as {
          readonly configHash: string
          readonly engine: { readonly minVersion: string }
          readonly app: { readonly name: string }
        }
        expect(manifest.app.name).toBe('@atelier/crm')
        expect(manifest.configHash).toBe(row?.config_hash)
        expect(manifest.engine.minVersion).toBe(row?.engine_version)
        expect(await readFile(join(extracted, 'public', 'index.html'), 'utf8')).toBe(INDEX_HTML)

        // WHEN: the cloud's worker moves the deployment through its states
        for (const [status, printed] of [
          ['validating', /validating/i],
          ['applying', /applying/i],
          ['waking-up', /waking up/i],
        ] as const) {
          await setStatus(executeQuery, row?.id ?? '', status)
          await deploy.waitForOutput(printed)
        }
        await setStatus(executeQuery, row?.id ?? '', 'live')

        // THEN: the command prints each state in order and ends on the live address
        const finished = await deploy.exited
        expect(finished.exitCode).toBe(0)
        expect(finished.stdout).toContain(`Live at ${host}`)
        const order = positionsOf(finished.stdout, [
          /queued/i,
          /validating/i,
          /applying/i,
          /waking up/i,
          /Live at/,
        ])
        expect(order.every((position) => position >= 0)).toBe(true)
        expect([...order].sort((a, b) => a - b)).toEqual(order)
      } finally {
        deploy?.kill()
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
        await rm(extracted, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-DEPLOY-003: sovrium deploy --no-wait prints the deployment and its first state and returns at once',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a signed-in machine, and a cloud whose worker never picks anything up
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makeProject()
      await signInMachine(page, signUp, home, { host, executeQuery })
      try {
        // WHEN: the developer deploys without waiting
        const result = await captureCliCommand(
          'deploy',
          [join(project, 'app.yaml'), '--app', APP_SLUG, '--host', host, '--no-wait'],
          { env: deployEnv(home), timeout: 60_000 }
        )

        // THEN: it returns — nobody moved the deployment, so it cannot have waited
        expect(result.exitCode).toBe(0)
        const [row] = await deploymentRows(executeQuery)
        expect(row?.status).toBe('queued')

        // AND: it names the deployment it recorded, and its state
        expect(result.stdout).toContain(String(row?.id))
        expect(result.stdout).toMatch(/queued/i)
        expect(result.stdout).not.toContain('Live at')
      } finally {
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    "CLI-DEPLOY-004: a deployment the host fails prints the host's report and exits 1",
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a deployment in progress
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makeProject()
      await signInMachine(page, signUp, home, { host, executeQuery })
      let deploy: RunningCli | undefined
      try {
        deploy = startCli(
          'deploy',
          [join(project, 'app.yaml'), '--app', APP_SLUG, '--host', host],
          { env: deployEnv(home) }
        )
        await deploy.waitForOutput(/queued/i)
        const [row] = await expectDeployments(executeQuery, 1)
        await setStatus(executeQuery, row?.id ?? '', 'validating')
        await deploy.waitForOutput(/validating/i)

        // WHEN: the cloud refuses the config it was given
        const report = [
          'tables[0].fields[1].type: "single-line-txt" is not a field type',
          'Did you mean "single-line-text"?',
        ].join('\n')
        await setStatus(executeQuery, row?.id ?? '', 'failed', report)

        // THEN: the command prints the cloud's report as is, and fails
        const finished = await deploy.exited
        expect(finished.exitCode).toBe(1)
        const output = `${finished.stdout}${finished.stderr}`
        expect(output).toMatch(/failed/i)
        expect(output).toContain('tables[0].fields[1].type: "single-line-txt" is not a field type')
        expect(output).toContain('Did you mean "single-line-text"?')
        expect(output).not.toContain('Live at')
      } finally {
        deploy?.kill()
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-DEPLOY-005: deploying unchanged content again answers the first deployment and records nothing new; a changed file or another app is a new deployment',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a project already deployed and live
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makeProject()
      await signInMachine(page, signUp, home, {
        host,
        executeQuery,
        apps: [APP_SLUG, 'atelier-crm-staging'],
      })
      const deployTo = (app: string, ...flags: string[]) =>
        captureCliCommand(
          'deploy',
          [join(project, 'app.yaml'), '--app', app, '--host', host, ...flags],
          {
            env: deployEnv(home),
            timeout: 60_000,
          }
        )
      try {
        const first = await deployTo(APP_SLUG, '--no-wait')
        expect(first.exitCode).toBe(0)
        const [deployed] = await expectDeployments(executeQuery, 1)
        await setStatus(executeQuery, deployed?.id ?? '', 'live')

        // WHEN: the developer deploys the same content again — a fresh bundle,
        // written at another time
        const again = await deployTo(APP_SLUG)

        // THEN: the cloud answers the first deployment, and nothing new is recorded
        expect(again.exitCode).toBe(0)
        expect(again.stdout).toContain(`Already deployed (revision ${String(deployed?.id)})`)
        expect(await deploymentRows(executeQuery)).toHaveLength(1)

        // WHEN: a file changes and the developer deploys
        await writeFile(
          join(project, 'public', 'index.html'),
          '<!doctype html><title>Atelier CRM</title><h1>Clients and invoices</h1>\n'
        )
        const changed = await deployTo(APP_SLUG, '--no-wait')

        // THEN: it is a new deployment
        expect(changed.exitCode).toBe(0)
        const afterChange = await expectDeployments(executeQuery, 2)
        expect(afterChange[1]?.idempotency_key).not.toBe(afterChange[0]?.idempotency_key)

        // WHEN: the same content is deployed to another app
        const staging = await deployTo('atelier-crm-staging', '--no-wait')

        // THEN: that is a new deployment too
        expect(staging.exitCode).toBe(0)
        const rows = await expectDeployments(executeQuery, 3)
        expect(rows[2]?.app).toBe('atelier-crm-staging')
      } finally {
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    "CLI-DEPLOY-006: an archive over the host's upload limit is refused with the limit named, and no deployment is recorded",
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a cloud accepting archives of 4096 bytes at most, and a project
      // carrying 64 KB of incompressible media
      await startServerWithSchema(cloudIntakeApp({ maxBundleBytes: 4096 }))
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makeProject()
      await writeFile(join(project, 'public', 'hero.bin'), randomBytes(64 * 1024))
      await signInMachine(page, signUp, home, { host, executeQuery })
      try {
        // WHEN: the developer deploys
        const refused = await captureCliCommand(
          'deploy',
          [join(project, 'app.yaml'), '--app', APP_SLUG, '--host', host, '--no-wait'],
          { env: deployEnv(home), timeout: 60_000 }
        )

        // THEN: the upload is refused, the limit is named, and nothing is recorded
        expect(refused.exitCode).toBe(1)
        expect(`${refused.stdout}${refused.stderr}`).toContain('4096')
        expect(await deploymentRows(executeQuery)).toEqual([])

        // WHEN: the media is removed and the developer deploys again
        await rm(join(project, 'public', 'hero.bin'))
        const accepted = await captureCliCommand(
          'deploy',
          [join(project, 'app.yaml'), '--app', APP_SLUG, '--host', host, '--no-wait'],
          { env: deployEnv(home), timeout: 60_000 }
        )

        // THEN: the same cloud records it — the size was the only reason
        expect(accepted.exitCode).toBe(0)
        await expectDeployments(executeQuery, 1)
      } finally {
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-DEPLOY-007: with SOVRIUM_DISABLE_NETWORK=1, sovrium deploy is refused before any request',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a signed-in machine with the network switched off
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makeProject()
      await signInMachine(page, signUp, home, { host, executeQuery })
      try {
        // WHEN: the developer deploys
        const result = await captureCliCommand(
          'deploy',
          [join(project, 'app.yaml'), '--app', APP_SLUG, '--host', host],
          { env: { ...deployEnv(home), SOVRIUM_DISABLE_NETWORK: '1' } }
        )

        // THEN: it is refused, naming the variable, and the cloud saw nothing
        expect(result.exitCode).toBe(1)
        expect(`${result.stdout}${result.stderr}`).toContain('SOVRIUM_DISABLE_NETWORK')
        expect(await deploymentRows(executeQuery)).toEqual([])
      } finally {
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-DEPLOY-008: an unreachable host ends sovrium deploy with one line naming the host and exit 1',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a machine signed in to a cloud that is not answering
      const host = `http://127.0.0.1:${await closedPort()}`
      const home = await makeHome()
      const project = await makeProject()
      await writeCredentials(home, {
        host,
        apiKey: 'ypKiPtGbNJyaFvmldrvDQxAFIEtPNjAxkYxkcPzymFlOnalmZylTGwJfmHMrlFvK',
        keyId: 'KDkcNRCCGxbhGFgw5g4WEUa6ZAkLNmXX',
        createdAt: '2026-10-08T09:15:00.000Z',
      })
      try {
        // WHEN: the developer deploys
        const result = await captureCliCommand(
          'deploy',
          [join(project, 'app.yaml'), '--app', APP_SLUG, '--host', host],
          { env: deployEnv(home), timeout: 60_000 }
        )

        // THEN: one line names the host it could not reach — no stack trace
        expect(result.exitCode).toBe(1)
        const lines = `${result.stdout}${result.stderr}`
          .split('\n')
          .filter((line) => line.trim() !== '')
        const naming = lines.filter((line) => line.includes(host.replace('http://', '')))
        expect(naming).toHaveLength(1)
        expect(lines.some((line) => /^\s+at\s/.test(line))).toBe(false)
      } finally {
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    "CLI-DEPLOY-009: the deploy request carries the archive's manifest.json text byte for byte, so the host can sign exactly what the node will verify",
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a signed-in machine and a project
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makeProject()
      const extracted = await mkdtemp(join(tmpdir(), 'sovrium-deploy-manifest-'))
      await signInMachine(page, signUp, home, { host, executeQuery })
      try {
        // WHEN: the developer deploys
        const result = await captureCliCommand(
          'deploy',
          [join(project, 'app.yaml'), '--app', APP_SLUG, '--host', host, '--no-wait'],
          { env: deployEnv(home), timeout: 60_000 }
        )
        expect(result.exitCode).toBe(0)

        // THEN: the intake recorded the manifest text the request carried
        const { rows } = await executeQuery(
          'SELECT object_key, config_hash, manifest FROM deployments ORDER BY id'
        )
        expect(rows).toHaveLength(1)
        const [row] = rows as Array<{
          readonly object_key: string
          readonly config_hash: string
          readonly manifest: string
        }>

        // AND: it is the manifest.json INSIDE the uploaded archive, byte for byte
        // — the same sha256 — and not a re-serialisation of the same object,
        // which a detached signature over the archive's bytes would not verify
        const object = await page.request.get(
          `/api/buckets/deployments/files/${row?.object_key ?? ''}`
        )
        expect(object.status()).toBe(200)
        const archive = join(extracted, 'bundle.tar.gz')
        await writeFile(archive, await object.body())
        await run('tar', ['-xzf', archive, '-C', extracted])
        const entryBytes = await readFile(join(extracted, 'manifest.json'))
        const sha256 = (bytes: Uint8Array | string) =>
          createHash('sha256').update(bytes).digest('hex')
        expect(sha256(row?.manifest ?? '')).toBe(sha256(entryBytes))
        expect(row?.manifest).toBe(entryBytes.toString('utf8'))

        // AND: it describes this deployment — the configHash the request named
        const posted = JSON.parse(row?.manifest ?? '{}') as {
          readonly format: string
          readonly configHash: string
        }
        expect(posted.format).toBe('sovrium-bundle')
        expect(posted.configHash).toBe(row?.config_hash)
      } finally {
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
        await rm(extracted, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-DEPLOY-010: an app slug longer than 28 characters is refused before anything is built or sent, naming the limit',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a signed-in machine, a project, and a 29-character app name —
      // one more than the host can run, since each app runs as the system user
      // sa-<slug> and a system user name is at most 31 characters
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makeProject()
      const tooLong = 'atelier-ceramique-lyon-bourse'
      await signInMachine(page, signUp, home, { host, executeQuery, apps: [tooLong.slice(0, 28)] })
      expect(tooLong).toHaveLength(29)
      try {
        // WHEN: the developer deploys to it
        const result = await captureCliCommand(
          'deploy',
          [join(project, 'app.yaml'), '--app', tooLong, '--host', host, '--no-wait'],
          { env: deployEnv(home), timeout: 60_000 }
        )

        // THEN: it is refused, naming the slug and the 28-character limit, and
        // the cloud recorded nothing
        expect(result.exitCode).toBe(1)
        const output = `${result.stdout}${result.stderr}`
        expect(output).toContain(tooLong)
        expect(output).toMatch(/28 characters/)
        expect(output).toContain('nothing was sent')
        expect(await deploymentRows(executeQuery)).toEqual([])

        // CONTROL: 28 characters is deployed, so the refusal is the length
        const longest = await captureCliCommand(
          'deploy',
          [join(project, 'app.yaml'), '--app', tooLong.slice(0, 28), '--host', host, '--no-wait'],
          { env: deployEnv(home), timeout: 60_000 }
        )
        expect(longest.exitCode).toBe(0)
        expect((await deploymentRows(executeQuery)).map((row) => row.app)).toEqual([
          tooLong.slice(0, 28),
        ])
      } finally {
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying components work together efficiently
  // Generated from the @spec tests — sign-in check, deploy to live, no-wait, replay,
  // failure report, offline, unreachable host, upload limit (on a second boot),
  // then the zero-config stories: the app derived, created and linked; its
  // address checked; its variables required and set (each on its own boot)
  // ============================================================================

  test(
    'CLI-DEPLOY-REGRESSION: a developer deploys, redeploys unchanged content, and every refusal holds',
    { tag: ['@regression', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // The base deploy story, then the zero-config story on its own boots; the
      // four other stories run in the split below.
      test.setTimeout(300_000)
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const home = await makeHome()
      const unsignedHome = await makeHome()
      const project = await makeProject()
      const config = join(project, 'app.yaml')
      const deploy = (app: string, ...flags: string[]) =>
        captureCliCommand('deploy', [config, '--app', app, '--host', host, ...flags], {
          env: deployEnv(home),
          timeout: 60_000,
        })
      const rewriteIndex = (heading: string) =>
        writeFile(
          join(project, 'public', 'index.html'),
          `<!doctype html><title>Atelier CRM</title><h1>${heading}</h1>\n`
        )
      try {
        await test.step('CLI-DEPLOY-001: Refuse to deploy without a sign-in for the host', async () => {
          const unsigned = await captureCliCommand(
            'deploy',
            [config, '--app', APP_SLUG, '--host', host],
            {
              env: deployEnv(unsignedHome),
            }
          )
          expect(unsigned.exitCode).toBe(1)
          expect(`${unsigned.stdout}${unsigned.stderr}`).toContain('sovrium login')
          expect(await deploymentRows(executeQuery)).toEqual([])
        })

        const { userId } = await signInMachine(page, signUp, home, {
          host,
          executeQuery,
          apps: [APP_SLUG, 'atelier-crm-staging'],
        })

        await test.step('CLI-DEPLOY-002: Upload, record and follow a deployment to live', async () => {
          const running = startCli('deploy', [config, '--app', APP_SLUG], { env: deployEnv(home) })
          try {
            await running.waitForOutput(/queued/i)
            const [row] = await expectDeployments(executeQuery, 1)
            expect(row?.created_by).toBe(userId)
            const object = await page.request.get(
              `/api/buckets/deployments/files/${row?.object_key ?? ''}`
            )
            expect(
              createHash('sha256')
                .update(await object.body())
                .digest('hex')
            ).toBe(row?.sha256)
            for (const [status, printed] of [
              ['validating', /validating/i],
              ['applying', /applying/i],
              ['waking-up', /waking up/i],
            ] as const) {
              await setStatus(executeQuery, row?.id ?? '', status)
              await running.waitForOutput(printed)
            }
            await setStatus(executeQuery, row?.id ?? '', 'live')
            const finished = await running.exited
            expect(finished.exitCode).toBe(0)
            expect(finished.stdout).toContain(`Live at ${host}`)
          } finally {
            running.kill()
          }
        })

        await test.step('CLI-DEPLOY-003: Return at once with --no-wait', async () => {
          await rewriteIndex('Clients and invoices')
          const result = await deploy(APP_SLUG, '--no-wait')
          expect(result.exitCode).toBe(0)
          const rows = await expectDeployments(executeQuery, 2)
          expect(rows[1]?.status).toBe('queued')
          expect(result.stdout).toContain(String(rows[1]?.id))
        })

        await test.step("CLI-DEPLOY-009: Post the archive's manifest.json text byte for byte", async () => {
          const { rows } = await executeQuery(
            'SELECT object_key, manifest FROM deployments ORDER BY id'
          )
          const latest = rows.at(-1) as { readonly object_key: string; readonly manifest: string }
          const object = await page.request.get(
            `/api/buckets/deployments/files/${latest.object_key}`
          )
          const extracted = await mkdtemp(join(tmpdir(), 'sovrium-deploy-manifest-'))
          try {
            await writeFile(join(extracted, 'bundle.tar.gz'), await object.body())
            await run('tar', ['-xzf', join(extracted, 'bundle.tar.gz'), '-C', extracted])
            const entryBytes = await readFile(join(extracted, 'manifest.json'))
            expect(latest.manifest).toBe(entryBytes.toString('utf8'))
          } finally {
            await rm(extracted, { recursive: true, force: true })
          }
        })

        await test.step('CLI-DEPLOY-010: Refuse an app slug longer than 28 characters', async () => {
          const refused = await deploy('atelier-ceramique-lyon-bourse', '--no-wait')
          expect(refused.exitCode).toBe(1)
          expect(`${refused.stdout}${refused.stderr}`).toMatch(/28 characters/)
          expect(await deploymentRows(executeQuery)).toHaveLength(2)
        })

        await test.step('CLI-DEPLOY-005: Answer unchanged content with the first deployment', async () => {
          const [, second] = await deploymentRows(executeQuery)
          await setStatus(executeQuery, second?.id ?? '', 'live')
          const again = await deploy(APP_SLUG)
          expect(again.exitCode).toBe(0)
          expect(again.stdout).toContain(`Already deployed (revision ${String(second?.id)})`)
          expect(await deploymentRows(executeQuery)).toHaveLength(2)
          const staging = await deploy('atelier-crm-staging', '--no-wait')
          expect(staging.exitCode).toBe(0)
          expect((await expectDeployments(executeQuery, 3))[2]?.app).toBe('atelier-crm-staging')
        })

        await test.step("CLI-DEPLOY-004: Print the host's report when a deployment fails", async () => {
          await rewriteIndex('Clients, invoices and quotes')
          const running = startCli('deploy', [config, '--app', APP_SLUG, '--host', host], {
            env: deployEnv(home),
          })
          try {
            await running.waitForOutput(/queued/i)
            const rows = await expectDeployments(executeQuery, 4)
            await setStatus(
              executeQuery,
              rows[3]?.id ?? '',
              'failed',
              'tables[0].fields[1].type: "single-line-txt" is not a field type'
            )
            const finished = await running.exited
            expect(finished.exitCode).toBe(1)
            expect(`${finished.stdout}${finished.stderr}`).toContain(
              'tables[0].fields[1].type: "single-line-txt" is not a field type'
            )
          } finally {
            running.kill()
          }
        })

        await test.step('CLI-DEPLOY-007: Refuse before any request when the network is off', async () => {
          await rewriteIndex('Offline edit')
          const result = await captureCliCommand(
            'deploy',
            [config, '--app', APP_SLUG, '--host', host],
            {
              env: { ...deployEnv(home), SOVRIUM_DISABLE_NETWORK: '1' },
            }
          )
          expect(result.exitCode).toBe(1)
          expect(`${result.stdout}${result.stderr}`).toContain('SOVRIUM_DISABLE_NETWORK')
          expect(await deploymentRows(executeQuery)).toHaveLength(4)
        })

        await test.step('CLI-DEPLOY-008: Name an unreachable host in one line', async () => {
          const deadHost = `http://127.0.0.1:${await closedPort()}`
          const deadHome = await makeHome()
          try {
            await writeCredentials(deadHome, {
              host: deadHost,
              apiKey: 'ypKiPtGbNJyaFvmldrvDQxAFIEtPNjAxkYxkcPzymFlOnalmZylTGwJfmHMrlFvK',
              keyId: 'KDkcNRCCGxbhGFgw5g4WEUa6ZAkLNmXX',
              createdAt: '2026-10-08T09:15:00.000Z',
            })
            const result = await captureCliCommand(
              'deploy',
              [config, '--app', APP_SLUG, '--host', deadHost],
              {
                env: deployEnv(deadHome),
                timeout: 60_000,
              }
            )
            expect(result.exitCode).toBe(1)
            const lines = `${result.stdout}${result.stderr}`
              .split('\n')
              .filter((line) => line.trim() !== '')
            expect(
              lines.filter((line) => line.includes(deadHost.replace('http://', '')))
            ).toHaveLength(1)
            expect(lines.some((line) => /^\s+at\s/.test(line))).toBe(false)
          } finally {
            await removeHome(deadHome)
          }
        })

        /** Start a deployment of changed content and return it with its row's id. */
        const startFollowed = async (heading: string, rowCount: number) => {
          await rewriteIndex(heading)
          const running = startCli('deploy', [config, '--app', APP_SLUG, '--host', host], {
            env: deployEnv(home),
          })
          await running.waitForOutput(/queued/i)
          const rows = await expectDeployments(executeQuery, rowCount)
          return { running, id: rows[rowCount - 1]?.id ?? '' }
        }

        await test.step('CLI-DEPLOY-011: Print the attempt and why the previous one failed, then follow the retry to live', async () => {
          const { running, id } = await startFollowed('Retried release', 5)
          try {
            await setAttempt(executeQuery, id, { status: 'applying', attempt: 1, previous: null })
            await running.waitForOutput(/applying/i)
            await setAttempt(executeQuery, id, {
              status: 'retrying',
              attempt: 2,
              previous: FIRST_FAILED,
            })
            await running.waitForOutput(/attempt 2/)
            await setStatus(executeQuery, id, 'live')
            const finished = await exitedWithin(running, 30_000)
            expect(finished.exitCode).toBe(0)
            expect(
              occurrencesOf(
                finished.stdout,
                `Deployment ${id}: attempt 2, previous attempt failed: ${NODE_TIMEOUT}`
              )
            ).toBe(1)
          } finally {
            running.kill()
          }
        })

        await test.step('CLI-DEPLOY-012: Print a new attempt even when its status is unchanged', async () => {
          const { running, id } = await startFollowed('Second attempt, same state', 6)
          try {
            await setAttempt(executeQuery, id, { status: 'applying', attempt: 1, previous: null })
            await running.waitForOutput(/applying/i)
            await setAttempt(executeQuery, id, {
              status: 'applying',
              attempt: 2,
              previous: { status: 'failed' },
            })
            await running.waitForOutput(/attempt 2, previous attempt failed/)
            await setStatus(executeQuery, id, 'live')
            expect((await exitedWithin(running, 30_000)).exitCode).toBe(0)
          } finally {
            running.kill()
          }
        })

        await test.step('CLI-DEPLOY-013: End the wait without an error on a replaced deployment', async () => {
          const { running, id } = await startFollowed('Replaced release', 7)
          try {
            await setStatus(executeQuery, id, 'replaced')
            const finished = await exitedWithin(running, 30_000)
            expect(finished.exitCode).toBe(0)
            expect(finished.stdout).toContain(`Deployment ${id}: replaced`)
          } finally {
            running.kill()
          }
        })

        await test.step('CLI-DEPLOY-014: Print an unknown status as written and keep following', async () => {
          const { running, id } = await startFollowed('Reviewed release', 8)
          try {
            await setStatus(executeQuery, id, 'paused-for-review')
            await running.waitForOutput(new RegExp(`Deployment ${id}: paused-for-review`))
            await setStatus(executeQuery, id, 'live')
            const finished = await exitedWithin(running, 30_000)
            expect(finished.exitCode).toBe(0)
            expect(finished.stdout).toContain(`Live at ${host}`)
          } finally {
            running.kill()
          }
        })

        // ── --from-preview: promote a preview of the same app, on this boot
        let promotedPreview = ''
        let promotedRelease = ''

        await test.step('CLI-DEPLOY-044: Deploy a live preview as a release, uploading nothing', async () => {
          promotedPreview = await seedPreviewDeployment(executeQuery, {
            app: APP_SLUG,
            ownerId: userId,
            previewUrl: PREVIEW_ADDRESS,
            status: 'live',
          })
          const uploads = await uploadedArchives(executeQuery)
          const before = (await deploymentRecords(executeQuery)).length
          const running = startCli(
            'deploy',
            [config, '--from-preview', promotedPreview, '--app', APP_SLUG, '--host', host],
            { env: deployEnv(home) }
          )
          try {
            await running.waitForOutput(/queued/i)
            const rows = await expectPromotions(executeQuery, before + 1)
            const release = rows.at(-1)
            const preview = rows.find((row) => String(row.id) === promotedPreview)
            promotedRelease = String(release?.id)
            expect(release?.kind).toBe('release')
            expect(release?.promoted_from).toBe(promotedPreview)
            expect(release?.object_key).toBe(preview?.object_key)
            expect(release?.manifest).toBe(preview?.manifest)
            expect(await uploadedArchives(executeQuery)).toBe(uploads)
            await setStatus(executeQuery, release?.id ?? '', 'live')
            const finished = await exitedWithin(running, 60_000)
            expect(finished.exitCode).toBe(0)
            expect(finished.stdout).toContain(`Live at ${host}`)
          } finally {
            running.kill()
          }
        })

        await test.step('CLI-DEPLOY-045: Refuse --from-preview without an id, with --env, or with no app, before any request', async () => {
          const deadHost = `http://127.0.0.1:${await closedPort()}`
          const deadHome = await makeHome()
          try {
            await writeCredentials(deadHome, {
              host: deadHost,
              apiKey: 'ypKiPtGbNJyaFvmldrvDQxAFIEtPNjAxkYxkcPzymFlOnalmZylTGwJfmHMrlFvK',
              keyId: 'KDkcNRCCGxbhGFgw5g4WEUa6ZAkLNmXX',
              createdAt: '2026-10-25T08:30:00.000Z',
            })
            const deployDead = (...flags: string[]) =>
              captureCliCommand('deploy', [config, '--host', deadHost, ...flags], {
                env: deployEnv(deadHome),
                timeout: 60_000,
              })
            const noId = await deployDead('--app', APP_SLUG, '--from-preview')
            expect(noId.exitCode).toBe(1)
            expect(`${noId.stdout}${noId.stderr}`).toContain(FROM_PREVIEW_WITHOUT_ID)
            await writeFile(join(project, 'production.env'), 'HELLOASSO_CLIENT_ID=ha-prod-5521\n')
            const withEnv = await deployDead(
              '--from-preview',
              '41',
              '--app',
              APP_SLUG,
              '--env',
              join(project, 'production.env')
            )
            expect(withEnv.exitCode).toBe(1)
            expect(`${withEnv.stdout}${withEnv.stderr}`).toContain(ENV_PUSH_HINT)
            const noApp = await deployDead('--from-preview', '41')
            expect(noApp.exitCode).toBe(1)
            for (const result of [noId, withEnv, noApp]) {
              expect(`${result.stdout}${result.stderr}`).not.toContain(
                deadHost.replace('http://', '')
              )
            }
          } finally {
            await removeHome(deadHome)
            await rm(join(project, 'production.env'), { force: true })
          }
        })

        await test.step('CLI-DEPLOY-046: Refuse an id that is no preview of the app, and a preview not live yet', async () => {
          const before = (await deploymentRecords(executeQuery)).length
          const promote = (id: string) =>
            captureCliCommand(
              'deploy',
              [config, '--from-preview', id, '--app', APP_SLUG, '--host', host, '--no-wait'],
              { env: deployEnv(home), timeout: 60_000 }
            )
          const unknown = await promote('999999')
          expect(unknown.exitCode).toBe(1)
          expect(`${unknown.stdout}${unknown.stderr}`).toContain(
            `No preview 999999 of ${APP_SLUG} on ${host}.`
          )
          const queued = await seedPreviewDeployment(executeQuery, {
            app: APP_SLUG,
            ownerId: userId,
            previewUrl: PREVIEW_ADDRESS,
            status: 'queued',
          })
          const early = await promote(queued)
          expect(early.exitCode).toBe(1)
          expect(`${early.stdout}${early.stderr}`).toContain(
            `Preview ${queued} of ${APP_SLUG} is not live (queued) — wait for it, or promote a live one.`
          )
          expect(await deploymentRecords(executeQuery)).toHaveLength(before + 1)
        })

        await test.step('CLI-DEPLOY-047: Answer a preview promoted twice with the first release', async () => {
          const before = (await deploymentRecords(executeQuery)).length
          const again = await captureCliCommand(
            'deploy',
            [config, '--from-preview', promotedPreview, '--app', APP_SLUG, '--host', host],
            { env: deployEnv(home), timeout: 60_000 }
          )
          expect(again.exitCode).toBe(0)
          expect(again.stdout).toContain(`Already deployed (revision ${promotedRelease})`)
          expect(await deploymentRecords(executeQuery)).toHaveLength(before)
        })

        await test.step('CLI-DEPLOY-006: Refuse an archive over the upload limit', async () => {
          await startServerWithSchema(cloudIntakeApp({ maxBundleBytes: 4096 }), {
            freshDatabase: true,
          })
          const smallHost = await originOf(page)
          const smallHome = await makeHome()
          try {
            await signInMachine(page, signUp, smallHome, { host: smallHost, executeQuery })
            await writeFile(join(project, 'public', 'hero.bin'), randomBytes(64 * 1024))
            const refused = await captureCliCommand(
              'deploy',
              [config, '--app', APP_SLUG, '--host', smallHost, '--no-wait'],
              { env: deployEnv(smallHome), timeout: 60_000 }
            )
            expect(refused.exitCode).toBe(1)
            expect(`${refused.stdout}${refused.stderr}`).toContain('4096')
            expect(await deploymentRows(executeQuery)).toEqual([])
          } finally {
            await removeHome(smallHome)
          }
        })

        await test.step('CLI-DEPLOY-030: Deploy with --app to a cloud with no address lookup', async () => {
          await startServerWithSchema(cloudIntakeApp({ appAddress: false }), {
            freshDatabase: true,
          })
          const olderHost = await originOf(page)
          const olderHome = await makeHome()
          try {
            await signInMachine(page, signUp, olderHome, { host: olderHost, executeQuery })
            const accepted = await captureCliCommand(
              'deploy',
              [config, '--app', APP_SLUG, '--host', olderHost, '--no-wait'],
              { env: deployEnv(olderHome), timeout: 60_000 }
            )
            expect(accepted.exitCode).toBe(0)
            expect((await expectDeployments(executeQuery, 1))[0]?.app).toBe(APP_SLUG)
          } finally {
            await removeHome(olderHome)
          }
        })

        // ── Zero-config deploy, on its own boots
        {
          const address = await startPublicUrlStub()
          const zeroHome = await makeHome()
          const zeroProject = await makeProject()
          const zeroConfig = join(zeroProject, 'app.yaml')
          // eslint-disable-next-line unicorn/consistent-function-scoping -- it reads this story's own home and config, block-scoped
          const run = (args: readonly string[]) =>
            captureCliCommand('deploy', [zeroConfig, ...args], {
              env: deployEnv(zeroHome),
              timeout: 60_000,
            })
          try {
            // ── Story 2: no --app yet — refused without --yes, created with it, then linked
            const { host, userId } =
              await test.step('CLI-DEPLOY-REGRESSION-2: a developer deploys with no --app, creates the app, sets its variables, and every refusal holds', async () => {
                await startServerWithSchema(cloudIntakeApp({ publicUrl: address.origin }), {
                  freshDatabase: true,
                })
                const origin = await originOf(page)
                const signedIn = await signInMachine(page, signUp, zeroHome, {
                  host: origin,
                  executeQuery,
                  apps: [],
                })
                return { host: origin, userId: signedIn.userId }
              })

            await test.step('CLI-DEPLOY-018: Refuse a name that gives no usable address', async () => {
              const longProject = await makeProject(
                appYamlNamed('@atelier-ceramique/lyon-croix-rousse')
              )
              try {
                const long = await captureCliCommand(
                  'deploy',
                  [join(longProject, 'app.yaml'), '--yes', '--no-wait'],
                  { env: deployEnv(zeroHome), timeout: 60_000 }
                )
                expect(long.exitCode).toBe(1)
                expect(`${long.stdout}${long.stderr}`).toContain(
                  'atelier-ceramique-lyon-croix-rousse'
                )
                expect(`${long.stdout}${long.stderr}`).toContain('--app')
              } finally {
                await rm(longProject, { recursive: true, force: true })
              }
            })

            await test.step('CLI-DEPLOY-019: Refuse to create a free address without --yes', async () => {
              const refused = await run(['--no-wait'])
              expect(refused.exitCode).toBe(1)
              expect(`${refused.stdout}${refused.stderr}`).toContain('--yes')
              expect(await appRows(executeQuery)).toEqual([])
              expect(await uploadedArchives(executeQuery)).toBe(0)
            })

            await test.step('CLI-DEPLOY-020: Create the app with --yes and report it live once its address answers', async () => {
              address.goLive()
              const running = startCli('deploy', [zeroConfig, '--yes'], {
                env: deployEnv(zeroHome),
              })
              try {
                await running.waitForOutput(/queued/i)
                expect(await appRows(executeQuery)).toEqual([
                  { name: '@atelier/crm', slug: APP_SLUG, created_by: userId },
                ])
                const [row] = await expectDeployments(executeQuery, 1)
                await setStatus(executeQuery, row?.id ?? '', 'live')
                const finished = await exitedWithin(running, 60_000)
                expect(finished.exitCode).toBe(0)
                expect(finished.stdout).toContain(`Live at ${address.origin}`)
              } finally {
                running.kill()
              }
            })

            await test.step('CLI-DEPLOY-016: Derive the address from the name and link the project', async () => {
              expect(await readLink(zeroProject)).toMatchObject({ version: 1, host, app: APP_SLUG })
            })

            await test.step('CLI-DEPLOY-017: Follow the link with no --app, and rewrite it with --app', async () => {
              await seedApp(executeQuery, {
                slug: 'atelier-crm-staging',
                ownerId: userId,
                url: host,
              })
              const staged = await run(['--app', 'atelier-crm-staging', '--no-wait'])
              expect(staged.exitCode).toBe(0)
              expect(await readLink(zeroProject)).toMatchObject({ app: 'atelier-crm-staging' })
              const again = await run(['--no-wait'])
              expect(again.exitCode).toBe(0)
              expect(again.stdout).toContain('Already deployed')
            })

            await test.step('CLI-DEPLOY-035: Deploy to --app=<slug> over the link, and refuse a bare --app', async () => {
              await writeFile(join(zeroProject, 'public', 'index.html'), '<h1>Clients, June</h1>\n')
              const joined = await run([`--app=${APP_SLUG}`, '--no-wait'])
              expect(joined.exitCode).toBe(0)
              expect((await deploymentRows(executeQuery)).at(-1)?.app).toBe(APP_SLUG)
              const recorded = (await deploymentRows(executeQuery)).length
              const bare = await run(['--app', '--no-wait'])
              expect(bare.exitCode).toBe(1)
              expect(`${bare.stdout}${bare.stderr}`).toContain('--app')
              expect(await deploymentRows(executeQuery)).toHaveLength(recorded)
            })

            await test.step('CLI-DEPLOY-022: Ignore a link written for another cloud', async () => {
              await writeLink(zeroProject, {
                version: 1,
                host: 'https://cloud.sovrium.com',
                app: 'atelier-crm-staging',
                linkedAt: '2026-10-01T08:00:00.000Z',
              })
              await writeFile(join(zeroProject, 'public', 'index.html'), '<h1>Clients, July</h1>\n')
              const result = await run(['--no-wait'])
              expect(result.exitCode).toBe(0)
              expect((await deploymentRows(executeQuery)).at(-1)?.app).toBe(APP_SLUG)
              expect(await readLink(zeroProject)).toMatchObject({ host, app: APP_SLUG })
            })

            await test.step('CLI-DEPLOY-021: Refuse a taken or reserved address before uploading', async () => {
              await seedApp(executeQuery, {
                slug: 'atelier-crm-archive',
                ownerId: ANOTHER_ACCOUNT,
                url: host,
              })
              const uploads = await uploadedArchives(executeQuery)
              const taken = await run(['--app', 'atelier-crm-archive', '--yes', '--no-wait'])
              expect(taken.exitCode).toBe(1)
              expect(`${taken.stdout}${taken.stderr}`).toContain('--app')
              const reserved = await run(['--app', 'admin', '--yes', '--no-wait'])
              expect(reserved.exitCode).toBe(1)
              expect(await uploadedArchives(executeQuery)).toBe(uploads)
            })

            // ── Story 3: an app whose address does not answer, and one on no machine
            await startServerWithSchema(cloudIntakeApp(), { freshDatabase: true })
            const quietHost = await originOf(page)
            const quietHome = await makeHome()
            const silent = await startPublicUrlStub()
            try {
              const { userId: quietUser } = await signInMachine(page, signUp, quietHome, {
                host: quietHost,
                executeQuery,
                apps: [],
              })
              await seedApp(executeQuery, {
                slug: APP_SLUG,
                ownerId: quietUser,
                url: silent.origin,
              })
              await seedApp(executeQuery, {
                slug: 'atelier-crm-staging',
                ownerId: quietUser,
                url: quietHost,
                node: null,
              })
              const deployQuietly = (app: string) =>
                startCli('deploy', [zeroConfig, '--app', app], { env: deployEnv(quietHome) })

              await test.step('CLI-DEPLOY-026: Wait for the address before saying live', async () => {
                const running = deployQuietly(APP_SLUG)
                try {
                  await running.waitForOutput(/queued/i)
                  const [row] = await expectDeployments(executeQuery, 1)
                  await setStatus(executeQuery, row?.id ?? '', 'live')
                  await expect
                    .poll(() => silent.healthChecks(), { timeout: 15_000 })
                    .toBeGreaterThan(1)
                  expect(running.output()).not.toContain('Live at')
                  silent.goLive()
                  const finished = await exitedWithin(running, 40_000)
                  expect(finished.exitCode).toBe(0)
                } finally {
                  running.kill()
                }
              })

              await test.step('CLI-DEPLOY-027: Fail when the address does not answer within 30 seconds', async () => {
                const dead = await startPublicUrlStub()
                try {
                  await executeQuery('UPDATE apps SET url = $1 WHERE slug = $2', [
                    dead.origin,
                    APP_SLUG,
                  ])
                  await writeFile(
                    join(zeroProject, 'public', 'index.html'),
                    '<h1>Clients, August</h1>\n'
                  )
                  const running = deployQuietly(APP_SLUG)
                  try {
                    await running.waitForOutput(/queued/i)
                    const rows = await expectDeployments(executeQuery, 2)
                    await setStatus(executeQuery, rows[1]?.id ?? '', 'live')
                    const finished = await exitedWithin(running, 75_000)
                    expect(finished.exitCode).toBe(1)
                    expect(`${finished.stdout}${finished.stderr}`).toContain(
                      'deployment applied but the URL does not answer'
                    )
                  } finally {
                    running.kill()
                  }
                } finally {
                  await dead.close()
                }
              })

              await test.step('CLI-DEPLOY-028: Say a deployment waits for a machine', async () => {
                const running = deployQuietly('atelier-crm-staging')
                try {
                  await running.waitForOutput(/waiting for a machine/i)
                } finally {
                  running.kill()
                }
              })

              await test.step('CLI-DEPLOY-015: Name the address and the cloud for an app not on the account', async () => {
                await startServerWithSchema(cloudIntakeApp({ appAddress: false }), {
                  freshDatabase: true,
                })
                const olderHost = await originOf(page)
                const olderHome = await makeHome()
                try {
                  await signInMachine(page, signUp, olderHome, { host: olderHost, executeQuery })
                  const result = await captureCliCommand(
                    'deploy',
                    [zeroConfig, '--app', 'atelier-crm-archive', '--host', olderHost],
                    { env: deployEnv(olderHome), timeout: 60_000 }
                  )
                  expect(result.exitCode).toBe(1)
                  expect(`${result.stdout}${result.stderr}`).toContain(
                    `No app atelier-crm-archive on your account at ${olderHost}.`
                  )
                } finally {
                  await removeHome(olderHome)
                }
              })
            } finally {
              await silent.close()
              await removeHome(quietHome)
            }

            // ── Story 4: the variables the config requires
            await startServerWithSchema(cloudIntakeApp(), { freshDatabase: true })
            const envHost = await originOf(page)
            const envHome = await makeHome()
            const envProject = await makeProject(APP_YAML_WITH_ENV)
            const secrets = await mkdtemp(join(tmpdir(), 'sovrium-deploy-secrets-'))
            try {
              const { appIds } = await signInMachine(page, signUp, envHome, {
                host: envHost,
                executeQuery,
              })
              const appId = appIds[APP_SLUG] ?? ''
              const deployEnvProject = (...flags: string[]) =>
                captureCliCommand('deploy', [join(envProject, 'app.yaml'), ...flags], {
                  env: deployEnv(envHome),
                  timeout: 60_000,
                })

              await test.step('CLI-DEPLOY-024: Name the missing variables before uploading', async () => {
                await seedAppVar(executeQuery, {
                  appId,
                  name: 'BREVO_API_KEY',
                  value: 'xkeysib-prod-7731',
                })
                const result = await deployEnvProject('--no-wait')
                expect(result.exitCode).toBe(1)
                expect(`${result.stdout}${result.stderr}`).toContain('HELLOASSO_CLIENT_ID')
                expect(await uploadedArchives(executeQuery)).toBe(0)
              })

              await test.step('CLI-DEPLOY-029: Push the declared variables with --env, then deploy', async () => {
                const envFile = join(secrets, 'production.env')
                await writeFile(envFile, 'HELLOASSO_CLIENT_ID=ha-prod-2290\nPORT=9999\n')
                const result = await deployEnvProject('--env', envFile, '--no-wait')
                expect(result.exitCode).toBe(0)
                expect((await appVarsOf(executeQuery, appId)).map((row) => row.name)).toEqual([
                  'BREVO_API_KEY',
                  'HELLOASSO_CLIENT_ID',
                ])
                expect(`${result.stdout}${result.stderr}`).not.toContain('ha-prod-2290')
              })

              await test.step('CLI-DEPLOY-023: List the required names in the manifest, never a value', async () => {
                const { rows } = await executeQuery('SELECT manifest FROM deployments ORDER BY id')
                const [row] = rows as Array<{ readonly manifest: string }>
                const manifest = JSON.parse(row?.manifest ?? '{}') as {
                  readonly requiredEnv?: unknown
                }
                expect(manifest.requiredEnv).toEqual(['BREVO_API_KEY', 'HELLOASSO_CLIENT_ID'])
                expect(row?.manifest).not.toContain('ha-prod-2290')
              })

              await test.step('CLI-DEPLOY-025: Print the cloud refusal for missing variables as written', async () => {
                await startServerWithSchema(cloudIntakeApp({ reportEnvNames: false }), {
                  freshDatabase: true,
                })
                const blindHost = await originOf(page)
                const blindHome = await makeHome()
                try {
                  await signInMachine(page, signUp, blindHome, { host: blindHost, executeQuery })
                  const result = await captureCliCommand(
                    'deploy',
                    [join(envProject, 'app.yaml'), '--no-wait'],
                    { env: deployEnv(blindHome), timeout: 60_000 }
                  )
                  expect(result.exitCode).toBe(1)
                  expect(`${result.stdout}${result.stderr}`).toContain(
                    'This app needs BREVO_API_KEY, HELLOASSO_CLIENT_ID and has no value for them.'
                  )
                } finally {
                  await removeHome(blindHome)
                }
              })
            } finally {
              await removeHome(envHome)
              await rm(envProject, { recursive: true, force: true })
              await rm(secrets, { recursive: true, force: true })
            }
          } finally {
            await address.close()
            await removeHome(zeroHome)
            await rm(zeroProject, { recursive: true, force: true })
          }
        }
      } finally {
        await removeHome(home)
        await removeHome(unsignedHome)
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  // REGRESSION-SPLIT: suite-perf 212 s — split, the two halves run 101 s and 65 s
  test(
    'CLI-DEPLOY-REGRESSION-7: a developer deploys with --seed, through Sovrium Cloud sign-in, through a busy cloud and with private assets, each on its own boot',
    { tag: ['@regression', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // Four stories on their own boots, the busy cloud's waits measured in real seconds.
      test.setTimeout(300_000)

      // ── --seed: refused without waiting, live but unseeded, live and seeded
      const seedHome = await makeHome()
      const seedProject = await makeProject()
      const seedConfig = join(seedProject, 'app.yaml')
      let seedDeploy: RunningCli | undefined
      try {
        const seeding =
          await test.step('CLI-DEPLOY-REGRESSION-4: a developer deploys with --seed, the app goes live seeded, and the --seed refusals hold', async () => {
            await startServerWithSchema(cloudIntakeApp(), { freshDatabase: true })
            const origin = await originOf(page)
            return signInMachine(page, signUp, seedHome, { host: origin, executeQuery })
          })

        await test.step('CLI-DEPLOY-033: Refuse --seed with --no-wait before anything is sent', async () => {
          const refused = await captureCliCommand(
            'deploy',
            [seedConfig, '--app', APP_SLUG, '--seed', '--no-wait'],
            { env: deployEnv(seedHome), timeout: 60_000 }
          )
          expect(refused.exitCode).toBe(1)
          expect(`${refused.stdout}${refused.stderr}`).toContain('--no-wait')
          expect(await deploymentRows(executeQuery)).toEqual([])
        })

        await test.step('CLI-DEPLOY-034: Go live without seed files, then say it was not seeded', async () => {
          seedDeploy = startCli('deploy', [seedConfig, '--app', APP_SLUG, '--seed'], {
            env: deployEnv(seedHome),
          })
          await seedDeploy.waitForOutput(/queued/i)
          const [row] = await expectDeployments(executeQuery, 1)
          await setStatus(executeQuery, row?.id ?? '', 'live')
          const finished = await exitedWithin(seedDeploy, 60_000)
          expect(finished.exitCode).toBe(1)
          expect(`${finished.stdout}${finished.stderr}`).toContain('Deployed, but not seeded')
          expect(await seedRunRows(executeQuery)).toEqual([])
        })

        await test.step('CLI-DEPLOY-032: Deploy seed files with --seed and print the seed after live', async () => {
          await mkdir(join(seedProject, 'seed'))
          await writeFile(join(seedProject, 'seed', 'clients.yaml'), CLIENTS_SEED)
          seedDeploy = startCli('deploy', [seedConfig, '--app', APP_SLUG, '--seed'], {
            env: deployEnv(seedHome),
          })
          await seedDeploy.waitForOutput(/queued/i)
          const [, second] = await expectDeployments(executeQuery, 2)
          await setStatus(executeQuery, second?.id ?? '', 'live')
          const [run] = await waitForSeedRuns(executeQuery, 1)
          expect(run).toMatchObject({
            deployment: String(second?.id),
            mode: 'if-empty',
            created_by: seeding.userId,
          })
          await setSeedRun(executeQuery, run?.id ?? '', {
            status: 'done',
            report: {
              mode: 'if-empty',
              dryRun: false,
              tables: [{ table: 'clients', outcome: 'seeded', created: 2, updated: 0 }],
              lines: ['clients: created 2 records'],
            },
          })
          const finished = await exitedWithin(seedDeploy, 30_000)
          expect(finished.exitCode).toBe(0)
          expect(finished.stdout).toContain('clients: created 2 records')
        })
      } finally {
        seedDeploy?.kill()
        await removeHome(seedHome)
        await rm(seedProject, { recursive: true, force: true })
      }

      // ── A cloud with Sovrium Cloud sign-in, on its own boot
      {
        const address = await startPublicUrlStub()
        address.goLive()
        const ssoHome = await makeHome()
        const ssoProject = await makeProject()
        try {
          await test.step('CLI-DEPLOY-REGRESSION-3: a deploy to a cloud with Sovrium Cloud sign-in names the console after the app goes live — CLI-DEPLOY-031: Print the console line after Live at', async () => {
            await startServerWithSchema(cloudIntakeApp({ platformSso: true }), {
              freshDatabase: true,
            })
            const ssoHost = await originOf(page)
            const { userId } = await signInMachine(page, signUp, ssoHome, {
              host: ssoHost,
              executeQuery,
              apps: [],
            })
            await seedApp(executeQuery, { slug: APP_SLUG, ownerId: userId, url: address.origin })
            const running = startCli('deploy', [join(ssoProject, 'app.yaml'), '--app', APP_SLUG], {
              env: deployEnv(ssoHome),
            })
            try {
              await running.waitForOutput(/queued/i)
              const [row] = await expectDeployments(executeQuery, 1)
              await setStatus(executeQuery, row?.id ?? '', 'live')
              const finished = await exitedWithin(running, 60_000)
              expect(finished.stdout).toContain(
                `Admin: ${address.origin}/_admin — sign in with Sovrium Cloud`
              )
            } finally {
              running.kill()
            }
          })
        } finally {
          await address.close()
          await removeHome(ssoHome)
          await rm(ssoProject, { recursive: true, force: true })
        }
      }

      // ── A busy cloud, on its own boot
      {
        const busyHome = await makeHome()
        const busyProject = await makeProject()
        const busyConfig = join(busyProject, 'app.yaml')
        const rewriteBusyIndex = (heading: string) =>
          writeFile(
            join(busyProject, 'public', 'index.html'),
            `<!doctype html><title>Atelier CRM</title><h1>${heading}</h1>\n`
          )
        /** Start a deploy, and return it with the deployment it recorded once it prints queued. */
        const startBusyDeploy = async (count: number, ...flags: string[]) => {
          const running = startCli('deploy', [busyConfig, '--app', APP_SLUG, ...flags], {
            env: deployEnv(busyHome),
          })
          try {
            await running.waitForOutput(/queued/i)
            const rows = await expectDeployments(executeQuery, count)
            return { running, row: rows[count - 1] }
          } catch (error) {
            running.kill()
            throw error
          }
        }

        const cloud =
          await test.step('CLI-DEPLOY-REGRESSION-5: a developer deploys through a busy cloud, and every deploy and seed goes through', async () => {
            await startServerWithSchema(cloudIntakeApp(), { freshDatabase: true })
            const proxy = await startThrottlingProxy(await originOf(page))
            try {
              await signInMachine(page, signUp, busyHome, { host: proxy.origin, executeQuery })
            } catch (error) {
              await proxy.close()
              throw error
            }
            return proxy
          })

        try {
          await test.step('CLI-DEPLOY-040: Send a deploy request answered 429 again, as the same request', async () => {
            cloud.throttle(DEPLOY_INTAKE, [{ status: 429, retryAfter: '2' }])
            const result = await captureCliCommand(
              'deploy',
              [busyConfig, '--app', APP_SLUG, '--no-wait'],
              { env: deployEnv(busyHome), timeout: 60_000 }
            )
            expect(result.exitCode).toBe(0)
            const sent = cloud.requests(DEPLOY_INTAKE)
            expect(sent.map((request) => request.status)).toEqual([429, 201])
            expect(sent[1]?.idempotencyKey).toBe(sent[0]?.idempotencyKey)
            expect(await deploymentRows(executeQuery)).toHaveLength(1)
          })

          await test.step('CLI-DEPLOY-036: Read the deployment again no sooner than Retry-After asks', async () => {
            await rewriteBusyIndex('Clients, by city')
            cloud.throttle(DEPLOYMENT_READ, [{ status: 429, retryAfter: '5' }])
            const { running, row } = await startBusyDeploy(2)
            try {
              await expect
                .poll(() => cloud.requests(DEPLOYMENT_READ).length, { timeout: 30_000 })
                .toBeGreaterThanOrEqual(2)
              expect(gapsBetween(cloud.requests(DEPLOYMENT_READ))[0]).toBeGreaterThanOrEqual(
                5000 - CLOCK_SLACK_MS
              )
              await setStatus(executeQuery, row?.id ?? '', 'live')
              const finished = await exitedWithin(running, 60_000)
              expect(finished.exitCode).toBe(0)
              expect(finished.stdout).toContain(`Live at ${cloud.origin}`)
            } finally {
              running.kill()
            }
          })

          await test.step('CLI-DEPLOY-037: Back off 2, then 4 seconds on 503 and 429 without Retry-After', async () => {
            await rewriteBusyIndex('Clients, by region')
            const before = cloud.requests(DEPLOYMENT_READ).length
            cloud.throttle(DEPLOYMENT_READ, [{ status: 503 }, { status: 429 }])
            const { running, row } = await startBusyDeploy(3)
            try {
              await expect
                .poll(() => cloud.requests(DEPLOYMENT_READ).length - before, { timeout: 30_000 })
                .toBeGreaterThanOrEqual(3)
              const [first, second] = gapsBetween(cloud.requests(DEPLOYMENT_READ).slice(before))
              expect(first).toBeGreaterThanOrEqual(2000 - CLOCK_SLACK_MS)
              expect(second).toBeGreaterThanOrEqual(4000 - CLOCK_SLACK_MS)
              await setStatus(executeQuery, row?.id ?? '', 'live')
              expect((await exitedWithin(running, 60_000)).exitCode).toBe(0)
            } finally {
              running.kill()
            }
          })

          await test.step('CLI-DEPLOY-038: Keep waiting through a cloud that keeps refusing, saying once it is busy', async () => {
            await rewriteBusyIndex('Clients, by account manager')
            cloud.throttleUntilLifted(DEPLOYMENT_READ, { status: 429 })
            const { running, row } = await startBusyDeploy(4)
            try {
              await page.waitForTimeout(8000)
              expect(running.output()).not.toContain('could not read')
              expect(occurrencesOf(running.output(), 'is busy')).toBe(1)
              await setStatus(executeQuery, row?.id ?? '', 'live')
              cloud.lift()
              expect((await exitedWithin(running, 60_000)).exitCode).toBe(0)
            } finally {
              running.kill()
            }
          })

          await test.step('CLI-DEPLOY-039: Read a refused seed run again, then print the seed', async () => {
            await mkdir(join(busyProject, 'seed'))
            await writeFile(join(busyProject, 'seed', 'clients.yaml'), CLIENTS_SEED)
            cloud.throttle(SEED_RUN_READ, [{ status: 429, retryAfter: '3' }, { status: 503 }])
            const { running, row } = await startBusyDeploy(5, '--seed')
            try {
              await setStatus(executeQuery, row?.id ?? '', 'live')
              const [run] = await waitForSeedRuns(executeQuery, 1)
              await expect
                .poll(() => cloud.requests(SEED_RUN_READ).length, { timeout: 30_000 })
                .toBeGreaterThanOrEqual(3)
              await setSeedRun(executeQuery, run?.id ?? '', {
                status: 'done',
                report: {
                  mode: 'if-empty',
                  dryRun: false,
                  tables: [{ table: 'clients', outcome: 'seeded', created: 2, updated: 0 }],
                  lines: ['clients: created 2 records'],
                },
              })
              const finished = await exitedWithin(running, 60_000)
              expect(finished.exitCode).toBe(0)
              expect(finished.stdout).toContain('clients: created 2 records')
            } finally {
              running.kill()
            }
          })
        } finally {
          await cloud.close()
          await removeHome(busyHome)
          await rm(busyProject, { recursive: true, force: true })
        }
      }

      // ── An app with private assets, on its own boot
      {
        const assetsHome = await makeHome()
        const assetsProject = await makeProject(APP_YAML_WITH_ASSET)
        await mkdir(join(assetsProject, 'templates'))
        await writeFile(join(assetsProject, 'templates', 'welcome.html'), WELCOME_TEMPLATE)
        const extracted = await mkdtemp(join(tmpdir(), 'sovrium-deploy-assets-'))
        const pagesProject = await makePagesProject()
        const pagesExtracted = await mkdtemp(join(tmpdir(), 'sovrium-deploy-pages-'))
        try {
          await test.step('CLI-DEPLOY-REGRESSION-6: a developer deploys an app with private assets, and the uploaded archive carries them — CLI-DEPLOY-041: the uploaded archive carries the asset, listed in its manifest', async () => {
            await startServerWithSchema(cloudIntakeApp(), { freshDatabase: true })
            const assetsHost = await originOf(page)
            await signInMachine(page, signUp, assetsHome, { host: assetsHost, executeQuery })
            const result = await captureCliCommand(
              'deploy',
              [
                join(assetsProject, 'app.yaml'),
                '--app',
                APP_SLUG,
                '--host',
                assetsHost,
                '--no-wait',
              ],
              { env: deployEnv(assetsHome), timeout: 60_000 }
            )
            expect(result.exitCode, `${result.stdout}\n${result.stderr}`).toBe(0)
            const [row] = await expectDeployments(executeQuery, 1)
            const object = await page.request.get(
              `/api/buckets/deployments/files/${row?.object_key ?? ''}`
            )
            const archive = join(extracted, 'bundle.tar.gz')
            await writeFile(archive, await object.body())
            await run('tar', ['-xzf', archive, '-C', extracted])
            expect(
              await readFile(join(extracted, 'project', 'templates', 'welcome.html'), 'utf8')
            ).toBe(WELCOME_TEMPLATE)
          })

          // Same boot and sign-in as 041: a second deploy, of an app whose pages read markdown
          await test.step('CLI-DEPLOY-042: the uploaded archive carries the contentDir and markdown.file markdown, listed in its manifest', async () => {
            const pagesHost = await originOf(page)
            const result = await captureCliCommand(
              'deploy',
              [join(pagesProject, 'app.yaml'), '--app', APP_SLUG, '--host', pagesHost, '--no-wait'],
              { env: deployEnv(assetsHome), timeout: 60_000 }
            )
            expect(result.exitCode, `${result.stdout}\n${result.stderr}`).toBe(0)
            const rows = await expectDeployments(executeQuery, 2)
            await extractUploadedArchive(page, rows[1], pagesExtracted)
            for (const path of [
              'content/guide/import-clients.md',
              'content/changelog.md',
            ] as const) {
              expect(await readFile(join(pagesExtracted, 'project', path), 'utf8')).toBe(
                PAGE_MARKDOWN[path]
              )
              expect(await recordedSha256Of(executeQuery, 1, `project/${path}`)).toBe(
                sha256Hex(PAGE_MARKDOWN[path])
              )
            }
          })

          // Same deploy as 042: its pages project also reads content/about.md through source.file
          await test.step('CLI-DEPLOY-043: the uploaded archive carries the source.file markdown, listed in its manifest', async () => {
            expect(
              await readFile(join(pagesExtracted, 'project', 'content', 'about.md'), 'utf8')
            ).toBe(PAGE_MARKDOWN['content/about.md'])
            expect(await recordedSha256Of(executeQuery, 1, 'project/content/about.md')).toBe(
              sha256Hex(PAGE_MARKDOWN['content/about.md'])
            )
          })
        } finally {
          await removeHome(assetsHome)
          await rm(assetsProject, { recursive: true, force: true })
          await rm(extracted, { recursive: true, force: true })
          await rm(pagesProject, { recursive: true, force: true })
          await rm(pagesExtracted, { recursive: true, force: true })
        }
      }
    }
  )
})

/**
 * A deployment the cloud tries again (`CLI-DEPLOY-011` to `-014`). While the
 * cloud tries a deployment again, the developer sees that an attempt failed,
 * which attempt this is, and why the one before ended.
 *
 * The cloud writes the retry on the row the CLI follows: its `status`, its
 * `attempt` counted from 1, and `previous_attempt` — how the attempt before
 * ended. The CLI prints a line whenever the attempt changes, even when the
 * status does not; a status it does not know is printed as written rather
 * than ending the command; and a deployment the cloud marks `replaced` ends
 * the wait without an error.
 */
test.describe('US-CLI-COMMANDS-DEPLOY: sovrium deploy shows a deployment the cloud tries again', () => {
  test(
    'CLI-DEPLOY-011: a deployment the cloud retries prints the attempt and why the previous one failed, then follows the retry to live',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a signed-in machine deploying a project
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makeProject()
      await signInMachine(page, signUp, home, { host, executeQuery })
      let deploy: RunningCli | undefined
      try {
        deploy = startCli('deploy', [join(project, 'app.yaml'), '--app', APP_SLUG], {
          env: deployEnv(home),
        })
        await deploy.waitForOutput(/queued/i)
        const [row] = await expectDeployments(executeQuery, 1)
        const id = row?.id ?? ''

        // AND: the cloud's first attempt reaches applying
        await setAttempt(executeQuery, id, { status: 'applying', attempt: 1, previous: null })
        await deploy.waitForOutput(/applying/i)

        // WHEN: that attempt fails and the cloud tries again
        await setAttempt(executeQuery, id, {
          status: 'retrying',
          attempt: 2,
          previous: FIRST_FAILED,
        })

        // THEN: the command says it is the second attempt, and why the first failed
        await deploy.waitForOutput(/attempt 2/)
        await deploy.waitForOutput(/retrying/i)

        // WHEN: the second attempt applies the revision and goes live
        await setAttempt(executeQuery, id, {
          status: 'applying',
          attempt: 2,
          previous: FIRST_FAILED,
        })
        await deploy.waitForOutput(/applying[\s\S]*applying/i)
        await setStatus(executeQuery, id, 'live')

        // THEN: the command ends on the live address
        const finished = await exitedWithin(deploy, 30_000)
        expect(finished.exitCode).toBe(0)
        expect(finished.stdout).toContain(`Live at ${host}`)

        // AND: the retry is one line, printed once, between the two applying lines
        const attemptLine = `Deployment ${id}: attempt 2, previous attempt failed: ${NODE_TIMEOUT}`
        expect(occurrencesOf(finished.stdout, attemptLine)).toBe(1)
        expect(finished.stdout).toContain(`Deployment ${id}: retrying`)
        const firstApplying = finished.stdout.indexOf(`Deployment ${id}: applying`)
        const retry = finished.stdout.indexOf(attemptLine)
        const secondApplying = finished.stdout.lastIndexOf(`Deployment ${id}: applying`)
        const live = finished.stdout.indexOf('Live at')
        expect(firstApplying).toBeGreaterThanOrEqual(0)
        expect([firstApplying, retry, secondApplying, live]).toEqual(
          [firstApplying, retry, secondApplying, live].toSorted((a, b) => a - b)
        )
        expect(secondApplying).toBeGreaterThan(firstApplying)
      } finally {
        deploy?.kill()
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-DEPLOY-012: a new attempt is printed even when the status it reaches is the one already printed',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a deployment whose first attempt is applying
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makeProject()
      await signInMachine(page, signUp, home, { host, executeQuery })
      let deploy: RunningCli | undefined
      try {
        deploy = startCli('deploy', [join(project, 'app.yaml'), '--app', APP_SLUG], {
          env: deployEnv(home),
        })
        await deploy.waitForOutput(/queued/i)
        const [row] = await expectDeployments(executeQuery, 1)
        const id = row?.id ?? ''
        await setAttempt(executeQuery, id, { status: 'applying', attempt: 1, previous: null })
        await deploy.waitForOutput(/applying/i)

        // WHEN: the cloud starts a second attempt that is applying straight
        // away, and gave no reason for the first one's failure
        await setAttempt(executeQuery, id, {
          status: 'applying',
          attempt: 2,
          previous: { status: 'failed' },
        })

        // THEN: the command prints the new attempt though the status is unchanged
        const attemptLine = `Deployment ${id}: attempt 2, previous attempt failed`
        await deploy.waitForOutput(new RegExp(attemptLine))

        // WHEN: the second attempt goes live
        await setStatus(executeQuery, id, 'live')

        // THEN: the command ends on the live address, having printed the
        // attempt once and no reason it was not given
        const finished = await exitedWithin(deploy, 30_000)
        expect(finished.exitCode).toBe(0)
        expect(finished.stdout).toContain(`Live at ${host}`)
        expect(occurrencesOf(finished.stdout, attemptLine)).toBe(1)
        expect(finished.stdout).not.toContain(`${attemptLine}:`)
      } finally {
        deploy?.kill()
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-DEPLOY-013: a deployment the cloud marks replaced ends the wait without an error',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a deployment the command is following
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makeProject()
      await signInMachine(page, signUp, home, { host, executeQuery })
      let deploy: RunningCli | undefined
      try {
        deploy = startCli('deploy', [join(project, 'app.yaml'), '--app', APP_SLUG], {
          env: deployEnv(home),
        })
        await deploy.waitForOutput(/queued/i)
        const [row] = await expectDeployments(executeQuery, 1)
        const id = row?.id ?? ''

        // WHEN: the cloud marks it replaced — a newer deployment of the app
        // went live in the meantime
        await setStatus(executeQuery, id, 'replaced')

        // THEN: the command prints it and stops waiting, without an error
        const finished = await exitedWithin(deploy, 30_000)
        const output = `${finished.stdout}${finished.stderr}`
        expect(output).toContain(`Deployment ${id}: replaced`)
        expect(output).not.toContain('could not read deployment')
        expect(finished.exitCode).toBe(0)
      } finally {
        deploy?.kill()
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-DEPLOY-014: a status the command does not know is printed as written, and the command keeps following the deployment to live',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a deployment the command is following
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makeProject()
      await signInMachine(page, signUp, home, { host, executeQuery })
      let deploy: RunningCli | undefined
      try {
        deploy = startCli('deploy', [join(project, 'app.yaml'), '--app', APP_SLUG], {
          env: deployEnv(home),
        })
        await deploy.waitForOutput(/queued/i)
        const [row] = await expectDeployments(executeQuery, 1)
        const id = row?.id ?? ''

        // WHEN: a newer cloud moves it to a state this command does not know
        await setStatus(executeQuery, id, 'paused-for-review')

        // THEN: the command prints the state as the cloud wrote it
        await deploy.waitForOutput(new RegExp(`Deployment ${id}: paused-for-review`))

        // WHEN: the deployment then goes live
        await setStatus(executeQuery, id, 'live')

        // THEN: the command ends on the live address, having never said it
        // could not read the deployment
        const finished = await exitedWithin(deploy, 30_000)
        expect(finished.exitCode).toBe(0)
        expect(finished.stdout).toContain(`Live at ${host}`)
        expect(`${finished.stdout}${finished.stderr}`).not.toContain('could not read deployment')
      } finally {
        deploy?.kill()
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
      }
    }
  )
})

test.describe('US-CLI-COMMANDS-DEPLOY: sovrium deploy finds or creates the app it deploys to, checks its variables, and ends once its address answers', () => {
  test(
    "CLI-DEPLOY-015: deploying to an address that is not one of the developer's apps names the address and the cloud, and says how to create it",
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a cloud with no address lookup, whose intake refuses an app
      // that is not the caller's with its own wording
      await startServerWithSchema(cloudIntakeApp({ appAddress: false }))
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makeProject()
      await signInMachine(page, signUp, home, { host, executeQuery })
      try {
        // WHEN: the developer deploys to an archive copy they never created
        const result = await captureCliCommand(
          'deploy',
          [join(project, 'app.yaml'), '--app', 'atelier-crm-archive', '--host', host],
          { env: deployEnv(home), timeout: 60_000 }
        )

        // THEN: the command names the address and the cloud, and the two ways
        // to create the app — not a guess about the cloud's intake
        expect(result.exitCode).toBe(1)
        const output = `${result.stdout}${result.stderr}`
        expect(output).toContain(`No app atelier-crm-archive on your account at ${host}.`)
        expect(output).toContain(`Run 'sovrium deploy' to create it, or create it at ${host}/apps.`)
        expect(output).not.toContain('deploy intake')

        // AND: nothing was recorded
        expect(await deploymentRows(executeQuery)).toEqual([])
      } finally {
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-DEPLOY-016: with no --app, the address comes from the config name, an existing app of the developer is deployed to, and the project is linked to it',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a developer whose account already holds the app atelier-crm, and a
      // project named @atelier/crm that was never deployed from this machine
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makeProject()
      await signInMachine(page, signUp, home, { host, executeQuery })
      let deploy: RunningCli | undefined
      try {
        // WHEN: the developer deploys naming no app, from a script (no terminal)
        deploy = startCli('deploy', [join(project, 'app.yaml')], { env: deployEnv(home) })

        // THEN: the command says which address it derived from the name, and
        // which existing app it deploys to — it does not stop to ask
        await deploy.waitForOutput(/queued/i)
        const output = deploy.output()
        expect(output).toContain('app address atelier-crm (from name @atelier/crm)')
        expect(output).toMatch(/existing app atelier-crm/)

        // AND: the deployment is the existing app's
        const [row] = await expectDeployments(executeQuery, 1)
        expect(row?.app).toBe('atelier-crm')
        await setStatus(executeQuery, row?.id ?? '', 'live')
        const finished = await exitedWithin(deploy, 60_000)
        expect(finished.exitCode).toBe(0)
        expect(finished.stdout).toContain(`Live at ${host}`)

        // AND: the project now remembers it, for this cloud only
        const link = await readLink(project)
        expect(link).toMatchObject({ version: 1, host, app: 'atelier-crm' })
        expect(Number.isNaN(Date.parse(link.linkedAt))).toBe(false)

        // AND: no app was created along the way
        expect((await appRows(executeQuery)).map((app) => app.slug)).toEqual(['atelier-crm'])
      } finally {
        deploy?.kill()
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-DEPLOY-017: a linked project deploys to its linked app with no --app, and --app deploys elsewhere and rewrites the link',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a project named @atelier/crm, linked to the developer's staging app
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makeProject()
      await signInMachine(page, signUp, home, {
        host,
        executeQuery,
        apps: [APP_SLUG, 'atelier-crm-staging'],
      })
      await writeLink(project, {
        version: 1,
        host,
        app: 'atelier-crm-staging',
        linkedAt: '2026-10-09T16:40:00.000Z',
      })
      const deployWith = (...flags: string[]) =>
        captureCliCommand('deploy', [join(project, 'app.yaml'), '--no-wait', ...flags], {
          env: deployEnv(home),
          timeout: 60_000,
        })
      try {
        // WHEN: the developer deploys naming no app
        const linked = await deployWith()

        // THEN: the linked app is deployed to, not the one the name gives
        expect(linked.exitCode).toBe(0)
        const [toStaging] = await expectDeployments(executeQuery, 1)
        expect(toStaging?.app).toBe('atelier-crm-staging')
        expect(linked.stdout).not.toContain('app address atelier-crm (from name')

        // WHEN: they deploy the same project to production with --app
        const named = await deployWith('--app', APP_SLUG)

        // THEN: production gets its own deployment, and the link now names it
        expect(named.exitCode).toBe(0)
        const rows = await expectDeployments(executeQuery, 2)
        expect(rows[1]?.app).toBe(APP_SLUG)
        expect(await readLink(project)).toMatchObject({ version: 1, host, app: APP_SLUG })

        // WHEN: they deploy again naming no app
        const again = await deployWith()

        // THEN: it follows the rewritten link — the same content to the same
        // app is the deployment production already has
        expect(again.exitCode).toBe(0)
        expect(again.stdout).toContain(`Already deployed (revision ${String(rows[1]?.id)})`)
        expect(await deploymentRows(executeQuery)).toHaveLength(2)
      } finally {
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-DEPLOY-018: a config name that gives no address, or one longer than 28 characters, is refused before anything is sent, naming --app',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a signed-in developer with no app yet
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const home = await makeHome()
      await signInMachine(page, signUp, home, { host, executeQuery, apps: [] })
      // `---` is a valid config name made only of characters an address drops;
      // the scoped name below gives a 35-character address
      const nameless = await makeProject(appYamlNamed('---'))
      const longName = '@atelier-ceramique/lyon-croix-rousse'
      const longAddress = 'atelier-ceramique-lyon-croix-rousse'
      expect(longAddress).toHaveLength(35)
      const tooLong = await makeProject(appYamlNamed(longName))
      try {
        // WHEN: each is deployed naming no app, with --yes so nothing would wait
        // for an answer
        const empty = await captureCliCommand(
          'deploy',
          [join(nameless, 'app.yaml'), '--yes', '--no-wait'],
          { env: deployEnv(home), timeout: 60_000 }
        )
        const long = await captureCliCommand(
          'deploy',
          [join(tooLong, 'app.yaml'), '--yes', '--no-wait'],
          { env: deployEnv(home), timeout: 60_000 }
        )

        // THEN: both are refused, asking for --app; the long one names the limit
        // and its full address — it is not shortened to fit
        expect(empty.exitCode).toBe(1)
        expect(`${empty.stdout}${empty.stderr}`).toContain('--app')
        expect(long.exitCode).toBe(1)
        const longOutput = `${long.stdout}${long.stderr}`
        expect(longOutput).toContain('--app')
        expect(longOutput).toContain(longAddress)
        expect(longOutput).toMatch(/28 characters/)
        expect(longOutput).not.toContain(`${longAddress.slice(0, 28)} `)

        // AND: nothing was created, uploaded or recorded
        expect(await appRows(executeQuery)).toEqual([])
        expect(await uploadedArchives(executeQuery)).toBe(0)
        expect(await deploymentRows(executeQuery)).toEqual([])
      } finally {
        await removeHome(home)
        await rm(nameless, { recursive: true, force: true })
        await rm(tooLong, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-DEPLOY-019: without a terminal, a free address is not created unless --yes is given, and nothing is created or uploaded',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a developer whose account holds no app, deploying @atelier/crm
      // from a CI job — no terminal to answer a question
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makeProject()
      await signInMachine(page, signUp, home, { host, executeQuery, apps: [] })
      try {
        // CONTROL: the address is free on this cloud
        const lookup = await page.request.post('/api/automations/app-address/webhook', {
          data: { slug: APP_SLUG },
        })
        expect(await lookup.json()).toEqual({ status: 'free', slug: APP_SLUG })

        // WHEN: the job deploys without --yes
        const result = await captureCliCommand('deploy', [join(project, 'app.yaml')], {
          env: deployEnv(home),
          timeout: 60_000,
        })

        // THEN: it is refused, naming the address and how to create it
        expect(result.exitCode).toBe(1)
        const output = `${result.stdout}${result.stderr}`
        expect(output).toContain(APP_SLUG)
        expect(output).toContain('--yes')

        // AND: no app was created, nothing was uploaded, nothing recorded
        expect(await appRows(executeQuery)).toEqual([])
        expect(await uploadedArchives(executeQuery)).toBe(0)
        expect(await deploymentRows(executeQuery)).toEqual([])
      } finally {
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    "CLI-DEPLOY-020: with --yes, a free address is created as the developer's app through the cloud's form, deployed to, and reported live",
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a cloud that gives every new app an address already answering,
      // and a developer whose account holds no app
      const address = await startPublicUrlStub()
      address.goLive()
      await startServerWithSchema(cloudIntakeApp({ publicUrl: address.origin }))
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makeProject()
      const { userId } = await signInMachine(page, signUp, home, {
        host,
        executeQuery,
        apps: [],
      })
      let deploy: RunningCli | undefined
      try {
        // WHEN: the developer deploys @atelier/crm with --yes, naming no app
        deploy = startCli('deploy', [join(project, 'app.yaml'), '--yes'], {
          env: deployEnv(home),
        })

        // THEN: the app is created on their account, under the config's name and
        // the derived address — through the form, the cloud's one creation path
        await deploy.waitForOutput(/queued/i)
        expect(await appRows(executeQuery)).toEqual([
          { name: '@atelier/crm', slug: APP_SLUG, created_by: userId },
        ])
        expect(await countSubmissionsByFormName(executeQuery, 'new-app')).toBe(1)

        // AND: the deployment is the new app's, and goes live at its address
        const [row] = await expectDeployments(executeQuery, 1)
        expect(row?.app).toBe(APP_SLUG)
        await setStatus(executeQuery, row?.id ?? '', 'live')
        const finished = await exitedWithin(deploy, 60_000)
        expect(finished.exitCode).toBe(0)
        expect(finished.stdout).toContain(`Live at ${address.origin}`)
        expect(address.healthChecks()).toBeGreaterThan(0)

        // AND: the project is linked to it
        expect(await readLink(project)).toMatchObject({ version: 1, host, app: APP_SLUG })
      } finally {
        deploy?.kill()
        await address.close()
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-DEPLOY-021: an address another account holds, or one the cloud does not accept, is refused before anything is uploaded, pointing at --app',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: another account already runs atelier-crm on this cloud
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makeProject()
      await signInMachine(page, signUp, home, { host, executeQuery, apps: [] })
      await seedApp(executeQuery, { slug: APP_SLUG, ownerId: ANOTHER_ACCOUNT, url: host })
      try {
        // WHEN: the developer deploys @atelier/crm, ready to create it
        const taken = await captureCliCommand(
          'deploy',
          [join(project, 'app.yaml'), '--yes', '--no-wait'],
          { env: deployEnv(home), timeout: 60_000 }
        )

        // THEN: it is refused as taken, naming the address and --app
        expect(taken.exitCode).toBe(1)
        const takenOutput = `${taken.stdout}${taken.stderr}`
        expect(takenOutput).toContain(APP_SLUG)
        expect(takenOutput).toMatch(/taken|another account/i)
        expect(takenOutput).toContain('--app')

        // WHEN: they pick an address the cloud keeps for itself
        const reserved = await captureCliCommand(
          'deploy',
          [join(project, 'app.yaml'), '--app', 'admin', '--yes', '--no-wait'],
          { env: deployEnv(home), timeout: 60_000 }
        )

        // THEN: that is refused too, with the cloud's reason
        expect(reserved.exitCode).toBe(1)
        const reservedOutput = `${reserved.stdout}${reserved.stderr}`
        expect(reservedOutput).toContain('admin')
        expect(reservedOutput).toContain('--app')

        // AND: neither run uploaded, created or recorded anything
        expect(await uploadedArchives(executeQuery)).toBe(0)
        expect((await appRows(executeQuery)).map((app) => app.created_by)).toEqual([
          ANOTHER_ACCOUNT,
        ])
        expect(await deploymentRows(executeQuery)).toEqual([])
      } finally {
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-DEPLOY-022: a link file written for another cloud is ignored, and the project is linked again for this one',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a project linked to a staging app on the public Sovrium Cloud,
      // now deployed to the developer's own cloud
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makeProject()
      await signInMachine(page, signUp, home, {
        host,
        executeQuery,
        apps: [APP_SLUG, 'atelier-crm-staging'],
      })
      await writeLink(project, {
        version: 1,
        host: 'https://cloud.sovrium.com',
        app: 'atelier-crm-staging',
        linkedAt: '2026-10-01T08:00:00.000Z',
      })
      try {
        // WHEN: the developer deploys naming no app
        const result = await captureCliCommand('deploy', [join(project, 'app.yaml'), '--no-wait'], {
          env: deployEnv(home),
          timeout: 60_000,
        })

        // THEN: the other cloud's link chose nothing — the name's address did
        expect(result.exitCode).toBe(0)
        const [row] = await expectDeployments(executeQuery, 1)
        expect(row?.app).toBe(APP_SLUG)

        // AND: the link now names this cloud and that app
        expect(await readLink(project)).toMatchObject({ version: 1, host, app: APP_SLUG })
      } finally {
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    "CLI-DEPLOY-023: the bundle's manifest lists the names of the variables the config requires, and never their values",
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a CRM declaring two required variables, one with a default and
      // one optional; the app already has both required ones set; and the
      // developer's own shell happens to hold a value for one of them
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makeProject(APP_YAML_WITH_ENV)
      const { appIds } = await signInMachine(page, signUp, home, { host, executeQuery })
      const appId = appIds[APP_SLUG] ?? ''
      await seedAppVar(executeQuery, { appId, name: 'BREVO_API_KEY', value: 'xkeysib-prod-7731' })
      await seedAppVar(executeQuery, { appId, name: 'HELLOASSO_CLIENT_ID', value: 'ha-prod-2290' })
      try {
        // WHEN: the developer deploys
        const result = await captureCliCommand('deploy', [join(project, 'app.yaml'), '--no-wait'], {
          env: { ...deployEnv(home), BREVO_API_KEY: 'xkeysib-laptop-0042' },
          timeout: 60_000,
        })
        expect(result.exitCode).toBe(0)

        // THEN: the manifest the cloud received names exactly the two required
        // variables — not the one with a default, not the optional one
        const { rows } = await executeQuery('SELECT manifest FROM deployments ORDER BY id')
        const [row] = rows as Array<{ readonly manifest: string }>
        const manifest = JSON.parse(row?.manifest ?? '{}') as { readonly requiredEnv?: unknown }
        expect(manifest.requiredEnv).toEqual(['BREVO_API_KEY', 'HELLOASSO_CLIENT_ID'])

        // AND: no value travelled with it — not the shell's, not the cloud's
        expect(row?.manifest).not.toContain('xkeysib-laptop-0042')
        expect(row?.manifest).not.toContain('xkeysib-prod-7731')
        expect(`${result.stdout}${result.stderr}`).not.toContain('xkeysib-laptop-0042')
      } finally {
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-DEPLOY-024: variables the config requires and the app lacks are named before anything is uploaded, with where to set them',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: the CRM requires BREVO_API_KEY and HELLOASSO_CLIENT_ID, and the
      // app on the cloud has only the first
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makeProject(APP_YAML_WITH_ENV)
      const { appIds } = await signInMachine(page, signUp, home, { host, executeQuery })
      const appId = appIds[APP_SLUG] ?? ''
      await seedAppVar(executeQuery, { appId, name: 'BREVO_API_KEY', value: 'xkeysib-prod-7731' })
      try {
        // WHEN: the developer deploys
        const result = await captureCliCommand('deploy', [join(project, 'app.yaml'), '--no-wait'], {
          env: deployEnv(home),
          timeout: 60_000,
        })

        // THEN: it stops, naming the one missing variable and where to set it
        expect(result.exitCode).toBe(1)
        const output = `${result.stdout}${result.stderr}`
        expect(output).toContain('HELLOASSO_CLIENT_ID')
        expect(output).toContain(`${host}/apps/${appId}?tab=env`)
        expect(output).toContain('--env')

        // AND: it names only what is missing — not the variable already set,
        // not the one with a default, not the optional one
        expect(output).not.toContain('BREVO_API_KEY')
        expect(output).not.toContain('SUPPORT_EMAIL')
        expect(output).not.toContain('ANALYTICS_SITE_ID')

        // AND: nothing was uploaded or recorded
        expect(await uploadedArchives(executeQuery)).toBe(0)
        expect(await deploymentRows(executeQuery)).toEqual([])
      } finally {
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-DEPLOY-025: when the cloud itself refuses a deployment for missing variables, its message and the names are printed and nothing is recorded',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a cloud whose address lookup does not report variable names, so
      // only its intake can tell — and an app with none of the CRM's variables
      await startServerWithSchema(cloudIntakeApp({ reportEnvNames: false }))
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makeProject(APP_YAML_WITH_ENV)
      await signInMachine(page, signUp, home, { host, executeQuery })
      try {
        // WHEN: the developer deploys
        const result = await captureCliCommand('deploy', [join(project, 'app.yaml'), '--no-wait'], {
          env: deployEnv(home),
          timeout: 60_000,
        })

        // THEN: the cloud's refusal is printed as it wrote it
        expect(result.exitCode).toBe(1)
        const output = `${result.stdout}${result.stderr}`
        expect(output).toContain(
          'This app needs BREVO_API_KEY, HELLOASSO_CLIENT_ID and has no value for them.'
        )

        // AND: no deployment was recorded
        expect(await deploymentRows(executeQuery)).toEqual([])
      } finally {
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-DEPLOY-026: a live deployment is reported live only once its address answers its health check',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: the developer's app, whose public address answers 502 — the
      // host's proxy while the app is not listening yet
      const address = await startPublicUrlStub()
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makeProject()
      const { userId } = await signInMachine(page, signUp, home, { host, executeQuery, apps: [] })
      await seedApp(executeQuery, { slug: APP_SLUG, ownerId: userId, url: address.origin })
      let deploy: RunningCli | undefined
      try {
        deploy = startCli('deploy', [join(project, 'app.yaml'), '--app', APP_SLUG], {
          env: deployEnv(home),
        })
        await deploy.waitForOutput(/queued/i)
        const [row] = await expectDeployments(executeQuery, 1)

        // WHEN: the cloud reports the deployment live while the address still fails
        await setStatus(executeQuery, row?.id ?? '', 'live')

        // THEN: the command checks the address, more than once, and does not say live
        await expect.poll(() => address.healthChecks(), { timeout: 15_000 }).toBeGreaterThan(1)
        expect(deploy.output()).not.toContain('Live at')

        // WHEN: the address starts answering
        address.goLive()

        // THEN: only now is the app reported live, at its address
        const finished = await exitedWithin(deploy, 40_000)
        expect(finished.exitCode).toBe(0)
        expect(finished.stdout).toContain(`Live at ${address.origin}`)
      } finally {
        deploy?.kill()
        await address.close()
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-DEPLOY-027: a deployment applied whose address does not answer within 30 seconds ends with exit 1, saying so and naming the deployment',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: an app whose public address never answers
      const address = await startPublicUrlStub()
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makeProject()
      const { userId } = await signInMachine(page, signUp, home, { host, executeQuery, apps: [] })
      await seedApp(executeQuery, {
        slug: APP_SLUG,
        ownerId: userId,
        url: address.origin,
      })
      let deploy: RunningCli | undefined
      try {
        deploy = startCli('deploy', [join(project, 'app.yaml'), '--app', APP_SLUG], {
          env: deployEnv(home),
        })
        await deploy.waitForOutput(/queued/i)
        const [row] = await expectDeployments(executeQuery, 1)

        // WHEN: the cloud reports it live
        const liveAt = Date.now()
        await setStatus(executeQuery, row?.id ?? '', 'live')

        // THEN: after trying the address for its full 30 seconds, the command
        // fails — the deployment went through, the address does not answer
        const finished = await exitedWithin(deploy, 75_000)
        expect(Date.now() - liveAt).toBeGreaterThanOrEqual(28_000)
        expect(finished.exitCode).toBe(1)
        const output = `${finished.stdout}${finished.stderr}`
        expect(output).toContain('deployment applied but the URL does not answer')
        expect(output).toContain(String(row?.id))
        expect(output).not.toContain('Live at')
        expect(address.healthChecks()).toBeGreaterThan(1)
      } finally {
        deploy?.kill()
        await address.close()
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-DEPLOY-028: a deployment to an app no machine has taken yet says that it waits for one, then follows it to live',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: the developer's app, created but on no machine yet
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makeProject()
      const { userId } = await signInMachine(page, signUp, home, { host, executeQuery, apps: [] })
      await seedApp(executeQuery, {
        slug: APP_SLUG,
        ownerId: userId,
        url: host,
        node: null,
      })
      let deploy: RunningCli | undefined
      try {
        // WHEN: the developer deploys to it
        deploy = startCli('deploy', [join(project, 'app.yaml'), '--app', APP_SLUG], {
          env: deployEnv(home),
        })

        // THEN: the command says the deployment waits for a machine
        await deploy.waitForOutput(/waiting for a machine/i)

        // WHEN: a machine takes it and it goes live
        const [row] = await expectDeployments(executeQuery, 1)
        await setStatus(executeQuery, row?.id ?? '', 'live')

        // THEN: the wait ends as usual
        const finished = await exitedWithin(deploy, 60_000)
        expect(finished.exitCode).toBe(0)
        expect(finished.stdout).toContain(`Live at ${host}`)
      } finally {
        deploy?.kill()
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-DEPLOY-029: --env <file> sets the variables the config declares from that file, then deploys, and the app goes live',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: the CRM requiring two variables, an app holding none, and a file
      // kept outside the project with their values plus two lines that are not
      // the app's to send: a platform name and a name the config never declares
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makeProject(APP_YAML_WITH_ENV)
      const secrets = await mkdtemp(join(tmpdir(), 'sovrium-deploy-secrets-'))
      const envFile = join(secrets, 'production.env')
      await writeFile(
        envFile,
        [
          'BREVO_API_KEY=xkeysib-prod-7731',
          'HELLOASSO_CLIENT_ID=ha-prod-2290',
          'PORT=9999',
          'LEGACY_MAILCHIMP_KEY=mc-old-1',
          '',
        ].join('\n')
      )
      const { appIds } = await signInMachine(page, signUp, home, { host, executeQuery })
      const appId = appIds[APP_SLUG] ?? ''
      let deploy: RunningCli | undefined
      try {
        // WHEN: the developer deploys with that file
        deploy = startCli('deploy', [join(project, 'app.yaml'), '--env', envFile], {
          env: deployEnv(home),
        })

        // THEN: the two declared variables are set on the app, as secrets; the
        // platform name and the undeclared one are not sent
        await deploy.waitForOutput(/queued/i)
        expect(await appVarsOf(executeQuery, appId)).toEqual([
          expect.objectContaining({ name: 'BREVO_API_KEY', secret_value: 'xkeysib-prod-7731' }),
          expect.objectContaining({ name: 'HELLOASSO_CLIENT_ID', secret_value: 'ha-prod-2290' }),
        ])

        // AND: the deployment went through and goes live
        const [row] = await expectDeployments(executeQuery, 1)
        await setStatus(executeQuery, row?.id ?? '', 'live')
        const finished = await exitedWithin(deploy, 60_000)
        expect(finished.exitCode).toBe(0)
        expect(finished.stdout).toContain(`Live at ${host}`)

        // AND: no value was ever printed
        const output = `${finished.stdout}${finished.stderr}`
        for (const value of ['xkeysib-prod-7731', 'ha-prod-2290', 'mc-old-1']) {
          expect(output).not.toContain(value)
        }
      } finally {
        deploy?.kill()
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
        await rm(secrets, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-DEPLOY-030: against a cloud with no address lookup, --app deploys',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a cloud older than the address lookup, and the developer's app on it
      await startServerWithSchema(cloudIntakeApp({ appAddress: false }))
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makeProject()
      await signInMachine(page, signUp, home, { host, executeQuery })
      try {
        // CONTROL: the lookup is not there
        const lookup = await page.request.post('/api/automations/app-address/webhook', {
          data: { slug: APP_SLUG },
        })
        expect(lookup.status()).toBe(404)

        // WHEN: the developer deploys with --app
        const result = await captureCliCommand(
          'deploy',
          [join(project, 'app.yaml'), '--app', APP_SLUG, '--no-wait'],
          { env: deployEnv(home), timeout: 60_000 }
        )

        // THEN: the deployment is recorded as it always was
        expect(result.exitCode).toBe(0)
        const [row] = await expectDeployments(executeQuery, 1)
        expect(row?.app).toBe(APP_SLUG)
      } finally {
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    "CLI-DEPLOY-031: when the cloud's answer names the console address and its Cloud sign-in, the line after Live at is Admin: <address> — sign in with Sovrium Cloud",
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a cloud that registers each app as a client of its own sign-in, and
      // the developer's app on it, whose address answers
      const address = await startPublicUrlStub()
      address.goLive()
      await startServerWithSchema(cloudIntakeApp({ platformSso: true }))
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makeProject()
      const { userId } = await signInMachine(page, signUp, home, { host, executeQuery, apps: [] })
      await seedApp(executeQuery, { slug: APP_SLUG, ownerId: userId, url: address.origin })
      let deploy: RunningCli | undefined
      try {
        // WHEN: the developer deploys, and the cloud reports the deployment live
        deploy = startCli('deploy', [join(project, 'app.yaml'), '--app', APP_SLUG], {
          env: deployEnv(home),
        })
        await deploy.waitForOutput(/queued/i)
        const [row] = await expectDeployments(executeQuery, 1)
        await setStatus(executeQuery, row?.id ?? '', 'live')

        // THEN: the line after `Live at` names the console and how to sign in to it
        const finished = await exitedWithin(deploy, 60_000)
        expect(finished.exitCode).toBe(0)
        const lines = finished.stdout.split('\n').map((line) => line.trim())
        const live = lines.findIndex((line) => line.startsWith(`Live at ${address.origin}`))
        expect(live).toBeGreaterThanOrEqual(0)
        expect(lines[live + 1]).toBe(`Admin: ${address.origin}/_admin — sign in with Sovrium Cloud`)
      } finally {
        deploy?.kill()
        await address.close()
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  // ─── --seed: seed the app once it is live ─────────────────────────────────

  test(
    'CLI-DEPLOY-032: --seed seeds the live app with the seed files of the bundle once its address answers, and a deploy without it seeds nothing',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: the developer's app, and a project with seed files for its clients table
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makeProject()
      await mkdir(join(project, 'seed'))
      await writeFile(join(project, 'seed', 'clients.yaml'), CLIENTS_SEED)
      const { userId } = await signInMachine(page, signUp, home, { host, executeQuery })
      let deploy: RunningCli | undefined
      try {
        // WHEN: the developer deploys without --seed, and the deployment goes live
        deploy = startCli('deploy', [join(project, 'app.yaml'), '--app', APP_SLUG], {
          env: deployEnv(home),
        })
        await deploy.waitForOutput(/queued/i)
        const [first] = await expectDeployments(executeQuery, 1)
        await setStatus(executeQuery, first?.id ?? '', 'live')
        expect((await exitedWithin(deploy, 60_000)).exitCode).toBe(0)

        // THEN: nothing was seeded
        expect(await seedRunRows(executeQuery)).toEqual([])

        // WHEN: the developer changes a page and deploys with --seed
        await writeFile(join(project, 'public', 'index.html'), '<h1>Clients, by city</h1>\n')
        deploy = startCli('deploy', [join(project, 'app.yaml'), '--app', APP_SLUG, '--seed'], {
          env: deployEnv(home),
        })
        await deploy.waitForOutput(/queued/i)
        const [, second] = await expectDeployments(executeQuery, 2)

        // THEN: no seed is asked for while the deployment is not live
        expect(await seedRunRows(executeQuery)).toEqual([])

        // WHEN: the deployment goes live and its address answers
        await setStatus(executeQuery, second?.id ?? '', 'live')
        await deploy.waitForOutput(/Live at/)

        // THEN: an if-empty seed run of that deployment is recorded as the developer
        const [run] = await waitForSeedRuns(executeQuery, 1)
        expect(run).toMatchObject({
          app: APP_SLUG,
          deployment: String(second?.id),
          mode: 'if-empty',
          created_by: userId,
        })
        expect(Boolean(run?.dry_run)).toBe(false)

        // WHEN: the host seeds the clients table
        await setSeedRun(executeQuery, run?.id ?? '', {
          status: 'done',
          report: {
            mode: 'if-empty',
            dryRun: false,
            tables: [{ table: 'clients', outcome: 'seeded', created: 2, updated: 0 }],
            lines: ['clients: created 2 records'],
          },
        })

        // THEN: the command prints the seed after the live line, and succeeds
        const finished = await exitedWithin(deploy, 30_000)
        expect(finished.exitCode).toBe(0)
        expect(finished.stdout.indexOf('clients: created 2 records')).toBeGreaterThan(
          finished.stdout.indexOf(`Live at ${host}`)
        )
      } finally {
        deploy?.kill()
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-DEPLOY-033: --seed with --no-wait is refused before anything is built or sent',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: the developer's app, and a project with seed files
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makeProject()
      await mkdir(join(project, 'seed'))
      await writeFile(join(project, 'seed', 'clients.yaml'), CLIENTS_SEED)
      await signInMachine(page, signUp, home, { host, executeQuery })
      try {
        // WHEN: the developer asks for a seed without waiting for the deployment
        const result = await captureCliCommand(
          'deploy',
          [join(project, 'app.yaml'), '--app', APP_SLUG, '--seed', '--no-wait'],
          { env: deployEnv(home), timeout: 60_000 }
        )

        // THEN: the command refuses, naming both flags
        expect(result.exitCode).toBe(1)
        const output = `${result.stdout}${result.stderr}`
        expect(output).toContain('--seed')
        expect(output).toContain('--no-wait')
        expect(output).not.toContain('Unknown flag')

        // AND: nothing was uploaded, recorded or seeded
        expect(await uploadedArchives(executeQuery)).toBe(0)
        expect(await deploymentRows(executeQuery)).toEqual([])
        expect(await seedRunRows(executeQuery)).toEqual([])
      } finally {
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-DEPLOY-034: a deploy with --seed whose bundle has no seed folder goes live, then exits 1 saying it was deployed but not seeded',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: the developer's app, and a project with no seed folder
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makeProject()
      await signInMachine(page, signUp, home, { host, executeQuery })
      let deploy: RunningCli | undefined
      try {
        // WHEN: the developer deploys with --seed and the deployment goes live
        deploy = startCli('deploy', [join(project, 'app.yaml'), '--app', APP_SLUG, '--seed'], {
          env: deployEnv(home),
        })
        await deploy.waitForOutput(/queued/i)
        const [row] = await expectDeployments(executeQuery, 1)
        await setStatus(executeQuery, row?.id ?? '', 'live')

        // THEN: the app is reported live, then the seed refusal, and the command fails
        const finished = await exitedWithin(deploy, 60_000)
        expect(finished.exitCode).toBe(1)
        const output = `${finished.stdout}${finished.stderr}`
        expect(output).toContain(`Live at ${host}`)
        expect(output).toContain('Deployed, but not seeded')
        expect(output).toContain(NO_SEED_MESSAGE)

        // AND: the deployment stays live, and no seed run was recorded
        const [after] = await deploymentRows(executeQuery)
        expect(after?.status).toBe('live')
        expect(await seedRunRows(executeQuery)).toEqual([])
      } finally {
        deploy?.kill()
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-DEPLOY-035: --app=<slug> deploys to that app, and a bare --app is refused instead of falling back to the link',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a project linked to the developer's production app, and their
      // staging app, which only --app can name
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makeProject()
      await signInMachine(page, signUp, home, {
        host,
        executeQuery,
        apps: [APP_SLUG, 'atelier-crm-staging'],
      })
      await writeLink(project, {
        version: 1,
        host,
        app: APP_SLUG,
        linkedAt: '2026-10-09T16:40:00.000Z',
      })
      const deployWith = (...flags: string[]) =>
        captureCliCommand('deploy', [join(project, 'app.yaml'), '--no-wait', ...flags], {
          env: deployEnv(home),
          timeout: 60_000,
        })
      try {
        // WHEN: the developer deploys with --app=atelier-crm-staging
        const joined = await deployWith('--app=atelier-crm-staging')

        // THEN: staging is deployed to, not the linked app
        expect(joined.exitCode).toBe(0)
        const [toStaging] = await expectDeployments(executeQuery, 1)
        expect(toStaging?.app).toBe('atelier-crm-staging')

        // WHEN: they write --app and give it no slug
        const bare = await deployWith('--app')

        // THEN: it is refused naming --app, and nothing new is recorded
        expect(bare.exitCode).toBe(1)
        expect(`${bare.stdout}${bare.stderr}`).toContain('--app')
        expect(await deploymentRows(executeQuery)).toHaveLength(1)
      } finally {
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
      }
    }
  )
})

/**
 * A busy cloud (`CLI-DEPLOY-036` to `-040`). Several `sovrium deploy` runs in
 * parallel against one cloud, each reading its deployment every two seconds,
 * can be answered HTTP 429 while every deployment goes live. A 429 or a 503 says « not now », never « no »: the command waits
 * as long as the cloud asks (`Retry-After`, in seconds or as an HTTP date),
 * else doubles its wait from 2 seconds up to 30, and keeps following the
 * deployment inside the same 10-minute window. The intake is sent again the
 * same way, since its `Idempotency-Key` makes a second send the same request.
 *
 * The cloud is the stub cloud seen through a loopback rate limiter
 * (`startThrottlingProxy`): the developer is signed in to the proxy's address,
 * and the proxy answers the throttled route as the test queues it, logging
 * when each request arrived — so a wait is measured between two arrivals, not
 * guessed from the output.
 */
test.describe('US-CLI-COMMANDS-DEPLOY: sovrium deploy keeps waiting through a busy cloud', () => {
  test(
    'CLI-DEPLOY-036: a deployment read answered 429 with Retry-After is read again no sooner than the cloud asked, and the command follows the deployment to live',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a signed-in machine whose cloud answers the first two reads of
      // the deployment 429 — once asking for 5 seconds, once until a date
      // 6 seconds after the request arrived
      await startServerWithSchema(cloudIntakeApp())
      const cloud = await startThrottlingProxy(await originOf(page))
      const home = await makeHome()
      const project = await makeProject()
      await signInMachine(page, signUp, home, { host: cloud.origin, executeQuery })
      cloud.throttle(DEPLOYMENT_READ, [
        { status: 429, retryAfter: '5' },
        {
          status: 429,
          retryAfter: (arrivedAt) => new Date(arrivedAt.getTime() + 6000).toUTCString(),
        },
      ])
      let deploy: RunningCli | undefined
      try {
        // WHEN: the developer deploys
        deploy = startCli('deploy', [join(project, 'app.yaml'), '--app', APP_SLUG], {
          env: deployEnv(home),
        })
        await deploy.waitForOutput(/queued/i)
        const [row] = await expectDeployments(executeQuery, 1)

        // THEN: the command reads the deployment a third time, and is still waiting
        await expect
          .poll(() => cloud.requests(DEPLOYMENT_READ).length, { timeout: 30_000 })
          .toBeGreaterThanOrEqual(3)
        expect(deploy.output()).not.toContain('could not read')

        // AND: each read after a 429 came no sooner than the cloud asked — 5
        // seconds, then the HTTP date (whole seconds, so at least 5)
        const [afterSeconds, afterDate] = gapsBetween(cloud.requests(DEPLOYMENT_READ))
        expect(afterSeconds).toBeGreaterThanOrEqual(5000 - CLOCK_SLACK_MS)
        expect(afterDate).toBeGreaterThanOrEqual(5000 - CLOCK_SLACK_MS)

        // WHEN: the cloud's worker puts the deployment live
        await setStatus(executeQuery, row?.id ?? '', 'live')

        // THEN: the command reports it live and succeeds
        const finished = await exitedWithin(deploy, 60_000)
        expect(finished.exitCode).toBe(0)
        expect(finished.stdout).toContain(`Live at ${cloud.origin}`)
      } finally {
        deploy?.kill()
        await cloud.close()
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-DEPLOY-037: deployment reads answered 503 or 429 without Retry-After are read again after 2, then 4, then 8 seconds, and the command follows the deployment to live',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a cloud that answers the first three reads of the deployment
      // 503, 429, 429 — none of them saying when to come back
      await startServerWithSchema(cloudIntakeApp())
      const cloud = await startThrottlingProxy(await originOf(page))
      const home = await makeHome()
      const project = await makeProject()
      await signInMachine(page, signUp, home, { host: cloud.origin, executeQuery })
      cloud.throttle(DEPLOYMENT_READ, [{ status: 503 }, { status: 429 }, { status: 429 }])
      let deploy: RunningCli | undefined
      try {
        // WHEN: the developer deploys
        deploy = startCli('deploy', [join(project, 'app.yaml'), '--app', APP_SLUG], {
          env: deployEnv(home),
        })
        await deploy.waitForOutput(/queued/i)
        const [row] = await expectDeployments(executeQuery, 1)

        // THEN: the command reads the deployment a fourth time, still waiting
        await expect
          .poll(() => cloud.requests(DEPLOYMENT_READ).length, { timeout: 40_000 })
          .toBeGreaterThanOrEqual(4)
        expect(deploy.output()).not.toContain('could not read')

        // AND: it waited longer after each refusal in a row — 2, 4, 8 seconds
        const [first, second, third] = gapsBetween(cloud.requests(DEPLOYMENT_READ))
        expect(first).toBeGreaterThanOrEqual(2000 - CLOCK_SLACK_MS)
        expect(second).toBeGreaterThanOrEqual(4000 - CLOCK_SLACK_MS)
        expect(third).toBeGreaterThanOrEqual(8000 - CLOCK_SLACK_MS)

        // WHEN: the deployment goes live
        await setStatus(executeQuery, row?.id ?? '', 'live')

        // THEN: the command reports it live and succeeds
        const finished = await exitedWithin(deploy, 60_000)
        expect(finished.exitCode).toBe(0)
        expect(finished.stdout).toContain(`Live at ${cloud.origin}`)
      } finally {
        deploy?.kill()
        await cloud.close()
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-DEPLOY-038: a cloud that keeps refusing the deployment reads with 429 keeps the command waiting, says once that the cloud is busy, and the command goes on once the cloud answers',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a cloud that answers every read of the deployment 429, without
      // saying when to come back, until it is lifted
      await startServerWithSchema(cloudIntakeApp())
      const cloud = await startThrottlingProxy(await originOf(page))
      const home = await makeHome()
      const project = await makeProject()
      await signInMachine(page, signUp, home, { host: cloud.origin, executeQuery })
      cloud.throttleUntilLifted(DEPLOYMENT_READ, { status: 429 })
      let deploy: RunningCli | undefined
      try {
        // WHEN: the developer deploys, and the cloud refuses every read for 20 seconds
        deploy = startCli('deploy', [join(project, 'app.yaml'), '--app', APP_SLUG], {
          env: deployEnv(home),
        })
        await deploy.waitForOutput(/queued/i)
        const [row] = await expectDeployments(executeQuery, 1)
        await expect.poll(() => cloud.requests(DEPLOYMENT_READ).length).toBeGreaterThanOrEqual(1)
        const refusedSince = cloud.requests(DEPLOYMENT_READ)[0]?.at ?? Date.now()
        await page.waitForTimeout(Math.max(0, refusedSince + 20_000 - Date.now()))
        expect(cloud.requests(DEPLOYMENT_READ).length).toBeGreaterThanOrEqual(3)

        // THEN: the command is still waiting — it did not end, and said nothing
        // about a read it could not make
        const racing = await Promise.race([
          deploy.exited.then(() => 'ended' as const),
          new Promise<'waiting'>((resolve) => setTimeout(() => resolve('waiting'), 500)),
        ])
        expect(racing).toBe('waiting')
        expect(deploy.output()).not.toContain('could not read')

        // AND: it said that the cloud is busy exactly once, naming the deployment
        // and the answer, though every read in the streak was refused
        expect(occurrencesOf(deploy.output(), 'is busy')).toBe(1)
        const busyLine = deploy
          .output()
          .split('\n')
          .find((line) => line.includes('is busy'))
        expect(busyLine).toContain(`Deployment ${String(row?.id)}:`)
        expect(busyLine).toContain('(HTTP 429)')

        // AND: it never read faster than every 2 seconds while refused
        for (const gap of gapsBetween(cloud.requests(DEPLOYMENT_READ))) {
          expect(gap).toBeGreaterThanOrEqual(2000 - CLOCK_SLACK_MS)
        }

        // WHEN: the cloud answers again, and the deployment is live
        await setStatus(executeQuery, row?.id ?? '', 'live')
        cloud.lift()

        // THEN: the command reports it live and succeeds
        const finished = await exitedWithin(deploy, 60_000)
        expect(finished.exitCode).toBe(0)
        expect(finished.stdout).toContain(`Live at ${cloud.origin}`)
      } finally {
        deploy?.kill()
        await cloud.close()
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-DEPLOY-039: with --seed, seed run reads answered 429 or 503 are read again later, and the command prints the seed and succeeds',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a project with seed files, and a cloud that answers the first two
      // reads of the seed run 429 (come back in 3 seconds), then 503
      await startServerWithSchema(cloudIntakeApp())
      const cloud = await startThrottlingProxy(await originOf(page))
      const home = await makeHome()
      const project = await makeProject()
      await mkdir(join(project, 'seed'))
      await writeFile(join(project, 'seed', 'clients.yaml'), CLIENTS_SEED)
      await signInMachine(page, signUp, home, { host: cloud.origin, executeQuery })
      cloud.throttle(SEED_RUN_READ, [{ status: 429, retryAfter: '3' }, { status: 503 }])
      let deploy: RunningCli | undefined
      try {
        // WHEN: the developer deploys with --seed and the deployment goes live
        deploy = startCli('deploy', [join(project, 'app.yaml'), '--app', APP_SLUG, '--seed'], {
          env: deployEnv(home),
        })
        await deploy.waitForOutput(/queued/i)
        const [row] = await expectDeployments(executeQuery, 1)
        await setStatus(executeQuery, row?.id ?? '', 'live')
        const [run] = await waitForSeedRuns(executeQuery, 1)

        // THEN: the command reads the seed run a third time, and is still waiting
        await expect
          .poll(() => cloud.requests(SEED_RUN_READ).length, { timeout: 30_000 })
          .toBeGreaterThanOrEqual(3)
        expect(deploy.output()).not.toContain('could not read')
        expect(deploy.output()).not.toContain('not seeded')
        const [afterRetryAfter] = gapsBetween(cloud.requests(SEED_RUN_READ))
        expect(afterRetryAfter).toBeGreaterThanOrEqual(3000 - CLOCK_SLACK_MS)

        // WHEN: the host seeds the clients table
        await setSeedRun(executeQuery, run?.id ?? '', {
          status: 'done',
          report: {
            mode: 'if-empty',
            dryRun: false,
            tables: [{ table: 'clients', outcome: 'seeded', created: 2, updated: 0 }],
            lines: ['clients: created 2 records'],
          },
        })

        // THEN: the command prints the seed after the live line, and succeeds
        const finished = await exitedWithin(deploy, 60_000)
        expect(finished.exitCode).toBe(0)
        expect(finished.stdout.indexOf('clients: created 2 records')).toBeGreaterThan(
          finished.stdout.indexOf(`Live at ${cloud.origin}`)
        )
      } finally {
        deploy?.kill()
        await cloud.close()
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-DEPLOY-040: a deploy request answered 429 is sent again with the same Idempotency-Key once the cloud allows, and one deployment is recorded',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a cloud that answers the first deploy request 429, asking for 2 seconds
      await startServerWithSchema(cloudIntakeApp())
      const cloud = await startThrottlingProxy(await originOf(page))
      const home = await makeHome()
      const project = await makeProject()
      await signInMachine(page, signUp, home, { host: cloud.origin, executeQuery })
      cloud.throttle(DEPLOY_INTAKE, [{ status: 429, retryAfter: '2' }])
      try {
        // WHEN: the developer deploys without waiting for the deployment
        const result = await captureCliCommand(
          'deploy',
          [join(project, 'app.yaml'), '--app', APP_SLUG, '--no-wait'],
          { env: deployEnv(home), timeout: 60_000 }
        )

        // THEN: the deployment is accepted and reported queued
        expect(result.exitCode).toBe(0)
        expect(result.stdout).toMatch(/queued/i)

        // AND: the request was sent twice, 2 seconds apart, as the same request
        const sent = cloud.requests(DEPLOY_INTAKE)
        expect(sent.map((request) => request.status)).toEqual([429, 201])
        expect(gapsBetween(sent)[0]).toBeGreaterThanOrEqual(2000 - CLOCK_SLACK_MS)
        expect(sent[0]?.idempotencyKey).toMatch(/^[0-9a-f]{64}$/)
        expect(sent[1]?.idempotencyKey).toBe(sent[0]?.idempotencyKey)

        // AND: the archive was uploaded once, and one deployment recorded
        expect(await uploadedArchives(executeQuery)).toBe(1)
        const rows = await deploymentRows(executeQuery)
        expect(rows).toHaveLength(1)
        expect(rows[0]?.idempotency_key).toBe(sent[0]?.idempotencyKey)
      } finally {
        await cloud.close()
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-DEPLOY-041: the archive sovrium deploy uploads carries the files declared under assets, listed in its manifest',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a signed-in machine and a project whose email step reads the private
      // asset templates/welcome.html
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makeProject(APP_YAML_WITH_ASSET)
      await mkdir(join(project, 'templates'))
      await writeFile(join(project, 'templates', 'welcome.html'), WELCOME_TEMPLATE)
      const extracted = await mkdtemp(join(tmpdir(), 'sovrium-deploy-assets-'))
      await signInMachine(page, signUp, home, { host, executeQuery })
      try {
        // WHEN: the developer deploys
        const result = await captureCliCommand(
          'deploy',
          [join(project, 'app.yaml'), '--app', APP_SLUG, '--host', host, '--no-wait'],
          { env: deployEnv(home), timeout: 60_000 }
        )
        expect(result.exitCode, `${result.stdout}\n${result.stderr}`).toBe(0)

        // THEN: the uploaded archive holds the template beside the config — a deployed
        // revision does not boot without it
        const [row] = await expectDeployments(executeQuery, 1)
        const object = await page.request.get(
          `/api/buckets/deployments/files/${row?.object_key ?? ''}`
        )
        expect(object.status()).toBe(200)
        const archive = join(extracted, 'bundle.tar.gz')
        await writeFile(archive, await object.body())
        await run('tar', ['-xzf', archive, '-C', extracted])
        expect(
          await readFile(join(extracted, 'project', 'templates', 'welcome.html'), 'utf8')
        ).toBe(WELCOME_TEMPLATE)

        // AND: the manifest the cloud recorded lists it with its sha256
        const { rows } = await executeQuery('SELECT manifest FROM deployments ORDER BY id')
        const manifest = JSON.parse(
          (rows[0] as { readonly manifest: string } | undefined)?.manifest ?? '{}'
        ) as {
          readonly entries?: ReadonlyArray<{ readonly path: string; readonly sha256: string }>
        }
        const listed = manifest.entries?.find(
          (entry) => entry.path === 'project/templates/welcome.html'
        )
        expect(listed?.sha256).toBe(createHash('sha256').update(WELCOME_TEMPLATE).digest('hex'))
      } finally {
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
        await rm(extracted, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-DEPLOY-042: the archive sovrium deploy uploads carries the markdown a contentDir page matches and a markdown.file page names, listed in its manifest',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a signed-in machine and a project whose guide page reads the
      // content/guide directory and whose changelog page reads
      // content/changelog.md
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makePagesProject()
      const extracted = await mkdtemp(join(tmpdir(), 'sovrium-deploy-pages-'))
      await signInMachine(page, signUp, home, { host, executeQuery })
      try {
        // WHEN: the developer deploys
        const result = await captureCliCommand(
          'deploy',
          [join(project, 'app.yaml'), '--app', APP_SLUG, '--host', host, '--no-wait'],
          { env: deployEnv(home), timeout: 60_000 }
        )
        expect(result.exitCode, `${result.stdout}\n${result.stderr}`).toBe(0)

        // THEN: the uploaded archive holds both files beside the config, at
        // their path from the config's directory — the deployed revision
        // renders the guide and the changelog from them
        const [row] = await expectDeployments(executeQuery, 1)
        await extractUploadedArchive(page, row, extracted)
        for (const path of ['content/guide/import-clients.md', 'content/changelog.md'] as const) {
          expect(await readFile(join(extracted, 'project', path), 'utf8'), path).toBe(
            PAGE_MARKDOWN[path]
          )

          // AND: the manifest the cloud recorded lists each with its sha256
          expect(await recordedSha256Of(executeQuery, 0, `project/${path}`), path).toBe(
            sha256Hex(PAGE_MARKDOWN[path])
          )
        }
      } finally {
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
        await rm(extracted, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-DEPLOY-043: the archive sovrium deploy uploads carries the markdown a page names with source.file, listed in its manifest',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a signed-in machine and a project whose About page reads
      // content/about.md through a page-level source.file and no markdown
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makePagesProject()
      const extracted = await mkdtemp(join(tmpdir(), 'sovrium-deploy-pages-'))
      await signInMachine(page, signUp, home, { host, executeQuery })
      try {
        // WHEN: the developer deploys
        const result = await captureCliCommand(
          'deploy',
          [join(project, 'app.yaml'), '--app', APP_SLUG, '--host', host, '--no-wait'],
          { env: deployEnv(home), timeout: 60_000 }
        )
        expect(result.exitCode, `${result.stdout}\n${result.stderr}`).toBe(0)

        // THEN: the uploaded archive holds the About markdown beside the
        // config — without it the deployed /about renders an empty article
        const [row] = await expectDeployments(executeQuery, 1)
        await extractUploadedArchive(page, row, extracted)
        expect(await readFile(join(extracted, 'project', 'content', 'about.md'), 'utf8')).toBe(
          PAGE_MARKDOWN['content/about.md']
        )

        // AND: the manifest the cloud recorded lists it with its sha256
        expect(await recordedSha256Of(executeQuery, 0, 'project/content/about.md')).toBe(
          sha256Hex(PAGE_MARKDOWN['content/about.md'])
        )
      } finally {
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
        await rm(extracted, { recursive: true, force: true })
      }
    }
  )
})

test.describe('US-CLI-COMMANDS-DEPLOY: sovrium deploy --from-preview deploys a preview as the release', () => {
  test(
    'CLI-DEPLOY-044: --from-preview <id> deploys the bundle that preview runs as a release, uploads nothing, and follows it until the app is live at its address',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a signed-in machine, and a live preview of the developer's app
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makeProject()
      const { userId } = await signInMachine(page, signUp, home, { host, executeQuery })
      const previewId = await seedPreviewDeployment(executeQuery, {
        app: APP_SLUG,
        ownerId: userId,
        previewUrl: PREVIEW_ADDRESS,
        status: 'live',
      })
      let promote: RunningCli | undefined
      try {
        // WHEN: the developer deploys that preview
        promote = startCli(
          'deploy',
          [join(project, 'app.yaml'), '--from-preview', previewId, '--app', APP_SLUG],
          { env: deployEnv(home) }
        )

        // THEN: a release is recorded as the developer's, carrying the
        // preview's bundle and naming the preview it came from
        await promote.waitForOutput(/queued/i)
        const [preview, release] = await expectPromotions(executeQuery, 2)
        expect(release?.kind).toBe('release')
        expect(release?.app).toBe(APP_SLUG)
        expect(release?.created_by).toBe(userId)
        expect(release?.promoted_from).toBe(previewId)
        expect(release?.url).toBe(host)
        for (const column of [
          'object_key',
          'sha256',
          'config_hash',
          'engine_version',
          'manifest',
        ] as const) {
          expect(release?.[column]).toBe(preview?.[column])
        }

        // AND: nothing was bundled or uploaded for it
        expect(await uploadedArchives(executeQuery)).toBe(0)
        expect(promote.output()).not.toContain('Bundled')
        expect(promote.output()).not.toContain('Uploaded to')

        // WHEN: the cloud's worker takes the release live
        await setStatus(executeQuery, release?.id ?? '', 'applying')
        await promote.waitForOutput(/applying/i)
        await setStatus(executeQuery, release?.id ?? '', 'live')

        // THEN: the command follows it to the app's own address, as a deploy does
        const finished = await exitedWithin(promote, 60_000)
        expect(finished.exitCode).toBe(0)
        expect(finished.stdout).toContain(`Live at ${host}`)
        expect(finished.stdout).not.toContain(PREVIEW_ADDRESS)
      } finally {
        promote?.kill()
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-DEPLOY-045: --from-preview without an id, with --env, or with no app to name is refused before any request',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a machine signed in to a cloud that is not answering — any
      // request would end in a line naming it — and a project with no link
      const deadHost = `http://127.0.0.1:${await closedPort()}`
      const home = await makeHome()
      const project = await makeProject()
      await writeFile(join(project, 'production.env'), 'HELLOASSO_CLIENT_ID=ha-prod-5521\n')
      await writeCredentials(home, {
        host: deadHost,
        apiKey: 'ypKiPtGbNJyaFvmldrvDQxAFIEtPNjAxkYxkcPzymFlOnalmZylTGwJfmHMrlFvK',
        keyId: 'KDkcNRCCGxbhGFgw5g4WEUa6ZAkLNmXX',
        createdAt: '2026-10-25T08:30:00.000Z',
      })
      const deployWith = (...flags: string[]) =>
        captureCliCommand('deploy', [join(project, 'app.yaml'), '--host', deadHost, ...flags], {
          env: deployEnv(home),
          timeout: 60_000,
        })
      try {
        // WHEN: the developer names no preview, at the end of the line or as `=`
        for (const flags of [
          ['--app', APP_SLUG, '--from-preview'],
          ['--from-preview=', '--app', APP_SLUG],
        ]) {
          const refused = await deployWith(...flags)

          // THEN: it is refused as no id given — never read as "the latest preview"
          expect(refused.exitCode).toBe(1)
          const output = `${refused.stdout}${refused.stderr}`
          expect(output).toContain(FROM_PREVIEW_WITHOUT_ID)
          expect(output).not.toContain(deadHost.replace('http://', ''))
        }

        // WHEN: the developer asks to set variables while promoting a preview
        const withEnv = await deployWith(
          '--from-preview',
          '41',
          '--app',
          APP_SLUG,
          '--env',
          join(project, 'production.env')
        )

        // THEN: it is refused, pointing at the command that sets them
        expect(withEnv.exitCode).toBe(1)
        const envOutput = `${withEnv.stdout}${withEnv.stderr}`
        expect(envOutput).toContain('--env')
        expect(envOutput).toContain(ENV_PUSH_HINT)
        expect(envOutput).not.toContain(deadHost.replace('http://', ''))

        // WHEN: the developer names no app, and the project has no link — its
        // config name would give atelier-crm, which is never guessed here
        const noApp = await deployWith('--from-preview', '41')

        // THEN: it is refused, naming --app
        expect(noApp.exitCode).toBe(1)
        const appOutput = `${noApp.stdout}${noApp.stderr}`
        expect(appOutput).toContain('--app')
        expect(appOutput).not.toContain('app address atelier-crm (from name')
        expect(appOutput).not.toContain(deadHost.replace('http://', ''))
      } finally {
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-DEPLOY-046: --from-preview with an id that is no preview of the app, or with a preview that is not live yet, is refused saying which',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: the developer's production and staging apps, a live preview of
      // staging, and a preview of production still queued
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makeProject()
      const { userId } = await signInMachine(page, signUp, home, {
        host,
        executeQuery,
        apps: [APP_SLUG, 'atelier-crm-staging'],
      })
      const stagingPreview = await seedPreviewDeployment(executeQuery, {
        app: 'atelier-crm-staging',
        ownerId: userId,
        previewUrl: 'https://preview-atelier-crm-staging.cloud.sovrium.com',
        status: 'live',
      })
      const queuedPreview = await seedPreviewDeployment(executeQuery, {
        app: APP_SLUG,
        ownerId: userId,
        previewUrl: PREVIEW_ADDRESS,
        status: 'queued',
      })
      const promote = (id: string) =>
        captureCliCommand(
          'deploy',
          [join(project, 'app.yaml'), '--from-preview', id, '--app', APP_SLUG, '--no-wait'],
          { env: deployEnv(home), timeout: 60_000 }
        )
      try {
        // WHEN: the developer promotes an id no deployment has
        const unknown = await promote('999999')

        // THEN: it names the id, the app and the cloud, and how to get an id
        expect(unknown.exitCode).toBe(1)
        const unknownOutput = `${unknown.stdout}${unknown.stderr}`
        expect(unknownOutput).toContain(`No preview 999999 of ${APP_SLUG} on ${host}.`)
        expect(unknownOutput).toContain(PREVIEW_HINT)

        // WHEN: the developer promotes another app's preview onto production
        const elsewhere = await promote(stagingPreview)

        // THEN: it is not a preview of this app either
        expect(elsewhere.exitCode).toBe(1)
        expect(`${elsewhere.stdout}${elsewhere.stderr}`).toContain(
          `No preview ${stagingPreview} of ${APP_SLUG} on ${host}.`
        )

        // WHEN: the developer promotes production's preview before it is live
        const early = await promote(queuedPreview)

        // THEN: it says the preview is not live, and in which state
        expect(early.exitCode).toBe(1)
        expect(`${early.stdout}${early.stderr}`).toContain(
          `Preview ${queuedPreview} of ${APP_SLUG} is not live (queued) — wait for it, or promote a live one.`
        )

        // AND: no release was recorded
        expect((await deploymentRecords(executeQuery)).map((row) => row.kind)).toEqual([
          'preview',
          'preview',
        ])
      } finally {
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-DEPLOY-047: promoting the same preview again answers the release made the first time and records nothing new',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a live preview of the developer's app, already promoted once
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makeProject()
      const { userId } = await signInMachine(page, signUp, home, { host, executeQuery })
      const previewId = await seedPreviewDeployment(executeQuery, {
        app: APP_SLUG,
        ownerId: userId,
        previewUrl: PREVIEW_ADDRESS,
        status: 'live',
      })
      try {
        const first = await captureCliCommand(
          'deploy',
          [join(project, 'app.yaml'), '--from-preview', previewId, '--app', APP_SLUG, '--no-wait'],
          { env: deployEnv(home), timeout: 60_000 }
        )
        expect(first.exitCode).toBe(0)
        const [, release] = await expectPromotions(executeQuery, 2)

        // AND: the request was keyed on the app, `promote` and the preview's id
        expect(release?.idempotency_key).toBe(sha256Hex(`${APP_SLUG}\npromote\n${previewId}`))

        // WHEN: the developer promotes it again from the linked project, naming no app
        await writeLink(project, {
          version: 1,
          host,
          app: APP_SLUG,
          linkedAt: '2026-10-25T08:45:00.000Z',
        })
        const again = await captureCliCommand(
          'deploy',
          [join(project, 'app.yaml'), '--from-preview', previewId, '--no-wait'],
          { env: deployEnv(home), timeout: 60_000 }
        )

        // THEN: the cloud answers the release made the first time, and nothing
        // new is recorded
        expect(again.exitCode).toBe(0)
        expect(again.stdout).toContain(`Already deployed (revision ${String(release?.id)})`)
        expect(await deploymentRecords(executeQuery)).toHaveLength(2)
      } finally {
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
      }
    }
  )
})
