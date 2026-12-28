/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Read the choices a hosted form's fields take from tables, for one render.
 *
 * The rows are read with the FORM's authority: no read-access plan is run for
 * the visitor, because a public form's visitor may read no table at all, and
 * that is the case this exists for. The exposure is bounded where it can be
 * checked once — at load (`form-option-source-validation.ts`) — and here the
 * read projects only the two named columns. A row-level read rule is narrower
 * and is the visitor's: it says which rows each reader may see, and a choice is
 * a row, so the source offers only the rows the rule shows this visitor —
 * signed in or not, as the records API answers her.
 *
 * A filter's `$currentUser.<id|email|role>` reference is resolved against the
 * signed-in visitor. Any reference that cannot be resolved (nobody signed in,
 * an assignment scope, a route segment a form URL does not have) makes that
 * ONE source offer no choices — fail closed, never the unfiltered list.
 *
 * A field bound to a `user` column offers the app's accounts, named by their
 * label, to a SIGNED-IN visitor only — a public form does not publish the
 * account directory; in an app serving several organisations, those of the one
 * she works in. The directory is read once per render, bounded, whatever the
 * number of user fields.
 */

import { Effect } from 'effect'
import {
  AuthRepository,
  type AuthDatabaseError,
} from '@/application/ports/repositories/auth/auth-repository'
import {
  DataSourceRepository,
  type DataSourceDatabaseError,
} from '@/application/ports/repositories/tables/data-source-repository'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { readDrawnSlots } from '@/application/use-cases/forms/booking-slots-program'
import {
  loadCurrentUserContext,
  rowRuleScopeOf,
} from '@/application/use-cases/tables/permissions/row-level-enforcement'
import { servesMountedOperator } from '@/domain/models/app/auth/anonymous-grant-service'
import { GUEST_USER_ID } from '@/domain/models/app/auth/guest-session'
import { isAdminEquivalent } from '@/domain/models/app/auth/roles'
import {
  accountChoiceReads,
  accountChoiceSets,
  collectFormOptionSources,
  collectFormUserColumnRoles,
  collectFormUserColumns,
  MAX_ACCOUNT_CHOICES,
  mergeAccountChoices,
  optionSourceQuery,
  rowsToOptions,
  sourceValueField,
  type FormOptionItem,
  type FormOptionSets,
  type FormOptionSourcePlan,
  type OptionSourceQuery,
} from '@/domain/models/app/forms/form-option-source-service'
import {
  classifyCurrentUserValue,
  resolveCurrentUserOperand,
  type CurrentUserFacts,
} from '@/domain/models/app/pages/current-user-ref'
import {
  readerRowRule,
  type RowRuleReader,
} from '@/domain/models/app/tables/reader-row-rule-service'
import { rowReadClauseOf } from '@/domain/models/app/tables/row-level-rule-projection-service'
import { findTableByName } from '@/domain/models/app/tables/table-lookup-service'
import { readFilterOf } from '@/domain/models/app/tables/user-list-field-service'
import { serverNow } from '@/domain/models/process-env/dev-clock'
import { keysTheSelectionHolds } from './form-link-selection'
import type {
  BookingDatabaseError,
  BookingRepository,
} from '@/application/ports/repositories/forms/booking-repository'
import type {
  TableReadError,
  TableRepository,
} from '@/application/ports/repositories/tables/table-repository'
import type { BusyTimesCache } from '@/application/ports/services/busy-times-cache'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { OutboundHttp } from '@/application/ports/services/outbound-http'
import type { App, Table } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'
import type { SelectOptionSource } from '@/domain/models/app/table-option-source'

/** What a form render knows about the visitor, keyed like `$currentUser.<name>`. */
export type FormOptionVisitor = Readonly<Record<string, unknown>>

export interface ResolveFormOptionSourcesInput {
  readonly app: App
  readonly form: Form
  /** The signed-in visitor (`id`, and `email` / `role` when known); absent for anyone else. */
  readonly visitor?: FormOptionVisitor | undefined
}

type Filter = NonNullable<SelectOptionSource['filter']>[number]

/**
 * The visitor as every reader of a rule or a filter reads her — her id, role,
 * email, whether her role is the app's top one, which reads every row as the
 * built-in `admin` does, and her account values (`auth.attributes`, read as
 * `$currentUser.attributes.<name>`) — or `undefined` for anyone not signed in. The ONE
 * reader a form's choices, its row-level read and its submission checks resolve
 * a `$currentUser` reference against, the shape a page resolves one against.
 */
export const visitorReaderOf = (
  visitor: FormOptionVisitor | undefined,
  app: App
): CurrentUserFacts | undefined => {
  const id = visitor?.['id']
  if (typeof id !== 'string') return undefined
  const email = visitor?.['email']
  const role = typeof visitor?.['role'] === 'string' ? visitor['role'] : ''
  const attributes = visitor?.['attributes']
  return {
    userId: id,
    role,
    isUnrestricted: isAdminEquivalent(role, app),
    ...(typeof email === 'string' ? { email } : {}),
    ...(typeof attributes === 'object' && attributes !== null
      ? { attributes: attributes as Readonly<Record<string, unknown>> }
      : {}),
  }
}

/**
 * A filter value with every reference made the reader's own, by the resolver
 * every rule and filter shares ({@link resolveCurrentUserOperand}): a list entry
 * by entry. `undefined` when a reference cannot be resolved for her — nobody
 * signed in, a value she does not have, an assignment scope, a spelling the
 * engine does not know — so the filter offers nothing.
 */
export const visitorFilterValue = (
  value: unknown,
  reader: CurrentUserFacts | undefined
): unknown => {
  const resolved = resolveCurrentUserOperand(value, reader)
  if (resolved.kind === 'literal') return value
  return resolved.kind === 'resolved' ? resolved.value : undefined
}

/**
 * Substitute ONE filter value, or `undefined` when it holds a reference this
 * render cannot resolve.
 */
const resolveFilterValue = (
  value: Filter['value'],
  reader: CurrentUserFacts | undefined
): Filter['value'] | undefined => {
  // Another kind of reference (a route parameter) is not this render's to resolve.
  const isOtherReference =
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    classifyCurrentUserValue(value).kind === 'literal'
  if (isOtherReference) return undefined
  return visitorFilterValue(value, reader) as Filter['value'] | undefined
}

/** The source with every reference substituted, or `undefined` when one cannot be. */
export const resolveSourceFilter = (
  source: SelectOptionSource,
  reader: CurrentUserFacts | undefined
): SelectOptionSource | undefined => {
  if (source.filter === undefined || source.filter.length === 0) return source
  const filter = source.filter.map((entry) => ({
    ...entry,
    value: resolveFilterValue(entry.value, reader),
  }))
  if (filter.some((entry) => entry.value === undefined)) return undefined
  return { ...source, filter: filter as SelectOptionSource['filter'] }
}

/**
 * The context the table's rule judges the visitor by — her assignments, and
 * the ids each `contains` or relationship leaf admits, read once for the
 * source (`loadCurrentUserContext`); the signed-out context for anyone not
 * signed in. A lookup that faults is logged there and admits no row.
 */
const loadRowRuleContext = (app: App, table: Table, reader: RowRuleReader | undefined) =>
  loadCurrentUserContext(
    reader === undefined
      ? { userId: GUEST_USER_ID, role: GUEST_USER_ID, isUnrestricted: false }
      : {
          userId: reader.userId,
          role: reader.role,
          isUnrestricted: reader.isUnrestricted === true,
          ...(reader.email === undefined ? {} : { email: reader.email }),
        },
    table.rowLevelPermissions,
    rowRuleScopeOf(table, app.tables)
  )

/**
 * The rows of ONE choice source the visitor may be offered: the form's own
 * authority over the table, under the table's row-level read rule for the
 * visitor — signed in or not (`readerRowRule`, the rule every server-side
 * read of rows answers), asked of the database with the records list's own
 * projection (`rowReadClauseOf`), so a source reads its limit of the rows the
 * rule admits her and no other.
 *
 * This is the ONE gated read of a form's choices: the choice list draws from
 * it, and a submitted link is judged by it (`submit-form-offered-links.ts`),
 * so a row the rule withholds is neither offered nor accepted.
 */
export const readAdmittedSourceRows = (
  app: App,
  query: OptionSourceQuery,
  visitor: FormOptionVisitor | undefined
) =>
  Effect.gen(function* () {
    const repo = yield* DataSourceRepository
    const declared = findTableByName(app.tables, query.table)
    // With no `auth` block the visitor has no session and the rule is judged
    // for her as for anyone; only the mounted console reads every row.
    const table = servesMountedOperator(app) ? undefined : declared
    const reader = visitorReaderOf(visitor, app)
    const rule = readerRowRule(table, reader)
    // Compiled as on a page's own read (`readFilterOf`).
    const filter = readFilterOf(query.options.filter, declared?.fields)
    const options = { ...query.options, filter }
    if (table === undefined || rule.kind === 'all') {
      return yield* repo.fetchRecords(query.table, options)
    }
    if (rule.kind === 'none') return []
    // The rule is asked of the database, projected as the records list projects it.
    const context = yield* loadRowRuleContext(app, table, reader)
    const clause = rowReadClauseOf(table.rowLevelPermissions, context)
    if (clause.kind === 'no-row') return []
    const ruled = clause.kind === 'clause' ? { rowRule: clause.node } : {}
    return yield* repo.fetchRecords(query.table, { ...options, ...ruled })
  }).pipe(
    Effect.withSpan('forms.read-admitted-source-rows', { attributes: { table: query.table } })
  )

/**
 * The rows a link question offers: those its option source read that the
 * column's selection also holds, in the selection view's order. A question on
 * a column without a selection keeps every row, in the option source's order.
 */
const rowsTheSelectionHolds = (
  input: { readonly app: App; readonly form: Form; readonly plan: FormOptionSourcePlan },
  rows: readonly Readonly<Record<string, unknown>>[],
  source: SelectOptionSource,
  visitor: FormOptionVisitor | undefined
) =>
  Effect.gen(function* () {
    const { app, form, plan } = input
    const tableName = form.submitTo.table
    if (tableName === undefined) return rows
    const valueField = sourceValueField(source)
    const byKey = new Map(rows.map((row) => [String(row[valueField]), row] as const))
    const held = yield* keysTheSelectionHolds({
      ...{ app, tableName, column: plan.field, visitor },
      keys: [...byKey.keys()],
    })
    if (held === undefined) return rows
    return held.flatMap((key) => {
      const row = byKey.get(key)
      return row === undefined ? [] : [row]
    })
  })

/** Read ONE plan's rows and project them into choices. */
const readPlan = (
  input: { readonly app: App; readonly form: Form; readonly plan: FormOptionSourcePlan },
  visitor: FormOptionVisitor | undefined
) =>
  Effect.gen(function* () {
    const { app, plan } = input
    const source = resolveSourceFilter(plan.source, visitorReaderOf(visitor, app))
    if (source === undefined) return [plan.field, [] as readonly FormOptionItem[]] as const
    const read = yield* readAdmittedSourceRows(app, optionSourceQuery(source), visitor)
    const rows = yield* rowsTheSelectionHolds(input, read, source, visitor)
    return [plan.field, rowsToOptions(rows, source)] as const
  })

/**
 * The accounts each `user` field of `form` offers: none to an anonymous
 * visitor, and no read at all when the form has no such field.
 */
const readAccountChoices = (input: ResolveFormOptionSourcesInput) =>
  Effect.gen(function* () {
    const columns = collectFormUserColumns(input.form, input.app.tables ?? [])
    if (columns.length === 0 || typeof input.visitor?.['id'] !== 'string') {
      return {} as FormOptionSets
    }
    const roles = collectFormUserColumnRoles(input.form, input.app.tables ?? [])
    const auth = yield* AuthRepository
    const reads = yield* Effect.forEach(accountChoiceReads(columns, roles), (candidates) =>
      auth.listAccountChoices(MAX_ACCOUNT_CHOICES, candidates)
    )
    return accountChoiceSets(
      columns,
      mergeAccountChoices(reads).map(({ id, label, role }) => ({ value: id, label, role })),
      roles
    )
  })

/**
 * Resolve every table-backed field of `input.form` into its choices, keyed by
 * the field's submit identifier. A form whose choices are all written in the
 * config gets an empty map and runs no query.
 */
export const resolveFormOptionSources = (
  input: ResolveFormOptionSourcesInput
): Effect.Effect<
  FormOptionSets,
  DataSourceDatabaseError | AuthDatabaseError | TableReadError | BookingDatabaseError,
  | DataSourceRepository
  | AuthRepository
  | TableRepository
  | BookingRepository
  | BusyTimesCache
  | OutboundHttp
  | OrganizationBoundary
> =>
  Effect.gen(function* () {
    const plans = collectFormOptionSources(input.form, input.app.tables ?? [])
    const entries = yield* Effect.forEach(plans, (plan) =>
      readPlan({ app: input.app, form: input.form, plan }, input.visitor)
    )
    const accounts = yield* readAccountChoices(input)
    // An appointment question's next free slots: the radio buttons drawn without script.
    const now = serverNow(yield* ProcessEnv).getTime()
    const slots = yield* readDrawnSlots(input.form, now, input.app.env)
    return {
      ...(Object.fromEntries(entries) as FormOptionSets),
      ...accounts,
      ...slots,
    } as FormOptionSets
  }).pipe(
    Effect.withSpan('forms.resolve-form-option-sources', {
      attributes: { form: input.form.name },
    })
  )
