/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { test, expect } from '@playwright/test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { importReportSchema, type ImportReport } from '@/domain/models/import/import-report'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { startImportVendorServer } from '@/specs/fixtures/import-vendor-server'
import { readConfigText } from '@/specs/helpers/app-layout'

/**
 * E2E Tests for `sovrium import` — automations
 *
 * Source: docs/user-stories/as-developer/cli/import/automations.md
 *
 * n8n workflows, Make blueprints, Zapier exports and Retool workflow exports
 * become `automations[]` entries through one graph model and one committed
 * registry per source. EVERY imported automation is written `enabled: false`;
 * whatever does not translate is a TODO quoting the original.
 *
 * The n8n specs carry their workflows inline, in the exact shape `n8n
 * export:workflow --all` writes (an array of `{ name, active, nodes,
 * connections }`); the Make, Zapier and Retool specs read the exports pinned
 * under `scripts/baselines/import-sources/`.
 *
 * Decision: ADR-022 amendment A14.
 */

/**
 * The pinned exports of the automation sources. A real capture is the contract
 * wherever one exists: Make's is the `sovrium-fixture-lead-routing` scenario
 * exported from a Free-plan sandbox, and Retool's is a sandbox workflow (a
 * webhook start, a JavaScript block and a Branch). Zapier stays on its
 * synthetic sample until a real `Zapfile.json` is captured, and so does the
 * Retool workflow that covers REST, SQL and Python blocks, which the real
 * capture lacks.
 */
const IMPORT_SOURCES = resolve('scripts', 'baselines', 'import-sources')
const MAKE_BLUEPRINT = join(
  IMPORT_SOURCES,
  'make',
  '2026-10-19',
  'samples',
  'export-blueprint.real.json'
)
/**
 * A Make blueprint whose modules write and read a data store. Synthetic: the
 * pinned Make capture holds no data store module, so this follows the module
 * names Make documents (`datastore:AddRecord`, `datastore:GetRecord`) and keeps
 * the store's id in `parameters.datastore`, as Make keeps a connection's id.
 */
const MAKE_DATA_STORE_BLUEPRINT = {
  name: 'lead-ledger',
  flow: [
    {
      id: 1,
      module: 'datastore:AddRecord',
      version: 1,
      parameters: { datastore: 48_213 },
      mapper: {
        key: 'ines@northwind.example',
        data: { email: 'ines@northwind.example', plan: 'pro' },
        overwrite: true,
      },
      metadata: { designer: { x: 0, y: 0 } },
    },
    {
      id: 2,
      module: 'datastore:GetRecord',
      version: 1,
      parameters: { datastore: 48_213 },
      mapper: { key: 'ines@northwind.example' },
      metadata: { designer: { x: 300, y: 0 } },
    },
  ],
  metadata: { version: 1, scenario: { roundtrips: 1, maxErrors: 3 } },
} as const

const ZAPIER_EXPORT = join(
  IMPORT_SOURCES,
  'zapier',
  '2026-10-19',
  'samples',
  'zap-export.synthetic.json'
)
const RETOOL_WORKFLOW = join(
  IMPORT_SOURCES,
  'retool-workflows',
  '2026-10-19',
  'samples',
  'workflow-export.synthetic.json'
)
const RETOOL_WORKFLOW_REAL = join(
  IMPORT_SOURCES,
  'retool-workflows',
  '2026-10-19',
  'samples',
  'workflow-export.real.json'
)

interface FakeVendor {
  readonly env: Readonly<Record<string, string>>
  readonly close: () => Promise<void>
}

const startFakeVendor = async (): Promise<FakeVendor> => {
  return startImportVendorServer()
}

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

/** n8n's `connections`: each node to the next, on the main output. */
const chain = (...names: readonly string[]): Record<string, unknown> =>
  Object.fromEntries(
    names
      .slice(0, -1)
      .map((name, index) => [
        name,
        { main: [[{ node: names[index + 1], type: 'main', index: 0 }]] },
      ])
  )

/** A clean workflow: a schedule and an HTTP request, both in every registry. */
const PIPELINE_DIGEST = {
  name: 'Weekly pipeline digest',
  active: true,
  nodes: [
    node(
      'Every Monday',
      'n8n-nodes-base.scheduleTrigger',
      { rule: { interval: [{ field: 'cronExpression', expression: '0 8 * * 1' }] } },
      0
    ),
    node(
      'Post digest',
      'n8n-nodes-base.httpRequest',
      {
        method: 'POST',
        url: 'https://hooks.northwind.example/digest',
        sendBody: true,
        bodyParameters: { parameters: [{ name: 'period', value: 'weekly' }] },
      },
      300
    ),
  ],
  connections: chain('Every Monday', 'Post digest'),
}

/** The original code of a Code node, which must survive verbatim as a comment. */
const SCORE_CODE = `const lead = $input.first().json.body
const score = (lead.employees > 500 ? 50 : 10) + (lead.country === 'FR' ? 20 : 0)
return [{ json: { ...lead, score } }]`

/** A workflow mixing a code node, an app node, expressions and an unmapped node. */
const LEAD_ROUTING = {
  name: 'Route new leads',
  active: false,
  nodes: [
    node('Lead webhook', 'n8n-nodes-base.webhook', { httpMethod: 'POST', path: 'leads' }, 0),
    node('Score lead', 'n8n-nodes-base.code', { language: 'javaScript', jsCode: SCORE_CODE }, 300),
    node(
      'Notify sales',
      'n8n-nodes-base.slack',
      {
        resource: 'message',
        operation: 'post',
        channel: '#sales',
        text: '=New lead {{ $node["Lead webhook"].json.body.name }} scored {{ $json.score }}',
      },
      600
    ),
    node('Combine', 'n8n-nodes-base.merge', { mode: 'combine', combineBy: 'combineAll' }, 900),
  ],
  connections: chain('Lead webhook', 'Score lead', 'Notify sales', 'Combine'),
}

/**
 * Two SYNTHETIC one-Zap API dumps, one file each, in the shape Zapier's read
 * API returns a Zap: `{ id, title, state, steps }`, each step naming its app
 * (`selected_api`), `action`, `type_of` and `auth_id`, and carrying no params
 * (CLI-IMPORT-AUTOMATIONS-013).
 */
const ZAP_API_DUMPS = {
  'zap-1048211.json': {
    id: 1_048_211,
    title: 'New lead to Slack',
    state: 'on',
    steps: [
      {
        id: 7001,
        parent_id: null,
        root_id: null,
        selected_api: 'WebHookCLIAPI@1.0.0',
        action: 'hook_raw',
        type_of: 'read',
        title: 'Catch lead',
        auth_id: null,
      },
      {
        id: 7002,
        parent_id: 7001,
        root_id: 7001,
        selected_api: 'FilterAPI',
        action: 'filter',
        type_of: 'filter',
        title: 'Only qualified',
        auth_id: null,
      },
      {
        id: 7003,
        parent_id: 7002,
        root_id: 7001,
        selected_api: 'SlackCLIAPI@1.26.4',
        action: 'channel_message',
        type_of: 'write',
        title: 'Tell sales',
        auth_id: 4_410_982,
      },
    ],
  },
  'zap-1048212.json': {
    id: 1_048_212,
    title: 'Log new signups',
    state: 'off',
    steps: [
      {
        id: 7101,
        parent_id: null,
        root_id: null,
        selected_api: 'WebHookCLIAPI@1.0.0',
        action: 'hook_raw',
        type_of: 'read',
        title: 'Signup received',
        auth_id: null,
      },
      {
        id: 7102,
        parent_id: 7101,
        root_id: 7101,
        selected_api: 'HubSpotCLIAPI@5.2.0',
        action: 'create_contact',
        type_of: 'write',
        title: 'Create contact',
        auth_id: 4_410_983,
      },
    ],
  },
} as const

/** Write one-Zap API dumps (`ZAP_API_DUMPS` by default) into `<dir>/zaps`, one file per Zap. */
async function writeZapApiDumps(
  dir: string,
  dumps: Readonly<Record<string, unknown>> = ZAP_API_DUMPS
): Promise<string> {
  const folder = join(dir, 'zaps')
  await mkdir(folder, { recursive: true })
  for (const [file, zap] of Object.entries(dumps)) {
    await writeFile(join(folder, file), JSON.stringify(zap, null, 2), 'utf-8')
  }
  return folder
}

/** CLI-IMPORT-AUTOMATIONS-013: what a folder of `ZAP_API_DUMPS` converts to. */
async function expectZapApiDumpsConverted(report: ImportReport, configPath: string): Promise<void> {
  // Recognised as Zapier without --from, and both Zaps are disabled automations
  expect(report.source.tool).toBe('zapier')
  expect(report.automations?.created).toEqual([
    expect.objectContaining({ name: 'new-lead-to-slack', enabled: false, sourceActive: true }),
    expect.objectContaining({ name: 'log-new-signups', enabled: false, sourceActive: false }),
  ])
  const { automations } = await readAutomations(configPath)
  expect(automations.every((automation) => automation.enabled === false)).toBe(true)

  // The filter is a stub, since a filter with no rules would not validate; each app step is a
  // typed call whose required parameters are TODO placeholders (CLI-IMPORT-AUTOMATIONS-016)
  const operations = (name: string) =>
    automations
      .find((automation) => automation.name === name)
      ?.actions.map((action) => `${action.name}:${action.type}/${action.operator}`)
  expect(operations('new-lead-to-slack')).toEqual([
    'only_qualified:code/runTypescript',
    'tell_sales:connection/call',
  ])
  expect(operations('log-new-signups')).toEqual(['create_contact:connection/call'])

  // And each step's TODO names the Sovrium type it maps to and says its inputs are missing
  for (const [target, mapsTo] of [
    ['automations.new-lead-to-slack.actions.only_qualified', 'filter/continue'],
    ['automations.new-lead-to-slack.actions.tell_sales', "the slack connection's post-message"],
    [
      'automations.log-new-signups.actions.create_contact',
      "the hubspot connection's post-v3-objects-contacts",
    ],
  ] as const) {
    const todo = report.todo.find((item) => item.target === target)
    expect(todo?.reason, target).toContain(`maps to ${mapsTo}`)
    expect(todo?.reason, target).toContain('carries none of its inputs')
  }
}

// ============================================================================
// App steps become connections (CLI-IMPORT-AUTOMATIONS-014 to -021)
// ============================================================================

/** An n8n node carrying the credential it runs with, as `n8n export:workflow` writes it. */
const withCredential = (
  one: Record<string, unknown>,
  kind: string,
  id: string,
  name: string
): Record<string, unknown> => ({ ...one, credentials: { [kind]: { id, name } } })

/**
 * Two Gmail nodes on ONE credential and a Dropbox node: Gmail is a library
 * connection (google), Dropbox is not, so it comes from the import's catalogue
 * of observed apps (CLI-IMPORT-AUTOMATIONS-014).
 */
const INVOICE_DISPATCH = {
  name: 'Dispatch invoice',
  active: true,
  nodes: [
    node('Invoice ready', 'n8n-nodes-base.webhook', { httpMethod: 'POST', path: 'invoices' }, 0),
    withCredential(
      node(
        'Archive invoice',
        'n8n-nodes-base.dropbox',
        {
          resource: 'file',
          operation: 'upload',
          path: '=/Invoices/{{ $json.body.number }}.pdf',
          binaryData: true,
        },
        300
      ),
      'dropboxOAuth2Api',
      '9',
      'Finance Dropbox'
    ),
    withCredential(
      node(
        'Email customer',
        'n8n-nodes-base.gmail',
        {
          resource: 'message',
          operation: 'send',
          sendTo: '={{ $node["Invoice ready"].json.body.email }}',
          subject: '=Invoice {{ $node["Invoice ready"].json.body.number }}',
          message: 'Your invoice is attached.',
        },
        600
      ),
      'gmailOAuth2',
      '7',
      'Billing Gmail'
    ),
    withCredential(
      node(
        'Copy accountant',
        'n8n-nodes-base.gmail',
        {
          resource: 'message',
          operation: 'send',
          sendTo: 'compta@northwind.example',
          subject: '=Invoice {{ $node["Invoice ready"].json.body.number }} sent',
          message: 'Copy for the books.',
        },
        900
      ),
      'gmailOAuth2',
      '7',
      'Billing Gmail'
    ),
  ],
  connections: chain('Invoice ready', 'Archive invoice', 'Email customer', 'Copy accountant'),
}

/** Two Gmail nodes on TWO credentials, one inbox each (CLI-IMPORT-AUTOMATIONS-015). */
const TWO_INBOXES = {
  name: 'Acknowledge tickets',
  active: false,
  nodes: [
    node('Ticket received', 'n8n-nodes-base.webhook', { httpMethod: 'POST', path: 'tickets' }, 0),
    withCredential(
      node(
        'Reply from sales',
        'n8n-nodes-base.gmail',
        {
          resource: 'message',
          operation: 'send',
          sendTo: '={{ $json.body.email }}',
          subject: 'We got your request',
          message: 'A salesperson will answer today.',
        },
        300
      ),
      'gmailOAuth2',
      '7',
      'Sales Gmail'
    ),
    withCredential(
      node(
        'Reply from support',
        'n8n-nodes-base.gmail',
        {
          resource: 'message',
          operation: 'send',
          sendTo: '={{ $node["Ticket received"].json.body.email }}',
          subject: 'Ticket opened',
          message: 'Support has your ticket.',
        },
        600
      ),
      'gmailOAuth2',
      '8',
      'Support Gmail'
    ),
  ],
  connections: chain('Ticket received', 'Reply from sales', 'Reply from support'),
}

/** A Gmail node and a HubSpot node: two library connections (CLI-IMPORT-AUTOMATIONS-017). */
const NEW_CUSTOMER = {
  name: 'Welcome new customer',
  active: true,
  nodes: [
    node('Customer signed', 'n8n-nodes-base.webhook', { httpMethod: 'POST', path: 'signed' }, 0),
    withCredential(
      node(
        'Add to CRM',
        'n8n-nodes-base.hubspot',
        {
          resource: 'contact',
          operation: 'upsert',
          email: '={{ $json.body.email }}',
        },
        300
      ),
      'hubspotAppToken',
      '12',
      'Northwind HubSpot'
    ),
    withCredential(
      node(
        'Send welcome',
        'n8n-nodes-base.gmail',
        {
          resource: 'message',
          operation: 'send',
          sendTo: '={{ $node["Customer signed"].json.body.email }}',
          subject: 'Welcome to Northwind',
          message: 'Your account is ready.',
        },
        600
      ),
      'gmailOAuth2',
      '7',
      'Billing Gmail'
    ),
  ],
  connections: chain('Customer signed', 'Add to CRM', 'Send welcome'),
}

/** One step of a one-Zap API dump; a step with no parent is the Zap's trigger. */
const zapStep = (step: {
  readonly id: number
  readonly parent: number | null
  readonly api: string
  readonly action: string
  readonly title: string
  readonly auth: number | null
}): Record<string, unknown> => ({
  id: step.id,
  parent_id: step.parent,
  root_id: step.parent === null ? null : step.id - (step.id % 100) + 1,
  selected_api: step.api,
  action: step.action,
  type_of: step.parent === null ? 'read' : 'write',
  title: step.title,
  auth_id: step.auth,
})

/**
 * Two Zaps posting to Slack through ONE Zapier connection (auth 5120001), the
 * second also sending a Mailjet template (CLI-IMPORT-AUTOMATIONS-016).
 */
const SHARED_SLACK_DUMPS = {
  'zap-2001.json': {
    id: 2001,
    title: 'Won deal to Slack',
    state: 'on',
    steps: [
      zapStep({
        id: 8001,
        parent: null,
        api: 'WebHookCLIAPI@1.0.0',
        action: 'hook_raw',
        title: 'Deal won',
        auth: null,
      }),
      zapStep({
        id: 8002,
        parent: 8001,
        api: 'SlackCLIAPI@1.26.4',
        action: 'channel_message',
        title: 'Cheer the team',
        auth: 5_120_001,
      }),
    ],
  },
  'zap-2002.json': {
    id: 2002,
    title: 'Lost deal follow-up',
    state: 'on',
    steps: [
      zapStep({
        id: 8101,
        parent: null,
        api: 'WebHookCLIAPI@1.0.0',
        action: 'hook_raw',
        title: 'Deal lost',
        auth: null,
      }),
      zapStep({
        id: 8102,
        parent: 8101,
        api: 'SlackCLIAPI@1.26.4',
        action: 'channel_message',
        title: 'Tell the owner',
        auth: 5_120_001,
      }),
      zapStep({
        id: 8103,
        parent: 8102,
        api: 'MailJetCLIAPI@3.1.0',
        action: 'send_email_with_template_v2',
        title: 'Send the survey',
        auth: 5_120_002,
      }),
    ],
  },
}

/** A Zap started by lemlist campaign activity (CLI-IMPORT-AUTOMATIONS-018 and -020). */
const LEMLIST_ACTIVITY_DUMPS = {
  'zap-3001.json': {
    id: 3001,
    title: 'Hot lead alert',
    state: 'on',
    steps: [
      zapStep({
        id: 9001,
        parent: null,
        api: 'lemlistCLIAPI@2.4.0',
        action: 'activity',
        title: 'Lead replied',
        auth: 6_300_001,
      }),
      zapStep({
        id: 9002,
        parent: 9001,
        api: 'SlackCLIAPI@1.26.4',
        action: 'channel_message',
        title: 'Alert sales',
        auth: 5_120_001,
      }),
    ],
  },
}

/** A Zap started by a new Trello card, and one by a new Calendly invitee (CLI-IMPORT-AUTOMATIONS-020). */
const PUSH_TRIGGER_DUMPS = {
  'zap-3201.json': {
    id: 3201,
    title: 'Card to Slack',
    state: 'on',
    steps: [
      zapStep({
        id: 9301,
        parent: null,
        api: 'TrelloAPI',
        action: 'card_activity_list_to_hook',
        title: 'New card in Inbox',
        auth: 6_600_001,
      }),
      zapStep({
        id: 9302,
        parent: 9301,
        api: 'SlackCLIAPI@1.26.4',
        action: 'channel_message',
        title: 'Tell the team',
        auth: 5_120_001,
      }),
    ],
  },
  'zap-3202.json': {
    id: 3202,
    title: 'Booking to Slack',
    state: 'on',
    steps: [
      zapStep({
        id: 9401,
        parent: null,
        api: 'CalendlyCLIAPI@2.6.0',
        action: 'invitee_created',
        title: 'New invitee',
        auth: 6_700_001,
      }),
      zapStep({
        id: 9402,
        parent: 9401,
        api: 'SlackCLIAPI@1.26.4',
        action: 'channel_message',
        title: 'Tell sales',
        auth: 5_120_001,
      }),
    ],
  },
}

/** A Zap started by a Typeform submission, the form not imported with it (CLI-IMPORT-AUTOMATIONS-020). */
const TYPEFORM_ENTRY_DUMPS = {
  'zap-3101.json': {
    id: 3101,
    title: 'Survey answer alert',
    state: 'on',
    steps: [
      zapStep({
        id: 9201,
        parent: null,
        api: 'TypeformCLIAPI@2.1.0',
        action: 'entries_resthook_v2',
        title: 'New survey answer',
        auth: 6_400_001,
      }),
      zapStep({
        id: 9202,
        parent: 9201,
        api: 'SlackCLIAPI@1.26.4',
        action: 'channel_message',
        title: 'Alert team',
        auth: 5_120_001,
      }),
    ],
  },
}

/** A Zap calling a private Zapier integration, whose operations are not public (CLI-IMPORT-AUTOMATIONS-019). */
const PRIVATE_APP_DUMPS = {
  'zap-4001.json': {
    id: 4001,
    title: 'Push lead to partner CRM',
    state: 'off',
    steps: [
      zapStep({
        id: 9101,
        parent: null,
        api: 'WebHookCLIAPI@1.0.0',
        action: 'hook_raw',
        title: 'Lead captured',
        auth: null,
      }),
      zapStep({
        id: 9102,
        parent: 9101,
        api: 'App25273CLIAPI@1.0.3',
        action: 'create_lead',
        title: 'Create partner lead',
        auth: 7_700_001,
      }),
    ],
  },
}

/**
 * The private app on TWO Zapier accounts, one Zap each: a key-based connection
 * whose second account must read its own secrets (CLI-IMPORT-AUTOMATIONS-015).
 */
const TWO_PRIVATE_ACCOUNTS_DUMPS = {
  ...PRIVATE_APP_DUMPS,
  'zap-4002.json': {
    id: 4002,
    title: 'Push lead to second CRM',
    state: 'off',
    steps: [
      zapStep({
        id: 9111,
        parent: null,
        api: 'WebHookCLIAPI@1.0.0',
        action: 'hook_raw',
        title: 'Lead captured',
        auth: null,
      }),
      zapStep({
        id: 9112,
        parent: 9111,
        api: 'App25273CLIAPI@1.0.3',
        action: 'create_lead',
        title: 'Create partner lead',
        auth: 7_700_002,
      }),
    ],
  },
}

/** A Zap appending a Google Sheets row, an action the library's google-sheets connection declares (CLI-IMPORT-AUTOMATIONS-021). */
const SHEETS_ROW_DUMPS = {
  'zap-5001.json': {
    id: 5001,
    title: 'Log form leads',
    state: 'on',
    steps: [
      zapStep({
        id: 9201,
        parent: null,
        api: 'WebHookCLIAPI@1.0.0',
        action: 'hook_raw',
        title: 'Lead form',
        auth: null,
      }),
      zapStep({
        id: 9202,
        parent: 9201,
        api: 'GoogleSheetsV2CLIAPI@2.9.1',
        action: 'add_row',
        title: 'Append lead row',
        auth: 5_120_010,
      }),
    ],
  },
}

/**
 * The fragment `sovrium library add` writes for `ids` in a fresh project
 * whose config declares `env`, read at `library/connection/<name>.yaml`.
 */
async function libraryAddFragment(
  ids: readonly (readonly string[])[],
  env: readonly string[],
  name: string
): Promise<string> {
  const { dir, cleanup } = await project(
    [],
    `name: northwind-ops\nenv:\n${env.map((key) => `  - key: ${key}\n    required: false\n`).join('')}`
  )
  try {
    for (const args of ids) {
      const added = await captureCliCommand('library', ['add', ...args, '--into', 'app.yaml'], {
        cwd: dir,
      })
      expect(added.exitCode, added.stderr).toBe(0)
    }
    return await readFile(join(dir, 'library', 'connection', `${name}.yaml`), 'utf-8')
  } finally {
    await cleanup()
  }
}

/** The SHA-256 of each file, by path relative to `dir`, `missing` for an absent one. */
async function digests(
  dir: string,
  paths: readonly string[]
): Promise<Readonly<Record<string, string>>> {
  const entries = await Promise.all(
    paths.map(async (path) => {
      const file = Bun.file(join(dir, path))
      if (!(await file.exists())) return [path, 'missing'] as const
      return [
        path,
        createHash('sha256')
          .update(await file.text())
          .digest('hex'),
      ] as const
    })
  )
  return Object.fromEntries(entries)
}

/** The actions of the automation `name`, by action name. */
function actionsOf(
  written: { readonly automations: readonly WrittenAutomation[] },
  name: string
): Readonly<Record<string, WrittenAutomation['actions'][number]>> {
  const automation = written.automations.find((one) => one.name === name)
  return Object.fromEntries((automation?.actions ?? []).map((action) => [action.name, action]))
}

/** The `$ref` lines of the config that wire a library connection fragment. */
async function connectionRefs(configPath: string): Promise<readonly string[]> {
  return (await readFile(configPath, 'utf-8'))
    .split('\n')
    .filter((line) => line.includes('$ref: ./library/connection/'))
    .map((line) => line.trim())
}

/** A fresh project with a config and an n8n export holding the given workflows. */
async function project(
  workflows: readonly unknown[],
  config = 'name: northwind-ops\n'
): Promise<{
  readonly dir: string
  readonly configPath: string
  readonly exportPath: string
  readonly cleanup: () => Promise<void>
}> {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-import-automations-'))
  const configPath = join(dir, 'app.yaml')
  const exportPath = join(dir, 'n8n-workflows.json')
  await writeFile(configPath, config, 'utf-8')
  await writeFile(exportPath, JSON.stringify(workflows, null, 2), 'utf-8')
  return { dir, configPath, exportPath, cleanup: () => rm(dir, { recursive: true, force: true }) }
}

async function expectReport(
  args: readonly string[],
  cwd: string,
  env: Record<string, string> = {}
): Promise<ImportReport> {
  const result = await captureCliCommand('import', [...args, '--json'], { cwd, env })
  expect(result.exitCode, result.stderr).toBe(0)
  return decodeOrThrow(importReportSchema)(JSON.parse(result.stdout))
}

interface WrittenAutomation {
  readonly name: string
  readonly enabled?: boolean
  readonly trigger?: Record<string, unknown>
  readonly triggers?: readonly Record<string, unknown>[]
  readonly actions: readonly {
    readonly name: string
    readonly type: string
    readonly operator: string
    readonly props?: Record<string, unknown>
  }[]
}

interface WrittenConnection {
  readonly name: string
  readonly type?: string
  readonly baseUrl?: string
  readonly props?: Record<string, unknown>
  readonly operations?: readonly { readonly name: string }[]
}

/**
 * The config as written, each `connections[]` entry that is a `$ref` to a
 * fragment (the form `sovrium library add` wires) read from that fragment.
 */
async function readAutomations(configPath: string): Promise<{
  readonly automations: readonly WrittenAutomation[]
  readonly connections?: readonly WrittenConnection[]
  readonly env?: readonly { readonly key: string; readonly default?: string }[]
}> {
  const root = Bun.YAML.parse(await readConfigText(configPath)) as {
    readonly connections?: readonly Record<string, unknown>[]
  }
  if (root.connections === undefined) return root as never
  const connections = await Promise.all(
    root.connections.map(async (entry) =>
      typeof entry['$ref'] === 'string'
        ? (Bun.YAML.parse(
            await readFile(join(dirname(configPath), entry['$ref']), 'utf-8')
          ) as WrittenConnection)
        : (entry as unknown as WrittenConnection)
    )
  )
  return { ...root, connections } as never
}

test.describe('US-CLI-IMPORT-AUTOMATIONS: sovrium import — automations', () => {
  test(
    'CLI-IMPORT-AUTOMATIONS-001: An n8n workflow becomes an automation with its schedule trigger and HTTP request step',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an n8n export holding a weekly digest: a schedule, then an HTTP POST
      const { dir, configPath, exportPath, cleanup } = await project([PIPELINE_DIGEST])
      try {
        // WHEN: it is written
        const report = await expectReport([exportPath, '--config', configPath, '--write'], dir)

        // THEN: one automation, triggered by the same cron, posting to the same URL
        expect(report.source.tool).toBe('n8n')
        const { automations } = await readAutomations(configPath)
        expect(automations).toHaveLength(1)
        const digest = automations[0]
        expect(digest?.name).toBe('weekly-pipeline-digest')
        expect(digest?.trigger ?? digest?.triggers?.[0]).toMatchObject({
          type: 'cron',
          expression: '0 8 * * 1',
        })
        expect(digest?.actions).toEqual([
          expect.objectContaining({
            name: 'post_digest',
            type: 'http',
            operator: 'request',
            props: expect.objectContaining({
              method: 'POST',
              url: 'https://hooks.northwind.example/digest',
            }),
          }),
        ])

        // AND: the config passes `sovrium validate`
        expect((await captureCliCommand('validate', [configPath], { cwd: dir })).exitCode).toBe(0)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-AUTOMATIONS-002: Every imported automation is written disabled, including one that maps with no TODO',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an active workflow that maps cleanly, and an inactive one holding TODOs
      const { dir, configPath, exportPath, cleanup } = await project([
        PIPELINE_DIGEST,
        LEAD_ROUTING,
      ])
      try {
        // WHEN: both are written
        const report = await expectReport([exportPath, '--config', configPath, '--write'], dir)

        // THEN: both are written disabled
        const { automations } = await readAutomations(configPath)
        expect(automations.map((automation) => [automation.name, automation.enabled])).toEqual([
          ['weekly-pipeline-digest', false],
          ['route-new-leads', false],
        ])

        // AND: the report tells the clean one (on in n8n, 0 TODO) from the one to finish
        expect(report.automations?.created).toEqual([
          {
            name: 'weekly-pipeline-digest',
            source: 'Weekly pipeline digest',
            enabled: false,
            sourceActive: true,
            todos: 0,
          },
          expect.objectContaining({ name: 'route-new-leads', enabled: false, sourceActive: false }),
        ])
        expect(report.automations?.created[1]?.todos).toBeGreaterThan(0)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-AUTOMATIONS-003: An n8n code node becomes a TypeScript stub keeping the original code, reported as a TODO',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a workflow whose second node is JavaScript
      const { dir, configPath, exportPath, cleanup } = await project([LEAD_ROUTING])
      try {
        // WHEN: it is written
        const report = await expectReport([exportPath, '--config', configPath, '--write'], dir)

        // THEN: the node is a code/runTypescript step whose source keeps every original line
        const { automations } = await readAutomations(configPath)
        const score = automations[0]?.actions.find((action) => action.name === 'score_lead')
        expect(score).toMatchObject({ type: 'code', operator: 'runTypescript' })
        const code = String(score?.props?.code)
        for (const line of SCORE_CODE.split('\n')) expect(code).toContain(line)

        // AND: the report holds a TODO for it, quoting the code
        expect(report.todo).toContainEqual({
          domain: 'automations',
          target: 'automations.route-new-leads.actions.score_lead',
          original: SCORE_CODE,
          reason: expect.any(String),
        })
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-AUTOMATIONS-004: An n8n app node becomes a library connection call, and the report names the connection and env to set',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a workflow posting to Slack through n8n's Slack node
      const { dir, configPath, exportPath, cleanup } = await project([LEAD_ROUTING])
      try {
        // WHEN: it is written
        const report = await expectReport([exportPath, '--config', configPath, '--write'], dir)

        // THEN: the node is a connection/call of the library's Slack post-message operation
        const written = await readAutomations(configPath)
        const notify = written.automations[0]?.actions.find(
          (action) => action.name === 'notify_sales'
        )
        expect(notify).toMatchObject({
          type: 'connection',
          operator: 'call',
          props: expect.objectContaining({ connection: 'slack', operation: 'post-message' }),
        })
        expect(written.connections?.map((connection) => connection.name)).toContain('slack')

        // AND: the env entry declares a NAME with no value, and the report lists both
        const slackEnv = written.env?.find((entry) => entry.key.startsWith('SLACK_'))
        expect(slackEnv).toBeDefined()
        expect(slackEnv?.default).toBeUndefined()
        expect(report.automations?.connections).toEqual([
          expect.objectContaining({ name: 'slack', library: 'slack' }),
        ])
        expect(report.automations?.env).toEqual([slackEnv?.key])
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-AUTOMATIONS-005: An n8n expression reading the trigger or an earlier node is rewritten to Sovrium template syntax',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a Slack text reading the webhook body by node name and the previous node's output
      const { dir, configPath, exportPath, cleanup } = await project([LEAD_ROUTING])
      try {
        // WHEN: it is written
        expect(
          (
            await captureCliCommand('import', [exportPath, '--config', configPath, '--write'], {
              cwd: dir,
            })
          ).exitCode
        ).toBe(0)

        // THEN: the trigger reference reads trigger.data and the node reference reads its result
        const { automations } = await readAutomations(configPath)
        const notify = automations[0]?.actions.find((action) => action.name === 'notify_sales')
        const params = notify?.props?.params as Record<string, unknown> | undefined
        expect(params?.text).toBe(
          'New lead {{trigger.data.body.name}} scored {{score_lead.result.score}}'
        )
        expect(params?.channel).toBe('#sales')
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-AUTOMATIONS-006: A node no registry row maps is reported as a TODO quoting its definition',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a workflow ending in n8n's Merge node, which no registry row maps
      const { dir, configPath, exportPath, cleanup } = await project([LEAD_ROUTING])
      try {
        // WHEN: it is converted (dry run)
        const report = await expectReport([exportPath, '--config', configPath], dir)

        // THEN: a TODO targets the node and quotes its type and parameters
        const todo = report.todo.find(
          (item) => item.target === 'automations.route-new-leads.actions.combine'
        )
        expect(todo?.original).toContain('n8n-nodes-base.merge')
        expect(todo?.original).toContain('combineAll')

        // AND: nothing was written by the dry run
        expect(report.written).toBeUndefined()
        expect(await readFile(configPath, 'utf-8')).toBe('name: northwind-ops\n')
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-AUTOMATIONS-007: An automation whose name the config already holds is refused, and a prefix imports it under a new name',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a config that already holds an automation named weekly-pipeline-digest
      const config = `name: northwind-ops
automations:
  - name: weekly-pipeline-digest
    trigger:
      type: cron
      expression: '0 9 * * 1'
    actions:
      - name: ping
        type: http
        operator: request
        props:
          method: GET
          url: https://status.northwind.example/ping
`
      const { dir, configPath, exportPath, cleanup } = await project([PIPELINE_DIGEST], config)
      try {
        // WHEN: the n8n export is written into it
        const refused = await captureCliCommand(
          'import',
          [exportPath, '--config', configPath, '--write'],
          {
            cwd: dir,
          }
        )

        // THEN: it is refused, naming the automation and --prefix, and nothing changes
        expect(refused.exitCode).toBe(1)
        expect(refused.stderr).toContain('weekly-pipeline-digest')
        expect(refused.stderr).toContain('--prefix')
        expect(await readFile(configPath, 'utf-8')).toBe(config)

        // WHEN: it is written with --prefix n8n-
        const prefixed = await captureCliCommand(
          'import',
          [exportPath, '--config', configPath, '--write', '--prefix', 'n8n-'],
          { cwd: dir }
        )
        expect(prefixed.exitCode, prefixed.stderr).toBe(0)

        // THEN: the import lands beside the existing automation
        const { automations } = await readAutomations(configPath)
        expect(automations.map((automation) => automation.name)).toEqual([
          'weekly-pipeline-digest',
          'n8n-weekly-pipeline-digest',
        ])
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-AUTOMATIONS-008: A Make blueprint maps its router, filtered routes and iterator to Sovrium control flow',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the real "sovrium-fixture-lead-routing" blueprint: a JSON parse, then a router whose
      // three routes are filtered ("Pro plan", "Has tags") or a fallback ("Everything else")
      const { dir, configPath, cleanup } = await project([])
      try {
        // WHEN: it is written
        const report = await expectReport(
          [MAKE_BLUEPRINT, '--from', 'make', '--config', configPath, '--write'],
          dir
        )

        // THEN: one disabled automation, on a manual trigger because the blueprint holds no
        // trigger module, whose router is a path/branch
        const { automations } = await readAutomations(configPath)
        const routing = automations.find(
          (automation) => automation.name === 'sovrium-fixture-lead-routing'
        )
        expect(routing?.enabled).toBe(false)
        expect(routing?.trigger ?? routing?.triggers?.[0]).toMatchObject({ type: 'manual' })
        expect(routing?.actions.map((action) => `${action.type}/${action.operator}`)).toContain(
          'path/branch'
        )
        const yaml = await readConfigText(configPath)
        expect(yaml).toContain('operator: each')
        expect(yaml).toContain('operator: request')

        // AND: the JSON parse module, which no mapping covers, is a TODO quoting it
        expect(report.todo).toContainEqual(
          expect.objectContaining({
            domain: 'automations',
            original: expect.stringContaining('json:ParseJSON'),
          })
        )
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-AUTOMATIONS-009: A Zapier export maps its Zaps, and a Zap step with no mapping is a TODO',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the pinned Zapier export: a lead router with two Paths, a daily digest, an unfinished Zap
      const { dir, configPath, cleanup } = await project([])
      try {
        // WHEN: it is written
        const report = await expectReport([ZAPIER_EXPORT, '--config', configPath, '--write'], dir)

        // THEN: each Zap is a disabled automation, the Paths a path/branch
        expect(report.source.tool).toBe('zapier')
        const { automations } = await readAutomations(configPath)
        expect(automations.map((automation) => automation.name)).toEqual(
          expect.arrayContaining(['route-new-leads', 'daily-digest'])
        )
        expect(automations.every((automation) => automation.enabled === false)).toBe(true)
        const routing = automations.find((automation) => automation.name === 'route-new-leads')
        expect(routing?.actions.map((action) => `${action.type}/${action.operator}`)).toContain(
          'path/branch'
        )

        // AND: the Google Sheets step and the JavaScript step are TODOs
        const originals = report.todo.map((item) => item.original).join('\n')
        expect(originals).toContain('add_row')
        expect(originals).toContain('run_javascript')
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-AUTOMATIONS-010: A Retool workflow export maps its blocks, and a JavaScript block is a TODO',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the pinned "Lead_intake" Retool workflow: webhook, code, conditional, REST, Python, return
      const { dir, configPath, cleanup } = await project([])
      try {
        // WHEN: it is written
        const report = await expectReport(
          [RETOOL_WORKFLOW, '--from', 'retool-workflows', '--config', configPath, '--write'],
          dir
        )

        // THEN: a disabled automation on a webhook, the conditional a branch, and the REST block,
        // which runs inside the branch's else path, a request
        const { automations } = await readAutomations(configPath)
        const intake = automations[0]
        expect(intake?.enabled).toBe(false)
        expect(intake?.trigger ?? intake?.triggers?.[0]).toMatchObject({ type: 'webhook' })
        const operations = intake?.actions.map((action) => `${action.type}/${action.operator}`)
        expect(operations).toContain('path/branch')
        expect(await readConfigText(configPath)).toContain('operator: request')

        // AND: the JavaScript and Python blocks are TypeScript stubs reported as TODOs
        const codeTodos = report.todo.filter((item) =>
          ['normalize_lead', 'score_python'].some((block) => item.target.endsWith(block))
        )
        expect(codeTodos).toHaveLength(2)

        // AND: a real export, recognised without --from, maps its webhook start and code block
        const realConfig = join(dir, 'real.yaml')
        await writeFile(realConfig, 'name: northwind-ops\n', 'utf-8')
        const real = await expectReport(
          [RETOOL_WORKFLOW_REAL, '--config', realConfig, '--write'],
          dir
        )
        expect(real.source.tool).toBe('retool-workflows')
        const [sandbox] = (await readAutomations(realConfig)).automations
        expect(sandbox?.enabled).toBe(false)
        expect(sandbox?.trigger ?? sandbox?.triggers?.[0]).toMatchObject({ type: 'webhook' })
        expect(sandbox?.actions.find((action) => action.name === 'code1')).toMatchObject({
          type: 'code',
          operator: 'runTypescript',
        })
        expect(real.todo.some((item) => item.target.endsWith('code1'))).toBe(true)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-AUTOMATIONS-011: An Airtable snapshot reports its automations as readable through Airtable MCP and not yet imported',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a snapshot of the pinned Airtable base, fetched from the fake vendor server
      const { dir, configPath, cleanup } = await project([])
      const vendor = await startFakeVendor()
      try {
        const out = join(dir, 'snapshot')
        const fetched = await captureCliCommand(
          'import',
          ['fetch', 'airtable:appX9kQ2vLmN7', '--out', out],
          {
            cwd: dir,
            env: { ...vendor.env, AIRTABLE_TOKEN: 'patEXAMPLE.not-a-real-token' },
          }
        )
        expect(fetched.exitCode, fetched.stderr).toBe(0)

        // WHEN: the snapshot is converted (dry run)
        const report = await expectReport([out, '--config', configPath], dir)

        // THEN: Airtable automations are reported as readable through Airtable MCP, not yet imported
        expect(report.automations?.neverImportable).toContainEqual({
          what: 'Airtable automations',
          reason: expect.stringMatching(/Airtable MCP.*not yet imported/),
        })

        // AND: none is invented
        expect(report.automations?.created).toEqual([])
      } finally {
        await vendor.close()
        await cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-AUTOMATIONS-012: An n8n Set node and a Make Set variable become a data set step with named fields, and a later reference reads <step>.result.<name>',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an n8n workflow whose Edit Fields (Set) node, in its current `assignments`
      // shape, names a templated tier and two typed literals that the next node reads
      const qualifyLead = {
        name: 'Qualify lead',
        active: false,
        nodes: [
          node('Lead webhook', 'n8n-nodes-base.webhook', { httpMethod: 'POST', path: 'leads' }, 0),
          {
            ...node(
              'Remember lead',
              'n8n-nodes-base.set',
              {
                mode: 'manual',
                assignments: {
                  assignments: [
                    { id: 'a1', name: 'tier', value: '={{ $json.body.plan }}', type: 'string' },
                    { id: 'a2', name: 'score', value: 42, type: 'number' },
                    { id: 'a3', name: 'vip', value: true, type: 'boolean' },
                  ],
                },
                options: {},
              },
              300
            ),
            typeVersion: 3.4,
          },
          node(
            'Post lead',
            'n8n-nodes-base.httpRequest',
            {
              method: 'POST',
              url: 'https://crm.northwind.example/leads',
              sendBody: true,
              bodyParameters: {
                parameters: [{ name: 'tier', value: '={{ $json.tier }}' }],
              },
            },
            600
          ),
        ],
        connections: chain('Lead webhook', 'Remember lead', 'Post lead'),
      }
      const { dir, configPath, exportPath, cleanup } = await project([qualifyLead])

      // AND: a Make scenario whose Set variable module names `crmId`, read by the next module
      const makePath = join(dir, 'make-blueprint.json')
      await writeFile(
        makePath,
        JSON.stringify({
          name: 'Sync contact',
          flow: [
            { id: 1, module: 'gateway:CustomWebHook', version: 1, parameters: { hook: 1 } },
            {
              id: 2,
              module: 'util:SetVariable2',
              version: 1,
              mapper: { name: 'crmId', scope: 'roundtrip', value: '{{1.id}}' },
            },
            {
              id: 3,
              module: 'http:ActionSendData',
              version: 3,
              mapper: {
                url: 'https://crm.northwind.example/contacts/{{2.crmId}}',
                method: 'post',
              },
            },
          ],
          metadata: { instant: true, version: 1, scenario: { roundtrips: 1 } },
        }),
        'utf-8'
      )

      try {
        // WHEN: both are written into the same config
        expect(
          (
            await captureCliCommand('import', [exportPath, '--config', configPath, '--write'], {
              cwd: dir,
            })
          ).exitCode
        ).toBe(0)
        expect(
          (
            await captureCliCommand(
              'import',
              [makePath, '--from', 'make', '--config', configPath, '--write'],
              { cwd: dir }
            )
          ).exitCode
        ).toBe(0)

        // THEN: the n8n Set node is a data/set step whose fields keep each name and type
        const { automations } = await readAutomations(configPath)
        const qualify = automations.find((automation) => automation.name === 'qualify-lead')
        const remember = qualify?.actions.find((action) => action.name === 'remember_lead')
        expect(remember).toMatchObject({ type: 'data', operator: 'set' })
        expect(remember?.props).toEqual({
          fields: { tier: '{{trigger.data.body.plan}}', score: 42, vip: true },
        })

        // AND: the next node's `$json.tier` reads the field under `.result`
        const post = qualify?.actions.find((action) => action.name === 'post_lead')
        expect(JSON.stringify(post?.props)).toContain('{{remember_lead.result.tier}}')

        // AND: the Make variable is a field of a data/set step, which the next module reads
        // under `.result` — the same path a `value` would have left dangling
        const sync = automations.find((automation) => automation.name === 'sync-contact')
        const setVariable = sync?.actions.find(
          (action) => action.type === 'data' && action.operator === 'set'
        )
        expect(setVariable?.props).toEqual({ fields: { crmId: '{{trigger.data.body.id}}' } })
        const send = sync?.actions.find((action) => action.type === 'http')
        expect(JSON.stringify(send?.props)).toContain(`{{${setVariable?.name}.result.crmId}}`)

        // AND: the config passes `sovrium validate`
        expect((await captureCliCommand('validate', [configPath], { cwd: dir })).exitCode).toBe(0)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-AUTOMATIONS-013: A folder of one-Zap API dumps becomes disabled automations, each app step a typed connection call with TODO placeholders and each filter a stub, every TODO naming the type it maps to and its missing inputs',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a folder holding two Zaps as Zapier's API returns them, steps named but no params
      const { dir, configPath, cleanup } = await project([])
      try {
        const folder = await writeZapApiDumps(dir)

        // WHEN: the folder is written, with no --from
        const report = await expectReport([folder, '--config', configPath, '--write'], dir)

        // THEN: both Zaps are disabled automations, each app step a typed connection call whose
        // missing inputs are placeholders and the filter a stub, each to-do item naming the Sovrium
        // type it maps to and saying its inputs are missing
        await expectZapApiDumpsConverted(report, configPath)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-AUTOMATIONS-014: App steps on one credential share one connection, installed as `sovrium library add` installs it, Dropbox included',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an n8n workflow with two Gmail nodes on ONE credential and a Dropbox node
      const { dir, configPath, exportPath, cleanup } = await project([INVOICE_DISPATCH])
      try {
        // WHEN: it is written
        const report = await expectReport([exportPath, '--config', configPath, '--write'], dir)

        // THEN: both Gmail nodes are connection/call steps of ONE google connection
        const written = await readAutomations(configPath)
        const actions = actionsOf(written, 'dispatch-invoice')
        for (const name of ['email_customer', 'copy_accountant'])
          expect(actions[name], name).toMatchObject({
            type: 'connection',
            operator: 'call',
            props: expect.objectContaining({ connection: 'google', operation: 'send-email' }),
          })
        expect(written.connections?.map((one) => one.name).toSorted()).toEqual([
          'dropbox',
          'google',
        ])

        // AND: the google and dropbox connections are wired and written exactly as
        // `library add connection/google` and `library add connection/dropbox` write them
        expect((await connectionRefs(configPath)).toSorted()).toEqual([
          '- $ref: ./library/connection/dropbox.yaml',
          '- $ref: ./library/connection/google.yaml',
        ])
        expect(await readFile(join(dir, 'library', 'connection', 'google.yaml'), 'utf-8')).toBe(
          await libraryAddFragment(
            [['connection/google']],
            ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'],
            'google'
          )
        )
        expect(await readFile(join(dir, 'library', 'connection', 'dropbox.yaml'), 'utf-8')).toBe(
          await libraryAddFragment(
            [['connection/dropbox']],
            ['DROPBOX_CLIENT_ID', 'DROPBOX_CLIENT_SECRET'],
            'dropbox'
          )
        )

        // AND: Dropbox is the library's OAuth connection with every operation its entry builds,
        // and the upload is a call of its upload-file operation, not a code stub
        const dropbox = written.connections?.find((one) => one.name === 'dropbox')
        expect(dropbox).toMatchObject({
          type: 'oauth2',
          baseUrl: 'https://content.dropboxapi.com',
          props: expect.objectContaining({
            authorizationUrl: 'https://www.dropbox.com/oauth2/authorize',
            clientId: '$env.DROPBOX_CLIENT_ID',
            clientSecret: '$env.DROPBOX_CLIENT_SECRET',
          }),
        })
        expect(dropbox?.operations?.map((one) => one.name)).toEqual([
          'upload-file',
          'download-file',
        ])
        expect(actions['archive_invoice']).toMatchObject({
          type: 'connection',
          operator: 'call',
          props: expect.objectContaining({ connection: 'dropbox', operation: 'upload-file' }),
        })

        // AND: a required parameter the node does not give is a {{todo.<param>}} placeholder,
        // and the TODO names it
        const archiveParams = actions['archive_invoice']?.props?.params as Record<string, unknown>
        expect(archiveParams['file']).toBe('{{todo.file}}')
        const archiveTodo = report.todo.find(
          (item) => item.target === 'automations.dispatch-invoice.actions.archive_invoice'
        )
        expect(archiveTodo?.reason).toContain('`file`')

        // AND: the env names are declared with no value, and the report lists each connection,
        // where it came from, its env names and the OAuth app to register
        const keys = written.env?.map((entry) => entry.key) ?? []
        for (const key of [
          'DROPBOX_CLIENT_ID',
          'DROPBOX_CLIENT_SECRET',
          'GOOGLE_CLIENT_ID',
          'GOOGLE_CLIENT_SECRET',
        ])
          expect(keys).toContain(key)
        expect(written.env?.every((entry) => entry.default === undefined)).toBe(true)
        // (sorted by connection name)
        expect(report.automations?.connections).toEqual([
          expect.objectContaining({
            name: 'dropbox',
            library: 'dropbox',
            origin: 'library',
            env: ['DROPBOX_CLIENT_ID', 'DROPBOX_CLIENT_SECRET'],
            operations: ['upload-file'],
            oauthApp: 'https://docs.dropboxapi.com/dropbox-api/docs/get-started/authorization',
            sourceCredential: 'n8n:dropboxOAuth2Api:9',
          }),
          expect.objectContaining({
            name: 'google',
            library: 'google',
            origin: 'library',
            env: ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'],
            operations: ['send-email'],
            oauthApp: 'https://developers.google.com/identity/protocols/oauth2/web-server',
            sourceCredential: 'n8n:gmailOAuth2:7',
          }),
        ])

        // AND: the config validates
        expect((await captureCliCommand('validate', [configPath], { cwd: dir })).exitCode).toBe(0)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-AUTOMATIONS-015: Two source credentials for one app become two connections, the second named with a -2 suffix and written as `sovrium library add --as` writes it',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an n8n workflow replying from two Gmail inboxes, each node on its own credential
      const { dir, configPath, exportPath, cleanup } = await project([TWO_INBOXES])
      try {
        // WHEN: it is written
        const report = await expectReport([exportPath, '--config', configPath, '--write'], dir)

        // THEN: the first credential met is the google connection, the second google-2,
        // and each node calls the connection of its own credential
        const written = await readAutomations(configPath)
        const actions = actionsOf(written, 'acknowledge-tickets')
        expect(actions['reply_from_sales']?.props).toMatchObject({ connection: 'google' })
        expect(actions['reply_from_support']?.props).toMatchObject({ connection: 'google-2' })

        // AND: google-2 is the fragment `library add connection/google --as google-2` writes,
        // both wired once
        expect(await connectionRefs(configPath)).toEqual([
          '- $ref: ./library/connection/google.yaml',
          '- $ref: ./library/connection/google-2.yaml',
        ])
        expect(await readFile(join(dir, 'library', 'connection', 'google-2.yaml'), 'utf-8')).toBe(
          await libraryAddFragment(
            [['connection/google', '--as', 'google-2']],
            ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'],
            'google-2'
          )
        )

        // AND: both accounts connect through the one registered OAuth application, so
        // google-2 reads the same client id and secret
        expect(
          await readFile(join(dir, 'library', 'connection', 'google-2.yaml'), 'utf-8')
        ).toContain('clientId: $env.GOOGLE_CLIENT_ID')

        // AND: the report ties each connection to the source credential it stands for
        expect(report.automations?.connections).toEqual([
          expect.objectContaining({
            name: 'google',
            origin: 'library',
            sourceCredential: 'n8n:gmailOAuth2:7',
          }),
          expect.objectContaining({
            name: 'google-2',
            origin: 'library',
            sourceCredential: 'n8n:gmailOAuth2:8',
          }),
        ])

        // AND: re-running the same import writes nothing new: no google-3, no second line
        await expectReport(
          [exportPath, '--config', configPath, '--write', '--prefix', 'again-'],
          dir
        )
        expect(await connectionRefs(configPath)).toHaveLength(2)
        expect((await captureCliCommand('validate', [configPath], { cwd: dir })).exitCode).toBe(0)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-AUTOMATIONS-016: A folder of Zap API dumps shares one connection per Zapier credential across Zaps, and a step with no inputs stays a typed call whose required parameters are TODO placeholders',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: two Zaps posting to Slack through ONE Zapier connection, the second also sending
      // a Mailjet template, steps named but carrying no params
      const { dir, configPath, cleanup } = await project([])
      try {
        const folder = await writeZapApiDumps(dir, SHARED_SLACK_DUMPS)

        // WHEN: the folder is written
        const report = await expectReport([folder, '--config', configPath, '--write'], dir)

        // THEN: one slack connection serves both Zaps, wired once from the library, beside
        // the library's mailjet connection
        const written = await readAutomations(configPath)
        expect((await connectionRefs(configPath)).toSorted()).toEqual([
          '- $ref: ./library/connection/mailjet.yaml',
          '- $ref: ./library/connection/slack.yaml',
        ])
        expect(written.connections?.map((one) => one.name).toSorted()).toEqual(['mailjet', 'slack'])

        // AND: each Slack step is a typed call whose required channel is a placeholder
        const won = actionsOf(written, 'won-deal-to-slack')
        const lost = actionsOf(written, 'lost-deal-follow-up')
        for (const action of [won['cheer_the_team'], lost['tell_the_owner']])
          expect(action).toMatchObject({
            type: 'connection',
            operator: 'call',
            props: {
              connection: 'slack',
              operation: 'post-message',
              params: { channel: '{{todo.channel}}' },
            },
          })

        // AND: the Mailjet template step calls the library's mailjet send-email, the template
        // staying in Mailjet, instead of being rewritten as an email/send
        expect(lost['send_the_survey']).toMatchObject({
          type: 'connection',
          operator: 'call',
          props: {
            connection: 'mailjet',
            operation: 'send-email',
            params: { Messages: '{{todo.Messages}}' },
          },
        })
        const mailjet = written.connections?.find((one) => one.name === 'mailjet')
        expect(mailjet).toMatchObject({
          type: 'basic',
          baseUrl: 'https://api.mailjet.com',
          props: { username: '$env.MAILJET_API_KEY', password: '$env.MAILJET_SECRET_KEY' },
        })
        expect(mailjet?.operations?.map((one) => one.name)).toEqual([
          'send-email',
          'create-contact',
          'manage-contact-lists',
        ])

        // AND: each step's TODO names the parameters to set, and its automation stays disabled
        const todoOf = (target: string) => report.todo.find((item) => item.target === target)
        expect(todoOf('automations.won-deal-to-slack.actions.cheer_the_team')?.reason).toContain(
          '`channel`'
        )
        expect(todoOf('automations.lost-deal-follow-up.actions.send_the_survey')?.reason).toContain(
          '`Messages`'
        )
        expect(written.automations.every((automation) => automation.enabled === false)).toBe(true)

        // AND: the report lists each connection once, with the Zapier credential it stands for
        expect(report.automations?.connections).toEqual([
          expect.objectContaining({
            name: 'mailjet',
            library: 'mailjet',
            origin: 'library',
            env: ['MAILJET_API_KEY', 'MAILJET_SECRET_KEY'],
            operations: ['send-email'],
            sourceCredential: 'zapier:5120002',
          }),
          expect.objectContaining({
            name: 'slack',
            library: 'slack',
            origin: 'library',
            operations: ['post-message'],
            sourceCredential: 'zapier:5120001',
          }),
        ])

        // AND: the config validates with every placeholder in place
        expect((await captureCliCommand('validate', [configPath], { cwd: dir })).exitCode).toBe(0)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-AUTOMATIONS-017: After an import, `sovrium library add` for the same connections and operations changes nothing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a workflow calling HubSpot and Gmail, imported and written
      const { dir, configPath, exportPath, cleanup } = await project([NEW_CUSTOMER])
      try {
        await expectReport([exportPath, '--config', configPath, '--write'], dir)
        const files = [
          'app.yaml',
          '.env.example',
          'library/connection/google.yaml',
          'library/connection/hubspot.yaml',
        ]
        const before = await digests(dir, files)
        expect(Object.values(before)).not.toContain('missing')

        // WHEN: the operator runs library add for each connection, and for the operation called
        for (const args of [
          ['connection/google'],
          ['connection/hubspot'],
          ['hubspot/post-v3-objects-contacts'],
        ]) {
          const added = await captureCliCommand('library', ['add', ...args, '--into', 'app.yaml'], {
            cwd: dir,
          })

          // THEN: each install says nothing changed
          expect(added.exitCode, added.stderr).toBe(0)
          expect(added.stdout).toContain('nothing changed')
        }

        // AND: not one byte moved in the config, the fragments or .env.example
        expect(await digests(dir, files)).toEqual(before)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-AUTOMATIONS-018: An import into a config that already holds the library connection reuses it, adding only the operations its steps need, as `sovrium library add` adds them',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a config where the operator already installed the lemlist connection, with no
      // operation, and a Zap started by lemlist activity
      const { dir, configPath, cleanup } = await project(
        [],
        'name: northwind-ops\nenv:\n  - key: LEMLIST_API_KEY\n    required: false\n'
      )
      try {
        const installed = await captureCliCommand(
          'library',
          ['add', 'connection/lemlist', '--into', 'app.yaml'],
          { cwd: dir }
        )
        expect(installed.exitCode, installed.stderr).toBe(0)
        const folder = await writeZapApiDumps(dir, LEMLIST_ACTIVITY_DUMPS)

        // WHEN: the Zap is imported and written
        const report = await expectReport([folder, '--config', configPath, '--write'], dir)

        // THEN: the lemlist connection is still wired exactly once, and no second one exists
        const refs = await connectionRefs(configPath)
        expect(refs.filter((line) => line.includes('lemlist'))).toEqual([
          '- $ref: ./library/connection/lemlist.yaml',
        ])
        const written = await readAutomations(configPath)
        expect(written.connections?.filter((one) => one.name.startsWith('lemlist'))).toHaveLength(1)

        // AND: its fragment gained the webhook operation exactly as
        // `library add connection/lemlist` then `library add lemlist/post-hooks` write it
        expect(await readFile(join(dir, 'library', 'connection', 'lemlist.yaml'), 'utf-8')).toBe(
          await libraryAddFragment(
            [['connection/lemlist'], ['lemlist/post-hooks']],
            ['LEMLIST_API_KEY'],
            'lemlist'
          )
        )

        // AND: LEMLIST_API_KEY is declared once, and the report says the connection was reused
        expect(written.env?.filter((entry) => entry.key === 'LEMLIST_API_KEY')).toHaveLength(1)
        expect(report.automations?.connections).toContainEqual(
          expect.objectContaining({
            name: 'lemlist',
            library: 'lemlist',
            origin: 'library',
            reused: true,
            operations: ['post-hooks'],
          })
        )
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-AUTOMATIONS-019: A step of an app neither the library nor the catalogue knows becomes an http request on a connection skeleton named after the app',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a Zap calling a private Zapier integration, App25273, whose operations are not public
      const { dir, configPath, cleanup } = await project([])
      try {
        const folder = await writeZapApiDumps(dir, PRIVATE_APP_DUMPS)

        // WHEN: it is written
        const report = await expectReport([folder, '--config', configPath, '--write'], dir)

        // THEN: a connection skeleton named after the app reads its token and base URL from
        // env names derived from that name
        const written = await readAutomations(configPath)
        expect(written.connections?.find((one) => one.name === 'app25273')).toMatchObject({
          type: 'bearer',
          baseUrl: '$env.APP25273_BASE_URL',
          props: { token: '$env.APP25273_TOKEN' },
        })
        const keys = written.env?.map((entry) => entry.key) ?? []
        expect(keys).toEqual(expect.arrayContaining(['APP25273_BASE_URL', 'APP25273_TOKEN']))

        // AND: the step is an http request authenticated by that connection, its method and path
        // placeholders, never a code stub
        const step = actionsOf(written, 'push-lead-to-partner-crm')['create_partner_lead']
        expect(step).toMatchObject({
          type: 'http',
          operator: 'request',
          props: {
            connection: 'app25273',
            method: '{{todo.method}}',
            url: '$env.APP25273_BASE_URL{{todo.path}}',
          },
        })

        // AND: its TODO names the app and the operation it ran
        const todo = report.todo.find(
          (item) =>
            item.target === 'automations.push-lead-to-partner-crm.actions.create_partner_lead'
        )
        expect(todo?.reason).toContain('App25273')
        expect(todo?.original).toContain('create_lead')

        // AND: the report lists the skeleton, and the config validates
        expect(report.automations?.connections).toContainEqual(
          expect.objectContaining({
            name: 'app25273',
            origin: 'skeleton',
            env: ['APP25273_BASE_URL', 'APP25273_TOKEN'],
            sourceCredential: 'zapier:7700001',
          })
        )
        expect((await captureCliCommand('validate', [configPath], { cwd: dir })).exitCode).toBe(0)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-AUTOMATIONS-020: An app trigger becomes a webhook trigger, and the app connection declares the operation that registers the webhook with the vendor',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a Zap started by lemlist campaign activity, on a fresh config
      const { dir, configPath, cleanup } = await project([])
      try {
        const folder = await writeZapApiDumps(dir, LEMLIST_ACTIVITY_DUMPS)

        // WHEN: it is written
        const report = await expectReport([folder, '--config', configPath, '--write'], dir)

        // THEN: the automation starts from a webhook
        const written = await readAutomations(configPath)
        const automation = written.automations.find((one) => one.name === 'hot-lead-alert')
        expect(automation?.trigger).toMatchObject({ type: 'webhook' })

        // AND: the lemlist connection is installed from the library with post-hooks declared,
        // the operation that points lemlist at that webhook
        const lemlist = written.connections?.find((one) => one.name === 'lemlist')
        expect(lemlist?.operations?.map((one) => one.name)).toEqual(['post-hooks'])
        expect(await readFile(join(dir, 'library', 'connection', 'lemlist.yaml'), 'utf-8')).toBe(
          await libraryAddFragment(
            [['connection/lemlist'], ['lemlist/post-hooks']],
            ['LEMLIST_API_KEY'],
            'lemlist'
          )
        )

        // AND: the trigger's TODO says to register the webhook with that operation
        const todo = report.todo.find(
          (item) => item.target === 'automations.hot-lead-alert.trigger'
        )
        expect(todo?.reason).toContain('lemlist')
        expect(todo?.reason).toContain('post-hooks')
        expect(report.automations?.connections).toContainEqual(
          expect.objectContaining({
            name: 'lemlist',
            origin: 'library',
            operations: ['post-hooks'],
            sourceCredential: 'zapier:6300001',
          })
        )
        expect((await captureCliCommand('validate', [configPath], { cwd: dir })).exitCode).toBe(0)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-AUTOMATIONS-021: A Zapier action whose app the library declares becomes a typed connection call, its connection written exactly as library add writes it',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a Zap appending a Google Sheets row; the library's google-sheets connection
      // declares the append
      const { dir, configPath, cleanup } = await project([])
      try {
        const folder = await writeZapApiDumps(dir, SHEETS_ROW_DUMPS)

        // WHEN: it is written
        const report = await expectReport([folder, '--config', configPath, '--write'], dir)

        // THEN: the google-sheets connection is the library's, as `library add` writes it
        expect(
          await readFile(join(dir, 'library', 'connection', 'google-sheets.yaml'), 'utf-8')
        ).toBe(
          await libraryAddFragment(
            [['connection/google-sheets']],
            ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'],
            'google-sheets'
          )
        )

        // AND: the step calls its append operation, the spreadsheet and the range placeholders
        const written = await readAutomations(configPath)
        expect(actionsOf(written, 'log-form-leads')['append_lead_row']).toMatchObject({
          type: 'connection',
          operator: 'call',
          props: {
            connection: 'google-sheets',
            operation: 'append-sheet-values',
            params: { spreadsheetId: '{{todo.spreadsheetId}}', range: '{{todo.range}}' },
          },
        })
        expect(report.automations?.connections).toContainEqual(
          expect.objectContaining({ name: 'google-sheets', origin: 'library' })
        )
        const todo = report.todo.find(
          (item) => item.target === 'automations.log-form-leads.actions.append_lead_row'
        )
        expect(todo?.reason).toContain('spreadsheetId')
        expect((await captureCliCommand('validate', [configPath], { cwd: dir })).exitCode).toBe(0)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-AUTOMATIONS-022: An imported automation switched on while a required parameter is still a TODO placeholder is refused by validate, and accepted once the value is set',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: two Zaps imported from API dumps, both written disabled, each Slack step's
      // required channel left as {{todo.channel}}
      const { dir, configPath, cleanup } = await project([])
      try {
        const folder = await writeZapApiDumps(dir, SHARED_SLACK_DUMPS)
        await expectReport([folder, '--config', configPath, '--write'], dir)
        expect((await captureCliCommand('validate', [configPath], { cwd: dir })).exitCode).toBe(0)

        // WHEN: the operator switches the won-deal Zap on without filling in its channel
        const root = Bun.YAML.parse(await readConfigText(configPath)) as {
          automations: { name: string; enabled?: boolean; actions: Record<string, unknown>[] }[]
        }
        const wonDeal = root.automations.find((one) => one.name === 'won-deal-to-slack')
        expect(wonDeal?.actions.find((one) => one['name'] === 'cheer_the_team')).toMatchObject({
          props: { params: { channel: '{{todo.channel}}' } },
        })
        wonDeal!.enabled = true
        await writeFile(configPath, Bun.YAML.stringify(root, null, 2), 'utf-8')
        const refused = await captureCliCommand('validate', [configPath], { cwd: dir })

        // THEN: validate refuses it, naming the automation, the step and the parameter
        expect(refused.exitCode, refused.stdout + refused.stderr).not.toBe(0)
        expect(refused.stderr).toContain(
          "Automation 'won-deal-to-slack' is enabled, but step 'cheer_the_team' still holds the placeholder {{todo.channel}}. Set a value for 'channel', or keep the automation at enabled: false until every placeholder is filled in."
        )

        // AND: the Zap left disabled, which holds the same placeholder, is not named
        expect(refused.stderr).not.toContain('lost-deal-follow-up')

        // WHEN: the operator sets the channel
        const cheer = wonDeal!.actions.find((one) => one['name'] === 'cheer_the_team') as {
          props: { params: Record<string, unknown> }
        }
        cheer.props.params['channel'] = '#sales-wins'
        await writeFile(configPath, Bun.YAML.stringify(root, null, 2), 'utf-8')

        // THEN: the switched-on automation validates
        const accepted = await captureCliCommand('validate', [configPath], { cwd: dir })
        expect(accepted.exitCode, accepted.stdout + accepted.stderr).toBe(0)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-AUTOMATIONS-023: A Make blueprint whose modules use a data store reports that store as not imported, once, with how to bring its records in',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a Make blueprint that records each lead in data store 48213 and reads it back,
      // modelled on the data store modules Make documents (the pinned capture holds none)
      const { dir, configPath, cleanup } = await project([])
      try {
        const blueprintPath = join(dir, 'lead-ledger.blueprint.json')
        await writeFile(blueprintPath, JSON.stringify(MAKE_DATA_STORE_BLUEPRINT, null, 2), 'utf-8')

        // WHEN: it is imported as a dry run
        const report = await expectReport(
          [blueprintPath, '--from', 'make', '--config', configPath],
          dir
        )

        // THEN: the data store is reported once, though two modules use it
        const storeNotes = report.unmapped.filter((note) => note.source.includes('48213'))
        expect(storeNotes, 'the data store is not reported, or reported per module').toHaveLength(1)
        // AND: as data the import does not bring, saying how to bring it
        expect(storeNotes[0]?.domain).toBe('tables')
        expect(storeNotes[0]?.reason).toContain('CSV')

        // AND: the automation itself still converts, its data store steps as TODOs
        expect(report.todo.map((item) => item.original).join('\n')).toContain('datastore:')
      } finally {
        await cleanup()
      }
    }
  )

  // ==========================================================================
  // REGRESSION TEST (@regression) ONE test for the file.
  // ==========================================================================
  test(
    'CLI-IMPORT-AUTOMATIONS-REGRESSION: A developer converts an n8n export into disabled automations and reads the TODO list',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      const { dir, configPath, exportPath, cleanup } = await project([
        PIPELINE_DIGEST,
        LEAD_ROUTING,
      ])
      try {
        await test.step('CLI-IMPORT-AUTOMATIONS-006: a dry run lists the TODOs', async () => {
          const report = await expectReport([exportPath, '--config', configPath], dir)
          expect(report.todo.length).toBeGreaterThan(0)
        })

        await test.step('CLI-IMPORT-AUTOMATIONS-002: every automation lands disabled', async () => {
          await expectReport([exportPath, '--config', configPath, '--write'], dir)
          const { automations } = await readAutomations(configPath)
          expect(automations.every((automation) => automation.enabled === false)).toBe(true)
        })

        await test.step('CLI-IMPORT-AUTOMATIONS-001: the config validates', async () => {
          expect((await captureCliCommand('validate', [configPath], { cwd: dir })).exitCode).toBe(0)
        })

        await test.step('CLI-IMPORT-AUTOMATIONS-003: a code node is a stub keeping its code', async () => {
          const { automations } = await readAutomations(configPath)
          const routing = automations.find((automation) => automation.name === 'route-new-leads')
          const score = routing?.actions.find((action) => action.name === 'score_lead')
          expect(score).toMatchObject({ type: 'code', operator: 'runTypescript' })
          for (const line of SCORE_CODE.split('\n'))
            expect(String(score?.props?.code)).toContain(line)
        })

        await test.step('CLI-IMPORT-AUTOMATIONS-004: an app node is a library connection call', async () => {
          const written = await readAutomations(configPath)
          const routing = written.automations.find(
            (automation) => automation.name === 'route-new-leads'
          )
          expect(routing?.actions.find((action) => action.name === 'notify_sales')).toMatchObject({
            type: 'connection',
            operator: 'call',
            props: expect.objectContaining({ connection: 'slack', operation: 'post-message' }),
          })
          expect(written.connections?.map((connection) => connection.name)).toContain('slack')
          expect(
            written.env?.find((entry) => entry.key.startsWith('SLACK_'))?.default
          ).toBeUndefined()
        })

        await test.step('CLI-IMPORT-AUTOMATIONS-005: expressions are rewritten to template syntax', async () => {
          const { automations } = await readAutomations(configPath)
          const routing = automations.find((automation) => automation.name === 'route-new-leads')
          const notify = routing?.actions.find((action) => action.name === 'notify_sales')
          expect((notify?.props?.params as Record<string, unknown> | undefined)?.text).toBe(
            'New lead {{trigger.data.body.name}} scored {{score_lead.result.score}}'
          )
        })

        await test.step('CLI-IMPORT-AUTOMATIONS-007: a clashing name is refused, and a prefix imports it', async () => {
          // Re-running the SAME export changes nothing; a different flow under a
          // name the config holds is the clash.
          const other = join(dir, 'other.json')
          await writeFile(
            other,
            JSON.stringify([
              {
                ...PIPELINE_DIGEST,
                nodes: [
                  PIPELINE_DIGEST.nodes[0],
                  node(
                    'Post digest',
                    'n8n-nodes-base.httpRequest',
                    { method: 'POST', url: 'https://hooks.northwind.example/monthly' },
                    300
                  ),
                ],
              },
            ]),
            'utf-8'
          )
          const refused = await captureCliCommand(
            'import',
            [other, '--config', configPath, '--write'],
            { cwd: dir }
          )
          expect(refused.exitCode).toBe(1)
          expect(refused.stderr).toContain('weekly-pipeline-digest')
          expect(refused.stderr).toContain('--prefix')
          await expectReport([other, '--config', configPath, '--write', '--prefix', 'n8n-'], dir)
          const { automations } = await readAutomations(configPath)
          expect(automations.map((automation) => automation.name)).toContain(
            'n8n-weekly-pipeline-digest'
          )
        })

        await test.step('CLI-IMPORT-AUTOMATIONS-008: a Make blueprint maps its router and iterator', async () => {
          const makeConfig = join(dir, 'make.yaml')
          await writeFile(makeConfig, 'name: northwind-ops\n', 'utf-8')
          const report = await expectReport(
            [MAKE_BLUEPRINT, '--from', 'make', '--config', makeConfig, '--write'],
            dir
          )
          const { automations } = await readAutomations(makeConfig)
          const routing = automations.find(
            (automation) => automation.name === 'sovrium-fixture-lead-routing'
          )
          expect(routing?.enabled).toBe(false)
          expect(routing?.trigger ?? routing?.triggers?.[0]).toMatchObject({ type: 'manual' })
          expect(routing?.actions.map((action) => `${action.type}/${action.operator}`)).toContain(
            'path/branch'
          )
          const yaml = await readConfigText(makeConfig)
          expect(yaml).toContain('operator: each')
          expect(yaml).toContain('operator: request')
          expect(report.todo).toContainEqual(
            expect.objectContaining({
              domain: 'automations',
              original: expect.stringContaining('json:ParseJSON'),
            })
          )
        })

        await test.step('CLI-IMPORT-AUTOMATIONS-009: a Zapier export maps its Zaps, and a step with no mapping is a TODO', async () => {
          const zapierConfig = join(dir, 'zapier.yaml')
          await writeFile(zapierConfig, 'name: northwind-ops\n', 'utf-8')
          const report = await expectReport(
            [ZAPIER_EXPORT, '--config', zapierConfig, '--write'],
            dir
          )
          expect(report.source.tool).toBe('zapier')
          const { automations } = await readAutomations(zapierConfig)
          expect(automations.map((automation) => automation.name)).toEqual(
            expect.arrayContaining(['route-new-leads', 'daily-digest'])
          )
          expect(automations.every((automation) => automation.enabled === false)).toBe(true)
          const routing = automations.find((automation) => automation.name === 'route-new-leads')
          expect(routing?.actions.map((action) => `${action.type}/${action.operator}`)).toContain(
            'path/branch'
          )
          const originals = report.todo.map((item) => item.original).join('\n')
          expect(originals).toContain('add_row')
          expect(originals).toContain('run_javascript')
        })

        await test.step('CLI-IMPORT-AUTOMATIONS-012: an n8n Set node and a Make Set variable become data/set fields', async () => {
          const setFlow = {
            name: 'Qualify lead',
            active: false,
            nodes: [
              node('Lead webhook', 'n8n-nodes-base.webhook', { httpMethod: 'POST', path: 'l' }, 0),
              {
                ...node(
                  'Remember lead',
                  'n8n-nodes-base.set',
                  {
                    assignments: {
                      assignments: [
                        { name: 'tier', value: '={{ $json.body.plan }}', type: 'string' },
                        { name: 'score', value: 42, type: 'number' },
                      ],
                    },
                  },
                  300
                ),
                typeVersion: 3.4,
              },
              node(
                'Post lead',
                'n8n-nodes-base.httpRequest',
                {
                  method: 'POST',
                  url: 'https://crm.northwind.example/leads',
                  sendBody: true,
                  bodyParameters: { parameters: [{ name: 'tier', value: '={{ $json.tier }}' }] },
                },
                600
              ),
            ],
            connections: chain('Lead webhook', 'Remember lead', 'Post lead'),
          }
          const fresh = await project([setFlow])
          try {
            const makePath = join(fresh.dir, 'make-blueprint.json')
            await writeFile(
              makePath,
              JSON.stringify({
                name: 'Sync contact',
                flow: [
                  { id: 1, module: 'gateway:CustomWebHook', version: 1, parameters: { hook: 1 } },
                  {
                    id: 2,
                    module: 'util:SetVariable2',
                    version: 1,
                    mapper: { name: 'crmId', scope: 'roundtrip', value: '{{1.id}}' },
                  },
                  {
                    id: 3,
                    module: 'http:ActionSendData',
                    version: 3,
                    mapper: { url: 'https://crm.northwind.example/c/{{2.crmId}}', method: 'post' },
                  },
                ],
                metadata: { instant: true, version: 1, scenario: { roundtrips: 1 } },
              }),
              'utf-8'
            )
            await expectReport(
              [fresh.exportPath, '--config', fresh.configPath, '--write'],
              fresh.dir
            )
            await expectReport(
              [makePath, '--from', 'make', '--config', fresh.configPath, '--write'],
              fresh.dir
            )
            const { automations } = await readAutomations(fresh.configPath)
            const qualify = automations.find((automation) => automation.name === 'qualify-lead')
            expect(
              qualify?.actions.find((action) => action.name === 'remember_lead')?.props
            ).toEqual({ fields: { tier: '{{trigger.data.body.plan}}', score: 42 } })
            const post = qualify?.actions.find((action) => action.name === 'post_lead')
            expect(JSON.stringify(post?.props)).toContain('{{remember_lead.result.tier}}')
            const sync = automations.find((automation) => automation.name === 'sync-contact')
            const setVariable = sync?.actions.find((action) => action.operator === 'set')
            expect(setVariable?.props).toEqual({ fields: { crmId: '{{trigger.data.body.id}}' } })
            const send = sync?.actions.find((action) => action.type === 'http')
            expect(JSON.stringify(send?.props)).toContain(`{{${setVariable?.name}.result.crmId}}`)
            expect(
              (await captureCliCommand('validate', [fresh.configPath], { cwd: fresh.dir })).exitCode
            ).toBe(0)
          } finally {
            await fresh.cleanup()
          }
        })

        await test.step('CLI-IMPORT-AUTOMATIONS-010: a Retool workflow export maps its blocks', async () => {
          const retoolConfig = join(dir, 'retool.yaml')
          await writeFile(retoolConfig, 'name: northwind-ops\n', 'utf-8')
          const report = await expectReport(
            [RETOOL_WORKFLOW, '--from', 'retool-workflows', '--config', retoolConfig, '--write'],
            dir
          )
          const [intake] = (await readAutomations(retoolConfig)).automations
          expect(intake?.enabled).toBe(false)
          expect(intake?.trigger ?? intake?.triggers?.[0]).toMatchObject({ type: 'webhook' })
          expect(intake?.actions.map((action) => `${action.type}/${action.operator}`)).toContain(
            'path/branch'
          )
          expect(await readConfigText(retoolConfig)).toContain('operator: request')
          const codeTodos = report.todo.filter((item) =>
            ['normalize_lead', 'score_python'].some((block) => item.target.endsWith(block))
          )
          expect(codeTodos).toHaveLength(2)
          const realConfig = join(dir, 'retool-real.yaml')
          await writeFile(realConfig, 'name: northwind-ops\n', 'utf-8')
          const real = await expectReport(
            [RETOOL_WORKFLOW_REAL, '--config', realConfig, '--write'],
            dir
          )
          expect(real.source.tool).toBe('retool-workflows')
          const [sandbox] = (await readAutomations(realConfig)).automations
          expect(sandbox?.trigger ?? sandbox?.triggers?.[0]).toMatchObject({ type: 'webhook' })
        })

        await test.step('CLI-IMPORT-AUTOMATIONS-011: Airtable automations are reported, none invented', async () => {
          const vendor = await startFakeVendor()
          try {
            const out = join(dir, 'snapshot')
            const fetched = await captureCliCommand(
              'import',
              ['fetch', 'airtable:appX9kQ2vLmN7', '--out', out],
              { cwd: dir, env: { ...vendor.env, AIRTABLE_TOKEN: 'patEXAMPLE.not-a-real-token' } }
            )
            expect(fetched.exitCode, fetched.stderr).toBe(0)
            const airtableConfig = join(dir, 'airtable.yaml')
            await writeFile(airtableConfig, 'name: northwind-ops\n', 'utf-8')
            const report = await expectReport([out, '--config', airtableConfig], dir)
            expect(report.automations?.neverImportable).toContainEqual({
              what: 'Airtable automations',
              reason: expect.stringMatching(/Airtable MCP.*not yet imported/),
            })
            expect(report.automations?.created).toEqual([])
          } finally {
            await vendor.close()
          }
        })

        await test.step('CLI-IMPORT-AUTOMATIONS-013: a folder of one-Zap API dumps becomes disabled automations with input TODOs', async () => {
          const folder = await writeZapApiDumps(dir)
          const dumpsConfig = join(dir, 'zap-dumps.yaml')
          await writeFile(dumpsConfig, 'name: northwind-ops\n', 'utf-8')
          const report = await expectReport([folder, '--config', dumpsConfig, '--write'], dir)
          await expectZapApiDumpsConverted(report, dumpsConfig)
        })

        await test.step('CLI-IMPORT-AUTOMATIONS-014: app steps share one connection, written as library add writes it', async () => {
          const fresh = await project([INVOICE_DISPATCH])
          try {
            const report = await expectReport(
              [fresh.exportPath, '--config', fresh.configPath, '--write'],
              fresh.dir
            )
            expect((await connectionRefs(fresh.configPath)).toSorted()).toEqual([
              '- $ref: ./library/connection/dropbox.yaml',
              '- $ref: ./library/connection/google.yaml',
            ])
            expect(
              await readFile(join(fresh.dir, 'library', 'connection', 'google.yaml'), 'utf-8')
            ).toBe(
              await libraryAddFragment(
                [['connection/google']],
                ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'],
                'google'
              )
            )
            const actions = actionsOf(await readAutomations(fresh.configPath), 'dispatch-invoice')
            expect(actions['archive_invoice']).toMatchObject({
              type: 'connection',
              operator: 'call',
              props: expect.objectContaining({ connection: 'dropbox', operation: 'upload-file' }),
            })
            expect(
              (actions['archive_invoice']?.props?.params as Record<string, unknown>)['file']
            ).toBe('{{todo.file}}')
            expect(
              report.automations?.connections.map((one) => `${one.name}:${String(one.origin)}`)
            ).toEqual(['dropbox:library', 'google:library'])
            expect(
              (await captureCliCommand('validate', [fresh.configPath], { cwd: fresh.dir })).exitCode
            ).toBe(0)
          } finally {
            await fresh.cleanup()
          }
        })

        await test.step('CLI-IMPORT-AUTOMATIONS-015: a second source credential is a second connection, named -2', async () => {
          const fresh = await project([TWO_INBOXES])
          try {
            const report = await expectReport(
              [fresh.exportPath, '--config', fresh.configPath, '--write'],
              fresh.dir
            )
            expect(await connectionRefs(fresh.configPath)).toEqual([
              '- $ref: ./library/connection/google.yaml',
              '- $ref: ./library/connection/google-2.yaml',
            ])
            expect(
              report.automations?.connections.map(
                (one) => `${one.name}:${String(one.sourceCredential)}`
              )
            ).toEqual(['google:n8n:gmailOAuth2:7', 'google-2:n8n:gmailOAuth2:8'])
            await expectReport(
              [fresh.exportPath, '--config', fresh.configPath, '--write', '--prefix', 'again-'],
              fresh.dir
            )
            expect(await connectionRefs(fresh.configPath)).toHaveLength(2)
          } finally {
            await fresh.cleanup()
          }
        })

        await test.step('CLI-IMPORT-AUTOMATIONS-015: a second key-based account reads its own env names', async () => {
          const fresh = await project([])
          try {
            const folder = await writeZapApiDumps(fresh.dir, TWO_PRIVATE_ACCOUNTS_DUMPS)
            await expectReport([folder, '--config', fresh.configPath, '--write'], fresh.dir)
            const written = await readAutomations(fresh.configPath)
            expect(written.connections?.find((one) => one.name === 'app25273')).toMatchObject({
              baseUrl: '$env.APP25273_BASE_URL',
              props: { token: '$env.APP25273_TOKEN' },
            })
            expect(written.connections?.find((one) => one.name === 'app25273-2')).toMatchObject({
              baseUrl: '$env.APP25273_2_BASE_URL',
              props: { token: '$env.APP25273_2_TOKEN' },
            })
            expect(
              actionsOf(written, 'push-lead-to-second-crm')['create_partner_lead']?.props
            ).toMatchObject({
              connection: 'app25273-2',
              url: '$env.APP25273_2_BASE_URL{{todo.path}}',
            })
            expect(written.env?.map((entry) => entry.key)).toEqual(
              expect.arrayContaining([
                'APP25273_BASE_URL',
                'APP25273_TOKEN',
                'APP25273_2_BASE_URL',
                'APP25273_2_TOKEN',
              ])
            )
            const example = await readFile(join(fresh.dir, '.env.example'), 'utf-8')
            expect(example).toContain('APP25273_2_TOKEN=')
            expect(example).toContain('APP25273_2_BASE_URL=')
            expect(
              (await captureCliCommand('validate', [fresh.configPath], { cwd: fresh.dir })).exitCode
            ).toBe(0)
          } finally {
            await fresh.cleanup()
          }
        })

        await test.step('CLI-IMPORT-AUTOMATIONS-016: Zap dumps share one connection per credential, required inputs as placeholders', async () => {
          const fresh = await project([])
          try {
            const folder = await writeZapApiDumps(fresh.dir, SHARED_SLACK_DUMPS)
            await expectReport([folder, '--config', fresh.configPath, '--write'], fresh.dir)
            expect((await connectionRefs(fresh.configPath)).toSorted()).toEqual([
              '- $ref: ./library/connection/mailjet.yaml',
              '- $ref: ./library/connection/slack.yaml',
            ])
            const written = await readAutomations(fresh.configPath)
            expect(actionsOf(written, 'won-deal-to-slack')['cheer_the_team']?.props).toMatchObject({
              connection: 'slack',
              operation: 'post-message',
              params: { channel: '{{todo.channel}}' },
            })
            expect(
              actionsOf(written, 'lost-deal-follow-up')['send_the_survey']?.props
            ).toMatchObject({
              connection: 'mailjet',
              operation: 'send-email',
              params: { Messages: '{{todo.Messages}}' },
            })
            expect(
              (await captureCliCommand('validate', [fresh.configPath], { cwd: fresh.dir })).exitCode
            ).toBe(0)
          } finally {
            await fresh.cleanup()
          }
        })

        await test.step('CLI-IMPORT-AUTOMATIONS-017: library add after an import changes nothing', async () => {
          const fresh = await project([NEW_CUSTOMER])
          try {
            await expectReport(
              [fresh.exportPath, '--config', fresh.configPath, '--write'],
              fresh.dir
            )
            const files = [
              'app.yaml',
              '.env.example',
              'library/connection/google.yaml',
              'library/connection/hubspot.yaml',
            ]
            const before = await digests(fresh.dir, files)
            for (const args of [['connection/google'], ['hubspot/post-v3-objects-contacts']]) {
              const added = await captureCliCommand(
                'library',
                ['add', ...args, '--into', 'app.yaml'],
                { cwd: fresh.dir }
              )
              expect(added.stdout).toContain('nothing changed')
            }
            expect(await digests(fresh.dir, files)).toEqual(before)
          } finally {
            await fresh.cleanup()
          }
        })

        await test.step('CLI-IMPORT-AUTOMATIONS-018: a library connection the config holds is reused, gaining only missing operations', async () => {
          const fresh = await project(
            [],
            'name: northwind-ops\nenv:\n  - key: LEMLIST_API_KEY\n    required: false\n'
          )
          try {
            await captureCliCommand(
              'library',
              ['add', 'connection/lemlist', '--into', 'app.yaml'],
              {
                cwd: fresh.dir,
              }
            )
            const folder = await writeZapApiDumps(fresh.dir, LEMLIST_ACTIVITY_DUMPS)
            const report = await expectReport(
              [folder, '--config', fresh.configPath, '--write'],
              fresh.dir
            )
            expect(
              (await connectionRefs(fresh.configPath)).filter((line) => line.includes('lemlist'))
            ).toEqual(['- $ref: ./library/connection/lemlist.yaml'])
            expect(
              await readFile(join(fresh.dir, 'library', 'connection', 'lemlist.yaml'), 'utf-8')
            ).toBe(
              await libraryAddFragment(
                [['connection/lemlist'], ['lemlist/post-hooks']],
                ['LEMLIST_API_KEY'],
                'lemlist'
              )
            )
            expect(report.automations?.connections).toContainEqual(
              expect.objectContaining({ name: 'lemlist', reused: true, operations: ['post-hooks'] })
            )
          } finally {
            await fresh.cleanup()
          }
        })

        await test.step('CLI-IMPORT-AUTOMATIONS-019: an app nothing knows is an http request on a skeleton named after it', async () => {
          const fresh = await project([])
          try {
            const folder = await writeZapApiDumps(fresh.dir, PRIVATE_APP_DUMPS)
            await expectReport([folder, '--config', fresh.configPath, '--write'], fresh.dir)
            const written = await readAutomations(fresh.configPath)
            expect(written.connections?.find((one) => one.name === 'app25273')).toMatchObject({
              type: 'bearer',
              baseUrl: '$env.APP25273_BASE_URL',
            })
            expect(
              actionsOf(written, 'push-lead-to-partner-crm')['create_partner_lead']
            ).toMatchObject({
              type: 'http',
              operator: 'request',
              props: { connection: 'app25273', url: '$env.APP25273_BASE_URL{{todo.path}}' },
            })
            expect(
              (await captureCliCommand('validate', [fresh.configPath], { cwd: fresh.dir })).exitCode
            ).toBe(0)
          } finally {
            await fresh.cleanup()
          }
        })

        await test.step('CLI-IMPORT-AUTOMATIONS-020: an app trigger is a webhook registered by its connection', async () => {
          const fresh = await project([])
          try {
            const folder = await writeZapApiDumps(fresh.dir, LEMLIST_ACTIVITY_DUMPS)
            const report = await expectReport(
              [folder, '--config', fresh.configPath, '--write'],
              fresh.dir
            )
            const written = await readAutomations(fresh.configPath)
            expect(
              written.automations.find((one) => one.name === 'hot-lead-alert')?.trigger
            ).toMatchObject({ type: 'webhook' })
            expect(
              written.connections
                ?.find((one) => one.name === 'lemlist')
                ?.operations?.map((one) => one.name)
            ).toEqual(['post-hooks'])
            expect(
              report.todo.find((item) => item.target === 'automations.hot-lead-alert.trigger')
                ?.reason
            ).toContain('post-hooks')
          } finally {
            await fresh.cleanup()
          }
        })

        await test.step('CLI-IMPORT-AUTOMATIONS-020: a form trigger whose form is not imported is a webhook registered by its connection', async () => {
          const fresh = await project([])
          try {
            const folder = await writeZapApiDumps(fresh.dir, TYPEFORM_ENTRY_DUMPS)
            const report = await expectReport(
              [folder, '--config', fresh.configPath, '--write'],
              fresh.dir
            )
            const written = await readAutomations(fresh.configPath)
            expect(
              written.automations.find((one) => one.name === 'survey-answer-alert')?.trigger
            ).toMatchObject({ type: 'webhook' })
            expect(
              written.connections
                ?.find((one) => one.name === 'typeform')
                ?.operations?.map((one) => one.name)
            ).toContain('put-webhook')
            expect(
              report.todo.find((item) => item.target === 'automations.survey-answer-alert.trigger')
                ?.reason
            ).toContain('put-webhook')
            expect(
              (await captureCliCommand('validate', [fresh.configPath], { cwd: fresh.dir })).exitCode
            ).toBe(0)
          } finally {
            await fresh.cleanup()
          }
        })

        await test.step('CLI-IMPORT-AUTOMATIONS-020: a Trello and a Calendly trigger are webhooks their connections register', async () => {
          const fresh = await project([])
          try {
            const folder = await writeZapApiDumps(fresh.dir, PUSH_TRIGGER_DUMPS)
            const report = await expectReport(
              [folder, '--config', fresh.configPath, '--write'],
              fresh.dir
            )
            const written = await readAutomations(fresh.configPath)
            for (const name of ['card-to-slack', 'booking-to-slack'])
              expect(written.automations.find((one) => one.name === name)?.trigger).toEqual({
                type: 'webhook',
                method: 'POST',
              })
            expect(
              written.connections
                ?.find((one) => one.name === 'trello')
                ?.operations?.map((one) => one.name)
            ).toContain('create-webhook')
            expect(report.automations?.connections).toContainEqual(
              expect.objectContaining({ name: 'trello', origin: 'library' })
            )
            expect(
              written.connections
                ?.find((one) => one.name === 'calendly')
                ?.operations?.map((one) => one.name)
            ).toContain('create-webhook-subscription')
            const reason = (name: string) =>
              report.todo.find((item) => item.target === `automations.${name}.trigger`)?.reason
            expect(reason('card-to-slack')).toContain('create-webhook')
            expect(reason('booking-to-slack')).toContain('create-webhook-subscription')
            expect(
              (await captureCliCommand('validate', [fresh.configPath], { cwd: fresh.dir })).exitCode
            ).toBe(0)
          } finally {
            await fresh.cleanup()
          }
        })

        await test.step('CLI-IMPORT-AUTOMATIONS-021: a Zapier Sheets row becomes a typed google-sheets call, written as library add writes it', async () => {
          const fresh = await project([])
          try {
            const folder = await writeZapApiDumps(fresh.dir, SHEETS_ROW_DUMPS)
            await expectReport([folder, '--config', fresh.configPath, '--write'], fresh.dir)
            const written = await readAutomations(fresh.configPath)
            expect(actionsOf(written, 'log-form-leads')['append_lead_row']).toMatchObject({
              type: 'connection',
              operator: 'call',
              props: { connection: 'google-sheets', operation: 'append-sheet-values' },
            })
            expect(
              (await captureCliCommand('validate', [fresh.configPath], { cwd: fresh.dir })).exitCode
            ).toBe(0)
          } finally {
            await fresh.cleanup()
          }
        })

        await test.step('CLI-IMPORT-AUTOMATIONS-022: an imported automation switched on with a placeholder left is refused', async () => {
          const fresh = await project([])
          try {
            const folder = await writeZapApiDumps(fresh.dir, SHARED_SLACK_DUMPS)
            await expectReport([folder, '--config', fresh.configPath, '--write'], fresh.dir)
            const root = Bun.YAML.parse(await readConfigText(fresh.configPath)) as {
              automations: { name: string; enabled?: boolean }[]
            }
            const wonDeal = root.automations.find((one) => one.name === 'won-deal-to-slack')
            wonDeal!.enabled = true
            await writeFile(fresh.configPath, Bun.YAML.stringify(root, null, 2), 'utf-8')
            const refused = await captureCliCommand('validate', [fresh.configPath], {
              cwd: fresh.dir,
            })
            expect(refused.exitCode, refused.stdout + refused.stderr).not.toBe(0)
            expect(refused.stderr).toContain(
              "Automation 'won-deal-to-slack' is enabled, but step 'cheer_the_team' still holds the placeholder {{todo.channel}}."
            )
            expect(refused.stderr).not.toContain('lost-deal-follow-up')
          } finally {
            await fresh.cleanup()
          }
        })

        await test.step('CLI-IMPORT-AUTOMATIONS-023: a Make data store is reported once, with how to bring its records in', async () => {
          const fresh = await project([])
          try {
            const blueprintPath = join(fresh.dir, 'lead-ledger.blueprint.json')
            await writeFile(blueprintPath, JSON.stringify(MAKE_DATA_STORE_BLUEPRINT), 'utf-8')
            const report = await expectReport(
              [blueprintPath, '--from', 'make', '--config', fresh.configPath],
              fresh.dir
            )
            const storeNotes = report.unmapped.filter((note) => note.source.includes('48213'))
            expect(storeNotes).toHaveLength(1)
            expect(storeNotes[0]?.domain).toBe('tables')
            expect(storeNotes[0]?.reason).toContain('CSV')
            expect(report.todo.map((item) => item.original).join('\n')).toContain('datastore:')
          } finally {
            await fresh.cleanup()
          }
        })
      } finally {
        await cleanup()
      }
    }
  )
})
