/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { roleWithNoSession } from '@/domain/models/app/auth/anonymous-grant-service'
import { hasReadPermission } from '@/domain/models/app/auth/permission-evaluator-service'
import { isFieldReadableByCaller } from '@/domain/models/app/tables/field-read-filter-service'
import { linkedTablesOf, type ReadableLink } from '@/domain/models/app/tables/linked-tables-service'
import {
  relatedValueLinksOf,
  relatedValuesRefusedTo,
} from '@/domain/models/app/tables/lookup-link-service'
import { relatedReaderFor } from '@/domain/models/app/tables/row-read-admission-service'
import {
  tablesBehindRecordOf,
  type FollowableLink,
} from '@/domain/models/app/tables/tables-behind-record-service'
import { unreadableTables } from '@/presentation/render/props/resolve-record-drawer-access'
import {
  componentFields,
  entryAsComponent,
  keyOf,
  rewriteComponent,
  type ComponentEntry,
} from '@/presentation/render/resolve/component-rewrite'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Page } from '@/domain/models/app/pages'
import type { CallerFieldReader } from '@/domain/models/app/tables/field-read-filter-service'

/** Whom the stamped links are named for: the session's reader, or a mounted console's caller. */
export interface DataReadsReader {
  readonly session: SessionInfo | undefined
  /** The caller's role and groups on a session-less mounted surface. */
  readonly fieldReader?: CallerFieldReader | undefined
}

/** The role and groups a link is judged for: an anonymous reader's when there is no session. */
const callerOf = (app: App, { session, fieldReader }: DataReadsReader) =>
  session === undefined
    ? { role: fieldReader?.role ?? roleWithNoSession(app), groups: fieldReader?.groups ?? [] }
    : { role: session.role, groups: session.groups ?? [] }

/**
 * Whether this reader may read a table, judged against `hostApp`'s rules as
 * her own records list judges them. On a session-less mounted surface her role
 * and groups decide; with neither she is an anonymous reader.
 */
const readableTablesOf = (hostApp: App, reader: DataReadsReader): ((name: string) => boolean) => {
  const mounted = reader.session === undefined && reader.fieldReader !== undefined
  // Judged once per page, as the command palette judges the tables it names.
  const hidden = mounted ? [] : unreadableTables(hostApp, reader.session)
  const caller = callerOf(hostApp, reader)
  return (name) =>
    mounted
      ? hasReadPermission(
          hostApp.tables?.find((table) => table.name === name),
          caller.role,
          hostApp,
          caller.groups
        )
      : !hidden.includes(name)
}

/**
 * The links of `table` this reader may follow: a relationship field she may
 * read, to a table she may read ({@link readableTablesOf}).
 */
const readableLinksOf = (hostApp: App, reader: DataReadsReader) => {
  const mayReadTable = readableTablesOf(hostApp, reader)
  const caller = callerOf(hostApp, reader)
  return (table: string): ReadableLink =>
    (field, related) =>
      mayReadTable(related) && isFieldReadableByCaller(hostApp, table, caller, field)
}

/**
 * The computed values this reader is shown: a lookup, a rollup or a count she
 * may read, from a table she may read, that no rule further along withholds
 * from her ({@link relatedValuesRefusedTo}, what the page leaves out of the
 * record it draws).
 */
const shownValuesOf = (hostApp: App, reader: DataReadsReader): FollowableLink => {
  const mayReadTable = readableTablesOf(hostApp, reader)
  const caller = callerOf(hostApp, reader)
  const related = relatedReaderFor(reader.session ?? reader.fieldReader)
  return (table, { lookup, relatedTable }) =>
    mayReadTable(relatedTable.name) &&
    isFieldReadableByCaller(hostApp, table, caller, lookup) &&
    !relatedValuesRefusedTo(hostApp, table, related).has(lookup)
}

/**
 * The other tables a data element reads, stamped on its `dataSource` as
 * `reads`, so the browser knows which writes concern it.
 *
 * An element bound to a table shows values of the tables that table links to
 * (a linked record's label, a lookup, a rollup), and only the server knows the
 * fields: a list of companies totalling their deals is read again after a deal
 * changes, and a count of notes is not. The browser reads the bound table
 * itself from the binding, so only an element whose table links somewhere is
 * stamped; every other element is left exactly as it was.
 *
 * The stamp is markup the reader receives, so it names only what her own read
 * of the bound table could show her: a link through a field she may not read,
 * or to a table she may not read, shows her nothing of that table, and naming
 * it would only disclose it (a write to it changes nothing she sees).
 *
 * A table whose value she is shown (a lookup, a rollup, a count) is named
 * whichever link that value is read through.
 */
export const withDataReads = (
  items: ReadonlyArray<ComponentEntry>,
  hostApp: App,
  reader: DataReadsReader
): ReadonlyArray<ComponentEntry> => {
  const readableLinks = readableLinksOf(hostApp, reader)
  const isShown = shownValuesOf(hostApp, reader)
  const stamp = (item: ComponentEntry): ComponentEntry => {
    if (typeof item === 'string') return item
    const component = entryAsComponent(item)
    const node = componentFields(component)
    const { children } = node
    const walked = Array.isArray(children)
      ? rewriteComponent(component, {
          children: (children as ReadonlyArray<ComponentEntry>).map(stamp),
        })
      : component
    const table = keyOf(node['dataSource'], 'table')
    if (typeof table !== 'string') return walked
    const shown = relatedValueLinksOf(hostApp, table)
      .filter((link) => isShown(table, link))
      .map(({ relatedTable }) => relatedTable.name)
    const linked = linkedTablesOf(hostApp.tables, table, readableLinks(table))
    const reads = [...new Set([...linked, ...shown])].filter((name) => name !== table)
    if (reads.length === 0) return walked
    // A named table means an object binding: the guard only says so to the compiler.
    const dataSource = isRecord(node['dataSource']) ? node['dataSource'] : {}
    return rewriteComponent(walked, { dataSource: { ...dataSource, reads } })
  }
  return items.map(stamp)
}

/**
 * The page with the tables behind its own record's computed values stamped on
 * its `dataSource` as `reads`, as {@link withDataReads} stamps an element's: a
 * total of the record's payments changes when a payment is added, though
 * nobody wrote to the record. Drawn on the page's main region
 * (`page-main.tsx`), so it names only what this reader is shown a value of;
 * a page bound to no record, or whose record computes nothing from another
 * table, is returned as it was.
 */
export const withRecordReads = (page: Page, hostApp: App, reader: DataReadsReader): Page => {
  const { dataSource } = page
  const table = keyOf(dataSource, 'table')
  if (typeof table !== 'string' || relatedValueLinksOf(hostApp, table).length === 0) return page
  const reads = tablesBehindRecordOf(hostApp, table, shownValuesOf(hostApp, reader))
  if (reads.length === 0) return page
  // A stamp of the render, on no declared key: only `page-main.tsx` reads it.
  const stamped: unknown = { ...dataSource, reads }
  return { ...page, dataSource: stamped as Page['dataSource'] }
}
