/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateApprovalRecordLocks } from './approval-record-lock-validation'

const review = (record: Record<string, unknown>) => ({
  name: 'legalReview',
  type: 'approval',
  operator: 'request',
  props: { approvers: 'all-admins', record },
})

const app = (trigger: Record<string, unknown>, record: Record<string, unknown>, extra = {}) => ({
  ...extra,
  automations: [{ name: 'review-contract', trigger, actions: [review(record)] }],
})

const forms = (access?: Record<string, unknown>) => ({
  forms: [{ name: 'intake', ...(access === undefined ? {} : { access }) }],
})

const fromTrigger = { table: 'contracts', id: '{{trigger.data.contractId}}', lock: true }

/** A review whose automation declares `triggers`, reading its record from the call's body. */
const listed = (triggers: readonly Record<string, unknown>[]) => ({
  automations: [
    {
      name: 'review-contract',
      triggers,
      actions: [review({ table: 'contracts', id: '{{trigger.body.id}}', lock: true })],
    },
  ],
})

describe('validateApprovalRecordLocks', () => {
  test('refuses a templated table with lock, naming the step', () => {
    const [message] = validateApprovalRecordLocks(
      app({ type: 'manual' }, { table: '{{trigger.data.input.table}}', id: '1', lock: true })
    )
    expect(message).toContain('legalReview')
    expect(message).toContain('lock')
  })

  test('accepts a templated table on a request that does not lock', () => {
    expect(
      validateApprovalRecordLocks(app({ type: 'manual' }, { table: '{{trigger.data.t}}', id: '1' }))
    ).toEqual([])
  })

  test('refuses a record id read from a webhook without auth', () => {
    const messages = validateApprovalRecordLocks(app({ type: 'webhook' }, fromTrigger))
    expect(messages).toHaveLength(1)
    expect(messages[0]).toContain('webhook without `auth`')
  })

  test('refuses a form trigger, whoever may answer the form', () => {
    const trigger = { type: 'form', form: 'intake' }
    expect(validateApprovalRecordLocks(app(trigger, fromTrigger, forms()))).toHaveLength(1)
    expect(
      validateApprovalRecordLocks(app(trigger, fromTrigger, forms({ require: 'authenticated' })))
    ).toHaveLength(1)
  })

  test('accepts an authenticated webhook, a manual trigger and a record event', () => {
    const accepted = [
      { type: 'webhook', auth: { type: 'apiKey', key: '$env.KEY', header: 'X-API-Key' } },
      { type: 'manual' },
      { type: 'record', table: 'contracts', events: ['create'] },
    ]
    accepted.forEach((trigger) =>
      expect(validateApprovalRecordLocks(app(trigger, fromTrigger))).toEqual([])
    )
  })

  test('refuses a literal id from an open webhook: the record still freezes', () => {
    const [message] = validateApprovalRecordLocks(
      app({ type: 'webhook' }, { table: 'contracts', id: '7', lock: true })
    )
    expect(message).toContain('`record.lock: true` may not be raised by a webhook without `auth`')
  })

  test('reads every entry of `triggers`: an open webhook among them is refused', () => {
    const refused = validateApprovalRecordLocks(
      listed([{ type: 'record', table: 'contracts', events: ['update'] }, { type: 'webhook' }])
    )
    expect(refused).toHaveLength(1)
    expect(refused[0]).toContain('webhook without `auth`')
    expect(
      validateApprovalRecordLocks(
        listed([
          { type: 'record', table: 'contracts', events: ['update'] },
          { type: 'webhook', auth: { type: 'apiKey', key: '$env.KEY', header: 'X-API-Key' } },
        ])
      )
    ).toEqual([])
  })
})

/** The budget office: two sheets and one review on whole tables, started by `trigger`. */
const budget = (
  props: Record<string, unknown>,
  trigger: Record<string, unknown> = { type: 'manual' }
) => ({
  tables: [{ name: 'budget_lines' }, { name: 'budget_totals' }],
  automations: [
    {
      name: 'budget-review',
      trigger,
      actions: [
        {
          name: 'financeReview',
          type: 'approval',
          operator: 'request',
          props: { approvers: 'all-admins', message: 'Budget', ...props },
        },
      ],
    },
  ],
})

const where = "Automation 'budget-review', step 'financeReview'"

describe('validateApprovalRecordLocks on whole tables', () => {
  test('accepts a request naming the app tables, locking or not', () => {
    expect(
      validateApprovalRecordLocks(
        budget({ tables: { names: ['budget_lines', 'budget_totals'], lock: true } })
      )
    ).toEqual([])
  })

  test('refuses both record and tables', () => {
    expect(
      validateApprovalRecordLocks(
        budget({ record: { table: 'budget_lines', id: '1' }, tables: { names: ['budget_totals'] } })
      )
    ).toEqual([
      `${where}: a request is raised on one record or on whole tables: keep \`record\` or \`tables\`, not both.`,
    ])
  })

  test('refuses an unknown table, a template and a name given twice, each once', () => {
    expect(
      validateApprovalRecordLocks(
        budget({
          tables: {
            names: ['budget_lines', 'forecasts', '{{trigger.data.sheet}}', 'budget_lines'],
          },
        })
      )
    ).toEqual([
      `${where}: \`tables.names\` must name each table literally, not as a template.`,
      `${where}: \`tables.names\` names 'forecasts', which is not a table of this app.`,
      `${where}: \`tables.names\` names 'budget_lines' twice.`,
    ])
  })

  test('refuses an engine table as no table of this app, so none can be frozen', () => {
    // GIVEN: the engine's own tables, as stored on SQLite (the `system_` and
    // `auth_` prefixes no app table may take, see `isReservedInternalPrefix`)
    const engineTables = [
      'system_ai_member_usage',
      'system_automation_approval_tables',
      'system_automation_approval_requests',
      'auth_user',
      'auth_session',
    ]
    // WHEN: a locking review names them
    const refused = validateApprovalRecordLocks(
      budget({ tables: { names: engineTables, lock: true } })
    )
    // THEN: each is refused as unknown, so the freeze trigger never lands on one
    expect(refused).toEqual(
      engineTables.map(
        (name) => `${where}: \`tables.names\` names '${name}', which is not a table of this app.`
      )
    )
  })

  test('refuses a locking request from an open webhook or a form, not a keyed one', () => {
    const locking = { tables: { names: ['budget_lines'], lock: true } }
    expect(validateApprovalRecordLocks(budget(locking, { type: 'webhook' }))).toEqual([
      `${where}: a request with \`tables.lock: true\` may not be raised by a webhook without \`auth\`, since someone who is not signed in could start it and freeze whole tables. Raise it by hand, from a record button, on a schedule, from a webhook that checks a secret or a session, or from a record or comment event on a table only signed-in accounts can write.`,
    ])
    const publicForm = {
      ...budget(locking, { type: 'form', form: 'intake' }),
      forms: [{ name: 'intake' }],
    }
    expect(validateApprovalRecordLocks(publicForm)[0]).toContain('a `form` trigger')
    expect(
      validateApprovalRecordLocks(
        budget(locking, { type: 'webhook', auth: { type: 'apiKey', key: '$env.K', header: 'X-K' } })
      )
    ).toEqual([])
  })

  test('accepts a request that does not lock from an open webhook', () => {
    expect(
      validateApprovalRecordLocks(
        budget({ tables: { names: ['budget_lines'] } }, { type: 'webhook' })
      )
    ).toEqual([])
  })
})
