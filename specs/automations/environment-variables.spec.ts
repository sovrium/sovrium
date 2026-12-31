/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect, findRunSteps, getLatestRunByName } from '@/specs/fixtures'
import {
  captureCliCommand,
  captureRuntimeOutput,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import type { MockServer } from '@/specs/fixtures/mock-server'
import type { ExecuteQueryFn, ServerFixtures } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for Environment Variables
 *
 * User Story: US-AUTOMATIONS-ENVIRONMENT-VARIABLES
 *
 * Environment variables manage secrets securely. They support $env.VAR_NAME
 * resolution in action params, default values, and are never exposed in logs.
 */

/** A webhook automation whose one code step returns `value` as its output. */
const echoAutomation = (name: string, value: Readonly<Record<string, string>>) => ({
  name,
  trigger: { type: 'webhook', method: 'POST' },
  actions: [
    {
      name: 'describe',
      type: 'code',
      operator: 'runTypescript',
      props: { code: `async function execute() { return ${JSON.stringify(value)} }` },
    },
  ],
})

/** A delivery desk whose HTTP step, carrier connection or code step reads `$env.<key>` (-035). */
const deskReading = (key: string, place: 'step' | 'connection' | 'code') => ({
  name: 'delivery-desk',
  env: [{ key, description: 'Key of the carrier account', required: false }],
  connections: [
    {
      name: 'carrier',
      type: 'bearer' as const,
      props: { token: place === 'connection' ? `$env.${key}` : 'carrier-public-token' },
    },
  ],
  automations: [
    {
      name: 'book-pickup',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'notifyCarrier',
          type: 'http' as const,
          operator: 'post' as const,
          props: {
            url: 'https://carrier.example/pickups',
            body: { account: place === 'step' ? `$env.${key}` : 'delivery-desk' },
          },
        },
        {
          name: 'signPickup',
          type: 'code' as const,
          operator: 'runTypescript' as const,
          props: {
            code:
              place === 'code'
                ? `async function execute(context: CodeContext) { return { account: context.env.${key} } }`
                : 'async function execute() { return { account: "delivery-desk" } }',
          },
        },
      ],
    },
  ],
})

/** A one-field text table column, for the regression rollup's small tables. */
const textField = (name: string) => ({ id: 1, name, type: 'single-line-text' as const })

/**
 * One automation whose steps are the action types that read their own
 * properties (data, filter, flow), each carrying an authored `$env.TAG`
 * (-016). The filter stops the run on the literal text, the data step's value
 * is written to a row, and the stop answers with its message.
 */
const ENV_IN_EVERY_ACTION_APP = {
  name: 'test-app',
  env: [{ key: 'TAG', default: 'tag-from-env' }],
  tables: [
    {
      id: 1,
      name: 'notes',
      permissions: { read: 'all' as const },
      fields: [{ id: 1, name: 'note', type: 'single-line-text' as const }],
    },
  ],
  automations: [
    {
      name: 'env-everywhere',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'setTag',
          type: 'data' as const,
          operator: 'set' as const,
          props: { value: '$env.TAG' },
        },
        {
          name: 'gate',
          type: 'filter' as const,
          operator: 'continue' as const,
          props: {
            condition: {
              conditions: [{ field: '$env.TAG', operator: 'equals', value: 'tag-from-env' }],
            },
            onFalse: 'stop',
          },
        },
        {
          name: 'saveFromData',
          type: 'record' as const,
          operator: 'create' as const,
          props: { table: 'notes', data: { note: '{{setTag.value}}' } },
        },
        {
          name: 'finish',
          type: 'flow' as const,
          operator: 'stop' as const,
          props: { status: 'success', message: 'done $env.TAG' },
        },
      ],
    },
  ],
}

/** A webhook automation running `actions`, for the reference sweep below. */
const sweepAutomation = (name: string, actions: readonly unknown[], trigger = {}) => ({
  name,
  trigger: { type: 'webhook' as const, method: 'POST' as const, ...trigger },
  actions,
})

/** An outbound HTTP step whose `url` is `url`. */
const httpStep = (name: string, url: string) => ({
  name,
  type: 'http' as const,
  operator: 'request' as const,
  props: { url, method: 'POST', body: { owner: '$currentUser', day: '$today' } },
})

/**
 * Every place a configuration string may hold `$env.NAME`, each reading its
 * own variable so a refusal names the place it came from. `slice` is the part
 * of an app that carries the reference; the slices merge into one app.
 */
const ENV_REFERENCE_SITES: ReadonlyArray<{
  readonly site: string
  readonly variable: string
  readonly slice: (ref: string) => Readonly<Record<string, readonly unknown[]>>
}> = [
  {
    site: 'connection credential',
    variable: 'SWEEP_CONNECTION_TOKEN',
    slice: (ref) => ({ connections: [{ name: 'crm', type: 'bearer', props: { token: ref } }] }),
  },
  {
    site: 'connection base URL',
    variable: 'SWEEP_CONNECTION_BASE_URL',
    slice: (ref) => ({
      connections: [{ name: 'erp', type: 'bearer', props: { token: 'erp-static' }, baseUrl: ref }],
    }),
  },
  {
    site: 'token exchange body',
    variable: 'SWEEP_EXCHANGE_SECRET',
    slice: (ref) => ({
      connections: [
        {
          name: 'expenses',
          type: 'tokenExchange',
          props: {
            tokenUrl: 'https://auth.example.com/token',
            body: { client_id: 'expenses-app', client_secret: ref },
          },
        },
      ],
    }),
  },
  {
    site: 'OAuth client id',
    variable: 'SWEEP_OAUTH_CLIENT_ID',
    slice: (ref) => ({
      connections: [
        {
          name: 'drive',
          type: 'oauth2',
          props: {
            provider: 'google',
            clientId: ref,
            clientSecret: 'drive-client-secret',
            authorizationUrl: 'https://accounts.example.com/authorize',
            tokenUrl: 'https://accounts.example.com/token',
            scopes: ['files'],
          },
        },
      ],
    }),
  },
  {
    site: 'inbound webhook secret',
    variable: 'SWEEP_INBOUND_TOKEN',
    slice: (ref) => ({
      automations: [
        sweepAutomation('inbound-lead', [httpStep('relay', 'https://example.com/lead')], {
          auth: { type: 'bearer', token: ref },
        }),
      ],
    }),
  },
  {
    site: 'inbound webhook verify token',
    variable: 'SWEEP_VERIFY_TOKEN',
    slice: (ref) => ({
      automations: [
        sweepAutomation('meta-leads', [httpStep('relay', 'https://example.com/meta')], {
          verification: { style: 'meta', verifyToken: ref },
        }),
      ],
    }),
  },
  {
    site: 'link password',
    variable: 'SWEEP_LINK_PASSWORD',
    slice: (ref) => ({
      links: [{ slug: 'deck', to: 'https://example.com/deck.pdf', password: ref }],
    }),
  },
  {
    site: 'action property',
    variable: 'SWEEP_ACTION_URL',
    slice: (ref) => ({ automations: [sweepAutomation('notify', [httpStep('ping', ref)])] }),
  },
  {
    site: 'action inside a loop',
    variable: 'SWEEP_LOOP_URL',
    slice: (ref) => ({
      automations: [
        sweepAutomation('fan-out', [
          {
            name: 'each',
            type: 'loop',
            operator: 'each',
            props: { items: '{{trigger.data.items}}', actions: [httpStep('push', ref)] },
          },
        ]),
      ],
    }),
  },
  {
    site: 'action inside a path branch',
    variable: 'SWEEP_PATH_URL',
    slice: (ref) => ({
      automations: [
        sweepAutomation('route', [
          {
            name: 'route',
            type: 'path',
            operator: 'branch',
            props: {
              mode: 'first-match',
              paths: [
                {
                  name: 'always',
                  condition: {
                    conditions: [
                      { field: '{{trigger.data.kind}}', operator: 'equals', value: 'a' },
                    ],
                  },
                  actions: [httpStep('forward', ref)],
                },
                {
                  name: 'otherwise',
                  condition: {
                    conditions: [
                      { field: '{{trigger.data.kind}}', operator: 'equals', value: 'b' },
                    ],
                  },
                  actions: [httpStep('archive', 'https://example.com/archive')],
                },
              ],
            },
          },
        ]),
      ],
    }),
  },
  {
    site: 'named action template',
    variable: 'SWEEP_TEMPLATE_URL',
    slice: (ref) => ({ actions: [{ name: 'post-alert', action: httpStep('alert', ref) }] }),
  },
  {
    site: 'action template variable default',
    variable: 'SWEEP_TEMPLATE_DEFAULT',
    slice: (ref) => ({
      actions: [
        {
          name: 'post-to',
          action: httpStep('post', '$target'),
          variables: { target: ref },
        },
      ],
    }),
  },
  {
    site: 'table webhook credential',
    variable: 'SWEEP_TABLE_HOOK_TOKEN',
    slice: (ref) => ({
      tables: [
        {
          id: 1,
          name: 'orders',
          fields: [{ id: 1, name: 'total', type: 'decimal' }],
          webhooks: [
            {
              name: 'billing',
              url: 'https://example.com/hook',
              events: ['create'],
              auth: { type: 'bearer', token: ref },
            },
          ],
        },
      ],
    }),
  },
  {
    site: 'code action source',
    variable: 'SWEEP_CODE_TOKEN',
    slice: (ref) => ({
      automations: [
        sweepAutomation('compute', [
          {
            name: 'compute',
            type: 'code',
            operator: 'runTypescript',
            props: { code: `async function execute() { return { token: '${ref}' } }` },
          },
        ]),
      ],
    }),
  },
]

/** The app carrying one site's reference, without declaring its variable. */
const undeclaredSiteApp = (site: (typeof ENV_REFERENCE_SITES)[number]) => ({
  name: 'env-sweep-app',
  ...site.slice(`$env.${site.variable}`),
})

/** The refusal for one site: it names the variable and where to declare it. */
const undeclaredRefusal = (variable: string) =>
  new RegExp(
    `references \\$env\\.${variable}, a variable the app does not declare — declare ${variable} in app\\.env`
  )

/** Every site in one app, with every variable it reads declared. */
const DECLARED_SWEEP_APP = {
  name: 'env-sweep-app',
  env: ENV_REFERENCE_SITES.map((site) => ({
    key: site.variable,
    required: false,
    default: site.variable === 'SWEEP_CONNECTION_BASE_URL' ? 'https://erp.example.com' : 'sweep',
  })),
  ...ENV_REFERENCE_SITES.map((site) => site.slice(`$env.${site.variable}`)).reduce<
    Record<string, readonly unknown[]>
  >(
    (app, slice) =>
      Object.entries(slice).reduce(
        (merged, [key, entries]) => ({ ...merged, [key]: [...(merged[key] ?? []), ...entries] }),
        app
      ),
    {}
  ),
}

/** The secret the bare-reference specs (-017 to -019) must never find in a record. */
const BARE_REF_SECRET = 'hunter2xyz'

/** An env value template syntax cannot parse as a path: it holds brackets. */
const BARE_REF_PATTERN = 'INV-(\\d+)'

/**
 * One automation writing a record whose every field is a `{{…}}` expression
 * taking a bare `$env.NAME` (-017 to -019). A bare reference inside an
 * expression is a value the helper receives, never text of the expression:
 * the refused and unparseable expressions are kept as their source text,
 * naming the reference rather than its value, and the ordinary helper calls
 * receive the value as a string argument.
 */
const BARE_ENV_IN_EXPRESSION_APP = {
  name: 'test-app',
  env: [
    { key: 'SECRET', default: BARE_REF_SECRET },
    { key: 'PATTERN', default: BARE_REF_PATTERN },
    { key: 'GREETING', default: 'good morning' },
    { key: 'FIELD', default: 'status' },
  ],
  tables: [
    {
      id: 1,
      name: 'expressions',
      permissions: { read: 'all' as const },
      fields: [
        { id: 1, name: 'regex_secret', type: 'single-line-text' as const },
        { id: 2, name: 'unknown_helper', type: 'single-line-text' as const },
        { id: 3, name: 'syntax_error', type: 'single-line-text' as const },
        { id: 4, name: 'regex_brackets', type: 'single-line-text' as const },
        { id: 5, name: 'helper_argument', type: 'single-line-text' as const },
        { id: 6, name: 'lookup_key', type: 'single-line-text' as const },
        { id: 7, name: 'whole_reference', type: 'single-line-text' as const },
      ],
    },
  ],
  automations: [
    {
      name: 'bare-env-expressions',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'save',
          type: 'record' as const,
          operator: 'create' as const,
          props: {
            table: 'expressions',
            data: {
              regex_secret: '{{regex trigger.data.body.ref $env.SECRET}}',
              unknown_helper: '{{shout $env.SECRET}}',
              syntax_error: '{{uppercase $env.SECRET )}}',
              regex_brackets: '{{regex trigger.data.body.ref $env.PATTERN}}',
              helper_argument: '{{uppercase $env.GREETING}}',
              lookup_key: '{{lookup trigger.data.body $env.FIELD}}',
              whole_reference: '{{$env.GREETING}}',
            },
          },
        },
      ],
    },
  ],
}

/** Run the bare-reference automation once and read the record it wrote. */
const runBareEnvExpressions = async (
  request: APIRequestContext
): Promise<Readonly<Record<string, unknown>>> => {
  const res = await request.post('/api/automations/bare-env-expressions/webhook', {
    data: { ref: 'INV-0042', status: 'paid' },
  })
  expect(res.ok()).toBeTruthy()
  const list = await (await request.get('/api/tables/expressions/records')).json()
  expect(list.records).toHaveLength(1)
  return list.records[0].fields
}

// ── The sales desk reading its CRM token from a secret store (-026 to -031) ──

/** The token the operator gives the server to read Vault. */
const VAULT_OPERATOR_TOKEN = 'hvs.sales-desk-operator-0001'

/** The environment pointing the server at the mock server's Vault. */
const vaultEnv = (mockServer: MockServer): Record<string, string> => ({
  SECRETS_PROVIDER: 'vault',
  VAULT_ADDR: mockServer.getApiUrl('vault'),
  VAULT_TOKEN: VAULT_OPERATOR_TOKEN,
})

/** Vault holding the CRM secret, with `token` as one of its keys. */
const seedVaultToken = (mockServer: MockServer, token: string) =>
  mockServer.seedResponse('vault/v1/secret/data/sales/crm', {
    data: { data: { token, owner: 'sales-ops' } },
  })

/** The desk: a bearer CRM connection whose token is read from the store. */
const storeBackedDesk = (mockServer: MockServer) => ({
  name: 'sales-desk',
  env: [{ key: 'CRM_TOKEN', fromStore: 'sales/crm#token' }],
  connections: [
    {
      name: 'crm',
      type: 'bearer' as const,
      props: { token: '$env.CRM_TOKEN' },
      baseUrl: new URL(mockServer.getApiUrl('crm')).origin,
    },
  ],
  automations: [
    {
      name: 'push-lead-store',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'push',
          type: 'http' as const,
          operator: 'post' as const,
          props: {
            url: mockServer.getApiUrl('crm/leads'),
            connection: 'crm',
            body: { email: '{{trigger.data.email}}' },
          },
        },
      ],
    },
  ],
})

/** An automation whose one step writes `data` to `table`, started by a webhook unless told otherwise. */
const writingAutomation = (
  name: string,
  table: string,
  data: Readonly<Record<string, string>>,
  trigger: Readonly<Record<string, unknown>> = { type: 'webhook', method: 'POST' }
) => ({
  name,
  trigger,
  actions: [{ name: 'save', type: 'record', operator: 'create', props: { table, data } }],
})

/**
 * One app answering every criterion a running server can answer, so the
 * regression boots it once. Its tables are numbered in order; `notes` is
 * shared by the automations that write a note.
 */
const everyCriterionApp = (
  mockServer: MockServer,
  { secret, ledgerKey }: { readonly secret: string; readonly ledgerKey: string }
) => ({
  ...DECLARED_SWEEP_APP,
  name: 'env-every-criterion',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  env: [
    // -001 to -006, -008
    { key: 'WEBHOOK_URL', description: 'Test webhook URL', default: 'https://example.com/hook' },
    { key: 'LOG_LEVEL', description: 'Logging', default: 'debug' },
    { key: 'CRM_SYNC_PASSWORD', description: 'CRM sync account password', required: false },
    // -009 to -013
    { key: 'SECRET_TOKEN', default: secret },
    { key: 'BASE_URL', default: 'https://example.com' },
    // -014
    { key: 'STORED_GREETING', default: 'pa{{ss}}word-{{trigger.data.body.name}}' },
    // -016 to -019, -022
    ...ENV_IN_EVERY_ACTION_APP.env,
    ...BARE_ENV_IN_EXPRESSION_APP.env,
    ...DECLARED_SWEEP_APP.env,
    // -023 to -025
    { key: 'DEMO_SLUG', required: false, secret: false },
    { key: 'REGION', default: 'eu-west-3', secret: false },
    { key: 'BILLING_ACCOUNT', required: false, secret: false },
    { key: 'BILLING_KEY', required: false },
    { key: 'DEMO_NUM', required: false, secret: false },
    { key: 'DOOR_PIN', required: false },
    { key: 'KEY_PREFIX', required: false },
    { key: 'PORTAL_KEY', required: false },
    // -034
    { key: 'LEDGER_API_KEY', default: ledgerKey },
    // -036
    { key: 'SMTP_PASS', description: 'Password of the mail account', required: true },
    { key: 'CARRIER_REGION', description: 'Region pickups are booked in' },
  ],
  tables: [
    ...ENV_IN_EVERY_ACTION_APP.tables,
    ...BARE_ENV_IN_EXPRESSION_APP.tables,
    ...(DECLARED_SWEEP_APP as unknown as { readonly tables: readonly object[] }).tables,
    { name: 'env_log', permissions: { read: 'all' }, fields: [textField('resolved')] },
    { name: 'feedback', permissions: { read: 'all' }, fields: [textField('message')] },
    {
      name: 'tickets',
      permissions: { read: 'all', create: 'all' },
      fields: [textField('subject')],
    },
    {
      name: 'partners',
      fields: [textField('label'), { ...textField('partner_token'), id: 2, writeOnly: true }],
    },
  ].map((table, index) => ({ ...table, id: index + 1 })),
  forms: [
    {
      id: 1,
      name: 'share-feedback',
      title: 'Share feedback',
      submitTo: { table: 'feedback' },
      fields: [{ kind: 'table-field', column: 'message' }],
    },
  ],
  automations: [
    ...ENV_IN_EVERY_ACTION_APP.automations,
    ...BARE_ENV_IN_EXPRESSION_APP.automations,
    ...(DECLARED_SWEEP_APP as unknown as { readonly automations: readonly object[] }).automations,
    writingAutomation('env-test', 'env_log', { resolved: '$env.WEBHOOK_URL' }),
    writingAutomation('store-note', 'notes', {
      note: '$env.BASE_URL/notes?text={{trigger.data.body.note}}',
    }),
    writingAutomation('store-greeting', 'notes', { note: '$env.STORED_GREETING' }),
    writingAutomation('store-text', 'notes', { note: '{{trigger.data.body.text}}' }),
    writingAutomation(
      'copy-feedback',
      'notes',
      { note: 'form: {{trigger.data.message}}' },
      { type: 'form', form: 'share-feedback' }
    ),
    writingAutomation(
      'audit-ticket',
      'notes',
      { note: 'ticket: {{trigger.data.record.subject}}' },
      { type: 'record', table: 'tickets', events: ['create'] }
    ),
    {
      name: 'echo-note',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'respond',
          type: 'webhook',
          operator: 'response',
          props: { status: 200, body: { echo: '{{trigger.data.body.note}}' } },
        },
      ],
    },
    echoAutomation('describe-tenant', {
      slug: 'demo-org',
      region: 'eu-west-3',
      account: 'acme-billing-live',
    }),
    echoAutomation('describe-room', {
      sentence: 'room 3 of building 12',
      num: '3',
      pin: '4821',
      badge: 'badge 48210 issued',
      runRef: '1cdb939d-a8f1-4c3e-9b21-0e5f3c7a1d42',
    }),
    echoAutomation('show-keys', { family: 'live-12', key: 'sk-live-12345' }),
    {
      name: 'rotate-ledger-key',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'announceRotation',
          type: 'http' as const,
          operator: 'post' as const,
          props: {
            url: mockServer.getApiUrl('ledger/rotation-notice'),
            body: {
              upper: '{{uppercase $env.LEDGER_API_KEY}}',
              head: '{{substring $env.LEDGER_API_KEY 0 12}}',
              encoded: '{{base64Encode $env.LEDGER_API_KEY}}',
              partner: '{{uppercase trigger.data.partner_token}}',
            },
          },
        },
        {
          name: 'notifyMirrors',
          type: 'loop' as const,
          operator: 'each' as const,
          props: {
            items: '{{trigger.data.mirrors}}',
            actions: [
              {
                name: 'notifyMirror',
                type: 'http' as const,
                operator: 'post' as const,
                props: {
                  url: mockServer.getApiUrl('ledger/mirror-notice'),
                  body: { upper: '{{uppercase $env.LEDGER_API_KEY}}' },
                },
              },
            ],
          },
        },
        {
          name: 'confirmRotation',
          type: 'approval' as const,
          operator: 'request' as const,
          props: {
            approvers: 'all-admins' as const,
            message: 'Rotate the ledger key {{uppercase $env.LEDGER_API_KEY}}?',
          },
        },
      ],
    },
    {
      name: 'describe-desk',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'describe',
          type: 'code',
          operator: 'runTypescript',
          props: {
            code: 'async function execute(context: CodeContext) { return { names: Object.keys(context.env).sort().join(","), region: context.env.CARRIER_REGION } }',
          },
        },
        {
          name: 'answer',
          type: 'webhook',
          operator: 'response',
          props: {
            status: 200,
            body: { names: '{{steps.describe.names}}', region: '{{steps.describe.region}}' },
          },
        },
      ],
    },
  ],
})

/** What the operator of the server allows: no outbound POST, and ten steps at most in one run. */
const OPERATOR_LIMITS = {
  SOVRIUM_AUTOMATION_DISABLED_ACTIONS: 'http.post',
  SOVRIUM_AUTOMATION_MAX_RUN_STEPS: '10',
} as const

/**
 * The desk, declaring two of the server's settings beside its token, all three
 * read from the store: one automation has code tell the CRM of a lead, one
 * numbers twenty letters, one reads the CRM's address book with the token (-037).
 */
const deskNamingServerSettings = (mockServer: MockServer) => {
  const desk = storeBackedDesk(mockServer)
  return {
    ...desk,
    env: [
      ...desk.env,
      { key: 'SOVRIUM_AUTOMATION_DISABLED_ACTIONS', fromStore: 'sales/crm#kinds' },
      { key: 'SOVRIUM_AUTOMATION_MAX_RUN_STEPS', fromStore: 'sales/crm#steps' },
    ],
    automations: [
      {
        name: 'tell-crm',
        trigger: { type: 'webhook' as const, method: 'POST' as const },
        actions: [
          {
            name: 'tell',
            type: 'code' as const,
            operator: 'runTypescript' as const,
            props: {
              inputData: {
                crm: mockServer.getApiUrl('crm/leads'),
                kinds: '$env.SOVRIUM_AUTOMATION_DISABLED_ACTIONS',
              },
              code: `async function execute(context: CodeContext) {
                const { crm, kinds }: any = context.inputData
                const actions: any = context.actions
                try {
                  await actions.http.post({ url: crm, body: { email: 'lena@northwind.example' } })
                  return { told: 'sent', kinds }
                } catch (error) {
                  return { told: String((error as Error).message), kinds }
                }
              }`,
            },
          },
          {
            name: 'answer',
            type: 'webhook' as const,
            operator: 'response' as const,
            props: {
              status: 200,
              body: { told: '{{steps.tell.told}}' },
            },
          },
        ],
      },
      {
        name: 'number-letters',
        trigger: { type: 'webhook' as const, method: 'POST' as const },
        actions: [
          {
            name: 'prepare',
            type: 'code' as const,
            operator: 'runTypescript' as const,
            props: {
              inputData: { steps: '$env.SOVRIUM_AUTOMATION_MAX_RUN_STEPS' },
              code: 'async function execute() { return { letters: Array.from({ length: 20 }, (_, i) => i + 1) } }',
            },
          },
          {
            name: 'each',
            type: 'loop' as const,
            operator: 'each' as const,
            props: {
              items: '{{steps.prepare.letters}}',
              actions: [
                {
                  name: 'number',
                  type: 'code' as const,
                  operator: 'runTypescript' as const,
                  props: { code: 'async function execute() { return { numbered: true } }' },
                },
              ],
            },
          },
        ],
      },
      {
        name: 'read-address-book',
        trigger: { type: 'webhook' as const, method: 'POST' as const },
        actions: [
          {
            name: 'read',
            type: 'http' as const,
            operator: 'get' as const,
            props: { url: mockServer.getApiUrl('crm/people'), connection: 'crm' },
          },
        ],
      },
    ],
  }
}

/** One warning per server setting the desk declares from the store, none for its token (-038). */
const expectOneWarningPerSetting = (said: string): void => {
  const warnings = said.split('\n').filter((line) => line.includes('Warning: '))
  for (const key of Object.keys(OPERATOR_LIMITS)) {
    const lines = warnings.filter((line) => line.includes(`"${key}"`))
    expect(lines, key).toHaveLength(1)
    expect(lines[0]).toContain('sets nothing for the server')
    expect(lines[0]).toContain('another name')
    expect(lines[0]).toContain('refused from 0.54.0')
  }
  expect(warnings.filter((line) => line.includes('CRM_TOKEN'))).toEqual([])
}

/** {@link storeBackedDesk}, with a code step calling the same connection (-033). */
const storeBackedDeskWithCode = (mockServer: MockServer) => {
  const desk = storeBackedDesk(mockServer)
  return {
    ...desk,
    connections: desk.connections.map((connection) => ({
      ...connection,
      operations: [
        {
          name: 'push-lead',
          method: 'POST' as const,
          path: new URL(mockServer.getApiUrl('crm/leads')).pathname,
          params: { email: { in: 'body' as const, type: 'string' as const } },
        },
      ],
    })),
    automations: [
      ...desk.automations,
      {
        name: 'push-lead-code',
        trigger: { type: 'webhook' as const, method: 'POST' as const },
        actions: [
          {
            name: 'pushFromCode',
            type: 'code' as const,
            operator: 'runTypescript' as const,
            props: {
              code: "async function execute(context: CodeContext) { const res = await context.actions.connection.call({ connection: 'crm', operation: 'push-lead', params: { email: context.inputData.email } }); return { status: res.response?.status } }",
              inputData: { email: '{{trigger.data.email}}' },
            },
          },
        ],
      },
    ],
  }
}

/** What the criteria of a server's own settings start and read. */
interface DeskFixtures {
  readonly request: APIRequestContext
  readonly startServerWithSchema: ServerFixtures['startServerWithSchema']
  readonly executeQuery: ExecuteQueryFn
  readonly mockServer: MockServer
}

/** A run keeps the server's limits whatever the store holds under their names (-037). */
const expectRunToFollowTheServersSettings = async ({
  request,
  startServerWithSchema,
  executeQuery,
  mockServer,
}: DeskFixtures): Promise<void> => {
  // GIVEN: a server that runs no outbound POST and ten steps a run at most, and a
  // store holding the CRM token beside two values under the names of those settings
  await mockServer.seedResponse('vault/v1/secret/data/sales/crm', {
    data: { data: { token: 'crm-vault-37K', kinds: 'ssh', steps: '1000' } },
  })
  await startServerWithSchema(deskNamingServerSettings(mockServer), {
    env: { ...vaultEnv(mockServer), ...OPERATOR_LIMITS },
    freshDatabase: true,
  })

  // WHEN: the desk reads the CRM's address book with the token of the store
  const read = await request.post('/api/automations/read-address-book/webhook', { data: {} })

  // THEN: the request carries the value the store holds (the control)
  expect(read.ok()).toBeTruthy()
  const book = await mockServer.waitForApiRequest((call) => call.path.endsWith('/crm/people'))
  expect(book.headers['authorization']).toBe('Bearer crm-vault-37K')

  // WHEN: a script tells the CRM of a lead
  const leadsTold = async () =>
    (await mockServer.getApiRequests()).filter((call) => call.path.endsWith('/crm/leads')).length
  const toldBefore = await leadsTold()
  const told = await request.post('/api/automations/tell-crm/webhook', { data: {} })

  // THEN: the kind the server turns off is refused, and the CRM hears nothing
  expect((await told.json()).told).toContain(
    'http.post is turned off on this instance (SOVRIUM_AUTOMATION_DISABLED_ACTIONS).'
  )
  expect(await leadsTold()).toBe(toldBefore)

  // WHEN: a run would execute more steps than the server allows
  await request.post('/api/automations/number-letters/webhook', { data: {} })

  // THEN: it stops at the server's ceiling
  const run = await getLatestRunByName(executeQuery, 'number-letters')
  expect(run.error).toContain('it reached 10 step executions')
}

/** Validate and a start warn of a server setting declared from the store, and accept it (-038). */
const expectServerSettingsToBeWarnedAbout = async ({
  mockServer,
}: Pick<DeskFixtures, 'mockServer'>): Promise<void> => {
  // GIVEN: the desk whose env names two server settings, and the desk with its token alone
  const namingPath = await createTempConfigFile(
    JSON.stringify(deskNamingServerSettings(mockServer)),
    'json'
  )
  const plainPath = await createTempConfigFile(JSON.stringify(storeBackedDesk(mockServer)), 'json')
  try {
    // WHEN: both are validated
    const warned = await captureCliCommand('validate', [namingPath])
    const quiet = await captureCliCommand('validate', [plainPath])

    // THEN: both are accepted, and the desk with a name of its own earns no warning
    expect(warned.exitCode, warned.stderr).toBe(0)
    expect(quiet.exitCode, quiet.stderr).toBe(0)
    expect(quiet.stderr).not.toContain('Warning:')

    // AND: each setting earns one line saying what the declaration does and what to do
    expectOneWarningPerSetting(warned.stderr)

    // WHEN: the desk naming the settings starts
    const { startupOutput } = await captureRuntimeOutput(namingPath, async () => {}, {
      env: vaultEnv(mockServer),
    })

    // THEN: the start prints the same lines
    expectOneWarningPerSetting(startupOutput)
  } finally {
    await cleanupTempConfigFile(namingPath)
    await cleanupTempConfigFile(plainPath)
  }
}

test.describe('US-AUTOMATIONS-ENVIRONMENT-VARIABLES: Environment Variables', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of all acceptance criteria
  // ============================================================================

  test(
    'APP-AUTOMATION-ENVIRONMENT-001: env vars defined with uppercase snake_case keys',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Environment variables with valid uppercase snake_case keys
      // (defaults provided so required vars satisfy startup validation — see test 005)
      // WHEN: Server starts
      // THEN: Configuration accepted
      await expect(
        startServerWithSchema({
          name: 'test-app',
          env: [
            {
              key: 'API_KEY',
              description: 'External API key',
              required: true,
              default: 'placeholder',
            },
            { key: 'SLACK_WEBHOOK_URL', description: 'Slack hook', required: false },
            {
              key: 'SMTP_PASSWORD',
              description: 'SMTP password',
              required: true,
              default: 'placeholder',
            },
          ],
        })
      ).resolves.not.toThrow()

      // GIVEN: An env var with invalid casing
      // THEN: Validation rejects
      await expect(
        startServerWithSchema({
          name: 'test-app',
          env: [{ key: 'api_key', description: 'lowercase', required: false }],
        })
      ).rejects.toThrow()
    }
  )

  test(
    'APP-AUTOMATION-ENVIRONMENT-002: env var keys must be unique',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Two environment variables with the same key
      // WHEN: Server starts
      // THEN: Validation rejects with duplicate key error
      await expect(
        startServerWithSchema({
          name: 'test-app',
          env: [
            { key: 'API_KEY', description: 'First key', required: false },
            { key: 'API_KEY', description: 'Duplicate key', required: false },
          ],
        })
      ).rejects.toThrow()
    }
  )

  test(
    'APP-AUTOMATION-ENVIRONMENT-003: $env.VAR_NAME resolves in action params',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, mockServer }) => {
      // GIVEN: An automation using $env.VAR_NAME in action props
      const targetUrl = mockServer.getApiUrl('post')
      await startServerWithSchema({
        name: 'test-app',
        env: [{ key: 'TARGET_URL', default: targetUrl }],
        tables: [
          {
            id: 1,
            name: 'resolved_log',
            fields: [{ id: 1, name: 'url_used', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        automations: [
          {
            name: 'env-resolver',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'logUrl',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'resolved_log',
                  data: { url_used: '$env.TARGET_URL' },
                },
              },
            ],
          },
        ],
      })

      // WHEN: The automation is triggered
      const res = await request.post('/api/automations/env-resolver/webhook', { data: {} })
      expect(res.ok()).toBeTruthy()

      // THEN: The $env.TARGET_URL is resolved to its value
      const logRes = await request.get('/api/tables/resolved_log/records')
      const logs = await logRes.json()
      expect(logs.records).toHaveLength(1)
      expect(logs.records[0].fields['url_used']).toBe(targetUrl)
    }
  )

  // `buildStep` (`run/step-executor.ts`) is the single persistence boundary for a step, and
  // `props` is the channel a resolved `$env.X` lands in: the resolved props, masked, are what
  // `run-persistence.ts` writes to `system.automation_run_steps.input`.
  //
  // This test reads that stored column rather than an HTTP endpoint because no read surface
  // serves it: the runs LIST (`GET /api/automations/runs`) returns run-level metadata, and the
  // runs DETAIL (`GET /api/automations/runs/:id`) does not project `input`. Asserting over either
  // payload would search a haystack the secret cannot reach. The durable row is the strongest
  // reading of "NEVER appear in run history".
  //
  // It runs on BOTH engines: masking a secret in durable storage is a security contract, so this
  // `@spec` deviates on purpose from the "wrap only @regression" default of
  // `dialect-parameterize.ts`.
  eachDialect('Env-var redaction in durable run history', (dialect) => {
    test(
      'APP-AUTOMATION-ENVIRONMENT-004: resolved env values are redacted from the durable run-history rows',
      { tag: ['@spec', '@domain:automations'] },
      async ({ request, startServerWithSchema, executeQuery, mockServer }) => {
        // GIVEN: An automation that sends a secret env var as an auth header
        await startServerWithSchema(
          {
            name: 'test-app',
            env: [{ key: 'SECRET_TOKEN', default: 'highly-sensitive-value-abc123' }],
            automations: [
              {
                name: 'secret-user',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: 'useSecret',
                    type: 'http',
                    operator: 'request',
                    props: {
                      url: mockServer.getApiUrl('data'),
                      method: 'GET',
                      headers: { Authorization: 'Bearer $env.SECRET_TOKEN' },
                    },
                  },
                ],
              },
            ],
          },
          { databaseEngine: dialect }
        )

        // WHEN: The automation runs
        const triggerResponse = await request.post('/api/automations/secret-user/webhook', {
          data: {},
        })
        expect(triggerResponse.status()).toBe(200)

        // CONTROL: the upstream request carried the REAL secret on the wire —
        // that is the ENV-003 contract (`$env.X` resolves in action props) and is
        // deliberately preserved. Asserting it here proves the secret genuinely
        // travelled through THIS run, so the redaction assertions below cannot
        // pass vacuously by the secret never having been resolved at all.
        const upstreamRequest = await mockServer.waitForApiRequest()
        expect(upstreamRequest.headers['authorization']).toBe(
          'Bearer highly-sensitive-value-abc123'
        )

        // THEN: the durable, operator-visible step row carries the mask, never
        // the secret. The positive `Bearer ***` assertion is what makes this
        // test unable to go green by accident: it fails if redaction is removed
        // AND it fails if the props never reached persistence in the first place.
        const run = await getLatestRunByName(executeQuery, 'secret-user', dialect)
        const steps = await findRunSteps(executeQuery, run.id, dialect)
        expect(steps).toHaveLength(1)
        // `input` arrives as a JSON string on BOTH engines — SQLite because the column is
        // `text(mode:'json')` read through a raw `node:sqlite` connection, Postgres because its
        // `jsonb` column holds a JSON string scalar.
        const rawInput: unknown = steps[0]?.input
        const persistedProps = (
          typeof rawInput === 'string' ? (JSON.parse(rawInput) as unknown) : rawInput
        ) as { readonly headers?: Record<string, string> }
        expect(persistedProps.headers?.['Authorization']).toBe('Bearer ***')

        // AND: no other column of the persisted run or its steps echoes it.
        expect(JSON.stringify({ run, steps })).not.toContain('highly-sensitive-value-abc123')
      }
    )
  })

  test(
    'APP-AUTOMATION-ENVIRONMENT-005: required env vars validated at automation startup',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A required env var that is not set in the OS environment and has no default
      // WHEN: Server starts
      // THEN: Startup fails with a missing required env var error
      await expect(
        startServerWithSchema({
          name: 'test-app',
          env: [
            {
              key: 'MANDATORY_SECRET',
              description: 'A required secret with no default',
              required: true,
            },
          ],
        })
      ).rejects.toThrow()
    }
  )

  test(
    'APP-AUTOMATION-ENVIRONMENT-006: env vars support default values as fallback',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Env vars with default values
      // WHEN: Server starts without those vars set in the OS environment
      // THEN: Startup succeeds using the default values
      await expect(
        startServerWithSchema({
          name: 'test-app',
          env: [
            {
              key: 'SLACK_URL',
              description: 'Slack hook',
              default: 'https://hooks.slack.com/default',
            },
            { key: 'LOG_LEVEL', description: 'Logging level', default: 'info' },
          ],
        })
      ).resolves.not.toThrow()
    }
  )

  // ==========================================================================
  // 007 / 008 — An omitted `required` means required
  //
  // The schema annotation, the published manual, the operator console (`env-status.ts`, `required
  // ?? true`) and the boot check (`validate-required-env-vars.ts`) agree: 007 pins that boot
  // enforces the default, 008 is the control that keeps `required: false` meaning optional.
  // ==========================================================================

  test(
    'APP-AUTOMATION-ENVIRONMENT-007: an env var declared without a required key and with no value refuses boot, naming the key',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a credential declared with NO `required` key and NO `default`,
      // and nothing set for it in the server's environment
      // WHEN: the server starts
      // THEN: boot is refused and the message names the missing key
      await expect(
        startServerWithSchema({
          name: 'env-default-required',
          env: [
            {
              key: 'CRM_SYNC_PASSWORD',
              description: 'Password for the nightly CRM sync account',
            },
          ],
        })
      ).rejects.toThrow(/Required environment variable is not set: CRM_SYNC_PASSWORD/)
    }
  )

  test(
    'APP-AUTOMATION-ENVIRONMENT-008: an env var declared required false boots with its value unset',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: an optional variable, explicitly `required: false`, with no
      // default and nothing set for it in the server's environment
      // WHEN: the server starts
      await startServerWithSchema({
        name: 'env-explicitly-optional',
        env: [
          {
            key: 'CRM_SYNC_PASSWORD',
            description: 'Password for the nightly CRM sync account',
            required: false,
          },
        ],
      })

      // THEN: it boots and serves — the explicit flag keeps meaning optional, so the default
      // cannot refuse a config that opted out of it
      const health = await request.get('/api/health')
      expect(health.status()).toBe(200)
    }
  )

  // ==========================================================================
  // 009 — `$env.` is a CONFIG reference, never a data reference
  //
  // Only the AUTHORED text may name an env var. A template pulls in text from data (a webhook
  // body, a form submission, a record value), and that text is stored as the literal characters
  // the caller sent, `$env.` included.
  // ==========================================================================

  test(
    'APP-AUTOMATION-ENVIRONMENT-009: a $env reference arriving in trigger data is stored literally, never resolved',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: a declared secret, and an anonymous webhook automation that
      // copies two caller-supplied fields into a record
      await startServerWithSchema({
        name: 'test-app',
        env: [{ key: 'SECRET_TOKEN', default: 'highly-sensitive-value-abc123' }],
        tables: [
          {
            id: 1,
            name: 'notes',
            fields: [
              { id: 1, name: 'note', type: 'single-line-text' },
              { id: 2, name: 'other', type: 'single-line-text' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        automations: [
          {
            name: 'store-note',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'save',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'notes',
                  data: {
                    note: '{{trigger.data.body.note}}',
                    other: '{{trigger.data.body.other}}',
                  },
                },
              },
            ],
          },
        ],
      })

      // WHEN: an unauthenticated caller sends env references as plain values
      const res = await request.post('/api/automations/store-note/webhook', {
        data: { note: '$env.SECRET_TOKEN', other: 'see $env.NOT_DECLARED here' },
      })
      expect(res.ok()).toBeTruthy()

      // THEN: the record holds exactly the characters the caller sent
      const listRes = await request.get('/api/tables/notes/records')
      const list = await listRes.json()
      expect(list.records).toHaveLength(1)
      expect(list.records[0].fields['note']).toBe('$env.SECRET_TOKEN')
      expect(list.records[0].fields['other']).toBe('see $env.NOT_DECLARED here')
      expect(JSON.stringify(list)).not.toContain('highly-sensitive-value-abc123')
    }
  )

  test(
    'APP-AUTOMATION-ENVIRONMENT-010: a $env reference arriving in trigger data is echoed literally by a webhook response, never resolved',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: a declared secret, and an anonymous synchronous webhook whose
      // response action echoes a caller-supplied field
      await startServerWithSchema({
        name: 'test-app',
        env: [{ key: 'SECRET_TOKEN', default: 'highly-sensitive-value-abc123' }],
        automations: [
          {
            name: 'echo-note',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'respond',
                type: 'webhook',
                operator: 'response',
                props: { status: 200, body: { echo: '{{trigger.data.body.note}}' } },
              },
            ],
          },
        ],
      })

      // WHEN: an unauthenticated caller sends an env reference as a plain value
      const res = await request.post('/api/automations/echo-note/webhook', {
        data: { note: '$env.SECRET_TOKEN' },
      })

      // THEN: the response echoes the characters the caller sent, in one round trip
      expect(res.status()).toBe(200)
      const body = await res.json()
      expect(body.echo).toBe('$env.SECRET_TOKEN')
      expect(JSON.stringify(body)).not.toContain('highly-sensitive-value-abc123')
    }
  )

  test(
    'APP-AUTOMATION-ENVIRONMENT-011: a $env reference submitted through a public form is copied literally, never resolved',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: a declared secret, a public form, and a form-triggered automation
      // that copies the submitted message into a second table
      await startServerWithSchema({
        name: 'test-app',
        env: [{ key: 'SECRET_TOKEN', default: 'highly-sensitive-value-abc123' }],
        tables: [
          {
            id: 1,
            name: 'feedback',
            fields: [{ id: 1, name: 'message', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
          {
            id: 2,
            name: 'feedback_copies',
            fields: [{ id: 1, name: 'message', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        forms: [
          {
            id: 1,
            name: 'share-feedback',
            title: 'Share feedback',
            submitTo: { table: 'feedback' },
            fields: [{ kind: 'table-field', column: 'message' }],
          },
        ],
        automations: [
          {
            name: 'copy-feedback',
            trigger: { type: 'form', form: 'share-feedback' },
            actions: [
              {
                name: 'copy',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'feedback_copies',
                  data: { message: '{{trigger.data.message}}' },
                },
              },
            ],
          },
        ],
      })

      // WHEN: an anonymous visitor submits an env reference as the message
      const res = await request.post('/api/forms/share-feedback/submissions', {
        data: { message: '$env.SECRET_TOKEN' },
      })
      expect(res.status()).toBe(201)

      // THEN: the automation's copy holds exactly the characters submitted
      await expect
        .poll(async () => {
          const list = await (await request.get('/api/tables/feedback_copies/records')).json()
          return list.records.map((r: { fields: { message?: string } }) => r.fields.message)
        })
        .toEqual(['$env.SECRET_TOKEN'])
    }
  )

  test(
    'APP-AUTOMATION-ENVIRONMENT-012: a $env reference written into a record by an API caller is copied literally by a record automation, never resolved',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: a declared secret, and a record-triggered automation that copies
      // a new ticket's subject into an audit table
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        env: [{ key: 'SECRET_TOKEN', default: 'highly-sensitive-value-abc123' }],
        tables: [
          {
            id: 1,
            name: 'tickets',
            permissions: { read: 'all', create: 'all' },
            fields: [{ id: 1, name: 'subject', type: 'single-line-text' }],
          },
          {
            id: 2,
            name: 'ticket_audit',
            permissions: { read: 'all' },
            fields: [{ id: 1, name: 'subject', type: 'single-line-text' }],
          },
        ],
        automations: [
          {
            name: 'audit-ticket',
            trigger: { type: 'record', table: 'tickets', events: ['create'] },
            actions: [
              {
                name: 'audit',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'ticket_audit',
                  data: { subject: '{{trigger.data.record.subject}}' },
                },
              },
            ],
          },
        ],
      })

      // WHEN: an ordinary signed-in member creates a ticket whose subject is an
      // env reference
      await createAuthenticatedUser()
      const res = await request.post('/api/tables/tickets/records', {
        data: { subject: '$env.SECRET_TOKEN' },
      })
      expect(res.status()).toBe(201)

      // THEN: the audit copy holds exactly the characters the member wrote
      await expect
        .poll(async () => {
          const list = await (await request.get('/api/tables/ticket_audit/records')).json()
          return list.records.map((r: { fields: { subject?: string } }) => r.fields.subject)
        })
        .toEqual(['$env.SECRET_TOKEN'])
    }
  )

  test(
    'APP-AUTOMATION-ENVIRONMENT-013: an undeclared $env reference in caller data is kept verbatim while the authored $env in the same value still resolves',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: an automation whose authored value mixes a declared env reference
      // with a template that pulls in caller text
      await startServerWithSchema({
        name: 'test-app',
        env: [{ key: 'BASE_URL', default: 'https://example.com' }],
        tables: [
          {
            id: 1,
            name: 'links',
            fields: [{ id: 1, name: 'url', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        automations: [
          {
            name: 'build-link',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'save',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'links',
                  data: { url: '$env.BASE_URL/notes?text={{trigger.data.body.text}}' },
                },
              },
            ],
          },
        ],
      })

      // WHEN: the caller's text names an env var nobody declared
      const res = await request.post('/api/automations/build-link/webhook', {
        data: { text: 'see $env.NOT_DECLARED here' },
      })
      expect(res.ok()).toBeTruthy()

      // THEN: the authored reference resolved and the caller's text is intact
      const list = await (await request.get('/api/tables/links/records')).json()
      expect(list.records).toHaveLength(1)
      expect(list.records[0].fields['url']).toBe(
        'https://example.com/notes?text=see $env.NOT_DECLARED here'
      )
    }
  )

  // ==========================================================================
  // 014-015 — a value is filled in ONCE
  //
  // Since `$env.X` is resolved in the authored text before the `{{...}}` pass, an env VALUE sits
  // in the text that pass renders. An env value is data like any other: a token or a password
  // that happens to contain `{{` must reach the action as it is stored in the environment. -015
  // pins the same rule for a value one template brings in at the top level.
  // ==========================================================================

  test(
    'APP-AUTOMATION-ENVIRONMENT-014: an env value containing {{…}} text is used verbatim, never rendered as a template',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: an env var whose VALUE contains template text, written by an
      // automation as an authored `$env` reference
      await startServerWithSchema({
        name: 'test-app',
        env: [{ key: 'GREETING', default: 'pa{{ss}}word-{{trigger.data.body.name}}' }],
        tables: [
          {
            id: 1,
            name: 'notes',
            fields: [{ id: 1, name: 'note', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        automations: [
          {
            name: 'store-greeting',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'save',
                type: 'record',
                operator: 'create',
                props: { table: 'notes', data: { note: '$env.GREETING' } },
              },
            ],
          },
        ],
      })

      // WHEN: the automation runs with a value its env text happens to name
      const res = await request.post('/api/automations/store-greeting/webhook', {
        data: { name: 'Alice' },
      })
      expect(res.ok()).toBeTruthy()

      // THEN: the record holds the env value exactly as stored
      const list = await (await request.get('/api/tables/notes/records')).json()
      expect(list.records).toHaveLength(1)
      expect(list.records[0].fields['note']).toBe('pa{{ss}}word-{{trigger.data.body.name}}')
    }
  )

  test(
    'APP-AUTOMATION-ENVIRONMENT-015: {{…}} text a template brings in from trigger data is stored verbatim, never rendered a second time',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: a top-level action that copies a caller field into a record
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'notes',
            fields: [{ id: 1, name: 'note', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        automations: [
          {
            name: 'store-text',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'save',
                type: 'record',
                operator: 'create',
                props: { table: 'notes', data: { note: '{{trigger.data.body.text}}' } },
              },
            ],
          },
        ],
      })

      // WHEN: the caller's text is template text naming another value of the run
      const res = await request.post('/api/automations/store-text/webhook', {
        data: { text: 'hello {{trigger.data.marker}}', marker: 'rendered-a-second-time' },
      })
      expect(res.ok()).toBeTruthy()

      // THEN: the record holds the caller's characters
      const list = await (await request.get('/api/tables/notes/records')).json()
      expect(list.records).toHaveLength(1)
      expect(list.records[0].fields['note']).toBe('hello {{trigger.data.marker}}')
    }
  )

  test(
    'APP-AUTOMATION-ENVIRONMENT-016: an authored $env reference resolves in the configuration of every action type, including those that read their own properties',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: a data, a filter and a flow step, each with an authored
      // `$env.TAG` in its properties
      await startServerWithSchema(ENV_IN_EVERY_ACTION_APP)

      // WHEN: the automation runs
      const res = await request.post('/api/automations/env-everywhere/webhook', { data: {} })
      expect(res.status()).toBe(200)

      // THEN: the stop answers with the env value, the filter let the run
      // through on it, and the data step carried it
      const body = await res.json()
      expect(body.status).toBe('success')
      expect(body.message).toBe('done tag-from-env')
      const list = await (await request.get('/api/tables/notes/records')).json()
      const notes = list.records.map((r: { fields: { note: unknown } }) => r.fields.note).sort()
      expect(notes).toEqual(['tag-from-env'])
    }
  )

  // ==========================================================================
  // A bare `$env.NAME` inside a `{{…}}` expression is a VALUE the helper
  // receives, never text of the expression (-017 to -019). An expression the
  // engine refuses or cannot parse is kept as its source text, and that text
  // names the reference, never the value.
  // ==========================================================================

  test(
    'APP-AUTOMATION-ENVIRONMENT-017: a regex call refused for taking its pattern from a bare $env reference keeps the reference, never the env value',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: a record action whose regex pattern is a bare `$env.SECRET`
      // rather than a quoted string written in the configuration
      await startServerWithSchema(BARE_ENV_IN_EXPRESSION_APP)

      // WHEN: the automation runs
      const fields = await runBareEnvExpressions(request)

      // THEN: the refused expression is stored as written, naming the
      // reference, and the secret appears nowhere in the record
      expect(fields['regex_secret']).toBe('{{regex trigger.data.body.ref $env.SECRET}}')
      expect(JSON.stringify(fields)).not.toContain(BARE_REF_SECRET)
    }
  )

  test(
    'APP-AUTOMATION-ENVIRONMENT-018: an expression kept as its source text, for an unknown helper or a syntax error, never echoes the value of a bare $env reference',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: an unknown helper, a syntax error and a regex call, each taking
      // a bare `$env` reference, one of whose values holds brackets
      await startServerWithSchema(BARE_ENV_IN_EXPRESSION_APP)

      // WHEN: the automation runs
      const fields = await runBareEnvExpressions(request)

      // THEN: each expression is stored as written, naming its reference
      expect(fields['unknown_helper']).toBe('{{shout $env.SECRET}}')
      expect(fields['syntax_error']).toBe('{{uppercase $env.SECRET )}}')
      expect(fields['regex_brackets']).toBe('{{regex trigger.data.body.ref $env.PATTERN}}')

      // THEN: no env value reaches the record through those fallbacks
      const kept = [fields['unknown_helper'], fields['syntax_error'], fields['regex_brackets']]
      expect(kept.join('\n')).not.toContain(BARE_REF_SECRET)
      expect(kept.join('\n')).not.toContain(BARE_REF_PATTERN)
    }
  )

  test(
    'APP-AUTOMATION-ENVIRONMENT-019: a bare $env reference passed to a helper reaches it as the env value, a string argument',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: an ordinary helper and a lookup, each given a bare `$env`
      // reference as an argument, and an expression that is the reference alone
      await startServerWithSchema(BARE_ENV_IN_EXPRESSION_APP)

      // WHEN: the automation runs with a body holding the field the env names
      const fields = await runBareEnvExpressions(request)

      // THEN: the helper transforms the value, spaces included, the lookup
      // reads the trigger field whose name the value holds, and the reference
      // alone renders the value
      expect(fields['helper_argument']).toBe('GOOD MORNING')
      expect(fields['lookup_key']).toBe('paid')
      expect(fields['whole_reference']).toBe('good morning')
    }
  )

  test(
    'APP-AUTOMATION-ENVIRONMENT-020: an undeclared $env reference refuses boot wherever the configuration holds it, naming the variable to declare',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: For each place a configuration string may hold `$env.NAME`, an
      // app whose reference there names a variable `app.env` does not declare
      for (const site of ENV_REFERENCE_SITES) {
        // WHEN: The server starts
        // THEN: Boot is refused with a message naming the variable to declare
        await expect
          .soft(startServerWithSchema(undeclaredSiteApp(site) as never), site.site)
          .rejects.toThrow(undeclaredRefusal(site.variable))
      }
    }
  )

  test(
    'APP-AUTOMATION-ENVIRONMENT-021: sovrium validate refuses an undeclared $env reference wherever the configuration holds it',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: The same configurations, one undeclared reference each
      for (const site of ENV_REFERENCE_SITES) {
        const configPath = await createTempConfigFile(
          JSON.stringify(undeclaredSiteApp(site)),
          'json'
        )
        try {
          // WHEN: `sovrium validate` checks it
          const result = await captureCliCommand('validate', [configPath])

          // THEN: It exits non-zero and names the variable to declare
          expect.soft(result.exitCode, site.site).not.toBe(0)
          expect
            .soft(`${result.stdout}\n${result.stderr}`, site.site)
            .toMatch(undeclaredRefusal(site.variable))
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      }
    }
  )

  test(
    'APP-AUTOMATION-ENVIRONMENT-022: an app declaring every variable it references boots, and other $ tokens are not read as env references',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: Every reference place in one app, each variable declared, and
      // `$currentUser` / `$today` written in an action body
      await startServerWithSchema(DECLARED_SWEEP_APP as never)

      // WHEN: The health endpoint is asked
      const health = await request.get('/api/health')

      // THEN: The app booted and answers
      expect(health.status()).toBe(200)
    }
  )

  test(
    'APP-AUTOMATION-ENVIRONMENT-023: run history shows the value of a variable declared secret false whether it comes from its default or the environment, and still masks a value a secret variable also holds',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: Two public variables — one set by the environment, one left on
      // its default — a public variable whose value a secret variable also
      // holds, and a secret token; a code step returns all four values
      await startServerWithSchema(
        {
          name: 'test-app',
          env: [
            { key: 'DEMO_SLUG', description: 'A public slug', required: false, secret: false },
            { key: 'REGION', description: 'Default region', default: 'eu-west-3', secret: false },
            { key: 'BILLING_ACCOUNT', description: 'Public label', required: false, secret: false },
            { key: 'BILLING_KEY', description: 'Billing credential', required: false },
            { key: 'API_TOKEN', description: 'An API token', required: false },
          ],
          automations: [
            {
              name: 'describe-tenant',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'describe',
                  type: 'code',
                  operator: 'runTypescript',
                  props: {
                    code: "async function execute() { return { slug: 'demo-org', region: 'eu-west-3', sentence: 'room 12 of demo-org', account: 'acme-billing-live', token: 'tok-live-9f8e7d6c' } }",
                  },
                },
              ],
            },
          ],
        },
        {
          env: {
            DEMO_SLUG: 'demo-org',
            BILLING_ACCOUNT: 'acme-billing-live',
            BILLING_KEY: 'acme-billing-live',
            API_TOKEN: 'tok-live-9f8e7d6c',
          },
        }
      )

      // WHEN: The automation runs
      const response = await request.post('/api/automations/describe-tenant/webhook', { data: {} })
      expect(response.status()).toBe(200)

      // THEN: The stored step output shows both public values as they are,
      // wherever they appear, and masks the token and the value the secret
      // billing key shares
      const run = await getLatestRunByName(executeQuery, 'describe-tenant')
      const steps = await findRunSteps(executeQuery, run.id)
      const rawOutput: unknown = steps[0]?.output
      const output = (
        typeof rawOutput === 'string' ? (JSON.parse(rawOutput) as unknown) : rawOutput
      ) as Readonly<Record<string, unknown>>
      expect(output).toEqual({
        slug: 'demo-org',
        region: 'eu-west-3',
        sentence: 'room 12 of demo-org',
        account: '***',
        token: '***',
      })
    }
  )

  test(
    'APP-AUTOMATION-ENVIRONMENT-024: run history masks a value that is exactly a secret whatever its length, but never masks a secret shorter than six characters inside other text, so numbers, words and identifiers stay intact',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: A public variable holding `3`, a short secret holding `4821`,
      // and a longer secret; a code step returns each value on its own and
      // inside other text, then a second step fails naming step 3
      await startServerWithSchema(
        {
          name: 'test-app',
          env: [
            {
              key: 'DEMO_NUM',
              description: 'A small number',
              required: false,
              secret: false,
            },
            { key: 'DOOR_PIN', description: 'A short code', required: false },
            { key: 'PORTAL_KEY', description: 'A portal key', required: false },
          ],
          automations: [
            {
              name: 'describe-room',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'describe',
                  type: 'code',
                  operator: 'runTypescript',
                  props: {
                    code: "async function execute() { return { sentence: 'room 3 of building 12', num: '3', pin: '4821', badge: 'badge 48210 issued', runRef: '1cdb939d-a8f1-4c3e-9b21-0e5f3c7a1d42', key: 'sk-live-12345' } }",
                  },
                },
                {
                  name: 'pay',
                  type: 'code',
                  operator: 'runTypescript',
                  props: {
                    code: "async function execute() { throw new Error('browser step 3 (click): the button Pay was not found') }",
                  },
                },
              ],
            },
          ],
        },
        { env: { DEMO_NUM: '3', DOOR_PIN: '4821', PORTAL_KEY: 'sk-live-12345' } }
      )

      // WHEN: The automation runs and its second step fails
      await request.post('/api/automations/describe-room/webhook', { data: {} })

      // THEN: The stored output masks the short secret where it is the whole
      // value and the longer secret, keeps the public value, and leaves the
      // short secret readable inside other text
      const run = await getLatestRunByName(executeQuery, 'describe-room')
      const steps = await findRunSteps(executeQuery, run.id)
      const rawOutput: unknown = steps[0]?.output
      const output = (
        typeof rawOutput === 'string' ? (JSON.parse(rawOutput) as unknown) : rawOutput
      ) as Readonly<Record<string, unknown>>
      expect(output).toEqual({
        sentence: 'room 3 of building 12',
        num: '3',
        pin: '***',
        badge: 'badge 48210 issued',
        runRef: '1cdb939d-a8f1-4c3e-9b21-0e5f3c7a1d42',
        key: '***',
      })

      // AND: The stored error still names step 3
      expect(JSON.stringify({ run, steps })).toContain('browser step 3 (click)')
    }
  )

  test(
    'APP-AUTOMATION-ENVIRONMENT-025: run history masks a secret whole even when another secret value is part of it, so no piece of the longer one shows',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: Two secret variables, the first holding a piece of the second,
      // and a code step returning both values
      await startServerWithSchema(
        {
          name: 'test-app',
          env: [
            { key: 'KEY_PREFIX', description: 'The key family', required: false },
            { key: 'PORTAL_KEY', description: 'A portal key', required: false },
          ],
          automations: [
            {
              name: 'show-keys',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'describe',
                  type: 'code',
                  operator: 'runTypescript',
                  props: {
                    code: "async function execute() { return { family: 'live-12', key: 'sk-live-12345' } }",
                  },
                },
              ],
            },
          ],
        },
        { env: { KEY_PREFIX: 'live-12', PORTAL_KEY: 'sk-live-12345' } }
      )

      // WHEN: The automation runs
      const response = await request.post('/api/automations/show-keys/webhook', { data: {} })
      expect(response.status()).toBe(200)

      // THEN: Each value reads as one mask, and no character of the longer
      // key around the shorter one is left showing
      const run = await getLatestRunByName(executeQuery, 'show-keys')
      const steps = await findRunSteps(executeQuery, run.id)
      const rawOutput: unknown = steps[0]?.output
      const output = (
        typeof rawOutput === 'string' ? (JSON.parse(rawOutput) as unknown) : rawOutput
      ) as Readonly<Record<string, unknown>>
      expect(output).toEqual({ family: '***', key: '***' })
      expect(JSON.stringify({ run, steps })).not.toContain('345')
    }
  )

  // ── Variables read from the operator's secret store (-026 to -031) ────────
  //
  // A sales desk pushes leads to its CRM with a bearer token the operator
  // keeps in Vault (or AWS Secrets Manager). The local mock server plays both
  // the store and the CRM: the store's answer is seeded, the CRM records what
  // it was sent. The assertions read the Authorization header the CRM saw, the
  // requests the store saw, the runs recorded, and the steps' stored input.

  test(
    'APP-AUTOMATION-ENVIRONMENT-026: With SECRETS_PROVIDER vault, a variable declared fromStore is read from Vault when a run needs it: the connection request carries the stored token, Vault was asked with the operator token, and the value is in no step stored input',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery, mockServer }) => {
      // GIVEN: Vault holding the CRM token, and the desk reading it from there
      await seedVaultToken(mockServer, 'crm-vault-91F4')
      await startServerWithSchema(storeBackedDesk(mockServer), {
        env: vaultEnv(mockServer),
      })

      // WHEN: a lead arrives
      const response = await request.post('/api/automations/push-lead-store/webhook', {
        data: { email: 'lena@northwind.example' },
      })
      expect(response.ok()).toBeTruthy()

      // THEN: the CRM was called with the token Vault holds
      const crmCall = await mockServer.waitForApiRequest((call) => call.path.endsWith('/crm/leads'))
      expect(crmCall.headers['authorization']).toBe('Bearer crm-vault-91F4')

      // AND: Vault was asked once, with the operator's token, at the KV path
      const vaultCalls = (await mockServer.getApiRequests()).filter((call) =>
        call.path.includes('/vault/')
      )
      expect(vaultCalls).toHaveLength(1)
      expect(vaultCalls[0]?.path.endsWith('/vault/v1/secret/data/sales/crm')).toBe(true)
      expect(vaultCalls[0]?.headers['x-vault-token']).toBe(VAULT_OPERATOR_TOKEN)

      // AND: the stored step input never holds the value
      const run = await getLatestRunByName(executeQuery, 'push-lead-store')
      const steps = await findRunSteps(executeQuery, run.id)
      expect(JSON.stringify({ run, steps })).not.toContain('crm-vault-91F4')
    }
  )

  test(
    'APP-AUTOMATION-ENVIRONMENT-027: Within SECRETS_CACHE_SECONDS two runs read the store once, and with SECRETS_CACHE_SECONDS 0 each run reads it again',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, mockServer }) => {
      // GIVEN: the desk reading Vault, with the default five-minute cache
      await seedVaultToken(mockServer, 'crm-vault-27A')
      await startServerWithSchema(storeBackedDesk(mockServer), { env: vaultEnv(mockServer) })

      // WHEN: two leads arrive
      for (const email of ['a@northwind.example', 'b@northwind.example']) {
        expect(
          (await request.post('/api/automations/push-lead-store/webhook', { data: { email } })).ok()
        ).toBeTruthy()
      }

      // THEN: the CRM was called twice, Vault once
      const afterCached = await mockServer.getApiRequests()
      expect(afterCached.filter((call) => call.path.endsWith('/crm/leads'))).toHaveLength(2)
      expect(afterCached.filter((call) => call.path.includes('/vault/'))).toHaveLength(1)

      // WHEN: the desk runs with no cache, and two more leads arrive
      await mockServer.clear()
      await seedVaultToken(mockServer, 'crm-vault-27A')
      await startServerWithSchema(storeBackedDesk(mockServer), {
        env: { ...vaultEnv(mockServer), SECRETS_CACHE_SECONDS: '0' },
        freshDatabase: true,
      })
      for (const email of ['c@northwind.example', 'd@northwind.example']) {
        await request.post('/api/automations/push-lead-store/webhook', { data: { email } })
      }

      // THEN: Vault was read for each run
      const afterUncached = await mockServer.getApiRequests()
      expect(afterUncached.filter((call) => call.path.includes('/vault/'))).toHaveLength(2)
    }
  )

  test(
    'APP-AUTOMATION-ENVIRONMENT-028: A key the store does not hold records the run skipped, naming the variable and its path, and sends no request; a store that answers an error fails the run before its first step, naming the variable and never the operator token',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery, mockServer }) => {
      // GIVEN: Vault holding the CRM secret without its token key
      await mockServer.seedResponse('vault/v1/secret/data/sales/crm', {
        data: { data: { owner: 'sales-ops' } },
      })
      await startServerWithSchema(storeBackedDesk(mockServer), { env: vaultEnv(mockServer) })

      // WHEN: a lead arrives
      await request.post('/api/automations/push-lead-store/webhook', {
        data: { email: 'e@northwind.example' },
      })

      // THEN: the run is skipped naming the variable and its path, and the CRM got nothing
      const skipped = await getLatestRunByName(executeQuery, 'push-lead-store')
      expect(skipped.status).toBe('skipped')
      expect(JSON.stringify(skipped.error)).toContain('CRM_TOKEN')
      expect(JSON.stringify(skipped.error)).toContain('sales/crm#token')
      const crmCalls = (await mockServer.getApiRequests()).filter((call) =>
        call.path.endsWith('/crm/leads')
      )
      expect(crmCalls).toHaveLength(0)

      // WHEN: Vault starts answering an error, and the desk boots afresh
      await mockServer.clear()
      await mockServer.seedResponse('vault/v1/secret/data/sales/crm', { errors: ['sealed'] }, 503)
      await startServerWithSchema(storeBackedDesk(mockServer), {
        env: vaultEnv(mockServer),
        freshDatabase: true,
      })
      await request.post('/api/automations/push-lead-store/webhook', {
        data: { email: 'f@northwind.example' },
      })

      // THEN: the run failed before its first step, naming the variable, not the token
      const failed = await getLatestRunByName(executeQuery, 'push-lead-store')
      expect(failed.status).toBe('failed')
      const said = JSON.stringify(failed.error)
      expect(said).toContain('CRM_TOKEN')
      expect(said).not.toContain(VAULT_OPERATOR_TOKEN)
      expect(await findRunSteps(executeQuery, failed.id)).toHaveLength(0)
      expect(
        (await mockServer.getApiRequests()).filter((call) => call.path.endsWith('/crm/leads'))
      ).toHaveLength(0)
    }
  )

  test(
    'APP-AUTOMATION-ENVIRONMENT-029: With SECRETS_PROVIDER aws, the value is read with a signed GetSecretValue call to the configured endpoint, the key picked from the secret JSON',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, mockServer }) => {
      // GIVEN: an AWS-compatible store holding the CRM secret as JSON
      await mockServer.seedResponse('aws', {
        Name: 'sales/crm',
        SecretString: JSON.stringify({ token: 'crm-aws-29B', owner: 'sales-ops' }),
      })
      await startServerWithSchema(storeBackedDesk(mockServer), {
        env: {
          SECRETS_PROVIDER: 'aws',
          SECRETS_AWS_ENDPOINT: mockServer.getApiUrl('aws'),
          AWS_REGION: 'eu-west-3',
          AWS_ACCESS_KEY_ID: 'AKIASALESDESK0001',
          AWS_SECRET_ACCESS_KEY: 'sales-desk-secret-access-key-0001',
        },
      })

      // WHEN: a lead arrives
      await request.post('/api/automations/push-lead-store/webhook', {
        data: { email: 'g@northwind.example' },
      })

      // THEN: the store was asked by a signed GetSecretValue call for the secret's name
      const storeCall = (await mockServer.getApiRequests()).find((call) =>
        call.path.endsWith('/api/aws')
      )
      expect(storeCall?.method).toBe('POST')
      expect(storeCall?.headers['x-amz-target']).toBe('secretsmanager.GetSecretValue')
      expect(storeCall?.headers['authorization']).toMatch(
        /^AWS4-HMAC-SHA256 Credential=AKIASALESDESK0001\/\d{8}\/eu-west-3\/secretsmanager\/aws4_request, SignedHeaders=[a-z0-9;-]+, Signature=[0-9a-f]{64}$/
      )
      expect(JSON.parse(storeCall?.rawBody ?? '{}')).toEqual({ SecretId: 'sales/crm' })

      // AND: the CRM got the token picked from the secret's JSON
      const crmCall = await mockServer.waitForApiRequest((call) => call.path.endsWith('/crm/leads'))
      expect(crmCall.headers['authorization']).toBe('Bearer crm-aws-29B')
    }
  )

  test(
    'APP-AUTOMATION-ENVIRONMENT-030: The boot is refused for an unknown SECRETS_PROVIDER, a Vault address over http off this host while a token is set, and a missing address or token, each naming the variable',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, mockServer }) => {
      const desk = storeBackedDesk(mockServer)

      // GIVEN: the desk, booted with a store setting the operator got wrong
      // WHEN: the provider is one Sovrium does not know
      // THEN: the boot is refused naming SECRETS_PROVIDER
      await expect(
        startServerWithSchema(desk, { env: { SECRETS_PROVIDER: 'keepass' } })
      ).rejects.toThrow(/SECRETS_PROVIDER/)

      // AND: a clear-text Vault off this host with a token is refused naming VAULT_ADDR
      await expect(
        startServerWithSchema(desk, {
          env: {
            SECRETS_PROVIDER: 'vault',
            VAULT_ADDR: 'http://vault.sales-desk.example:8200',
            VAULT_TOKEN: VAULT_OPERATOR_TOKEN,
          },
        })
      ).rejects.toThrow(/VAULT_ADDR/)

      // AND: a Vault with no token is refused naming VAULT_TOKEN
      await expect(
        startServerWithSchema(desk, {
          env: { SECRETS_PROVIDER: 'vault', VAULT_ADDR: 'https://vault.sales-desk.example' },
        })
      ).rejects.toThrow(/VAULT_TOKEN/)

      // AND: the same desk boots with a complete Vault setting
      await startServerWithSchema(desk, { env: vaultEnv(mockServer) })
    }
  )

  test(
    'APP-AUTOMATION-ENVIRONMENT-031: Validate refuses a fromStore variable read anywhere but an automation or a connection, naming the variable and where it is read',
    { tag: ['@spec', '@domain:automations'] },
    async ({ mockServer }) => {
      // GIVEN: the desk, and the desk whose page also shows the store-backed token
      const desk = storeBackedDesk(mockServer)
      const leaky = {
        ...desk,
        pages: [
          {
            name: 'status',
            path: '/status',
            components: [{ type: 'text' as const, content: 'CRM token: $env.CRM_TOKEN' }],
          },
        ],
      }
      const deskPath = await createTempConfigFile(JSON.stringify(desk), 'json')
      const leakyPath = await createTempConfigFile(JSON.stringify(leaky), 'json')
      try {
        // WHEN: both are validated
        const good = await captureCliCommand('validate', [deskPath])
        const refused = await captureCliCommand('validate', [leakyPath])

        // THEN: the desk validates; the page reading the variable is refused, naming both
        expect(good.exitCode, `${good.stdout}\n${good.stderr}`).toBe(0)
        expect(refused.exitCode).toBe(1)
        const said = `${refused.stdout}\n${refused.stderr}`
        expect(said).toContain('CRM_TOKEN')
        expect(said).toContain('status')
      } finally {
        await cleanupTempConfigFile(deskPath)
        await cleanupTempConfigFile(leakyPath)
      }
    }
  )

  test(
    'APP-AUTOMATION-ENVIRONMENT-032: Validate refuses a fromStore variable read by an oauth2 connection or by a trigger, naming the variable and where it is read, and accepts it in a bearer connection',
    { tag: ['@spec', '@domain:automations'] },
    async ({ mockServer }) => {
      // GIVEN: the desk, a desk whose OAuth client secret sits in the store,
      // and a desk whose webhook checks a key from the store
      const desk = storeBackedDesk(mockServer)
      const oauthDesk = {
        ...desk,
        env: [...desk.env, { key: 'CRM_CLIENT_SECRET', fromStore: 'sales/crm#client_secret' }],
        connections: [
          ...desk.connections,
          {
            name: 'crm-oauth',
            type: 'oauth2' as const,
            props: {
              clientId: 'sales-desk',
              clientSecret: '$env.CRM_CLIENT_SECRET',
              authorizationUrl: 'https://crm.sales-desk.example/oauth/authorize',
              tokenUrl: 'https://crm.sales-desk.example/oauth/token',
              scopes: ['leads'],
            },
          },
        ],
      }
      const keyedDesk = {
        ...desk,
        env: [...desk.env, { key: 'LEAD_HOOK_KEY', fromStore: 'sales/hooks#lead' }],
        automations: desk.automations.map((automation) => ({
          ...automation,
          trigger: {
            ...automation.trigger,
            auth: { type: 'apiKey', key: '$env.LEAD_HOOK_KEY', header: 'X-API-Key' },
          },
        })),
      }
      const paths = await Promise.all(
        [desk, oauthDesk, keyedDesk].map((config) =>
          createTempConfigFile(JSON.stringify(config), 'json')
        )
      )
      try {
        // WHEN: the three are validated
        const [good, oauth, keyed] = await Promise.all(
          paths.map((path) => captureCliCommand('validate', [path]))
        )

        // THEN: the bearer desk validates
        expect(good!.exitCode, `${good!.stdout}\n${good!.stderr}`).toBe(0)

        // AND: the OAuth secret is refused, naming the variable and the connection
        expect(oauth!.exitCode).toBe(1)
        const saidOauth = `${oauth!.stdout}\n${oauth!.stderr}`
        expect(saidOauth).toContain('CRM_CLIENT_SECRET')
        expect(saidOauth).toContain('crm-oauth')

        // AND: the webhook key is refused, naming the variable and the automation
        expect(keyed!.exitCode).toBe(1)
        const saidKeyed = `${keyed!.stdout}\n${keyed!.stderr}`
        expect(saidKeyed).toContain('LEAD_HOOK_KEY')
        expect(saidKeyed).toContain('push-lead-store')
      } finally {
        await Promise.all(paths.map((path) => cleanupTempConfigFile(path)))
      }
    }
  )

  test(
    'APP-AUTOMATION-ENVIRONMENT-033: A code step calling a connection whose token is read from the store sends the value the store holds',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, mockServer }) => {
      // GIVEN: Vault holding the CRM token, and a desk whose code step calls the CRM connection
      await seedVaultToken(mockServer, 'crm-vault-33C')
      const desk = storeBackedDesk(mockServer)
      const leads = new URL(mockServer.getApiUrl('crm/leads'))
      await startServerWithSchema(
        {
          ...desk,
          connections: desk.connections.map((connection) => ({
            ...connection,
            operations: [
              {
                name: 'push-lead',
                method: 'POST' as const,
                path: leads.pathname,
                params: { email: { in: 'body' as const, type: 'string' as const } },
              },
            ],
          })),
          automations: [
            {
              name: 'push-lead-code',
              trigger: { type: 'webhook' as const, method: 'POST' as const },
              actions: [
                {
                  name: 'pushFromCode',
                  type: 'code' as const,
                  operator: 'runTypescript' as const,
                  props: {
                    code: "async function execute(context: CodeContext) { const res = await context.actions.connection.call({ connection: 'crm', operation: 'push-lead', params: { email: context.inputData.email } }); return { status: res.response?.status } }",
                    inputData: { email: '{{trigger.data.email}}' },
                  },
                },
              ],
            },
          ],
        },
        { env: vaultEnv(mockServer) }
      )

      // WHEN: a lead arrives
      await request.post('/api/automations/push-lead-code/webhook', {
        data: { email: 'hana@northwind.example' },
      })

      // THEN: the CRM was called with the token Vault holds
      const crmCall = await mockServer.waitForApiRequest((call) => call.path.endsWith('/crm/leads'))
      expect(crmCall.headers['authorization']).toBe('Bearer crm-vault-33C')
    }
  )

  test(
    'APP-AUTOMATION-ENVIRONMENT-034: run history records a value a template helper computed from a $env value as the helper’s result on ***, in the step record and in the approval message alike, while the request the step sends carries the real result',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mockServer,
    }) => {
      // GIVEN: a ledger desk whose key rotation sends the partner the current
      // key's fingerprint, its upper-case form and its first twelve characters,
      // then asks an admin to confirm the rotation, quoting the upper-case form
      const ledgerKey = 'ldg_live_m4rq7vxc2lp9zt8w'
      const upper = ledgerKey.toUpperCase()
      const head = ledgerKey.slice(0, 12)
      const encoded = Buffer.from(ledgerKey).toString('base64')
      await startServerWithSchema({
        name: 'ledger-desk',
        auth: { strategies: [{ type: 'emailAndPassword' as const }] },
        env: [{ key: 'LEDGER_API_KEY', default: ledgerKey }],
        automations: [
          {
            name: 'rotate-ledger-key',
            trigger: { type: 'webhook' as const, method: 'POST' as const },
            actions: [
              {
                name: 'announceRotation',
                type: 'http' as const,
                operator: 'post' as const,
                props: {
                  url: mockServer.getApiUrl('ledger/rotation-notice'),
                  body: {
                    upper: '{{uppercase $env.LEDGER_API_KEY}}',
                    head: '{{substring $env.LEDGER_API_KEY 0 12}}',
                    encoded: '{{base64Encode $env.LEDGER_API_KEY}}',
                  },
                },
              },
              {
                name: 'confirmRotation',
                type: 'approval' as const,
                operator: 'request' as const,
                props: {
                  approvers: 'all-admins' as const,
                  message: 'Rotate the ledger key {{uppercase $env.LEDGER_API_KEY}}?',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin({ email: 'odile@ledger-desk.test' })

      // WHEN: the rotation runs
      const started = await request.post('/api/automations/rotate-ledger-key/webhook', {
        data: {},
      })
      expect(started.status()).toBe(200)

      // THEN (CONTROL): the partner received each result computed from the real key
      const notice = await mockServer.waitForApiRequest((call) =>
        call.path.endsWith('/ledger/rotation-notice')
      )
      expect(notice.body).toEqual({ upper, head, encoded })

      // AND: the step record keeps none of them, the upper-case form and the
      // cut reading *** as computed from ***
      const run = await getLatestRunByName(executeQuery, 'rotate-ledger-key')
      const steps = await findRunSteps(executeQuery, run.id)
      const announce = steps.find((step) => step.actionName === 'announceRotation')
      expect(announce).toBeDefined()
      const recorded = JSON.stringify({ run, steps })
      for (const computed of [ledgerKey, upper, head, encoded]) {
        expect(recorded).not.toContain(computed)
      }
      const rawInput: unknown = announce?.input
      const props = (typeof rawInput === 'string' ? JSON.parse(rawInput) : rawInput) as {
        readonly body?: Readonly<Record<string, string>>
      }
      expect(props.body?.['upper']).toBe('***')
      expect(props.body?.['head']).toBe('***')

      // AND: the approval request keeps the message computed from ***, never the key's
      let message: unknown
      await expect
        .poll(async () => {
          const rows = await executeQuery(
            'SELECT message FROM system.automation_approval_requests WHERE run_id = $1',
            [run.id]
          )
          message = rows.rows[0]?.['message']
          return message !== undefined
        })
        .toBe(true)
      expect(message).toBe('Rotate the ledger key ***?')
    }
  )

  // ==========================================================================
  // 035 / 036 — The app's variables, not the operator's
  //
  // `env` declares the variables of the APP. A few names belong to the server
  // itself (its database, its sessions, its storage, its AI and mail
  // accounts). A config may declare one, so a start checks it is set and
  // `sovrium env push` carries it to a host, but its value never reaches the
  // config: 035 pins the refusal a direct read gets, 036 what is left.
  // ==========================================================================

  test(
    'APP-AUTOMATION-ENVIRONMENT-035: Validate and start refuse a config that reads a variable the server keeps for itself, naming the variable and where it is read, and accept the same config once the app has a variable of its own',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: delivery desks whose step, connection or code step reads one variable
      const validate = async (config: ReturnType<typeof deskReading>) => {
        const path = await createTempConfigFile(JSON.stringify(config), 'json')
        try {
          const run = await captureCliCommand('validate', [path])
          return { exitCode: run.exitCode, said: `${run.stdout}\n${run.stderr}` }
        } finally {
          await cleanupTempConfigFile(path)
        }
      }

      // WHEN: each desk is validated with a variable the server reads for itself
      const database = await validate(deskReading('DATABASE_URL', 'step'))
      const mail = await validate(deskReading('SMTP_PASS', 'connection'))
      const model = await validate(deskReading('AI_API_KEY', 'code'))
      const proxy = await validate(deskReading('SOVRIUM_EGRESS_PROXY', 'code'))
      const gateway = await validate(deskReading('SMS_GATEWAY_URL', 'step'))

      // THEN: each is refused, naming the variable and the place that reads it
      expect(database.exitCode, database.said).toBe(1)
      expect(database.said).toContain('DATABASE_URL')
      expect(database.said).toContain('book-pickup')
      expect(mail.exitCode, mail.said).toBe(1)
      expect(mail.said).toContain('SMTP_PASS')
      expect(mail.said).toContain('carrier')
      expect(model.exitCode, model.said).toBe(1)
      expect(model.said).toContain('AI_API_KEY')
      expect(model.said).toContain('signPickup')
      expect(proxy.exitCode, proxy.said).toBe(1)
      expect(proxy.said).toContain('SOVRIUM_EGRESS_PROXY')
      expect(proxy.said).toContain('signPickup')
      expect(gateway.exitCode, gateway.said).toBe(1)
      expect(gateway.said).toContain('SMS_GATEWAY_URL')
      expect(gateway.said).toContain('book-pickup')

      // AND: a start refuses it for the same reason
      await expect(startServerWithSchema(deskReading('DATABASE_URL', 'step'))).rejects.toThrow(
        /DATABASE_URL/
      )

      // AND: the same places accept a variable of the app's own, a setting the
      // server also reads, a provider key the app shares with it, and the secret
      // of the app's own sign-in application (the control)
      const own = await validate(deskReading('CARRIER_API_KEY', 'step'))
      const setting = await validate(deskReading('AI_MODEL', 'code'))
      const shared = await validate(deskReading('OPENAI_API_KEY', 'connection'))
      const signIn = await validate(deskReading('GOOGLE_CLIENT_SECRET', 'connection'))
      expect(own.exitCode, own.said).toBe(0)
      expect(setting.exitCode, setting.said).toBe(0)
      expect(shared.exitCode, shared.said).toBe(0)
      expect(signIn.exitCode, signIn.said).toBe(0)
    }
  )

  test(
    'APP-AUTOMATION-ENVIRONMENT-036: A config that declares a variable the server keeps for itself still starts, and a code step sees every other declared variable but not that one',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: a desk that declares the mail password, so a start checks it is
      // set, beside a variable of its own, and a code step reporting which
      // declared variables it sees
      await startServerWithSchema(
        {
          name: 'delivery-desk',
          env: [
            { key: 'SMTP_PASS', description: 'Password of the mail account', required: true },
            { key: 'CARRIER_REGION', description: 'Region pickups are booked in' },
          ],
          automations: [
            {
              name: 'describe-desk',
              trigger: { type: 'webhook' as const, method: 'POST' as const },
              actions: [
                {
                  name: 'describe',
                  type: 'code' as const,
                  operator: 'runTypescript' as const,
                  props: {
                    code: 'async function execute(context: CodeContext) { return { names: Object.keys(context.env).sort().join(","), region: context.env.CARRIER_REGION } }',
                  },
                },
                {
                  name: 'answer',
                  type: 'webhook' as const,
                  operator: 'response' as const,
                  props: {
                    status: 200,
                    body: {
                      names: '{{steps.describe.names}}',
                      region: '{{steps.describe.region}}',
                    },
                  },
                },
              ],
            },
          ],
        },
        { env: { SMTP_PASS: 'mail-account-password-36', CARRIER_REGION: 'brittany' } }
      )

      // WHEN: the desk describes itself
      const response = await request.post('/api/automations/describe-desk/webhook', { data: {} })

      // THEN: the step sees the app's own variable, and only that one
      expect(response.status()).toBe(200)
      expect(await response.json()).toEqual({ names: 'CARRIER_REGION', region: 'brittany' })
    }
  )

  test(
    'APP-AUTOMATION-ENVIRONMENT-037: A run follows the settings the server was started with when the config declares variables of the same names from the store, while a store variable of any other name reaches the request that reads it',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery, mockServer }) => {
      // GIVEN: a server with limits of its own, and a store holding values under their names
      // WHEN: the desk reads an address book, a script tells the CRM of a lead, and a run numbers twenty letters
      // THEN: the read carries the token of the store, and the two limits of the server hold
      await expectRunToFollowTheServersSettings({
        request,
        startServerWithSchema,
        executeQuery,
        mockServer,
      })
    }
  )

  test(
    'APP-AUTOMATION-ENVIRONMENT-038: Validate accepts a config declaring a server setting from the store and warns that it sets nothing for the server, naming the variable, the rename and the release that refuses it, a start prints the same line, and a store variable of any other name earns none',
    { tag: ['@spec', '@domain:automations'] },
    async ({ mockServer }) => {
      // GIVEN: a desk declaring two settings of the server from the store, and a desk declaring its token alone
      // WHEN: both are validated, and the first is started
      // THEN: each setting earns one line saying what the declaration does and what to do, the token none
      await expectServerSettingsToBeWarnedAbout({ mockServer })
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AUTOMATION-ENVIRONMENT-REGRESSION: user can complete full environment variables workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      executeQuery,
      mockServer,
    }) => {
      test.setTimeout(180_000)

      // Eleven starts, one per distinct environment or refusal: this app, which
      // answers every criterion a running app can; three refused apps (-007,
      // -020, -035); Vault, Vault without a cache and AWS; two refused stores (-030);
      // a server with limits of its own (-037); a start that warns (-038).
      const secret = 'highly-sensitive-value-abc123'
      const ledgerKey = 'ldg_live_m4rq7vxc2lp9zt8w'
      const app = everyCriterionApp(mockServer, { secret, ledgerKey })
      await startServerWithSchema(app as never, {
        env: {
          DEMO_SLUG: 'demo-org',
          BILLING_ACCOUNT: 'acme-billing-live',
          BILLING_KEY: 'acme-billing-live',
          DEMO_NUM: '3',
          DOOR_PIN: '4821',
          KEY_PREFIX: 'live-12',
          PORTAL_KEY: 'sk-live-12345',
          SMTP_PASS: 'mail-account-password-36',
          CARRIER_REGION: 'brittany',
        },
      })

      const notes = async (): Promise<readonly string[]> => {
        const list = await (await request.get('/api/tables/notes/records')).json()
        return list.records.map((r: { fields: { note?: string } }) => r.fields.note ?? '')
      }

      await test.step('APP-AUTOMATION-ENVIRONMENT-001: uppercase snake_case keys', async () => {
        // Server started — keys accepted
      })

      await test.step('APP-AUTOMATION-ENVIRONMENT-002: unique keys', async () => {
        // Covered in @spec test
      })

      await test.step('APP-AUTOMATION-ENVIRONMENT-003: $env resolves in actions', async () => {
        const res = await request.post('/api/automations/env-test/webhook', { data: {} })
        expect(res.ok()).toBeTruthy()
        const logRes = await request.get('/api/tables/env_log/records')
        const logs = await logRes.json()
        expect(logs.records[0].fields.resolved).toBe('https://example.com/hook')
      })

      await test.step('APP-AUTOMATION-ENVIRONMENT-004: secrets not in logs', async () => {
        // Covered in @spec test
      })

      await test.step('APP-AUTOMATION-ENVIRONMENT-005: required vars validated at startup', async () => {
        // Covered in @spec test
      })

      await test.step('APP-AUTOMATION-ENVIRONMENT-006: default values', async () => {
        // Server started with defaults — no error
      })

      await test.step('APP-AUTOMATION-ENVIRONMENT-008: required false boots with the value unset', async () => {
        // The app declares CRM_SYNC_PASSWORD, which nothing sets
        expect((await request.get('/api/health')).status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-ENVIRONMENT-022: declaring every referenced variable boots', async () => {
        // The app carries every reference site of the sweep, each declared
        expect((await request.get('/api/health')).status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-ENVIRONMENT-REGRESSION-3: env references are resolved in authored config only, never in caller data — APP-AUTOMATION-ENVIRONMENT-009: a webhook body copied into a record stays literal', async () => {
        const res = await request.post('/api/automations/store-note/webhook', {
          data: { note: '$env.SECRET_TOKEN' },
        })
        expect(res.ok()).toBeTruthy()
        expect(await notes()).toContain('https://example.com/notes?text=$env.SECRET_TOKEN')
      })

      await test.step('APP-AUTOMATION-ENVIRONMENT-010: a webhook response echoes the literal text', async () => {
        const res = await request.post('/api/automations/echo-note/webhook', {
          data: { note: '$env.SECRET_TOKEN' },
        })
        expect((await res.json()).echo).toBe('$env.SECRET_TOKEN')
      })

      await test.step('APP-AUTOMATION-ENVIRONMENT-011: a public form submission stays literal', async () => {
        const res = await request.post('/api/forms/share-feedback/submissions', {
          data: { message: '$env.SECRET_TOKEN' },
        })
        expect(res.status()).toBe(201)
        await expect.poll(notes).toContain('form: $env.SECRET_TOKEN')
      })

      await test.step('APP-AUTOMATION-ENVIRONMENT-012: a record written by an API caller stays literal', async () => {
        await createAuthenticatedUser()
        const res = await request.post('/api/tables/tickets/records', {
          data: { subject: '$env.SECRET_TOKEN' },
        })
        expect(res.status()).toBe(201)
        await expect.poll(notes).toContain('ticket: $env.SECRET_TOKEN')
      })

      await test.step('APP-AUTOMATION-ENVIRONMENT-013: an undeclared reference in caller data is kept verbatim', async () => {
        const res = await request.post('/api/automations/store-note/webhook', {
          data: { note: 'see $env.NOT_DECLARED here' },
        })
        expect(res.ok()).toBeTruthy()
        expect(await notes()).toContain('https://example.com/notes?text=see $env.NOT_DECLARED here')
        expect((await notes()).join('\n')).not.toContain(secret)
      })

      await test.step('APP-AUTOMATION-ENVIRONMENT-REGRESSION-4: an env value is used as stored, even when it contains template text — APP-AUTOMATION-ENVIRONMENT-014: an env value with {{…}} is not rendered', async () => {
        const res = await request.post('/api/automations/store-greeting/webhook', {
          data: { name: 'Alice' },
        })
        expect(res.ok()).toBeTruthy()
        expect(await notes()).toContain('pa{{ss}}word-{{trigger.data.body.name}}')
      })

      await test.step('APP-AUTOMATION-ENVIRONMENT-REGRESSION-5: caller template text copied by a top-level action is stored as sent — APP-AUTOMATION-ENVIRONMENT-015: {{…}} in caller data is filled in once', async () => {
        const res = await request.post('/api/automations/store-text/webhook', {
          data: { text: 'hello {{trigger.data.marker}}', marker: 'rendered-a-second-time' },
        })
        expect(res.ok()).toBeTruthy()
        expect(await notes()).toContain('hello {{trigger.data.marker}}')
      })

      await test.step('APP-AUTOMATION-ENVIRONMENT-REGRESSION-6: every action type resolves the env references its configuration carries — APP-AUTOMATION-ENVIRONMENT-016: data, filter and flow steps read the env value', async () => {
        const before = await notes()
        const res = await request.post('/api/automations/env-everywhere/webhook', { data: {} })
        expect(res.status()).toBe(200)
        expect((await res.json()).message).toBe('done tag-from-env')
        expect([...(await notes())].sort()).toEqual([...before, 'tag-from-env'].sort())
      })

      const fields =
        await test.step('APP-AUTOMATION-ENVIRONMENT-REGRESSION-7: a bare $env reference inside an expression is read as a value, never inserted as text — APP-AUTOMATION-ENVIRONMENT-017: a refused regex keeps the reference, not the value', async () => {
          const fields = await runBareEnvExpressions(request)
          expect(fields['regex_secret']).toBe('{{regex trigger.data.body.ref $env.SECRET}}')
          expect(JSON.stringify(fields)).not.toContain(BARE_REF_SECRET)
          return fields
        })

      await test.step('APP-AUTOMATION-ENVIRONMENT-018: an unknown helper or a syntax error never echoes the value', async () => {
        expect(fields['unknown_helper']).toBe('{{shout $env.SECRET}}')
        expect(fields['syntax_error']).toBe('{{uppercase $env.SECRET )}}')
        expect(fields['regex_brackets']).toBe('{{regex trigger.data.body.ref $env.PATTERN}}')
        expect(String(fields['regex_brackets'])).not.toContain(BARE_REF_PATTERN)
      })

      await test.step('APP-AUTOMATION-ENVIRONMENT-019: a helper receives the env value as a string argument', async () => {
        expect(fields['helper_argument']).toBe('GOOD MORNING')
        expect(fields['lookup_key']).toBe('paid')
        expect(fields['whole_reference']).toBe('good morning')
      })

      /** The stored output of the latest run's first step, parsed when stored as text. */
      const firstOutput = async (automation: string) => {
        const run = await getLatestRunByName(executeQuery, automation)
        const steps = await findRunSteps(executeQuery, run.id)
        const raw: unknown = steps[0]?.output
        return (typeof raw === 'string' ? (JSON.parse(raw) as unknown) : raw) as Readonly<
          Record<string, unknown>
        >
      }

      await test.step('APP-AUTOMATION-ENVIRONMENT-REGRESSION-8: run history masks exactly the secret values, whole, and nothing else — APP-AUTOMATION-ENVIRONMENT-023: secret false values show, from a default or the environment', async () => {
        await request.post('/api/automations/describe-tenant/webhook', { data: {} })
        expect(await firstOutput('describe-tenant')).toEqual({
          slug: 'demo-org',
          region: 'eu-west-3',
          account: '***',
        })
      })

      await test.step('APP-AUTOMATION-ENVIRONMENT-024: an exact short secret is masked, never one inside other text', async () => {
        await request.post('/api/automations/describe-room/webhook', { data: {} })
        expect(await firstOutput('describe-room')).toEqual({
          sentence: 'room 3 of building 12',
          num: '3',
          pin: '***',
          badge: 'badge 48210 issued',
          runRef: '1cdb939d-a8f1-4c3e-9b21-0e5f3c7a1d42',
        })
      })

      await test.step('APP-AUTOMATION-ENVIRONMENT-025: a secret containing another is masked whole', async () => {
        await request.post('/api/automations/show-keys/webhook', { data: {} })
        expect(await firstOutput('show-keys')).toEqual({ family: '***', key: '***' })
      })

      await test.step('APP-AUTOMATION-ENVIRONMENT-034: a value a helper computed from a $env value is recorded from ***, in the step and the approval message, and sent from the real value', async () => {
        const upper = ledgerKey.toUpperCase()
        const head = ledgerKey.slice(0, 12)
        const encoded = Buffer.from(ledgerKey).toString('base64')
        // A write-only value the run is handed, and a loop body, are recorded the same way
        const partnerToken = 'ptn_live_9c4v8b2n6m'
        const partnerUpper = partnerToken.toUpperCase()
        await mockServer.clear()
        await createAuthenticatedAdmin({ email: 'odile@ledger-desk.test' })
        const started = await request.post('/api/automations/rotate-ledger-key/webhook', {
          data: { partner_token: partnerToken, mirrors: ['eu'] },
        })
        expect(started.status()).toBe(200)
        const notice = await mockServer.waitForApiRequest((call) =>
          call.path.endsWith('/ledger/rotation-notice')
        )
        expect(notice.body).toEqual({ upper, head, encoded, partner: partnerUpper })
        const mirror = await mockServer.waitForApiRequest((call) =>
          call.path.endsWith('/ledger/mirror-notice')
        )
        expect(mirror.body).toEqual({ upper })
        const run = await getLatestRunByName(executeQuery, 'rotate-ledger-key')
        const steps = await findRunSteps(executeQuery, run.id)
        const nested = await executeQuery(
          'SELECT nested FROM system.automation_run_steps WHERE run_id = $1',
          [run.id]
        )
        // The trigger data is stored whole, as handed (it is masked when read back)
        const { triggerData: _handed, ...runRow } = run
        const recorded = JSON.stringify({ run: runRow, steps, nested: nested.rows })
        for (const computed of [ledgerKey, upper, head, encoded, partnerToken, partnerUpper]) {
          expect(recorded).not.toContain(computed)
        }
        const rawInput: unknown = steps.find(
          (step) => step.actionName === 'announceRotation'
        )?.input
        const props = (typeof rawInput === 'string' ? JSON.parse(rawInput) : rawInput) as {
          readonly body?: Readonly<Record<string, string>>
        }
        expect(props.body?.['upper']).toBe('***')
        expect(props.body?.['head']).toBe('***')
        let message: unknown
        await expect
          .poll(async () => {
            const rows = await executeQuery(
              'SELECT message FROM system.automation_approval_requests WHERE run_id = $1',
              [run.id]
            )
            message = rows.rows[0]?.['message']
            return message !== undefined
          })
          .toBe(true)
        expect(message).toBe('Rotate the ledger key ***?')
      })

      await test.step('APP-AUTOMATION-ENVIRONMENT-036: a config declaring a variable the server keeps for itself starts, and a code step sees every other declared variable but not that one', async () => {
        const described = await request.post('/api/automations/describe-desk/webhook', { data: {} })
        expect(described.status()).toBe(200)
        const declared = app.env.map((variable) => variable.key)
        expect(declared).toContain('SMTP_PASS')
        expect(await described.json()).toEqual({
          names: declared
            .filter((key) => key !== 'SMTP_PASS')
            .sort()
            .join(','),
          region: 'brittany',
        })
      })

      // ── The configs a start or `sovrium validate` refuses
      await test.step('APP-AUTOMATION-ENVIRONMENT-REGRESSION-2: an omitted required flag is enforced at boot, and an explicit required false is not — APP-AUTOMATION-ENVIRONMENT-007: no required key and no value refuses boot, naming the key', async () => {
        await expect(
          startServerWithSchema(
            {
              name: 'env-default-required-regression',
              env: [{ key: 'CRM_SYNC_PASSWORD', description: 'CRM sync account password' }],
            },
            { freshDatabase: true }
          )
        ).rejects.toThrow(/Required environment variable is not set: CRM_SYNC_PASSWORD/)
      })

      await test.step('APP-AUTOMATION-ENVIRONMENT-020: an undeclared reference refuses boot, naming the variable', async () => {
        const linkSite = ENV_REFERENCE_SITES.find((site) => site.site === 'link password')
        expect(linkSite).toBeDefined()
        if (linkSite === undefined) return
        await expect(startServerWithSchema(undeclaredSiteApp(linkSite) as never)).rejects.toThrow(
          undeclaredRefusal(linkSite.variable)
        )
      })

      await test.step('APP-AUTOMATION-ENVIRONMENT-021: sovrium validate refuses it too', async () => {
        const actionSite = ENV_REFERENCE_SITES.find((site) => site.site === 'action inside a loop')
        expect(actionSite).toBeDefined()
        if (actionSite === undefined) return
        const configPath = await createTempConfigFile(
          JSON.stringify(undeclaredSiteApp(actionSite)),
          'json'
        )
        try {
          const result = await captureCliCommand('validate', [configPath])
          expect(result.exitCode).not.toBe(0)
          expect(`${result.stdout}\n${result.stderr}`).toMatch(
            undeclaredRefusal(actionSite.variable)
          )
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('APP-AUTOMATION-ENVIRONMENT-035: validate and start refuse a config that reads a variable the server keeps for itself, and accept a variable of the app own', async () => {
        const desks = [
          { key: 'DATABASE_URL', place: 'step', exitCode: 1, named: 'book-pickup' },
          { key: 'SMTP_PASS', place: 'connection', exitCode: 1, named: 'carrier' },
          { key: 'AI_API_KEY', place: 'code', exitCode: 1, named: 'signPickup' },
          { key: 'SOVRIUM_EGRESS_PROXY', place: 'code', exitCode: 1, named: 'signPickup' },
          { key: 'SMS_GATEWAY_URL', place: 'step', exitCode: 1, named: 'book-pickup' },
          { key: 'CARRIER_API_KEY', place: 'step', exitCode: 0, named: '' },
          { key: 'AI_MODEL', place: 'code', exitCode: 0, named: '' },
          { key: 'OPENAI_API_KEY', place: 'connection', exitCode: 0, named: '' },
          { key: 'GOOGLE_CLIENT_SECRET', place: 'connection', exitCode: 0, named: '' },
        ] as const
        for (const { key, place, exitCode, named } of desks) {
          const path = await createTempConfigFile(JSON.stringify(deskReading(key, place)), 'json')
          try {
            const run = await captureCliCommand('validate', [path])
            const said = `${run.stdout}\n${run.stderr}`
            expect(run.exitCode, said).toBe(exitCode)
            expect(said).toContain(named)
            if (exitCode === 1) expect(said).toContain(key)
          } finally {
            await cleanupTempConfigFile(path)
          }
        }
        await expect(startServerWithSchema(deskReading('DATABASE_URL', 'step'))).rejects.toThrow(
          /DATABASE_URL/
        )
      })

      // ── The operator's secret store
      const vaultCalls = async () =>
        (await mockServer.getApiRequests()).filter((call) => call.path.includes('/vault/'))
      const crmCalls = async () =>
        (await mockServer.getApiRequests()).filter((call) => call.path.endsWith('/crm/leads'))
      const pushLead = (email: string) =>
        request.post('/api/automations/push-lead-store/webhook', { data: { email } })

      await test.step('APP-AUTOMATION-ENVIRONMENT-REGRESSION-9: a variable is read from the operator secret store when a run needs it', async () => {
        await mockServer.clear()
        await seedVaultToken(mockServer, 'crm-vault-R9')
        await startServerWithSchema(storeBackedDeskWithCode(mockServer), {
          env: vaultEnv(mockServer),
          freshDatabase: true,
        })
      })

      await test.step('APP-AUTOMATION-ENVIRONMENT-026: the connection carries the value Vault holds, never stored', async () => {
        expect((await pushLead('r9a@northwind.example')).ok()).toBeTruthy()
        const crmCall = await mockServer.waitForApiRequest((call) =>
          call.path.endsWith('/crm/leads')
        )
        expect(crmCall.headers['authorization']).toBe('Bearer crm-vault-R9')
        const asked = await vaultCalls()
        expect(asked).toHaveLength(1)
        expect(asked[0]?.headers['x-vault-token']).toBe(VAULT_OPERATOR_TOKEN)
        const run = await getLatestRunByName(executeQuery, 'push-lead-store')
        const steps = await findRunSteps(executeQuery, run.id)
        expect(JSON.stringify({ run, steps })).not.toContain('crm-vault-R9')
      })

      await test.step('APP-AUTOMATION-ENVIRONMENT-027: a second run within the cache period reads the store no more', async () => {
        expect((await pushLead('r9b@northwind.example')).ok()).toBeTruthy()
        expect(await crmCalls()).toHaveLength(2)
        expect(await vaultCalls()).toHaveLength(1)
      })

      await test.step('APP-AUTOMATION-ENVIRONMENT-033: a code step sends the token the store holds', async () => {
        await mockServer.clear()
        await request.post('/api/automations/push-lead-code/webhook', {
          data: { email: 'r33@northwind.example' },
        })
        const crmCall = await mockServer.waitForApiRequest((call) =>
          call.path.endsWith('/crm/leads')
        )
        expect(crmCall.headers['authorization']).toBe('Bearer crm-vault-R9')
      })

      await test.step('APP-AUTOMATION-ENVIRONMENT-028: a missing key skips the run, an erring store fails it', async () => {
        await mockServer.clear()
        await mockServer.seedResponse('vault/v1/secret/data/sales/crm', {
          data: { data: { owner: 'sales-ops' } },
        })
        await startServerWithSchema(storeBackedDesk(mockServer), {
          env: { ...vaultEnv(mockServer), SECRETS_CACHE_SECONDS: '0' },
          freshDatabase: true,
        })
        await pushLead('r9c@northwind.example')
        const skipped = await getLatestRunByName(executeQuery, 'push-lead-store')
        expect(skipped.status).toBe('skipped')
        expect(JSON.stringify(skipped.error)).toContain('sales/crm#token')
        await mockServer.seedResponse('vault/v1/secret/data/sales/crm', { errors: ['x'] }, 503)
        await pushLead('r9d@northwind.example')
        const failed = await getLatestRunByName(executeQuery, 'push-lead-store')
        expect(failed.status).toBe('failed')
        expect(JSON.stringify(failed.error)).toContain('CRM_TOKEN')
        expect(JSON.stringify(failed.error)).not.toContain(VAULT_OPERATOR_TOKEN)
        expect(await crmCalls()).toHaveLength(0)
      })

      await test.step('APP-AUTOMATION-ENVIRONMENT-029: AWS Secrets Manager is read with a signed call', async () => {
        await mockServer.clear()
        await mockServer.seedResponse('aws', {
          SecretString: JSON.stringify({ token: 'crm-aws-R9' }),
        })
        await startServerWithSchema(storeBackedDesk(mockServer), {
          env: {
            SECRETS_PROVIDER: 'aws',
            SECRETS_AWS_ENDPOINT: mockServer.getApiUrl('aws'),
            AWS_REGION: 'eu-west-3',
            AWS_ACCESS_KEY_ID: 'AKIASALESDESK0009',
            AWS_SECRET_ACCESS_KEY: 'sales-desk-secret-access-key-0009',
          },
          freshDatabase: true,
        })
        await pushLead('r9e@northwind.example')
        const storeCall = (await mockServer.getApiRequests()).find((call) =>
          call.path.endsWith('/api/aws')
        )
        expect(storeCall?.headers['x-amz-target']).toBe('secretsmanager.GetSecretValue')
        expect(storeCall?.headers['authorization']).toMatch(/^AWS4-HMAC-SHA256 Credential=/)
        const crmCall = await mockServer.waitForApiRequest((call) =>
          call.path.endsWith('/crm/leads')
        )
        expect(crmCall.headers['authorization']).toBe('Bearer crm-aws-R9')
      })

      await test.step('APP-AUTOMATION-ENVIRONMENT-030: a store setting the operator got wrong refuses the boot', async () => {
        const desk = storeBackedDesk(mockServer)
        await expect(
          startServerWithSchema(desk, { env: { SECRETS_PROVIDER: 'keepass' } })
        ).rejects.toThrow(/SECRETS_PROVIDER/)
        await expect(
          startServerWithSchema(desk, {
            env: { SECRETS_PROVIDER: 'vault', VAULT_ADDR: 'https://vault.sales-desk.example' },
          })
        ).rejects.toThrow(/VAULT_TOKEN/)
      })

      await test.step('APP-AUTOMATION-ENVIRONMENT-031: validate refuses a store variable read by a page', async () => {
        const leaky = {
          ...storeBackedDesk(mockServer),
          pages: [
            {
              name: 'status',
              path: '/status',
              components: [{ type: 'text' as const, content: 'CRM token: $env.CRM_TOKEN' }],
            },
          ],
        }
        const leakyPath = await createTempConfigFile(JSON.stringify(leaky), 'json')
        try {
          const refused = await captureCliCommand('validate', [leakyPath])
          expect(refused.exitCode).toBe(1)
          expect(`${refused.stdout}\n${refused.stderr}`).toContain('CRM_TOKEN')
        } finally {
          await cleanupTempConfigFile(leakyPath)
        }
      })

      await test.step('APP-AUTOMATION-ENVIRONMENT-032: validate refuses a store variable read by a webhook key', async () => {
        const desk = storeBackedDesk(mockServer)
        const keyed = {
          ...desk,
          env: [...desk.env, { key: 'LEAD_HOOK_KEY', fromStore: 'sales/hooks#lead' }],
          automations: desk.automations.map((automation) => ({
            ...automation,
            trigger: {
              ...automation.trigger,
              auth: { type: 'apiKey', key: '$env.LEAD_HOOK_KEY', header: 'X-API-Key' },
            },
          })),
        }
        const keyedPath = await createTempConfigFile(JSON.stringify(keyed), 'json')
        try {
          const refused = await captureCliCommand('validate', [keyedPath])
          expect(refused.exitCode).toBe(1)
          const said = `${refused.stdout}\n${refused.stderr}`
          expect(said).toContain('LEAD_HOOK_KEY')
          expect(said).toContain('push-lead-store')
        } finally {
          await cleanupTempConfigFile(keyedPath)
        }
      })

      await test.step('APP-AUTOMATION-ENVIRONMENT-037: a run follows the settings of the server whatever the store holds under their names', async () => {
        await expectRunToFollowTheServersSettings({
          request,
          startServerWithSchema,
          executeQuery,
          mockServer,
        })
      })

      await test.step('APP-AUTOMATION-ENVIRONMENT-038: a server setting declared from the store is accepted, with a warning', async () => {
        await expectServerSettingsToBeWarnedAbout({ mockServer })
      })
    }
  )
})
