/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

/**
 * E2E specs for the view-filter ROUND TRIP: the filter a config declares is the filter `GET
 * /api/tables/:tableId/views/:viewId` reports back.
 * Source story: docs/user-stories/as-developer/tables/views.md -> US-TABLES-VIEWS-FILTER-ROUND-TRIP
 * `ViewFiltersSchema` is a three-arm union: a bare condition, `{ and: [...] }`, or `{ or: [...] }`
 * — and the group arms recurse, so a group may hold another group. Four shapes, therefore: the bare
 * condition, each flat group, and the nested group. The flat groups ride with the bare arm in -011;
 * the nested one is -012.
 * `GET .../views/:viewId` is the endpoint a client builds a filter UI from. Told `filters: {}`, it
 * would render "no filters", and a user would "add" the first filter to a view that already had
 * one.
 * These assert the ROUND TRIP and not truthiness: `expect(filters).toBeTruthy()` passes against
 * `{}`. Each assertion below compares the reported filter to the DECLARED one, field, operator and
 * value together, so the only way to pass is to report what the config actually says.
 * View ids are STRINGS here, the form the path parameter arrives in; a numeric id is
 * `views-api-identity.spec.ts`'s.
 */

/** The declared filters, kept as the single source both config and assertions read. */
const BARE_FILTER = { field: 'status', operator: 'equals', value: 'active' } as const

const GROUPED_AND_FILTER = {
  and: [
    { field: 'status', operator: 'equals', value: 'active' },
    { field: 'priority', operator: 'equals', value: 'high' },
  ],
} as const

const GROUPED_OR_FILTER = {
  or: [
    { field: 'status', operator: 'equals', value: 'active' },
    { field: 'priority', operator: 'equals', value: 'high' },
  ],
} as const

const NESTED_FILTER = {
  and: [
    { field: 'status', operator: 'equals', value: 'active' },
    {
      or: [
        { field: 'priority', operator: 'equals', value: 'high' },
        { field: 'priority', operator: 'equals', value: 'urgent' },
      ],
    },
  ],
} as const

const viewFilterApp = {
  name: 'view-filter-round-trip-app',
  tables: [
    {
      id: 1,
      name: 'tasks',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'status', type: 'single-line-text' as const },
        { id: 3, name: 'priority', type: 'single-line-text' as const },
      ],
      views: [
        { id: 'bare', name: 'Bare', filters: BARE_FILTER },
        { id: 'grouped-and', name: 'Grouped And', filters: GROUPED_AND_FILTER },
        { id: 'grouped-or', name: 'Grouped Or', filters: GROUPED_OR_FILTER },
        { id: 'nested', name: 'Nested', filters: NESTED_FILTER },
      ],
      permissions: { read: 'all' },
    },
  ],
} as const

test.describe('US-TABLES-VIEWS-FILTER-ROUND-TRIP: View filter round trip', () => {
  test(
    'APP-TABLES-VIEWS-011: a bare-condition filter is reported as declared, and the grouped arms still are',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: one table declaring the same filter three ways — bare, and, or
      await startServerWithSchema(viewFilterApp)

      // WHEN: a client reads the view it would build its filter UI from
      const response = await request.get('/api/tables/tasks/views/bare')
      expect(response.status()).toBe(200)
      const view = (await response.json()) as { filters?: unknown }

      // THEN: the endpoint reports the filter the config declares.
      expect(view.filters).toEqual(BARE_FILTER)

      // AND: stated again as the three parts, so an answer that keeps the shape but loses the
      // operator cannot pass. `toEqual` above would catch it; this says WHICH part is missing when
      // it fails.
      const bare = view.filters as { field?: string; operator?: string; value?: unknown }
      expect(bare.field).toBe('status')
      expect(bare.operator).toBe('equals')
      expect(bare.value).toBe('active')

      // AND: the two group arms are reported as declared too, never rewritten into some normalised
      // shape — a client reading `and` must keep reading `and`.
      const andView = await request.get('/api/tables/tasks/views/grouped-and')
      expect(andView.status()).toBe(200)
      expect(((await andView.json()) as { filters?: unknown }).filters).toEqual(GROUPED_AND_FILTER)

      const orView = await request.get('/api/tables/tasks/views/grouped-or')
      expect(orView.status()).toBe(200)
      expect(((await orView.json()) as { filters?: unknown }).filters).toEqual(GROUPED_OR_FILTER)
    }
  )

  test(
    'APP-TABLES-VIEWS-012: a nested group is reported as declared rather than failing at the route boundary',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: the nesting the filter schema recurses to support and the config
      // page documents — a group holding another group
      await startServerWithSchema(viewFilterApp)

      // WHEN: the client reads it
      const response = await request.get('/api/tables/tasks/views/nested')

      // THEN: it is a success, not a route-boundary failure. A nested `{ or: [...] }` element has
      // no `field`, so a response schema typing every element of `and` as a flat condition would
      // throw on it.
      expect(response.status()).toBe(200)

      // AND: the whole tree survives — both levels. Asserted as the declared
      // object so an answer that flattens the nest into a single `and` list, losing the `or`
      // grouping and therefore the meaning, cannot pass.
      const view = (await response.json()) as { filters?: unknown }
      expect(view.filters).toEqual(NESTED_FILTER)

      // AND: the inner group is still a group. Stated separately because
      // flattening changes which rows the view selects — `a AND (b OR c)` is not `a AND b AND c`.
      const nested = view.filters as { and?: readonly unknown[] }
      expect(nested.and).toHaveLength(2)
      expect(nested.and?.[1]).toEqual({
        or: [
          { field: 'priority', operator: 'equals', value: 'high' },
          { field: 'priority', operator: 'equals', value: 'urgent' },
        ],
      })
    }
  )

  test(
    'APP-TABLES-VIEWS-FILTER-ROUND-TRIP-REGRESSION: every filter arm the config accepts is reported back unchanged',
    { tag: ['@regression', '@domain:tables'] },
    async ({ request, startServerWithSchema }) => {
      await startServerWithSchema(viewFilterApp)

      await test.step('APP-TABLES-VIEWS-011: the bare arm round-trips, and the group arms are unchanged', async () => {
        const bare = await request.get('/api/tables/tasks/views/bare')
        expect(bare.status()).toBe(200)
        expect(((await bare.json()) as { filters?: unknown }).filters).toEqual(BARE_FILTER)

        const andView = await request.get('/api/tables/tasks/views/grouped-and')
        expect(((await andView.json()) as { filters?: unknown }).filters).toEqual(
          GROUPED_AND_FILTER
        )

        const orView = await request.get('/api/tables/tasks/views/grouped-or')
        expect(((await orView.json()) as { filters?: unknown }).filters).toEqual(GROUPED_OR_FILTER)
      })

      await test.step('APP-TABLES-VIEWS-012: the nested arm round-trips with its grouping intact', async () => {
        const nested = await request.get('/api/tables/tasks/views/nested')
        expect(nested.status()).toBe(200)
        expect(((await nested.json()) as { filters?: unknown }).filters).toEqual(NESTED_FILTER)
      })
    }
  )
})
