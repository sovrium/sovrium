/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'
import {
  LOOPBACK_OPT_IN,
  makeHome,
  removeHome,
  startCli,
  writeCredentials,
} from './fixtures/cloud-cli'
import {
  PREVIEW_LIFETIME_DAYS,
  appVarsOf,
  cloudIntakeApp,
  deploymentRecords,
  seedApp,
  seedAppVar,
  seedRunRows,
  startPublicUrlStub,
  startThrottlingProxy,
} from './fixtures/cloud-intake'
import type { RunningCli } from './fixtures/cloud-cli'
import type { DeploymentRecord, ProxiedRequest, ThrottledRoute } from './fixtures/cloud-intake'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for `sovrium preview`
 *
 * Source story: docs/user-stories/as-developer/cli/commands/preview.md
 * Wire contract: src/domain/models/api/automations/cloud/preview.ts (the
 * preview answer), beside the deploy contract of
 * src/domain/models/api/automations/automations.ts
 * Stub cloud: specs/cli/commands/fixtures/cloud-intake.ts
 *
 * The host is the REAL Sovrium app `sovrium deploy`'s specs boot — the stub
 * cloud's `deployments` bucket and table, and its `preview` session webhook,
 * which shares the deploy intake's checks and records a deployment of kind
 * `preview` carrying the app's share address. In the real cloud a worker then
 * moves it through its states; here THE TEST is that worker: it writes the
 * row's `status` with `executeQuery`, waiting for the CLI to print one state
 * before writing the next.
 *
 * Each app's share address is its own column (`preview_url`), distinct from
 * the app's address, so what the command prints and checks provably comes
 * from the cloud's answer — the command never builds it.
 *
 * `preview` reads the sign-in `sovrium login` stores. These specs write that
 * file directly (owner-only, the documented shape), so they depend on the
 * file's contract and not on `login` itself.
 */

const DEVELOPER = {
  name: 'Awa Diallo',
  email: 'awa.diallo@example.com',
  password: 'TideLantern42!',
} as const

const APP_SLUG = 'atelier-crm'

/** The share address the real cloud computes for {@link APP_SLUG}. No spec fetches it. */
const CLOUD_PREVIEW_ADDRESS = 'https://preview-atelier-crm.cloud.sovrium.com'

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
  'tables:',
  '  - id: 1',
  '    name: clients',
  '    fields:',
  '      - id: 1',
  '        name: name',
  '        type: single-line-text',
  '',
].join('\n')

const INDEX_HTML = '<!doctype html><title>Atelier CRM</title><h1>Clients</h1>\n'

/** Two clients, for the project that asks for `--seed`. */
const CLIENTS_SEED = [
  'records:',
  '  - key: lumen',
  '    fields:',
  '      name: Lumen Ateliers',
  '      city: Lyon',
  '',
].join('\n')

const ANOTHER_ACCOUNT = 'pQ7vX2mKs9Lr4Tb8Wd1Nc6Gf3Hj5Zy0E'

/** A project directory: `app.yaml` (by default the CRM's) and a `public/index.html`. */
const makeProject = async (appYaml: string = APP_YAML): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-preview-project-'))
  await writeFile(join(dir, 'app.yaml'), appYaml)
  await mkdir(join(dir, 'public'))
  await writeFile(join(dir, 'public', 'index.html'), INDEX_HTML)
  return dir
}

/** A new heading on the project's page: new content, so a new bundle. */
const rewriteIndex = (project: string, heading: string): Promise<void> =>
  writeFile(
    join(project, 'public', 'index.html'),
    `<!doctype html><title>Atelier CRM</title><h1>${heading}</h1>\n`
  )

/** Origin of the server this test booted. */
const originOf = async (page: Page): Promise<string> => {
  await page.goto('/')
  return new URL(page.url()).origin
}

/** One of the developer's apps as the cloud holds it: its address and its share address. */
interface AccountApp {
  readonly slug: string
  readonly previewUrl: string
}

/**
 * Sign the developer up in the browser, mint them a key, and store it as the
 * machine's sign-in for `host` — the file `sovrium login` writes. The apps
 * named in `apps` are created on their account first, each served at `host`
 * itself and shared at its own `previewUrl`.
 */
const signInMachine = async (
  page: Page,
  signUp: (user: typeof DEVELOPER) => Promise<{ readonly user: { readonly id: string } }>,
  home: string,
  cloud: {
    readonly host: string
    readonly executeQuery: ExecuteQueryFn
    readonly apps: readonly AccountApp[]
  }
): Promise<{
  readonly userId: string
  readonly apiKey: string
  readonly keyId: string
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
  for (const app of cloud.apps) {
    appIds[app.slug] = await seedApp(cloud.executeQuery, {
      slug: app.slug,
      ownerId: user.id,
      url: cloud.host,
      previewUrl: app.previewUrl,
    })
  }
  return { userId: user.id, apiKey: key, keyId: id, appIds }
}

/** The worker's write: move a deployment to `status`. */
const setStatus = async (
  executeQuery: ExecuteQueryFn,
  id: DeploymentRecord['id'],
  status: string
): Promise<void> => {
  const updated = await executeQuery(
    'UPDATE deployments SET status = $1 WHERE id = $2 RETURNING id',
    [status, id]
  )
  expect(updated.rows).toHaveLength(1)
}

/** The JSON lines a `--ci` run printed on standard output. */
const jsonLines = (stdout: string): ReadonlyArray<Record<string, unknown>> =>
  stdout
    .split('\n')
    .filter((line) => line.trim().startsWith('{'))
    .map((line) => JSON.parse(line) as Record<string, unknown>)

/** Wait until the cloud has recorded `count` deployments, and return them. */
const expectRecords = async (
  executeQuery: ExecuteQueryFn,
  count: number
): Promise<DeploymentRecord[]> => {
  await expect.poll(async () => (await deploymentRecords(executeQuery)).length).toBe(count)
  return deploymentRecords(executeQuery)
}

/** How many archives the cloud's deployments bucket holds. */
const uploadedArchives = async (executeQuery: ExecuteQueryFn): Promise<number> =>
  (
    await executeQuery('SELECT key FROM system.file_storage_metadata WHERE bucket = $1', [
      'deployments',
    ])
  ).rows.length

const cliEnv = (home: string): Record<string, string> => ({ HOME: home, ...LOOPBACK_OPT_IN })

/** Index of each pattern's first match in `text`, in the order given. */
const positionsOf = (text: string, patterns: readonly RegExp[]): number[] =>
  patterns.map((pattern) => text.search(pattern))

/** Where `sovrium deploy` and `sovrium preview` remember the app a project goes to. */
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

const sha256Hex = (text: string): string => createHash('sha256').update(text).digest('hex')

/** The manifest a deployment row carries, without its `createdAt`, as the CLI hashes it. */
const manifestContentOf = (record: DeploymentRecord | undefined): string => {
  const { createdAt: _createdAt, ...content } = JSON.parse(record?.manifest ?? '{}') as Record<
    string,
    unknown
  >
  return JSON.stringify(content)
}

/** The day of an ISO 8601 instant, written `YYYY-MM-DD`. */
const dayOf = (iso: string | null | undefined): string => (iso ?? '').slice(0, 10)

/** The route a busy cloud throttles in `CLI-PREVIEW-008`. */
const PREVIEW_INTAKE: ThrottledRoute = {
  method: 'POST',
  path: /^\/api\/automations\/preview\/webhook/,
}

/** Milliseconds between each request and the one after it. */
const gapsBetween = (requests: readonly ProxiedRequest[]): number[] =>
  requests.slice(1).map((request, index) => request.at - (requests[index]?.at ?? request.at))

/** Margin under a requested wait for the two clocks reading it. */
const CLOCK_SLACK_MS = 300

const NO_PREVIEWS = (host: string): string =>
  `This cloud has no previews yet — ${host} does not answer sovrium preview.`

const SEED_REFUSED = '--seed is not available with sovrium preview — nothing was built or sent.'

const seedHint = (slug: string): string =>
  `Preview without it, then seed with 'sovrium seed --app ${slug}'.`

const previewUrlLine = (previewUrl: string): string =>
  `Preview URL: ${previewUrl} — answers once the deployment is live.`

const DAY_MS = 24 * 60 * 60 * 1000

/** The branches of the branch previews the cloud holds, in the order recorded. */
const branchesRecorded = async (executeQuery: ExecuteQueryFn): Promise<(string | null)[]> =>
  (await deploymentRecords(executeQuery))
    .map((row) => row.branch)
    .filter((branch) => branch !== null && branch !== '')

/** The branch a reviewer opens, and another one previewed beside it. */
const FEATURE_BRANCH = 'feature/invoice-pdf'
const OTHER_BRANCH = 'fix/client-search'

const NO_BRANCH_PREVIEWS = (host: string): string =>
  `This cloud has no branch previews yet — ${host} does not answer sovrium preview --branch.`

test.describe('US-CLI-COMMANDS-PREVIEW: sovrium preview shares a preview of an app on a Sovrium Cloud', () => {
  test(
    'CLI-PREVIEW-001: without a sign-in for the host, sovrium preview tells the developer to sign in and sends nothing',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a cloud, a project, and a machine that never signed in
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const project = await makeProject()
      const home = await makeHome()
      try {
        // WHEN: the developer asks for a preview
        const unsigned = await captureCliCommand(
          'preview',
          [join(project, 'app.yaml'), '--app', APP_SLUG, '--host', host],
          { env: cliEnv(home) }
        )

        // THEN: it says to sign in first — it is a command it knows — and
        // nothing reached the cloud
        expect(unsigned.exitCode).toBe(1)
        const output = `${unsigned.stdout}${unsigned.stderr}`
        expect(output).toContain('sovrium login')
        expect(output).not.toContain('Unknown command')
        expect(await uploadedArchives(executeQuery)).toBe(0)
        expect(await deploymentRecords(executeQuery)).toEqual([])
      } finally {
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-PREVIEW-002: sovrium preview records a preview as the signed-in user, prints each state, and once its address answers prints the address and when it expires',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a signed-in machine and a project, whose app the cloud shares
      // at an address the test decides when to open
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const shared = await startPublicUrlStub()
      const home = await makeHome()
      const project = await makeProject()
      const { userId } = await signInMachine(page, signUp, home, {
        host,
        executeQuery,
        apps: [{ slug: APP_SLUG, previewUrl: shared.origin }],
      })
      let preview: RunningCli | undefined
      try {
        // WHEN: the developer asks for a preview, naming no host
        preview = startCli('preview', [join(project, 'app.yaml'), '--app', APP_SLUG], {
          env: cliEnv(home),
        })

        // THEN: one preview is recorded as the developer's, at the share address
        await preview.waitForOutput(/queued/i)
        const [row] = await expectRecords(executeQuery, 1)
        expect(row?.kind).toBe('preview')
        expect(row?.app).toBe(APP_SLUG)
        expect(row?.created_by).toBe(userId)
        expect(row?.preview_url).toBe(shared.origin)
        const expiresIn = Date.parse(row?.expires_at ?? '') - Date.now()
        expect(expiresIn).toBeGreaterThan(PREVIEW_LIFETIME_DAYS * DAY_MS - DAY_MS / 24)
        expect(expiresIn).toBeLessThanOrEqual(PREVIEW_LIFETIME_DAYS * DAY_MS)

        // AND: the stored object is the bundle the request describes
        const object = await page.request.get(
          `/api/buckets/deployments/files/${row?.object_key ?? ''}`
        )
        expect(object.status()).toBe(200)
        expect(
          createHash('sha256')
            .update(await object.body())
            .digest('hex')
        ).toBe(row?.sha256)

        // WHEN: the cloud's worker moves the preview through its states
        for (const [status, printed] of [
          ['validating', /validating/i],
          ['applying', /applying/i],
          ['waking-up', /waking up/i],
        ] as const) {
          await setStatus(executeQuery, row?.id ?? '', status)
          await preview.waitForOutput(printed)
        }
        await setStatus(executeQuery, row?.id ?? '', 'live')

        // THEN: the command checks the share address — not the app's — and does
        // not say the preview is there while it does not answer
        await expect.poll(() => shared.healthChecks()).toBeGreaterThan(0)
        expect(preview.output()).not.toContain('Preview at')

        // WHEN: the share address starts answering
        shared.goLive()

        // THEN: the command ends on the share address and the day it expires,
        // in that order after every state, and never says production is live
        const finished = await preview.exited
        expect(finished.exitCode).toBe(0)
        expect(finished.stdout).toContain(`Preview at ${shared.origin}`)
        expect(finished.stdout).toContain(`Expires ${dayOf(row?.expires_at)}`)
        expect(finished.stdout).not.toContain('Live at')
        const order = positionsOf(finished.stdout, [
          /queued/i,
          /validating/i,
          /applying/i,
          /waking up/i,
          /Preview at/,
          /Expires/,
        ])
        expect(order.every((position) => position >= 0)).toBe(true)
        expect([...order].sort((a, b) => a - b)).toEqual(order)
      } finally {
        preview?.kill()
        await shared.close()
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-PREVIEW-003: sovrium preview --no-wait prints the preview, its first state and its address, and returns at once',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a signed-in machine, and a cloud whose worker never picks anything up
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makeProject()
      await signInMachine(page, signUp, home, {
        host,
        executeQuery,
        apps: [{ slug: APP_SLUG, previewUrl: CLOUD_PREVIEW_ADDRESS }],
      })
      try {
        // WHEN: the developer asks for a preview without waiting
        const result = await captureCliCommand(
          'preview',
          [join(project, 'app.yaml'), '--app', APP_SLUG, '--no-wait'],
          { env: cliEnv(home), timeout: 60_000 }
        )

        // THEN: it returns — nobody moved the preview, so it cannot have waited
        expect(result.exitCode).toBe(0)
        const [row] = await deploymentRecords(executeQuery)
        expect(row?.kind).toBe('preview')
        expect(row?.status).toBe('queued')

        // AND: it names the preview, its state, and the address the cloud gave,
        // as given
        expect(result.stdout).toContain(String(row?.id))
        expect(result.stdout).toMatch(/queued/i)
        expect(result.stdout).toContain(previewUrlLine(CLOUD_PREVIEW_ADDRESS))
        expect(result.stdout).not.toContain('Preview at')
      } finally {
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-PREVIEW-004: a linked project previews its linked app, --app previews another app, and the link then names that app',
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
        apps: [
          { slug: APP_SLUG, previewUrl: CLOUD_PREVIEW_ADDRESS },
          {
            slug: 'atelier-crm-staging',
            previewUrl: 'https://preview-atelier-crm-staging.cloud.sovrium.com',
          },
        ],
      })
      await writeLink(project, {
        version: 1,
        host,
        app: 'atelier-crm-staging',
        linkedAt: '2026-10-24T17:05:00.000Z',
      })
      const previewWith = (...flags: string[]) =>
        captureCliCommand('preview', [join(project, 'app.yaml'), '--no-wait', ...flags], {
          env: cliEnv(home),
          timeout: 60_000,
        })
      try {
        // WHEN: the developer asks for a preview naming no app
        const linked = await previewWith()

        // THEN: the linked app is previewed, not the one the name gives
        expect(linked.exitCode).toBe(0)
        const [toStaging] = await expectRecords(executeQuery, 1)
        expect(toStaging?.app).toBe('atelier-crm-staging')
        expect(toStaging?.kind).toBe('preview')
        expect(linked.stdout).toContain(
          previewUrlLine('https://preview-atelier-crm-staging.cloud.sovrium.com')
        )

        // WHEN: they preview the same project on production's app with --app
        const named = await previewWith('--app', APP_SLUG)

        // THEN: that app gets its own preview, and the link now names it
        expect(named.exitCode).toBe(0)
        const rows = await expectRecords(executeQuery, 2)
        expect(rows[1]?.app).toBe(APP_SLUG)
        expect(named.stdout).toContain(previewUrlLine(CLOUD_PREVIEW_ADDRESS))
        expect(await readLink(project)).toMatchObject({ version: 1, host, app: APP_SLUG })
      } finally {
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-PREVIEW-005: variables the config requires and the app lacks are named before anything is uploaded, with where to set them',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: the CRM requires BREVO_API_KEY and HELLOASSO_CLIENT_ID, and the
      // app has only the first
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makeProject(APP_YAML_WITH_ENV)
      const { appIds } = await signInMachine(page, signUp, home, {
        host,
        executeQuery,
        apps: [{ slug: APP_SLUG, previewUrl: CLOUD_PREVIEW_ADDRESS }],
      })
      const appId = appIds[APP_SLUG] ?? ''
      await seedAppVar(executeQuery, { appId, name: 'BREVO_API_KEY', value: 'xkeysib-prod-7731' })
      try {
        // WHEN: the developer asks for a preview
        const result = await captureCliCommand(
          'preview',
          [join(project, 'app.yaml'), '--app', APP_SLUG, '--no-wait'],
          { env: cliEnv(home), timeout: 60_000 }
        )

        // THEN: it stops, naming the one missing variable and where to set it
        expect(result.exitCode).toBe(1)
        const output = `${result.stdout}${result.stderr}`
        expect(output).toContain('HELLOASSO_CLIENT_ID')
        expect(output).toContain(`${host}/apps/${appId}?tab=env`)
        expect(output).toContain('--env')
        expect(output).not.toContain('BREVO_API_KEY')
        expect(output).not.toContain('SUPPORT_EMAIL')

        // AND: nothing was uploaded or recorded
        expect(await uploadedArchives(executeQuery)).toBe(0)
        expect(await deploymentRecords(executeQuery)).toEqual([])
      } finally {
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-PREVIEW-006: previewing unchanged content again answers the first preview, and deploying the same bundle records a release beside it',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a project already previewed
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makeProject()
      await signInMachine(page, signUp, home, {
        host,
        executeQuery,
        apps: [{ slug: APP_SLUG, previewUrl: CLOUD_PREVIEW_ADDRESS }],
      })
      const run = (verb: 'preview' | 'deploy') =>
        captureCliCommand(verb, [join(project, 'app.yaml'), '--app', APP_SLUG, '--no-wait'], {
          env: cliEnv(home),
          timeout: 60_000,
        })
      try {
        const first = await run('preview')
        expect(first.exitCode).toBe(0)
        const [previewed] = await expectRecords(executeQuery, 1)

        // WHEN: the developer asks for a preview of the same content again — a
        // fresh bundle, written at another time
        const again = await run('preview')

        // THEN: the cloud answers the first preview, and nothing new is recorded
        expect(again.exitCode).toBe(0)
        expect(again.stdout).toContain(`Already previewed (revision ${String(previewed?.id)})`)
        expect(await deploymentRecords(executeQuery)).toHaveLength(1)

        // AND: the key the preview was sent with mixes in the kind — the app,
        // `preview`, and the manifest without its build time
        expect(previewed?.idempotency_key).toBe(
          sha256Hex(`${APP_SLUG}\npreview\n${manifestContentOf(previewed)}`)
        )

        // WHEN: the developer deploys that same content
        const deployed = await run('deploy')

        // THEN: it is a release, recorded beside the preview — the two requests
        // never answer each other
        expect(deployed.exitCode).toBe(0)
        expect(deployed.stdout).not.toContain('Already deployed')
        const rows = await expectRecords(executeQuery, 2)
        expect(rows.map((row) => row.kind)).toEqual(['preview', 'release'])
        expect(rows[1]?.idempotency_key).not.toBe(rows[0]?.idempotency_key)
        expect(rows[1]?.idempotency_key).toBe(
          sha256Hex(`${APP_SLUG}\n${manifestContentOf(rows[1])}`)
        )
      } finally {
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-PREVIEW-007: --seed is refused before anything is built or sent, saying how to seed the app instead',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: the developer's app, and a project with seed files
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makeProject()
      await mkdir(join(project, 'seed'))
      await writeFile(join(project, 'seed', 'clients.yaml'), CLIENTS_SEED)
      await signInMachine(page, signUp, home, {
        host,
        executeQuery,
        apps: [{ slug: APP_SLUG, previewUrl: CLOUD_PREVIEW_ADDRESS }],
      })
      try {
        // WHEN: the developer asks for a seeded preview
        const result = await captureCliCommand(
          'preview',
          [join(project, 'app.yaml'), '--app', APP_SLUG, '--seed'],
          { env: cliEnv(home), timeout: 60_000 }
        )

        // THEN: the command refuses the flag and says how to seed the app
        expect(result.exitCode).toBe(1)
        const output = `${result.stdout}${result.stderr}`
        expect(output).toContain(SEED_REFUSED)
        expect(output).toContain(seedHint(APP_SLUG))
        expect(output).not.toContain('Unknown flag')
        expect(output).not.toContain('Bundled')

        // AND: nothing was uploaded, recorded or seeded
        expect(await uploadedArchives(executeQuery)).toBe(0)
        expect(await deploymentRecords(executeQuery)).toEqual([])
        expect(await seedRunRows(executeQuery)).toEqual([])
      } finally {
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-PREVIEW-008: a preview request answered 429 is sent again with the same Idempotency-Key, and one preview is recorded',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a cloud that answers the first preview request 429, asking for 2 seconds
      await startServerWithSchema(cloudIntakeApp())
      const cloud = await startThrottlingProxy(await originOf(page))
      const home = await makeHome()
      const project = await makeProject()
      await signInMachine(page, signUp, home, {
        host: cloud.origin,
        executeQuery,
        apps: [{ slug: APP_SLUG, previewUrl: CLOUD_PREVIEW_ADDRESS }],
      })
      cloud.throttle(PREVIEW_INTAKE, [{ status: 429, retryAfter: '2' }])
      try {
        // WHEN: the developer asks for a preview without waiting for it
        const result = await captureCliCommand(
          'preview',
          [join(project, 'app.yaml'), '--app', APP_SLUG, '--no-wait'],
          { env: cliEnv(home), timeout: 60_000 }
        )

        // THEN: the preview is accepted and reported queued
        expect(result.exitCode).toBe(0)
        expect(result.stdout).toMatch(/queued/i)

        // AND: the request was sent twice, 2 seconds apart, as the same request
        const sent = cloud.requests(PREVIEW_INTAKE)
        expect(sent.map((request) => request.status)).toEqual([429, 201])
        expect(gapsBetween(sent)[0]).toBeGreaterThanOrEqual(2000 - CLOCK_SLACK_MS)
        expect(sent[0]?.idempotencyKey).toMatch(/^[0-9a-f]{64}$/)
        expect(sent[1]?.idempotencyKey).toBe(sent[0]?.idempotencyKey)

        // AND: the archive was uploaded once, and one preview recorded
        expect(await uploadedArchives(executeQuery)).toBe(1)
        const rows = await deploymentRecords(executeQuery)
        expect(rows).toHaveLength(1)
        expect(rows[0]?.kind).toBe('preview')
        expect(rows[0]?.idempotency_key).toBe(sent[0]?.idempotencyKey)
      } finally {
        await cloud.close()
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    "CLI-PREVIEW-009: previewing an app that is not on the developer's account names the address and the cloud, and records nothing",
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a cloud with no address lookup, and an app another account holds
      await startServerWithSchema(cloudIntakeApp({ appAddress: false }))
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makeProject()
      await signInMachine(page, signUp, home, {
        host,
        executeQuery,
        apps: [{ slug: APP_SLUG, previewUrl: CLOUD_PREVIEW_ADDRESS }],
      })
      await seedApp(executeQuery, {
        slug: 'atelier-crm-archive',
        ownerId: ANOTHER_ACCOUNT,
        url: host,
      })
      try {
        // WHEN: the developer asks for a preview of that app
        const result = await captureCliCommand(
          'preview',
          [join(project, 'app.yaml'), '--app', 'atelier-crm-archive', '--no-wait'],
          { env: cliEnv(home), timeout: 60_000 }
        )

        // THEN: the command names the address and the cloud
        expect(result.exitCode).toBe(1)
        expect(`${result.stdout}${result.stderr}`).toContain(
          `No app atelier-crm-archive on your account at ${host}.`
        )

        // AND: nothing was recorded
        expect(await deploymentRecords(executeQuery)).toEqual([])
      } finally {
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-PREVIEW-010: a cloud that does not answer the preview route says it has no previews yet, and records nothing',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a cloud released before previews — its deploy door answers, its
      // preview route does not exist
      await startServerWithSchema(cloudIntakeApp({ previewIntake: false }))
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makeProject()
      await signInMachine(page, signUp, home, {
        host,
        executeQuery,
        apps: [{ slug: APP_SLUG, previewUrl: CLOUD_PREVIEW_ADDRESS }],
      })
      try {
        // WHEN: the developer asks for a preview
        const result = await captureCliCommand(
          'preview',
          [join(project, 'app.yaml'), '--app', APP_SLUG, '--no-wait'],
          { env: cliEnv(home), timeout: 60_000 }
        )

        // THEN: the command says this cloud has no previews yet, naming it
        expect(result.exitCode).toBe(1)
        const output = `${result.stdout}${result.stderr}`
        expect(output).toContain(NO_PREVIEWS(host))
        expect(output).not.toContain(`No app ${APP_SLUG}`)

        // AND: no preview was recorded
        expect(await deploymentRecords(executeQuery)).toEqual([])

        // CONTROL: the same cloud records a deploy, so the refusal is the route
        const deployed = await captureCliCommand(
          'deploy',
          [join(project, 'app.yaml'), '--app', APP_SLUG, '--no-wait'],
          { env: cliEnv(home), timeout: 60_000 }
        )
        expect(deployed.exitCode).toBe(0)
        expect((await expectRecords(executeQuery, 1)).map((row) => row.kind)).toEqual(['release'])
      } finally {
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-PREVIEW-011: an --env file setting DATABASE_URL or a secret, token, key or password is refused before anything is built or sent, naming each variable and --allow-production-env; with that flag the preview goes ahead',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: the CRM declaring its variables, and the production .env the
      // developer keeps beside it: a database address, an email key, a client id
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makeProject(APP_YAML_WITH_ENV)
      const { appIds } = await signInMachine(page, signUp, home, {
        host,
        executeQuery,
        apps: [{ slug: APP_SLUG, previewUrl: CLOUD_PREVIEW_ADDRESS }],
      })
      const appId = appIds[APP_SLUG] ?? ''
      const productionEnv = join(project, 'production.env')
      await writeFile(
        productionEnv,
        [
          'DATABASE_URL=postgres://crm:Pr0d-Kestrel-88@db.atelier-crm.example:5432/crm',
          'BREVO_API_KEY=xkeysib-prod-7731',
          'HELLOASSO_CLIENT_ID=ha-prod-2290',
          '',
        ].join('\n')
      )
      try {
        // WHEN: the developer previews with that file
        const refused = await captureCliCommand(
          'preview',
          [join(project, 'app.yaml'), '--app', APP_SLUG, '--env', productionEnv, '--no-wait'],
          { env: cliEnv(home), timeout: 60_000 }
        )

        // THEN: it exits 1, naming the database address and the key, and the flag
        const output = `${refused.stdout}${refused.stderr}`
        expect(refused.exitCode).toBe(1)
        expect(output).toContain('DATABASE_URL')
        expect(output).toContain('BREVO_API_KEY')
        expect(output).toContain('--allow-production-env')
        // AND: a plain identifier is not called a credential, and no value is printed
        expect(output).not.toContain('HELLOASSO_CLIENT_ID')
        expect(output).not.toContain('Pr0d-Kestrel-88')
        expect(output).not.toContain('xkeysib-prod-7731')

        // AND: nothing was built, uploaded, recorded or set on the app
        expect(output).not.toContain('Bundled')
        expect(await uploadedArchives(executeQuery)).toBe(0)
        expect(await deploymentRecords(executeQuery)).toEqual([])
        expect(await appVarsOf(executeQuery, appId)).toEqual([])

        // WHEN: the developer means it, and says so
        const allowed = await captureCliCommand(
          'preview',
          [
            join(project, 'app.yaml'),
            '--app',
            APP_SLUG,
            '--env',
            productionEnv,
            '--allow-production-env',
            '--no-wait',
          ],
          { env: cliEnv(home), timeout: 60_000 }
        )

        // THEN: the preview is recorded, and the declared variables are set
        const allowedOutput = `${allowed.stdout}${allowed.stderr}`
        expect(allowed.exitCode, allowedOutput).toBe(0)
        const [row] = await deploymentRecords(executeQuery)
        expect(row?.kind).toBe('preview')
        expect((await appVarsOf(executeQuery, appId)).map((variable) => variable.name)).toEqual([
          'BREVO_API_KEY',
          'HELLOASSO_CLIENT_ID',
        ])
        expect(allowedOutput).not.toContain('xkeysib-prod-7731')
      } finally {
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  // ============================================================================
  // A preview per git branch (`--branch`)
  // ============================================================================

  test(
    "CLI-PREVIEW-012: sovrium preview --branch <name> records a preview of that branch, prints its address and expiry, and a later push of the same branch with changed content records a new deployment of the same branch's preview while unchanged content replays the first",
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a signed-in machine and a project, whose app the cloud shares at
      // an address that answers
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const shared = await startPublicUrlStub()
      shared.goLive()
      const home = await makeHome()
      const project = await makeProject()
      await signInMachine(page, signUp, home, {
        host,
        executeQuery,
        apps: [{ slug: APP_SLUG, previewUrl: shared.origin }],
      })
      const config = join(project, 'app.yaml')
      let preview: RunningCli | undefined
      try {
        // WHEN: CI asks for a preview of the branch a reviewer is about to open
        preview = startCli('preview', [config, '--app', APP_SLUG, '--branch', FEATURE_BRANCH], {
          env: cliEnv(home),
        })

        // THEN: one preview row is recorded, carrying the branch, keyed on the branch
        await preview.waitForOutput(/queued/i)
        const [first] = await expectRecords(executeQuery, 1)
        expect(first?.kind).toBe('preview')
        expect(first?.branch).toBe(FEATURE_BRANCH)
        expect(first?.idempotency_key).toBe(
          sha256Hex(`${APP_SLUG}\npreview\n${FEATURE_BRANCH}\n${manifestContentOf(first)}`)
        )

        // WHEN: the cloud's worker puts it live
        await setStatus(executeQuery, first?.id ?? '', 'live')

        // THEN: the command names the branch's preview at its address, then its expiry
        const finished = await preview.exited
        expect(finished.exitCode).toBe(0)
        expect(finished.stdout).toContain(`Preview of ${FEATURE_BRANCH} at ${shared.origin}.`)
        expect(finished.stdout).toContain(`Expires ${dayOf(first?.expires_at)}`)

        // WHEN: the same branch is pushed again unchanged
        const replay = await captureCliCommand(
          'preview',
          [config, '--app', APP_SLUG, '--branch', FEATURE_BRANCH, '--no-wait'],
          { env: cliEnv(home), timeout: 60_000 }
        )
        // THEN: the first deployment answers, and nothing new is recorded
        expect(replay.exitCode).toBe(0)
        expect(replay.stdout).toContain(`Already previewed (revision ${String(first?.id)})`)
        expect(await deploymentRecords(executeQuery)).toHaveLength(1)

        // WHEN: the branch gets a new commit, then is pushed again
        await rewriteIndex(project, 'Clients and invoices')
        const pushed = await captureCliCommand(
          'preview',
          [config, '--app', APP_SLUG, '--branch', FEATURE_BRANCH, '--no-wait'],
          { env: cliEnv(home), timeout: 60_000 }
        )
        // THEN: a new deployment of the same branch's preview is recorded
        expect(pushed.exitCode).toBe(0)
        const rows = await expectRecords(executeQuery, 2)
        expect(rows.map((row) => row.branch)).toEqual([FEATURE_BRANCH, FEATURE_BRANCH])
        expect(rows[1]?.sha256).not.toBe(rows[0]?.sha256)
      } finally {
        preview?.kill()
        await shared.close()
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    "CLI-PREVIEW-013: with --branch, --seed asks the cloud to seed that branch's database, while --seed without --branch is still refused before anything is built or sent",
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a signed-in machine and a project carrying seed data
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makeProject()
      await mkdir(join(project, 'seed'))
      await writeFile(join(project, 'seed', 'clients.yaml'), CLIENTS_SEED)
      await signInMachine(page, signUp, home, {
        host,
        executeQuery,
        apps: [{ slug: APP_SLUG, previewUrl: CLOUD_PREVIEW_ADDRESS }],
      })
      const config = join(project, 'app.yaml')
      try {
        // WHEN: the developer asks for a branch preview with its database seeded
        const seeded = await captureCliCommand(
          'preview',
          [config, '--app', APP_SLUG, '--branch', FEATURE_BRANCH, '--seed', '--no-wait'],
          { env: cliEnv(home), timeout: 60_000 }
        )

        // THEN: the branch preview is recorded with the seed requested
        expect(seeded.exitCode, `${seeded.stdout}${seeded.stderr}`).toBe(0)
        const [row] = await expectRecords(executeQuery, 1)
        expect(row?.branch).toBe(FEATURE_BRANCH)
        expect(row?.seed).toBe('yes')

        // WHEN: the developer asks for a plain preview with --seed
        const plain = await captureCliCommand(
          'preview',
          [config, '--app', APP_SLUG, '--seed', '--no-wait'],
          { env: cliEnv(home), timeout: 60_000 }
        )
        // THEN: it is refused as before, and nothing more is recorded
        expect(plain.exitCode).toBe(1)
        expect(`${plain.stdout}${plain.stderr}`).toContain(SEED_REFUSED)
        expect(await deploymentRecords(executeQuery)).toHaveLength(1)
      } finally {
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    "CLI-PREVIEW-014: sovrium preview --branch <name> --delete removes that branch's preview and nothing else, a branch with no preview is named and exits 1, and --delete without --branch is refused before any request",
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: two branch previews of the app, one per branch
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makeProject()
      await signInMachine(page, signUp, home, {
        host,
        executeQuery,
        apps: [{ slug: APP_SLUG, previewUrl: CLOUD_PREVIEW_ADDRESS }],
      })
      const config = join(project, 'app.yaml')
      try {
        for (const branch of [FEATURE_BRANCH, OTHER_BRANCH]) {
          await rewriteIndex(project, `Clients on ${branch}`)
          const made = await captureCliCommand(
            'preview',
            [config, '--app', APP_SLUG, '--branch', branch, '--no-wait'],
            { env: cliEnv(home), timeout: 60_000 }
          )
          expect(made.exitCode, `${made.stdout}${made.stderr}`).toBe(0)
        }
        await expectRecords(executeQuery, 2)

        // WHEN: the feature branch is merged and deleted, and CI removes its preview
        const removed = await captureCliCommand(
          'preview',
          [config, '--app', APP_SLUG, '--branch', FEATURE_BRANCH, '--delete'],
          { env: cliEnv(home), timeout: 60_000 }
        )

        // THEN: the command says so, and only the other branch's preview remains
        expect(removed.exitCode).toBe(0)
        expect(removed.stdout).toContain(`Deleted the preview of ${FEATURE_BRANCH} and its data.`)
        expect((await deploymentRecords(executeQuery)).map((row) => row.branch)).toEqual([
          OTHER_BRANCH,
        ])

        // WHEN: the same removal runs again
        const again = await captureCliCommand(
          'preview',
          [config, '--app', APP_SLUG, '--branch', FEATURE_BRANCH, '--delete'],
          { env: cliEnv(home), timeout: 60_000 }
        )
        // THEN: the branch with no preview is named, with the app and the cloud
        expect(again.exitCode).toBe(1)
        expect(`${again.stdout}${again.stderr}`).toContain(
          `No preview of branch ${FEATURE_BRANCH} for ${APP_SLUG} on ${host}.`
        )

        // WHEN: --delete is given without a branch
        const everything = await captureCliCommand(
          'preview',
          [config, '--app', APP_SLUG, '--delete'],
          { env: cliEnv(home), timeout: 60_000 }
        )
        // THEN: it is refused, naming --branch, and the remaining preview is untouched
        expect(everything.exitCode).toBe(1)
        expect(`${everything.stdout}${everything.stderr}`).toContain('--branch')
        expect(`${everything.stdout}${everything.stderr}`).not.toContain('Unknown flag')
        expect((await deploymentRecords(executeQuery)).map((row) => row.branch)).toEqual([
          OTHER_BRANCH,
        ])
      } finally {
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-PREVIEW-015: a branch name that is not a plain git branch name is refused before anything is built or sent, naming it, and a cloud without branch previews says so and records nothing',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a cloud without previews per branch (its plain previews answer)
      await startServerWithSchema(cloudIntakeApp({ branchPreviewIntake: false }))
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makeProject()
      await signInMachine(page, signUp, home, {
        host,
        executeQuery,
        apps: [{ slug: APP_SLUG, previewUrl: CLOUD_PREVIEW_ADDRESS }],
      })
      const config = join(project, 'app.yaml')
      try {
        // WHEN: a CI script passes a branch name that is not a plain git branch name
        for (const branch of ['feature/../main', '-rf', 'fix login form']) {
          const refused = await captureCliCommand(
            'preview',
            [config, '--app', APP_SLUG, '--branch', branch, '--no-wait'],
            { env: cliEnv(home), timeout: 60_000 }
          )
          // THEN: it is refused, naming the branch as given, before any upload
          expect(refused.exitCode).toBe(1)
          expect(`${refused.stdout}${refused.stderr}`).toContain(branch)
          expect(`${refused.stdout}${refused.stderr}`).not.toContain('Unknown flag')
        }
        expect(await uploadedArchives(executeQuery)).toBe(0)

        // WHEN: a well-formed branch is previewed on this cloud
        const result = await captureCliCommand(
          'preview',
          [config, '--app', APP_SLUG, '--branch', FEATURE_BRANCH, '--no-wait'],
          { env: cliEnv(home), timeout: 60_000 }
        )
        // THEN: the command says this cloud has no branch previews, naming it
        expect(result.exitCode).toBe(1)
        expect(`${result.stdout}${result.stderr}`).toContain(NO_BRANCH_PREVIEWS(host))
        // AND: no preview was recorded
        expect(await deploymentRecords(executeQuery)).toEqual([])
      } finally {
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-PREVIEW-016: a branch previewed without --seed and asked again with --seed on unchanged content records a second, seeded preview instead of replaying the first',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a signed-in machine and a project carrying seed data, whose
      // branch was previewed once with an empty database
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makeProject()
      await mkdir(join(project, 'seed'))
      await writeFile(join(project, 'seed', 'clients.yaml'), CLIENTS_SEED)
      await signInMachine(page, signUp, home, {
        host,
        executeQuery,
        apps: [{ slug: APP_SLUG, previewUrl: CLOUD_PREVIEW_ADDRESS }],
      })
      const config = join(project, 'app.yaml')
      try {
        const empty = await captureCliCommand(
          'preview',
          [config, '--app', APP_SLUG, '--branch', FEATURE_BRANCH, '--no-wait'],
          { env: cliEnv(home), timeout: 60_000 }
        )
        expect(empty.exitCode, `${empty.stdout}${empty.stderr}`).toBe(0)
        const [first] = await expectRecords(executeQuery, 1)
        expect(first?.seed).toBe('no')

        // WHEN: the reviewer asks for the same branch again, this time seeded,
        // with nothing changed in the project
        const seeded = await captureCliCommand(
          'preview',
          [config, '--app', APP_SLUG, '--branch', FEATURE_BRANCH, '--seed', '--no-wait'],
          { env: cliEnv(home), timeout: 60_000 }
        )

        // THEN: a second preview of the branch is recorded, with its database seeded
        expect(seeded.exitCode, `${seeded.stdout}${seeded.stderr}`).toBe(0)
        expect(seeded.stdout).not.toContain('Already previewed')
        const rows = await expectRecords(executeQuery, 2)
        expect(rows.map((row) => row.branch)).toEqual([FEATURE_BRANCH, FEATURE_BRANCH])
        expect(rows[1]?.seed).toBe('yes')
      } finally {
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-PREVIEW-017: sovrium preview --branch <name> --delete --ci prints one deleted JSON line naming the app and the branch, and an error JSON line for a branch with no preview',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: one preview of the feature branch, recorded by CI
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makeProject()
      await signInMachine(page, signUp, home, {
        host,
        executeQuery,
        apps: [{ slug: APP_SLUG, previewUrl: CLOUD_PREVIEW_ADDRESS }],
      })
      const config = join(project, 'app.yaml')
      const removeInCi = () =>
        captureCliCommand(
          'preview',
          [config, '--app', APP_SLUG, '--branch', FEATURE_BRANCH, '--delete', '--ci'],
          { env: cliEnv(home), timeout: 60_000 }
        )
      try {
        const made = await captureCliCommand(
          'preview',
          [config, '--app', APP_SLUG, '--branch', FEATURE_BRANCH, '--no-wait'],
          { env: cliEnv(home), timeout: 60_000 }
        )
        expect(made.exitCode, `${made.stdout}${made.stderr}`).toBe(0)
        await expectRecords(executeQuery, 1)

        // WHEN: the branch is deleted and CI removes its preview
        const removed = await removeInCi()

        // THEN: standard output is one JSON line saying what was removed
        expect(removed.exitCode, `${removed.stdout}${removed.stderr}`).toBe(0)
        expect(jsonLines(removed.stdout)).toEqual([
          { event: 'deleted', app: APP_SLUG, branch: FEATURE_BRANCH },
        ])
        expect(await deploymentRecords(executeQuery)).toHaveLength(0)

        // WHEN: the same removal runs again
        const again = await removeInCi()
        // THEN: it ends with one error line, and exit 1
        expect(again.exitCode).toBe(1)
        const lines = jsonLines(again.stdout)
        expect(lines).toHaveLength(1)
        expect(lines[0]?.event).toBe('error')
      } finally {
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying components work together efficiently
  // Generated from the @spec tests — sign-in check, preview to its share
  // address, no-wait, the link, missing variables, replay beside a deploy,
  // --seed refused, a busy cloud and the previews per branch on one boot; then
  // an app on another account, a cloud without previews and a cloud without
  // branch previews, each on its own boot
  // ============================================================================

  test(
    'CLI-PREVIEW-REGRESSION: a developer previews an app, shares the address, previews again, and every refusal holds',
    { tag: ['@regression', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      test.setTimeout(300_000)
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const shared = await startPublicUrlStub()
      const home = await makeHome()
      const unsignedHome = await makeHome()
      const project = await makeProject()
      const config = join(project, 'app.yaml')
      const previewOf = (...flags: string[]) =>
        captureCliCommand('preview', [config, '--no-wait', ...flags], {
          env: cliEnv(home),
          timeout: 60_000,
        })
      try {
        await test.step('CLI-PREVIEW-001: Refuse to preview without a sign-in for the host', async () => {
          const unsigned = await captureCliCommand(
            'preview',
            [config, '--app', APP_SLUG, '--host', host],
            { env: cliEnv(unsignedHome) }
          )
          expect(unsigned.exitCode).toBe(1)
          expect(`${unsigned.stdout}${unsigned.stderr}`).toContain('sovrium login')
          expect(await deploymentRecords(executeQuery)).toEqual([])
        })

        const { userId, apiKey, keyId, appIds } = await signInMachine(page, signUp, home, {
          host,
          executeQuery,
          apps: [
            { slug: APP_SLUG, previewUrl: shared.origin },
            {
              slug: 'atelier-crm-staging',
              previewUrl: 'https://preview-atelier-crm-staging.cloud.sovrium.com',
            },
          ],
        })

        await test.step('CLI-PREVIEW-002: Record a preview and follow it to its share address', async () => {
          const running = startCli('preview', [config, '--app', APP_SLUG], { env: cliEnv(home) })
          try {
            await running.waitForOutput(/queued/i)
            const [row] = await expectRecords(executeQuery, 1)
            expect(row?.kind).toBe('preview')
            expect(row?.created_by).toBe(userId)
            await setStatus(executeQuery, row?.id ?? '', 'applying')
            await running.waitForOutput(/applying/i)
            await setStatus(executeQuery, row?.id ?? '', 'live')
            await expect.poll(() => shared.healthChecks()).toBeGreaterThan(0)
            expect(running.output()).not.toContain('Preview at')
            shared.goLive()
            const finished = await running.exited
            expect(finished.exitCode).toBe(0)
            expect(finished.stdout).toContain(`Preview at ${shared.origin}`)
            expect(finished.stdout).toContain(`Expires ${dayOf(row?.expires_at)}`)
            expect(finished.stdout).not.toContain('Live at')
          } finally {
            running.kill()
          }
        })

        await test.step('CLI-PREVIEW-003: Return at once with --no-wait, printing the share address', async () => {
          await rewriteIndex(project, 'Clients and invoices')
          const result = await previewOf('--app', APP_SLUG)
          expect(result.exitCode).toBe(0)
          const rows = await expectRecords(executeQuery, 2)
          expect(rows[1]?.status).toBe('queued')
          expect(result.stdout).toContain(String(rows[1]?.id))
          expect(result.stdout).toContain(previewUrlLine(shared.origin))
        })

        await test.step('CLI-PREVIEW-004: Preview the linked app, then another with --app, and rewrite the link', async () => {
          await writeLink(project, {
            version: 1,
            host,
            app: 'atelier-crm-staging',
            linkedAt: '2026-10-24T17:05:00.000Z',
          })
          const linked = await previewOf()
          expect(linked.exitCode).toBe(0)
          expect((await expectRecords(executeQuery, 3))[2]?.app).toBe('atelier-crm-staging')
          const [, second] = await deploymentRecords(executeQuery)
          const named = await previewOf('--app', APP_SLUG)
          expect(named.exitCode).toBe(0)
          expect(named.stdout).toContain(`Already previewed (revision ${String(second?.id)})`)
          expect(await readLink(project)).toMatchObject({ version: 1, host, app: APP_SLUG })
        })

        await test.step('CLI-PREVIEW-005: Name the missing variables before uploading', async () => {
          const envProject = await makeProject(APP_YAML_WITH_ENV)
          try {
            const uploads = await uploadedArchives(executeQuery)
            const refused = await captureCliCommand(
              'preview',
              [join(envProject, 'app.yaml'), '--app', APP_SLUG, '--no-wait'],
              { env: cliEnv(home), timeout: 60_000 }
            )
            expect(refused.exitCode).toBe(1)
            const output = `${refused.stdout}${refused.stderr}`
            expect(output).toContain('HELLOASSO_CLIENT_ID')
            expect(output).toContain(`${host}/apps/${appIds[APP_SLUG] ?? ''}?tab=env`)
            expect(await uploadedArchives(executeQuery)).toBe(uploads)
            expect(await deploymentRecords(executeQuery)).toHaveLength(3)
          } finally {
            await rm(envProject, { recursive: true, force: true })
          }
        })

        await test.step('CLI-PREVIEW-006: Answer unchanged content with the first preview, and record a deploy of it beside', async () => {
          const [, second] = await deploymentRecords(executeQuery)
          const again = await previewOf('--app', APP_SLUG)
          expect(again.exitCode).toBe(0)
          expect(again.stdout).toContain(`Already previewed (revision ${String(second?.id)})`)
          expect(second?.idempotency_key).toBe(
            sha256Hex(`${APP_SLUG}\npreview\n${manifestContentOf(second)}`)
          )
          const deployed = await captureCliCommand(
            'deploy',
            [config, '--app', APP_SLUG, '--no-wait'],
            { env: cliEnv(home), timeout: 60_000 }
          )
          expect(deployed.exitCode).toBe(0)
          const rows = await expectRecords(executeQuery, 4)
          expect(rows[3]?.kind).toBe('release')
          expect(rows[3]?.idempotency_key).not.toBe(second?.idempotency_key)
        })

        await test.step('CLI-PREVIEW-007: Refuse --seed before anything is built or sent', async () => {
          const uploads = await uploadedArchives(executeQuery)
          const refused = await captureCliCommand(
            'preview',
            [config, '--app', APP_SLUG, '--seed'],
            {
              env: cliEnv(home),
              timeout: 60_000,
            }
          )
          expect(refused.exitCode).toBe(1)
          const output = `${refused.stdout}${refused.stderr}`
          expect(output).toContain(SEED_REFUSED)
          expect(output).toContain(seedHint(APP_SLUG))
          expect(await uploadedArchives(executeQuery)).toBe(uploads)
          expect(await deploymentRecords(executeQuery)).toHaveLength(4)
        })

        await test.step('CLI-PREVIEW-008: Send a preview request answered 429 again, as the same request', async () => {
          const cloud = await startThrottlingProxy(host)
          const busyHome = await makeHome()
          try {
            await writeCredentials(busyHome, {
              host: cloud.origin,
              apiKey,
              keyId,
              createdAt: new Date().toISOString(),
            })
            cloud.throttle(PREVIEW_INTAKE, [{ status: 429, retryAfter: '2' }])
            await rewriteIndex(project, 'Clients, invoices and quotes')
            const result = await captureCliCommand(
              'preview',
              [config, '--app', APP_SLUG, '--no-wait'],
              { env: cliEnv(busyHome), timeout: 60_000 }
            )
            expect(result.exitCode).toBe(0)
            const sent = cloud.requests(PREVIEW_INTAKE)
            expect(sent.map((request) => request.status)).toEqual([429, 201])
            expect(gapsBetween(sent)[0]).toBeGreaterThanOrEqual(2000 - CLOCK_SLACK_MS)
            expect(sent[1]?.idempotencyKey).toBe(sent[0]?.idempotencyKey)
            const rows = await expectRecords(executeQuery, 5)
            expect(rows[4]?.kind).toBe('preview')
            expect(rows[4]?.idempotency_key).toBe(sent[0]?.idempotencyKey)
          } finally {
            await cloud.close()
            await removeHome(busyHome)
          }
        })

        await test.step('CLI-PREVIEW-011: Refuse an --env file with production credentials unless --allow-production-env', async () => {
          const envProject = await makeProject(APP_YAML_WITH_ENV)
          const productionEnv = join(envProject, 'production.env')
          await writeFile(
            productionEnv,
            [
              'DATABASE_URL=postgres://crm:Pr0d-Kestrel-88@db.atelier-crm.example:5432/crm',
              'BREVO_API_KEY=xkeysib-prod-7731',
              'HELLOASSO_CLIENT_ID=ha-prod-2290',
              '',
            ].join('\n')
          )
          try {
            const uploads = await uploadedArchives(executeQuery)
            const args = [join(envProject, 'app.yaml'), '--app', APP_SLUG, '--env', productionEnv]
            const refused = await captureCliCommand('preview', [...args, '--no-wait'], {
              env: cliEnv(home),
              timeout: 60_000,
            })
            const output = `${refused.stdout}${refused.stderr}`
            expect(refused.exitCode).toBe(1)
            expect(output).toContain('DATABASE_URL')
            expect(output).toContain('BREVO_API_KEY')
            expect(output).toContain('--allow-production-env')
            expect(output).not.toContain('HELLOASSO_CLIENT_ID')
            expect(output).not.toContain('Pr0d-Kestrel-88')
            expect(await uploadedArchives(executeQuery)).toBe(uploads)
            expect(await deploymentRecords(executeQuery)).toHaveLength(5)
            const allowed = await captureCliCommand(
              'preview',
              [...args, '--allow-production-env', '--no-wait'],
              { env: cliEnv(home), timeout: 60_000 }
            )
            expect(allowed.exitCode, `${allowed.stdout}${allowed.stderr}`).toBe(0)
            const rows = await expectRecords(executeQuery, 6)
            expect(rows[5]?.kind).toBe('preview')
            expect(
              (await appVarsOf(executeQuery, appIds[APP_SLUG] ?? '')).map(
                (variable) => variable.name
              )
            ).toEqual(['BREVO_API_KEY', 'HELLOASSO_CLIENT_ID'])
          } finally {
            await rm(envProject, { recursive: true, force: true })
          }
        })

        await test.step('CLI-PREVIEW-012: Record a preview of a branch, follow it, replay it, then push the branch again', async () => {
          const before = (await deploymentRecords(executeQuery)).length
          const running = startCli(
            'preview',
            [config, '--app', APP_SLUG, '--branch', FEATURE_BRANCH],
            { env: cliEnv(home) }
          )
          try {
            await running.waitForOutput(/queued/i)
            const first = (await expectRecords(executeQuery, before + 1)).at(-1)
            expect(first?.kind).toBe('preview')
            expect(first?.branch).toBe(FEATURE_BRANCH)
            expect(first?.idempotency_key).toBe(
              sha256Hex(`${APP_SLUG}\npreview\n${FEATURE_BRANCH}\n${manifestContentOf(first)}`)
            )
            await setStatus(executeQuery, first?.id ?? '', 'live')
            const finished = await running.exited
            expect(finished.exitCode).toBe(0)
            expect(finished.stdout).toContain(`Preview of ${FEATURE_BRANCH} at ${shared.origin}.`)
            expect(finished.stdout).toContain(`Expires ${dayOf(first?.expires_at)}`)
            const replay = await previewOf('--app', APP_SLUG, '--branch', FEATURE_BRANCH)
            expect(replay.exitCode).toBe(0)
            expect(replay.stdout).toContain(`Already previewed (revision ${String(first?.id)})`)
            await rewriteIndex(project, 'Clients on a branch')
            const pushed = await previewOf('--app', APP_SLUG, '--branch', FEATURE_BRANCH)
            expect(pushed.exitCode).toBe(0)
            const rows = (await expectRecords(executeQuery, before + 2)).slice(before)
            expect(rows.map((row) => row.branch)).toEqual([FEATURE_BRANCH, FEATURE_BRANCH])
            expect(rows[1]?.sha256).not.toBe(rows[0]?.sha256)
          } finally {
            running.kill()
          }
        })

        await test.step("CLI-PREVIEW-013: Seed a branch's database on request, and still refuse --seed without --branch", async () => {
          const before = (await deploymentRecords(executeQuery)).length
          await mkdir(join(project, 'seed'), { recursive: true })
          await writeFile(join(project, 'seed', 'clients.yaml'), CLIENTS_SEED)
          const seeded = await previewOf('--app', APP_SLUG, '--branch', FEATURE_BRANCH, '--seed')
          expect(seeded.exitCode, `${seeded.stdout}${seeded.stderr}`).toBe(0)
          const row = (await expectRecords(executeQuery, before + 1)).at(-1)
          expect(row?.branch).toBe(FEATURE_BRANCH)
          expect(row?.seed).toBe('yes')
          const plain = await previewOf('--app', APP_SLUG, '--seed')
          expect(plain.exitCode).toBe(1)
          expect(`${plain.stdout}${plain.stderr}`).toContain(SEED_REFUSED)
          expect(await deploymentRecords(executeQuery)).toHaveLength(before + 1)
        })

        await test.step("CLI-PREVIEW-014: Remove one branch's preview, name a branch with none, and refuse --delete alone", async () => {
          await rewriteIndex(project, `Clients on ${OTHER_BRANCH}`)
          const made = await previewOf('--app', APP_SLUG, '--branch', OTHER_BRANCH)
          expect(made.exitCode, `${made.stdout}${made.stderr}`).toBe(0)
          await expect.poll(() => branchesRecorded(executeQuery)).toContain(OTHER_BRANCH)
          const removeArgs = [config, '--app', APP_SLUG, '--branch', FEATURE_BRANCH, '--delete']
          const removed = await captureCliCommand('preview', removeArgs, {
            env: cliEnv(home),
            timeout: 60_000,
          })
          expect(removed.exitCode).toBe(0)
          expect(removed.stdout).toContain(`Deleted the preview of ${FEATURE_BRANCH} and its data.`)
          expect(await branchesRecorded(executeQuery)).toEqual([OTHER_BRANCH])
          const again = await captureCliCommand('preview', removeArgs, {
            env: cliEnv(home),
            timeout: 60_000,
          })
          expect(again.exitCode).toBe(1)
          expect(`${again.stdout}${again.stderr}`).toContain(
            `No preview of branch ${FEATURE_BRANCH} for ${APP_SLUG} on ${host}.`
          )
          const everything = await captureCliCommand(
            'preview',
            [config, '--app', APP_SLUG, '--delete'],
            { env: cliEnv(home), timeout: 60_000 }
          )
          expect(everything.exitCode).toBe(1)
          expect(`${everything.stdout}${everything.stderr}`).toContain('--branch')
          expect(await branchesRecorded(executeQuery)).toEqual([OTHER_BRANCH])
        })

        await test.step('CLI-PREVIEW-016: Asked again with --seed on unchanged content, a branch records a seeded preview', async () => {
          const before = (await deploymentRecords(executeQuery)).length
          const seeded = await previewOf('--app', APP_SLUG, '--branch', OTHER_BRANCH, '--seed')
          expect(seeded.exitCode, `${seeded.stdout}${seeded.stderr}`).toBe(0)
          expect(seeded.stdout).not.toContain('Already previewed')
          const row = (await expectRecords(executeQuery, before + 1)).at(-1)
          expect(row?.branch).toBe(OTHER_BRANCH)
          expect(row?.seed).toBe('yes')
        })

        await test.step("CLI-PREVIEW-017: Remove a branch's preview under --ci, as one deleted line, then one error line", async () => {
          const removeInCi = () =>
            captureCliCommand(
              'preview',
              [config, '--app', APP_SLUG, '--branch', OTHER_BRANCH, '--delete', '--ci'],
              { env: cliEnv(home), timeout: 60_000 }
            )
          const removed = await removeInCi()
          expect(removed.exitCode, `${removed.stdout}${removed.stderr}`).toBe(0)
          expect(jsonLines(removed.stdout)).toEqual([
            { event: 'deleted', app: APP_SLUG, branch: OTHER_BRANCH },
          ])
          const again = await removeInCi()
          expect(again.exitCode).toBe(1)
          const lines = jsonLines(again.stdout)
          expect(lines).toHaveLength(1)
          expect(lines[0]?.event).toBe('error')
        })

        await test.step('CLI-PREVIEW-009: Name the address and the cloud for an app not on the account', async () => {
          await startServerWithSchema(cloudIntakeApp({ appAddress: false }), {
            freshDatabase: true,
          })
          const olderHost = await originOf(page)
          const olderHome = await makeHome()
          try {
            await signInMachine(page, signUp, olderHome, {
              host: olderHost,
              executeQuery,
              apps: [{ slug: APP_SLUG, previewUrl: CLOUD_PREVIEW_ADDRESS }],
            })
            await seedApp(executeQuery, {
              slug: 'atelier-crm-archive',
              ownerId: ANOTHER_ACCOUNT,
              url: olderHost,
            })
            const refused = await captureCliCommand(
              'preview',
              [config, '--app', 'atelier-crm-archive', '--no-wait'],
              { env: cliEnv(olderHome), timeout: 60_000 }
            )
            expect(refused.exitCode).toBe(1)
            expect(`${refused.stdout}${refused.stderr}`).toContain(
              `No app atelier-crm-archive on your account at ${olderHost}.`
            )
            expect(await deploymentRecords(executeQuery)).toEqual([])
          } finally {
            await removeHome(olderHome)
          }
        })

        await test.step('CLI-PREVIEW-010: Say a cloud without the preview route has no previews yet', async () => {
          await startServerWithSchema(cloudIntakeApp({ previewIntake: false }), {
            freshDatabase: true,
          })
          const olderHost = await originOf(page)
          const olderHome = await makeHome()
          try {
            await signInMachine(page, signUp, olderHome, {
              host: olderHost,
              executeQuery,
              apps: [{ slug: APP_SLUG, previewUrl: CLOUD_PREVIEW_ADDRESS }],
            })
            const refused = await captureCliCommand(
              'preview',
              [config, '--app', APP_SLUG, '--no-wait'],
              { env: cliEnv(olderHome), timeout: 60_000 }
            )
            expect(refused.exitCode).toBe(1)
            expect(`${refused.stdout}${refused.stderr}`).toContain(NO_PREVIEWS(olderHost))
            expect(await deploymentRecords(executeQuery)).toEqual([])
          } finally {
            await removeHome(olderHome)
          }
        })

        await test.step('CLI-PREVIEW-015: Refuse a branch name that is not plain, and say a cloud has no branch previews', async () => {
          await startServerWithSchema(cloudIntakeApp({ branchPreviewIntake: false }), {
            freshDatabase: true,
          })
          const olderHost = await originOf(page)
          const olderHome = await makeHome()
          try {
            await signInMachine(page, signUp, olderHome, {
              host: olderHost,
              executeQuery,
              apps: [{ slug: APP_SLUG, previewUrl: CLOUD_PREVIEW_ADDRESS }],
            })
            for (const branch of ['feature/../main', '-rf', 'fix login form']) {
              const refused = await captureCliCommand(
                'preview',
                [config, '--app', APP_SLUG, '--branch', branch, '--no-wait'],
                { env: cliEnv(olderHome), timeout: 60_000 }
              )
              expect(refused.exitCode).toBe(1)
              expect(`${refused.stdout}${refused.stderr}`).toContain(branch)
            }
            expect(await uploadedArchives(executeQuery)).toBe(0)
            const result = await captureCliCommand(
              'preview',
              [config, '--app', APP_SLUG, '--branch', FEATURE_BRANCH, '--no-wait'],
              { env: cliEnv(olderHome), timeout: 60_000 }
            )
            expect(result.exitCode).toBe(1)
            expect(`${result.stdout}${result.stderr}`).toContain(NO_BRANCH_PREVIEWS(olderHost))
            expect(await deploymentRecords(executeQuery)).toEqual([])
          } finally {
            await removeHome(olderHome)
          }
        })
      } finally {
        await shared.close()
        await removeHome(home)
        await removeHome(unsignedHome)
        await rm(project, { recursive: true, force: true })
      }
    }
  )
})
