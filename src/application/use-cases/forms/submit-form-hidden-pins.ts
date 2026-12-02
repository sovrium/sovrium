/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A hidden link or account accepts only what the server would have put in it.
 *
 * A form field hidden in the form's own declaration and bound to a
 * `relationship` or `user` column is filled by the server — from the form's
 * own starting value, or from a page that embeds the form with an
 * `inlinePrefill` — and posted back like any other input. The submission
 * re-derives, for this submitter and at this moment, every value the server
 * could have rendered there, and refuses anything else with the answer a row
 * or an account that does not exist gets, before anything is written.
 *
 * The accepted values of one pinned field are the union of:
 *
 *  - the field's own `defaultValue`, and the form's own starting value — a
 *    literal is itself, `$user.<prop>` the submitter's own (nothing when nobody
 *    is signed in);
 *  - each page embedding the form with an `inlinePrefill` naming the field, when
 *    the page's `access` admits the submitter: a literal or `$user.<prop>` as
 *    above; `$parent.<col>` / `$record.<col>` any value that column holds on a
 *    record the page would read FOR THIS SUBMITTER — the table's read grant with
 *    their groups and `user_access` roles, its row-level read rule (for someone
 *    not signed in, the rule as it reads for a visitor: one naming the
 *    signed-in person admits nothing), live rows only, the column readable by
 *    them, and the page's own `filter` (a `collection`'s, or a single-record
 *    binding's); `$query.<name>` any value, since the visitor writes the URL;
 *  - an empty value, which files the record under nothing.
 *
 * The same machinery holds a hidden scalar field with a default
 * (`submit-form-hidden-defaults.ts`), which stores its default for a value
 * outside the set instead of refusing it.
 *
 * Which fields are pinned, and from which sources, is read off the
 * configuration (`pinnedFieldsOf`, `formEmbeddingPrefills`); a field whose form-level starting value
 * reads the query string is not pinned. A key a literal or `$user` source
 * accounts for costs no read; any other key costs one existence query per
 * record source — `column = key` under the submitter's read clause, at most one
 * row back — so the number of reads follows the submission. Each read is as
 * fast as the column's lookup: on a column with no index it scans the table.
 * The check stops at the first key no source holds, and reads nothing at all
 * when the submission leaves the pinned fields empty.
 */

import { Effect, Option } from 'effect'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import {
  buildGuestSession,
  buildSyntheticSession,
} from '@/application/use-cases/automations/build-guest-session'
import { callerReadScope } from '@/application/use-cases/tables/permissions/caller-read-authority'
import { loadCallerIdentity } from '@/application/use-cases/tables/permissions/caller-write-authority'
import {
  loadCurrentUserContext,
  rowRuleScopeOf,
} from '@/application/use-cases/tables/permissions/row-level-enforcement'
import { GUEST_USER_ID } from '@/domain/models/app/auth/guest-session'
import { SIGNED_OUT_VISITOR_ROLE } from '@/domain/models/app/auth/permission-evaluation'
import {
  classifyPinSource,
  pinnedFieldsOf,
  type PinSource,
} from '@/domain/models/app/forms/hidden-link-pin-service'
import { formEmbeddingPrefills } from '@/domain/models/app/pages/form-embedding-service'
import { checkPageAccess } from '@/domain/models/app/pages/page-access-check'
import {
  admitsNothing,
  buildReadAccessPlan,
  CANONICAL_READ_POLICY,
  readPrincipalFromSession,
} from '@/domain/models/app/tables/read-access-plan-service'
import { findTableByName } from '@/domain/models/app/tables/table-lookup-service'
import {
  translatableFieldNamesOf,
  translatedCondition,
} from '@/domain/models/app/tables/translatable-query-service'
import { visitorReaderOf, type FormOptionVisitor } from './resolve-form-option-sources'
import { submittedKeysOf } from './submit-form-offered-links'
import { recordSourceOf, type PageRecordSource } from './submit-form-pin-sources'
import type { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import type { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import type {
  TableReadError,
  QueryFilterNode,
} from '@/application/ports/repositories/tables/table-repository'
import type { App, Table } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Form } from '@/domain/models/app/forms'
import type { Page } from '@/domain/models/app/pages'

export type HiddenPinRequirements = AuthRepository | DataSourceRepository | TableRepository
type Requirements = HiddenPinRequirements

/** One pinned field, with every source that could have filled it. */
export interface HiddenPin {
  /** The key the submission carries the field under. */
  readonly column: string
  /** The form's own sources: its starting value, and the field's default. */
  readonly formSources: readonly PinSource[]
  /** Each page that embeds the form with an `inlinePrefill` naming the field. */
  readonly embeddings: readonly { readonly page: Page; readonly source: PinSource }[]
}

/** The pages embedding `formName` whose `inlinePrefill` names `key`, each with its source. */
export const embeddingsOf = (
  app: App,
  formName: string,
  key: string,
  classify: (value: unknown) => PinSource
): HiddenPin['embeddings'] =>
  (app.pages ?? []).flatMap((page) =>
    formEmbeddingPrefills(app, page, formName)
      .filter((prefill) => key in prefill)
      .map((prefill) => ({ page, source: classify(prefill[key]) }))
  )

/** The pinned fields of `form`, each joined to the pages that fill it. */
const hiddenPinsOf = (app: App, form: Form): readonly HiddenPin[] =>
  pinnedFieldsOf(app, form).map(({ column, formSource, defaultSource }) => ({
    column,
    formSources: [formSource, defaultSource],
    embeddings: embeddingsOf(app, form.name, column, classifyPinSource),
  }))

/** Who is submitting: their visitor facts, and — when signed in — their access session. */
export interface Submitter {
  readonly visitor: FormOptionVisitor | undefined
  readonly userId: string | undefined
  /** The session a page's `access` is judged against; absent for anyone not signed in. */
  readonly session: SessionInfo | undefined
}

/** The values a literal or `$user` source holds for this submitter; a record source is read separately. */
const directValues = (source: PinSource, submitter: Submitter): readonly string[] => {
  if (source.kind === 'literal') return source.values
  if (source.kind !== 'user') return []
  const value = submitter.visitor?.[source.prop]
  return typeof value === 'string' || typeof value === 'number' ? [String(value)] : []
}

/**
 * The read gate a page applies to `tableName` for this submitter, as a filter
 * clause and a column test — or `undefined` when it reads them nothing. A
 * signed-in submitter meets the records API's gates (`callerReadScope`); anyone
 * else reads only a table open to everyone, under its row-level rule as it reads
 * for a visitor — a rule naming the signed-in person admits nothing.
 */
const pageReadGate = (
  app: App,
  tableName: string,
  submitter: Submitter
): Effect.Effect<
  | { readonly clause: QueryFilterNode | undefined; readonly readsColumn: (c: string) => boolean }
  | undefined,
  never,
  Requirements
> =>
  Effect.gen(function* () {
    if (submitter.userId !== undefined) {
      const scope = yield* callerReadScope(app, buildSyntheticSession(submitter.userId), tableName)
      if (scope === undefined || scope.clause === 'nothing') return undefined
      return { clause: scope.clause, readsColumn: scope.readsColumn }
    }
    const table = findTableByName(app.tables, tableName)
    const visitor = { userId: GUEST_USER_ID, role: SIGNED_OUT_VISITOR_ROLE, isUnrestricted: false }
    const scope = rowRuleScopeOf(table, app.tables)
    const rowContext = yield* loadCurrentUserContext(visitor, table?.rowLevelPermissions, scope)
    const plan = buildReadAccessPlan({
      app,
      table,
      principal: readPrincipalFromSession(undefined),
      policy: CANONICAL_READ_POLICY,
      rowContext,
    })
    const { rowPredicate } = plan
    if (!plan.allowed || admitsNothing(rowPredicate) || rowPredicate === 'bypass') return undefined
    return {
      clause: rowPredicate === 'none' ? undefined : (rowPredicate as QueryFilterNode),
      readsColumn: (column) => !plan.restrictedColumns.has(column),
    }
  })

/** Whether `page`'s `access` admits the submitter. */
const pageAdmits = (app: App, page: Page, submitter: Submitter): boolean =>
  checkPageAccess(page.access, app, submitter.session).allowed

/** The distinct `(table, column, page clause)` records the admitting embeddings of `pin` read from. */
const recordReads = (
  app: App,
  pin: HiddenPin,
  submitter: Submitter
): readonly (PageRecordSource & { readonly column: string })[] => {
  const reads = pin.embeddings.flatMap(({ page, source }) => {
    if (source.kind !== 'record' || !pageAdmits(app, page, submitter)) return []
    const recordSource = recordSourceOf(page, visitorReaderOf(submitter.visitor, app))
    return recordSource === undefined ? [] : [{ ...recordSource, column: source.column }]
  })
  const keyOf = (read: Readonly<(typeof reads)[number]>): string =>
    JSON.stringify([read.tableName, read.column, read.pageClause ?? null])
  return [...new Map(reads.map((read) => [keyOf(read), read])).values()]
}

/**
 * One record source of a pinned field that this submitter may read: a column of
 * a table, under their read clause and the page's own clause.
 */
interface RecordRead {
  readonly tableName: string
  readonly column: string
  readonly clause: QueryFilterNode | undefined
  readonly pageClause: QueryFilterNode | undefined
}

/** The record sources of `pin` whose table and column this submitter may read. */
const readableRecordReads = (
  app: App,
  pin: HiddenPin,
  submitter: Submitter
): Effect.Effect<readonly RecordRead[], never, Requirements> =>
  Effect.forEach(recordReads(app, pin, submitter), ({ tableName, column, pageClause }) =>
    pageReadGate(app, tableName, submitter).pipe(
      Effect.map((gate): readonly RecordRead[] =>
        gate === undefined || (column !== 'id' && !gate.readsColumn(column))
          ? []
          : [{ tableName, column, clause: gate.clause, pageClause }]
      )
    )
  ).pipe(Effect.map((reads) => reads.flat()))

/**
 * Whether a live record behind `read` holds `key` in its column — one existence
 * query, `column = key` under the submitter's read clause AND the page's own
 * clause, at most one row back.
 */
const recordHolds = (
  app: App,
  read: RecordRead,
  key: string
): Effect.Effect<boolean, TableReadError, TableRepository> =>
  Effect.gen(function* () {
    const primaryKey = findTableByName(app.tables, read.tableName)?.primaryKey
    const rows = yield* (yield* TableRepository).listRecords({
      session: buildGuestSession(),
      tableName: read.tableName,
      app,
      filter: {
        and: [
          holdsKeyCondition(app, read, key),
          ...(read.clause === undefined ? [] : [read.clause]),
          ...(read.pageClause === undefined ? [] : [read.pageClause]),
        ],
      },
      columns: [read.column],
      limit: 1,
      ...(primaryKey === undefined ? {} : { primaryKey }),
    })
    return rows.some((row) => heldKeysOf(row[read.column]).includes(key))
  })

/**
 * The condition a record holding `key` in `read.column` meets. A translatable
 * column holds one text per language, and a page renders the one of its own
 * language: any language's text is a value it could have rendered.
 */
const holdsKeyCondition = (app: App, read: RecordRead, key: string): QueryFilterNode => {
  const plain = { field: read.column, operator: 'in', value: [key] }
  if (!translatableFieldNamesOf(app, read.tableName).has(read.column)) return plain
  const languages = (app.languages?.supported ?? []).map(({ code }) => code)
  return {
    or: languages.map((language) =>
      translatedCondition(read.column, { operator: 'in', value: [key] }, language)
    ),
  }
}

/** The keys a stored value holds: every language's text of a translatable map. */
const heldKeysOf = (value: unknown): readonly string[] =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? Object.values(value).flatMap(submittedKeysOf)
    : submittedKeysOf(value)

/**
 * Whether every key submitted for `pin` is one the server could have rendered
 * there for this submitter. Stops at the first key no source holds.
 */
export const holdsOnlyRenderedValues = (input: {
  readonly app: App
  readonly pin: HiddenPin
  readonly keys: readonly string[]
  readonly submitter: Submitter
}): Effect.Effect<boolean, TableReadError, Requirements> =>
  Effect.gen(function* () {
    const { app, pin, keys, submitter } = input
    const sources = [
      ...pin.formSources,
      ...pin.embeddings
        .filter(({ page }) => pageAdmits(app, page, submitter))
        .map(({ source }) => source),
    ]
    // A query parameter is the visitor's to write: any value is one a page rendered.
    if (sources.some((source) => source.kind === 'query')) return true
    const direct = new Set(sources.flatMap((source) => directValues(source, submitter)))
    const pending = [...new Set(keys)].filter((key) => !direct.has(key))
    if (pending.length === 0) return true
    const reads = yield* readableRecordReads(app, pin, submitter)
    if (reads.length === 0) return false
    const unheld = yield* Effect.findFirst(pending, (key) =>
      Effect.findFirst(reads, (read) => recordHolds(app, read, key)).pipe(Effect.map(Option.isNone))
    )
    return Option.isNone(unheld)
  }).pipe(Effect.withSpan('forms.holds-only-rendered-values'))

/**
 * The submitter as a page's `access` sees them — role, groups, `user_access`
 * roles — or `undefined` for anyone not signed in or no longer standing. A form
 * bound to no table is judged under no table's row rules.
 */
const loadSubmitterSession = (
  app: App,
  userId: string | undefined,
  table: Table | undefined
): Effect.Effect<SessionInfo | undefined, never, Requirements> =>
  Effect.gen(function* () {
    if (userId === undefined) return undefined
    const identity = yield* loadCallerIdentity(
      app,
      userId,
      table ?? { id: 0, name: '', fields: [] }
    )
    if (identity === undefined) return undefined
    return {
      userId,
      role: identity.role,
      groups: identity.groups,
      effectiveRoles: identity.effectiveRoles,
      isUnrestricted: identity.ctx.isUnrestricted,
    }
  })

/**
 * The submitter as the pins judge them. A session that no longer stands is
 * judged as nobody: no `$user`, no page that needs a session.
 */
export const loadSubmitter = (input: {
  readonly app: App
  readonly table: Table | undefined
  readonly visitor: FormOptionVisitor | undefined
  readonly submitterUserId: string | undefined
}): Effect.Effect<Submitter, never, Requirements> =>
  Effect.map(
    loadSubmitterSession(input.app, input.submitterUserId, input.table),
    (session): Submitter => ({
      visitor: session === undefined ? undefined : input.visitor,
      userId: session === undefined ? undefined : input.submitterUserId,
      session,
    })
  ).pipe(Effect.withSpan('forms.load-submitter'))

/**
 * The first pinned field whose submitted value is not one the server would
 * have rendered into it for this submitter, or `undefined` when every pinned
 * field holds such a value (or nothing). Reads nothing for a form with no
 * pinned field, or a submission that leaves them empty.
 */
export const findUnpinnedHiddenField = (input: {
  readonly app: App
  readonly form: Form
  readonly mapped: Readonly<Record<string, unknown>>
  readonly visitor: FormOptionVisitor | undefined
  readonly submitterUserId: string | undefined
}): Effect.Effect<string | undefined, TableReadError, Requirements> =>
  Effect.gen(function* () {
    const { app, form, mapped, visitor, submitterUserId } = input
    const table = findTableByName(app.tables, form.submitTo.table)
    if (table === undefined) return undefined
    const named = hiddenPinsOf(app, form)
      .map((pin) => ({ pin, keys: submittedKeysOf(mapped[pin.column]) }))
      .filter((entry) => entry.keys.length > 0)
    if (named.length === 0) return undefined
    const submitter = yield* loadSubmitter({ app, table, visitor, submitterUserId })
    const unpinned = yield* Effect.findFirst(named, ({ pin, keys }) =>
      holdsOnlyRenderedValues({ app, pin, keys, submitter }).pipe(Effect.map((held) => !held))
    )
    return Option.getOrUndefined(Option.map(unpinned, ({ pin }) => pin.column))
  }).pipe(Effect.withSpan('forms.find-unpinned-hidden-field'))
