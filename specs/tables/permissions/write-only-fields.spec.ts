/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { request as playwrightRequest } from '@playwright/test'
import { openTargetOf, recordItem } from '@/specs/admin/_items'
import { test, expect, findRunSteps, getLatestRunByName } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import { SqliteTestManager } from '@/specs/fixtures/database'
import { waitForIslandReady } from '@/specs/fixtures/island'
import { asApiKey } from '@/specs/fixtures/mcp'
import type { ServerFixtures } from '@/specs/fixtures/types'
import type { Locator, Page } from '@playwright/test'

/**
 * E2E specs for write-only fields — `writeOnly: true` on a `single-line-text`
 * or `long-text` field.
 *
 * User Story: US-TABLES-PERMISSIONS-WRITE-ONLY-FIELDS
 * Source: docs/user-stories/as-developer/tables/permissions/write-only-fields.md
 * Schema: src/domain/models/app/tables/fields/field-types/text/single-line-text-field.ts
 *         (`WriteOnlyOptionSchema`, shared with long-text-field.ts)
 * Wire:   src/domain/models/api/tables/tables.ts (`_writeOnly` on `recordSchema`)
 *
 * ──────────────────────────────────────────────────────────────────────────
 * WHAT THIS FILE PINS
 * ──────────────────────────────────────────────────────────────────────────
 * A write-only field holds a secret a person or an automation SETS and only the
 * server reads back: a hosted app's sign-in client secret, its signing key. The
 * admin role bypasses every `permissions.fields[].read` rule, so a field rule
 * cannot keep such a value from an operator; `writeOnly` can. Every spec below
 * therefore reads AS AN ADMIN — the one caller a field rule cannot stop — and
 * asserts the value is absent from one more door.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * ORACLE DESIGN — why each absence assertion can fail
 * ──────────────────────────────────────────────────────────────────────────
 * The usual third control of the read-strip specs (the same request as an
 * admin DOES see the value) is unavailable here by design: nobody sees it. In
 * its place every spec carries:
 *
 *   1. A database probe proving the secret IS stored, so its absence from an
 *      answer is a refusal, not an empty column.
 *   2. An UNFLAGGED twin in the same answer: `sso_client_id` is the same field
 *      type on the same row with no `writeOnly`, and the admin MUST see it.
 *      If the door is broken, empty or 404s, that assertion fails first.
 *   3. A raw-text `not.toContain(CLIENT_SECRET)` where the shape is not fixed.
 *      The marker is found nowhere else so a substring miss is meaningful.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * THE DOORS
 * ──────────────────────────────────────────────────────────────────────────
 * `isFieldReadableByCaller` refuses a write-only field before its admin bypass, and every door
 * below honours it, called automations included. The one exception is a webhook trigger's
 * `revealWriteOnly` (-018 to -026): it names the write-only fields its answer carries to an
 * authenticated machine (a fleet node pulling its apps' environment), and validation refuses it
 * anywhere else. Each of those specs asserts the API-key caller receives the real value before it
 * asserts what must stay masked beside it.
 *
 * Oracle for -018 to -023: the same request shape answers the visible twin
 * (`sso_client_id`) in every answer, so a masked or absent secret is never
 * an empty answer; and each spec pairs the value a caller must receive with
 * the one it must not.
 */

/** The stored client secret. Found nowhere else, so a substring miss means something. */
const CLIENT_SECRET = 'cs_live_EXAMPLE_original'
/** The secret an operator rotates to in -004. */
const ROTATED_SECRET = 'cs_live_EXAMPLE_rotated'
/** The visible twin: same type, same row, no `writeOnly`. */
const CLIENT_ID = 'client-7f3a-cloud-sign-in'

/**
 * A hosting control plane's `apps` table: a visible client id beside a write-only client secret,
 * and a write-only signing key left empty so the presence block has both answers. Admins may do
 * everything; members may read the table — the presence block is theirs too, the value is no one's.
 */
const appsTable = {
  id: 1,
  name: 'apps',
  fields: [
    { id: 1, name: 'slug', type: 'single-line-text' as const },
    { id: 2, name: 'sso_client_id', type: 'single-line-text' as const },
    { id: 3, name: 'sso_client_secret', type: 'single-line-text' as const, writeOnly: true },
    { id: 4, name: 'signing_key', type: 'long-text' as const, writeOnly: true },
  ],
  permissions: {
    read: ['member', 'admin'],
    create: ['admin'],
    update: ['admin'],
    delete: ['admin'],
  },
}

const hostingApp = {
  name: 'cloud',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }],
    apiKeys: true,
  },
  tables: [appsTable],
}

/**
 * The same table in an app with NO `auth` block — the full-access model, in
 * which every visitor reads every column but a write-only one — and two pages
 * drawing it: a record page (`$record.*`) and a list of rows.
 */
const publicPagesApp = {
  name: 'cloud-public',
  tables: [
    {
      id: 1,
      name: 'apps',
      fields: appsTable.fields,
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  pages: [
    {
      name: 'app-detail',
      path: '/apps/:slug',
      meta: { lang: 'en-US', title: 'App', description: 'One hosted app' },
      dataSource: { table: 'apps', mode: 'single' as const, param: 'slug' },
      components: [
        {
          type: 'text' as const,
          props: { 'data-testid': 'client-id' },
          content: 'id:$record.sso_client_id',
        },
        {
          type: 'text' as const,
          props: { 'data-testid': 'client-secret' },
          content: 'secret:$record.sso_client_secret',
        },
      ],
    },
    {
      name: 'apps',
      path: '/apps',
      meta: { lang: 'en-US', title: 'Apps', description: 'Every hosted app' },
      components: [
        {
          type: 'list' as const,
          props: { 'data-testid': 'apps-list' },
          dataSource: { table: 'apps' },
          children: [
            {
              type: 'card' as const,
              children: [
                { type: 'text' as const, content: '$record.slug $record.sso_client_id' },
                { type: 'text' as const, content: 'secret:$record.sso_client_secret' },
              ],
            },
          ],
        },
      ],
    },
  ],
}

/** A record step reading the first app, its write-only secret included. */
const readAppStep = (name: string) => ({
  name,
  type: 'record',
  operator: 'list',
  props: { table: 'apps', fields: ['slug', 'sso_client_id', 'sso_client_secret'], limit: 1 },
})

/**
 * One child reading an app's secret and returning it to whoever called it, and
 * two parents calling it: `show-app-token`, which a member starts by hand, and
 * `push-app-token`, which a webhook starts and which sends what the child
 * returned to the app's machine at `endpoint`.
 */
const tokenRelayAutomations = (endpoint: string) => [
  {
    name: 'read-app-token',
    trigger: { type: 'automation-call' as const },
    actions: [
      readAppStep('readApp'),
      {
        name: 'answer',
        type: 'automation',
        operator: 'return',
        props: {
          data: {
            clientId: '{{readApp.record.sso_client_id}}',
            token: '{{readApp.record.sso_client_secret}}',
          },
        },
      },
    ],
  },
  {
    name: 'show-app-token',
    trigger: { type: 'manual' as const, label: 'Show the app token', requiredRole: 'member' },
    actions: [
      {
        name: 'askChild',
        type: 'automation',
        operator: 'call',
        props: { name: 'read-app-token', mode: 'sync', inputData: {} },
      },
    ],
  },
  {
    name: 'push-app-token',
    trigger: { type: 'webhook' as const, method: 'POST' as const },
    actions: [
      {
        name: 'askChild',
        type: 'automation',
        operator: 'call',
        props: { name: 'read-app-token', mode: 'sync', inputData: {} },
      },
      {
        name: 'sendToNode',
        type: 'http',
        operator: 'request',
        props: {
          url: endpoint,
          method: 'POST',
          body: {
            clientId: '{{steps.askChild.result.clientId}}',
            token: '{{steps.askChild.result.token}}',
          },
        },
      },
    ],
  },
]

/** One hosted app, with its secret stored and its signing key empty. */
const insertHostedApp = `INSERT INTO apps (id, slug, sso_client_id, sso_client_secret) VALUES (1, 'atelier-mercier', '${CLIENT_ID}', '${CLIENT_SECRET}')`

/**
 * The hosted app's item in the console's apps list: the item that draws the
 * visible client id.
 */
const consoleAppItem = (page: Page): Locator => recordItem(page, CLIENT_ID)

/** The secret the row holds right now, read beneath every door. */
const storedSecret = async (
  executeQuery: (sql: string) => Promise<{ rows: Record<string, unknown>[]; rowCount: number }>
): Promise<unknown> => {
  const result = await executeQuery('SELECT sso_client_secret FROM apps WHERE id = 1')
  expect(result.rowCount).toBe(1)
  return result.rows[0]?.sso_client_secret
}

/** The seed workspace's config: one table, one write-only secret. */
const SEED_APP_YAML = `name: cloud
tables:
  - id: 1
    name: apps
    fields:
      - id: 1
        name: slug
        type: single-line-text
        required: true
        unique: true
      - id: 2
        name: sso_client_id
        type: single-line-text
      - id: 3
        name: sso_client_secret
        type: single-line-text
        writeOnly: true
`

/** The seed file giving that secret its value. */
const SEED_APPS_FILE = `records:
  - key: atelier
    fields:
      slug: atelier-mercier
      sso_client_id: ${CLIENT_ID}
      sso_client_secret: ${CLIENT_SECRET}
`

/** A one-table app holding `field` beside a plain slug, as JSON for `sovrium validate`. */
const appWith = (field: Record<string, unknown>): string =>
  JSON.stringify({
    name: 'cloud',
    tables: [
      {
        id: 1,
        name: 'apps',
        fields: [{ id: 1, name: 'slug', type: 'single-line-text' }, field],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
  })

/**
 * Validate the same app with `writeOnly` on a text field, then on a checkbox,
 * and assert the first passes and the second is refused where it stands.
 * Shared by -001 and the regression.
 */
async function expectWriteOnlyAcceptedOnTextOnly(): Promise<void> {
  // GIVEN: the same app twice — writeOnly on a text field, then on a checkbox
  const textPath = await createTempConfigFile(
    appWith({ id: 2, name: 'sso_client_secret', type: 'single-line-text', writeOnly: true }),
    'json'
  )
  const checkboxPath = await createTempConfigFile(
    appWith({ id: 2, name: 'sso_enabled', type: 'checkbox', writeOnly: true }),
    'json'
  )
  try {
    // WHEN: each is validated
    const accepted = await captureCliCommand('validate', [textPath])
    const refused = await captureCliCommand('validate', [checkboxPath])

    // THEN: the text field validates (CONTROL: the option exists at all)
    expect(accepted.exitCode).toBe(0)

    // AND: the checkbox is refused, the report naming the option, the field
    // type that does not take it, and where the field sits in the config
    expect(refused.exitCode).not.toBe(0)
    const output = `${refused.stdout}\n${refused.stderr}`
    expect(output).toMatch(/'writeOnly'[^\n]*'checkbox'/)
    expect(output).toContain('tables[0].fields[1]')
  } finally {
    await cleanupTempConfigFile(textPath)
    await cleanupTempConfigFile(checkboxPath)
  }
}

/**
 * Seed a fresh SQLite app whose config holds a write-only secret, and assert
 * the value lands while the command never prints it. Shared by -013 and the
 * regression; named `expect*` because it carries the criterion's assertions.
 */
async function expectSeedSetsWriteOnlyValueSilently(): Promise<void> {
  // GIVEN: an app with a write-only secret, a seed file giving it a value,
  // and an isolated SQLite database
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-write-only-seed-'))
  try {
    const configPath = join(dir, 'app.yaml')
    await writeFile(configPath, SEED_APP_YAML, 'utf-8')
    await mkdir(join(dir, 'seed'), { recursive: true })
    await writeFile(join(dir, 'seed', 'apps.yaml'), SEED_APPS_FILE, 'utf-8')
    const dataDir = join(dir, '.sovrium')
    await mkdir(dataDir, { recursive: true })
    const dbPath = join(dataDir, 'database.db')

    // WHEN: the seed runs
    const { exitCode, stdout, stderr } = await captureCliCommand('seed', [configPath], {
      env: {
        DATABASE_URL: `file:${dbPath}`,
        SOVRIUM_DATA_DIR: dataDir,
        AUTH_SECRET: 'spec-auth-secret-at-least-16-chars',
      },
    })

    // THEN: it succeeds and the secret is stored as written
    expect(exitCode).toBe(0)
    const db = new SqliteTestManager(dbPath)
    const stored = await db.executeQuery(
      "SELECT sso_client_id, sso_client_secret FROM apps WHERE slug = 'atelier-mercier'"
    )
    expect(stored.rows[0]?.sso_client_id).toBe(CLIENT_ID)
    expect(stored.rows[0]?.sso_client_secret).toBe(CLIENT_SECRET)

    // AND: the command reports the table it seeded, never the value
    expect(stdout).toContain('apps')
    expect(`${stdout}\n${stderr}`).not.toContain(CLIENT_SECRET)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/**
 * Validate a view grouping on a write-only field, a view sorting on it, and a
 * form offering it as a choice, and assert each is refused where it stands.
 * Shared by -015 and the regression; named `expect*` because it carries the
 * criterion's assertions.
 */
async function expectViewsAndFormsRefuseWriteOnly(): Promise<void> {
  // GIVEN: three configs over the same apps table. A view grouping on the
  // secret names each group by its stored value; a view sorting on it
  // discloses the values row against row; a form choosing an app by its
  // secret prints every secret as a choice — even a form only admins open.
  const slug = { id: 1, name: 'slug', type: 'single-line-text' }
  const secret = { id: 2, name: 'sso_client_secret', type: 'single-line-text', writeOnly: true }
  const appsWith = (extra: Record<string, unknown>) => ({
    id: 1,
    name: 'apps',
    fields: [slug, secret],
    ...extra,
  })
  const grouped = await createTempConfigFile(
    JSON.stringify({
      name: 'cloud',
      tables: [
        appsWith({
          views: [{ id: 'by-secret', name: 'By secret', groupBy: { field: 'sso_client_secret' } }],
        }),
      ],
    }),
    'json'
  )
  const sorted = await createTempConfigFile(
    JSON.stringify({
      name: 'cloud',
      tables: [
        appsWith({
          views: [
            {
              id: 'ordered',
              name: 'Ordered',
              sorts: [{ field: 'sso_client_secret', direction: 'asc' }],
            },
          ],
        }),
      ],
    }),
    'json'
  )
  const chosen = await createTempConfigFile(
    JSON.stringify({
      name: 'cloud',
      auth: { strategies: [{ type: 'emailAndPassword' }] },
      tables: [
        appsWith({}),
        { id: 2, name: 'picks', fields: [{ id: 1, name: 'app', type: 'single-line-text' }] },
      ],
      forms: [
        {
          id: 1,
          name: 'pick',
          title: 'Pick an app',
          submitTo: { table: 'picks' },
          access: { require: ['admin'] },
          fields: [
            {
              kind: 'standalone',
              name: 'app',
              inputType: 'select',
              optionsSource: {
                table: 'apps',
                displayField: 'slug',
                valueField: 'sso_client_secret',
              },
            },
          ],
        },
      ],
    }),
    'json'
  )
  try {
    // WHEN: each is validated
    const results = await Promise.all(
      [grouped, sorted, chosen].map((path) => captureCliCommand('validate', [path]))
    )

    // THEN: each is refused, naming the write-only field and what reads it
    const [groupedRun, sortedRun, chosenRun] = results.map((run) => ({
      exitCode: run.exitCode,
      output: `${run.stdout}\n${run.stderr}`,
    }))
    expect(groupedRun?.exitCode).not.toBe(0)
    expect(groupedRun?.output).toMatch(/group on writeOnly field "sso_client_secret"/)
    expect(sortedRun?.exitCode).not.toBe(0)
    expect(sortedRun?.output).toMatch(/sort on writeOnly field "sso_client_secret"/)
    expect(chosenRun?.exitCode).not.toBe(0)
    expect(chosenRun?.output).toMatch(/valueField 'sso_client_secret'[^\n]*write-only/)
  } finally {
    await Promise.all([grouped, sorted, chosen].map((path) => cleanupTempConfigFile(path)))
  }
}

// ──────────────────────────────────────────────────────────────────────────
// -018 to -026: a webhook answering a machine that pulls its own secrets
// ──────────────────────────────────────────────────────────────────────────

/** The app's signing key: a second write-only value no trigger names. */
const SIGNING_KEY = 'sigkey-EXAMPLE-stored'
/** A neighbouring app's client secret, read by a called automation in -023. */
const NEIGHBOUR_SECRET = 'cs_live_EXAMPLE_neighbour'
/** That neighbour's visible twin. */
const NEIGHBOUR_CLIENT_ID = 'client-2b91-cloud-sign-in'
/** The shared token the token-guarded endpoint of -019 expects. */
const FLEET_PULL_TOKEN = 'fleet-pull-token-EXAMPLE'

/** The hosted app with both write-only values stored. */
const insertHostedAppWithSigningKey = `INSERT INTO apps (id, slug, sso_client_id, sso_client_secret, signing_key) VALUES (1, 'atelier-mercier', '${CLIENT_ID}', '${CLIENT_SECRET}', '${SIGNING_KEY}')`
/** A second hosted app, the one the called automation of -023 reads. */
const insertNeighbourApp = `INSERT INTO apps (id, slug, sso_client_id, sso_client_secret) VALUES (2, 'studio-baptiste', '${NEIGHBOUR_CLIENT_ID}', '${NEIGHBOUR_SECRET}')`

/** A record step reading one app, whole, by its slug. */
const readAppBySlug = (name: string, slug: string) => ({
  name,
  type: 'record',
  operator: 'list',
  props: {
    table: 'apps',
    filter: { conditions: [{ field: 'slug', operator: 'equals', value: slug }] },
    limit: 1,
  },
})

/** The sign-in pair of the release environment a node writes for its app. */
const SSO_ENV = {
  SOVRIUM_PLATFORM_SSO_CLIENT_ID: '{{readApp.record.sso_client_id}}',
  SOVRIUM_PLATFORM_SSO_CLIENT_SECRET: '{{readApp.record.sso_client_secret}}',
}

/** The answer a node reads: the app's slug and its release environment. */
const answerWithEnv = (env: Record<string, string>) => ({
  name: 'answer',
  type: 'webhook',
  operator: 'response',
  props: { status: 200, body: { slug: '{{readApp.record.slug}}', env } },
})

/**
 * The endpoint a fleet node pulls its app's environment from: a GET webhook
 * admitting a signed-in caller holding the admin role (the role the node's
 * own account holds here), plus a manual trigger an operator presses to
 * preview the same answer. `reveal` is the trigger's `revealWriteOnly`; the
 * twin without it is the control of -018.
 */
const pullEnvironment = (name: string, reveal?: readonly string[], role = 'admin') => ({
  name,
  triggers: [
    {
      type: 'webhook' as const,
      method: 'GET' as const,
      auth: { type: 'session' as const, requiredRole: role },
      ...(reveal === undefined ? {} : { revealWriteOnly: reveal }),
    },
    { type: 'manual' as const, label: 'Preview the node environment', requiredRole: role },
  ],
  actions: [readAppBySlug('readApp', 'atelier-mercier'), answerWithEnv(SSO_ENV)],
})

/**
 * The same answer behind a shared bearer token, naming the client secret and
 * not the signing key it also hands over — the unnamed field of -019.
 */
const pullEnvironmentByToken = {
  name: 'node-env-by-token',
  trigger: {
    type: 'webhook' as const,
    method: 'GET' as const,
    auth: { type: 'bearer' as const, token: '$env.FLEET_PULL_TOKEN' },
    revealWriteOnly: ['apps.sso_client_secret'],
  },
  actions: [
    readAppBySlug('readApp', 'atelier-mercier'),
    answerWithEnv({ ...SSO_ENV, SOVRIUM_SIGNING_KEY: '{{readApp.record.signing_key}}' }),
  ],
}

/**
 * -023: a child that reads the neighbouring app's client secret and returns
 * it, and a revealing endpoint that reads its own app and also relays what
 * the child returned. Both values come from the field the trigger names.
 */
const neighbourRelayAutomations = [
  {
    name: 'read-neighbour-secret',
    trigger: { type: 'automation-call' as const },
    actions: [
      readAppBySlug('readApp', 'studio-baptiste'),
      {
        name: 'answer',
        type: 'automation',
        operator: 'return',
        props: {
          data: {
            clientId: '{{readApp.record.sso_client_id}}',
            token: '{{readApp.record.sso_client_secret}}',
          },
        },
      },
    ],
  },
  {
    name: 'node-env-with-neighbour',
    trigger: {
      type: 'webhook' as const,
      method: 'GET' as const,
      auth: { type: 'session' as const, requiredRole: 'admin' },
      revealWriteOnly: ['apps.sso_client_secret'],
    },
    actions: [
      readAppBySlug('readApp', 'atelier-mercier'),
      {
        name: 'askNeighbour',
        type: 'automation',
        operator: 'call',
        props: { name: 'read-neighbour-secret', mode: 'sync', inputData: {} },
      },
      answerWithEnv({
        ...SSO_ENV,
        NEIGHBOUR_CLIENT_ID: '{{steps.askNeighbour.result.clientId}}',
        NEIGHBOUR_CLIENT_SECRET: '{{steps.askNeighbour.result.token}}',
      }),
    ],
  },
]

/**
 * -026: the machine role a fleet node's own account holds. It is neither the
 * admin nor the role a sign-up receives, and it ranks far below the admin, so
 * it bypasses no row rule.
 */
const NODE_ROLE = 'node'

/**
 * The fleet's apps table: the same fields plus the account each app belongs
 * to, a node may read the table, and a row-level rule lets a non-admin read
 * only the apps it owns. The hosted app owns none, so the node's own account
 * reads no row of it — only a run acting as the system does.
 */
const fleetAppsTable = {
  ...appsTable,
  fields: [...appsTable.fields, { id: 5, name: 'owner_id', type: 'single-line-text' as const }],
  permissions: { ...appsTable.permissions, read: ['member', NODE_ROLE, 'admin'] },
  rowLevelPermissions: {
    read: { when: { field: 'owner_id', operator: 'eq' as const, value: '$currentUser.id' } },
  },
}

/**
 * The control plane of -018 to -023 and -026: the apps table, the node role,
 * the bearer token's variable, and every endpoint above — plus, for -026, the
 * same pull requiring the node role, revealing and not.
 */
const fleetControlPlane = {
  ...hostingApp,
  auth: { ...hostingApp.auth, roles: [{ name: NODE_ROLE, level: 30 }] },
  env: [{ key: 'FLEET_PULL_TOKEN' }],
  tables: [fleetAppsTable],
  automations: [
    pullEnvironment('node-desired-state', ['apps.sso_client_secret']),
    pullEnvironment('node-desired-state-unrevealed'),
    pullEnvironment('node-own-state', ['apps.sso_client_secret'], NODE_ROLE),
    pullEnvironment('node-own-state-unrevealed', undefined, NODE_ROLE),
    pullEnvironmentByToken,
    ...neighbourRelayAutomations,
  ],
}

/** What a node reads back from one pull. */
interface NodeAnswer {
  readonly status: number
  readonly text: string
  readonly env: Readonly<Record<string, string>>
  /** The answer's `Cache-Control` header, `''` when it carries none. */
  readonly cacheControl: string
}

const envOf = (text: string): Readonly<Record<string, string>> => {
  try {
    const body = JSON.parse(text) as { readonly env?: Readonly<Record<string, string>> }
    return body.env ?? {}
  } catch {
    return {}
  }
}

/**
 * Pull an endpoint as a fleet node: a fresh request context with NO cookie,
 * presenting only `headers` — so the answer depends on the machine's
 * credential and on nothing the test's browser session carries.
 */
async function pullAsMachine(
  page: Page,
  automation: string,
  headers: Readonly<Record<string, string>>
): Promise<NodeAnswer> {
  await page.goto('/')
  const node = await playwrightRequest.newContext({ baseURL: new URL(page.url()).origin })
  try {
    const response = await node.get(`/api/automations/${automation}/webhook`, { headers })
    const text = await response.text()
    const cacheControl = response.headers()['cache-control'] ?? ''
    return { status: response.status(), text, env: envOf(text), cacheControl }
  } finally {
    await node.dispose()
  }
}

/**
 * The same pull through the test's browser session: a person, signed in by
 * cookie — and presenting `headers` beside it (an API key she also holds).
 */
async function pullAsPerson(
  request: Page['request'],
  automation: string,
  headers: Readonly<Record<string, string>> = {}
): Promise<NodeAnswer> {
  const response = await request.get(`/api/automations/${automation}/webhook`, { headers })
  const text = await response.text()
  const cacheControl = response.headers()['cache-control'] ?? ''
  return { status: response.status(), text, env: envOf(text), cacheControl }
}

/** A control plane whose one endpoint carries `trigger` beside its method, as JSON for `sovrium validate`. */
const revealConfig = (trigger: Record<string, unknown>): string =>
  JSON.stringify({
    name: 'cloud',
    auth: { strategies: [{ type: 'emailAndPassword' }], apiKeys: true },
    env: [{ key: 'FLEET_PULL_TOKEN' }],
    tables: [{ id: 1, name: 'apps', fields: appsTable.fields }],
    automations: [
      {
        name: 'node-desired-state',
        trigger: { type: 'webhook', method: 'GET', ...trigger },
        actions: [readAppBySlug('readApp', 'atelier-mercier'), answerWithEnv(SSO_ENV)],
      },
    ],
  })

/** Validate each config; answer each one's exit code and its whole output, by name. */
async function validateEach(
  configs: Readonly<Record<string, string>>
): Promise<Readonly<Record<string, { readonly exitCode: number; readonly output: string }>>> {
  const entries = Object.entries(configs)
  const paths = await Promise.all(entries.map(([, json]) => createTempConfigFile(json, 'json')))
  try {
    const runs = await Promise.all(paths.map((path) => captureCliCommand('validate', [path])))
    return Object.fromEntries(
      entries.map(([name], index) => [
        name,
        {
          exitCode: runs[index]?.exitCode ?? -1,
          output: `${runs[index]?.stdout ?? ''}\n${runs[index]?.stderr ?? ''}`,
        },
      ])
    )
  } finally {
    await Promise.all(paths.map((path) => cleanupTempConfigFile(path)))
  }
}

const REVEAL = { revealWriteOnly: ['apps.sso_client_secret'] }
const MACHINE_SESSION = { auth: { type: 'session', requiredRole: 'admin' } }

/**
 * -024: `revealWriteOnly` beside each auth that does NOT authenticate a
 * machine is refused, naming the option and the endpoint; beside each that
 * does, the same config validates. Shared by -024 and the regression.
 */
async function expectRevealOnlyForMachineAuth(): Promise<void> {
  // GIVEN: the same endpoint naming the client secret, under nine auth setups
  const results = await validateEach({
    noAuth: revealConfig(REVEAL),
    sessionWithoutRole: revealConfig({ ...REVEAL, auth: { type: 'session' } }),
    // `member` is the role every new sign-up receives when the app declares
    // no defaultRole: anyone who signs up and mints a key would hold it
    sessionDefaultRole: revealConfig({
      ...REVEAL,
      auth: { type: 'session', requiredRole: 'member' },
    }),
    hmac: revealConfig({ ...REVEAL, auth: { type: 'hmac', secret: '$env.FLEET_PULL_TOKEN' } }),
    basic: revealConfig({
      ...REVEAL,
      auth: { type: 'basic', username: 'fleet-01', password: '$env.FLEET_PULL_TOKEN' },
    }),
    answeredAtOnce: revealConfig({ ...REVEAL, ...MACHINE_SESSION, respondImmediately: true }),
    session: revealConfig({ ...REVEAL, ...MACHINE_SESSION }),
    bearer: revealConfig({ ...REVEAL, auth: { type: 'bearer', token: '$env.FLEET_PULL_TOKEN' } }),
    apiKey: revealConfig({ ...REVEAL, auth: { type: 'apiKey', key: '$env.FLEET_PULL_TOKEN' } }),
  })

  // THEN: every setup that does not authenticate a machine is refused, naming
  // the option and the automation — so the refusal is this rule, not another
  const refused = ['noAuth', 'sessionWithoutRole', 'sessionDefaultRole', 'hmac', 'basic']
  for (const name of [...refused, 'answeredAtOnce']) {
    const result = results[name]
    expect(result?.exitCode, `${name}: ${result?.output}`).not.toBe(0)
    expect(result?.output, name).toContain('revealWriteOnly')
    expect(result?.output, name).toContain('node-desired-state')
  }
  expect(results['sessionWithoutRole']?.output).toContain('requiredRole')
  expect(results['sessionDefaultRole']?.output).toContain('defaultRole')
  expect(results['answeredAtOnce']?.output).toContain('respondImmediately')

  // AND: the three that do authenticate a machine validate (CONTROL: the
  // option, the table and the field are all well formed)
  for (const name of ['session', 'bearer', 'apiKey']) {
    const result = results[name]
    expect(result?.exitCode, `${name}: ${result?.output}`).toBe(0)
  }
}

/** The machine endpoint's config with `revealWriteOnly` set to `names`. */
const revealNaming = (names: readonly string[]): string =>
  revealConfig({ ...MACHINE_SESSION, revealWriteOnly: names })

/**
 * -025: each entry must name a write-only field of a table of the app,
 * written `table.field`; a misnamed one is refused naming the entry, and the
 * well-named list validates. Shared by -025 and the regression.
 */
async function expectRevealNamesWriteOnlyFieldsOnly(): Promise<void> {
  // GIVEN: one machine endpoint, its list naming something different each time
  const named = revealNaming
  const results = await validateEach({
    notWriteOnly: named(['apps.sso_client_id']),
    unknownField: named(['apps.sso_client_secrets']),
    unknownTable: named(['billing.sso_client_secret']),
    noTable: named(['sso_client_secret']),
    wellNamed: named(['apps.sso_client_secret', 'apps.signing_key']),
  })

  // THEN: each misnamed entry is refused, and the report names that entry
  for (const name of ['notWriteOnly', 'unknownField', 'unknownTable', 'noTable']) {
    expect(results[name]?.exitCode, `${name}: ${results[name]?.output}`).not.toBe(0)
  }
  expect(results['notWriteOnly']?.output).toMatch(/apps\.sso_client_id[^\n]*write-only/)
  expect(results['unknownField']?.output).toContain('apps.sso_client_secrets')
  expect(results['unknownTable']?.output).toContain('billing.sso_client_secret')
  expect(results['noTable']?.output).toContain('table.field')

  // AND: two write-only fields of the apps table validate (CONTROL)
  expect(results['wellNamed']?.exitCode, results['wellNamed']?.output).toBe(0)
}

/** The fleet node's own account: it holds the node role, and nothing more. */
const FLEET_NODE = {
  email: 'fleet-node-01@cloud.example',
  name: 'Fleet node 01',
  password: 'FleetNode01-Pull!',
}

/** The caller was admitted, yet learned nothing of the hosted app: not its slug, client id or secret. */
const expectNothingOfTheHostedApp = (answer: NodeAnswer, caller: string): void => {
  // CONTROL: the endpoint admitted the caller and ran — the row rule, not
  // the role check, is what keeps the app out of the answer
  expect(answer.status, `${caller}: ${answer.text}`).toBe(200)
  expect(answer.text, caller).not.toContain(CLIENT_SECRET)
  expect(answer.text, caller).not.toContain(CLIENT_ID)
  expect(answer.text, caller).not.toContain('atelier-mercier')
}

/**
 * -026: behind a `session` webhook requiring a role that is not the admin, the
 * row-level rule the role does not satisfy tells a run acting as the system
 * from one acting as a person. Called signed in as an admin of a fleet control
 * plane whose hosted app is stored and owned by no one. Shared by -026 and the
 * regression; it leaves the test signed in as the node.
 */
async function expectRevealingRunActsAsSystemOnlyForAKeyAlone(
  page: Page,
  fixtures: Pick<
    ServerFixtures,
    'request' | 'signIn' | 'signOut' | 'adminCreateUser' | 'createApiKey'
  >
): Promise<void> {
  const { request, signIn, signOut, adminCreateUser, createApiKey } = fixtures

  // GIVEN: the node's own account, holding the node role only, created by the
  // admin (the role is not the one a sign-up receives), signed in, with a key
  const created = await adminCreateUser({ ...FLEET_NODE, role: NODE_ROLE })
  expect(created.user.role).toBe(NODE_ROLE)
  await signOut()
  await signIn({ email: FLEET_NODE.email, password: FLEET_NODE.password })
  const asNode = { 'x-api-key': (await createApiKey({ name: 'fleet-node-01' })).key }

  // WHEN: the node pulls the revealing endpoint with its key and no cookie
  const asSystem = await pullAsMachine(page, 'node-own-state', asNode)

  // THEN: the run acts as the system — its read step finds the app the node's
  // own account may not read, and the answer carries the revealed secret
  expect(asSystem.status, asSystem.text).toBe(200)
  expect(JSON.parse(asSystem.text).slug).toBe('atelier-mercier')
  expect(asSystem.env['SOVRIUM_PLATFORM_SSO_CLIENT_ID']).toBe(CLIENT_ID)
  expect(asSystem.env['SOVRIUM_PLATFORM_SSO_CLIENT_SECRET']).toBe(CLIENT_SECRET)

  // WHEN: the same account calls the same endpoint through its browser session
  const asPerson = await pullAsPerson(request, 'node-own-state')
  // AND: with its key beside the cookie
  const asPersonWithKey = await pullAsPerson(request, 'node-own-state', asNode)

  // THEN: each run acts as the person, so the row rule refuses her the app:
  // neither the secret nor anything else of the row reaches the answer
  expectNothingOfTheHostedApp(asPerson, 'cookie')
  expectNothingOfTheHostedApp(asPersonWithKey, 'cookie and key')

  // WHEN: the key alone pulls the twin endpoint, which reveals nothing
  const unrevealed = await pullAsMachine(page, 'node-own-state-unrevealed', asNode)

  // THEN: without the option the run acts as the key's holder, so the row
  // rule still applies to it
  expectNothingOfTheHostedApp(unrevealed, 'key, no revealWriteOnly')
}

// ============================================================================
// Encrypted at rest (-027 to -038): the same secret, stored as an envelope
// ============================================================================

/** The instance key the encrypted specs boot with: 256 bits, as an operator sets it. */
const VAULT_KEY = '6f1c2a9e4b7d03f58a2e6c1b9d4f7a0e3c5b8d1f2a4c6e8b0d2f4a6c8e0b2d4f'
/** A different key: what a restore with the wrong key, or a lost key, looks like. */
const OTHER_KEY = '0d9b7f5e3c1a2b4d6f8e0c2a4b6d8f1e3a5c7e9b1d3f5a7c9e2b4d6f8a0c3e5b'
/** The stored value: a database URL a control plane keeps for one app. */
const VAULT_SECRET = 'postgres://atelier:Vq7Lw2Kp9Rt4Xz@db-2.internal:5432/atelier_mercier'
/** A second value, for the rotation and the history. */
const ROTATED_VAULT_SECRET = 'postgres://atelier:N3wRot4tedPw8Q@db-2.internal:5432/atelier_mercier'
/** What an encrypted value looks like in its column: the prefix, the version and the key's fingerprint. */
const ENVELOPE = /^sovenc:v1:[0-9a-f]{16}:/
/** The bearer token of the revealing endpoint below. */
const VAULT_PULL_TOKEN = 'vault-pull-7Hq2Lm9Xc4Rt'

/**
 * A control plane's environment table: each row names one variable of one
 * app, and its value is write-only and encrypted. `previous_value` is a second
 * encrypted field of the same table, the target of a moved envelope in -030.
 */
const vaultTable = (encrypted: 'migrating' | true) => ({
  id: 7,
  name: 'app_env',
  fields: [
    { id: 1, name: 'name', type: 'single-line-text' as const, unique: true },
    { id: 2, name: 'secret_value', type: 'long-text' as const, writeOnly: true, encrypted },
    { id: 3, name: 'previous_value', type: 'long-text' as const, writeOnly: true, encrypted },
  ],
  permissions: {
    read: ['member', 'admin'],
    create: ['admin'],
    update: ['admin'],
    delete: ['admin'],
  },
})

/**
 * The endpoint a node pulls one variable from, behind a bearer token, naming
 * the encrypted field in `revealWriteOnly`: it answers the plaintext, so a
 * value it cannot decrypt has an HTTP answer to fail in.
 */
const pullVaultVariable = {
  name: 'pull-variable',
  trigger: {
    type: 'webhook' as const,
    method: 'GET' as const,
    auth: { type: 'bearer' as const, token: '$env.VAULT_PULL_TOKEN' },
    revealWriteOnly: ['app_env.secret_value'],
  },
  actions: [
    {
      name: 'readVariable',
      type: 'record',
      operator: 'list',
      props: {
        table: 'app_env',
        filter: { conditions: [{ field: 'name', operator: 'equals', value: 'DATABASE_URL' }] },
        limit: 1,
      },
    },
    {
      name: 'answer',
      type: 'webhook',
      operator: 'response',
      props: {
        status: 200,
        body: {
          name: '{{readVariable.record.name}}',
          value: '{{readVariable.record.secret_value}}',
        },
      },
    },
  ],
}

/**
 * Pushes each stored or rotated variable to a node: `fromTrigger` and
 * `previous` are what the record trigger carries, `fromStep` what a record step
 * reads as the system.
 */
const pushVaultVariable = (nodeUrl: string) => ({
  name: 'push-variable',
  trigger: {
    type: 'record' as const,
    table: 'app_env',
    events: ['create' as const, 'update' as const],
  },
  actions: [
    {
      name: 'readVariable',
      type: 'record',
      operator: 'list',
      props: {
        table: 'app_env',
        filter: { conditions: [{ field: 'name', operator: 'equals', value: 'DATABASE_URL' }] },
        limit: 1,
      },
    },
    {
      name: 'pushToNode',
      type: 'http',
      operator: 'request',
      props: {
        url: nodeUrl,
        method: 'POST',
        body: {
          name: '{{trigger.data.record.name}}',
          fromTrigger: '{{trigger.data.record.secret_value}}',
          previous: '{{trigger.data.previousRecord.secret_value}}',
          fromStep: '{{readVariable.record.secret_value}}',
        },
      },
    },
  ],
})

/**
 * -038: the push the node received after `plaintext` was stored carries it only
 * where the record step read it; the trigger's record, and the previous record
 * on an update, carry neither the value nor any envelope.
 */
async function expectTriggerCarriesNoVaultValue(
  webhook: {
    waitForWebhook: (p: (payload: { rawBody: string }) => boolean) => Promise<{ rawBody: string }>
  },
  plaintext: string
): Promise<void> {
  // CONTROL: the record step read the stored value as its plaintext, so the run
  // ran as the system and had a value to leak
  const pushed = await webhook.waitForWebhook((payload) => payload.rawBody.includes(plaintext))
  const body = JSON.parse(pushed.rawBody) as Record<string, unknown>
  expect(body.name).toBe('DATABASE_URL')
  expect(body.fromStep).toBe(plaintext)
  // THEN: the trigger data carried neither the value nor its envelope: a whole
  // template naming nothing leaves its key out of an object body
  expect('fromTrigger' in body).toBe(false)
  expect('previous' in body).toBe(false)
  expect(pushed.rawBody).not.toContain('sovenc:')
}

/** The control plane, encrypted `migrating` or `true`, with its pull endpoint. */
const vaultApp = (encrypted: 'migrating' | true) => ({
  name: 'cloud',
  auth: { strategies: [{ type: 'emailAndPassword' as const }], apiKeys: true },
  env: [{ key: 'VAULT_PULL_TOKEN' }],
  tables: [vaultTable(encrypted)],
  automations: [pullVaultVariable],
})

/** Boot options carrying the instance key, and the pull endpoint's token. */
const vaultEnv = (key: string, extra: Readonly<Record<string, string>> = {}) => ({
  env: { SOVRIUM_ENCRYPTION_KEY: key, VAULT_PULL_TOKEN, ...extra },
})

type QueryRunner = (sql: string) => Promise<{ rows: Record<string, unknown>[]; rowCount: number }>

/** Every stored value of the table, read beneath every door. */
const rawVaultValues = async (executeQuery: QueryRunner): Promise<readonly string[]> =>
  (await executeQuery('SELECT secret_value FROM app_env ORDER BY id')).rows.map((row) =>
    String(row.secret_value ?? '')
  )

/** Pull the variable as the node, with the bearer token and no cookie. */
const pullVariable = async (
  page: Page,
  automation = 'pull-variable'
): Promise<{ status: number; text: string }> => {
  await page.goto('/')
  const node = await playwrightRequest.newContext({ baseURL: new URL(page.url()).origin })
  try {
    const response = await node.get(`/api/automations/${automation}/webhook`, {
      headers: { authorization: `Bearer ${VAULT_PULL_TOKEN}` },
    })
    return { status: response.status(), text: await response.text() }
  } finally {
    await node.dispose()
  }
}

// ----------------------------------------------------------------------------
// Encrypted at rest, as the regression walks it (-027 to -037)
// ----------------------------------------------------------------------------

/** The endpoint answering the second encrypted field, the target of a moved envelope. */
const pullPreviousVariable = {
  ...pullVaultVariable,
  name: 'pull-previous',
  trigger: { ...pullVaultVariable.trigger, revealWriteOnly: ['app_env.previous_value'] },
  actions: [
    pullVaultVariable.actions[0]!,
    {
      name: 'answer',
      type: 'webhook',
      operator: 'response',
      props: { status: 200, body: { value: '{{readVariable.record.previous_value}}' } },
    },
  ],
}

/** The automation storing what a webhook hands it: the automation door. */
const storeVaultVariable = {
  name: 'store-variable',
  trigger: { type: 'webhook' as const, method: 'POST' as const },
  actions: [
    {
      name: 'store',
      type: 'record',
      operator: 'create',
      props: {
        table: 'app_env',
        data: { name: '{{trigger.data.body.name}}', secret_value: '{{trigger.data.body.value}}' },
      },
    },
  ],
}

/**
 * The control plane every encrypted step of the regression boots, restarted on
 * one database. It declares no table webhook: a restart over a populated
 * `_webhook_deliveries` is refused, so the webhook door stays -035's.
 */
const vaultRegressionApp = (encrypted: 'migrating' | true) => ({
  ...vaultApp(encrypted),
  automations: [pullVaultVariable, pullPreviousVariable, storeVaultVariable],
})

/** `text` carries neither a stored plaintext of the regression nor any envelope. */
const expectNoVaultValue = (text: string, plaintexts: readonly string[]): void => {
  for (const plaintext of plaintexts) expect(text).not.toContain(plaintext)
  expect(text).not.toContain('sovenc:')
}

/** -037, condensed: each variant is refused naming the field and encrypted. */
async function expectEncryptedOptionRefusals(): Promise<void> {
  const table = vaultTable(true)
  const [nameField, valueField] = table.fields
  const withValue = (field: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
    name: 'cloud',
    tables: [{ ...table, fields: [nameField, field], ...extra }],
  })
  const { id: _tableId, ...tableWithoutId } = table
  const refused = [
    withValue({ ...valueField, writeOnly: false }),
    withValue({ ...valueField, type: 'single-line-text' }),
    withValue({ ...valueField, default: 'unset' }),
    { name: 'cloud', tables: [tableWithoutId] },
    withValue(valueField!, {
      views: [
        {
          id: 'set-variables',
          name: 'Set variables',
          filters: { and: [{ field: 'secret_value', operator: 'isNotEmpty', value: null }] },
        },
      ],
    }),
  ]
  const paths = await Promise.all(
    [withValue(valueField!), ...refused].map((config) =>
      createTempConfigFile(JSON.stringify(config), 'json')
    )
  )
  try {
    const [valid, ...runs] = await Promise.all(
      paths.map((path) => captureCliCommand('validate', [path]))
    )
    expect(valid?.exitCode, `${valid?.stdout}\n${valid?.stderr}`).toBe(0)
    for (const run of runs) {
      const output = `${run.stdout}\n${run.stderr}`
      expect(run.exitCode, output).not.toBe(0)
      expect(output).toContain('secret_value')
      expect(output).toContain('encrypted')
    }
  } finally {
    await Promise.all(paths.map((path) => cleanupTempConfigFile(path)))
  }
}

/** A project on disk with the vault table, its data directory and the env its CLI runs with. */
async function withVaultProject(
  run: (project: {
    readonly configPath: string
    readonly dir: string
    readonly db: SqliteTestManager
    readonly env: Record<string, string>
  }) => Promise<void>
): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-vault-regression-'))
  try {
    const dataDir = join(dir, '.sovrium')
    await mkdir(dataDir, { recursive: true })
    const dbPath = join(dataDir, 'database.db')
    const configPath = join(dir, 'app.json')
    await writeFile(
      configPath,
      JSON.stringify({ name: 'cloud', tables: [vaultTable('migrating')] }),
      'utf-8'
    )
    const env = {
      DATABASE_URL: `file:${dbPath}`,
      SOVRIUM_DATA_DIR: dataDir,
      SOVRIUM_ENCRYPTION_KEY: VAULT_KEY,
      AUTH_SECRET: 'spec-auth-secret-at-least-16-chars',
      BASE_URL: 'http://localhost:3000',
    }
    await run({ configPath, dir, db: new SqliteTestManager(dbPath), env })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** The seed door of -028 and -032, condensed, on one project on disk. */
async function expectSeedAndFieldPassEncrypt(): Promise<void> {
  await withVaultProject(async ({ configPath, dir, db, env }) => {
    const schema = await captureCliCommand('migrate', [configPath], { env })
    expect(schema.exitCode, `${schema.stdout}\n${schema.stderr}`).toBe(0)
    await mkdir(join(dir, 'seed'), { recursive: true })
    await writeFile(
      join(dir, 'seed', 'app_env.yaml'),
      `records:\n  - key: auth-secret\n    fields:\n      name: AUTH_SECRET\n      secret_value: "${ROTATED_VAULT_SECRET}"\n`,
      'utf-8'
    )
    const seeded = await captureCliCommand('seed', [configPath], { env })
    expect(seeded.exitCode, `${seeded.stdout}\n${seeded.stderr}`).toBe(0)
    expect(`${seeded.stdout}\n${seeded.stderr}`).not.toContain(ROTATED_VAULT_SECRET)
    const values = async (): Promise<readonly string[]> =>
      (await db.executeQuery('SELECT secret_value FROM app_env ORDER BY id')).rows.map((row) =>
        String(row.secret_value ?? '')
      )
    const [seededValue] = await values()
    expect(seededValue).toMatch(ENVELOPE)

    await db.executeQuery(
      `INSERT INTO app_env (id, name, secret_value) VALUES (2, 'DATABASE_URL', '${VAULT_SECRET}'), (3, 'EMPTY', '')`
    )
    const first = await captureCliCommand('migrate', [configPath, '--encrypt-fields'], { env })
    expect(first.exitCode, `${first.stdout}\n${first.stderr}`).toBe(0)
    expect(`${first.stdout}\n${first.stderr}`).not.toContain(VAULT_SECRET)
    const encrypted = await values()
    expect(encrypted[0]).toBe(seededValue)
    expect(encrypted[1]).toMatch(ENVELOPE)
    expect(encrypted[2]).toBe('')
    await captureCliCommand('migrate', [configPath, '--encrypt-fields'], { env })
    expect(await values()).toEqual(encrypted)

    const tag = encrypted[1]!
    await db.executeQuery(
      `UPDATE app_env SET secret_value = '${tag.slice(0, -1)}${tag.endsWith('A') ? 'B' : 'A'}' WHERE id = 2`
    )
    const stopped = await captureCliCommand('migrate', [configPath, '--encrypt-fields'], { env })
    const output = `${stopped.stdout}\n${stopped.stderr}`
    expect(stopped.exitCode, output).not.toBe(0)
    expect(output).toContain('app_env.secret_value')
    expect(output).toMatch(/\b2\b/)
  })
}

// ────────────────────────────────────────────────────────────────────────────
// -039 to -041: a page reads whether a write-only value is set
// ────────────────────────────────────────────────────────────────────────────

/**
 * The hosting control plane with a settings page bound to one app. The page
 * prints the two presence flags, and four notices gated on them. The signing
 * key's read rule names admins alone, so a member is a reader the records API
 * gives no flag for it: the page must give her none either.
 */
const settingsPageApp = {
  ...hostingApp,
  tables: [
    {
      ...appsTable,
      permissions: {
        ...appsTable.permissions,
        fields: [{ field: 'signing_key', read: ['admin'] }],
      },
    },
  ],
  pages: [
    {
      name: 'app-settings',
      path: '/apps/:slug/settings',
      meta: { lang: 'en-US', title: 'App settings', description: 'Sign-in settings of one app' },
      dataSource: { table: 'apps', mode: 'single' as const, param: 'slug' },
      components: [
        {
          type: 'text' as const,
          props: { 'data-testid': 'client-id' },
          content: 'id:$record.sso_client_id',
        },
        {
          type: 'text' as const,
          props: { 'data-testid': 'secret-presence' },
          content: 'secret-set:$record._writeOnly.sso_client_secret',
        },
        {
          type: 'text' as const,
          props: { 'data-testid': 'key-presence' },
          content: 'key-set:$record._writeOnly.signing_key',
        },
        {
          type: 'text' as const,
          props: { 'data-testid': 'secret-configured' },
          content: 'The sign-in client secret is configured',
          visibility: { record: { field: '_writeOnly.sso_client_secret', eq: true } },
        },
        {
          type: 'text' as const,
          props: { 'data-testid': 'secret-missing' },
          content: 'No sign-in client secret yet',
          visibility: { record: { field: '_writeOnly.sso_client_secret', eq: false } },
        },
        {
          type: 'text' as const,
          props: { 'data-testid': 'key-configured' },
          content: 'The signing key is configured',
          visibility: { record: { field: '_writeOnly.signing_key', eq: true } },
        },
        {
          type: 'text' as const,
          props: { 'data-testid': 'key-missing' },
          content: 'No signing key yet',
          visibility: { record: { field: '_writeOnly.signing_key', eq: false } },
        },
        // The same "not configured" notice written with the operators an
        // author reaches for when "anything but set" is meant (-048)
        {
          type: 'text' as const,
          props: { 'data-testid': 'key-still-to-set' },
          content: 'The signing key still has to be set',
          visibility: { record: { field: '_writeOnly.signing_key', neq: true } },
        },
        {
          type: 'text' as const,
          props: { 'data-testid': 'key-blank' },
          content: 'Signing key: blank',
          visibility: { record: { field: '_writeOnly.signing_key', isEmpty: true } },
        },
      ],
    },
    // Every hosted app as a card, each card judging its notices in the
    // browser from the card's own record (-049)
    {
      name: 'apps-overview',
      path: '/apps',
      meta: { lang: 'en-US', title: 'Hosted apps', description: 'Every hosted app' },
      components: [
        {
          type: 'gallery' as const,
          props: { id: 'apps-gallery' },
          dataSource: { table: 'apps' },
          galleryCard: {
            children: [
              { type: 'text' as const, element: 'h2' as const, content: '$record.slug' },
              {
                type: 'text' as const,
                props: { 'data-testid': 'card-secret-configured' },
                content: 'Client secret configured',
                visibility: { record: { field: '_writeOnly.sso_client_secret', eq: true } },
              },
              {
                type: 'text' as const,
                props: { 'data-testid': 'card-key-configured' },
                content: 'Signing key configured',
                visibility: { record: { field: '_writeOnly.signing_key', eq: true } },
              },
              {
                type: 'text' as const,
                props: { 'data-testid': 'card-key-to-set' },
                content: 'Signing key still to set',
                visibility: { record: { field: '_writeOnly.signing_key', neq: true } },
              },
            ],
          },
        },
      ],
    },
  ],
}

/** The settings page's raw HTML, as the signed-in reader of `request` receives it. */
const settingsHtml = async (request: Page['request']): Promise<string> => {
  const response = await request.get('/apps/atelier-mercier/settings')
  expect(response.status()).toBe(200)
  return response.text()
}

// ────────────────────────────────────────────────────────────────────────────
// -042 to -044: a manual run names the write-only fields it reads as stored
// ────────────────────────────────────────────────────────────────────────────

/** The audit action a revealing manual start records. */
const REVEAL_AUDIT_ACTION = 'automation.run.write_only_revealed'

/**
 * A maintenance automation an admin starts by hand: it reads the app's client
 * secret, which its trigger names, and hands the vault at `endpoint` the value
 * it read and the two presence flags it was given beside it.
 */
const secretsBackupApp = (endpoint: string) => ({
  ...hostingApp,
  automations: [
    {
      name: 'back-up-sign-in-secret',
      trigger: {
        type: 'manual' as const,
        label: 'Back up the sign-in secret',
        requiredRole: 'admin',
        revealWriteOnly: ['apps.sso_client_secret'],
      },
      actions: [
        {
          name: 'readApp',
          type: 'record',
          operator: 'list',
          props: {
            table: 'apps',
            fields: ['slug', 'sso_client_id', 'sso_client_secret', 'signing_key'],
            limit: 1,
          },
        },
        {
          name: 'sendToVault',
          type: 'http',
          operator: 'request',
          props: {
            url: endpoint,
            method: 'POST',
            body: {
              clientId: '{{readApp.record.sso_client_id}}',
              clientSecret: '{{readApp.record.sso_client_secret}}',
              signingKey: '{{readApp.record.signing_key}}',
            },
          },
        },
      ],
    },
  ],
})

/**
 * A backfill a member starts by hand, with no `revealWriteOnly`: it tells the
 * provisioner at `endpoint` which of the app's two secrets are set, from the
 * presence flags its record step answers beside the mask, never from `***`.
 */
const secretsBackfillApp = (endpoint: string) => ({
  ...hostingApp,
  automations: [
    {
      name: 'backfill-missing-secrets',
      trigger: { type: 'manual' as const, label: 'Find missing secrets', requiredRole: 'member' },
      actions: [
        {
          name: 'readApp',
          type: 'record',
          operator: 'list',
          props: {
            table: 'apps',
            fields: ['slug', 'sso_client_secret', 'signing_key'],
            limit: 1,
          },
        },
        {
          name: 'askProvisioner',
          type: 'http',
          operator: 'request',
          props: {
            url: endpoint,
            method: 'POST',
            body: {
              app: '{{readApp.record.slug}}',
              secretSet: '{{readApp.record._writeOnly.sso_client_secret}}',
              keySet: '{{readApp.record._writeOnly.signing_key}}',
              secretAsRead: '{{readApp.record.sso_client_secret}}',
            },
          },
        },
      ],
    },
  ],
})

/** A control plane whose one maintenance automation carries `trigger`, as JSON for `sovrium validate`. */
const manualRevealConfig = (trigger: Record<string, unknown>): string =>
  JSON.stringify({
    name: 'cloud',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [{ id: 1, name: 'apps', fields: appsTable.fields }],
    automations: [
      {
        name: 'back-up-sign-in-secret',
        trigger,
        actions: [readAppStep('readApp')],
      },
    ],
  })

// ────────────────────────────────────────────────────────────────────────────
// -045 to -047: an edit form bound to the record sets or replaces the value
// ────────────────────────────────────────────────────────────────────────────

/**
 * The control plane with an edit page bound to one app, listing its visible
 * client id and both write-only fields. Members may update the table, but the
 * signing key's write rule names admins alone.
 */
const editFormApp = {
  ...hostingApp,
  tables: [
    {
      ...appsTable,
      permissions: {
        ...appsTable.permissions,
        update: ['member', 'admin'],
        fields: [{ field: 'signing_key', write: ['admin'] }],
      },
    },
  ],
  pages: [
    {
      name: 'app-sign-in',
      path: '/apps/:slug/sign-in',
      meta: {
        lang: 'en-US',
        title: 'Sign-in client',
        description: 'The sign-in client of one app',
      },
      components: [
        {
          type: 'form' as const,
          props: { id: 'app-sign-in-form' },
          dataSource: { table: 'apps', mode: 'single' as const, param: 'slug' },
          fields: [
            { field: 'sso_client_id', label: 'Client id' },
            { field: 'sso_client_secret', label: 'Client secret' },
            { field: 'signing_key', label: 'Signing key' },
          ],
          action: {
            type: 'crud' as const,
            operation: 'update' as const,
            table: 'apps',
            submitLabel: 'Save',
          },
        },
      ],
    },
  ],
}

/** The `[data-slot="field"]` box that holds the control named `name`. */
const fieldOf = (page: Page, name: string) =>
  page.locator('[data-slot="field"]', { has: page.locator(`[name="${name}"]`) })

/** Open the app's sign-in edit page and wait for its form to mount. */
const openSignInForm = async (page: Page): Promise<void> => {
  await page.goto('/apps/atelier-mercier/sign-in')
  await waitForIslandReady(page)
  await expect(page.locator('#app-sign-in-form [name="sso_client_id"]')).toHaveValue(CLIENT_ID)
}

/** The row's client id and signing key as stored, read beneath every door. */
const storedRow = async (
  executeQuery: (sql: string) => Promise<{ rows: Record<string, unknown>[]; rowCount: number }>
): Promise<{ readonly clientId: unknown; readonly signingKey: unknown }> => {
  const result = await executeQuery('SELECT sso_client_id, signing_key FROM apps WHERE id = 1')
  return { clientId: result.rows[0]?.sso_client_id, signingKey: result.rows[0]?.signing_key }
}

test.describe('US-TABLES-PERMISSIONS-WRITE-ONLY-FIELDS: Write-only fields', () => {
  test(
    'APP-TABLES-WRITE-ONLY-001: writeOnly is accepted on single-line-text and long-text, and refused on any other field type',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      // GIVEN: the same app with writeOnly on a text field, then on a checkbox
      // WHEN: each config is validated
      // THEN: the text field validates and the checkbox is refused where it stands
      await expectWriteOnlyAcceptedOnTextOnly()
    }
  )

  test(
    'APP-TABLES-WRITE-ONLY-002: writeOnly with unique or fullTextSearch is refused, because each would answer questions about the hidden value',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      // GIVEN: a write-only secret declared unique, and a write-only key made searchable.
      // A unique write answers 409 when a guess matches a stored secret; a word
      // search returns the rows whose secret contains the word. Both read the value.
      const uniquePath = await createTempConfigFile(
        JSON.stringify({
          name: 'cloud',
          tables: [
            {
              id: 1,
              name: 'apps',
              fields: [
                {
                  id: 1,
                  name: 'sso_client_secret',
                  type: 'single-line-text',
                  writeOnly: true,
                  unique: true,
                },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        }),
        'json'
      )
      const searchablePath = await createTempConfigFile(
        JSON.stringify({
          name: 'cloud',
          tables: [
            {
              id: 1,
              name: 'apps',
              fields: [
                {
                  id: 1,
                  name: 'signing_key',
                  type: 'long-text',
                  writeOnly: true,
                  fullTextSearch: true,
                },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        }),
        'json'
      )
      try {
        // WHEN: each is validated
        const unique = await captureCliCommand('validate', [uniquePath])
        const searchable = await captureCliCommand('validate', [searchablePath])

        // THEN: both are refused, each naming its field and the conflicting option
        expect(unique.exitCode).not.toBe(0)
        const uniqueOutput = `${unique.stdout}\n${unique.stderr}`
        expect(uniqueOutput).toContain('sso_client_secret')
        expect(uniqueOutput).toMatch(/writeOnly[^\n]*unique|unique[^\n]*writeOnly/)

        expect(searchable.exitCode).not.toBe(0)
        const searchableOutput = `${searchable.stdout}\n${searchable.stderr}`
        expect(searchableOutput).toContain('signing_key')
        expect(searchableOutput).toMatch(
          /writeOnly[^\n]*fullTextSearch|fullTextSearch[^\n]*writeOnly/
        )
      } finally {
        await cleanupTempConfigFile(uniquePath)
        await cleanupTempConfigFile(searchablePath)
      }
    }
  )

  test(
    'APP-TABLES-WRITE-ONLY-003: an admin listing or reading a record gets no write-only value, only whether one is stored',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: a hosted app whose client secret is stored and signing key is not
      await startServerWithSchema(hostingApp)
      await executeQuery(insertHostedApp)
      // CONTROL 1: the secret really is on the row
      expect(await storedSecret(executeQuery)).toBe(CLIENT_SECRET)

      // WHEN: an admin lists the apps and reads the one record
      await createAuthenticatedAdmin({ email: 'operator@cloud.example' })
      const list = await request.get('/api/tables/apps/records')
      const single = await request.get('/api/tables/apps/records/1')

      // THEN: the list carries the visible twin (CONTROL 2) and not the secret
      expect(list.status()).toBe(200)
      const listed = (await list.json()).records[0]
      expect(listed.fields.sso_client_id).toBe(CLIENT_ID)
      expect(listed.fields).not.toHaveProperty('sso_client_secret')
      expect(listed.fields).not.toHaveProperty('signing_key')
      expect(await list.text()).not.toContain(CLIENT_SECRET)

      // AND: the list says which secrets are stored, without saying what they are
      expect(listed._writeOnly).toEqual({ sso_client_secret: true, signing_key: false })

      // AND: the single read holds the same line, flat aliases included
      expect(single.status()).toBe(200)
      const read = await single.json()
      expect(read.fields.sso_client_id).toBe(CLIENT_ID)
      expect(read.fields).not.toHaveProperty('sso_client_secret')
      expect(read).not.toHaveProperty('sso_client_secret')
      expect(read._writeOnly).toEqual({ sso_client_secret: true, signing_key: false })
      expect(await single.text()).not.toContain(CLIENT_SECRET)
    }
  )

  test(
    'APP-TABLES-WRITE-ONLY-004: an admin can set and rotate a write-only value, and neither the create nor the update answer echoes it',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: an admin and an empty apps table
      await startServerWithSchema(hostingApp)
      await createAuthenticatedAdmin({ email: 'operator@cloud.example' })

      // WHEN: the admin creates an app with its client and secret
      const created = await request.post('/api/tables/apps/records', {
        data: {
          fields: {
            slug: 'atelier-mercier',
            sso_client_id: CLIENT_ID,
            sso_client_secret: CLIENT_SECRET,
          },
        },
      })

      // THEN: the write lands (CONTROL 1) and the 201 answer carries the twin, not the secret
      expect(created.status()).toBe(201)
      const createdBody = await created.json()
      expect(createdBody.fields.sso_client_id).toBe(CLIENT_ID)
      expect(createdBody.fields).not.toHaveProperty('sso_client_secret')
      expect(await created.text()).not.toContain(CLIENT_SECRET)
      expect(await storedSecret(executeQuery)).toBe(CLIENT_SECRET)

      // WHEN: the admin changes an unrelated field — the classic echo leak
      const renamed = await request.patch(`/api/tables/apps/records/${createdBody.id}`, {
        data: { fields: { slug: 'atelier-mercier-paris' } },
      })

      // THEN: the update answer is rebuilt from the whole row, and still omits the secret
      expect(renamed.status()).toBe(200)
      expect(await renamed.text()).toContain('atelier-mercier-paris')
      expect(await renamed.text()).not.toContain(CLIENT_SECRET)

      // WHEN: the admin rotates the secret
      const rotated = await request.patch(`/api/tables/apps/records/${createdBody.id}`, {
        data: { fields: { sso_client_secret: ROTATED_SECRET } },
      })

      // THEN: the new value is stored and the answer echoes neither value,
      // reporting only that a secret is set
      expect(rotated.status()).toBe(200)
      const rotatedText = await rotated.text()
      expect(rotatedText).not.toContain(ROTATED_SECRET)
      expect(rotatedText).not.toContain(CLIENT_SECRET)
      expect((await rotated.json())._writeOnly).toEqual({
        sso_client_secret: true,
        signing_key: false,
      })
      expect(await storedSecret(executeQuery)).toBe(ROTATED_SECRET)
    }
  )

  test(
    'APP-TABLES-WRITE-ONLY-005: an admin cannot filter, sort or group on a write-only field, so its value cannot be guessed one answer at a time',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: a stored secret and an admin
      await startServerWithSchema(hostingApp)
      await executeQuery(insertHostedApp)
      expect(await storedSecret(executeQuery)).toBe(CLIENT_SECRET)
      await createAuthenticatedAdmin({ email: 'operator@cloud.example' })

      // CONTROL: the same three questions on the visible twin are answered
      const twinFilter = await request.get('/api/tables/apps/records', {
        params: {
          filter: JSON.stringify({
            and: [{ field: 'sso_client_id', operator: 'equals', value: CLIENT_ID }],
          }),
        },
      })
      expect(twinFilter.status()).toBe(200)
      expect((await twinFilter.json()).records).toHaveLength(1)
      expect((await request.get('/api/tables/apps/records?sort=sso_client_id:asc')).status()).toBe(
        200
      )

      // WHEN: the admin filters by a guess of the secret
      const filtered = await request.get('/api/tables/apps/records', {
        params: {
          filter: JSON.stringify({
            and: [{ field: 'sso_client_secret', operator: 'equals', value: CLIENT_SECRET }],
          }),
        },
      })
      // THEN: 404, as for a field that does not exist — a match against no match
      // would confirm the guess
      expect(filtered.status()).toBe(404)

      // AND: sorting on it (an order discloses values row by row) is refused alike
      const sorted = await request.get('/api/tables/apps/records?sort=sso_client_secret:asc')
      expect(sorted.status()).toBe(404)

      // AND: grouping on it (which returns its distinct values outright) too
      const grouped = await request.get('/api/tables/apps/records?groupBy=sso_client_secret')
      expect(grouped.status()).toBe(404)
      expect(await grouped.text()).not.toContain(CLIENT_SECRET)
    }
  )

  test(
    'APP-TABLES-WRITE-ONLY-006: an admin exporting the table gets no write-only column, even when asking for it by name',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: a stored secret and an admin
      await startServerWithSchema(hostingApp)
      await executeQuery(insertHostedApp)
      expect(await storedSecret(executeQuery)).toBe(CLIENT_SECRET)
      await createAuthenticatedAdmin({ email: 'operator@cloud.example' })

      // WHEN: the admin exports the table as CSV
      const exported = await request.get('/api/tables/apps/export')
      expect(exported.status()).toBe(200)
      const csv = await exported.text()
      const [header = ''] = csv.trim().split('\n')

      // THEN: the twin column and its value are there (CONTROL 2)...
      expect(header).toContain('sso_client_id')
      expect(csv).toContain(CLIENT_ID)
      // ...and neither the write-only columns nor the secret are
      expect(header).not.toContain('sso_client_secret')
      expect(header).not.toContain('signing_key')
      expect(csv).not.toContain(CLIENT_SECRET)

      // AND: naming the column in `?fields=` does not bring it back
      const forced = await request.get(
        '/api/tables/apps/export?fields=sso_client_id,sso_client_secret'
      )
      expect(forced.status()).toBe(200)
      const forcedCsv = await forced.text()
      expect(forcedCsv).toContain(CLIENT_ID)
      expect(forcedCsv).not.toContain(CLIENT_SECRET)
    }
  )

  test(
    'APP-TABLES-WRITE-ONLY-007: an admin subscribing to the table in realtime is never sent a write-only field, even when asking for it',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: a stored secret and an admin
      await startServerWithSchema(hostingApp)
      await executeQuery(insertHostedApp)
      expect(await storedSecret(executeQuery)).toBe(CLIENT_SECRET)
      await createAuthenticatedAdmin({ email: 'operator@cloud.example' })

      // WHEN: the admin subscribes, naming both the twin and the secret.
      // The oracle is `X-Subscription-Fields`, the effective column whitelist
      // every broadcast `record` / `oldRecord` is cut to. A bare admin subscribe
      // omits the header when nothing is narrowed, so the request names fields.
      const subscribed = await request.get(
        '/api/tables/apps/subscribe/sse?fields=sso_client_id,sso_client_secret'
      )

      // THEN: the twin is in the whitelist (CONTROL 2) and the secret is not
      expect(subscribed.status()).toBe(200)
      const whitelist = subscribed.headers()['x-subscription-fields'] ?? ''
      expect(whitelist).toContain('sso_client_id')
      expect(whitelist).not.toContain('sso_client_secret')

      // AND: a bare subscribe narrows too — the write-only fields are excluded
      // for every subscriber, so the admin's broadcast is narrowed and says so
      const bare = await request.get('/api/tables/apps/subscribe/sse')
      expect(bare.status()).toBe(200)
      const bareWhitelist = bare.headers()['x-subscription-fields'] ?? ''
      expect(bareWhitelist).toContain('slug')
      expect(bareWhitelist).not.toContain('sso_client_secret')
      expect(bareWhitelist).not.toContain('signing_key')
    }
  )

  test(
    'APP-TABLES-WRITE-ONLY-008: an MCP client holding an admin key lists the table without the write-only value',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: MCP on, a stored secret, and an admin's key
      await startServerWithSchema(hostingApp, { env: { MCP_ENABLED: 'true' } })
      await executeQuery(insertHostedApp)
      expect(await storedSecret(executeQuery)).toBe(CLIENT_SECRET)
      await createAuthenticatedAdmin({ email: 'operator@cloud.example' })
      const adminKey = await createApiKey({ name: 'operator-assistant' })

      // WHEN: the assistant lists the apps
      await mcpClient.connect('http', asApiKey(adminKey.key))
      const result = await mcpClient.callTool('cloud_apps_list', { limit: 10 })
      const text = result.content
        .filter((c) => c.type === 'text')
        .map((c) => c.text)
        .join('')

      // THEN: the twin is listed (CONTROL 2) and the secret is not
      expect(text).toContain(CLIENT_ID)
      expect(text).not.toContain(CLIENT_SECRET)
      expect(text).not.toContain('"sso_client_secret":"')
    }
  )

  test(
    'APP-TABLES-WRITE-ONLY-009: the operator console shows whether a write-only value is set, never the value',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, startServerWithSchema, executeQuery, signIn }) => {
      // GIVEN: a stored secret, an empty signing key, and a signed-in operator
      const operator = {
        email: 'operator@cloud.example',
        password: 'OperatorPass123!',
        name: 'Cloud Operator',
      }
      await startServerWithSchema(hostingApp, { adminBootstrap: operator })
      await executeQuery(insertHostedApp)
      expect(await storedSecret(executeQuery)).toBe(CLIENT_SECRET)
      await signIn({ email: operator.email, password: operator.password })

      // WHEN: the operator opens the apps list, which the console draws as
      // items: each is titled by the slug, the client id and the secret beneath
      await page.goto('/_admin/records/apps')
      const item = consoleAppItem(page)

      // THEN: the item shows its visible client id (CONTROL 2)...
      await expect(item).toBeVisible()
      // ...the secret's value says it is set...
      await expect(item.getByText('Set', { exact: true })).toBeVisible()
      // ...and the value is nowhere in the page
      expect(await page.content()).not.toContain(CLIENT_SECRET)

      // WHEN: the operator opens the record
      await openTargetOf(item).click()
      const drawer = page.getByRole('dialog').and(page.locator('[data-slot="sheet-content"]'))

      // THEN: the drawer says the secret is set, the empty key that it is not,
      // and shows no value
      await expect(drawer).toBeVisible()
      await expect(drawer.getByRole('textbox', { name: 'Sso client id' })).toHaveValue(CLIENT_ID)
      await expect(drawer.getByText('Set', { exact: true })).toBeVisible()
      await expect(drawer.getByText('Not set', { exact: true })).toBeVisible()
      expect(await page.content()).not.toContain(CLIENT_SECRET)
    }
  )

  test(
    'APP-TABLES-WRITE-ONLY-010: the record history names a change to a write-only field without recording either value',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: an admin who creates an app and then rotates its secret
      await startServerWithSchema(hostingApp)
      await createAuthenticatedAdmin({ email: 'operator@cloud.example' })
      const created = await request.post('/api/tables/apps/records', {
        data: {
          fields: {
            slug: 'atelier-mercier',
            sso_client_id: CLIENT_ID,
            sso_client_secret: CLIENT_SECRET,
          },
        },
      })
      expect(created.status()).toBe(201)
      const { id } = await created.json()
      const rotated = await request.patch(`/api/tables/apps/records/${id}`, {
        data: { fields: { sso_client_secret: ROTATED_SECRET, slug: 'atelier-mercier-paris' } },
      })
      expect(rotated.status()).toBe(200)
      expect(await storedSecret(executeQuery)).toBe(ROTATED_SECRET)

      // WHEN: the admin reads the record's history
      const history = await request.get(`/api/tables/1/records/${id}/history`)

      // THEN: the history lists the creation and the rotation, naming the field that changed
      expect(history.status()).toBe(200)
      const entries = (await history.json()).history as Array<{
        action: string
        changes: Record<string, unknown>
      }>
      expect(entries.map((entry) => entry.action)).toEqual(['create', 'update'])
      expect(JSON.stringify(entries[1]?.changes)).toContain('sso_client_secret')

      // AND: neither value is in the answer, where the slug the same change
      // renamed is (control)...
      const historyText = await history.text()
      expect(historyText).toContain('atelier-mercier-paris')
      expect(historyText).not.toContain(CLIENT_SECRET)
      expect(historyText).not.toContain(ROTATED_SECRET)

      // ...nor stored in the activity log, where any later reader would find it
      const logged = await executeQuery(
        `SELECT changes::text AS changes FROM system.activity_logs WHERE table_name = 'apps' AND record_id = '${id}'`
      )
      expect(logged.rowCount).toBe(2)
      const loggedText = JSON.stringify(logged.rows)
      expect(loggedText).not.toContain(CLIENT_SECRET)
      expect(loggedText).not.toContain(ROTATED_SECRET)
    }
  )

  test(
    'APP-TABLES-WRITE-ONLY-011: an automation reads a write-only value and sends it on, and the run history never stores it',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, webhook }) => {
      // GIVEN: an automation that reads an app's client secret and hands it to
      // the app's machine — the one road the value is meant to take
      await startServerWithSchema({
        ...hostingApp,
        automations: [
          {
            name: 'hand-over-sign-in-client',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'readApp',
                type: 'record',
                operator: 'list',
                props: {
                  table: 'apps',
                  fields: ['slug', 'sso_client_id', 'sso_client_secret'],
                  limit: 1,
                },
              },
              {
                name: 'sendToNode',
                type: 'http',
                operator: 'request',
                props: {
                  url: webhook.getEndpointUrl(),
                  method: 'POST',
                  body: {
                    app: '{{readApp.record.slug}}',
                    clientId: '{{readApp.record.sso_client_id}}',
                    clientSecret: '{{readApp.record.sso_client_secret}}',
                  },
                },
              },
            ],
          },
        ],
      })
      await executeQuery(insertHostedApp)
      expect(await storedSecret(executeQuery)).toBe(CLIENT_SECRET)

      // WHEN: the automation runs
      const triggered = await request.post('/api/automations/hand-over-sign-in-client/webhook', {
        data: {},
      })
      expect(triggered.status()).toBe(200)

      // THEN: the machine received the real secret — automations read write-only fields
      const delivered = await webhook.waitForWebhook()
      expect(delivered.rawBody).toContain(CLIENT_SECRET)
      expect(delivered.rawBody).toContain(CLIENT_ID)

      // AND: the run and its steps, which operators read in the console, hold no copy.
      // CONTROL: the read step's recorded output does carry the visible twin, so
      // the steps were persisted and the absence is a redaction.
      const run = await getLatestRunByName(executeQuery, 'hand-over-sign-in-client')
      const steps = await findRunSteps(executeQuery, run.id)
      expect(steps).toHaveLength(2)
      expect(JSON.stringify(steps[0]?.output)).toContain(CLIENT_ID)
      expect(JSON.stringify({ run, steps })).not.toContain(CLIENT_SECRET)
    }
  )

  test(
    'APP-TABLES-WRITE-ONLY-012: a table webhook announcing a change leaves the write-only value out of its payload',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin, webhook }) => {
      // GIVEN: the apps table notifies an outside endpoint of every new app
      await startServerWithSchema({
        ...hostingApp,
        tables: [
          {
            ...appsTable,
            webhooks: [
              {
                name: 'notify-billing',
                url: webhook.getEndpointUrl(),
                events: ['create' as const],
                enabled: true,
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin({ email: 'operator@cloud.example' })

      // WHEN: an admin creates an app with its secret
      const created = await request.post('/api/tables/apps/records', {
        data: {
          fields: {
            slug: 'atelier-mercier',
            sso_client_id: CLIENT_ID,
            sso_client_secret: CLIENT_SECRET,
          },
        },
      })
      expect(created.status()).toBe(201)
      expect(await storedSecret(executeQuery)).toBe(CLIENT_SECRET)

      // THEN: the endpoint is told about the app and its client id (CONTROL 2)...
      const payload = await webhook.waitForWebhook()
      expect(payload.rawBody).toContain(CLIENT_ID)
      // ...and never about the secret, which leaves the server only by an automation
      expect(payload.rawBody).not.toContain(CLIENT_SECRET)
    }
  )

  test(
    'APP-TABLES-WRITE-ONLY-013: a seed file sets a write-only value, and the seed command never prints it',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: an app with a write-only secret and a seed file giving it a value
      // WHEN: `sovrium seed` runs
      // THEN: the secret is stored and the command output never carries it
      await expectSeedSetsWriteOnlyValueSilently()
    }
  )

  test(
    'APP-TABLES-WRITE-ONLY-014: a page of an app with no auth draws neither a record binding nor a list row with the write-only value',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the apps table in an app with NO auth block — the full-access
      // model — and two pages reading it: a record page binding one row to
      // `$record.*`, and a list drawing every row
      await startServerWithSchema(publicPagesApp)
      await executeQuery(insertHostedApp)
      expect(await storedSecret(executeQuery)).toBe(CLIENT_SECRET)

      // WHEN: a visitor opens the record page
      await page.goto('/apps/atelier-mercier')

      // THEN: the visible twin is drawn (CONTROL 2: the binding resolved)...
      await expect(page.getByTestId('client-id')).toHaveText(`id:${CLIENT_ID}`)
      // ...and the secret's token resolves to nothing, anywhere in the page
      await expect(page.getByTestId('client-secret')).not.toContainText('cs_live_')
      expect(await page.content()).not.toContain(CLIENT_SECRET)

      // WHEN: the visitor opens the list
      await page.goto('/apps')

      // THEN: the row is drawn with its visible twin, never with the secret
      await expect(page.getByTestId('apps-list')).toContainText(CLIENT_ID)
      expect(await page.content()).not.toContain(CLIENT_SECRET)
    }
  )

  test(
    'APP-TABLES-WRITE-ONLY-015: a view cannot group or sort on a write-only field, and a form cannot offer it as a choice',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      // GIVEN: a view grouping on the secret, a view sorting on it, and a form
      // offering it as a choice
      // WHEN: each is validated
      // THEN: each is refused, naming the write-only field and what reads it
      await expectViewsAndFormsRefuseWriteOnly()
    }
  )

  test(
    'APP-TABLES-WRITE-ONLY-016: a webhook answer and a loop step never carry a write-only value a record step read',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a webhook automation that reads the app twice — once at the top
      // level, once inside a loop — and answers its caller with what it read.
      // Whoever holds the webhook's URL reads that answer, and the loop's own
      // output gathers the record its item read.
      await startServerWithSchema({
        ...hostingApp,
        automations: [
          {
            name: 'answer-with-the-app',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              readAppStep('readApp'),
              {
                name: 'eachItem',
                type: 'loop',
                operator: 'each',
                props: { items: '{{trigger.data.items}}', actions: [readAppStep('readInLoop')] },
              },
              {
                name: 'answer',
                type: 'webhook',
                operator: 'response',
                props: {
                  status: 200,
                  body: {
                    clientId: '{{readApp.record.sso_client_id}}',
                    clientSecret: '{{readApp.record.sso_client_secret}}',
                  },
                },
              },
            ],
          },
        ],
      })
      await executeQuery(insertHostedApp)
      expect(await storedSecret(executeQuery)).toBe(CLIENT_SECRET)

      // WHEN: the webhook is called
      const answered = await request.post('/api/automations/answer-with-the-app/webhook', {
        data: { items: ['one'] },
      })

      // THEN: the answer carries the visible twin (CONTROL: the step templated
      // what it read) and never the secret
      expect(answered.status()).toBe(200)
      const answer = await answered.text()
      expect(answer).toContain(CLIENT_ID)
      expect(answer).not.toContain(CLIENT_SECRET)

      // AND: the run history — the loop's own output included — keeps no copy.
      // CONTROL: the loop's recorded output names the visible twin, so it was
      // persisted with the record it gathered.
      const run = await getLatestRunByName(executeQuery, 'answer-with-the-app')
      const steps = await findRunSteps(executeQuery, run.id)
      const loop = steps.find((step) => step.actionName === 'eachItem')
      expect(JSON.stringify(loop?.output)).toContain(CLIENT_ID)
      expect(JSON.stringify({ run, steps })).not.toContain(CLIENT_SECRET)
    }
  )

  test(
    'APP-TABLES-WRITE-ONLY-017: an automation a member started by hand calls another, and neither reads the write-only value for her',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      webhook,
    }) => {
      // GIVEN: a child automation that reads an app's secret and returns it,
      // called by a parent a member starts by hand and by a parent a webhook
      // starts. A hand-started run reads as the person who started it, so the
      // write-only value is absent from what it reads — and from what any
      // automation it calls reads on its behalf. A run nobody started reads it,
      // through a call too, and its history masks it like any value it read.
      await startServerWithSchema({
        ...hostingApp,
        automations: tokenRelayAutomations(webhook.getEndpointUrl()),
      })
      await executeQuery(insertHostedApp)
      expect(await storedSecret(executeQuery)).toBe(CLIENT_SECRET)

      // WHEN: the webhook starts the parent nobody started by hand
      const pushed = await request.post('/api/automations/push-app-token/webhook', { data: {} })
      expect(pushed.status()).toBe(200)

      // THEN: the child it called read the secret, and the app's machine received
      // it — a run nobody started reads write-only values, through a call too
      const delivered = await webhook.waitForWebhook((p) => p.rawBody.includes(CLIENT_ID))
      expect(delivered.rawBody).toContain(CLIENT_SECRET)

      // AND: the parent's run history keeps no copy of what the child returned.
      // CONTROL: the call step's recorded output names the visible twin, so it
      // was persisted with the child's answer and the absence is a mask.
      const pushRun = await getLatestRunByName(executeQuery, 'push-app-token')
      const pushSteps = await findRunSteps(executeQuery, pushRun.id)
      const call = pushSteps.find((step) => step.actionName === 'askChild')
      expect(JSON.stringify(call?.output)).toContain(CLIENT_ID)
      expect(JSON.stringify({ pushRun, pushSteps })).not.toContain(CLIENT_SECRET)

      // WHEN: a member starts the other parent by hand
      await createAuthenticatedMember({ email: 'lea@atelier-mercier.example' })
      const started = await request.post('/api/automations/show-app-token/trigger', { data: {} })
      expect(started.ok(), await started.text()).toBe(true)

      // THEN: the answer she reads carries what the child returned — the visible
      // twin (CONTROL 2: the call ran and its result reached her) — and no secret
      const answer = (await started.json()) as {
        readonly status: string
        readonly output?: {
          readonly result?: { readonly clientId?: string; readonly token?: string }
        }
      }
      expect(answer.status).toBe('completed')
      expect(answer.output?.result?.clientId).toBe(CLIENT_ID)
      expect(answer.output?.result?.token ?? '').not.toContain('cs_live_')
      expect(JSON.stringify(answer)).not.toContain(CLIENT_SECRET)

      // AND: the child's run, called on her behalf, never read it: its return
      // step was handed the visible twin and no secret, so the history of
      // either run holds no copy either
      const child = await getLatestRunByName(executeQuery, 'read-app-token')
      const childSteps = await findRunSteps(executeQuery, child.id)
      expect(JSON.stringify(childSteps)).toContain(CLIENT_ID)
      const parent = await getLatestRunByName(executeQuery, 'show-app-token')
      const parentSteps = await findRunSteps(executeQuery, parent.id)
      expect(JSON.stringify({ child, childSteps, parent, parentSteps })).not.toContain(
        CLIENT_SECRET
      )
    }
  )

  test(
    'APP-TABLES-WRITE-ONLY-018: a webhook answering an API-key caller carries the write-only value its trigger names with Cache-Control no-store, and the mask without the option',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: a control plane a fleet node pulls its app's environment from,
      // twice over — one endpoint whose trigger names the client secret in
      // revealWriteOnly, and its twin that names nothing — and the node's own
      // account with its API key
      await startServerWithSchema(fleetControlPlane, {
        env: { FLEET_PULL_TOKEN: FLEET_PULL_TOKEN },
      })
      await executeQuery(insertHostedApp)
      expect(await storedSecret(executeQuery)).toBe(CLIENT_SECRET)
      await createAuthenticatedAdmin({ email: 'fleet-01@cloud.example' })
      const nodeKey = (await createApiKey({ name: 'fleet-01' })).key

      // WHEN: the node pulls each endpoint with its key and no cookie
      const revealed = await pullAsMachine(page, 'node-desired-state', { 'x-api-key': nodeKey })
      const unrevealed = await pullAsMachine(page, 'node-desired-state-unrevealed', {
        'x-api-key': nodeKey,
      })

      // THEN: the endpoint naming the field hands the node the real secret,
      // beside its visible twin
      expect(revealed.status, revealed.text).toBe(200)
      expect(revealed.env['SOVRIUM_PLATFORM_SSO_CLIENT_ID']).toBe(CLIENT_ID)
      expect(revealed.env['SOVRIUM_PLATFORM_SSO_CLIENT_SECRET']).toBe(CLIENT_SECRET)

      // AND: an answer carrying the secret tells every cache on the way not to
      // keep it — a shared cache would otherwise hand it to the next GET of
      // the URL, whoever sends it
      expect(revealed.cacheControl).toContain('no-store')

      // AND: the same answer without the option still carries the mask
      // (CONTROL: the twin arrives, so the answer was built from the record)
      expect(unrevealed.status, unrevealed.text).toBe(200)
      expect(unrevealed.env['SOVRIUM_PLATFORM_SSO_CLIENT_ID']).toBe(CLIENT_ID)
      expect(unrevealed.env['SOVRIUM_PLATFORM_SSO_CLIENT_SECRET']).toBe('***')
      expect(unrevealed.text).not.toContain(CLIENT_SECRET)
    }
  )

  test(
    'APP-TABLES-WRITE-ONLY-019: a write-only field the trigger does not name stays masked in that same answer, behind a shared bearer token',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an endpoint guarded by a shared bearer token whose answer hands
      // over both write-only values of the app, its trigger naming only the
      // client secret
      await startServerWithSchema(fleetControlPlane, {
        env: { FLEET_PULL_TOKEN: FLEET_PULL_TOKEN },
      })
      await executeQuery(insertHostedAppWithSigningKey)
      expect(await storedSecret(executeQuery)).toBe(CLIENT_SECRET)
      const stored = await executeQuery('SELECT signing_key FROM apps WHERE id = 1')
      expect(stored.rows[0]?.signing_key).toBe(SIGNING_KEY)

      // WHEN: the node pulls it with the token
      const answer = await pullAsMachine(page, 'node-env-by-token', {
        Authorization: `Bearer ${FLEET_PULL_TOKEN}`,
      })

      // THEN: the named field arrives as stored
      expect(answer.status, answer.text).toBe(200)
      expect(answer.env['SOVRIUM_PLATFORM_SSO_CLIENT_ID']).toBe(CLIENT_ID)
      expect(answer.env['SOVRIUM_PLATFORM_SSO_CLIENT_SECRET']).toBe(CLIENT_SECRET)

      // AND: the field it does not name, read by the same step, stays masked
      expect(answer.env['SOVRIUM_SIGNING_KEY']).toBe('***')
      expect(answer.text).not.toContain(SIGNING_KEY)
    }
  )

  test(
    'APP-TABLES-WRITE-ONLY-020: the run history of a run whose answer carried the value stores neither value',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: the revealing endpoint and the node's key
      await startServerWithSchema(fleetControlPlane, {
        env: { FLEET_PULL_TOKEN: FLEET_PULL_TOKEN },
      })
      await executeQuery(insertHostedAppWithSigningKey)
      expect(await storedSecret(executeQuery)).toBe(CLIENT_SECRET)
      await createAuthenticatedAdmin({ email: 'fleet-01@cloud.example' })
      const nodeKey = (await createApiKey({ name: 'fleet-01' })).key

      // WHEN: the node pulls its environment, and receives the secret
      const answer = await pullAsMachine(page, 'node-desired-state', { 'x-api-key': nodeKey })
      expect(answer.env['SOVRIUM_PLATFORM_SSO_CLIENT_SECRET']).toBe(CLIENT_SECRET)

      // THEN: the run and every step of it — the read, and the answer step
      // that carried the value out — hold no copy of either write-only value.
      // CONTROL: the read step's recorded output names the visible twin, and
      // the answer step was recorded, so the history is there and masked.
      const run = await getLatestRunByName(executeQuery, 'node-desired-state')
      const steps = await findRunSteps(executeQuery, run.id)
      const read = steps.find((step) => step.actionName === 'readApp')
      expect(JSON.stringify(read?.output)).toContain(CLIENT_ID)
      expect(steps.some((step) => step.actionName === 'answer')).toBe(true)
      const history = JSON.stringify({ run, steps })
      expect(history).not.toContain(CLIENT_SECRET)
      expect(history).not.toContain(SIGNING_KEY)
    }
  )

  test(
    'APP-TABLES-WRITE-ONLY-021: a person signed in with a session cookie calling that webhook is answered with the mask, where the API-key caller gets the value',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: the revealing endpoint, and an operator who holds the role it
      // requires, signed in to the browser, with an API key of her own
      await startServerWithSchema(fleetControlPlane, {
        env: { FLEET_PULL_TOKEN: FLEET_PULL_TOKEN },
      })
      await executeQuery(insertHostedApp)
      expect(await storedSecret(executeQuery)).toBe(CLIENT_SECRET)
      await createAuthenticatedAdmin({ email: 'camille@cloud.example' })
      const key = (await createApiKey({ name: 'camille-fleet-tooling' })).key

      // WHEN: the same account calls the endpoint as a machine, with the key
      const asMachine = await pullAsMachine(page, 'node-desired-state', { 'x-api-key': key })

      // THEN: the machine call receives the secret (CONTROL: the option works)
      expect(asMachine.env['SOVRIUM_PLATFORM_SSO_CLIENT_SECRET']).toBe(CLIENT_SECRET)

      // WHEN: she opens the same URL through her browser session
      const asPerson = await pullAsPerson(request, 'node-desired-state')

      // THEN: the endpoint admits her, answers the visible twin, and masks the
      // secret — the value is for a machine, never for a screen
      expect(asPerson.status, asPerson.text).toBe(200)
      expect(asPerson.env['SOVRIUM_PLATFORM_SSO_CLIENT_ID']).toBe(CLIENT_ID)
      expect(asPerson.env['SOVRIUM_PLATFORM_SSO_CLIENT_SECRET']).toBe('***')
      expect(asPerson.text).not.toContain(CLIENT_SECRET)

      // WHEN: she sends her key from the browser too, beside her cookie
      const asPersonWithKey = await pullAsPerson(request, 'node-desired-state', {
        'x-api-key': key,
      })

      // THEN: a request carrying a session cookie is a person's, key or not
      expect(asPersonWithKey.status, asPersonWithKey.text).toBe(200)
      expect(asPersonWithKey.env['SOVRIUM_PLATFORM_SSO_CLIENT_ID']).toBe(CLIENT_ID)
      expect(asPersonWithKey.env['SOVRIUM_PLATFORM_SSO_CLIENT_SECRET']).toBe('***')
      expect(asPersonWithKey.text).not.toContain(CLIENT_SECRET)
    }
  )

  test(
    'APP-TABLES-WRITE-ONLY-022: a manual run of the same automation stays blind to the value, whatever its webhook trigger names',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: the revealing endpoint, which also has a manual trigger an
      // operator presses to preview the node's environment
      await startServerWithSchema(fleetControlPlane, {
        env: { FLEET_PULL_TOKEN: FLEET_PULL_TOKEN },
      })
      await executeQuery(insertHostedApp)
      expect(await storedSecret(executeQuery)).toBe(CLIENT_SECRET)
      await createAuthenticatedAdmin({ email: 'camille@cloud.example' })
      const nodeKey = (await createApiKey({ name: 'fleet-01' })).key

      // WHEN: the node pulls the environment through the webhook
      const pulled = await pullAsMachine(page, 'node-desired-state', { 'x-api-key': nodeKey })

      // THEN: it receives the secret (CONTROL: the option is in force here)
      expect(pulled.env['SOVRIUM_PLATFORM_SSO_CLIENT_SECRET']).toBe(CLIENT_SECRET)

      // WHEN: the operator runs the same automation by hand
      const started = await request.post('/api/automations/node-desired-state/trigger', {
        data: {},
      })

      // THEN: the run reads as her, so its answer carries the visible twin and
      // no secret — the webhook's option does not reach a hand-started run
      expect(started.ok(), await started.text()).toBe(true)
      const answer = await started.text()
      expect(answer).toContain(CLIENT_ID)
      expect(answer).not.toContain(CLIENT_SECRET)

      // AND: neither does its run history (CONTROL: its read step recorded
      // the visible twin)
      const manualRun = await getLatestRunByName(executeQuery, 'node-desired-state')
      const manualSteps = await findRunSteps(executeQuery, manualRun.id)
      const read = manualSteps.find((step) => step.actionName === 'readApp')
      expect(JSON.stringify(read?.output)).toContain(CLIENT_ID)
      expect(JSON.stringify({ manualRun, manualSteps })).not.toContain(CLIENT_SECRET)
    }
  )

  test(
    'APP-TABLES-WRITE-ONLY-023: a value a called automation returns stays masked in that answer, even from a named field',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: two hosted apps, and an endpoint naming the client secret that
      // reads its own app and relays what a called automation read from the
      // neighbouring one — the same field, a different value
      await startServerWithSchema(fleetControlPlane, {
        env: { FLEET_PULL_TOKEN: FLEET_PULL_TOKEN },
      })
      await executeQuery(insertHostedApp)
      await executeQuery(insertNeighbourApp)
      expect(await storedSecret(executeQuery)).toBe(CLIENT_SECRET)
      await createAuthenticatedAdmin({ email: 'fleet-01@cloud.example' })
      const nodeKey = (await createApiKey({ name: 'fleet-01' })).key

      // WHEN: the node pulls it
      const answer = await pullAsMachine(page, 'node-env-with-neighbour', {
        'x-api-key': nodeKey,
      })

      // THEN: the value the run's own step read arrives
      expect(answer.status, answer.text).toBe(200)
      expect(answer.env['SOVRIUM_PLATFORM_SSO_CLIENT_SECRET']).toBe(CLIENT_SECRET)

      // AND: the called automation ran and answered (CONTROL: its visible twin
      // is relayed), but the secret it returned stays masked
      expect(answer.env['NEIGHBOUR_CLIENT_ID']).toBe(NEIGHBOUR_CLIENT_ID)
      expect(answer.env['NEIGHBOUR_CLIENT_SECRET']).toBe('***')
      expect(answer.text).not.toContain(NEIGHBOUR_SECRET)
    }
  )

  test(
    'APP-TABLES-WRITE-ONLY-024: revealWriteOnly is refused on a webhook that does not authenticate a machine or requires the role every sign-up receives, and accepted on one that does',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      // GIVEN: one endpoint naming the client secret, under nine auth setups
      // WHEN: each config is validated
      // THEN: no auth, a session without a role or requiring the role every
      // sign-up receives, hmac, basic and an immediate answer are refused,
      // naming the option; a session with a role, bearer and apiKey validate
      await expectRevealOnlyForMachineAuth()
    }
  )

  test(
    'APP-TABLES-WRITE-ONLY-025: revealWriteOnly naming an unknown table or field, a field that is not write-only, or no table is refused, naming the entry',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      // GIVEN: one machine endpoint whose list names something different each time
      // WHEN: each config is validated
      // THEN: each misnamed entry is refused with the entry in the report, and
      // a list of two write-only fields of the table validates
      await expectRevealNamesWriteOnlyFieldsOnly()
    }
  )

  test(
    'APP-TABLES-WRITE-ONLY-026: a revealing webhook requiring a non-admin role acts as the system for its key alone, and as the person for her cookie, key or not, so a row rule she does not satisfy still refuses her',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      adminCreateUser,
      createApiKey,
      signIn,
      signOut,
    }) => {
      // GIVEN: the fleet control plane, whose apps table lets a non-admin read
      // only the apps it owns, and a hosted app owned by no one
      await startServerWithSchema(fleetControlPlane, {
        env: { FLEET_PULL_TOKEN: FLEET_PULL_TOKEN },
      })
      await executeQuery(insertHostedApp)
      expect(await storedSecret(executeQuery)).toBe(CLIENT_SECRET)
      await createAuthenticatedAdmin({ email: 'camille@cloud.example' })

      // WHEN: the node's own account pulls the endpoint requiring its role —
      // with its key alone, through its cookie, and through both
      // THEN: only the key alone reads the app and receives the secret; with
      // a cookie, or without the option, the row rule refuses the node the app
      await expectRevealingRunActsAsSystemOnlyForAKeyAlone(page, {
        request,
        signIn,
        signOut,
        adminCreateUser,
        createApiKey,
      })
    }
  )

  // ==========================================================================
  // Encrypted at rest (-027 to -037)
  // ==========================================================================

  test(
    'APP-TABLES-WRITE-ONLY-027: an encrypted value written through a create, an update, a batch or an upsert is stored as an envelope, never as plaintext',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: a control plane whose variable values are encrypted, and its operator
      await startServerWithSchema(vaultApp(true), vaultEnv(VAULT_KEY))
      await createAuthenticatedAdmin({ email: 'operator@cloud.example' })

      // WHEN: the operator stores one value by create, rotates it by update,
      // stores two more by batch, and a fourth by upsert
      const created = await request.post('/api/tables/app_env/records', {
        data: { fields: { name: 'DATABASE_URL', secret_value: VAULT_SECRET } },
      })
      expect(created.status()).toBe(201)
      const { id } = (await created.json()) as { id: string | number }
      const rotated = await request.patch(`/api/tables/app_env/records/${String(id)}`, {
        data: { fields: { secret_value: ROTATED_VAULT_SECRET } },
      })
      expect(rotated.status()).toBe(200)
      const batch = await request.post('/api/tables/app_env/records/batch', {
        data: {
          records: [
            { fields: { name: 'AUTH_SECRET', secret_value: 'auth-Zr8Kq2Wv5Np1Lx7' } },
            { fields: { name: 'SMTP_PASS', secret_value: 'smtp-Hc3Ty6Bm9Qd2Fs4' } },
          ],
        },
      })
      expect(batch.status()).toBe(201)
      const upserted = await request.post('/api/tables/app_env/records/upsert', {
        data: {
          records: [{ fields: { name: 'SSO_SECRET', secret_value: 'sso-Pw4Xn7Jk1Rv8Gm2' } }],
          fieldsToMergeOn: ['name'],
        },
      })
      expect(upserted.status()).toBeLessThan(300)

      // THEN: every stored value is an envelope
      const stored = await rawVaultValues(executeQuery)
      expect(stored).toHaveLength(4)
      for (const value of stored) expect(value).toMatch(ENVELOPE)

      // AND: no plaintext is in the column, the rotated value's or any other
      const column = JSON.stringify(stored)
      for (const plaintext of [
        VAULT_SECRET,
        ROTATED_VAULT_SECRET,
        'auth-Zr8Kq2Wv5Np1Lx7',
        'smtp-Hc3Ty6Bm9Qd2Fs4',
        'sso-Pw4Xn7Jk1Rv8Gm2',
      ]) {
        expect(column).not.toContain(plaintext)
      }
    }
  )

  test(
    'APP-TABLES-WRITE-ONLY-028: an encrypted value written through an MCP tool, an automation or a seed file is stored as an envelope, never as plaintext',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      test.setTimeout(120_000)
      // GIVEN: the control plane with MCP on, and an automation that
      // stores the variable a webhook hands it
      await startServerWithSchema(
        {
          ...vaultApp(true),
          automations: [
            pullVaultVariable,
            {
              name: 'store-variable',
              trigger: { type: 'webhook' as const, method: 'POST' as const },
              actions: [
                {
                  name: 'store',
                  type: 'record',
                  operator: 'create',
                  props: {
                    table: 'app_env',
                    data: {
                      name: '{{trigger.data.body.name}}',
                      secret_value: '{{trigger.data.body.value}}',
                    },
                  },
                },
              ],
            },
          ],
        },
        vaultEnv(VAULT_KEY, { MCP_ENABLED: 'true' })
      )
      await createAuthenticatedAdmin({ email: 'operator@cloud.example' })
      const adminKey = await createApiKey({ name: 'operator-assistant' })

      // WHEN: an assistant stores one value through MCP, and the automation another
      await mcpClient.connect('http', asApiKey(adminKey.key))
      const tool = await mcpClient.callTool('cloud_app_env_create', {
        name: 'DATABASE_URL',
        secret_value: VAULT_SECRET,
      })
      expect(tool.isError).not.toBe(true)
      const triggered = await request.post('/api/automations/store-variable/webhook', {
        data: { name: 'AUTH_SECRET', value: 'auth-Zr8Kq2Wv5Np1Lx7' },
      })
      expect(triggered.status()).toBe(200)

      // THEN: both are stored as envelopes, and neither as plaintext
      const stored = await rawVaultValues(executeQuery)
      expect(stored).toHaveLength(2)
      for (const value of stored) expect(value).toMatch(ENVELOPE)
      expect(JSON.stringify(stored)).not.toContain(VAULT_SECRET)
      expect(JSON.stringify(stored)).not.toContain('auth-Zr8Kq2Wv5Np1Lx7')

      // GIVEN: the same table in a project on disk, with a seed file giving it a value
      const dir = await mkdtemp(join(tmpdir(), 'sovrium-encrypted-seed-'))
      try {
        const configPath = join(dir, 'app.json')
        await writeFile(
          configPath,
          JSON.stringify({ name: 'cloud', tables: [vaultTable(true)] }),
          'utf-8'
        )
        await mkdir(join(dir, 'seed'), { recursive: true })
        await writeFile(
          join(dir, 'seed', 'app_env.yaml'),
          `records:\n  - key: database-url\n    fields:\n      name: DATABASE_URL\n      secret_value: "${VAULT_SECRET}"\n`,
          'utf-8'
        )
        const dataDir = join(dir, '.sovrium')
        await mkdir(dataDir, { recursive: true })
        const dbPath = join(dataDir, 'database.db')

        // WHEN: the seed runs
        const seeded = await captureCliCommand('seed', [configPath], {
          env: {
            DATABASE_URL: `file:${dbPath}`,
            SOVRIUM_DATA_DIR: dataDir,
            SOVRIUM_ENCRYPTION_KEY: VAULT_KEY,
            AUTH_SECRET: 'spec-auth-secret-at-least-16-chars',
          },
        })

        // THEN: the seeded value is an envelope, and the command never prints the value
        expect(seeded.exitCode, `${seeded.stdout}\n${seeded.stderr}`).toBe(0)
        const row = await new SqliteTestManager(dbPath).executeQuery(
          "SELECT secret_value FROM app_env WHERE name = 'DATABASE_URL'"
        )
        expect(String(row.rows[0]?.secret_value)).toMatch(ENVELOPE)
        expect(`${seeded.stdout}\n${seeded.stderr}`).not.toContain(VAULT_SECRET)
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'APP-TABLES-WRITE-ONLY-029: a run acting as the system reads an encrypted value as its plaintext, while the records API and MCP answer neither the value nor its envelope',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: one encrypted value, stored by the operator
      await startServerWithSchema(vaultApp(true), vaultEnv(VAULT_KEY, { MCP_ENABLED: 'true' }))
      await createAuthenticatedAdmin({ email: 'operator@cloud.example' })
      const created = await request.post('/api/tables/app_env/records', {
        data: { fields: { name: 'DATABASE_URL', secret_value: VAULT_SECRET } },
      })
      expect(created.status()).toBe(201)
      const [stored] = await rawVaultValues(executeQuery)
      expect(stored).toMatch(ENVELOPE)

      // WHEN: the node pulls the variable from the revealing endpoint
      const pulled = await pullVariable(page)

      // THEN: it receives the plaintext, decrypted for the system run
      expect(pulled.status, pulled.text).toBe(200)
      expect(JSON.parse(pulled.text)).toEqual({ name: 'DATABASE_URL', value: VAULT_SECRET })

      // WHEN: the operator lists the table through the records API
      const listed = await request.get('/api/tables/app_env/records')

      // THEN: the row reports a value is set, and carries neither it nor its envelope
      expect(listed.status()).toBe(200)
      const listedText = await listed.text()
      expect(listedText).toContain('DATABASE_URL')
      expect(listedText).toContain('"secret_value":true')
      expect(listedText).not.toContain(VAULT_SECRET)
      expect(listedText).not.toContain('sovenc:')

      // AND: an assistant listing the table through MCP reads neither
      const key = await createApiKey({ name: 'operator-assistant' })
      await mcpClient.connect('http', asApiKey(key.key))
      const tool = await mcpClient.callTool('cloud_app_env_list', { limit: 10 })
      const toolText = tool.content
        .filter((c) => c.type === 'text')
        .map((c) => c.text)
        .join('')
      expect(toolText).toContain('DATABASE_URL')
      expect(toolText).not.toContain(VAULT_SECRET)
      expect(toolText).not.toContain('sovenc:')
    }
  )

  test(
    'APP-TABLES-WRITE-ONLY-030: a value read with the wrong key, with a tampered tag, or moved to another field fails with a 5xx naming no value, and is never answered empty',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: one encrypted value, which the node pulls as plaintext (THE CONTROL)
      await startServerWithSchema(vaultApp(true), vaultEnv(VAULT_KEY))
      await createAuthenticatedAdmin({ email: 'operator@cloud.example' })
      const created = await request.post('/api/tables/app_env/records', {
        data: { fields: { name: 'DATABASE_URL', secret_value: VAULT_SECRET } },
      })
      expect(created.status()).toBe(201)
      expect((await pullVariable(page)).text).toContain(VAULT_SECRET)
      const [envelope] = await rawVaultValues(executeQuery)
      expect(envelope).toMatch(ENVELOPE)

      /** The failed answer: a 5xx naming the field, never the value, its envelope or an empty value. */
      const expectFailedRead = async (): Promise<void> => {
        const pulled = await pullVariable(page)
        expect(pulled.status, pulled.text).toBeGreaterThanOrEqual(500)
        expect(pulled.text).not.toContain(VAULT_SECRET)
        expect(pulled.text).not.toContain('sovenc:')
        expect(pulled.text).not.toContain('"value":""')
      }

      // WHEN: the instance restarts on the same database with another key
      await startServerWithSchema(vaultApp(true), vaultEnv(OTHER_KEY))
      // THEN: the read fails
      await expectFailedRead()

      // WHEN: the right key is back, and one character of the envelope's tag is changed
      await startServerWithSchema(vaultApp(true), vaultEnv(VAULT_KEY))
      const last = envelope!.slice(-1)
      const tampered = `${envelope!.slice(0, -1)}${last === 'A' ? 'B' : 'A'}`
      await executeQuery(`UPDATE app_env SET secret_value = '${tampered}'`)
      // THEN: the read fails
      await expectFailedRead()

      // WHEN: the intact envelope is moved into another encrypted field of the
      // row, and that field is read in the value's place
      await executeQuery(
        `UPDATE app_env SET previous_value = '${envelope!}', secret_value = '${envelope!}'`
      )
      await startServerWithSchema(
        {
          ...vaultApp(true),
          automations: [
            {
              ...pullVaultVariable,
              actions: [
                pullVaultVariable.actions[0]!,
                {
                  name: 'answer',
                  type: 'webhook',
                  operator: 'response',
                  props: { status: 200, body: { value: '{{readVariable.record.previous_value}}' } },
                },
              ],
              trigger: {
                ...pullVaultVariable.trigger,
                revealWriteOnly: ['app_env.previous_value'],
              },
            },
          ],
        },
        vaultEnv(VAULT_KEY)
      )
      // THEN: the read fails, since the envelope is bound to the field it was written to
      await expectFailedRead()
    }
  )

  test(
    'APP-TABLES-WRITE-ONLY-031: while migrating, a value stored earlier in plaintext still reads; once encrypted is true, it is refused',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a control plane migrating to encryption, and a value stored in
      // plaintext before the option was declared
      await startServerWithSchema(vaultApp('migrating'), vaultEnv(VAULT_KEY))
      await executeQuery(
        `INSERT INTO app_env (id, name, secret_value) VALUES (1, 'DATABASE_URL', '${VAULT_SECRET}')`
      )

      // WHEN: the node pulls the variable
      const migrating = await pullVariable(page)

      // THEN: the legacy value reads
      expect(migrating.status, migrating.text).toBe(200)
      expect(JSON.parse(migrating.text)).toEqual({ name: 'DATABASE_URL', value: VAULT_SECRET })

      // WHEN: the field is switched to encrypted: true with the value still in plaintext
      await startServerWithSchema(vaultApp(true), vaultEnv(VAULT_KEY))
      const refused = await pullVariable(page)

      // THEN: the read is refused with a 5xx naming no value
      expect(refused.status, refused.text).toBeGreaterThanOrEqual(500)
      expect(refused.text).not.toContain(VAULT_SECRET)
    }
  )

  test(
    'APP-TABLES-WRITE-ONLY-032: the migration encrypts every legacy value once, a second run changes nothing, and a corrupted envelope stops it naming the row',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: a project on disk whose field is migrating, with two legacy
      // plaintext values, one already-encrypted value written by the server,
      // and one empty value
      const dir = await mkdtemp(join(tmpdir(), 'sovrium-encrypt-fields-'))
      try {
        const dataDir = join(dir, '.sovrium')
        await mkdir(dataDir, { recursive: true })
        const dbPath = join(dataDir, 'database.db')
        const env = {
          DATABASE_URL: `file:${dbPath}`,
          SOVRIUM_DATA_DIR: dataDir,
          SOVRIUM_ENCRYPTION_KEY: VAULT_KEY,
          AUTH_SECRET: 'spec-auth-secret-at-least-16-chars',
          BASE_URL: 'http://localhost:3000',
        }
        const configPath = join(dir, 'app.json')
        await writeFile(
          configPath,
          JSON.stringify({ name: 'cloud', tables: [vaultTable('migrating')] }),
          'utf-8'
        )
        const schema = await captureCliCommand('migrate', [configPath], { env })
        expect(schema.exitCode, `${schema.stdout}\n${schema.stderr}`).toBe(0)
        const db = new SqliteTestManager(dbPath)
        await db.executeQuery(
          `INSERT INTO app_env (id, name, secret_value) VALUES (1, 'DATABASE_URL', '${VAULT_SECRET}'), (2, 'AUTH_SECRET', 'auth-Zr8Kq2Wv5Np1Lx7'), (3, 'EMPTY', '')`
        )

        // WHEN: the migration runs
        const first = await captureCliCommand('migrate', [configPath, '--encrypt-fields'], { env })

        // THEN: it succeeds, every non-empty value is an envelope, and the empty one stays empty
        expect(first.exitCode, `${first.stdout}\n${first.stderr}`).toBe(0)
        const afterFirst = (
          await db.executeQuery('SELECT id, secret_value FROM app_env ORDER BY id')
        ).rows.map((row) => String(row.secret_value ?? ''))
        expect(afterFirst[0]).toMatch(ENVELOPE)
        expect(afterFirst[1]).toMatch(ENVELOPE)
        expect(afterFirst[2]).toBe('')
        expect(`${first.stdout}\n${first.stderr}`).not.toContain(VAULT_SECRET)

        // WHEN: it runs a second time
        const second = await captureCliCommand('migrate', [configPath, '--encrypt-fields'], {
          env,
        })

        // THEN: it changes nothing: no value is encrypted twice
        expect(second.exitCode, `${second.stdout}\n${second.stderr}`).toBe(0)
        const afterSecond = (
          await db.executeQuery('SELECT id, secret_value FROM app_env ORDER BY id')
        ).rows.map((row) => String(row.secret_value ?? ''))
        expect(afterSecond).toEqual(afterFirst)

        // WHEN: one envelope's tag is corrupted and the migration runs again
        const corrupted = `${afterFirst[1]!.slice(0, -1)}${afterFirst[1]!.endsWith('A') ? 'B' : 'A'}`
        await db.executeQuery(`UPDATE app_env SET secret_value = '${corrupted}' WHERE id = 2`)
        const third = await captureCliCommand('migrate', [configPath, '--encrypt-fields'], { env })

        // THEN: it stops, naming the table, the field and the record, and never a value
        const output = `${third.stdout}\n${third.stderr}`
        expect(third.exitCode, output).not.toBe(0)
        expect(output).toContain('app_env')
        expect(output).toContain('secret_value')
        expect(output).toMatch(/\b2\b/)
        expect(output).not.toContain('auth-Zr8Kq2Wv5Np1Lx7')
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'APP-TABLES-WRITE-ONLY-033: writing the mask *** to an encrypted field is refused and the stored value is kept',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: one encrypted value
      await startServerWithSchema(vaultApp(true), vaultEnv(VAULT_KEY))
      await createAuthenticatedAdmin({ email: 'operator@cloud.example' })
      const created = await request.post('/api/tables/app_env/records', {
        data: { fields: { name: 'DATABASE_URL', secret_value: VAULT_SECRET } },
      })
      expect(created.status()).toBe(201)
      const { id } = (await created.json()) as { id: string | number }
      const [before] = await rawVaultValues(executeQuery)

      // WHEN: a client that read the mask saves the record with it
      const saved = await request.patch(`/api/tables/app_env/records/${String(id)}`, {
        data: { fields: { secret_value: '***' } },
      })

      // THEN: the write is refused, naming the field
      expect(saved.status()).toBeGreaterThanOrEqual(400)
      expect(saved.status()).toBeLessThan(500)
      expect(await saved.text()).toContain('secret_value')

      // AND: the stored envelope is the one before, and still reads as the value
      const [after] = await rawVaultValues(executeQuery)
      expect(after).toBe(before)
      expect(JSON.parse((await pullVariable(page)).text)).toEqual({
        name: 'DATABASE_URL',
        value: VAULT_SECRET,
      })
    }
  )

  test(
    'APP-TABLES-WRITE-ONLY-034: rewriting an encrypted value unchanged records no change, and a real change is recorded by name with neither the value nor its envelope',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: one encrypted value
      await startServerWithSchema(vaultApp(true), vaultEnv(VAULT_KEY))
      await createAuthenticatedAdmin({ email: 'operator@cloud.example' })
      const created = await request.post('/api/tables/app_env/records', {
        data: { fields: { name: 'DATABASE_URL', secret_value: VAULT_SECRET } },
      })
      expect(created.status()).toBe(201)
      const { id } = (await created.json()) as { id: string | number }

      // WHEN: the operator saves the same value again, then a new one
      const same = await request.patch(`/api/tables/app_env/records/${String(id)}`, {
        data: { fields: { secret_value: VAULT_SECRET } },
      })
      expect(same.status()).toBe(200)
      const changed = await request.patch(`/api/tables/app_env/records/${String(id)}`, {
        data: { fields: { secret_value: ROTATED_VAULT_SECRET } },
      })
      expect(changed.status()).toBe(200)

      // THEN: the history holds the creation and ONE update, which names the field
      const history = await request.get(`/api/tables/7/records/${String(id)}/history`)
      expect(history.status()).toBe(200)
      const entries = (
        (await history.json()) as { history: Array<{ action: string; changes: unknown }> }
      ).history
      const updates = entries.filter((entry) => entry.action === 'update')
      expect(updates).toHaveLength(1)
      expect(JSON.stringify(updates[0]?.changes)).toContain('secret_value')

      // AND: neither value nor any envelope is in the history or the activity log
      const historyText = await history.text()
      const logged = JSON.stringify(
        (
          await executeQuery(
            `SELECT changes::text AS changes FROM system.activity_logs WHERE table_name = 'app_env'`
          )
        ).rows
      )
      for (const text of [historyText, logged]) {
        expect(text).not.toContain(VAULT_SECRET)
        expect(text).not.toContain(ROTATED_VAULT_SECRET)
        expect(text).not.toContain('sovenc:')
      }
    }
  )

  test(
    'APP-TABLES-WRITE-ONLY-035: run steps, a table webhook and a realtime subscription carry neither an encrypted value nor its envelope',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      webhook,
    }) => {
      // GIVEN: the control plane notifying an outside endpoint of every new variable
      await startServerWithSchema(
        {
          ...vaultApp(true),
          tables: [
            {
              ...vaultTable(true),
              webhooks: [
                {
                  name: 'notify-audit',
                  url: webhook.getEndpointUrl(),
                  events: ['create' as const],
                  enabled: true,
                },
              ],
            },
          ],
        },
        vaultEnv(VAULT_KEY)
      )
      await createAuthenticatedAdmin({ email: 'operator@cloud.example' })

      // WHEN: the operator stores a value and the node pulls it
      const created = await request.post('/api/tables/app_env/records', {
        data: { fields: { name: 'DATABASE_URL', secret_value: VAULT_SECRET } },
      })
      expect(created.status()).toBe(201)
      const [stored] = await rawVaultValues(executeQuery)
      expect(stored).toMatch(ENVELOPE)
      expect((await pullVariable(page)).text).toContain(VAULT_SECRET)

      // THEN: the webhook is told about the variable by name, and of neither value nor envelope
      const payload = await webhook.waitForWebhook()
      expect(payload.rawBody).toContain('DATABASE_URL')
      expect(payload.rawBody).not.toContain(VAULT_SECRET)
      expect(payload.rawBody).not.toContain('sovenc:')

      // AND: the pull's run and its steps hold neither (CONTROL: the read step recorded the name)
      const run = await getLatestRunByName(executeQuery, 'pull-variable')
      const steps = await findRunSteps(executeQuery, run.id)
      const runText = JSON.stringify({ run, steps })
      expect(runText).toContain('DATABASE_URL')
      expect(runText).not.toContain(VAULT_SECRET)
      expect(runText).not.toContain('sovenc:')

      // AND: a realtime subscription asking for the field is not given it
      const subscribed = await request.get(
        '/api/tables/app_env/subscribe/sse?fields=name,secret_value'
      )
      expect(subscribed.status()).toBe(200)
      const whitelist = subscribed.headers()['x-subscription-fields'] ?? ''
      expect(whitelist).toContain('name')
      expect(whitelist).not.toContain('secret_value')
    }
  )

  test(
    'APP-TABLES-WRITE-ONLY-036: a value a person writes that itself begins with sovenc: is encrypted like any other and reads back unchanged',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: an encrypted field, and a value shaped like an envelope
      const lookalike = 'sovenc:v1:0123456789abcdef:not-an-envelope:typed-by-a-person'
      await startServerWithSchema(vaultApp(true), vaultEnv(VAULT_KEY))
      await createAuthenticatedAdmin({ email: 'operator@cloud.example' })

      // WHEN: the operator stores it
      const created = await request.post('/api/tables/app_env/records', {
        data: { fields: { name: 'DATABASE_URL', secret_value: lookalike } },
      })
      expect(created.status()).toBe(201)

      // THEN: the column holds an envelope of it, not the value as typed
      const [stored] = await rawVaultValues(executeQuery)
      expect(stored).toMatch(ENVELOPE)
      expect(stored).not.toBe(lookalike)

      // AND: the system run reads back exactly what was typed
      const pulled = await pullVariable(page)
      expect(pulled.status, pulled.text).toBe(200)
      expect(JSON.parse(pulled.text)).toEqual({ name: 'DATABASE_URL', value: lookalike })
    }
  )

  test(
    'APP-TABLES-WRITE-ONLY-037: encrypted is refused at validation without writeOnly, on a type other than long-text, without explicit ids, or with a default, a view filter or a watched trigger on the field, each naming the field',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      // GIVEN: the control plane's table as it validates, and six variants of it
      const table = vaultTable(true)
      const [nameField, valueField] = table.fields
      const withValue = (field: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
        name: 'cloud',
        tables: [{ ...table, fields: [nameField, field], ...extra }],
      })
      const { id: _tableId, ...tableWithoutId } = table
      const watched = {
        ...withValue(valueField!),
        automations: [
          {
            name: 'on-rotation',
            trigger: {
              type: 'record',
              table: 'app_env',
              events: ['update'],
              watchFields: ['secret_value'],
            },
            actions: [
              {
                name: 'note',
                type: 'record',
                operator: 'list',
                props: { table: 'app_env', limit: 1 },
              },
            ],
          },
        ],
      }
      const configs = {
        valid: withValue(valueField!),
        notWriteOnly: withValue({ ...valueField, writeOnly: false }),
        singleLine: withValue({ ...valueField, type: 'single-line-text' }),
        withDefault: withValue({ ...valueField, default: 'unset' }),
        noTableId: { name: 'cloud', tables: [tableWithoutId] },
        viewFilter: withValue(valueField!, {
          views: [
            {
              id: 'set-variables',
              name: 'Set variables',
              filters: { and: [{ field: 'secret_value', operator: 'isNotEmpty', value: null }] },
            },
          ],
        }),
        watched,
      }
      const paths = await Promise.all(
        Object.values(configs).map((config) => createTempConfigFile(JSON.stringify(config), 'json'))
      )
      try {
        // WHEN: each is validated
        const runs = await Promise.all(paths.map((path) => captureCliCommand('validate', [path])))
        const [valid, ...refused] = runs.map((run) => ({
          exitCode: run.exitCode,
          output: `${run.stdout}\n${run.stderr}`,
        }))

        // THEN: the table as written validates (THE CONTROL)
        expect(valid?.exitCode, valid?.output).toBe(0)

        // AND: every variant is refused, naming the encrypted field
        for (const run of refused) {
          expect(run.exitCode, run.output).not.toBe(0)
          expect(run.output).toContain('secret_value')
          expect(run.output).toContain('encrypted')
        }
      } finally {
        await Promise.all(paths.map((path) => cleanupTempConfigFile(path)))
      }
    }
  )

  // ==========================================================================
  // REGRESSION TEST (@regression)
  // Generated from the 37 @spec tests. One hosting control plane carries
  // every door: the table, its MCP exposure, a billing webhook, the hand-over
  // automation and a webhook answering with what it read; a second boot, of
  // the same table in an app without auth, carries the pages; a third, with a
  // child automation called by a webhook and by a member, carries the calls;
  // a fourth, the fleet control plane, carries the answers to a machine; a
  // fifth to an eighth, the encrypted control plane on one database, carry
  // the envelope: its key, another key, then `migrating` and `true`; a ninth
  // the record trigger; the tenth to twelfth the presence page, the manual
  // reveal and the edit form.
  //
  // Twelve boots: each is a distinct app or a restart that is itself the subject (the key and the
  // `encrypted` mode).
  // ==========================================================================
  test(
    'APP-TABLES-WRITE-ONLY-038: a record trigger hands its run neither an encrypted value nor its envelope, on a create or an update, and a record step reads the plaintext',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin, webhook }) => {
      // GIVEN: the control plane, plus an automation that tells a node each
      // time a variable is stored or rotated: it sends what its trigger carries,
      // and what a record step reads
      await startServerWithSchema(
        { ...vaultApp(true), automations: [pushVaultVariable(webhook.getEndpointUrl())] },
        vaultEnv(VAULT_KEY)
      )
      await createAuthenticatedAdmin({ email: 'operator@cloud.example' })

      // WHEN: the operator stores a variable, then rotates it
      const created = await request.post('/api/tables/app_env/records', {
        data: { fields: { name: 'DATABASE_URL', secret_value: VAULT_SECRET } },
      })
      expect(created.status()).toBe(201)
      const [stored] = await rawVaultValues(executeQuery)
      expect(stored).toMatch(ENVELOPE)

      // THEN: the create's run read the plaintext through its record step, and
      // its trigger carried neither the value nor its envelope
      await expectTriggerCarriesNoVaultValue(webhook, VAULT_SECRET)

      // WHEN: the operator rotates it
      const { id } = (await created.json()) as { id: string | number }
      const rotated = await request.patch(`/api/tables/app_env/records/${String(id)}`, {
        data: { fields: { secret_value: ROTATED_VAULT_SECRET } },
      })
      expect(rotated.status()).toBe(200)

      // THEN: the update's run likewise, the previous record included
      await expectTriggerCarriesNoVaultValue(webhook, ROTATED_VAULT_SECRET)
    }
  )

  test(
    'APP-TABLES-WRITE-ONLY-039: a page bound to a record prints whether each write-only value is set, the flags the records API answers, and never the value',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: an app whose client secret is stored and whose signing key is
      // empty, its settings page printing both presence flags, and an operator
      // signed in
      await startServerWithSchema(settingsPageApp)
      await executeQuery(insertHostedApp)
      expect(await storedSecret(executeQuery)).toBe(CLIENT_SECRET)
      await createAuthenticatedAdmin({ email: 'camille@cloud.example' })

      // WHEN: the operator reads the record through the API, then opens the page
      const api = await page.request.get('/api/tables/apps/records/1')
      expect(api.status()).toBe(200)
      const { _writeOnly: flags } = (await api.json()) as {
        _writeOnly?: Readonly<Record<string, boolean>>
      }
      await page.goto('/apps/atelier-mercier/settings')

      // THEN: the binding resolved (CONTROL: the visible twin is drawn)...
      await expect(page.getByTestId('client-id')).toHaveText(`id:${CLIENT_ID}`)
      // ...and the page prints the very flags the records API answered: the
      // stored secret is set, the empty key is not
      expect(flags).toEqual({ sso_client_secret: true, signing_key: false })
      await expect(page.getByTestId('secret-presence')).toHaveText('secret-set:true')
      await expect(page.getByTestId('key-presence')).toHaveText('key-set:false')

      // AND: the stored value is nowhere in the page the server sent
      expect(await settingsHtml(page.request)).not.toContain(CLIENT_SECRET)
      expect(await page.content()).not.toContain(CLIENT_SECRET)
    }
  )

  test(
    'APP-TABLES-WRITE-ONLY-040: a visibility rule on a write-only presence flag shows a component while a value is stored and omits it while none is',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the settings page, the client secret stored, the signing key
      // empty, and an operator signed in
      await startServerWithSchema(settingsPageApp)
      await executeQuery(insertHostedApp)
      await createAuthenticatedAdmin({ email: 'camille@cloud.example' })

      // WHEN: the operator opens the page
      await page.goto('/apps/atelier-mercier/settings')

      // THEN: each pair of notices shows the one its flag satisfies; the other
      // is left out of the page, not hidden in it
      await expect(page.getByTestId('client-id')).toHaveText(`id:${CLIENT_ID}`)
      await expect(page.getByTestId('secret-configured')).toBeVisible()
      await expect(page.getByTestId('secret-missing')).toHaveCount(0)
      await expect(page.getByTestId('key-missing')).toBeVisible()
      await expect(page.getByTestId('key-configured')).toHaveCount(0)

      // WHEN: the operator stores a signing key through the API and reopens the page
      const stored = await page.request.patch('/api/tables/apps/records/1', {
        data: { fields: { signing_key: SIGNING_KEY } },
      })
      expect(stored.status(), await stored.text()).toBe(200)
      await page.goto('/apps/atelier-mercier/settings')

      // THEN: the signing key's notices swap, the secret's are unchanged
      await expect(page.getByTestId('key-configured')).toBeVisible()
      await expect(page.getByTestId('key-missing')).toHaveCount(0)
      await expect(page.getByTestId('secret-configured')).toBeVisible()

      // AND: neither stored value is in the page
      const html = await settingsHtml(page.request)
      expect(html).not.toContain(CLIENT_SECRET)
      expect(html).not.toContain(SIGNING_KEY)
    }
  )

  test(
    'APP-TABLES-WRITE-ONLY-041: a reader the records API gives no presence flag for a field gets none on the page, neither printed nor through a visibility rule',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: both secrets stored, the signing key readable by admins alone,
      // and a member — who may read the table — signed in
      await startServerWithSchema(settingsPageApp)
      await executeQuery(insertHostedApp)
      await executeQuery(`UPDATE apps SET signing_key = '${SIGNING_KEY}' WHERE id = 1`)
      await createAuthenticatedMember({ email: 'noor@cloud.example' })

      // WHEN: the member reads the record through the API
      const api = await page.request.get('/api/tables/apps/records/1')
      expect(api.status()).toBe(200)
      const { _writeOnly: flags } = (await api.json()) as {
        _writeOnly?: Readonly<Record<string, boolean>>
      }

      // THEN: the API gives her the client secret's flag and none for the key
      expect(flags).toEqual({ sso_client_secret: true })

      // WHEN: she opens the settings page
      await page.goto('/apps/atelier-mercier/settings')

      // THEN: the flag she holds is printed and honoured (CONTROL: the page
      // reads presence for her at all)...
      await expect(page.getByTestId('secret-presence')).toHaveText('secret-set:true')
      await expect(page.getByTestId('secret-configured')).toBeVisible()
      // ...the key's flag prints nothing, and neither of its notices is drawn,
      // though the key IS stored: the gate cannot be used to learn it
      await expect(page.getByTestId('key-presence')).not.toContainText(/true|false/)
      await expect(page.getByTestId('key-configured')).toHaveCount(0)
      await expect(page.getByTestId('key-missing')).toHaveCount(0)

      // AND: the page the server sent carries no flag for the key and no value
      const html = await settingsHtml(page.request)
      expect(html).not.toContain('key-set:true')
      expect(html).not.toContain('key-set:false')
      expect(html).not.toContain(SIGNING_KEY)
      expect(html).not.toContain(CLIENT_SECRET)
    }
  )

  test(
    'APP-TABLES-WRITE-ONLY-042: an admin starting a manual automation that names a write-only field has its record step read the stored value, while the answer and the run history keep the mask and the audit trail names the field',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin, webhook }) => {
      // GIVEN: an app with its client secret stored, a backup automation whose
      // manual trigger names that secret, and an operator signed in
      // (its signing key is stored too, and the trigger does not name it)
      await startServerWithSchema(secretsBackupApp(webhook.getEndpointUrl()))
      await executeQuery(insertHostedApp)
      await executeQuery(`UPDATE apps SET signing_key = '${SIGNING_KEY}' WHERE id = 1`)
      expect(await storedSecret(executeQuery)).toBe(CLIENT_SECRET)
      const { user: operator } = await createAuthenticatedAdmin({
        email: 'camille@cloud.example',
      })

      // WHEN: the operator starts the backup by hand
      const started = await page.request.post('/api/automations/back-up-sign-in-secret/trigger', {
        data: {},
      })
      expect(started.ok(), await started.text()).toBe(true)
      const answer = await started.text()
      const runId = ((JSON.parse(answer) as { id?: string }).id ?? '') as string

      // THEN: the record step read the stored value, which the vault received
      // (CONTROL: the visible twin travelled beside it)...
      const delivered = await webhook.waitForWebhook()
      expect(delivered.rawBody).toContain(CLIENT_ID)
      expect(delivered.rawBody).toContain(CLIENT_SECRET)
      // ...while the signing key, which the trigger does not name, read as the mask
      const sent = JSON.parse(delivered.rawBody) as Readonly<Record<string, unknown>>
      expect(sent['signingKey']).toBe('***')
      expect(delivered.rawBody).not.toContain(SIGNING_KEY)

      // AND: the answer of the start carries the mask, not the value
      expect(answer).not.toContain(CLIENT_SECRET)

      // AND: the run history keeps the mask where the value was read
      // (CONTROL: the read step recorded the visible twin)
      const run = await getLatestRunByName(executeQuery, 'back-up-sign-in-secret')
      const steps = await findRunSteps(executeQuery, run.id)
      const read = steps.find((step) => step.actionName === 'readApp')
      expect(JSON.stringify(read?.output)).toContain(CLIENT_ID)
      expect(JSON.stringify(read?.output)).toContain('***')
      expect(JSON.stringify({ run, steps })).not.toContain(CLIENT_SECRET)
      const history = await page.request.get(`/api/automations/runs/${runId}`)
      expect(history.status()).toBe(200)
      expect(await history.text()).not.toContain(CLIENT_SECRET)

      // AND: the audit trail records who started the run and the field it
      // revealed, by name, and no value
      const audit = await page.request.get(
        `/api/admin/audit-log?action=${encodeURIComponent(REVEAL_AUDIT_ACTION)}`
      )
      expect(audit.status()).toBe(200)
      const auditText = await audit.text()
      const { items } = JSON.parse(auditText) as {
        items: {
          action: string
          actor: { id: string | null }
          resource: { type: string; id: string }
          metadata?: Readonly<Record<string, unknown>>
        }[]
      }
      const revealed = items.filter((entry) => entry.action === REVEAL_AUDIT_ACTION)
      expect(revealed).toHaveLength(1)
      expect(revealed[0]).toMatchObject({
        actor: { id: operator.id },
        resource: { type: 'automation.run', id: runId },
        metadata: { automation: 'back-up-sign-in-secret', fields: ['apps.sso_client_secret'] },
      })
      expect(auditText).not.toContain(CLIENT_SECRET)
    }
  )

  test(
    'APP-TABLES-WRITE-ONLY-043: a record step of a run started by hand answers each write-only field it masks with a presence flag beside the mask',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember, webhook }) => {
      // GIVEN: an app whose client secret is stored and whose signing key is
      // empty, a backfill a member may start with no revealWriteOnly, and a
      // member signed in
      await startServerWithSchema(secretsBackfillApp(webhook.getEndpointUrl()))
      await executeQuery(insertHostedApp)
      expect(await storedSecret(executeQuery)).toBe(CLIENT_SECRET)
      await createAuthenticatedMember({ email: 'noor@cloud.example' })

      // WHEN: the member starts the backfill
      const started = await page.request.post('/api/automations/backfill-missing-secrets/trigger', {
        data: {},
      })
      expect(started.ok(), await started.text()).toBe(true)

      // THEN: the provisioner learns which secret is set from the flags, while
      // the value itself still reads as the mask (CONTROL: the row was read)
      const delivered = await webhook.waitForWebhook()
      const body = JSON.parse(delivered.rawBody) as Readonly<Record<string, unknown>>
      expect(body['app']).toBe('atelier-mercier')
      expect(String(body['secretSet'])).toBe('true')
      expect(String(body['keySet'])).toBe('false')
      expect(body['secretAsRead']).toBe('***')
      expect(delivered.rawBody).not.toContain(CLIENT_SECRET)

      // AND: the run history keeps the flags beside the mask, and no value
      const run = await getLatestRunByName(executeQuery, 'backfill-missing-secrets')
      const steps = await findRunSteps(executeQuery, run.id)
      const read = steps.find((step) => step.actionName === 'readApp')
      const output = read?.output as
        { record?: { _writeOnly?: Readonly<Record<string, boolean>> } } | undefined
      expect(output?.record?._writeOnly).toEqual({ sso_client_secret: true, signing_key: false })
      expect(JSON.stringify({ run, steps })).not.toContain(CLIENT_SECRET)
    }
  )

  test(
    'APP-TABLES-WRITE-ONLY-044: revealWriteOnly on a manual trigger is refused without requiredRole or naming a field that is not write-only, and on a schedule, and accepted beside a role',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      // GIVEN: one maintenance automation whose trigger differs each time
      const reveal = { revealWriteOnly: ['apps.sso_client_secret'] }
      const results = await validateEach({
        withoutRole: manualRevealConfig({ type: 'manual', ...reveal }),
        notWriteOnly: manualRevealConfig({
          type: 'manual',
          requiredRole: 'admin',
          revealWriteOnly: ['apps.sso_client_id'],
        }),
        onSchedule: manualRevealConfig({ type: 'cron', expression: '0 3 * * *', ...reveal }),
        withRole: manualRevealConfig({ type: 'manual', requiredRole: 'admin', ...reveal }),
      })

      // WHEN: each config is validated
      // THEN: a manual trigger without a role is refused, naming the option,
      // the automation and the missing role
      const withoutRole = results['withoutRole']
      expect(withoutRole?.exitCode, withoutRole?.output).not.toBe(0)
      expect(withoutRole?.output).toContain('revealWriteOnly')
      expect(withoutRole?.output).toContain('back-up-sign-in-secret')
      expect(withoutRole?.output).toContain('requiredRole')

      // AND: a field that is not write-only is refused, naming the entry
      const notWriteOnly = results['notWriteOnly']
      expect(notWriteOnly?.exitCode, notWriteOnly?.output).not.toBe(0)
      expect(notWriteOnly?.output).toMatch(/apps\.sso_client_id[^\n]*write-only/)

      // AND: a schedule, which nobody starts, cannot reveal anything
      const onSchedule = results['onSchedule']
      expect(onSchedule?.exitCode, onSchedule?.output).not.toBe(0)
      expect(onSchedule?.output).toContain('revealWriteOnly')
      expect(onSchedule?.output).toContain('cron')

      // AND: the manual trigger beside a role validates (CONTROL: the table,
      // the field and the option are well formed)
      expect(results['withRole']?.exitCode, results['withRole']?.output).toBe(0)
    }
  )

  test(
    'APP-TABLES-WRITE-ONLY-045: an edit form bound to a record draws each write-only field it lists as an empty control saying whether a value is set, and never puts the value in the page',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: an app whose client secret is stored and whose signing key is
      // empty, its sign-in edit page listing both, and an operator signed in
      await startServerWithSchema(editFormApp)
      await executeQuery(insertHostedApp)
      expect(await storedSecret(executeQuery)).toBe(CLIENT_SECRET)
      await createAuthenticatedAdmin({ email: 'camille@cloud.example' })

      // WHEN: the operator opens the edit page (CONTROL: the visible twin
      // opens with its value, so the form is bound to the record)
      await openSignInForm(page)

      // THEN: each write-only field is an empty control, never prefilled...
      const form = page.locator('#app-sign-in-form')
      await expect(form.locator('[name="sso_client_secret"]')).toBeVisible()
      await expect(form.locator('[name="sso_client_secret"]')).toHaveValue('')
      await expect(form.locator('[name="signing_key"]')).toBeVisible()
      await expect(form.locator('[name="signing_key"]')).toHaveValue('')
      // ...whose helper says whether a value is stored
      await expect(
        fieldOf(page, 'sso_client_secret').getByText('Set', { exact: true })
      ).toBeVisible()
      await expect(fieldOf(page, 'signing_key').getByText('Not set', { exact: true })).toBeVisible()

      // AND: the stored value is neither in the page the server sent nor in
      // the form's island props
      const html = await (await page.request.get('/apps/atelier-mercier/sign-in')).text()
      expect(html).toContain(CLIENT_ID)
      expect(html).not.toContain(CLIENT_SECRET)
      const islandProps =
        (await page.locator('[data-island="crud-form"]').getAttribute('data-island-props')) ?? ''
      expect(islandProps).not.toContain(CLIENT_SECRET)
      expect(await page.content()).not.toContain(CLIENT_SECRET)
    }
  )

  test(
    'APP-TABLES-WRITE-ONLY-046: saving that edit form with a write-only control left empty, or holding only spaces, keeps the stored value, and with a value replaces it without echoing it',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the stored client secret, and an operator on the edit page,
      // where the secret is drawn as an empty control
      await startServerWithSchema(editFormApp)
      await executeQuery(insertHostedApp)
      await createAuthenticatedAdmin({ email: 'camille@cloud.example' })
      await openSignInForm(page)
      const form = page.locator('#app-sign-in-form')
      await expect(form.locator('[name="sso_client_secret"]')).toHaveValue('')

      // WHEN: the operator renames the client id, leaves the secret empty and saves
      await form.locator('[name="sso_client_id"]').fill('client-7f3a-cloud-sign-in-v2')
      await form.getByRole('button', { name: 'Save' }).click()

      // THEN: the new client id landed (CONTROL: the save reached the record)...
      await expect
        .poll(async () => (await storedRow(executeQuery)).clientId, { timeout: 10_000 })
        .toBe('client-7f3a-cloud-sign-in-v2')
      // ...and the empty control kept the stored secret
      expect(await storedSecret(executeQuery)).toBe(CLIENT_SECRET)

      // WHEN: she reopens the page, renames the client id again, types only
      // spaces into the secret and saves
      await page.goto('/apps/atelier-mercier/sign-in')
      await waitForIslandReady(page)
      await form.locator('[name="sso_client_id"]').fill('client-7f3a-cloud-sign-in-v3')
      await form.locator('[name="sso_client_secret"]').fill('   ')
      await form.getByRole('button', { name: 'Save' }).click()

      // THEN: the save landed (CONTROL), and spaces count as empty: the
      // stored secret is unchanged
      await expect
        .poll(async () => (await storedRow(executeQuery)).clientId, { timeout: 10_000 })
        .toBe('client-7f3a-cloud-sign-in-v3')
      expect(await storedSecret(executeQuery)).toBe(CLIENT_SECRET)

      // WHEN: the operator reopens the page, types a new secret and saves
      await page.goto('/apps/atelier-mercier/sign-in')
      await waitForIslandReady(page)
      await form.locator('[name="sso_client_secret"]').fill(ROTATED_SECRET)
      await form.getByRole('button', { name: 'Save' }).click()

      // THEN: the stored secret is replaced
      await expect
        .poll(async () => storedSecret(executeQuery), { timeout: 10_000 })
        .toBe(ROTATED_SECRET)

      // AND: the reopened page draws the control empty again, says it is set,
      // and carries neither the old value nor the new one
      await page.goto('/apps/atelier-mercier/sign-in')
      await waitForIslandReady(page)
      await expect(form.locator('[name="sso_client_secret"]')).toHaveValue('')
      await expect(
        fieldOf(page, 'sso_client_secret').getByText('Set', { exact: true })
      ).toBeVisible()
      const html = await (await page.request.get('/apps/atelier-mercier/sign-in')).text()
      expect(html).not.toContain(ROTATED_SECRET)
      expect(html).not.toContain(CLIENT_SECRET)
    }
  )

  test(
    'APP-TABLES-WRITE-ONLY-047: a reader the field write rule refuses gets no control for that write-only field, and a post naming it changes nothing',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the stored client secret, an empty signing key whose write rule
      // names admins alone, and a member — who may update the table — signed in
      await startServerWithSchema(editFormApp)
      await executeQuery(insertHostedApp)
      await createAuthenticatedMember({ email: 'noor@cloud.example' })

      // WHEN: the member opens the edit page
      await openSignInForm(page)

      // THEN: she gets the secret's set-or-replace control, which she may write
      // (CONTROL: write-only fields are drawn for her at all)...
      const form = page.locator('#app-sign-in-form')
      await expect(form.locator('[name="sso_client_secret"]')).toBeVisible()
      // ...and no control for the signing key, which she may not write
      await expect(form.locator('[name="signing_key"]')).toHaveCount(0)
      await expect(form.getByText('Signing key', { exact: true })).toHaveCount(0)

      // WHEN: she posts the signing key to the form's save route by hand
      const forged = await page.request.post('/api/tables/apps/records/1/update', {
        form: { sso_client_id: CLIENT_ID, signing_key: 'sigkey-EXAMPLE-forged' },
      })

      // THEN: the stored signing key is unchanged, whatever the answer
      expect(forged.status()).toBeLessThan(500)
      expect((await storedRow(executeQuery)).signingKey ?? '').toBe('')
    }
  )

  test(
    'APP-TABLES-WRITE-ONLY-048: a visibility rule on a presence flag the reader holds none for draws under no operator, so a "not set" notice written with neq or isEmpty stays out too',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      signOut,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the settings page, the client secret stored, the signing key empty
      await startServerWithSchema(settingsPageApp)
      await executeQuery(insertHostedApp)

      // WHEN: an operator, who holds both flags, opens the page
      await createAuthenticatedAdmin({ email: 'camille@cloud.example' })
      await page.goto('/apps/atelier-mercier/settings')

      // THEN: the "anything but set" notice is drawn for her, the key being
      // empty (CONTROL: the neq gate reads her flag at all)
      await expect(page.getByTestId('key-still-to-set')).toBeVisible()

      // WHEN: a key is stored, and a member — whom the key's read rule gives
      // no flag for it — opens the same page
      await executeQuery(`UPDATE apps SET signing_key = '${SIGNING_KEY}' WHERE id = 1`)
      await signOut()
      await createAuthenticatedMember({ email: 'noor@cloud.example' })
      await page.goto('/apps/atelier-mercier/settings')

      // THEN: the flag she holds still gates (CONTROL)...
      await expect(page.getByTestId('secret-configured')).toBeVisible()
      // ...and no notice gated on the key's flag is drawn, whatever its
      // operator: neither "still to set" nor "blank" claims the key is missing
      await expect(page.getByTestId('key-still-to-set')).toHaveCount(0)
      await expect(page.getByTestId('key-blank')).toHaveCount(0)
      await expect(page.getByTestId('key-missing')).toHaveCount(0)
      await expect(page.getByTestId('key-configured')).toHaveCount(0)
      const html = await settingsHtml(page.request)
      expect(html).not.toContain('still has to be set')
      expect(html).not.toContain('Signing key: blank')
    }
  )

  test(
    'APP-TABLES-WRITE-ONLY-049: gallery cards judged in the browser read the presence flags the records API gives the reader, and a flag she holds none for draws under no operator',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      signOut,
      createAuthenticatedMember,
    }) => {
      // GIVEN: two hosted apps, both with a client secret, the first with a
      // signing key and the second without
      await startServerWithSchema(settingsPageApp)
      await executeQuery(insertHostedAppWithSigningKey)
      await executeQuery(insertNeighbourApp)

      // WHEN: an operator, who holds every flag, opens the apps overview
      await createAuthenticatedAdmin({ email: 'camille@cloud.example' })
      await page.goto('/apps')
      await waitForIslandReady(page)
      const card = (slug: string) =>
        page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: slug }) })

      // THEN: each card shows the notices its own flags satisfy
      await expect(
        card('atelier-mercier').getByText('Client secret configured', { exact: true })
      ).toBeVisible()
      await expect(
        card('atelier-mercier').getByText('Signing key configured', { exact: true })
      ).toBeVisible()
      await expect(
        card('atelier-mercier').getByText('Signing key still to set', { exact: true })
      ).toHaveCount(0)
      await expect(
        card('studio-baptiste').getByText('Client secret configured', { exact: true })
      ).toBeVisible()
      await expect(
        card('studio-baptiste').getByText('Signing key configured', { exact: true })
      ).toHaveCount(0)
      await expect(
        card('studio-baptiste').getByText('Signing key still to set', { exact: true })
      ).toBeVisible()

      // WHEN: a member, whom the key's read rule gives no flag for it, opens it
      await signOut()
      await createAuthenticatedMember({ email: 'noor@cloud.example' })
      await page.goto('/apps')
      await waitForIslandReady(page)

      // THEN: the secret's flag she holds still gates each card (CONTROL)...
      await expect(
        card('atelier-mercier').getByText('Client secret configured', { exact: true })
      ).toBeVisible()
      await expect(
        card('studio-baptiste').getByText('Client secret configured', { exact: true })
      ).toBeVisible()
      // ...and no card draws a notice gated on the key, on either app
      await expect(page.getByText('Signing key configured', { exact: true })).toHaveCount(0)
      await expect(page.getByText('Signing key still to set', { exact: true })).toHaveCount(0)
      // AND: no value reached the page
      const html = await page.content()
      expect(html).not.toContain(SIGNING_KEY)
      expect(html).not.toContain(CLIENT_SECRET)
    }
  )

  test(
    'APP-TABLES-WRITE-ONLY-REGRESSION: a write-only secret is set, rotated and handed over without any reader seeing it',
    { tag: ['@regression', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createApiKey,
      mcpClient,
      signIn,
      signOut,
      webhook,
      createAuthenticatedMember,
      adminCreateUser,
    }) => {
      test.setTimeout(240_000)
      const operator = {
        email: 'operator@cloud.example',
        password: 'OperatorPass123!',
        name: 'Cloud Operator',
      }

      await test.step('APP-TABLES-WRITE-ONLY-001: writeOnly validates on text, is refused on a checkbox', async () => {
        await expectWriteOnlyAcceptedOnTextOnly()
      })

      await test.step('APP-TABLES-WRITE-ONLY-002: writeOnly with unique is refused', async () => {
        const uniquePath = await createTempConfigFile(
          JSON.stringify({
            name: 'cloud',
            tables: [
              {
                id: 1,
                name: 'apps',
                fields: [
                  {
                    id: 1,
                    name: 'sso_client_secret',
                    type: 'single-line-text',
                    writeOnly: true,
                    unique: true,
                  },
                ],
                permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
              },
            ],
          }),
          'json'
        )
        try {
          const unique = await captureCliCommand('validate', [uniquePath])
          expect(unique.exitCode).not.toBe(0)
          expect(`${unique.stdout}\n${unique.stderr}`).toContain('sso_client_secret')
        } finally {
          await cleanupTempConfigFile(uniquePath)
        }
      })

      await test.step('APP-TABLES-WRITE-ONLY-015: views and forms cannot read the secret', async () => {
        await expectViewsAndFormsRefuseWriteOnly()
      })

      await test.step('Setup: boot the control plane with its webhook and hand-over automation', async () => {
        await startServerWithSchema(
          {
            ...hostingApp,
            tables: [
              {
                ...appsTable,
                webhooks: [
                  {
                    name: 'notify-billing',
                    url: webhook.getEndpointUrl(),
                    events: ['create' as const],
                    enabled: true,
                  },
                ],
              },
            ],
            automations: [
              {
                name: 'hand-over-sign-in-client',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: 'readApp',
                    type: 'record',
                    operator: 'list',
                    props: {
                      table: 'apps',
                      fields: ['slug', 'sso_client_id', 'sso_client_secret'],
                      limit: 1,
                    },
                  },
                  {
                    name: 'sendToNode',
                    type: 'http',
                    operator: 'request',
                    props: {
                      url: webhook.getEndpointUrl(),
                      method: 'POST',
                      body: {
                        app: '{{readApp.record.slug}}',
                        clientSecret: '{{readApp.record.sso_client_secret}}',
                      },
                    },
                  },
                ],
              },
              {
                name: 'answer-with-the-app',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  readAppStep('readApp'),
                  {
                    name: 'eachItem',
                    type: 'loop',
                    operator: 'each',
                    props: {
                      items: '{{trigger.data.items}}',
                      actions: [readAppStep('readInLoop')],
                    },
                  },
                  {
                    name: 'answer',
                    type: 'webhook',
                    operator: 'response',
                    props: {
                      status: 200,
                      body: {
                        clientId: '{{readApp.record.sso_client_id}}',
                        clientSecret: '{{readApp.record.sso_client_secret}}',
                      },
                    },
                  },
                ],
              },
            ],
          },
          { adminBootstrap: operator, env: { MCP_ENABLED: 'true' } }
        )
        await createAuthenticatedAdmin({ email: 'api-operator@cloud.example' })
      })

      await test.step('APP-TABLES-WRITE-ONLY-004: create and rotate without an echo', async () => {
        const created = await request.post('/api/tables/apps/records', {
          data: {
            fields: {
              slug: 'atelier-mercier',
              sso_client_id: CLIENT_ID,
              sso_client_secret: ROTATED_SECRET,
            },
          },
        })
        expect(created.status()).toBe(201)
        expect(await created.text()).not.toContain(ROTATED_SECRET)
        const rotated = await request.patch('/api/tables/apps/records/1', {
          data: { fields: { sso_client_secret: CLIENT_SECRET } },
        })
        expect(rotated.status()).toBe(200)
        expect(await rotated.text()).not.toContain(CLIENT_SECRET)
        expect(await storedSecret(executeQuery)).toBe(CLIENT_SECRET)
      })

      await test.step('APP-TABLES-WRITE-ONLY-012: the billing webhook payload omits the secret', async () => {
        const payload = await webhook.waitForWebhook((p) => p.rawBody.includes('record.create'))
        expect(payload.rawBody).toContain(CLIENT_ID)
        expect(payload.rawBody).not.toContain(ROTATED_SECRET)
      })

      await test.step('APP-TABLES-WRITE-ONLY-003: list and read report presence, not the value', async () => {
        const list = await request.get('/api/tables/apps/records')
        expect(list.status()).toBe(200)
        const listed = (await list.json()).records[0]
        expect(listed.fields.sso_client_id).toBe(CLIENT_ID)
        expect(listed._writeOnly).toEqual({ sso_client_secret: true, signing_key: false })
        expect(await list.text()).not.toContain(CLIENT_SECRET)
        const single = await request.get('/api/tables/apps/records/1')
        expect(single.status()).toBe(200)
        expect(await single.text()).not.toContain(CLIENT_SECRET)
      })

      await test.step('APP-TABLES-WRITE-ONLY-005: filter, sort and group on the secret answer 404', async () => {
        const filtered = await request.get('/api/tables/apps/records', {
          params: {
            filter: JSON.stringify({
              and: [{ field: 'sso_client_secret', operator: 'equals', value: CLIENT_SECRET }],
            }),
          },
        })
        expect(filtered.status()).toBe(404)
        expect(
          (await request.get('/api/tables/apps/records?sort=sso_client_secret:asc')).status()
        ).toBe(404)
        expect(
          (await request.get('/api/tables/apps/records?groupBy=sso_client_secret')).status()
        ).toBe(404)
      })

      await test.step('APP-TABLES-WRITE-ONLY-006: the CSV export has no write-only column', async () => {
        const exported = await request.get(
          '/api/tables/apps/export?fields=sso_client_id,sso_client_secret'
        )
        expect(exported.status()).toBe(200)
        const csv = await exported.text()
        expect(csv).toContain(CLIENT_ID)
        expect(csv).not.toContain(CLIENT_SECRET)
      })

      await test.step('APP-TABLES-WRITE-ONLY-007: the realtime whitelist excludes the secret', async () => {
        const subscribed = await request.get(
          '/api/tables/apps/subscribe/sse?fields=sso_client_id,sso_client_secret'
        )
        expect(subscribed.status()).toBe(200)
        const whitelist = subscribed.headers()['x-subscription-fields'] ?? ''
        expect(whitelist).toContain('sso_client_id')
        expect(whitelist).not.toContain('sso_client_secret')
      })

      await test.step('APP-TABLES-WRITE-ONLY-010: the history names the rotation without either value', async () => {
        const history = await request.get('/api/tables/1/records/1/history')
        expect(history.status()).toBe(200)
        const historyText = await history.text()
        expect(historyText).toContain('sso_client_secret')
        expect(historyText).not.toContain(CLIENT_SECRET)
        expect(historyText).not.toContain(ROTATED_SECRET)
      })

      await test.step('APP-TABLES-WRITE-ONLY-008: the MCP list tool omits the secret', async () => {
        const adminKey = await createApiKey({ name: 'operator-assistant' })
        await mcpClient.connect('http', asApiKey(adminKey.key))
        const result = await mcpClient.callTool('cloud_apps_list', { limit: 10 })
        const text = result.content
          .filter((c) => c.type === 'text')
          .map((c) => c.text)
          .join('')
        expect(text).toContain(CLIENT_ID)
        expect(text).not.toContain(CLIENT_SECRET)
      })

      await test.step('APP-TABLES-WRITE-ONLY-011: the automation hands the secret over and the run keeps no copy', async () => {
        const triggered = await request.post('/api/automations/hand-over-sign-in-client/webhook', {
          data: {},
        })
        expect(triggered.status()).toBe(200)
        const delivered = await webhook.waitForWebhook((p) => p.rawBody.includes('clientSecret'))
        expect(delivered.rawBody).toContain(CLIENT_SECRET)
        const run = await getLatestRunByName(executeQuery, 'hand-over-sign-in-client')
        const steps = await findRunSteps(executeQuery, run.id)
        expect(steps).toHaveLength(2)
        expect(JSON.stringify({ run, steps })).not.toContain(CLIENT_SECRET)
      })

      await test.step('APP-TABLES-WRITE-ONLY-016: the webhook answer and the loop keep no copy', async () => {
        const answered = await request.post('/api/automations/answer-with-the-app/webhook', {
          data: { items: ['one'] },
        })
        expect(answered.status()).toBe(200)
        const answer = await answered.text()
        expect(answer).toContain(CLIENT_ID)
        expect(answer).not.toContain(CLIENT_SECRET)
        const run = await getLatestRunByName(executeQuery, 'answer-with-the-app')
        const steps = await findRunSteps(executeQuery, run.id)
        const loop = steps.find((step) => step.actionName === 'eachItem')
        expect(JSON.stringify(loop?.output)).toContain(CLIENT_ID)
        expect(JSON.stringify({ run, steps })).not.toContain(CLIENT_SECRET)
      })

      await test.step('APP-TABLES-WRITE-ONLY-009: the console grid and drawer show Set, never the value', async () => {
        await signOut()
        await signIn({ email: operator.email, password: operator.password })
        await page.goto('/_admin/records/apps')
        const item = consoleAppItem(page)
        await expect(item).toBeVisible()
        await expect(item.getByText('Set', { exact: true })).toBeVisible()
        await openTargetOf(item).click()
        await expect(
          page.getByRole('dialog').and(page.locator('[data-slot="sheet-content"]'))
        ).toBeVisible()
        expect(await page.content()).not.toContain(CLIENT_SECRET)
      })

      await test.step('APP-TABLES-WRITE-ONLY-013: a seed file sets the secret silently', async () => {
        await expectSeedSetsWriteOnlyValueSilently()
      })

      await test.step('APP-TABLES-WRITE-ONLY-014: pages of an app without auth never draw the secret', async () => {
        await signOut()
        await startServerWithSchema(publicPagesApp, { freshDatabase: true })
        await executeQuery(insertHostedApp)
        expect(await storedSecret(executeQuery)).toBe(CLIENT_SECRET)
        await page.goto('/apps/atelier-mercier')
        await expect(page.getByTestId('client-id')).toHaveText(`id:${CLIENT_ID}`)
        expect(await page.content()).not.toContain(CLIENT_SECRET)
        await page.goto('/apps')
        await expect(page.getByTestId('apps-list')).toContainText(CLIENT_ID)
        expect(await page.content()).not.toContain(CLIENT_SECRET)
      })

      await test.step('APP-TABLES-WRITE-ONLY-017: a called automation reads for the member who started its caller', async () => {
        await startServerWithSchema(
          { ...hostingApp, automations: tokenRelayAutomations(webhook.getEndpointUrl()) },
          { freshDatabase: true }
        )
        await executeQuery(insertHostedApp)
        await webhook.clearPayloads()
        const pushed = await request.post('/api/automations/push-app-token/webhook', { data: {} })
        expect(pushed.status()).toBe(200)
        const delivered = await webhook.waitForWebhook((p) => p.rawBody.includes(CLIENT_ID))
        expect(delivered.rawBody).toContain(CLIENT_SECRET)
        const pushRun = await getLatestRunByName(executeQuery, 'push-app-token')
        const pushSteps = await findRunSteps(executeQuery, pushRun.id)
        expect(JSON.stringify({ pushRun, pushSteps })).not.toContain(CLIENT_SECRET)
        await createAuthenticatedMember({ email: 'lea@atelier-mercier.example' })
        const started = await request.post('/api/automations/show-app-token/trigger', { data: {} })
        expect(started.ok(), await started.text()).toBe(true)
        const answer = await started.text()
        expect(answer).toContain(CLIENT_ID)
        expect(answer).not.toContain(CLIENT_SECRET)
        const parent = await getLatestRunByName(executeQuery, 'show-app-token')
        const parentSteps = await findRunSteps(executeQuery, parent.id)
        expect(JSON.stringify({ parent, parentSteps })).not.toContain(CLIENT_SECRET)
      })

      // A fourth boot, of the fleet control plane, carries the answers to a machine.
      let asNode: Readonly<Record<string, string>> = {}

      await test.step('APP-TABLES-WRITE-ONLY-REGRESSION-2 + APP-TABLES-WRITE-ONLY-018: the named secret reaches the API-key caller, the twin endpoint masks it', async () => {
        await signOut()
        await startServerWithSchema(fleetControlPlane, {
          env: { FLEET_PULL_TOKEN: FLEET_PULL_TOKEN },
          freshDatabase: true,
        })
        await executeQuery(insertHostedAppWithSigningKey)
        await executeQuery(insertNeighbourApp)
        expect(await storedSecret(executeQuery)).toBe(CLIENT_SECRET)
        await createAuthenticatedAdmin({ email: 'fleet-01@cloud.example' })
        asNode = { 'x-api-key': (await createApiKey({ name: 'fleet-01' })).key }
        const revealed = await pullAsMachine(page, 'node-desired-state', asNode)
        expect(revealed.env['SOVRIUM_PLATFORM_SSO_CLIENT_ID']).toBe(CLIENT_ID)
        expect(revealed.env['SOVRIUM_PLATFORM_SSO_CLIENT_SECRET']).toBe(CLIENT_SECRET)
        expect(revealed.cacheControl).toContain('no-store')
        const unrevealed = await pullAsMachine(page, 'node-desired-state-unrevealed', asNode)
        expect(unrevealed.env['SOVRIUM_PLATFORM_SSO_CLIENT_ID']).toBe(CLIENT_ID)
        expect(unrevealed.env['SOVRIUM_PLATFORM_SSO_CLIENT_SECRET']).toBe('***')
        expect(unrevealed.text).not.toContain(CLIENT_SECRET)
      })

      await test.step('APP-TABLES-WRITE-ONLY-020: the revealing run keeps no copy in its history', async () => {
        const run = await getLatestRunByName(executeQuery, 'node-desired-state')
        const steps = await findRunSteps(executeQuery, run.id)
        const read = steps.find((step) => step.actionName === 'readApp')
        expect(JSON.stringify(read?.output)).toContain(CLIENT_ID)
        const history = JSON.stringify({ run, steps })
        expect(history).not.toContain(CLIENT_SECRET)
        expect(history).not.toContain(SIGNING_KEY)
      })

      await test.step('APP-TABLES-WRITE-ONLY-019: behind a bearer token, the unnamed signing key stays masked', async () => {
        const answer = await pullAsMachine(page, 'node-env-by-token', {
          Authorization: `Bearer ${FLEET_PULL_TOKEN}`,
        })
        expect(answer.env['SOVRIUM_PLATFORM_SSO_CLIENT_SECRET']).toBe(CLIENT_SECRET)
        expect(answer.env['SOVRIUM_SIGNING_KEY']).toBe('***')
        expect(answer.text).not.toContain(SIGNING_KEY)
      })

      await test.step('APP-TABLES-WRITE-ONLY-023: what a called automation returns stays masked', async () => {
        const answer = await pullAsMachine(page, 'node-env-with-neighbour', asNode)
        expect(answer.env['SOVRIUM_PLATFORM_SSO_CLIENT_SECRET']).toBe(CLIENT_SECRET)
        expect(answer.env['NEIGHBOUR_CLIENT_ID']).toBe(NEIGHBOUR_CLIENT_ID)
        expect(answer.env['NEIGHBOUR_CLIENT_SECRET']).toBe('***')
        expect(answer.text).not.toContain(NEIGHBOUR_SECRET)
      })

      await test.step('APP-TABLES-WRITE-ONLY-021: the same account through its browser session gets the mask', async () => {
        const asPerson = await pullAsPerson(request, 'node-desired-state')
        expect(asPerson.status, asPerson.text).toBe(200)
        expect(asPerson.env['SOVRIUM_PLATFORM_SSO_CLIENT_ID']).toBe(CLIENT_ID)
        expect(asPerson.env['SOVRIUM_PLATFORM_SSO_CLIENT_SECRET']).toBe('***')
        expect(asPerson.text).not.toContain(CLIENT_SECRET)
      })

      await test.step('APP-TABLES-WRITE-ONLY-022: a manual run of the endpoint stays blind', async () => {
        const started = await request.post('/api/automations/node-desired-state/trigger', {
          data: {},
        })
        expect(started.ok(), await started.text()).toBe(true)
        const answer = await started.text()
        expect(answer).toContain(CLIENT_ID)
        expect(answer).not.toContain(CLIENT_SECRET)
        const manualRun = await getLatestRunByName(executeQuery, 'node-desired-state')
        const manualSteps = await findRunSteps(executeQuery, manualRun.id)
        expect(JSON.stringify({ manualRun, manualSteps })).not.toContain(CLIENT_SECRET)
      })

      await test.step('APP-TABLES-WRITE-ONLY-024: the option needs a webhook that authenticates a machine', async () => {
        await expectRevealOnlyForMachineAuth()
      })

      await test.step('APP-TABLES-WRITE-ONLY-025: each entry must name a write-only field as table.field', async () => {
        await expectRevealNamesWriteOnlyFieldsOnly()
      })

      await test.step('APP-TABLES-WRITE-ONLY-044: a manual reveal needs requiredRole and write-only fields, a schedule none', async () => {
        const reveal = { revealWriteOnly: ['apps.sso_client_secret'] }
        const results = await validateEach({
          withoutRole: manualRevealConfig({ type: 'manual', ...reveal }),
          notWriteOnly: manualRevealConfig({
            type: 'manual',
            requiredRole: 'admin',
            revealWriteOnly: ['apps.sso_client_id'],
          }),
          onSchedule: manualRevealConfig({ type: 'cron', expression: '0 3 * * *', ...reveal }),
          withRole: manualRevealConfig({ type: 'manual', requiredRole: 'admin', ...reveal }),
        })
        expect(results['withoutRole']?.exitCode).not.toBe(0)
        expect(results['withoutRole']?.output).toContain('back-up-sign-in-secret')
        expect(results['withoutRole']?.output).toContain('requiredRole')
        expect(results['notWriteOnly']?.output).toMatch(/apps\.sso_client_id[^\n]*write-only/)
        expect(results['onSchedule']?.exitCode).not.toBe(0)
        expect(results['onSchedule']?.output).toContain('cron')
        expect(results['withRole']?.exitCode, results['withRole']?.output).toBe(0)
      })

      await test.step('APP-TABLES-WRITE-ONLY-026: a key alone reads as the system, a cookie as the person', async () => {
        await expectRevealingRunActsAsSystemOnlyForAKeyAlone(page, {
          request,
          signIn,
          signOut,
          adminCreateUser,
          createApiKey,
        })
      })

      // Encrypted at rest: three steps without a server, then the control plane
      // booted four times on one database — its key, another key, then
      // `migrating` and `true` with its key.
      const vaultPlaintexts = [VAULT_SECRET, ROTATED_VAULT_SECRET, 'auth-Zr8Kq2Wv5Np1Lx7']

      await test.step('APP-TABLES-WRITE-ONLY-037: encrypted is refused without writeOnly, on another type, without ids, or beside what compares it', async () => {
        await expectEncryptedOptionRefusals()
      })

      await test.step('APP-TABLES-WRITE-ONLY-032 + APP-TABLES-WRITE-ONLY-028: a seed file and the migration store envelopes, once, and a corrupted one stops it', async () => {
        await expectSeedAndFieldPassEncrypt()
      })

      let vaultId = ''

      await test.step('APP-TABLES-WRITE-ONLY-027: a create, an update, a batch and an upsert store envelopes', async () => {
        await startServerWithSchema(vaultRegressionApp(true), {
          env: { ...vaultEnv(VAULT_KEY).env, MCP_ENABLED: 'true' },
          freshDatabase: true,
        })
        await createAuthenticatedAdmin({ email: 'vault-operator@cloud.example' })
        const created = await request.post('/api/tables/app_env/records', {
          data: { fields: { name: 'DATABASE_URL', secret_value: VAULT_SECRET } },
        })
        expect(created.status()).toBe(201)
        vaultId = String(((await created.json()) as { id: string | number }).id)
        const rotated = await request.patch(`/api/tables/app_env/records/${vaultId}`, {
          data: { fields: { secret_value: ROTATED_VAULT_SECRET } },
        })
        expect(rotated.status()).toBe(200)
        const batch = await request.post('/api/tables/app_env/records/batch', {
          data: {
            records: [{ fields: { name: 'SMTP_PASS', secret_value: 'smtp-Hc3Ty6Bm9Qd2Fs4' } }],
          },
        })
        expect(batch.status()).toBe(201)
        const upserted = await request.post('/api/tables/app_env/records/upsert', {
          data: {
            records: [{ fields: { name: 'SSO_SECRET', secret_value: 'sso-Pw4Xn7Jk1Rv8Gm2' } }],
            fieldsToMergeOn: ['name'],
          },
        })
        expect(upserted.status()).toBeLessThan(300)
        const stored = await rawVaultValues(executeQuery)
        expect(stored).toHaveLength(3)
        for (const value of stored) expect(value).toMatch(ENVELOPE)
        for (const plaintext of [VAULT_SECRET, ROTATED_VAULT_SECRET, 'sso-Pw4Xn7Jk1Rv8Gm2']) {
          expect(JSON.stringify(stored)).not.toContain(plaintext)
        }
      })

      await test.step('APP-TABLES-WRITE-ONLY-028: an MCP tool and an automation store envelopes', async () => {
        const key = await createApiKey({ name: 'vault-assistant' })
        await mcpClient.connect('http', asApiKey(key.key))
        const tool = await mcpClient.callTool('cloud_app_env_create', {
          name: 'MCP_SECRET',
          secret_value: 'mcp-Lq5Wd8Rn2Vx6Tz3',
        })
        expect(tool.isError).not.toBe(true)
        const triggered = await request.post('/api/automations/store-variable/webhook', {
          data: { name: 'AUTH_SECRET', value: 'auth-Zr8Kq2Wv5Np1Lx7' },
        })
        expect(triggered.status()).toBe(200)
        const stored = await rawVaultValues(executeQuery)
        expect(stored).toHaveLength(5)
        for (const value of stored) expect(value).toMatch(ENVELOPE)
        expect(JSON.stringify(stored)).not.toContain('mcp-Lq5Wd8Rn2Vx6Tz3')
        expect(JSON.stringify(stored)).not.toContain('auth-Zr8Kq2Wv5Np1Lx7')
      })

      await test.step('APP-TABLES-WRITE-ONLY-029: a system run reads the plaintext, the records API and MCP neither it nor its envelope', async () => {
        const pulled = await pullVariable(page)
        expect(pulled.status, pulled.text).toBe(200)
        expect(JSON.parse(pulled.text)).toEqual({
          name: 'DATABASE_URL',
          value: ROTATED_VAULT_SECRET,
        })
        const listed = await request.get('/api/tables/app_env/records')
        const listedText = await listed.text()
        expect(listedText).toContain('"secret_value":true')
        expectNoVaultValue(listedText, vaultPlaintexts)
        const tool = await mcpClient.callTool('cloud_app_env_list', { limit: 10 })
        const toolText = tool.content.map((c) => (c.type === 'text' ? c.text : '')).join('')
        expect(toolText).toContain('DATABASE_URL')
        expectNoVaultValue(toolText, vaultPlaintexts)
      })

      await test.step('APP-TABLES-WRITE-ONLY-035: run steps and a realtime subscription carry neither', async () => {
        const run = await getLatestRunByName(executeQuery, 'pull-variable')
        const runText = JSON.stringify({ run, steps: await findRunSteps(executeQuery, run.id) })
        expect(runText).toContain('DATABASE_URL')
        expectNoVaultValue(runText, vaultPlaintexts)
        const subscribed = await request.get(
          '/api/tables/app_env/subscribe/sse?fields=name,secret_value'
        )
        expect(subscribed.status()).toBe(200)
        expect(subscribed.headers()['x-subscription-fields'] ?? '').not.toContain('secret_value')
      })

      await test.step('APP-TABLES-WRITE-ONLY-033: writing *** is refused and the envelope is kept', async () => {
        const [before] = await rawVaultValues(executeQuery)
        const saved = await request.patch(`/api/tables/app_env/records/${vaultId}`, {
          data: { fields: { secret_value: '***' } },
        })
        expect(saved.status()).toBeGreaterThanOrEqual(400)
        expect(saved.status()).toBeLessThan(500)
        expect(await saved.text()).toContain('secret_value')
        expect((await rawVaultValues(executeQuery))[0]).toBe(before)
      })

      await test.step('APP-TABLES-WRITE-ONLY-034: an unchanged rewrite records no change, a real one by name only', async () => {
        const updates = async (): Promise<readonly { changes: unknown }[]> => {
          const history = await request.get(`/api/tables/7/records/${vaultId}/history`)
          expect(history.status()).toBe(200)
          const text = await history.text()
          expectNoVaultValue(text, vaultPlaintexts)
          return (
            JSON.parse(text) as { history: Array<{ action: string; changes: unknown }> }
          ).history.filter((entry) => entry.action === 'update')
        }
        const before = (await updates()).length
        const same = await request.patch(`/api/tables/app_env/records/${vaultId}`, {
          data: { fields: { secret_value: ROTATED_VAULT_SECRET } },
        })
        expect(same.status()).toBe(200)
        expect(await updates()).toHaveLength(before)
        const changed = await request.patch(`/api/tables/app_env/records/${vaultId}`, {
          data: { fields: { secret_value: VAULT_SECRET } },
        })
        expect(changed.status()).toBe(200)
        const after = await updates()
        expect(after).toHaveLength(before + 1)
        expect(JSON.stringify(after)).toContain('secret_value')
        const logged = await executeQuery(
          `SELECT changes::text AS changes FROM system.activity_logs WHERE table_name = 'app_env'`
        )
        expectNoVaultValue(JSON.stringify(logged.rows), vaultPlaintexts)
      })

      const lookalike = 'sovenc:v1:0123456789abcdef:not-an-envelope:typed-by-a-person'

      await test.step('APP-TABLES-WRITE-ONLY-036: a value typed as sovenc: is encrypted and reads back unchanged', async () => {
        const typed = await request.patch(`/api/tables/app_env/records/${vaultId}`, {
          data: { fields: { secret_value: lookalike } },
        })
        expect(typed.status()).toBe(200)
        const [stored] = await rawVaultValues(executeQuery)
        expect(stored).toMatch(ENVELOPE)
        expect(stored).not.toBe(lookalike)
        expect(JSON.parse((await pullVariable(page)).text)).toEqual({
          name: 'DATABASE_URL',
          value: lookalike,
        })
      })

      /** A pull that fails with a 5xx naming no value, its envelope or an empty value. */
      const expectFailedPull = async (automation?: string): Promise<void> => {
        const pulled = await pullVariable(page, automation)
        expect(pulled.status, pulled.text).toBeGreaterThanOrEqual(500)
        expectNoVaultValue(pulled.text, [...vaultPlaintexts, lookalike])
        expect(pulled.text).not.toContain('"value":""')
      }

      await test.step('APP-TABLES-WRITE-ONLY-030: another key, a moved envelope and a tampered tag each fail the read', async () => {
        const [envelope = ''] = await rawVaultValues(executeQuery)
        await startServerWithSchema(vaultRegressionApp(true), {
          env: vaultEnv(OTHER_KEY).env,
        })
        await expectFailedPull()
        await startServerWithSchema(vaultRegressionApp('migrating'), {
          env: vaultEnv(VAULT_KEY).env,
        })
        await executeQuery(
          `UPDATE app_env SET previous_value = '${envelope}' WHERE id = ${vaultId}`
        )
        await expectFailedPull('pull-previous')
        const tampered = `${envelope.slice(0, -1)}${envelope.endsWith('A') ? 'B' : 'A'}`
        await executeQuery(
          `UPDATE app_env SET previous_value = NULL, secret_value = '${tampered}' WHERE id = ${vaultId}`
        )
        await expectFailedPull()
      })

      await test.step('APP-TABLES-WRITE-ONLY-031: migrating reads a plaintext value stored earlier, true refuses it', async () => {
        await executeQuery(
          `UPDATE app_env SET secret_value = '${VAULT_SECRET}' WHERE id = ${vaultId}`
        )
        expect(JSON.parse((await pullVariable(page)).text)).toEqual({
          name: 'DATABASE_URL',
          value: VAULT_SECRET,
        })
        await startServerWithSchema(vaultRegressionApp(true), {
          env: vaultEnv(VAULT_KEY).env,
        })
        const refused = await pullVariable(page)
        expect(refused.status, refused.text).toBeGreaterThanOrEqual(500)
        expect(refused.text).not.toContain(VAULT_SECRET)
      })

      await test.step('APP-TABLES-WRITE-ONLY-038: a record trigger carries neither the value nor its envelope, a record step reads it', async () => {
        // Its own config: the push automation fires on every write, so it stays
        // out of the steps above, which count rows, runs and history entries.
        await startServerWithSchema(
          { ...vaultApp(true), automations: [pushVaultVariable(webhook.getEndpointUrl())] },
          { ...vaultEnv(VAULT_KEY), freshDatabase: true }
        )
        await createAuthenticatedAdmin({ email: 'push-operator@cloud.example' })
        // The earlier steps posted to the same receiver; read only this step's pushes.
        await webhook.clearPayloads()
        const created = await request.post('/api/tables/app_env/records', {
          data: { fields: { name: 'DATABASE_URL', secret_value: VAULT_SECRET } },
        })
        expect(created.status()).toBe(201)
        await expectTriggerCarriesNoVaultValue(webhook, VAULT_SECRET)
        const { id } = (await created.json()) as { id: string | number }
        const rotated = await request.patch(`/api/tables/app_env/records/${String(id)}`, {
          data: { fields: { secret_value: ROTATED_VAULT_SECRET } },
        })
        expect(rotated.status()).toBe(200)
        await expectTriggerCarriesNoVaultValue(webhook, ROTATED_VAULT_SECRET)
      })

      await test.step('APP-TABLES-WRITE-ONLY-039: a bound page prints the presence flags the records API answers', async () => {
        await signOut()
        await startServerWithSchema(settingsPageApp, { freshDatabase: true })
        await executeQuery(insertHostedApp)
        await createAuthenticatedAdmin({ email: 'camille@cloud.example' })
        const api = await page.request.get('/api/tables/apps/records/1')
        expect(((await api.json()) as { _writeOnly?: unknown })._writeOnly).toEqual({
          sso_client_secret: true,
          signing_key: false,
        })
        await page.goto('/apps/atelier-mercier/settings')
        await expect(page.getByTestId('client-id')).toHaveText(`id:${CLIENT_ID}`)
        await expect(page.getByTestId('secret-presence')).toHaveText('secret-set:true')
        await expect(page.getByTestId('key-presence')).toHaveText('key-set:false')
        expect(await page.content()).not.toContain(CLIENT_SECRET)
      })

      await test.step('APP-TABLES-WRITE-ONLY-048: a neq gate reads the flag of a reader who holds it', async () => {
        await expect(page.getByTestId('key-still-to-set')).toBeVisible()
      })

      await test.step('APP-TABLES-WRITE-ONLY-040: a visibility rule on a presence flag follows the stored value', async () => {
        await expect(page.getByTestId('secret-configured')).toBeVisible()
        await expect(page.getByTestId('secret-missing')).toHaveCount(0)
        await expect(page.getByTestId('key-missing')).toBeVisible()
        await expect(page.getByTestId('key-configured')).toHaveCount(0)
        const stored = await page.request.patch('/api/tables/apps/records/1', {
          data: { fields: { signing_key: SIGNING_KEY } },
        })
        expect(stored.status(), await stored.text()).toBe(200)
        await page.goto('/apps/atelier-mercier/settings')
        await expect(page.getByTestId('key-configured')).toBeVisible()
        await expect(page.getByTestId('key-missing')).toHaveCount(0)
        const html = await settingsHtml(page.request)
        expect(html).not.toContain(CLIENT_SECRET)
        expect(html).not.toContain(SIGNING_KEY)
      })

      await test.step('APP-TABLES-WRITE-ONLY-041: a reader given no flag for a field gets none on the page', async () => {
        await signOut()
        await createAuthenticatedMember({ email: 'noor@cloud.example' })
        await page.goto('/apps/atelier-mercier/settings')
        await expect(page.getByTestId('secret-presence')).toHaveText('secret-set:true')
        await expect(page.getByTestId('secret-configured')).toBeVisible()
        await expect(page.getByTestId('key-configured')).toHaveCount(0)
        await expect(page.getByTestId('key-missing')).toHaveCount(0)
        const html = await settingsHtml(page.request)
        expect(html).not.toContain('key-set:true')
        expect(html).not.toContain('key-set:false')
        expect(html).not.toContain(SIGNING_KEY)
      })

      await test.step('APP-TABLES-WRITE-ONLY-048: a gate on a flag the reader holds none for draws under no operator', async () => {
        await expect(page.getByTestId('secret-configured')).toBeVisible()
        await expect(page.getByTestId('key-still-to-set')).toHaveCount(0)
        await expect(page.getByTestId('key-blank')).toHaveCount(0)
        await expect(page.getByTestId('key-missing')).toHaveCount(0)
        await expect(page.getByTestId('key-configured')).toHaveCount(0)
        const html = await settingsHtml(page.request)
        expect(html).not.toContain('still has to be set')
        expect(html).not.toContain('Signing key: blank')
      })

      await test.step('APP-TABLES-WRITE-ONLY-049: gallery cards read the flags the records API gives each reader', async () => {
        await executeQuery(insertNeighbourApp)
        const card = (slug: string) =>
          page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: slug }) })
        const notice = (slug: string, text: string) => card(slug).getByText(text, { exact: true })
        await page.goto('/apps')
        await waitForIslandReady(page)
        await expect(notice('atelier-mercier', 'Client secret configured')).toBeVisible()
        await expect(notice('studio-baptiste', 'Client secret configured')).toBeVisible()
        await expect(page.getByText('Signing key configured', { exact: true })).toHaveCount(0)
        await expect(page.getByText('Signing key still to set', { exact: true })).toHaveCount(0)
        const html = await page.content()
        expect(html).not.toContain(SIGNING_KEY)
        expect(html).not.toContain(CLIENT_SECRET)
        await signOut()
        await createAuthenticatedAdmin({ email: 'ines@cloud.example' })
        await page.goto('/apps')
        await waitForIslandReady(page)
        await expect(notice('atelier-mercier', 'Signing key configured')).toBeVisible()
        await expect(notice('atelier-mercier', 'Signing key still to set')).toHaveCount(0)
        await expect(notice('studio-baptiste', 'Client secret configured')).toBeVisible()
        await expect(notice('studio-baptiste', 'Signing key configured')).toHaveCount(0)
        await expect(notice('studio-baptiste', 'Signing key still to set')).toBeVisible()
      })

      await test.step('APP-TABLES-WRITE-ONLY-043: a hand-started record step answers presence flags beside the mask', async () => {
        await signOut()
        const endpoint = webhook.getEndpointUrl()
        await startServerWithSchema(
          {
            ...hostingApp,
            automations: [
              ...secretsBackfillApp(endpoint).automations,
              ...secretsBackupApp(endpoint).automations,
            ],
          },
          { freshDatabase: true }
        )
        await executeQuery(insertHostedApp)
        await webhook.clearPayloads()
        await createAuthenticatedMember({ email: 'noor@cloud.example' })
        const started = await page.request.post(
          '/api/automations/backfill-missing-secrets/trigger',
          { data: {} }
        )
        expect(started.ok(), await started.text()).toBe(true)
        const delivered = await webhook.waitForWebhook()
        const body = JSON.parse(delivered.rawBody) as Readonly<Record<string, unknown>>
        expect(String(body['secretSet'])).toBe('true')
        expect(String(body['keySet'])).toBe('false')
        expect(body['secretAsRead']).toBe('***')
        const run = await getLatestRunByName(executeQuery, 'backfill-missing-secrets')
        const steps = await findRunSteps(executeQuery, run.id)
        expect(JSON.stringify({ run, steps })).not.toContain(CLIENT_SECRET)
      })

      await test.step('APP-TABLES-WRITE-ONLY-042: a manual reveal reads the stored value, keeps the mask and audits the field', async () => {
        await executeQuery(`UPDATE apps SET signing_key = '${SIGNING_KEY}' WHERE id = 1`)
        await webhook.clearPayloads()
        await signOut()
        const { user: starter } = await createAuthenticatedAdmin({
          email: 'camille@cloud.example',
        })
        const started = await page.request.post('/api/automations/back-up-sign-in-secret/trigger', {
          data: {},
        })
        expect(started.ok(), await started.text()).toBe(true)
        const answer = await started.text()
        const runId = (JSON.parse(answer) as { id?: string }).id ?? ''
        const delivered = await webhook.waitForWebhook()
        expect(delivered.rawBody).toContain(CLIENT_SECRET)
        expect((JSON.parse(delivered.rawBody) as Record<string, unknown>)['signingKey']).toBe('***')
        expect(answer).not.toContain(CLIENT_SECRET)
        const run = await getLatestRunByName(executeQuery, 'back-up-sign-in-secret')
        expect(
          JSON.stringify({ run, steps: await findRunSteps(executeQuery, run.id) })
        ).not.toContain(CLIENT_SECRET)
        const audit = await page.request.get(
          `/api/admin/audit-log?action=${encodeURIComponent(REVEAL_AUDIT_ACTION)}`
        )
        const auditText = await audit.text()
        const { items } = JSON.parse(auditText) as { items: { action: string }[] }
        const revealed = items.filter((entry) => entry.action === REVEAL_AUDIT_ACTION)
        expect(revealed).toHaveLength(1)
        expect(revealed[0]).toMatchObject({
          actor: { id: starter.id },
          resource: { type: 'automation.run', id: runId },
          metadata: { automation: 'back-up-sign-in-secret', fields: ['apps.sso_client_secret'] },
        })
        expect(auditText).not.toContain(CLIENT_SECRET)
      })

      await test.step('APP-TABLES-WRITE-ONLY-045: a bound edit form draws each write-only field empty, saying Set or Not set', async () => {
        await signOut()
        await startServerWithSchema(editFormApp, { freshDatabase: true })
        await executeQuery(insertHostedApp)
        await createAuthenticatedAdmin({ email: 'camille@cloud.example' })
        await openSignInForm(page)
        const form = page.locator('#app-sign-in-form')
        await expect(form.locator('[name="sso_client_secret"]')).toHaveValue('')
        await expect(form.locator('[name="signing_key"]')).toHaveValue('')
        await expect(
          fieldOf(page, 'sso_client_secret').getByText('Set', { exact: true })
        ).toBeVisible()
        await expect(
          fieldOf(page, 'signing_key').getByText('Not set', { exact: true })
        ).toBeVisible()
        const html = await (await page.request.get('/apps/atelier-mercier/sign-in')).text()
        expect(html).toContain(CLIENT_ID)
        expect(html).not.toContain(CLIENT_SECRET)
      })

      await test.step('APP-TABLES-WRITE-ONLY-046: an empty control keeps the stored value, a typed one replaces it', async () => {
        const form = page.locator('#app-sign-in-form')
        await form.locator('[name="sso_client_id"]').fill('client-7f3a-cloud-sign-in-v2')
        await form.getByRole('button', { name: 'Save' }).click()
        await expect
          .poll(async () => (await storedRow(executeQuery)).clientId, { timeout: 10_000 })
          .toBe('client-7f3a-cloud-sign-in-v2')
        expect(await storedSecret(executeQuery)).toBe(CLIENT_SECRET)
        await page.goto('/apps/atelier-mercier/sign-in')
        await waitForIslandReady(page)
        await form.locator('[name="sso_client_secret"]').fill(ROTATED_SECRET)
        await form.getByRole('button', { name: 'Save' }).click()
        await expect
          .poll(async () => storedSecret(executeQuery), { timeout: 10_000 })
          .toBe(ROTATED_SECRET)
        const html = await (await page.request.get('/apps/atelier-mercier/sign-in')).text()
        expect(html).not.toContain(ROTATED_SECRET)
      })

      await test.step('APP-TABLES-WRITE-ONLY-046: a control holding only spaces keeps the stored value too', async () => {
        await page.goto('/apps/atelier-mercier/sign-in')
        await waitForIslandReady(page)
        const form = page.locator('#app-sign-in-form')
        await form.locator('[name="sso_client_id"]').fill('client-7f3a-cloud-sign-in-v3')
        await form.locator('[name="sso_client_secret"]').fill('   ')
        await form.getByRole('button', { name: 'Save' }).click()
        await expect
          .poll(async () => (await storedRow(executeQuery)).clientId, { timeout: 10_000 })
          .toBe('client-7f3a-cloud-sign-in-v3')
        expect(await storedSecret(executeQuery)).toBe(ROTATED_SECRET)
      })

      await test.step('APP-TABLES-WRITE-ONLY-047: no control where the write rule refuses, and a forged post changes nothing', async () => {
        await signOut()
        await createAuthenticatedMember({ email: 'noor@cloud.example' })
        await page.goto('/apps/atelier-mercier/sign-in')
        await waitForIslandReady(page)
        const form = page.locator('#app-sign-in-form')
        await expect(form.locator('[name="sso_client_secret"]')).toBeVisible()
        await expect(form.locator('[name="signing_key"]')).toHaveCount(0)
        const forged = await page.request.post('/api/tables/apps/records/1/update', {
          form: {
            sso_client_id: 'client-7f3a-cloud-sign-in-v2',
            signing_key: 'sigkey-EXAMPLE-forged',
          },
        })
        expect(forged.status()).toBeLessThan(500)
        expect((await storedRow(executeQuery)).signingKey ?? '').toBe('')
      })
    }
  )
})
