/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect } from '@/specs/fixtures'
import { getLatestRunByName, respondWithStepOutput } from '@/specs/fixtures/automations'
import type { DatabaseDialect } from '@/specs/fixtures'
import type { ServerFixtures } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for Record Action — Filter Field Resolution
 *
 * User Story: US-AUTOMATIONS-ACTIONS-RECORD-FILTER-FIELDS
 * Source: docs/user-stories/as-developer/automations/actions/record/filter-fields.md
 *
 * ── Two identifier surfaces, one guard ───────────────────────────────────────
 *
 * `filter.conditions[].field` and `batchUpsert`'s `matchField` are the first; `record/list`'s
 * `sort[].field` is the second, and -008 / -009 pin it. Both reach SQL as identifiers by the same
 * route and are refused by the same `isResolvableColumnName` predicate at both layers, so the
 * boot-time validator and the engine give one verdict on one name.
 *
 * ── Why these tests are parameterized by dialect ─────────────────────────────
 *
 * A record action's `filter.conditions[].field` becomes a SQL IDENTIFIER, and
 * the two engines read an unknown one differently: PostgreSQL raises an error,
 * while SQLite takes a double-quoted name that matches no column for a string
 * literal. The engine refuses the name itself, for every operator, so both give
 * the same answer.
 *
 * A spec that ran only on Postgres would pass trivially and prove nothing about
 * that rule, which is why every dialect-sensitive test below is wrapped in
 * `eachDialect`. That is a deliberate deviation from `dialect-parameterize.ts`'s
 * "wrap only @regression" default, on the same grounds as the env-var redaction
 * specs: the engine that ships BY DEFAULT must hold the contract too.
 *
 * ── Boot-time vs run-time ────────────────────────────────────────────────────
 *
 * A field written LITERALLY in the config is refused at decode time by the
 * AppSchema cross-validation (pinned by -005). These other tests target what
 * that check cannot reach: a field arriving through `{{...}}` from trigger
 * data, which the run loop's `resolveTriggerInValue` pass rewrites like any
 * other string leaf. Only the runtime seam can refuse those.
 */

const eventsTable = {
  id: 1,
  name: 'events',
  fields: [{ id: 1, name: 'kind', type: 'single-line-text' as const }],
}

/**
 * A `record/delete` whose filter FIELD is supplied by the webhook payload.
 *
 * This is the shape the boot-time check cannot adjudicate: at config time the
 * field is the literal string `{{trigger.data.column}}`, and the column name it
 * becomes is only known once a request arrives.
 *
 * The comparison operator is baked in per app rather than templated, because
 * `ComparisonOperatorSchema` is a literal union — a `{{...}}` operator does not
 * decode. Each test picks the operator whose degraded form it needs.
 */
type Comparison = 'equals' | 'notEquals' | 'contains'

/**
 * One purge automation, named after the comparison operator it carries.
 *
 * The name is slugged because automation names must match `^[a-z][a-z0-9-]*$`
 * — a camelCase operator like `notEquals` would be refused at boot.
 */
const PURGE_SLUG: Readonly<Record<Comparison, string>> = {
  equals: 'purge-equals',
  notEquals: 'purge-not-equals',
  contains: 'purge-contains',
}

const purgeAutomation = (comparison: Comparison) =>
  ({
    name: PURGE_SLUG[comparison],
    trigger: { type: 'webhook', method: 'POST' },
    actions: [
      {
        name: 'purgeRecords',
        type: 'record',
        operator: 'delete',
        props: {
          table: 'events',
          filter: {
            conditions: [
              {
                field: '{{trigger.data.column}}',
                operator: comparison,
                value: '{{trigger.data.needle}}',
              },
            ],
          },
        },
      },
    ],
  }) as const

const purgeApp = (comparison: Comparison) =>
  ({
    name: 'test-app',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [eventsTable],
    automations: [purgeAutomation(comparison)],
  }) as const

/**
 * A condition-based read whose filter FIELD is supplied by the webhook payload.
 *
 * A filter never silently degrades to "read everything": a field that names no column is refused.
 * `record/list` owns `filter` (DEC-110) and `read` is primary-key-only, so criteria -006 and -007
 * describe `list`'s refusal.
 */
const listAutomation = {
  name: 'list-events',
  trigger: { type: 'webhook', method: 'POST' },
  actions: [
    {
      name: 'listRecords',
      type: 'record',
      operator: 'list',
      props: {
        table: 'events',
        filter: {
          conditions: [
            {
              field: '{{trigger.data.column}}',
              operator: 'equals',
              value: '{{trigger.data.needle}}',
            },
          ],
        },
      },
    },
    respondWithStepOutput('{{steps.listRecords}}'),
  ],
} as const

const listApp = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [eventsTable],
  automations: [listAutomation],
} as const

/**
 * A `record/list` whose SORT field is supplied by the webhook payload — the
 * second author-supplied identifier this surface has to adjudicate, and the
 * subject of -008.
 *
 * It reaches SQL as an identifier by exactly the route a filter field does, and is refused the
 * same way: a quoted name SQLite does not know is a string LITERAL, so every row would sort by
 * the same constant, and a `limit` would hand back an arbitrary page.
 */
const sortAutomation = {
  name: 'sort-events',
  trigger: { type: 'webhook', method: 'POST' },
  actions: [
    {
      name: 'listRecords',
      type: 'record',
      operator: 'list',
      props: {
        table: 'events',
        sort: [{ field: '{{trigger.data.column}}', direction: 'asc' }],
      },
    },
    respondWithStepOutput('{{steps.listRecords}}'),
  ],
} as const

const sortApp = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [eventsTable],
  automations: [sortAutomation],
} as const

/** The `kind` of every row a `list` run returned, in the order it returned them. */
const listedKinds = async (response: {
  json: () => Promise<unknown>
}): Promise<readonly string[]> => {
  const body = (await response.json()) as {
    readonly output?: { readonly records?: readonly { readonly kind?: unknown }[] }
  }
  return (body.output?.records ?? []).map((r) => String(r.kind))
}

/** Every surviving event's `kind`, read through the records API. */
const remainingKinds = async (request: {
  get: (url: string) => Promise<{ json: () => Promise<unknown> }>
}): Promise<readonly string[]> => {
  const res = await request.get('/api/tables/events/records')
  const { records } = (await res.json()) as {
    readonly records: readonly { readonly fields: { kind: string } }[]
  }
  return records.map((r) => r.fields.kind).sort()
}

/** Seed `events` with two stale rows and one fresh one. */
const seedEvents = async (request: {
  post: (url: string, opts: { data: unknown }) => Promise<{ status: () => number }>
}): Promise<void> => {
  for (const kind of ['stale', 'stale', 'fresh']) {
    await request.post('/api/tables/events/records', { data: { kind } })
  }
}

/** A `record/delete` leaving out the projects linked to the labels the caller names. */
const deleteProjectsWithout = (operator: 'notEquals' | 'notIn') =>
  ({
    name: operator === 'notEquals' ? 'delete-without-label' : 'delete-without-labels',
    trigger: { type: 'webhook', method: 'POST' },
    actions: [
      {
        name: 'deleteProjects',
        type: 'record',
        operator: 'delete',
        props: {
          table: 'projects',
          filter: {
            conditions: [{ field: 'labels', operator, value: '{{trigger.data.leaveOut}}' }],
          },
        },
      },
    ],
  }) as const

/** Building projects, each carrying any number of labels through a many-to-many link. */
const labelledProjectsApp = {
  name: 'building-projects',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'labels',
      fields: [{ id: 1, name: 'name', type: 'single-line-text', required: true }],
    },
    {
      id: 2,
      name: 'projects',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text', required: true },
        {
          id: 2,
          name: 'labels',
          type: 'relationship',
          relatedTable: 'labels',
          relationType: 'many-to-many',
          displayField: 'name',
        },
      ],
    },
  ],
  automations: [deleteProjectsWithout('notEquals'), deleteProjectsWithout('notIn')],
} as const

/**
 * A step that changes records reads `notEquals` and `notIn` on a many-to-many
 * link through its links, and refuses a list with nothing to leave out.
 */
const expectExclusionReadThroughLinks = async (
  {
    request,
    startServerWithSchema,
    createAuthenticatedAdmin,
    executeQuery,
  }: Pick<ServerFixtures, 'startServerWithSchema' | 'createAuthenticatedAdmin' | 'executeQuery'> & {
    readonly request: APIRequestContext
  },
  dialect: DatabaseDialect
) => {
  // GIVEN: four projects, two of them labelled Urgent, two labelled Painting, one with no label
  await startServerWithSchema(labelledProjectsApp, {
    databaseEngine: dialect,
    freshDatabase: true,
  })
  await createAuthenticatedAdmin()
  const create = async (table: string, fields: Record<string, unknown>) => {
    const created = await request.post(`/api/tables/${table}/records`, { data: { fields } })
    expect(created.status(), await created.text()).toBe(201)
    return ((await created.json()) as { id: string | number }).id
  }
  const urgent = await create('labels', { name: 'Urgent' })
  const painting = await create('labels', { name: 'Painting' })
  await create('projects', { title: 'Roof repair', labels: [urgent] })
  await create('projects', { title: 'Kitchen', labels: [urgent, painting] })
  await create('projects', { title: 'Garden wall', labels: [painting] })
  await create('projects', { title: 'Attic', labels: [] })
  const titles = async () => {
    const listed = await request.get('/api/tables/projects/records')
    const { records } = (await listed.json()) as {
      readonly records: readonly { readonly fields: { title: string } }[]
    }
    return records.map((record) => record.fields.title).toSorted()
  }
  const everyProject = ['Attic', 'Garden wall', 'Kitchen', 'Roof repair']
  expect(await titles()).toEqual(everyProject)

  // WHEN: the step is handed an empty list of labels to leave out
  const empty = await request.post('/api/automations/delete-without-labels/webhook', {
    data: { leaveOut: [] },
  })

  // THEN: its run fails and every project is still there
  expect(empty.status()).toBe(500)
  const run = await getLatestRunByName(executeQuery, 'delete-without-labels', dialect)
  expect(run.status).toBe('failed')
  expect(await titles()).toEqual(everyProject)

  // WHEN: the projects not labelled Urgent are deleted
  const notUrgent = await request.post('/api/automations/delete-without-label/webhook', {
    data: { leaveOut: String(urgent) },
  })

  // THEN: only those go, the one with no label included
  expect(notUrgent.status(), await notUrgent.text()).toBe(200)
  expect(await titles()).toEqual(['Kitchen', 'Roof repair'])

  // WHEN: the projects not labelled Painting are deleted, the label given in a list
  const notPainting = await request.post('/api/automations/delete-without-labels/webhook', {
    data: { leaveOut: [painting] },
  })

  // THEN: the kitchen, labelled Painting too, is the one left
  expect(notPainting.status(), await notPainting.text()).toBe(200)
  expect(await titles()).toEqual(['Kitchen'])
}

eachDialect('US-AUTOMATIONS-ACTIONS-RECORD-FILTER-FIELDS', (dialect: DatabaseDialect) => {
  test(
    'APP-AUTOMATION-ACTION-RECORD-FILTER-FIELDS-001: a runtime filter field naming no column deletes nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: three events and a purge automation whose filter field is
      // supplied by the caller
      await startServerWithSchema(purgeApp('notEquals'), { databaseEngine: dialect })
      await createAuthenticatedAdmin()
      await seedEvents(request)
      expect(await remainingKinds(request)).toEqual(['fresh', 'stale', 'stale'])

      // WHEN: the caller supplies a TYPO'd column name — `knid` for `kind` —
      // with an operand that makes the degraded comparison tautological
      await request.post('/api/automations/purge-not-equals/webhook', {
        data: { column: 'knid', needle: 'archived' },
      })

      // THEN: every row survives. An unresolvable filter field is a refusal, never "match
      // everything". Taken for a string literal, the name would differ from 'archived' on every
      // row.
      expect(await remainingKinds(request)).toEqual(['fresh', 'stale', 'stale'])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-FILTER-FIELDS-002: the tautology is operand-driven, not operator-driven',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the same three events
      await startServerWithSchema(purgeApp('contains'), { databaseEngine: dialect })
      await createAuthenticatedAdmin()
      await seedEvents(request)

      // WHEN: the unknown field is combined with `contains` and an operand that
      // is a SUBSTRING OF THE FIELD NAME ITSELF ('ni' inside 'knid')
      await request.post('/api/automations/purge-contains/webhook', {
        data: { column: 'knid', needle: 'ni' },
      })

      // THEN: every row survives. No operator is exempt: `contains` reads as a narrowing filter,
      // yet a name taken for a string literal would match every row under it too.
      expect(await remainingKinds(request)).toEqual(['fresh', 'stale', 'stale'])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-FILTER-FIELDS-003: the refusal is reported, not swallowed',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: the same three events
      await startServerWithSchema(purgeApp('equals'), { databaseEngine: dialect })
      await createAuthenticatedAdmin()
      await seedEvents(request)

      // WHEN: the purge runs against a column that does not exist
      const response = await request.post('/api/automations/purge-equals/webhook', {
        data: { column: 'knid', needle: 'stale' },
      })

      // THEN: the run FAILS rather than reporting a clean purge. A purge that could not resolve
      // its field says so, on both engines: a nightly purge never reports a clean run while doing
      // nothing at all.
      expect(response.status()).toBe(500)
      const run = await getLatestRunByName(executeQuery, 'purge-equals', dialect)
      expect(run.status).toBe('failed')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-FILTER-FIELDS-004: a runtime filter field naming a real column still filters',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the same three events
      await startServerWithSchema(purgeApp('equals'), { databaseEngine: dialect })
      await createAuthenticatedAdmin()
      await seedEvents(request)

      // WHEN: the caller supplies the CORRECT column name
      const response = await request.post('/api/automations/purge-equals/webhook', {
        data: { column: 'kind', needle: 'stale' },
      })

      // THEN: exactly the two stale rows are deleted. This is the control: it proves the tests
      // above are not passing merely because the automation is inert, and it pins the boundary of
      // the refusal — refusing every templated field would be just as wrong as accepting every
      // one.
      expect(response.status()).toBe(200)
      expect(await remainingKinds(request)).toEqual(['fresh'])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-FILTER-FIELDS-006: a `record/list` filter field naming no column returns no rows instead of the whole table',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: three events and a list automation whose filter field is
      // supplied by the caller
      await startServerWithSchema(listApp, { databaseEngine: dialect })
      await createAuthenticatedAdmin()
      await seedEvents(request)

      // WHEN: the caller supplies a name that is not a column, with an operand
      // that makes the degraded comparison tautological
      const leaked = await request.post('/api/automations/list-events/webhook', {
        data: { column: 'knid', needle: 'knid' },
      })

      // THEN: not one row comes back. Taken for a string literal, the name would equal the
      // operand on every row; this is the read counterpart of -001.
      expect(await leaked.text()).not.toContain('stale')

      // AND (positive control, same boot): the correct column DOES return its rows. Without this
      // the assertion above would pass on an inert automation, a response body that never carries
      // records, or a read that silently returns nothing for every input — none of which is the
      // contract.
      const found = await request.post('/api/automations/list-events/webhook', {
        data: { column: 'kind', needle: 'stale' },
      })
      expect(await found.text()).toContain('stale')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-FILTER-FIELDS-007: the `record/list` refusal is reported as a failed run, not a successful "read everything"',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: the same three events
      await startServerWithSchema(listApp, { databaseEngine: dialect })
      await createAuthenticatedAdmin()
      await seedEvents(request)

      // WHEN: the list runs against a column that does not exist
      const response = await request.post('/api/automations/list-events/webhook', {
        data: { column: 'knid', needle: 'knid' },
      })

      // THEN: the run FAILS. A downstream step consuming `{{steps.listRecords.output.records}}`
      // never receives rows nobody selected, and run history says why. Both engines answer alike,
      // which is why the block is wrapped in `eachDialect`.
      expect(response.status()).toBe(500)
      const run = await getLatestRunByName(executeQuery, 'list-events', dialect)
      expect(run.status).toBe('failed')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-FILTER-FIELDS-008: a runtime `sort` field naming no column is refused, and does not silently return unordered rows',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: three events and a list automation whose SORT field is supplied
      // by the caller
      await startServerWithSchema(sortApp, { databaseEngine: dialect })
      await createAuthenticatedAdmin()
      await seedEvents(request)

      // WHEN: the caller supplies a TYPO'd column name — `knid` for `kind`
      const refused = await request.post('/api/automations/sort-events/webhook', {
        data: { column: 'knid' },
      })

      // THEN: the run FAILS and no rows come back. Both halves matter: rows in an arbitrary order
      // from a SUCCESSFUL run would say nothing of an ordering that never happened.
      expect(refused.status()).toBe(500)
      const run = await getLatestRunByName(executeQuery, 'sort-events', dialect)
      expect(run.status).toBe('failed')
      expect(await refused.text()).not.toContain('stale')

      // AND (positive control, same boot): the REAL column sorts, and sorts
      // correctly. Seeding order is `stale, stale, fresh`, so an ascending sort
      // on `kind` has to move `fresh` to the front — an assertion a refusal
      // that over-reached, or a sort that was silently dropped, both fail.
      const sorted = await request.post('/api/automations/sort-events/webhook', {
        data: { column: 'kind' },
      })
      expect(sorted.status()).toBe(200)
      expect(await listedKinds(sorted)).toEqual(['fresh', 'stale', 'stale'])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-FILTER-FIELDS-009: a literal `sort` field naming no column is refused at boot',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: a config whose sort field is written literally and names no
      // column of the target table
      // THEN: the app refuses to start, and says `sorts on` rather than `filters on`. The wording
      // is asserted because it is the only thing that tells an author WHICH of two identifier
      // surfaces they mistyped.
      //
      // The verdict is reached during schema decode, before any engine is
      // chosen, so it is dialect-invariant — it lives in this block anyway so
      // the boot and runtime halves of the sort-field guard read as the pair
      // they are. Neither half alone is sufficient: a literal typo never
      // reaches the runtime seam, and a `{{...}}` one is invisible at boot.
      await expect(
        startServerWithSchema(
          {
            name: 'test-app',
            tables: [eventsTable],
            automations: [
              {
                name: 'sort-literal',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: 'listRecords',
                    type: 'record',
                    operator: 'list',
                    props: {
                      table: 'events',
                      sort: [{ field: 'knid', direction: 'asc' }],
                    },
                  },
                ],
              },
            ],
          },
          { databaseEngine: dialect }
        )
      ).rejects.toThrow(/sorts on field 'knid' which does not exist in table 'events'/)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-RECORD-FILTER-FIELDS-010: a delete step that leaves out a many-to-many link deletes only the records without that link, and one with an empty list to leave out fails and deletes nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: four labelled projects, and steps deleting those without the labels a caller names
      // WHEN: a caller names none, then one label, then a list of one
      await expectExclusionReadThroughLinks(
        { request, startServerWithSchema, createAuthenticatedAdmin, executeQuery },
        dialect
      )
      // THEN: naming none fails and deletes nothing; the others delete only the projects without it
    }
  )
})

/**
 * One boot carrying all three comparison operators, so the regression can walk
 * every behaviour without re-booting between steps (`ComparisonOperatorSchema`
 * is a literal union, so the operator has to vary by automation rather than by
 * payload).
 */
const regressionApp = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [eventsTable],
  automations: [
    purgeAutomation('equals'),
    purgeAutomation('notEquals'),
    purgeAutomation('contains'),
    listAutomation,
  ],
} as const

eachDialect('APP-AUTOMATION-ACTION-RECORD-FILTER-FIELDS-REGRESSION', (dialect: DatabaseDialect) => {
  test(
    'APP-AUTOMATION-ACTION-RECORD-FILTER-FIELDS-REGRESSION: an unresolvable record filter field never matches rows',
    { tag: ['@regression', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      test.setTimeout(120_000)

      await test.step('APP-AUTOMATION-ACTION-RECORD-FILTER-FIELDS-005: a literal filter field naming no column is refused at boot', async () => {
        await expect(
          startServerWithSchema(
            {
              name: 'test-app',
              tables: [eventsTable],
              automations: [
                {
                  name: 'purge-literal',
                  trigger: { type: 'webhook', method: 'POST' },
                  actions: [
                    {
                      name: 'purgeRecords',
                      type: 'record',
                      operator: 'delete',
                      props: {
                        table: 'events',
                        filter: {
                          conditions: [{ field: 'knid', operator: 'notEquals', value: 'archived' }],
                        },
                      },
                    },
                  ],
                },
              ],
            },
            { databaseEngine: dialect }
          )
        ).rejects.toThrow(/filters on field 'knid' which does not exist in table 'events'/)
      })

      await test.step('Setup: boot with runtime-supplied filter fields and seed events', async () => {
        await startServerWithSchema(regressionApp, { databaseEngine: dialect })
        await createAuthenticatedAdmin()
        await seedEvents(request)
        expect(await remainingKinds(request)).toEqual(['fresh', 'stale', 'stale'])
      })

      await test.step('APP-AUTOMATION-ACTION-RECORD-FILTER-FIELDS-001: a runtime filter field naming no column deletes nothing', async () => {
        await request.post('/api/automations/purge-not-equals/webhook', {
          data: { column: 'knid', needle: 'archived' },
        })
        expect(await remainingKinds(request)).toEqual(['fresh', 'stale', 'stale'])
      })

      await test.step('APP-AUTOMATION-ACTION-RECORD-FILTER-FIELDS-002: the tautology is operand-driven, not operator-driven', async () => {
        await request.post('/api/automations/purge-contains/webhook', {
          data: { column: 'knid', needle: 'ni' },
        })
        expect(await remainingKinds(request)).toEqual(['fresh', 'stale', 'stale'])
      })

      await test.step('APP-AUTOMATION-ACTION-RECORD-FILTER-FIELDS-003: the refusal is reported, not swallowed', async () => {
        const response = await request.post('/api/automations/purge-equals/webhook', {
          data: { column: 'knid', needle: 'stale' },
        })
        expect(response.status()).toBe(500)
        const run = await getLatestRunByName(executeQuery, 'purge-equals', dialect)
        expect(run.status).toBe('failed')
      })

      await test.step('APP-AUTOMATION-ACTION-RECORD-FILTER-FIELDS-006: a `record/list` filter field naming no column returns no rows instead of the whole table', async () => {
        const leaked = await request.post('/api/automations/list-events/webhook', {
          data: { column: 'knid', needle: 'knid' },
        })
        expect(await leaked.text()).not.toContain('stale')
        const found = await request.post('/api/automations/list-events/webhook', {
          data: { column: 'kind', needle: 'stale' },
        })
        expect(await found.text()).toContain('stale')
      })

      await test.step('APP-AUTOMATION-ACTION-RECORD-FILTER-FIELDS-007: the `record/list` refusal is reported as a failed run, not a successful "read everything"', async () => {
        const response = await request.post('/api/automations/list-events/webhook', {
          data: { column: 'knid', needle: 'knid' },
        })
        expect(response.status()).toBe(500)
        const run = await getLatestRunByName(executeQuery, 'list-events', dialect)
        expect(run.status).toBe('failed')
      })

      // LAST: this step deletes the two `stale` rows, which the -006 positive
      // control above depends on still being present.
      await test.step('APP-AUTOMATION-ACTION-RECORD-FILTER-FIELDS-004: a runtime filter field naming a real column still filters', async () => {
        const response = await request.post('/api/automations/purge-equals/webhook', {
          data: { column: 'kind', needle: 'stale' },
        })
        expect(response.status()).toBe(200)
        expect(await remainingKinds(request)).toEqual(['fresh'])
      })

      // ── Story 2: APP-AUTOMATION-ACTION-RECORD-FILTER-FIELDS-REGRESSION-2
      {
        await test.step('APP-AUTOMATION-ACTION-RECORD-FILTER-FIELDS-REGRESSION-2: an unresolvable record sort field never reorders rows silently — APP-AUTOMATION-ACTION-RECORD-FILTER-FIELDS-009: a literal `sort` field naming no column is refused at boot', async () => {
          await expect(
            startServerWithSchema(
              {
                name: 'test-app',
                tables: [eventsTable],
                automations: [
                  {
                    name: 'sort-literal',
                    trigger: { type: 'webhook', method: 'POST' },
                    actions: [
                      {
                        name: 'listRecords',
                        type: 'record',
                        operator: 'list',
                        props: {
                          table: 'events',
                          sort: [{ field: 'knid', direction: 'asc' }],
                        },
                      },
                    ],
                  },
                ],
              },
              { freshDatabase: true, databaseEngine: dialect }
            )
          ).rejects.toThrow(/sorts on field 'knid' which does not exist in table 'events'/)
        })

        await test.step('Setup: boot with a runtime-supplied sort field and seed events', async () => {
          await startServerWithSchema(sortApp, { databaseEngine: dialect })
          await createAuthenticatedAdmin()
          await seedEvents(request)
          expect(await remainingKinds(request)).toEqual(['fresh', 'stale', 'stale'])
        })

        await test.step('APP-AUTOMATION-ACTION-RECORD-FILTER-FIELDS-008: a runtime `sort` field naming no column is refused, and does not silently return unordered rows', async () => {
          const refused = await request.post('/api/automations/sort-events/webhook', {
            data: { column: 'knid' },
          })
          expect(refused.status()).toBe(500)
          const run = await getLatestRunByName(executeQuery, 'sort-events', dialect)
          expect(run.status).toBe('failed')
          expect(await refused.text()).not.toContain('stale')

          const sorted = await request.post('/api/automations/sort-events/webhook', {
            data: { column: 'kind' },
          })
          expect(sorted.status()).toBe(200)
          expect(await listedKinds(sorted)).toEqual(['fresh', 'stale', 'stale'])
        })
      }

      // ── Story 3: leaving out a many-to-many link ──
      await test.step('APP-AUTOMATION-ACTION-RECORD-FILTER-FIELDS-010: a delete step that leaves out a many-to-many link deletes only the records without that link, and one with an empty list to leave out fails and deletes nothing', async () => {
        await expectExclusionReadThroughLinks(
          { request, startServerWithSchema, createAuthenticatedAdmin, executeQuery },
          dialect
        )
      })
    }
  )
})

test.describe('US-AUTOMATIONS-ACTIONS-RECORD-FILTER-FIELDS: boot-time refusal', () => {
  test(
    'APP-AUTOMATION-ACTION-RECORD-FILTER-FIELDS-005: a literal filter field naming no column is refused at boot',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: a config whose filter field is written literally and names
      // no column of the target table
      // THEN: the app refuses to start. Not parameterized by dialect: the
      // verdict is reached during schema decode, before any engine is chosen.
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [eventsTable],
          automations: [
            {
              name: 'purge-events',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'purgeRecords',
                  type: 'record',
                  operator: 'delete',
                  props: {
                    table: 'events',
                    filter: {
                      conditions: [{ field: 'knid', operator: 'notEquals', value: 'archived' }],
                    },
                  },
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/filters on field 'knid' which does not exist in table 'events'/)
    }
  )
})
