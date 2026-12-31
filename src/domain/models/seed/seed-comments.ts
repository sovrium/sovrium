/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The `seed/comments.yaml` file format — comment threads a seed run writes on
 * seeded records, so a demo opens on a discussion rather than on an empty
 * thread.
 *
 * ```yaml
 * comments:
 *   - record: '@invoices.inv-1041'
 *     thread:
 *       - author: '@user:ada@example.com'
 *         content: Can INV-1041 be paid in two instalments?
 *         at: '{{now-2d}}'
 *         replies:
 *           - author: '@user:admin@example.com'
 *             content: Yes, half now and half on 1 December.
 *       - content: Reminder sent to the client.   # no author: the app wrote it
 * ```
 *
 * ## Why a top-level `comments:` key
 *
 * A table can be named `comments`, and its seed file is `seed/comments.yaml`
 * with a `records:` list. The key tells the two apart, as `users:` does for
 * accounts: a threads file carries no `records:`, and a table file carries no
 * `comments:`.
 *
 * ## The record is a seed reference
 *
 * `record` is written `@<table>.<key>`, the form every other reference of a
 * seed folder uses, never a numeric id: the id is the database's choice, and a
 * data set replayed against another database must name the same row.
 *
 * ## Replies are one level deep
 *
 * A thread nests a reply under the comment it answers, and a reply carries no
 * replies of its own: the comments thread draws one level of replies, so a
 * deeper one would be written and never shown.
 */

import { Schema } from 'effect'
import { parseSeedReference, parseUserReference } from './references'

/** The longest comment the comments API stores. */
const MAX_SEED_COMMENT_LENGTH = 10_000

const contentField = Schema.String.pipe(
  Schema.annotate({
    description: 'The comment text, 1 to 10,000 characters.',
  }),
  Schema.check(Schema.isNonEmpty({ message: 'content must not be empty' })),
  Schema.check(
    Schema.isMaxLength(MAX_SEED_COMMENT_LENGTH, {
      message: 'content must be at most 10,000 characters',
    })
  )
)

const authorField = Schema.optional(
  Schema.String.pipe(
    Schema.annotate({
      description:
        'Who wrote the comment, as @user:<email>: an account of seed/users.yaml or one that already exists. Omitted: the app wrote it.',
    }),
    Schema.check(
      Schema.makeFilter((author) =>
        parseUserReference(author) === undefined
          ? `"${author}" is not an account reference: write it @user:<email>.`
          : true
      )
    )
  )
)

const atField = Schema.optional(
  Schema.String.pipe(
    Schema.annotate({
      description:
        'When the comment was written: a relative date token such as {{now-2h}} or {{today-3d 09:30}}, or an ISO 8601 instant. Omitted: the run writes the thread in file order.',
    }),
    Schema.check(Schema.isNonEmpty({ message: 'at must not be empty' }))
  )
)

/** A reply: a comment answering another, with no replies of its own. */
const SeedCommentReplySchema = Schema.Struct({
  author: authorField,
  content: contentField,
  at: atField,
}).pipe(
  Schema.annotate({
    title: 'Seed Comment Reply',
    description: 'A reply to a seeded comment. A reply carries no replies of its own.',
  })
)

/** A top-level comment of a seeded thread, with its replies. */
const SeedCommentSchema = Schema.Struct({
  author: authorField,
  content: contentField,
  at: atField,
  replies: Schema.optional(
    Schema.Array(SeedCommentReplySchema).pipe(
      Schema.annotate({ description: 'Replies to this comment, in the order they were written.' })
    )
  ),
}).pipe(
  Schema.annotate({
    title: 'Seed Comment',
    description: 'One top-level comment of a seeded thread.',
  })
)

/** One record's thread. */
const SeedCommentThreadSchema = Schema.Struct({
  record: Schema.String.pipe(
    Schema.annotate({
      description: 'The seeded record the thread belongs to, as @<table>.<key>.',
    }),
    Schema.check(
      Schema.makeFilter((record) =>
        parseSeedReference(record) === undefined
          ? `"${record}" is not a record reference: write it @<table>.<key>.`
          : true
      )
    )
  ),
  thread: Schema.Array(SeedCommentSchema).pipe(
    Schema.annotate({ description: 'The comments of the thread, in the order they were written.' }),
    Schema.check(Schema.isMinLength(1, { message: 'thread must hold at least one comment' }))
  ),
}).pipe(
  Schema.annotate({
    title: 'Seed Comment Thread',
    description: 'The comments a seed run writes on one record.',
  })
)

/** The decoded contents of `seed/comments.yaml`. */
export const SeedCommentsFileSchema = Schema.Struct({
  comments: Schema.Array(SeedCommentThreadSchema).pipe(
    Schema.annotate({
      description: 'Comment threads, written after every table is seeded.',
    })
  ),
}).pipe(
  Schema.annotate({
    title: 'Seed Comments File',
    description: 'Comment threads for a seed run, under a top-level comments: key.',
  })
)

/**
 * True when a parsed seed file is a threads file rather than a table file.
 *
 * Decided by the keys alone, before either schema runs, so a malformed threads
 * file is reported against the threads shape rather than as "missing records".
 */
export const isSeedCommentsFile = (parsed: unknown): boolean =>
  typeof parsed === 'object' &&
  parsed !== null &&
  !Array.isArray(parsed) &&
  'comments' in parsed &&
  !('records' in parsed)
