/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The rows the API key the work answers to reaches in a table, read where its
 * records limit needs a read (`key-record-reach-service.ts` decides).
 *
 * Asked inside the one answer every door reads a table through
 * (`readerRowsOf`), so a list, a count, an export, a search, a tool call and a
 * run's step keep to the same rows. A key with no records limit, and work no
 * key started, is answered at no statement.
 */

import { Effect } from 'effect'
import {
  DataSourceRepository,
  type DataSourceDatabaseError,
} from '@/application/ports/repositories/tables/data-source-repository'
import { PresentedKey } from '@/application/ports/services/presented-key'
import {
  admissionWithin,
  keyMayAddRecord,
  keyMayWriteFields,
  keyTableReach,
  type KeyLinkField,
  type KeyRecords,
} from '@/domain/models/app/tables/key-record-reach-service'
import { logError } from '@/infrastructure/logging/logger'
import { fieldLinkTable } from './many-to-many-fields'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { App } from '@/domain/models/app'
import type { RowReadAdmission } from '@/domain/models/app/tables/row-read-admission-service'

/** The records the key the work answers to is limited to; `undefined` when nothing limits it. */
const presentedRecords: Effect.Effect<KeyRecords | undefined> = Effect.map(
  PresentedKey,
  (key) => key?.scope.records
)

/** The rows of `tableName` linking to one of the key's records through `link`. */
const rowsLinkingThrough = (
  app: App,
  tableName: string,
  link: KeyLinkField,
  records: KeyRecords
): Effect.Effect<
  readonly unknown[],
  DataSourceDatabaseError,
  DataSourceRepository | OrganizationBoundary
> =>
  Effect.gen(function* () {
    const repo = yield* DataSourceRepository
    if (link.manyToMany) {
      const field = { name: link.name, relatedTable: records.table }
      return yield* repo.fetchManyToManyHolders({
        table: tableName,
        relatedTable: records.table,
        linkTable: fieldLinkTable(app.tables, tableName, field),
        relatedIds: records.ids,
      })
    }
    const rows = yield* repo.fetchRecords(tableName, {
      fields: ['id'],
      filter: [{ field: link.name, operator: 'in', value: [...records.ids] }],
      decidesAccess: true,
    })
    return rows.map((row) => row['id'])
  })

/** The ids of the rows of a linking table the key reaches; none when they cannot be read. */
const linkingIds = (
  app: App,
  tableName: string,
  links: readonly KeyLinkField[],
  records: KeyRecords
): Effect.Effect<readonly string[], never, DataSourceRepository | OrganizationBoundary> =>
  Effect.forEach(links, (link) => rowsLinkingThrough(app, tableName, link, records)).pipe(
    Effect.map((byLink) => [...new Set(byLink.flat().map(String))]),
    Effect.tapCause((cause) =>
      Effect.sync(() =>
        logError('[PERMISSIONS] API key reach lookup failed; the key reads no row', cause, {
          tableSlug: tableName,
        })
      )
    ),
    // effect-swallow: failing closed — a key whose links cannot be read reaches no row of the table.
    Effect.orElseSucceed(() => [] as readonly string[])
  )

/** `admission` narrowed to what a key limited to `records` reaches in `tableName`. */
const withinRecords = (
  app: App,
  tableName: string,
  admission: RowReadAdmission,
  records: KeyRecords
): Effect.Effect<RowReadAdmission, never, DataSourceRepository | OrganizationBoundary> => {
  const reach = keyTableReach(app, tableName, records)
  if (reach.kind === 'shared') return Effect.succeed(admission)
  if (reach.kind === 'closed') return Effect.succeed({ kind: 'no-row' })
  if (reach.kind === 'named') return Effect.succeed(admissionWithin(admission, records.ids))
  return Effect.map(linkingIds(app, tableName, reach.links, records), (ids) =>
    admissionWithin(admission, ids)
  )
}

/**
 * `rows` — what a reader's list of `tableName` admits her — kept to what the
 * key the work answers to reaches there. Unchanged when no key limits it.
 */
export const withinPresentedKey = <Rows extends { readonly admission: RowReadAdmission }>(
  app: App | undefined,
  tableName: string,
  rows: Rows
): Effect.Effect<Rows, never, DataSourceRepository | OrganizationBoundary> =>
  Effect.gen(function* () {
    const records = yield* presentedRecords
    if (records === undefined || app === undefined) return rows
    return { ...rows, admission: yield* withinRecords(app, tableName, rows.admission, records) }
  }).pipe(Effect.withSpan('tables.within-presented-key'))

/** A write judged by the key's records limit: what it adds, or what it changes. */
export type KeyJudgedWrite =
  | { readonly op: 'create'; readonly fields: Readonly<Record<string, unknown>> }
  | { readonly op: 'update'; readonly fields: Readonly<Record<string, unknown>> }
  | { readonly op: 'delete' }

/**
 * Whether the key the work answers to may make `write` in `tableName`, as far
 * as its records limit says. Whether it reaches the row an update or a delete
 * names is {@link withinPresentedKey}'s answer. `true` when no key limits it.
 */
export const presentedKeyMayWrite = (
  app: App,
  tableName: string,
  write: KeyJudgedWrite
): Effect.Effect<boolean> =>
  Effect.map(presentedRecords, (records) => {
    if (records === undefined) return true
    return write.op === 'create'
      ? keyMayAddRecord(app, tableName, write.fields, records)
      : keyMayWriteFields(app, tableName, write.op === 'update' ? write.fields : {}, records)
  }).pipe(Effect.withSpan('tables.presented-key-may-write'))
