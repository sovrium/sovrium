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
 * the table's answer for the reader is stamped into them here. A board then
 * lists no column, a chart no category and an edit form no input for a field
 * she may not read, at any depth of a row: its children, its slots, its
 * breakpoints and a specimen's component.
 *
 * One the table or its view refuses her, or built from none of the fields the
 * view serves her, leaves the row as it leaves the top of a page.
 *
 * A section drawing its own rows below (`drawsOwnRows`) was resolved, and
 * stamped, by its own pass; it is left as it is. Content no pass resolved, a
 * drawer's above all, answers as a drawer's does anywhere (`drawerRule`). The
 * table API is asked once per table and view for all the rows.
 */

import { isAnsweredByTable, withCallerTableView } from './caller-table-stamp'
import { isComponentReferenceNode } from './component-reference'
import { componentField, entryAsComponent } from './component-rewrite'
import { LEFT_OUT, walkContent, type ContentRule } from './content-walk'
import { askingOnce, drawerRule, heldInRowRule, type ReaderContext } from './drawn-for-reader'
import { isSentinel } from './nested-placements'
import { drawsOwnRows, readsRowRecord } from './nested-row-lists'
import { isDroppedWithheld } from './withheld-component'
import type { DataSourceSectionResult } from './data-source-contracts'

/** What a component of a drawn row becomes for its reader: stamped with its table, or left out. */
const rowRule = (ctx: ReaderContext): ContentRule => {
  const rule: ContentRule = async (node) => {
    if (drawsOwnRows(node)) return node
    const stamped = await withCallerTableView(node, ctx)
    if (isDroppedWithheld(stamped)) {
      // Someone who reads the table keeps the component's frame in her row.
      return (await isAnsweredByTable(node, ctx)) ? stamped : LEFT_OUT
    }
    if (componentField(node, 'dataSource') === undefined) return walkContent(stamped, rule)
    if (readsRowRecord(node)) return stamped
    const held = node.type === 'sheet' ? drawerRule(ctx) : heldInRowRule(ctx)
    return walkContent(stamped, held)
  }
  return rule
}

/**
 * `host` with every component of its drawn rows stamped with the table its
 * reader may see; `host` itself when none needed it, and where no reader was
 * injected to ask for. What an app without `auth` stamps is decided by
 * `withCallerTableView` alone.
 */
export async function stampRowsForReader(
  host: DataSourceSectionResult,
  ctx: ReaderContext
): Promise<DataSourceSectionResult> {
  if (isSentinel(host) || isComponentReferenceNode(host)) return host
  if (ctx.db.readTableAsCaller === undefined) return host
  return walkContent(entryAsComponent(host), rowRule(askingOnce(ctx)))
}
