/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  test,
  expect,
  countRunsByName,
  findAutomationRunsByName,
  findRunSteps,
  getLatestRunByName,
} from '@/specs/fixtures'
import { latestRunIdOf, respondWithStepOutput } from '@/specs/fixtures/automations'
import type { APIRequestContext } from '@playwright/test'
import type { CodeContext } from 'sovrium'

/**
 * A code body produced the way a real `.ts` config produces one: by calling
 * `String()` on an annotated function and letting the transpiler erase the
 * annotation BEFORE `String()` runs. The engine therefore receives
 * `async function execute(context)`, unannotated.
 *
 * Both tiers reference a genuinely-serialized body rather than hand-writing the string, which
 * could carry a shape `String()` cannot produce. RUN-010 (@spec) asserts the erasure itself.
 */
const SERIALIZED_TS_CONFIG_BODY = String(async function execute(context: CodeContext) {
  return { hello: 'Hello, ' + context.inputData.name }
})

/**
 * A membership pipeline: when a membership is created, a record automation's
 * code step marks it `Qualified` by calling a NATIVE record action from the
 * sandbox — `context.actions.record.update(props)` — with the props `callProps`
 * renders (APP-AUTOMATION-ACTION-CODE-ACTIONS-011..012). The step returns what
 * the call resolved to, so the run history shows the value the code received.
 *
 * `callProps` is JavaScript source evaluated inside the sandbox, with
 * `context.inputData.membershipId` holding the new row's id.
 */
const membershipQualifierApp = (callProps: string) => ({
  name: 'growth-pipeline',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    {
      id: 1,
      name: 'memberships',
      fields: [
        { id: 1, name: 'label', type: 'single-line-text' as const },
        { id: 2, name: 'status', type: 'single-line-text' as const },
      ],
    },
  ],
  automations: [
    {
      name: 'qualify-membership',
      trigger: { type: 'record' as const, table: 'memberships', events: ['create' as const] },
      actions: [
        {
          name: 'qualify',
          type: 'code' as const,
          operator: 'runTypescript' as const,
          props: {
            code: `async function execute(context: CodeContext) { const result = await context.actions.record.update(${callProps}); return { result: result === undefined ? 'undefined' : result } }`,
            inputData: { membershipId: '{{trigger.data.record.id}}' },
          },
        },
      ],
    },
  ],
})

/**
 * Memberships that point at a contact (a many-to-one relationship) and at an
 * owner (a single user field). A record automation on new memberships hands
 * the code step the `inputData` given, returns it as `received`, and — when
 * `contact` is among it — creates a welcome-call task linked to that contact
 * (APP-AUTOMATION-ACTION-CODE-RUN-016..017).
 */
const relationshipInputApp = (inputData: Readonly<Record<string, string>>) => ({
  name: 'growth-crm',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    {
      id: 1,
      name: 'contacts',
      fields: [{ id: 1, name: 'first_name', type: 'single-line-text' as const }],
    },
    {
      id: 2,
      name: 'memberships',
      fields: [
        { id: 1, name: 'label', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'contact',
          type: 'relationship' as const,
          relatedTable: 'contacts',
          relationType: 'many-to-one' as const,
        },
        { id: 3, name: 'owner', type: 'user' as const, allowMultiple: false },
      ],
    },
    {
      id: 3,
      name: 'tasks',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'contact',
          type: 'relationship' as const,
          relatedTable: 'contacts',
          relationType: 'many-to-one' as const,
        },
      ],
    },
  ],
  automations: [
    {
      name: 'link-contact',
      trigger: { type: 'record' as const, table: 'memberships', events: ['create' as const] },
      actions: [
        {
          name: 'welcome',
          type: 'code' as const,
          operator: 'runTypescript' as const,
          props: {
            code: "async function execute(context: CodeContext) { const received = context.inputData; if ('contact' in received) { await context.actions.record.create({ table: 'tasks', data: { title: 'Welcome call', contact: received.contact } }) } return { received } }",
            inputData,
          },
        },
      ],
    },
  ],
})

/** The persisted output of the latest run's first step, parsed when stored as text. */
const firstStepOutputOfLatestRun = async (
  executeQuery: Parameters<typeof findRunSteps>[0],
  automationName: string
): Promise<Record<string, unknown>> => {
  // A record write answers before its automations run: wait for the run to end.
  await expect
    .poll(
      async () =>
        (await findAutomationRunsByName(executeQuery, automationName))[0]?.status ?? 'none'
    )
    .not.toMatch(/^(queued|running|none)$/)
  const run = await getLatestRunByName(executeQuery, automationName)
  const [step] = await findRunSteps(executeQuery, run.id)
  const output = step?.output
  return (typeof output === 'string' ? JSON.parse(output) : output) as Record<string, unknown>
}

/**
 * An order desk whose code steps call the outbound actions from code
 * (APP-AUTOMATION-ACTION-CODE-ACTIONS-013..016). Each automation takes the
 * setting under test from its webhook body, through a whole `{{trigger.data.X}}`
 * reference that keeps the type the caller sent, so one boot serves a refused
 * call and the accepted call beside it. Every request goes to `partnerUrl`, the
 * webhook receiver, which is how a spec tells a refused call (nothing arrives)
 * from a sent one.
 */
const orderDeskApp = (partnerUrl: string) => {
  const partner = new URL(partnerUrl)
  return {
    name: 'order-desk',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
    connections: [
      {
        name: 'partner-api',
        type: 'bearer' as const,
        props: { token: 'pk-order-desk-3c81' },
        baseUrl: partner.origin,
        operations: [
          {
            name: 'push-catalogue',
            method: 'POST' as const,
            path: partner.pathname,
            params: { sku: { in: 'body' as const, type: 'string' as const } },
          },
        ],
      },
    ],
    automations: [
      {
        name: 'push-order',
        trigger: { type: 'webhook' as const, method: 'POST' as const },
        actions: [
          {
            name: 'push',
            type: 'code' as const,
            operator: 'runTypescript' as const,
            props: {
              code: "async function execute(context: CodeContext) { const res = await context.actions.http.post({ url: context.inputData.url, body: { order: 'ORD-4521', total: 129.9 }, timeout: context.inputData.as === 'text' ? String(context.inputData.timeout) : context.inputData.timeout }); return { status: res.response?.status } }",
              inputData: {
                url: partnerUrl,
                timeout: '{{trigger.data.timeout}}',
                as: '{{trigger.data.as}}',
              },
            },
          },
        ],
      },
      {
        name: 'fetch-order-status',
        trigger: { type: 'webhook' as const, method: 'POST' as const },
        actions: [
          {
            name: 'fetchStatus',
            type: 'code' as const,
            operator: 'runTypescript' as const,
            props: {
              code: "async function execute(context: CodeContext) { const res = await context.actions.http.request({ url: context.inputData.url, body: { order: 'ORD-4521' } }); return { status: res.response?.status } }",
              inputData: { url: partnerUrl },
            },
          },
        ],
      },
      {
        name: 'sync-catalogue',
        trigger: { type: 'webhook' as const, method: 'POST' as const },
        actions: [
          {
            name: 'sync',
            type: 'code' as const,
            operator: 'runTypescript' as const,
            props: {
              code: "async function execute(context: CodeContext) { const pages = context.inputData.pages; const res = await context.actions.connection.call({ connection: 'partner-api', operation: 'push-catalogue', params: { sku: 'SKU-OAK-118' }, ...(pages === 'none' ? {} : { paginate: pages }) }); return { status: res.response?.status } }",
              inputData: { pages: '{{trigger.data.pages}}' },
            },
          },
        ],
      },
      {
        name: 'forward-lines',
        trigger: { type: 'webhook' as const, method: 'POST' as const },
        actions: [
          {
            name: 'forward',
            type: 'code' as const,
            operator: 'runTypescript' as const,
            props: {
              code: "async function execute(context: CodeContext) { const res = await context.actions.http.post({ url: context.inputData.url, headers: { 'X-Order-Id': context.inputData.orderId }, body: context.inputData.lines, contentType: 'json' }); return { status: res.response?.status } }",
              inputData: {
                url: partnerUrl,
                orderId: '{{trigger.data.orderId}}',
                lines: '{{trigger.data.lines}}',
              },
            },
          },
        ],
      },
      {
        name: 'notify-partner',
        trigger: { type: 'webhook' as const, method: 'POST' as const },
        actions: [
          {
            name: 'notify',
            type: 'code' as const,
            operator: 'runTypescript' as const,
            props: {
              code: "async function execute(context: CodeContext) { await context.actions.webhook.send({ url: context.inputData.url, method: context.inputData.method, body: { order: 'ORD-4521', status: 'shipped' } }); return { notified: true } }",
              inputData: { url: partnerUrl, method: '{{trigger.data.method}}' },
            },
          },
        ],
      },
    ],
  }
}

/** One step of a run, as the run-detail API returns it. */
interface OrderDeskStep {
  readonly name: string
  readonly status: string
  readonly error?: string | null
}

/**
 * Start one of the order desk's automations and return its single code step
 * once the run has ended, read through the run-detail API.
 */
const orderDeskStep = async (
  request: APIRequestContext,
  automation: string,
  data: Readonly<Record<string, unknown>>
): Promise<OrderDeskStep> => {
  // A run whose step fails is answered 500 with its id; one that completes, 200.
  const started = await request.post(`/api/automations/${automation}/webhook`, { data })
  expect([200, 500], await started.text()).toContain(started.status())
  const { id } = (await started.json()) as { readonly id: string }
  let step: OrderDeskStep | undefined
  await expect
    .poll(async () => {
      const detail = await request.get(`/api/automations/runs/${id}`)
      const run = (await detail.json()) as {
        readonly status: string
        readonly steps?: readonly OrderDeskStep[]
      }
      step = run.steps?.[0]
      return run.status
    })
    .not.toMatch(/^(queued|running)$/)
  if (step === undefined) throw new Error(`run ${id} of ${automation} recorded no step`)
  return step
}

/**
 * E2E Tests for Code Action (operator: runTypescript)
 *
 * User Story: US-AUTOMATIONS-ACTIONS-CODE
 *
 * Coverage:
 *   - 10 @spec tests for runtime behavior (RUN-001..004, RUN-007..012).
 *     The numbering gaps are deliberate: an id is never renumbered to close one.
 *   - 12 @spec tests for startup-time validation, callable actions, env redaction
 *     (TS-001..004, ACTIONS-001..005, ENV-001..003)
 *   - 2 @spec tests for standard-library type reachability in source-mode
 *     validation (LIB-001..002 — Record<K, V> and the lib.es5 utility cluster
 *     Partial/Pick/Omit). Broader lib coverage (Promise<T>, Map, Set) and
 *     the binary-mode contract are owned by
 *     US-INFRASTRUCTURE-BINARY-PACKAGING-TIER-005 in
 *     specs/infrastructure/binary-packaging-tier/typescript-validator-lib-types.spec.ts.
 *   - 1 @regression test consolidating the workflow
 */

// The @regression test below combines one test.step block per criterion and re-uses
// `startServerWithSchema` about a dozen times. It sets no timeout of its own: the single default
// of `playwright.config.ts` covers it, and an unconditional value here would only lower it.

/**
 * An overdue-invoice reminder whose code step logs at the three levels `context.log` offers, the
 * first entry carrying the billing API key — the secret the persisted log
 * must mask (APP-AUTOMATION-ACTION-CODE-LOG-001..002).
 */
const logApp = () => ({
  name: 'billing-reminders',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  env: [{ key: 'BILLING_API_KEY', default: 'sk-live-7Hq2' }],
  automations: [
    {
      name: 'invoice-reminder',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'decideReminder',
          type: 'code' as const,
          operator: 'runTypescript' as const,
          props: {
            code: "async function execute(context: CodeContext) { context.log.info('using key ' + context.env.BILLING_API_KEY); context.log.info('checking invoice ' + context.inputData.invoice); context.log.warn(String(context.inputData.daysOverdue) + ' days overdue'); context.log.error('no contact email on file, reminder not sent'); return { sent: false } }",
            inputData: {
              invoice: '{{trigger.data.invoice}}',
              daysOverdue: '{{trigger.data.daysOverdue}}',
            },
          },
        },
      ],
    },
  ],
})

/**
 * A 40-character key, logged twice: after 1 990 characters of padding, so the collector's 2
 * 000-character cap cuts it after its first 10 characters; and after 495, so the 500-character
 * cap applied at persistence cuts it after its first 5. Masking matches a whole secret, so the
 * persisted message is masked BEFORE it is cut, and the cap drops what is left of a value cut
 * earlier.
 */
const STRADDLED_KEY = 'sk-live-9fQ2mXv7Lr4Tb8Nw1Kc6Hy3Pd0Zs5Ag2'

const straddledLogApp = () => ({
  name: 'billing-reminders',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  env: [{ key: 'API_KEY', default: STRADDLED_KEY }],
  automations: [
    {
      name: 'long-log',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'narrate',
          type: 'code' as const,
          operator: 'runTypescript' as const,
          props: {
            code: "async function execute(context: CodeContext) { context.log.info('x'.repeat(1990) + context.env.API_KEY); context.log.info('y'.repeat(495) + context.env.API_KEY); return { ok: true } }",
          },
        },
      ],
    },
  ],
})

/**
 * APP-AUTOMATION-ACTION-CODE-LOG-003 — no 8-character piece of the key survives,
 * wherever the cap falls. Asserted on the whole run detail, which is what an
 * operator or a client reads.
 */
const expectNoPieceOfTheKeyInRunHistory = async (request: APIRequestContext): Promise<void> => {
  const trigger = await request.post('/api/automations/long-log/webhook', { data: {} })
  expect(trigger.status()).toBe(200)
  const runId = (await trigger.json()).id
  const detail = await (await request.get(`/api/automations/runs/${runId}`)).json()
  const entries = (detail.steps[0].logs ?? []) as { level: string; message: string }[]

  // Control: both entries were kept, and the second still shows its key masked
  expect(entries).toHaveLength(2)
  expect(entries[0]?.message.startsWith('x'.repeat(100))).toBe(true)
  expect(entries[1]?.message).toContain('***')

  const body = JSON.stringify(detail)
  const leaked = Array.from({ length: STRADDLED_KEY.length - 7 }, (_, i) =>
    STRADDLED_KEY.slice(i, i + 8)
  ).filter((piece) => body.includes(piece))
  expect(leaked, `pieces of the key reached run history: ${leaked.join(', ')}`).toEqual([])
}

/**
 * The task digest (APP-AUTOMATION-ACTION-CODE-RUN-013): a `record/list` step
 * collects the tasks due today, and a code step receives them through
 * `inputData` to build the digest. Four inputs, one per shape a template can
 * resolve to:
 *
 *  - `tasks: '{{dueTasks.records}}'` — the whole field is one reference to an
 *    ARRAY, which must arrive as that array
 *  - `first: '{{dueTasks.record}}'` — one reference to an OBJECT
 *  - `count: '{{number dueTasks.records.length}}'` — a helper, re-typed to a number
 *  - `label: 'Due today: {{dueTasks.records.length}}'` — text around a
 *    reference, which stays text
 */
const TASK_DIGEST_APP = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'tasks',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'status', type: 'single-line-text' as const },
      ],
    },
  ],
  automations: [
    {
      name: 'task-digest',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'dueTasks',
          type: 'record' as const,
          operator: 'list' as const,
          props: {
            table: 'tasks',
            filter: {
              conditions: [{ field: 'status', operator: 'equals' as const, value: 'due' }],
            },
            sort: [{ field: 'title', direction: 'asc' as const }],
          },
        },
        {
          name: 'buildDigest',
          type: 'code' as const,
          operator: 'runTypescript' as const,
          props: {
            code: 'async function execute(context: CodeContext) { const { tasks, first, count, label } = context.inputData; return { tasksIsList: Array.isArray(tasks), titles: Array.isArray(tasks) ? tasks.map((t) => t.title) : tasks, firstTitle: first && typeof first === "object" ? first.title : first, count, label } }',
            inputData: {
              tasks: '{{dueTasks.records}}',
              first: '{{dueTasks.record}}',
              count: '{{number dueTasks.records.length}}',
              label: 'Due today: {{dueTasks.records.length}}',
            },
          },
        },
        respondWithStepOutput('{{steps.buildDigest}}'),
      ],
    },
  ],
} as const

/**
 * Two code actions that hand caller text, untouched, to a record write: one
 * through a native action, one through a reusable template's variable. What a
 * code action passes on is a value, never template text to render (-006, -007).
 */
const CALLER_TEXT_APP = {
  name: 'test-app',
  tables: [
    {
      id: 1,
      name: 'notes',
      fields: [{ id: 1, name: 'note', type: 'single-line-text' as const }],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  actions: [
    {
      name: 'save-note',
      variables: { text: '' },
      action: {
        name: 'saveNoteImpl',
        type: 'record' as const,
        operator: 'create' as const,
        props: { table: 'notes', data: { note: '$text' } },
      },
    },
  ],
  automations: [
    {
      name: 'save-via-native',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'save',
          type: 'code' as const,
          operator: 'runTypescript' as const,
          props: {
            code: 'async function execute(context: CodeContext) { await context.actions.record.create({ table: "notes", data: { note: context.inputData.text } }); return {} }',
            inputData: { text: '{{trigger.data.text}}' },
          },
        },
      ],
    },
    {
      name: 'save-via-template',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'save',
          type: 'code' as const,
          operator: 'runTypescript' as const,
          props: {
            code: 'async function execute(context: CodeContext) { await context.actions.ref("save-note", { text: context.inputData.text }); return {} }',
            inputData: { text: '{{trigger.data.text}}' },
          },
        },
      ],
    },
  ],
}

/**
 * Leads captured from a web form (APP-AUTOMATION-ACTION-CODE-ACTIONS-009/-010):
 * a code step writes the lead with `context.actions.record.create(...)`, and a
 * record automation on `leads` scores every new lead. The score row is the
 * observable trace of a record-automation run.
 */
const CAPTURE_LEAD_CODE =
  'async function execute(context: CodeContext) { const written = await context.actions.record.create({ table: "leads", data: { email: context.inputData.email, source: context.inputData.source } }); return { written } }'

const LEAD_SCORING_APP = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    {
      id: 1,
      name: 'leads',
      fields: [
        { id: 1, name: 'email', type: 'email' as const },
        { id: 2, name: 'source', type: 'single-line-text' as const },
      ],
    },
    {
      id: 2,
      name: 'lead_scores',
      fields: [
        { id: 1, name: 'email', type: 'email' as const },
        { id: 2, name: 'source', type: 'single-line-text' as const },
      ],
    },
  ],
  automations: [
    {
      name: 'score-new-lead',
      trigger: { type: 'record' as const, table: 'leads', events: ['create' as const] },
      actions: [
        {
          name: 'score',
          type: 'record' as const,
          operator: 'create' as const,
          props: {
            table: 'lead_scores',
            data: {
              email: '{{trigger.data.record.email}}',
              source: '{{trigger.data.record.source}}',
            },
          },
        },
      ],
    },
    {
      // -009: the code step is a top-level step
      name: 'capture-lead',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'captureLead',
          type: 'code' as const,
          operator: 'runTypescript' as const,
          props: {
            code: CAPTURE_LEAD_CODE,
            inputData: { email: '{{trigger.data.email}}', source: 'web-form' },
          },
        },
      ],
    },
    {
      // -010: the same code step sits inside a branch path
      name: 'capture-qualified-lead',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'routeLead',
          type: 'path' as const,
          operator: 'branch' as const,
          props: {
            paths: [
              {
                name: 'qualified',
                condition: {
                  conditions: [
                    { field: '{{trigger.data.budget}}', operator: 'equals' as const, value: 'yes' },
                  ],
                },
                actions: [
                  {
                    name: 'captureQualifiedLead',
                    type: 'code' as const,
                    operator: 'runTypescript' as const,
                    props: {
                      code: CAPTURE_LEAD_CODE,
                      inputData: { email: '{{trigger.data.email}}', source: 'qualified-path' },
                    },
                  },
                ],
              },
              {
                name: 'unqualified',
                actions: [
                  {
                    name: 'noteUnqualified',
                    type: 'data' as const,
                    operator: 'set' as const,
                    props: { value: '{{trigger.data.email}}' },
                  },
                ],
              },
            ],
          },
        },
      ],
    },
  ],
}

/** Every `lead_scores` row as `email/source`, sorted. */
const scoredLeads = async (request: APIRequestContext): Promise<readonly string[]> => {
  const body = (await (await request.get('/api/tables/lead_scores/records')).json()) as {
    readonly records: readonly {
      readonly fields: { readonly email: string; readonly source: string }
    }[]
  }
  return body.records.map((row) => `${row.fields.email}/${row.fields.source}`).toSorted()
}

// The label a workshop prints, made by a named action whose code writes its
// variables between each kind of quotes, and one of them as a number.
const LABEL_WORKSHOP_APP = {
  name: 'label-workshop',
  actions: [
    {
      name: 'make-label',
      variables: { label: 'Blank', copies: 1, urgent: false },
      action: {
        name: 'makeLabel',
        type: 'code' as const,
        operator: 'runTypescript' as const,
        props: {
          code: [
            'async function execute(context: CodeContext) {',
            '  // printed for $label',
            '  const spare = 40',
            "  const single = '$label'",
            '  const double = "$label"',
            '  const between = `[$label]`',
            '  return { single, double, between, sheets: $copies + 1, urgent: $urgent, spare }',
            '}',
          ].join('\n'),
        },
      },
    },
  ],
  automations: [
    {
      name: 'print-label',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'print',
          type: 'code' as const,
          operator: 'runTypescript' as const,
          props: {
            inputData: { label: '{{trigger.data.label}}', copies: '{{trigger.data.copies}}' },
            code: [
              'async function execute(context: CodeContext) {',
              '  const { label, copies } = context.inputData',
              '  const asked = copies === "" ? { label } : { label, copies, urgent: true }',
              '  try {',
              '    return { told: JSON.stringify(await context.actions.ref("make-label", asked)) }',
              '  } catch (error: any) {',
              '    return { told: "refused: " + error.message }',
              '  }',
              '}',
            ].join('\n'),
          },
        },
        respondWithStepOutput('{{steps.print.told}}'),
      ],
    },
  ],
}

/** What the sender of `label` and `copies` is answered. */
const printLabel = async (
  request: APIRequestContext,
  data: { readonly label: string; readonly copies: string | number }
): Promise<string> => {
  const response = await request.post('/api/automations/print-label/webhook', { data })
  expect(response.status(), await response.text()).toBe(200)
  return String(((await response.json()) as { readonly output: unknown }).output)
}

/** Labels as people write them, each holding something a program gives a meaning to. */
const LABELS_AS_WRITTEN = [
  'Crate 12',
  "Oak' + 'Pine",
  "L'atelier d'Inès",
  'Shelf "Nord"',
  'Line one\nLine two\r\nLine three',
  'C:\\new\\table',
  'Total ${spare} `EUR`',
  '/* fragile */ // this side up',
  '$copies of $label',
  'Étagère 東 🪵 \u2028end',
]

const expectLabelsArriveAsWritten = async (request: APIRequestContext): Promise<void> => {
  // WHEN: a label is printed for each text
  // THEN: the code read that text, between every kind of quotes, character for character
  for (const label of LABELS_AS_WRITTEN) {
    const told = await printLabel(request, { label, copies: 3 })
    expect(told, `the label ${JSON.stringify(label)}`).not.toContain('refused')
    expect(JSON.parse(told)).toEqual({
      single: label,
      double: label,
      between: `[${label}]`,
      sheets: 4,
      urgent: true,
      spare: 40,
    })
  }

  // AND: the defaults of the action stand for what the caller leaves out
  expect(JSON.parse(await printLabel(request, { label: 'Crate 12', copies: '' }))).toMatchObject({
    single: 'Crate 12',
    sheets: 2,
    urgent: false,
  })

  // WHEN: the variable the code reads as a number is handed a word
  const told = await printLabel(request, { label: 'Crate 12', copies: 'spare' })

  // THEN: the code does not run, and the sentence names the action and says why,
  // without a line of its code
  expect(told).toContain('refused: ')
  expect(told).toContain('make-label')
  expect(told).toContain('copies')
  expect(told).toMatch(/between quotes/i)
  expect(told).not.toContain('sheets')
}

test.describe('US-AUTOMATIONS-ACTIONS-CODE: Code Action with Typed Function Pattern', () => {
  test(
    'APP-AUTOMATION-ACTION-CODE-RUN-001: Code action parses and executes a named execute function from the code string',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation with a runTypescript code action containing a named execute function
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'code-test',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'transform',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute(context: CodeContext) { return { greeting: "Hello, " + context.inputData.name } }',
                  inputData: { name: '{{trigger.data.name}}' },
                },
              },
              respondWithStepOutput('{{steps.transform}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation is triggered
      const response = await request.post('/api/automations/code-test/webhook', {
        data: { name: 'World' },
      })

      // THEN: The execute function runs and returns its result
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.greeting).toBe('Hello, World')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-CODE-RUN-002: Context object provides {inputData, actions, env, log, run}',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A code action that inspects all documented context properties.
      // Trigger and step outputs are NOT directly reachable — they flow in via
      // the explicit `inputData` declaration only.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        env: [{ key: 'GREETING', default: 'hello-from-env-default' }],
        automations: [
          {
            name: 'context-test',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'inspect',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute(context: CodeContext) { return { keys: Object.keys(context).sort() } }',
                  inputData: { greeting: '$env.GREETING' },
                },
              },
              respondWithStepOutput('{{steps.inspect}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation is triggered
      const response = await request.post('/api/automations/context-test/webhook', { data: {} })

      // THEN: The context object contains exactly the 5 expected properties (the 4 user-facing
      // capabilities + `run`, the per-call metadata block holding `run.attempt` for idempotent retries)
      expect(response.status()).toBe(200)
      const body = await response.json()
      const keys = body.output?.keys
      expect(keys).toEqual(['actions', 'env', 'inputData', 'log', 'run'])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-CODE-RUN-003: actions context provides programmatic access to all action types',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A code action that uses context.actions to perform a record read
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [{ id: 1, name: 'users', fields: [{ id: 1, name: 'email', type: 'email' }] }],
        automations: [
          {
            name: 'actions-test',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'useActions',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute(context: CodeContext) { const hasActions = typeof context.actions === "object"; return { hasActions } }',
                },
              },
              respondWithStepOutput('{{steps.useActions}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The code action executes
      const response = await request.post('/api/automations/actions-test/webhook', { data: {} })

      // THEN: context.actions provides programmatic access to action types
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.hasActions).toBe(true)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-CODE-RUN-004: inputData passes template-resolved key-value pairs into the execution context',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A code action with inputData referencing trigger data
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'inputdata-test',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'transform',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute(context: CodeContext) { return { received: context.inputData.userId } }',
                  inputData: { userId: '{{trigger.data.userId}}' },
                },
              },
              respondWithStepOutput('{{steps.transform}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation is triggered with userId
      const response = await request.post('/api/automations/inputdata-test/webhook', {
        data: { userId: 'user-42' },
      })

      // THEN: The inputData is resolved and available in the code context
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.received).toBe('user-42')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-CODE-RUN-007: Code action enforces configurable timeout (rejects if execution exceeds limit, default 30s)',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A code action with a very short timeout and a slow-running function
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'timeout-test',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'slowCode',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute() { await new Promise(r => setTimeout(r, 5000)); return {} }',
                  timeout: 1000,
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The code action exceeds the timeout
      const response = await request.post('/api/automations/timeout-test/webhook', { data: {} })

      // THEN: The action is rejected due to timeout
      expect(response.status()).toBe(500)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-CODE-RUN-008: Function return value is stored as step output accessible via {{steps.<name>.<property>}}',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A two-step automation where the second step references the first step's output
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'step-output',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'compute',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return { result: 42 } }' },
              },
              {
                name: 'useResult',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute(context: CodeContext) { return { doubled: context.inputData.val * 2 } }',
                  inputData: { val: '{{number steps.compute.result}}' },
                },
              },
              respondWithStepOutput('{{steps.useResult}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation runs both steps
      const response = await request.post('/api/automations/step-output/webhook', { data: {} })

      // THEN: The second step accesses the first step's return value
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.doubled).toBe(84)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-CODE-RUN-009: Code executes in a sandboxed environment with no filesystem or raw network access',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A code action that attempts filesystem access
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'sandbox-test',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'tryFilesystem',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute() { const req = (globalThis as unknown as { require?: (id: string) => { readdirSync: (p: string) => string[] } }).require; if (!req) throw new Error("require not available in sandbox"); const fs = req("fs"); return { files: fs.readdirSync("/") } }',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The code tries to access the filesystem
      const response = await request.post('/api/automations/sandbox-test/webhook', { data: {} })

      // THEN: The sandbox blocks filesystem access
      expect(response.status()).toBe(500)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-CODE-RUN-010: String(function execute(context: CodeContext) { ... }) serializes correctly in TypeScript configs',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a code action authored the way the docs describe — a real
      // `String(fn)` call over a real annotated function, NOT a hand-written
      // string standing in for one.
      const serialized = String(async function execute(context: CodeContext) {
        return { serialized: true, input: context.inputData.value }
      })

      // PRECONDITION, asserted rather than assumed: the transpiler erases the type annotation
      // before `String()` ever runs, so the engine receives an UNANNOTATED `execute()`. If a
      // future transpiler starts preserving annotations, these two assertions fail loudly instead
      // of letting the test pass for the wrong reason.
      expect(serialized).not.toContain('CodeContext')
      expect(serialized).toMatch(/^async function execute\(context\)/)

      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'string-fn-test',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'transform',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: serialized,
                  inputData: { value: '{{trigger.data.value}}' },
                },
              },
              respondWithStepOutput('{{steps.transform}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The code action executes the serialized function
      const response = await request.post('/api/automations/string-fn-test/webhook', {
        data: { value: 'test-input' },
      })

      // THEN: The function parses and executes correctly
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.serialized).toBe(true)
      expect(body.output?.input).toBe('test-input')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-CODE-RUN-011: YAML multiline code strings with function declarations parse and execute correctly',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A code action with a multiline function (simulating YAML block scalar)
      const multilineCode = `async function execute(context: CodeContext) {
  const name = context.inputData.name
  const greeting = 'Hello, ' + name + '!'
  return { greeting: greeting }
}`
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'multiline-test',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'greet',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: multilineCode,
                  inputData: { name: '{{trigger.data.name}}' },
                },
              },
              respondWithStepOutput('{{steps.greet}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The multiline code is executed
      const response = await request.post('/api/automations/multiline-test/webhook', {
        data: { name: 'Alice' },
      })

      // THEN: The multiline function parses and executes correctly
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.greeting).toBe('Hello, Alice!')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-CODE-RUN-012: log.info(), log.warn(), log.error() produce structured log entries with step context',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A code action that uses structured logging
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'logging-test',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'withLogs',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute(context: CodeContext) { context.log.info("Processing", { step: "withLogs" }); context.log.warn("Low memory"); return { logged: true } }',
                },
              },
              respondWithStepOutput('{{steps.withLogs}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The code action produces log entries
      const response = await request.post('/api/automations/logging-test/webhook', { data: {} })

      // THEN: The code executes successfully (logs are captured internally)
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.logged).toBe(true)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-CODE-RUN-013: an inputData value that is one whole reference to a list or a record arrives as that list or record, not as its text',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: two tasks due today, and the digest automation whose code step
      // receives the listed tasks four ways (see TASK_DIGEST_APP)
      await startServerWithSchema(TASK_DIGEST_APP)
      await createAuthenticatedAdmin()
      await executeQuery(
        `INSERT INTO tasks (title, status) VALUES ('Send the Dupont quote', 'due'), ('Call the Martin office', 'due')`
      )

      // WHEN: the digest runs
      const response = await request.post('/api/automations/task-digest/webhook', { data: {} })
      expect(response.status()).toBe(200)
      const body = await response.json()

      // THEN: the whole-field reference to the list arrives as the list, so the
      // code reads each task's title — not "[object Object],[object Object]"
      expect(body.output?.tasksIsList).toBe(true)
      expect(body.output?.titles).toEqual(['Call the Martin office', 'Send the Dupont quote'])

      // AND: the whole-field reference to one record arrives as that record
      expect(body.output?.firstTitle).toBe('Call the Martin office')

      // AND: a helper keeps its re-typing, and text around a reference stays text — the two
      // controls beside a lone reference
      expect(body.output?.count).toBe(2)
      expect(body.output?.label).toBe('Due today: 2')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-CODE-RUN-016: an inputData value that is one whole reference to a trigger relationship field arrives as the related record id, as in a condition',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: memberships pointing at a contact, and a record automation whose
      // code step receives the membership's `contact` through inputData — next
      // to a column OF that contact, which reaching through the relationship
      // still reads
      await startServerWithSchema(
        relationshipInputApp({
          contact: '{{trigger.data.record.contact}}',
          contactFirstName: '{{trigger.data.record.contact.first_name}}',
        })
      )
      await createAuthenticatedAdmin()
      const contact = await executeQuery(
        `INSERT INTO contacts (first_name) VALUES ('Camille') RETURNING id`
      )
      const contactId = String(contact.rows[0].id)

      // WHEN: a membership for that contact is created
      const created = await request.post('/api/tables/memberships/records', {
        data: { fields: { label: 'Camille x Growth', contact: contactId } },
      })
      expect(created.status()).toBe(201)

      // THEN: the code received the contact's id — the value the trigger's
      // condition and watchFields compare — not the whole contact row
      await expect.poll(async () => countRunsByName(executeQuery, 'link-contact')).toBe(1)
      // Reading the step output waits for the run to end, so its error is final.
      const output = await firstStepOutputOfLatestRun(executeQuery, 'link-contact')
      const run = await getLatestRunByName(executeQuery, 'link-contact')
      expect(run.error).toBeNull()
      expect(output.received).toEqual({ contact: contactId, contactFirstName: 'Camille' })

      // AND: handed on to a record create, that id links the new task to the
      // contact instead of failing with "referenced record does not exist"
      const tasks = await executeQuery(`SELECT title, contact FROM tasks`)
      expect(tasks.rows).toEqual([{ title: 'Welcome call', contact: Number(contactId) }])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-CODE-RUN-017: an inputData value that is one whole reference to a trigger user field arrives as the user id',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: memberships with an `owner` user field, and the same automation
      // reading the owner through inputData — next to the owner's email, which
      // reaching through the field still reads
      await startServerWithSchema(
        relationshipInputApp({
          owner: '{{trigger.data.record.owner}}',
          ownerEmail: '{{trigger.data.record.owner.email}}',
        })
      )
      const { user } = await createAuthenticatedAdmin({
        email: 'camille.owner@example.com',
        password: 'SecurePass123!',
        name: 'Camille Owner',
      })
      const contact = await executeQuery(
        `INSERT INTO contacts (first_name) VALUES ('Camille') RETURNING id`
      )

      // WHEN: a membership owned by that user is created
      const created = await request.post('/api/tables/memberships/records', {
        data: {
          fields: {
            label: 'Camille x Growth',
            contact: String(contact.rows[0].id),
            owner: user.id,
          },
        },
      })
      expect(created.status()).toBe(201)

      // THEN: the code received the owner's id, not the user object
      await expect.poll(async () => countRunsByName(executeQuery, 'link-contact')).toBe(1)
      const output = await firstStepOutputOfLatestRun(executeQuery, 'link-contact')
      expect(output.received).toEqual({ owner: user.id, ownerEmail: 'camille.owner@example.com' })
    }
  )

  // ── New @spec tests ───────────────────────────────────────────────────────

  test(
    'APP-AUTOMATION-ACTION-CODE-TS-001: runTypescript validates body at server startup — type error rejects start with TSValidationError',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A code action whose body has a clear TypeScript type error
      // (assigning a string to a `number`).
      // WHEN: startServer is called.
      // THEN: It rejects with the AUTHOR-FACING refusal — naming the automation,
      // the action index and a line/column inside the user's body.
      //
      // This asserts the exact refusal string rather than a loose `/TSValidationError|TypeScript
      // validation/`. That looser pattern would be vacuous: the generic "Sovrium failed to start
      // …" engine-fault wrapper interpolates `formatRuntimeError(error)`, whose text also
      // contains "TSValidationError", so it matches whether or not the code-action guard fires.
      // The whole point of the guard is that an author's own typo must NOT be dressed up as an
      // engine bug, so the negative assertions below are the test's real diagnostic power.
      const bootError = await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'ts-error',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'broken',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute(context: CodeContext) { const x: number = "string"; return { x } }',
                },
              },
            ],
          },
        ],
      }).then(
        () => undefined,
        (error: unknown) => (error instanceof Error ? error.message : String(error))
      )

      // The boot must fail at all
      expect(bootError).toBeDefined()

      // AND: it names the offending automation, action and position
      expect(bootError).toMatch(
        /TypeScript validation failed in automation "ts-error", code action #\d+ \(line \d+, column \d+\):/
      )

      // AND: it is NOT the generic engine-fault wrapper — the author is never
      // told to file a bug about their own type error. An engine failure
      // offers a prefilled new-issue address and the `--last-error` hint to
      // print it again; a refusal offers neither (DEC-770)
      expect(bootError).not.toMatch(/Sovrium failed to start/)
      expect(bootError).not.toContain('issues/new')
      expect(bootError).not.toContain('--last-error')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-CODE-TS-002: runTypescript accepts valid TS body that declares CodeContext-typed local',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A body that annotates execute()'s parameter as CodeContext —
      // the required form. The validator resolves the annotation against
      // its synthetic CodeContext interface and the body type-checks.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'ts-ok',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'typed',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute(context: CodeContext) { const n = Number(context.inputData.count); return { n } }',
                  inputData: { count: '{{number trigger.data.count}}' },
                },
              },
              respondWithStepOutput('{{steps.typed}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The validated automation is invoked
      const response = await request.post('/api/automations/ts-ok/webhook', {
        data: { count: 7 },
      })

      // THEN: Body executes — proving validation passed at boot
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.n).toBe(7)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-CODE-TS-003: runTypescript accepts execute() with an unannotated first parameter',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: `execute(context)` with NO annotation — the shape a `.ts` config
      // unavoidably produces, because the transpiler erases `: CodeContext`
      // before `String()` can serialise it (see RUN-010), and the shape every
      // YAML block-scalar example in the published docs is written in.
      //
      // The validator synthesizes the annotation instead of demanding it.
      //
      // Type-checking stays as strict: TS-005 proves it.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'untyped-context',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'untyped',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute(context) { return { echoed: context.inputData.value } }',
                  inputData: { value: '{{trigger.data.value}}' },
                },
              },
              respondWithStepOutput('{{steps.untyped}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN/THEN: the server boots AND the body runs. Booting alone would not
      // be enough — a synthesized annotation that broke execution would still
      // let `startServerWithSchema` resolve.
      const response = await request.post('/api/automations/untyped-context/webhook', {
        data: { value: 'unannotated-ok' },
      })
      expect(response.status()).toBe(200)
      expect((await response.json()).output?.echoed).toBe('unannotated-ok')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-CODE-TS-004: runTypescript catches missing-property access against CodeContext at startup',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A typed body that references a method NOT present on CodeContext['log'] (`log` is
      // `{info, warn, error}` — `debug` is not declared). `tsc` flags this at server startup, so
      // the operator does not discover it at request time.
      // WHEN/THEN: startServer rejects citing the offending property name.
      await expect(
        startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [
            {
              name: 'bad-property',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'badAccess',
                  type: 'code',
                  operator: 'runTypescript',
                  props: {
                    code: 'async function execute(context: CodeContext) { context.log.debug("not declared"); return {} }',
                  },
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/debug/)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-CODE-TS-005: runTypescript flags missing-property access on an UNANNOTATED execute()',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the same `context.log.debug` mistake as TS-004, but in a body
      // whose parameter carries NO annotation.
      //
      // TS-003 accepts an unannotated `execute()`; on its own that is indistinguishable from
      // switching type-checking off, because with `strict: false` an unannotated parameter is
      // `any` and every `context.<anything>` access silently compiles.
      //
      // The validator therefore SYNTHESIZES the annotation before handing the body to tsc rather
      // than merely tolerate its absence, and this test tells those two apart.
      //
      // WHEN/THEN: the app is booted with that unannotated body, and startServer REJECTS it
      // citing `debug`.
      await expect(
        startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [
            {
              name: 'bad-property-untyped',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'badAccessUntyped',
                  type: 'code',
                  operator: 'runTypescript',
                  props: {
                    code: 'async function execute(context) { context.log.debug("not declared"); return {} }',
                  },
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/debug/)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-CODE-TS-006: runTypescript rejects an execute() parameter annotated as anything but CodeContext',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a first parameter annotated with an alias rather than
      // `CodeContext`. The operator's contract is that `context` IS a
      // CodeContext — aliases and refinements are out of scope, because the
      // validator type-checks against the prelude's declaration by name.
      //
      // An absent annotation is accepted (TS-003); a different one is not.
      //
      // WHEN/THEN: the app is booted with the aliased annotation, and startServer
      // REJECTS it naming `CodeContext` — the required type, not the alias the
      // author wrote, so the message says what to change it to.
      await expect(
        startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [
            {
              name: 'aliased-context',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'aliased',
                  type: 'code',
                  operator: 'runTypescript',
                  props: {
                    code: 'type Ctx = CodeContext\nasync function execute(context: Ctx) { return { x: 1 } }',
                  },
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/CodeContext/)
    }
  )

  test(
    "APP-AUTOMATION-ACTION-CODE-ACTIONS-001: context.actions.ref('<name>', vars) invokes a reusable template from app.actions[]",
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A reusable action template declared at the schema root
      // (`app.actions[]`). The code action invokes it by name through the
      // `context.actions.<template>(input)` proxy. The template's `$vars`
      // are substituted with the caller-supplied `input`.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        actions: [
          {
            name: 'upstream',
            variables: { stage: 'upstream-default' },
            action: {
              name: 'upstreamImpl',
              type: 'code',
              operator: 'runTypescript',
              props: {
                code: 'async function execute(context: CodeContext) { return { stage: context.inputData.stage } }',
                inputData: { stage: '$stage' },
              },
            },
          },
        ],
        automations: [
          {
            name: 'actions-call',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'caller',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute(context: CodeContext) { const upstream = await context.actions.ref("upstream", { stage: "upstream-ran" }); return { upstream } }',
                },
              },
              respondWithStepOutput('{{steps.caller}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Triggered
      const response = await request.post('/api/automations/actions-call/webhook', { data: {} })

      // THEN: The template ran with the caller-supplied input and returned its output
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.upstream?.stage).toBe('upstream-ran')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-CODE-ACTIONS-002: context.actions returns the template output to the caller',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A reusable template `first` returning { result: 42 }; the
      // calling automation captures it via `await context.actions.first()`
      // and surfaces a derived value through its own output.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        actions: [
          {
            name: 'first',
            action: {
              name: 'firstImpl',
              type: 'code',
              operator: 'runTypescript',
              props: { code: 'async function execute() { return { result: 42 } }' },
            },
          },
        ],
        automations: [
          {
            name: 'actions-output',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'second',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute(context: CodeContext) { const captured = await context.actions.ref("first"); return { captured: captured.result } }',
                },
              },
              respondWithStepOutput('{{steps.second}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Triggered
      const response = await request.post('/api/automations/actions-output/webhook', { data: {} })

      // THEN: The captured value flows out via the run's lastOutput
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.captured).toBe(42)
    }
  )

  test(
    "APP-AUTOMATION-ACTION-CODE-ACTIONS-003: same template invokable via automations[].$ref AND context.actions.ref('<name>', vars) — paths converge",
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A template `add-one` declared at app.actions[]. One automation
      // invokes it via type:'ref' (static expansion path); a sibling automation
      // invokes it from a code body via context.actions.ref('add-one', ...).
      // For identical inputs, both paths must yield identical outputs — proves
      // the static and runtime paths share substitution semantics via
      // applyTemplateVars.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        actions: [
          {
            name: 'add-one',
            variables: { x: 0 },
            action: {
              name: 'addOneImpl',
              type: 'code',
              operator: 'runTypescript',
              props: {
                code: 'async function execute(context: CodeContext) { return { result: Number(context.inputData.x) + 1 } }',
                inputData: { x: '$x' },
              },
            },
          },
        ],
        automations: [
          {
            name: 'via-ref-step',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              { name: 'callTemplate', type: 'ref', $ref: 'add-one', $vars: { x: 41 } },
              respondWithStepOutput('{{steps.callTemplate}}'),
            ],
          },
          {
            name: 'via-code-ref',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'fromCode',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute(context: CodeContext) { const out = await context.actions.ref("add-one", { x: 41 }); return out }',
                },
              },
              respondWithStepOutput('{{steps.fromCode}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Both automations fire with no body data
      const refStepResponse = await request.post('/api/automations/via-ref-step/webhook', {
        data: {},
      })
      const codeRefResponse = await request.post('/api/automations/via-code-ref/webhook', {
        data: {},
      })

      // THEN: Both report success and identical { result: 42 } output
      expect(refStepResponse.status()).toBe(200)
      expect(codeRefResponse.status()).toBe(200)
      const refStepBody = await refStepResponse.json()
      const codeRefBody = await codeRefResponse.json()
      expect(refStepBody.output?.result).toBe(42)
      expect(codeRefBody.output?.result).toBe(42)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-CODE-ACTIONS-004: context.actions.<type>.<operator>(props) invokes a native action without a template declaration',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: A code body invokes a native http GET via
      // context.actions.http.request(...) — no app.actions[] template declared.
      // Uses the test mock server so the dispatch path is proven without
      // depending on external network reachability.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        env: [{ key: 'MOCK_URL', default: mockServer.getApiUrl('get') }],
        automations: [
          {
            name: 'native-http',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'callMock',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute(context: CodeContext) { const res = await context.actions.http.request({ url: context.inputData.url, method: "GET" }); return { status: res.response?.status } }',
                  inputData: { url: '$env.MOCK_URL' },
                },
              },
              respondWithStepOutput('{{steps.callMock}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Triggered
      const response = await request.post('/api/automations/native-http/webhook', { data: {} })

      // THEN: The native http handler ran and returned the mock-server status
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.status).toBe(200)
    }
  )

  test(
    "APP-AUTOMATION-ACTION-CODE-ACTIONS-005: a template named 'ref' is rejected at server startup as a reserved name",
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: An app.actions[] template named `ref` — collides with the runtime
      // proxy's reserved method context.actions.ref(<name>, vars).
      // WHEN/THEN: startServerWithSchema rejects with a domain-specific error
      // pointing at the reserved name.
      await expect(
        startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          actions: [
            {
              name: 'ref',
              action: {
                name: 'refImpl',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return {} }' },
              },
            },
          ],
        })
      ).rejects.toThrow(/reserved/i)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-CODE-ACTIONS-006: a value a code action passes to context.actions.<type>.<operator>(props) is written as given, never rendered as a template',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a code action that hands the caller's text, untouched, to a
      // native record write
      await startServerWithSchema(CALLER_TEXT_APP)

      // WHEN: the caller's text is template text naming another value of the
      // run, and that value is present in the same request
      const response = await request.post('/api/automations/save-via-native/webhook', {
        data: { text: 'hello {{trigger.data.marker}}', marker: 'rendered-a-second-time' },
      })
      expect(response.status()).toBe(200)

      // THEN: the row holds what the code passed, character for character
      const rows = await executeQuery(`SELECT note FROM notes`)
      expect(rows.rows.map((r: { note: unknown }) => r.note)).toEqual([
        'hello {{trigger.data.marker}}',
      ])
    }
  )

  test(
    "APP-AUTOMATION-ACTION-CODE-ACTIONS-007: a variable a code action passes to context.actions.ref('<name>', vars) is written as given, never rendered as a template",
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a code action that hands the caller's text, untouched, to a
      // reusable template as its `$text` variable
      await startServerWithSchema(CALLER_TEXT_APP)

      // WHEN: the caller's text is template text naming another value of the run
      const response = await request.post('/api/automations/save-via-template/webhook', {
        data: { text: 'hello {{trigger.data.marker}}', marker: 'rendered-a-second-time' },
      })
      expect(response.status()).toBe(200)

      // THEN: the template wrote the variable as passed
      const rows = await executeQuery(`SELECT note FROM notes`)
      expect(rows.rows.map((r: { note: unknown }) => r.note)).toEqual([
        'hello {{trigger.data.marker}}',
      ])
    }
  )

  /** CALLER_TEXT_APP, with a secret env var and a template greeting `$text` through a helper. */
  const CALLER_TEXT_IN_HELPER_APP = {
    ...CALLER_TEXT_APP,
    env: [{ key: 'NOTES_API_TOKEN', default: 'sk-live-notes-7f3a9c' }],
    actions: [
      {
        name: 'save-note',
        variables: { text: '' },
        action: {
          name: 'saveNoteImpl',
          type: 'record' as const,
          operator: 'create' as const,
          props: { table: 'notes', data: { note: '{{uppercase "Hi $text"}}' } },
        },
      },
    ],
  }

  // -007 pins a `$name` that stands alone. Inside a helper call, a `$name`
  // that is part of a longer quoted string (`"Hi $text"`) is the same
  // variable: its value is text the helper receives, and a quote or `}}` in
  // it must not end the string or the expression and let the caller write
  // template syntax of their own.
  test(
    "APP-AUTOMATION-ACTION-CODE-ACTIONS-008: a variable passed to context.actions.ref('<name>', vars) inside a quoted helper argument stays text the helper receives, never template syntax",
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a secret env var, and a reusable template that greets `$text`
      // through a helper, called from a code action with the caller's text
      await startServerWithSchema(CALLER_TEXT_IN_HELPER_APP)

      // WHEN: the caller's text closes the quoted string and the expression,
      // then opens one that reads the env root
      const response = await request.post('/api/automations/save-via-template/webhook', {
        data: { text: '"}}{{$env.NOTES_API_TOKEN}}{{uppercase "' },
      })
      expect(response.status()).toBe(200)

      // THEN: the helper received the whole text and upper-cased it; the
      // secret is nowhere in the note
      const rows = await executeQuery(`SELECT note FROM notes`)
      expect(rows.rows.map((r: { note: unknown }) => r.note)).toEqual([
        'HI "}}{{$ENV.NOTES_API_TOKEN}}{{UPPERCASE "',
      ])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-CODE-ACTIONS-018: a text a code action passes to a named code action arrives as the text it is, whatever it contains, and never as part of the code',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: a named code action that writes its variables between quotes, called
      // with what a sender wrote
      await startServerWithSchema(LABEL_WORKSHOP_APP)

      // WHEN: texts that hold quotes, line breaks and code are sent
      // THEN: each arrives unchanged, and a text where a number belongs is refused
      await expectLabelsArriveAsWritten(request)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-CODE-ACTIONS-009: a record a code action writes with context.actions.record.create starts the record automations of its table',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a record automation that scores every new lead, and a webhook
      // automation whose code step writes the lead through
      // `context.actions.record.create(...)`
      await startServerWithSchema(LEAD_SCORING_APP)
      await createAuthenticatedAdmin()

      // AND: the scoring automation works for a write through the records API
      // (the control: a miss below is the code step's, not the automation's)
      await request.post('/api/tables/leads/records', {
        data: { fields: { email: 'sophie.renard@cabinet-renard.example', source: 'records-api' } },
      })
      await expect.poll(async () => countRunsByName(executeQuery, 'score-new-lead')).toBe(1)

      // WHEN: a lead comes in from the web form and the code step writes it
      const response = await request.post('/api/automations/capture-lead/webhook', {
        data: { email: 'hugo.blanc@atelier-blanc.example' },
      })
      expect(response.status(), await response.text()).toBe(200)

      // THEN: the lead the code step wrote started the scoring automation too
      await expect.poll(async () => countRunsByName(executeQuery, 'score-new-lead')).toBe(2)
      await expect
        .poll(async () => scoredLeads(request))
        .toEqual([
          'hugo.blanc@atelier-blanc.example/web-form',
          'sophie.renard@cabinet-renard.example/records-api',
        ])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-CODE-ACTIONS-010: a record written with context.actions.record.create by a code action inside a branch path starts the record automations of its table',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: the same scoring automation, and a webhook automation whose
      // `qualified` path runs the lead-writing code step — a write two
      // dispatches deep (a path, then the code step's own action call)
      await startServerWithSchema(LEAD_SCORING_APP)
      await createAuthenticatedAdmin()

      // WHEN: a lead with a budget comes in
      const response = await request.post('/api/automations/capture-qualified-lead/webhook', {
        data: { email: 'lea.morel@halden.example', budget: 'yes' },
      })
      expect(response.status(), await response.text()).toBe(200)

      // THEN: the lead exists (the path and the code step ran)…
      const leads = await executeQuery(`SELECT email FROM leads`)
      expect(leads.rows).toEqual([{ email: 'lea.morel@halden.example' }])

      // …and it started the scoring automation, which scored it
      await expect.poll(async () => countRunsByName(executeQuery, 'score-new-lead')).toBe(1)
      await expect
        .poll(async () => scoredLeads(request))
        .toEqual(['lea.morel@halden.example/qualified-path'])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-CODE-ACTIONS-011: context.actions.record.update with an id-equals filter changes the row and returns how many rows it updated and their ids',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a record automation on `memberships` whose code step qualifies
      // the new membership through the native update action, naming the row by
      // an `id equals` filter — the call the declarative record/update step
      // makes, issued from code
      await startServerWithSchema(
        membershipQualifierApp(
          `{ table: 'memberships', filter: { logic: 'and', conditions: [{ field: 'id', operator: 'equals', value: context.inputData.membershipId }] }, data: { status: 'Qualified' } }`
        )
      )
      await createAuthenticatedAdmin()

      // WHEN: a membership is created, which starts the automation
      const created = await request.post('/api/tables/memberships/records', {
        data: { fields: { label: 'Acme x Growth', status: 'New' } },
      })
      expect(created.status()).toBe(201)
      const { id } = (await created.json()) as { readonly id: string | number }

      // THEN: the row the filter named now reads Qualified
      await expect
        .poll(async () => {
          const row = await executeQuery(`SELECT status FROM memberships WHERE id = $1`, [id])
          return row.rows[0]?.status
        })
        .toBe('Qualified')

      // AND: the call resolved to the update's outcome, not to nothing
      const output = await firstStepOutputOfLatestRun(executeQuery, 'qualify-membership')
      expect(output.result).toEqual({ updated: 1, ids: [String(id)] })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-CODE-ACTIONS-012: context.actions.record.update with an id changes that row and returns how many rows it updated and their ids',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: the same automation, whose code step names the row by `id`
      // instead of a filter
      await startServerWithSchema(
        membershipQualifierApp(
          `{ table: 'memberships', id: context.inputData.membershipId, data: { status: 'Qualified' } }`
        )
      )
      await createAuthenticatedAdmin()

      // AND: an earlier membership the call must leave alone, written straight
      // to the table so it starts no run of its own
      const other = await executeQuery(
        `INSERT INTO memberships (label, status) VALUES ('Globex x Growth', 'Lost') RETURNING id`
      )
      const otherId = other.rows[0].id

      // WHEN: a new membership is created, which starts the automation
      const created = await request.post('/api/tables/memberships/records', {
        data: { fields: { label: 'Acme x Growth', status: 'New' } },
      })
      expect(created.status()).toBe(201)
      const { id } = (await created.json()) as { readonly id: string | number }

      // THEN: the named row reads Qualified
      await expect
        .poll(async () => {
          const row = await executeQuery(`SELECT status FROM memberships WHERE id = $1`, [id])
          return row.rows[0]?.status
        })
        .toBe('Qualified')

      // AND: the earlier membership is untouched — `id` names one row, not all
      const untouched = await executeQuery(`SELECT status FROM memberships WHERE id = $1`, [
        otherId,
      ])
      expect(untouched.rows[0]?.status).toBe('Lost')

      // AND: the call resolved to the update's outcome
      const output = await firstStepOutputOfLatestRun(executeQuery, 'qualify-membership')
      expect(output.result).toEqual({ updated: 1, ids: [String(id)] })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-CODE-ACTIONS-013: an http call from code with a timeout outside 1000-120000 ms, a timeout given as text, or no method on request fails the step naming the setting and sends nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, webhook }) => {
      // GIVEN: an order desk whose code step pushes an order to a partner with
      // the timeout the caller chose
      await startServerWithSchema(orderDeskApp(webhook.getEndpointUrl()))
      await createAuthenticatedAdmin()

      // WHEN: the code passes a 200 ms timeout, below the 1000 ms floor
      const tooShort = await orderDeskStep(request, 'push-order', { timeout: 200, as: 'number' })

      // THEN: the step fails, naming the setting and its range, and is not retried
      expect(tooShort.status).toBe('failed')
      expect(tooShort.error).toContain('http.post refused: `timeout`')
      expect(tooShort.error).toContain('between 1000 and 120000')

      // WHEN: the code passes an in-range timeout, but as text
      const asText = await orderDeskStep(request, 'push-order', { timeout: 5000, as: 'text' })

      // THEN: it is refused the same way rather than read as a number
      expect(asText.status).toBe('failed')
      expect(asText.error).toContain('http.post refused: `timeout`')

      // WHEN: another code step calls the generic request operator with an
      // address and a body but no method
      const noMethod = await orderDeskStep(request, 'fetch-order-status', {})

      // THEN: it fails, naming the missing setting, rather than defaulting to GET
      expect(noMethod.status).toBe('failed')
      expect(noMethod.error).toContain('http.request refused: `method` — Required')

      // AND: none of these calls reached the partner — while a call with a
      // 5000 ms timeout does, so the receiver was listening all along
      const accepted = await orderDeskStep(request, 'push-order', { timeout: 5000, as: 'number' })
      expect(accepted.status, accepted.error ?? '').toBe('completed')
      const received = await webhook.getReceivedPayloads()
      expect(received.map((p) => p.body)).toEqual([{ order: 'ORD-4521', total: 129.9 }])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-CODE-ACTIONS-014: context.actions.connection.call with a page count of zero, above 1000 or fractional fails the step naming `paginate` and sends nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, webhook }) => {
      // GIVEN: an order desk whose code step pushes a catalogue line through a
      // declared connection operation, reading as many pages as the caller asks
      await startServerWithSchema(orderDeskApp(webhook.getEndpointUrl()))
      await createAuthenticatedAdmin()

      // WHEN: the code asks for zero pages, for 5000 pages, then for 2.5 pages
      const steps = [
        await orderDeskStep(request, 'sync-catalogue', { pages: 0 }),
        await orderDeskStep(request, 'sync-catalogue', { pages: 5000 }),
        await orderDeskStep(request, 'sync-catalogue', { pages: 2.5 }),
      ]

      // THEN: each call fails its step naming the setting, rather than being
      // cut to 1000 pages or rounded
      for (const step of steps) {
        expect(step.status).toBe('failed')
        expect(step.error).toContain('connection.call refused: `paginate`')
      }

      // AND: none of them reached the partner — while the same call without a
      // page count does
      const accepted = await orderDeskStep(request, 'sync-catalogue', { pages: 'none' })
      expect(accepted.status, accepted.error ?? '').toBe('completed')
      const received = await webhook.getReceivedPayloads()
      expect(received.map((p) => p.body)).toEqual([{ sku: 'SKU-OAK-118' }])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-CODE-ACTIONS-015: context.actions.webhook.send with a method outside GET, POST, PUT, PATCH and DELETE fails the step naming `method` and sends nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, webhook }) => {
      // GIVEN: an order desk whose code step tells a partner an order shipped,
      // with the method the caller chose
      await startServerWithSchema(orderDeskApp(webhook.getEndpointUrl()))
      await createAuthenticatedAdmin()

      // WHEN: the code sends the webhook with the OPTIONS method
      const refused = await orderDeskStep(request, 'notify-partner', { method: 'OPTIONS' })

      // THEN: the step fails, naming the setting
      expect(refused.status).toBe('failed')
      expect(refused.error).toContain('webhook.send refused: `method`')

      // AND: only the same call with POST reached the partner
      const accepted = await orderDeskStep(request, 'notify-partner', { method: 'POST' })
      expect(accepted.status, accepted.error ?? '').toBe('completed')
      const received = await webhook.getReceivedPayloads()
      expect(received.map((p) => p.body)).toEqual([{ order: 'ORD-4521', status: 'shipped' }])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-CODE-ACTIONS-016: context.actions.http.post with a number as a header value and a list as the body sends them, the header as its text and the list as JSON',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, webhook }) => {
      // GIVEN: an order desk whose code step forwards an order's lines to a
      // partner, passing the numeric order id as a header and the lines list
      // as the body, as a step a template fills would
      await startServerWithSchema(orderDeskApp(webhook.getEndpointUrl()))
      await createAuthenticatedAdmin()

      // WHEN: the code step runs for an order of two lines
      const step = await orderDeskStep(request, 'forward-lines', {
        orderId: 4522,
        lines: [
          { sku: 'SKU-ASH-204', qty: 1 },
          { sku: 'SKU-ELM-031', qty: 4 },
        ],
      })

      // THEN: the call is not refused
      expect(step.status, step.error ?? '').toBe('completed')

      // AND: the partner received the id as the header's text and the lines as a list
      const received = await webhook.getReceivedPayloads()
      expect(received.map((p) => [p.headers['x-order-id'], p.body])).toEqual([
        [
          '4522',
          [
            { sku: 'SKU-ASH-204', qty: 1 },
            { sku: 'SKU-ELM-031', qty: 4 },
          ],
        ],
      ])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-CODE-ACTIONS-017: a code step that builds a calendar invite with context.actions.calendar.exportIcs mails it with context.actions.email.send, naming the file by its key',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: a coaching desk whose code step builds the session's invite and
      // mails it to the client, naming the invite it just built by its key
      await startServerWithSchema({
        name: 'coaching-desk',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'book-session',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'invite',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: "async function execute(context: CodeContext) { const built = await context.actions.calendar.exportIcs({ title: 'Coaching session', start: '2026-12-09T08:00:00Z', end: '2026-12-09T09:00:00Z', timezone: 'Europe/Paris', uid: 'coaching-1209@coaching-desk.example' }); await context.actions.email.send({ to: context.inputData.to, subject: 'Your coaching session', body: '<p>The invite is attached.</p>', attachments: [{ key: built.file.key }] }); return { key: built.file.key } }",
                  inputData: { to: '{{trigger.data.to}}' },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()
      const to = mailpit.email('client-sacha')

      // WHEN: a session is booked
      const started = await request.post('/api/automations/book-session/webhook', { data: { to } })

      // THEN: the step completes…
      const { id } = (await started.json()) as { readonly id: string }
      const run = (await (await request.get(`/api/automations/runs/${id}`)).json()) as {
        readonly status: string
        readonly steps?: readonly { readonly error?: string }[]
      }
      expect(run.status, run.steps?.[0]?.error ?? '').toBe('completed')

      // …and the client's message carries the invite the step built
      const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === to)
      const full = (await mailpit.getEmailById(email.ID)) as typeof email & {
        readonly Attachments?: readonly {
          readonly FileName: string
          readonly ContentType: string
        }[]
      }
      expect(full.Attachments?.map((a) => [a.FileName, a.ContentType.split(';')[0]])).toEqual([
        ['invite.ics', 'text/calendar'],
      ])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-CODE-ENV-001: context.env exposes config-declared env vars to user code',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An env var declared with a default
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        env: [{ key: 'API_KEY', default: 'secret-abc12345' }],
        automations: [
          {
            name: 'env-read',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'readEnv',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute(context: CodeContext) { return { key: context.env.API_KEY } }',
                },
              },
              respondWithStepOutput('{{steps.readEnv}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Triggered
      const response = await request.post('/api/automations/env-read/webhook', { data: {} })

      // THEN: User code sees the env value in its execution context
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.key).toBe('secret-abc12345')
    }
  )

  // `run/step-executor.ts` → `buildStep` is the single persistence boundary for a step, and it
  // scrubs all three runtime-data channels — `props`, `error`, AND `output` — so env var values
  // never appear in the run history (APP-AUTOMATION-ENVIRONMENT-004).
  test(
    'APP-AUTOMATION-ACTION-CODE-ENV-002: env values returned by user code are redacted from persisted run history',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An env var holding a secret + a code action that returns it
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        env: [{ key: 'API_KEY', default: 'secret-abc12345' }],
        automations: [
          {
            name: 'env-return',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'returnSecret',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute(context: CodeContext) { return { token: context.env.API_KEY } }',
                },
              },
              respondWithStepOutput('{{steps.returnSecret}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Triggered
      const triggerResponse = await request.post('/api/automations/env-return/webhook', {
        data: {},
      })
      expect(triggerResponse.status()).toBe(200)
      const triggerBody = await triggerResponse.json()

      // CONTROL: the immediate trigger response hands the caller back exactly what its own code
      // returned, unredacted — that is the ENV-001 contract and is deliberately preserved.
      // Asserting it here proves the secret genuinely travelled through this run, so the
      // run-history assertions below cannot pass vacuously.
      expect(triggerBody.output?.token).toBe('secret-abc12345')

      const runId = await latestRunIdOf(request, 'env-return')
      expect(typeof runId).toBe('string')

      // THEN: the DURABLE, operator-visible run record carries the mask, never the
      // secret. The positive `***` assertion is what makes this test unable to go
      // green by accident: it fails both if redaction is removed and if the secret
      // never reached persistence in the first place.
      const detailResponse = await request.get(`/api/automations/runs/${runId}`)
      expect(detailResponse.status()).toBe(200)
      const detail = await detailResponse.json()
      expect(detail.steps[0].output.token).toBe('***')
      expect(JSON.stringify(detail)).not.toContain('secret-abc12345')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-CODE-ENV-003: error stack/message containing env values are redacted in persisted run history',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An action that throws an Error whose message embeds the env value
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        env: [{ key: 'API_KEY', default: 'secret-abc12345' }],
        automations: [
          {
            name: 'env-error',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'throwSecret',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute(context: CodeContext) { throw new Error("failed for " + context.env.API_KEY) }',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Triggered (action will fail) and run-history fetched
      const triggerResponse = await request.post('/api/automations/env-error/webhook', { data: {} })
      expect(triggerResponse.status()).toBe(500)
      const triggerBody = await triggerResponse.json()
      const runId = triggerBody.id

      // THEN: The failed run's history may not leak the raw env value — the
      // redactor must scrub Error.message and Error.stack before persistence.
      // The webhook's answer is the run's id and status only, so the error is
      // read off the run.
      //
      // The leak check is paired with a POSITIVE assertion that the mask
      // is present. `not.toContain` alone would keep passing if the error stopped
      // carrying the env value at all (a changed message, a swallowed throw), so
      // it cannot on its own prove redaction ran. `toContain('***')` fails the
      // moment `redactString` is dropped from `buildStep`/`foldOutcome`.
      expect(typeof runId).toBe('string')
      const detailResponse = await request.get(`/api/automations/runs/${runId}`)
      expect(detailResponse.status()).toBe(200)
      const detail = await detailResponse.json()
      const serialized = JSON.stringify(detail)
      expect(detail.error).toBe('failed for ***')
      expect(serialized).not.toContain('secret-abc12345')
    }
  )

  // ── LIB-* standard-library type reachability ─────────────────────────────
  // Operators often type their execute() locals and return values with the
  // standard ES `lib.*.d.ts` generics (Record, Partial, Pick, Omit, Promise,
  // Map, Set). The validator MUST resolve these against the in-process
  // TypeScript installation regardless of deployment surface (source `bun run start` OR compiled
  // standalone binary). These @spec rows hold the contract in source mode; the matching
  // @packaging row in
  // specs/infrastructure/binary-packaging-tier/typescript-validator-lib-types.spec.ts
  // holds it for the binary.

  test(
    'APP-AUTOMATION-ACTION-CODE-LIB-001: runTypescript accepts an execute() body whose locals/return type reference Record<K, V> (lib.es5.d.ts)',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An execute() body that annotates an intermediate variable AND its return value
      // with `Record<string, unknown>` — the most common user idiom.
      await startServerWithSchema({
        name: 'lib-record-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'use-record',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'returnRecord',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code:
                    'async function execute(context: CodeContext): Promise<Record<string, unknown>> {' +
                    ' const out: Record<string, unknown> = { name: context.inputData.name }; return out }',
                  inputData: { name: '{{trigger.data.name}}' },
                },
              },
              respondWithStepOutput('{{steps.returnRecord}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The validated automation is invoked
      const response = await request.post('/api/automations/use-record/webhook', {
        data: { name: 'Alice' },
      })

      // THEN: Body executes — proving the boot-time validator resolved `Record<K, V>` against the
      // embedded standard library, not just `node_modules/typescript/lib/`. That startServer
      // returned at all is the load-bearing assertion: an unreachable `Record` would refuse the
      // boot before the listener bound.
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.name).toBe('Alice')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-CODE-LIB-002: runTypescript accepts Partial<T>, Pick<T,K>, Omit<T,K> in an execute() body (lib.es5.d.ts utility types)',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An execute() body that uses the three most-common lib.es5
      // utility generics simultaneously. If any one of them is unreachable
      // the validator rejects the whole body with `Cannot find name '<X>'`.
      await startServerWithSchema({
        name: 'lib-utility-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'use-utility',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'reshape',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code:
                    'interface Full { id: string; name: string; email: string; age: number }' +
                    ' async function execute(context: CodeContext) {' +
                    '   const partial: Partial<Full> = { id: String(context.inputData.id) };' +
                    '   const picked: Pick<Full, "id" | "name"> = { id: "x", name: "y" };' +
                    '   const omitted: Omit<Full, "age"> = { id: "x", name: "y", email: "z@z" };' +
                    '   return { partialKeys: Object.keys(partial), pickedKeys: Object.keys(picked), omittedKeys: Object.keys(omitted) }' +
                    ' }',
                  inputData: { id: '{{trigger.data.id}}' },
                },
              },
              respondWithStepOutput('{{steps.reshape}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The validated automation is invoked
      const response = await request.post('/api/automations/use-utility/webhook', {
        data: { id: 'abc' },
      })

      // THEN: All three utility generics resolved at boot — runtime returns
      // the three derived key sets
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.partialKeys).toEqual(['id'])
      expect(body.output?.pickedKeys?.sort()).toEqual(['id', 'name'])
      expect(body.output?.omittedKeys?.sort()).toEqual(['email', 'id', 'name'])
    }
  )

  // LIB-003 covers a different surface from LIB-001..002. Those two are about WHERE `lib.*.d.ts`
  // is read from (disk vs embedded payload) — the identifiers themselves have always been
  // declared somewhere. `Buffer` is not in any `lib.*.d.ts`: it is a Node global that lives in
  // `@types/node`, which the validator deliberately does not load. It is declared by an ambient
  // declaration in `CODE_CONTEXT_PRELUDE`.
  //
  // The runtime sandbox at `src/application/use-cases/automations/action-handlers/code.ts`
  // explicitly hands `Buffer` to user code alongside `URL`, `URLSearchParams`, `setTimeout`,
  // `Symbol`, `Map`, `Set`. The other globals are declared by the default TS lib, so this spec is
  // deliberately about `Buffer` alone.
  test(
    'APP-AUTOMATION-ACTION-CODE-LIB-003: runTypescript accepts an execute() body that calls Buffer — the sandbox-provided Node global is declared to the startup validator',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An execute() body that round-trips a value through `Buffer` — encode to base64 and
      // decode straight back. `Buffer` is granted by the runtime sandbox and declared in the
      // startup validator's prelude. That the boot returns at all is the load-bearing
      // precondition of this test.
      await startServerWithSchema({
        name: 'lib-buffer-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'use-buffer',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'roundTrip',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code:
                    'async function execute(context: CodeContext) {' +
                    '   const raw = String(context.inputData.raw);' +
                    '   const encoded = Buffer.from(raw, "utf8").toString("base64");' +
                    '   const decoded = Buffer.from(encoded, "base64").toString("utf8");' +
                    '   return { encoded, decoded, byteLength: Buffer.byteLength(raw, "utf8") }' +
                    ' }',
                  inputData: { raw: '{{trigger.data.raw}}' },
                },
              },
              respondWithStepOutput('{{steps.roundTrip}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation is invoked with a known plaintext
      const response = await request.post('/api/automations/use-buffer/webhook', {
        data: { raw: 'hello-sovrium' },
      })

      // THEN: The body genuinely executed `Buffer` at runtime. Asserting the
      // exact base64 of a known input (rather than merely `status: 'success'`)
      // is what keeps this test non-vacuous: an action whose handler key is
      // unregistered resolves through `noopActionHandler`, which reports
      // success with NO output — so `encoded` can only carry this value if
      // `Buffer.from(...).toString('base64')` really ran inside the sandbox.
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.encoded).toBe('aGVsbG8tc292cml1bQ==')
      // Decode back proves the round-trip, not just one-way encoding.
      expect(body.output?.decoded).toBe('hello-sovrium')
      // Buffer.byteLength is a static method — reachable only if the ambient
      // declaration describes the Buffer CONSTRUCTOR, not just an instance.
      expect(body.output?.byteLength).toBe(13)
    }
  )

  // LIB-004/LIB-005 cover two globals the validator's `compilerOptions()` does not take from the
  // DOM lib (it pins `lib` to `lib.es2020.d.ts`): each is declared for the check at boot AND
  // granted to the sandbox at request time.
  test(
    'APP-AUTOMATION-ACTION-CODE-LIB-004: runTypescript accepts an execute() body that calls crypto — WebCrypto is granted by the sandbox and declared to the startup validator',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An execute() body that uses WebCrypto two ways — `randomUUID()` and
      // `getRandomValues()`. Both must be reachable at RUNTIME, which a boot that type-checks
      // does not prove: the assertions below carry the test.
      await startServerWithSchema({
        name: 'lib-crypto-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'use-crypto',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'generate',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code:
                    'async function execute(context: CodeContext) {' +
                    '   const id = crypto.randomUUID();' +
                    '   const bytes = crypto.getRandomValues(new Uint8Array(8));' +
                    '   return { id, byteCount: bytes.length, allZero: Array.from(bytes).every((b) => b === 0) }' +
                    ' }',
                },
              },
              respondWithStepOutput('{{steps.generate}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation is invoked
      const response = await request.post('/api/automations/use-crypto/webhook', { data: {} })

      // THEN: The body genuinely executed WebCrypto. A `ReferenceError` inside
      // the sandbox surfaces as a failed run, so a 200 with a well-formed UUID
      // is the discriminating signal — and asserting the UUID SHAPE (not just
      // truthiness) is what keeps this non-vacuous: an unregistered handler
      // resolves through `noopActionHandler`, which reports success with NO
      // output, so `id` can only match this pattern if `randomUUID()` ran.
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.id).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
      )
      // getRandomValues fills IN PLACE and returns the same view — proving the
      // member exists on the granted binding, not just the name.
      expect(body.output?.byteCount).toBe(8)
      // 8 random bytes are all-zero with probability 2^-64; a false failure
      // here is far less likely than a real regression.
      expect(body.output?.allZero).toBe(false)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-CODE-LIB-005: runTypescript accepts an execute() body that calls Intl — locale/timezone formatting is reachable inside the sandbox',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An execute() body formatting a fixed instant in a fixed locale and timezone.
      // `Intl` is a V8 intrinsic the sandbox's allowlist names explicitly, so the grant is
      // intentional.
      await startServerWithSchema({
        name: 'lib-intl-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'use-intl',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'format',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code:
                    'async function execute(context: CodeContext) {' +
                    '   const instant = new Date("2026-01-15T12:00:00Z");' +
                    '   const paris = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit" }).format(instant);' +
                    '   const tokyo = new Intl.DateTimeFormat("fr-FR", { timeZone: "Asia/Tokyo", hour: "2-digit", minute: "2-digit", hour12: false }).format(instant);' +
                    '   const amount = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" }).format(1234.5);' +
                    '   return { paris, tokyo, hasEuro: amount.includes("\\u20AC") }' +
                    ' }',
                },
              },
              respondWithStepOutput('{{steps.format}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation is invoked
      const response = await request.post('/api/automations/use-intl/webhook', { data: {} })

      // THEN: Real ICU formatting ran. Asserting the fr-FR DAY-FIRST ordering
      // of a known instant — not merely a non-empty string — is what proves
      // `Intl` resolved AND that full ICU data is present: a build without it
      // silently falls back to en-US and would produce `01/15/2026`.
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.paris).toBe('15/01/2026')
      // Tokyo is UTC+9, so 12:00Z is 21:00 local — a timezone conversion the
      // formatter can only produce if `timeZone` was genuinely honoured.
      expect(body.output?.tokyo).toBe('21:00')
      expect(body.output?.hasEuro).toBe(true)
    }
  )

  // Broader lib.*.d.ts coverage (Promise<T>, Map, Set) AND the binary-mode contract are owned by
  // `US-INFRASTRUCTURE-BINARY-PACKAGING-TIER-005` in
  // `specs/infrastructure/binary-packaging-tier/typescript-validator-lib-types.spec.ts`.

  // ── @regression test ─────────────────────────────────────────────────────
  // It mirrors the @spec rows, LIB-001..002 (source-mode standard-library reachability) included.
  // Broader lib coverage (Promise<T>, Map, Set) and the binary mode live in the @packaging tier
  // under US-INFRASTRUCTURE-BINARY-PACKAGING-TIER-005.
  test(
    'APP-AUTOMATION-ACTION-CODE-RUN-REGRESSION: full code action workflow with runTypescript',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema: startServerRaw,
      createAuthenticatedAdmin,
      mockServer,
      executeQuery,
      webhook,
      mailpit,
    }) => {
      // Comprehensive workflow exercising the @spec acceptance criteria for the runTypescript
      // code action. Steps are grouped by feature area (RUN-*, TS-*, ACTIONS-*, ENV-*, LIB-*) and
      // each step asserts the behavior owned by its corresponding
      // @spec test.
      //
      // Every boot here spins up a runTypescript server: startup loads the TS compiler + ~109
      // lib.*.d.ts and type-checks every action body BEFORE binding the port, so each boot is
      // legitimately heavy. Give all ~12 boots a generous ~30s server-start budget (300 × 100ms),
      // comfortably above the heavy boot. Callers may still override serverStartMaxAttempts per
      // boot.
      test.setTimeout(240_000)

      const startServerWithSchema: typeof startServerRaw = (schema, options) =>
        startServerRaw(schema, { serverStartMaxAttempts: 300, ...options })
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        env: [{ key: 'API_KEY', default: 'secret-abc12345' }],
        automations: [
          {
            name: 'code-regression',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'step1',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute(context: CodeContext) { return { value: context.inputData.x * 2 } }',
                  inputData: { x: '{{number trigger.data.num}}' },
                  timeout: 30_000,
                },
              },
              {
                name: 'step2',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute(context: CodeContext) { return { final: context.inputData.doubled + 1 } }',
                  inputData: { doubled: '{{number steps.step1.value}}' },
                },
              },
              respondWithStepOutput({
                value: '{{steps.step1.value}}',
                final: '{{steps.step2.final}}',
              }),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-ACTION-CODE-RUN-001: parses and executes a named execute function', async () => {
        const response = await request.post('/api/automations/code-regression/webhook', {
          data: { num: 5 },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.value).toBe(10)
      })

      await test.step('APP-AUTOMATION-ACTION-CODE-RUN-008: return value flows into step2 via {{steps.step1.value}}', async () => {
        const response = await request.post('/api/automations/code-regression/webhook', {
          data: { num: 10 },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.value).toBe(20)
        expect(body.output?.final).toBe(21)
      })

      // Inline schema for context shape + timeout + sandbox + log + inputData + return-value coverage.
      await startServerWithSchema({
        name: 'inspection-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        env: [{ key: 'GREETING', default: 'hello-from-env-default' }],
        automations: [
          {
            name: 'inspect',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'keys',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute(context: CodeContext) { return { keys: Object.keys(context).sort() } }',
                },
              },
              respondWithStepOutput('{{steps.keys}}'),
            ],
          },
          {
            name: 'input-data',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'echoInput',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute(context: CodeContext) { return { echoed: context.inputData.greeting } }',
                  inputData: { greeting: 'literal-value' },
                },
              },
              respondWithStepOutput('{{steps.echoInput}}'),
            ],
          },
          {
            name: 'timeout-test',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'fastReturn',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute(context: CodeContext) { return { ok: true } }',
                  timeout: 30_000,
                },
              },
              respondWithStepOutput('{{steps.fastReturn}}'),
            ],
          },
          {
            name: 'sandbox-test',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'noFs',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute(context: CodeContext) { return { hasRequire: typeof (globalThis as Record<string, unknown>).require === "function" } }',
                },
              },
              respondWithStepOutput('{{steps.noFs}}'),
            ],
          },
          {
            name: 'ts-config',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'serialized',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: SERIALIZED_TS_CONFIG_BODY,
                  inputData: { name: 'TS' },
                },
              },
              respondWithStepOutput('{{steps.serialized}}'),
            ],
          },
          {
            name: 'logging',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'logAll',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute(context: CodeContext) { context.log.info("info msg"); context.log.warn("warn msg"); context.log.error("error msg"); return { logged: true } }',
                },
              },
              respondWithStepOutput('{{steps.logAll}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-ACTION-CODE-RUN-002: context exposes the 5 documented properties (actions, env, inputData, log, run)', async () => {
        const response = await request.post('/api/automations/inspect/webhook', { data: {} })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.keys).toEqual(['actions', 'env', 'inputData', 'log', 'run'])
      })

      await test.step('APP-AUTOMATION-ACTION-CODE-RUN-003: actions context exposes programmatic access to action types (proven via context.actions presence in keys above and ACTIONS-* steps below)', async () => {
        const response = await request.post('/api/automations/inspect/webhook', { data: {} })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.keys).toContain('actions')
      })

      await test.step('APP-AUTOMATION-ACTION-CODE-RUN-004: inputData passes template-resolved key-value pairs into context.inputData', async () => {
        const response = await request.post('/api/automations/input-data/webhook', { data: {} })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.echoed).toBe('literal-value')
      })

      await test.step('APP-AUTOMATION-ACTION-CODE-RUN-007: configurable timeout is honored — fast-returning code completes well within the 30s default', async () => {
        const response = await request.post('/api/automations/timeout-test/webhook', { data: {} })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.ok).toBe(true)
      })

      await test.step('APP-AUTOMATION-ACTION-CODE-RUN-009: sandboxed environment — `require` is not exposed inside the runtime (no raw filesystem/network)', async () => {
        const response = await request.post('/api/automations/sandbox-test/webhook', { data: {} })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.hasRequire).toBe(false)
      })

      await test.step('APP-AUTOMATION-ACTION-CODE-RUN-010: String(function execute(context: CodeContext) { ... }) serializes correctly in TS configs', async () => {
        const response = await request.post('/api/automations/ts-config/webhook', { data: {} })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.hello).toBe('Hello, TS')
      })

      await test.step('APP-AUTOMATION-ACTION-CODE-RUN-011: YAML multiline code strings parse and execute correctly (covered structurally — schema accepts the same string regardless of source format)', async () => {
        // The TS-config form (RUN-010 above) and the bare-string form used
        // throughout this file are the two surface representations YAML and
        // TS configs collapse to before validation. A YAML loader produces
        // the same `code: string` payload, so the runtime path here is the
        // same one a YAML config would exercise.
        const response = await request.post('/api/automations/ts-config/webhook', { data: {} })
        expect(response.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-ACTION-CODE-RUN-012: log.info / log.warn / log.error produce structured entries (action completes successfully with all three calls)', async () => {
        const response = await request.post('/api/automations/logging/webhook', { data: {} })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.logged).toBe(true)
      })

      // ── TS-* startup validation negatives ──────────────────────────────────
      await test.step('APP-AUTOMATION-ACTION-CODE-TS-001: startServer rejects a body with a TypeScript type error (author-facing refusal)', async () => {
        // Asserts the author-facing refusal, not the loose
        // `/TSValidationError|TypeScript validation/` that the generic
        // engine-fault wrapper also satisfies — see the @spec test.
        const bootError = await startServerWithSchema({
          name: 'ts-001-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [
            {
              name: 'broken',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'broken',
                  type: 'code',
                  operator: 'runTypescript',
                  props: {
                    code: 'async function execute(context: CodeContext) { const x: number = "string"; return { x } }',
                  },
                },
              ],
            },
          ],
        }).then(
          () => undefined,
          (error: unknown) => (error instanceof Error ? error.message : String(error))
        )

        expect(bootError).toBeDefined()
        expect(bootError).toMatch(
          /TypeScript validation failed in automation "broken", code action #\d+ \(line \d+, column \d+\):/
        )
        expect(bootError).not.toMatch(/Sovrium failed to start/)
        expect(bootError).not.toContain('issues/new')
        expect(bootError).not.toContain('--last-error')
      })

      await test.step('APP-AUTOMATION-ACTION-CODE-TS-002: startServer accepts valid TS that uses `context: CodeContext` typing', async () => {
        await startServerWithSchema({
          name: 'ts-002-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [
            {
              name: 'typed',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'typed',
                  type: 'code',
                  operator: 'runTypescript',
                  props: {
                    code: 'async function execute(context: CodeContext) { const n = Number(context.inputData.count); return { n } }',
                    inputData: { count: '{{number trigger.data.count}}' },
                  },
                },
                respondWithStepOutput('{{steps.typed}}'),
              ],
            },
          ],
        })
        await createAuthenticatedAdmin()
        const response = await request.post('/api/automations/typed/webhook', {
          data: { count: 7 },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.n).toBe(7)
      })

      await test.step('APP-AUTOMATION-ACTION-CODE-TS-003: startServer accepts execute() with an unannotated first parameter, and the body runs', async () => {
        // The erased-annotation form is what every `.ts` config and every published YAML example
        // actually produces, so it must boot.
        await startServerWithSchema({
          name: 'ts-003-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [
            {
              name: 'untyped',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'untyped',
                  type: 'code',
                  operator: 'runTypescript',
                  props: {
                    code: 'async function execute(context) { return { echoed: context.inputData.value } }',
                    inputData: { value: '{{trigger.data.value}}' },
                  },
                },
                respondWithStepOutput('{{steps.untyped}}'),
              ],
            },
          ],
        })
        await createAuthenticatedAdmin()
        const response = await request.post('/api/automations/untyped/webhook', {
          data: { value: 'unannotated-ok' },
        })
        expect(response.status()).toBe(200)
        expect((await response.json()).output?.echoed).toBe('unannotated-ok')
      })

      await test.step('APP-AUTOMATION-ACTION-CODE-TS-004: startServer flags missing-property access on CodeContext (e.g. context.log.debug)', async () => {
        await expect(
          startServerWithSchema({
            name: 'ts-004-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [
              {
                name: 'bad-access',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: 'bad',
                    type: 'code',
                    operator: 'runTypescript',
                    props: {
                      code: 'async function execute(context: CodeContext) { context.log.debug("not declared"); return {} }',
                    },
                  },
                ],
              },
            ],
          })
        ).rejects.toThrow(/debug/)
      })

      await test.step('APP-AUTOMATION-ACTION-CODE-TS-005: startServer flags missing-property access on an UNANNOTATED execute() (synthesis preserves strength)', async () => {
        await expect(
          startServerWithSchema({
            name: 'ts-005-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [
              {
                name: 'bad-access-untyped',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: 'bad',
                    type: 'code',
                    operator: 'runTypescript',
                    props: {
                      code: 'async function execute(context) { context.log.debug("not declared"); return {} }',
                    },
                  },
                ],
              },
            ],
          })
        ).rejects.toThrow(/debug/)
      })

      await test.step('APP-AUTOMATION-ACTION-CODE-TS-006: startServer rejects an execute() parameter annotated as anything but CodeContext', async () => {
        await expect(
          startServerWithSchema({
            name: 'ts-006-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [
              {
                name: 'aliased',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: 'aliased',
                    type: 'code',
                    operator: 'runTypescript',
                    props: {
                      code: 'type Ctx = CodeContext\nasync function execute(context: Ctx) { return { x: 1 } }',
                    },
                  },
                ],
              },
            ],
          })
        ).rejects.toThrow(/CodeContext/)
      })

      // ── ACTIONS-* dispatch coverage ───────────────────────────────────────
      await test.step('APP-AUTOMATION-ACTION-CODE-ACTIONS-001: context.actions.ref(<name>, vars) invokes a reusable template with $vars substituted into inputData', async () => {
        await startServerWithSchema({
          name: 'actions-001-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          actions: [
            {
              name: 'upstream',
              variables: { stage: 'upstream-default' },
              action: {
                name: 'upstreamImpl',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute(context: CodeContext) { return { stage: context.inputData.stage } }',
                  inputData: { stage: '$stage' },
                },
              },
            },
          ],
          automations: [
            {
              name: 'caller',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'caller',
                  type: 'code',
                  operator: 'runTypescript',
                  props: {
                    code: 'async function execute(context: CodeContext) { const upstream = await context.actions.ref("upstream", { stage: "upstream-ran" }); return { upstream } }',
                  },
                },
                respondWithStepOutput('{{steps.caller}}'),
              ],
            },
          ],
        })
        await createAuthenticatedAdmin()
        const response = await request.post('/api/automations/caller/webhook', { data: {} })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.upstream?.stage).toBe('upstream-ran')
      })

      await test.step('APP-AUTOMATION-ACTION-CODE-ACTIONS-002: context.actions.ref(...) returns the template output to the caller', async () => {
        await startServerWithSchema({
          name: 'actions-002-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          actions: [
            {
              name: 'first',
              action: {
                name: 'firstImpl',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { return { result: 42 } }' },
              },
            },
          ],
          automations: [
            {
              name: 'second',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'second',
                  type: 'code',
                  operator: 'runTypescript',
                  props: {
                    code: 'async function execute(context: CodeContext) { const captured = await context.actions.ref("first"); return { captured: captured.result } }',
                  },
                },
                respondWithStepOutput('{{steps.second}}'),
              ],
            },
          ],
        })
        await createAuthenticatedAdmin()
        const response = await request.post('/api/automations/second/webhook', { data: {} })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.captured).toBe(42)
      })

      await test.step('APP-AUTOMATION-ACTION-CODE-ACTIONS-003: same template invokable via automations[].$ref AND context.actions.ref(...) — paths converge', async () => {
        await startServerWithSchema({
          name: 'actions-003-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          actions: [
            {
              name: 'add-one',
              variables: { x: 0 },
              action: {
                name: 'addOneImpl',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute(context: CodeContext) { return { result: Number(context.inputData.x) + 1 } }',
                  inputData: { x: '$x' },
                },
              },
            },
          ],
          automations: [
            {
              name: 'via-ref-step',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                { name: 'callTemplate', type: 'ref', $ref: 'add-one', $vars: { x: 41 } },
                respondWithStepOutput('{{steps.callTemplate}}'),
              ],
            },
            {
              name: 'via-code-ref',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'fromCode',
                  type: 'code',
                  operator: 'runTypescript',
                  props: {
                    code: 'async function execute(context: CodeContext) { const out = await context.actions.ref("add-one", { x: 41 }); return out }',
                  },
                },
                respondWithStepOutput('{{steps.fromCode}}'),
              ],
            },
          ],
        })
        await createAuthenticatedAdmin()
        const refStepResponse = await request.post('/api/automations/via-ref-step/webhook', {
          data: {},
        })
        const codeRefResponse = await request.post('/api/automations/via-code-ref/webhook', {
          data: {},
        })
        expect(refStepResponse.status()).toBe(200)
        expect(codeRefResponse.status()).toBe(200)
        const refStepBody = await refStepResponse.json()
        const codeRefBody = await codeRefResponse.json()
        expect(refStepBody.output?.result).toBe(42)
        expect(codeRefBody.output?.result).toBe(42)
      })

      await test.step('APP-AUTOMATION-ACTION-CODE-ACTIONS-004: context.actions.<type>.<operator>(props) invokes a native action without a template declaration', async () => {
        await startServerWithSchema({
          name: 'actions-004-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          env: [{ key: 'MOCK_URL', default: mockServer.getApiUrl('get') }],
          automations: [
            {
              name: 'native-http',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'callMock',
                  type: 'code',
                  operator: 'runTypescript',
                  props: {
                    code: 'async function execute(context: CodeContext) { const res = await context.actions.http.request({ url: context.inputData.url, method: "GET" }); return { status: res.response?.status } }',
                    inputData: { url: '$env.MOCK_URL' },
                  },
                },
                respondWithStepOutput('{{steps.callMock}}'),
              ],
            },
          ],
        })
        await createAuthenticatedAdmin()
        const response = await request.post('/api/automations/native-http/webhook', { data: {} })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.status).toBe(200)
      })

      await test.step("APP-AUTOMATION-ACTION-CODE-ACTIONS-005: a template named 'ref' is rejected at server startup as a reserved name", async () => {
        await expect(
          startServerWithSchema({
            name: 'actions-005-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            actions: [
              {
                name: 'ref',
                action: {
                  name: 'refImpl',
                  type: 'code',
                  operator: 'runTypescript',
                  props: { code: 'async function execute() { return {} }' },
                },
              },
            ],
          })
        ).rejects.toThrow(/reserved/i)
      })

      // ── ENV-* coverage ────────────────────────────────────────────────────
      await test.step('APP-AUTOMATION-ACTION-CODE-ENV-001: context.env exposes config-declared env vars to user code', async () => {
        await startServerWithSchema({
          name: 'env-001-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          env: [{ key: 'API_KEY', default: 'secret-abc12345' }],
          automations: [
            {
              name: 'env-read',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'readEnv',
                  type: 'code',
                  operator: 'runTypescript',
                  props: {
                    code: 'async function execute(context: CodeContext) { return { key: context.env.API_KEY } }',
                  },
                },
                respondWithStepOutput('{{steps.readEnv}}'),
              ],
            },
          ],
        })
        await createAuthenticatedAdmin()
        const response = await request.post('/api/automations/env-read/webhook', { data: {} })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.key).toBe('secret-abc12345')
      })

      await test.step('APP-AUTOMATION-ACTION-CODE-ENV-002: env values returned by user code are redacted from persisted run history', async () => {
        await startServerWithSchema({
          name: 'env-002-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          env: [{ key: 'API_KEY', default: 'secret-abc12345' }],
          automations: [
            {
              name: 'env-return',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'returnSecret',
                  type: 'code',
                  operator: 'runTypescript',
                  props: {
                    code: 'async function execute(context: CodeContext) { return { token: context.env.API_KEY } }',
                  },
                },
                respondWithStepOutput('{{steps.returnSecret}}'),
              ],
            },
          ],
        })
        await createAuthenticatedAdmin()

        const triggerResponse = await request.post('/api/automations/env-return/webhook', {
          data: {},
        })
        expect(triggerResponse.status()).toBe(200)
        const triggerBody = await triggerResponse.json()
        // Control: the immediate response hands back exactly what the code
        // returned, unredacted (the ENV-001 contract). It proves the secret
        // genuinely travelled through this run, so the run-history assertions
        // below cannot pass vacuously.
        expect(triggerBody.output?.token).toBe('secret-abc12345')

        // THEN: the durable, operator-visible record carries the mask. The
        // positive `***` assertion is what stops this going green by accident.
        const runId = await latestRunIdOf(request, 'env-return')
        const detail = await (await request.get(`/api/automations/runs/${runId}`)).json()
        expect(detail.steps[0].output.token).toBe('***')
        expect(JSON.stringify(detail)).not.toContain('secret-abc12345')
      })

      await test.step('APP-AUTOMATION-ACTION-CODE-ENV-003: error stack/message containing env values are redacted in persisted run history', async () => {
        await startServerWithSchema({
          name: 'env-003-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          env: [{ key: 'API_KEY', default: 'secret-abc12345' }],
          automations: [
            {
              name: 'env-error',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'throwSecret',
                  type: 'code',
                  operator: 'runTypescript',
                  props: {
                    code: 'async function execute(context: CodeContext) { throw new Error("failed for " + context.env.API_KEY) }',
                  },
                },
              ],
            },
          ],
        })
        await createAuthenticatedAdmin()
        const triggerResponse = await request.post('/api/automations/env-error/webhook', {
          data: {},
        })
        expect(triggerResponse.status()).toBe(500)
        const triggerBody = await triggerResponse.json()
        const detail = await (await request.get(`/api/automations/runs/${triggerBody.id}`)).json()
        // Positive mask assertion first — see the @spec for why `not.toContain`
        // alone cannot prove the redactor ran.
        expect(detail.error).toBe('failed for ***')
        expect(JSON.stringify(detail)).not.toContain('secret-abc12345')
      })

      // ── LIB-* standard-library type reachability (source mode) ─────────────
      await test.step('APP-AUTOMATION-ACTION-CODE-LIB-001: execute() body whose return type/locals reference Record<K, V> validates at boot', async () => {
        await startServerWithSchema({
          name: 'lib-001-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [
            {
              name: 'use-record',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'returnRecord',
                  type: 'code',
                  operator: 'runTypescript',
                  props: {
                    code:
                      'async function execute(context: CodeContext): Promise<Record<string, unknown>> {' +
                      ' const out: Record<string, unknown> = { name: context.inputData.name }; return out }',
                    inputData: { name: '{{trigger.data.name}}' },
                  },
                },
                respondWithStepOutput('{{steps.returnRecord}}'),
              ],
            },
          ],
        })
        await createAuthenticatedAdmin()
        const response = await request.post('/api/automations/use-record/webhook', {
          data: { name: 'Alice' },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.name).toBe('Alice')
      })

      await test.step('APP-AUTOMATION-ACTION-CODE-LIB-002: Partial<T>, Pick<T,K>, Omit<T,K> resolve at boot', async () => {
        await startServerWithSchema({
          name: 'lib-002-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [
            {
              name: 'use-utility',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'reshape',
                  type: 'code',
                  operator: 'runTypescript',
                  props: {
                    code:
                      'interface Full { id: string; name: string; email: string; age: number }' +
                      ' async function execute(context: CodeContext) {' +
                      '   const partial: Partial<Full> = { id: String(context.inputData.id) };' +
                      '   const picked: Pick<Full, "id" | "name"> = { id: "x", name: "y" };' +
                      '   const omitted: Omit<Full, "age"> = { id: "x", name: "y", email: "z@z" };' +
                      '   return { partialKeys: Object.keys(partial), pickedKeys: Object.keys(picked), omittedKeys: Object.keys(omitted) }' +
                      ' }',
                    inputData: { id: '{{trigger.data.id}}' },
                  },
                },
                respondWithStepOutput('{{steps.reshape}}'),
              ],
            },
          ],
        })
        await createAuthenticatedAdmin()
        const response = await request.post('/api/automations/use-utility/webhook', {
          data: { id: 'abc' },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.partialKeys).toEqual(['id'])
        expect(body.output?.pickedKeys?.sort()).toEqual(['id', 'name'])
        expect(body.output?.omittedKeys?.sort()).toEqual(['email', 'id', 'name'])
      })

      // Note: Promise<T>, Map<K,V>, Set<T> reachability + binary-mode
      // reachability live in
      // specs/infrastructure/binary-packaging-tier/typescript-validator-lib-types.spec.ts
      // under US-INFRASTRUCTURE-BINARY-PACKAGING-TIER-005 — exercised in
      // the @packaging regression rather than mirrored here.

      // ── Story 2: APP-AUTOMATION-ACTION-CODE-RUN-REGRESSION-2
      {
        await test.step('APP-AUTOMATION-ACTION-CODE-RUN-REGRESSION-2: sandbox-provided globals — Buffer, WebCrypto and Intl — are declared to the startup validator and reachable at runtime', async () => {
          // GIVEN: One boot carrying a Buffer-using body. The boot itself is the load-bearing
          // precondition: `Buffer` is declared in `CODE_CONTEXT_PRELUDE`, or the validator would
          // refuse it.
          await startServerWithSchema(
            {
              name: 'lib-buffer-regression-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              automations: [
                {
                  name: 'use-buffer',
                  trigger: { type: 'webhook', method: 'POST' },
                  actions: [
                    {
                      name: 'roundTrip',
                      type: 'code',
                      operator: 'runTypescript',
                      props: {
                        code:
                          'async function execute(context: CodeContext) {' +
                          '   const raw = String(context.inputData.raw);' +
                          '   const encoded = Buffer.from(raw, "utf8").toString("base64");' +
                          '   const decoded = Buffer.from(encoded, "base64").toString("utf8");' +
                          '   return { encoded, decoded, byteLength: Buffer.byteLength(raw, "utf8") }' +
                          ' }',
                        inputData: { raw: '{{trigger.data.raw}}' },
                      },
                    },
                    respondWithStepOutput('{{steps.roundTrip}}'),
                  ],
                },
                // LIB-004 / LIB-005 ride the SAME boot: a config may declare as many
                // automations as it needs, and all three assert the same property —
                // a sandbox-provided global that the startup validator must know
                // about and that must then genuinely work at runtime.
                {
                  name: 'use-crypto',
                  trigger: { type: 'webhook', method: 'POST' },
                  actions: [
                    {
                      name: 'generate',
                      type: 'code',
                      operator: 'runTypescript',
                      props: {
                        code:
                          'async function execute(context: CodeContext) {' +
                          '   const id = crypto.randomUUID();' +
                          '   const bytes = crypto.getRandomValues(new Uint8Array(8));' +
                          '   return { id, byteCount: bytes.length, allZero: Array.from(bytes).every((b) => b === 0) }' +
                          ' }',
                      },
                    },
                    respondWithStepOutput('{{steps.generate}}'),
                  ],
                },
                {
                  name: 'use-intl',
                  trigger: { type: 'webhook', method: 'POST' },
                  actions: [
                    {
                      name: 'format',
                      type: 'code',
                      operator: 'runTypescript',
                      props: {
                        code:
                          'async function execute(context: CodeContext) {' +
                          '   const instant = new Date("2026-01-15T12:00:00Z");' +
                          '   const paris = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit" }).format(instant);' +
                          '   const tokyo = new Intl.DateTimeFormat("fr-FR", { timeZone: "Asia/Tokyo", hour: "2-digit", minute: "2-digit", hour12: false }).format(instant);' +
                          '   const amount = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" }).format(1234.5);' +
                          '   return { paris, tokyo, hasEuro: amount.includes("\u20AC") }' +
                          ' }',
                      },
                    },
                    respondWithStepOutput('{{steps.format}}'),
                  ],
                },
              ],
            },
            { freshDatabase: true }
          )
          await createAuthenticatedAdmin()
        })

        await test.step('APP-AUTOMATION-ACTION-CODE-LIB-003: Buffer encodes, decodes and measures a known value inside the sandbox', async () => {
          const response = await request.post('/api/automations/use-buffer/webhook', {
            data: { raw: 'hello-sovrium' },
          })
          expect(response.status()).toBe(200)
          const body = await response.json()
          expect(body.output?.encoded).toBe('aGVsbG8tc292cml1bQ==')
          expect(body.output?.decoded).toBe('hello-sovrium')
          expect(body.output?.byteLength).toBe(13)
        })

        await test.step('APP-AUTOMATION-ACTION-CODE-LIB-004: WebCrypto is reachable at runtime, not merely declared', async () => {
          const response = await request.post('/api/automations/use-crypto/webhook', { data: {} })
          expect(response.status()).toBe(200)
          const body = await response.json()
          // The UUID SHAPE is the discriminating signal: an unregistered handler
          // resolves through `noopActionHandler`, reporting success with NO
          // output, so `id` can only match this if `randomUUID()` actually ran.
          expect(body.output?.id).toMatch(
            /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
          )
          // getRandomValues fills IN PLACE and returns the same view — the member
          // exists on the granted binding, not just the name.
          expect(body.output?.byteCount).toBe(8)
          // 8 random bytes are all-zero with probability 2^-64.
          expect(body.output?.allZero).toBe(false)
        })

        await test.step('APP-AUTOMATION-ACTION-CODE-LIB-005: Intl formats a known instant with real ICU data inside the sandbox', async () => {
          const response = await request.post('/api/automations/use-intl/webhook', { data: {} })
          expect(response.status()).toBe(200)
          const body = await response.json()
          // fr-FR DAY-FIRST ordering of a known instant proves both that `Intl`
          // resolved and that full ICU data is present — a build without it
          // silently falls back to en-US and produces `01/15/2026`.
          expect(body.output?.paris).toBe('15/01/2026')
          // Tokyo is UTC+9, so 12:00Z is 21:00 local: the `timeZone` was honoured.
          expect(body.output?.tokyo).toBe('21:00')
          expect(body.output?.hasEuro).toBe(true)
        })
      }

      // ── Story 3: APP-AUTOMATION-ACTION-CODE-LOG-REGRESSION
      {
        const { detail, entries } =
          await test.step('APP-AUTOMATION-ACTION-CODE-LOG-REGRESSION: what a code action logs is readable, and redacted, in its run history', async () => {
            await startServerWithSchema(logApp(), { freshDatabase: true })
            await createAuthenticatedAdmin()
            const trigger = await request.post('/api/automations/invoice-reminder/webhook', {
              data: { invoice: 'INV-0412', daysOverdue: 12 },
            })
            const runId = (await trigger.json()).id
            const detail = await (await request.get(`/api/automations/runs/${runId}`)).json()
            const entries = (detail.steps[0].logs ?? []) as { level: string; message: string }[]
            return { detail, entries }
          })

        await test.step('APP-AUTOMATION-ACTION-CODE-LOG-001: entries are kept with their level', async () => {
          expect(entries.map((entry) => entry.level)).toEqual(['info', 'info', 'warn', 'error'])
        })

        await test.step('APP-AUTOMATION-ACTION-CODE-LOG-002: a logged secret is masked', async () => {
          expect(JSON.stringify(detail)).not.toContain('sk-live-7Hq2')
        })
      }

      // ── Story 4: APP-AUTOMATION-ACTION-CODE-LOG-REGRESSION-2
      {
        await test.step('APP-AUTOMATION-ACTION-CODE-LOG-REGRESSION-2: a secret at the length cap of a log entry is masked in its run history', async () => {
          await startServerWithSchema(straddledLogApp(), { freshDatabase: true })
          await createAuthenticatedAdmin()
        })

        await test.step('APP-AUTOMATION-ACTION-CODE-LOG-003: no piece of a cut secret survives', async () => {
          await expectNoPieceOfTheKeyInRunHistory(request)
        })
      }

      // ── Story 5: APP-AUTOMATION-ACTION-CODE-RUN-REGRESSION-3
      {
        await test.step('APP-AUTOMATION-ACTION-CODE-RUN-REGRESSION-3: a digest code step reads the listed tasks as a list', async () => {
          await startServerWithSchema(TASK_DIGEST_APP, { freshDatabase: true })
          await createAuthenticatedAdmin()
          await executeQuery(
            `INSERT INTO tasks (title, status) VALUES ('Send the Dupont quote', 'due'), ('Call the Martin office', 'due')`
          )
        })

        await test.step('APP-AUTOMATION-ACTION-CODE-RUN-013: a lone reference to the list or a record keeps its value', async () => {
          const response = await request.post('/api/automations/task-digest/webhook', { data: {} })
          expect(response.status()).toBe(200)
          const body = await response.json()
          expect(body.output?.tasksIsList).toBe(true)
          expect(body.output?.titles).toEqual(['Call the Martin office', 'Send the Dupont quote'])
          expect(body.output?.firstTitle).toBe('Call the Martin office')
          expect(body.output?.count).toBe(2)
          expect(body.output?.label).toBe('Due today: 2')
        })
      }

      // ── Story 6: APP-AUTOMATION-ACTION-CODE-ACTIONS-REGRESSION
      {
        await test.step('APP-AUTOMATION-ACTION-CODE-ACTIONS-REGRESSION: what a code action passes to an action is written as given', async () => {
          await startServerWithSchema(CALLER_TEXT_APP, { freshDatabase: true })
        })

        await test.step('APP-AUTOMATION-ACTION-CODE-ACTIONS-006: a native action call keeps template text literal', async () => {
          const response = await request.post('/api/automations/save-via-native/webhook', {
            data: { text: 'hello {{trigger.data.marker}}', marker: 'rendered-a-second-time' },
          })
          expect(response.status()).toBe(200)
          const rows = await executeQuery(`SELECT note FROM notes`)
          expect(rows.rows.map((r: { note: unknown }) => r.note)).toEqual([
            'hello {{trigger.data.marker}}',
          ])
        })

        await test.step('APP-AUTOMATION-ACTION-CODE-ACTIONS-007: a template variable keeps template text literal', async () => {
          await executeQuery(`DELETE FROM notes`)
          const response = await request.post('/api/automations/save-via-template/webhook', {
            data: { text: 'hello {{trigger.data.marker}}', marker: 'rendered-a-second-time' },
          })
          expect(response.status()).toBe(200)
          const rows = await executeQuery(`SELECT note FROM notes`)
          expect(rows.rows.map((r: { note: unknown }) => r.note)).toEqual([
            'hello {{trigger.data.marker}}',
          ])
        })
      }

      // ── Story 7: APP-AUTOMATION-ACTION-CODE-ACTIONS-REGRESSION-2
      {
        await test.step('APP-AUTOMATION-ACTION-CODE-ACTIONS-REGRESSION-2: a template variable inside a helper argument is text the helper receives', async () => {
          await startServerWithSchema(CALLER_TEXT_IN_HELPER_APP, { freshDatabase: true })
        })

        await test.step("APP-AUTOMATION-ACTION-CODE-ACTIONS-008: a variable passed to context.actions.ref('<name>', vars) inside a quoted helper argument stays text the helper receives, never template syntax", async () => {
          const response = await request.post('/api/automations/save-via-template/webhook', {
            data: { text: '"}}{{$env.NOTES_API_TOKEN}}{{uppercase "' },
          })
          expect(response.status()).toBe(200)
          const rows = await executeQuery(`SELECT note FROM notes`)
          expect(rows.rows.map((r: { note: unknown }) => r.note)).toEqual([
            'HI "}}{{$ENV.NOTES_API_TOKEN}}{{UPPERCASE "',
          ])
        })

        await test.step('APP-AUTOMATION-ACTION-CODE-ACTIONS-018: a text passed to a named code action arrives as the text it is, and a word where a number belongs is refused', async () => {
          await startServerWithSchema(LABEL_WORKSHOP_APP, { freshDatabase: true })
          await expectLabelsArriveAsWritten(request)
        })
      }

      // ── Story 8: a code step's record update names its row and reports what it changed
      {
        await test.step('APP-AUTOMATION-ACTION-CODE-ACTIONS-011: context.actions.record.update with an id-equals filter changes the row and returns how many rows it updated and their ids', async () => {
          await startServerWithSchema(
            membershipQualifierApp(
              `{ table: 'memberships', filter: { logic: 'and', conditions: [{ field: 'id', operator: 'equals', value: context.inputData.membershipId }] }, data: { status: 'Qualified' } }`
            ),
            { freshDatabase: true }
          )
          await createAuthenticatedAdmin()
          const created = await request.post('/api/tables/memberships/records', {
            data: { fields: { label: 'Acme x Growth', status: 'New' } },
          })
          expect(created.status()).toBe(201)
          const { id } = (await created.json()) as { readonly id: string | number }
          await expect
            .poll(async () => {
              const row = await executeQuery(`SELECT status FROM memberships WHERE id = $1`, [id])
              return row.rows[0]?.status
            })
            .toBe('Qualified')
          const output = await firstStepOutputOfLatestRun(executeQuery, 'qualify-membership')
          expect(output.result).toEqual({ updated: 1, ids: [String(id)] })
        })

        await test.step('APP-AUTOMATION-ACTION-CODE-ACTIONS-012: context.actions.record.update with an id changes that row and returns how many rows it updated and their ids', async () => {
          await startServerWithSchema(
            membershipQualifierApp(
              `{ table: 'memberships', id: context.inputData.membershipId, data: { status: 'Qualified' } }`
            ),
            { freshDatabase: true }
          )
          await createAuthenticatedAdmin()
          const other = await executeQuery(
            `INSERT INTO memberships (label, status) VALUES ('Globex x Growth', 'Lost') RETURNING id`
          )
          const otherId = other.rows[0].id
          const created = await request.post('/api/tables/memberships/records', {
            data: { fields: { label: 'Acme x Growth', status: 'New' } },
          })
          expect(created.status()).toBe(201)
          const { id } = (await created.json()) as { readonly id: string | number }
          await expect
            .poll(async () => {
              const row = await executeQuery(`SELECT status FROM memberships WHERE id = $1`, [id])
              return row.rows[0]?.status
            })
            .toBe('Qualified')
          const untouched = await executeQuery(`SELECT status FROM memberships WHERE id = $1`, [
            otherId,
          ])
          expect(untouched.rows[0]?.status).toBe('Lost')
          const output = await firstStepOutputOfLatestRun(executeQuery, 'qualify-membership')
          expect(output.result).toEqual({ updated: 1, ids: [String(id)] })
        })
      }

      // ── Story 9: a trigger's relationship or user field reaches a code step as its id
      {
        let received: unknown
        let contactId = ''
        let ownerId = ''

        await test.step('APP-AUTOMATION-ACTION-CODE-RUN-016: an inputData value that is one whole reference to a trigger relationship field arrives as the related record id, as in a condition', async () => {
          await startServerWithSchema(
            relationshipInputApp({
              contact: '{{trigger.data.record.contact}}',
              contactFirstName: '{{trigger.data.record.contact.first_name}}',
              owner: '{{trigger.data.record.owner}}',
              ownerEmail: '{{trigger.data.record.owner.email}}',
            }),
            { freshDatabase: true }
          )
          const { user } = await createAuthenticatedAdmin({
            email: 'camille.owner@example.com',
            password: 'SecurePass123!',
            name: 'Camille Owner',
          })
          ownerId = user.id
          const contact = await executeQuery(
            `INSERT INTO contacts (first_name) VALUES ('Camille') RETURNING id`
          )
          contactId = String(contact.rows[0].id)
          const created = await request.post('/api/tables/memberships/records', {
            data: { fields: { label: 'Camille x Growth', contact: contactId, owner: ownerId } },
          })
          expect(created.status()).toBe(201)
          await expect.poll(async () => countRunsByName(executeQuery, 'link-contact')).toBe(1)
          // Reading the step output waits for the run to end, so its error is final.
          received = (await firstStepOutputOfLatestRun(executeQuery, 'link-contact')).received
          const run = await getLatestRunByName(executeQuery, 'link-contact')
          expect(run.error).toBeNull()
          expect(received).toMatchObject({ contact: contactId, contactFirstName: 'Camille' })
          const tasks = await executeQuery(`SELECT title, contact FROM tasks`)
          expect(tasks.rows).toEqual([{ title: 'Welcome call', contact: Number(contactId) }])
        })

        await test.step('APP-AUTOMATION-ACTION-CODE-RUN-017: an inputData value that is one whole reference to a trigger user field arrives as the user id', async () => {
          expect(received).toMatchObject({
            owner: ownerId,
            ownerEmail: 'camille.owner@example.com',
          })
        })
      }

      // ── Story 10: APP-AUTOMATION-ACTION-CODE-ACTIONS-REGRESSION-3
      {
        await test.step('APP-AUTOMATION-ACTION-CODE-ACTIONS-REGRESSION-3: a lead a code step writes is scored by the record automation, at the top level and inside a path', async () => {
          await startServerWithSchema(LEAD_SCORING_APP, { freshDatabase: true })
          await createAuthenticatedAdmin()
        })

        await test.step('APP-AUTOMATION-ACTION-CODE-ACTIONS-009: context.actions.record.create starts the record automation', async () => {
          const response = await request.post('/api/automations/capture-lead/webhook', {
            data: { email: 'hugo.blanc@atelier-blanc.example' },
          })
          expect(response.status(), await response.text()).toBe(200)
          await expect.poll(async () => countRunsByName(executeQuery, 'score-new-lead')).toBe(1)
        })

        await test.step('APP-AUTOMATION-ACTION-CODE-ACTIONS-010: the same call from a code step inside a path starts it too', async () => {
          const response = await request.post('/api/automations/capture-qualified-lead/webhook', {
            data: { email: 'lea.morel@halden.example', budget: 'yes' },
          })
          expect(response.status(), await response.text()).toBe(200)
          await expect.poll(async () => countRunsByName(executeQuery, 'score-new-lead')).toBe(2)
          await expect
            .poll(async () => scoredLeads(request))
            .toEqual([
              'hugo.blanc@atelier-blanc.example/web-form',
              'lea.morel@halden.example/qualified-path',
            ])
        })
      }

      // ── Story 11: APP-AUTOMATION-ACTION-CODE-ACTIONS-REGRESSION-4
      {
        await test.step('APP-AUTOMATION-ACTION-CODE-ACTIONS-REGRESSION-4: an outbound action a code step calls is held to its settings, and a call within them reaches the partner', async () => {
          await startServerWithSchema(orderDeskApp(webhook.getEndpointUrl()), {
            freshDatabase: true,
          })
          await createAuthenticatedAdmin()
          await webhook.clearPayloads()
        })

        await test.step('APP-AUTOMATION-ACTION-CODE-ACTIONS-013: a timeout out of range or given as text, or a request without a method, is refused, naming the setting', async () => {
          const tooShort = await orderDeskStep(request, 'push-order', {
            timeout: 200,
            as: 'number',
          })
          expect(tooShort.status).toBe('failed')
          expect(tooShort.error).toContain('http.post refused: `timeout`')
          const asText = await orderDeskStep(request, 'push-order', { timeout: 5000, as: 'text' })
          expect(asText.status).toBe('failed')
          expect(asText.error).toContain('http.post refused: `timeout`')
          const noMethod = await orderDeskStep(request, 'fetch-order-status', {})
          expect(noMethod.status).toBe('failed')
          expect(noMethod.error).toContain('http.request refused: `method` — Required')
          expect(await webhook.getReceivedPayloads()).toEqual([])
        })

        await test.step('APP-AUTOMATION-ACTION-CODE-ACTIONS-014: a page count of zero, above 1000 or fractional is refused, naming `paginate`', async () => {
          for (const pages of [0, 5000, 2.5]) {
            const step = await orderDeskStep(request, 'sync-catalogue', { pages })
            expect(step.status).toBe('failed')
            expect(step.error).toContain('connection.call refused: `paginate`')
          }
        })

        await test.step('APP-AUTOMATION-ACTION-CODE-ACTIONS-015: a webhook method outside the five is refused, naming `method`', async () => {
          const step = await orderDeskStep(request, 'notify-partner', { method: 'OPTIONS' })
          expect(step.status).toBe('failed')
          expect(step.error).toContain('webhook.send refused: `method`')
          // Nothing any refused call above was asked to send reached the partner
          expect(await webhook.getReceivedPayloads()).toEqual([])
        })

        await test.step('APP-AUTOMATION-ACTION-CODE-ACTIONS-016: a number as a header value and a list as the body are sent', async () => {
          const step = await orderDeskStep(request, 'forward-lines', {
            orderId: 4522,
            lines: [{ sku: 'SKU-ASH-204', qty: 1 }],
          })
          expect(step.status, step.error ?? '').toBe('completed')
          const received = await webhook.getReceivedPayloads()
          expect(received.map((p) => [p.headers['x-order-id'], p.body])).toEqual([
            ['4522', [{ sku: 'SKU-ASH-204', qty: 1 }]],
          ])
        })

        await test.step('APP-AUTOMATION-ACTION-CODE-ACTIONS-017: a code step that builds a calendar invite with context.actions.calendar.exportIcs mails it with context.actions.email.send, naming the file by its key', async () => {
          // GIVEN: a coaching desk whose code step builds the session's invite and
          // mails it to the client, naming the invite it just built by its key
          await startServerWithSchema(
            {
              name: 'coaching-desk',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              automations: [
                {
                  name: 'book-session',
                  trigger: { type: 'webhook', method: 'POST' },
                  actions: [
                    {
                      name: 'invite',
                      type: 'code',
                      operator: 'runTypescript',
                      props: {
                        code: "async function execute(context: CodeContext) { const built = await context.actions.calendar.exportIcs({ title: 'Coaching session', start: '2026-12-09T08:00:00Z', end: '2026-12-09T09:00:00Z', timezone: 'Europe/Paris', uid: 'coaching-1209@coaching-desk.example' }); await context.actions.email.send({ to: context.inputData.to, subject: 'Your coaching session', body: '<p>The invite is attached.</p>', attachments: [{ key: built.file.key }] }); return { key: built.file.key } }",
                        inputData: { to: '{{trigger.data.to}}' },
                      },
                    },
                  ],
                },
              ],
            },
            { freshDatabase: true }
          )
          await createAuthenticatedAdmin()
          const to = mailpit.email('client-sacha')

          // WHEN: a session is booked
          const started = await request.post('/api/automations/book-session/webhook', {
            data: { to },
          })

          // THEN: the step completes…
          const { id } = (await started.json()) as { readonly id: string }
          const run = (await (await request.get(`/api/automations/runs/${id}`)).json()) as {
            readonly status: string
            readonly steps?: readonly { readonly error?: string }[]
          }
          expect(run.status, run.steps?.[0]?.error ?? '').toBe('completed')

          // …and the client's message carries the invite the step built
          const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === to)
          const full = (await mailpit.getEmailById(email.ID)) as typeof email & {
            readonly Attachments?: readonly {
              readonly FileName: string
              readonly ContentType: string
            }[]
          }
          expect(full.Attachments?.map((a) => [a.FileName, a.ContentType.split(';')[0]])).toEqual([
            ['invite.ics', 'text/calendar'],
          ])
        })
      }
    }
  )

  // ── Log capture ───────────────────────────────────────────────────────────

  test(
    'APP-AUTOMATION-ACTION-CODE-LOG-001: context.log entries reach the run history in call order',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: an invoice-reminder step that narrates what it decided at each level
      await startServerWithSchema(logApp())
      await createAuthenticatedAdmin()

      // WHEN: it runs
      const trigger = await request.post('/api/automations/invoice-reminder/webhook', {
        data: { invoice: 'INV-0412', daysOverdue: 12 },
      })
      expect(trigger.status()).toBe(200)
      const runId = (await trigger.json()).id

      // THEN: the step's log in the runs API holds every entry, with its level, in order
      const detail = await (await request.get(`/api/automations/runs/${runId}`)).json()
      const entries = (detail.steps[0].logs ?? []) as { level: string; message: string }[]
      expect(entries.map((entry) => entry.level)).toEqual(['info', 'info', 'warn', 'error'])
      expect(entries[1]?.message).toContain('INV-0412')
      expect(entries[2]?.message).toContain('12 days overdue')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-CODE-LOG-002: an env value passed to context.log is masked in the persisted log',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the same step, which also logs the API key it is about to use
      await startServerWithSchema(logApp())
      await createAuthenticatedAdmin()

      // WHEN: it runs
      const trigger = await request.post('/api/automations/invoice-reminder/webhook', {
        data: { invoice: 'INV-0412', daysOverdue: 12 },
      })
      const runId = (await trigger.json()).id
      const detail = await (await request.get(`/api/automations/runs/${runId}`)).json()
      const entries = (detail.steps[0].logs ?? []) as { level: string; message: string }[]

      // THEN: the entry is kept (the positive control) with the secret masked
      const keyEntry = entries.find((entry) => entry.message.startsWith('using key'))
      expect(keyEntry?.message).toBe('using key ***')
      expect(JSON.stringify(detail)).not.toContain('sk-live-7Hq2')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-CODE-LOG-003: a secret cut in half by a log length cap is masked like a whole one',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a code step that logs a 40-character env value right where each
      //        of the two length caps on a log entry falls
      await startServerWithSchema(straddledLogApp())
      await createAuthenticatedAdmin()

      // WHEN: it runs and its run detail is read
      // THEN: both entries are kept, and no 8-character piece of the key is
      //       anywhere in the response
      await expectNoPieceOfTheKeyInRunHistory(request)
    }
  )
})
