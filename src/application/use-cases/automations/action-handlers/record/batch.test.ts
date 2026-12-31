/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Layer } from 'effect'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import { RecordWebhookDispatcher } from '@/application/ports/services/record-webhook-dispatcher'
import { DatabaseError } from '@/domain/errors'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { handleRecordBatchDelete } from './batch-delete'
import type { ActionOutcome } from '../shared'
import type { App } from '@/domain/models/app'

/**
 * `record/batchDelete` — the three states where the handler must not claim more
 * than it did.
 *
 * These are unit tests rather than E2E specs because none of the three states
 * is reachable from a valid config in a running app:
 *
 *   - The DEFAULT SAFETY CAP only bites above 10 000 matched rows. Seeding
 *     10 001 rows through the records API to prove a cap is not a test, it is a
 *     load generator.
 *   - A MID-LOOP DELETE FAILURE cannot be provoked through config at all. Every
 *     table AppSchema can declare gets a `deleted_at` column (soft-delete by
 *     default, no opt-out), so deletes are UPDATEs that cannot violate a
 *     foreign key; and this app declares no table, so the restrict-on-delete
 *     check has nothing to hold. The only way to reach
 *     the failure branch is a real infrastructure fault mid-purge — a dropped
 *     connection, a revoked grant — which is exactly what the stub reproduces.
 *   - A FAILED LOOKUP is E2E-reachable (see
 *     `specs/automations/actions/record/batch-delete.spec.ts`, -004), but only
 *     on Postgres: SQLite quotes the filter identifier and its
 *     double-quoted-string misfeature degrades an unknown column to a string
 *     literal, so no error is raised there. The unit test pins the seam
 *     independently of dialect.
 *
 * No `mock.module()` — the repository is injected as a stub `Layer`, per
 * `@docs/infrastructure/testing/bun-test.md`. Each delete goes through the
 * records API's delete road, so the webhook dispatcher is a recording-free fake
 * that runs the write and owes nothing.
 */

const app: App = { name: 'test-app', tables: [] }

const automation = { name: 'purge', id: 'automation-id' }

/**
 * A `TableRepository` whose every method dies, so a test that exercises an
 * unexpected path fails loudly instead of drifting past on a stub default.
 * Tests override only the two methods `batchDelete` uses.
 */
const stubRepository = (
  overrides: Partial<Parameters<typeof TableRepository.of>[0]>
): Layer.Layer<TableRepository> =>
  Layer.succeed(
    TableRepository,
    TableRepository.of({
      listRecords: () => Effect.die('unexpected listRecords'),
      listTrash: () => Effect.die('unexpected listTrash'),
      // The delete road reads the row as it stood before removing it.
      getRecord: (_session, _table, recordId) => Effect.succeed({ id: recordId, kind: 'stale' }),
      createRecord: () => Effect.die('unexpected createRecord'),
      updateRecord: () => Effect.die('unexpected updateRecord'),
      deleteRecord: () => Effect.die('unexpected deleteRecord'),
      permanentlyDeleteRecord: () => Effect.die('unexpected permanentlyDeleteRecord'),
      restoreRecord: () => Effect.die('unexpected restoreRecord'),
      computeAggregations: () => Effect.die('unexpected computeAggregations'),
      computeGroupedAggregations: () => Effect.die('unexpected computeGroupedAggregations'),
      readDayWindow: () => Effect.die('unexpected readDayWindow'),
      readManyToMany: () => Effect.die('unexpected readManyToMany'),
      readRelatedLabels: () => Effect.die('unexpected readRelatedLabels'),
      isFileNamedByAnyRecord: () => Effect.die('unexpected isFileNamedByAnyRecord'),
      recordsNamingFile: () => Effect.die('unexpected recordsNamingFile'),
      removeFileUnlessNamed: () => Effect.die('unexpected removeFileUnlessNamed'),
      removeFilesUnlessNamed: () => Effect.die('unexpected removeFilesUnlessNamed'),
      settleRemovedFiles: () => Effect.die('unexpected settleRemovedFiles'),
      readWriteOnlyPlaintext: () => Effect.die('unexpected readWriteOnlyPlaintext'),
      ...overrides,
    })
  )

const purgeAction = (props: Readonly<Record<string, unknown>>) => ({
  name: 'purge',
  type: 'record',
  operator: 'batchDelete',
  props: {
    table: 'events',
    filter: { conditions: [{ field: 'kind', operator: 'equals', value: 'stale' }] },
    ...props,
  },
})

/**
 * `ActionHandler` declares the union of every service ANY handler might need;
 * `batchDelete` reaches for `TableRepository` alone. Narrowing the requirement
 * channel keeps the stub to the one port under test. It is not a way to hide a
 * missing dependency: an unprovided tag dies at runtime, so the test would fail
 * rather than pass quietly.
 */
/** A dispatcher that runs the write and owes no delivery. */
const silentDispatcher = Layer.succeed(RecordWebhookDispatcher, {
  enqueue: (_plan, write) =>
    Effect.map(write, (value) => ({ value, changes: [], deliveryIds: [] })),
  deliver: () => Effect.void,
  deliverDue: () => Effect.succeed({ delivered: [], retrying: [], dead: [] }),
})

const runBatchDelete = (input: {
  readonly props?: Readonly<Record<string, unknown>>
  readonly repository: Layer.Layer<TableRepository>
}): Promise<ActionOutcome> => {
  const declared = handleRecordBatchDelete(purgeAction(input.props ?? {}), app, automation)
  // The narrowing IS this harness: `ActionHandler` declares the union every
  // handler might need, and the point of the stub is to provide only the port
  // under test. An unprovided tag dies at runtime, so a wrong narrowing fails
  // the test rather than passing it quietly.
  // @effect-diagnostics-next-line unsafeEffectTypeAssertion:off -- deliberate harness narrowing, see above
  const program = declared as Effect.Effect<
    ActionOutcome,
    never,
    TableRepository | RecordWebhookDispatcher
  >
  return Effect.runPromise(
    program.pipe(
      Effect.provide(Layer.merge(input.repository, silentDispatcher)),
      Effect.provideService(OrganizationBoundary, NEUTRAL_REACH)
    )
  )
}

/** `n` rows shaped the way `listRecords` returns them. */
const rows = (n: number): readonly Record<string, unknown>[] =>
  Array.from({ length: n }, (_, i) => ({ id: i + 1, kind: 'stale' }))

const deletedOk = { success: true, setNullPerformed: false, restrictViolation: false } as const

describe('record/batchDelete — a failed lookup is not an empty match set', () => {
  test('a repository failure fails the step instead of reporting matched: 0 and succeeding', async () => {
    const outcome = await runBatchDelete({
      repository: stubRepository({
        listRecords: () => Effect.fail(new DatabaseError('column "knid" does not exist')),
      }),
    })

    // The whole point: NOT `{ status: 'success', output: { matched: 0 } }`.
    // A purge whose query never ran does not know what it was meant to remove,
    // and a green run with a zero tally is indistinguishable from "there was
    // nothing to clean up" — so the mistake survives every subsequent run.
    expect(outcome.status).toBe('failure')
    expect(outcome.error ?? '').toContain('knid')
    expect(outcome.output?.['matched']).toBeUndefined()
  })
})

describe('record/batchDelete — an omitted limit is capped, not unbounded', () => {
  test('a match set above the schema ceiling is refused when no limit is declared', async () => {
    const outcome = await runBatchDelete({
      // No `limit` prop — the config an author writes when they do not think
      // about the cap at all.
      repository: stubRepository({ listRecords: () => Effect.succeed(rows(10_001)) }),
    })

    // `limit` is bounded to 1..10000 by the schema, so omitting it must not buy
    // MORE reach than the largest cap anyone is allowed to ask for. `deleteRecord`
    // dies on call, so a pass here also proves nothing was deleted.
    expect(outcome.status).toBe('failure')
    expect(outcome.error ?? '').toMatch(/limit/i)
    expect(outcome.error ?? '').toContain('10001')
    expect(outcome.error ?? '').toContain('10000')
    expect(outcome.output?.['deleted']).toBe(0)
  })

  test('a match set at the ceiling still runs', async () => {
    const seen: number[] = []
    const outcome = await runBatchDelete({
      repository: stubRepository({
        listRecords: () => Effect.succeed(rows(10_000)),
        deleteRecord: (_session, _table, recordId) =>
          Effect.sync(() => {
            seen.push(Number(recordId))
            return deletedOk
          }),
      }),
    })

    // The cap must not narrow what an author could already express: every batch
    // a declared `limit` could have permitted still runs unchanged.
    expect(outcome.status).toBe('success')
    expect(outcome.output?.['deleted']).toBe(10_000)
    expect(seen.length).toBe(10_000)
  })
})

describe('record/batchDelete — a part-way failure reports what it committed', () => {
  test('deleted counts the rows already gone rather than reporting zero', async () => {
    const attempted: string[] = []
    const outcome = await runBatchDelete({
      repository: stubRepository({
        listRecords: () => Effect.succeed(rows(5)),
        deleteRecord: (_session, _table, recordId) => {
          attempted.push(recordId)
          return recordId === '3'
            ? Effect.fail(new DatabaseError('connection terminated'))
            : Effect.succeed(deletedOk)
        },
      }),
    })

    // Rows 1 and 2 are committed — each delete is its own transaction, so a
    // failure at row 3 cannot roll them back. Reporting `deleted: 0` here tells
    // the operator nothing was removed while two rows are already gone, which
    // is the same lie the over-limit refusal exists to prevent.
    expect(outcome.status).toBe('failure')
    expect(outcome.error ?? '').toContain('connection terminated')
    expect(outcome.output?.['matched']).toBe(5)
    expect(outcome.output?.['deleted']).toBe(2)

    // And it stops at the failure rather than ploughing on through rows 4-5,
    // so the committed set is a prefix of the matched set.
    expect(attempted).toEqual(['1', '2', '3'])
  })

  test('a row that reports success: false is not counted as deleted', async () => {
    const outcome = await runBatchDelete({
      repository: stubRepository({
        listRecords: () => Effect.succeed(rows(3)),
        deleteRecord: (_session, _table, recordId) =>
          Effect.succeed(
            recordId === '2'
              ? { success: false, setNullPerformed: false, restrictViolation: false }
              : deletedOk
          ),
      }),
    })

    // A row that vanished between the query and the write is not an error, but
    // it is not a deletion either — `deleted` under `matched` is the honest
    // report, and the run still succeeds.
    expect(outcome.status).toBe('success')
    expect(outcome.output?.['matched']).toBe(3)
    expect(outcome.output?.['deleted']).toBe(2)
  })
})
