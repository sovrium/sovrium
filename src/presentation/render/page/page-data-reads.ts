/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { hasReadPermission } from '@/domain/models/app/auth/permission-evaluator-service'
import { isFieldReadableByCaller } from '@/domain/models/app/tables/field-read-filter-service'
import { linkedTablesOf, type ReadableLink } from '@/domain/models/app/tables/linked-tables-service'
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
import type { CallerFieldReader } from '@/domain/models/app/tables/field-read-filter-service'

/** Whom the stamped links are named for: the session's reader, or a mounted console's caller. */
export interface DataReadsReader {
  readonly session: SessionInfo | undefined
  /** The caller's role and groups on a session-less mounted surface. */
  readonly fieldReader?: CallerFieldReader | undefined
}

/** The role and groups a link is judged for: no role for an anonymous reader. */
const callerOf = ({ session, fieldReader }: DataReadsReader) =>
  session === undefined
    ? { role: fieldReader?.role ?? '', groups: fieldReader?.groups ?? [] }
    : { role: session.role, groups: session.groups ?? [] }

/**
 * The links of `table` this reader may follow: a relationship field she may
 * read, to a table she may read, judged against `hostApp`'s rules as her own
 * records list judges them. On a session-less mounted surface her role and
 * groups decide; with neither she is an anonymous reader, who holds no role.
 */
const readableLinksOf = (hostApp: App, reader: DataReadsReader) => {
  const mounted = reader.session === undefined && reader.fieldReader !== undefined
  // Judged once per page, as the command palette judges the tables it names.
  const hidden = mounted ? [] : unreadableTables(hostApp, reader.session)
  const caller = callerOf(reader)
  const mayReadTable = (name: string): boolean =>
    mounted
      ? hasReadPermission(
          hostApp.tables?.find((table) => table.name === name),
          caller.role,
          hostApp,
          caller.groups
        )
      : !hidden.includes(name)
  return (table: string): ReadableLink =>
    (field, related) =>
      mayReadTable(related) && isFieldReadableByCaller(hostApp, table, caller, field)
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
 */
export const withDataReads = (
  items: ReadonlyArray<ComponentEntry>,
  hostApp: App,
  reader: DataReadsReader
): ReadonlyArray<ComponentEntry> => {
  const readableLinks = readableLinksOf(hostApp, reader)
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
    const reads = linkedTablesOf(hostApp.tables, table, readableLinks(table))
    if (reads.length === 0) return walked
    // A named table means an object binding: the guard only says so to the compiler.
    const dataSource = isRecord(node['dataSource']) ? node['dataSource'] : {}
    return rewriteComponent(walked, { dataSource: { ...dataSource, reads } })
  }
  return items.map(stamp)
}
