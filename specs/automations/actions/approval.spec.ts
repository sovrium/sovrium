/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { INTERNAL_SCHEDULER_HEADERS } from '@/specs/fixtures/automation-alerts'
import { webhookAnswerWithRunOutput } from '@/specs/fixtures/automations'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for Approval Action
 *
 * User Story: US-AUTOMATIONS-ACTIONS-APPROVAL
 */

// ── Expense claims: who may resolve an approval ────────────────────────────
// Shared by APP-AUTOMATION-ACTION-APPROVAL-REQUEST-003..005 and their
// regression. The manager is named by email, written in capitals so a match
// that did not ignore case would refuse her.

const ALICE = 'alice@expenses.test'
const BOB = 'bob@expenses.test'
const CAROL = 'carol@expenses.test'
const PASSWORD = 'TestPassword123!'

const claimActions = (approvers: 'all-admins' | readonly string[], step: string) =>
  [
    {
      name: step,
      type: 'approval' as const,
      operator: 'request' as const,
      props: {
        approvers,
        message: 'Approve the claim {{trigger.data.title}} for {{trigger.data.amount}} EUR?',
        timeout: '72h',
        onTimeout: 'reject' as const,
      },
    },
    {
      name: 'recordClaim',
      type: 'record' as const,
      operator: 'create' as const,
      props: { table: 'claims', data: { title: '{{trigger.data.title}}', status: 'approved' } },
    },
  ] as const

/** The token the partner desk's backend presents to the partner-access webhook. */
const PARTNER_DESK_TOKEN = 'pdk_8d31f0c6a2e94b57'

/** A secret the expense desk declares; the partner-access message templates it (-010). */
const LEDGER_API_KEY = 'ldg_live_7Qm4Rx9Tz2Vb8Kp3Wn6Hs'

/** -010: the message hands an approver an earlier step's secret and a `$env` value. */
const PARTNER_ACCESS_MESSAGE =
  'Give {{trigger.data.partner}} client secret {{partnerClient.clientSecret}} and ledger key $env.LEDGER_API_KEY?'

const expenseClaimsApp = {
  name: 'expense-claims',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      name: 'claims',
      fields: [
        { name: 'title', type: 'single-line-text' as const },
        { name: 'status', type: 'single-line-text' as const },
      ],
      permissions: { read: 'authenticated' as const },
    },
  ],
  automations: [
    {
      name: 'manager-sign-off',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: claimActions(['ALICE@expenses.test'], 'askManager'),
    },
    {
      name: 'finance-sign-off',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: claimActions('all-admins', 'askFinance'),
    },
    // APP-AUTOMATION-ACTION-APPROVAL-REQUEST-010: a partner's sign-in client is
    // registered, then the manager the request names is asked to hand over its
    // secret and the ledger key, both templated into the message.
    {
      name: 'partner-access',
      // A sign-in client is managed only behind a start that authenticates its caller.
      trigger: {
        type: 'webhook' as const,
        method: 'POST' as const,
        auth: { type: 'bearer' as const, token: '$env.PARTNER_DESK_TOKEN' },
      },
      actions: [
        {
          name: 'partnerClient',
          type: 'auth' as const,
          operator: 'registerOAuthClient' as const,
          props: {
            name: '{{trigger.data.partner}}',
            redirectUri: 'https://atelier-crm.partners.example.com/api/auth/callback',
          },
        },
        {
          name: 'askManager',
          type: 'approval' as const,
          operator: 'request' as const,
          props: {
            approvers: ['{{trigger.data.manager}}'],
            message: PARTNER_ACCESS_MESSAGE,
          },
        },
      ],
    },
  ],
  env: [
    { key: 'LEDGER_API_KEY', default: LEDGER_API_KEY },
    { key: 'PARTNER_DESK_TOKEN', default: PARTNER_DESK_TOKEN },
  ],
} as const

/** Submit a claim through the automation's webhook and return the paused run and its approval. */
async function submitClaim(
  request: APIRequestContext,
  executeQuery: ExecuteQueryFn,
  automation: 'manager-sign-off' | 'finance-sign-off',
  claim: { readonly title: string; readonly amount: number }
): Promise<{ runId: string; approvalId: string }> {
  const response = await request.post(`/api/automations/${automation}/webhook`, { data: claim })
  expect(response.status()).toBe(200)
  const body = (await response.json()) as { id?: string; runId?: string }
  const runId = (body.id ?? body.runId) as string
  expect(runId).toBeTruthy()
  const pending = await executeQuery(
    `SELECT id FROM system.automation_approval_requests WHERE run_id = $1 AND status = 'pending'`,
    [runId]
  )
  expect(pending.rows).toHaveLength(1)
  return { runId, approvalId: pending.rows[0].id as string }
}

/** The titles of the recorded claims, read through the records API. */
async function claimTitles(request: APIRequestContext): Promise<readonly string[]> {
  const response = await request.get('/api/tables/claims/records')
  if (!response.ok()) return [`records API answered ${response.status()}`]
  const body = (await response.json()) as {
    records?: ReadonlyArray<{ fields?: { title?: string } }>
  }
  return (body.records ?? []).map((r) => r.fields?.title ?? '').sort()
}

// ── A rejection can be recorded (APP-AUTOMATION-ACTION-APPROVAL-RESUME-005..006)
//
// `props.onReject` takes `stop` (the default, -003) or `continue`. Under `continue` a rejection
// resumes the run past the approval exactly as an approval does, and the step output's `decision`
// reads `rejected` (or `approved`), so one later step records either outcome.

const decisionApp = {
  name: 'approval-on-reject',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      name: 'time_off_decisions',
      fields: [
        { name: 'request', type: 'single-line-text' as const },
        { name: 'decision', type: 'single-line-text' as const },
      ],
    },
  ],
  automations: [
    {
      name: 'time-off-approval',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'managerDecision',
          type: 'approval' as const,
          operator: 'request' as const,
          props: {
            approvers: 'all-admins',
            message: 'Time off for {{trigger.data.subject}}?',
            onReject: 'continue',
          },
        },
        {
          name: 'recordDecision',
          type: 'record' as const,
          operator: 'create' as const,
          props: {
            table: 'time_off_decisions',
            data: {
              request: '{{trigger.data.subject}}',
              decision: '{{managerDecision.result.decision}}',
            },
          },
        },
      ],
    },
  ],
} as const

/** File a request through the webhook and return its run and pending approval ids. */
const fileTimeOff = async (
  request: APIRequestContext,
  executeQuery: ExecuteQueryFn,
  subject: string
): Promise<{ readonly runId: string; readonly approvalId: string }> => {
  const response = await request.post('/api/automations/time-off-approval/webhook', {
    data: { subject },
  })
  const body = await response.json()
  const pending = await executeQuery(
    `SELECT id FROM system.automation_approval_requests
     WHERE message LIKE $1 AND status = 'pending'
     ORDER BY created_at DESC LIMIT 1`,
    [`%${subject}%`]
  )
  return { runId: (body.id ?? body.runId) as string, approvalId: pending.rows[0].id as string }
}

/**
 * Assert the decision recorded for one request, once the resumed run has
 * written it. Named `expect*` so the zero-assertion check counts it.
 */
const expectRecordedDecision = async (
  executeQuery: ExecuteQueryFn,
  subject: string,
  decision: string
): Promise<void> => {
  await expect
    .poll(async () => {
      const rows = await executeQuery(
        'SELECT decision FROM time_off_decisions WHERE request = $1',
        [subject]
      )
      return rows.rows[0]?.decision ?? null
    })
    .toBe(decision)
}

// ── Approval timeouts are enforced (APP-AUTOMATION-ACTION-APPROVAL-TIMEOUT-001..007)
//
// `approve-expense` asks finance with `timeout: 14d, onTimeout: reject`, and the request row
// stores `expires_at`. The sweep that closes an expired request is what these tests pin
// (DEC-219).
//
// A fourteen-day wait cannot run in a test and the timeout grammar stops at
// minutes, so each test makes a request that is ALREADY past its instant by
// moving the stored `expires_at` one hour into the past — exactly the row a
// real timeout leaves behind — then lets the engine find it one of three ways:
//
//   - `POST /api/internal/automations/expire-approvals`, the token-gated route
//     that runs the sweep on demand and answers `{ expired: [approvalIds] }`
//     (404 without `X-Internal-Scheduler-Token`, like the other internal
//     scheduler routes) — every test but -004 and -005;
//   - a REBOOT against the same database — the boot sweep (-004);
//   - nothing at all — the scheduled sweep, which runs every minute (-005).
//
// Statuses are read from the database so a reboot's session state never
// decides an assertion.

const TIMEOUT_EXPENSES = {
  name: 'expense-timeouts',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      name: 'claims',
      fields: [
        { name: 'title', type: 'single-line-text' as const },
        { name: 'status', type: 'single-line-text' as const },
      ],
      permissions: { read: 'authenticated' as const },
    },
  ],
  automations: [
    {
      name: 'reject-if-unanswered',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'askFinance',
          type: 'approval' as const,
          operator: 'request' as const,
          props: {
            approvers: 'all-admins' as const,
            message: 'Approve the claim {{trigger.data.title}}?',
            timeout: '14d',
            onTimeout: 'reject' as const,
          },
        },
        {
          name: 'recordClaim',
          type: 'record' as const,
          operator: 'create' as const,
          props: { table: 'claims', data: { title: '{{trigger.data.title}}', status: 'approved' } },
        },
      ],
    },
    {
      name: 'approve-if-unanswered',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'askOffice',
          type: 'approval' as const,
          operator: 'request' as const,
          props: {
            approvers: 'all-admins' as const,
            message: 'Reorder {{trigger.data.title}}?',
            timeout: '2d',
            onTimeout: 'approve' as const,
          },
        },
        {
          name: 'recordClaim',
          type: 'record' as const,
          operator: 'create' as const,
          props: { table: 'claims', data: { title: '{{trigger.data.title}}', status: 'approved' } },
        },
      ],
    },
  ],
} as const

type TimeoutAutomation = 'reject-if-unanswered' | 'approve-if-unanswered'

/** File a claim and return its paused run and pending approval. */
async function pauseOnApproval(
  request: APIRequestContext,
  executeQuery: ExecuteQueryFn,
  automation: TimeoutAutomation,
  title: string
): Promise<{ runId: string; approvalId: string }> {
  const response = await request.post(`/api/automations/${automation}/webhook`, {
    data: { title },
  })
  expect(response.status()).toBe(200)
  const body = (await response.json()) as { id?: string; runId?: string }
  const runId = (body.id ?? body.runId) as string
  const pending = await executeQuery(
    `SELECT id, expires_at FROM system.automation_approval_requests
     WHERE run_id = $1 AND status = 'pending'`,
    [runId]
  )
  expect(pending.rows).toHaveLength(1)
  // The action stored its deadline.
  expect(pending.rows[0].expires_at).not.toBeNull()
  return { runId, approvalId: pending.rows[0].id as string }
}

/** Move a pending request's deadline one hour into the past. */
async function expireApproval(executeQuery: ExecuteQueryFn, approvalId: string): Promise<void> {
  await executeQuery(
    'UPDATE system.automation_approval_requests SET expires_at = $1 WHERE id = $2',
    [new Date(Date.now() - 60 * 60 * 1000).toISOString(), approvalId]
  )
}

/** The request's status and the paused run's status, read from the database. */
async function approvalAndRun(
  executeQuery: ExecuteQueryFn,
  ids: { readonly runId: string; readonly approvalId: string }
): Promise<{ approval: string | null; run: string | null }> {
  const approval = await executeQuery(
    'SELECT status FROM system.automation_approval_requests WHERE id = $1',
    [ids.approvalId]
  )
  const run = await executeQuery('SELECT status FROM system.automation_runs WHERE id = $1', [
    ids.runId,
  ])
  return {
    approval: (approval.rows[0]?.status as string | undefined) ?? null,
    run: (run.rows[0]?.status as string | undefined) ?? null,
  }
}

/** The titles written by a resumed run, read from the database. */
async function recordedClaims(executeQuery: ExecuteQueryFn): Promise<readonly string[]> {
  const rows = await executeQuery('SELECT title FROM claims ORDER BY title')
  return rows.rows.map((r: { title: string }) => r.title)
}

/** Run the expiry sweep on demand; answers the ids it resolved. */
async function sweepExpiredApprovals(request: APIRequestContext): Promise<readonly string[]> {
  const response = await request.post('/api/internal/automations/expire-approvals', {
    headers: INTERNAL_SCHEDULER_HEADERS,
  })
  expect(response.status()).toBe(200)
  return ((await response.json()) as { expired: string[] }).expired
}

/**
 * Run the sweep on demand and check that it closed exactly `ids`.
 *
 * The same sweep also runs on its own every minute, so the tick can close a
 * request in the instant between the test moving its deadline and the route
 * running — the route then has nothing left to name. That is the one way an id
 * may be missing from the route's answer, and only when the database shows the
 * request already answered. The route never names a request it was not asked
 * to close, so the check stays exact whichever sweep got there first.
 */
async function expectSweepResolves(
  request: APIRequestContext,
  executeQuery: ExecuteQueryFn,
  ids: readonly string[]
): Promise<void> {
  const expired = await sweepExpiredApprovals(request)
  for (const id of expired) expect(ids).toContain(id)
  for (const id of ids.filter((candidate) => !expired.includes(candidate))) {
    const row = await executeQuery(
      'SELECT status FROM system.automation_approval_requests WHERE id = $1',
      [id]
    )
    expect(row.rows[0]?.status).not.toBe('pending')
  }
}

/** The approval step's recorded output on a run, parsed. */
async function approvalStepOutput(
  request: APIRequestContext,
  runId: string,
  step: string
): Promise<Record<string, unknown> | undefined> {
  const detail = await request.get(`/api/automations/runs/${runId}`)
  if (!detail.ok()) return undefined
  const body = (await detail.json()) as {
    readonly steps?: readonly { readonly name: string; readonly output?: unknown }[]
  }
  const raw = body.steps?.find((s) => s.name === step)?.output
  return (typeof raw === 'string' ? JSON.parse(raw) : raw) as Record<string, unknown> | undefined
}

/** The expense app with its finance approval's props replaced. */
const financeApprovalApp = (props: Readonly<Record<string, unknown>>) => ({
  ...TIMEOUT_EXPENSES,
  automations: [
    {
      ...TIMEOUT_EXPENSES.automations[0],
      actions: [
        {
          ...TIMEOUT_EXPENSES.automations[0].actions[0],
          props: {
            approvers: 'all-admins',
            message: 'Approve the claim {{trigger.data.title}}?',
            ...props,
          },
        },
        TIMEOUT_EXPENSES.automations[0].actions[1],
      ],
    },
  ],
})

// ── An approval needs someone to sign in (APP-AUTOMATION-ACTION-APPROVAL-AUTH-*)
//
// An approval waits for a person to answer it, and a person answers it signed
// in, so an app with an approval step and no `auth` block is refused. The rule
// holds wherever the step sits: an approval inside a loop or inside a branch of
// a `path` waits for a person exactly as a top-level one does.

/** The one refusal an approval step without `auth` earns, wherever it sits. */
const APPROVAL_NEEDS_AUTH = 'Approval actions require auth configuration to be enabled'

/** The finance approval every placement below wraps. */
const askFinanceStep = {
  name: 'askFinance',
  type: 'approval',
  operator: 'request',
  props: { approvers: 'all-admins', message: 'Approve the claim {{trigger.data.title}}?' },
}

/** An expense-claims app whose one automation runs `actions`, with or without auth. */
const claimsApp = (actions: readonly unknown[], withAuth: boolean) => ({
  name: 'expense-claims',
  ...(withAuth ? { auth: { strategies: [{ type: 'emailAndPassword' }] } } : {}),
  automations: [{ name: 'review-claims', trigger: { type: 'webhook', method: 'POST' }, actions }],
})

/** A loop over the submitted claims that asks finance about each one. */
const approvalInLoop = [
  {
    name: 'eachClaim',
    type: 'loop',
    operator: 'each',
    props: { items: '{{trigger.data.claims}}', maxIterations: 50, actions: [askFinanceStep] },
  },
]

/** A branch that asks finance only about claims above 500, and logs the rest. */
const approvalInBranch = (largeClaimActions: readonly unknown[]) => [
  {
    name: 'byAmount',
    type: 'path',
    operator: 'branch',
    props: {
      mode: 'first-match',
      paths: [
        {
          name: 'large',
          condition: {
            conditions: [{ field: '{{trigger.data.amount}}', operator: 'greaterThan', value: 500 }],
          },
          actions: largeClaimActions,
        },
        {
          name: 'small',
          condition: {
            conditions: [
              { field: '{{trigger.data.amount}}', operator: 'lessThanOrEqual', value: 500 },
            ],
          },
          actions: [
            {
              name: 'noteSmallClaim',
              type: 'code',
              operator: 'runTypescript',
              props: { code: 'async function execute() { return { approved: true } }' },
            },
          ],
        },
      ],
    },
  },
]

/** `sovrium validate` on `app`, returning the exit code and everything it printed. */
const validateApp = async (
  app: unknown
): Promise<{ readonly exitCode: number | null; readonly output: string }> => {
  const configPath = await createTempConfigFile(JSON.stringify(app), 'json')
  try {
    const result = await captureCliCommand('validate', [configPath])
    return { exitCode: result.exitCode, output: `${result.stdout}\n${result.stderr}` }
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

test.describe('US-AUTOMATIONS-ACTIONS-APPROVAL: Approval Action', () => {
  test(
    'APP-AUTOMATION-ACTION-APPROVAL-REQUEST-001: Approval action sends approval request to specified approvers',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: An automation with an approval action requiring admin approval for refunds
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'refund-workflow',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'requireApproval',
                type: 'approval',
                operator: 'request',
                props: {
                  approvers: 'all-admins',
                  message: 'Approve refund of ${{trigger.data.amount}}?',
                  timeout: '24h',
                  onTimeout: 'reject',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation is triggered with a refund request
      const response = await request.post('/api/automations/refund-workflow/webhook', {
        data: { amount: 150, customerId: 'cust-789' },
      })

      // THEN: A pending row exists in automation_approval_requests with the rendered message.
      // Why: a no-op handler that returns status:'pending' wouldn't actually create the
      // approval row. The DB readback proves persistence.
      expect([200, 202]).toContain(response.status())
      const body = await webhookAnswerWithRunOutput(request, response)
      expect(body.output?.status).toBe('pending')

      const rows = await executeQuery(
        `SELECT status, message, expires_at FROM system.automation_approval_requests
         WHERE message LIKE $1
         ORDER BY created_at DESC LIMIT 1`,
        ['%150%']
      )
      expect(rows.rows).toHaveLength(1)
      expect(rows.rows[0].status).toBe('pending')
      expect(rows.rows[0].message).toContain('150')
      expect(rows.rows[0].expires_at).not.toBeNull()
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APPROVAL-REQUEST-002: Approval action supports timeout with configurable onTimeout (approve/reject)',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: An automation with an approval that approves itself on timeout (`escalate` is
      // refused at validation — APP-AUTOMATION-ACTION-APPROVAL-TIMEOUT-008, DEC-223)
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'large-order-approval',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'requestApproval',
                type: 'approval',
                operator: 'request',
                props: {
                  approvers: 'all-admins',
                  message:
                    'Large order: ${{trigger.data.total}} from {{trigger.data.customerName}}',
                  timeout: '48h',
                  onTimeout: 'approve',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation is triggered
      const response = await request.post('/api/automations/large-order-approval/webhook', {
        data: { total: 15_000, customerName: 'Acme Corp' },
      })

      // THEN: Body reflects timeout config AND a pending request row was inserted.
      expect([200, 202]).toContain(response.status())
      const body = await webhookAnswerWithRunOutput(request, response)
      expect(body.output?.timeout).toBe('48h')
      expect(body.output?.onTimeout).toBe('approve')

      const rows = await executeQuery(
        `SELECT status, message FROM system.automation_approval_requests
         WHERE message LIKE $1`,
        ['%Acme Corp%']
      )
      expect(rows.rows).toHaveLength(1)
      expect(rows.rows[0].status).toBe('pending')
    }
  )

  // ============================================================================
  // SQLite-engine parity probe
  //
  // The approval action persists a pending request to the `automation_approval_requests` system
  // table via the ApprovalRepository (Drizzle dialect-resolved schema). The PG @spec tests above
  // do not reach the SQLite write path. This @spec locks the SQLite branch so a future edit that
  // introduces dialect-specific SQL on the approval-request INSERT fails CI — and confirms the
  // action does NOT 501 / silently no-op on SQLite (the API would not return `status: 'pending'`
  // without a persisted row).
  // ============================================================================
  test(
    'APP-AUTOMATION-ACTION-APPROVAL-REQUEST-SQLITE-001: approval request persists a pending row under the SQLite engine',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A zero-config SQLite app with a webhook automation whose approval
      // action records a pending request, templating the trigger amount into the
      // message — exercises the SQLite branch of the approval-request INSERT path.
      await startServerWithSchema(
        {
          name: 'sqlite-approval-request',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [
            {
              name: 'refund-workflow-sqlite',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'requireApproval',
                  type: 'approval',
                  operator: 'request',
                  props: {
                    approvers: 'all-admins',
                    message: 'Approve refund of ${{trigger.data.amount}}?',
                    timeout: '24h',
                    onTimeout: 'reject',
                  },
                },
              ],
            },
          ],
        },
        { databaseEngine: 'sqlite' }
      )
      await createAuthenticatedAdmin()

      // WHEN: The automation is triggered with a refund request under SQLite
      const response = await request.post('/api/automations/refund-workflow-sqlite/webhook', {
        data: { amount: 150, customerId: 'cust-789' },
      })

      // THEN: The action returns a pending status — only possible if the
      // approval-request row was actually persisted to the SQLite
      // automation_approval_requests table (a 501/no-op stub could not return
      // `status: 'pending'` from a real INSERT). Asserting through the response
      // body keeps the check dialect-agnostic (no PG-schema-qualified raw SQL).
      expect([200, 202]).toContain(response.status())
      const body = await webhookAnswerWithRunOutput(request, response)
      expect(body.output?.status).toBe('pending')
    }
  )

  // ==========================================================================
  // PAUSE → RESOLVE → RESUME (DEC-037)
  //
  // The REQUEST tests above all use single-action automations, so a pause is
  // observationally invisible there. The tests below put a downstream
  // `record/create` AFTER the approval, so they can OBSERVE that the run
  // pauses (the row is NOT written while pending) and that approving RESUMES
  // it (the row IS written) while rejecting TERMINATES it (the row is never
  // written). See DEC-037.
  // ==========================================================================

  // A two-action automation: approval FIRST, then a downstream record/create.
  // The `provisioned` table makes the post-approval action's side effect
  // observable through the public records API on BOTH dialects.
  const pauseResumeApp = {
    name: 'approval-pause-resume',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] },
    tables: [
      {
        name: 'provisioned',
        fields: [{ name: 'note', type: 'single-line-text' as const }],
      },
    ],
    automations: [
      {
        name: 'gated-provision',
        trigger: { type: 'webhook' as const, method: 'POST' as const },
        actions: [
          {
            name: 'requireApproval',
            type: 'approval' as const,
            operator: 'request' as const,
            props: {
              approvers: 'all-admins',
              message: 'Approve provision for {{trigger.data.subject}}?',
              timeout: '24h',
              onTimeout: 'reject',
            },
          },
          {
            name: 'provision',
            type: 'record' as const,
            operator: 'create' as const,
            props: { table: 'provisioned', data: { note: 'provisioned-after-approval' } },
          },
        ],
      },
    ],
  } as const

  test(
    'APP-AUTOMATION-ACTION-APPROVAL-RESUME-001: an approval action pauses the run — the downstream action does not execute while pending',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: an automation whose approval action is followed by a record/create
      await startServerWithSchema(pauseResumeApp)
      await createAuthenticatedAdmin()

      // WHEN: the automation is triggered (the approval pauses the run)
      const response = await request.post('/api/automations/gated-provision/webhook', {
        data: { subject: 'acme' },
      })

      // THEN: the run pauses — a pending approval row exists, but the downstream
      // record/create has NOT run, so `provisioned` is empty. Without a real
      // pause the second action would fire immediately and write the row.
      expect([200, 202]).toContain(response.status())
      const body = await webhookAnswerWithRunOutput(request, response)
      expect(body.output?.status).toBe('pending')

      const pending = await executeQuery(
        `SELECT status FROM system.automation_approval_requests
         WHERE message LIKE $1 AND status = 'pending'`,
        ['%acme%']
      )
      expect(pending.rows).toHaveLength(1)

      const rowsRes = await request.get('/api/tables/provisioned/records')
      const rowsBody = (await rowsRes.json()) as { records?: ReadonlyArray<unknown> }
      expect(rowsBody.records ?? []).toHaveLength(0)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APPROVAL-RESUME-002: approving the pending request resumes the run and executes the remaining actions',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a triggered automation paused on an approval
      await startServerWithSchema(pauseResumeApp)
      await createAuthenticatedAdmin()
      const trigger = await request.post('/api/automations/gated-provision/webhook', {
        data: { subject: 'beta' },
      })
      const triggerBody = await trigger.json()
      const runId = triggerBody.id ?? triggerBody.runId
      expect(runId).toBeTruthy()

      // Locate the pending approval request for this paused run.
      const pending = await executeQuery(
        `SELECT id FROM system.automation_approval_requests
         WHERE message LIKE $1 AND status = 'pending'
         ORDER BY created_at DESC LIMIT 1`,
        ['%beta%']
      )
      expect(pending.rows).toHaveLength(1)
      const approvalId = pending.rows[0].id as string

      // WHEN: an admin approves the request via the run-scoped endpoint
      const approveRes = await request.post(
        `/api/automations/runs/${runId}/approvals/${approvalId}/approve`
      )
      expect(approveRes.status()).toBe(200)

      // THEN: the run resumes and the downstream record/create executes —
      // a `provisioned` row appears (observable on both dialects).
      await expect
        .poll(
          async () => {
            const res = await request.get('/api/tables/provisioned/records')
            if (!res.ok()) return -1
            const b = (await res.json()) as { records?: ReadonlyArray<unknown> }
            return b.records?.length ?? 0
          },
          { timeout: 10_000, message: 'run never resumed — no provisioned row was written' }
        )
        .toBeGreaterThan(0)

      const settled = await request.get('/api/tables/provisioned/records')
      const settledBody = (await settled.json()) as {
        records?: ReadonlyArray<{ fields?: { note?: string } }>
      }
      expect(settledBody.records?.[0]?.fields?.note).toBe('provisioned-after-approval')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APPROVAL-RESUME-003: rejecting the pending request terminates the run without executing the remaining actions',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a triggered automation paused on an approval
      await startServerWithSchema(pauseResumeApp)
      await createAuthenticatedAdmin()
      const trigger = await request.post('/api/automations/gated-provision/webhook', {
        data: { subject: 'gamma' },
      })
      const triggerBody = await trigger.json()
      const runId = triggerBody.id ?? triggerBody.runId
      expect(runId).toBeTruthy()

      const pending = await executeQuery(
        `SELECT id FROM system.automation_approval_requests
         WHERE message LIKE $1 AND status = 'pending'
         ORDER BY created_at DESC LIMIT 1`,
        ['%gamma%']
      )
      expect(pending.rows).toHaveLength(1)
      const approvalId = pending.rows[0].id as string

      // WHEN: an admin rejects the request via the run-scoped endpoint
      const rejectRes = await request.post(
        `/api/automations/runs/${runId}/approvals/${approvalId}/reject`
      )
      expect(rejectRes.status()).toBe(200)

      // THEN: the request resolves to 'rejected' and the downstream
      // record/create NEVER runs — `provisioned` stays empty. Give the engine
      // a moment to settle so a late resume would surface a row if the reject
      // path were broken.
      await expect
        .poll(async () => {
          const rows = await executeQuery(
            `SELECT status FROM system.automation_approval_requests WHERE message LIKE $1`,
            ['%gamma%']
          )
          return rows.rows[0]?.status
        })
        .toBe('rejected')

      const rowsRes = await request.get('/api/tables/provisioned/records')
      const rowsBody = (await rowsRes.json()) as { records?: ReadonlyArray<unknown> }
      expect(rowsBody.records ?? []).toHaveLength(0)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APPROVAL-RESUME-004: the pending approval row carries the paused run_id so the resolution endpoint can locate the run',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: an automation whose approval action pauses the run
      await startServerWithSchema(pauseResumeApp)
      await createAuthenticatedAdmin()

      // WHEN: the automation is triggered and pauses on the approval
      const trigger = await request.post('/api/automations/gated-provision/webhook', {
        data: { subject: 'delta' },
      })
      const triggerBody = await trigger.json()
      const runId = triggerBody.id ?? triggerBody.runId
      expect(runId).toBeTruthy()

      // THEN: the pending approval row's run_id matches the paused run — proving the row is
      // linked to the run the resolution endpoint must resume.
      const pending = await executeQuery(
        `SELECT run_id FROM system.automation_approval_requests
         WHERE message LIKE $1 AND status = 'pending'
         ORDER BY created_at DESC LIMIT 1`,
        ['%delta%']
      )
      expect(pending.rows).toHaveLength(1)
      expect(pending.rows[0].run_id).toBe(runId)
    }
  )

  // ==========================================================================
  // WHO MAY RESOLVE (APP-AUTOMATION-ACTION-APPROVAL-REQUEST-003 … -005)
  //
  // An expense-claims app: a claimant submits a claim through a webhook, the
  // run pauses on an approval, and only then is the claim recorded. Two
  // automations differ only in who may approve: `manager-sign-off` names one
  // manager by email, `finance-sign-off` asks for any admin.
  //
  // Every account is signed in through the auth fixtures on the ONE request
  // context the page shares, so `signIn` switches who is calling. The claim is
  // read back through the records API, which is what the approval gates.
  // ==========================================================================

  test(
    'APP-AUTOMATION-ACTION-APPROVAL-REQUEST-003: a signed-in member the request does not name cannot approve or reject it, and the run stays paused',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember, signIn, executeQuery }) => {
      // GIVEN: Alice is the manager the request names; Bob is the claimant
      await startServerWithSchema(expenseClaimsApp)
      await createAuthenticatedMember({ email: ALICE, name: 'Alice Martin' })
      await createAuthenticatedMember({ email: BOB, name: 'Bob Leroy' })
      await signIn({ email: BOB, password: PASSWORD })

      // Bob submits his own claim; the run pauses on the manager approval
      const { runId, approvalId } = await submitClaim(request, executeQuery, 'manager-sign-off', {
        title: 'Client dinner in Lyon',
        amount: 184.5,
      })

      // WHEN: Bob tries to approve, then to reject, his own claim
      const approve = await request.post(
        `/api/automations/runs/${runId}/approvals/${approvalId}/approve`
      )
      const reject = await request.post(
        `/api/automations/runs/${runId}/approvals/${approvalId}/reject`
      )

      // THEN: both are refused as if the approval did not exist
      expect(approve.status()).toBe(404)
      expect(reject.status()).toBe(404)

      // AND: the run is still waiting and the claim was never recorded
      // read from the run table: the refused caller may not read this run (RUNS-026)
      const run = await executeQuery('SELECT status FROM system.automation_runs WHERE id = $1', [
        runId,
      ])
      expect(run.rows[0]?.status).toBe('waiting-approval')
      expect(await claimTitles(request)).toEqual([])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APPROVAL-REQUEST-004: the member a request names by email approves it and the run resumes, running the actions after the approval',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember, signIn, executeQuery }) => {
      // GIVEN: Bob submitted a claim that waits on Alice, a member named by email
      await startServerWithSchema(expenseClaimsApp)
      await createAuthenticatedMember({ email: ALICE, name: 'Alice Martin' })
      await createAuthenticatedMember({ email: BOB, name: 'Bob Leroy' })
      await signIn({ email: BOB, password: PASSWORD })
      const { runId, approvalId } = await submitClaim(request, executeQuery, 'manager-sign-off', {
        title: 'Train to Nantes',
        amount: 96,
      })

      // WHEN: Alice signs in and approves it (her address is written in capitals
      // in the config, so the match ignores case)
      await signIn({ email: ALICE, password: PASSWORD })
      const approve = await request.post(
        `/api/automations/runs/${runId}/approvals/${approvalId}/approve`
      )

      // THEN: the approval is accepted and the run resumes: the claim is recorded
      expect(approve.status()).toBe(200)
      await expect
        .poll(() => claimTitles(request), { message: 'the approved run never recorded the claim' })
        .toEqual(['Train to Nantes'])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APPROVAL-REQUEST-005: a request for all admins is refused to a member and resolved by an admin, and only the admin approval resumes the run',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      signIn,
      executeQuery,
    }) => {
      // GIVEN: Carol is an admin, Alice a member; Bob submits a claim that any
      // admin must approve
      await startServerWithSchema(expenseClaimsApp)
      await createAuthenticatedMember({ email: ALICE, name: 'Alice Martin' })
      await createAuthenticatedAdmin({ email: CAROL, name: 'Carol Petit' })
      await createAuthenticatedMember({ email: BOB, name: 'Bob Leroy' })
      const { runId, approvalId } = await submitClaim(request, executeQuery, 'finance-sign-off', {
        title: 'Conference ticket',
        amount: 1450,
      })
      const approveUrl = `/api/automations/runs/${runId}/approvals/${approvalId}/approve`

      // WHEN: Alice, a member, approves it
      await signIn({ email: ALICE, password: PASSWORD })
      const byMember = await request.post(approveUrl)

      // THEN: she is refused and nothing is recorded
      expect(byMember.status()).toBe(404)
      expect(await claimTitles(request)).toEqual([])

      // WHEN: Carol, an admin, approves it
      await signIn({ email: CAROL, password: PASSWORD })
      const byAdmin = await request.post(approveUrl)

      // THEN: the approval is accepted and the claim is recorded exactly once
      expect(byAdmin.status()).toBe(200)
      await expect.poll(() => claimTitles(request)).toEqual(['Conference ticket'])
    }
  )

  // An approver named by email is the ACCOUNT that address belongs to when the request is made.
  // An account that registers the address afterwards is not that approver.
  test(
    'APP-AUTOMATION-ACTION-APPROVAL-REQUEST-006: an account registered with the approver email after the request was made cannot approve it',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      signUp,
      signIn,
      executeQuery,
    }) => {
      // GIVEN: Bob submits a claim that waits on the manager named by email,
      // and nobody has registered that address yet
      await startServerWithSchema(expenseClaimsApp)
      await createAuthenticatedMember({ email: BOB, name: 'Bob Leroy' })
      await signIn({ email: BOB, password: PASSWORD })
      const { runId, approvalId } = await submitClaim(request, executeQuery, 'manager-sign-off', {
        title: 'Hotel in Bordeaux',
        amount: 412,
      })

      // WHEN: someone signs up with the manager's address — sign-up is open and
      // the address is never verified — and tries to approve the claim
      await signUp({ email: ALICE, password: PASSWORD, name: 'Alice Martin' })
      await signIn({ email: ALICE, password: PASSWORD })
      const pendingForNewcomer = await request.get('/api/automations/approvals?status=pending')
      const approve = await request.post(
        `/api/automations/runs/${runId}/approvals/${approvalId}/approve`
      )

      // THEN: the new account is not offered the request, and approving it is
      // refused as if it did not exist
      expect(pendingForNewcomer.status()).toBe(200)
      expect(
        ((await pendingForNewcomer.json()) as { approvals: readonly unknown[] }).approvals
      ).toEqual([])
      expect(approve.status()).toBe(404)

      // AND: the run is still waiting and the claim was never recorded
      // read from the run table: the refused caller may not read this run (RUNS-026)
      const run = await executeQuery('SELECT status FROM system.automation_runs WHERE id = $1', [
        runId,
      ])
      expect(run.rows[0]?.status).toBe('waiting-approval')
      expect(await claimTitles(request)).toEqual([])
    }
  )

  // A stored request may carry its approver list alone, with no `accounts`. An address a request
  // did not pin names nobody; the request is resolved by the roles it names, or times out.
  test(
    'APP-AUTOMATION-ACTION-APPROVAL-REQUEST-007: a request recorded before approvers were pinned cannot be approved through an address registered since, and its roles still resolve it',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signUp,
      signIn,
      executeQuery,
    }) => {
      // GIVEN: Bob's claim waits on the manager named by email, and the request is stored without
      // pinned accounts — its list naming the manager and the admin role, with no account for the
      // address
      await startServerWithSchema(expenseClaimsApp)
      await createAuthenticatedAdmin({ email: CAROL, name: 'Carol Dupuis' })
      await createAuthenticatedMember({ email: BOB, name: 'Bob Leroy' })
      await signIn({ email: BOB, password: PASSWORD })
      const { runId, approvalId } = await submitClaim(request, executeQuery, 'manager-sign-off', {
        title: 'Train to Lille',
        amount: 96,
      })
      await executeQuery(
        `UPDATE system.automation_approval_requests
         SET approvers = '["ALICE@expenses.test", "admin"]'::jsonb WHERE id = $1`,
        [approvalId]
      )

      // WHEN: someone registers the manager's address and tries to approve it
      await signUp({ email: ALICE, password: PASSWORD, name: 'Alice Martin' })
      await signIn({ email: ALICE, password: PASSWORD })
      const pendingForNewcomer = await request.get('/api/automations/approvals?status=pending')
      const byNewcomer = await request.post(
        `/api/automations/runs/${runId}/approvals/${approvalId}/approve`
      )

      // THEN: the new account is not offered the request, and approving it is
      // refused as if it did not exist
      expect(
        ((await pendingForNewcomer.json()) as { approvals: readonly unknown[] }).approvals
      ).toEqual([])
      expect(byNewcomer.status()).toBe(404)
      expect(await claimTitles(request)).toEqual([])

      // WHEN (control): an admin, whom the request names by role, approves it
      await signIn({ email: CAROL, password: PASSWORD })
      const byAdmin = await request.post(
        `/api/automations/runs/${runId}/approvals/${approvalId}/approve`
      )

      // THEN: the approval is accepted and the claim is recorded
      expect(byAdmin.status()).toBe(200)
      await expect.poll(() => claimTitles(request)).toEqual(['Train to Lille'])
    }
  )

  // A request that names addresses only, with no pinned account and no timeout, is resolvable by
  // none of the people it names. An admin may resolve any request: the operator's way out of a
  // run nobody else can release.
  test(
    'APP-AUTOMATION-ACTION-APPROVAL-REQUEST-008: an admin resolves a request that names nobody who can still answer it, while a member it does not name stays refused',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      executeQuery,
    }) => {
      // GIVEN: Bob's claim waits on the manager named by email, stored without pinned accounts —
      // its list the manager's address alone, with no account for it — and no timeout
      await startServerWithSchema(expenseClaimsApp)
      await createAuthenticatedAdmin({ email: CAROL, name: 'Carol Dupuis' })
      await createAuthenticatedMember({ email: BOB, name: 'Bob Leroy' })
      await signIn({ email: BOB, password: PASSWORD })
      const { runId, approvalId } = await submitClaim(request, executeQuery, 'manager-sign-off', {
        title: 'Hotel in Nantes',
        amount: 184,
      })
      await executeQuery(
        `UPDATE system.automation_approval_requests
         SET approvers = '["ALICE@expenses.test"]'::jsonb, expires_at = NULL WHERE id = $1`,
        [approvalId]
      )

      // WHEN (control): Bob, a member the request does not name, tries to approve it
      const byBob = await request.post(
        `/api/automations/runs/${runId}/approvals/${approvalId}/approve`
      )

      // THEN: he is refused as if it did not exist
      expect(byBob.status()).toBe(404)

      // WHEN: Carol, an admin the request does not name either, lists what waits
      // and approves it
      await signIn({ email: CAROL, password: PASSWORD })
      const pending = await request.get('/api/automations/approvals?status=pending')
      const byAdmin = await request.post(
        `/api/automations/runs/${runId}/approvals/${approvalId}/approve`
      )

      // THEN: the request is offered to her, her approval is accepted, and the
      // run resumes to record the claim
      const offered = (await pending.json()) as {
        approvals: ReadonlyArray<{ approvalId?: string; id?: string }>
      }
      expect(offered.approvals.map((a) => a.approvalId ?? a.id)).toContain(approvalId)
      expect(byAdmin.status()).toBe(200)
      await expect.poll(() => claimTitles(request)).toEqual(['Hotel in Nantes'])
    }
  )

  // The admin who may resolve a request is an admin-EQUIVALENT role — write authority — for
  // `all-admins` and for the release override alike (DEC-222); a read-only operator is never one.
  test(
    'APP-AUTOMATION-ACTION-APPROVAL-REQUEST-009: a read-only operator can neither see nor resolve an approval request, while an admin resolves it',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      executeQuery,
    }) => {
      // GIVEN: Bob files two claims — one waiting on the manager named by email (a request with
      // no pinned account and no timeout, that only an admin can release) and one waiting on all
      // admins — while Dan holds the read-only operator role `admin-viewer`
      await startServerWithSchema(expenseClaimsApp)
      await createAuthenticatedAdmin({ email: CAROL, name: 'Carol Dupuis' })
      const dan = await createAuthenticatedMember({
        email: 'dan@expenses.test',
        name: 'Dan Morel',
      })
      await executeQuery(`UPDATE auth.user SET role = 'admin-viewer' WHERE id = $1`, [dan.user.id])
      await createAuthenticatedMember({ email: BOB, name: 'Bob Leroy' })
      await signIn({ email: BOB, password: PASSWORD })
      const hotel = await submitClaim(request, executeQuery, 'manager-sign-off', {
        title: 'Hotel in Nantes',
        amount: 184,
      })
      await executeQuery(
        `UPDATE system.automation_approval_requests
         SET approvers = '["ALICE@expenses.test"]'::jsonb, expires_at = NULL WHERE id = $1`,
        [hotel.approvalId]
      )
      const taxi = await submitClaim(request, executeQuery, 'finance-sign-off', {
        title: 'Taxi to the airport',
        amount: 42,
      })

      // WHEN: Dan, the read-only operator, lists what waits and tries to
      // approve both requests
      await signIn({ email: 'dan@expenses.test', password: PASSWORD })
      const offeredToDan = await request.get('/api/automations/approvals?status=pending')
      const hotelByDan = await request.post(
        `/api/automations/runs/${hotel.runId}/approvals/${hotel.approvalId}/approve`
      )
      const taxiByDan = await request.post(
        `/api/automations/runs/${taxi.runId}/approvals/${taxi.approvalId}/approve`
      )

      // THEN: nothing is offered to him, and both approvals are answered as if
      // they did not exist — no claim is recorded
      expect(offeredToDan.status()).toBe(200)
      const danList = (await offeredToDan.json()) as { approvals: readonly unknown[] }
      expect(danList.approvals).toEqual([])
      expect(hotelByDan.status()).toBe(404)
      expect(taxiByDan.status()).toBe(404)

      // WHEN (control): Carol, an admin, lists what waits and approves both
      await signIn({ email: CAROL, password: PASSWORD })
      const offeredToCarol = await request.get('/api/automations/approvals?status=pending')
      const hotelByCarol = await request.post(
        `/api/automations/runs/${hotel.runId}/approvals/${hotel.approvalId}/approve`
      )
      const taxiByCarol = await request.post(
        `/api/automations/runs/${taxi.runId}/approvals/${taxi.approvalId}/approve`
      )

      // THEN: both requests were offered to her, both approvals are accepted,
      // and both runs resume to record their claims
      const carolList = (await offeredToCarol.json()) as {
        approvals: ReadonlyArray<{ approvalId?: string; id?: string }>
      }
      expect(carolList.approvals.map((a) => a.approvalId ?? a.id).sort()).toEqual(
        [hotel.approvalId, taxi.approvalId].sort()
      )
      expect(hotelByCarol.status()).toBe(200)
      expect(taxiByCarol.status()).toBe(200)
      await expect
        .poll(() => claimTitles(request))
        .toEqual(['Hotel in Nantes', 'Taxi to the airport'])
    }
  )

  // An approval request's message is masked as the step record is, before it is stored (DEC-1437)
  // — so every road that shows it (the approvals list, the email, the stored row) carries the
  // mask.
  test(
    'APP-AUTOMATION-ACTION-APPROVAL-REQUEST-010: a message templated from a secret an earlier step answered and from a `$env` value is stored, listed and emailed with both masked, as the run history shows them',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      executeQuery,
      mailpit,
    }) => {
      // GIVEN: the expense desk, Maya a member who approves partner access by
      // address, and Carol an admin who reads the run history
      await startServerWithSchema(expenseClaimsApp)
      const maya = mailpit.email('maya-partners')
      await createAuthenticatedMember({ email: maya, name: 'Maya Laurent' })
      await createAuthenticatedAdmin({ email: CAROL, name: 'Carol Dupuis' })

      // WHEN: a partner's sign-in client is registered and Maya is asked to
      // hand over its secret and the ledger key
      const started = await request.post('/api/automations/partner-access/webhook', {
        headers: { Authorization: `Bearer ${PARTNER_DESK_TOKEN}` },
        data: { partner: 'Atelier CRM', manager: maya },
      })
      expect(started.status()).toBe(200)
      let pending: { id: string; runId: string; message: string } | undefined
      await expect
        .poll(async () => {
          const rows = await executeQuery(
            `SELECT a.id, a.run_id AS "runId", a.message FROM system.automation_approval_requests a
               JOIN system.automation_runs r ON r.id = a.run_id
               JOIN system.automation_definitions d ON d.id = r.automation_id
              WHERE d.name = 'partner-access' AND a.status = 'pending'`
          )
          pending = rows.rows[0] as typeof pending
          return pending !== undefined
        })
        .toBe(true)
      const expected = 'Give Atelier CRM client secret *** and ledger key ***?'

      // THEN: the request is stored with both values masked
      expect(pending!.message).toBe(expected)

      // AND (the standard the request follows): the run history an admin reads
      // shows the client secret masked, and never the ledger key
      await signIn({ email: CAROL, password: PASSWORD })
      const detail = (await (
        await request.get(`/api/automations/runs/${pending!.runId}`)
      ).json()) as { steps: ReadonlyArray<{ name: string; output?: { clientSecret?: string } }> }
      const registered = detail.steps.find((step) => step.name === 'partnerClient')
      expect(registered?.output?.clientSecret).toBe('***')
      expect(JSON.stringify(detail)).not.toContain(LEDGER_API_KEY)

      // AND: Maya is listed the request with the masked message
      await signIn({ email: maya, password: PASSWORD })
      const listed = await request.get('/api/automations/approvals?status=pending')
      expect(listed.status()).toBe(200)
      const { approvals } = (await listed.json()) as {
        approvals: ReadonlyArray<{ approvalId: string; message: string }>
      }
      expect(approvals.find((a) => a.approvalId === pending!.id)?.message).toBe(expected)

      // AND: the email she receives carries the masked message, never the key
      const email = await mailpit.waitForEmail(
        (message: { To: ReadonlyArray<{ Address: string }> }) => message.To[0]?.Address === maya
      )
      expect(email.HTML).toContain('client secret *** and ledger key ***')
      expect(email.HTML).not.toContain(LEDGER_API_KEY)
      expect(email.Text).not.toContain(LEDGER_API_KEY)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APPROVAL-TIMEOUT-010: a minimal run ended while waiting for an answer keeps its row alone, whether it is rejected, its time runs out or it is cancelled',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: claims waiting on an admin's answer, on a trigger keeping minimal history
      await startServerWithSchema({
        name: 'expense-claims',
        auth: { strategies: [{ type: 'emailAndPassword' as const }] },
        automations: [
          {
            name: 'claim-sign-off',
            trigger: {
              type: 'webhook' as const,
              method: 'POST' as const,
              history: 'minimal' as const,
            },
            actions: [
              {
                name: 'askFinance',
                type: 'approval' as const,
                operator: 'request' as const,
                props: {
                  approvers: 'all-admins' as const,
                  message: 'Approve the claim {{trigger.data.title}}?',
                  timeout: '72h',
                  onTimeout: 'reject' as const,
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()
      const fileClaim = async (title: string) => {
        const before = await executeQuery(
          "SELECT id FROM system.automation_runs WHERE status = 'waiting-approval'"
        )
        const known = new Set(before.rows.map((row: { id: string }) => row.id))
        const filed = await request.post('/api/automations/claim-sign-off/webhook', {
          data: { title },
        })
        expect(filed.ok()).toBeTruthy()
        const waiting = async () =>
          (
            await executeQuery(
              "SELECT id FROM system.automation_runs WHERE status = 'waiting-approval'"
            )
          ).rows
            .map((row: { id: string }) => row.id)
            .find((id: string) => !known.has(id))
        await expect.poll(waiting).toBeTruthy()
        const runId = (await waiting()) as string
        const pending = await executeQuery(
          'SELECT id FROM system.automation_approval_requests WHERE run_id = $1',
          [runId]
        )
        return { runId, approvalId: String(pending.rows[0]?.id) }
      }
      const kept = async (runId: string) => {
        const run = await executeQuery(
          'SELECT status, trigger_data FROM system.automation_runs WHERE id = $1',
          [runId]
        )
        const steps = await executeQuery(
          'SELECT count(*)::int AS kept FROM system.automation_run_steps WHERE run_id = $1',
          [runId]
        )
        return {
          status: run.rows[0]?.status,
          holdsEvent: run.rows[0]?.trigger_data !== null,
          steps: steps.rows[0]?.kept,
        }
      }
      const declined = await fileClaim('Spa weekend')
      const unanswered = await fileClaim('Taxi to Orly')
      const withdrawn = await fileClaim('Client dinner in Lyon')

      // WHEN: finance rejects the first
      const reject = await request.post(
        `/api/automations/runs/${declined.runId}/approvals/${declined.approvalId}/reject`
      )
      expect(reject.status()).toBe(200)

      // THEN: it is rejected with its row alone
      expect(await kept(declined.runId)).toEqual({
        status: 'rejected',
        holdsEvent: false,
        steps: 0,
      })

      // WHEN: the second one's time runs out
      await executeQuery(
        'UPDATE system.automation_approval_requests SET expires_at = $1 WHERE id = $2',
        [new Date(Date.now() - 60 * 60 * 1000).toISOString(), unanswered.approvalId]
      )
      const sweep = await request.post('/api/internal/automations/expire-approvals', {
        headers: INTERNAL_SCHEDULER_HEADERS,
      })
      expect(sweep.status()).toBe(200)

      // THEN: it is closed with its row alone
      await expect
        .poll(async () => kept(unanswered.runId))
        .toEqual({ status: 'rejected', holdsEvent: false, steps: 0 })

      // WHEN: an admin cancels the third
      const cancel = await request.post(`/api/automations/runs/${withdrawn.runId}/cancel`)
      expect(cancel.status()).toBe(200)

      // THEN: it is cancelled with its row alone
      expect(await kept(withdrawn.runId)).toEqual({
        status: 'cancelled',
        holdsEvent: false,
        steps: 0,
      })
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  test(
    'APP-AUTOMATION-ACTION-APPROVAL-REQUEST-REGRESSION: user can complete full approval workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      createAuthenticatedMember,
      signIn,
      signUp,
      mailpit,
    }) => {
      // A long workflow: a limit well above its usual duration
      test.setTimeout(360_000)

      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'refund-workflow',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'requireApproval',
                type: 'approval',
                operator: 'request',
                props: {
                  approvers: 'all-admins',
                  message: 'Approve refund of ${{trigger.data.amount}}?',
                  timeout: '24h',
                  onTimeout: 'reject',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-ACTION-APPROVAL-REQUEST-001: sends request to approvers', async () => {
        const response = await request.post('/api/automations/refund-workflow/webhook', {
          data: { amount: 150 },
        })
        expect(response.status()).toBe(200)

        const count = await executeQuery(
          `SELECT COUNT(*)::int AS c FROM system.automation_approval_requests WHERE status = 'pending'`
        )
        expect(count.rows[0].c).toBeGreaterThanOrEqual(1)
      })

      await test.step('APP-AUTOMATION-ACTION-APPROVAL-REQUEST-002: supports timeout config', async () => {
        const response = await request.post('/api/automations/refund-workflow/webhook', {
          data: { amount: 500 },
        })
        expect(response.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-ACTION-APPROVAL-REQUEST-SQLITE-001: an approval request persists under SQLite', async () => {
        // Own boot for the SQLite lane. `status: 'pending'` can only come back
        // from a real INSERT into the approval-request table — a 501/no-op
        // stub on the SQLite branch could not produce it.
        await startServerWithSchema(
          {
            name: 'sqlite-approval-request-regression',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [
              {
                name: 'refund-workflow-sqlite',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: 'requireApproval',
                    type: 'approval',
                    operator: 'request',
                    props: {
                      approvers: 'all-admins',
                      message: 'Approve refund of ${{trigger.data.amount}}?',
                      timeout: '24h',
                      onTimeout: 'reject',
                    },
                  },
                ],
              },
            ],
          },
          { databaseEngine: 'sqlite' }
        )
        await createAuthenticatedAdmin({ email: 'sqlite-approval-admin@example.com' })

        const response = await request.post('/api/automations/refund-workflow-sqlite/webhook', {
          data: { amount: 150, customerId: 'cust-789' },
        })
        expect([200, 202]).toContain(response.status())
        expect((await webhookAnswerWithRunOutput(request, response)).output?.status).toBe('pending')
      })

      // ── Story 2: APP-AUTOMATION-ACTION-APPROVAL-RESUME-REGRESSION
      {
        let approveRunId = ''
        let approveApprovalId = ''

        await test.step('APP-AUTOMATION-ACTION-APPROVAL-RESUME-REGRESSION: an approval pauses, then approve resumes and reject terminates the run', async () => {
          await startServerWithSchema(pauseResumeApp, { freshDatabase: true })
          await createAuthenticatedAdmin()
        })

        await test.step('APP-AUTOMATION-ACTION-APPROVAL-RESUME-001 + APP-AUTOMATION-ACTION-APPROVAL-RESUME-004: approval pauses the run (downstream action withheld)', async () => {
          const response = await request.post('/api/automations/gated-provision/webhook', {
            data: { subject: 'reg-approve' },
          })
          expect(response.status()).toBe(200)
          const body = await response.json()
          approveRunId = body.id ?? body.runId
          expect(approveRunId).toBeTruthy()

          const pending = await executeQuery(
            `SELECT id, run_id FROM system.automation_approval_requests
           WHERE message LIKE $1 AND status = 'pending'
           ORDER BY created_at DESC LIMIT 1`,
            ['%reg-approve%']
          )
          expect(pending.rows).toHaveLength(1)
          approveApprovalId = pending.rows[0].id as string

          // APP-AUTOMATION-ACTION-APPROVAL-RESUME-004: the pending row links to the run.
          expect(pending.rows[0].run_id).toBe(approveRunId)

          const rowsRes = await request.get('/api/tables/provisioned/records')
          const rowsBody = (await rowsRes.json()) as { records?: ReadonlyArray<unknown> }
          expect(rowsBody.records ?? []).toHaveLength(0)
        })

        await test.step('APP-AUTOMATION-ACTION-APPROVAL-RESUME-002: approve resumes the run and runs the downstream action', async () => {
          const approveRes = await request.post(
            `/api/automations/runs/${approveRunId}/approvals/${approveApprovalId}/approve`
          )
          expect(approveRes.status()).toBe(200)

          await expect
            .poll(async () => {
              const res = await request.get('/api/tables/provisioned/records')
              if (!res.ok()) return -1
              const b = (await res.json()) as { records?: ReadonlyArray<unknown> }
              return b.records?.length ?? 0
            })
            .toBeGreaterThan(0)
        })

        await test.step('APP-AUTOMATION-ACTION-APPROVAL-RESUME-003: reject terminates a second run without running the downstream action', async () => {
          const response = await request.post('/api/automations/gated-provision/webhook', {
            data: { subject: 'reg-reject' },
          })
          const body = await response.json()
          const rejectRunId = body.id ?? body.runId

          const pending = await executeQuery(
            `SELECT id FROM system.automation_approval_requests
           WHERE message LIKE $1 AND status = 'pending'
           ORDER BY created_at DESC LIMIT 1`,
            ['%reg-reject%']
          )
          const rejectApprovalId = pending.rows[0].id as string

          const rejectRes = await request.post(
            `/api/automations/runs/${rejectRunId}/approvals/${rejectApprovalId}/reject`
          )
          expect(rejectRes.status()).toBe(200)

          // The rejected run never provisions — `provisioned` holds only the row
          // written by the approved run above (exactly one), not a second one.
          await expect
            .poll(async () => {
              const rows = await executeQuery(
                `SELECT status FROM system.automation_approval_requests WHERE message LIKE $1`,
                ['%reg-reject%']
              )
              return rows.rows[0]?.status
            })
            .toBe('rejected')

          const rowsRes = await request.get('/api/tables/provisioned/records')
          const rowsBody = (await rowsRes.json()) as { records?: ReadonlyArray<unknown> }
          expect(rowsBody.records ?? []).toHaveLength(1)
        })
      }

      // ── Story 3: APP-AUTOMATION-ACTION-APPROVAL-REQUEST-REGRESSION-2
      {
        let managerRun = { runId: '', approvalId: '' }

        await test.step('APP-AUTOMATION-ACTION-APPROVAL-REQUEST-REGRESSION-2: a claimant cannot approve their own claim, the named manager can, and a request for all admins waits for an admin', async () => {
          await startServerWithSchema(expenseClaimsApp, { freshDatabase: true })
          await createAuthenticatedMember({ email: ALICE, name: 'Alice Martin' })
          await createAuthenticatedAdmin({ email: CAROL, name: 'Carol Petit' })
          await createAuthenticatedMember({ email: BOB, name: 'Bob Leroy' })
        })

        await test.step('APP-AUTOMATION-ACTION-APPROVAL-REQUEST-003: the claimant cannot resolve the request waiting on the manager', async () => {
          managerRun = await submitClaim(request, executeQuery, 'manager-sign-off', {
            title: 'Hotel in Bordeaux',
            amount: 212,
          })
          const base = `/api/automations/runs/${managerRun.runId}/approvals/${managerRun.approvalId}`
          expect((await request.post(`${base}/approve`)).status()).toBe(404)
          expect((await request.post(`${base}/reject`)).status()).toBe(404)
          // read from the run table: the refused caller may not read this run (RUNS-026)
          const run = await executeQuery(
            'SELECT status FROM system.automation_runs WHERE id = $1',
            [managerRun.runId]
          )
          expect(run.rows[0]?.status).toBe('waiting-approval')
          expect(await claimTitles(request)).toEqual([])
        })

        await test.step('APP-AUTOMATION-ACTION-APPROVAL-REQUEST-004: the named manager approves and the claim is recorded', async () => {
          await signIn({ email: ALICE, password: PASSWORD })
          const approve = await request.post(
            `/api/automations/runs/${managerRun.runId}/approvals/${managerRun.approvalId}/approve`
          )
          expect(approve.status()).toBe(200)
          await expect.poll(() => claimTitles(request)).toEqual(['Hotel in Bordeaux'])
        })

        await test.step('APP-AUTOMATION-ACTION-APPROVAL-REQUEST-005: a request for all admins is refused to a member and resolved by an admin', async () => {
          await signIn({ email: BOB, password: PASSWORD })
          const financeRun = await submitClaim(request, executeQuery, 'finance-sign-off', {
            title: 'Laptop replacement',
            amount: 1890,
          })
          const approveUrl = `/api/automations/runs/${financeRun.runId}/approvals/${financeRun.approvalId}/approve`
          await signIn({ email: ALICE, password: PASSWORD })
          expect((await request.post(approveUrl)).status()).toBe(404)
          expect(await claimTitles(request)).toEqual(['Hotel in Bordeaux'])
          await signIn({ email: CAROL, password: PASSWORD })
          expect((await request.post(approveUrl)).status()).toBe(200)
          await expect
            .poll(() => claimTitles(request))
            .toEqual(['Hotel in Bordeaux', 'Laptop replacement'])
        })
      }

      // ── Story 4: APP-AUTOMATION-ACTION-APPROVAL-RESUME-REGRESSION-2
      {
        await test.step('APP-AUTOMATION-ACTION-APPROVAL-RESUME-REGRESSION-2: a manager approves one request and rejects another, and both outcomes are recorded', async () => {
          await startServerWithSchema(decisionApp, { freshDatabase: true })
          await createAuthenticatedAdmin()
        })

        await test.step('APP-AUTOMATION-ACTION-APPROVAL-RESUME-006: an approval is recorded', async () => {
          const { runId, approvalId } = await fileTimeOff(request, executeQuery, 'Aiko 3-7 Nov')
          await request.post(`/api/automations/runs/${runId}/approvals/${approvalId}/approve`)
          await expectRecordedDecision(executeQuery, 'Aiko 3-7 Nov', 'approved')
        })

        await test.step('APP-AUTOMATION-ACTION-APPROVAL-RESUME-005: a rejection is recorded', async () => {
          const { runId, approvalId } = await fileTimeOff(request, executeQuery, 'Dmitri 12-14 Oct')
          await request.post(`/api/automations/runs/${runId}/approvals/${approvalId}/reject`)
          await expectRecordedDecision(executeQuery, 'Dmitri 12-14 Oct', 'rejected')
        })
      }

      // ── Story 5: APP-AUTOMATION-ACTION-APPROVAL-TIMEOUT-REGRESSION
      {
        let taxi = { runId: '', approvalId: '' }
        let train = { runId: '', approvalId: '' }

        const { finance } =
          await test.step('APP-AUTOMATION-ACTION-APPROVAL-TIMEOUT-REGRESSION: claims nobody answers are closed by their timeout, on demand, on schedule and at boot, and a late answer is refused', async () => {
            test.slow()
            await startServerWithSchema(TIMEOUT_EXPENSES, { freshDatabase: true })
            const { user: finance } = await createAuthenticatedAdmin()
            return { finance }
          })

        await test.step('APP-AUTOMATION-ACTION-APPROVAL-TIMEOUT-001: an unanswered request is rejected and the run stops', async () => {
          taxi = await pauseOnApproval(
            request,
            executeQuery,
            'reject-if-unanswered',
            'Taxi to Orly'
          )
          await expireApproval(executeQuery, taxi.approvalId)
          await expectSweepResolves(request, executeQuery, [taxi.approvalId])
          expect(await approvalAndRun(executeQuery, taxi)).toEqual({
            approval: 'rejected',
            run: 'rejected',
          })
          expect(await recordedClaims(executeQuery)).toEqual([])
        })

        await test.step('APP-AUTOMATION-ACTION-APPROVAL-TIMEOUT-003: a request inside its timeout stays paused', async () => {
          const stale = await pauseOnApproval(
            request,
            executeQuery,
            'reject-if-unanswered',
            'Conference ticket'
          )
          train = await pauseOnApproval(
            request,
            executeQuery,
            'reject-if-unanswered',
            'Train to Lyon'
          )
          await expireApproval(executeQuery, stale.approvalId)
          await expectSweepResolves(request, executeQuery, [stale.approvalId])
          expect(await approvalAndRun(executeQuery, train)).toEqual({
            approval: 'pending',
            run: 'waiting-approval',
          })
        })

        await test.step('APP-AUTOMATION-ACTION-APPROVAL-TIMEOUT-002: with onTimeout approve the run continues', async () => {
          const toner = await pauseOnApproval(
            request,
            executeQuery,
            'approve-if-unanswered',
            'Printer toner'
          )
          await expireApproval(executeQuery, toner.approvalId)
          await expectSweepResolves(request, executeQuery, [toner.approvalId])
          await expect.poll(() => recordedClaims(executeQuery)).toEqual(['Printer toner'])
        })

        await test.step('APP-AUTOMATION-ACTION-APPROVAL-TIMEOUT-006: a late answer is refused', async () => {
          const chair = await pauseOnApproval(
            request,
            executeQuery,
            'reject-if-unanswered',
            'New office chair'
          )
          await expireApproval(executeQuery, chair.approvalId)
          const late = await request.post(
            `/api/automations/runs/${chair.runId}/approvals/${chair.approvalId}/approve`
          )
          expect(late.status()).toBe(409)
          expect(((await late.json()) as { status: string }).status).toBe('rejected')
          expect(await recordedClaims(executeQuery)).toEqual(['Printer toner'])
        })

        await test.step('APP-AUTOMATION-ACTION-APPROVAL-TIMEOUT-007: the run log tells a timeout from a person', async () => {
          expect(await approvalStepOutput(request, taxi.runId, 'askFinance')).toMatchObject({
            decision: 'rejected',
            resolvedBy: 'timeout',
          })
          const reject = await request.post(
            `/api/automations/runs/${train.runId}/approvals/${train.approvalId}/reject`
          )
          expect(reject.status()).toBe(200)
          expect(await approvalStepOutput(request, train.runId, 'askFinance')).toMatchObject({
            decision: 'rejected',
            resolvedBy: 'user',
            resolverId: finance.id,
          })
        })

        await test.step('APP-AUTOMATION-ACTION-APPROVAL-TIMEOUT-005: the scheduled sweep closes an expired request within a minute', async () => {
          const dinner = await pauseOnApproval(
            request,
            executeQuery,
            'reject-if-unanswered',
            'Client dinner'
          )
          await expireApproval(executeQuery, dinner.approvalId)
          await expect
            .poll(async () => approvalAndRun(executeQuery, dinner), {
              timeout: 75_000,
              intervals: [5000],
            })
            .toEqual({ approval: 'rejected', run: 'rejected' })
        })

        await test.step('APP-AUTOMATION-ACTION-APPROVAL-TIMEOUT-004: a request that expired while the server was down is closed at boot', async () => {
          const hotel = await pauseOnApproval(
            request,
            executeQuery,
            'reject-if-unanswered',
            'Hotel in Nantes'
          )
          await expireApproval(executeQuery, hotel.approvalId)
          // Re-boot: the expired request is closed at boot
          await startServerWithSchema(TIMEOUT_EXPENSES)
          await expect
            .poll(async () => approvalAndRun(executeQuery, hotel), { timeout: 20_000 })
            .toEqual({ approval: 'rejected', run: 'rejected' })
          expect(await recordedClaims(executeQuery)).toEqual(['Printer toner'])
        })
      }

      // ── Story 6: APP-AUTOMATION-ACTION-APPROVAL-REQUEST-REGRESSION-3
      {
        const { runId, approvalId } =
          await test.step('APP-AUTOMATION-ACTION-APPROVAL-REQUEST-REGRESSION-3: an approver named by email is the account that held the address when the request was made', async () => {
            await startServerWithSchema(expenseClaimsApp, { freshDatabase: true })
            await createAuthenticatedMember({ email: BOB, name: 'Bob Leroy' })
            await signIn({ email: BOB, password: PASSWORD })
            const { runId, approvalId } = await submitClaim(
              request,
              executeQuery,
              'manager-sign-off',
              {
                title: 'Hotel in Bordeaux',
                amount: 412,
              }
            )
            return { runId, approvalId }
          })

        await test.step('APP-AUTOMATION-ACTION-APPROVAL-REQUEST-006: an account registered with the approver email after the request was made cannot approve it', async () => {
          await signUp({ email: ALICE, password: PASSWORD, name: 'Alice Martin' })
          await signIn({ email: ALICE, password: PASSWORD })
          const approve = await request.post(
            `/api/automations/runs/${runId}/approvals/${approvalId}/approve`
          )
          expect(approve.status()).toBe(404)
          expect(await claimTitles(request)).toEqual([])
        })
      }

      // ── Story 7: APP-AUTOMATION-ACTION-APPROVAL-REQUEST-REGRESSION-4
      {
        const { runId, approvalId } =
          await test.step('APP-AUTOMATION-ACTION-APPROVAL-REQUEST-REGRESSION-4: an address registered after a request was recorded never approves it, whenever the request was recorded', async () => {
            await startServerWithSchema(expenseClaimsApp, { freshDatabase: true })
            await createAuthenticatedAdmin({ email: CAROL, name: 'Carol Dupuis' })
            await createAuthenticatedMember({ email: BOB, name: 'Bob Leroy' })
            await signIn({ email: BOB, password: PASSWORD })
            const { runId, approvalId } = await submitClaim(
              request,
              executeQuery,
              'manager-sign-off',
              {
                title: 'Train to Lille',
                amount: 96,
              }
            )
            return { runId, approvalId }
          })

        await test.step('APP-AUTOMATION-ACTION-APPROVAL-REQUEST-007: a request recorded before approvers were pinned cannot be approved through an address registered since, and its roles still resolve it', async () => {
          await executeQuery(
            `UPDATE system.automation_approval_requests
           SET approvers = '["ALICE@expenses.test", "admin"]'::jsonb WHERE id = $1`,
            [approvalId]
          )
          await signUp({ email: ALICE, password: PASSWORD, name: 'Alice Martin' })
          await signIn({ email: ALICE, password: PASSWORD })
          const byNewcomer = await request.post(
            `/api/automations/runs/${runId}/approvals/${approvalId}/approve`
          )
          expect(byNewcomer.status()).toBe(404)
          await signIn({ email: CAROL, password: PASSWORD })
          const byAdmin = await request.post(
            `/api/automations/runs/${runId}/approvals/${approvalId}/approve`
          )
          expect(byAdmin.status()).toBe(200)
          await expect.poll(() => claimTitles(request)).toEqual(['Train to Lille'])
        })
      }

      // ── Story 8: APP-AUTOMATION-ACTION-APPROVAL-REQUEST-REGRESSION-5
      {
        const { runId, approvalId } =
          await test.step('APP-AUTOMATION-ACTION-APPROVAL-REQUEST-REGRESSION-5: a request nobody named can still answer is released by an admin', async () => {
            await startServerWithSchema(expenseClaimsApp, { freshDatabase: true })
            await createAuthenticatedAdmin({ email: CAROL, name: 'Carol Dupuis' })
            await createAuthenticatedMember({ email: BOB, name: 'Bob Leroy' })
            await signIn({ email: BOB, password: PASSWORD })
            const { runId, approvalId } = await submitClaim(
              request,
              executeQuery,
              'manager-sign-off',
              {
                title: 'Hotel in Nantes',
                amount: 184,
              }
            )
            return { runId, approvalId }
          })

        await test.step('APP-AUTOMATION-ACTION-APPROVAL-REQUEST-008: an admin resolves a request that names nobody who can still answer it, while a member it does not name stays refused', async () => {
          await executeQuery(
            `UPDATE system.automation_approval_requests
           SET approvers = '["ALICE@expenses.test"]'::jsonb, expires_at = NULL WHERE id = $1`,
            [approvalId]
          )
          const approveUrl = `/api/automations/runs/${runId}/approvals/${approvalId}/approve`
          expect((await request.post(approveUrl)).status()).toBe(404)
          await signIn({ email: CAROL, password: PASSWORD })
          expect((await request.post(approveUrl)).status()).toBe(200)
          await expect.poll(() => claimTitles(request)).toEqual(['Hotel in Nantes'])
        })
      }

      // ── Story 9: APP-AUTOMATION-ACTION-APPROVAL-REQUEST-REGRESSION-6
      {
        const { taxi } =
          await test.step('APP-AUTOMATION-ACTION-APPROVAL-REQUEST-REGRESSION-6: a read-only operator never resolves a request, and an admin still does', async () => {
            await startServerWithSchema(expenseClaimsApp, { freshDatabase: true })
            await createAuthenticatedAdmin({ email: CAROL, name: 'Carol Dupuis' })
            const dan = await createAuthenticatedMember({
              email: 'dan@expenses.test',
              name: 'Dan Morel',
            })
            await executeQuery(`UPDATE auth.user SET role = 'admin-viewer' WHERE id = $1`, [
              dan.user.id,
            ])
            await createAuthenticatedMember({ email: BOB, name: 'Bob Leroy' })
            await signIn({ email: BOB, password: PASSWORD })
            const taxi = await submitClaim(request, executeQuery, 'finance-sign-off', {
              title: 'Taxi to the airport',
              amount: 42,
            })
            return { taxi }
          })

        await test.step('APP-AUTOMATION-ACTION-APPROVAL-REQUEST-009: a read-only operator can neither see nor resolve an approval request, while an admin resolves it', async () => {
          const approveUrl = `/api/automations/runs/${taxi.runId}/approvals/${taxi.approvalId}/approve`
          await signIn({ email: 'dan@expenses.test', password: PASSWORD })
          const offered = await request.get('/api/automations/approvals?status=pending')
          expect(((await offered.json()) as { approvals: readonly unknown[] }).approvals).toEqual(
            []
          )
          expect((await request.post(approveUrl)).status()).toBe(404)
          await signIn({ email: CAROL, password: PASSWORD })
          expect((await request.post(approveUrl)).status()).toBe(200)
          await expect.poll(() => claimTitles(request)).toEqual(['Taxi to the airport'])
        })

        await test.step('APP-AUTOMATION-ACTION-APPROVAL-REQUEST-010: a message templated from a secret an earlier step answered and from a `$env` value is stored, listed and emailed with both masked', async () => {
          const maya = mailpit.email('maya-partners')
          await createAuthenticatedMember({ email: maya, name: 'Maya Laurent' })
          const started = await request.post('/api/automations/partner-access/webhook', {
            headers: { Authorization: `Bearer ${PARTNER_DESK_TOKEN}` },
            data: { partner: 'Atelier CRM', manager: maya },
          })
          expect(started.status()).toBe(200)
          let pending: { id: string; runId: string; message: string } | undefined
          await expect
            .poll(async () => {
              const rows = await executeQuery(
                `SELECT a.id, a.run_id AS "runId", a.message FROM system.automation_approval_requests a
                   JOIN system.automation_runs r ON r.id = a.run_id
                   JOIN system.automation_definitions d ON d.id = r.automation_id
                  WHERE d.name = 'partner-access' AND a.status = 'pending'`
              )
              pending = rows.rows[0] as typeof pending
              return pending !== undefined
            })
            .toBe(true)
          const expected = 'Give Atelier CRM client secret *** and ledger key ***?'
          expect(pending!.message).toBe(expected)
          await signIn({ email: CAROL, password: PASSWORD })
          const detail = (await (
            await request.get(`/api/automations/runs/${pending!.runId}`)
          ).json()) as {
            steps: ReadonlyArray<{ name: string; output?: { clientSecret?: string } }>
          }
          const registered = detail.steps.find((step) => step.name === 'partnerClient')
          expect(registered?.output?.clientSecret).toBe('***')
          expect(JSON.stringify(detail)).not.toContain(LEDGER_API_KEY)
          await signIn({ email: maya, password: PASSWORD })
          const listed = await request.get('/api/automations/approvals?status=pending')
          const { approvals } = (await listed.json()) as {
            approvals: ReadonlyArray<{ approvalId: string; message: string }>
          }
          expect(approvals.find((a) => a.approvalId === pending!.id)?.message).toBe(expected)
          const email = await mailpit.waitForEmail(
            (message: { To: ReadonlyArray<{ Address: string }> }) => message.To[0]?.Address === maya
          )
          expect(email.HTML).toContain('client secret *** and ledger key ***')
          expect(email.HTML).not.toContain(LEDGER_API_KEY)
          expect(email.Text).not.toContain(LEDGER_API_KEY)
        })
      }

      // ── Story 10: APP-AUTOMATION-ACTION-APPROVAL-TIMEOUT-REGRESSION-2
      {
        await test.step('APP-AUTOMATION-ACTION-APPROVAL-TIMEOUT-REGRESSION-2: a timeout must decide approve or reject, and the app says so before it starts — APP-AUTOMATION-ACTION-APPROVAL-TIMEOUT-008: escalate is refused', async () => {
          await expect(
            startServerWithSchema(
              financeApprovalApp({ timeout: '14d', onTimeout: 'escalate' }) as never,
              { freshDatabase: true }
            )
          ).rejects.toThrow(/`?escalate`? is not supported yet/)
        })

        await test.step('APP-AUTOMATION-ACTION-APPROVAL-TIMEOUT-009: a timeout without onTimeout is refused', async () => {
          await expect(
            startServerWithSchema(financeApprovalApp({ timeout: '14d' }) as never)
          ).rejects.toThrow(/`?timeout`? needs `?onTimeout: approve`? or `?onTimeout: reject`?/)
          await startServerWithSchema(financeApprovalApp({}) as never)
        })
      }

      // ── Story 11: APP-AUTOMATION-ACTION-APPROVAL-AUTH-REGRESSION
      {
        await test.step('APP-AUTOMATION-ACTION-APPROVAL-AUTH-REGRESSION: an approval anywhere in an automation needs auth, and the app says so at validation — APP-AUTOMATION-ACTION-APPROVAL-AUTH-001: an approval inside a loop needs auth', async () => {
          const inLoop = await validateApp(claimsApp(approvalInLoop, false))
          expect(inLoop.exitCode, inLoop.output).toBe(1)
          expect(inLoop.output).toContain(APPROVAL_NEEDS_AUTH)
          const withAuth = await validateApp(claimsApp(approvalInLoop, true))
          expect(withAuth.exitCode, withAuth.output).toBe(0)
        })

        await test.step('APP-AUTOMATION-ACTION-APPROVAL-AUTH-002: an approval inside a branch, however deep, needs auth', async () => {
          const inBranch = await validateApp(claimsApp(approvalInBranch([askFinanceStep]), false))
          expect(inBranch.exitCode, inBranch.output).toBe(1)
          expect(inBranch.output).toContain(APPROVAL_NEEDS_AUTH)
          const deep = await validateApp(claimsApp(approvalInBranch(approvalInLoop), false))
          expect(deep.exitCode, deep.output).toBe(1)
          expect(deep.output).toContain(APPROVAL_NEEDS_AUTH)
          const deepWithAuth = await validateApp(claimsApp(approvalInBranch(approvalInLoop), true))
          expect(deepWithAuth.exitCode, deepWithAuth.output).toBe(0)
        })
      }

      // ── Story 12: APP-AUTOMATION-ACTION-APPROVAL-RESUME-REGRESSION-3
      {
        const { runId, approvalId } =
          await test.step('APP-AUTOMATION-ACTION-APPROVAL-RESUME-REGRESSION-3: finance cancels a claim that waits on the manager, and her late approval changes nothing', async () => {
            await startServerWithSchema(expenseClaimsApp, { freshDatabase: true })
            await createAuthenticatedMember({ email: ALICE, name: 'Alice Martin' })
            await createAuthenticatedAdmin({ email: FINANCE_ADMIN, name: 'Inès Garnier' })
            const { runId, approvalId } = await submitClaim(
              request,
              executeQuery,
              'manager-sign-off',
              {
                title: 'Taxi to the airport',
                amount: 42,
              }
            )
            return { runId, approvalId }
          })

        await test.step('APP-AUTOMATION-ACTION-APPROVAL-RESUME-007: cancelling rejects the request', async () => {
          await signIn({ email: FINANCE_ADMIN, password: PASSWORD })
          expect(
            (await request.post(`/api/automations/runs/${runId}/cancel`, { data: {} })).status()
          ).toBe(200)
          await signIn({ email: ALICE, password: PASSWORD })
          const late = await request.post(
            `/api/automations/runs/${runId}/approvals/${approvalId}/approve`
          )
          expect(late.status()).toBe(409)
          expect(await claimTitles(request)).toEqual([])
        })
      }

      await test.step('APP-AUTOMATION-ACTION-APPROVAL-RESUME-008: a failure tolerated inside a loop before the approval keeps the approved run completed-with-errors', async () => {
        await startServerWithSchema(tolerantMailingApp, { freshDatabase: true })
        await createAuthenticatedAdmin({ email: 'ines@atelier-brun.example' })
        const looped = await request.post('/api/automations/mail-contacts-after-sign-off/webhook', {
          data: { subject: 'Lettre d’octobre', contacts: [{ email: 'lea.moreau@example.com' }] },
        })
        const runId = ((await looped.json()) as { id: string }).id
        expect(
          await approveAndSettle(request, executeQuery, 'mail-contacts-after-sign-off', runId)
        ).toBe('completed-with-errors')
      })

      await test.step('APP-AUTOMATION-ACTION-APPROVAL-TIMEOUT-010: a minimal run ended while waiting for an answer keeps its row alone, whether it is rejected, its time runs out or it is cancelled', async () => {
        await startServerWithSchema(
          {
            name: 'expense-claims',
            auth: { strategies: [{ type: 'emailAndPassword' as const }] },
            automations: [
              {
                name: 'claim-sign-off',
                trigger: {
                  type: 'webhook' as const,
                  method: 'POST' as const,
                  history: 'minimal' as const,
                },
                actions: [
                  {
                    name: 'askFinance',
                    type: 'approval' as const,
                    operator: 'request' as const,
                    props: {
                      approvers: 'all-admins' as const,
                      message: 'Approve the claim {{trigger.data.title}}?',
                      timeout: '72h',
                      onTimeout: 'reject' as const,
                    },
                  },
                ],
              },
            ],
          },
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin()
        const waitingIds = async () =>
          (
            await executeQuery(
              "SELECT id FROM system.automation_runs WHERE status = 'waiting-approval'"
            )
          ).rows.map((row: { id: string }) => row.id)
        const fileClaim = async (title: string) => {
          const known = new Set(await waitingIds())
          const filed = await request.post('/api/automations/claim-sign-off/webhook', {
            data: { title },
          })
          expect(filed.ok()).toBeTruthy()
          const fresh = async () => (await waitingIds()).find((id) => !known.has(id))
          await expect.poll(fresh).toBeTruthy()
          const runId = (await fresh()) as string
          const pending = await executeQuery(
            'SELECT id FROM system.automation_approval_requests WHERE run_id = $1',
            [runId]
          )
          return { runId, approvalId: String(pending.rows[0]?.id) }
        }
        const kept = async (runId: string) => {
          const run = await executeQuery(
            'SELECT status, trigger_data FROM system.automation_runs WHERE id = $1',
            [runId]
          )
          const steps = await executeQuery(
            'SELECT count(*)::int AS kept FROM system.automation_run_steps WHERE run_id = $1',
            [runId]
          )
          return {
            status: run.rows[0]?.status,
            holdsEvent: run.rows[0]?.trigger_data !== null,
            steps: steps.rows[0]?.kept,
          }
        }
        const declined = await fileClaim('Spa weekend')
        const unanswered = await fileClaim('Taxi to Orly')
        const withdrawn = await fileClaim('Client dinner in Lyon')

        const reject = await request.post(
          `/api/automations/runs/${declined.runId}/approvals/${declined.approvalId}/reject`
        )
        expect(reject.status()).toBe(200)
        expect(await kept(declined.runId)).toEqual({
          status: 'rejected',
          holdsEvent: false,
          steps: 0,
        })

        await executeQuery(
          'UPDATE system.automation_approval_requests SET expires_at = $1 WHERE id = $2',
          [new Date(Date.now() - 60 * 60 * 1000).toISOString(), unanswered.approvalId]
        )
        const sweep = await request.post('/api/internal/automations/expire-approvals', {
          headers: INTERNAL_SCHEDULER_HEADERS,
        })
        expect(sweep.status()).toBe(200)
        await expect
          .poll(async () => kept(unanswered.runId))
          .toEqual({ status: 'rejected', holdsEvent: false, steps: 0 })

        const cancel = await request.post(`/api/automations/runs/${withdrawn.runId}/cancel`)
        expect(cancel.status()).toBe(200)
        expect(await kept(withdrawn.runId)).toEqual({
          status: 'cancelled',
          holdsEvent: false,
          steps: 0,
        })
      })

      // ── A refund desk: approvals inside branches resume once, in the same run
      await test.step('APP-AUTOMATION-ACTION-APPROVAL-RESUME-009: an approval in a branch resumes past it once, never asked again', async () => {
        await startServerWithSchema(refundDeskApp, { freshDatabase: true })
        await createAuthenticatedAdmin({ email: 'ines@refund-desk.example' })
        const desk = { request, executeQuery }
        const paused = await fileRefund(desk, 'refund-approval', 'ORD-4401', 250)
        await decide(desk, 'refund-approval', paused.id, 'approve')
        await expect.poll(() => logOf(executeQuery, 'ORD-4401')).toEqual(['decision approved'])
        await expect.poll(() => logOf(executeQuery, 'REF-ORD-4401')).toEqual(['refund logged'])
        expect(
          (await requestsOf(executeQuery, 'refund-approval')).map((row) => row.status)
        ).toEqual(['approved'])
      })

      await test.step('APP-AUTOMATION-ACTION-APPROVAL-RESUME-010: two branches deep, a rejection under onReject continue resumes once', async () => {
        const desk = { request, executeQuery }
        const paused = await fileRefund(desk, 'refund-tiers', 'ORD-4402', 400)
        await decide(desk, 'refund-tiers', paused.id, 'reject')
        await expect.poll(() => logOf(executeQuery, 'ORD-4402')).toEqual(['decision rejected'])
        await expect.poll(() => logOf(executeQuery, 'REF-ORD-4402')).toEqual(['refund logged'])
      })

      await test.step('APP-AUTOMATION-ACTION-APPROVAL-RESUME-011: the run that paused is the run that ends, in a branch or at the top level', async () => {
        const desk = { request, executeQuery }
        for (const automation of ['refund-approval', 'refund-flat']) {
          const before = (await refundRuns(executeQuery, automation)).length
          const paused = await fileRefund(desk, automation, `ORD-${automation}`, 300)
          await decide(desk, automation, paused.id, 'approve')
          await expect
            .poll(async () => (await refundRuns(executeQuery, automation)).slice(before))
            .toEqual([{ id: paused.id, status: 'completed' }])
        }
      })

      await test.step('APP-AUTOMATION-ACTION-APPROVAL-RESUME-012: after the pause, earlier outputs and the trigger relationship read as before', async () => {
        const order = await request.post('/api/tables/orders/records', {
          data: { fields: { reference: 'ORD-5001' } },
        })
        const orderId = String(((await order.json()) as { id: string | number }).id)
        await request.post('/api/tables/refunds/records', {
          data: { fields: { amount: 75, for_order: orderId } },
        })
        await expect
          .poll(async () => (await refundRuns(executeQuery, 'refund-on-create')).at(-1)?.status)
          .toBe('waiting-approval')
        const paused = (await refundRuns(executeQuery, 'refund-on-create')).at(-1)!
        await decide({ request, executeQuery }, 'refund-on-create', paused.id, 'approve')
        await expect
          .poll(
            async () =>
              (
                await executeQuery(
                  `SELECT entry, link_before, link_after FROM refund_log WHERE order_ref = $1`,
                  ['ORD-5001']
                )
              ).rows
          )
          .toEqual([{ entry: `order ${orderId}`, link_before: orderId, link_after: orderId }])
      })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APPROVAL-RESUME-005: with onReject continue, rejecting resumes the run and a later step records the rejection',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a time-off approval whose rejection continues the run
      await startServerWithSchema(decisionApp)
      await createAuthenticatedAdmin()
      const { runId, approvalId } = await fileTimeOff(request, executeQuery, 'Dmitri 12-14 Oct')

      // WHEN: the manager rejects it
      const rejected = await request.post(
        `/api/automations/runs/${runId}/approvals/${approvalId}/reject`
      )
      expect(rejected.status()).toBe(200)

      // THEN: the run resumed and the next step recorded "rejected"
      await expectRecordedDecision(executeQuery, 'Dmitri 12-14 Oct', 'rejected')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APPROVAL-RESUME-006: the approval step output names the decision on approval too',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: the same approval
      await startServerWithSchema(decisionApp)
      await createAuthenticatedAdmin()
      const { runId, approvalId } = await fileTimeOff(request, executeQuery, 'Aiko 3-7 Nov')

      // WHEN: the manager approves it
      const approved = await request.post(
        `/api/automations/runs/${runId}/approvals/${approvalId}/approve`
      )
      expect(approved.status()).toBe(200)

      // THEN: the next step recorded "approved" — one step records either outcome
      await expectRecordedDecision(executeQuery, 'Aiko 3-7 Nov', 'approved')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APPROVAL-TIMEOUT-001: a request nobody answers before its timeout is rejected by the engine, and the actions after it never run',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a claim waiting on finance with `timeout: 14d, onTimeout: reject`,
      // whose fourteen days have run out
      await startServerWithSchema(TIMEOUT_EXPENSES)
      await createAuthenticatedAdmin()
      const claim = await pauseOnApproval(
        request,
        executeQuery,
        'reject-if-unanswered',
        'Taxi to Orly'
      )
      await expireApproval(executeQuery, claim.approvalId)

      // WHEN: the expiry sweep runs
      await expectSweepResolves(request, executeQuery, [claim.approvalId])

      // THEN: the request is rejected by its timeout, and the paused run ends
      // as a rejection does
      expect(await approvalAndRun(executeQuery, claim)).toEqual({
        approval: 'rejected',
        run: 'rejected',
      })

      // AND: the step after the approval never ran — no claim was recorded
      expect(await recordedClaims(executeQuery)).toEqual([])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APPROVAL-TIMEOUT-002: with onTimeout approve, an unanswered request is approved and the run continues past it',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a reorder waiting on the office with `onTimeout: approve`, past
      // its deadline
      await startServerWithSchema(TIMEOUT_EXPENSES)
      await createAuthenticatedAdmin()
      const reorder = await pauseOnApproval(
        request,
        executeQuery,
        'approve-if-unanswered',
        'Printer toner'
      )
      await expireApproval(executeQuery, reorder.approvalId)

      // WHEN: the expiry sweep runs
      await expectSweepResolves(request, executeQuery, [reorder.approvalId])

      // THEN: the request is approved as a person's approval would be
      await expect
        .poll(async () => (await approvalAndRun(executeQuery, reorder)).approval)
        .toBe('approved')

      // AND: the run resumed — the step after the approval recorded the reorder
      await expect.poll(() => recordedClaims(executeQuery)).toEqual(['Printer toner'])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APPROVAL-TIMEOUT-003: a request still inside its timeout stays paused while an expired one beside it is resolved',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: two claims waiting on finance — one past its deadline, one filed
      // a moment ago with its fourteen days still ahead
      await startServerWithSchema(TIMEOUT_EXPENSES)
      await createAuthenticatedAdmin()
      const stale = await pauseOnApproval(
        request,
        executeQuery,
        'reject-if-unanswered',
        'Conference ticket'
      )
      const fresh = await pauseOnApproval(
        request,
        executeQuery,
        'reject-if-unanswered',
        'Train to Lyon'
      )
      await expireApproval(executeQuery, stale.approvalId)

      // WHEN: the expiry sweep runs
      await expectSweepResolves(request, executeQuery, [stale.approvalId])

      // THEN: only the expired request is resolved — the positive control that
      // a sweep ran
      expect((await approvalAndRun(executeQuery, stale)).approval).toBe('rejected')

      // AND: the request inside its timeout is untouched, its run still paused
      expect(await approvalAndRun(executeQuery, fresh)).toEqual({
        approval: 'pending',
        run: 'waiting-approval',
      })

      // AND: it is still open to finance, who can approve it
      const approve = await request.post(
        `/api/automations/runs/${fresh.runId}/approvals/${fresh.approvalId}/approve`
      )
      expect(approve.status()).toBe(200)
      await expect.poll(() => recordedClaims(executeQuery)).toEqual(['Train to Lyon'])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APPROVAL-TIMEOUT-004: a request that expired while the server was down is resolved when it starts',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a claim waiting on finance whose deadline passed while no
      // server was running to notice
      await startServerWithSchema(TIMEOUT_EXPENSES)
      await createAuthenticatedAdmin()
      const claim = await pauseOnApproval(
        request,
        executeQuery,
        'reject-if-unanswered',
        'Hotel in Nantes'
      )
      await expireApproval(executeQuery, claim.approvalId)

      // WHEN: the server restarts against the same database — the boot sweep,
      // not the on-demand route
      await startServerWithSchema(TIMEOUT_EXPENSES)

      // THEN: the request is rejected and its run ends, without anyone asking
      await expect
        .poll(async () => approvalAndRun(executeQuery, claim), { timeout: 20_000 })
        .toEqual({ approval: 'rejected', run: 'rejected' })
      expect(await recordedClaims(executeQuery)).toEqual([])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APPROVAL-TIMEOUT-005: a running server resolves an expired request on its own within a minute',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // The scheduled sweep runs every minute, so this test waits for one tick.
      test.slow()

      // GIVEN: a claim waiting on finance, past its deadline, on a server that
      // is already running — nothing calls the sweep route
      await startServerWithSchema(TIMEOUT_EXPENSES)
      await createAuthenticatedAdmin()
      const claim = await pauseOnApproval(
        request,
        executeQuery,
        'reject-if-unanswered',
        'Client dinner'
      )
      await expireApproval(executeQuery, claim.approvalId)

      // WHEN: a minute passes

      // THEN: the scheduled sweep rejected the request and ended its run
      await expect
        .poll(async () => approvalAndRun(executeQuery, claim), {
          timeout: 75_000,
          intervals: [5000],
        })
        .toEqual({ approval: 'rejected', run: 'rejected' })
      expect(await recordedClaims(executeQuery)).toEqual([])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APPROVAL-TIMEOUT-006: an answer that arrives after the timeout is refused, and the timeout outcome stands',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a claim whose deadline has passed and which no sweep has closed
      // yet — the window between the deadline and the next tick
      await startServerWithSchema(TIMEOUT_EXPENSES)
      await createAuthenticatedAdmin()
      const claim = await pauseOnApproval(
        request,
        executeQuery,
        'reject-if-unanswered',
        'New office chair'
      )
      await expireApproval(executeQuery, claim.approvalId)

      // WHEN: finance approves it late
      const late = await request.post(
        `/api/automations/runs/${claim.runId}/approvals/${claim.approvalId}/approve`
      )

      // THEN: the approval is refused as already decided — by the timeout,
      // whose outcome is a rejection
      expect(late.status()).toBe(409)
      expect(((await late.json()) as { status: string }).status).toBe('rejected')

      // AND: the run ended as the timeout decided, and the claim was not recorded
      await expect
        .poll(async () => approvalAndRun(executeQuery, claim))
        .toEqual({ approval: 'rejected', run: 'rejected' })
      expect(await recordedClaims(executeQuery)).toEqual([])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APPROVAL-TIMEOUT-007: the run log records that a timeout, not a person, resolved the request',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: two claims — one left to time out, one finance rejects by hand
      await startServerWithSchema(TIMEOUT_EXPENSES)
      const { user: finance } = await createAuthenticatedAdmin()
      const unanswered = await pauseOnApproval(
        request,
        executeQuery,
        'reject-if-unanswered',
        'Parking in Bordeaux'
      )
      const declined = await pauseOnApproval(
        request,
        executeQuery,
        'reject-if-unanswered',
        'Spa weekend'
      )
      await expireApproval(executeQuery, unanswered.approvalId)

      // WHEN: the sweep closes the first, and finance rejects the second
      await expectSweepResolves(request, executeQuery, [unanswered.approvalId])
      const reject = await request.post(
        `/api/automations/runs/${declined.runId}/approvals/${declined.approvalId}/reject`
      )
      expect(reject.status()).toBe(200)

      // THEN: the first run's approval step reads a rejection resolved by the
      // timeout, with no person behind it
      const byTimeout = await approvalStepOutput(request, unanswered.runId, 'askFinance')
      expect(byTimeout).toMatchObject({ decision: 'rejected', resolvedBy: 'timeout' })
      expect(byTimeout).not.toHaveProperty('resolverId')

      // AND: the second reads a rejection by a person, and names finance — the
      // control that the field tells the two apart
      expect(await approvalStepOutput(request, declined.runId, 'askFinance')).toMatchObject({
        decision: 'rejected',
        resolvedBy: 'user',
        resolverId: finance.id,
      })
    }
  )

  // ── What a timeout may decide (APP-AUTOMATION-ACTION-APPROVAL-TIMEOUT-008, -009)
  //
  // Two shapes would leave a request open for ever: `onTimeout: escalate`, since no escalation
  // exists, and a `timeout` with no `onTimeout`. Both are refused (DEC-223) when the config is
  // validated, with a message that says what to write instead.

  test(
    'APP-AUTOMATION-ACTION-APPROVAL-TIMEOUT-008: an approval whose timeout escalates is refused at validation, and the message says what to write instead',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the expense claims app, whose finance approval says to escalate
      // a claim nobody answers within fourteen days
      const escalating = financeApprovalApp({ timeout: '14d', onTimeout: 'escalate' })

      // WHEN / THEN: the app does not start, and the refusal names the step,
      // the two outcomes a timeout may decide, and why escalate is not one
      await expect(startServerWithSchema(escalating as never)).rejects.toThrow(
        /askFinance[\s\S]*`?onTimeout`? must be `?approve`? or `?reject`?/
      )
      await expect(startServerWithSchema(escalating as never)).rejects.toThrow(
        /`?escalate`? is not supported yet/
      )

      // AND (control): the same approval deciding a rejection starts
      await startServerWithSchema(
        financeApprovalApp({ timeout: '14d', onTimeout: 'reject' }) as never
      )
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APPROVAL-TIMEOUT-009: an approval with a timeout and no onTimeout is refused at validation, while one with neither still waits indefinitely',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: the expense claims app, whose finance approval gives finance
      // fourteen days and says nothing about what happens after
      const undecided = financeApprovalApp({ timeout: '14d' })

      // WHEN / THEN: the app does not start, and the refusal names the step
      // and the two ways to finish the sentence
      await expect(startServerWithSchema(undecided as never)).rejects.toThrow(
        /askFinance[\s\S]*`?timeout`? needs `?onTimeout: approve`? or `?onTimeout: reject`?/
      )

      // AND (control): an approval that declares neither starts, and its
      // request stays open however long nobody answers it
      await startServerWithSchema(financeApprovalApp({}) as never)
      await createAuthenticatedAdmin()
      const trigger = await request.post('/api/automations/reject-if-unanswered/webhook', {
        data: { title: 'Train to Lyon' },
      })
      expect(trigger.status()).toBe(200)
      const pending = await executeQuery(
        `SELECT status, expires_at FROM system.automation_approval_requests
         WHERE message LIKE $1`,
        ['%Train to Lyon%']
      )
      expect(pending.rows).toHaveLength(1)
      expect(pending.rows[0].status).toBe('pending')
      expect(pending.rows[0].expires_at).toBeNull()
    }
  )

  // ── An approval needs someone to sign in, wherever it sits ────────────────
  //
  // The rule walks every step the run can reach, as the other approval checks do: an approval
  // inside a loop or a branch needs `auth` as a top-level one does.

  test(
    'APP-AUTOMATION-ACTION-APPROVAL-AUTH-001: an approval inside a loop is refused without auth, with the same message as a top-level one, and validates once auth is configured',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: an expense-claims app with no auth whose finance approval sits at
      // the top of the automation — the refusal every approval must earn
      const topLevel = await validateApp(claimsApp([askFinanceStep], false))
      expect(topLevel.exitCode, topLevel.output).toBe(1)
      expect(topLevel.output).toContain(APPROVAL_NEEDS_AUTH)

      // WHEN: the same approval asks finance about each claim inside a loop
      const inLoop = await validateApp(claimsApp(approvalInLoop, false))

      // THEN: validation fails with the same message
      expect(
        inLoop.exitCode,
        `an approval inside a loop validated without auth:\n${inLoop.output}`
      ).toBe(1)
      expect(inLoop.output).toContain(APPROVAL_NEEDS_AUTH)

      // AND (control): the same loop in an app with auth validates
      const withAuth = await validateApp(claimsApp(approvalInLoop, true))
      expect(withAuth.exitCode, withAuth.output).toBe(0)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APPROVAL-AUTH-002: an approval inside a branch, or inside a loop inside a branch, is refused without auth and validates once auth is configured',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: an expense-claims app with no auth that asks finance only about
      // claims above 500, in the `large` branch of a path
      // WHEN: the config is validated
      const inBranch = await validateApp(claimsApp(approvalInBranch([askFinanceStep]), false))

      // THEN: validation fails with the message a top-level approval earns
      expect(
        inBranch.exitCode,
        `an approval inside a branch validated without auth:\n${inBranch.output}`
      ).toBe(1)
      expect(inBranch.output).toContain(APPROVAL_NEEDS_AUTH)

      // GIVEN/WHEN: the large-claims branch loops over the claims and asks
      // finance about each — an approval two levels down
      const inLoopInBranch = await validateApp(claimsApp(approvalInBranch(approvalInLoop), false))

      // THEN: it is refused the same way
      expect(inLoopInBranch.exitCode, inLoopInBranch.output).toBe(1)
      expect(inLoopInBranch.output).toContain(APPROVAL_NEEDS_AUTH)

      // AND (control): both apps validate once auth is configured
      const branchWithAuth = await validateApp(claimsApp(approvalInBranch([askFinanceStep]), true))
      expect(branchWithAuth.exitCode, branchWithAuth.output).toBe(0)
      const deepWithAuth = await validateApp(claimsApp(approvalInBranch(approvalInLoop), true))
      expect(deepWithAuth.exitCode, deepWithAuth.output).toBe(0)
    }
  )
})

// ============================================================================
// Cancelling a paused run closes its request (APP-AUTOMATION-ACTION-APPROVAL-
// RESUME-007)
//
// Cancelling a paused run rejects its pending request (DEC-254), so it leaves the approver's list
// and a later answer cannot resume it.
// ============================================================================

const FINANCE_ADMIN = 'ines@expenses.test'

test.describe('US-AUTOMATIONS-ACTIONS-APPROVAL: a cancelled run closes its request', () => {
  test(
    'APP-AUTOMATION-ACTION-APPROVAL-RESUME-007: cancelling a run that waits for approval rejects its request, so the approver no longer finds it and approving it later neither succeeds nor resumes the run',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      executeQuery,
    }) => {
      // GIVEN: a claim waiting on Alice, the manager, and Inès, an admin
      await startServerWithSchema(expenseClaimsApp)
      await createAuthenticatedMember({ email: ALICE, name: 'Alice Martin' })
      await createAuthenticatedAdmin({ email: FINANCE_ADMIN, name: 'Inès Garnier' })
      const { runId, approvalId } = await submitClaim(request, executeQuery, 'manager-sign-off', {
        title: 'Client dinner in Lyon',
        amount: 184.5,
      })

      // WHEN: Inès cancels the paused run
      await signIn({ email: FINANCE_ADMIN, password: PASSWORD })
      const cancelled = await request.post(`/api/automations/runs/${runId}/cancel`, { data: {} })
      expect(cancelled.status()).toBe(200)

      // THEN: the request is closed as rejected, and the run is cancelled
      const rows = await executeQuery(
        `SELECT r.status AS run_status, a.status AS approval_status FROM system.automation_runs r JOIN system.automation_approval_requests a ON a.run_id = r.id WHERE r.id = $1`,
        [runId]
      )
      expect(rows.rows).toEqual([{ run_status: 'cancelled', approval_status: 'rejected' }])

      // AND: Alice no longer finds it among her pending approvals
      await signIn({ email: ALICE, password: PASSWORD })
      const pending = await request.get('/api/automations/approvals?status=pending')
      const listed = (await pending.json()) as { approvals: readonly { approvalId: string }[] }
      expect(listed.approvals.map((approval) => approval.approvalId)).not.toContain(approvalId)

      // AND: approving it answers that it was already rejected
      const late = await request.post(
        `/api/automations/runs/${runId}/approvals/${approvalId}/approve`
      )
      expect(late.status()).toBe(409)
      expect(await late.json()).toMatchObject({ status: 'rejected' })

      // AND: the run stays cancelled and no claim was recorded
      const after = await executeQuery('SELECT status FROM system.automation_runs WHERE id = $1', [
        runId,
      ])
      expect(after.rows).toEqual([{ status: 'cancelled' }])
      expect(await claimTitles(request)).toEqual([])
    }
  )
})

// ── A failure tolerated inside a loop or a path survives the pause ──────────
// (APP-AUTOMATION-ACTION-APPROVAL-RESUME-008)
//
// A run that tolerated a failure (`continueOnError`) ends
// `completed-with-errors`, even when an approval parks it in between. The
// resume reads the steps recorded before the park; this pins the case where
// the tolerated failure sits INSIDE a loop iteration or a path, not at the
// top level.

const MAILING_PING = 'http://localhost:99999/crm-ping'

const tolerantMailingApp = {
  name: 'atelier-brun-mailing',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      name: 'mailings',
      fields: [
        { name: 'subject', type: 'single-line-text' as const },
        { name: 'audience', type: 'single-line-text' as const },
      ],
      permissions: { read: 'authenticated' as const },
    },
  ],
  automations: [
    {
      name: 'mail-contacts-after-sign-off',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'syncContacts',
          type: 'loop' as const,
          operator: 'each' as const,
          props: {
            items: '{{trigger.data.contacts}}',
            actions: [
              {
                name: 'pingCrm',
                type: 'http' as const,
                operator: 'get' as const,
                continueOnError: true,
                props: { url: MAILING_PING },
              },
            ],
          },
        },
        {
          name: 'signOff',
          type: 'approval' as const,
          operator: 'request' as const,
          props: {
            approvers: 'all-admins' as const,
            message: 'Send the mailing {{trigger.data.subject}}?',
          },
        },
        {
          name: 'recordMailing',
          type: 'record' as const,
          operator: 'create' as const,
          props: {
            table: 'mailings',
            data: { subject: '{{trigger.data.subject}}', audience: 'contacts' },
          },
        },
      ],
    },
    {
      name: 'mail-all-after-sign-off',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'pingCrm',
          type: 'http' as const,
          operator: 'get' as const,
          continueOnError: true,
          props: { url: MAILING_PING },
        },
        {
          name: 'signOff',
          type: 'approval' as const,
          operator: 'request' as const,
          props: {
            approvers: 'all-admins' as const,
            message: 'Send the mailing {{trigger.data.subject}}?',
          },
        },
        {
          name: 'recordMailing',
          type: 'record' as const,
          operator: 'create' as const,
          props: {
            table: 'mailings',
            data: { subject: '{{trigger.data.subject}}', audience: 'everyone' },
          },
        },
      ],
    },
    {
      name: 'mail-segment-after-sign-off',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'routeBySegment',
          type: 'path' as const,
          operator: 'branch' as const,
          props: {
            paths: [
              {
                name: 'clients',
                condition: {
                  conditions: [
                    { field: '{{trigger.data.segment}}', operator: 'equals', value: 'clients' },
                  ],
                },
                actions: [
                  {
                    name: 'pingCrm',
                    type: 'http' as const,
                    operator: 'get' as const,
                    continueOnError: true,
                    props: { url: MAILING_PING },
                  },
                ],
              },
              {
                name: 'prospects',
                condition: {
                  conditions: [
                    { field: '{{trigger.data.segment}}', operator: 'equals', value: 'prospects' },
                  ],
                },
                actions: [
                  {
                    name: 'tagProspects',
                    type: 'data' as const,
                    operator: 'set' as const,
                    props: { value: 'prospects-{{trigger.data.subject}}' },
                  },
                ],
              },
            ],
          },
        },
        {
          name: 'signOff',
          type: 'approval' as const,
          operator: 'request' as const,
          props: {
            approvers: 'all-admins' as const,
            message: 'Send the mailing {{trigger.data.subject}}?',
          },
        },
        {
          name: 'recordMailing',
          type: 'record' as const,
          operator: 'create' as const,
          props: {
            table: 'mailings',
            data: { subject: '{{trigger.data.subject}}', audience: 'segment' },
          },
        },
      ],
    },
  ],
}

/**
 * Approve the one pending request of `runId`, then return the status the
 * approved work ends with. The approved work runs as a NEW run of the same
 * automation (the paused row stays `waiting-approval`), so the status is read
 * off the run that did not exist before the approval.
 */
async function approveAndSettle(
  request: APIRequestContext,
  executeQuery: ExecuteQueryFn,
  automation: string,
  runId: string
): Promise<string> {
  const runIdsOf = async (): Promise<readonly string[]> => {
    const listed = (await (await request.get('/api/automations/runs')).json()) as {
      readonly runs: readonly { readonly id: string; readonly automationName: string }[]
    }
    return listed.runs.filter((run) => run.automationName === automation).map((run) => run.id)
  }
  const before = new Set(await runIdsOf())
  const pending = await executeQuery(
    `SELECT id FROM system.automation_approval_requests WHERE run_id = $1 AND status = 'pending'`,
    [runId]
  )
  expect(pending.rows).toHaveLength(1)
  const approve = await request.post(
    `/api/automations/runs/${runId}/approvals/${String(pending.rows[0].id)}/approve`
  )
  expect(approve.status()).toBe(200)
  let status = ''
  await expect
    .poll(
      async () => {
        // The approved work settles in a run row of its own or in the paused row itself
        // (RESUME-011): read whichever appears, the paused row reading `waiting-approval` until
        // then
        const resumed = (await runIdsOf()).find((id) => !before.has(id)) ?? runId
        const detail = await request.get(`/api/automations/runs/${resumed}`)
        status = ((await detail.json()) as { status: string }).status
        return status
      },
      { timeout: 10_000, message: `the approved work of ${automation} never settled` }
    )
    .not.toMatch(/^(not resumed|waiting-approval|running|pending)$/)
  return status
}

test.describe('US-AUTOMATIONS-ACTIONS-APPROVAL: a tolerated failure survives the pause', () => {
  test(
    'APP-AUTOMATION-ACTION-APPROVAL-RESUME-008: a failure tolerated before an approval, at the top level or inside a loop or a path, still ends the approved run completed-with-errors',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: Atelier Brun's mailings, each signed off by an admin. Before the
      // sign-off, each automation pings a CRM that does not answer, on a
      // best-effort step marked continueOnError: one at the top level, one for
      // every contact inside a loop, one inside the `clients` path
      await startServerWithSchema(tolerantMailingApp)
      await createAuthenticatedAdmin({ email: 'ines@atelier-brun.example' })

      // WHEN: the summer closing notice is sent while the CRM is down, and an
      // admin approves it
      const flat = await request.post('/api/automations/mail-all-after-sign-off/webhook', {
        data: { subject: 'Fermeture estivale' },
      })
      expect(flat.status()).toBe(200)
      const flatRunId = ((await flat.json()) as { id: string }).id
      const flatStatus = await approveAndSettle(
        request,
        executeQuery,
        'mail-all-after-sign-off',
        flatRunId
      )

      // THEN: the step after the approval ran — the run resumed and finished —
      // and it ends completed-with-errors, because the ping failed before the pause
      const flatRows = await executeQuery('SELECT subject FROM mailings WHERE audience = $1', [
        'everyone',
      ])
      expect(flatRows.rows).toEqual([{ subject: 'Fermeture estivale' }])
      expect(flatStatus).toBe('completed-with-errors')

      // WHEN: the October newsletter goes to two contacts, whose pings fail
      // inside the loop, and an admin approves it
      const looped = await request.post('/api/automations/mail-contacts-after-sign-off/webhook', {
        data: {
          subject: 'Lettre d’octobre',
          contacts: [
            { email: 'lea.moreau@atelier-brun.example' },
            { email: 'noah.petit@maison-vidal.example' },
          ],
        },
      })
      expect(looped.status()).toBe(200)
      const loopRunId = ((await looped.json()) as { id: string }).id
      const loopStatus = await approveAndSettle(
        request,
        executeQuery,
        'mail-contacts-after-sign-off',
        loopRunId
      )

      // THEN: the mailing is recorded and the run ends completed-with-errors
      const loopRows = await executeQuery('SELECT subject FROM mailings WHERE audience = $1', [
        'contacts',
      ])
      expect(loopRows.rows).toEqual([{ subject: 'Lettre d’octobre' }])
      expect(loopStatus).toBe('completed-with-errors')

      // WHEN: the clients' offer goes through the `clients` path, whose ping
      // fails too, and an admin approves it
      const routed = await request.post('/api/automations/mail-segment-after-sign-off/webhook', {
        data: { subject: 'Offre clients', segment: 'clients' },
      })
      expect(routed.status()).toBe(200)
      const pathRunId = ((await routed.json()) as { id: string }).id
      const pathStatus = await approveAndSettle(
        request,
        executeQuery,
        'mail-segment-after-sign-off',
        pathRunId
      )

      // THEN: the mailing is recorded and the run ends completed-with-errors
      const pathRows = await executeQuery('SELECT subject FROM mailings WHERE audience = $1', [
        'segment',
      ])
      expect(pathRows.rows).toEqual([{ subject: 'Offre clients' }])
      expect(pathStatus).toBe('completed-with-errors')

      // AND (control): the prospects' offer takes the `prospects` path, which
      // fails nothing, and its approved run ends completed — so the status
      // above is the tolerated failure, not the pause
      const quiet = await request.post('/api/automations/mail-segment-after-sign-off/webhook', {
        data: { subject: 'Offre prospects', segment: 'prospects' },
      })
      const quietRunId = ((await quiet.json()) as { id: string }).id
      expect(
        await approveAndSettle(request, executeQuery, 'mail-segment-after-sign-off', quietRunId)
      ).toBe('completed')
    }
  )
})

// ── A refund desk: approvals inside branches resume once, in the same run ── Shared by
// APP-AUTOMATION-ACTION-APPROVAL-RESUME-009..012. A refund above 100 takes the `admin` branch,
// whose approval is the only one in the workflow; `refund-tiers` nests it one branch deeper;
// `refund-flat` keeps it at the top level. `refund_log` rows say what ran after the decision, and
// how often.

const refundBody = (order: string, amount: number) => ({ data: { order, amount } })

const askAdmin = {
  name: 'askAdmin',
  type: 'approval' as const,
  operator: 'request' as const,
  props: {
    approvers: 'all-admins' as const,
    message: 'Refund {{trigger.data.body.amount}} EUR on {{trigger.data.body.order}}?',
    onReject: 'continue' as const,
  },
}

const noteDecision = {
  name: 'noteDecision',
  type: 'record' as const,
  operator: 'create' as const,
  props: {
    table: 'refund_log',
    data: {
      order_ref: '{{trigger.data.body.order}}',
      entry: 'decision {{askAdmin.result.decision}}',
    },
  },
}

/** The step after the branch: reads the step before the pause. */
const logRefund = {
  name: 'logRefund',
  type: 'record' as const,
  operator: 'create' as const,
  props: {
    table: 'refund_log',
    data: { order_ref: '{{prepare.result.ref}}', entry: 'refund logged' },
  },
}

const prepare = {
  name: 'prepare',
  type: 'data' as const,
  operator: 'set' as const,
  props: { fields: { ref: 'REF-{{trigger.data.body.order}}' } },
}

const aboveHundred = {
  conditions: [
    { field: '{{trigger.data.body.amount}}', operator: 'greaterThan' as const, value: 100 },
  ],
}
const upToHundred = {
  conditions: [
    { field: '{{trigger.data.body.amount}}', operator: 'lessThanOrEqual' as const, value: 100 },
  ],
}
const opsNote = {
  name: 'opsNote',
  type: 'record' as const,
  operator: 'create' as const,
  props: {
    table: 'refund_log',
    data: { order_ref: '{{trigger.data.body.order}}', entry: 'ops refund' },
  },
}

const refundDeskApp = {
  name: 'refund-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'refund_log',
      fields: [
        { id: 1, name: 'order_ref', type: 'single-line-text' as const },
        { id: 2, name: 'entry', type: 'single-line-text' as const },
        { id: 3, name: 'link_before', type: 'single-line-text' as const },
        { id: 4, name: 'link_after', type: 'single-line-text' as const },
      ],
    },
    {
      id: 2,
      name: 'orders',
      fields: [{ id: 1, name: 'reference', type: 'single-line-text' as const }],
    },
    {
      id: 3,
      name: 'refunds',
      fields: [
        { id: 1, name: 'amount', type: 'decimal' as const },
        {
          id: 2,
          name: 'for_order',
          type: 'relationship' as const,
          relatedTable: 'orders',
          relationType: 'many-to-one' as const,
        },
      ],
    },
  ],
  automations: [
    {
      name: 'refund-approval',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        prepare,
        {
          name: 'route',
          type: 'path' as const,
          operator: 'branch' as const,
          props: {
            paths: [
              { name: 'ops', condition: upToHundred, actions: [opsNote] },
              { name: 'admin', condition: aboveHundred, actions: [askAdmin, noteDecision] },
            ],
          },
        },
        logRefund,
      ],
    },
    {
      name: 'refund-tiers',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        prepare,
        {
          name: 'route',
          type: 'path' as const,
          operator: 'branch' as const,
          props: {
            paths: [
              { name: 'ops', condition: upToHundred, actions: [opsNote] },
              {
                name: 'escalated',
                condition: aboveHundred,
                actions: [
                  {
                    name: 'tier',
                    type: 'path' as const,
                    operator: 'branch' as const,
                    props: {
                      paths: [
                        {
                          name: 'large',
                          condition: {
                            conditions: [
                              {
                                field: '{{trigger.data.body.amount}}',
                                operator: 'greaterThan' as const,
                                value: 1000,
                              },
                            ],
                          },
                          actions: [{ ...opsNote, name: 'financeNote' }],
                        },
                        { name: 'standard', actions: [askAdmin, noteDecision] },
                      ],
                    },
                  },
                ],
              },
            ],
          },
        },
        logRefund,
      ],
    },
    {
      name: 'refund-flat',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [prepare, askAdmin, noteDecision, logRefund],
    },
    {
      name: 'refund-on-create',
      trigger: { type: 'record' as const, table: 'refunds', events: ['create' as const] },
      actions: [
        {
          name: 'readOrder',
          type: 'record' as const,
          operator: 'read' as const,
          props: { table: 'orders', id: '{{trigger.data.record.for_order}}' },
        },
        {
          name: 'snapshot',
          type: 'data' as const,
          operator: 'set' as const,
          props: { fields: { link: '{{trigger.data.record.for_order}}' } },
        },
        {
          name: 'askOps',
          type: 'approval' as const,
          operator: 'request' as const,
          props: { approvers: 'all-admins' as const, message: 'Refund this order?' },
        },
        {
          name: 'logRefund',
          type: 'record' as const,
          operator: 'create' as const,
          props: {
            table: 'refund_log',
            data: {
              order_ref: '{{readOrder.record.reference}}',
              entry: 'order {{readOrder.record.id}}',
              link_before: '{{snapshot.result.link}}',
              link_after: '{{trigger.data.record.for_order}}',
            },
          },
        },
      ],
    },
  ],
}

/** Every stored run of an automation, oldest first. */
async function refundRuns(executeQuery: ExecuteQueryFn, automation: string) {
  const result = await executeQuery(
    `SELECT r.id, r.status FROM system.automation_runs r
       JOIN system.automation_definitions d ON d.id = r.automation_id
      WHERE d.name = $1 ORDER BY r.created_at ASC`,
    [automation]
  )
  return result.rows as readonly { readonly id: string; readonly status: string }[]
}

/** Every approval request an automation's runs ever made, oldest first. */
async function requestsOf(executeQuery: ExecuteQueryFn, automation: string) {
  const result = await executeQuery(
    `SELECT a.id, a.status, a.run_id AS "runId" FROM system.automation_approval_requests a
       JOIN system.automation_runs r ON r.id = a.run_id
       JOIN system.automation_definitions d ON d.id = r.automation_id
      WHERE d.name = $1 ORDER BY a.created_at ASC`,
    [automation]
  )
  return result.rows as readonly {
    readonly id: string
    readonly status: string
    readonly runId: string
  }[]
}

/** The approvals the signed-in admin's inbox lists for a run. */
async function inboxFor(request: APIRequestContext, runId: string) {
  const listed = (await (
    await request.get('/api/automations/approvals?status=pending')
  ).json()) as {
    readonly approvals: readonly { readonly approvalId: string; readonly runId: string }[]
  }
  return listed.approvals.filter((approval) => approval.runId === runId)
}

/** The refund log's entries for an order, oldest first. */
async function logOf(executeQuery: ExecuteQueryFn, orderRef: string) {
  const result = await executeQuery(
    `SELECT entry FROM refund_log WHERE order_ref = $1 ORDER BY id ASC`,
    [orderRef]
  )
  return result.rows.map((row: { entry: string }) => row.entry)
}

/** What the refund helpers drive: the signed-in admin's requests and the database. */
interface RefundDesk {
  readonly request: APIRequestContext
  readonly executeQuery: ExecuteQueryFn
}

/** File a refund on a webhook and wait for its run to pause on the approval. */
async function fileRefund(
  { request, executeQuery }: RefundDesk,
  automation: string,
  order: string,
  amount: number
) {
  await request.post(`/api/automations/${automation}/webhook`, refundBody(order, amount))
  await expect
    .poll(async () => (await refundRuns(executeQuery, automation)).at(-1)?.status)
    .toBe('waiting-approval')
  return (await refundRuns(executeQuery, automation)).at(-1)!
}

/** Decide a run's one pending request, as the signed-in admin. */
async function decide(
  { request, executeQuery }: RefundDesk,
  automation: string,
  runId: string,
  decision: 'approve' | 'reject'
) {
  const pending = (await requestsOf(executeQuery, automation)).filter(
    (row) => row.status === 'pending'
  )
  expect(pending, `${automation}: one pending request`).toHaveLength(1)
  const answered = await request.post(
    `/api/automations/runs/${runId}/approvals/${pending[0]!.id}/${decision}`
  )
  expect(answered.status()).toBe(200)
}

test.describe('US-AUTOMATIONS-ACTIONS-APPROVAL: an approval resumes once, in the same run', () => {
  test(
    'APP-AUTOMATION-ACTION-APPROVAL-RESUME-009: an approval nested in a path branch pauses once, and approving it resumes past the branch: the steps after it run once and the request is never asked again',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a refund above 100, which takes the admin branch and its approval
      await startServerWithSchema(refundDeskApp)
      await createAuthenticatedAdmin({ email: 'ines@refund-desk.example' })
      const paused = await fileRefund({ request, executeQuery }, 'refund-approval', 'ORD-4401', 250)

      // THEN: one request waits, and the admin's inbox lists it once
      expect(await requestsOf(executeQuery, 'refund-approval')).toHaveLength(1)
      expect(await inboxFor(request, paused.id)).toHaveLength(1)

      // WHEN: the admin approves the refund
      await decide({ request, executeQuery }, 'refund-approval', paused.id, 'approve')

      // THEN: the branch finished and the step after it ran, once each
      await expect.poll(() => logOf(executeQuery, 'ORD-4401')).toEqual(['decision approved'])
      await expect.poll(() => logOf(executeQuery, 'REF-ORD-4401')).toEqual(['refund logged'])

      // AND: the request was never asked again: still one request, now approved,
      // and nothing waits in the inbox for this refund
      await expect
        .poll(async () => (await requestsOf(executeQuery, 'refund-approval')).map((r) => r.status))
        .toEqual(['approved'])
      expect(await inboxFor(request, paused.id)).toEqual([])
      expect(
        (await refundRuns(executeQuery, 'refund-approval')).filter(
          (run) => run.status === 'waiting-approval'
        )
      ).toEqual([])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APPROVAL-RESUME-010: an approval two branches deep resumes the same way, and a rejection under onReject continue resumes past it once with the decision recorded',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a refund of 400, which takes the escalated branch, then its
      // standard branch, where the approval sits
      await startServerWithSchema(refundDeskApp)
      await createAuthenticatedAdmin({ email: 'ines@refund-desk.example' })
      const paused = await fileRefund({ request, executeQuery }, 'refund-tiers', 'ORD-4402', 400)

      // WHEN: the admin rejects it (the approval continues on a rejection)
      await decide({ request, executeQuery }, 'refund-tiers', paused.id, 'reject')

      // THEN: the decision was recorded once, and the step after the outer branch ran once
      await expect.poll(() => logOf(executeQuery, 'ORD-4402')).toEqual(['decision rejected'])
      await expect.poll(() => logOf(executeQuery, 'REF-ORD-4402')).toEqual(['refund logged'])

      // AND: the request was asked once and is now rejected, with nothing pending
      await expect
        .poll(async () => (await requestsOf(executeQuery, 'refund-tiers')).map((r) => r.status))
        .toEqual(['rejected'])
      expect(await inboxFor(request, paused.id)).toEqual([])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APPROVAL-RESUME-011: once an approval is resolved, the run that paused is the run that ends: one run per trigger, moving from waiting-approval to its final status, whether the approval sits in a branch or at the top level',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: two refunds waiting for the admin, one decided in a branch and
      // one at the top level
      await startServerWithSchema(refundDeskApp)
      await createAuthenticatedAdmin({ email: 'ines@refund-desk.example' })

      for (const automation of ['refund-approval', 'refund-flat']) {
        const paused = await fileRefund(
          { request, executeQuery },
          automation,
          `ORD-${automation}`,
          300
        )

        // WHEN: the admin approves it
        await decide({ request, executeQuery }, automation, paused.id, 'approve')

        // THEN: the run history holds one run for that refund, the one that
        // paused, and it ended completed: no second row, none left waiting
        await expect
          .poll(async () => await refundRuns(executeQuery, automation), {
            message: `${automation}: one run, the paused one, completed`,
          })
          .toEqual([{ id: paused.id, status: 'completed' }])

        // AND: the runs API agrees for that run
        const detail = await request.get(`/api/automations/runs/${paused.id}`)
        expect(((await detail.json()) as { status: string }).status, automation).toBe('completed')
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APPROVAL-RESUME-012: a step after the approval reads an earlier step output with the value it had before the pause, and a relationship of the trigger record reads the same value before and after the pause',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: an order, and a refund filed against it, whose automation reads
      // the order, notes the link, and waits for the admin
      await startServerWithSchema(refundDeskApp)
      await createAuthenticatedAdmin({ email: 'ines@refund-desk.example' })
      const order = await request.post('/api/tables/orders/records', {
        data: { fields: { reference: 'ORD-5001' } },
      })
      expect(order.ok(), await order.text()).toBeTruthy()
      const orderId = String(((await order.json()) as { id: string | number }).id)
      const refund = await request.post('/api/tables/refunds/records', {
        data: { fields: { amount: 75, for_order: orderId } },
      })
      expect(refund.ok(), await refund.text()).toBeTruthy()
      await expect
        .poll(async () => (await refundRuns(executeQuery, 'refund-on-create')).at(-1)?.status)
        .toBe('waiting-approval')
      const paused = (await refundRuns(executeQuery, 'refund-on-create')).at(-1)!

      // WHEN: the admin approves the refund
      await decide({ request, executeQuery }, 'refund-on-create', paused.id, 'approve')

      // THEN: the step after the approval read the order the step before it
      // found, and the trigger's link to the order read the same id both times
      await expect
        .poll(
          async () =>
            (
              await executeQuery(
                `SELECT order_ref, entry, link_before, link_after FROM refund_log WHERE order_ref = $1`,
                ['ORD-5001']
              )
            ).rows
        )
        .toEqual([
          {
            order_ref: 'ORD-5001',
            entry: `order ${orderId}`,
            link_before: orderId,
            link_after: orderId,
          },
        ])
    }
  )
})

// ── A quorum of approvers decides (APP-AUTOMATION-ACTION-APPROVAL-QUORUM-001..004)
//
// Jotform's approval element asks several approvers and requires all of them,
// or a majority. `require` counts each approver's answer once, among the
// accounts the request resolved when it was raised, and decides the request
// once the count is reached or can no longer be.

const DAVID = 'david@expenses.test'

/** A purchase committee: a purchase waits on its approvers, then is recorded. */
const committeeApp = (require: 'all' | 'majority' | number, approvers: readonly string[]) => ({
  name: 'purchase-committee',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      name: 'claims',
      fields: [
        { name: 'title', type: 'single-line-text' as const },
        { name: 'status', type: 'single-line-text' as const },
      ],
      permissions: { read: 'authenticated' as const },
    },
  ],
  automations: [
    {
      name: 'committee-sign-off',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'askCommittee',
          type: 'approval' as const,
          operator: 'request' as const,
          props: {
            approvers,
            require,
            message: 'Approve the purchase {{trigger.data.title}}?',
          },
        },
        {
          name: 'recordClaim',
          type: 'record' as const,
          operator: 'create' as const,
          props: {
            table: 'claims',
            data: { title: '{{trigger.data.title}}', status: '{{askCommittee.decision}}' },
          },
        },
      ],
    },
  ],
})

/** Submit a purchase to the committee and return the paused run and its request. */
async function submitPurchase(
  request: APIRequestContext,
  executeQuery: ExecuteQueryFn,
  title: string
): Promise<{ runId: string; approvalId: string; answer: (decision: string) => string }> {
  const response = await request.post('/api/automations/committee-sign-off/webhook', {
    data: { title },
  })
  expect(response.status()).toBe(200)
  const body = (await response.json()) as { id?: string; runId?: string }
  const runId = (body.id ?? body.runId) as string
  const pending = await executeQuery(
    `SELECT id FROM system.automation_approval_requests WHERE run_id = $1 AND status = 'pending'`,
    [runId]
  )
  expect(pending.rows).toHaveLength(1)
  const approvalId = pending.rows[0].id as string
  return {
    runId,
    approvalId,
    answer: (decision) => `/api/automations/runs/${runId}/approvals/${approvalId}/${decision}`,
  }
}

/** The run's status and its request's, read from their tables. */
async function committeeState(
  executeQuery: ExecuteQueryFn,
  runId: string
): Promise<{ readonly run: unknown; readonly request: unknown }> {
  const run = await executeQuery('SELECT status FROM system.automation_runs WHERE id = $1', [runId])
  const req = await executeQuery(
    'SELECT status FROM system.automation_approval_requests WHERE run_id = $1',
    [runId]
  )
  return { run: run.rows[0]?.status, request: req.rows[0]?.status }
}

/** The approval step's output as its run step stored it. */
async function committeeOutput(
  executeQuery: ExecuteQueryFn,
  runId: string
): Promise<Record<string, unknown> | undefined> {
  const rows = await executeQuery(
    `SELECT output FROM system.automation_run_steps WHERE run_id = $1 AND action_name = 'askCommittee' ORDER BY step_index DESC LIMIT 1`,
    [runId]
  )
  const raw = rows.rows[0]?.output as unknown
  return (typeof raw === 'string' ? JSON.parse(raw) : raw) as Record<string, unknown> | undefined
}

test.describe('US-AUTOMATIONS-ACTIONS-APPROVAL: a quorum of approvers decides', () => {
  test(
    'APP-AUTOMATION-ACTION-APPROVAL-QUORUM-001: With require all, an approval leaves the request waiting until every approver the request resolved has approved, and the last approval resumes the run once, its output counting the approvals',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember, signIn, executeQuery }) => {
      // GIVEN: a purchase waiting on Alice and Bob, both of whom must approve
      await startServerWithSchema(committeeApp('all', [ALICE, BOB]))
      await createAuthenticatedMember({ email: ALICE, name: 'Alice Martin' })
      await createAuthenticatedMember({ email: BOB, name: 'Bob Leroy' })
      await createAuthenticatedMember({ email: DAVID, name: 'David Roux' })
      const { runId, answer } = await submitPurchase(request, executeQuery, 'Laser printer')

      // WHEN: Alice approves
      await signIn({ email: ALICE, password: PASSWORD })
      expect((await request.post(answer('approve'))).status()).toBe(200)

      // THEN: the request still waits on Bob, and nothing was recorded
      expect(await committeeState(executeQuery, runId)).toEqual({
        run: 'waiting-approval',
        request: 'pending',
      })
      expect(await claimTitles(request)).toEqual([])

      // WHEN: Bob approves too
      await signIn({ email: BOB, password: PASSWORD })
      expect((await request.post(answer('approve'))).status()).toBe(200)

      // THEN: the request is approved, the run resumes once and records the purchase
      await expect
        .poll(() => claimTitles(request), { message: 'the approved run never recorded it' })
        .toEqual(['Laser printer'])
      expect(await committeeState(executeQuery, runId)).toEqual({
        run: 'completed',
        request: 'approved',
      })

      // AND: the step's output counts the approvals against what was required
      expect(await committeeOutput(executeQuery, runId)).toMatchObject({
        decision: 'approved',
        approvals: 2,
        rejections: 0,
        required: 2,
      })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APPROVAL-QUORUM-002: With require majority, one rejection of three leaves the request waiting and a second rejects it, ending the run, while an approver repeating her answer is answered 200 and counted once and one changing it is refused with 409',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember, signIn, executeQuery }) => {
      // GIVEN: a purchase waiting on a majority of Alice, Bob and Carol
      await startServerWithSchema(committeeApp('majority', [ALICE, BOB, CAROL]))
      for (const [email, name] of [
        [ALICE, 'Alice Martin'],
        [BOB, 'Bob Leroy'],
        [CAROL, 'Carol Petit'],
      ] as const)
        await createAuthenticatedMember({ email, name })
      const { runId, answer } = await submitPurchase(request, executeQuery, 'Company car')

      // WHEN: Alice rejects, then her browser sends the same answer again
      await signIn({ email: ALICE, password: PASSWORD })
      expect((await request.post(answer('reject'))).status()).toBe(200)
      const again = await request.post(answer('reject'))

      // THEN: the repeat is answered with the request's current status and
      // counted once: two of three can still approve
      expect(again.status()).toBe(200)
      expect(((await again.json()) as { status: string }).status).toBe('pending')

      // WHEN: she then changes her mind
      const changed = await request.post(answer('approve'))

      // THEN: a changed answer is refused, and the request still waits
      expect(changed.status()).toBe(409)
      expect(await committeeState(executeQuery, runId)).toEqual({
        run: 'waiting-approval',
        request: 'pending',
      })

      // WHEN: Bob approves and Carol rejects
      await signIn({ email: BOB, password: PASSWORD })
      expect((await request.post(answer('approve'))).status()).toBe(200)
      await signIn({ email: CAROL, password: PASSWORD })
      expect((await request.post(answer('reject'))).status()).toBe(200)

      // THEN: two of three rejected, so no majority can approve: the request is
      // rejected, the run ends and nothing is recorded
      await expect
        .poll(async () => (await committeeState(executeQuery, runId)).request)
        .toBe('rejected')
      expect(await claimTitles(request)).toEqual([])
      expect(await committeeOutput(executeQuery, runId)).toMatchObject({
        decision: 'rejected',
        approvals: 1,
        rejections: 2,
        required: 2,
      })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APPROVAL-QUORUM-003: A request requiring more approvals than it resolved approvers fails its step naming require and the count, and validate refuses require beside custom options and a number outside 1 to 50',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: a committee requiring two approvals from a list where only Alice
      // holds an account (Bob was never invited)
      await startServerWithSchema(committeeApp(2, [ALICE, BOB]))
      await createAuthenticatedMember({ email: ALICE, name: 'Alice Martin' })

      // WHEN: a purchase is submitted
      const response = await request.post('/api/automations/committee-sign-off/webhook', {
        data: { title: 'Standing desk' },
      })
      const body = (await response.json()) as { id?: string; runId?: string }
      const runId = (body.id ?? body.runId) as string

      // THEN: the step fails at once, naming require and how many could answer,
      // and no request waits
      const failed = await executeQuery(
        `SELECT status, error FROM system.automation_run_steps WHERE run_id = $1 AND action_name = 'askCommittee'`,
        [runId]
      )
      expect(failed.rows[0]?.status).toBe('failed')
      expect(String(failed.rows[0]?.error)).toContain('require')
      expect(String(failed.rows[0]?.error)).toMatch(/\b1\b/)
      const waiting = await executeQuery(
        `SELECT id FROM system.automation_approval_requests WHERE run_id = $1 AND status = 'pending'`,
        [runId]
      )
      expect(waiting.rows).toHaveLength(0)

      // WHEN: a quorum beside custom options, and quorums of 0 and 51, are validated
      const withOptions = committeeApp('all', [ALICE, BOB])
      const optionsStep = withOptions.automations[0]?.actions[0] as { props: object }
      optionsStep.props = { ...optionsStep.props, options: [{ value: 'buy' }, { value: 'wait' }] }
      const results = await Promise.all([
        validateApp(withOptions),
        validateApp(committeeApp(0, [ALICE])),
        validateApp(committeeApp(51, [ALICE])),
      ])

      // THEN: each is refused, the first naming both props
      expect(results.map((r) => r.exitCode === 0)).toEqual([false, false, false])
      expect(results[0]?.output).toContain('require')
      expect(results[0]?.output).toContain('options')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APPROVAL-QUORUM-004: When the two approvals that complete a quorum arrive at the same moment, both are counted and the run resumes exactly once',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      playwright,
      startServerWithSchema,
      createAuthenticatedMember,
      signIn,
      executeQuery,
    }) => {
      // GIVEN: a purchase waiting on both Alice and Bob, each signed in on a
      // browser of her or his own
      await startServerWithSchema(committeeApp('all', [ALICE, BOB]))
      await createAuthenticatedMember({ email: ALICE, name: 'Alice Martin' })
      await createAuthenticatedMember({ email: BOB, name: 'Bob Leroy' })
      const { runId, answer } = await submitPurchase(request, executeQuery, 'Meeting room screen')
      const origin = new URL((await request.get('/api/auth/get-session')).url()).origin
      await signIn({ email: ALICE, password: PASSWORD })
      const alice = await playwright.request.newContext({
        baseURL: origin,
        storageState: await request.storageState(),
      })
      await signIn({ email: BOB, password: PASSWORD })

      // WHEN: both approve at the same moment
      const [fromAlice, fromBob] = await Promise.all([
        alice.post(answer('approve')),
        request.post(answer('approve')),
      ])
      await alice.dispose()

      // THEN: both answers are accepted, and the purchase is recorded once
      expect([fromAlice.status(), fromBob.status()]).toEqual([200, 200])
      await expect
        .poll(() => claimTitles(request), { message: 'the approved run never recorded it' })
        .toEqual(['Meeting room screen'])
      expect(await committeeState(executeQuery, runId)).toEqual({
        run: 'completed',
        request: 'approved',
      })
      const recorded = await executeQuery(
        `SELECT count(*)::int AS n FROM system.automation_run_steps WHERE run_id = $1 AND action_name = 'recordClaim'`,
        [runId]
      )
      expect(recorded.rows[0]?.n).toBe(1)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-APPROVAL-QUORUM-005: An account banned when a request is raised is not one of its approvers, and once an approver can no longer answer, a request that can no longer reach its count is rejected by the next answer or the timeout sweep, naming no approver as its resolver',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember, signIn, executeQuery }) => {
      // GIVEN: a committee of Alice, Bob and Carol that must all approve, while
      // Carol's account is banned
      await startServerWithSchema(committeeApp('all', [ALICE, BOB, CAROL]))
      for (const [email, name] of [
        [ALICE, 'Alice Martin'],
        [BOB, 'Bob Leroy'],
        [CAROL, 'Carol Petit'],
      ] as const)
        await createAuthenticatedMember({ email, name })
      await executeQuery('UPDATE auth.user SET banned = true WHERE email = $1', [CAROL])

      // WHEN: a purchase is submitted
      const { runId, approvalId, answer } = await submitPurchase(
        request,
        executeQuery,
        'Delivery van'
      )

      // THEN: only Alice and Bob are its approvers: all of them means two
      const raised = await executeQuery(
        'SELECT required_approvals, electorate_size FROM system.automation_approval_requests WHERE id = $1',
        [approvalId]
      )
      expect(raised.rows[0]).toEqual({ required_approvals: 2, electorate_size: 2 })

      // WHEN: Alice approves, then Bob is banned before he answers, and the
      // timeout sweep passes
      await signIn({ email: ALICE, password: PASSWORD })
      expect((await request.post(answer('approve'))).status()).toBe(200)
      await executeQuery('UPDATE auth.user SET banned = true WHERE email = $1', [BOB])
      await sweepExpiredApprovals(request)

      // THEN: the request can no longer reach two approvals, so it is rejected
      // and nothing is recorded
      await expect
        .poll(async () => (await committeeState(executeQuery, runId)).request)
        .toBe('rejected')
      expect(await claimTitles(request)).toEqual([])

      // AND: its output counts Alice's approval and names no approver as the
      // one who decided
      const output = await committeeOutput(executeQuery, runId)
      expect(output).toMatchObject({
        decision: 'rejected',
        resolvedBy: 'quorum',
        approvals: 1,
        rejections: 0,
        required: 2,
      })
      expect(output?.['resolverId']).toBeUndefined()
    }
  )

  // REGRESSION-SPLIT: suite-perf 21s — the committee steps boot configs of their own and lengthen a regression already long, so they run here
  test(
    'APP-AUTOMATION-ACTION-APPROVAL-QUORUM-REGRESSION: a purchase committee decides by all or by a majority, counting each approver once',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      playwright,
      startServerWithSchema,
      createAuthenticatedMember,
      signIn,
      executeQuery,
    }) => {
      /** The majority request of QUORUM-002, once Carol's rejection decided it. */
      let decidedMajority:
        { readonly runId: string; readonly answer: (decision: string) => string } | undefined

      await test.step('APP-AUTOMATION-ACTION-APPROVAL-QUORUM-001: with require all, the request waits until every approver approved, then resumes once', async () => {
        await startServerWithSchema(committeeApp('all', [ALICE, BOB]), { freshDatabase: true })
        await createAuthenticatedMember({ email: ALICE, name: 'Alice Martin' })
        await createAuthenticatedMember({ email: BOB, name: 'Bob Leroy' })
        const { runId, answer } = await submitPurchase(request, executeQuery, 'Laser printer')
        await signIn({ email: ALICE, password: PASSWORD })
        expect((await request.post(answer('approve'))).status()).toBe(200)
        expect((await committeeState(executeQuery, runId)).request).toBe('pending')
        await signIn({ email: BOB, password: PASSWORD })
        expect((await request.post(answer('approve'))).status()).toBe(200)
        await expect.poll(() => claimTitles(request)).toEqual(['Laser printer'])
        expect(await committeeOutput(executeQuery, runId)).toMatchObject({
          decision: 'approved',
          approvals: 2,
          required: 2,
        })
      })

      await test.step('APP-AUTOMATION-ACTION-APPROVAL-QUORUM-004: two approvals completing a quorum together are both counted and resume the run once', async () => {
        const { runId, answer } = await submitPurchase(request, executeQuery, 'Meeting room screen')
        const origin = new URL((await request.get('/api/auth/get-session')).url()).origin
        await signIn({ email: ALICE, password: PASSWORD })
        const alice = await playwright.request.newContext({
          baseURL: origin,
          storageState: await request.storageState(),
        })
        await signIn({ email: BOB, password: PASSWORD })
        const answers = await Promise.all([
          alice.post(answer('approve')),
          request.post(answer('approve')),
        ])
        await alice.dispose()
        expect(answers.map((r) => r.status())).toEqual([200, 200])
        await expect
          .poll(async () => (await committeeState(executeQuery, runId)).run)
          .toBe('completed')
        const recorded = await executeQuery(
          `SELECT count(*)::int AS n FROM system.automation_run_steps WHERE run_id = $1 AND action_name = 'recordClaim'`,
          [runId]
        )
        expect(recorded.rows[0]?.n).toBe(1)
      })

      await test.step('APP-AUTOMATION-ACTION-APPROVAL-QUORUM-002: with require majority, a repeated answer counts once, a changed one is refused, and a second rejection rejects', async () => {
        await startServerWithSchema(committeeApp('majority', [ALICE, BOB, CAROL]), {
          freshDatabase: true,
        })
        for (const [email, name] of [
          [ALICE, 'Alice Martin'],
          [BOB, 'Bob Leroy'],
          [CAROL, 'Carol Petit'],
        ] as const)
          await createAuthenticatedMember({ email, name })
        const { runId, answer } = await submitPurchase(request, executeQuery, 'Company car')
        await signIn({ email: ALICE, password: PASSWORD })
        expect((await request.post(answer('reject'))).status()).toBe(200)
        const again = await request.post(answer('reject'))
        expect(again.status()).toBe(200)
        expect(((await again.json()) as { status: string }).status).toBe('pending')
        expect((await request.post(answer('approve'))).status()).toBe(409)
        await signIn({ email: CAROL, password: PASSWORD })
        expect((await request.post(answer('reject'))).status()).toBe(200)
        await expect
          .poll(async () => (await committeeState(executeQuery, runId)).request)
          .toBe('rejected')
        expect(await claimTitles(request)).toEqual([])

        decidedMajority = { runId, answer }
      })

      await test.step('APP-AUTOMATION-ACTION-APPROVAL-QUORUM-002: repeating the answer that decided the request is answered 200 with its status, a changed one 409', async () => {
        if (decidedMajority === undefined) throw new Error('the majority request was not decided')
        const { runId, answer } = decidedMajority
        const repeated = await request.post(answer('reject'))
        expect(repeated.status()).toBe(200)
        expect(((await repeated.json()) as { status: string }).status).toBe('rejected')
        expect((await request.post(answer('approve'))).status()).toBe(409)
        await signIn({ email: BOB, password: PASSWORD })
        expect((await request.post(answer('reject'))).status()).toBe(409)
        expect((await committeeState(executeQuery, runId)).request).toBe('rejected')
      })

      await test.step('APP-AUTOMATION-ACTION-APPROVAL-QUORUM-005: a banned account is no approver, and a request that can no longer reach its count is rejected by the sweep', async () => {
        await startServerWithSchema(committeeApp('all', [ALICE, BOB, CAROL]), {
          freshDatabase: true,
        })
        for (const [email, name] of [
          [ALICE, 'Alice Martin'],
          [BOB, 'Bob Leroy'],
          [CAROL, 'Carol Petit'],
        ] as const)
          await createAuthenticatedMember({ email, name })
        await executeQuery('UPDATE auth.user SET banned = true WHERE email = $1', [CAROL])
        const { runId, approvalId, answer } = await submitPurchase(
          request,
          executeQuery,
          'Delivery van'
        )
        const raised = await executeQuery(
          'SELECT required_approvals, electorate_size FROM system.automation_approval_requests WHERE id = $1',
          [approvalId]
        )
        expect(raised.rows[0]).toEqual({ required_approvals: 2, electorate_size: 2 })
        await signIn({ email: ALICE, password: PASSWORD })
        expect((await request.post(answer('approve'))).status()).toBe(200)
        await executeQuery('UPDATE auth.user SET banned = true WHERE email = $1', [BOB])
        await sweepExpiredApprovals(request)
        await expect
          .poll(async () => (await committeeState(executeQuery, runId)).request)
          .toBe('rejected')
        expect(await claimTitles(request)).toEqual([])
        const output = await committeeOutput(executeQuery, runId)
        expect(output).toMatchObject({
          decision: 'rejected',
          resolvedBy: 'quorum',
          approvals: 1,
          rejections: 0,
          required: 2,
        })
        expect(output?.['resolverId']).toBeUndefined()
      })

      await test.step('APP-AUTOMATION-ACTION-APPROVAL-QUORUM-003: a require above the approvers reached fails its step, and validate refuses it beside custom options', async () => {
        await startServerWithSchema(committeeApp(2, [ALICE, BOB]), { freshDatabase: true })
        await createAuthenticatedMember({ email: ALICE, name: 'Alice Martin' })
        const response = await request.post('/api/automations/committee-sign-off/webhook', {
          data: { title: 'Standing desk' },
        })
        const body = (await response.json()) as { id?: string; runId?: string }
        const failed = await executeQuery(
          `SELECT status, error FROM system.automation_run_steps WHERE run_id = $1 AND action_name = 'askCommittee'`,
          [(body.id ?? body.runId) as string]
        )
        expect(failed.rows[0]?.status).toBe('failed')
        expect(String(failed.rows[0]?.error)).toContain('require')
        const withOptions = committeeApp('all', [ALICE, BOB])
        const optionsStep = withOptions.automations[0]?.actions[0] as { props: object }
        optionsStep.props = { ...optionsStep.props, options: [{ value: 'buy' }, { value: 'wait' }] }
        const refused = await validateApp(withOptions)
        expect(refused.exitCode).not.toBe(0)
        expect(refused.output).toContain('options')
      })
    }
  )
})
