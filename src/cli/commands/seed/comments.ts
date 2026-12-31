/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Write the comment threads of `seed/comments.yaml`, once every table is seeded.
 *
 * ## Once per record
 *
 * A record that already holds a comment, live or deleted, is left as it is, in
 * every mode. The seed cannot tell a comment a person wrote on the demo from
 * one it wrote itself, and it never deletes a person's words to write its own
 * again; a reset clears comments with the rest, so the run after it writes the
 * thread anew.
 *
 * ## Quietly, and in one statement per thread
 *
 * The rows go in straight to the comments table, not through the comment
 * programs: a seed is the operator setting up data, so it sends no
 * notification and starts no automation. Each thread is one INSERT, its
 * replies naming their parent by an id made here, so a thread is written whole
 * or not at all. The ids are UUIDv7, made in file order, so comments sharing
 * an instant keep the order they are listed in.
 *
 * ## Whose they are
 *
 * A thread goes with its record: one on a record of the customer organisation
 * the run seeds is that organisation's, one on a record of a shared table is
 * nobody's. The first is written in a transaction that holds the organisation,
 * as its records are: refused once the erasure of it has begun.
 */

import { and, eq, inArray } from 'drizzle-orm'
import { countSeedComments } from '@/application/use-cases/seed/seed-comments-plan'
import { commentTableKeysOf } from '@/domain/models/app/tables/comment-address-service'
import { resolveDialectSchema } from '@/infrastructure/database/drizzle/dialect-schema'
import { recordComments as recordCommentsPg } from '@/infrastructure/database/drizzle/schema/record-comments'
import { recordComments as recordCommentsSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/record-comments'
import { holdOrganizationNamed } from '@/infrastructure/database/organizations/organization-hold'
import { inReadWriteTransaction } from '@/infrastructure/database/read-write-sweep'
import { organizationHeldIn } from './organization'
import { resolveReferenceId } from './resolve'
import type { SeedKeyIndex, SeedResolveContext } from './resolve'
import type {
  PlannedCommentThread,
  PlannedSeedComment,
} from '@/application/use-cases/seed/seed-comments-plan'
import type { App } from '@/domain/models/app'
import type { OrganizationReach } from '@/domain/models/app/auth/organization-reach-service'

const recordComments = resolveDialectSchema(recordCommentsPg, recordCommentsSqlite)

/** The in-scope threads of a plan, the ones a run writes. */
const threadsInScope = (
  context: Pick<SeedResolveContext, 'plan'>
): readonly PlannedCommentThread[] =>
  (context.plan.comments ?? []).filter((thread) => context.plan.order.includes(thread.table))

/** One thread's rows, each comment followed by its replies, ids made in that order. */
const rowsOf = (
  target: {
    readonly table: string
    readonly recordId: string
    readonly accounts: ReadonlyMap<string, string>
    /** The organisation the record belongs to, if any. */
    readonly organizationId: string | undefined
  },
  comments: readonly PlannedSeedComment[],
  parentId: string | null
): readonly (typeof recordComments.$inferInsert)[] =>
  comments.flatMap((comment) => {
    const id = Bun.randomUUIDv7()
    const { table, recordId, accounts, organizationId } = target
    const userId = comment.author === undefined ? null : accounts.get(comment.author.toLowerCase())
    return [
      {
        id,
        tableId: table,
        recordId,
        userId: userId ?? null,
        postedByApp: comment.author === undefined,
        content: comment.content,
        parentId,
        status: 'approved',
        createdAt: new Date(comment.at.getTime()),
        updatedAt: new Date(comment.at.getTime()),
        ...(organizationId === undefined ? {} : { organizationId }),
      },
      ...rowsOf(target, comment.replies, id),
    ]
  })

/** Whether the record already holds a comment, a deleted one included. */
const holdsComment = async (
  context: SeedResolveContext,
  keys: readonly string[],
  recordId: string
): Promise<boolean> => {
  const found = await context.client
    .select({ id: recordComments.id })
    .from(recordComments)
    .where(and(inArray(recordComments.tableId, [...keys]), eq(recordComments.recordId, recordId)))
    .limit(1)
  return found.length > 0
}

/** What the threads of a run are written with. */
interface CommentRun {
  readonly app: Readonly<App>
  readonly context: SeedResolveContext
  /** The organisation the run seeds, in an app serving several. */
  readonly reach: OrganizationReach
}

/** Write one thread unless its record holds a comment; how many it wrote, and the index after. */
const writeThread = async (
  { app, context, reach }: CommentRun,
  index: SeedKeyIndex,
  thread: PlannedCommentThread
): Promise<{ readonly written: number; readonly index: SeedKeyIndex }> => {
  const resolved = await resolveReferenceId(context, index, thread.table, thread.key)
  const recordId = String(resolved.value)
  const table = (app.tables ?? []).find((candidate) => candidate.name === thread.table)
  const keys = commentTableKeysOf({ id: table?.id, name: thread.table })
  if (await holdsComment(context, keys, recordId)) return { written: 0, index: resolved.index }
  const organizationId = organizationHeldIn(reach, thread.table)
  const target = { table: thread.table, recordId, accounts: context.accounts, organizationId }
  const rows = rowsOf(target, thread.comments, null)
  if (organizationId === undefined) await context.client.insert(recordComments).values([...rows])
  else {
    await inReadWriteTransaction(context, async (tx) => {
      await holdOrganizationNamed(tx, context.dialect, organizationId)
      await tx.insert(recordComments).values([...rows])
    })
  }
  return { written: rows.length, index: resolved.index }
}

/**
 * Write every in-scope thread of the plan, in file order, and return the line
 * the run reports. No line when the folder holds no thread.
 */
export const writeSeedComments = async (
  run: CommentRun,
  index: SeedKeyIndex
): Promise<readonly string[]> => {
  const threads = threadsInScope(run.context)
  if (threads.length === 0) return []
  const outcome = await threads.reduce<
    Promise<{ written: number; threads: number; index: SeedKeyIndex }>
  >(
    (previous, thread) =>
      previous.then(async (carried) => {
        const done = await writeThread(run, carried.index, thread)
        return {
          written: carried.written + done.written,
          threads: carried.threads + (done.written > 0 ? 1 : 0),
          index: done.index,
        }
      }),
    Promise.resolve({ written: 0, threads: 0, index })
  )
  const kept = threads.length - outcome.threads
  return [
    `comment threads: wrote ${String(outcome.threads)} (${String(outcome.written)} comments), ` +
      `left ${String(kept)} that already held comments`,
  ]
}

/** The line a dry run prints for the threads it would write. */
export const dryRunCommentLines = (
  context: Pick<SeedResolveContext, 'plan'>
): readonly string[] => {
  const threads = threadsInScope(context)
  if (threads.length === 0) return []
  const comments = threads.reduce((total, thread) => total + countSeedComments(thread.comments), 0)
  return [
    `[dry-run] comment threads: would write ${String(threads.length)} (${String(comments)} comments) ` +
      'on records holding none',
  ]
}
