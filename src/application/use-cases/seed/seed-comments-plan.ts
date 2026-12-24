/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The comment threads of a seed folder (`seed/comments.yaml`), checked against
 * the plan before anything is written.
 *
 * A thread names its record as `@<table>.<key>`, a key some seed file of the
 * run declares, and each comment its author as `@user:<email>` and its date as
 * a relative token or an instant. Every one of them is settled here, so an
 * unknown record or date refuses the run with nothing written, as an unknown
 * link does in a table file. An unknown author is refused with the accounts
 * (`commentAuthorRefusals`), once the run knows which accounts exist.
 */

import {
  expandSeedStringValue,
  parseSeedReference,
  parseUserReference,
  type SeedCommentsFileSchema,
} from '@/domain/models/seed'
import type { SeedPlan, SeedPlanResult } from './seed-plan'

/** One comments file as read: its name, and its decoded threads. */
export interface LoadedSeedComments {
  readonly fileName: string
  readonly threads: (typeof SeedCommentsFileSchema.Type)['comments']
}

/** One comment, its author an email (none: the app wrote it) and its date settled. */
export interface PlannedSeedComment {
  readonly author: string | undefined
  readonly content: string
  readonly at: Readonly<Date>
  readonly replies: readonly PlannedSeedComment[]
}

/** One record's thread, ready to write. */
export interface PlannedCommentThread {
  /** Where the thread was declared, as every refusal names it: `comments.yaml, thread 2 (@orders.ord-1044)`. */
  readonly where: string
  readonly table: string
  readonly key: string
  readonly comments: readonly PlannedSeedComment[]
}

type RawComment = LoadedSeedComments['threads'][number]['thread'][number]

type Planned<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly errors: readonly string[] }

/** The instant `at` names: a relative token against the run, or an ISO 8601 instant. */
const instantOf = (at: string | undefined, runAt: Readonly<Date>): Readonly<Date> | string => {
  if (at === undefined) return new Date(runAt.getTime())
  const expanded = expandSeedStringValue(at, runAt)
  if (!expanded.ok) return expanded.reason
  const millis = Date.parse(expanded.value)
  return /^\d{4}-\d{2}-\d{2}/.test(expanded.value) && Number.isFinite(millis)
    ? new Date(millis)
    : `at "${at}" is not a date. Write a relative date such as {{now-2h}} or {{today-3d 09:30}}, or an ISO 8601 instant.`
}

/** One comment and its replies, or every reason one of them is refused. */
const planComment = (
  raw: RawComment,
  where: string,
  runAt: Readonly<Date>
): Planned<PlannedSeedComment> => {
  const at = instantOf(raw.at, runAt)
  const replies = (raw.replies ?? []).map((reply) => planComment(reply, where, runAt))
  const errors = [
    ...(typeof at === 'string' ? [`${where}: ${at}`] : []),
    ...replies.flatMap((reply) => (reply.ok ? [] : reply.errors)),
  ]
  if (errors.length > 0 || typeof at === 'string') return { ok: false, errors }
  return {
    ok: true,
    value: {
      author: raw.author === undefined ? undefined : parseUserReference(raw.author),
      content: raw.content,
      at,
      replies: replies.flatMap((reply) => (reply.ok ? [reply.value] : [])),
    },
  }
}

/** Whether some seed file of the run declares `table.key`. */
const declares = (plan: SeedPlan, table: string, key: string): boolean =>
  plan.tables.some(
    (planned) => planned.name === table && planned.records.some((record) => record.key === key)
  )

/** One thread, or every reason it is refused. */
const planThread = (
  file: LoadedSeedComments,
  position: number,
  plan: SeedPlan,
  runAt: Readonly<Date>
): Planned<PlannedCommentThread> => {
  const raw = file.threads[position]!
  const where = `${file.fileName}, thread ${String(position + 1)} (${raw.record})`
  const reference = parseSeedReference(raw.record)
  if (reference === undefined || !declares(plan, reference.table, reference.key)) {
    return {
      ok: false,
      errors: [
        `${where}: no seed file declares the record ${raw.record}. ` +
          'Name a record a table file of the seed folder lists, as @<table>.<key>.',
      ],
    }
  }
  const comments = raw.thread.map((comment) => planComment(comment, where, runAt))
  const errors = comments.flatMap((comment) => (comment.ok ? [] : comment.errors))
  if (errors.length > 0) return { ok: false, errors }
  return {
    ok: true,
    value: {
      where,
      ...reference,
      comments: comments.flatMap((comment) => (comment.ok ? [comment.value] : [])),
    },
  }
}

/**
 * A plan carrying the comment threads of `files`, or every refusal they raise.
 * A refused plan passes through unchanged: its refusals come first.
 */
export const withSeedComments = (
  planned: SeedPlanResult,
  files: readonly LoadedSeedComments[],
  runAt: Readonly<Date>
): SeedPlanResult => {
  if (!planned.ok || files.length === 0) return planned
  const threads = files.flatMap((file) =>
    file.threads.map((_, position) => planThread(file, position, planned.plan, runAt))
  )
  const errors = threads.flatMap((thread) => (thread.ok ? [] : thread.errors))
  if (errors.length > 0) return { ok: false, errors }
  const comments = threads.flatMap((thread) => (thread.ok ? [thread.value] : []))
  return { ...planned, plan: { ...planned.plan, comments } }
}

/** Every author of a thread, replies included, in file order. */
const authorsOf = (comments: readonly PlannedSeedComment[]): readonly string[] =>
  comments.flatMap((comment) => [
    ...(comment.author === undefined ? [] : [comment.author]),
    ...authorsOf(comment.replies),
  ])

/**
 * A refusal for every comment author no account has, `known` holding every
 * email that will have an account once accounts are written, lower-cased.
 */
export const commentAuthorRefusals = (
  threads: readonly PlannedCommentThread[],
  known: ReadonlySet<string>
): readonly string[] =>
  threads.flatMap((thread) =>
    [...new Set(authorsOf(thread.comments))]
      .filter((email) => !known.has(email.toLowerCase()))
      .map(
        (email) =>
          `${thread.where}: a comment names @user:${email}, but no account has the email ` +
          `"${email}". Create it with sovrium admin create, or list it in seed/users.yaml.`
      )
  )

/** How many comments the threads hold, replies included. */
export const countSeedComments = (comments: readonly PlannedSeedComment[]): number =>
  comments.reduce((total, comment) => total + 1 + countSeedComments(comment.replies), 0)
