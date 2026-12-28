/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The record given with the opening of a customer organisation, held to what an
 * ordinary create of its table is held to: the same rules, run by the same code
 * (`record-rules.ts`, the table's business rules and the link check), before
 * anything of the organisation is written.
 *
 * - The one who sends the opening is judged, with the roles its owner will hold.
 *   Nothing she reads through the organisation she works in counts: the record
 *   is another organisation's.
 * - A file it names is one she sent, or, when staff open one for somebody, one
 *   that person sent; one no record uses. It becomes the new organisation's just
 *   before the record is written, and goes back if the record is not.
 * - A file it carries is stored once every rule has passed, and removed again
 *   unless the organisation is opened.
 *
 * Files are judged and stored within the organisation she works in, where a form
 * sends them before the new one exists. Staff read every organisation's files
 * and may give none of them, so they are judged as working in none.
 *
 * Cost: a record naming no file, no link and no person reads nothing here.
 */

import { Effect } from 'effect'
import {
  OrganizationBoundary,
  withinReach,
} from '@/application/ports/services/organization-boundary'
import { StorageService } from '@/application/ports/services/storage-service'
import { buildSyntheticSession } from '@/application/use-cases/automations/build-guest-session'
import {
  attachmentFieldsOf,
  bucketForField,
} from '@/application/use-cases/buckets/attachment-fields'
import { removingFilesUnlessWritten } from '@/application/use-cases/buckets/remove-files-of-stopped-write'
import { ATTACHMENT_REFERENCE_REFUSAL } from '@/application/use-cases/buckets/validate-attachment-references'
import { refuseUnreadableLinkTargets } from '@/application/use-cases/tables/link-target-check'
import { authorizeBusinessRules } from '@/application/use-cases/tables/permissions/business-rule-gate'
import { provideValidationContext } from '@/application/use-cases/tables/record-rule-context'
import {
  checkRecordCreationValues,
  storeRecordAttachments,
} from '@/application/use-cases/tables/record-rules'
import { checkedWriteValues } from '@/application/use-cases/tables/record-write-values'
import { FieldStorageError, FieldValidationError } from '@/domain/errors/field-rule-error'
import { reachOfNobody } from '@/domain/models/app/auth/organization-reach-service'
import { asOwnerToBe } from '@/domain/models/app/auth/organization-record-service'
import { isAdminEquivalent } from '@/domain/models/app/auth/roles'
import { extractAttachmentReferences } from '@/domain/models/app/buckets/attachment-reference-service'
import { logError } from '@/infrastructure/logging/logger'
import type { App } from '@/domain/models/app'
import type { OrganizationReach } from '@/domain/models/app/auth/organization-reach-service'

type Values = Readonly<Record<string, unknown>>

/** Who sends an opening, and whose the organisation will be. */
export interface OpeningAuthor {
  readonly app: App
  readonly userId: string
  /** The role she is judged as, with the groups she is in. */
  readonly role: string
  readonly groups: readonly string[]
  readonly ownerId: string
}

/** The record of an opening: the table it is filed in and its values. */
export interface OpeningRecord {
  readonly table: string
  readonly values: Values
}

/** A stored file a value of the record names, under the field naming it. */
interface NamedFile {
  readonly field: string
  readonly bucket: string
  readonly key: string
}

/** The files a record gives to its organisation, and the reach they were judged in. */
interface GivenFiles {
  readonly files: readonly NamedFile[]
  readonly from: OrganizationReach
}

/** A record every rule let through, its files stored, waiting for its organisation. */
export interface JudgedRecord extends OpeningRecord {
  readonly given: GivenFiles
}

/** Where the files of an opening are judged, stored and given back: where she works, or nowhere. */
const reachOfFiles = (app: App) =>
  Effect.map(OrganizationBoundary, (reach) => (reach.kind === 'one' ? reach : reachOfNobody(app)))

/** The accounts whose files she may give: herself, and the owner she opens it for. */
const giversOf = ({ userId, ownerId }: OpeningAuthor): readonly string[] => [
  ...new Set([userId, ownerId]),
]

const asWriter = (author: OpeningAuthor, table: string) => {
  const { role, groups } = asOwnerToBe(author)
  return provideValidationContext(author.app, table, {
    ...{ role, groups, signedOut: false, id: author.userId },
    filesGivenBy: giversOf(author),
  })
}

/**
 * Hold the values to every rule an ordinary create holds them to, as the one who
 * sends them. Answers the values to write; nothing is written or stored.
 */
export const judgeOpeningRecord = Effect.fn('auth.judge-opening-record')(function* (
  author: OpeningAuthor,
  { table, values }: OpeningRecord
) {
  const { app, userId } = author
  const { role, groups } = asOwnerToBe(author)
  const taken = yield* checkRecordCreationValues({ ...values }).pipe(
    asWriter(author, table),
    withinReach(yield* reachOfFiles(app))
  )
  const checked = yield* checkedWriteValues(app, table, taken)
  const session = buildSyntheticSession(userId)
  yield* authorizeBusinessRules({
    ...{ app, tableName: table, userId, userRole: role, userGroups: groups },
    writes: [{ op: 'create', change: checked }],
  }).pipe(
    Effect.andThen(
      refuseUnreadableLinkTargets({
        ...{ app, session, tableName: table, reader: { session, role, groups } },
        writes: [{ fields: checked }],
        also: { people: giversOf(author), staff: isAdminEquivalent(role, app) },
      })
    ),
    withinReach(reachOfNobody(app))
  )
  return { table, values: checked } satisfies OpeningRecord
})

/** Every stored file the values name, by field. */
const filesNamed = (app: App, { table, values }: OpeningRecord): readonly NamedFile[] => {
  const scope = { app, tableName: table }
  return attachmentFieldsOf(scope).flatMap(({ name }) =>
    extractAttachmentReferences(values[name]).map((key) => ({
      ...{ key, field: name },
      bucket: bucketForField(scope, name),
    }))
  )
}

/**
 * Store the files the judged record carries, then `open` the organisation with
 * it. The files are removed again unless it was opened.
 */
export const withFilesOfOpening = Effect.fn('auth.with-files-of-opening')(function* <
  A extends { readonly kind: string },
  E,
  R,
>(
  author: OpeningAuthor,
  record: OpeningRecord,
  open: (record: JudgedRecord) => Effect.Effect<A, E, R>
) {
  const { app } = author
  const callerReach = yield* OrganizationBoundary
  const from = yield* reachOfFiles(app)
  const program = storeRecordAttachments({ ...record.values }).pipe(
    asWriter(author, record.table),
    Effect.flatMap((values) => {
      const stored = { table: record.table, values }
      const given = { from, files: filesNamed(app, stored) }
      return open({ ...stored, given }).pipe(withinReach(callerReach))
    })
  )
  return yield* removingFilesUnlessWritten(program, ({ kind }) => kind === 'created').pipe(
    withinReach(from)
  )
})

const unreadable =
  ({ field }: NamedFile) =>
  (cause: unknown) =>
    new FieldStorageError({
      message: `Storage is unavailable: the file could not be given to the organisation for field '${field}'`,
      field,
      cause,
    })

const keysOf = (files: readonly NamedFile[]): readonly string[] => files.map(({ key }) => key)

/** The files no organisation holds, read in the one she works in; all of them where she works in none. */
const heldByNobody = Effect.fnUntraced(function* (files: readonly NamedFile[]) {
  const reach = yield* OrganizationBoundary
  if (reach.kind !== 'one') return files
  const storage = yield* StorageService
  const facts = yield* Effect.forEach(files, (file) =>
    Effect.map(storage.catalogFacts([file.key], file.bucket), (found) => ({
      ...{ file, nobodys: found.get(file.key)?.ofNobody === true },
    }))
  )
  return facts.flatMap(({ file, nobodys }) => (nobodys ? [file] : []))
})

/** Refuse a file that is not the new organisation's once given: another opening took it meanwhile. */
const refuseFilesTaken = Effect.fnUntraced(function* (files: readonly NamedFile[]) {
  const storage = yield* StorageService
  const given = yield* storage.catalogBuckets(keysOf(files))
  const taken = files.find(({ key }) => !given.has(key))
  if (taken === undefined) return
  return yield* new FieldValidationError({
    message: ATTACHMENT_REFERENCE_REFUSAL,
    field: taken.field,
  })
})

/**
 * Give the files of `record` to the organisation just opened, then `file` the
 * record naming them: an automation the record starts reads them as its own. Each
 * goes back where it was when the record is not written. Run it within the new
 * organisation.
 */
export const givingFilesTo = Effect.fn('auth.give-files-to-organization')(function* <A, E, R>(
  target: {
    readonly app: App
    readonly organizationId: string
    readonly given: GivenFiles
  },
  file: Effect.Effect<A, E, R>
) {
  const { app, organizationId, given } = target
  const { files, from } = given
  const [first] = files
  if (first === undefined) return yield* file
  const storage = yield* StorageService
  const nobodys = yield* heldByNobody(files).pipe(withinReach(from))
  const hers = files.filter((one) => !nobodys.includes(one))
  const giveBack = Effect.all(
    [
      storage.fileUnderOrganization(keysOf(hers), organizationId).pipe(withinReach(from)),
      storage
        .fileUnderOrganization(keysOf(nobodys), organizationId)
        .pipe(withinReach(reachOfNobody(app))),
    ],
    { discard: true }
  ).pipe(
    // effect-swallow: the opening's own failure is the one the caller is told; a file left with an organisation that is gone is logged for the operator.
    Effect.catchCause((cause) =>
      Effect.sync(() =>
        logError('[organizations] a file given to an organisation could not be given back', cause, {
          'sovrium.organization.id': organizationId,
        })
      )
    )
  )
  return yield* storage
    .fileUnderOrganization(keysOf(files), from.kind === 'one' ? from.organizationId : undefined)
    .pipe(
      Effect.andThen(refuseFilesTaken(files)),
      Effect.mapError((error) =>
        error._tag === 'FieldValidationError' ? error : unreadable(first)(error)
      ),
      Effect.andThen(file),
      Effect.onError(() => giveBack)
    )
})
