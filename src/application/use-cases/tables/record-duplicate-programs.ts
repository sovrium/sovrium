/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Duplicating a record: the reads of what a copy may carry, and the one write
 * of the copy with its child rows.
 *
 * The route judges who may duplicate (the source's read gates, `create` on
 * every table written) and validates each payload as a create; these programs
 * read the values and write them. Every read is narrowed to the caller: a
 * field she may not read unmasked or write is never read into a payload
 * (`record-duplicate-service.ts`), a link to a row she may not read is left out
 * (`link-target-check.ts`), and a child row her row rule hides is not listed.
 *
 * Depth: one level. The children of a child row are not copied, so a duplicate
 * writes at most one record plus {@link MAX_DUPLICATE_CHILD_ROWS} child rows.
 */

import { Effect } from 'effect'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { namedByPerson } from '@/application/use-cases/buckets/files-named-by'
import {
  childCopiedFieldsOf,
  copiedFieldsOf,
  MAX_DUPLICATE_CHILD_ROWS,
  pickCopiedValues,
  type CopiedFields,
} from '@/domain/models/app/tables/record-duplicate-service'
import { transformRecord } from '@/domain/models/app/tables/record-transformer-service'
import { keepOfferedLinkTargets } from './link-selection-copy'
import { keepReadableLinkTargets } from './link-target-check'
import { mergeManyToManyFields } from './record-link-enrichment'
import { writeRecordWithChildren, type ChildRecordGroup } from './record-with-children-write'
import { sheetColumnsOf } from './sheet-list-summaries'
import { readManyToManyLinks } from './to-many-link-reads'
import type { LinkReader } from './linked-row-visibility'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { QueryFilter } from '@/application/ports/repositories/tables/query-filter'
import type { App } from '@/domain/models/app'

/** Who duplicates, as every read and write of the duplicate judges her. */
export interface DuplicateCaller {
  readonly app: App
  readonly session: Readonly<UserSession>
  readonly userRole: string
  readonly userGroups: readonly string[]
  readonly linkReader: LinkReader
}

/** The values a copy of each stored row of `tableName` carries, in the caller's reach. */
const copiedPayloads = (
  caller: DuplicateCaller,
  tableName: string,
  rows: readonly Readonly<Record<string, unknown>>[],
  copy: {
    readonly copied: CopiedFields
    /** A child's links are judged once its parent's copy exists (`writeDuplicate`). */
    readonly selection?: 'when-written'
  }
) =>
  Effect.gen(function* () {
    const { app, session, linkReader } = caller
    const { copied, selection } = copy
    const links =
      copied.manyToMany.length === 0
        ? {}
        : yield* readManyToManyLinks(
            app,
            tableName,
            rows.map((row) => row['id'] as string | number),
            { reader: linkReader }
          )
    const payloads = rows.map((row) => {
      const values = transformRecord(row, { app, tableName }).fields as Readonly<
        Record<string, unknown>
      >
      const withLinks = mergeManyToManyFields(values, row['id'] as string | number, links)
      return pickCopiedValues(withLinks, [...copied.columns, ...copied.manyToMany])
    })
    const readable = yield* keepReadableLinkTargets({
      ...{ app, session, tableName, rows: payloads },
      reader: linkReader,
    })
    if (selection === 'when-written') return readable
    // A link its selection no longer offers is left out of the copy, as an unreadable one is.
    return yield* keepOfferedLinkTargets({
      ...{ app, session, tableName, rows: readable },
      reader: linkReader,
    })
  })

/**
 * The values a copy of `recordId` carries for `caller`, or `undefined` when
 * the record is missing, deleted or refused by `admits` (her row rule on the
 * stored row) — three answers the route gives as one.
 */
export const readDuplicateSource = (
  caller: DuplicateCaller,
  source: {
    readonly tableName: string
    readonly recordId: string
    readonly admits: ((stored: Readonly<Record<string, unknown>>) => boolean) | undefined
  }
) =>
  Effect.gen(function* () {
    const repo = yield* TableRepository
    const found = yield* repo.getRecord(caller.session, source.tableName, source.recordId)
    if (found === null || source.admits?.(found) === false) return undefined
    const writer = { role: caller.userRole, groups: caller.userGroups }
    const copied = copiedFieldsOf(caller.app, source.tableName, writer)
    const [values = {}] = yield* copiedPayloads(caller, source.tableName, [found], { copied })
    return values
  }).pipe(
    Effect.withSpan('tables.read-duplicate-source', { attributes: { tableName: source.tableName } })
  )

/** One child link of a duplicate, as the route resolved it. */
export interface DuplicateChildSource {
  readonly table: string
  readonly field: string
  /** The rows of `table` the caller may read whose `field` names the source. */
  readonly filter: QueryFilter | undefined
}

/**
 * The payloads of each child row a copy carries, per link, read in link
 * order, the link field itself left out (the write points it at the copy).
 * Reads at most one row past the ceiling, so a source with thousands of
 * children costs one bounded read; `tooMany` says the ceiling was passed.
 */
export const readDuplicateChildren = Effect.fn('tables.read-duplicate-children')(function* (
  caller: DuplicateCaller,
  links: readonly DuplicateChildSource[]
) {
  const repo = yield* TableRepository
  const listed = yield* Effect.forEach(links, (link) =>
    repo.listRecords({
      session: caller.session,
      tableName: link.table,
      ...(link.filter === undefined ? {} : { filter: link.filter }),
      // A copy starts with an empty sheet, so no sheet's document is read.
      omitColumns: sheetColumnsOf(caller.app, link.table),
      // No sort: the default order is the primary key, so copies keep their order.
      limit: MAX_DUPLICATE_CHILD_ROWS + 1,
    })
  )
  const total = listed.reduce((sum, rows) => sum + rows.length, 0)
  if (total > MAX_DUPLICATE_CHILD_ROWS) return { tooMany: true as const }
  const writer = { role: caller.userRole, groups: caller.userGroups }
  const children = yield* Effect.forEach(links, (link, index) =>
    Effect.gen(function* () {
      // Neither the link (pointed at the copy) nor a unique value is copied into a child.
      const copied = childCopiedFieldsOf(caller.app, link, writer)
      const rows = listed[index] ?? []
      const payloads = yield* copiedPayloads(caller, link.table, rows, {
        copied,
        selection: 'when-written',
      })
      return { table: link.table, field: link.field, payloads }
    })
  )
  return { tooMany: false as const, children }
})

/**
 * A child row's links its selection does not offer, left out as a link of the
 * copy is: judged on the child as the write leaves it, its link to the parent
 * naming the parent's copy, so a `$record.<link to the parent>` reads the
 * copy's id. The child keeps every other value.
 */
export const keepOfferedChildLinks = (
  caller: DuplicateCaller,
  group: ChildRecordGroup,
  recordId: unknown
) =>
  keepOfferedLinkTargets({
    ...{ app: caller.app, session: caller.session, tableName: group.table },
    rows: group.payloads.map((payload) => ({ ...payload, [group.field]: recordId })),
    reader: caller.linkReader,
  })

/** What the one write of a duplicate is handed, every payload already validated. */
export interface DuplicateWrite {
  readonly caller: DuplicateCaller
  readonly tableName: string
  readonly origin: string
  readonly copy: Readonly<Record<string, unknown>>
  readonly children: readonly ChildRecordGroup[]
}

/**
 * Write the copy, then each child row pointed at it, as ONE transaction
 * (`record-with-children-write.ts`): a row refused anywhere leaves nothing
 * behind, and every side effect starts once the whole duplicate committed.
 */
export const writeDuplicate = (input: DuplicateWrite) =>
  writeRecordWithChildren(
    {
      ...{ ...input.caller, origin: input.origin },
      filesNamedBy: namedByPerson(input.caller.session.userId, input.caller.userRole),
    },
    {
      ...{ tableName: input.tableName, record: input.copy, children: input.children },
      keepChildPayloads: (group, recordId) => keepOfferedChildLinks(input.caller, group, recordId),
    }
  ).pipe(
    Effect.map(({ record, children }) => ({ copy: record, children })),
    Effect.withSpan('tables.write-duplicate', { attributes: { tableName: input.tableName } })
  )
