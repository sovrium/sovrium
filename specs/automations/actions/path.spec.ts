/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { INTERNAL_SCHEDULER_HEADERS } from '@/specs/fixtures/automation-alerts'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for Path Action
 *
 * User Story: US-AUTOMATIONS-ACTIONS-PATH
 *
 * ── Why these tests read rows, not status codes ──────────────────────────────
 *
 * A run that skips its branch can still answer 200, so `expect(response.status()).toBe(200)`
 * alone would pass on a branch that does nothing.
 *
 * Every test below therefore asserts on an EFFECT the branch bodies produce:
 * each path's action writes a row into `routing_log`, and the test reads those
 * rows back. A branch that never executed writes nothing, so the tests fail
 * with "expected 1 row, received 0" rather than passing vacuously.
 *
 * The branch action's own output — `{ matched: readonly string[], results:
 * Record<pathName, unknown> }` — is read from the persisted run step
 * (`GET /api/automations/runs/:id` → `steps[].output`) as a second, independent
 * channel: it is the only place path SELECTION (as opposed to path EXECUTION)
 * is observable, and it is what pins declaration order for `all-matching`.
 */

/** Ledger table the branch bodies append to — one row per executed path. */
const routingLogTable = {
  id: 1,
  name: 'routing_log',
  fields: [
    { id: 1, name: 'path_name', type: 'single-line-text' as const },
    { id: 2, name: 'who', type: 'single-line-text' as const },
  ],
}

/** A record/create action that stamps `routing_log` with the path it ran on. */
const logPathAction = (
  actionName: string,
  pathName: string,
  extra: Record<string, unknown> = {}
) => ({
  name: actionName,
  type: 'record' as const,
  operator: 'create' as const,
  props: { table: 'routing_log', data: { path_name: pathName, ...extra } },
})

/**
 * The persisted output of a named step in the latest run of `automationName`.
 *
 * Reads the run-history API rather than the synchronous webhook body: the
 * webhook body carries `lastOutput` (a shallow merge across actions), whereas
 * `steps[].output` is the branch action's OWN output, unmerged.
 */
const readStepOutput = async (
  request: APIRequestContext,
  automationName: string,
  stepName: string
): Promise<Record<string, unknown> | null | undefined> => {
  const runsRes = await request.get(`/api/automations/runs?automationName=${automationName}`)
  const runs = (await runsRes.json()).runs as readonly { readonly id: string }[]
  const detailRes = await request.get(`/api/automations/runs/${runs[0]!.id}`)
  const detail = (await detailRes.json()) as {
    readonly steps: readonly { readonly name: string; readonly output?: unknown }[]
  }
  const raw = detail.steps.find((s) => s.name === stepName)?.output
  // `system.automation_run_steps.output` is double-encoded on Postgres (bun:sql JSON-encodes
  // params bound to a jsonb placeholder) and is a JSON string on SQLite, and the runs-detail
  // route passes the column through verbatim — so the payload arrives as a STRING on both
  // engines. Normalising here keeps the assertions about the branch's semantics rather than about
  // that encoding.
  return (typeof raw === 'string' ? JSON.parse(raw) : raw) as
    Record<string, unknown> | null | undefined
}

/**
 * The expenses shape (APP-AUTOMATION-ACTION-PATH-BRANCH-006): finance is asked
 * with `onTimeout: reject` and `onReject: continue`, and the branch after it
 * writes why a claim was turned down — "timedOut" when the timeout decided,
 * "declined" with the resolver's id when a person did.
 */
const CLAIM_REVIEW_APP = {
  name: 'test-app',
  tables: [
    {
      id: 1,
      name: 'claim_outcomes',
      fields: [
        { id: 1, name: 'claim', type: 'single-line-text' as const },
        { id: 2, name: 'path_name', type: 'single-line-text' as const },
        { id: 3, name: 'decision', type: 'single-line-text' as const },
        { id: 4, name: 'resolver', type: 'single-line-text' as const },
      ],
    },
  ],
  automations: [
    {
      name: 'claim-review',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'askFinance',
          type: 'approval',
          operator: 'request',
          props: {
            message: 'Approve the claim {{trigger.data.claim}}?',
            timeout: '14d',
            onTimeout: 'reject',
            onReject: 'continue',
          },
        },
        {
          name: 'recordOutcome',
          type: 'path',
          operator: 'branch',
          props: {
            mode: 'first-match',
            paths: [
              {
                name: 'timedOut',
                condition: {
                  conditions: [
                    {
                      field: '{{askFinance.result.resolvedBy}}',
                      operator: 'equals',
                      value: 'timeout',
                    },
                  ],
                },
                actions: [
                  {
                    name: 'logTimeout',
                    type: 'record',
                    operator: 'create',
                    props: {
                      table: 'claim_outcomes',
                      data: {
                        claim: '{{trigger.data.claim}}',
                        path_name: 'timedOut',
                        decision: '{{askFinance.result.decision}}',
                      },
                    },
                  },
                ],
              },
              {
                name: 'declined',
                condition: {
                  conditions: [
                    {
                      field: '{{askFinance.result.decision}}',
                      operator: 'equals',
                      value: 'rejected',
                    },
                  ],
                },
                actions: [
                  {
                    name: 'logDeclined',
                    type: 'record',
                    operator: 'create',
                    props: {
                      table: 'claim_outcomes',
                      data: {
                        claim: '{{trigger.data.claim}}',
                        path_name: 'declined',
                        decision: '{{askFinance.result.decision}}',
                        resolver: '{{askFinance.result.resolverId}}',
                      },
                    },
                  },
                ],
              },
            ],
          },
        },
      ],
    },
  ],
} as const

/** A path body that only marks the path it ran on: the selection is the assertion. */
const markPath = (pathName: string) => [
  {
    name: `mark${pathName.replace(/-(\w)/g, (_m, c: string) => c.toUpperCase())}`,
    type: 'data' as const,
    operator: 'set' as const,
    props: { value: pathName },
  },
]

/**
 * The reminder shape (APP-AUTOMATION-ACTION-PATH-BRANCH-007): a `record/list`
 * step collects the tasks in the status the webhook names, and an
 * `all-matching` branch tests that list both ways: `records-has-rows` with
 * `{{dueTasks.records}}` `isNotEmpty`, `records-no-rows` with `isEmpty`. The
 * branch reports `matched`, and that selection is the whole assertion.
 *
 * The branch reads `.records`, the list itself. The whole step output
 * (`.result`, `{ record, records }`) is an object with keys, and an object with
 * keys is a value by the one empty rule even when the list inside it is empty.
 */
const DUE_TASKS_APP = {
  name: 'test-app',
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
      name: 'remind-due-tasks',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'dueTasks',
          type: 'record',
          operator: 'list',
          props: {
            table: 'tasks',
            filter: {
              conditions: [
                { field: 'status', operator: 'equals', value: '{{trigger.data.status}}' },
              ],
            },
          },
        },
        {
          name: 'routeReminder',
          type: 'path',
          operator: 'branch',
          props: {
            mode: 'all-matching',
            paths: [
              {
                name: 'records-has-rows',
                condition: {
                  conditions: [{ field: '{{dueTasks.records}}', operator: 'isNotEmpty' }],
                },
                actions: markPath('records-has-rows'),
              },
              {
                name: 'records-no-rows',
                condition: {
                  conditions: [{ field: '{{dueTasks.records}}', operator: 'isEmpty' }],
                },
                actions: markPath('records-no-rows'),
              },
            ],
          },
        },
      ],
    },
  ],
} as const

/** The `matched` list the branch step of one run reports, read by that run's id. */
const readMatchedForRun = async (
  request: APIRequestContext,
  runId: string,
  stepName: string
): Promise<unknown> => {
  const detail = (await (await request.get(`/api/automations/runs/${runId}`)).json()) as {
    readonly steps: readonly { readonly name: string; readonly output?: unknown }[]
  }
  const raw = detail.steps.find((s) => s.name === stepName)?.output
  const output = (typeof raw === 'string' ? JSON.parse(raw) : raw) as
    Record<string, unknown> | undefined
  return output?.['matched']
}

/** The whole persisted output of a named step in the run `runId`. */
const readOutputForRun = async (
  request: APIRequestContext,
  runId: string,
  stepName: string
): Promise<Record<string, unknown> | undefined> => {
  const detail = (await (await request.get(`/api/automations/runs/${runId}`)).json()) as {
    readonly steps: readonly { readonly name: string; readonly output?: unknown }[]
  }
  const raw = detail.steps.find((s) => s.name === stepName)?.output
  return (typeof raw === 'string' ? JSON.parse(raw) : raw) as Record<string, unknown> | undefined
}

/**
 * A code screener: a webhook whose branch tests the posted `code` against a
 * pattern, either written in the config or posted with the code as `rule`.
 */
const screeningApp = (paths: readonly Record<string, unknown>[]) =>
  ({
    name: 'test-app',
    tables: [routingLogTable],
    automations: [
      {
        name: 'screen-code',
        trigger: { type: 'webhook', method: 'POST' },
        actions: [
          {
            name: 'screenCode',
            type: 'path',
            operator: 'branch',
            props: { mode: 'all-matching', paths },
          },
        ],
      },
    ],
  }) as const

/** A path taken when the posted code matches `pattern`. */
const patternPath = (name: string, pattern: string) => ({
  name,
  condition: {
    conditions: [{ field: '{{trigger.data.code}}', operator: 'matches', value: pattern }],
  },
  actions: [logPathAction(`log_${name}`, name)],
})

/** The run's status and its branch step's error, for a screener run. */
const branchFailure = async (
  request: APIRequestContext,
  runId: string
): Promise<{ readonly status: string; readonly error: string } | undefined> => {
  const detail = (await (await request.get(`/api/automations/runs/${runId}`)).json()) as {
    readonly status?: string
    readonly steps?: readonly { readonly name: string; readonly error?: string }[]
  }
  if (detail.status === undefined) return undefined
  const branch = detail.steps?.find((step) => step.name === 'screenCode')
  return { status: detail.status, error: branch?.error ?? '' }
}

/** Post one code to the screener and return the run id it answers with. */
const screen = async (
  request: APIRequestContext,
  data: Record<string, unknown>
): Promise<string> => {
  const response = await request.post('/api/automations/screen-code/webhook', {
    data,
    timeout: 30_000,
  })
  expect(response.status(), await response.text()).toBe(200)
  const body = (await response.json()) as { id?: string; runId?: string }
  return (body.id ?? body.runId) as string
}

/**
 * Post one code to the screener when its run is expected to fail: the webhook
 * answers 500, its body still naming the run and its failed status.
 */
const screenFailing = async (
  request: APIRequestContext,
  data: Record<string, unknown>
): Promise<string> => {
  const response = await request.post('/api/automations/screen-code/webhook', {
    data,
    timeout: 30_000,
  })
  expect(response.status(), await response.text()).toBe(500)
  const body = (await response.json()) as { id?: string; runId?: string; status?: string }
  expect(body.status).toBe('failed')
  return (body.id ?? body.runId) as string
}

/** Fire the reminder for one status and return the run id the webhook answers with. */
const fireReminder = async (request: APIRequestContext, status: string): Promise<string> => {
  const response = await request.post('/api/automations/remind-due-tasks/webhook', {
    data: { status },
  })
  expect(response.status()).toBe(200)
  const body = (await response.json()) as { id?: string; runId?: string }
  return (body.id ?? body.runId) as string
}

/**
 * The intake shape (APP-AUTOMATION-ACTION-PATH-BRANCH-008): a support form
 * posts its answers to a webhook, and an `all-matching` branch sends a
 * submission with no `payload` to a "form-data-missing" path and one with a
 * payload to "form-data-present". The rule the two paths read is the one every
 * surface shares: missing, NULL, `''`, `[]` and `{}` are empty, and nothing
 * else is — not `0`, not `false`, not a blank space, not an object whose key
 * holds null, not a list holding a null.
 */
const INTAKE_APP = {
  name: 'test-app',
  automations: [
    {
      name: 'triage-intake',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'routeIntake',
          type: 'path',
          operator: 'branch',
          props: {
            mode: 'all-matching',
            paths: [
              {
                name: 'form-data-missing',
                condition: {
                  conditions: [{ field: '{{trigger.data.payload}}', operator: 'isEmpty' }],
                },
                actions: markPath('form-data-missing'),
              },
              {
                name: 'form-data-present',
                condition: {
                  conditions: [{ field: '{{trigger.data.payload}}', operator: 'isNotEmpty' }],
                },
                actions: markPath('form-data-present'),
              },
            ],
          },
        },
      ],
    },
  ],
} as const

/** Each submission's payload, and the one path the branch must take for it. */
const INTAKE_CASES: readonly {
  readonly label: string
  readonly body: Readonly<Record<string, unknown>>
  readonly path: 'form-data-missing' | 'form-data-present'
}[] = [
  { label: 'no payload key', body: { ticket: 'T-101' }, path: 'form-data-missing' },
  { label: 'null', body: { ticket: 'T-102', payload: null }, path: 'form-data-missing' },
  { label: "''", body: { ticket: 'T-103', payload: '' }, path: 'form-data-missing' },
  { label: '[]', body: { ticket: 'T-104', payload: [] }, path: 'form-data-missing' },
  { label: '{}', body: { ticket: 'T-105', payload: {} }, path: 'form-data-missing' },
  { label: '[null]', body: { ticket: 'T-107', payload: [null] }, path: 'form-data-present' },
  { label: '0', body: { ticket: 'T-108', payload: 0 }, path: 'form-data-present' },
  { label: 'false', body: { ticket: 'T-109', payload: false }, path: 'form-data-present' },
  { label: "' '", body: { ticket: 'T-110', payload: ' ' }, path: 'form-data-present' },
  // Last: the one case the recursive "all values empty" reading would get wrong
  {
    label: '{"browser": null}',
    body: { ticket: 'T-106', payload: { browser: null } },
    path: 'form-data-present',
  },
]

/** Post every intake case and assert the one path its branch took. */
const expectIntakeReadsTheOneEmptyRule = async (request: APIRequestContext): Promise<void> => {
  for (const { label, body, path } of INTAKE_CASES) {
    const response = await request.post('/api/automations/triage-intake/webhook', { data: body })
    expect(response.status(), label).toBe(200)
    const payload = (await response.json()) as { id?: string; runId?: string }
    const runId = (payload.id ?? payload.runId) as string
    await expect
      .poll(() => readMatchedForRun(request, runId, 'routeIntake'), { message: label })
      .toEqual([path])
  }
}

/**
 * A fallback branch (after an `urgent` one these tests never select) that
 * copies the caller's note into `notes`, next to
 * an AUTHORED `$env` reference. -009 and -010 share it: the authored text may
 * name an env var and render a template, while the note is caller data that
 * must land as the characters the caller sent.
 */
const NOTE_BRANCH_APP = {
  name: 'test-app',
  env: [
    { key: 'SECRET_TOKEN', default: 'highly-sensitive-value-abc123' },
    { key: 'SOURCE_TAG', default: 'branch-source' },
  ],
  tables: [
    {
      id: 1,
      name: 'notes',
      fields: [
        { id: 1, name: 'note', type: 'single-line-text' as const },
        { id: 2, name: 'source', type: 'single-line-text' as const },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  automations: [
    {
      name: 'route-note',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'routeNote',
          type: 'path' as const,
          operator: 'branch' as const,
          props: {
            paths: [
              {
                name: 'urgent',
                condition: {
                  conditions: [
                    { field: '{{trigger.data.priority}}', operator: 'equals', value: 'urgent' },
                  ],
                },
                actions: [
                  {
                    name: 'saveUrgent',
                    type: 'record' as const,
                    operator: 'create' as const,
                    props: { table: 'notes', data: { note: 'urgent', source: 'urgent' } },
                  },
                ],
              },
              {
                name: 'always',
                actions: [
                  {
                    name: 'saveNote',
                    type: 'record' as const,
                    operator: 'create' as const,
                    props: {
                      table: 'notes',
                      data: { note: '{{trigger.data.note}}', source: '$env.SOURCE_TAG' },
                    },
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

/** Every `notes` row as `[note, source]`, sorted by note. */
const noteRows = async (executeQuery: ExecuteQueryFn): Promise<readonly unknown[][]> => {
  const result = await executeQuery(`SELECT note, source FROM notes ORDER BY note`)
  return result.rows.map((r: { note: unknown; source: unknown }) => [r.note, r.source])
}

/**
 * The inbound-messaging shape of APP-AUTOMATION-ACTION-PATH-BRANCH-011 to -015: a webhook
 * receives a message from a participant, a branch looks the participant's chat up and files the
 * message under it, and the steps after the branch log what happened.
 *
 * `inbound_log` is the ledger every assertion reads: a step that never ran
 * writes nothing, a step that ran with an unresolved reference writes an
 * empty `chat_ref`.
 */
const INBOX_APP = {
  name: 'test-app',
  tables: [
    {
      id: 1,
      name: 'chats',
      fields: [
        { id: 1, name: 'participant', type: 'single-line-text' as const },
        { id: 2, name: 'channel', type: 'single-line-text' as const },
      ],
    },
    {
      id: 2,
      name: 'messages',
      fields: [
        { id: 1, name: 'chat_ref', type: 'single-line-text' as const },
        { id: 2, name: 'body', type: 'single-line-text' as const },
        { id: 3, name: 'source', type: 'single-line-text' as const },
      ],
    },
    {
      id: 3,
      name: 'inbound_log',
      fields: [
        { id: 1, name: 'kind', type: 'single-line-text' as const },
        { id: 2, name: 'chat_ref', type: 'single-line-text' as const },
      ],
    },
  ],
  automations: [
    {
      // -011 and -013: the lookup and the write that uses it sit in the SAME
      // path, and a top-level step after the branch reads the lookup again.
      name: 'file-inbound-message',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'routeMessage',
          type: 'path' as const,
          operator: 'branch' as const,
          props: {
            mode: 'first-match' as const,
            paths: [
              {
                name: 'known-participant',
                condition: {
                  conditions: [
                    { field: '{{trigger.data.participant}}', operator: 'isNotEmpty' as const },
                  ],
                },
                actions: [
                  {
                    name: 'findChat',
                    type: 'record' as const,
                    operator: 'list' as const,
                    props: {
                      table: 'chats',
                      filter: {
                        conditions: [
                          {
                            field: 'participant',
                            operator: 'equals' as const,
                            value: '{{trigger.data.participant}}',
                          },
                        ],
                      },
                    },
                  },
                  {
                    name: 'fileMessage',
                    type: 'record' as const,
                    operator: 'create' as const,
                    props: {
                      table: 'messages',
                      data: {
                        chat_ref: '{{findChat.record.id}}',
                        body: '{{trigger.data.body}}',
                        source: 'same-path',
                      },
                    },
                  },
                ],
              },
              {
                name: 'unknown-participant',
                actions: [
                  {
                    name: 'logUnknown',
                    type: 'record' as const,
                    operator: 'create' as const,
                    props: { table: 'inbound_log', data: { kind: 'unknown-participant' } },
                  },
                ],
              },
            ],
          },
        },
        {
          name: 'logRouted',
          type: 'record' as const,
          operator: 'create' as const,
          props: {
            table: 'inbound_log',
            data: { kind: 'routed', chat_ref: '{{findChat.record.id}}' },
          },
        },
      ],
    },
    {
      // -012: the lookup runs in one path, the write in the path declared
      // after it — both condition-less, both run under `all-matching`.
      name: 'reply-in-sibling-path',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'routeReply',
          type: 'path' as const,
          operator: 'branch' as const,
          props: {
            mode: 'all-matching' as const,
            paths: [
              {
                name: 'lookup',
                actions: [
                  {
                    name: 'findReplyChat',
                    type: 'record' as const,
                    operator: 'list' as const,
                    props: {
                      table: 'chats',
                      filter: {
                        conditions: [
                          {
                            field: 'participant',
                            operator: 'equals' as const,
                            value: '{{trigger.data.participant}}',
                          },
                        ],
                      },
                    },
                  },
                ],
              },
              {
                name: 'reply',
                actions: [
                  {
                    name: 'fileReply',
                    type: 'record' as const,
                    operator: 'create' as const,
                    props: {
                      table: 'messages',
                      data: {
                        chat_ref: '{{findReplyChat.record.id}}',
                        body: '{{trigger.data.body}}',
                        source: 'sibling-path',
                      },
                    },
                  },
                ],
              },
            ],
          },
        },
      ],
    },
    {
      // -014: a blocked sender's path logs the block and stops the run; the
      // step after the stop in the same path and the archive step after the
      // branch must not run.
      name: 'screen-blocked-sender',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'screenSender',
          type: 'path' as const,
          operator: 'branch' as const,
          props: {
            paths: [
              {
                name: 'blocked-sender',
                condition: {
                  conditions: [
                    {
                      field: '{{trigger.data.blocked}}',
                      operator: 'equals' as const,
                      value: 'yes',
                    },
                  ],
                },
                actions: [
                  {
                    name: 'logBlocked',
                    type: 'record' as const,
                    operator: 'create' as const,
                    props: { table: 'inbound_log', data: { kind: 'blocked' } },
                  },
                  {
                    name: 'stopBlocked',
                    type: 'flow' as const,
                    operator: 'stop' as const,
                    props: { status: 'success' as const, message: 'Sender is blocked' },
                  },
                  {
                    name: 'logAfterStop',
                    type: 'record' as const,
                    operator: 'create' as const,
                    props: { table: 'inbound_log', data: { kind: 'after-stop-in-path' } },
                  },
                ],
              },
              {
                name: 'allowed-sender',
                actions: [
                  {
                    name: 'logAllowed',
                    type: 'record' as const,
                    operator: 'create' as const,
                    props: { table: 'inbound_log', data: { kind: 'allowed' } },
                  },
                ],
              },
            ],
          },
        },
        {
          name: 'archiveMessage',
          type: 'record' as const,
          operator: 'create' as const,
          props: { table: 'inbound_log', data: { kind: 'archived' } },
        },
      ],
    },
    {
      // -015: an email path guards itself with a `filter/continue`; an
      // unsubscribed recipient halts the run there, as the same filter does at
      // the top level.
      name: 'forward-newsletter-reply',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'routeByChannel',
          type: 'path' as const,
          operator: 'branch' as const,
          props: {
            paths: [
              {
                name: 'email',
                condition: {
                  conditions: [
                    {
                      field: '{{trigger.data.channel}}',
                      operator: 'equals' as const,
                      value: 'email',
                    },
                  ],
                },
                actions: [
                  {
                    name: 'onlySubscribed',
                    type: 'filter' as const,
                    operator: 'continue' as const,
                    props: {
                      condition: {
                        conditions: [
                          {
                            field: '{{trigger.data.subscribed}}',
                            operator: 'equals' as const,
                            value: 'yes',
                          },
                        ],
                      },
                      onFalse: 'stop' as const,
                    },
                  },
                  {
                    name: 'logSubscribed',
                    type: 'record' as const,
                    operator: 'create' as const,
                    props: { table: 'inbound_log', data: { kind: 'subscribed' } },
                  },
                ],
              },
              {
                name: 'other-channel',
                actions: [
                  {
                    name: 'logOtherChannel',
                    type: 'record' as const,
                    operator: 'create' as const,
                    props: { table: 'inbound_log', data: { kind: 'other-channel' } },
                  },
                ],
              },
            ],
          },
        },
        {
          name: 'archiveReply',
          type: 'record' as const,
          operator: 'create' as const,
          props: { table: 'inbound_log', data: { kind: 'archived' } },
        },
      ],
    },
  ],
}

/** Every `inbound_log` row's kind, in write order. */
const inboundKinds = async (executeQuery: ExecuteQueryFn): Promise<readonly unknown[]> => {
  const result = await executeQuery(`SELECT kind FROM inbound_log ORDER BY id`)
  return result.rows.map((r: { kind: unknown }) => r.kind)
}

/** Every `messages` row as `[chat_ref, body, source]`, in write order. */
const messageRows = async (executeQuery: ExecuteQueryFn): Promise<readonly unknown[][]> => {
  const result = await executeQuery(`SELECT chat_ref, body, source FROM messages ORDER BY id`)
  return result.rows.map((r: { chat_ref: unknown; body: unknown; source: unknown }) => [
    r.chat_ref,
    r.body,
    r.source,
  ])
}

/** Open a chat with `participant` through the records API; its id as text. */
const openChat = async (request: APIRequestContext, participant: string): Promise<string> => {
  const created = await request.post('/api/tables/chats/records', {
    data: { fields: { participant, channel: 'linkedin' } },
  })
  expect(created.status()).toBe(201)
  return String(((await created.json()) as { id: string | number }).id)
}

/**
 * A support-desk path body (APP-AUTOMATION-ACTION-PATH-BRANCH-017): open a
 * ticket, then note it under the id the action before it returned.
 */
const openThenNote = (prefix: string) => [
  {
    name: `open${prefix}Ticket`,
    type: 'record' as const,
    operator: 'create' as const,
    props: { table: 'tickets', data: { subject: '{{trigger.data.subject}}' } },
  },
  {
    name: `note${prefix}Ticket`,
    type: 'record' as const,
    operator: 'create' as const,
    props: {
      table: 'ticket_notes',
      data: { ticket_ref: `{{open${prefix}Ticket.id}}`, body: 'Routed to the French queue' },
    },
  },
]

/**
 * A support desk (APP-AUTOMATION-ACTION-PATH-BRANCH-016): the `urgent` path pages through a
 * pager that does not answer (`continueOnError`), then files the ticket; an archive step follows.
 */
const SUPPORT_DESK_APP = {
  name: 'support-desk',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'tickets',
      fields: [
        { id: 1, name: 'subject', type: 'single-line-text' },
        { id: 2, name: 'kind', type: 'single-line-text' },
      ],
    },
  ],
  automations: [
    {
      name: 'triage-ticket',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'routeByPriority',
          type: 'path',
          operator: 'branch',
          props: {
            paths: [
              {
                name: 'urgent',
                condition: {
                  conditions: [
                    {
                      field: '{{trigger.data.priority}}',
                      operator: 'equals',
                      value: 'urgent',
                    },
                  ],
                },
                actions: [
                  {
                    name: 'pageOnCall',
                    type: 'http',
                    operator: 'get',
                    continueOnError: true,
                    props: { url: 'http://localhost:99999/pager' },
                  },
                  {
                    name: 'fileUrgent',
                    type: 'record',
                    operator: 'create',
                    props: {
                      table: 'tickets',
                      data: { subject: '{{trigger.data.subject}}', kind: 'urgent' },
                    },
                  },
                ],
              },
              {
                name: 'normal',
                actions: [
                  {
                    name: 'fileNormal',
                    type: 'record',
                    operator: 'create',
                    props: {
                      table: 'tickets',
                      data: { subject: '{{trigger.data.subject}}', kind: 'normal' },
                    },
                  },
                ],
              },
            ],
          },
        },
        {
          name: 'archiveTicket',
          type: 'record',
          operator: 'create',
          props: {
            table: 'tickets',
            data: { subject: '{{trigger.data.subject}}', kind: 'archived' },
          },
        },
      ],
    },
  ],
} as const

/** A support desk (APP-AUTOMATION-ACTION-PATH-BRANCH-017): a branch by language inside a branch by channel, and the same two actions in a single-level path. */
const NESTED_INTAKE_APP = {
  name: 'support-desk',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'tickets',
      fields: [{ id: 1, name: 'subject', type: 'single-line-text' }],
    },
    {
      id: 2,
      name: 'ticket_notes',
      fields: [
        { id: 1, name: 'ticket_ref', type: 'single-line-text' },
        { id: 2, name: 'body', type: 'single-line-text' },
      ],
    },
  ],
  automations: [
    {
      name: 'intake-nested',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'routeByChannel',
          type: 'path',
          operator: 'branch',
          props: {
            paths: [
              {
                name: 'email',
                condition: {
                  conditions: [
                    { field: '{{trigger.data.channel}}', operator: 'equals', value: 'email' },
                  ],
                },
                actions: [
                  {
                    name: 'routeByLanguage',
                    type: 'path',
                    operator: 'branch',
                    props: {
                      paths: [
                        {
                          name: 'fr',
                          condition: {
                            conditions: [
                              {
                                field: '{{trigger.data.language}}',
                                operator: 'equals',
                                value: 'fr',
                              },
                            ],
                          },
                          actions: openThenNote('Fr'),
                        },
                        {
                          name: 'other',
                          actions: [{ name: 'noop', type: 'date', operator: 'now', props: {} }],
                        },
                      ],
                    },
                  },
                ],
              },
              {
                name: 'chat',
                actions: [{ name: 'chatNoop', type: 'date', operator: 'now', props: {} }],
              },
            ],
          },
        },
      ],
    },
    {
      name: 'intake-flat',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'routeFlat',
          type: 'path',
          operator: 'branch',
          props: {
            paths: [
              {
                name: 'fr',
                condition: {
                  conditions: [
                    { field: '{{trigger.data.language}}', operator: 'equals', value: 'fr' },
                  ],
                },
                actions: openThenNote('Flat'),
              },
              {
                name: 'other',
                actions: [{ name: 'flatNoop', type: 'date', operator: 'now', props: {} }],
              },
            ],
          },
        },
      ],
    },
  ],
} as const

test.describe('US-AUTOMATIONS-ACTIONS-PATH: Path Action', () => {
  test(
    'APP-AUTOMATION-ACTION-PATH-BRANCH-001: Path action branches into 2+ conditional paths',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: An automation that routes by region into a `europe` and an
      // `americas` path. Each path's body writes its own name into routing_log,
      // so "which branch ran" is a durable, readable fact.
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        tables: [routingLogTable],
        automations: [
          {
            name: 'route-by-region',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'routeByRegion',
                type: 'path',
                operator: 'branch',
                props: {
                  mode: 'first-match',
                  paths: [
                    {
                      name: 'europe',
                      condition: {
                        conditions: [
                          { field: '{{trigger.data.region}}', operator: 'equals', value: 'EU' },
                        ],
                      },
                      // Two nested actions, testing two different things.
                      //
                      // The first carries a SCALAR template (`{{trigger.data
                      // .name}}`) inside a branch action's props — it proves
                      // trigger data reaches a branch body at all.
                      //
                      // The second carries a whole-string template pointing at
                      // a NON-SCALAR (`records: '{{trigger.data.entries}}'`),
                      // and that is the one that discriminates. The run loop's
                      // global substitution pass rewrites string leaves through
                      // the template engine, so an array reference collapses to
                      // a rendered STRING before any handler sees it. A branch
                      // handler that forwards those pre-resolved props hands
                      // `batchCreate` a string, which iterates as zero items —
                      // the branch still "runs", the first row still appears,
                      // and only the missing batch rows reveal it.
                      actions: [
                        logPathAction('euAction', 'europe', { who: '{{trigger.data.name}}' }),
                        {
                          name: 'euBatch',
                          type: 'record' as const,
                          operator: 'batchCreate' as const,
                          props: {
                            table: 'routing_log',
                            records: '{{trigger.data.entries}}',
                          },
                        },
                      ],
                    },
                    {
                      name: 'americas',
                      condition: {
                        conditions: [
                          { field: '{{trigger.data.region}}', operator: 'equals', value: 'US' },
                        ],
                      },
                      actions: [logPathAction('usAction', 'americas')],
                    },
                  ],
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: A webhook triggers with region EU, carrying both a scalar
      // (`name`) and an ARRAY (`entries`) that a nested branch action consumes.
      const response = await request.post('/api/automations/route-by-region/webhook', {
        data: {
          region: 'EU',
          name: 'Hans',
          entries: [{ path_name: 'europe-batch', who: 'Greta' }],
        },
      })
      expect(response.status()).toBe(200)

      // THEN: The `europe` branch BODY ran — exactly one row, naming `europe` — and the
      // `americas` branch body did not. Status 200 alone would prove nothing; these rows are what
      // prove execution.
      const rows = await executeQuery(`SELECT path_name, who FROM routing_log ORDER BY id`)
      expect(rows.rows.map((r: { path_name: string }) => r.path_name)).toEqual([
        'europe',
        'europe-batch',
      ])

      // AND: Both nested templates resolved against the real trigger payload —
      // the scalar (`Hans`) and, load-bearingly, the ARRAY behind
      // `records: '{{trigger.data.entries}}'`, whose row could only exist if the
      // branch handler re-resolved the raw action rather than forwarding the run
      // loop's pre-substituted props (which render that array to a string).
      expect(rows.rows.map((r: { who: string }) => r.who)).toEqual(['Hans', 'Greta'])

      // AND: The branch action reports `europe` as the selected path, and only
      // `europe` — the SELECTION half of the contract, independent of the rows.
      const output = await readStepOutput(request, 'route-by-region', 'routeByRegion')
      expect(output?.['matched']).toEqual(['europe'])
      expect(Object.keys((output?.['results'] as Record<string, unknown>) ?? {})).toEqual([
        'europe',
      ])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PATH-BRANCH-002: Path action supports first-match and all-matching modes',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: An `all-matching` branch whose two path conditions are BOTH
      // satisfiable, declared in the order logPath -> notifyPath.
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        tables: [routingLogTable],
        automations: [
          {
            name: 'multi-match',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'routeAll',
                type: 'path',
                operator: 'branch',
                props: {
                  mode: 'all-matching',
                  paths: [
                    {
                      name: 'logPath',
                      condition: {
                        conditions: [
                          {
                            field: '{{trigger.data.logEnabled}}',
                            operator: 'equals',
                            value: 'true',
                          },
                        ],
                      },
                      actions: [logPathAction('log', 'logPath')],
                    },
                    {
                      name: 'notifyPath',
                      condition: {
                        conditions: [
                          {
                            field: '{{trigger.data.notifyEnabled}}',
                            operator: 'equals',
                            value: 'true',
                          },
                        ],
                      },
                      actions: [logPathAction('notify', 'notifyPath')],
                    },
                  ],
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Both conditions are true
      const response = await request.post('/api/automations/multi-match/webhook', {
        data: { logEnabled: 'true', notifyEnabled: 'true' },
      })
      expect(response.status()).toBe(200)

      // THEN: BOTH branch bodies ran — two rows — and they ran in DECLARATION ORDER. `id` is a
      // Postgres SERIAL, so ascending id is insertion order; `all-matching` is sequential in
      // declaration order, NOT parallel.
      const rows = await executeQuery(`SELECT path_name FROM routing_log ORDER BY id`)
      expect(rows.rows.map((r: { path_name: string }) => r.path_name)).toEqual([
        'logPath',
        'notifyPath',
      ])

      // AND: `matched` names BOTH paths, in the same declaration order — two
      // entries, which is what distinguishes `all-matching` from `first-match`.
      const output = await readStepOutput(request, 'multi-match', 'routeAll')
      expect(output?.['matched']).toEqual(['logPath', 'notifyPath'])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PATH-BRANCH-003: Path without condition serves as default/fallback branch',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: A `first-match` branch with one conditional path (`premium`) and
      // one condition-LESS path (`default`), which the user story documents as
      // the fallback branch.
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        tables: [routingLogTable],
        automations: [
          {
            name: 'with-default',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'routeWithDefault',
                type: 'path',
                operator: 'branch',
                props: {
                  mode: 'first-match',
                  paths: [
                    {
                      name: 'premium',
                      condition: {
                        conditions: [
                          { field: '{{trigger.data.plan}}', operator: 'equals', value: 'premium' },
                        ],
                      },
                      actions: [logPathAction('premiumRoute', 'premium')],
                    },
                    {
                      name: 'default',
                      actions: [logPathAction('defaultRoute', 'default')],
                    },
                  ],
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The trigger data matches NO conditional path (plan = free)
      const response = await request.post('/api/automations/with-default/webhook', {
        data: { plan: 'free' },
      })
      expect(response.status()).toBe(200)

      // THEN: The condition-less `default` branch body ran, and `premium` did
      // not — a fallback that never fires is indistinguishable from no branching
      // at all, so this row is the whole claim.
      const rows = await executeQuery(`SELECT path_name FROM routing_log ORDER BY id`)
      expect(rows.rows.map((r: { path_name: string }) => r.path_name)).toEqual(['default'])

      // AND: The branch reports `default` as the matched path.
      const output = await readStepOutput(request, 'with-default', 'routeWithDefault')
      expect(output?.['matched']).toEqual(['default'])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PATH-BRANCH-004: an earlier step output reads as {{step.result.key}} inside a branch, exactly as at the top level',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: an automation whose first step stores the requested plan, and whose branch both
      // SELECTS on `{{pickPlan.result.value}}` and WRITES it from inside the branch body — the
      // `.result` alias the docs show for an approval's `{{<step>.result.decision}}`. The same
      // value is also written through the bare `{{pickPlan.value}}`, which resolves in a branch
      // too: the control proves the step ran and its output reached the branch. The fallback
      // writes only the control, so a mis-selection lands as a clean `fallback` row rather than
      // as a failed write.
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'plan_log',
            fields: [
              { id: 1, name: 'path_name', type: 'single-line-text' as const },
              { id: 2, name: 'via_result', type: 'single-line-text' as const },
              { id: 3, name: 'via_bare', type: 'single-line-text' as const },
            ],
          },
        ],
        automations: [
          {
            name: 'route-by-plan',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'pickPlan',
                type: 'data',
                operator: 'set',
                props: { value: '{{trigger.data.plan}}' },
              },
              {
                name: 'routeByPlan',
                type: 'path',
                operator: 'branch',
                props: {
                  mode: 'first-match',
                  paths: [
                    {
                      name: 'pro',
                      condition: {
                        conditions: [
                          { field: '{{pickPlan.result.value}}', operator: 'equals', value: 'pro' },
                        ],
                      },
                      actions: [
                        {
                          name: 'logPro',
                          type: 'record',
                          operator: 'create',
                          props: {
                            table: 'plan_log',
                            data: {
                              path_name: 'pro',
                              via_result: '{{pickPlan.result.value}}',
                              via_bare: '{{pickPlan.value}}',
                            },
                          },
                        },
                      ],
                    },
                    {
                      name: 'fallback',
                      actions: [
                        {
                          name: 'logFallback',
                          type: 'record',
                          operator: 'create',
                          props: {
                            table: 'plan_log',
                            data: { path_name: 'fallback', via_bare: '{{pickPlan.value}}' },
                          },
                        },
                      ],
                    },
                  ],
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: the webhook asks for the `pro` plan
      await request.post('/api/automations/route-by-plan/webhook', { data: { plan: 'pro' } })

      // THEN: the branch SELECTED on `{{pickPlan.result.value}}` — the `pro`
      // path ran, not the fallback — and the same reference written from
      // inside the branch body carries the value, beside the bare control
      const rows = await executeQuery(
        `SELECT path_name, via_result, via_bare FROM plan_log ORDER BY id`
      )
      expect(rows.rows).toEqual([{ path_name: 'pro', via_result: 'pro', via_bare: 'pro' }])

      // AND: the branch action reports `pro` as its selected path
      const output = await readStepOutput(request, 'route-by-plan', 'routeByPlan')
      expect(output?.['matched']).toEqual(['pro'])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PATH-BRANCH-005: a template helper such as {{now}} resolves inside a branch action, exactly as at the top level',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: an automation that stamps `{{now}}` twice — once from a top-level action (the
      // control) and once from inside the branch it takes next. `{{now}}` is a helper, not a
      // path, so a branch that looks it up as a path finds nothing.
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'stamp_log',
            fields: [
              { id: 1, name: 'written_by', type: 'single-line-text' as const },
              { id: 2, name: 'stamped_at', type: 'single-line-text' as const },
            ],
          },
        ],
        automations: [
          {
            name: 'stamp-on-approval',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'stampTop',
                type: 'record',
                operator: 'create',
                props: { table: 'stamp_log', data: { written_by: 'top', stamped_at: '{{now}}' } },
              },
              {
                name: 'decide',
                type: 'path',
                operator: 'branch',
                props: {
                  mode: 'first-match',
                  paths: [
                    {
                      name: 'approved',
                      condition: {
                        conditions: [
                          {
                            field: '{{trigger.data.decision}}',
                            operator: 'equals',
                            value: 'approved',
                          },
                        ],
                      },
                      actions: [
                        {
                          name: 'stampBranch',
                          type: 'record',
                          operator: 'create',
                          props: {
                            table: 'stamp_log',
                            data: { written_by: 'branch', stamped_at: '{{now}}' },
                          },
                        },
                      ],
                    },
                    {
                      name: 'rejected',
                      actions: [
                        {
                          name: 'noteRejected',
                          type: 'record',
                          operator: 'create',
                          props: { table: 'stamp_log', data: { written_by: 'rejected' } },
                        },
                      ],
                    },
                  ],
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: an approved decision arrives, bracketed by two reference instants
      const before = Date.now()
      await request.post('/api/automations/stamp-on-approval/webhook', {
        data: { decision: 'approved' },
      })
      const after = Date.now()

      // THEN: both rows exist, the branch one included — the top-level control
      // and the branch stamp alike
      const rows = await executeQuery(`SELECT written_by, stamped_at FROM stamp_log ORDER BY id`)
      expect(rows.rows.map((r: { written_by: string }) => r.written_by)).toEqual(['top', 'branch'])

      // AND: each carries a full ISO 8601 instant taken during the run
      for (const row of rows.rows as { written_by: string; stamped_at: string | null }[]) {
        expect(row.stamped_at, `${row.written_by} stamp`).toMatch(
          /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/
        )
        const at = Date.parse(row.stamped_at ?? '')
        expect(at).toBeGreaterThanOrEqual(before - 1000)
        expect(at).toBeLessThanOrEqual(after + 1000)
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PATH-BRANCH-006: a branch tells an approval rejected by its timeout from one rejected by a person, through {{step.result.resolvedBy}}',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: the expenses shape — finance is asked with `onTimeout: reject` and `onReject:
      // continue`, and the branch after it writes the reason a claim was turned down. A timeout
      // reads "no decision"; a person's rejection reads "declined" and names who declined. Both
      // rows also carry `decision`, which must stay `rejected` for either cause, as a template
      // branching on it expects.
      await startAuthenticatedServerWithSchema(CLAIM_REVIEW_APP)
      const { user: finance } = await createAuthenticatedAdmin()
      const fileClaim = async (claim: string) => {
        const response = await request.post('/api/automations/claim-review/webhook', {
          data: { claim },
        })
        const body = (await response.json()) as { id?: string; runId?: string }
        const runId = (body.id ?? body.runId) as string
        const pending = await executeQuery(
          `SELECT id FROM system.automation_approval_requests WHERE run_id = $1 AND status = 'pending'`,
          [runId]
        )
        return { runId, approvalId: pending.rows[0].id as string }
      }
      const unanswered = await fileClaim('Taxi to Orly')
      const declined = await fileClaim('Spa weekend')

      // WHEN: the first claim's fourteen days run out and the expiry sweep
      // closes it, and finance rejects the second by hand
      await executeQuery(
        'UPDATE system.automation_approval_requests SET expires_at = $1 WHERE id = $2',
        [new Date(Date.now() - 60 * 60 * 1000).toISOString(), unanswered.approvalId]
      )
      const sweep = await request.post('/api/internal/automations/expire-approvals', {
        headers: INTERNAL_SCHEDULER_HEADERS,
      })
      expect(sweep.status()).toBe(200)
      const reject = await request.post(
        `/api/automations/runs/${declined.runId}/approvals/${declined.approvalId}/reject`
      )
      expect(reject.status()).toBe(200)

      // THEN: the timed-out claim took the timeout path, and the one finance
      // rejected took the declined path and names her; both read `rejected`
      await expect
        .poll(async () => {
          const rows = await executeQuery(
            'SELECT claim, path_name, decision, resolver FROM claim_outcomes ORDER BY claim'
          )
          return rows.rows
        })
        .toEqual([
          {
            claim: 'Spa weekend',
            path_name: 'declined',
            decision: 'rejected',
            resolver: finance.id,
          },
          { claim: 'Taxi to Orly', path_name: 'timedOut', decision: 'rejected', resolver: null },
        ])
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  test(
    'APP-AUTOMATION-ACTION-PATH-BRANCH-007: a branch on a record list takes its no-rows path when the list is empty and its has-rows path when it is not, through {{step.records}}',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: two tasks due today and none overdue, and the reminder whose
      // branch tests the listed tasks both ways (see DUE_TASKS_APP)
      await startAuthenticatedServerWithSchema(DUE_TASKS_APP)
      await createAuthenticatedAdmin()
      await executeQuery(
        `INSERT INTO tasks (title, status) VALUES ('Send the Dupont quote', 'due'), ('Call the Martin office', 'due')`
      )

      // WHEN: the reminder runs for the overdue tasks, of which there are none
      const emptyRun = await fireReminder(request, 'overdue')

      // THEN: only the no-rows path is taken: an empty list is empty
      await expect
        .poll(() => readMatchedForRun(request, emptyRun, 'routeReminder'))
        .toEqual(['records-no-rows'])

      // WHEN: the reminder runs for the tasks due today
      const fullRun = await fireReminder(request, 'due')

      // THEN: only the has-rows path is taken — the positive control that
      // proves the list step reached the branch with its rows
      await expect
        .poll(() => readMatchedForRun(request, fullRun, 'routeReminder'))
        .toEqual(['records-has-rows'])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PATH-BRANCH-REGRESSION: user can complete full path action workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      startServerWithSchema,
    }) => {
      // A single automation exercising all three behaviours: a conditional
      // path, an all-matching sibling, and a condition-less fallback. Each step
      // clears the ledger first so the rows it reads back are its own.
      test.setTimeout(120_000)

      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        tables: [routingLogTable],
        automations: [
          {
            name: 'path-test',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'route',
                type: 'path',
                operator: 'branch',
                props: {
                  mode: 'first-match',
                  paths: [
                    {
                      name: 'match',
                      condition: {
                        conditions: [
                          { field: '{{trigger.data.val}}', operator: 'equals', value: 'yes' },
                        ],
                      },
                      actions: [logPathAction('matched', 'match')],
                    },
                    {
                      name: 'fallback',
                      actions: [logPathAction('default', 'fallback')],
                    },
                  ],
                },
              },
            ],
          },
          {
            name: 'path-test-all',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'routeAll',
                type: 'path',
                operator: 'branch',
                props: {
                  mode: 'all-matching',
                  paths: [
                    {
                      name: 'first',
                      condition: {
                        conditions: [
                          { field: '{{trigger.data.val}}', operator: 'equals', value: 'both' },
                        ],
                      },
                      actions: [logPathAction('firstAction', 'first')],
                    },
                    {
                      name: 'second',
                      condition: {
                        conditions: [
                          { field: '{{trigger.data.val}}', operator: 'equals', value: 'both' },
                        ],
                      },
                      actions: [logPathAction('secondAction', 'second')],
                    },
                  ],
                },
              },
            ],
          },
          // -018: a first path with no actions
          {
            name: 'remind-invoice',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'routeInvoice',
                type: 'path',
                operator: 'branch',
                props: {
                  mode: 'first-match',
                  paths: [
                    {
                      name: 'already-paid',
                      condition: {
                        conditions: [
                          { field: '{{trigger.data.status}}', operator: 'equals', value: 'paid' },
                        ],
                      },
                      actions: [],
                    },
                    { name: 'chase', actions: [logPathAction('logChase', 'chase')] },
                  ],
                },
              },
            ],
          },
          // -019: in with a literal list, notIn with a list from the request
          {
            name: 'route-subscription',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'routeSubscription',
                type: 'path',
                operator: 'branch',
                props: {
                  mode: 'all-matching',
                  paths: [
                    {
                      name: 'billable',
                      condition: {
                        conditions: [
                          {
                            field: '{{trigger.data.status}}',
                            operator: 'in',
                            value: ['active', 'past-due'],
                          },
                        ],
                      },
                      actions: [logPathAction('logBillable', 'billable')],
                    },
                    {
                      name: 'muted',
                      condition: {
                        conditions: [
                          {
                            field: '{{trigger.data.status}}',
                            operator: 'notIn',
                            value: '{{trigger.data.watched}}',
                          },
                        ],
                      },
                      actions: [logPathAction('logMuted', 'muted')],
                    },
                  ],
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-ACTION-PATH-BRANCH-001: branches into conditional paths', async () => {
        const response = await request.post('/api/automations/path-test/webhook', {
          data: { val: 'yes' },
        })
        expect(response.status()).toBe(200)

        const rows = await executeQuery(`SELECT path_name FROM routing_log ORDER BY id`)
        expect(rows.rows.map((r: { path_name: string }) => r.path_name)).toEqual(['match'])
      })

      await test.step('APP-AUTOMATION-ACTION-PATH-BRANCH-002: all-matching runs every matching path in declaration order', async () => {
        await executeQuery(`DELETE FROM routing_log`)

        const response = await request.post('/api/automations/path-test-all/webhook', {
          data: { val: 'both' },
        })
        expect(response.status()).toBe(200)

        const rows = await executeQuery(`SELECT path_name FROM routing_log ORDER BY id`)
        expect(rows.rows.map((r: { path_name: string }) => r.path_name)).toEqual([
          'first',
          'second',
        ])

        const output = await readStepOutput(request, 'path-test-all', 'routeAll')
        expect(output?.['matched']).toEqual(['first', 'second'])
      })

      await test.step('APP-AUTOMATION-ACTION-PATH-BRANCH-003: fallback branch executes', async () => {
        await executeQuery(`DELETE FROM routing_log`)

        const response = await request.post('/api/automations/path-test/webhook', {
          data: { val: 'no' },
        })
        expect(response.status()).toBe(200)

        const rows = await executeQuery(`SELECT path_name FROM routing_log ORDER BY id`)
        expect(rows.rows.map((r: { path_name: string }) => r.path_name)).toEqual(['fallback'])
      })

      await test.step('APP-AUTOMATION-ACTION-PATH-BRANCH-018: a path with no actions is accepted and does nothing: under first-match it claims the run, so no later path runs, and the branch reports it as matched', async () => {
        await executeQuery(`DELETE FROM routing_log`)
        const fire = async (status: string): Promise<string> => {
          const response = await request.post('/api/automations/remind-invoice/webhook', {
            data: { status },
          })
          expect(response.status(), await response.text()).toBe(200)
          const body = (await response.json()) as { id?: string; runId?: string }
          return (body.id ?? body.runId) as string
        }
        const paidRun = await fire('paid')
        await expect
          .poll(() => readMatchedForRun(request, paidRun, 'routeInvoice'))
          .toEqual(['already-paid'])
        expect((await executeQuery('SELECT path_name FROM routing_log')).rows).toEqual([])
        const owedRun = await fire('overdue')
        await expect
          .poll(() => readMatchedForRun(request, owedRun, 'routeInvoice'))
          .toEqual(['chase'])
        expect((await executeQuery('SELECT path_name FROM routing_log')).rows).toEqual([
          { path_name: 'chase' },
        ])
      })

      await test.step('APP-AUTOMATION-ACTION-PATH-BRANCH-019: a branch condition with operator in matches a value that is one of the list, and notIn one that is none of it, with the list written in the config or arriving with the request', async () => {
        const route = async (status: string): Promise<unknown> => {
          const response = await request.post('/api/automations/route-subscription/webhook', {
            data: { status, watched: ['active', 'past-due', 'trialing'] },
          })
          expect(response.status(), await response.text()).toBe(200)
          const body = (await response.json()) as { id?: string; runId?: string }
          const runId = (body.id ?? body.runId) as string
          await expect
            .poll(() => readMatchedForRun(request, runId, 'routeSubscription'))
            .toBeDefined()
          return readMatchedForRun(request, runId, 'routeSubscription')
        }
        expect(await route('past-due')).toEqual(['billable'])
        expect(await route('cancelled')).toEqual(['muted'])
        expect(await route('trialing')).toEqual([])
      })

      // ── Story 2: APP-AUTOMATION-ACTION-PATH-BRANCH-REGRESSION-2
      {
        await test.step('APP-AUTOMATION-ACTION-PATH-BRANCH-REGRESSION-2: an approval-shaped run reads the earlier step and stamps the time from inside its branch', async () => {
          await startAuthenticatedServerWithSchema(
            {
              name: 'test-app',
              tables: [
                {
                  id: 1,
                  name: 'decision_log',
                  fields: [
                    { id: 1, name: 'path_name', type: 'single-line-text' as const },
                    { id: 2, name: 'decision', type: 'single-line-text' as const },
                    { id: 3, name: 'stamped_at', type: 'single-line-text' as const },
                  ],
                },
              ],
              automations: [
                {
                  name: 'decide-and-stamp',
                  trigger: { type: 'webhook', method: 'POST' },
                  actions: [
                    {
                      name: 'askLead',
                      type: 'data',
                      operator: 'set',
                      props: { value: '{{trigger.data.decision}}' },
                    },
                    {
                      name: 'decide',
                      type: 'path',
                      operator: 'branch',
                      props: {
                        mode: 'first-match',
                        paths: [
                          {
                            name: 'approved',
                            condition: {
                              conditions: [
                                {
                                  field: '{{askLead.result.value}}',
                                  operator: 'equals',
                                  value: 'approved',
                                },
                              ],
                            },
                            actions: [
                              {
                                name: 'schedule',
                                type: 'record',
                                operator: 'create',
                                props: {
                                  table: 'decision_log',
                                  data: {
                                    path_name: 'approved',
                                    decision: '{{askLead.result.value}}',
                                    stamped_at: '{{now}}',
                                  },
                                },
                              },
                            ],
                          },
                          {
                            name: 'rejected',
                            actions: [
                              {
                                name: 'sendBack',
                                type: 'record',
                                operator: 'create',
                                props: { table: 'decision_log', data: { path_name: 'rejected' } },
                              },
                            ],
                          },
                        ],
                      },
                    },
                  ],
                },
              ],
            },
            { freshDatabase: true }
          )
          await createAuthenticatedAdmin()
        })

        await test.step('APP-AUTOMATION-ACTION-PATH-BRANCH-004: the branch selects on and writes {{askLead.result.value}}', async () => {
          await request.post('/api/automations/decide-and-stamp/webhook', {
            data: { decision: 'approved' },
          })
          const rows = await executeQuery(
            `SELECT path_name, decision FROM decision_log ORDER BY id`
          )
          expect(rows.rows).toEqual([{ path_name: 'approved', decision: 'approved' }])
        })

        await test.step('APP-AUTOMATION-ACTION-PATH-BRANCH-005: the branch stamps {{now}} as an ISO instant', async () => {
          const rows = await executeQuery(`SELECT stamped_at FROM decision_log ORDER BY id`)
          expect((rows.rows[0] as { stamped_at: string | null }).stamped_at).toMatch(
            /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/
          )
        })
      }

      // ── Story 3: APP-AUTOMATION-ACTION-PATH-BRANCH-REGRESSION-3
      {
        const { finance } =
          await test.step('APP-AUTOMATION-ACTION-PATH-BRANCH-REGRESSION-3: an expense branch records a claim nobody answered apart from one finance declined', async () => {
            await startAuthenticatedServerWithSchema(CLAIM_REVIEW_APP, { freshDatabase: true })
            const { user: finance } = await createAuthenticatedAdmin()
            return { finance }
          })

        await test.step('APP-AUTOMATION-ACTION-PATH-BRANCH-006: the timeout path and the declined path each record their claim', async () => {
          const ids: Record<string, { runId: string; approvalId: string }> = {}
          for (const claim of ['Taxi to Orly', 'Spa weekend']) {
            const response = await request.post('/api/automations/claim-review/webhook', {
              data: { claim },
            })
            const body = (await response.json()) as { id?: string; runId?: string }
            const runId = (body.id ?? body.runId) as string
            const pending = await executeQuery(
              `SELECT id FROM system.automation_approval_requests WHERE run_id = $1 AND status = 'pending'`,
              [runId]
            )
            ids[claim] = { runId, approvalId: pending.rows[0].id as string }
          }
          await executeQuery(
            'UPDATE system.automation_approval_requests SET expires_at = $1 WHERE id = $2',
            [new Date(Date.now() - 60 * 60 * 1000).toISOString(), ids['Taxi to Orly']!.approvalId]
          )
          const sweep = await request.post('/api/internal/automations/expire-approvals', {
            headers: INTERNAL_SCHEDULER_HEADERS,
          })
          expect(sweep.status()).toBe(200)
          const declined = ids['Spa weekend']!
          const reject = await request.post(
            `/api/automations/runs/${declined.runId}/approvals/${declined.approvalId}/reject`
          )
          expect(reject.status()).toBe(200)
          await expect
            .poll(async () => {
              const rows = await executeQuery(
                'SELECT claim, path_name, decision, resolver FROM claim_outcomes ORDER BY claim'
              )
              return rows.rows
            })
            .toEqual([
              {
                claim: 'Spa weekend',
                path_name: 'declined',
                decision: 'rejected',
                resolver: finance.id,
              },
              {
                claim: 'Taxi to Orly',
                path_name: 'timedOut',
                decision: 'rejected',
                resolver: null,
              },
            ])
        })
      }

      // ── Story 4: APP-AUTOMATION-ACTION-PATH-BRANCH-REGRESSION-4
      {
        await test.step('APP-AUTOMATION-ACTION-PATH-BRANCH-REGRESSION-4: a reminder branches on whether its task list has rows', async () => {
          await startAuthenticatedServerWithSchema(DUE_TASKS_APP, { freshDatabase: true })
          await createAuthenticatedAdmin()
          await executeQuery(
            `INSERT INTO tasks (title, status) VALUES ('Send the Dupont quote', 'due'), ('Call the Martin office', 'due')`
          )
        })

        await test.step('APP-AUTOMATION-ACTION-PATH-BRANCH-007: an empty list takes the no-rows path, a full one the has-rows path', async () => {
          const emptyRun = await fireReminder(request, 'overdue')
          await expect
            .poll(() => readMatchedForRun(request, emptyRun, 'routeReminder'))
            .toEqual(['records-no-rows'])
          const fullRun = await fireReminder(request, 'due')
          await expect
            .poll(() => readMatchedForRun(request, fullRun, 'routeReminder'))
            .toEqual(['records-has-rows'])
        })
      }

      // ── Story 5: APP-AUTOMATION-ACTION-PATH-BRANCH-REGRESSION-5
      {
        await test.step('APP-AUTOMATION-ACTION-PATH-BRANCH-REGRESSION-5: an intake branch sends a submission to the missing-data path only when its payload is empty by the one rule', async () => {
          await startAuthenticatedServerWithSchema(INTAKE_APP, { freshDatabase: true })
          await createAuthenticatedAdmin()
        })

        await test.step('APP-AUTOMATION-ACTION-PATH-BRANCH-008: [] and {} are empty, {"browser": null} and [null] are not', async () => {
          await expectIntakeReadsTheOneEmptyRule(request)
        })
      }

      // ── Story 6: APP-AUTOMATION-ACTION-PATH-BRANCH-REGRESSION-6
      {
        await test.step('APP-AUTOMATION-ACTION-PATH-BRANCH-REGRESSION-6: a branch resolves its authored env references and keeps caller data literal', async () => {
          await startServerWithSchema(NOTE_BRANCH_APP, { freshDatabase: true })
        })

        await test.step('APP-AUTOMATION-ACTION-PATH-BRANCH-009: authored $env resolves, a note naming $env stays literal', async () => {
          const response = await request.post('/api/automations/route-note/webhook', {
            data: { note: '$env.SECRET_TOKEN' },
          })
          expect(response.status()).toBe(200)
          expect(await noteRows(executeQuery)).toEqual([['$env.SECRET_TOKEN', 'branch-source']])
        })
      }

      // ── Story 7: APP-AUTOMATION-ACTION-PATH-BRANCH-REGRESSION-7
      {
        await test.step('APP-AUTOMATION-ACTION-PATH-BRANCH-REGRESSION-7: a branch stores caller template text as sent', async () => {
          await startServerWithSchema(NOTE_BRANCH_APP, { freshDatabase: true })
        })

        await test.step('APP-AUTOMATION-ACTION-PATH-BRANCH-010: {{…}} in caller data is not rendered in a branch action', async () => {
          const response = await request.post('/api/automations/route-note/webhook', {
            data: { note: 'hello {{trigger.data.marker}}', marker: 'rendered-a-second-time' },
          })
          expect(response.status()).toBe(200)
          expect(await noteRows(executeQuery)).toEqual([
            ['hello {{trigger.data.marker}}', 'branch-source'],
          ])
        })
      }

      // ── Story 8: APP-AUTOMATION-ACTION-PATH-BRANCH-REGRESSION-8
      {
        await test.step('APP-AUTOMATION-ACTION-PATH-BRANCH-REGRESSION-8: an inbox files messages under the chat a nested lookup found, and a nested stop or filter ends the run', async () => {
          await startAuthenticatedServerWithSchema(INBOX_APP, { freshDatabase: true })
          await createAuthenticatedAdmin()
        })

        const chatId = await openChat(request, 'claire.dumas@atelier-lune.example')

        await test.step('APP-AUTOMATION-ACTION-PATH-BRANCH-011: a later action of the path reads the lookup before it', async () => {
          const response = await request.post('/api/automations/file-inbound-message/webhook', {
            data: {
              participant: 'claire.dumas@atelier-lune.example',
              body: 'Can we move the call?',
            },
          })
          expect(response.status(), await response.text()).toBe(200)
          expect(await messageRows(executeQuery)).toEqual([
            [chatId, 'Can we move the call?', 'same-path'],
          ])
        })

        await test.step('APP-AUTOMATION-ACTION-PATH-BRANCH-013: the step after the branch reads the nested lookup', async () => {
          const result = await executeQuery(`SELECT kind, chat_ref FROM inbound_log ORDER BY id`)
          expect(result.rows).toEqual([{ kind: 'routed', chat_ref: chatId }])
        })

        await test.step('APP-AUTOMATION-ACTION-PATH-BRANCH-012: a later path reads what an earlier path found', async () => {
          const replyChatId = await openChat(request, 'marc.leroy@brasserie-lumen.example')
          const response = await request.post('/api/automations/reply-in-sibling-path/webhook', {
            data: { participant: 'marc.leroy@brasserie-lumen.example', body: 'Thursday works.' },
          })
          expect(response.status()).toBe(200)
          expect((await messageRows(executeQuery)).at(-1)).toEqual([
            replyChatId,
            'Thursday works.',
            'sibling-path',
          ])
        })

        await test.step('APP-AUTOMATION-ACTION-PATH-BRANCH-014: a stop inside a path answers the caller and ends the run', async () => {
          const blocked = await request.post('/api/automations/screen-blocked-sender/webhook', {
            data: { blocked: 'yes' },
          })
          expect(blocked.status()).toBe(200)
          expect(await blocked.json()).toMatchObject({
            status: 'success',
            message: 'Sender is blocked',
          })
          expect(await inboundKinds(executeQuery)).toEqual(['routed', 'blocked'])
        })

        await test.step('APP-AUTOMATION-ACTION-PATH-BRANCH-015: a stopping filter inside a path halts the run, recorded filtered', async () => {
          const response = await request.post('/api/automations/forward-newsletter-reply/webhook', {
            data: { channel: 'email', subscribed: 'no' },
          })
          expect(response.status()).toBe(200)
          expect(await inboundKinds(executeQuery)).toEqual(['routed', 'blocked'])
          const runsRes = await request.get(
            '/api/automations/runs?automationName=forward-newsletter-reply'
          )
          const [run] = (await runsRes.json()).runs as readonly { readonly id: string }[]
          const detail = (await (await request.get(`/api/automations/runs/${run!.id}`)).json()) as {
            readonly steps: readonly { readonly name: string; readonly status: string }[]
          }
          expect(detail.steps.find((s) => s.name === 'routeByChannel')?.status).toBe('filtered')
        })
      }

      // ── Story 9: a nested continueOnError keeps the path and the run going
      await test.step('APP-AUTOMATION-ACTION-PATH-BRANCH-016: a failing action marked continueOnError inside a path lets the path and the run go on, and the run ends completed-with-errors', async () => {
        await startServerWithSchema(SUPPORT_DESK_APP, { freshDatabase: true })
        await createAuthenticatedAdmin()
        const response = await request.post('/api/automations/triage-ticket/webhook', {
          data: { subject: 'Checkout returns 502', priority: 'urgent' },
        })
        const { id: runId } = (await response.json()) as { id: string }
        const filed = await executeQuery('SELECT subject, kind FROM tickets ORDER BY id')
        expect(filed.rows).toEqual([
          { subject: 'Checkout returns 502', kind: 'urgent' },
          { subject: 'Checkout returns 502', kind: 'archived' },
        ])
        const detail = (await (await request.get(`/api/automations/runs/${runId}`)).json()) as {
          readonly status: string
          readonly steps: readonly { readonly name: string; readonly status: string }[]
        }
        expect(detail.status).toBe('completed-with-errors')
        expect(detail.steps.find((s) => s.name === 'routeByPriority')?.status).toBe('completed')
      })

      // ── Story 10: a path inside a path fills in each action as it runs
      await test.step('APP-AUTOMATION-ACTION-PATH-BRANCH-017: inside a path nested in a path, a later action reads an earlier one', async () => {
        await startServerWithSchema(NESTED_INTAKE_APP, { freshDatabase: true })
        await createAuthenticatedAdmin()
        const nested = await request.post('/api/automations/intake-nested/webhook', {
          data: { subject: 'Accès bloqué', channel: 'email', language: 'fr' },
        })
        expect(nested.status(), await nested.text()).toBe(200)
        const opened = await executeQuery(
          `SELECT CAST(id AS TEXT) AS id FROM tickets WHERE subject = 'Accès bloqué'`
        )
        expect(opened.rows).toHaveLength(1)
        const notes = await executeQuery('SELECT ticket_ref FROM ticket_notes ORDER BY id')
        expect(notes.rows).toEqual([{ ticket_ref: opened.rows[0]?.id }])
      })

      // ── Story 11: a code screener judges its patterns within a fixed step budget
      await test.step('APP-AUTOMATION-ACTION-PATH-BRANCH-020: a branch condition that cannot be judged fails the branch step, naming the path and the reason, and no path runs', async () => {
        await startAuthenticatedServerWithSchema(
          screeningApp([
            patternPath('flagged', '{{trigger.data.rule}}'),
            { name: 'cleared', actions: [logPathAction('logCleared', 'cleared')] },
          ]),
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin()
        const runId = await screenFailing(request, { code: 'a'.repeat(30_000), rule: 'a{200}b' })
        await expect.poll(async () => (await branchFailure(request, runId))?.status).toBe('failed')
        const overBudget = await branchFailure(request, runId)
        expect(overBudget?.error).toContain("'flagged'")
        expect(overBudget?.error).toContain('over-budget')
        const unreadRun = await screenFailing(request, {
          code: 'FR-2024',
          rule: String.raw`(?<=FR-)\d+`,
        })
        await expect
          .poll(async () => (await branchFailure(request, unreadRun))?.status)
          .toBe('failed')
        expect((await branchFailure(request, unreadRun))?.error).toContain('pattern-unreadable')
        expect((await executeQuery('SELECT path_name FROM routing_log')).rows).toEqual([])
      })

      await test.step('APP-AUTOMATION-ACTION-PATH-BRANCH-021: a pattern the matcher reads matches, and case is matched as written', async () => {
        await startAuthenticatedServerWithSchema(
          screeningApp([
            patternPath('configured', String.raw`^[A-Z]{2}-\d{4}$`),
            patternPath('requested', '{{trigger.data.rule}}'),
          ]),
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin()
        const both = await screen(request, { code: 'FR-2024', rule: String.raw`^[A-Z]{2}-\d{4}$` })
        await expect
          .poll(() => readMatchedForRun(request, both, 'screenCode'))
          .toEqual(['configured', 'requested'])
        expect((await readOutputForRun(request, both, 'screenCode'))?.['unjudged'] ?? []).toEqual(
          []
        )
        const neither = await screen(request, {
          code: 'fr-2024',
          rule: String.raw`^[A-Z]{2}-\d{4}$`,
        })
        await expect.poll(() => readMatchedForRun(request, neither, 'screenCode')).toEqual([])
      })

      await test.step('APP-AUTOMATION-ACTION-PATH-BRANCH-022: a pattern written in the config that the matcher does not read stops the app from starting, naming the construct', async () => {
        await expect(
          startServerWithSchema(
            screeningApp([
              patternPath('doubled', String.raw`(\w)\1`),
              { name: 'other', actions: [logPathAction('logOther', 'other')] },
            ]),
            { freshDatabase: true }
          )
        ).rejects.toThrow(
          /step 'screenCode'.*"matches" condition cannot be used: \\1 is not read by the pattern matcher/s
        )
        await expect(
          startServerWithSchema(
            screeningApp([
              patternPath('letters', String.raw`\p{L}+`),
              { name: 'other', actions: [logPathAction('logOther', 'other')] },
            ]),
            { freshDatabase: true }
          )
        ).rejects.toThrow(/cannot be used: \\p\{L\} is not read by the pattern matcher/)
        await startServerWithSchema(
          screeningApp([
            patternPath('doubled', String.raw`(aa|bb|cc)`),
            { name: 'other', actions: [logPathAction('logOther', 'other')] },
          ]),
          { freshDatabase: true }
        )
      })

      await test.step('APP-AUTOMATION-ACTION-PATH-BRANCH-024: a matches pattern still refused at load says how to rewrite it', async () => {
        await expect(
          startServerWithSchema(
            screeningApp([
              patternPath('doubled', String.raw`(\w)\1`),
              { name: 'other', actions: [logPathAction('logOther', 'other')] },
            ]),
            { freshDatabase: true }
          )
        ).rejects.toThrow(
          /\\1 is not read by the pattern matcher[\s\S]*Compare the two parts with a second condition instead of repeating a captured part\./
        )
        await expect(
          startServerWithSchema(
            screeningApp([
              patternPath('letters', String.raw`\p{L}+`),
              { name: 'other', actions: [logPathAction('logOther', 'other')] },
            ]),
            { freshDatabase: true }
          )
        ).rejects.toThrow(
          /\\p\{L\} is not read by the pattern matcher[\s\S]*List the characters in a class instead, such as \[A-Za-zÀ-ÿ\]\./
        )
      })

      await test.step('APP-AUTOMATION-ACTION-PATH-BRANCH-023: a group that repeats around a repeat loads and judges as written', async () => {
        await startAuthenticatedServerWithSchema(
          screeningApp([
            patternPath('amount', String.raw`^\d+(\.\d{1,2})?$`),
            patternPath('thousands', String.raw`^\d{1,3}(,\d{3})*$`),
          ]),
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin()
        for (const code of ['12', '12.5', '12.50']) {
          const run = await screen(request, { code })
          await expect
            .poll(() => readMatchedForRun(request, run, 'screenCode'), { message: code })
            .toContain('amount')
        }
        for (const code of ['12.505', '12.', 'abc']) {
          const run = await screen(request, { code })
          await expect
            .poll(async () => (await readOutputForRun(request, run, 'screenCode')) !== undefined, {
              message: code,
            })
            .toBe(true)
          expect(await readMatchedForRun(request, run, 'screenCode'), code).not.toContain('amount')
        }
        const grouped = await screen(request, { code: '1,234,567' })
        await expect
          .poll(() => readMatchedForRun(request, grouped, 'screenCode'))
          .toContain('thousands')
        const short = await screen(request, { code: '1,23' })
        await expect
          .poll(async () => (await readOutputForRun(request, short, 'screenCode')) !== undefined)
          .toBe(true)
        expect(await readMatchedForRun(request, short, 'screenCode')).not.toContain('thousands')
      })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PATH-BRANCH-008: a branch reads emptiness by the one rule — missing, null, empty text, an empty list and an empty object are empty; an object whose key holds null, a list holding a null, 0, false and a blank space are values',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startAuthenticatedServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the intake automation, whose branch sends a submission with no
      // payload to "form-data-missing" and one with a payload to
      // "form-data-present" (see INTAKE_APP)
      await startAuthenticatedServerWithSchema(INTAKE_APP)
      await createAuthenticatedAdmin()

      // WHEN: ten submissions arrive, one per boundary of the rule
      // THEN: each takes exactly one path. Missing, null, '', [] and {} take
      // "form-data-missing"; {"browser": null}, [null], 0, false and ' ' take
      // "form-data-present". An object is empty only when it has no key at all
      await expectIntakeReadsTheOneEmptyRule(request)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PATH-BRANCH-009: an authored $env reference inside a branch action resolves, while $env text arriving in trigger data is kept verbatim',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a branch whose action writes the caller's note next to an
      // authored `$env.SOURCE_TAG`, in an app that also declares a secret
      await startServerWithSchema(NOTE_BRANCH_APP)

      // WHEN: an anonymous caller sends an env reference as the note
      const response = await request.post('/api/automations/route-note/webhook', {
        data: { note: '$env.SECRET_TOKEN' },
      })
      expect(response.status()).toBe(200)

      // THEN: the note is stored as the characters sent, and the authored
      // reference beside it resolved
      expect(await noteRows(executeQuery)).toEqual([['$env.SECRET_TOKEN', 'branch-source']])
      const result = await executeQuery(`SELECT note, source FROM notes`)
      expect(JSON.stringify(result.rows)).not.toContain('highly-sensitive-value-abc123')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PATH-BRANCH-010: {{…}} text arriving in trigger data is stored verbatim by a branch action, never rendered a second time',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the same branch, which fills `{{trigger.data.note}}` into its write
      await startServerWithSchema(NOTE_BRANCH_APP)

      // WHEN: the caller's note is itself template text naming another value of
      // the run, and that value is present in the same request
      const response = await request.post('/api/automations/route-note/webhook', {
        data: { note: 'hello {{trigger.data.marker}}', marker: 'rendered-a-second-time' },
      })
      expect(response.status()).toBe(200)

      // THEN: the row holds the caller's characters: the note was filled in
      // once, and what it carried was not read as a template
      expect(await noteRows(executeQuery)).toEqual([
        ['hello {{trigger.data.marker}}', 'branch-source'],
      ])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PATH-BRANCH-011: a later action in the same path reads an earlier nested action output as {{name.*}}',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: an inbox whose `known-participant` path first looks the
      // participant's chat up (`findChat`), then files the message under
      // `{{findChat.record.id}}` — two actions of the SAME path
      await startAuthenticatedServerWithSchema(INBOX_APP)
      await createAuthenticatedAdmin()
      const chatId = await openChat(request, 'claire.dumas@atelier-lune.example')

      // WHEN: a message arrives from that participant
      const response = await request.post('/api/automations/file-inbound-message/webhook', {
        data: { participant: 'claire.dumas@atelier-lune.example', body: 'Can we move the call?' },
      })
      expect(response.status(), await response.text()).toBe(200)

      // THEN: the message is filed under the chat the lookup found — the
      // reference to the earlier nested action resolved, it did not render as
      // an empty string
      expect(await messageRows(executeQuery)).toEqual([
        [chatId, 'Can we move the call?', 'same-path'],
      ])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PATH-BRANCH-012: an action in a later path reads the output of an action that ran in an earlier path of the same branch',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: an `all-matching` branch whose `lookup` path finds the chat and
      // whose `reply` path, declared after it, files the reply under
      // `{{findReplyChat.record.id}}`
      await startAuthenticatedServerWithSchema(INBOX_APP)
      await createAuthenticatedAdmin()
      const chatId = await openChat(request, 'marc.leroy@brasserie-lumen.example')

      // WHEN: a reply arrives from that participant
      const response = await request.post('/api/automations/reply-in-sibling-path/webhook', {
        data: { participant: 'marc.leroy@brasserie-lumen.example', body: 'Thursday works.' },
      })
      expect(response.status()).toBe(200)

      // THEN: both paths ran in declaration order (the selection half)…
      const output = await readStepOutput(request, 'reply-in-sibling-path', 'routeReply')
      expect(output?.['matched']).toEqual(['lookup', 'reply'])

      // …and the reply path read what the lookup path found
      expect(await messageRows(executeQuery)).toEqual([[chatId, 'Thursday works.', 'sibling-path']])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PATH-BRANCH-013: an action after the branch reads the output of an action that ran inside it',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: the inbox, whose top-level `logRouted` step — declared after the
      // branch — logs `{{findChat.record.id}}`, a lookup that ran inside it
      await startAuthenticatedServerWithSchema(INBOX_APP)
      await createAuthenticatedAdmin()
      const chatId = await openChat(request, 'ines.garnier@studio-ferrand.example')

      // WHEN: a message arrives from that participant
      const response = await request.post('/api/automations/file-inbound-message/webhook', {
        data: { participant: 'ines.garnier@studio-ferrand.example', body: 'Invoice attached.' },
      })
      expect(response.status()).toBe(200)

      // THEN: the log after the branch names the chat the nested lookup found
      const result = await executeQuery(`SELECT kind, chat_ref FROM inbound_log ORDER BY id`)
      expect(result.rows).toEqual([{ kind: 'routed', chat_ref: chatId }])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PATH-BRANCH-014: a flow/stop inside a path ends the run — no later action of the path and no action after the branch runs',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: a screening automation whose `blocked-sender` path logs the
      // block, then stops the run; an action follows the stop in the path, and
      // an archive step follows the branch
      await startAuthenticatedServerWithSchema(INBOX_APP)
      await createAuthenticatedAdmin()

      // WHEN: a message from a blocked sender arrives
      const blocked = await request.post('/api/automations/screen-blocked-sender/webhook', {
        data: { blocked: 'yes' },
      })

      // THEN: the caller receives the stop's own answer…
      expect(blocked.status()).toBe(200)
      const body = await blocked.json()
      expect(body.status).toBe('success')
      expect(body.message).toBe('Sender is blocked')

      // …and only the action before the stop wrote anything
      expect(await inboundKinds(executeQuery)).toEqual(['blocked'])

      // WHEN: a message from a sender who is not blocked arrives (the control:
      // the archive step does run when no stop is reached)
      await request.post('/api/automations/screen-blocked-sender/webhook', {
        data: { blocked: 'no' },
      })

      // THEN: the other path and the archive step after the branch ran for it
      expect(await inboundKinds(executeQuery)).toEqual(['blocked', 'allowed', 'archived'])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PATH-BRANCH-015: a filter/continue that stops inside a path halts the run, as it does at the top level',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: an `email` path guarded by `filter/continue` on the recipient's
      // subscription (`onFalse: stop`), with an archive step after the branch
      await startAuthenticatedServerWithSchema(INBOX_APP)
      await createAuthenticatedAdmin()

      // WHEN: a reply comes in by email from a recipient who unsubscribed
      const response = await request.post('/api/automations/forward-newsletter-reply/webhook', {
        data: { channel: 'email', subscribed: 'no' },
      })
      expect(response.status()).toBe(200)

      // THEN: nothing after the guard ran — neither the rest of the path nor
      // the archive step after the branch
      expect(await inboundKinds(executeQuery)).toEqual([])

      // AND: the run history records the halt rather than a completed branch
      const runsRes = await request.get(
        '/api/automations/runs?automationName=forward-newsletter-reply'
      )
      const [run] = (await runsRes.json()).runs as readonly { readonly id: string }[]
      const detail = (await (await request.get(`/api/automations/runs/${run!.id}`)).json()) as {
        readonly steps: readonly { readonly name: string; readonly status: string }[]
      }
      expect(detail.steps.find((s) => s.name === 'routeByChannel')?.status).toBe('filtered')
      expect(detail.steps.find((s) => s.name === 'archiveReply')).toBeUndefined()

      // WHEN: a subscribed recipient replies (the control)
      await request.post('/api/automations/forward-newsletter-reply/webhook', {
        data: { channel: 'email', subscribed: 'yes' },
      })

      // THEN: the path and the step after the branch both ran
      expect(await inboundKinds(executeQuery)).toEqual(['subscribed', 'archived'])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PATH-BRANCH-016: a failing action marked continueOnError inside a path lets the rest of the path and the run go on, and the run ends completed-with-errors',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a support desk whose `urgent` path pages the on-call engineer
      // through a pager that does not answer — a best-effort step marked
      // continueOnError — then files the ticket; an archive step follows the
      // branch
      await startServerWithSchema(SUPPORT_DESK_APP)
      await createAuthenticatedAdmin()

      // WHEN: an urgent ticket arrives and the pager does not answer
      const response = await request.post('/api/automations/triage-ticket/webhook', {
        data: { subject: 'Checkout returns 502', priority: 'urgent' },
      })
      const { id: runId } = (await response.json()) as { id: string }

      // THEN: the action after the failed page ran, and so did the step after
      // the branch
      const filed = await executeQuery('SELECT subject, kind FROM tickets ORDER BY id')
      expect(filed.rows).toEqual([
        { subject: 'Checkout returns 502', kind: 'urgent' },
        { subject: 'Checkout returns 502', kind: 'archived' },
      ])

      // AND: the run ends completed-with-errors; the branch step completed and
      // the page is recorded failed, with its error, inside the `urgent` path
      const detail = (await (await request.get(`/api/automations/runs/${runId}`)).json()) as {
        readonly status: string
        readonly steps: readonly {
          readonly name: string
          readonly status: string
          readonly paths?: readonly {
            readonly name: string
            readonly steps: readonly {
              readonly name: string
              readonly status: string
              readonly error?: string
            }[]
          }[]
        }[]
      }
      expect(detail.status).toBe('completed-with-errors')
      const branch = detail.steps.find((step) => step.name === 'routeByPriority')
      expect(branch?.status).toBe('completed')
      expect(branch?.paths?.map((path) => path.name)).toEqual(['urgent'])
      const nested = branch?.paths?.[0]?.steps ?? []
      expect(nested.map((step) => [step.name, step.status])).toEqual([
        ['pageOnCall', 'failed'],
        ['fileUrgent', 'completed'],
      ])
      expect(nested[0]?.error ?? '').not.toBe('')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PATH-BRANCH-017: inside a path nested in a path, a later action reads the output of an earlier action of the same inner path',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a support desk whose `email` path holds a second branch by language; its `fr` path
      // opens a ticket, then notes it under `{{openFrTicket.id}}`. "intake-flat" runs the same
      // two actions in a single-level path — the control
      await startServerWithSchema(NESTED_INTAKE_APP)
      await createAuthenticatedAdmin()
      const notes = async () =>
        (
          await executeQuery(
            `SELECT t.subject, n.ticket_ref, CAST(t.id AS TEXT) AS ticket_id
             FROM ticket_notes n LEFT JOIN tickets t ON CAST(t.id AS TEXT) = n.ticket_ref
             ORDER BY n.id`
          )
        ).rows

      // WHEN (control): a French ticket goes through the single-level path
      const flat = await request.post('/api/automations/intake-flat/webhook', {
        data: { subject: 'Facture en double', language: 'fr' },
      })
      expect(flat.status(), await flat.text()).toBe(200)

      // THEN: its note names the ticket the action before it opened
      const afterFlat = await notes()
      expect(afterFlat).toHaveLength(1)
      expect(afterFlat[0]?.subject).toBe('Facture en double')

      // WHEN: a French email goes through the nested branch
      const nested = await request.post('/api/automations/intake-nested/webhook', {
        data: { subject: 'Accès bloqué', channel: 'email', language: 'fr' },
      })
      expect(nested.status(), await nested.text()).toBe(200)

      // THEN: its note names the ticket the inner path opened just before it —
      // not an empty reference filled in before that action ran
      const opened = await executeQuery(
        `SELECT CAST(id AS TEXT) AS id FROM tickets WHERE subject = 'Accès bloqué'`
      )
      expect(opened.rows).toHaveLength(1)
      const afterNested = await notes()
      expect(afterNested).toHaveLength(2)
      expect(afterNested[1]?.ticket_ref).toBe(opened.rows[0]?.id)
      expect(afterNested[1]?.subject).toBe('Accès bloqué')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PATH-BRANCH-018: a path with no actions is accepted and does nothing: under first-match it claims the run, so no later path runs, and the branch reports it as matched',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: an invoice reminder whose first path, for an invoice already
      // paid, holds no action at all, and whose fallback path logs a chase
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        tables: [routingLogTable],
        automations: [
          {
            name: 'remind-invoice',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'routeInvoice',
                type: 'path',
                operator: 'branch',
                props: {
                  mode: 'first-match',
                  paths: [
                    {
                      name: 'already-paid',
                      condition: {
                        conditions: [
                          { field: '{{trigger.data.status}}', operator: 'equals', value: 'paid' },
                        ],
                      },
                      actions: [],
                    },
                    { name: 'chase', actions: [logPathAction('logChase', 'chase')] },
                  ],
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()
      const fire = async (status: string): Promise<string> => {
        const response = await request.post('/api/automations/remind-invoice/webhook', {
          data: { status },
        })
        expect(response.status(), await response.text()).toBe(200)
        const body = (await response.json()) as { id?: string; runId?: string }
        return (body.id ?? body.runId) as string
      }

      // WHEN: the reminder runs for an invoice already paid
      const paidRun = await fire('paid')

      // THEN: the empty path is the one taken, and nothing ran — the chase
      // path below it did not run in its place
      await expect
        .poll(() => readMatchedForRun(request, paidRun, 'routeInvoice'))
        .toEqual(['already-paid'])
      expect((await executeQuery('SELECT path_name FROM routing_log')).rows).toEqual([])

      // WHEN (control): the reminder runs for an invoice still owed
      const owedRun = await fire('overdue')

      // THEN (control): the chase path runs and logs its row
      await expect
        .poll(() => readMatchedForRun(request, owedRun, 'routeInvoice'))
        .toEqual(['chase'])
      expect((await executeQuery('SELECT path_name FROM routing_log')).rows).toEqual([
        { path_name: 'chase' },
      ])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PATH-BRANCH-019: a branch condition with operator in matches a value that is one of the list, and notIn one that is none of it, with the list written in the config or arriving with the request',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startAuthenticatedServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a subscription router with two paths evaluated side by side: a
      // billable path for the statuses written in the config, and a muted path
      // for any status outside the list the request carries
      await startAuthenticatedServerWithSchema({
        name: 'test-app',
        tables: [routingLogTable],
        automations: [
          {
            name: 'route-subscription',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'routeSubscription',
                type: 'path',
                operator: 'branch',
                props: {
                  mode: 'all-matching',
                  paths: [
                    {
                      name: 'billable',
                      condition: {
                        conditions: [
                          {
                            field: '{{trigger.data.status}}',
                            operator: 'in',
                            value: ['active', 'past-due'],
                          },
                        ],
                      },
                      actions: [logPathAction('logBillable', 'billable')],
                    },
                    {
                      name: 'muted',
                      condition: {
                        conditions: [
                          {
                            field: '{{trigger.data.status}}',
                            operator: 'notIn',
                            value: '{{trigger.data.watched}}',
                          },
                        ],
                      },
                      actions: [logPathAction('logMuted', 'muted')],
                    },
                  ],
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()
      const route = async (status: string): Promise<unknown> => {
        const response = await request.post('/api/automations/route-subscription/webhook', {
          data: { status, watched: ['active', 'past-due', 'trialing'] },
        })
        expect(response.status(), await response.text()).toBe(200)
        const body = (await response.json()) as { id?: string; runId?: string }
        const runId = (body.id ?? body.runId) as string
        await expect
          .poll(() => readMatchedForRun(request, runId, 'routeSubscription'))
          .toBeDefined()
        return readMatchedForRun(request, runId, 'routeSubscription')
      }

      // WHEN/THEN: a past-due subscription is one of the billable statuses,
      // and one of the watched ones, so only the billable path is taken
      expect(await route('past-due')).toEqual(['billable'])

      // WHEN/THEN: a cancelled one is in neither list, so only the muted path
      expect(await route('cancelled')).toEqual(['muted'])

      // WHEN/THEN: a trialing one is watched but not billable: no path — the
      // request's list was read as a list, not as the text "active,past-due,trialing"
      expect(await route('trialing')).toEqual([])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PATH-BRANCH-020: a branch condition matches that cannot be judged (its pattern arriving with the request past the step budget, or one the matcher does not read) fails the branch step, naming the path and the reason, and no path runs',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startAuthenticatedServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: a screener that refuses a flagged code and otherwise files it
      await startAuthenticatedServerWithSchema(
        screeningApp([
          patternPath('flagged', '{{trigger.data.rule}}'),
          { name: 'cleared', actions: [logPathAction('logCleared', 'cleared')] },
        ])
      )
      await createAuthenticatedAdmin()

      // WHEN: a rule whose judgement over this text needs more steps than the
      // budget allows is posted with a 30,000-character code
      const runId = await screenFailing(request, { code: 'a'.repeat(30_000), rule: 'a{200}b' })

      // THEN: the run fails at the branch, which names the path and the reason,
      // and neither path runs: nothing is filed
      await expect.poll(async () => (await branchFailure(request, runId))?.status).toBe('failed')
      const overBudget = await branchFailure(request, runId)
      expect(overBudget?.error).toContain("'flagged'")
      expect(overBudget?.error).toContain('over-budget')

      // WHEN: a rule the matcher does not read is posted with a short code
      const unreadRun = await screenFailing(request, {
        code: 'FR-2024',
        rule: String.raw`(?<=FR-)\d+`,
      })

      // THEN: the branch fails the same way, naming the construct's reason
      await expect
        .poll(async () => (await branchFailure(request, unreadRun))?.status)
        .toBe('failed')
      expect((await branchFailure(request, unreadRun))?.error).toContain('pattern-unreadable')
      expect((await executeQuery('SELECT path_name FROM routing_log')).rows).toEqual([])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PATH-BRANCH-021: a matches pattern the matcher reads matches, written in the config or arriving with the request, and case is matched as written',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startAuthenticatedServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a screener with a country-code rule written in the config, and a
      // second rule posted with each code
      await startAuthenticatedServerWithSchema(
        screeningApp([
          patternPath('configured', String.raw`^[A-Z]{2}-\d{4}$`),
          patternPath('requested', '{{trigger.data.rule}}'),
        ])
      )
      await createAuthenticatedAdmin()

      // WHEN: a matching code is posted with the same rule as the config's
      const both = await screen(request, { code: 'FR-2024', rule: String.raw`^[A-Z]{2}-\d{4}$` })

      // THEN: both rules match it, and nothing is left unjudged
      await expect
        .poll(() => readMatchedForRun(request, both, 'screenCode'))
        .toEqual(['configured', 'requested'])
      expect((await readOutputForRun(request, both, 'screenCode'))?.['unjudged'] ?? []).toEqual([])

      // WHEN: a code in lower case is posted
      const neither = await screen(request, {
        code: 'fr-2024',
        rule: String.raw`^[A-Z]{2}-\d{4}$`,
      })

      // THEN: case is matched as written, so neither rule matches
      await expect.poll(() => readMatchedForRun(request, neither, 'screenCode')).toEqual([])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PATH-BRANCH-022: a matches pattern written in the config that the matcher does not read (a back-reference, look-around, a Unicode property) stops the app from starting, with a message naming the construct',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a screener whose configured rule repeats a character through a
      // back-reference
      const withBackReference = screeningApp([
        patternPath('doubled', String.raw`(\w)\1`),
        { name: 'other', actions: [logPathAction('logOther', 'other')] },
      ])

      // WHEN/THEN: the app does not start, and the message names the step and
      // the construct
      await expect(startServerWithSchema(withBackReference)).rejects.toThrow(
        /step 'screenCode'.*"matches" condition cannot be used: \\1 is not read by the pattern matcher/s
      )

      // WHEN/THEN: a configured rule using a Unicode property is refused the same way
      await expect(
        startServerWithSchema(
          screeningApp([
            patternPath('letters', String.raw`\p{L}+`),
            { name: 'other', actions: [logPathAction('logOther', 'other')] },
          ])
        )
      ).rejects.toThrow(/cannot be used: \\p\{L\} is not read by the pattern matcher/)

      // AND: the same app with a rule the matcher reads starts (positive control)
      await startServerWithSchema(
        screeningApp([
          patternPath('doubled', String.raw`(aa|bb|cc)`),
          { name: 'other', actions: [logPathAction('logOther', 'other')] },
        ])
      )
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PATH-BRANCH-023: a matches pattern written in the config with a group that repeats around a repeat loads and judges as written: an amount with up to two decimals, and a number with thousands separators',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startAuthenticatedServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a screener with an amount rule and a thousands rule written in the config
      await startAuthenticatedServerWithSchema(
        screeningApp([
          patternPath('amount', String.raw`^\d+(\.\d{1,2})?$`),
          patternPath('thousands', String.raw`^\d{1,3}(,\d{3})*$`),
        ])
      )
      await createAuthenticatedAdmin()

      // WHEN: amounts are posted one by one
      // THEN: digits with up to two decimals match the amount rule, and nothing else does
      for (const code of ['12', '12.5', '12.50']) {
        const run = await screen(request, { code })
        await expect
          .poll(() => readMatchedForRun(request, run, 'screenCode'), { message: code })
          .toContain('amount')
      }
      for (const code of ['12.505', '12.', 'abc']) {
        const run = await screen(request, { code })
        await expect
          .poll(async () => (await readOutputForRun(request, run, 'screenCode')) !== undefined, {
            message: code,
          })
          .toBe(true)
        expect(await readMatchedForRun(request, run, 'screenCode'), code).not.toContain('amount')
      }

      // WHEN: numbers with thousands separators are posted
      // THEN: groups of three after the first match, and a short group does not
      const grouped = await screen(request, { code: '1,234,567' })
      await expect
        .poll(() => readMatchedForRun(request, grouped, 'screenCode'))
        .toContain('thousands')
      const short = await screen(request, { code: '1,23' })
      await expect
        .poll(async () => (await readOutputForRun(request, short, 'screenCode')) !== undefined)
        .toBe(true)
      expect(await readMatchedForRun(request, short, 'screenCode')).not.toContain('thousands')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-PATH-BRANCH-024: a matches pattern written in the config that is still refused at load says how to rewrite it',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a screener whose configured rule repeats a character through a back-reference
      // WHEN/THEN: the app does not start, and the message names the construct and a rewrite
      await expect(
        startServerWithSchema(
          screeningApp([
            patternPath('doubled', String.raw`(\w)\1`),
            { name: 'other', actions: [logPathAction('logOther', 'other')] },
          ])
        )
      ).rejects.toThrow(
        /\\1 is not read by the pattern matcher[\s\S]*Compare the two parts with a second condition instead of repeating a captured part\./
      )

      // GIVEN: a screener whose configured rule uses a Unicode property
      // WHEN/THEN: the message suggests listing the characters in a class
      await expect(
        startServerWithSchema(
          screeningApp([
            patternPath('letters', String.raw`\p{L}+`),
            { name: 'other', actions: [logPathAction('logOther', 'other')] },
          ])
        )
      ).rejects.toThrow(
        /\\p\{L\} is not read by the pattern matcher[\s\S]*List the characters in a class instead, such as \[A-Za-zÀ-ÿ\]\./
      )
    }
  )
})
