/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { AutomationRepository } from '@/application/ports/repositories/automations/automation-repository'
import {
  AutomationRunDatabaseError,
  AutomationRunRepository,
} from '@/application/ports/repositories/automations/automation-run-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { persistQueuedRun } from './run-row-start'
import type { App } from '@/domain/models/app'
import type { Trigger } from '@/domain/models/app/automations/trigger'

type Automation = NonNullable<App['automations']>[number]

/** What PostgreSQL answers an insert naming a definition row that is gone. */
const missingDefinition = new AutomationRunDatabaseError({
  cause: Object.assign(
    new Error(
      'insert or update on table "automation_runs" violates foreign key constraint "automation_runs_automation_id_automation_definitions_id_fk"'
    ),
    { errno: '23503', constraint: 'automation_runs_automation_id_automation_definitions_id_fk' }
  ),
})

const automation = {
  name: 'invoice-export',
  triggers: [{ type: 'webhook', method: 'POST' }],
  actions: [],
} as unknown as Automation

/**
 * A run store refusing every insert under `goneId`, and a definitions store
 * whose row for `invoice-export` is `rows.get(name)` once its memo is dropped.
 */
const stores = (input: {
  readonly goneId: string
  readonly rows: Map<string, Record<string, unknown>>
  readonly refusal?: AutomationRunDatabaseError
}) => {
  const inserted: string[] = []
  const attempted: string[] = []
  const calls: string[] = []
  const runs = {
    create: (row: { readonly automationId: string }) =>
      Effect.suspend(() => {
        attempted.push(row.automationId)
        return row.automationId === input.goneId
          ? Effect.fail(input.refusal ?? missingDefinition)
          : Effect.sync(() => {
              inserted.push(row.automationId)
              return { id: `run-under-${row.automationId}` }
            })
      }),
  } as unknown as AutomationRunRepository['Service']
  const definitions = {
    forgetName: (name: string) => Effect.sync(() => calls.push(`forget ${name}`)),
    findByName: (name: string) =>
      Effect.sync(() => {
        calls.push(`find ${name}`)
        return input.rows.get(name)
      }),
    create: (definition: { readonly name: string }) =>
      Effect.sync(() => {
        calls.push(`create ${definition.name}`)
        const row = { id: 'd-created', name: definition.name }
        input.rows.set(definition.name, row)
        return row
      }),
  } as unknown as AutomationRepository['Service']
  return { runs, definitions, inserted, attempted, calls }
}

const queue = (
  repositories: ReturnType<typeof stores>,
  named: { readonly name?: string; readonly automation?: Automation }
) =>
  Effect.runPromise(
    persistQueuedRun({
      automationId: 'd-gone',
      trigger: { type: 'webhook', method: 'POST' } as Trigger,
      triggerData: {},
      userId: undefined,
      ...named,
    }).pipe(
      Effect.provideService(AutomationRunRepository, repositories.runs),
      Effect.provideService(AutomationRepository, repositories.definitions),
      withinReach(NEUTRAL_REACH)
    )
  )

describe('persistQueuedRun when its definition row is gone', () => {
  test('forgets the kept definition, finds the row there now and inserts the run under it', async () => {
    const repositories = stores({
      goneId: 'd-gone',
      rows: new Map([['invoice-export', { id: 'd-restored', name: 'invoice-export' }]]),
    })

    const id = await queue(repositories, { name: 'invoice-export', automation })

    expect(id).toBe('run-under-d-restored')
    expect(repositories.calls).toEqual(['forget invoice-export', 'find invoice-export'])
    expect(repositories.inserted).toEqual(['d-restored'])
  })

  test('creates the definition again when no row holds its name', async () => {
    const repositories = stores({ goneId: 'd-gone', rows: new Map() })

    const id = await queue(repositories, { name: 'invoice-export', automation })

    expect(id).toBe('run-under-d-created')
    expect(repositories.calls).toEqual([
      'forget invoice-export',
      'find invoice-export',
      'create invoice-export',
    ])
  })

  test('tries once: a second refusal leaves the run without a row', async () => {
    const repositories = stores({
      goneId: 'd-gone',
      rows: new Map([['invoice-export', { id: 'd-gone', name: 'invoice-export' }]]),
    })

    const id = await queue(repositories, { name: 'invoice-export', automation })

    expect(id).toBeUndefined()
    expect(repositories.calls).toEqual(['forget invoice-export', 'find invoice-export'])
    expect(repositories.inserted).toEqual([])
  })

  test('another refusal is not retried and looks no definition up', async () => {
    const repositories = stores({
      goneId: 'd-gone',
      rows: new Map(),
      refusal: new AutomationRunDatabaseError({ cause: new Error('connection reset') }),
    })

    const id = await queue(repositories, { name: 'invoice-export', automation })

    expect(id).toBeUndefined()
    expect(repositories.calls).toEqual([])
  })

  test('a refusal on another key PostgreSQL names is not retried and looks no definition up', async () => {
    const repositories = stores({
      goneId: 'd-gone',
      rows: new Map(),
      refusal: new AutomationRunDatabaseError({
        cause: Object.assign(new Error('violates foreign key constraint'), {
          errno: '23503',
          constraint: 'automation_runs_triggered_by_user_id_users_id_fk',
        }),
      }),
    })

    const id = await queue(repositories, { name: 'invoice-export', automation })

    expect(id).toBeUndefined()
    expect(repositories.calls).toEqual([])
  })

  test('an unnamed refusal whose definition is still there is not inserted twice', async () => {
    const repositories = stores({
      goneId: 'd-gone',
      rows: new Map([['invoice-export', { id: 'd-gone', name: 'invoice-export' }]]),
      // SQLite: `FOREIGN KEY constraint failed`, naming no key (here, the starter's account).
      refusal: new AutomationRunDatabaseError({
        cause: Object.assign(new Error('FOREIGN KEY constraint failed'), {
          code: 'SQLITE_CONSTRAINT_FOREIGNKEY',
        }),
      }),
    })
    const id = await queue(repositories, { name: 'invoice-export', automation })

    expect(id).toBeUndefined()
    expect(repositories.calls).toEqual(['forget invoice-export', 'find invoice-export'])
    expect(repositories.attempted).toEqual(['d-gone'])
  })

  test('a run started without its automation is not retried', async () => {
    const repositories = stores({ goneId: 'd-gone', rows: new Map() })

    const id = await queue(repositories, {})

    expect(id).toBeUndefined()
    expect(repositories.calls).toEqual([])
  })
})
