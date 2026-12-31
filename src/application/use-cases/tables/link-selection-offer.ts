/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The records a link's `selection` offers one person, as conditions on the
 * related table: the ONE answer the offered-records read (a picker's list)
 * and the write check (`link-selection-check.ts`) both ask, so a picker offers
 * exactly the records a write accepts.
 *
 * - **The view** is applied as its records read applies it: its filter with
 *   `$currentUser` made hers, under its own read grant. A view she may not open
 *   offers nothing.
 * - **The filter**: each `$record.<field>` read from the record as the write
 *   leaves it, or as the picker edits it; a blank value matches no record,
 *   while the other branches of an `or` still offer theirs. `$currentUser` is
 *   hers.
 * - **Every condition is then rewritten as the records list rewrites a
 *   filter for her** (`withReaderConditions`): a translatable field by its
 *   default-language value, a many-to-many field through its link table, a text
 *   condition on a link by the linked record's display field, a list of people
 *   as membership, and a field she reads masked never compared with its stored
 *   text. The caller then reads the related table through `listFilterForReader`,
 *   as the records list does.
 */

import { Effect } from 'effect'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { findUserAttributesById } from '@/application/use-cases/auth/find-user-attributes'
import { isGuestSession } from '@/domain/models/app/auth/guest-session'
import {
  relativeDateClockAt,
  type RelativeDateClock,
} from '@/domain/models/app/pages/components/relative-date-filter'
import {
  withCurrentUserAsId,
  withRecordValues,
  type LinkSelection,
} from '@/domain/models/app/tables/fields/field-types/relational/relationship-selection-service'
import { findTableByName } from '@/domain/models/app/tables/table-lookup-service'
import {
  findViewByKey,
  viewFilterConditions,
  viewFiltersForReader,
  viewReader,
} from '@/domain/models/app/tables/views/view-read-service'
import { serverNow } from '@/domain/models/process-env/dev-clock'
import { instanceZoneId } from '@/domain/models/process-env/timezone'
import { withReaderConditions } from './list-filter-for-reader'
import { viewReadAdmits } from './table-operations'
import type { LinkReader } from './linked-row-visibility'
import type { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import type { QueryFilterNode } from '@/application/ports/repositories/tables/table-repository'
import type { App, Table } from '@/domain/models/app'

/** A link whose field declares a selection: the table it links to and what it offers. */
export interface OfferedLink {
  readonly related: Table
  readonly selection: LinkSelection
}

/**
 * The writer as a view's filter names her (`$currentUser`), with her account
 * values, and the clock of the read or write a relative date (`$today`) is
 * read against.
 */
export interface OfferReaderFacts {
  readonly reader: Parameters<typeof viewFiltersForReader>[1]
  readonly clock: RelativeDateClock
}

/** The writer's facts, read once for every link a write or a read asks about. */
export const offerReaderFacts = (
  app: App,
  reader: LinkReader
): Effect.Effect<OfferReaderFacts, never, AuthRepository> =>
  Effect.gen(function* () {
    const { session, role } = reader
    const env = yield* ProcessEnv
    const clock = relativeDateClockAt(serverNow(env), instanceZoneId(env))
    const facts = viewReader(session.userId, role, isGuestSession(session.userId))
    if (facts === undefined || (app.auth?.attributes ?? []).length === 0) {
      return { reader: facts, clock }
    }
    return { reader: { ...facts, attributes: yield* findUserAttributesById(facts.userId) }, clock }
  }).pipe(Effect.withSpan('tables.offer-reader-facts'))

/** The declared type of each field of `tableName`, for typing `$record` values. */
const typeOfIn =
  (app: App, tableName: string) =>
  (name: string): string | undefined =>
    findTableByName(app.tables, tableName)?.fields.find((field) => field.name === name)?.type

/**
 * The conditions a selection's view lists records by, for `reader`: none
 * without a view, `undefined` for a view the related table lacks or that she
 * may not open (a form reads it with its own authority and opens it).
 */
const viewConditionsFor = (input: {
  readonly app: App
  readonly link: OfferedLink
  readonly reader: LinkReader
  readonly facts: OfferReaderFacts
  readonly withFormAuthority?: true
}): readonly unknown[] | undefined => {
  const { app, link, reader, facts } = input
  const { related, selection } = link
  if (selection.view === undefined) return []
  const view = findViewByKey(related.views, selection.view)
  if (view === undefined) return undefined
  // No `user_access` roles: only a table's own read counts them, which the read check passed.
  const caller = {
    role: reader.role,
    groups: reader.groups ?? [],
    anonymous: isGuestSession(reader.session.userId),
  }
  if (input.withFormAuthority !== true && !viewReadAdmits(app, related, view, caller))
    return undefined
  return viewFilterConditions(
    viewFiltersForReader(view.filters, facts.reader, facts.clock, related, app.tables)
  )
}

/**
 * The conditions `link`'s selection offers `reader` by, on its related table,
 * for the record `record` of `tableName` (the record as written, or as typed so
 * far). `undefined` when it offers nothing at all: a view she may not open.
 */
export const offeredConditionsFor = (input: {
  readonly app: App
  readonly tableName: string
  readonly link: OfferedLink
  readonly reader: LinkReader
  readonly facts: OfferReaderFacts
  readonly record: Readonly<Record<string, unknown>>
  /**
   * A hosted form reads its choices with its own authority: the view is its
   * filters and sort, its own read grant not consulted, as an option source
   * consults none.
   */
  readonly withFormAuthority?: true
}): readonly QueryFilterNode[] | undefined => {
  const { app, tableName, link, reader, facts, record } = input
  const { related, selection } = link
  const ownFilter =
    selection.filter === undefined
      ? undefined
      : withRecordValues(withCurrentUserAsId(selection.filter), record, typeOfIn(app, tableName))
  const own = viewFilterConditions(
    viewFiltersForReader(
      ownFilter,
      facts.reader,
      facts.clock,
      { fields: related.fields },
      app.tables
    )
  )
  const viewOwn = viewConditionsFor(input)
  if (viewOwn === undefined) return undefined
  const conditions = { and: [...viewOwn, ...own] }
  const conditionReader = {
    role: reader.role,
    groups: reader.groups ?? [],
    signedOut: isGuestSession(reader.session.userId),
  }
  return withReaderConditions(conditions, {
    app,
    tableName: related.name,
    reader: conditionReader,
  }).and as readonly QueryFilterNode[]
}
