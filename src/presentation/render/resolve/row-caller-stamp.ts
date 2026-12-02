/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The table as its reader may see it, stamped into every component a section
 * drew in its rows (`withCallerTableView`), as it is into the same component
 * among children.
 *
 * The rows a section draws from its `children` template, and the children of a
 * section bound to one record, are not resolved component by component: the
 * read gate answers for them (`gateBoundComponents`), but it reads nothing, so
 * a component its reader may read the table of was left without the table's
 * answer for her. A board over a field she may not read then listed that
 * field's options as its columns, a chart its categories, and an edit form drew
 * an input named after each field she may not read. Stamped here, each is
 * narrowed by the same answer at any depth of a row: its children, its slots,
 * its breakpoints and a specimen's component.
 *
 * A section drawing its own rows below (`drawsOwnRows`) was resolved, and
 * stamped, by its own pass; it is left as it is. The table API is asked once
 * per table and view for all the rows.
 */

import { withCallerTableView } from './caller-table-stamp'
import { isComponentReferenceNode } from './component-reference'
import { componentField, entryAsComponent, rewriteComponent } from './component-rewrite'
import { isSentinel, resolvePlacedLists, type PageSentinel } from './nested-placements'
import { drawsOwnRows } from './nested-row-lists'
import { isReadWithheld } from './withheld-component'
import type { ComponentListEntry } from './component-slot-walk'
import type { DataSourceSectionResult } from './data-source-contracts'
import type { ReadTableAsCaller } from '@/application/ports/services/page-renderer'
import type { Component } from '@/domain/models/app/pages/components'

type StampContext = Parameters<typeof withCallerTableView>[1]

/** `read` asked once per table and view: every row of a section asks the same question. */
const readOnce = (read: ReadTableAsCaller): ReadTableAsCaller => {
  const answers = new Map<string, ReturnType<ReadTableAsCaller>>()
  return (app, table, session, view) => {
    const key = `${table}\u0000${view ?? ''}`
    const known = answers.get(key)
    if (known !== undefined) return known
    const reading = read(app, table, session, view)
    // eslint-disable-next-line functional/immutable-data -- the per-section memo of the table's answer to one reader
    answers.set(key, reading)
    return reading
  }
}

/** One entry of a drawn row, stamped for its reader. */
async function stampEntry(
  entry: ComponentListEntry,
  ctx: StampContext
): Promise<ComponentListEntry> {
  if (typeof entry === 'string' || isComponentReferenceNode(entry)) return entry
  const node = entryAsComponent(entry)
  if (isReadWithheld(node)) return entry
  if (componentField(node, 'dataSource') !== undefined) {
    return drawsOwnRows(node) ? entry : withCallerTableView(node, ctx)
  }
  // An edit form with no binding of its own still names the table it writes to.
  const host = node.type === 'form' ? await withCallerTableView(node, ctx) : node
  return stampHost(host, ctx) as Promise<ComponentListEntry>
}

/** A list of entries stamped, the same array when nothing changed. */
async function stampList(
  entries: readonly ComponentListEntry[],
  ctx: StampContext
): Promise<readonly ComponentListEntry[]> {
  const stamped = await Promise.all(entries.map((entry) => stampEntry(entry, ctx)))
  return stamped.every((entry, index) => entry === entries[index]) ? entries : stamped
}

/** A node's children, slots, breakpoints and specimen component, stamped. */
async function stampHost(host: Component, ctx: StampContext): Promise<DataSourceSectionResult> {
  const { children } = host
  const own = children === undefined ? children : await stampList(children, ctx)
  const withOwn = own === children ? host : rewriteComponent(host, { children: own })
  return resolvePlacedLists(
    withOwn,
    (entries) => stampList(entries, ctx) as Promise<readonly unknown[] | PageSentinel>
  )
}

/**
 * `host` with every component of its drawn rows stamped with the table its
 * reader may see; `host` itself when none needed it, and where no reader was
 * injected to ask for. What an app without `auth` stamps is decided by
 * `withCallerTableView` alone.
 */
export async function stampRowsForReader(
  host: DataSourceSectionResult,
  ctx: StampContext
): Promise<DataSourceSectionResult> {
  const read = ctx.db.readTableAsCaller
  if (isSentinel(host) || isComponentReferenceNode(host) || read === undefined) return host
  return stampHost(entryAsComponent(host), {
    ...ctx,
    db: { ...ctx.db, readTableAsCaller: readOnce(read) },
  })
}
