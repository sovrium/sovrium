/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the organisations an app serves ask of a file a record write names,
 * beside its bucket and the writer's permission (`validate-attachment-references.ts`).
 *
 * A file filed under another organisation is absent from the catalogue the
 * writer reads, so nothing here sees one. Two questions are left:
 *
 * - a file filed under none is named only by staff, by whoever is shown it by a
 *   record of a table they all share (`readsFileOfNobody`; a public bucket opens
 *   it to be read alone), and by the person working in no organisation who sent
 *   it, in a record she creates in such a table;
 * - a write opening an organisation names only a file one of its givers sent and
 *   that no record names yet.
 *
 * Each is asked once per file, whatever the number of rows naming it, and never
 * for a write that names neither kind.
 */

import { Effect } from 'effect'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import { belongsToOrganizations } from '@/domain/models/app/auth/organizations-service'
import { readsFileOfNobody } from './files-of-nobody'
import type { StoredFileFacts } from '@/application/ports/services/stored-file-owner'
import type { App } from '@/domain/models/app'
import type { Bucket } from '@/domain/models/app/buckets'

/** The new files one column of one row names, with what the row is. */
export interface NamingColumn {
  readonly keys: readonly string[]
  readonly tableName: string
  /** Whether the row is a new one: an update says so even when its row could not be read. */
  readonly creates: boolean
  /** The accounts whose files an opening may give; absent for every other write. */
  readonly givenBy?: readonly string[] | undefined
}

/** Who names the files of one bucket. */
interface NamingWriter {
  readonly app: App
  readonly bucket: Bucket | undefined
  /** The signed-in writer; `undefined` signed out. */
  readonly userId: string | undefined
  /** A step writing as nobody, which keeps to what its own run stored. */
  readonly asApp: boolean
}

type CataloguedFiles = ReadonlyMap<string, StoredFileFacts>

/** What the organisations answer about one file named in one column. */
export type OrganizationAnswer =
  | { readonly admits: boolean }
  /** The records naming the file could not be read: nobody can say it is free to give. */
  | { readonly unread: unknown }

const ADMITS: OrganizationAnswer = { admits: true }
const REFUSES: OrganizationAnswer = { admits: false }

/** The files of `columns` that `asked` selects, each once. */
const filesOf = (
  columns: readonly NamingColumn[],
  files: CataloguedFiles,
  asked: (column: NamingColumn, facts: StoredFileFacts) => boolean
): readonly string[] => [
  ...new Set(
    columns.flatMap((column) =>
      column.keys.filter((key) => {
        const facts = files.get(key)
        return facts !== undefined && asked(column, facts)
      })
    )
  ),
]

/**
 * Whether one of `givers` may give the file: one filed under an organisation is
 * only its own sender's to give, from the one she works in, and a file somebody
 * else sent is nobody's to give, whoever reads it.
 */
const isGiversOwn = (
  givers: readonly string[],
  { uploadedBy, ofNobody }: StoredFileFacts,
  userId: string | undefined
): boolean =>
  uploadedBy !== undefined &&
  givers.includes(uploadedBy) &&
  (ofNobody === true || uploadedBy === userId)

/** Whether a record of any table names the file at `key`, the trash included. */
const namedAlready = (app: App, key: string) =>
  TableRepository.use((tables) => tables.isFileNamedByAnyRecord(app, key)).pipe(
    Effect.map((named): OrganizationAnswer => (named ? REFUSES : ADMITS)),
    // effect-swallow: the failure is the answer, which the judge turns into an unavailable storage.
    Effect.catch((unread) => Effect.succeed<OrganizationAnswer>({ unread }))
  )

/**
 * The answer of the organisations for each file the `columns` of one bucket
 * name, `files` being what the catalogue records of them. A file the catalogue
 * does not hold is admitted here: its absence already refuses it.
 */
export const organizationAnswers = Effect.fn('buckets.referenced-file-organization')(function* (
  writer: NamingWriter,
  columns: readonly NamingColumn[],
  files: CataloguedFiles
) {
  const { app, bucket, userId, asApp } = writer
  const { kind } = yield* OrganizationBoundary
  const isOwnInNewSharedRecord = (column: NamingColumn, { uploadedBy }: StoredFileFacts) =>
    kind === 'none' &&
    userId !== undefined &&
    uploadedBy === userId &&
    column.creates &&
    !belongsToOrganizations(app, column.tableName)
  const asksShown = (column: NamingColumn, facts: StoredFileFacts) =>
    column.givenBy === undefined &&
    !asApp &&
    facts.ofNobody === true &&
    !isOwnInNewSharedRecord(column, facts)
  const opened = new Map(
    bucket === undefined
      ? []
      : yield* Effect.forEach(filesOf(columns, files, asksShown), (key) =>
          Effect.map(
            readsFileOfNobody({ app, bucket, userId }, 'attach', key),
            (shown) => [key, shown ? ADMITS : REFUSES] as const
          )
        )
  )
  const free = new Map(
    yield* Effect.forEach(
      filesOf(
        columns,
        files,
        ({ givenBy }, facts) => givenBy !== undefined && isGiversOwn(givenBy, facts, userId)
      ),
      (key) => Effect.map(namedAlready(app, key), (answer) => [key, answer] as const)
    )
  )
  return (column: NamingColumn, key: string): OrganizationAnswer => {
    const facts = files.get(key)
    if (facts === undefined) return ADMITS
    if (column.givenBy === undefined) {
      return asksShown(column, facts) ? (opened.get(key) ?? REFUSES) : ADMITS
    }
    return isGiversOwn(column.givenBy, facts, userId) ? (free.get(key) ?? REFUSES) : REFUSES
  }
})
