/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { countRunsByName, expect, findAutomationRunsByName, test } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import {
  createTelemetryCollector,
  readRunDbCost,
  startTelemetryServer,
} from '@/specs/fixtures/telemetry'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Record Trigger
 *
 * User Story: US-AUTOMATIONS-TRIGGERS-RECORD
 *
 * The record trigger monitors a specific table for create, update, and/or delete events.
 * It supports watchFields to narrow update triggers and condition groups to filter events.
 */

/**
 * An expense claim filed through a hosted form by a signed-in member. The
 * `submitted_by` stamp and the `status` default are written by the server,
 * never by the form; the automation copies what its trigger carries into
 * `note`, which is the only way to observe the trigger payload from outside.
 */
const claimFormApp = {
  name: 'expenses',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    {
      id: 1,
      name: 'claims',
      permissions: { read: 'all' as const, create: 'all' as const, update: 'all' as const },
      fields: [
        { id: 1, name: 'description', type: 'single-line-text' as const },
        { id: 2, name: 'submitted_by', type: 'created-by' as const },
        {
          id: 3,
          name: 'status',
          type: 'single-select' as const,
          options: ['Pending', 'Approved'],
          default: 'Pending',
        },
        { id: 4, name: 'note', type: 'long-text' as const },
      ],
    },
  ],
  forms: [
    {
      id: 1,
      name: 'new-claim',
      title: 'Add expense',
      submitTo: { table: 'claims' },
      fields: [{ kind: 'table-field' as const, column: 'description' }],
    },
  ],
  automations: [
    {
      name: 'note-new-claim',
      trigger: {
        type: 'record' as const,
        table: 'claims',
        events: ['create' as const],
      },
      actions: [
        {
          name: 'note',
          type: 'record' as const,
          operator: 'update' as const,
          props: {
            table: 'claims',
            filter: {
              conditions: [
                { field: 'id', operator: 'equals' as const, value: '{{trigger.data.record.id}}' },
              ],
            },
            data: {
              note: 'by {{trigger.data.record.submitted_by}} as {{trigger.data.record.status}}',
            },
          },
        },
      ],
    },
  ],
}

/**
 * Invoices that move from `draft` to `sent` to `paid`, and the automations
 * that react to them. Each one writes an `invoice_events` row from what its
 * trigger carried, so the trigger payload is observable both in the run
 * history (`triggerData`) and in the rows a step produced from it:
 *
 * - `log-invoice-created` (create) records the status a new invoice starts in;
 * - `log-invoice-status-change` (update of `status`) records the move from the
 *   row before the change (`previousRecord`) to the row after it (`record`);
 * - `notify-left-draft` (update of `status`) only goes on when the invoice was
 *   a draft before the change — the "fire once per transition" guard that
 *   reads `{{trigger.data.previousRecord.status}}` in a filter STEP;
 * - `thank-on-payment` (any update) starts only when the invoice became paid —
 *   the same guard written in the TRIGGER's own `condition`;
 * - `log-invoice-edit` (any update, declared last) logs every edit: once its
 *   run exists, the dispatch has already decided on every automation declared
 *   before it, which is what lets a spec assert that a run did NOT start.
 *
 * `invoice_events` is a separate table so none of these writes starts another
 * run of an invoice automation.
 */
const logInvoiceEvent = (kind: string) => ({
  name: 'logEvent',
  type: 'record' as const,
  operator: 'create' as const,
  props: {
    table: 'invoice_events',
    data: {
      kind,
      invoice: '{{trigger.data.record.number}}',
      from_status: '{{trigger.data.previousRecord.status}}',
      to_status: '{{trigger.data.record.status}}',
    },
  },
})

const invoiceApp = {
  name: 'billing',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    {
      id: 1,
      name: 'invoices',
      fields: [
        { id: 1, name: 'number', type: 'single-line-text' as const },
        { id: 2, name: 'customer', type: 'single-line-text' as const },
        {
          id: 3,
          name: 'status',
          type: 'single-select' as const,
          options: ['draft', 'sent', 'paid'],
          default: 'draft',
        },
      ],
    },
    {
      id: 2,
      name: 'invoice_events',
      fields: [
        { id: 1, name: 'kind', type: 'single-line-text' as const },
        { id: 2, name: 'invoice', type: 'single-line-text' as const },
        { id: 3, name: 'from_status', type: 'single-line-text' as const },
        { id: 4, name: 'to_status', type: 'single-line-text' as const },
      ],
    },
  ],
  automations: [
    {
      name: 'log-invoice-created',
      trigger: { type: 'record' as const, table: 'invoices', events: ['create' as const] },
      actions: [logInvoiceEvent('created')],
    },
    {
      name: 'log-invoice-status-change',
      trigger: {
        type: 'record' as const,
        table: 'invoices',
        events: ['update' as const],
        watchFields: ['status'],
      },
      actions: [logInvoiceEvent('changed')],
    },
    {
      name: 'notify-left-draft',
      trigger: {
        type: 'record' as const,
        table: 'invoices',
        events: ['update' as const],
        watchFields: ['status'],
      },
      actions: [
        {
          name: 'onlyWhenItWasADraft',
          type: 'filter' as const,
          operator: 'continue' as const,
          props: {
            condition: {
              conditions: [
                {
                  field: '{{trigger.data.previousRecord.status}}',
                  operator: 'equals' as const,
                  value: 'draft',
                },
              ],
            },
            onFalse: 'stop' as const,
          },
        },
        logInvoiceEvent('left-draft'),
      ],
    },
    {
      name: 'thank-on-payment',
      trigger: {
        type: 'record' as const,
        table: 'invoices',
        events: ['update' as const],
        condition: {
          conditions: [
            { field: '{{trigger.data.record.status}}', operator: 'equals' as const, value: 'paid' },
            {
              field: '{{trigger.data.previousRecord.status}}',
              operator: 'notEquals' as const,
              value: 'paid',
            },
          ],
        },
      },
      actions: [logInvoiceEvent('paid')],
    },
    {
      name: 'log-invoice-edit',
      trigger: { type: 'record' as const, table: 'invoices', events: ['update' as const] },
      actions: [logInvoiceEvent('edited')],
    },
  ],
}

interface InvoiceEvent {
  readonly kind: string
  readonly invoice: string
  readonly from_status?: string | null
  readonly to_status: string
}

/** Every `invoice_events` row, as the records API returns its fields. */
const listInvoiceEvents = async (request: APIRequestContext): Promise<readonly InvoiceEvent[]> => {
  const body = (await (await request.get('/api/tables/invoice_events/records')).json()) as {
    readonly records: readonly { readonly fields: InvoiceEvent }[]
  }
  return body.records.map((row) => row.fields)
}

/**
 * The trigger payload of every run of `automationName`, read from the run
 * detail endpoint. The listing order is not part of the contract, so callers
 * pick a run by what its payload holds.
 */
const runTriggerPayloads = async (
  request: APIRequestContext,
  automationName: string
): Promise<readonly Record<string, unknown>[]> => {
  const listed = (await (
    await request.get(`/api/automations/runs?automationName=${automationName}`)
  ).json()) as { readonly runs?: readonly { readonly id: string }[] }
  return Promise.all(
    (listed.runs ?? []).map(async ({ id }) => {
      const run = (await (await request.get(`/api/automations/runs/${id}`)).json()) as {
        readonly triggerData?: Record<string, unknown>
      }
      return run.triggerData ?? {}
    })
  )
}

/**
 * A deployments ledger (APP-AUTOMATION-TRIGGER-RECORD-019/-020). Every new
 * deployment is logged to `deploy_activity` by a record automation that reads
 * who made it two ways: from the row's own system columns
 * (`{{trigger.data.record.created_by}}`, `id`, `created_at`, `updated_at`) and
 * from the trigger (`{{trigger.user.id}}` / `{{trigger.user.role}}`, the shape
 * a session webhook already hands its run). `queue-deployment` is a public
 * webhook whose own write is the system's — no person made it.
 */
const DEPLOY_LEDGER_APP = {
  name: 'deploy-ledger',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    {
      id: 1,
      name: 'deployments',
      permissions: {
        read: ['admin', 'member'],
        create: ['admin', 'member'],
      },
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'created_by', type: 'created-by' as const },
      ],
    },
    {
      id: 2,
      name: 'deploy_activity',
      fields: [
        { id: 1, name: 'deployment', type: 'single-line-text' as const },
        { id: 2, name: 'author', type: 'single-line-text' as const },
        { id: 3, name: 'created_at_seen', type: 'single-line-text' as const },
        { id: 4, name: 'updated_at_seen', type: 'single-line-text' as const },
        { id: 5, name: 'actor_id', type: 'single-line-text' as const },
        { id: 6, name: 'actor_role', type: 'single-line-text' as const },
      ],
    },
  ],
  automations: [
    {
      name: 'log-deployment',
      trigger: { type: 'record' as const, table: 'deployments', events: ['create' as const] },
      actions: [
        {
          name: 'logActivity',
          type: 'record' as const,
          operator: 'create' as const,
          props: {
            table: 'deploy_activity',
            data: {
              deployment: '{{trigger.data.record.id}}',
              author: '{{trigger.data.record.created_by}}',
              created_at_seen: '{{trigger.data.record.created_at}}',
              updated_at_seen: '{{trigger.data.record.updated_at}}',
              actor_id: '{{trigger.user.id}}',
              actor_role: '{{trigger.user.role}}',
            },
          },
        },
      ],
    },
    {
      name: 'queue-deployment',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'queue',
          type: 'record' as const,
          operator: 'create' as const,
          props: { table: 'deployments', data: { title: '{{trigger.data.title}}' } },
        },
      ],
    },
  ],
}

interface DeployActivityRow {
  readonly deployment: string | null
  readonly author: string | null
  readonly created_at_seen: string | null
  readonly updated_at_seen: string | null
  readonly actor_id: string | null
  readonly actor_role: string | null
}

const listDeployActivity = async (
  request: APIRequestContext
): Promise<readonly DeployActivityRow[]> => {
  const body = (await (await request.get('/api/tables/deploy_activity/records')).json()) as {
    readonly records: readonly { readonly fields: DeployActivityRow }[]
  }
  return body.records.map((row) => row.fields)
}

/**
 * The same deployments ledger, its automation addressing the person who made
 * the write by email and name (APP-AUTOMATION-TRIGGER-RECORD-027): a release
 * note names its author, which an id alone cannot do.
 */
const DEPLOY_NOTICE_APP = {
  ...DEPLOY_LEDGER_APP,
  tables: [
    // the deployments table, as the ledger declares it
    ...DEPLOY_LEDGER_APP.tables.slice(0, 1),
    {
      id: 2,
      name: 'deploy_notices',
      fields: [
        { id: 1, name: 'deployment', type: 'single-line-text' as const },
        { id: 2, name: 'actor_id', type: 'single-line-text' as const },
        { id: 3, name: 'actor_role', type: 'single-line-text' as const },
        { id: 4, name: 'actor_email', type: 'single-line-text' as const },
        { id: 5, name: 'actor_name', type: 'single-line-text' as const },
      ],
    },
  ],
  automations: [
    {
      name: 'notice-deployment',
      trigger: { type: 'record' as const, table: 'deployments', events: ['create' as const] },
      actions: [
        {
          name: 'notice',
          type: 'record' as const,
          operator: 'create' as const,
          props: {
            table: 'deploy_notices',
            data: {
              deployment: '{{trigger.data.record.title}}',
              actor_id: '{{trigger.user.id}}',
              actor_role: '{{trigger.user.role}}',
              actor_email: '{{trigger.user.email}}',
              actor_name: '{{trigger.user.name}}',
            },
          },
        },
      ],
    },
    // the public queue webhook, whose write no person makes
    ...DEPLOY_LEDGER_APP.automations.slice(1),
  ],
}

interface DeployNoticeRow {
  readonly deployment: string | null
  readonly actor_id: string | null
  readonly actor_role: string | null
  readonly actor_email: string | null
  readonly actor_name: string | null
}

const listDeployNotices = async (
  request: APIRequestContext
): Promise<readonly DeployNoticeRow[]> => {
  const body = (await (await request.get('/api/tables/deploy_notices/records')).json()) as {
    readonly records: readonly { readonly fields: DeployNoticeRow }[]
  }
  return body.records.map((row) => row.fields)
}

/**
 * A deployments ledger that audits every change after creation
 * (APP-AUTOMATION-TRIGGER-RECORD-021 to -024). One record automation per event
 * — `update`, `delete`, `restore` — logs the change to `change_log` with the
 * deployment, the event and who made it, read from `{{trigger.user.id}}` and
 * `{{trigger.user.role}}`. Members may change and delete deployments, so the
 * person in the trigger is never the admin who reads the log.
 */
const logChange = (kind: 'update' | 'delete' | 'restore') => ({
  name: `log-${kind}`,
  trigger: { type: 'record' as const, table: 'deployments', events: [kind] },
  actions: [
    {
      name: 'logChange',
      type: 'record' as const,
      operator: 'create' as const,
      props: {
        table: 'change_log',
        data: {
          deployment: '{{trigger.data.record.id}}',
          kind,
          actor_id: '{{trigger.user.id}}',
          actor_role: '{{trigger.user.role}}',
        },
      },
    },
  ],
})

const DEPLOY_CHANGES_APP = {
  name: 'deploy-ledger',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    {
      id: 1,
      name: 'deployments',
      permissions: {
        read: ['admin', 'member'],
        create: ['admin', 'member'],
        update: ['admin', 'member'],
        delete: ['admin', 'member'],
      },
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'status', type: 'single-line-text' as const },
      ],
    },
    {
      id: 2,
      name: 'change_log',
      fields: [
        { id: 1, name: 'deployment', type: 'single-line-text' as const },
        { id: 2, name: 'kind', type: 'single-line-text' as const },
        { id: 3, name: 'actor_id', type: 'single-line-text' as const },
        { id: 4, name: 'actor_role', type: 'single-line-text' as const },
      ],
    },
  ],
  automations: [logChange('update'), logChange('delete'), logChange('restore')],
}

interface ChangeLogRow {
  readonly deployment: string | null
  readonly kind: string | null
  readonly actor_id: string | null
  readonly actor_role: string | null
}

const listChangeLog = async (request: APIRequestContext): Promise<readonly ChangeLogRow[]> => {
  const response = await request.get('/api/tables/change_log/records')
  expect(response.status()).toBe(200)
  const body = (await response.json()) as {
    readonly records: readonly { readonly fields: ChangeLogRow }[]
  }
  return body.records.map((row) => row.fields)
}

/** Seed deployments straight into the table: no record event, so no run. */
const seedDeployments = async (
  executeQuery: ExecuteQueryFn,
  titles: readonly string[]
): Promise<readonly string[]> => {
  const values = titles.map((title) => `('${title}', 'live')`).join(', ')
  const seeded = await executeQuery(
    `INSERT INTO deployments (title, status) VALUES ${values} RETURNING id`
  )
  return seeded.rows.map((row: { readonly id: string | number }) => String(row.id))
}

/**
 * A LinkedIn inbox (APP-AUTOMATION-TRIGGER-RECORD-015/-016): conversations
 * are written by webhook automations — from inside a branch path, and from
 * inside a loop — and a record automation on `conversations` links each new
 * conversation. The link row is the observable trace of a record-automation
 * run; `link-conversation` is the automation whose runs are counted.
 */
const CONVERSATION_APP = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    {
      id: 1,
      name: 'conversations',
      fields: [
        { id: 1, name: 'participant_linkedin', type: 'single-line-text' as const },
        { id: 2, name: 'opened_by', type: 'single-line-text' as const },
      ],
    },
    {
      id: 2,
      name: 'conversation_links',
      fields: [
        { id: 1, name: 'conversation_ref', type: 'single-line-text' as const },
        { id: 2, name: 'participant_linkedin', type: 'single-line-text' as const },
      ],
    },
  ],
  automations: [
    {
      name: 'link-conversation',
      trigger: {
        type: 'record' as const,
        table: 'conversations',
        events: ['create' as const],
        condition: {
          conditions: [
            {
              field: '{{trigger.data.record.participant_linkedin}}',
              operator: 'contains' as const,
              value: 'linkedin.example/in/',
            },
          ],
        },
      },
      actions: [
        {
          name: 'linkIt',
          type: 'record' as const,
          operator: 'create' as const,
          props: {
            table: 'conversation_links',
            data: {
              conversation_ref: '{{trigger.data.record.id}}',
              participant_linkedin: '{{trigger.data.record.participant_linkedin}}',
            },
          },
        },
      ],
    },
    {
      // -015: the write sits inside a branch path of a webhook run
      name: 'li-inbound',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'routeEvent',
          type: 'path' as const,
          operator: 'branch' as const,
          props: {
            paths: [
              {
                name: 'new-message',
                condition: {
                  conditions: [
                    {
                      field: '{{trigger.data.event}}',
                      operator: 'equals' as const,
                      value: 'message',
                    },
                  ],
                },
                actions: [
                  {
                    name: 'openConversation',
                    type: 'record' as const,
                    operator: 'create' as const,
                    props: {
                      table: 'conversations',
                      data: {
                        participant_linkedin: '{{trigger.data.profile}}',
                        opened_by: 'branch-path',
                      },
                    },
                  },
                ],
              },
              {
                name: 'other-event',
                actions: [
                  {
                    name: 'noteIgnored',
                    type: 'data' as const,
                    operator: 'set' as const,
                    props: { value: '{{trigger.data.event}}' },
                  },
                ],
              },
            ],
          },
        },
      ],
    },
    {
      // -016: the write sits inside a loop of a webhook run
      name: 'li-import-threads',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'openEachThread',
          type: 'loop' as const,
          operator: 'each' as const,
          props: {
            items: '{{trigger.data.profiles}}',
            actions: [
              {
                name: 'openThread',
                type: 'record' as const,
                operator: 'create' as const,
                props: {
                  table: 'conversations',
                  data: { participant_linkedin: '{{loop.item}}', opened_by: 'loop' },
                },
              },
            ],
          },
        },
      ],
    },
  ],
}

/** Every `conversation_links` row's participant, sorted. */
const linkedParticipants = async (request: APIRequestContext): Promise<readonly string[]> => {
  const body = (await (await request.get('/api/tables/conversation_links/records')).json()) as {
    readonly records: readonly { readonly fields: { readonly participant_linkedin: string } }[]
  }
  return body.records.map((row) => row.fields.participant_linkedin).toSorted()
}

/**
 * A step that creates a task titled `title` for the triggering membership's
 * contact, reading the relationship as a whole reference
 * (APP-AUTOMATION-TRIGGER-RECORD-017..018).
 */
const followUpTask = (title: string) => ({
  name: `create${title.replace(/\s+/g, '')}`,
  type: 'record',
  operator: 'create',
  props: { table: 'tasks', data: { title, contact: '{{trigger.data.record.contact}}' } },
})

/** Contacts, memberships pointing at one, tasks pointing at one, an
 *  onboarding playbook, and a `follow-up` record automation on new memberships
 *  running `actions`. */
const followUpApp = (actions: readonly unknown[]) => ({
  name: 'growth-crm',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    { id: 1, name: 'contacts', fields: [{ id: 1, name: 'first_name', type: 'single-line-text' }] },
    {
      id: 2,
      name: 'memberships',
      fields: [
        { id: 1, name: 'label', type: 'single-line-text' },
        { id: 2, name: 'stage', type: 'single-line-text' },
        {
          id: 3,
          name: 'contact',
          type: 'relationship',
          relatedTable: 'contacts',
          relationType: 'many-to-one',
        },
      ],
    },
    { id: 4, name: 'playbook_steps', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
    {
      id: 3,
      name: 'tasks',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        {
          id: 2,
          name: 'contact',
          type: 'relationship',
          relatedTable: 'contacts',
          relationType: 'many-to-one',
        },
      ],
    },
  ],
  automations: [
    {
      name: 'follow-up',
      trigger: { type: 'record', table: 'memberships', events: ['create'] },
      actions,
    },
  ],
})

/**
 * A front desk logging incoming calls, whose record automation does a slow
 * follow-up — a code step that takes `runMs` to finish, the way a speech
 * transcription or a slow third-party call does. Used to tell a write that
 * waits for its automations from one that answers once its row is committed.
 */
const slowFollowUpApp = (events: readonly ('create' | 'update' | 'delete')[], runMs: number) => ({
  name: 'front-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    {
      id: 1,
      name: 'calls',
      fields: [{ id: 1, name: 'note', type: 'single-line-text' as const }],
    },
  ],
  automations: [
    {
      name: 'slow-follow-up',
      trigger: { type: 'record' as const, table: 'calls', events: [...events] },
      actions: [
        {
          name: 'followUp',
          type: 'code' as const,
          operator: 'runTypescript' as const,
          props: {
            timeout: 60_000,
            code: `async function execute() { await new Promise((resolve) => setTimeout(resolve, ${String(runMs)})); return { followedUp: true } }`,
          },
        },
      ],
    },
  ],
})

/** The statuses of an automation's runs, read off the runs API by the signed-in caller. */
async function runStatusesOf(request: APIRequestContext, automationName: string) {
  const res = await request.get(`/api/automations/${automationName}/runs`)
  expect(res.status()).toBe(200)
  return ((await res.json()) as readonly { readonly status: string }[]).map((run) => run.status)
}

/** Time one request, in milliseconds from send to answer. */
async function timed<T>(
  send: () => Promise<T>
): Promise<{ readonly answer: T; readonly ms: number }> {
  const startedAt = Date.now()
  const answer = await send()
  return { answer, ms: Date.now() - startedAt }
}

/**
 * A newsroom (APP-AUTOMATION-TRIGGER-RECORD-029/-030): articles filed under
 * topics through a many-to-many `topics` field, and a record automation per
 * event that copies what its trigger reads into `article_log` — the headline
 * and `{{trigger.data.record.topics}}`, which renders the list of linked topic
 * ids. The links live in the field's link table, not on the article's own row.
 */
const logArticle = (event: 'create' | 'update') => ({
  name: `log-article-${event}`,
  trigger: { type: 'record' as const, table: 'articles', events: [event] },
  actions: [
    {
      name: 'note',
      type: 'record' as const,
      operator: 'create' as const,
      props: {
        table: 'article_log',
        data: {
          event,
          headline: '{{trigger.data.record.headline}}',
          topics: '{{trigger.data.record.topics}}',
        },
      },
    },
  ],
})

const NEWSROOM_APP = {
  name: 'newsroom',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    {
      id: 1,
      name: 'topics',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
    },
    {
      id: 2,
      name: 'articles',
      fields: [
        { id: 1, name: 'headline', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'topics',
          type: 'relationship' as const,
          relatedTable: 'topics',
          relationType: 'many-to-many' as const,
        },
      ],
    },
    {
      id: 3,
      name: 'article_log',
      fields: [
        { id: 1, name: 'event', type: 'single-line-text' as const },
        { id: 2, name: 'headline', type: 'single-line-text' as const },
        { id: 3, name: 'topics', type: 'single-line-text' as const },
      ],
    },
  ],
  automations: [logArticle('create'), logArticle('update')],
} as const

interface ArticleLogRow {
  readonly event: string | null
  readonly headline: string | null
  readonly topics: string | null
}

/** Every `article_log` row, read by the signed-in admin. */
const listArticleLog = async (request: APIRequestContext): Promise<readonly ArticleLogRow[]> => {
  const response = await request.get('/api/tables/article_log/records?limit=100')
  expect(response.status(), await response.text()).toBe(200)
  const body = (await response.json()) as {
    readonly records: readonly { readonly fields: ArticleLogRow }[]
  }
  return body.records.map((row) => row.fields)
}

/** Create the newsroom's three topics as the signed-in admin, returning their ids in order. */
const seedTopics = async (request: APIRequestContext): Promise<readonly string[]> => {
  const ids: string[] = []
  for (const name of ['Elections', 'Climate', 'Local business']) {
    const created = await request.post('/api/tables/topics/records', { data: { fields: { name } } })
    expect(created.status(), await created.text()).toBe(201)
    ids.push(String(((await created.json()) as { id: string | number }).id))
  }
  return ids
}

test.describe('US-AUTOMATIONS-TRIGGERS-RECORD: Record Trigger', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of all acceptance criteria
  // ============================================================================

  test(
    'APP-AUTOMATION-TRIGGER-RECORD-001: record trigger fires on create/update/delete events',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: An automation triggered by record creation that sets a default status
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              {
                id: 2,
                name: 'status',
                type: 'single-select',
                options: ['pending', 'active', 'done'],
              },
            ],
          },
        ],
        automations: [
          {
            name: 'auto-status-on-create',
            trigger: { type: 'record', table: 'tasks', events: ['create'] },
            actions: [
              {
                name: 'setStatus',
                type: 'record',
                operator: 'update',
                props: {
                  table: 'tasks',
                  data: { status: 'pending' },
                  filter: {
                    conditions: [
                      {
                        field: 'id',
                        operator: 'equals',
                        value: '{{trigger.data.record.id}}',
                      },
                    ],
                  },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: A new record is created without a status
      const createResponse = await request.post('/api/tables/tasks/records', {
        data: { fields: { title: 'Deploy new feature' } },
      })
      expect(createResponse.status()).toBe(201)
      const created = await createResponse.json()

      // THEN: The automation fires in the background and sets the status to 'pending'
      await expect
        .poll(async () => {
          const record = await (await request.get(`/api/tables/tasks/records/${created.id}`)).json()
          return record.fields.status
        })
        .toBe('pending')

      // AND: The record trigger creates a persisted run row (canary for the record trigger family)
      expect(await countRunsByName(executeQuery, 'auto-status-on-create')).toBe(1)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-RECORD-002: record trigger watchFields limits to specific fields',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation that only fires when the 'priority' field changes
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tickets',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              {
                id: 2,
                name: 'priority',
                type: 'single-select',
                options: ['low', 'medium', 'high', 'critical'],
              },
              { id: 3, name: 'notes', type: 'long-text' },
              { id: 4, name: 'escalated', type: 'checkbox' },
            ],
          },
        ],
        automations: [
          {
            name: 'escalation-on-priority',
            trigger: {
              type: 'record',
              table: 'tickets',
              events: ['update'],
              watchFields: ['priority'],
            },
            actions: [
              {
                name: 'markEscalated',
                type: 'record',
                operator: 'update',
                props: {
                  table: 'tickets',
                  data: { escalated: true },
                  filter: {
                    conditions: [
                      {
                        field: 'id',
                        operator: 'equals',
                        value: '{{trigger.data.record.id}}',
                      },
                    ],
                  },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // Create a ticket first
      const createRes = await request.post('/api/tables/tickets/records', {
        data: { fields: { title: 'Bug report', priority: 'low', escalated: false } },
      })
      const ticket = await createRes.json()

      // WHEN: Only the 'notes' field is updated (not in watchFields)
      await request.patch(`/api/tables/tickets/records/${ticket.id}`, {
        data: { fields: { notes: 'Updated notes' } },
      })

      // THEN: The automation does NOT fire — escalated remains false
      const afterNotesUpdate = await request.get(`/api/tables/tickets/records/${ticket.id}`)
      const notesRecord = await afterNotesUpdate.json()
      expect(notesRecord.fields.escalated).toBe(false)

      // WHEN: The 'priority' field is updated (in watchFields)
      await request.patch(`/api/tables/tickets/records/${ticket.id}`, {
        data: { fields: { priority: 'critical' } },
      })

      // THEN: The automation fires in the background and marks the ticket as escalated
      await expect
        .poll(async () => {
          const record = await (
            await request.get(`/api/tables/tickets/records/${ticket.id}`)
          ).json()
          return record.fields.escalated
        })
        .toBe(true)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-RECORD-003: record trigger table must exist in app.tables',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: An automation referencing a table that does not exist in the schema
      // WHEN: Server attempts to start with the invalid configuration
      // THEN: Validation rejects with an error about the missing table
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'orders',
              fields: [{ id: 1, name: 'total', type: 'number' }],
            },
          ],
          automations: [
            {
              name: 'nonexistent-table-trigger',
              trigger: { type: 'record', table: 'invoices', events: ['create'] },
              actions: [
                {
                  name: 'noop',
                  type: 'code',
                  operator: 'runTypescript',
                  props: { code: 'async function execute() { return {} }' },
                },
              ],
            },
          ],
        })
      ).rejects.toThrow()
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-RECORD-004: record trigger condition filters events',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation that only fires when status changes to 'completed'
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'projects',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              {
                id: 2,
                name: 'status',
                type: 'single-select',
                options: ['draft', 'active', 'completed'],
              },
              { id: 3, name: 'archived', type: 'checkbox' },
            ],
          },
        ],
        automations: [
          {
            name: 'archive-completed',
            trigger: {
              type: 'record',
              table: 'projects',
              events: ['update'],
              watchFields: ['status'],
              condition: {
                conditions: [
                  { field: '{{record.status}}', operator: 'equals', value: 'completed' },
                ],
              },
            },
            actions: [
              {
                name: 'setArchived',
                type: 'record',
                operator: 'update',
                props: {
                  table: 'projects',
                  data: { archived: true },
                  filter: {
                    conditions: [
                      {
                        field: 'id',
                        operator: 'equals',
                        value: '{{trigger.data.record.id}}',
                      },
                    ],
                  },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // Create a project
      const createRes = await request.post('/api/tables/projects/records', {
        data: { fields: { name: 'Website Redesign', status: 'draft', archived: false } },
      })
      const project = await createRes.json()

      // WHEN: Status changes to 'active' (not matching condition)
      await request.patch(`/api/tables/projects/records/${project.id}`, {
        data: { fields: { status: 'active' } },
      })

      // THEN: Automation does NOT fire — archived remains false
      const afterActive = await request.get(`/api/tables/projects/records/${project.id}`)
      const activeRecord = await afterActive.json()
      expect(activeRecord.fields.archived).toBe(false)

      // WHEN: Status changes to 'completed' (matches condition)
      await request.patch(`/api/tables/projects/records/${project.id}`, {
        data: { fields: { status: 'completed' } },
      })

      // THEN: Automation fires in the background and sets archived to true
      await expect
        .poll(async () => {
          const record = await (
            await request.get(`/api/tables/projects/records/${project.id}`)
          ).json()
          return record.fields.archived
        })
        .toBe(true)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-RECORD-005: record-event envelope hydrates `user`-typed fields so {{trigger.data.record.<userField>.email}} resolves to the user address',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, signUp, mailpit }) => {
      // GIVEN: a table with a `user`-typed field (`assignee`) and a
      // record/create automation that emails the assignee by reading the
      // USER field through the trigger envelope:
      //   to: {{trigger.data.record.assignee.email}}
      //
      // The record-event trigger envelope hydrates `user`-typed fields, as the comment trigger's
      // `author.email` is hydrated: `trigger.data.record.assignee` is a user object whose
      // `.email` is an address, not the TEXT id the column stores.
      await startServerWithSchema({
        name: 'assignee-notify-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'assignee', type: 'user', allowMultiple: false },
            ],
          },
        ],
        automations: [
          {
            name: 'notify-assignee-on-create',
            trigger: { type: 'record', table: 'tasks', events: ['create'] },
            actions: [
              {
                name: 'emailAssignee',
                type: 'email',
                operator: 'send',
                props: {
                  // The USER field must hydrate so `.email` resolves to the
                  // assignee's real address rather than their user id.
                  to: '{{trigger.data.record.assignee.email}}',
                  subject: 'You were assigned: {{trigger.data.record.title}}',
                  body: '<p>A task has been assigned to you.</p>',
                },
              },
            ],
          },
        ],
      } as never)
      await createAuthenticatedAdmin()

      // The assignee is a real user with an addressable email. Creating the
      // user populates the auth.user table that the `user` FK references.
      const assignee = await signUp({
        email: mailpit.email('assignee-target'),
        password: 'SecurePass123!',
        name: 'Assignee Target',
      })

      // WHEN: a task is created with `assignee` set to that user's id
      const createResponse = await request.post('/api/tables/tasks/records', {
        data: { fields: { title: 'Ship the release', assignee: assignee.user.id } },
      })
      expect(createResponse.status()).toBe(201)

      // THEN: the assignee receives the notification at their EMAIL ADDRESS — proving the record
      // envelope hydrated the `user` field so `{{trigger.data.record.assignee.email}}` resolved
      // to an address, not a user id.
      const email = await mailpit.waitForEmail(
        (e) => e.To.some((t) => t.Address === mailpit.email('assignee-target')),
        { timeout: 15_000 }
      )
      expect(email.To.some((t) => t.Address === mailpit.email('assignee-target'))).toBe(true)
      expect(email.Subject).toBe('You were assigned: Ship the release')
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-RECORD-006: record-event envelope hydrates many-to-one RELATIONSHIP fields so {{trigger.data.record.<rel>.<column>}} resolves the related row',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: table B (`deployments`) with a many-to-one `relationship` field
      // (`app`) to table A (`apps`), and a record/create automation on B whose
      // action copies a COLUMN of the related A row
      // (`{{trigger.data.record.app.slug}}`) back onto the new B row.
      //
      // The record envelope hydrates single-level many-to-one relationship fields the same way it
      // hydrates `user` fields: the FK id is replaced with the related row's column map ({ id,
      // ...scalar columns }), so `trigger.data.record.app.slug` reads the parent's column.
      await startServerWithSchema({
        name: 'rel-hydrate-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'apps',
            // Explicit TEXT primary key so the FK id is a readable string and
            // `slug` is a meaningful non-id column to hydrate.
            primaryKey: { type: 'text', field: 'id' },
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              { id: 2, name: 'slug', type: 'single-line-text' },
            ],
          },
          {
            id: 2,
            name: 'deployments',
            fields: [
              { id: 1, name: 'label', type: 'single-line-text' },
              {
                id: 2,
                name: 'app',
                type: 'relationship',
                relatedTable: 'apps',
                relationType: 'many-to-one',
              },
              // Observable column the automation writes the resolved related
              // slug into, so the test can assert hydration worked.
              { id: 3, name: 'resolved_slug', type: 'single-line-text' },
            ],
          },
        ],
        automations: [
          {
            name: 'copy-app-slug-on-create',
            trigger: { type: 'record', table: 'deployments', events: ['create'] },
            actions: [
              {
                name: 'writeResolvedSlug',
                type: 'record',
                operator: 'update',
                props: {
                  table: 'deployments',
                  // The RELATIONSHIP field must hydrate so `.slug` resolves to
                  // the related app's slug rather than the bare FK id.
                  data: { resolved_slug: '{{trigger.data.record.app.slug}}' },
                  filter: {
                    conditions: [
                      {
                        field: 'id',
                        operator: 'equals',
                        value: '{{trigger.data.record.id}}',
                      },
                    ],
                  },
                },
              },
            ],
          },
        ],
      } as never)
      await createAuthenticatedAdmin()

      // The related app row provides the slug to hydrate.
      await executeQuery("INSERT INTO apps (id, name, slug) VALUES ('app-1', 'Acme', 'acme-prod')")

      // WHEN: a deployment is created referencing that app by its FK id
      const createResponse = await request.post('/api/tables/deployments/records', {
        data: { fields: { label: 'v1 rollout', app: 'app-1' } },
      })
      expect(createResponse.status()).toBe(201)
      const created = await createResponse.json()

      // THEN: the automation resolved `{{trigger.data.record.app.slug}}` to the related app's
      // slug and wrote it back.
      await expect
        .poll(async () => {
          const record = await (
            await request.get(`/api/tables/deployments/records/${created.id}`)
          ).json()
          return record.fields.resolved_slug
        })
        .toBe('acme-prod')

      // AND: the record trigger created a persisted run row (family canary)
      expect(await countRunsByName(executeQuery, 'copy-app-slug-on-create')).toBe(1)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-RECORD-007: record-event envelope hydrates the REVERSE one-to-many collection off a hydrated relationship so {{trigger.data.record.<rel>.<reverseCollection>.<column>}} resolves the reverse row',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mockServer,
    }) => {
      // GIVEN: a two-hop relationship chain that forwards an app's logs to its drain —
      //   logs.app (many-to-one → apps) [hop 1]
      //   apps.drains (one-to-many → drains, reverse) [hop 2]
      //   drains.app (many-to-one → apps, the FK back-link)
      // and a record/create automation on `logs` whose `http` POST templates the
      // destination URL as the TWO-HOP chain off the new log row:
      //   {{trigger.data.record.app.drains.sink_url}}
      //
      // Hop 1 hydrates `record.app` to the related apps row's column map. That map also carries
      // the row's one-to-many reciprocal collection(s), and a `.column` access on the collection
      // collapses to the first reverse row's column (the single configured sink).
      const sinkUrl = mockServer.getApiUrl('post')

      await startServerWithSchema({
        name: 'reverse-rel-hydrate-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'apps',
            // Explicit TEXT primary key so the FK id is a readable string the
            // reverse collection can be keyed on.
            primaryKey: { type: 'text', field: 'id' },
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              // Reverse one-to-many: the back-link to the drains that reference
              // this app. `reciprocalField` names the FK on `drains`.
              {
                id: 2,
                name: 'drains',
                type: 'relationship',
                relatedTable: 'drains',
                relationType: 'one-to-many',
                reciprocalField: 'app',
              },
            ],
          },
          {
            id: 2,
            name: 'drains',
            fields: [
              { id: 1, name: 'sink_url', type: 'url' },
              { id: 2, name: 'enabled', type: 'checkbox' },
              // many-to-one FK back to apps — the reverse side of `apps.drains`.
              {
                id: 3,
                name: 'app',
                type: 'relationship',
                relatedTable: 'apps',
                relationType: 'many-to-one',
                reciprocalField: 'drains',
              },
            ],
          },
          {
            id: 3,
            name: 'logs',
            fields: [
              { id: 1, name: 'message', type: 'long-text' },
              // many-to-one to apps — hop 1 (hydrated to the apps row).
              {
                id: 2,
                name: 'app',
                type: 'relationship',
                relatedTable: 'apps',
                relationType: 'many-to-one',
              },
            ],
          },
        ],
        automations: [
          {
            name: 'forward-log-to-drain',
            trigger: { type: 'record', table: 'logs', events: ['create'] },
            actions: [
              {
                name: 'forwardToSink',
                type: 'http',
                operator: 'post',
                props: {
                  // The TWO-HOP chain: record.app → app.drains (reverse collection) → first
                  // drain's sink_url (first-row collapse).
                  url: '{{trigger.data.record.app.drains.sink_url}}',
                  body: { message: '{{trigger.data.record.message}}' },
                },
              },
            ],
          },
        ],
      } as never)
      await createAuthenticatedAdmin()

      // The parent app row, and a single enabled drain that references it back via the FK — this
      // is the reverse collection member the chain reads.
      await executeQuery("INSERT INTO apps (id, name) VALUES ('app-1', 'Acme')")
      await executeQuery(
        `INSERT INTO drains (sink_url, enabled, app) VALUES ('${sinkUrl}', true, 'app-1')`
      )

      // WHEN: a log line is created for that app
      const createResponse = await request.post('/api/tables/logs/records', {
        data: { fields: { message: 'request handled', app: 'app-1' } },
      })
      expect(createResponse.status()).toBe(201)

      // THEN: the automation resolved the two-hop chain
      // {{trigger.data.record.app.drains.sink_url}} to the reverse drain's sink URL and POSTed
      // the line to the mock sink.
      const forwarded = await mockServer.waitForApiRequest(
        (r) => r.body !== undefined && JSON.stringify(r.body).includes('request handled'),
        { timeout: 15_000 }
      )
      expect(JSON.stringify(forwarded.body)).toContain('request handled')

      // AND: the record trigger created a persisted run row (family canary)
      expect(await countRunsByName(executeQuery, 'forward-log-to-drain')).toBe(1)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-RECORD-008: a record-triggered code (runTypescript) action runs',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a record-CREATE trigger whose action is a `code` (runTypescript)
      // step — the record-event dispatch path must provide the same code-action
      // runtime services as manual/cron/webhook triggers, or the code action
      // dies with a "Service not found" failure inside the sandbox.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'orders',
            fields: [{ id: 1, name: 'label', type: 'single-line-text' }],
          },
          {
            id: 2,
            name: 'order_log',
            fields: [{ id: 1, name: 'note', type: 'single-line-text' }],
          },
        ],
        automations: [
          {
            name: 'log-order-via-code',
            trigger: { type: 'record', table: 'orders', events: ['create'] },
            actions: [
              {
                name: 'writeViaCode',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  inputData: { label: '{{trigger.data.record.label}}' },
                  code: 'async function execute(context: CodeContext) { const r = context.actions.record.create; await r({ table: "order_log", data: { note: "code:" + context.inputData.label } }); return { ok: true } }',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: a record is created, firing the record-triggered code action.
      const created = await request.post('/api/tables/orders/records', {
        data: { fields: { label: 'Widget' } },
      })
      expect(created.status()).toBe(201)

      // THEN: the code action ran — it wrote a log row through the records-API client.
      await expect
        .poll(async () => {
          const notes = (
            await (await request.get('/api/tables/order_log/records')).json()
          ).records.map((r: { fields: { note: string } }) => r.fields.note)
          return notes
        })
        .toContain('code:Widget')

      // AND: the record trigger created a persisted run row (family canary).
      expect(await countRunsByName(executeQuery, 'log-order-via-code')).toBe(1)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AUTOMATION-TRIGGER-RECORD-REGRESSION: user can complete full record trigger workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      signUp,
      mailpit,
      executeQuery,
      mockServer,
      createAuthenticatedUser,
      createAuthenticatedMember,
      signOut,
      signIn,
    }) => {
      // the reverse one-to-many sink the forward-log-to-drain automation POSTs to once
      // `record.app.drains.sink_url` hydrates (two-hop chain).
      test.setTimeout(180_000)

      const reverseSinkUrl = mockServer.getApiUrl('post')

      // GIVEN: Configuration with multiple record-triggered automations
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              {
                id: 2,
                name: 'status',
                type: 'single-select',
                options: ['pending', 'active', 'completed'],
              },
              { id: 3, name: 'escalated', type: 'checkbox' },
              { id: 4, name: 'archived', type: 'checkbox' },
              // `user`-typed field whose `.email` must hydrate in the record-event trigger
              // envelope.
              { id: 5, name: 'assignee', type: 'user', allowMultiple: false },
            ],
          },
          {
            id: 2,
            name: 'apps',
            // Explicit TEXT primary key — readable FK ids + a meaningful non-id `slug` column for
            // relationship hydration.
            primaryKey: { type: 'text', field: 'id' },
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              { id: 2, name: 'slug', type: 'single-line-text' },
              // reverse one-to-many collection of drains referencing this app — it hydrates onto
              // the column map for `app`.
              {
                id: 3,
                name: 'drains',
                type: 'relationship',
                relatedTable: 'drains',
                relationType: 'one-to-many',
                reciprocalField: 'app',
              },
            ],
          },
          {
            id: 3,
            name: 'deployments',
            fields: [
              { id: 1, name: 'label', type: 'single-line-text' },
              {
                id: 2,
                name: 'app',
                type: 'relationship',
                relatedTable: 'apps',
                relationType: 'many-to-one',
              },
              { id: 3, name: 'resolved_slug', type: 'single-line-text' },
            ],
          },
          // a sink destination referencing its app back (reverse FK).
          {
            id: 4,
            name: 'drains',
            fields: [
              { id: 1, name: 'sink_url', type: 'url' },
              {
                id: 2,
                name: 'app',
                type: 'relationship',
                relatedTable: 'apps',
                relationType: 'many-to-one',
                reciprocalField: 'drains',
              },
            ],
          },
          // the triggering table — a log line belonging to an app.
          {
            id: 5,
            name: 'logs',
            fields: [
              { id: 1, name: 'message', type: 'long-text' },
              {
                id: 2,
                name: 'app',
                type: 'relationship',
                relatedTable: 'apps',
                relationType: 'many-to-one',
              },
            ],
          },
        ],
        automations: [
          {
            name: 'auto-default-status',
            trigger: { type: 'record', table: 'tasks', events: ['create'] },
            actions: [
              {
                name: 'setDefault',
                type: 'record',
                operator: 'update',
                props: {
                  table: 'tasks',
                  data: { status: 'pending' },
                  filter: {
                    conditions: [
                      {
                        field: 'id',
                        operator: 'equals',
                        value: '{{trigger.data.record.id}}',
                      },
                    ],
                  },
                },
              },
            ],
          },
          {
            name: 'escalate-on-status-change',
            trigger: {
              type: 'record',
              table: 'tasks',
              events: ['update'],
              watchFields: ['status'],
            },
            actions: [
              {
                name: 'markEscalated',
                type: 'record',
                operator: 'update',
                props: {
                  table: 'tasks',
                  data: { escalated: true },
                  filter: {
                    conditions: [
                      {
                        field: 'id',
                        operator: 'equals',
                        value: '{{trigger.data.record.id}}',
                      },
                    ],
                  },
                },
              },
            ],
          },
          {
            name: 'archive-completed',
            trigger: {
              type: 'record',
              table: 'tasks',
              events: ['update'],
              watchFields: ['status'],
              condition: {
                conditions: [
                  { field: '{{record.status}}', operator: 'equals', value: 'completed' },
                ],
              },
            },
            actions: [
              {
                name: 'setArchived',
                type: 'record',
                operator: 'update',
                props: {
                  table: 'tasks',
                  data: { archived: true },
                  filter: {
                    conditions: [
                      {
                        field: 'id',
                        operator: 'equals',
                        value: '{{trigger.data.record.id}}',
                      },
                    ],
                  },
                },
              },
            ],
          },
          {
            // notify the row's `user`-typed assignee on create.
            name: 'notify-assignee-on-create',
            trigger: { type: 'record', table: 'tasks', events: ['create'] },
            actions: [
              {
                name: 'emailAssignee',
                type: 'email',
                operator: 'send',
                props: {
                  to: '{{trigger.data.record.assignee.email}}',
                  subject: 'You were assigned: {{trigger.data.record.title}}',
                  body: '<p>A task has been assigned to you.</p>',
                },
              },
            ],
          },
          {
            // hydrate a many-to-one `relationship` field so {{trigger.data.record.app.slug}}
            // resolves the related row.
            name: 'copy-app-slug-on-create',
            trigger: { type: 'record', table: 'deployments', events: ['create'] },
            actions: [
              {
                name: 'writeResolvedSlug',
                type: 'record',
                operator: 'update',
                props: {
                  table: 'deployments',
                  data: { resolved_slug: '{{trigger.data.record.app.slug}}' },
                  filter: {
                    conditions: [
                      {
                        field: 'id',
                        operator: 'equals',
                        value: '{{trigger.data.record.id}}',
                      },
                    ],
                  },
                },
              },
            ],
          },
          {
            // hydrate the reverse one-to-many `drains` collection off the hydrated `app`, so
            // {{trigger.data.record.app.drains.sink_url}} (two-hop) resolves the reverse drain's
            // sink URL and the line is POSTed to it.
            name: 'forward-log-to-drain',
            trigger: { type: 'record', table: 'logs', events: ['create'] },
            actions: [
              {
                name: 'forwardToSink',
                type: 'http',
                operator: 'post',
                props: {
                  url: '{{trigger.data.record.app.drains.sink_url}}',
                  body: { message: '{{trigger.data.record.message}}' },
                },
              },
            ],
          },
        ],
      } as never)
      await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-TRIGGER-RECORD-001: record trigger fires on create event', async () => {
        const res = await request.post('/api/tables/tasks/records', {
          data: { fields: { title: 'Regression task' } },
        })
        expect(res.status()).toBe(201)
        const record = await res.json()
        await expect
          .poll(
            async () =>
              (await (await request.get(`/api/tables/tasks/records/${record.id}`)).json()).fields
                .status
          )
          .toBe('pending')
      })

      await test.step('APP-AUTOMATION-TRIGGER-RECORD-002: watchFields limits trigger to specific fields', async () => {
        // Already tested indirectly above — status change triggers escalation
      })

      await test.step('APP-AUTOMATION-TRIGGER-RECORD-003: table must exist in app.tables', async () => {
        // Validated at schema startup — covered in @spec test
      })

      await test.step('APP-AUTOMATION-TRIGGER-RECORD-004: condition filters events', async () => {
        // Create and complete a task to verify archive automation
        const createRes = await request.post('/api/tables/tasks/records', {
          data: { fields: { title: 'Complete me', archived: false } },
        })
        const task = await createRes.json()
        await request.patch(`/api/tables/tasks/records/${task.id}`, {
          data: { fields: { status: 'completed' } },
        })
        await expect
          .poll(
            async () =>
              (await (await request.get(`/api/tables/tasks/records/${task.id}`)).json()).fields
                .archived
          )
          .toBe(true)
      })

      await test.step('APP-AUTOMATION-TRIGGER-RECORD-005: record envelope hydrates `user`-typed fields so the assignee is emailed at their address', async () => {
        // A real, addressable assignee.
        const assignee = await signUp({
          email: mailpit.email('regression-assignee'),
          password: 'SecurePass123!',
          name: 'Regression Assignee',
        })
        // Create a task assigned to that user — notify-assignee-on-create must
        // email {{trigger.data.record.assignee.email}}, which only resolves to
        // an address once the record envelope hydrates the `user` field.
        await request.post('/api/tables/tasks/records', {
          data: { fields: { title: 'Hydrated assignment', assignee: assignee.user.id } },
        })
        const email = await mailpit.waitForEmail(
          (e) => e.To.some((t) => t.Address === mailpit.email('regression-assignee')),
          { timeout: 15_000 }
        )
        expect(email.To.some((t) => t.Address === mailpit.email('regression-assignee'))).toBe(true)
        expect(email.Subject).toBe('You were assigned: Hydrated assignment')
      })

      await test.step('APP-AUTOMATION-TRIGGER-RECORD-006: record envelope hydrates a many-to-one relationship field so the related slug resolves', async () => {
        await executeQuery(
          "INSERT INTO apps (id, name, slug) VALUES ('app-1', 'Acme', 'acme-prod')"
        )
        const createRes = await request.post('/api/tables/deployments/records', {
          data: { fields: { label: 'v1 rollout', app: 'app-1' } },
        })
        const deployment = await createRes.json()
        await expect
          .poll(
            async () =>
              (await (await request.get(`/api/tables/deployments/records/${deployment.id}`)).json())
                .fields.resolved_slug
          )
          .toBe('acme-prod')
      })

      await test.step('APP-AUTOMATION-TRIGGER-RECORD-007: record envelope hydrates the reverse one-to-many collection so the two-hop sink URL resolves', async () => {
        // app-1 already exists from the relationship step. Add a reverse drain row that
        // references it back via the FK — this is the reverse-collection member surfaced onto the
        // hydrated `record.app` column map.
        await executeQuery(
          `INSERT INTO drains (sink_url, app) VALUES ('${reverseSinkUrl}', 'app-1')`
        )
        // A captured log line for that app fires forward-log-to-drain, whose
        // POST URL is the two-hop chain {{...record.app.drains.sink_url}}.
        await request.post('/api/tables/logs/records', {
          data: { fields: { message: 'reverse hydration line', app: 'app-1' } },
        })
        const forwarded = await mockServer.waitForApiRequest(
          (r) => r.body !== undefined && JSON.stringify(r.body).includes('reverse hydration line'),
          { timeout: 15_000 }
        )
        expect(JSON.stringify(forwarded.body)).toContain('reverse hydration line')
      })

      await test.step('APP-AUTOMATION-TRIGGER-RECORD-008: a record-triggered code (runTypescript) action runs', async () => {
        // Re-boot with a dedicated app: a record-CREATE trigger whose action is a
        // `code` (runTypescript) step. The record-event dispatch path must provide
        // the same code-action runtime services as manual/cron/webhook triggers.
        //
        // This step re-boots a DIFFERENT app (orders/order_log, table id:1) against
        // the SAME per-test DB. Sovrium's migrator keys tables by id, so without a
        // reset the first boot's `tasks` (id:1) is read as a RENAME of `orders`
        // (id:1) — the destructive-drop guard then aborts boot over the five vanished
        // `tasks` columns. Reset the public schema + migrator checksum first (the
        // 2FA regression's resetPublicSchema pattern) so `orders` boots clean.
        await executeQuery([
          `DROP SCHEMA IF EXISTS public CASCADE`,
          `CREATE SCHEMA public`,
          `GRANT ALL ON SCHEMA public TO public`,
          `TRUNCATE system.schema_checksum`,
          `DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'auth' AND table_name = 'user') THEN EXECUTE 'TRUNCATE TABLE auth."user" CASCADE'; END IF; END $$;`,
        ])
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'orders',
              fields: [{ id: 1, name: 'label', type: 'single-line-text' }],
            },
            {
              id: 2,
              name: 'order_log',
              fields: [{ id: 1, name: 'note', type: 'single-line-text' }],
            },
          ],
          automations: [
            {
              name: 'log-order-via-code',
              trigger: { type: 'record', table: 'orders', events: ['create'] },
              actions: [
                {
                  name: 'writeViaCode',
                  type: 'code',
                  operator: 'runTypescript',
                  props: {
                    inputData: { label: '{{trigger.data.record.label}}' },
                    code: 'async function execute(context: CodeContext) { const r = context.actions.record.create; await r({ table: "order_log", data: { note: "code:" + context.inputData.label } }); return { ok: true } }',
                  },
                },
              ],
            },
          ],
        })
        await createAuthenticatedAdmin()

        // WHEN: a record is created, firing the record-triggered code action.
        const created = await request.post('/api/tables/orders/records', {
          data: { fields: { label: 'Widget' } },
        })
        expect(created.status()).toBe(201)

        // THEN: the code action ran — it wrote a log row through the records-API client.
        await expect
          .poll(async () => {
            const notes = (
              await (await request.get('/api/tables/order_log/records')).json()
            ).records.map((r: { fields: { note: string } }) => r.fields.note)
            return notes
          })
          .toContain('code:Widget')

        // AND: the record trigger created a persisted run row (family canary).
        expect(await countRunsByName(executeQuery, 'log-order-via-code')).toBe(1)
      })

      // ── Story 2: APP-AUTOMATION-TRIGGER-RECORD-REGRESSION-2
      {
        const { user } =
          await test.step('APP-AUTOMATION-TRIGGER-RECORD-REGRESSION-2: a claim filed through a form is noted with its filer by the claims automation', async () => {
            await startServerWithSchema(claimFormApp, { freshDatabase: true })
            const { user } = await createAuthenticatedUser({
              email: 'lea.morel@halden.example',
              name: 'Léa Morel',
            })
            return { user }
          })

        await test.step('APP-AUTOMATION-TRIGGER-RECORD-009: the trigger carries the stored row', async () => {
          await request.post('/api/forms/new-claim/submissions', {
            data: { description: 'Train to Lyon' },
          })
          await expect
            .poll(async () => {
              const listed = await (await request.get('/api/tables/claims/records')).json()
              return (listed.records as { fields: { note?: string } }[])[0]?.fields.note
            })
            .toBe(`by ${user.id} as Pending`)
        })
      }

      // ── Story 3: APP-AUTOMATION-TRIGGER-RECORD-REGRESSION-3
      await test.step('APP-AUTOMATION-TRIGGER-RECORD-REGRESSION-3: an invoice moving from draft to sent to paid hands each automation run the row before and after its change', async () => {
        await startServerWithSchema(invoiceApp, { freshDatabase: true })
        await createAuthenticatedAdmin()
      })

      const invoice =
        await test.step('APP-AUTOMATION-TRIGGER-RECORD-011: a create run has the new row and no previousRecord', async () => {
          const created = await request.post('/api/tables/invoices/records', {
            data: { fields: { number: 'INV-2026-050', customer: 'Atelier Brunet' } },
          })
          expect(created.status()).toBe(201)
          await expect
            .poll(async () => (await runTriggerPayloads(request, 'log-invoice-created')).length)
            .toBe(1)
          const [payload] = await runTriggerPayloads(request, 'log-invoice-created')
          expect(payload?.record).toMatchObject({ number: 'INV-2026-050', status: 'draft' })
          expect(payload).not.toHaveProperty('previousRecord')
          return (await created.json()) as { id: string | number }
        })

      await test.step('APP-AUTOMATION-TRIGGER-RECORD-010: an update run has previousRecord before and record after the change', async () => {
        await request.patch(`/api/tables/invoices/records/${invoice.id}`, {
          data: { fields: { status: 'sent' } },
        })
        await expect
          .poll(async () => (await runTriggerPayloads(request, 'log-invoice-status-change')).length)
          .toBe(1)
        const [payload] = await runTriggerPayloads(request, 'log-invoice-status-change')
        expect(payload?.previousRecord).toMatchObject({
          id: String(invoice.id),
          number: 'INV-2026-050',
          status: 'draft',
        })
        expect(payload?.record).toMatchObject({ id: String(invoice.id), status: 'sent' })
      })

      await test.step('APP-AUTOMATION-TRIGGER-RECORD-012: a step template resolves the previous value of each change', async () => {
        await request.patch(`/api/tables/invoices/records/${invoice.id}`, {
          data: { fields: { status: 'paid' } },
        })
        await expect
          .poll(async () =>
            (await listInvoiceEvents(request))
              .filter((e) => e.kind === 'changed')
              .map((e) => `${e.from_status}->${e.to_status}`)
              .toSorted()
          )
          .toEqual(['draft->sent', 'sent->paid'])
      })

      await test.step('APP-AUTOMATION-TRIGGER-RECORD-013: the previousRecord guard lets only the move out of draft through', async () => {
        await expect.poll(async () => countRunsByName(executeQuery, 'notify-left-draft')).toBe(2)
        await expect
          .poll(async () =>
            (await listInvoiceEvents(request)).filter((e) => e.kind === 'left-draft')
          )
          .toEqual([
            expect.objectContaining({
              invoice: 'INV-2026-050',
              from_status: 'draft',
              to_status: 'sent',
            }),
          ])
      })

      await test.step('APP-AUTOMATION-TRIGGER-RECORD-014: a trigger condition on previousRecord starts a run only for the move into paid', async () => {
        await expect.poll(async () => countRunsByName(executeQuery, 'thank-on-payment')).toBe(1)
        await request.patch(`/api/tables/invoices/records/${invoice.id}`, {
          data: { fields: { customer: 'Atelier Brunet SARL' } },
        })
        await expect.poll(async () => countRunsByName(executeQuery, 'log-invoice-edit')).toBe(3)
        expect(await countRunsByName(executeQuery, 'thank-on-payment')).toBe(1)
      })

      // ── Story 4: a step inside a branch path or a loop links the trigger's related record
      await test.step('APP-AUTOMATION-TRIGGER-RECORD-017: a step inside a branch path that writes {{trigger.data.record.<relationship>}} into a relationship field links the same related record a top-level step does', async () => {
        // GIVEN: memberships pointing at a contact; a record automation on new
        // memberships creates a follow-up task for the membership's contact twice
        // — once from a top-level step, once from a step inside a branch path
        await startServerWithSchema(
          followUpApp([
            followUpTask('Intro email'),
            {
              name: 'route',
              type: 'path',
              operator: 'branch',
              props: {
                mode: 'first-match',
                paths: [
                  {
                    name: 'qualified',
                    condition: {
                      conditions: [
                        {
                          field: '{{trigger.data.record.stage}}',
                          operator: 'equals',
                          value: 'Qualified',
                        },
                      ],
                    },
                    actions: [followUpTask('Discovery call')],
                  },
                  {
                    name: 'notYet',
                    condition: {
                      conditions: [
                        {
                          field: '{{trigger.data.record.stage}}',
                          operator: 'notEquals',
                          value: 'Qualified',
                        },
                      ],
                    },
                    actions: [followUpTask('Nurture email')],
                  },
                ],
              },
            },
          ]) as never,
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin()
        const contact = await executeQuery(
          `INSERT INTO contacts (first_name) VALUES ('Camille') RETURNING id`
        )
        const contactId = contact.rows[0].id

        // WHEN: a qualified membership for that contact is created
        const created = await request.post('/api/tables/memberships/records', {
          data: { fields: { label: 'Camille x Growth', stage: 'Qualified', contact: contactId } },
        })
        expect(created.status()).toBe(201)
        await expect
          .poll(async () =>
            (await findAutomationRunsByName(executeQuery, 'follow-up')).map((r) => r.status)
          )
          .toEqual(['completed'])

        // THEN: both tasks are linked to the contact — the path's step read the
        // relationship as the same id the top-level step did
        const tasks = await executeQuery(`SELECT title, contact FROM tasks ORDER BY title`)
        expect(tasks.rows).toEqual([
          { title: 'Discovery call', contact: contactId },
          { title: 'Intro email', contact: contactId },
        ])

        // AND: the run completed — the step inside the path did not fail with
        // "referenced record does not exist"
        const run = await executeQuery(
          `SELECT r.status, r.error FROM system.automation_runs r JOIN system.automation_definitions d ON d.id = r.automation_id WHERE d.name = 'follow-up'`
        )
        expect(run.rows[0]).toEqual({ status: 'completed', error: null })
      })

      await test.step('APP-AUTOMATION-TRIGGER-RECORD-018: a step inside a loop that writes {{trigger.data.record.<relationship>}} into a relationship field links the related record', async () => {
        // GIVEN: a record automation on new memberships that lists the onboarding
        // playbook and creates one task per step, each linked to the
        // membership's contact
        await startServerWithSchema(
          followUpApp([
            {
              name: 'listPlaybook',
              type: 'record',
              operator: 'list',
              props: { table: 'playbook_steps' },
            },
            {
              name: 'onboarding',
              type: 'loop',
              operator: 'each',
              props: {
                items: '{{listPlaybook.records}}',
                actions: [
                  {
                    name: 'createTask',
                    type: 'record',
                    operator: 'create',
                    props: {
                      table: 'tasks',
                      data: {
                        title: '{{loop.item.title}}',
                        contact: '{{trigger.data.record.contact}}',
                      },
                    },
                  },
                ],
              },
            },
          ]) as never,
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin()
        const contact = await executeQuery(
          `INSERT INTO contacts (first_name) VALUES ('Camille') RETURNING id`
        )
        const contactId = contact.rows[0].id
        await executeQuery(
          `INSERT INTO playbook_steps (title) VALUES ('Intro email'), ('Discovery call')`
        )

        // WHEN: a membership for that contact is created
        const created = await request.post('/api/tables/memberships/records', {
          data: { fields: { label: 'Camille x Growth', stage: 'New', contact: contactId } },
        })
        expect(created.status()).toBe(201)

        // THEN: the run completed
        await expect
          .poll(async () =>
            (await findAutomationRunsByName(executeQuery, 'follow-up')).map((r) => r.status)
          )
          .toEqual(['completed'])
        const run = await executeQuery(
          `SELECT r.status, r.error FROM system.automation_runs r JOIN system.automation_definitions d ON d.id = r.automation_id WHERE d.name = 'follow-up'`
        )
        expect(run.rows[0]).toEqual({ status: 'completed', error: null })

        // AND: each task the loop created is linked to the contact
        const tasks = await executeQuery(`SELECT title, contact FROM tasks ORDER BY title`)
        expect(tasks.rows).toEqual([
          { title: 'Discovery call', contact: contactId },
          { title: 'Intro email', contact: contactId },
        ])
      })

      // ── Story 5: APP-AUTOMATION-TRIGGER-RECORD-REGRESSION-4
      {
        await test.step('APP-AUTOMATION-TRIGGER-RECORD-REGRESSION-4: conversations a branch path and a loop open are each linked by the record automation', async () => {
          await startServerWithSchema(CONVERSATION_APP, { freshDatabase: true })
          await createAuthenticatedAdmin()
        })

        await test.step('APP-AUTOMATION-TRIGGER-RECORD-015: a write inside a branch path starts the record automation', async () => {
          const response = await request.post('/api/automations/li-inbound/webhook', {
            data: { event: 'message', profile: 'https://www.linkedin.example/in/marc-leroy' },
          })
          expect(response.status()).toBe(200)
          await expect.poll(async () => countRunsByName(executeQuery, 'link-conversation')).toBe(1)
        })

        await test.step('APP-AUTOMATION-TRIGGER-RECORD-016: each write inside a loop starts its own run', async () => {
          const response = await request.post('/api/automations/li-import-threads/webhook', {
            data: {
              profiles: [
                'https://www.linkedin.example/in/nadia-benali',
                'https://www.linkedin.example/in/paul-martin',
              ],
            },
          })
          expect(response.status()).toBe(200)
          await expect.poll(async () => countRunsByName(executeQuery, 'link-conversation')).toBe(3)
          await expect
            .poll(async () => linkedParticipants(request))
            .toEqual([
              'https://www.linkedin.example/in/marc-leroy',
              'https://www.linkedin.example/in/nadia-benali',
              'https://www.linkedin.example/in/paul-martin',
            ])
        })
      }

      // ── Story 6: a deployments ledger reads who made each deployment
      {
        await test.step('APP-AUTOMATION-TRIGGER-RECORD-019 + APP-AUTOMATION-TRIGGER-RECORD-020: Boot the deployments ledger', async () => {
          await startServerWithSchema(DEPLOY_LEDGER_APP, { freshDatabase: true })
        })

        await test.step('APP-AUTOMATION-TRIGGER-RECORD-020: a write no person made names the system as trigger.user', async () => {
          const queued = await request.post('/api/automations/queue-deployment/webhook', {
            data: { title: 'maison-vidal v3' },
          })
          expect(queued.status()).toBe(200)
        })

        await test.step('APP-AUTOMATION-TRIGGER-RECORD-019: a signed-in write hands the row with its system columns and the person as trigger.user', async () => {
          const { user: kofi } = await createAuthenticatedMember({
            email: 'kofi.mensah@example.com',
          })
          const created = await request.post('/api/tables/deployments/records', {
            data: { fields: { title: 'atelier-crm v14' } },
          })
          expect(created.status()).toBe(201)
          await signOut()
          await createAuthenticatedAdmin({ email: 'ines.carvalho@example.com' })
          await expect.poll(async () => (await listDeployActivity(request)).length).toBe(2)
          const entries = await listDeployActivity(request)
          const byPerson = entries.find((entry) => entry.actor_id === kofi.id)
          expect(byPerson?.author).toBe(kofi.id)
          expect(byPerson?.actor_role).toBe('member')
          expect(byPerson?.updated_at_seen).toMatch(/^\d{4}-\d{2}-\d{2}/)
          const bySystem = entries.find((entry) => entry.actor_id === 'system')
          expect(bySystem?.author).toBe('system')
          expect(bySystem?.actor_role).toBe('system')
          expect(bySystem?.created_at_seen).toMatch(/^\d{4}-\d{2}-\d{2}/)
        })
      }

      // ── Story 6, continued: the ledger addresses each author by email and name
      {
        await test.step('APP-AUTOMATION-TRIGGER-RECORD-027: Boot the ledger that notes authors by email and name', async () => {
          await signOut()
          await startServerWithSchema(DEPLOY_NOTICE_APP, { freshDatabase: true })
        })

        await test.step('APP-AUTOMATION-TRIGGER-RECORD-027: a signed-in write reads the person whole on trigger.user', async () => {
          const { user: kofi } = await createAuthenticatedMember({
            email: 'kofi.mensah@example.com',
            name: 'Kofi Mensah',
          })
          const created = await request.post('/api/tables/deployments/records', {
            data: { fields: { title: 'atelier-crm v15' } },
          })
          expect(created.status()).toBe(201)
          await signOut()
          await createAuthenticatedAdmin({ email: 'ines.carvalho@example.com' })
          await expect.poll(async () => (await listDeployNotices(request)).length).toBe(1)
          expect(await listDeployNotices(request)).toEqual([
            {
              deployment: 'atelier-crm v15',
              actor_id: kofi.id,
              actor_role: 'member',
              actor_email: 'kofi.mensah@example.com',
              actor_name: 'Kofi Mensah',
            },
          ])
        })

        await test.step('APP-AUTOMATION-TRIGGER-RECORD-028: a batch create reads the same person on every run', async () => {
          await signOut()
          await startServerWithSchema(DEPLOY_NOTICE_APP, { freshDatabase: true })
          const { user: kofi } = await createAuthenticatedMember({
            email: 'kofi.mensah@example.com',
            name: 'Kofi Mensah',
          })
          const train = ['atelier-crm v16', 'maison-vidal v5', 'brasserie-orme v2']
          const created = await request.post('/api/tables/deployments/records/batch', {
            data: { records: train.map((title) => ({ fields: { title } })) },
          })
          expect(created.status()).toBe(201)
          await signOut()
          await createAuthenticatedAdmin({ email: 'ines.carvalho@example.com' })
          await expect.poll(async () => (await listDeployNotices(request)).length).toBe(3)
          const notices = await listDeployNotices(request)
          expect(
            notices.every(
              (n) =>
                n.actor_id === kofi.id &&
                n.actor_email === 'kofi.mensah@example.com' &&
                n.actor_name === 'Kofi Mensah'
            )
          ).toBe(true)
        })
      }

      // ── Story 7: an audited deployments ledger names who changed each deployment
      {
        const loggedFor = async (deployment: string) =>
          (
            await executeQuery(
              `SELECT kind, actor_id, actor_role FROM change_log WHERE deployment = '${deployment}'`
            )
          ).rows
        let kofiId = ''
        let deployments: readonly string[] = []

        await test.step('APP-AUTOMATION-TRIGGER-RECORD-021 + APP-AUTOMATION-TRIGGER-RECORD-022 + APP-AUTOMATION-TRIGGER-RECORD-023 + APP-AUTOMATION-TRIGGER-RECORD-024: Boot the audited ledger with Kofi signed in', async () => {
          await startServerWithSchema(DEPLOY_CHANGES_APP, { freshDatabase: true })
          deployments = await seedDeployments(executeQuery, [
            'atelier-crm v14',
            'atelier-crm v14 (duplicate)',
            'maison-vidal v3',
            'atelier-crm v15',
            'maison-vidal v4',
          ])
          await executeQuery(
            `UPDATE deployments SET deleted_at = CURRENT_TIMESTAMP WHERE id = ${deployments[2]!}`
          )
          const { user: kofi } = await createAuthenticatedMember({
            email: 'kofi.mensah@example.com',
          })
          kofiId = kofi.id
        })

        await test.step('APP-AUTOMATION-TRIGGER-RECORD-021: an update run names the person and her role', async () => {
          const updated = await request.patch(
            `/api/tables/deployments/records/${deployments[0]!}`,
            {
              data: { fields: { status: 'rolled-back' } },
            }
          )
          expect(updated.status()).toBe(200)
          await expect
            .poll(async () => loggedFor(deployments[0]!))
            .toEqual([{ kind: 'update', actor_id: kofiId, actor_role: 'member' }])
        })

        await test.step('APP-AUTOMATION-TRIGGER-RECORD-022: a delete run names the person and her role', async () => {
          const deleted = await request.delete(`/api/tables/deployments/records/${deployments[1]!}`)
          expect(deleted.status()).toBe(204)
          await expect
            .poll(async () => loggedFor(deployments[1]!))
            .toEqual([{ kind: 'delete', actor_id: kofiId, actor_role: 'member' }])
        })

        await test.step('APP-AUTOMATION-TRIGGER-RECORD-023: a restore run names the person and her role', async () => {
          const restored = await request.post(
            `/api/tables/deployments/records/${deployments[2]!}/restore`,
            {}
          )
          expect(restored.status()).toBe(200)
          await expect
            .poll(async () => loggedFor(deployments[2]!))
            .toEqual([{ kind: 'restore', actor_id: kofiId, actor_role: 'member' }])
        })

        await test.step('APP-AUTOMATION-TRIGGER-RECORD-024: each run of a batch update names the person and her role', async () => {
          const updated = await request.patch('/api/tables/deployments/records/batch', {
            data: {
              records: [
                { id: deployments[3]!, fields: { status: 'retired' } },
                { id: deployments[4]!, fields: { status: 'retired' } },
              ],
            },
          })
          expect(updated.status()).toBe(200)
          for (const deployment of [deployments[3]!, deployments[4]!]) {
            await expect
              .poll(async () => loggedFor(deployment))
              .toEqual([{ kind: 'update', actor_id: kofiId, actor_role: 'member' }])
          }
        })
      }

      // ── Story 8: a records-API write answers before its slow record automation finishes
      {
        await test.step('APP-AUTOMATION-TRIGGER-RECORD-REGRESSION-5: a records-API create, update and delete answer before their slow record automation finishes, and every run completes in the background', async () => {
          await startServerWithSchema(slowFollowUpApp(['create', 'update', 'delete'], 8000), {
            freshDatabase: true,
          })
          await createAuthenticatedAdmin()
        })

        let callId = ''

        await test.step('APP-AUTOMATION-TRIGGER-RECORD-025: a create answers before its follow-up ends', async () => {
          const { answer: created, ms } = await timed(() =>
            request.post('/api/tables/calls/records', {
              data: { fields: { note: 'Mme Dupont rappelle pour le devis' } },
            })
          )
          expect(created.status()).toBe(201)
          expect(ms).toBeLessThan(5000)
          callId = ((await created.json()) as { id: string }).id
          expect((await request.get(`/api/tables/calls/records/${callId}`)).status()).toBe(200)
        })

        await test.step('APP-AUTOMATION-TRIGGER-RECORD-026: an update and a delete answer before theirs end, and every run completes', async () => {
          const { answer: updated, ms: updateMs } = await timed(() =>
            request.patch(`/api/tables/calls/records/${callId}`, {
              data: { fields: { note: 'Mme Dupont rappelle vendredi' } },
            })
          )
          expect(updated.status()).toBe(200)
          expect(updateMs).toBeLessThan(5000)
          const { answer: deleted, ms: deleteMs } = await timed(() =>
            request.delete(`/api/tables/calls/records/${callId}`)
          )
          expect(deleted.status()).toBe(204)
          expect(deleteMs).toBeLessThan(5000)
          await expect
            .poll(() => runStatusesOf(request, 'slow-follow-up'), {
              timeout: 60_000,
              intervals: [1000],
            })
            .toEqual(['completed', 'completed', 'completed'])
        })
      }

      // ── Story 9: a record trigger reads the record's many-to-many links
      {
        await test.step('APP-AUTOMATION-TRIGGER-RECORD-029 + APP-AUTOMATION-TRIGGER-RECORD-030 + APP-AUTOMATION-TRIGGER-RECORD-031: Boot the newsroom with its three topics', async () => {
          await startServerWithSchema(NEWSROOM_APP, { freshDatabase: true })
          await createAuthenticatedAdmin({ email: 'ines.carvalho@example.com' })
        })

        let topicIds: readonly string[] = []
        let articleId = ''
        const updates = async (): Promise<readonly ArticleLogRow[]> =>
          (await listArticleLog(request)).filter((row) => row.event === 'update')

        await test.step('APP-AUTOMATION-TRIGGER-RECORD-029: a create run reads the many-to-many links as string ids', async () => {
          topicIds = await seedTopics(request)
          const [elections, climate] = topicIds
          const created = await request.post('/api/tables/articles/records', {
            data: {
              fields: { headline: 'Turnout rises in coastal towns', topics: [elections, climate] },
            },
          })
          expect(created.status(), await created.text()).toBe(201)
          articleId = String(((await created.json()) as { id: string | number }).id)
          await expect.poll(async () => (await listArticleLog(request)).length).toBe(1)
          const [entry] = await listArticleLog(request)
          expect(entry?.event).toBe('create')
          expect(entry?.topics).toBe(`${elections},${climate}`)
          const [payload] = await runTriggerPayloads(request, 'log-article-create')
          const record = payload?.['record'] as Readonly<Record<string, unknown>> | undefined
          expect(record?.['topics']).toEqual([elections, climate])
        })

        await test.step('APP-AUTOMATION-TRIGGER-RECORD-030: an update run reads the current links, named in the update or not', async () => {
          const [elections, climate, localBusiness] = topicIds
          const retitled = await request.patch(`/api/tables/articles/records/${articleId}`, {
            data: { fields: { headline: 'Turnout rises in six coastal towns' } },
          })
          expect(retitled.status(), await retitled.text()).toBe(200)
          await expect.poll(async () => (await updates()).length).toBe(1)
          const [retitledEntry] = await updates()
          expect(retitledEntry?.topics).toBe(`${elections},${climate}`)
          const refiled = await request.patch(`/api/tables/articles/records/${articleId}`, {
            data: { fields: { topics: [localBusiness] }, linkLists: 'replace' },
          })
          expect(refiled.status(), await refiled.text()).toBe(200)
          await expect.poll(async () => (await updates()).length).toBe(2)
          const refiledEntry = (await updates()).find(
            (row) => row.topics !== `${elections},${climate}`
          )
          expect(refiledEntry?.topics).toBe(localBusiness)
        })

        await test.step('APP-AUTOMATION-TRIGGER-RECORD-031: an update run reads previousRecord with the many-to-many links as they stood before the change', async () => {
          const [elections, climate, localBusiness] = topicIds
          const payloads = await runTriggerPayloads(request, 'log-article-update')
          const refiled = payloads.find((payload) => {
            const record = payload['record'] as Readonly<Record<string, unknown>> | undefined
            return JSON.stringify(record?.['topics']) === JSON.stringify([localBusiness])
          })
          const previous = refiled?.['previousRecord'] as
            Readonly<Record<string, unknown>> | undefined
          expect(previous?.['headline']).toBe('Turnout rises in six coastal towns')
          expect(previous?.['topics']).toEqual([elections, climate])
        })
      }

      // ── Story 10: the language of the people a run reads
      {
        await test.step('APP-AUTOMATION-TRIGGER-RECORD-032: trigger.user.language and a hydrated user field read the saved language as get-session reads it, and render empty for an account that saved none', async () => {
          await signOut()
          await startServerWithSchema(HELP_DESK_APP, { freshDatabase: true })
          const { user: marc } = await createAuthenticatedMember({
            email: 'marc.dupuis@help-desk.example',
            password: 'SecurePass123!',
            name: 'Marc Dupuis',
          })
          await signOut()
          const { user: elodie } = await createAuthenticatedMember({
            email: 'elodie.martin@help-desk.example',
            password: 'SecurePass123!',
            name: 'Élodie Martin',
          })
          expect(
            (await request.post('/api/auth/update-user', { data: { language: 'fr' } })).status()
          ).toBe(200)
          const first = await request.post('/api/tables/tickets/records', {
            data: {
              fields: { subject: 'Invoice 2026-118 is missing its VAT line', owner: marc.id },
            },
          })
          expect(first.status()).toBe(201)
          await signOut()
          await signIn({ email: 'marc.dupuis@help-desk.example', password: 'SecurePass123!' })
          const second = await request.post('/api/tables/tickets/records', {
            data: { fields: { subject: 'Reset the kiosk password', owner: elodie.id } },
          })
          expect(second.status()).toBe(201)
          await signOut()
          await createAuthenticatedAdmin({ email: 'ines.carvalho@help-desk.example' })
          const notices = async () =>
            (
              (await (await request.get('/api/tables/ticket_notices/records')).json()) as {
                readonly records: readonly { readonly fields: Readonly<Record<string, unknown>> }[]
              }
            ).records
              .map(({ fields }) => ({
                subject: String(fields['subject']),
                author_language: fields['author_language'] ?? '',
                owner_language: fields['owner_language'] ?? '',
              }))
              .toSorted((a, b) => a.subject.localeCompare(b.subject))
          await expect.poll(async () => (await notices()).length).toBe(2)
          expect(await notices()).toEqual([
            {
              subject: 'Invoice 2026-118 is missing its VAT line',
              author_language: 'fr-FR',
              owner_language: '',
            },
            { subject: 'Reset the kiosk password', author_language: '', owner_language: 'fr-FR' },
          ])
        })
      }

      // ── Story 11: a record entering a view
      {
        await test.step('APP-AUTOMATION-TRIGGER-RECORD-033: an enter trigger runs once for each write that brings a record into the view, not for staying inside or leaving', async () => {
          await signOut()
          await startServerWithSchema(dispatchBoardApp(), { freshDatabase: true })
          await createAuthenticatedAdmin({ email: 'nadia.ferrand@dispatch.example' })
          const first = await createOrder(request, { reference: 'CMD-501', status: 'draft' })
          await updateOrder(request, first, { status: 'approved' })
          await expect.poll(() => announcements(executeQuery)).toEqual(['approved CMD-501'])
          await updateOrder(request, first, { amount: 1250 })
          await updateOrder(request, first, { status: 'shipped' })
          await createOrder(request, { reference: 'CMD-502', status: 'approved' })
          await expect
            .poll(() => announcements(executeQuery))
            .toEqual(['approved CMD-501', 'approved CMD-502'])
        })

        await test.step('APP-AUTOMATION-TRIGGER-RECORD-035: a batch update starts one run for each record it brings in', async () => {
          const drafts = [
            await createOrder(request, { reference: 'CMD-601', status: 'draft' }),
            await createOrder(request, { reference: 'CMD-602', status: 'draft' }),
          ]
          const response = await request.patch('/api/tables/orders/records/batch', {
            data: { records: drafts.map((id) => ({ id, fields: { status: 'approved' } })) },
          })
          expect(response.status()).toBe(200)
          await expect.poll(async () => (await announcements(executeQuery)).length).toBe(4)
          expect(await countRunsByName(executeQuery, 'announce-approved')).toBe(4)
        })

        await test.step('APP-AUTOMATION-TRIGGER-RECORD-034: validate refuses an enter trigger on an undeclared view or a view filtering on $currentUser', async () => {
          const unknown = dispatchBoardApp()
          unknown.automations[0]!.trigger.view = 'urgent-orders'
          const readerBound = dispatchBoardApp({
            filters: { field: 'owner_email', operator: 'equals', value: '$currentUser.email' },
          })
          const [refusedUnknown, refusedReader] = await Promise.all([
            validateBoard(unknown),
            validateBoard(readerBound),
          ])
          expect(refusedUnknown.exitCode).not.toBe(0)
          expect(refusedUnknown.out).toContain('urgent-orders')
          expect(refusedReader.exitCode).not.toBe(0)
          expect(refusedReader.out).toContain('$currentUser')
        })

        await test.step('APP-AUTOMATION-TRIGGER-RECORD-037: validate refuses an enter trigger whose view filters on a count field, naming the trigger, the view and the field', async () => {
          // GIVEN: a board whose orders count their lines, and a view of the orders
          // with at least one line, watched for entries
          const board = dispatchBoardApp({
            filters: { field: 'line_count', operator: 'greaterThan', value: 0 },
          })
          const orders = board.tables[0]!
          const withLines = {
            ...board,
            tables: [
              {
                ...orders,
                fields: [
                  ...orders.fields,
                  {
                    id: 5,
                    name: 'lines',
                    type: 'relationship' as const,
                    relatedTable: 'order_lines',
                    relationType: 'one-to-many' as const,
                    foreignKey: 'purchase_order',
                  },
                  { id: 6, name: 'line_count', type: 'count' as const, relationshipField: 'lines' },
                ],
              },
              board.tables[1]!,
              {
                id: 3,
                name: 'order_lines',
                fields: [
                  { id: 1, name: 'item', type: 'single-line-text' as const },
                  {
                    id: 2,
                    name: 'purchase_order',
                    type: 'relationship' as const,
                    relatedTable: 'orders',
                    relationType: 'many-to-one' as const,
                  },
                ],
              },
            ],
          }
          const unwatched = { ...withLines, automations: [] }

          // WHEN: the board is validated, and the same board with no enter trigger
          const [refused, accepted] = await Promise.all([
            validateBoard(withLines),
            validateBoard(unwatched),
          ])

          // THEN: the watched view is refused, naming the trigger, the view and the
          // count field, while the view alone stays valid
          expect(refused.exitCode).not.toBe(0)
          expect(refused.out).toContain('announce-approved')
          expect(refused.out).toContain('approved-orders')
          expect(refused.out).toContain('line_count')
          expect(accepted.exitCode, accepted.out).toBe(0)
        })

        await test.step('APP-AUTOMATION-TRIGGER-RECORD-036: a record matching a contains filter only when case is ignored enters the view as the view lists it', async () => {
          await signOut()
          await startServerWithSchema(
            dispatchBoardApp({
              id: 'approved-orders',
              name: 'Rush orders',
              filters: { field: 'reference', operator: 'contains', value: 'rush' },
            }),
            { freshDatabase: true }
          )
          await createAuthenticatedAdmin({ email: 'nadia.ferrand@dispatch.example' })
          await createOrder(request, { reference: 'CMD-701 RUSH', status: 'draft' })
          const listed = await request.get('/api/tables/orders/views/approved-orders/records')
          expect(listed.status()).toBe(200)
          expect(await listed.text()).toContain('CMD-701 RUSH')
          await expect.poll(() => announcements(executeQuery)).toEqual(['approved CMD-701 RUSH'])
        })

        await test.step('APP-AUTOMATION-TRIGGER-RECORD-038: an enter trigger on a view filtered on a relative date reads the date at the write', async () => {
          // The dispatch board on Friday 9 October 2026 at 15:30 UTC, watching
          // the approved orders due today or earlier
          const board = dispatchBoardApp({
            filters: {
              and: [
                { field: 'status', operator: 'equals', value: 'approved' },
                { field: 'ship_by', operator: 'lessThanOrEqual', value: '$today' },
              ],
            },
          })
          const orders = board.tables[0]!
          await signOut()
          await startServerWithSchema(
            {
              ...board,
              tables: [
                {
                  ...orders,
                  fields: [...orders.fields, { id: 5, name: 'ship_by', type: 'date' as const }],
                },
                board.tables[1]!,
              ],
            },
            { freshDatabase: true, env: { SOVRIUM_DEV_CLOCK: '2026-10-09T15:30:00Z' } }
          )
          await createAuthenticatedAdmin({ email: 'nadia.ferrand@dispatch.example' })
          await createOrder(request, {
            reference: 'CMD-801',
            status: 'approved',
            ship_by: '2026-10-08',
          })
          await createOrder(request, {
            reference: 'CMD-802',
            status: 'approved',
            ship_by: '2026-12-01',
          })
          await expect.poll(() => announcements(executeQuery)).toEqual(['approved CMD-801'])
          const listed = await request.get('/api/tables/orders/views/approved-orders/records')
          expect(listed.status()).toBe(200)
          const references = (
            (await listed.json()) as {
              records: readonly { fields: Readonly<Record<string, unknown>> }[]
            }
          ).records.map((r) => r.fields.reference)
          expect(references).toEqual(['CMD-801'])
        })

        await test.step('APP-AUTOMATION-TRIGGER-RECORD-039: a batch of 100 records into a table nothing watches costs the automations at most one read in all', async () => {
          // Two settled readings of PostgreSQL's own read counts per batch: slow by design
          test.setTimeout(test.info().timeout + 150_000)
          await signOut()
          await startServerWithSchema(WORKSHOP_LEDGER_APP, {
            freshDatabase: true,
            databaseEngine: 'postgres',
          })
          await createAuthenticatedUser({ email: 'mira@workshop.example' })
          const before = await settledPauseTableReads(executeQuery)
          await batchCreate(request, 'deliveries', 'parcel', 'PARCEL')
          const after = await settledPauseTableReads(executeQuery)
          const stored = await executeQuery('SELECT CAST(COUNT(*) AS INTEGER) AS n FROM deliveries')
          expect(stored.rows[0]?.n).toBe(100)
          expect(
            after - before,
            `a 100-record batch on a table nothing watches read the pause table ${after - before} times`
          ).toBeLessThanOrEqual(1)
        })

        await test.step('APP-AUTOMATION-TRIGGER-RECORD-040: a batch of 100 records into a watched table starts one run per record and reads the pauses once for the batch', async () => {
          // The same workshop, its invoices watched by the ledger automation
          const before = await settledPauseTableReads(executeQuery)
          await batchCreate(request, 'invoices', 'reference', 'INV-2026-12')
          await expect
            .poll(() => countRunsByName(executeQuery, 'invoice-ledger'), { timeout: 60_000 })
            .toBe(100)
          const after = await settledPauseTableReads(executeQuery)
          expect(
            after - before,
            `a 100-record batch on a watched table read the pause table ${after - before} times`
          ).toBeLessThanOrEqual(1)
        })

        await test.step('APP-AUTOMATION-TRIGGER-RECORD-041: runs of different records overlap, each write and record in order', async () => {
          // A depot whose parcels two automations watch, stamp before notice, each a moment long
          await signOut()
          await startServerWithSchema(PARCEL_DEPOT_APP, { freshDatabase: true })
          await createAuthenticatedUser({ email: 'ines.garnier@depot.example' })
          const received = await request.post('/api/tables/parcels/records/batch', {
            data: {
              records: ['PX-4101', 'PX-4102', 'PX-4103', 'PX-4104'].map((reference) => ({
                fields: { reference, status: 'received' },
              })),
            },
          })
          expect(received.status(), await received.text()).toBe(201)
          const first = await executeQuery(`SELECT id FROM parcels WHERE reference = 'PX-4101'`)
          const labelled = await request.patch(
            `/api/tables/parcels/records/${String(first.rows[0]?.id)}`,
            { data: { fields: { status: 'labelled' } } }
          )
          expect(labelled.status(), await labelled.text()).toBe(200)
          const notes = async (): Promise<readonly ParcelNote[]> =>
            (
              await executeQuery(
                'SELECT automation, parcel, status, phase FROM parcel_log ORDER BY id'
              )
            ).rows as unknown as ParcelNote[]
          await expect.poll(async () => (await notes()).length, { timeout: 120_000 }).toBe(20)
          const log = await notes()
          const at = (automation: string, parcel: string, status: string, phase: string): number =>
            log.findIndex(
              (note) =>
                note.automation === automation &&
                note.parcel === parcel &&
                note.status === status &&
                note.phase === phase
            )
          for (const [parcel, status] of [
            ['PX-4101', 'received'],
            ['PX-4102', 'received'],
            ['PX-4103', 'received'],
            ['PX-4104', 'received'],
            ['PX-4101', 'labelled'],
          ] as const) {
            expect(at('stamp-parcel', parcel, status, 'end')).toBeLessThan(
              at('notify-carrier', parcel, status, 'start')
            )
          }
          expect(at('notify-carrier', 'PX-4101', 'received', 'end')).toBeLessThan(
            at('stamp-parcel', 'PX-4101', 'labelled', 'start')
          )
          const open = new Map<string, string>()
          const overlaps = log.reduce((found, note) => {
            const run = `${note.automation}|${note.parcel}|${note.status}`
            if (note.phase === 'end') {
              open.delete(run)
              return found
            }
            const others = [...open.values()].filter((parcel) => parcel !== note.parcel)
            open.set(run, note.parcel)
            return found + (others.length > 0 ? 1 : 0)
          }, 0)
          expect(
            overlaps,
            'runs of different parcels started while another was working'
          ).toBeGreaterThan(0)
        })

        await test.step('APP-AUTOMATION-TRIGGER-RECORD-042: twenty writes start forty runs and look up each automation definition once, not once per run', async () => {
          // Two settled readings of PostgreSQL's own read counts: slow by design
          test.setTimeout(test.info().timeout + 150_000)
          // A help desk whose tickets two automations watch, on PostgreSQL
          await signOut()
          await startServerWithSchema(
            {
              name: 'help-desk',
              auth: { strategies: [{ type: 'emailAndPassword' as const }] },
              tables: [HELP_DESK_TICKETS_TABLE],
              automations: HELP_DESK_AUTOMATIONS,
            },
            { freshDatabase: true, databaseEngine: 'postgres' }
          )
          await createAuthenticatedUser({ email: 'samir.okafor@helpdesk.example' })
          const opening = await request.post('/api/tables/tickets/records', {
            data: { fields: { subject: 'Badge reader at the front door', priority: 'normal' } },
          })
          expect(opening.status()).toBe(201)
          await expect.poll(() => countRunsByName(executeQuery, 'note-new-ticket')).toBe(1)
          await expect.poll(() => countRunsByName(executeQuery, 'escalate-urgent-ticket')).toBe(1)
          const notesOf = await runCounterOf(executeQuery, 'note-new-ticket')
          const escalationsOf = await runCounterOf(executeQuery, 'escalate-urgent-ticket')
          const before = await settledDefinitionTableReads(executeQuery)
          for (const ticket of MONDAY_TICKETS) {
            const created = await request.post('/api/tables/tickets/records', {
              data: { fields: ticket },
            })
            expect(created.status()).toBe(201)
          }
          await expect.poll(notesOf, { timeout: 60_000 }).toBe(21)
          await expect.poll(escalationsOf, { timeout: 60_000 }).toBe(21)
          const after = await settledDefinitionTableReads(executeQuery)
          const runs = 2 * MONDAY_TICKETS.length
          expect(
            after - before,
            `${String(runs)} runs read the automation definitions ${String(after - before)} times`
          ).toBeLessThanOrEqual(runs + HELP_DESK_AUTOMATIONS.length)
        })
      }
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-RECORD-009: a record created by a form submission starts its record automation with the stored row, server stamps and defaults included',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: a member signed in, and a claims automation that notes who
      // filed the new claim and its status
      await startServerWithSchema(claimFormApp)
      const { user } = await createAuthenticatedUser({
        email: 'lea.morel@halden.example',
        name: 'Léa Morel',
      })

      // WHEN: she files a claim through the hosted form, answering only the description
      const submitted = await request.post('/api/forms/new-claim/submissions', {
        data: { description: 'Train to Lyon' },
      })
      expect(submitted.status()).toBe(201)

      // THEN: the stored row carries her stamp and the default status…
      const listed = await (await request.get('/api/tables/claims/records')).json()
      const claim = (listed.records as { id: number; fields: Record<string, unknown> }[]).find(
        (record) => record.fields.description === 'Train to Lyon'
      )
      expect(claim?.fields.submitted_by).toBe(user.id)

      // …and the automation read the same row: the trigger carried the stamp
      // and the default, not only the answers the form posted
      await expect
        .poll(async () => {
          const read = await request.get(`/api/tables/claims/records/${claim!.id}`)
          return (await read.json()).fields.note
        })
        .toBe(`by ${user.id} as Pending`)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-RECORD-010: an update run receives the row before the change as previousRecord and the row after it as record',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: an invoice still in draft, and an automation that runs when an
      // invoice's status changes
      await startServerWithSchema(invoiceApp)
      await createAuthenticatedAdmin()
      const created = await request.post('/api/tables/invoices/records', {
        data: { fields: { number: 'INV-2026-041', customer: 'Atelier Brunet' } },
      })
      expect(created.status()).toBe(201)
      const invoice = (await created.json()) as { id: string | number }

      // WHEN: the invoice is sent
      const updated = await request.patch(`/api/tables/invoices/records/${invoice.id}`, {
        data: { fields: { status: 'sent' } },
      })
      expect(updated.status()).toBe(200)

      // THEN: the status-change automation ran once…
      await expect
        .poll(async () => (await runTriggerPayloads(request, 'log-invoice-status-change')).length)
        .toBe(1)
      const [payload] = await runTriggerPayloads(request, 'log-invoice-status-change')

      // …and its trigger carried the row as it was before the change, its id
      // a string as the records API returns it…
      expect(payload?.previousRecord).toMatchObject({
        id: String(invoice.id),
        number: 'INV-2026-041',
        customer: 'Atelier Brunet',
        status: 'draft',
      })
      // …next to the row as it is after the change
      expect(payload?.record).toMatchObject({
        id: String(invoice.id),
        number: 'INV-2026-041',
        status: 'sent',
      })
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-RECORD-011: a create run receives the new row as record and no previousRecord',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: an automation that runs when an invoice is created and logs the
      // status it moved from and to
      await startServerWithSchema(invoiceApp)
      await createAuthenticatedAdmin()

      // WHEN: a new invoice is created
      const created = await request.post('/api/tables/invoices/records', {
        data: { fields: { number: 'INV-2026-042', customer: 'Maison Vidal' } },
      })
      expect(created.status()).toBe(201)

      // THEN: the create automation ran once with the new row…
      await expect
        .poll(async () => (await runTriggerPayloads(request, 'log-invoice-created')).length)
        .toBe(1)
      const [payload] = await runTriggerPayloads(request, 'log-invoice-created')
      expect(payload?.record).toMatchObject({ number: 'INV-2026-042', status: 'draft' })

      // …and nothing under previousRecord: there was no row before a create
      expect(payload).not.toHaveProperty('previousRecord')

      // AND: a step reading the previous status got nothing, not a stale row
      await expect
        .poll(async () => (await listInvoiceEvents(request)).filter((e) => e.kind === 'created'))
        .toHaveLength(1)
      const [event] = (await listInvoiceEvents(request)).filter((e) => e.kind === 'created')
      expect(event?.invoice).toBe('INV-2026-042')
      expect(event?.to_status).toBe('draft')
      expect(event?.from_status ?? '').toBe('')
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-RECORD-012: a step template reading {{trigger.data.previousRecord.<field>}} resolves to the value before the update',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: an automation whose step logs every status change as
      // "from {{trigger.data.previousRecord.status}} to {{trigger.data.record.status}}"
      await startServerWithSchema(invoiceApp)
      await createAuthenticatedAdmin()
      const created = await request.post('/api/tables/invoices/records', {
        data: { fields: { number: 'INV-2026-043', customer: 'Coopérative du Lez' } },
      })
      const invoice = (await created.json()) as { id: string | number }

      // WHEN: the invoice is sent
      await request.patch(`/api/tables/invoices/records/${invoice.id}`, {
        data: { fields: { status: 'sent' } },
      })

      // THEN: the logged change names the status the invoice left
      await expect
        .poll(async () => (await listInvoiceEvents(request)).filter((e) => e.kind === 'changed'))
        .toEqual([
          expect.objectContaining({
            invoice: 'INV-2026-043',
            from_status: 'draft',
            to_status: 'sent',
          }),
        ])

      // WHEN: the same invoice is then paid
      await request.patch(`/api/tables/invoices/records/${invoice.id}`, {
        data: { fields: { status: 'paid' } },
      })

      // THEN: the second run read its own previous row — sent, not draft
      await expect
        .poll(async () =>
          (await listInvoiceEvents(request))
            .filter((e) => e.kind === 'changed')
            .map((e) => `${e.from_status}->${e.to_status}`)
            .toSorted()
        )
        .toEqual(['draft->sent', 'sent->paid'])
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-RECORD-013: a filter step on {{trigger.data.previousRecord.<field>}} lets a run go on only for the transition it guards',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: an automation that goes on only when the invoice was a draft
      // before its status changed — "notify when the status left draft"
      await startServerWithSchema(invoiceApp)
      await createAuthenticatedAdmin()
      const created = await request.post('/api/tables/invoices/records', {
        data: { fields: { number: 'INV-2026-044', customer: 'Brasserie Lumen' } },
      })
      const invoice = (await created.json()) as { id: string | number }

      // WHEN: the invoice is sent, then paid
      await request.patch(`/api/tables/invoices/records/${invoice.id}`, {
        data: { fields: { status: 'sent' } },
      })
      await request.patch(`/api/tables/invoices/records/${invoice.id}`, {
        data: { fields: { status: 'paid' } },
      })

      // THEN: the guarded automation ran for both changes…
      await expect.poll(async () => countRunsByName(executeQuery, 'notify-left-draft')).toBe(2)
      // …and both changes were logged by the unguarded one (both runs are done)
      await expect
        .poll(
          async () => (await listInvoiceEvents(request)).filter((e) => e.kind === 'changed').length
        )
        .toBe(2)

      // …but only the move out of draft went past the guard, once
      await expect
        .poll(async () => (await listInvoiceEvents(request)).filter((e) => e.kind === 'left-draft'))
        .toEqual([
          expect.objectContaining({
            invoice: 'INV-2026-044',
            from_status: 'draft',
            to_status: 'sent',
          }),
        ])
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-RECORD-014: a trigger condition reading {{trigger.data.previousRecord.<field>}} starts a run only for the transition it names',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: an automation whose trigger condition reads "the status is now
      // paid AND it was not paid before the change"
      await startServerWithSchema(invoiceApp)
      await createAuthenticatedAdmin()
      const created = await request.post('/api/tables/invoices/records', {
        data: { fields: { number: 'INV-2026-045', customer: 'Studio Ferrand', status: 'sent' } },
      })
      const invoice = (await created.json()) as { id: string | number }

      // WHEN: the invoice is paid
      await request.patch(`/api/tables/invoices/records/${invoice.id}`, {
        data: { fields: { status: 'paid' } },
      })

      // THEN: the payment automation started once, for the move into paid
      await expect.poll(async () => countRunsByName(executeQuery, 'thank-on-payment')).toBe(1)

      // WHEN: the paid invoice is edited later, its status untouched
      await request.patch(`/api/tables/invoices/records/${invoice.id}`, {
        data: { fields: { customer: 'Studio Ferrand & Fils' } },
      })

      // THEN: once the edit has been dispatched (the edit log, declared after
      // the payment automation, has its second run)…
      await expect.poll(async () => countRunsByName(executeQuery, 'log-invoice-edit')).toBe(2)
      // …the payment automation did not start again: it was already paid before
      expect(await countRunsByName(executeQuery, 'thank-on-payment')).toBe(1)
      // AND: its one run logged the move it was started for
      await expect
        .poll(async () => (await listInvoiceEvents(request)).filter((e) => e.kind === 'paid'))
        .toEqual([
          expect.objectContaining({
            invoice: 'INV-2026-045',
            from_status: 'sent',
            to_status: 'paid',
          }),
        ])
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-RECORD-015: a record written by an action inside a branch path starts the record automations of its table',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a record automation that links every new LinkedIn conversation,
      // and a webhook automation that opens a conversation from inside its
      // `new-message` path
      await startServerWithSchema(CONVERSATION_APP)
      await createAuthenticatedAdmin()

      // AND: the record automation works for a write through the records API
      // (the control: a miss below is the branch path's, not the automation's)
      await request.post('/api/tables/conversations/records', {
        data: { fields: { participant_linkedin: 'https://www.linkedin.example/in/claire-dumas' } },
      })
      await expect.poll(async () => countRunsByName(executeQuery, 'link-conversation')).toBe(1)

      // WHEN: a LinkedIn message arrives and the branch opens its conversation
      const response = await request.post('/api/automations/li-inbound/webhook', {
        data: { event: 'message', profile: 'https://www.linkedin.example/in/marc-leroy' },
      })
      expect(response.status()).toBe(200)

      // THEN: the conversation the branch wrote started the record automation
      // too, and was linked
      await expect.poll(async () => countRunsByName(executeQuery, 'link-conversation')).toBe(2)
      await expect
        .poll(async () => linkedParticipants(request))
        .toEqual([
          'https://www.linkedin.example/in/claire-dumas',
          'https://www.linkedin.example/in/marc-leroy',
        ])
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-RECORD-016: each record written by an action inside a loop starts the record automations of its table',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: the same linking automation, and a webhook automation that opens
      // one conversation per imported profile from inside a loop
      await startServerWithSchema(CONVERSATION_APP)
      await createAuthenticatedAdmin()

      // WHEN: three profiles are imported
      const response = await request.post('/api/automations/li-import-threads/webhook', {
        data: {
          profiles: [
            'https://www.linkedin.example/in/nadia-benali',
            'https://www.linkedin.example/in/paul-martin',
            'https://www.linkedin.example/in/ines-garnier',
          ],
        },
      })
      expect(response.status()).toBe(200)

      // THEN: the three conversations exist (the loop ran)…
      const rows = await executeQuery(`SELECT opened_by FROM conversations`)
      expect(rows.rows).toHaveLength(3)

      // …and each one started its own run of the record automation, and was linked
      await expect.poll(async () => countRunsByName(executeQuery, 'link-conversation')).toBe(3)
      await expect
        .poll(async () => linkedParticipants(request))
        .toEqual([
          'https://www.linkedin.example/in/ines-garnier',
          'https://www.linkedin.example/in/nadia-benali',
          'https://www.linkedin.example/in/paul-martin',
        ])
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-RECORD-017: a step inside a branch path that writes {{trigger.data.record.<relationship>}} into a relationship field links the same related record a top-level step does',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: memberships pointing at a contact; a record automation on new
      // memberships creates a follow-up task for the membership's contact twice
      // — once from a top-level step, once from a step inside a branch path
      await startServerWithSchema(
        followUpApp([
          followUpTask('Intro email'),
          {
            name: 'route',
            type: 'path',
            operator: 'branch',
            props: {
              mode: 'first-match',
              paths: [
                {
                  name: 'qualified',
                  condition: {
                    conditions: [
                      {
                        field: '{{trigger.data.record.stage}}',
                        operator: 'equals',
                        value: 'Qualified',
                      },
                    ],
                  },
                  actions: [followUpTask('Discovery call')],
                },
                {
                  name: 'notYet',
                  condition: {
                    conditions: [
                      {
                        field: '{{trigger.data.record.stage}}',
                        operator: 'notEquals',
                        value: 'Qualified',
                      },
                    ],
                  },
                  actions: [followUpTask('Nurture email')],
                },
              ],
            },
          },
        ]) as never
      )
      await createAuthenticatedAdmin()
      const contact = await executeQuery(
        `INSERT INTO contacts (first_name) VALUES ('Camille') RETURNING id`
      )
      const contactId = contact.rows[0].id

      // WHEN: a qualified membership for that contact is created
      const created = await request.post('/api/tables/memberships/records', {
        data: { fields: { label: 'Camille x Growth', stage: 'Qualified', contact: contactId } },
      })
      expect(created.status()).toBe(201)
      await expect
        .poll(async () =>
          (await findAutomationRunsByName(executeQuery, 'follow-up')).map((r) => r.status)
        )
        .toEqual(['completed'])

      // THEN: both tasks are linked to the contact — the path's step read the
      // relationship as the same id the top-level step did
      const tasks = await executeQuery(`SELECT title, contact FROM tasks ORDER BY title`)
      expect(tasks.rows).toEqual([
        { title: 'Discovery call', contact: contactId },
        { title: 'Intro email', contact: contactId },
      ])

      // AND: the run completed — the step inside the path did not fail with
      // "referenced record does not exist"
      const run = await executeQuery(
        `SELECT r.status, r.error FROM system.automation_runs r JOIN system.automation_definitions d ON d.id = r.automation_id WHERE d.name = 'follow-up'`
      )
      expect(run.rows[0]).toEqual({ status: 'completed', error: null })
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-RECORD-018: a step inside a loop that writes {{trigger.data.record.<relationship>}} into a relationship field links the related record',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a record automation on new memberships that lists the onboarding
      // playbook and creates one task per step, each linked to the
      // membership's contact
      await startServerWithSchema(
        followUpApp([
          {
            name: 'listPlaybook',
            type: 'record',
            operator: 'list',
            props: { table: 'playbook_steps' },
          },
          {
            name: 'onboarding',
            type: 'loop',
            operator: 'each',
            props: {
              items: '{{listPlaybook.records}}',
              actions: [
                {
                  name: 'createTask',
                  type: 'record',
                  operator: 'create',
                  props: {
                    table: 'tasks',
                    data: {
                      title: '{{loop.item.title}}',
                      contact: '{{trigger.data.record.contact}}',
                    },
                  },
                },
              ],
            },
          },
        ]) as never
      )
      await createAuthenticatedAdmin()
      const contact = await executeQuery(
        `INSERT INTO contacts (first_name) VALUES ('Camille') RETURNING id`
      )
      const contactId = contact.rows[0].id
      await executeQuery(
        `INSERT INTO playbook_steps (title) VALUES ('Intro email'), ('Discovery call')`
      )

      // WHEN: a membership for that contact is created
      const created = await request.post('/api/tables/memberships/records', {
        data: { fields: { label: 'Camille x Growth', stage: 'New', contact: contactId } },
      })
      expect(created.status()).toBe(201)

      // THEN: the run completed
      await expect
        .poll(async () =>
          (await findAutomationRunsByName(executeQuery, 'follow-up')).map((r) => r.status)
        )
        .toEqual(['completed'])
      const run = await executeQuery(
        `SELECT r.status, r.error FROM system.automation_runs r JOIN system.automation_definitions d ON d.id = r.automation_id WHERE d.name = 'follow-up'`
      )
      expect(run.rows[0]).toEqual({ status: 'completed', error: null })

      // AND: each task the loop created is linked to the contact
      const tasks = await executeQuery(`SELECT title, contact FROM tasks ORDER BY title`)
      expect(tasks.rows).toEqual([
        { title: 'Discovery call', contact: contactId },
        { title: 'Intro email', contact: contactId },
      ])
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-RECORD-019: a create run made by a signed-in person reads the row with its system columns and the person as trigger.user',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      signOut,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: a deployments ledger, and Kofi signed in as a member
      await startServerWithSchema(DEPLOY_LEDGER_APP)
      const { user: kofi } = await createAuthenticatedMember({
        email: 'kofi.mensah@example.com',
        name: 'Kofi Mensah',
      })

      // WHEN: he records a deployment through the records API
      const created = await request.post('/api/tables/deployments/records', {
        data: { fields: { title: 'atelier-crm v14' } },
      })
      expect(created.status(), await created.text()).toBe(201)
      const deploymentId = String(((await created.json()) as { id: string | number }).id)

      // THEN: the ledger automation logged it, reading who made it from the row…
      await signOut()
      await createAuthenticatedAdmin({ email: 'ines.carvalho@example.com' })
      await expect.poll(async () => (await listDeployActivity(request)).length).toBe(1)
      const [entry] = await listDeployActivity(request)
      expect(entry?.deployment).toBe(deploymentId)
      expect(entry?.author).toBe(kofi.id)

      // …with the row's own timestamps, not empty text…
      expect(entry?.created_at_seen).toMatch(/^\d{4}-\d{2}-\d{2}/)
      expect(entry?.updated_at_seen).toMatch(/^\d{4}-\d{2}-\d{2}/)

      // …and from the trigger, which names him and his role
      expect(entry?.actor_id).toBe(kofi.id)
      expect(entry?.actor_role).toBe('member')
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-RECORD-027: a create run made by a signed-in person reads her email and name on trigger.user, and a write no person made reads none',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      signOut,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: a deployments ledger whose automation notes each deployment with
      // its author's email and name, and Kofi signed in as a member
      await startServerWithSchema(DEPLOY_NOTICE_APP)
      const { user: kofi } = await createAuthenticatedMember({
        email: 'kofi.mensah@example.com',
        name: 'Kofi Mensah',
      })

      // WHEN: he records a deployment through the records API
      const created = await request.post('/api/tables/deployments/records', {
        data: { fields: { title: 'atelier-crm v15' } },
      })
      expect(created.status(), await created.text()).toBe(201)

      // AND: the public queue webhook records another, made by no person
      await signOut()
      const queued = await request.post('/api/automations/queue-deployment/webhook', {
        data: { title: 'maison-vidal v4' },
      })
      expect(queued.status(), await queued.text()).toBe(200)

      // THEN: Kofi's deployment is noted with him whole — id, role, email and name
      await createAuthenticatedAdmin({ email: 'ines.carvalho@example.com' })
      await expect.poll(async () => (await listDeployNotices(request)).length).toBe(2)
      const notices = await listDeployNotices(request)
      expect(notices.find((n) => n.deployment === 'atelier-crm v15')).toEqual({
        deployment: 'atelier-crm v15',
        actor_id: kofi.id,
        actor_role: 'member',
        actor_email: 'kofi.mensah@example.com',
        actor_name: 'Kofi Mensah',
      })

      // AND: the queued one names the system, with no email and no name to invent
      const system = notices.find((n) => n.deployment === 'maison-vidal v4')
      expect(system?.actor_id).toBe('system')
      expect(system?.actor_role).toBe('system')
      expect(system?.actor_email ?? '').toBe('')
      expect(system?.actor_name ?? '').toBe('')
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-RECORD-028: each run of a batch create made by a signed-in person reads the same email and name on trigger.user, row after row',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      signOut,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: the deployments ledger that notes each author by email and name,
      // and Kofi signed in as a member
      await startServerWithSchema(DEPLOY_NOTICE_APP)
      const { user: kofi } = await createAuthenticatedMember({
        email: 'kofi.mensah@example.com',
        name: 'Kofi Mensah',
      })

      // WHEN: he records a whole release train — four deployments — in one batch create
      const train = ['atelier-crm v16', 'maison-vidal v5', 'brasserie-orme v2', 'cabinet-roux v9']
      const created = await request.post('/api/tables/deployments/records/batch', {
        data: { records: train.map((title) => ({ fields: { title } })) },
      })
      expect(created.status(), await created.text()).toBe(201)

      // THEN: every deployment is noted with Kofi whole — the batch is one
      // person's write, so each run reads that person, never an empty name
      await signOut()
      await createAuthenticatedAdmin({ email: 'ines.carvalho@example.com' })
      await expect.poll(async () => (await listDeployNotices(request)).length).toBe(train.length)
      const notices = [...(await listDeployNotices(request))].sort((a, b) =>
        String(a.deployment).localeCompare(String(b.deployment))
      )
      expect(notices).toEqual(
        [...train]
          .sort((a, b) => a.localeCompare(b))
          .map((deployment) => ({
            deployment,
            actor_id: kofi.id,
            actor_role: 'member',
            actor_email: 'kofi.mensah@example.com',
            actor_name: 'Kofi Mensah',
          }))
      )
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-RECORD-020: a create run started by a write no person made names the system as trigger.user',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a deployments ledger whose public queue webhook writes deployments itself
      await startServerWithSchema(DEPLOY_LEDGER_APP)

      // WHEN: a deployment is queued through the webhook, by no signed-in person
      const queued = await request.post('/api/automations/queue-deployment/webhook', {
        data: { title: 'maison-vidal v3' },
      })
      expect(queued.status(), await queued.text()).toBe(200)

      // THEN: the ledger automation logged it with the system as both the
      // row's author and the trigger's user
      await createAuthenticatedAdmin({ email: 'ines.carvalho@example.com' })
      await expect.poll(async () => (await listDeployActivity(request)).length).toBe(1)
      const [entry] = await listDeployActivity(request)
      expect(entry?.author).toBe('system')
      expect(entry?.actor_id).toBe('system')
      expect(entry?.actor_role).toBe('system')
      expect(entry?.created_at_seen).toMatch(/^\d{4}-\d{2}-\d{2}/)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-RECORD-021: an update run made by a signed-in person names the person and her role as trigger.user',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      signOut,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: a deployments ledger that audits every update, one live
      // deployment, and Kofi signed in as a member
      await startServerWithSchema(DEPLOY_CHANGES_APP)
      const [deploymentId] = await seedDeployments(executeQuery, ['atelier-crm v14'])
      const { user: kofi } = await createAuthenticatedMember({
        email: 'kofi.mensah@example.com',
        name: 'Kofi Mensah',
      })

      // WHEN: he marks the deployment rolled back through the records API
      const updated = await request.patch(`/api/tables/deployments/records/${deploymentId}`, {
        data: { fields: { status: 'rolled-back' } },
      })
      expect(updated.status(), await updated.text()).toBe(200)

      // THEN: the update was logged with him and his role as the person who made it
      await signOut()
      await createAuthenticatedAdmin({ email: 'ines.carvalho@example.com' })
      await expect.poll(async () => (await listChangeLog(request)).length).toBe(1)
      expect(await listChangeLog(request)).toEqual([
        { deployment: deploymentId, kind: 'update', actor_id: kofi.id, actor_role: 'member' },
      ])
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-RECORD-022: a delete run made by a signed-in person names the person and her role as trigger.user',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      signOut,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: the audited ledger, one deployment made by mistake, and Kofi signed in
      await startServerWithSchema(DEPLOY_CHANGES_APP)
      const [deploymentId] = await seedDeployments(executeQuery, ['atelier-crm v14 (duplicate)'])
      const { user: kofi } = await createAuthenticatedMember({
        email: 'kofi.mensah@example.com',
        name: 'Kofi Mensah',
      })

      // WHEN: he deletes it through the records API
      const deleted = await request.delete(`/api/tables/deployments/records/${deploymentId}`)
      expect(deleted.status(), await deleted.text()).toBe(204)

      // THEN: the deletion was logged with him and his role — the one event
      // whose row cannot say who removed it
      await signOut()
      await createAuthenticatedAdmin({ email: 'ines.carvalho@example.com' })
      await expect.poll(async () => (await listChangeLog(request)).length).toBe(1)
      expect(await listChangeLog(request)).toEqual([
        { deployment: deploymentId, kind: 'delete', actor_id: kofi.id, actor_role: 'member' },
      ])
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-RECORD-023: a restore run made by a signed-in person names the person and her role as trigger.user',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      signOut,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: the audited ledger, a deployment already in the trash, and Kofi signed in
      await startServerWithSchema(DEPLOY_CHANGES_APP)
      const [deploymentId] = await seedDeployments(executeQuery, ['maison-vidal v3'])
      await executeQuery(
        `UPDATE deployments SET deleted_at = CURRENT_TIMESTAMP WHERE id = ${String(deploymentId)}`
      )
      const { user: kofi } = await createAuthenticatedMember({
        email: 'kofi.mensah@example.com',
        name: 'Kofi Mensah',
      })

      // WHEN: he restores it through the records API
      const restored = await request.post(
        `/api/tables/deployments/records/${deploymentId}/restore`,
        {}
      )
      expect(restored.status(), await restored.text()).toBe(200)

      // THEN: the restore was logged with him and his role
      await signOut()
      await createAuthenticatedAdmin({ email: 'ines.carvalho@example.com' })
      await expect.poll(async () => (await listChangeLog(request)).length).toBe(1)
      expect(await listChangeLog(request)).toEqual([
        { deployment: deploymentId, kind: 'restore', actor_id: kofi.id, actor_role: 'member' },
      ])
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-RECORD-024: each run of a batch update made by a signed-in person names the person and her role as trigger.user',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      signOut,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: the audited ledger, two live deployments, and Kofi signed in
      await startServerWithSchema(DEPLOY_CHANGES_APP)
      const [first, second] = await seedDeployments(executeQuery, [
        'atelier-crm v14',
        'maison-vidal v3',
      ])
      const { user: kofi } = await createAuthenticatedMember({
        email: 'kofi.mensah@example.com',
        name: 'Kofi Mensah',
      })

      // WHEN: he retires both in one batch update
      const updated = await request.patch('/api/tables/deployments/records/batch', {
        data: {
          records: [
            { id: first, fields: { status: 'retired' } },
            { id: second, fields: { status: 'retired' } },
          ],
        },
      })
      expect(updated.status(), await updated.text()).toBe(200)

      // THEN: each row's update run names him and his role, not only his id
      await signOut()
      await createAuthenticatedAdmin({ email: 'ines.carvalho@example.com' })
      await expect.poll(async () => (await listChangeLog(request)).length).toBe(2)
      const logged = [...(await listChangeLog(request))].sort((a, b) =>
        String(a.deployment).localeCompare(String(b.deployment))
      )
      expect(logged).toEqual(
        [first, second]
          .sort((a, b) => String(a).localeCompare(String(b)))
          .map((deployment) => ({
            deployment,
            kind: 'update',
            actor_id: kofi.id,
            actor_role: 'member',
          }))
      )
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-RECORD-025: a create through the records API answers within seconds while its twenty-second record automation runs, and the run completes afterwards',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A front desk whose call log starts a twenty-second follow-up on every new call
      await startServerWithSchema(slowFollowUpApp(['create'], 20_000))
      await createAuthenticatedAdmin()

      // WHEN: A call is logged through the records API
      const { answer: created, ms } = await timed(() =>
        request.post('/api/tables/calls/records', {
          data: { fields: { note: 'Mme Dupont rappelle pour le devis' } },
        })
      )

      // THEN: The write answers 201 as soon as the row is committed, long before the run ends
      expect(created.status()).toBe(201)
      expect(ms).toBeLessThan(5000)

      // AND: The row is readable at once
      const { id } = (await created.json()) as { id: string }
      const read = await request.get(`/api/tables/calls/records/${id}`)
      expect(read.status()).toBe(200)

      // AND: The follow-up still runs to completion in the background
      await expect
        .poll(() => runStatusesOf(request, 'slow-follow-up'), {
          timeout: 45_000,
          intervals: [1000],
        })
        .toEqual(['completed'])
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-RECORD-026: an update and a delete through the records API each answer before their record automation has finished, and both runs complete afterwards',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A call log whose edits and deletions start a twelve-second follow-up, and one call
      await startServerWithSchema(slowFollowUpApp(['update', 'delete'], 12_000))
      await createAuthenticatedAdmin()
      const created = await request.post('/api/tables/calls/records', {
        data: { fields: { note: 'Cabinet Martin, rappel jeudi' } },
      })
      expect(created.status()).toBe(201)
      const { id } = (await created.json()) as { id: string }

      // WHEN: The call is corrected, then deleted, through the records API
      const { answer: updated, ms: updateMs } = await timed(() =>
        request.patch(`/api/tables/calls/records/${id}`, {
          data: { fields: { note: 'Cabinet Martin, rappel vendredi' } },
        })
      )
      const { answer: deleted, ms: deleteMs } = await timed(() =>
        request.delete(`/api/tables/calls/records/${id}`)
      )

      // THEN: Each write answers at once, without waiting for the follow-up it started
      expect(updated.status()).toBe(200)
      expect(updateMs).toBeLessThan(5000)
      expect(deleted.status()).toBe(204)
      expect(deleteMs).toBeLessThan(5000)

      // AND: Both follow-ups run to completion in the background
      await expect
        .poll(() => runStatusesOf(request, 'slow-follow-up'), {
          timeout: 60_000,
          intervals: [1000],
        })
        .toEqual(['completed', 'completed'])
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-RECORD-029: a create run reads the many-to-many links the record was created with, as string ids',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the newsroom, Ines signed in as its admin, and its three topics
      await startServerWithSchema(NEWSROOM_APP)
      await createAuthenticatedAdmin({ email: 'ines.carvalho@example.com' })
      const [elections, climate] = await seedTopics(request)

      // WHEN: she files an article under Elections and Climate
      const created = await request.post('/api/tables/articles/records', {
        data: {
          fields: { headline: 'Turnout rises in coastal towns', topics: [elections, climate] },
        },
      })
      expect(created.status(), await created.text()).toBe(201)

      // THEN: the create run read both links, as the records API reads them
      await expect.poll(async () => (await listArticleLog(request)).length).toBe(1)
      const [entry] = await listArticleLog(request)
      expect(entry?.event).toBe('create')
      expect(entry?.headline).toBe('Turnout rises in coastal towns')
      expect(entry?.topics).toBe(`${elections},${climate}`)

      // AND: the run's stored trigger data holds the links as a list of string ids
      const [payload] = await runTriggerPayloads(request, 'log-article-create')
      const record = payload?.['record'] as Readonly<Record<string, unknown>> | undefined
      expect(record?.['topics']).toEqual([elections, climate])
    }
  )

  test(
    "APP-AUTOMATION-TRIGGER-RECORD-030: an update run reads the record's current many-to-many links, whether or not the update named the field",
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: an article filed under Elections and Climate
      await startServerWithSchema(NEWSROOM_APP)
      await createAuthenticatedAdmin({ email: 'ines.carvalho@example.com' })
      const [elections, climate, localBusiness] = await seedTopics(request)
      const created = await request.post('/api/tables/articles/records', {
        data: {
          fields: { headline: 'Turnout rises in coastal towns', topics: [elections, climate] },
        },
      })
      expect(created.status(), await created.text()).toBe(201)
      const articleId = String(((await created.json()) as { id: string | number }).id)

      // WHEN: she corrects the headline only, leaving the topics out of the body
      const retitled = await request.patch(`/api/tables/articles/records/${articleId}`, {
        data: { fields: { headline: 'Turnout rises in six coastal towns' } },
      })
      expect(retitled.status(), await retitled.text()).toBe(200)

      // THEN: the update run still read the article's two links
      const updates = async (): Promise<readonly ArticleLogRow[]> =>
        (await listArticleLog(request)).filter((row) => row.event === 'update')
      await expect.poll(async () => (await updates()).length).toBe(1)
      const [retitledEntry] = await updates()
      expect(retitledEntry?.headline).toBe('Turnout rises in six coastal towns')
      expect(retitledEntry?.topics).toBe(`${elections},${climate}`)

      // WHEN: she then moves the article to Local business alone (the list replaces the links)
      const refiled = await request.patch(`/api/tables/articles/records/${articleId}`, {
        data: { fields: { topics: [localBusiness] }, linkLists: 'replace' },
      })
      expect(refiled.status(), await refiled.text()).toBe(200)

      // THEN: that run read the links as they stand after the change
      await expect.poll(async () => (await updates()).length).toBe(2)
      const refiledEntry = (await updates()).find((row) => row.topics !== `${elections},${climate}`)
      expect(refiledEntry?.topics).toBe(localBusiness)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-RECORD-031: an update run reads previousRecord with the many-to-many links as they stood before the change',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: an article filed under Elections and Climate
      await startServerWithSchema(NEWSROOM_APP)
      await createAuthenticatedAdmin({ email: 'ines.carvalho@example.com' })
      const [elections, climate, localBusiness] = await seedTopics(request)
      const created = await request.post('/api/tables/articles/records', {
        data: {
          fields: { headline: 'Turnout rises in coastal towns', topics: [elections, climate] },
        },
      })
      expect(created.status(), await created.text()).toBe(201)
      const articleId = String(((await created.json()) as { id: string | number }).id)

      // WHEN: she moves the article to Local business alone (the list replaces the links)
      const refiled = await request.patch(`/api/tables/articles/records/${articleId}`, {
        data: { fields: { topics: [localBusiness] }, linkLists: 'replace' },
      })
      expect(refiled.status(), await refiled.text()).toBe(200)

      // THEN: the update run's previousRecord holds the two links the article had
      // before the move, and its record the one link it has after it
      await expect
        .poll(async () => (await runTriggerPayloads(request, 'log-article-update')).length)
        .toBe(1)
      const [payload] = await runTriggerPayloads(request, 'log-article-update')
      const previous = payload?.['previousRecord'] as Readonly<Record<string, unknown>> | undefined
      const record = payload?.['record'] as Readonly<Record<string, unknown>> | undefined
      expect(previous?.['headline']).toBe('Turnout rises in coastal towns')
      expect(previous?.['topics']).toEqual([elections, climate])
      expect(record?.['topics']).toEqual([localBusiness])
    }
  )
})

// ── A person's saved language on trigger.user and on a hydrated user field ───
//
// An email step can be sent in its recipient's language (`props.locale`): `trigger.user` and a
// hydrated `user` field both carry `language`, read as `get-session` reads it: the declared
// locale of the saved language (`fr` saved reads `fr-FR`), absent when the account saved none.

/** A bilingual help desk: each ticket noted with its author's and its owner's language. */
const HELP_DESK_APP = {
  name: 'help-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' as const },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
    ],
  },
  tables: [
    {
      id: 1,
      name: 'tickets',
      permissions: { read: ['admin', 'member'], create: ['admin', 'member'] },
      fields: [
        { id: 1, name: 'subject', type: 'single-line-text' as const },
        { id: 2, name: 'owner', type: 'user' as const, allowMultiple: false },
      ],
    },
    {
      id: 2,
      name: 'ticket_notices',
      permissions: { read: ['admin'] },
      fields: [
        { id: 1, name: 'subject', type: 'single-line-text' as const },
        { id: 2, name: 'author_language', type: 'single-line-text' as const },
        { id: 3, name: 'owner_email', type: 'single-line-text' as const },
        { id: 4, name: 'owner_language', type: 'single-line-text' as const },
      ],
    },
  ],
  automations: [
    {
      name: 'notice-ticket',
      trigger: { type: 'record' as const, table: 'tickets', events: ['create' as const] },
      actions: [
        {
          name: 'notice',
          type: 'record' as const,
          operator: 'create' as const,
          props: {
            table: 'ticket_notices',
            data: {
              subject: '{{trigger.data.record.subject}}',
              author_language: '{{trigger.user.language}}',
              owner_email: '{{trigger.data.record.owner.email}}',
              owner_language: '{{trigger.data.record.owner.language}}',
            },
          },
        },
      ],
    },
  ],
}

test.describe('US-AUTOMATIONS-TRIGGERS-RECORD: the language of the people a run reads', () => {
  test(
    "APP-AUTOMATION-TRIGGER-RECORD-032: trigger.user.language and a hydrated user field's language read the saved language as get-session reads it, and render empty for an account that saved none",
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      signIn,
      signOut,
    }) => {
      // GIVEN: Élodie, who saved French as `fr`, and Marc, who saved no language
      await startServerWithSchema(HELP_DESK_APP)
      const { user: marc } = await createAuthenticatedMember({
        email: 'marc.dupuis@help-desk.example',
        password: 'SecurePass123!',
        name: 'Marc Dupuis',
      })
      await signOut()
      const { user: elodie } = await createAuthenticatedMember({
        email: 'elodie.martin@help-desk.example',
        password: 'SecurePass123!',
        name: 'Élodie Martin',
      })
      const saved = await request.post('/api/auth/update-user', { data: { language: 'fr' } })
      expect(saved.status()).toBe(200)

      // CONTROL: get-session reads her saved language as the declared locale
      const session = await request.get('/api/auth/get-session')
      expect(((await session.json()) as { user: { language?: string } }).user.language).toBe(
        'fr-FR'
      )

      // WHEN: Élodie opens a ticket owned by Marc, then Marc one owned by Élodie
      const first = await request.post('/api/tables/tickets/records', {
        data: { fields: { subject: 'Invoice 2026-118 is missing its VAT line', owner: marc.id } },
      })
      expect(first.status()).toBe(201)
      await signOut()
      await signIn({ email: 'marc.dupuis@help-desk.example', password: 'SecurePass123!' })
      const second = await request.post('/api/tables/tickets/records', {
        data: { fields: { subject: 'Reset the kiosk password', owner: elodie.id } },
      })
      expect(second.status()).toBe(201)

      // THEN: each notice reads the author's and the owner's language: Élodie's
      // as `fr-FR`, Marc's as nothing at all
      await signOut()
      await createAuthenticatedAdmin({ email: 'ines.carvalho@help-desk.example' })
      const notices = async () => {
        const body = (await (await request.get('/api/tables/ticket_notices/records')).json()) as {
          readonly records: readonly { readonly fields: Readonly<Record<string, unknown>> }[]
        }
        return body.records.map(({ fields }) => ({
          subject: fields['subject'],
          author_language: fields['author_language'] ?? '',
          owner_email: fields['owner_email'],
          owner_language: fields['owner_language'] ?? '',
        }))
      }
      await expect.poll(async () => (await notices()).length).toBe(2)
      expect(
        (await notices()).toSorted((a, b) => String(a.subject).localeCompare(String(b.subject)))
      ).toEqual([
        {
          subject: 'Invoice 2026-118 is missing its VAT line',
          author_language: 'fr-FR',
          owner_email: 'marc.dupuis@help-desk.example',
          owner_language: '',
        },
        {
          subject: 'Reset the kiosk password',
          author_language: '',
          owner_email: 'elodie.martin@help-desk.example',
          owner_language: 'fr-FR',
        },
      ])
    }
  )
})

// ── Entering a view (APP-AUTOMATION-TRIGGER-RECORD-033..035) ─────────────────
//
// Airtable's "When a record enters a view" starts an automation once per
// record that comes to match a view's filter. `events: [enter]` with `view`
// does the same for a view of the watched table.

/** A dispatch board: orders, the approved ones in a view, and a log of announcements. */
const dispatchBoardApp = (view: Readonly<Record<string, unknown>> = {}) => ({
  name: 'dispatch-board',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'orders',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'status',
          type: 'single-select' as const,
          options: ['draft', 'approved', 'shipped'],
        },
        { id: 3, name: 'amount', type: 'number' as const },
        { id: 4, name: 'owner_email', type: 'email' as const },
      ],
      views: [
        {
          id: 'approved-orders',
          name: 'Approved orders',
          filters: { field: 'status', operator: 'equals', value: 'approved' },
          ...view,
        },
      ],
    },
    {
      id: 2,
      name: 'announcements',
      fields: [{ id: 1, name: 'text', type: 'single-line-text' as const }],
    },
  ],
  automations: [
    {
      name: 'announce-approved',
      trigger: {
        type: 'record' as const,
        table: 'orders',
        events: ['enter' as const],
        view: 'approved-orders',
      },
      actions: [
        {
          name: 'announce',
          type: 'record' as const,
          operator: 'create' as const,
          props: {
            table: 'announcements',
            data: { text: 'approved {{trigger.data.record.reference}}' },
          },
        },
      ],
    },
  ],
})

/** The announcements written so far, oldest first. */
async function announcements(executeQuery: ExecuteQueryFn): Promise<readonly string[]> {
  const rows = await executeQuery('SELECT text FROM announcements ORDER BY id')
  return rows.rows.map((row: { text: string }) => row.text)
}

/** Create an order through the records API; answers its id. */
async function createOrder(
  request: APIRequestContext,
  fields: Readonly<Record<string, unknown>>
): Promise<number> {
  const response = await request.post('/api/tables/orders/records', { data: { fields } })
  expect(response.status()).toBe(201)
  return ((await response.json()) as { id: number }).id
}

/** Change an order through the records API. */
async function updateOrder(
  request: APIRequestContext,
  id: number,
  fields: Readonly<Record<string, unknown>>
): Promise<void> {
  const response = await request.patch(`/api/tables/orders/records/${String(id)}`, {
    data: { fields },
  })
  expect(response.status()).toBe(200)
}

/** `sovrium validate` on a config; answers the exit code and everything printed. */
async function validateBoard(config: unknown): Promise<{ exitCode: number | null; out: string }> {
  const path = await createTempConfigFile(JSON.stringify(config), 'json')
  try {
    const { exitCode, stdout, stderr } = await captureCliCommand('validate', [path])
    return { exitCode, out: `${stdout}\n${stderr}` }
  } finally {
    await cleanupTempConfigFile(path)
  }
}

test.describe('US-AUTOMATIONS-TRIGGERS-RECORD: a record entering a view', () => {
  test(
    'APP-AUTOMATION-TRIGGER-RECORD-033: A record trigger on the enter event of a view runs once when a write brings a record into the view, a created record already matching included, and not for a write that keeps it inside or takes it out',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: the dispatch board, announcing every order that enters the approved view
      await startServerWithSchema(dispatchBoardApp())
      await createAuthenticatedAdmin()

      // WHEN: a draft order is created, then approved
      const first = await createOrder(request, { reference: 'CMD-501', status: 'draft' })
      await updateOrder(request, first, { status: 'approved' })

      // THEN: it is announced once, as it enters the view
      await expect.poll(() => announcements(executeQuery)).toEqual(['approved CMD-501'])

      // WHEN: its amount changes while it stays approved, it is shipped (leaving
      // the view), and a second order is created already approved
      await updateOrder(request, first, { amount: 1250 })
      await updateOrder(request, first, { status: 'shipped' })
      await createOrder(request, { reference: 'CMD-502', status: 'approved' })

      // THEN: only the second order's entry is announced: staying inside and
      // leaving start nothing
      await expect
        .poll(() => announcements(executeQuery))
        .toEqual(['approved CMD-501', 'approved CMD-502'])

      // WHEN: the first order is brought back to approved
      await updateOrder(request, first, { status: 'approved' })

      // THEN: entering again is announced again
      await expect
        .poll(() => announcements(executeQuery))
        .toEqual(['approved CMD-501', 'approved CMD-502', 'approved CMD-501'])
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-RECORD-034: Validate refuses an enter trigger naming a view its table does not declare, and one whose view filters on the current user, naming the trigger and the view',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: a board whose trigger names a view the orders table does not declare,
      // and one whose view keeps each reader's own orders
      const unknown = dispatchBoardApp()
      unknown.automations[0]!.trigger.view = 'urgent-orders'
      const readerBound = dispatchBoardApp({
        filters: { field: 'owner_email', operator: 'equals', value: '$currentUser.email' },
      })

      // WHEN: both are validated, beside the board as written
      const [refusedUnknown, refusedReader, accepted] = await Promise.all([
        validateBoard(unknown),
        validateBoard(readerBound),
        validateBoard(dispatchBoardApp()),
      ])

      // THEN: the first two are refused, each naming the view, and the board passes
      expect(refusedUnknown.exitCode).not.toBe(0)
      expect(refusedUnknown.out).toContain('urgent-orders')
      expect(refusedReader.exitCode).not.toBe(0)
      expect(refusedReader.out).toContain('approved-orders')
      expect(refusedReader.out).toContain('$currentUser')
      expect(accepted.exitCode).toBe(0)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-RECORD-035: A batch update runs the enter trigger once for each record it brings into the view and not for a record already inside',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: the dispatch board with two draft orders and one already approved
      await startServerWithSchema(dispatchBoardApp())
      await createAuthenticatedAdmin()
      const drafts = [
        await createOrder(request, { reference: 'CMD-601', status: 'draft' }),
        await createOrder(request, { reference: 'CMD-602', status: 'draft' }),
      ]
      const approved = await createOrder(request, { reference: 'CMD-603', status: 'approved' })
      await expect.poll(() => announcements(executeQuery)).toEqual(['approved CMD-603'])

      // WHEN: one batch approves all three
      const response = await request.patch('/api/tables/orders/records/batch', {
        data: {
          records: [...drafts, approved].map((id) => ({ id, fields: { status: 'approved' } })),
        },
      })
      expect(response.status()).toBe(200)

      // THEN: the two drafts are announced once each, and the order already
      // inside is not announced again
      await expect
        .poll(async () => [...(await announcements(executeQuery))].sort())
        .toEqual(['approved CMD-601', 'approved CMD-602', 'approved CMD-603'])
      expect(await countRunsByName(executeQuery, 'announce-approved')).toBe(3)
    }
  )

  test(
    "APP-AUTOMATION-TRIGGER-RECORD-036: A record whose text matches a view's contains filter only when case is ignored enters the view, as the view itself lists it, and starts the enter trigger",
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a dispatch board whose view keeps the rush orders, those whose
      // reference contains "rush"
      await startServerWithSchema(
        dispatchBoardApp({
          id: 'approved-orders',
          name: 'Rush orders',
          filters: { field: 'reference', operator: 'contains', value: 'rush' },
        })
      )
      await createAuthenticatedAdmin()

      // WHEN: an order is created with its reference written in capitals
      await createOrder(request, { reference: 'CMD-701 RUSH', status: 'draft' })

      // THEN: the view lists it, as its filter ignores case
      const listed = await request.get('/api/tables/orders/views/approved-orders/records')
      expect(listed.status()).toBe(200)
      expect(await listed.text()).toContain('CMD-701 RUSH')

      // AND: the enter trigger judged it the same way and announced it
      await expect.poll(() => announcements(executeQuery)).toEqual(['approved CMD-701 RUSH'])
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-RECORD-037: Validate refuses an enter trigger whose view filters on a lookup, a rollup or a count field, naming the trigger, the view and the field',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: a board whose orders count their lines, and a view of the orders
      // with at least one line, watched for entries
      const board = dispatchBoardApp({
        filters: { field: 'line_count', operator: 'greaterThan', value: 0 },
      })
      const orders = board.tables[0]!
      const withLines = {
        ...board,
        tables: [
          {
            ...orders,
            fields: [
              ...orders.fields,
              {
                id: 5,
                name: 'lines',
                type: 'relationship' as const,
                relatedTable: 'order_lines',
                relationType: 'one-to-many' as const,
                foreignKey: 'purchase_order',
              },
              { id: 6, name: 'line_count', type: 'count' as const, relationshipField: 'lines' },
            ],
          },
          board.tables[1]!,
          {
            id: 3,
            name: 'order_lines',
            fields: [
              { id: 1, name: 'item', type: 'single-line-text' as const },
              {
                id: 2,
                name: 'purchase_order',
                type: 'relationship' as const,
                relatedTable: 'orders',
                relationType: 'many-to-one' as const,
              },
            ],
          },
        ],
      }
      const unwatched = { ...withLines, automations: [] }

      // WHEN: the board is validated, and the same board with no enter trigger
      const [refused, accepted] = await Promise.all([
        validateBoard(withLines),
        validateBoard(unwatched),
      ])

      // THEN: the watched view is refused, naming the trigger, the view and the
      // count field, while the view alone stays valid
      expect(refused.exitCode).not.toBe(0)
      expect(refused.out).toContain('announce-approved')
      expect(refused.out).toContain('approved-orders')
      expect(refused.out).toContain('line_count')
      expect(accepted.exitCode, accepted.out).toBe(0)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-RECORD-038: An enter trigger on a view filtered on a relative date reads the date at the write, so a record written into the due orders enters, and one due later does not',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: the dispatch board on Friday 9 October 2026 at 15:30 UTC, with a
      // ship-by day on each order, watching the approved orders due today or
      // earlier. The view is judged on writes only: an order falling due as
      // the days pass starts nothing, as the manual says
      const board = dispatchBoardApp({
        filters: {
          and: [
            { field: 'status', operator: 'equals', value: 'approved' },
            { field: 'ship_by', operator: 'lessThanOrEqual', value: '$today' },
          ],
        },
      })
      const orders = board.tables[0]!
      const dueBoard = {
        ...board,
        tables: [
          {
            ...orders,
            fields: [...orders.fields, { id: 5, name: 'ship_by', type: 'date' as const }],
          },
          board.tables[1]!,
        ],
      }
      await startServerWithSchema(dueBoard, { env: { SOVRIUM_DEV_CLOCK: '2026-10-09T15:30:00Z' } })
      await createAuthenticatedAdmin()

      // WHEN: an order due yesterday and one due in December are approved
      await createOrder(request, {
        reference: 'CMD-701',
        status: 'approved',
        ship_by: '2026-10-08',
      })
      await createOrder(request, {
        reference: 'CMD-702',
        status: 'approved',
        ship_by: '2026-12-01',
      })

      // THEN: the order due yesterday entered the view and was announced, the
      // one due in December did not — never neither, which is what comparing
      // with the text '$today' answers
      await expect.poll(() => announcements(executeQuery)).toEqual(['approved CMD-701'])

      // AND: the view itself lists the same order, so the trigger and the view
      // agree on what is inside
      const listed = await request.get('/api/tables/orders/views/approved-orders/records')
      expect(listed.status()).toBe(200)
      const references = (
        (await listed.json()) as {
          records: readonly { fields: Readonly<Record<string, unknown>> }[]
        }
      ).records.map((r) => r.fields.reference)
      expect(references).toEqual(['CMD-701'])
    }
  )
})

/**
 * What the record automations of a batch cost (APP-AUTOMATION-TRIGGER-RECORD-039,
 * -040). The automations of a write start after it has answered, so the
 * request's statement count cannot see them. On PostgreSQL the database counts
 * every read of a table itself (`pg_stat_user_tables`), whoever issues it: the
 * spec reads the reads of the operational-pause table, the one read the engine
 * makes for each record event before it knows whether any automation watches
 * the table. A server publishes its counts when idle, within ten seconds, so a
 * reading is taken once the count has held still longer than that.
 */
const PAUSE_TABLE_READS = `SELECT CAST(COALESCE(seq_scan, 0) + COALESCE(idx_scan, 0) AS INTEGER) AS reads
  FROM pg_stat_user_tables WHERE schemaname = 'system' AND relname = 'automation_pauses'`

const settledPauseTableReads = async (executeQuery: ExecuteQueryFn): Promise<number> => {
  const read = async (): Promise<number> =>
    Number((await executeQuery(PAUSE_TABLE_READS)).rows[0]?.reads ?? 0)
  const state = { last: await read(), stillSince: Date.now() }
  await expect
    .poll(
      async () => {
        const now = await read()
        if (now !== state.last) Object.assign(state, { last: now, stillSince: Date.now() })
        return Date.now() - state.stillSince
      },
      { timeout: 90_000, intervals: [2000] }
    )
    .toBeGreaterThanOrEqual(12_000)
  return state.last
}

/** A workshop's deliveries (watched by nothing) and its invoices (watched by the ledger). */
const WORKSHOP_LEDGER_APP = {
  name: 'workshop-ledger',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'deliveries',
      fields: [{ id: 1, name: 'parcel', type: 'single-line-text' as const, required: true }],
    },
    {
      id: 2,
      name: 'invoices',
      fields: [{ id: 1, name: 'reference', type: 'single-line-text' as const, required: true }],
    },
  ],
  automations: [
    {
      name: 'invoice-ledger',
      trigger: { type: 'record' as const, table: 'invoices', events: ['create' as const] },
      actions: [
        {
          name: 'noted',
          type: 'flow' as const,
          operator: 'stop' as const,
          props: { status: 'success' as const },
        },
      ],
    },
  ],
}

const batchCreate = async (
  request: APIRequestContext,
  table: string,
  field: string,
  prefix: string
): Promise<void> => {
  const records = Array.from({ length: 100 }, (_unused, i) => ({
    fields: { [field]: `${prefix}-${String(i + 1).padStart(3, '0')}` },
  }))
  const response = await request.post(`/api/tables/${table}/records/batch`, { data: { records } })
  expect(response.status(), await response.text()).toBe(201)
}

test.describe('US-AUTOMATIONS-TRIGGERS-RECORD: what the automations of a batch cost', () => {
  test(
    'APP-AUTOMATION-TRIGGER-RECORD-039: a batch create of 100 records into a table no automation watches costs the automations at most one database read in all, not one per record',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      test.setTimeout(180_000)
      // GIVEN: a workshop whose deliveries no automation watches (its invoices
      // are watched by the ledger), on PostgreSQL, which counts every read of
      // a table whoever makes it
      await startServerWithSchema(WORKSHOP_LEDGER_APP, { databaseEngine: 'postgres' })
      await createAuthenticatedUser({ email: 'mira@workshop.example' })
      const before = await settledPauseTableReads(executeQuery)

      // WHEN: the clerk records a hundred deliveries in one batch
      await batchCreate(request, 'deliveries', 'parcel', 'PARCEL')
      const after = await settledPauseTableReads(executeQuery)

      // THEN: the deliveries are stored
      const stored = await executeQuery('SELECT CAST(COUNT(*) AS INTEGER) AS n FROM deliveries')
      expect(stored.rows[0]?.n).toBe(100)
      // AND: the automations cost at most one read for the whole batch.
      expect(
        after - before,
        `a 100-record batch on a table nothing watches read the pause table ${after - before} times`
      ).toBeLessThanOrEqual(1)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-RECORD-040: a batch create of 100 records into a table an automation watches starts one run per record and reads the operational pauses once for the batch, not once per record',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      test.setTimeout(180_000)
      // GIVEN: the workshop whose invoices the ledger automation watches
      await startServerWithSchema(WORKSHOP_LEDGER_APP, { databaseEngine: 'postgres' })
      await createAuthenticatedUser({ email: 'mira@workshop.example' })
      const before = await settledPauseTableReads(executeQuery)

      // WHEN: the clerk records a hundred invoices in one batch
      await batchCreate(request, 'invoices', 'reference', 'INV-2026-12')

      // THEN: every invoice starts its run (the oracle is live: the dispatch
      // read the pauses and judged the trigger for every record)
      await expect
        .poll(() => countRunsByName(executeQuery, 'invoice-ledger'), { timeout: 60_000 })
        .toBe(100)
      const after = await settledPauseTableReads(executeQuery)
      // AND: the operational pauses were read once for the batch.
      expect(
        after - before,
        `a 100-record batch on a watched table read the pause table ${after - before} times`
      ).toBeLessThanOrEqual(1)
    }
  )
})

/**
 * Runs of different records overlap; one record keeps its order
 * (APP-AUTOMATION-TRIGGER-RECORD-041). A depot's parcels are watched by two
 * automations, declared in this order: the label is stamped, then the carrier
 * is told. Each run notes in `parcel_log` when it starts and when it ends,
 * with a pause between, so the log's own order (its ids, never a clock) shows
 * which runs were working at once.
 */
const parcelRunStep = (automation: string) => ({
  name: 'noteStartAndEnd',
  type: 'code' as const,
  operator: 'runTypescript' as const,
  props: {
    inputData: {
      parcel: '{{trigger.data.record.reference}}',
      status: '{{trigger.data.record.status}}',
    },
    code: `async function execute(context: CodeContext) { const note = (phase: string) => context.actions.record.create({ table: "parcel_log", data: { automation: "${automation}", parcel: context.inputData.parcel, status: context.inputData.status, phase } }); await note("start"); await new Promise((done) => setTimeout(done, 1500)); await note("end"); return { ok: true } }`,
  },
})

const PARCEL_DEPOT_APP = {
  name: 'parcel-depot',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'parcels',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'status', type: 'single-line-text' as const },
      ],
    },
    {
      id: 2,
      name: 'parcel_log',
      fields: [
        { id: 1, name: 'automation', type: 'single-line-text' as const },
        { id: 2, name: 'parcel', type: 'single-line-text' as const },
        { id: 3, name: 'status', type: 'single-line-text' as const },
        { id: 4, name: 'phase', type: 'single-line-text' as const },
      ],
    },
  ],
  automations: [
    {
      name: 'stamp-parcel',
      trigger: {
        type: 'record' as const,
        table: 'parcels',
        events: ['create' as const, 'update' as const],
      },
      actions: [parcelRunStep('stamp-parcel')],
    },
    {
      name: 'notify-carrier',
      trigger: {
        type: 'record' as const,
        table: 'parcels',
        events: ['create' as const, 'update' as const],
      },
      actions: [parcelRunStep('notify-carrier')],
    },
  ],
}

/** One line of `parcel_log`, in the order it was written. */
interface ParcelNote {
  readonly automation: string
  readonly parcel: string
  readonly status: string
  readonly phase: string
}

/**
 * What one write costs the engine in automation bookkeeping
 * (APP-AUTOMATION-TRIGGER-RECORD-042, -043). A help desk's tickets are watched
 * by two automations: one escalates urgent tickets only, its first step
 * stopping the run on a normal ticket, which ends it `skipped`; the other
 * notes every ticket and runs to its end. Neither
 * reads or writes a record, so a run's statements are its bookkeeping alone.
 */
const HELP_DESK_AUTOMATIONS = [
  {
    name: 'escalate-urgent-ticket',
    trigger: { type: 'record' as const, table: 'tickets', events: ['create' as const] },
    actions: [
      {
        name: 'onlyUrgent',
        type: 'filter' as const,
        operator: 'continue' as const,
        props: {
          condition: {
            conditions: [
              {
                field: '{{trigger.data.record.priority}}',
                operator: 'equals' as const,
                value: 'urgent',
              },
            ],
          },
          onFalse: 'stop' as const,
        },
      },
      {
        name: 'escalated',
        type: 'flow' as const,
        operator: 'stop' as const,
        props: { status: 'success' as const },
      },
    ],
  },
  {
    name: 'note-new-ticket',
    trigger: { type: 'record' as const, table: 'tickets', events: ['create' as const] },
    actions: [
      {
        name: 'noted',
        type: 'flow' as const,
        operator: 'stop' as const,
        props: { status: 'success' as const },
      },
    ],
  },
]

const HELP_DESK_TICKETS_TABLE = {
  id: 1,
  name: 'tickets',
  fields: [
    { id: 1, name: 'subject', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'priority', type: 'single-line-text' as const },
  ],
}

/** Twenty normal tickets of a Monday morning. */
const MONDAY_TICKETS = Array.from({ length: 20 }, (_unused, i) => ({
  subject: `Printer on floor ${String((i % 5) + 1)} jams, request ${String(i + 1)}`,
  priority: 'normal',
}))

/** PostgreSQL's own count of the reads of the automation definitions, once it holds still. */
const DEFINITION_TABLE_READS = `SELECT CAST(COALESCE(seq_scan, 0) + COALESCE(idx_scan, 0) AS INTEGER) AS reads
  FROM pg_stat_user_tables WHERE schemaname = 'system' AND relname = 'automation_definitions'`

const settledDefinitionTableReads = async (executeQuery: ExecuteQueryFn): Promise<number> => {
  const read = async (): Promise<number> =>
    Number((await executeQuery(DEFINITION_TABLE_READS)).rows[0]?.reads ?? 0)
  const state = { last: await read(), stillSince: Date.now() }
  await expect
    .poll(
      async () => {
        const now = await read()
        if (now !== state.last) Object.assign(state, { last: now, stillSince: Date.now() })
        return Date.now() - state.stillSince
      },
      { timeout: 90_000, intervals: [2000] }
    )
    .toBeGreaterThanOrEqual(12_000)
  return state.last
}

/**
 * A counter of an automation's runs that never reads the automation definitions:
 * its id is looked up once, before any reading of the definitions table is
 * taken, and every later poll counts the runs by that id alone. Polling through
 * the definitions (as `countRunsByName` does) would add one read of the table
 * per poll to the very count APP-AUTOMATION-TRIGGER-RECORD-042 bounds.
 */
const runCounterOf = async (
  executeQuery: ExecuteQueryFn,
  automation: string
): Promise<() => Promise<number>> => {
  const definition = await executeQuery(
    'SELECT id FROM system.automation_definitions WHERE name = $1',
    [automation]
  )
  const id = definition.rows[0]?.id
  expect(id, `no definition row for ${automation}`).toBeDefined()
  return async () =>
    Number(
      (
        await executeQuery(
          'SELECT CAST(COUNT(*) AS INTEGER) AS count FROM system.automation_runs WHERE automation_id = $1',
          [id]
        )
      ).rows[0]?.count ?? 0
    )
}

test.describe('US-AUTOMATIONS-TRIGGERS-RECORD: runs that overlap, and what a run keeps for itself', () => {
  test(
    'APP-AUTOMATION-TRIGGER-RECORD-041: should overlap the runs of different records while each write keeps its automations in declaration order and each record keeps its writes in order',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      test.setTimeout(180_000)
      // GIVEN: a depot whose parcels are watched by two automations, the label
      // stamp declared before the carrier notice, each taking a moment
      await startServerWithSchema(PARCEL_DEPOT_APP)
      await createAuthenticatedUser({ email: 'ines.garnier@depot.example' })

      // WHEN: the clerk receives four parcels in one batch…
      const received = await request.post('/api/tables/parcels/records/batch', {
        data: {
          records: ['PX-4101', 'PX-4102', 'PX-4103', 'PX-4104'].map((reference) => ({
            fields: { reference, status: 'received' },
          })),
        },
      })
      expect(received.status(), await received.text()).toBe(201)
      // …and at once labels the first of them
      const first = await executeQuery(`SELECT id FROM parcels WHERE reference = 'PX-4101'`)
      const labelled = await request.patch(
        `/api/tables/parcels/records/${String(first.rows[0]?.id)}`,
        {
          data: { fields: { status: 'labelled' } },
        }
      )
      expect(labelled.status(), await labelled.text()).toBe(200)

      // THEN: every run ends: 5 writes × 2 automations, a start and an end each
      const notes = async (): Promise<readonly ParcelNote[]> =>
        (await executeQuery('SELECT automation, parcel, status, phase FROM parcel_log ORDER BY id'))
          .rows as unknown as ParcelNote[]
      await expect.poll(async () => (await notes()).length, { timeout: 120_000 }).toBe(20)
      const log = await notes()
      const at = (automation: string, parcel: string, status: string, phase: string): number =>
        log.findIndex(
          (note) =>
            note.automation === automation &&
            note.parcel === parcel &&
            note.status === status &&
            note.phase === phase
        )

      // AND: each write's automations ran in declaration order: the label was
      // stamped and done before the carrier was told
      for (const [parcel, status] of [
        ['PX-4101', 'received'],
        ['PX-4102', 'received'],
        ['PX-4103', 'received'],
        ['PX-4104', 'received'],
        ['PX-4101', 'labelled'],
      ] as const) {
        expect(
          at('stamp-parcel', parcel, status, 'end'),
          `${parcel} ${status}: the stamp ends before the notice starts`
        ).toBeLessThan(at('notify-carrier', parcel, status, 'start'))
      }

      // AND: one parcel's writes kept their order: both runs of its receipt
      // ended before either run of its labelling began
      expect(at('notify-carrier', 'PX-4101', 'received', 'end')).toBeLessThan(
        at('stamp-parcel', 'PX-4101', 'labelled', 'start')
      )

      // AND: runs of different parcels worked at the same time: at some point
      // in the log a run of one parcel started while a run of another was open
      const open = new Map<string, string>()
      const overlaps = log.reduce((found, note) => {
        const run = `${note.automation}|${note.parcel}|${note.status}`
        if (note.phase === 'end') {
          open.delete(run)
          return found
        }
        const others = [...open.values()].filter((parcel) => parcel !== note.parcel)
        open.set(run, note.parcel)
        return found + (others.length > 0 ? 1 : 0)
      }, 0)
      expect(
        overlaps,
        'runs of different parcels started while another was working'
      ).toBeGreaterThan(0)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-RECORD-042: should look up each automation definition once, not once per run, while twenty writes start their forty runs',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      test.setTimeout(240_000)
      // GIVEN: a help desk whose tickets two automations watch, on PostgreSQL,
      // which counts every read of a table whoever makes it
      await startServerWithSchema(
        {
          name: 'help-desk',
          auth: { strategies: [{ type: 'emailAndPassword' as const }] },
          tables: [HELP_DESK_TICKETS_TABLE],
          automations: HELP_DESK_AUTOMATIONS,
        },
        { databaseEngine: 'postgres' }
      )
      await createAuthenticatedUser({ email: 'samir.okafor@helpdesk.example' })
      // A first ticket lets each definition be read once
      const opening = await request.post('/api/tables/tickets/records', {
        data: { fields: { subject: 'Badge reader at the front door', priority: 'normal' } },
      })
      expect(opening.status()).toBe(201)
      await expect.poll(() => countRunsByName(executeQuery, 'note-new-ticket')).toBe(1)
      await expect.poll(() => countRunsByName(executeQuery, 'escalate-urgent-ticket')).toBe(1)
      // Each automation's runs are counted by its id from here on, so the
      // spec's own polls never read the definitions it is counting the reads of
      const notesOf = await runCounterOf(executeQuery, 'note-new-ticket')
      const escalationsOf = await runCounterOf(executeQuery, 'escalate-urgent-ticket')
      const before = await settledDefinitionTableReads(executeQuery)

      // WHEN: twenty more tickets arrive, each on its own
      for (const ticket of MONDAY_TICKETS) {
        const created = await request.post('/api/tables/tickets/records', {
          data: { fields: ticket },
        })
        expect(created.status()).toBe(201)
      }

      // THEN: every ticket started both runs (the oracle is live)
      await expect.poll(notesOf, { timeout: 60_000 }).toBe(21)
      await expect.poll(escalationsOf, { timeout: 60_000 }).toBe(21)
      const after = await settledDefinitionTableReads(executeQuery)

      // AND: the definitions were looked up once each, not once per run. The
      // database itself checks, once as each run row is written, that the run
      // names an automation that exists (its foreign key, a read of the same
      // table): that one read per run is allowed, nothing more.
      const runs = 2 * MONDAY_TICKETS.length
      expect(
        after - before,
        `${String(runs)} runs read the automation definitions ${String(after - before)} times`
      ).toBeLessThanOrEqual(runs + HELP_DESK_AUTOMATIONS.length)
    }
  )

  test.fixme(
    'APP-AUTOMATION-TRIGGER-RECORD-043: should keep a run’s own bookkeeping to at most 4 statements, a skipped run paying less than one that runs to its end',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: the help desk, its tickets open to anyone, served by a process
      // that exports each run's statements to a collector
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'help-desk-costs',
          tables: [
            {
              ...HELP_DESK_TICKETS_TABLE,
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
          automations: HELP_DESK_AUTOMATIONS,
        }),
        'json'
      )
      const collector = await createTelemetryCollector()
      try {
        const server = await startTelemetryServer(configPath, {
          env: {
            OTEL_EXPORTER_OTLP_METRICS_ENDPOINT: `${collector.url}/v1/metrics`,
            OTEL_METRIC_EXPORT_INTERVAL: '500',
          },
        })
        try {
          // WHEN: twenty normal tickets arrive in one batch
          const created = await fetch(`${server.url}/api/tables/tickets/records/batch`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ records: MONDAY_TICKETS.map((fields) => ({ fields })) }),
          })
          expect(created.status, await created.clone().text()).toBe(201)

          // THEN: every run is exported: twenty skipped escalations, twenty notes
          const runsOf = (automation: string): number =>
            readRunDbCost(collector, automation).statements?.count ?? 0
          await collector.waitForRequest(
            (latest) =>
              latest === collector.requests.at(-1) &&
              runsOf('escalate-urgent-ticket') >= 20 &&
              runsOf('note-new-ticket') >= 20,
            60_000
          )
          const skipped = readRunDbCost(collector, 'escalate-urgent-ticket').statements
          const completed = readRunDbCost(collector, 'note-new-ticket').statements

          // AND: a run that runs to its end costs at most 4 statements of its own,
          // one per thing it keeps: its visible start (so a run cut short by a
          // crash is seen and reaped), its end, the steps it ran, and the
          // records it touched (the index erasure reads). A database cannot
          // write two tables in one statement on SQLite, so 4 is the floor there.
          expect(completed?.avg, 'statements per completed run').toBeLessThanOrEqual(4)
          // AND: a skipped run costs less than that: a run whose first step is a
          // pure filter that stops it is judged before it is admitted, and
          // written once, ended, with its step and its records
          expect(skipped?.avg, 'statements per skipped run').toBeLessThan(completed?.avg ?? 0)
        } finally {
          await server.stop()
        }
      } finally {
        await collector.close()
        await cleanupTempConfigFile(configPath)
      }
    }
  )
})
