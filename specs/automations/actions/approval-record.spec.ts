/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import { TEST_INTERNAL_SCHEDULER_TOKEN } from '@/specs/fixtures/test-constants'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for an approval raised on a record
 *
 * User Story: US-AUTOMATIONS-ACTIONS-APPROVAL-RECORD
 * Source: src/domain/models/app/automations/actions/approval/request.ts (`props.record`)
 *
 * A legal team keeps contracts as records. A member presses "Request review"
 * on a contract; the review automation raises an approval on that contract for
 * Dana from legal and, when asked, freezes the contract until she answers. The
 * assertions read the contract's approvals list, the answers to edits, and the
 * contract's fields.
 */

test.use({ serverMode: 'inprocess' })

const DANA = 'dana.legal@contracts-desk.example'
const PASSWORD = 'TestPassword123!'

/** The contracts desk; `lock` decides whether a review freezes the contract. */
const contractsDesk = (lock: boolean, recordId = '{{trigger.data.input.recordId}}') => ({
  name: 'contracts-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'contracts',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'request_review',
          type: 'button' as const,
          label: 'Request review',
          action: 'automation' as const,
          automation: 'review-contract',
        },
      ],
      permissions: {
        read: ['admin', 'member'] as const,
        create: ['admin'] as const,
        update: ['admin', 'member'] as const,
        delete: ['admin'] as const,
      },
    },
  ],
  automations: [
    {
      name: 'review-contract',
      trigger: { type: 'manual' as const, requiredRole: 'member' as const },
      actions: [
        {
          name: 'legalReview',
          type: 'approval' as const,
          operator: 'request' as const,
          props: {
            approvers: [DANA],
            message: 'Please review contract {{trigger.data.input.recordId}}',
            record: { table: 'contracts', id: recordId, lock },
          },
        },
      ],
    },
    {
      name: 'retitle-contract',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'retitle',
          type: 'record' as const,
          operator: 'update' as const,
          props: {
            table: 'contracts',
            id: '{{trigger.data.contractId}}',
            data: { title: 'Retitled by an automation' },
          },
        },
      ],
    },
  ],
})

/** Two contracts; answers their ids. */
async function seedContracts(
  executeQuery: ExecuteQueryFn
): Promise<{ readonly northwind: string; readonly globex: string }> {
  const seeded = await executeQuery(
    `INSERT INTO contracts (title) VALUES ('Northwind supply'), ('Globex lease') RETURNING id, title`
  )
  const idOf = (title: string) =>
    String(seeded.rows.find((row: { title: string }) => row.title === title)?.id)
  return { northwind: idOf('Northwind supply'), globex: idOf('Globex lease') }
}

/** One request as the record's approvals list answers it. */
interface RecordApproval {
  readonly id: string
  readonly status: string
  readonly locked: boolean
  readonly message: string
  readonly decidedAt?: string
  readonly decidedBy?: string
}

/** The contract's approvals list, as the signed-in account reads it. */
async function approvalsOf(
  request: APIRequestContext,
  contractId: string
): Promise<{ readonly status: number; readonly approvals: readonly RecordApproval[] }> {
  const response = await request.get(`/api/tables/contracts/records/${contractId}/approvals`)
  if (response.status() !== 200) return { status: response.status(), approvals: [] }
  const body = (await response.json()) as { approvals: readonly RecordApproval[] }
  return { status: 200, approvals: body.approvals }
}

/** Press the contract's review button as the signed-in account. */
async function pressReview(request: APIRequestContext, contractId: string): Promise<number> {
  const response = await request.post(
    `/api/tables/contracts/records/${contractId}/buttons/request_review`
  )
  return response.status()
}

/** The pending request raised on a contract: its id and its run's. */
async function pendingRequest(
  executeQuery: ExecuteQueryFn,
  contractId: string
): Promise<{ readonly runId: string; readonly approvalId: string }> {
  let found: { runId: string; approvalId: string } | undefined
  await expect
    .poll(async () => {
      const result = await executeQuery(
        `SELECT id, run_id FROM system.automation_approval_requests
          WHERE message = $1 AND status = 'pending'`,
        [`Please review contract ${contractId}`]
      )
      const row = result.rows[0] as { id: string; run_id: string } | undefined
      found = row ? { runId: row.run_id, approvalId: row.id } : undefined
      return found !== undefined
    })
    .toBe(true)
  return found!
}

/** The contract's title as stored. */
async function titleOf(executeQuery: ExecuteQueryFn, contractId: string): Promise<string> {
  const result = await executeQuery('SELECT title FROM contracts WHERE id = $1', [contractId])
  return String(result.rows[0]?.title)
}

/** The desk with its review step's `record` replaced. */
const deskWithReviewRecord = (record: Readonly<Record<string, unknown>>) => {
  const desk = contractsDesk(true)
  return {
    ...desk,
    automations: desk.automations.map((automation) =>
      automation.name !== 'review-contract'
        ? automation
        : {
            ...automation,
            actions: automation.actions.map((action) => ({
              ...action,
              props: { ...action.props, record },
            })),
          }
    ),
  }
}

/**
 * The desk plus a review started by webhook, naming the contract from the call's
 * body. `listed` declares the webhook as the second entry of `triggers`, after a
 * record event on contracts.
 */
const deskReviewedByWebhook = (auth?: Readonly<Record<string, string>>, listed = false) => {
  const desk = contractsDesk(true)
  const webhook = {
    type: 'webhook' as const,
    method: 'POST' as const,
    ...(auth === undefined ? {} : { auth }),
  }
  return {
    ...desk,
    ...(auth === undefined ? {} : { env: [{ key: 'REVIEW_HOOK_KEY', required: false }] }),
    automations: [
      ...desk.automations,
      {
        name: 'review-from-crm',
        ...(listed
          ? {
              triggers: [
                { type: 'record' as const, table: 'contracts', events: ['update' as const] },
                webhook,
              ],
            }
          : { trigger: webhook }),
        actions: [
          {
            name: 'crmReview',
            type: 'approval' as const,
            operator: 'request' as const,
            props: {
              approvers: [DANA],
              message: 'The CRM asks for a review',
              record: { table: 'contracts', id: '{{trigger.data.contractId}}', lock: true },
            },
          },
        ],
      },
    ],
  }
}

/** Validate `config` with the CLI; answer its exit code and everything it printed. */
async function validated(
  config: unknown
): Promise<{ readonly code: number | null; readonly said: string }> {
  const path = await createTempConfigFile(JSON.stringify(config), 'json')
  try {
    const run = await captureCliCommand('validate', [path])
    return { code: run.exitCode, said: `${run.stdout}\n${run.stderr}` }
  } finally {
    await cleanupTempConfigFile(path)
  }
}

/**
 * Remove every approval-lock trigger from the database, as on a database whose
 * tables were made by a release before the lock existed. Lock triggers keep
 * `approval_lock` in their name whatever else it holds.
 */
const DROP_LOCK_TRIGGERS = `DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT tgname, tgrelid::regclass::text AS rel FROM pg_trigger
            WHERE NOT tgisinternal AND tgname LIKE '%approval_lock%' LOOP
    EXECUTE format('DROP TRIGGER %I ON %s', t.tgname, t.rel);
  END LOOP;
END $$`

/** Schedule the signed-in account's erasure, collapse its grace window, and run the due sweep. */
async function eraseAccount(
  request: APIRequestContext,
  executeQuery: ExecuteQueryFn,
  account: { readonly id: string }
): Promise<number> {
  const scheduled = await request.post('/api/account/delete', {
    headers: { 'Content-Type': 'application/json' },
    data: { confirm: true },
  })
  expect(scheduled.status()).toBe(202)
  await executeQuery(
    `UPDATE auth."user" SET "scheduledErasureAt" = now() - INTERVAL '1 day' WHERE id = $1`,
    [account.id]
  )
  const swept = await request.post('/api/account/purge-due', {
    headers: { 'X-Internal-Scheduler-Token': TEST_INTERNAL_SCHEDULER_TOKEN },
  })
  return swept.status()
}

const PRIYA = 'priya.finance@budget-office.example'

/**
 * The budget office: a spreadsheet of two sheets, kept as two tables, and a
 * third table no review names. A member starts the 2027 budget review by hand;
 * it raises one request on both sheets, freezing them when `lock` is true.
 * `tables` replaces the names the review step gives.
 */
const budgetOffice = (
  lock: boolean,
  tables: readonly string[] = ['budget_lines', 'budget_totals']
) => ({
  name: 'budget-office',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'budget_lines',
      fields: [
        { id: 1, name: 'line', type: 'single-line-text' as const },
        { id: 2, name: 'amount', type: 'integer' as const },
      ],
      permissions: {
        read: ['admin', 'member'] as const,
        create: ['admin', 'member'] as const,
        update: ['admin', 'member'] as const,
        delete: ['admin'] as const,
      },
    },
    {
      id: 2,
      name: 'budget_totals',
      fields: [
        { id: 1, name: 'department', type: 'single-line-text' as const },
        { id: 2, name: 'total', type: 'integer' as const },
      ],
      permissions: {
        read: ['admin', 'member'] as const,
        create: ['admin', 'member'] as const,
        update: ['admin', 'member'] as const,
        delete: ['admin'] as const,
      },
    },
    {
      id: 3,
      name: 'salaries',
      fields: [
        { id: 1, name: 'employee', type: 'single-line-text' as const },
        { id: 2, name: 'gross', type: 'integer' as const },
      ],
      permissions: {
        read: ['admin'] as const,
        create: ['admin'] as const,
        update: ['admin'] as const,
        delete: ['admin'] as const,
      },
    },
    {
      id: 4,
      name: 'expense_claims',
      fields: [{ id: 1, name: 'claim', type: 'single-line-text' as const }],
      permissions: {
        read: ['admin', 'member'] as const,
        create: ['admin', 'member'] as const,
        update: ['admin', 'member'] as const,
        delete: ['admin'] as const,
      },
    },
  ],
  automations: [
    {
      name: 'budget-review',
      trigger: { type: 'manual' as const, requiredRole: 'member' as const },
      actions: [
        {
          name: 'financeReview',
          type: 'approval' as const,
          operator: 'request' as const,
          props: {
            approvers: [PRIYA],
            message: 'Please approve the 2027 budget',
            tables: { names: tables, lock },
          },
        },
      ],
    },
    {
      name: 'restate-totals',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'restate',
          type: 'record' as const,
          operator: 'create' as const,
          props: {
            table: 'budget_totals',
            data: { department: 'Restated by an automation', total: 1 },
          },
        },
      ],
    },
  ],
})

/** The budget office with its review step's props merged with `props`. */
const budgetWithReviewProps = (props: Readonly<Record<string, unknown>>) => {
  const office = budgetOffice(true)
  return {
    ...office,
    automations: office.automations.map((automation) =>
      automation.name !== 'budget-review'
        ? automation
        : {
            ...automation,
            actions: automation.actions.map((action) => ({
              ...action,
              props: { ...action.props, ...props },
            })),
          }
    ),
  }
}

/** The budget office whose review is started by a webhook, keyed when `auth` is given. */
const budgetReviewedByWebhook = (lock: boolean, auth?: Readonly<Record<string, string>>) => {
  const office = budgetOffice(lock)
  return {
    ...office,
    ...(auth === undefined ? {} : { env: [{ key: 'BUDGET_HOOK_KEY', required: false }] }),
    automations: office.automations.map((automation) =>
      automation.name !== 'budget-review'
        ? automation
        : {
            ...automation,
            trigger: {
              type: 'webhook' as const,
              method: 'POST' as const,
              ...(auth === undefined ? {} : { auth }),
            },
          }
    ),
  }
}

/** The two sheets' starting rows; answers the Marketing line's id. */
async function seedBudget(executeQuery: ExecuteQueryFn): Promise<{ readonly marketing: string }> {
  const lines = await executeQuery(
    `INSERT INTO budget_lines (line, amount) VALUES ('Marketing', 120000), ('Hiring', 340000) RETURNING id, line`
  )
  await executeQuery(`INSERT INTO budget_totals (department, total) VALUES ('Sales', 460000)`)
  await executeQuery(`INSERT INTO expense_claims (claim) VALUES ('Train to Lyon')`)
  const marketing = lines.rows.find((row: { line: string }) => row.line === 'Marketing')
  return { marketing: String(marketing?.id) }
}

/** One request as a table's approvals list answers it. */
interface TableApproval {
  readonly id: string
  readonly status: string
  readonly locked: boolean
  readonly tables: readonly string[]
  readonly message: string
  readonly decidedAt?: string
  readonly decidedBy?: string
}

/** The table's approvals list, as the signed-in account reads it. */
async function tableApprovalsOf(
  request: APIRequestContext,
  table: string
): Promise<{ readonly status: number; readonly approvals: readonly TableApproval[] }> {
  const response = await request.get(`/api/tables/${table}/approvals`)
  if (response.status() !== 200) return { status: response.status(), approvals: [] }
  const body = (await response.json()) as { approvals: readonly TableApproval[] }
  return { status: 200, approvals: body.approvals }
}

/** Start the budget review as the signed-in account; answers whether it was accepted. */
async function startBudgetReview(request: APIRequestContext): Promise<boolean> {
  const response = await request.post('/api/automations/budget-review/trigger', { data: {} })
  return response.ok()
}

/** The pending budget request: its id and its run's. */
async function pendingBudgetRequest(
  executeQuery: ExecuteQueryFn
): Promise<{ readonly runId: string; readonly approvalId: string }> {
  let found: { runId: string; approvalId: string } | undefined
  await expect
    .poll(async () => {
      const result = await executeQuery(
        `SELECT id, run_id FROM system.automation_approval_requests
          WHERE message = 'Please approve the 2027 budget' AND status = 'pending'`
      )
      const row = result.rows[0] as { id: string; run_id: string } | undefined
      found = row ? { runId: row.run_id, approvalId: row.id } : undefined
      return found !== undefined
    })
    .toBe(true)
  return found!
}

/** Every write the budget office's sheets may receive, as the signed-in account; answers the statuses. */
async function writeToSheets(
  request: APIRequestContext,
  marketing: string
): Promise<{ readonly create: number; readonly update: number; readonly remove: number }> {
  const create = await request.post('/api/tables/budget_totals/records', {
    data: { department: 'Support', total: 90_000 },
  })
  const update = await request.patch(`/api/tables/budget_lines/records/${marketing}`, {
    data: { amount: 150_000 },
  })
  const remove = await request.delete(`/api/tables/budget_lines/records/${marketing}`)
  return { create: create.status(), update: update.status(), remove: remove.status() }
}

/** How many rows a table holds, read straight from the database. */
async function rowCount(executeQuery: ExecuteQueryFn, table: string): Promise<number> {
  const result = await executeQuery(`SELECT COUNT(*)::int AS count FROM ${table}`)
  return Number(result.rows[0]?.count)
}

/**
 * The budget office whose locking review is started by `trigger`, with the
 * expense claims' table replaced by `claims` and the automations of `extra`
 * added beside it. `forms` adds the app's forms.
 */
const budgetReviewStartedBy = (
  trigger: Readonly<Record<string, unknown>>,
  options: {
    readonly claims?: Readonly<Record<string, unknown>>
    readonly extra?: readonly Readonly<Record<string, unknown>>[]
    readonly forms?: readonly Readonly<Record<string, unknown>>[]
  } = {}
) => {
  const office = budgetOffice(true)
  return {
    ...office,
    ...(options.forms === undefined ? {} : { forms: options.forms }),
    tables: office.tables.map((table) =>
      table.name === 'expense_claims' && options.claims !== undefined
        ? { ...table, ...options.claims }
        : table
    ),
    automations: [
      ...office.automations.map((automation) =>
        automation.name !== 'budget-review' ? automation : { ...automation, trigger }
      ),
      ...(options.extra ?? []),
    ],
  }
}

/** An automation `starter` starts, whose one step calls the budget review. */
const callerOfBudgetReview = (name: string, starter: Readonly<Record<string, unknown>>) => ({
  name,
  trigger: starter,
  actions: [
    {
      name: 'handOff',
      type: 'automation',
      operator: 'call',
      props: { name: 'budget-review', mode: 'sync' },
    },
  ],
})

/** The first sentence of the refusal of a locking request raised by `reason`. */
const lockRefusal = (where: string, kind: 'tables' | 'record', reason: string): string =>
  `${where}: a request with \`${kind}.lock: true\` may not be raised by ${reason}, since someone who is not signed in could start it and freeze ${kind === 'tables' ? 'whole tables' : 'a record'}.`

/** The remedy every refusal of a locking request's trigger ends with. */
const LOCK_REMEDY =
  'Raise it by hand, from a record button, on a schedule, from a webhook that checks a secret or a session, or from a record or comment event on a table only signed-in accounts can write.'

/** The contracts desk whose locking review is started by `trigger`, naming `id`. */
const deskReviewStartedBy = (
  trigger: Readonly<Record<string, unknown>>,
  id: string,
  contractPermissions?: Readonly<Record<string, unknown>>
) => {
  const desk = deskWithReviewRecord({ table: 'contracts', id, lock: true })
  return {
    ...desk,
    tables: desk.tables.map((table) =>
      contractPermissions === undefined
        ? table
        : { ...table, permissions: { ...table.permissions, ...contractPermissions } }
    ),
    automations: desk.automations.map((automation) =>
      automation.name !== 'review-contract' ? automation : { ...automation, trigger }
    ),
  }
}

/**
 * The budget office where each budget line lists the expense claims it pays
 * for, and each claim the budget lines it is charged to (two many-to-many
 * fields, one on each side); and a department request form, open to
 * everyone, that adds a total to the budget totals.
 */
const linkedBudgetOffice = () => {
  const office = budgetOffice(true)
  return {
    ...office,
    tables: office.tables.map((table) => {
      if (table.name === 'budget_lines') {
        return {
          ...table,
          fields: [
            ...table.fields,
            {
              id: 3,
              name: 'claims',
              type: 'relationship' as const,
              relatedTable: 'expense_claims',
              relationType: 'many-to-many' as const,
              displayField: 'claim',
            },
          ],
        }
      }
      if (table.name === 'expense_claims') {
        return {
          ...table,
          fields: [
            ...table.fields,
            {
              id: 2,
              name: 'charged_to',
              type: 'relationship' as const,
              relatedTable: 'budget_lines',
              relationType: 'many-to-many' as const,
              displayField: 'line',
            },
          ],
        }
      }
      return table
    }),
    forms: [
      {
        id: 1,
        name: 'department-total',
        title: 'Send your department total',
        submitTo: { table: 'budget_totals' },
        fields: [
          { kind: 'table-field' as const, column: 'department', required: true },
          { kind: 'table-field' as const, column: 'total', required: true },
        ],
      },
    ],
  }
}

/**
 * The contracts desk where each contract lists its clauses and each clause the
 * contracts using it (two many-to-many fields, one on each side).
 */
const deskWithClauses = () => {
  const desk = contractsDesk(true)
  return {
    ...desk,
    tables: [
      ...desk.tables.map((table) => ({
        ...table,
        fields: [
          ...table.fields,
          {
            id: 3,
            name: 'clauses',
            type: 'relationship' as const,
            relatedTable: 'clauses',
            relationType: 'many-to-many' as const,
            displayField: 'heading',
          },
        ],
      })),
      {
        id: 2,
        name: 'clauses',
        fields: [
          { id: 1, name: 'heading', type: 'single-line-text' as const },
          {
            id: 2,
            name: 'used_in',
            type: 'relationship' as const,
            relatedTable: 'contracts',
            relationType: 'many-to-many' as const,
            displayField: 'title',
          },
        ],
        permissions: {
          read: ['admin', 'member'] as const,
          create: ['admin'] as const,
          update: ['admin', 'member'] as const,
          delete: ['admin'] as const,
        },
      },
    ],
  }
}

/** The id of a linked record, as a many-to-many field lists it (an id, or an object holding one). */
const linkedId = (linked: unknown): string =>
  typeof linked === 'object' && linked !== null && 'id' in linked
    ? String((linked as { id: unknown }).id)
    : String(linked)

/** The approval-lock sentence a refused write carries. */
const APPROVAL_LOCK_SENTENCE =
  'This record or its table is awaiting approval and cannot be written to until the approval is decided'

test.describe('US-AUTOMATIONS-ACTIONS-APPROVAL-RECORD: Approval Raised on a Record', () => {
  test(
    'APP-AUTOMATION-APPROVAL-RECORD-001: Pressing the record review button raises the request on that record: its approvals list shows it pending and locking to a member who may read the record, and answers 404 to one who may not',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedUser,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      executeQuery,
    }) => {
      // GIVEN: the desk, Dana from legal, and two contracts
      await startServerWithSchema(contractsDesk(true))
      await createAuthenticatedUser({ email: DANA, password: PASSWORD, name: 'Dana Legal' })
      const { northwind, globex } = await seedContracts(executeQuery)

      // WHEN: a member presses Request review on the Northwind contract
      await createAuthenticatedMember({ email: 'sam.sales@contracts-desk.example' })
      expect(await pressReview(request, northwind)).toBe(200)
      await pendingRequest(executeQuery, northwind)

      // THEN: the request is listed on Northwind, pending and locking, and on nothing else
      const listed = await approvalsOf(request, northwind)
      expect(listed.status).toBe(200)
      expect(listed.approvals).toHaveLength(1)
      expect(listed.approvals[0]).toMatchObject({
        status: 'pending',
        locked: true,
        message: `Please review contract ${northwind}`,
      })
      expect((await approvalsOf(request, globex)).approvals).toEqual([])

      // AND: an account that may not read contracts is answered 404
      await createAuthenticatedViewer({ email: 'vic.viewer@contracts-desk.example' })
      expect((await approvalsOf(request, northwind)).status).toBe(404)
    }
  )

  test(
    'APP-AUTOMATION-APPROVAL-RECORD-002: While a locking request waits, an admin update and deletion of the record are refused with 409 naming the pending approval, a record step of another automation fails the same way, and another record of the table stays editable',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedUser,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: a locking review waiting on Northwind
      await startServerWithSchema(contractsDesk(true))
      await createAuthenticatedUser({ email: DANA, password: PASSWORD, name: 'Dana Legal' })
      const { northwind, globex } = await seedContracts(executeQuery)
      await createAuthenticatedMember({ email: 'sam.sales@contracts-desk.example' })
      expect(await pressReview(request, northwind)).toBe(200)
      await pendingRequest(executeQuery, northwind)

      // WHEN: an admin edits and deletes Northwind, then edits Globex
      await createAuthenticatedAdmin()
      const edit = await request.patch(`/api/tables/contracts/records/${northwind}`, {
        data: { title: 'Northwind supply v2' },
      })
      const removal = await request.delete(`/api/tables/contracts/records/${northwind}`)
      const other = await request.patch(`/api/tables/contracts/records/${globex}`, {
        data: { title: 'Globex lease v2' },
      })

      // THEN: both Northwind writes are refused naming the approval; Globex changed
      expect(edit.status()).toBe(409)
      expect((await edit.text()).toLowerCase()).toContain('approval')
      expect(removal.status()).toBe(409)
      expect(other.status()).toBe(200)
      expect(await titleOf(executeQuery, northwind)).toBe('Northwind supply')
      expect(await titleOf(executeQuery, globex)).toBe('Globex lease v2')

      // AND: an automation's record step is refused the same way
      await request.post('/api/automations/retitle-contract/webhook', {
        data: { contractId: northwind },
      })
      await expect
        .poll(async () => {
          const result = await executeQuery(
            `SELECT s.status, s.error FROM system.automation_run_steps s
               JOIN system.automation_runs r ON r.id = s.run_id
               JOIN system.automation_definitions d ON d.id = r.automation_id
              WHERE d.name = 'retitle-contract'`
          )
          const step = result.rows[0] as { status: string; error: unknown } | undefined
          return step ? `${step.status}:${JSON.stringify(step.error).toLowerCase()}` : ''
        })
        .toMatch(/^failed:.*approval/)
      expect(await titleOf(executeQuery, northwind)).toBe('Northwind supply')
    }
  )

  test(
    'APP-AUTOMATION-APPROVAL-RECORD-003: Once the approver approves, the record accepts changes again, and its approvals list shows the request approved, when, and the approver display name',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedUser,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      signIn,
      executeQuery,
    }) => {
      // GIVEN: a locking review waiting on Northwind
      await startServerWithSchema(contractsDesk(true))
      await createAuthenticatedUser({ email: DANA, password: PASSWORD, name: 'Dana Legal' })
      const { northwind } = await seedContracts(executeQuery)
      await createAuthenticatedMember({ email: 'sam.sales@contracts-desk.example' })
      expect(await pressReview(request, northwind)).toBe(200)
      const { runId, approvalId } = await pendingRequest(executeQuery, northwind)

      // WHEN: Dana approves it
      await signIn({ email: DANA, password: PASSWORD })
      const approved = await request.post(
        `/api/automations/runs/${runId}/approvals/${approvalId}/approve`
      )
      expect(approved.status()).toBe(200)

      // THEN: the contract is listed approved, no longer locking, with when and by whom
      const listed = await approvalsOf(request, northwind)
      expect(listed.approvals[0]).toMatchObject({
        status: 'approved',
        locked: false,
        decidedBy: 'Dana Legal',
      })
      expect(Number.isNaN(Date.parse(String(listed.approvals[0]?.decidedAt)))).toBe(false)

      // AND: an admin may change it again
      await createAuthenticatedAdmin()
      const edit = await request.patch(`/api/tables/contracts/records/${northwind}`, {
        data: { title: 'Northwind supply, signed' },
      })
      expect(edit.status()).toBe(200)
      expect(await titleOf(executeQuery, northwind)).toBe('Northwind supply, signed')
    }
  )

  test(
    'APP-AUTOMATION-APPROVAL-RECORD-004: A rejection releases the lock too, and the list shows the request rejected',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedUser,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      signIn,
      executeQuery,
    }) => {
      // GIVEN: a locking review waiting on Northwind
      await startServerWithSchema(contractsDesk(true))
      await createAuthenticatedUser({ email: DANA, password: PASSWORD, name: 'Dana Legal' })
      const { northwind } = await seedContracts(executeQuery)
      await createAuthenticatedMember({ email: 'sam.sales@contracts-desk.example' })
      expect(await pressReview(request, northwind)).toBe(200)
      const { runId, approvalId } = await pendingRequest(executeQuery, northwind)

      // WHEN: Dana rejects it
      await signIn({ email: DANA, password: PASSWORD })
      const rejected = await request.post(
        `/api/automations/runs/${runId}/approvals/${approvalId}/reject`
      )
      expect(rejected.status()).toBe(200)

      // THEN: the list shows it rejected, and the contract may change again
      expect((await approvalsOf(request, northwind)).approvals[0]?.status).toBe('rejected')
      await createAuthenticatedAdmin()
      const edit = await request.patch(`/api/tables/contracts/records/${northwind}`, {
        data: { title: 'Northwind supply, redrafted' },
      })
      expect(edit.status()).toBe(200)
    }
  )

  test(
    'APP-AUTOMATION-APPROVAL-RECORD-005: A request naming a record that does not exist fails its step before any approval is raised, and the run writes nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a desk whose review names a contract id nobody holds
      await startServerWithSchema(contractsDesk(true, '987654'))
      const { northwind } = await seedContracts(executeQuery)

      // WHEN: an admin presses Request review on Northwind
      await createAuthenticatedAdmin()
      expect(await pressReview(request, northwind)).toBe(200)

      // THEN: the review step failed and raised no request
      await expect
        .poll(async () => {
          const result = await executeQuery(
            `SELECT r.status FROM system.automation_runs r
               JOIN system.automation_definitions d ON d.id = r.automation_id
              WHERE d.name = 'review-contract'`
          )
          return (result.rows[0] as { status?: string } | undefined)?.status
        })
        .toBe('failed')
      const raised = await executeQuery(
        'SELECT COUNT(*)::int AS count FROM system.automation_approval_requests'
      )
      expect(raised.rows[0]?.count).toBe(0)
    }
  )

  test(
    'APP-AUTOMATION-APPROVAL-RECORD-006: Without lock, the record stays editable while its request waits, and the request is still listed on it',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedUser,
      createAuthenticatedMember,
      executeQuery,
    }) => {
      // GIVEN: a review that does not lock, waiting on Northwind
      await startServerWithSchema(contractsDesk(false))
      await createAuthenticatedUser({ email: DANA, password: PASSWORD, name: 'Dana Legal' })
      const { northwind } = await seedContracts(executeQuery)
      await createAuthenticatedMember({ email: 'sam.sales@contracts-desk.example' })
      expect(await pressReview(request, northwind)).toBe(200)
      await pendingRequest(executeQuery, northwind)

      // WHEN: the member edits the contract
      const edit = await request.patch(`/api/tables/contracts/records/${northwind}`, {
        data: { title: 'Northwind supply, annex added' },
      })

      // THEN: the edit lands, and the request is listed pending, not locking
      expect(edit.status()).toBe(200)
      expect(await titleOf(executeQuery, northwind)).toBe('Northwind supply, annex added')
      expect((await approvalsOf(request, northwind)).approvals[0]).toMatchObject({
        status: 'pending',
        locked: false,
      })
    }
  )

  test(
    'APP-AUTOMATION-APPROVAL-RECORD-007: A second locking request on a record a request already locks fails its step saying the record is awaiting approval, and the first request is untouched',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedUser,
      createAuthenticatedMember,
      executeQuery,
    }) => {
      // GIVEN: a locking review waiting on Northwind
      await startServerWithSchema(contractsDesk(true))
      await createAuthenticatedUser({ email: DANA, password: PASSWORD, name: 'Dana Legal' })
      const { northwind } = await seedContracts(executeQuery)
      await createAuthenticatedMember({ email: 'sam.sales@contracts-desk.example' })
      expect(await pressReview(request, northwind)).toBe(200)
      const first = await pendingRequest(executeQuery, northwind)

      // WHEN: the member presses Request review again
      expect(await pressReview(request, northwind)).toBe(200)

      // THEN: the second run failed saying the contract awaits approval
      await expect
        .poll(async () => {
          const result = await executeQuery(
            `SELECT r.status, r.error FROM system.automation_runs r
               JOIN system.automation_definitions d ON d.id = r.automation_id
              WHERE d.name = 'review-contract' AND r.id <> $1`,
            [first.runId]
          )
          const run = result.rows[0] as { status: string; error: unknown } | undefined
          return run ? `${run.status}:${JSON.stringify(run.error).toLowerCase()}` : ''
        })
        .toMatch(/^failed:.*awaiting approval/)

      // AND: the first request is still the one listed, pending
      const listed = await approvalsOf(request, northwind)
      expect(listed.approvals.map((approval) => approval.id)).toEqual([first.approvalId])
      expect(listed.approvals[0]?.status).toBe('pending')
    }
  )

  test(
    'APP-AUTOMATION-APPROVAL-RECORD-008: A locking review added to an app whose tables already exist, on a database made before the lock, freezes the record after a restart with the tables unchanged',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedUser,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: the desk whose review does not lock yet, on a database whose
      // tables carry no lock, as one an earlier release made
      await startServerWithSchema(contractsDesk(false))
      await executeQuery(DROP_LOCK_TRIGGERS)

      // WHEN: the operator makes the review lock and restarts, the tables unchanged
      await startServerWithSchema(contractsDesk(true))
      await createAuthenticatedUser({ email: DANA, password: PASSWORD, name: 'Dana Legal' })
      const { northwind } = await seedContracts(executeQuery)
      await createAuthenticatedMember({ email: 'sam.sales@contracts-desk.example' })
      expect(await pressReview(request, northwind)).toBe(200)
      await pendingRequest(executeQuery, northwind)

      // THEN: the contract is frozen: an admin's edit is refused, and nothing changed
      await createAuthenticatedAdmin()
      const edit = await request.patch(`/api/tables/contracts/records/${northwind}`, {
        data: { title: 'Northwind supply v2' },
      })
      expect(edit.status()).toBe(409)
      expect(await titleOf(executeQuery, northwind)).toBe('Northwind supply')
    }
  )

  test(
    'APP-AUTOMATION-APPROVAL-RECORD-009: Validate refuses a locking request whose table is a template, naming the step, and accepts the same request naming its table',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: the desk, and the desk whose review names its table from the trigger
      const named = contractsDesk(true)
      const templated = deskWithReviewRecord({
        table: '{{trigger.data.input.table}}',
        id: '{{trigger.data.input.recordId}}',
        lock: true,
      })

      // WHEN: both are validated
      const good = await validated(named)
      const refused = await validated(templated)

      // THEN: the desk validates; the templated table is refused, naming the step and the lock
      expect(good.code, good.said).toBe(0)
      expect(refused.code).toBe(1)
      expect(refused.said).toContain('legalReview')
      expect(refused.said).toContain('lock')
    }
  )

  test(
    'APP-AUTOMATION-APPROVAL-RECORD-010: Validate refuses a locking request whose record id comes from a webhook anyone may call, alone or as one entry of its trigger list, naming the step, and accepts it once the webhook requires a key',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: a review the CRM starts by webhook, naming the contract in its body,
      // once on an open webhook and once on a webhook requiring a key
      const open = deskReviewedByWebhook()
      const keyed = deskReviewedByWebhook({
        type: 'apiKey',
        key: '$env.REVIEW_HOOK_KEY',
        header: 'X-API-Key',
      })

      const openListed = deskReviewedByWebhook(undefined, true)
      const keyedListed = deskReviewedByWebhook(
        { type: 'apiKey', key: '$env.REVIEW_HOOK_KEY', header: 'X-API-Key' },
        true
      )

      // WHEN: each is validated, the webhook alone and after a record event in a trigger list
      const refused = await validated(open)
      const good = await validated(keyed)
      const refusedListed = await validated(openListed)
      const goodListed = await validated(keyedListed)

      // THEN: the open webhook's locking review is refused naming the step; the keyed one validates
      expect(refused.code).toBe(1)
      expect(refused.said).toContain('crmReview')
      expect(good.code, good.said).toBe(0)
      expect(refusedListed.code).toBe(1)
      expect(refusedListed.said).toContain('crmReview')
      expect(goodListed.code, goodListed.said).toBe(0)
    }
  )

  test(
    'APP-AUTOMATION-APPROVAL-RECORD-011: On SQLite, a restart adding computed fields boots while a record is frozen, the frozen record gets its computed values, and it stays frozen',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedUser,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: the desk on SQLite with a locking review waiting on Northwind
      const sqlite = { databaseEngine: 'sqlite' as const, mode: 'spawn' as const }
      await startServerWithSchema(contractsDesk(true), sqlite)
      await createAuthenticatedUser({ email: DANA, password: PASSWORD, name: 'Dana Legal' })
      const { northwind } = await seedContracts(executeQuery)
      await createAuthenticatedMember({ email: 'sam.sales@contracts-desk.example' })
      expect(await pressReview(request, northwind)).toBe(200)
      await expect
        .poll(async () => (await approvalsOf(request, northwind)).approvals[0]?.status)
        .toBe('pending')

      // WHEN: the operator adds two computed fields, one reading the other, and restarts
      const desk = contractsDesk(true)
      const [contracts] = desk.tables
      await startServerWithSchema(
        {
          ...desk,
          tables: [
            {
              ...contracts!,
              fields: [
                ...contracts!.fields,
                { id: 3, name: 'code', type: 'formula' as const, formula: 'UPPER(title)' },
                { id: 4, name: 'code_key', type: 'formula' as const, formula: 'LOWER(code)' },
              ],
            },
          ],
        },
        sqlite
      )

      // THEN: the frozen contract carries both values
      const stored = await executeQuery('SELECT code, code_key FROM contracts WHERE id = ?', [
        northwind,
      ])
      expect(stored.rows[0]).toMatchObject({
        code: 'NORTHWIND SUPPLY',
        code_key: 'northwind supply',
      })

      // AND: it is still frozen to an admin
      await createAuthenticatedAdmin()
      const edit = await request.patch(`/api/tables/contracts/records/${northwind}`, {
        data: { title: 'Northwind supply v2' },
      })
      expect(edit.status()).toBe(409)
    }
  )

  test(
    'APP-AUTOMATION-APPROVAL-RECORD-012: Erasing an account whose contract is frozen by another member review succeeds: the contract goes with her and the request no longer waits',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedUser,
      createAuthenticatedMember,
      signIn,
      executeQuery,
    }) => {
      // GIVEN: Mia's own contract (its author recorded), frozen by a review Sam raised on it
      const desk = contractsDesk(true)
      await startServerWithSchema({
        ...desk,
        tables: desk.tables.map((table) => ({
          ...table,
          fields: [...table.fields, { id: 3, name: 'author', type: 'created-by' as const }],
          permissions: { ...table.permissions, create: ['admin', 'member'] as const },
        })),
      })
      await createAuthenticatedUser({ email: DANA, password: PASSWORD, name: 'Dana Legal' })
      const mia = await createAuthenticatedMember({
        email: 'mia.ops@contracts-desk.example',
        password: PASSWORD,
      })
      const created = await request.post('/api/tables/contracts/records', {
        data: { title: 'Mia office lease' },
      })
      expect(created.status()).toBe(201)
      const lease = String(((await created.json()) as { id: unknown }).id)
      await createAuthenticatedMember({ email: 'sam.sales@contracts-desk.example' })
      expect(await pressReview(request, lease)).toBe(200)
      const { approvalId } = await pendingRequest(executeQuery, lease)

      // WHEN: Mia's account is erased
      await signIn({ email: 'mia.ops@contracts-desk.example', password: PASSWORD })
      expect(await eraseAccount(request, executeQuery, mia.user)).toBe(200)

      // THEN: her account and her contract are gone
      const left = await executeQuery('SELECT id FROM auth."user" WHERE id = $1', [mia.user.id])
      expect(left.rows).toHaveLength(0)
      const stillThere = await executeQuery('SELECT id FROM contracts WHERE id = $1', [lease])
      expect(stillThere.rows).toHaveLength(0)

      // AND: the request on it waits no more
      const raised = await executeQuery(
        'SELECT status FROM system.automation_approval_requests WHERE id = $1',
        [approvalId]
      )
      expect(raised.rows[0]?.status).not.toBe('pending')
    }
  )

  test(
    'APP-AUTOMATION-APPROVAL-RECORD-013: A request whose id template spells the record id with a leading zero locks and is listed on the record as stored',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedUser,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: the desk whose review is started by hand with the contract's reference
      const desk = deskWithReviewRecord({
        table: 'contracts',
        id: '{{trigger.data.contractRef}}',
        lock: true,
      })
      await startServerWithSchema({
        ...desk,
        automations: desk.automations.map((automation) =>
          automation.name === 'review-contract'
            ? {
                ...automation,
                actions: automation.actions.map((action) => ({
                  ...action,
                  props: { ...action.props, message: 'Please review the referenced contract' },
                })),
              }
            : automation
        ),
      })
      await createAuthenticatedUser({ email: DANA, password: PASSWORD, name: 'Dana Legal' })
      const { northwind } = await seedContracts(executeQuery)

      // WHEN: a member starts the review, typing the reference with a leading zero
      await createAuthenticatedMember({ email: 'sam.sales@contracts-desk.example' })
      const started = await request.post('/api/automations/review-contract/trigger', {
        data: { contractRef: `0${northwind}` },
      })
      expect(started.ok()).toBe(true)
      await expect
        .poll(async () => {
          const result = await executeQuery(
            `SELECT COUNT(*)::int AS count FROM system.automation_approval_requests
              WHERE message = 'Please review the referenced contract' AND status = 'pending'`
          )
          return result.rows[0]?.count
        })
        .toBe(1)

      // THEN: the request is listed on Northwind as it is stored
      const listed = await approvalsOf(request, northwind)
      expect(listed.approvals).toHaveLength(1)
      expect(listed.approvals[0]?.locked).toBe(true)

      // AND: Northwind is frozen to an admin
      await createAuthenticatedAdmin()
      const edit = await request.patch(`/api/tables/contracts/records/${northwind}`, {
        data: { title: 'Northwind supply v2' },
      })
      expect(edit.status()).toBe(409)
      expect(await titleOf(executeQuery, northwind)).toBe('Northwind supply')
    }
  )

  test(
    'APP-AUTOMATION-APPROVAL-RECORD-014: Starting a review on two tables raises one request listed on each of them, pending and locking, to a member who may read them, answers 404 to one who may not, and lists nothing on a table it does not name',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedUser,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      executeQuery,
    }) => {
      // GIVEN: the budget office, Priya from finance, and the two budget sheets
      await startServerWithSchema(budgetOffice(true))
      await createAuthenticatedUser({ email: PRIYA, password: PASSWORD, name: 'Priya Finance' })
      await seedBudget(executeQuery)

      // WHEN: a member starts the 2027 budget review
      await createAuthenticatedMember({ email: 'omar.ops@budget-office.example' })
      expect(await startBudgetReview(request)).toBe(true)
      const { approvalId } = await pendingBudgetRequest(executeQuery)

      // THEN: the same request is listed on both sheets, pending and locking, naming both
      for (const table of ['budget_lines', 'budget_totals']) {
        const listed = await tableApprovalsOf(request, table)
        expect(listed.status).toBe(200)
        expect(listed.approvals).toHaveLength(1)
        expect(listed.approvals[0]).toMatchObject({
          id: approvalId,
          status: 'pending',
          locked: true,
          tables: ['budget_lines', 'budget_totals'],
          message: 'Please approve the 2027 budget',
        })
      }

      // AND: a table the review does not name lists nothing
      const claims = await tableApprovalsOf(request, 'expense_claims')
      expect(claims.status).toBe(200)
      expect(claims.approvals).toEqual([])

      // AND: an account that may not read the budget is answered 404
      await createAuthenticatedViewer({ email: 'vera.viewer@budget-office.example' })
      expect((await tableApprovalsOf(request, 'budget_lines')).status).toBe(404)
    }
  )

  test(
    'APP-AUTOMATION-APPROVAL-RECORD-015: While a locking table request waits, an admin creating, changing or deleting a record of either table is refused with 409 naming the pending approval, a record step of another automation fails the same way, and a table the request does not name stays editable',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedUser,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: a locking budget review waiting on both sheets
      await startServerWithSchema(budgetOffice(true))
      await createAuthenticatedUser({ email: PRIYA, password: PASSWORD, name: 'Priya Finance' })
      const { marketing } = await seedBudget(executeQuery)
      await createAuthenticatedMember({ email: 'omar.ops@budget-office.example' })
      expect(await startBudgetReview(request)).toBe(true)
      await pendingBudgetRequest(executeQuery)

      // WHEN: an admin adds a total, raises the Marketing line and deletes it
      await createAuthenticatedAdmin()
      const writes = await writeToSheets(request, marketing)

      // THEN: all three are refused, and the sheets hold what they held
      expect(writes).toEqual({ create: 409, update: 409, remove: 409 })
      const refused = await request.post('/api/tables/budget_lines/records', {
        data: { line: 'Travel', amount: 25_000 },
      })
      expect(refused.status()).toBe(409)
      expect((await refused.text()).toLowerCase()).toContain('approval')
      expect(await rowCount(executeQuery, 'budget_lines')).toBe(2)
      expect(await rowCount(executeQuery, 'budget_totals')).toBe(1)
      const amount = await executeQuery('SELECT amount FROM budget_lines WHERE id = $1', [
        marketing,
      ])
      expect(Number(amount.rows[0]?.amount)).toBe(120_000)

      // AND: an automation's record step is refused the same way
      await request.post('/api/automations/restate-totals/webhook', { data: {} })
      await expect
        .poll(async () => {
          const result = await executeQuery(
            `SELECT s.status, s.error FROM system.automation_run_steps s
               JOIN system.automation_runs r ON r.id = s.run_id
               JOIN system.automation_definitions d ON d.id = r.automation_id
              WHERE d.name = 'restate-totals'`
          )
          const step = result.rows[0] as { status: string; error: unknown } | undefined
          return step ? `${step.status}:${JSON.stringify(step.error).toLowerCase()}` : ''
        })
        .toMatch(/^failed:.*approval/)
      expect(await rowCount(executeQuery, 'budget_totals')).toBe(1)

      // AND: the expense claims, which the review does not name, take a new row
      const claim = await request.post('/api/tables/expense_claims/records', {
        data: { claim: 'Taxi to the airport' },
      })
      expect(claim.status()).toBe(201)
      expect(await rowCount(executeQuery, 'expense_claims')).toBe(2)
    }
  )

  test(
    'APP-AUTOMATION-APPROVAL-RECORD-016: Once the approver approves a table request, both tables accept new records and changes again, and each lists the request approved, when, and the approver display name',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedUser,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      signIn,
      executeQuery,
    }) => {
      // GIVEN: a locking budget review waiting on both sheets
      await startServerWithSchema(budgetOffice(true))
      await createAuthenticatedUser({ email: PRIYA, password: PASSWORD, name: 'Priya Finance' })
      const { marketing } = await seedBudget(executeQuery)
      await createAuthenticatedMember({ email: 'omar.ops@budget-office.example' })
      expect(await startBudgetReview(request)).toBe(true)
      const { runId, approvalId } = await pendingBudgetRequest(executeQuery)

      // WHEN: Priya approves it
      await signIn({ email: PRIYA, password: PASSWORD })
      const approved = await request.post(
        `/api/automations/runs/${runId}/approvals/${approvalId}/approve`
      )
      expect(approved.status()).toBe(200)

      // THEN: both sheets list it approved, no longer locking, with when and by whom
      for (const table of ['budget_lines', 'budget_totals']) {
        const listed = await tableApprovalsOf(request, table)
        expect(listed.approvals[0]).toMatchObject({
          status: 'approved',
          locked: false,
          decidedBy: 'Priya Finance',
        })
        expect(Number.isNaN(Date.parse(String(listed.approvals[0]?.decidedAt)))).toBe(false)
      }

      // AND: an admin may add, change and delete records of both sheets again
      await createAuthenticatedAdmin()
      expect(await writeToSheets(request, marketing)).toEqual({
        create: 201,
        update: 200,
        remove: 204,
      })
      expect(await rowCount(executeQuery, 'budget_totals')).toBe(2)
    }
  )

  test(
    'APP-AUTOMATION-APPROVAL-RECORD-017: Cancelling the run that raised a locking table request ends it, both tables accept changes again, and each lists the request cancelled',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedUser,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: a locking budget review waiting on both sheets
      await startServerWithSchema(budgetOffice(true))
      await createAuthenticatedUser({ email: PRIYA, password: PASSWORD, name: 'Priya Finance' })
      const { marketing } = await seedBudget(executeQuery)
      await createAuthenticatedMember({ email: 'omar.ops@budget-office.example' })
      expect(await startBudgetReview(request)).toBe(true)
      const { runId } = await pendingBudgetRequest(executeQuery)

      // WHEN: an admin cancels the review's run
      await createAuthenticatedAdmin()
      const cancelled = await request.post(`/api/automations/runs/${runId}/cancel`)
      expect(cancelled.status()).toBe(200)

      // THEN: both sheets list the request cancelled and no longer locking
      for (const table of ['budget_lines', 'budget_totals']) {
        const listed = await tableApprovalsOf(request, table)
        expect(listed.approvals[0]).toMatchObject({ status: 'cancelled', locked: false })
      }

      // AND: the Marketing line may change again
      const edit = await request.patch(`/api/tables/budget_lines/records/${marketing}`, {
        data: { amount: 150_000 },
      })
      expect(edit.status()).toBe(200)
    }
  )

  test(
    'APP-AUTOMATION-APPROVAL-RECORD-018: A second locking request naming a table a waiting request already freezes fails its step saying the table is awaiting approval, and the first request keeps waiting and locking',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedUser,
      createAuthenticatedMember,
      executeQuery,
    }) => {
      // GIVEN: a locking budget review waiting on both sheets
      await startServerWithSchema(budgetOffice(true))
      await createAuthenticatedUser({ email: PRIYA, password: PASSWORD, name: 'Priya Finance' })
      await seedBudget(executeQuery)
      await createAuthenticatedMember({ email: 'omar.ops@budget-office.example' })
      expect(await startBudgetReview(request)).toBe(true)
      const first = await pendingBudgetRequest(executeQuery)

      // WHEN: the member starts the same review a second time
      expect(await startBudgetReview(request)).toBe(true)

      // THEN: the second run's review step fails saying the budget awaits approval
      await expect
        .poll(async () => {
          const result = await executeQuery(
            `SELECT s.status, s.error FROM system.automation_run_steps s
               JOIN system.automation_runs r ON r.id = s.run_id
              WHERE r.id <> $1 AND s.status = 'failed'`,
            [first.runId]
          )
          const step = result.rows[0] as { status: string; error: unknown } | undefined
          return step ? JSON.stringify(step.error).toLowerCase() : ''
        })
        .toContain('awaiting approval')

      // AND: one request waits, the first, still locking both sheets
      const pending = await executeQuery(
        `SELECT id FROM system.automation_approval_requests WHERE status = 'pending'`
      )
      expect(pending.rows.map((row: { id: string }) => row.id)).toEqual([first.approvalId])
      for (const table of ['budget_lines', 'budget_totals']) {
        const listed = await tableApprovalsOf(request, table)
        expect(listed.approvals.filter((approval) => approval.status === 'pending')).toHaveLength(1)
        expect(listed.approvals.find((approval) => approval.id === first.approvalId)?.locked).toBe(
          true
        )
      }
    }
  )

  test(
    'APP-AUTOMATION-APPROVAL-RECORD-019: Without lock, the tables of a waiting request take new records, changes and deletions, and the request is still listed on each, not locking',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedUser,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: a budget review that does not freeze the sheets, waiting
      await startServerWithSchema(budgetOffice(false))
      await createAuthenticatedUser({ email: PRIYA, password: PASSWORD, name: 'Priya Finance' })
      const { marketing } = await seedBudget(executeQuery)
      await createAuthenticatedMember({ email: 'omar.ops@budget-office.example' })
      expect(await startBudgetReview(request)).toBe(true)
      await pendingBudgetRequest(executeQuery)

      // WHEN: an admin adds, changes and deletes records of the sheets
      await createAuthenticatedAdmin()
      const writes = await writeToSheets(request, marketing)

      // THEN: every write goes through
      expect(writes).toEqual({ create: 201, update: 200, remove: 204 })

      // AND: the request is listed on both sheets, pending, not locking
      for (const table of ['budget_lines', 'budget_totals']) {
        const listed = await tableApprovalsOf(request, table)
        expect(listed.approvals[0]).toMatchObject({ status: 'pending', locked: false })
      }
    }
  )

  test(
    'APP-AUTOMATION-APPROVAL-RECORD-020: Validate refuses a table request naming a table the app does not have, a table written as a template, or both a record and tables, each naming the step, and accepts the request naming its tables',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: the budget office with its review step's tables replaced, three ways
      const where = "Automation 'budget-review', step 'financeReview'"

      // WHEN: each is validated
      const unknown = await validated(
        budgetWithReviewProps({ tables: { names: ['budget_lines', 'forecasts'], lock: true } })
      )
      const templated = await validated(
        budgetWithReviewProps({ tables: { names: ['{{trigger.data.input.sheet}}'], lock: true } })
      )
      const both = await validated(
        budgetWithReviewProps({
          record: { table: 'budget_lines', id: '{{trigger.data.input.recordId}}' },
          tables: { names: ['budget_totals'] },
        })
      )
      const sound = await validated(budgetOffice(true))

      // THEN: each is refused with the sentence naming the step
      expect(unknown.code).not.toBe(0)
      expect(unknown.said).toContain(
        `${where}: \`tables.names\` names 'forecasts', which is not a table of this app.`
      )
      expect(templated.code).not.toBe(0)
      expect(templated.said).toContain(
        `${where}: \`tables.names\` must name each table literally, not as a template.`
      )
      expect(both.code).not.toBe(0)
      expect(both.said).toContain(
        `${where}: a request is raised on one record or on whole tables: keep \`record\` or \`tables\`, not both.`
      )

      // AND: the request naming its two tables is accepted
      expect(sound.code, sound.said).toBe(0)
    }
  )

  test(
    'APP-AUTOMATION-APPROVAL-RECORD-021: Validate refuses a locking table request in an automation a webhook without a key starts, naming the step, accepts it once the webhook requires a key, and accepts a table request that does not lock from the same open webhook',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: the budget office whose review is started by a webhook (`budgetReviewedByWebhook`)
      // WHEN: the open, the keyed, and the open but not locking review are validated
      const open = await validated(budgetReviewedByWebhook(true))
      const keyed = await validated(
        budgetReviewedByWebhook(true, {
          type: 'apiKey',
          header: 'X-Budget-Key',
          key: '$env.BUDGET_HOOK_KEY',
        })
      )
      const listingOnly = await validated(budgetReviewedByWebhook(false))

      // THEN: the open locking review is refused naming the step and the remedy
      expect(open.code).not.toBe(0)
      // The sentence's reason and remedy are pinned by APP-AUTOMATION-APPROVAL-RECORD-023.
      expect(open.said).toContain(
        "Automation 'budget-review', step 'financeReview': a request with `tables.lock: true` may not be raised by a webhook without `auth`, since"
      )

      // AND: the keyed one and the one that only lists are accepted
      expect(keyed.code, keyed.said).toBe(0)
      expect(listingOnly.code, listingOnly.said).toBe(0)
    }
  )

  test(
    'APP-AUTOMATION-APPROVAL-RECORD-022: A table request naming a table the starting member may not read fails its step before any approval is raised, and freezes nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedUser,
      createAuthenticatedMember,
      executeQuery,
    }) => {
      // GIVEN: a review naming the budget lines and the salaries, which members may not read
      await startServerWithSchema(budgetOffice(true, ['budget_lines', 'salaries']))
      await createAuthenticatedUser({ email: PRIYA, password: PASSWORD, name: 'Priya Finance' })
      const { marketing } = await seedBudget(executeQuery)

      // WHEN: a member starts it
      await createAuthenticatedMember({ email: 'omar.ops@budget-office.example' })
      expect(await startBudgetReview(request)).toBe(true)

      // THEN: the review step fails naming the salaries
      await expect
        .poll(async () => {
          const result = await executeQuery(
            `SELECT s.status, s.error FROM system.automation_run_steps s
               JOIN system.automation_runs r ON r.id = s.run_id
               JOIN system.automation_definitions d ON d.id = r.automation_id
              WHERE d.name = 'budget-review'`
          )
          const step = result.rows[0] as { status: string; error: unknown } | undefined
          return step ? `${step.status}:${JSON.stringify(step.error)}` : ''
        })
        .toMatch(/^failed:.*salaries/)

      // AND: no request was raised, and the budget lines still change
      const raised = await executeQuery(
        `SELECT COUNT(*)::int AS count FROM system.automation_approval_requests
          WHERE message = 'Please approve the 2027 budget'`
      )
      expect(Number(raised.rows[0]?.count)).toBe(0)
      const edit = await request.patch(`/api/tables/budget_lines/records/${marketing}`, {
        data: { amount: 150_000 },
      })
      expect(edit.status()).toBe(200)
    }
  )

  test(
    'APP-AUTOMATION-APPROVAL-RECORD-023: Validate refuses a locking table request raised by an auth trigger, a form, an automation failure, a record or comment event on a table someone not signed in can write, or a call from an automation an open webhook starts, each naming the step and the trigger, and accepts it on a schedule, on a record event of a members-only table, and when called from a manual automation',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: the budget review, started six ways nobody signed in should be able to use,
      // and three ways only signed-in accounts or the clock can use
      const where = "Automation 'budget-review', step 'financeReview'"
      const openClaims = {
        permissions: {
          read: ['admin', 'member'] as const,
          create: 'all' as const,
          update: ['admin', 'member'] as const,
          delete: ['admin'] as const,
        },
      }
      const refusedCases = [
        {
          config: budgetReviewStartedBy({ type: 'auth', events: ['signUp'] }),
          reason: 'an `auth` trigger',
        },
        {
          config: budgetReviewStartedBy(
            { type: 'form', form: 'claim-request' },
            {
              forms: [
                {
                  id: 1,
                  name: 'claim-request',
                  title: 'Claim an expense',
                  submitTo: { table: 'expense_claims' },
                  fields: [{ kind: 'table-field', column: 'claim', required: true }],
                },
              ],
            }
          ),
          reason: 'a `form` trigger',
        },
        {
          config: budgetReviewStartedBy({ type: 'automation-failure' }),
          reason: 'an `automation-failure` trigger',
        },
        {
          config: budgetReviewStartedBy(
            { type: 'record', table: 'expense_claims', events: ['create'] },
            { claims: openClaims }
          ),
          reason:
            "a record event on 'expense_claims', which someone who is not signed in can write",
        },
        {
          config: budgetReviewStartedBy(
            { type: 'comment', table: 'expense_claims' },
            { claims: { comments: { guestComments: true } } }
          ),
          reason:
            "a comment event on 'expense_claims', which someone who is not signed in can write",
        },
        {
          config: budgetReviewStartedBy(
            { type: 'automation-call' },
            {
              extra: [callerOfBudgetReview('crm-handoff', { type: 'webhook', method: 'POST' })],
            }
          ),
          reason:
            "an `automation-call` from 'crm-handoff', which someone who is not signed in can start",
        },
      ]
      const acceptedConfigs = [
        budgetReviewStartedBy({ type: 'cron', expression: '0 8 1 * *' }),
        budgetReviewStartedBy({ type: 'record', table: 'budget_totals', events: ['update'] }),
        budgetReviewStartedBy(
          { type: 'automation-call' },
          {
            extra: [
              callerOfBudgetReview('quarter-close', { type: 'manual', requiredRole: 'admin' }),
            ],
          }
        ),
      ]

      // WHEN: each is validated
      const refused = await Promise.all(
        refusedCases.map(async (entry) => ({ ...entry, run: await validated(entry.config) }))
      )
      const accepted = await Promise.all(acceptedConfigs.map((config) => validated(config)))

      // THEN: each open start is refused, naming the step and what starts it, with the remedy
      for (const { reason, run } of refused) {
        expect(run.code, reason).not.toBe(0)
        expect(run.said).toContain(lockRefusal(where, 'tables', reason))
        expect(run.said).toContain(LOCK_REMEDY)
      }

      // AND: a schedule, a members-only record event and a call from a manual automation pass
      for (const run of accepted) {
        expect(run.code, run.said).toBe(0)
      }
    }
  )

  test(
    'APP-AUTOMATION-APPROVAL-RECORD-024: Validate refuses a locking record request raised by an auth trigger or by a record event on a table anyone may update, whether or not its record comes from the trigger, naming the step and the trigger, and accepts it on a record event of a table only members may update',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: the contract review started on sign-up with a fixed contract, started when
      // anyone updates a contract, and started when a member updates one
      const where = "Automation 'review-contract', step 'legalReview'"
      const onSignUp = deskReviewStartedBy({ type: 'auth', events: ['signUp'] }, '1')
      const onOpenUpdate = deskReviewStartedBy(
        { type: 'record', table: 'contracts', events: ['update'] },
        '{{trigger.data.record.id}}',
        { update: 'all' }
      )
      const onMemberUpdate = deskReviewStartedBy(
        { type: 'record', table: 'contracts', events: ['update'] },
        '{{trigger.data.record.id}}'
      )

      // WHEN: each is validated
      const signUp = await validated(onSignUp)
      const openUpdate = await validated(onOpenUpdate)
      const memberUpdate = await validated(onMemberUpdate)

      // THEN: the two open starts are refused, naming the step and what starts the review
      expect(signUp.code).not.toBe(0)
      expect(signUp.said).toContain(lockRefusal(where, 'record', 'an `auth` trigger'))
      expect(signUp.said).toContain(LOCK_REMEDY)
      expect(openUpdate.code).not.toBe(0)
      expect(openUpdate.said).toContain(
        lockRefusal(
          where,
          'record',
          "a record event on 'contracts', which someone who is not signed in can write"
        )
      )

      // AND: the review started when a member updates a contract is accepted
      expect(memberUpdate.code, memberUpdate.said).toBe(0)
    }
  )

  test(
    'APP-AUTOMATION-APPROVAL-RECORD-025: While a locking table request waits, linking or unlinking a record of a frozen table is refused with 409 naming the pending approval, whether the change is made on the frozen record or on the record of another table, and links between records of tables it does not freeze still change',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedUser,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: the budget office whose lines and claims link to each other, a claim
      // already charged to the Marketing line, and a locking budget review waiting
      await startServerWithSchema(linkedBudgetOffice())
      await createAuthenticatedUser({ email: PRIYA, password: PASSWORD, name: 'Priya Finance' })
      const { marketing } = await seedBudget(executeQuery)
      await createAuthenticatedAdmin()
      const claims = await request.post('/api/tables/expense_claims/records', {
        data: { claim: 'Trade fair stand' },
      })
      expect(claims.status()).toBe(201)
      const standId = String(((await claims.json()) as { id: string | number }).id)
      const charged = await request.patch(`/api/tables/budget_lines/records/${marketing}`, {
        data: { claims: [standId] },
      })
      expect(charged.status()).toBe(200)
      const taxi = await request.post('/api/tables/expense_claims/records', {
        data: { claim: 'Taxi to the airport' },
      })
      const taxiId = String(((await taxi.json()) as { id: string | number }).id)
      await createAuthenticatedMember({ email: 'omar.ops@budget-office.example' })
      expect(await startBudgetReview(request)).toBe(true)
      await pendingBudgetRequest(executeQuery)

      // WHEN: an admin changes only the Marketing line's links, then links the taxi
      // claim to the Marketing line from the claim's side
      await createAuthenticatedAdmin()
      const onFrozenSide = await request.patch(`/api/tables/budget_lines/records/${marketing}`, {
        data: { claims: [standId, taxiId] },
      })
      const unlinked = await request.patch(`/api/tables/budget_lines/records/${marketing}`, {
        data: { claims: [] },
      })
      const fromOtherSide = await request.patch(`/api/tables/expense_claims/records/${taxiId}`, {
        data: { charged_to: [marketing] },
      })

      // THEN: all three are refused with 409 and the approval-lock sentence
      for (const refused of [onFrozenSide, unlinked, fromOtherSide]) {
        expect(refused.status()).toBe(409)
        expect(await refused.text()).toContain(APPROVAL_LOCK_SENTENCE)
      }

      // AND: the Marketing line is still charged with the stand alone, from both sides
      const line = await request.get(`/api/tables/budget_lines/records/${marketing}`)
      const lineBody = (await line.json()) as { fields: { claims: readonly unknown[] } }
      expect(lineBody.fields.claims.map(linkedId)).toEqual([standId])
      const taxiNow = await request.get(`/api/tables/expense_claims/records/${taxiId}`)
      const taxiBody = (await taxiNow.json()) as { fields: { charged_to?: readonly unknown[] } }
      expect((taxiBody.fields.charged_to ?? []).map(linkedId)).toEqual([])

      // AND: a claim's text, in a table the review does not freeze, still changes
      const renamed = await request.patch(`/api/tables/expense_claims/records/${taxiId}`, {
        data: { claim: 'Taxi to the airport and back' },
      })
      expect(renamed.status()).toBe(200)
    }
  )

  test(
    'APP-AUTOMATION-APPROVAL-RECORD-026: While a locking record request waits, linking or unlinking the frozen record is refused with 409 naming the pending approval, from the record itself and from the record on the other side, and another record still links',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedUser,
      createAuthenticatedMember,
      executeQuery,
    }) => {
      // GIVEN: the desk whose contracts and clauses link to each other, two clauses,
      // and a locking review waiting on the Northwind contract
      await startServerWithSchema(deskWithClauses())
      await createAuthenticatedUser({ email: DANA, password: PASSWORD, name: 'Dana Legal' })
      const { northwind, globex } = await seedContracts(executeQuery)
      const clauses = await executeQuery(
        `INSERT INTO clauses (heading) VALUES ('Liability cap'), ('Termination') RETURNING id, heading`
      )
      const clauseId = (heading: string) =>
        String(clauses.rows.find((row: { heading: string }) => row.heading === heading)?.id)
      const liability = clauseId('Liability cap')
      const termination = clauseId('Termination')
      await createAuthenticatedMember({ email: 'mia.member@contracts-desk.example' })
      expect(await pressReview(request, northwind)).toBe(200)
      await pendingRequest(executeQuery, northwind)

      // WHEN: the member links a clause to the frozen contract, from the contract and from the clause
      const fromContract = await request.patch(`/api/tables/contracts/records/${northwind}`, {
        data: { clauses: [liability] },
      })
      const fromClause = await request.patch(`/api/tables/clauses/records/${termination}`, {
        data: { used_in: [northwind] },
      })

      // THEN: both are refused with 409 and the approval-lock sentence, and no link was stored
      for (const refused of [fromContract, fromClause]) {
        expect(refused.status()).toBe(409)
        expect(await refused.text()).toContain(APPROVAL_LOCK_SENTENCE)
      }
      const northwindNow = (await (
        await request.get(`/api/tables/contracts/records/${northwind}`)
      ).json()) as { fields: { clauses?: readonly unknown[] } }
      expect((northwindNow.fields.clauses ?? []).map(linkedId)).toEqual([])

      // AND: the Globex contract, which no review freezes, takes the same clause
      const neighbour = await request.patch(`/api/tables/contracts/records/${globex}`, {
        data: { clauses: [liability] },
      })
      expect(neighbour.status()).toBe(200)
    }
  )

  test(
    'APP-AUTOMATION-APPROVAL-RECORD-027: A form writing to a table a waiting locking request freezes is answered 409 with the approval-lock sentence, the respondent reads that the form cannot be sent while it is reviewed, and nothing is stored',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedUser,
      createAuthenticatedMember,
      executeQuery,
    }) => {
      // GIVEN: the budget office with its department total form, and a locking budget review waiting
      await startServerWithSchema(linkedBudgetOffice())
      await createAuthenticatedUser({ email: PRIYA, password: PASSWORD, name: 'Priya Finance' })
      await seedBudget(executeQuery)
      await createAuthenticatedMember({ email: 'omar.ops@budget-office.example' })
      expect(await startBudgetReview(request)).toBe(true)
      await pendingBudgetRequest(executeQuery)

      // WHEN: the support department sends its total, once as an API client and once from the page
      const asClient = await request.post('/api/forms/department-total/submissions', {
        data: { department: 'Support', total: 90_000 },
      })
      const fromPage = await request.post('/api/forms/department-total/submissions', {
        form: { department: 'Support', total: '90000' },
        headers: { Accept: 'text/html' },
        maxRedirects: 0,
      })

      // THEN: the client is answered 409 with the approval-lock sentence
      expect(asClient.status()).toBe(409)
      expect(await asClient.json()).toMatchObject({
        error: 'approval_lock',
        message: APPROVAL_LOCK_SENTENCE,
      })

      // AND: the page tells the respondent the form cannot be sent while it is reviewed
      expect(fromPage.status()).toBe(409)
      expect(await fromPage.text()).toContain(
        'Your answers could not be sent: what this form saves is under review. Please try again later.'
      )

      // AND: neither a total nor a submission was stored
      expect(await rowCount(executeQuery, 'budget_totals')).toBe(1)
      const stored = await executeQuery(
        `SELECT COUNT(*)::int AS count FROM system.form_submissions WHERE form_name = 'department-total'`
      )
      expect(Number(stored.rows[0]?.count)).toBe(0)
    }
  )

  test(
    'APP-AUTOMATION-APPROVAL-RECORD-028: A table approvals list names only the tables the reader may read, and gives the message only to a reader who may read every table the request names',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedUser,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: a review naming the budget lines and the salaries, which members may not read,
      // started by an admin
      await startServerWithSchema(budgetOffice(true, ['budget_lines', 'salaries']))
      await createAuthenticatedUser({ email: PRIYA, password: PASSWORD, name: 'Priya Finance' })
      await seedBudget(executeQuery)
      await createAuthenticatedAdmin({ email: 'ines.admin@budget-office.example' })
      expect(await startBudgetReview(request)).toBe(true)
      const { approvalId } = await pendingBudgetRequest(executeQuery)

      // WHEN: the admin, then a member, read the budget lines' approvals
      const forAdmin = await tableApprovalsOf(request, 'budget_lines')
      await createAuthenticatedMember({ email: 'omar.ops@budget-office.example' })
      const forMember = await tableApprovalsOf(request, 'budget_lines')

      // THEN: the admin reads both tables and the message
      expect(forAdmin.approvals[0]).toMatchObject({
        id: approvalId,
        tables: ['budget_lines', 'salaries'],
        message: 'Please approve the 2027 budget',
      })

      // AND: the member reads the request on the budget lines, without the salaries or the message
      expect(forMember.status).toBe(200)
      expect(forMember.approvals[0]).toMatchObject({
        id: approvalId,
        status: 'pending',
        locked: true,
        tables: ['budget_lines'],
        message: '',
      })
    }
  )

  test(
    'APP-AUTOMATION-APPROVAL-RECORD-REGRESSION: a review raised from a contract freezes it until legal approves',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedUser,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      signIn,
      executeQuery,
    }) => {
      // The spawned SQLite boot goes first; the in-process PostgreSQL boots follow.
      await test.step('APP-AUTOMATION-APPROVAL-RECORD-011: on SQLite a frozen contract gets its new computed values', async () => {
        const sqlite = { databaseEngine: 'sqlite' as const, mode: 'spawn' as const }
        await startServerWithSchema(contractsDesk(true), sqlite)
        await createAuthenticatedUser({ email: DANA, password: PASSWORD, name: 'Dana Legal' })
        const frozen = await seedContracts(executeQuery)
        await createAuthenticatedMember({ email: 'sam.sales@contracts-desk.example' })
        expect(await pressReview(request, frozen.northwind)).toBe(200)
        await expect
          .poll(async () => (await approvalsOf(request, frozen.northwind)).approvals[0]?.status)
          .toBe('pending')
        const desk = contractsDesk(true)
        const [contracts] = desk.tables
        const code = { id: 3, name: 'code', type: 'formula' as const, formula: 'UPPER(title)' }
        await startServerWithSchema(
          { ...desk, tables: [{ ...contracts!, fields: [...contracts!.fields, code] }] },
          sqlite
        )
        const stored = await executeQuery('SELECT code FROM contracts WHERE id = ?', [
          frozen.northwind,
        ])
        expect(stored.rows[0]).toMatchObject({ code: 'NORTHWIND SUPPLY' })
        await createAuthenticatedAdmin()
        const edit = await request.patch(`/api/tables/contracts/records/${frozen.northwind}`, {
          data: { title: 'Northwind supply v2' },
        })
        expect(edit.status()).toBe(409)
      })

      await startServerWithSchema(deskWithClauses(), { freshDatabase: true })
      await createAuthenticatedUser({ email: DANA, password: PASSWORD, name: 'Dana Legal' })
      const { northwind, globex } = await seedContracts(executeQuery)
      let pending: { runId: string; approvalId: string } = { runId: '', approvalId: '' }
      let budget: { marketing: string } = { marketing: '' }
      let standId = ''
      let review: { runId: string; approvalId: string } = { runId: '', approvalId: '' }

      await test.step('APP-AUTOMATION-APPROVAL-RECORD-001: the review is raised on the contract', async () => {
        await createAuthenticatedMember({ email: 'sam.sales@contracts-desk.example' })
        expect(await pressReview(request, northwind)).toBe(200)
        pending = await pendingRequest(executeQuery, northwind)
        expect((await approvalsOf(request, northwind)).approvals[0]?.locked).toBe(true)
      })

      await test.step('APP-AUTOMATION-APPROVAL-RECORD-007: a second review is refused', async () => {
        expect(await pressReview(request, northwind)).toBe(200)
        await expect
          .poll(async () => (await approvalsOf(request, northwind)).approvals.length)
          .toBe(1)
      })

      await test.step('APP-AUTOMATION-APPROVAL-RECORD-026: linking the frozen contract is refused from either side', async () => {
        const clauses = await executeQuery(
          `INSERT INTO clauses (heading) VALUES ('Liability cap'), ('Termination') RETURNING id, heading`
        )
        const clauseId = (heading: string) =>
          String(clauses.rows.find((row: { heading: string }) => row.heading === heading)?.id)
        const fromContract = await request.patch(`/api/tables/contracts/records/${northwind}`, {
          data: { clauses: [clauseId('Liability cap')] },
        })
        const fromClause = await request.patch(
          `/api/tables/clauses/records/${clauseId('Termination')}`,
          { data: { used_in: [northwind] } }
        )
        for (const refused of [fromContract, fromClause]) {
          expect(refused.status()).toBe(409)
          expect(await refused.text()).toContain(APPROVAL_LOCK_SENTENCE)
        }
        const neighbour = await request.patch(`/api/tables/contracts/records/${globex}`, {
          data: { clauses: [clauseId('Liability cap')] },
        })
        expect(neighbour.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-APPROVAL-RECORD-002: the contract is frozen, its neighbour is not', async () => {
        await createAuthenticatedAdmin()
        const edit = await request.patch(`/api/tables/contracts/records/${northwind}`, {
          data: { title: 'Northwind supply v2' },
        })
        expect(edit.status()).toBe(409)
        const other = await request.patch(`/api/tables/contracts/records/${globex}`, {
          data: { title: 'Globex lease v2' },
        })
        expect(other.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-APPROVAL-RECORD-003: approving unfreezes it and names the approver', async () => {
        await signIn({ email: DANA, password: PASSWORD })
        const approved = await request.post(
          `/api/automations/runs/${pending.runId}/approvals/${pending.approvalId}/approve`
        )
        expect(approved.status()).toBe(200)
        expect((await approvalsOf(request, northwind)).approvals[0]?.decidedBy).toBe('Dana Legal')
      })

      await test.step('APP-AUTOMATION-APPROVAL-RECORD-004: a rejection releases the lock too', async () => {
        await signIn({ email: 'sam.sales@contracts-desk.example', password: PASSWORD })
        expect(await pressReview(request, northwind)).toBe(200)
        const second = await pendingRequest(executeQuery, northwind)
        await signIn({ email: DANA, password: PASSWORD })
        const rejected = await request.post(
          `/api/automations/runs/${second.runId}/approvals/${second.approvalId}/reject`
        )
        expect(rejected.status()).toBe(200)
        expect((await approvalsOf(request, northwind)).approvals[0]?.status).toBe('rejected')
        await createAuthenticatedAdmin({ email: 'ada.admin@contracts-desk.example' })
        const edit = await request.patch(`/api/tables/contracts/records/${northwind}`, {
          data: { title: 'Northwind supply, redrafted' },
        })
        expect(edit.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-APPROVAL-RECORD-006: a review that does not lock leaves the record editable', async () => {
        await startServerWithSchema(contractsDesk(false), { freshDatabase: true })
        await createAuthenticatedUser({ email: DANA, password: PASSWORD, name: 'Dana Legal' })
        const open = await seedContracts(executeQuery)
        await createAuthenticatedMember({ email: 'sam.sales@contracts-desk.example' })
        expect(await pressReview(request, open.northwind)).toBe(200)
        await pendingRequest(executeQuery, open.northwind)
        const edit = await request.patch(`/api/tables/contracts/records/${open.northwind}`, {
          data: { title: 'Northwind supply, annex added' },
        })
        expect(edit.status()).toBe(200)
        expect((await approvalsOf(request, open.northwind)).approvals[0]?.locked).toBe(false)
      })

      await test.step('APP-AUTOMATION-APPROVAL-RECORD-008: a review made locking on a database without the lock freezes after a restart', async () => {
        await executeQuery(DROP_LOCK_TRIGGERS)
        await startServerWithSchema(contractsDesk(true))
        const { globex: lease } = await seedContracts(executeQuery)
        await signIn({ email: 'sam.sales@contracts-desk.example', password: PASSWORD })
        expect(await pressReview(request, lease)).toBe(200)
        await pendingRequest(executeQuery, lease)
        await createAuthenticatedAdmin({ email: 'ada.admin@contracts-desk.example' })
        const edit = await request.patch(`/api/tables/contracts/records/${lease}`, {
          data: { title: 'Globex lease v2' },
        })
        expect(edit.status()).toBe(409)
      })

      await test.step('APP-AUTOMATION-APPROVAL-RECORD-013: a reference with a leading zero locks the contract as stored', async () => {
        await startServerWithSchema(
          deskWithReviewRecord({
            table: 'contracts',
            id: '{{trigger.data.contractRef}}',
            lock: true,
          }),
          { freshDatabase: true }
        )
        await createAuthenticatedUser({ email: DANA, password: PASSWORD, name: 'Dana Legal' })
        const referenced = await seedContracts(executeQuery)
        await createAuthenticatedMember({ email: 'sam.sales@contracts-desk.example' })
        const started = await request.post('/api/automations/review-contract/trigger', {
          data: { contractRef: `0${referenced.northwind}` },
        })
        expect(started.ok()).toBe(true)
        await expect
          .poll(async () => (await approvalsOf(request, referenced.northwind)).approvals[0]?.locked)
          .toBe(true)
      })

      await test.step('APP-AUTOMATION-APPROVAL-RECORD-012: erasing the author of a frozen contract succeeds', async () => {
        const desk = contractsDesk(true)
        await startServerWithSchema(
          {
            ...desk,
            tables: desk.tables.map((table) => ({
              ...table,
              fields: [...table.fields, { id: 3, name: 'author', type: 'created-by' as const }],
              permissions: { ...table.permissions, create: ['admin', 'member'] as const },
            })),
          },
          { freshDatabase: true }
        )
        await createAuthenticatedUser({ email: DANA, password: PASSWORD, name: 'Dana Legal' })
        const mia = await createAuthenticatedMember({
          email: 'mia.ops@contracts-desk.example',
          password: PASSWORD,
        })
        const created = await request.post('/api/tables/contracts/records', {
          data: { title: 'Mia office lease' },
        })
        const lease = String(((await created.json()) as { id: unknown }).id)
        await createAuthenticatedMember({ email: 'sam.sales@contracts-desk.example' })
        expect(await pressReview(request, lease)).toBe(200)
        await pendingRequest(executeQuery, lease)
        await signIn({ email: 'mia.ops@contracts-desk.example', password: PASSWORD })
        expect(await eraseAccount(request, executeQuery, mia.user)).toBe(200)
        const stillThere = await executeQuery('SELECT id FROM contracts WHERE id = $1', [lease])
        expect(stillThere.rows).toHaveLength(0)
      })

      await test.step('APP-AUTOMATION-APPROVAL-RECORD-005: a review naming no record fails and raises nothing', async () => {
        await startServerWithSchema(contractsDesk(true, '987654'), { freshDatabase: true })
        const missing = await seedContracts(executeQuery)
        await createAuthenticatedAdmin()
        expect(await pressReview(request, missing.northwind)).toBe(200)
        await expect
          .poll(async () => {
            const result = await executeQuery(
              `SELECT r.status FROM system.automation_runs r
                 JOIN system.automation_definitions d ON d.id = r.automation_id
                WHERE d.name = 'review-contract'`
            )
            return (result.rows[0] as { status?: string } | undefined)?.status
          })
          .toBe('failed')
        const raised = await executeQuery(
          'SELECT COUNT(*)::int AS count FROM system.automation_approval_requests'
        )
        expect(raised.rows[0]?.count).toBe(0)
      })

      await test.step('APP-AUTOMATION-APPROVAL-RECORD-014: a budget review is raised on both sheets, listed on each', async () => {
        await startServerWithSchema(linkedBudgetOffice(), { freshDatabase: true })
        await createAuthenticatedUser({ email: PRIYA, password: PASSWORD, name: 'Priya Finance' })
        budget = await seedBudget(executeQuery)
        await createAuthenticatedAdmin({ email: 'ines.admin@budget-office.example' })
        const stand = await request.post('/api/tables/expense_claims/records', {
          data: { claim: 'Trade fair stand' },
        })
        standId = String(((await stand.json()) as { id: string | number }).id)
        const charged = await request.patch(
          `/api/tables/budget_lines/records/${budget.marketing}`,
          {
            data: { claims: [standId] },
          }
        )
        expect(charged.status()).toBe(200)
        await createAuthenticatedMember({ email: 'omar.ops@budget-office.example' })
        expect(await startBudgetReview(request)).toBe(true)
        review = await pendingBudgetRequest(executeQuery)
        for (const table of ['budget_lines', 'budget_totals']) {
          expect((await tableApprovalsOf(request, table)).approvals[0]).toMatchObject({
            id: review.approvalId,
            status: 'pending',
            locked: true,
            tables: ['budget_lines', 'budget_totals'],
          })
        }
        expect((await tableApprovalsOf(request, 'expense_claims')).approvals).toEqual([])
      })

      await test.step('APP-AUTOMATION-APPROVAL-RECORD-018: a second budget review is refused', async () => {
        expect(await startBudgetReview(request)).toBe(true)
        await expect
          .poll(async () => {
            const result = await executeQuery(
              `SELECT s.error FROM system.automation_run_steps s
                WHERE s.run_id <> $1 AND s.status = 'failed'`,
              [review.runId]
            )
            return JSON.stringify(result.rows[0]?.error ?? '').toLowerCase()
          })
          .toContain('awaiting approval')
      })

      await test.step('APP-AUTOMATION-APPROVAL-RECORD-015: both sheets are frozen, the claims are not', async () => {
        await createAuthenticatedAdmin()
        expect(await writeToSheets(request, budget.marketing)).toEqual({
          create: 409,
          update: 409,
          remove: 409,
        })
        const claim = await request.post('/api/tables/expense_claims/records', {
          data: { claim: 'Taxi to the airport' },
        })
        expect(claim.status()).toBe(201)
      })

      await test.step('APP-AUTOMATION-APPROVAL-RECORD-025: linking a record of a frozen sheet is refused from either side', async () => {
        const hotel = await request.post('/api/tables/expense_claims/records', {
          data: { claim: 'Hotel in Lyon' },
        })
        const hotelId = String(((await hotel.json()) as { id: string | number }).id)
        const refusals = [
          await request.patch(`/api/tables/budget_lines/records/${budget.marketing}`, {
            data: { claims: [standId, hotelId] },
          }),
          await request.patch(`/api/tables/budget_lines/records/${budget.marketing}`, {
            data: { claims: [] },
          }),
          await request.patch(`/api/tables/expense_claims/records/${hotelId}`, {
            data: { charged_to: [budget.marketing] },
          }),
        ]
        for (const refused of refusals) {
          expect(refused.status()).toBe(409)
          expect(await refused.text()).toContain(APPROVAL_LOCK_SENTENCE)
        }
        const line = await request.get(`/api/tables/budget_lines/records/${budget.marketing}`)
        const lineBody = (await line.json()) as { fields: { claims: readonly unknown[] } }
        expect(lineBody.fields.claims.map(linkedId)).toEqual([standId])
        const renamed = await request.patch(`/api/tables/expense_claims/records/${hotelId}`, {
          data: { claim: 'Hotel in Lyon, two nights' },
        })
        expect(renamed.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-APPROVAL-RECORD-027: a form writing to a frozen sheet is refused and keeps nothing', async () => {
        const totalsBefore = await rowCount(executeQuery, 'budget_totals')
        const asClient = await request.post('/api/forms/department-total/submissions', {
          data: { department: 'Support', total: 90_000 },
        })
        expect(asClient.status()).toBe(409)
        expect(await asClient.json()).toMatchObject({
          error: 'approval_lock',
          message: APPROVAL_LOCK_SENTENCE,
        })
        const fromPage = await request.post('/api/forms/department-total/submissions', {
          form: { department: 'Support', total: '90000' },
          headers: { Accept: 'text/html' },
          maxRedirects: 0,
        })
        expect(fromPage.status()).toBe(409)
        expect(await fromPage.text()).toContain(
          'Your answers could not be sent: what this form saves is under review. Please try again later.'
        )
        expect(await rowCount(executeQuery, 'budget_totals')).toBe(totalsBefore)
        const stored = await executeQuery(
          `SELECT COUNT(*)::int AS count FROM system.form_submissions WHERE form_name = 'department-total'`
        )
        expect(Number(stored.rows[0]?.count)).toBe(0)
      })

      await test.step('APP-AUTOMATION-APPROVAL-RECORD-016: approving unfreezes both sheets', async () => {
        await signIn({ email: PRIYA, password: PASSWORD })
        const approved = await request.post(
          `/api/automations/runs/${review.runId}/approvals/${review.approvalId}/approve`
        )
        expect(approved.status()).toBe(200)
        expect((await tableApprovalsOf(request, 'budget_totals')).approvals[0]).toMatchObject({
          status: 'approved',
          locked: false,
          decidedBy: 'Priya Finance',
        })
        await createAuthenticatedAdmin({ email: 'ada.admin@budget-office.example' })
        const edit = await request.patch(`/api/tables/budget_lines/records/${budget.marketing}`, {
          data: { amount: 150_000 },
        })
        expect(edit.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-APPROVAL-RECORD-017: cancelling the run ends the freeze', async () => {
        await signIn({ email: 'omar.ops@budget-office.example', password: PASSWORD })
        expect(await startBudgetReview(request)).toBe(true)
        const again = await pendingBudgetRequest(executeQuery)
        await signIn({ email: 'ada.admin@budget-office.example', password: PASSWORD })
        const cancelled = await request.post(`/api/automations/runs/${again.runId}/cancel`)
        expect(cancelled.status()).toBe(200)
        expect((await tableApprovalsOf(request, 'budget_lines')).approvals[0]).toMatchObject({
          status: 'cancelled',
          locked: false,
        })
        const edit = await request.patch(`/api/tables/budget_lines/records/${budget.marketing}`, {
          data: { amount: 160_000 },
        })
        expect(edit.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-APPROVAL-RECORD-019: a review that does not lock leaves the sheets writable', async () => {
        await startServerWithSchema(budgetOffice(false), { freshDatabase: true })
        await createAuthenticatedUser({ email: PRIYA, password: PASSWORD, name: 'Priya Finance' })
        const open = await seedBudget(executeQuery)
        await createAuthenticatedMember({ email: 'omar.ops@budget-office.example' })
        expect(await startBudgetReview(request)).toBe(true)
        await pendingBudgetRequest(executeQuery)
        await createAuthenticatedAdmin()
        expect(await writeToSheets(request, open.marketing)).toEqual({
          create: 201,
          update: 200,
          remove: 204,
        })
        expect((await tableApprovalsOf(request, 'budget_lines')).approvals[0]).toMatchObject({
          status: 'pending',
          locked: false,
        })
      })

      await test.step('APP-AUTOMATION-APPROVAL-RECORD-022: a review naming the salaries fails for a member', async () => {
        await startServerWithSchema(budgetOffice(true, ['budget_lines', 'salaries']), {
          freshDatabase: true,
        })
        await createAuthenticatedUser({ email: PRIYA, password: PASSWORD, name: 'Priya Finance' })
        const unread = await seedBudget(executeQuery)
        await createAuthenticatedMember({ email: 'omar.ops@budget-office.example' })
        expect(await startBudgetReview(request)).toBe(true)
        await expect
          .poll(async () => {
            const result = await executeQuery(
              `SELECT s.status, s.error FROM system.automation_run_steps s`
            )
            const step = result.rows[0] as { status: string; error: unknown } | undefined
            return step ? `${step.status}:${JSON.stringify(step.error)}` : ''
          })
          .toMatch(/^failed:.*salaries/)
        const edit = await request.patch(`/api/tables/budget_lines/records/${unread.marketing}`, {
          data: { amount: 150_000 },
        })
        expect(edit.status()).toBe(200)
      })

      await test.step('APP-AUTOMATION-APPROVAL-RECORD-028: the approvals list names only the tables the reader may read', async () => {
        await createAuthenticatedAdmin({ email: 'ines.admin@budget-office.example' })
        expect(await startBudgetReview(request)).toBe(true)
        const { approvalId } = await pendingBudgetRequest(executeQuery)
        expect((await tableApprovalsOf(request, 'budget_lines')).approvals[0]).toMatchObject({
          id: approvalId,
          tables: ['budget_lines', 'salaries'],
          message: 'Please approve the 2027 budget',
        })
        await signIn({ email: 'omar.ops@budget-office.example', password: PASSWORD })
        expect((await tableApprovalsOf(request, 'budget_lines')).approvals[0]).toMatchObject({
          id: approvalId,
          status: 'pending',
          locked: true,
          tables: ['budget_lines'],
          message: '',
        })
      })

      await test.step('APP-AUTOMATION-APPROVAL-RECORD-009: validate refuses a locking request on a templated table', async () => {
        const refused = await validated(
          deskWithReviewRecord({ table: '{{trigger.data.input.table}}', id: '1', lock: true })
        )
        expect(refused.code).toBe(1)
        expect(refused.said).toContain('legalReview')
      })

      await test.step('APP-AUTOMATION-APPROVAL-RECORD-010: validate refuses a locking request fed by an open webhook', async () => {
        const refused = await validated(deskReviewedByWebhook())
        expect(refused.code).toBe(1)
        expect(refused.said).toContain('crmReview')
        const refusedListed = await validated(deskReviewedByWebhook(undefined, true))
        expect(refusedListed.code).toBe(1)
        expect(refusedListed.said).toContain('crmReview')
        const keyed = await validated(
          deskReviewedByWebhook({
            type: 'apiKey',
            key: '$env.REVIEW_HOOK_KEY',
            header: 'X-API-Key',
          })
        )
        expect(keyed.code, keyed.said).toBe(0)
      })

      await test.step('APP-AUTOMATION-APPROVAL-RECORD-020: validate refuses a table request naming a table wrongly', async () => {
        const where = "Automation 'budget-review', step 'financeReview'"
        const unknown = await validated(
          budgetWithReviewProps({ tables: { names: ['budget_lines', 'forecasts'], lock: true } })
        )
        expect(unknown.code).toBe(1)
        expect(unknown.said).toContain(
          `${where}: \`tables.names\` names 'forecasts', which is not a table of this app.`
        )
        const both = await validated(
          budgetWithReviewProps({
            record: { table: 'budget_lines', id: '{{trigger.data.input.recordId}}' },
            tables: { names: ['budget_totals'] },
          })
        )
        expect(both.code).toBe(1)
        const sound = await validated(budgetOffice(true))
        expect(sound.code, sound.said).toBe(0)
      })

      await test.step('APP-AUTOMATION-APPROVAL-RECORD-021: validate refuses a locking table request from an open webhook', async () => {
        const open = await validated(budgetReviewedByWebhook(true))
        expect(open.code).toBe(1)
        expect(open.said).toContain(
          lockRefusal(
            "Automation 'budget-review', step 'financeReview'",
            'tables',
            'a webhook without `auth`'
          )
        )
        expect(open.said).toContain(LOCK_REMEDY)
        const listingOnly = await validated(budgetReviewedByWebhook(false))
        expect(listingOnly.code, listingOnly.said).toBe(0)
      })

      await test.step('APP-AUTOMATION-APPROVAL-RECORD-023: validate refuses a locking table request from every open trigger', async () => {
        const where = "Automation 'budget-review', step 'financeReview'"
        const authStarted = await validated(
          budgetReviewStartedBy({ type: 'auth', events: ['signUp'] })
        )
        expect(authStarted.code).toBe(1)
        expect(authStarted.said).toContain(lockRefusal(where, 'tables', 'an `auth` trigger'))
        const called = await validated(
          budgetReviewStartedBy(
            { type: 'automation-call' },
            { extra: [callerOfBudgetReview('crm-handoff', { type: 'webhook', method: 'POST' })] }
          )
        )
        expect(called.said).toContain(
          lockRefusal(
            where,
            'tables',
            "an `automation-call` from 'crm-handoff', which someone who is not signed in can start"
          )
        )
        const scheduled = await validated(
          budgetReviewStartedBy({ type: 'cron', expression: '0 8 1 * *' })
        )
        expect(scheduled.code, scheduled.said).toBe(0)
      })

      await test.step('APP-AUTOMATION-APPROVAL-RECORD-024: validate refuses a locking record request from an open trigger', async () => {
        const where = "Automation 'review-contract', step 'legalReview'"
        const signUp = await validated(
          deskReviewStartedBy({ type: 'auth', events: ['signUp'] }, '1')
        )
        expect(signUp.code).toBe(1)
        expect(signUp.said).toContain(lockRefusal(where, 'record', 'an `auth` trigger'))
        const memberUpdate = await validated(
          deskReviewStartedBy(
            { type: 'record', table: 'contracts', events: ['update'] },
            '{{trigger.data.record.id}}'
          )
        )
        expect(memberUpdate.code, memberUpdate.said).toBe(0)
      })
    }
  )
})
