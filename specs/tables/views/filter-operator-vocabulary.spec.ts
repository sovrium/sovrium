/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the CONFIG filter operator vocabulary.
 *
 * Source story: docs/user-stories/as-developer/tables/views.md
 *   -> US-TABLES-VIEWS-FILTER-OPERATOR-VOCABULARY
 *
 */

/** The fifteen operators `generateSqlCondition` implements. */
const FILTER_OPERATORS = [
  'equals',
  'notEquals',
  'greaterThan',
  'lessThan',
  'greaterThanOrEqual',
  'lessThanOrEqual',
  'contains',
  'startsWith',
  'endsWith',
  'isNull',
  'isNotNull',
  'isEmpty',
  'isTrue',
  'isFalse',
  'in',
]

/** A one-table shape whose only variable is a view filter's `operator`. */
const viewFilterApp = (operator: string) => ({
  name: 'view-filter-vocabulary-app',
  tables: [
    {
      id: 1,
      name: 'orders',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const },
        { id: 2, name: 'amount', type: 'integer' as const },
      ],
      views: [
        {
          id: 1,
          name: 'large_orders',
          filters: { field: 'amount', operator, value: operator === 'in' ? [1, 2] : 100 },
        },
      ],
      permissions: { read: 'all' } as const,
    },
  ],
})

/** The same operator, declared on a ROLLUP's filters instead of a view's. */
const rollupFilterApp = (operator: string) => ({
  name: 'rollup-filter-vocabulary-app',
  tables: [
    {
      id: 1,
      name: 'customers',
      fields: [
        { id: 1, name: 'label', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'orders',
          type: 'relationship' as const,
          relatedTable: 'orders',
          relationType: 'one-to-many' as const,
        },
        {
          id: 3,
          name: 'large_order_total',
          type: 'rollup' as const,
          relationshipField: 'orders',
          relatedField: 'amount',
          aggregation: 'SUM',
          filters: { field: 'amount', operator, value: 100 },
        },
      ],
      permissions: { read: 'all' } as const,
    },
    {
      id: 2,
      name: 'orders',
      // `reference` is not used by any assertion here. It is declared because
      // the two apps in this file SHARE one database (one per test, not one per
      // boot), so both must agree on what a table called `orders` contains —
      // see the ORDERING note on -015. Without it, booting this app after
      // `viewFilterApp` reads as "drop `reference` from orders" and aborts at
      // schema init, long before any filter operator is decoded.
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const },
        { id: 2, name: 'amount', type: 'integer' as const },
        {
          id: 3,
          name: 'customer',
          type: 'relationship' as const,
          relatedTable: 'customers',
          relationType: 'many-to-one' as const,
        },
      ],
      permissions: { read: 'all' } as const,
    },
  ],
})

// ==========================================================================
// Filter operator vocabulary — an unrecognised operator is refused, never silently turned into
// equality.
// Sovrium has TWO filter vocabularies. The page/data-source one is `eq`, `neq`, `contains`, `gt`,
// `lt`, `gte`, `lte`, `in` (`pages/components/data-source.ts`); the table-view one is the fifteen
// operators `generateSqlCondition` implements: `equals` `notEquals` `greaterThan` `lessThan`
// `greaterThanOrEqual` `lessThanOrEqual` `contains` `startsWith` `endsWith` `isNull` `isNotNull`
// `isEmpty` `isTrue` `isFalse` `in`. An author who learned `gt` from a data-source filter and
// writes it in a view filter must be told so, not served an equality.
// The vocabulary is case-SENSITIVE, unlike the rollup aggregation one: nothing in this path folds
// case.
// The refusal binds to `ViewFilterConditionSchema`, which is shared by FOUR config surfaces: table
// `views[].filters` and the `filters` block of the `rollup`, `lookup` and `count` field types. All
// four compile through `generateSqlCondition` at DDL time — which is why -015 exists.
// `doesNotContain`, `isBefore`, `isAfter`, `isAnyOf`, `isNoneOf`, `between` and `starts with` /
// `ends with` belong to the filter-builder UI and operate on the LOADED PAGE: they never reach
// `generateSqlCondition`, so writing one in a CONFIG filter is refused by -014.
// Dialect-independent: the refusal happens at config decode, before any database is opened.
// ==========================================================================

// Two of these tests boot a server once per operator — eighteen SEQUENTIAL
// boots for the -014 control, twenty for the regression. That does not fit
// Playwright's 30s default. The budget is raised rather than the coverage trimmed, because the
// one-boot-per-operator sweep IS the control — sampling it is exactly what a refusal over-tightened
// onto the wrong vocabulary would survive.
test.describe.configure({ timeout: 180_000 })

test.describe('US-TABLES-VIEWS-FILTER-OPERATOR-VOCABULARY: Filter operator vocabulary', () => {
  test(
    'APP-TABLES-VIEWS-014: a view filter declaring an unrecognised operator is refused, and every supported one still decodes',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: a view filter borrowing the data-source vocabulary
      // THEN: it is refused. This is the sharp case — `gt` is a REAL operator
      // in `pages/components/data-source.ts`, so an author moving a filter
      // between the two surfaces writes it in good faith and silently gets
      // `amount = 100` instead of `amount > 100`.
      await expect(startServerWithSchema(viewFilterApp('gt'))).rejects.toThrow(/gt/)

      // AND: a typo of a supported operator is refused.
      await expect(startServerWithSchema(viewFilterApp('greaterThann'))).rejects.toThrow(
        /greaterThann/
      )

      // AND: so is a client-only operator. `isBefore` exists in the runtime
      // filter-builder UI but never reaches SQL generation, so a CONFIG filter refuses it — see the
      // scope note above this block.
      await expect(startServerWithSchema(viewFilterApp('isBefore'))).rejects.toThrow(/isBefore/)

      // AND: the empty string. Probed alongside the three named shapes because a refusal built only
      // from a near-miss heuristic would let the degenerate one through.
      await expect(startServerWithSchema(viewFilterApp(''))).rejects.toThrow(/operator/i)

      // AND: every supported operator still decodes — asserted one by one.
      // This is the control that stops the refusal over-tightening onto the
      // eight-term data-source vocabulary, which shares not one spelling with
      // this fifteen-term one.
      for (const operator of FILTER_OPERATORS) {
        await startServerWithSchema(viewFilterApp(operator))
      }
    }
  )

  test(
    'APP-TABLES-VIEWS-015: the same refusal covers the rollup, lookup and count filter blocks, not just table views',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: the unrecognised operator is declared on a ROLLUP's
      // `filters` rather than a view's
      // THEN: it is refused just the same. `rollup`, `lookup` and `count` all
      // import the very same `ViewFiltersSchema`, and all four surfaces
      // compile through `generateSqlCondition`, so one shared refusal covers them.
      await expect(startServerWithSchema(rollupFilterApp('gt'))).rejects.toThrow(/gt/)

      // AND: it names the field it came from, so an author with filters on
      // several fields knows which one to open.
      await expect(startServerWithSchema(rollupFilterApp('isBefore'))).rejects.toThrow(/amount/)

      // AND: this is a SHARED-schema guarantee, not a per-surface one. A refusal on the views path
      // alone would satisfy -014 and fail here.
      //
      // ORDERING IS LOAD-BEARING, for a reason that has nothing to do with this
      // feature. Every `startServerWithSchema` call in one test shares ONE
      // provisioned database, so the two apps in this file are applied to the
      // same schema in sequence and the second boot is read as an EDIT of the
      // first.
      //
      // Table identity is by NAME, not by id: a rename is applied only when the
      // old name has genuinely left the config and the new name did not already
      // exist (`rename-detection.ts`). So booting `rollupFilterApp` (customers,
      // orders) and THEN `viewFilterApp` (orders only) is not a rename at all —
      // `orders` is still declared, matches the existing `orders`, and the edit
      // reads as "drop the `customer` column", which aborts as a destructive
      // operation. The one-table shape therefore boots FIRST, where the same
      // matching makes the second boot purely ADDITIVE (add `customer`, create
      // `customers`).
      //
      // That additivity is also why `rollupFilterApp.orders` declares the
      // `reference` field no assertion uses: both apps must describe `orders`
      // the same way, or the shared database sees a column drop. Both configs still have to decode.
      await startServerWithSchema(viewFilterApp('greaterThan'))

      // AND: a supported operator on the same block still decodes — without this, an engine that
      // simply refused every rollup filter would pass the assertions above.
      await startServerWithSchema(rollupFilterApp('greaterThan'))
    }
  )

  test(
    'APP-TABLES-VIEWS-OPERATOR-VOCABULARY-REGRESSION: a config filter operator is a term from the vocabulary or it is refused by name, on every surface that shares the schema',
    { tag: ['@regression', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      await test.step('APP-TABLES-VIEWS-014: unrecognised view-filter operators are refused, supported ones decode', async () => {
        await expect(startServerWithSchema(viewFilterApp('gt'))).rejects.toThrow(/gt/)
        await expect(startServerWithSchema(viewFilterApp('greaterThann'))).rejects.toThrow(
          /greaterThann/
        )
        await expect(startServerWithSchema(viewFilterApp('isBefore'))).rejects.toThrow(/isBefore/)
        for (const operator of FILTER_OPERATORS) {
          await startServerWithSchema(viewFilterApp(operator))
        }
      })

      await test.step('APP-TABLES-VIEWS-015: the refusal covers the rollup/lookup/count filter blocks too', async () => {
        await expect(startServerWithSchema(rollupFilterApp('gt'))).rejects.toThrow(/gt/)
        await startServerWithSchema(rollupFilterApp('greaterThan'))
      })
    }
  )
})
