/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Which fields of a table a page's reader may read, for the passes that walk a
 * page before anything of it is read: what its elements ask of their rows
 * (`page-drawn-fields.ts`), the filters it offers (`filters-for-reader.ts`), the
 * steps that write a field (`page-step-gating.ts`). Judged from the declarations
 * alone, by the rules the records API judges her by.
 */

import { servesMountedOperator } from '@/domain/models/app/auth/anonymous-grant-service'
import { SIGNED_OUT_VISITOR_ROLE } from '@/domain/models/app/auth/permission-evaluation'
import { readPasswordAdmits } from '@/domain/models/app/auth/read-password-grant-service'
import { isAdminEquivalent } from '@/domain/models/app/auth/roles/role'
import { callerReaderFromSession } from '@/domain/models/app/tables/caller-record-gate-service'
import { isFieldReadableByCaller } from '@/domain/models/app/tables/field-read-filter-service'
import { relatedValuesRefusedTo } from '@/domain/models/app/tables/lookup-link-service'
import { declaresShare } from '@/domain/models/app/tables/record-share-rule-service'
import { relatedReaderFor } from '@/domain/models/app/tables/row-read-admission-service'
import {
  tableOpensForReader,
  viewOpensForReader,
} from '@/domain/models/app/tables/views/view-grant-service'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'

type Table = NonNullable<App['tables']>[number]

/** Who reads the page: her role and groups, or a visitor's (no role). */
type Reader = Parameters<typeof isFieldReadableByCaller>[2]

/** The reader of a page drawn for `session`. */
const readerOf = (session: SessionInfo | undefined): Reader =>
  session === undefined
    ? { role: SIGNED_OUT_VISITOR_ROLE, groups: [] }
    : { role: session.role, groups: session.groups ?? [] }

/**
 * Which fields of `table` the page's reader may read: her own field rules, less
 * the lookups, rollups and counts her records leave out for the field they copy
 * (`relatedValuesRefusedTo`). The operator of a mounted console has no such value.
 */
export const readableBy = (
  app: App,
  table: Table,
  session: SessionInfo | undefined
): ((field: string) => boolean) => {
  const reader = readerOf(session)
  const refused = servesMountedOperator(app)
    ? new Set<string>()
    : relatedValuesRefusedTo(app, table.name, relatedReaderFor(session))
  return (field) => !refused.has(field) && isFieldReadableByCaller(app, table.name, reader, field)
}

/** Who is served, of which app, and the password references she typed, where the caller knows. */
export interface JudgedReader {
  readonly app: App
  readonly session: SessionInfo | undefined
  readonly unlocked?: ReadonlySet<string> | undefined
}

/** An admin, or the operator of a mounted console: these passes leave declarations as written. */
export const readsAsDeclared = ({ app, session }: JudgedReader): boolean =>
  servesMountedOperator(app) || (session !== undefined && isAdminEquivalent(session.role, app))

/**
 * Whether the table answers her records of its own: its read grant, a record
 * shared with her, or its password. Where no typed password is known, one the
 * table declares counts as typed: the read itself decides then.
 */
export const answersRecords = (table: Table, { app, session, unlocked }: JudgedReader): boolean =>
  tableOpensForReader(app, table, callerReaderFromSession(session, app)) ||
  (session !== undefined && declaresShare(table)) ||
  (unlocked === undefined
    ? table.permissions?.readPassword !== undefined
    : readPasswordAdmits(
        table,
        { signedOut: session === undefined, unlockedReadPasswords: unlocked },
        app.tables
      ))

/**
 * Whether `view`, read through, serves the reader `field`: the view opens to
 * her and lists it (one listing no `fields` serves them all), and her own field
 * rules allow it. Whoever reads the table is answered the view's fields alone
 * through it: its records route refuses a condition on any other.
 */
export const viewServesField = (
  table: Table,
  view: NonNullable<Table['views']>[number],
  field: string,
  { app, session }: JudgedReader
): boolean => {
  const listed: readonly string[] = view.fields ?? []
  return (
    (listed.length === 0 || listed.includes(field)) &&
    readableBy(app, table, session)(field) &&
    viewOpensForReader(app, table, view, callerReaderFromSession(session, app))
  )
}

/**
 * Whether `field` of `table` is served to the reader: by the table's own
 * records where it answers her, or by one of `views` ({@link viewServesField}).
 */
export const servesField = (
  table: Table,
  field: string,
  views: NonNullable<Table['views']>,
  judged: JudgedReader
): boolean =>
  (answersRecords(table, judged) && readableBy(judged.app, table, judged.session)(field)) ||
  views.some((view) => viewServesField(table, view, field, judged))
