/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The author a seed record names, at write time.
 *
 * Planning leaves an author field only where a record names its author with
 * `@user:<email>` on a `created-by` field (`seed-authors.ts`), and resolving
 * the row turns that email into the account id. Here the author fields leave
 * the row, which writes no author column of its own, and the account becomes
 * the AUTHOR of the insert: the row is inserted with a session that names her,
 * so the engine stamps her as its creator and last writer, exactly as it
 * stamps the `--as` account. The session decides authorship and nothing else:
 * the seed writes with no role, so no read or write rule is judged for it.
 *
 * Only the seed writer builds that session, and only from the operator's own
 * seed files on disk: `sovrium seed` and an `app/seed` automation step (which
 * a webhook or a manual trigger may start inside `sovrium start`) both name an
 * author as `@user:<email>`, resolved against an existing account, so no
 * request can name a row's author.
 */

import { buildSyntheticSession } from '@/application/use-cases/automations/build-guest-session'
import { AUTHOR_FIELD_TYPES } from '@/application/use-cases/seed/seed-authors'
import { findSeedTable } from '@/application/use-cases/seed/seed-config'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { SeedTableConfig } from '@/application/use-cases/seed/seed-config'

/** A resolved row without its author fields, and the account it names as its author. */
export interface AuthoredRow {
  readonly fields: Readonly<Record<string, unknown>>
  readonly authorId: string | undefined
}

/** Split `fields` of `tableName` into what the row writes and the author it names. */
export const splitAuthor = (
  tables: readonly SeedTableConfig[],
  tableName: string,
  fields: Readonly<Record<string, unknown>>
): AuthoredRow => {
  const authorFields = (findSeedTable(tables, tableName)?.fields ?? []).filter((field) =>
    AUTHOR_FIELD_TYPES.has(field.type)
  )
  const author = authorFields
    .filter((field) => field.type === 'created-by')
    .map((field) => fields[field.name])
    .find((value): value is string => typeof value === 'string' && value !== '')
  const names = new Set(authorFields.map((field) => field.name))
  return {
    fields: Object.fromEntries(Object.entries(fields).filter(([name]) => !names.has(name))),
    authorId: author,
  }
}

/** The session a row is inserted with: its author's when it names one, else the run's. */
export const insertSession = (
  run: Readonly<UserSession>,
  authorId: string | undefined
): Readonly<UserSession> => (authorId === undefined ? run : buildSyntheticSession(authorId))

/** Rows that one session writes in one batch. */
export interface SessionBatch {
  readonly session: Readonly<UserSession>
  readonly rows: readonly Record<string, unknown>[]
}

/**
 * `rows` grouped by the session each is written with, in the order each
 * session first appears: an upsert inserts a row under its author's session
 * and updates a matched one under the run's, so a replay never rewrites who
 * created a row.
 */
export const sessionBatches = (
  rows: readonly Record<string, unknown>[],
  sessionOf: (row: Readonly<Record<string, unknown>>) => Readonly<UserSession>
): readonly SessionBatch[] => {
  const sessions = rows.map(sessionOf)
  const actors = [...new Set(sessions.map((session) => session.userId))]
  return actors.flatMap((actor) => {
    const session = sessions.find((candidate) => candidate.userId === actor)
    const batch = rows.filter((_, index) => sessions[index]?.userId === actor)
    return session === undefined ? [] : [{ session, rows: batch }]
  })
}
