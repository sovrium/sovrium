/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test, expect } from '@playwright/test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { importReportSchema, type ImportReport } from '@/domain/models/import/import-report'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { SqliteTestManager } from '@/specs/fixtures/database'
import {
  startImportVendorServer,
  type ImportVendorServerOptions,
} from '@/specs/fixtures/import-vendor-server'
import { readConfigText } from '@/specs/helpers/app-layout'

/**
 * E2E Tests for `sovrium import` — n8n instances and Webflow forms
 *
 * Source: docs/user-stories/as-developer/cli/import/n8n-webflow.md
 *
 * Two sources read through their APIs: an n8n instance's workflow list, and a
 * Webflow site's webhooks, forms and submissions. Both are fetched from the
 * fake vendor server, which serves the contracts pinned under
 * `scripts/baselines/import-sources/{n8n,webflow}/`. The last criterion holds
 * for every source: an HTTP step whose URL is itself a credential never writes
 * that URL into the config.
 *
 * Decision: ADR-022 amendment A14.
 */

/** The pinned contracts. */
const IMPORT_SOURCES = resolve('scripts', 'baselines', 'import-sources')

/** An n8n Cloud instance, reached through the fake vendor server, and its API key. */
const N8N = {
  uri: 'n8n:https://acme.app.n8n.cloud',
  env: { N8N_API_KEY: 'n8n_api_spec_3f9c1a7e5b' },
  list: join(
    IMPORT_SOURCES,
    'n8n',
    'api-v1-2026-10-19',
    'samples',
    'list-workflows.synthetic.json'
  ),
} as const

/**
 * The pinned Webflow site (`webflow/2026-10-19/samples/`): three forms with
 * three submissions each, and a `form_submission` webhook on the Email Form
 * posting to webhook.site.
 */
const WEBFLOW = {
  uri: 'webflow:580e63e98c9a982ac9b8b741',
  env: { WEBFLOW_TOKEN: 'wf_spec_site_token_0123456789' },
  formIds: ['580ff8d7ba3e45ba9fe588e9', '589a331aa51e760df7ccb89e', '5f1a2b3c4d5e6f7a8b9c0d10'],
  forms: [
    { name: 'email-form', table: 'email_form_responses', columns: ['name', 'email'] },
    { name: 'name-form', table: 'name_form_responses', columns: ['name'] },
    {
      name: 'quote-request',
      table: 'quote_request_responses',
      columns: ['company', 'email', 'phone', 'seats'],
    },
  ],
  responses: 3,
  automation: 'webflow-email-form-submission',
  envVar: 'WEBFLOW_WEBHOOK_EMAIL_FORM_URL',
  target: 'https://webhook.site/7f7f7f7f-7f7f-7f7f-7f7f-7f7f7f7f7f7f',
} as const

/**
 * A workflow whose HTTP steps call URLs that are credentials: a Zapier catch
 * hook, an API answering a token in its query, and an n8n webhook path.
 */
const CREDENTIAL_URLS = {
  zapier: 'https://hooks.zapier.com/hooks/catch/1234567/abcdef1/',
  token: 'https://api.harbour-logistics.example/v2/shipments?token=sk_live_4f2a9c',
  n8n: 'https://acme.app.n8n.cloud/webhook/4b1e7c2d-signups',
} as const

/** One n8n node, as `n8n export:workflow` writes it. */
const node = (
  name: string,
  type: string,
  parameters: Record<string, unknown>,
  x: number
): Record<string, unknown> => ({
  parameters,
  id: `${name.toLowerCase().replaceAll(' ', '-')}-0000-4000-8000-000000000000`,
  name,
  type,
  typeVersion: 1,
  position: [x, 300],
})

const FORWARD_SIGNUPS = {
  name: 'Forward signups',
  active: true,
  nodes: [
    node(
      'Every hour',
      'n8n-nodes-base.scheduleTrigger',
      { rule: { interval: [{ field: 'cronExpression', expression: '0 * * * *' }] } },
      0
    ),
    node(
      'Tell Zapier',
      'n8n-nodes-base.httpRequest',
      { method: 'POST', url: CREDENTIAL_URLS.zapier },
      300
    ),
    node(
      'List shipments',
      'n8n-nodes-base.httpRequest',
      { method: 'GET', url: CREDENTIAL_URLS.token },
      600
    ),
    node(
      'Call n8n',
      'n8n-nodes-base.httpRequest',
      { method: 'POST', url: CREDENTIAL_URLS.n8n },
      900
    ),
  ],
  connections: {
    'Every hour': { main: [[{ node: 'Tell Zapier', type: 'main', index: 0 }]] },
    'Tell Zapier': { main: [[{ node: 'List shipments', type: 'main', index: 0 }]] },
    'List shipments': { main: [[{ node: 'Call n8n', type: 'main', index: 0 }]] },
  },
}

/** The env variable each credential step reads, and the host the report names. */
const CREDENTIAL_STEPS = [
  { step: 'tell_zapier', env: 'FORWARD_SIGNUPS_TELL_ZAPIER_URL', host: 'hooks.zapier.com' },
  {
    step: 'list_shipments',
    env: 'FORWARD_SIGNUPS_LIST_SHIPMENTS_URL',
    host: 'api.harbour-logistics.example',
  },
  { step: 'call_n8n', env: 'FORWARD_SIGNUPS_CALL_N8N_URL', host: 'acme.app.n8n.cloud' },
] as const

interface FakeVendor {
  readonly env: Readonly<Record<string, string>>
  readonly requests: () => readonly {
    readonly tool: string
    readonly method: string
    readonly query: Readonly<Record<string, string>>
    readonly headers: Readonly<Record<string, string>>
  }[]
  readonly close: () => Promise<void>
}

const startFakeVendor = async (refuse?: ImportVendorServerOptions['refuse']): Promise<FakeVendor> =>
  startImportVendorServer({ pageSize: 2, ...(refuse ? { refuse } : {}) })

/** A site token without the `sites:read` scope: Webflow refuses its webhooks list. */
const WEBHOOKS_REFUSED = [
  { tool: 'webflow', path: '/v2/sites/{site_id}/webhooks', status: 403 },
] as const

/** The second pinned Webflow site, whose Member sign-up form has a Password field. */
const MEMBER_SITE = { uri: 'webflow:6a1b2c3d4e5f6a7b8c9d0e1f', env: WEBFLOW.env } as const

interface Workspace {
  readonly dir: string
  readonly configPath: string
  readonly db: SqliteTestManager
  readonly env: Record<string, string>
  readonly cleanup: () => Promise<void>
}

/** A project with a config and an isolated SQLite file. */
async function workspace(): Promise<Workspace> {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-import-n8n-webflow-'))
  const configPath = join(dir, 'app.yaml')
  await writeFile(configPath, 'name: northwind-ops\n', 'utf-8')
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

function runFetch(
  ws: Workspace,
  vendor: FakeVendor,
  source: { readonly uri: string; readonly env: Readonly<Record<string, string>> },
  out: string
): ReturnType<typeof captureCliCommand> {
  return captureCliCommand('import', ['fetch', source.uri, '--out', out], {
    cwd: ws.dir,
    env: { ...vendor.env, ...source.env },
  })
}

/** Fetch a source into `<dir>/<folder>` and expect it to succeed. */
async function fetchSnapshot(
  ws: Workspace,
  vendor: FakeVendor,
  source: { readonly uri: string; readonly env: Readonly<Record<string, string>> },
  folder: string
): Promise<string> {
  const out = join(ws.dir, folder)
  const fetched = await runFetch(ws, vendor, source, out)
  expect(fetched.exitCode, fetched.stderr).toBe(0)
  return out
}

async function expectReport(
  ws: Workspace,
  args: readonly string[],
  configPath = ws.configPath
): Promise<ImportReport> {
  const result = await captureCliCommand('import', [...args, '--config', configPath, '--json'], {
    cwd: ws.dir,
    env: ws.env,
  })
  expect(result.exitCode, result.stderr).toBe(0)
  return decodeOrThrow(importReportSchema)(JSON.parse(result.stdout))
}

interface WrittenConfig {
  readonly automations?: readonly {
    readonly name: string
    readonly enabled?: boolean
    readonly trigger?: Record<string, unknown>
    readonly actions: readonly { readonly name: string; readonly props?: Record<string, unknown> }[]
  }[]
  readonly env?: readonly { readonly key: string; readonly required?: boolean }[]
  readonly forms?: readonly {
    readonly name: string
    readonly submitTo: { readonly table?: string }
    readonly fields: readonly { readonly column?: string }[]
  }[]
  readonly tables?: readonly {
    readonly name: string
    readonly fields: readonly { readonly name: string }[]
  }[]
}

async function readConfig(configPath: string): Promise<WrittenConfig> {
  return Bun.YAML.parse(await readConfigText(configPath)) as never
}

/** Every file under a directory, relative, sorted. */
async function listTree(dir: string): Promise<readonly string[]> {
  return (await readdir(dir, { recursive: true })).map(String).toSorted()
}

/** The text of every file under a folder, to grep a whole snapshot for a secret. */
async function allText(dir: string): Promise<string> {
  const files = await listTree(dir)
  const contents = await Promise.all(
    files.map(async (file) => {
      const full = join(dir, file)
      return (await stat(full)).isFile() ? readFile(full, 'utf-8') : ''
    })
  )
  return contents.join('\n')
}

const exists = async (path: string): Promise<boolean> =>
  stat(path).then(
    () => true,
    () => false
  )

/** The n8n URLs a fetch must refuse, each with the reason it gives. */
const UNSAFE_N8N_URLS = [
  { uri: 'n8n:http://n8n.harbour-logistics.example', reason: 'must use https' },
  {
    uri: 'n8n:https://admin:hunter2-secret@acme.app.n8n.cloud',
    reason: 'may not carry a user name, a password, a query',
  },
  {
    uri: 'n8n:https://acme.app.n8n.cloud/?token=n8n-query-secret',
    reason: 'may not carry a user name, a password, a query',
  },
] as const

test.describe('US-CLI-IMPORT-N8N-WEBFLOW: sovrium import — n8n instances and Webflow forms', () => {
  test(
    'CLI-IMPORT-N8N-WEBFLOW-001: Fetching an n8n instance snapshots every page of its workflows with GET requests only, following the cursor and excluding pinned data',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the fake vendor server serving the pinned n8n workflows list, and an API key
      const ws = await workspace()
      const vendor = await startFakeVendor()
      try {
        // WHEN: the n8n Cloud instance is fetched
        const out = await fetchSnapshot(ws, vendor, N8N, 'n8n-snapshot')

        // THEN: both pages of the list are in the snapshot, under an n8n API manifest
        const manifest = JSON.parse(await readFile(join(out, 'snapshot.json'), 'utf-8')) as Record<
          string,
          unknown
        >
        expect(manifest).toMatchObject({ tool: 'n8n', exportKind: 'api' })
        expect(await listTree(join(out, 'raw', 'workflows'))).toEqual([
          'page-0001.json',
          'page-0002.json',
        ])

        // AND: every request was a GET asking n8n to leave pinned data out, the second
        // following the cursor the first answered, with the key in a header only
        const requests = vendor.requests().filter((request) => request.tool === 'n8n')
        expect(requests).toHaveLength(2)
        for (const request of requests) {
          expect(request.method).toBe('GET')
          expect(request.query.excludePinnedData).toBe('true')
          expect(request.headers['x-n8n-api-key']).toBe(N8N.env.N8N_API_KEY)
        }
        expect(requests[0]?.query.cursor).toBeUndefined()
        expect(requests[1]?.query.cursor).toBeDefined()
        expect(await allText(out)).not.toContain(N8N.env.N8N_API_KEY)
      } finally {
        await vendor.close()
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-N8N-WEBFLOW-002: An n8n URL over plain http off the loopback host, or carrying a user name, a password or a query, is refused without being repeated',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a project and the fake vendor server, which must receive nothing
      const ws = await workspace()
      const vendor = await startFakeVendor()
      try {
        for (const { uri, reason } of UNSAFE_N8N_URLS) {
          // WHEN: each unsafe URL is fetched
          const out = join(ws.dir, 'refused')
          const result = await runFetch(ws, vendor, { uri, env: N8N.env }, out)

          // THEN: it is refused with the reason, the URL and its secret never echoed
          expect(result.exitCode, uri).toBe(1)
          expect(result.stderr).toContain(reason)
          const output = `${result.stdout}\n${result.stderr}`
          expect(output).not.toContain(uri.slice('n8n:'.length))
          expect(output).not.toContain('secret')
          expect(await exists(out)).toBe(false)
        }
        expect(vendor.requests()).toEqual([])

        // AND: plain http to the loopback host is accepted
        const loopback = await runFetch(
          ws,
          vendor,
          { uri: 'n8n:http://127.0.0.1:5678', env: N8N.env },
          join(ws.dir, 'local')
        )
        expect(loopback.exitCode, loopback.stderr).toBe(0)
      } finally {
        await vendor.close()
        await ws.cleanup()
      }
    }
  )

  test(
    "CLI-IMPORT-N8N-WEBFLOW-003: Fetching a Webflow site writes its webhooks, its form pages and each form's submission pages",
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the fake vendor server serving the pinned Webflow site, with three forms
      const ws = await workspace()
      const vendor = await startFakeVendor()
      try {
        // WHEN: the site is fetched
        const out = await fetchSnapshot(ws, vendor, WEBFLOW, 'webflow-snapshot')

        // THEN: the webhooks list and both pages of the forms list are in the snapshot
        const raw = await listTree(join(out, 'raw'))
        expect(raw).toContain('webhooks.json')
        expect(raw).toEqual(
          expect.arrayContaining(['forms/page-0001.json', 'forms/page-0002.json'])
        )

        // AND: each form has its own submission pages
        for (const formId of WEBFLOW.formIds) {
          expect(raw).toContain(`forms/${formId}/submissions-0001.json`)
        }

        // AND: nothing was refused, and every request was a GET
        expect(raw).not.toContain('sovrium-unread.json')
        expect(
          vendor
            .requests()
            .filter((request) => request.tool === 'webflow' && request.method !== 'GET')
        ).toEqual([])
      } finally {
        await vendor.close()
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-N8N-WEBFLOW-004: A Webflow site whose webhooks cannot be listed is still fetched, and the snapshot records what was not read',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a fake Webflow API that refuses the webhooks list with 403
      const ws = await workspace()
      const vendor = await startFakeVendor(WEBHOOKS_REFUSED)
      try {
        // WHEN: the site is fetched
        const out = await fetchSnapshot(ws, vendor, WEBFLOW, 'webflow-snapshot')

        // THEN: the fetch succeeded with the forms, and recorded the refused webhooks list
        expect(await exists(join(out, 'raw', 'webhooks.json'))).toBe(false)
        expect(await exists(join(out, 'raw', 'forms', 'page-0001.json'))).toBe(true)
        const unread = JSON.parse(
          await readFile(join(out, 'raw', 'sovrium-unread.json'), 'utf-8')
        ) as readonly { readonly resource: string; readonly status: number }[]
        expect(unread).toContainEqual(
          expect.objectContaining({ resource: 'webhooks', status: 403 })
        )
      } finally {
        await vendor.close()
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-N8N-WEBFLOW-005: An n8n snapshot converts into the same automations and report as the same workflows exported to a file',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a snapshot of the n8n instance, and the same workflows as an export file
      const ws = await workspace()
      const vendor = await startFakeVendor()
      try {
        const snapshot = await fetchSnapshot(ws, vendor, N8N, 'n8n-snapshot')
        const exported = join(ws.dir, 'workflows.json')
        const list = JSON.parse(await readFile(N8N.list, 'utf-8')) as { readonly data: unknown }
        await writeFile(exported, JSON.stringify(list.data, null, 2), 'utf-8')

        // WHEN: both are converted (dry run)
        const fromSnapshot = await expectReport(ws, [snapshot])
        const fromFile = await expectReport(ws, [exported])

        // THEN: the snapshot is read as an n8n API fetch and the file as an n8n export
        expect(fromSnapshot.source).toMatchObject({ tool: 'n8n', exportKind: 'api' })
        expect(fromFile.source).toMatchObject({ tool: 'n8n', exportKind: 'json' })

        // AND: everything but the source is identical: automations, TODOs and fallbacks
        const { source: _snapshotSource, ...snapshotRest } = fromSnapshot
        const { source: _fileSource, ...fileRest } = fromFile
        expect(snapshotRest).toEqual(fileRest)
        expect(snapshotRest.automations?.created.length).toBeGreaterThan(0)
      } finally {
        await vendor.close()
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-N8N-WEBFLOW-006: A workflow archived in n8n is imported disabled, and the report notes it was archived',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a snapshot of an n8n instance holding an archived workflow
      const ws = await workspace()
      const vendor = await startFakeVendor()
      try {
        const snapshot = await fetchSnapshot(ws, vendor, N8N, 'n8n-snapshot')

        // WHEN: it is written
        const report = await expectReport(ws, [snapshot, '--write'])

        // THEN: the archived workflow is an automation, disabled like every other
        const archived = (await readConfig(ws.configPath)).automations?.find(
          (automation) => automation.name === 'legacy-invoice-sync'
        )
        expect(archived?.enabled).toBe(false)

        // AND: the report says it was archived in n8n
        expect(report.unmapped).toContainEqual(
          expect.objectContaining({
            domain: 'automations',
            reason: expect.stringContaining('Archived in n8n'),
          })
        )
      } finally {
        await vendor.close()
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-N8N-WEBFLOW-007: A Webflow form webhook becomes a disabled automation triggered by the imported form, posting to a URL read from the environment',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a snapshot of the pinned Webflow site, whose Email Form posts to webhook.site
      const ws = await workspace()
      const vendor = await startFakeVendor()
      try {
        const snapshot = await fetchSnapshot(ws, vendor, WEBFLOW, 'webflow-snapshot')

        // WHEN: it is written
        const report = await expectReport(ws, [snapshot, '--write'])

        // THEN: the webhook is a disabled automation, triggered by the imported form
        const written = await readConfig(ws.configPath)
        const automation = written.automations?.find(
          (candidate) => candidate.name === WEBFLOW.automation
        )
        expect(automation?.enabled).toBe(false)
        expect(automation?.trigger).toEqual({ type: 'form', form: WEBFLOW.forms[0].name })

        // AND: its HTTP step posts to a URL read from the environment, never the literal one
        expect(automation?.actions).toEqual([
          expect.objectContaining({
            props: expect.objectContaining({ method: 'POST', url: `$env.${WEBFLOW.envVar}` }),
          }),
        ])
        expect(written.env).toContainEqual({
          key: WEBFLOW.envVar,
          required: false,
          description: expect.any(String),
        })
        expect(await readConfigText(ws.configPath)).not.toContain(WEBFLOW.target)

        // AND: the report says the webhook now fires from Sovrium, and that Logic is not
        // imported because Webflow's API has no endpoint for it, with no product history
        expect(report.unmapped).toContainEqual(
          expect.objectContaining({
            domain: 'automations',
            reason: expect.stringContaining('now fires from Sovrium'),
          })
        )
        expect(report.automations?.neverImportable).toContainEqual(
          expect.objectContaining({
            what: 'Webflow Logic flows',
            reason: expect.stringContaining("Webflow's Data API has no endpoint for Logic flows"),
          })
        )
        expect(JSON.stringify(report.automations?.neverImportable)).not.toContain('2025-06-27')
        expect(
          (await captureCliCommand('validate', [ws.configPath], { cwd: ws.dir })).exitCode
        ).toBe(0)
      } finally {
        await vendor.close()
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-N8N-WEBFLOW-008: An HTTP step whose URL is a credential reads it from an environment variable the import declares, and the URL is written nowhere',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an n8n export calling a Zapier catch hook, a token-in-query API and an n8n webhook
      const ws = await workspace()
      try {
        const exportPath = join(ws.dir, 'forward-signups.json')
        await writeFile(exportPath, JSON.stringify([FORWARD_SIGNUPS], null, 2), 'utf-8')

        // WHEN: it is written, the report saved beside the config
        const reportPath = join(ws.dir, 'import-report.json')
        const report = await expectReport(ws, [exportPath, '--write', '--report', reportPath])

        // THEN: each step reads its URL from its own variable, declared and not required
        const written = await readConfig(ws.configPath)
        const actions = written.automations?.[0]?.actions ?? []
        for (const { step, env } of CREDENTIAL_STEPS) {
          expect(actions.find((action) => action.name === step)?.props?.url, step).toBe(
            `$env.${env}`
          )
          expect(written.env).toContainEqual(expect.objectContaining({ key: env, required: false }))
        }

        // AND: the report tells the operator to set each variable, naming only the host
        for (const { env, host } of CREDENTIAL_STEPS) {
          expect(report.unmapped).toContainEqual(
            expect.objectContaining({
              domain: 'automations',
              fallback: `$env.${env}`,
              reason: expect.stringContaining(`The address on ${host} is a credential`),
            })
          )
        }

        // AND: no literal URL is in the config, the printed report or the saved one
        const config = await readConfigText(ws.configPath)
        const saved = await readFile(reportPath, 'utf-8')
        for (const url of Object.values(CREDENTIAL_URLS)) {
          expect(config).not.toContain(url)
          expect(JSON.stringify(report)).not.toContain(url)
          expect(saved).not.toContain(url)
        }
        expect(`${config}${saved}`).not.toContain('sk_live_4f2a9c')
        expect(
          (await captureCliCommand('validate', [ws.configPath], { cwd: ws.dir })).exitCode
        ).toBe(0)
      } finally {
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-N8N-WEBFLOW-009: Webflow forms become forms writing to their own responses tables, and their submissions are seeded as records',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a snapshot of the pinned Webflow site, read through its Forms API
      const ws = await workspace()
      const vendor = await startFakeVendor()
      try {
        const snapshot = await fetchSnapshot(ws, vendor, WEBFLOW, 'webflow-snapshot')

        // WHEN: it is imported with --write --apply
        const report = await expectReport(ws, [snapshot, '--write', '--apply'])

        // THEN: each form is table-bound to its own responses table, one field per question
        const config = await readConfig(ws.configPath)
        for (const { name, table, columns } of WEBFLOW.forms) {
          const form = config.forms?.find((entry) => entry.name === name)
          expect(form?.submitTo.table, name).toBe(table)
          expect(form?.fields.map((field) => field.column)).toEqual([...columns])

          // AND: its submissions are the rows of that table
          const seeded = await ws.db.executeQuery(`SELECT COUNT(*) AS n FROM ${table}`)
          expect(Number(seeded.rows[0]?.n), table).toBe(WEBFLOW.responses)
        }

        // AND: the report says once per form what Webflow's Forms API does not expose
        expect(
          report.unmapped.filter((entry) => entry.domain === 'forms' && entry.kind === 'rule')
        ).toHaveLength(WEBFLOW.forms.length)
      } finally {
        await vendor.close()
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-N8N-WEBFLOW-010: A Webflow Password field is never imported, neither the field nor any answer it received',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a snapshot of a Webflow site whose Member sign-up form has a Password field
      const ws = await workspace()
      const vendor = await startFakeVendor()
      try {
        const snapshot = await fetchSnapshot(ws, vendor, MEMBER_SITE, 'webflow-snapshot')

        // WHEN: it is written
        const report = await expectReport(ws, [snapshot, '--write'])

        // THEN: neither the form nor its responses table carries a password column
        const config = await readConfig(ws.configPath)
        const form = config.forms?.find((entry) => entry.name === 'member-sign-up')
        expect(form?.fields.map((field) => field.column)).not.toContain('password')
        const table = config.tables?.find((entry) => entry.name === 'member_sign_up_responses')
        expect(table?.fields.map((field) => field.name)).not.toContain('password')

        // AND: no seed row holds an answer to it, and the report says it was dropped
        const seed = await readFile(
          join(ws.dir, 'seed', 'import', 'member_sign_up_responses.yaml'),
          'utf-8'
        )
        expect(seed).not.toContain('password')
        expect(report.unmapped).toContainEqual(
          expect.objectContaining({
            domain: 'forms',
            reason:
              'A Password field is never imported: neither the field nor any answer it received.',
          })
        )
      } finally {
        await vendor.close()
        await ws.cleanup()
      }
    }
  )

  // ==========================================================================
  // REGRESSION TEST (@regression) ONE test for the file.
  // ==========================================================================
  test(
    'CLI-IMPORT-N8N-WEBFLOW-REGRESSION: A developer moves an n8n instance and a Webflow site into Sovrium with no credential in the config',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      const ws = await workspace()
      const vendor = await startFakeVendor()
      try {
        await test.step('CLI-IMPORT-N8N-WEBFLOW-002: an unsafe n8n URL is refused without being echoed', async () => {
          for (const { uri } of UNSAFE_N8N_URLS) {
            const result = await runFetch(ws, vendor, { uri, env: N8N.env }, join(ws.dir, 'x'))
            expect(result.exitCode, uri).toBe(1)
            expect(`${result.stdout}${result.stderr}`).not.toContain('secret')
          }
          expect(vendor.requests()).toEqual([])
        })

        const n8nSnapshot = join(ws.dir, 'n8n-snapshot')

        await test.step('CLI-IMPORT-N8N-WEBFLOW-001: an n8n instance is fetched with GET, cursor and no pinned data', async () => {
          await fetchSnapshot(ws, vendor, N8N, 'n8n-snapshot')
          const requests = vendor.requests().filter((request) => request.tool === 'n8n')
          expect(requests.map((request) => request.query.excludePinnedData)).toEqual([
            'true',
            'true',
          ])
          expect(requests[1]?.query.cursor).toBeDefined()
          expect(await allText(n8nSnapshot)).not.toContain(N8N.env.N8N_API_KEY)
        })

        await test.step('CLI-IMPORT-N8N-WEBFLOW-005: the n8n snapshot converts like the export file', async () => {
          const exported = join(ws.dir, 'workflows.json')
          const list = JSON.parse(await readFile(N8N.list, 'utf-8')) as { readonly data: unknown }
          await writeFile(exported, JSON.stringify(list.data), 'utf-8')
          const { source: _a, ...fromSnapshot } = await expectReport(ws, [n8nSnapshot])
          const { source: _b, ...fromFile } = await expectReport(ws, [exported])
          expect(fromSnapshot).toEqual(fromFile)
        })

        await test.step('CLI-IMPORT-N8N-WEBFLOW-006: an archived n8n workflow is imported disabled and noted', async () => {
          const archivedConfig = join(ws.dir, 'archived.yaml')
          await writeFile(archivedConfig, 'name: northwind-ops\n', 'utf-8')
          const report = await expectReport(ws, [n8nSnapshot, '--write'], archivedConfig)
          const archived = (await readConfig(archivedConfig)).automations?.find(
            (automation) => automation.name === 'legacy-invoice-sync'
          )
          expect(archived?.enabled).toBe(false)
          expect(report.unmapped).toContainEqual(
            expect.objectContaining({
              domain: 'automations',
              reason: expect.stringContaining('Archived in n8n'),
            })
          )
        })

        await test.step('CLI-IMPORT-N8N-WEBFLOW-008: a credential URL is read from a declared variable and written nowhere', async () => {
          const exportPath = join(ws.dir, 'forward-signups.json')
          await writeFile(exportPath, JSON.stringify([FORWARD_SIGNUPS]), 'utf-8')
          const credentialConfig = join(ws.dir, 'credentials.yaml')
          await writeFile(credentialConfig, 'name: northwind-ops\n', 'utf-8')
          await expectReport(ws, [exportPath, '--write'], credentialConfig)
          const written = await readConfig(credentialConfig)
          for (const { env } of CREDENTIAL_STEPS) {
            expect(written.env).toContainEqual(
              expect.objectContaining({ key: env, required: false })
            )
          }
          const config = await readConfigText(credentialConfig)
          for (const url of Object.values(CREDENTIAL_URLS)) expect(config).not.toContain(url)
        })

        const webflowSnapshot = join(ws.dir, 'webflow-snapshot')

        await test.step('CLI-IMPORT-N8N-WEBFLOW-003: the Webflow site snapshot holds its webhooks, forms and submissions', async () => {
          await fetchSnapshot(ws, vendor, WEBFLOW, 'webflow-snapshot')
          const raw = await listTree(join(webflowSnapshot, 'raw'))
          expect(raw).toContain('webhooks.json')
          for (const formId of WEBFLOW.formIds) {
            expect(raw).toContain(`forms/${formId}/submissions-0001.json`)
          }
        })

        await test.step('CLI-IMPORT-N8N-WEBFLOW-004: a refused webhooks list is recorded and the fetch still succeeds', async () => {
          const refusing = await startFakeVendor(WEBHOOKS_REFUSED)
          try {
            const out = await fetchSnapshot(ws, refusing, WEBFLOW, 'webflow-refused')
            expect(await exists(join(out, 'raw', 'webhooks.json'))).toBe(false)
            expect(await exists(join(out, 'raw', 'forms', 'page-0001.json'))).toBe(true)
            const unread = JSON.parse(
              await readFile(join(out, 'raw', 'sovrium-unread.json'), 'utf-8')
            ) as readonly { readonly resource: string; readonly status: number }[]
            expect(unread).toContainEqual(
              expect.objectContaining({ resource: 'webhooks', status: 403 })
            )
          } finally {
            await refusing.close()
          }
        })

        await test.step('CLI-IMPORT-N8N-WEBFLOW-009: Webflow forms write to their own tables, submissions seeded', async () => {
          await expectReport(ws, [webflowSnapshot, '--write', '--apply'])
          const config = await readConfig(ws.configPath)
          for (const { name, table } of WEBFLOW.forms) {
            expect(config.forms?.find((entry) => entry.name === name)?.submitTo.table).toBe(table)
            const seeded = await ws.db.executeQuery(`SELECT COUNT(*) AS n FROM ${table}`)
            expect(Number(seeded.rows[0]?.n)).toBe(WEBFLOW.responses)
          }
        })

        await test.step('CLI-IMPORT-N8N-WEBFLOW-007: the form webhook is a disabled form-triggered automation', async () => {
          const config = await readConfig(ws.configPath)
          const automation = config.automations?.find(
            (candidate) => candidate.name === WEBFLOW.automation
          )
          expect(automation?.enabled).toBe(false)
          expect(automation?.trigger).toEqual({ type: 'form', form: WEBFLOW.forms[0].name })
          expect(automation?.actions[0]?.props?.url).toBe(`$env.${WEBFLOW.envVar}`)
          expect(await readConfigText(ws.configPath)).not.toContain(WEBFLOW.target)
        })

        await test.step('CLI-IMPORT-N8N-WEBFLOW-010: a Webflow Password field is never imported', async () => {
          const memberSnapshot = await fetchSnapshot(ws, vendor, MEMBER_SITE, 'member-snapshot')
          const memberConfig = join(ws.dir, 'members.yaml')
          await writeFile(memberConfig, 'name: northwind-ops\n', 'utf-8')
          const report = await expectReport(ws, [memberSnapshot, '--write'], memberConfig)
          const config = await readConfig(memberConfig)
          const form = config.forms?.find((entry) => entry.name === 'member-sign-up')
          expect(form?.fields.map((field) => field.column)).not.toContain('password')
          const table = config.tables?.find((entry) => entry.name === 'member_sign_up_responses')
          expect(table?.fields.map((field) => field.name)).not.toContain('password')
          const seed = await readFile(
            join(ws.dir, 'seed', 'import', 'member_sign_up_responses.yaml'),
            'utf-8'
          )
          expect(seed).not.toContain('password')
          expect(report.unmapped).toContainEqual(
            expect.objectContaining({
              domain: 'forms',
              reason:
                'A Password field is never imported: neither the field nor any answer it received.',
            })
          )
        })
      } finally {
        await vendor.close()
        await ws.cleanup()
      }
    }
  )
})
