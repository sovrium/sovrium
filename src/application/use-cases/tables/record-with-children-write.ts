/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One record and the child records linked to it, written as one: a duplicate
 * with its children, a record created from a template with its own.
 *
 * Each row is written through the records API's own create, so its rules,
 * automations, webhook deliveries and change announcements are a create's;
 * inside {@link RecordWriteUnit} their side effects start only once the whole
 * write committed, in the order the rows were written. Depth is one level: a
 * child's own children are never written here.
 */

import { Data, Effect } from 'effect'
import { RecordWriteUnit } from '@/application/ports/repositories/tables/record-write-unit'
import { createRecordWithSideEffects } from './record-write-roads'
import type { LinkReader } from './linked-row-visibility'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import type { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import type {
  TableReadError,
  TableRepository,
} from '@/application/ports/repositories/tables/table-repository'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { FilesNamedBy } from '@/application/use-cases/buckets/files-named-by'
import type { App } from '@/domain/models/app'

/**
 * A child row's write refused, carrying that refusal, so a route can tell it
 * from a refusal of the record itself (whose unique conflict is masked by the
 * record's own table, which a child's is not).
 */
export class ChildRecordWriteError extends Data.TaggedError('ChildRecordWriteError')<{
  readonly cause: unknown
  /** The child's table, and the values its refused row was written with. */
  readonly table: string
  readonly fields: Readonly<Record<string, unknown>>
}> {}

/** Who the rows are written as. */
export interface ChildRecordWriter {
  readonly app: App
  readonly session: Readonly<UserSession>
  /** Who the rows are written as, when not `session` (the system, for a signed-out visitor). */
  readonly writer?: Readonly<UserSession>
  /** Absent for a write no person made (a repeating template): its echo is not judged. */
  readonly userRole?: string
  readonly userGroups?: readonly string[]
  /** Who names the files of the record and of its children, judged before the transaction. */
  readonly filesNamedBy: FilesNamedBy
  readonly linkReader?: LinkReader
  readonly origin?: string
}

/** One group of child rows, each pointed at the record through `field`. */
export interface ChildRecordGroup {
  readonly table: string
  readonly field: string
  readonly payloads: readonly Readonly<Record<string, unknown>>[]
}

/** The record and its children, every payload already validated by the door. */
export interface RecordWithChildren {
  readonly tableName: string
  readonly record: Readonly<Record<string, unknown>>
  readonly children: readonly ChildRecordGroup[]
  /**
   * A group's rows as they are written, once the record exists: a duplicate
   * leaves out of each child a link its selection does not offer, judged on
   * the child as the write leaves it (its link to the record named). Absent:
   * the rows as given.
   */
  readonly keepChildPayloads?: (
    group: ChildRecordGroup,
    recordId: unknown
  ) => Effect.Effect<
    readonly Readonly<Record<string, unknown>>[],
    TableReadError,
    TableRepository | DataSourceRepository | AuthRepository | OrganizationBoundary
  >
}

/**
 * One child row, pointed at the record (`recordId`) through its group's field,
 * written by `create`. A refusal carries the row as it was written, the link
 * to the record included: a unique constraint spanning that link (two children
 * at the same position) is then looked up with the value that clashed.
 */
export const writeChildRow = <A, E, R>(
  create: (tableName: string, fields: Readonly<Record<string, unknown>>) => Effect.Effect<A, E, R>,
  group: Pick<ChildRecordGroup, 'table' | 'field'>,
  payload: Readonly<Record<string, unknown>>,
  recordId: unknown
): Effect.Effect<A, ChildRecordWriteError, R> => {
  const fields = { ...payload, [group.field]: recordId }
  return create(group.table, fields).pipe(
    Effect.mapError((cause) => new ChildRecordWriteError({ cause, table: group.table, fields })),
    Effect.withSpan('tables.write-child-row', { attributes: { tableName: group.table } })
  )
}

/**
 * The writes alone, for a caller composing them into a transaction of its own
 * (a repeat claims its slot in the same one). Answers the record as created
 * and the count of child rows per group.
 */
export const writeRecordWithChildrenSteps = (
  writer: ChildRecordWriter,
  input: RecordWithChildren
) => {
  const create = (tableName: string, fields: Readonly<Record<string, unknown>>) =>
    createRecordWithSideEffects({
      ...{ session: writer.session, app: writer.app, tableName, fields: { ...fields } },
      filesNamedBy: writer.filesNamedBy,
      ...(writer.writer === undefined ? {} : { writer: writer.writer }),
      ...(writer.userRole === undefined ? {} : { userRole: writer.userRole }),
      ...(writer.userGroups === undefined ? {} : { userGroups: writer.userGroups }),
      ...(writer.linkReader === undefined ? {} : { linkReader: writer.linkReader }),
      ...(writer.origin === undefined ? {} : { origin: writer.origin }),
    })
  return Effect.gen(function* () {
    const record = yield* create(input.tableName, input.record)
    const children = yield* Effect.forEach(input.children, (group) =>
      (input.keepChildPayloads === undefined
        ? Effect.succeed(group.payloads)
        : input.keepChildPayloads(group, record.id)
      ).pipe(
        Effect.flatMap((payloads) =>
          Effect.forEach(payloads, (payload) => writeChildRow(create, group, payload, record.id))
        ),
        Effect.map((written) => ({ table: group.table, field: group.field, count: written.length }))
      )
    )
    return { record, children }
  }).pipe(
    Effect.withSpan('tables.write-record-with-children-steps', {
      attributes: { tableName: input.tableName },
    })
  )
}

/** {@link writeRecordWithChildrenSteps} as ONE transaction: a row refused anywhere leaves nothing behind. */
export const writeRecordWithChildren = (writer: ChildRecordWriter, input: RecordWithChildren) =>
  Effect.flatMap(RecordWriteUnit, (unit) =>
    unit.inOneTransaction(
      (writer.writer ?? writer.session).userId,
      writeRecordWithChildrenSteps(writer, input)
    )
  ).pipe(
    Effect.withSpan('tables.write-record-with-children', {
      attributes: { tableName: input.tableName },
    })
  )
