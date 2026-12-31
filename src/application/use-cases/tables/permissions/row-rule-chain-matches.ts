/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The rows a reader's lookup leaves admit: the related rows of a
 * `<relationship>.<column>` chain, and the rows whose many-to-many field holds
 * the value of a `contains` (read from the link table, on the ruled table or
 * one relationship away), or satisfies its `eq`, `neq` or `in`.
 *
 * A row rule may read one many-to-one relationship deep (see
 * `row-rule-chain-service.ts`). Each such leaf is answered here once per
 * request: the ids of the related rows whose column satisfies it, read with
 * the leaf's value bound as a parameter (S3). The evaluator then judges the
 * ruled row by its relationship alone — in the list's SQL and against a
 * fetched row alike — so every door gives the same answer.
 *
 * Every lookup decides access from another table, so each is read on the
 * primary beside a read replica: a person removed from a crew stops seeing
 * its rows at once, however far behind a replica is.
 *
 * Every failure fails CLOSED: a leaf whose chain cannot be followed, whose
 * value does not resolve for this reader, or whose lookup faults gets no entry,
 * and a leaf with no entry admits no row. A fault is logged; it is never a 500.
 */

import { Effect } from 'effect'
import {
  DataSourceRepository,
  type DataSourceDatabaseError,
} from '@/application/ports/repositories/tables/data-source-repository'
import {
  resolvePredicateValue,
  type CurrentUserContext,
  type ReaderFacts,
} from '@/domain/models/app/tables/row-level-evaluator-service'
import {
  chainLeafKey,
  isRowRuleChain,
  lookupLeavesOf,
  parseRowRuleChain,
  resolveRowRuleChain,
} from '@/domain/models/app/tables/row-rule-chain-service'
import { withHeldFields } from '@/domain/models/app/tables/row-rule-held-fields-service'
import { withStoredLinksConditions } from '@/domain/models/app/tables/stored-links-filter-service'
import {
  isUserListField,
  withListMembershipConditions,
} from '@/domain/models/app/tables/user-list-field-service'
import { logError } from '@/infrastructure/logging'
import { fieldLinkTable } from '../many-to-many-fields'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { DataFilter } from '@/domain/models/app/pages/components/data-source'
import type { NamedParents } from '@/domain/models/app/tables/business-rule-parents-service'
import type {
  RowLevelPermissions,
  RowLevelPredicate,
  RowLevelWhen,
} from '@/domain/models/app/tables/permissions'
import type { RuledApp } from '@/domain/models/app/tables/plain-comparison-service'

/** The fields of a table, as far as a chain reads them. */
type ScopeTable = Parameters<typeof resolveRowRuleChain>[0]

/** The ruled table and every table of the app: what a chain is followed through. */
export interface RowRuleScope {
  readonly table: ScopeTable
  readonly tables: ReadonlyArray<ScopeTable>
  readonly auth?: RuledApp['auth']
}

/** A scope whose writes name every related row that matters, by relationship: only those are read. */
interface LookupScope extends RowRuleScope {
  readonly among?: NamedParents | undefined
}

/**
 * The scope a door judges a table's rules in, or `undefined` when it holds no
 * table or not a full declaration (a rule chain then admits no row).
 */
export const rowRuleScopeOf = (
  table: object | undefined,
  app:
    | { readonly tables?: ReadonlyArray<object> | undefined; readonly auth?: RuledApp['auth'] }
    | undefined
): RowRuleScope | undefined =>
  table !== undefined && 'name' in table && 'fields' in table && Array.isArray(table.fields)
    ? {
        table: table as ScopeTable,
        tables: (app?.tables ?? []) as ReadonlyArray<ScopeTable>,
        auth: app?.auth,
      }
    : undefined

/** The declaration of one table of the scope. */
const tableNamed = (scope: RowRuleScope, name: string): ScopeTable | undefined =>
  [scope.table, ...scope.tables].find((table) => table.name === name)

/** The table and column a lookup leaf reads: the related table of a chain, or the ruled table. */
const holderOf = (
  leaf: RowLevelPredicate,
  scope: RowRuleScope
): { readonly table: string; readonly column: string } | undefined => {
  if (!isRowRuleChain(leaf.field)) return { table: scope.table.name, column: leaf.field }
  const chain = resolveRowRuleChain(scope.table, scope.tables, leaf.field)
  return 'refusal' in chain ? undefined : { table: chain.relatedTable, column: chain.column }
}

/**
 * The ids of the rows of `holder.table` whose `holder.column` holds one of
 * `value` — a `contains` leaf's membership test: a many-to-many relationship
 * read from its link table, or a `user` field with `allowMultiple` read from
 * its own list column. `undefined` for any other field, so the leaf admits no
 * row.
 */
const membershipIds = (
  holder: { readonly table: string; readonly column: string },
  value: NonNullable<ReturnType<typeof resolvePredicateValue>>,
  scope: RowRuleScope
): Effect.Effect<
  readonly unknown[] | undefined,
  DataSourceDatabaseError,
  DataSourceRepository | OrganizationBoundary
> =>
  Effect.gen(function* () {
    const field = tableNamed(scope, holder.table)?.fields.find(
      (candidate) => candidate.name === holder.column
    )
    const values: readonly unknown[] = Array.isArray(value) ? value : [value]
    const repo = yield* DataSourceRepository
    if (isUserListField(field)) {
      return yield* repo.fetchUserListHolders({
        table: holder.table,
        column: holder.column,
        userIds: values.map(String),
      })
    }
    if (field?.relationType !== 'many-to-many' || field.relatedTable === undefined) {
      return undefined
    }
    return yield* repo.fetchManyToManyHolders({
      table: holder.table,
      relatedTable: field.relatedTable,
      linkTable: fieldLinkTable([scope.table, ...scope.tables], holder.table, {
        name: holder.column,
        relatedTable: field.relatedTable,
      }),
      relatedIds: values.map(String),
    })
  })

/**
 * The ids of the rows of `holder.table` whose column satisfies a leaf: the
 * related rows of a chain, or the ruled rows of a many-to-many comparison. A
 * column holding several values is compared by the values it holds, its links
 * as stored. Related rows are looked for among the named ones when the caller
 * knows them.
 */
const columnIds = (
  leaf: RowLevelPredicate,
  holder: { readonly table: string; readonly column: string },
  value: NonNullable<ReturnType<typeof resolvePredicateValue>>,
  scope: LookupScope
): Effect.Effect<
  readonly unknown[],
  DataSourceDatabaseError,
  DataSourceRepository | OrganizationBoundary
> =>
  Effect.gen(function* () {
    const among = scope.among?.get(parseRowRuleChain(leaf.field)?.relation ?? '')
    if (among?.size === 0) return []
    const written = {
      field: holder.column,
      operator: leaf.operator,
      value: leaf.operator === 'in' && !Array.isArray(value) ? [value] : value,
    } as DataFilter
    const table = tableNamed(scope, holder.table)
    const filter =
      table === undefined
        ? written
        : withListMembershipConditions(withStoredLinksConditions(written, table), table.fields)
    const repo = yield* DataSourceRepository
    const rows = yield* repo.fetchRecords(holder.table, {
      fields: ['id'],
      filter: [
        ...(among === undefined
          ? []
          : [{ field: 'id', operator: 'in', value: [...among] } as DataFilter]),
        filter,
      ],
      decidesAccess: true,
    })
    return rows.map((row) => row['id'])
  })

/** The ids one lookup leaf admits, or `undefined` when it admits none knowably. */
const admittedIds = (
  leaf: RowLevelPredicate,
  ctx: CurrentUserContext,
  scope: LookupScope
): Effect.Effect<
  readonly unknown[] | undefined,
  never,
  DataSourceRepository | OrganizationBoundary
> =>
  Effect.gen(function* () {
    const holder = holderOf(leaf, scope)
    const value = resolvePredicateValue(leaf.value, ctx)
    if (holder === undefined || value === undefined) return undefined
    const lookup =
      leaf.operator === 'contains'
        ? membershipIds(holder, value, scope)
        : columnIds(leaf, holder, value, scope)
    return yield* lookup.pipe(
      Effect.tapCause((cause) =>
        Effect.sync(() =>
          logError('[PERMISSIONS] Row rule lookup failed; the rule admits no row', cause, {
            field: leaf.field,
          })
        )
      ),
      // effect-swallow: failing closed — a leaf with no entry admits no row, so a fault can only NARROW what is read.
      Effect.orElseSucceed(() => undefined)
    )
  })

/** The `when` of each of a table's four row rules, in a fixed order. */
const ruleWhens = (rlp: RowLevelPermissions | undefined) =>
  rlp === undefined ? [] : [rlp.read?.when, rlp.write?.when, rlp.create?.when, rlp.delete?.when]

/**
 * `ctx` knowing which fields of the ruled table hold several values or are
 * worked out, with the rows each lookup leaf of `whens` admits — a table's row
 * rules, or its business rules (`ruleWhensOf`). Without a `scope` neither is
 * known, and a rule comparing a field admits no row. With `among`, only the
 * related rows it names are read: those a write's rules are judged on, never the
 * whole related table.
 */
export const withWhenMatches = (
  ctx: ReaderFacts,
  whens: ReadonlyArray<RowLevelWhen | undefined>,
  scope: RowRuleScope | undefined,
  among?: NamedParents
): Effect.Effect<CurrentUserContext, never, DataSourceRepository | OrganizationBoundary> =>
  Effect.gen(function* () {
    const known = withHeldFields(ctx, scope?.table, scope)
    if (scope === undefined) return known
    const leaves = whens.flatMap((when) => lookupLeavesOf(when, scope.table))
    if (leaves.length === 0) return known
    const unique = [...new Map(leaves.map((leaf) => [chainLeafKey(leaf), leaf])).values()]
    const entries = yield* Effect.forEach(unique, (leaf) =>
      admittedIds(leaf, known, { ...scope, among }).pipe(
        Effect.map((ids) => [chainLeafKey(leaf), ids] as const)
      )
    )
    const answered = entries.filter(
      (entry): entry is readonly [string, readonly unknown[]] => entry[1] !== undefined
    )
    return { ...known, chainMatches: new Map([...(ctx.chainMatches ?? []), ...answered]) }
  }).pipe(Effect.withSpan('tables.load-lookup-leaf-matches'))

/**
 * {@link withWhenMatches} for the four row rules of a table.
 */
export const withChainMatches = (
  ctx: ReaderFacts,
  rlp: RowLevelPermissions | undefined,
  scope: RowRuleScope | undefined
): Effect.Effect<CurrentUserContext, never, DataSourceRepository | OrganizationBoundary> =>
  withWhenMatches(ctx, ruleWhens(rlp), scope).pipe(
    Effect.withSpan('tables.load-row-rule-chain-matches')
  )
