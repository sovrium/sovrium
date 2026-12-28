/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One organisation as one ZIP: its people, the records of each table with
 * their comments and their history, and every file those name. Nothing of
 * another organisation is reachable while it is written.
 *
 * It is written as it is read, a page of records or one file at a time, so
 * its size is bounded by nothing but the organisation's own; a reader who
 * leaves stops it.
 */

import { Clock, Data, Effect, HashMap, Option, Ref, Stream } from 'effect'
import { OrganizationLifecycleRepository } from '@/application/ports/repositories/auth/organization-lifecycle-repository'
import { OrganizationMemberRepository } from '@/application/ports/repositories/auth/organization-member-repository'
import { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import {
  isStorageObjectNotFound,
  isStorageObjectTooLarge,
  StorageService,
  UNATTRIBUTED_BUCKET,
  type BucketBinding,
} from '@/application/ports/services/storage-service'
import { readRecordedIn } from '@/application/ports/services/stored-file-read'
import {
  zipStreamOf,
  type ZipPart,
} from '@/application/use-cases/automations/action-handlers/file/zip-stream'
import { storesOutOfReachSentence } from '@/domain/models/app/auth/organization-erasure-service'
import {
  exportFileName,
  fieldsWithPlaces,
  filesNamedBy,
  placeOfFile,
} from '@/domain/models/app/auth/organization-export-service'
import { reachOfOrganization } from '@/domain/models/app/auth/organization-reach-service'
import { belongsToOrganizations } from '@/domain/models/app/auth/organizations-service'
import { logWarning } from '@/infrastructure/logging/logger'
import { organizationRoleOf, ownedOrganization } from './active-organization'
import {
  exportedPagesOf,
  type ExportedPage,
  type ExportedRecord,
  type ExportingPerson,
} from './organization-export-records'
import type { App } from '@/domain/models/app'

/** How many records one file of the archive holds, and one read asks for. */
const RECORDS_PER_FILE = 500

/** How many people one read asks for. */
const PEOPLE_PER_READ = 500

/** One organisation to export, for whom. */
interface Exporting {
  readonly app: App
  readonly organization: { readonly id: string; readonly name: string }
  readonly person: ExportingPerson
  readonly recordsPerFile: number
}

/**
 * The files the operator asked for are in stores her settings do not reach: an
 * archive written from here would name them all as lost.
 */
export class OrganizationFilesOutOfReach extends Data.TaggedError('OrganizationFilesOutOfReach')<{
  readonly stores: readonly string[]
}> {
  override readonly message = `It cannot be exported from here: ${storesOutOfReachSentence(this.stores)}. Nothing was written.`
}

/** One file met while writing: its own name, and where it is in the archive unless no store holds it. */
interface MetFile {
  readonly name: string
  readonly place: string | undefined
}

/** Every file met, by its storage key. */
type Places = Ref.Ref<HashMap.HashMap<string, MetFile>>

interface WantedFile {
  readonly key: string
  readonly bucket: BucketBinding
  readonly name: string
}

const encoder = new TextEncoder()

const jsonPart = (name: string, value: unknown): ZipPart => ({
  name,
  bytes: encoder.encode(`${JSON.stringify(value, undefined, 2)}\n`),
})

/** Its people, in one file. */
const membersPart = ({ id }: Exporting['organization']) =>
  Stream.paginate(0, (offset) =>
    Effect.gen(function* () {
      const members = yield* OrganizationMemberRepository
      const page = yield* members.list(id, { limit: PEOPLE_PER_READ, offset })
      const read = offset + page.members.length
      const more = page.members.length > 0 && read < page.total
      return [page.members, more ? Option.some(read) : Option.none()] as const
    })
  ).pipe(
    Stream.runCollect,
    Effect.map((people) =>
      jsonPart(
        'members.json',
        people.map(({ name, email, role, joinedAt }) => ({
          name,
          email,
          role: organizationRoleOf(role),
          joinedAt: joinedAt.toISOString(),
        }))
      )
    )
  )

/** Every file the records of `page` and their comments name. */
const filesOfPage = (
  app: App,
  { table, everyFile, records }: ExportedPage
): readonly WantedFile[] =>
  records.flatMap(({ record, comments }): readonly WantedFile[] => [
    ...filesNamedBy(app, table, record.fields, everyFile),
    ...comments.flatMap(({ files }) =>
      files.map(({ storageKey, name }): WantedFile => ({
        key: storageKey,
        bucket: UNATTRIBUTED_BUCKET,
        name,
      }))
    ),
  ])

/** Whether the store holds nothing under `key` any more, as opposed to not answering. */
const isLost = (storage: StorageService['Service'], key: string) =>
  storage.statObject(key).pipe(
    Effect.as(false),
    Effect.catch((error) => Effect.succeed(isStorageObjectNotFound(error)))
  )

/**
 * The bytes of one file, or `undefined` when the store no longer holds what
 * its record names: one lost file never costs a customer the rest. A store
 * that does not answer fails the export instead.
 */
const bytesOf = Effect.fnUntraced(function* ({ key, bucket }: WantedFile) {
  const storage = yield* StorageService
  return yield* readRecordedIn(storage, key, bucket).pipe(
    Effect.catch((error) =>
      Effect.gen(function* () {
        const gone = isStorageObjectNotFound(error) || isStorageObjectTooLarge(error)
        if (!gone && !(yield* isLost(storage, key))) return yield* error
        yield* Effect.sync(() =>
          logWarning(`[organizations] a file is left out of an export: ${String(error.cause)}`)
        )
        return undefined
      })
    )
  )
})

/** The files of `wanted` not in the archive yet, each given its place as it is read. */
const fileParts = (wanted: readonly WantedFile[], places: Places) =>
  Stream.fromIterable(wanted).pipe(
    Stream.rechunk(1),
    Stream.mapEffect((file) =>
      Effect.gen(function* () {
        const known = yield* Ref.get(places)
        if (HashMap.has(known, file.key)) return []
        const bytes = yield* bytesOf(file)
        const place =
          bytes === undefined ? undefined : placeOfFile(HashMap.size(known) + 1, file.name)
        yield* Ref.update(places, HashMap.set(file.key, { name: file.name, place }))
        return bytes === undefined || place === undefined
          ? []
          : [{ name: place, bytes, packed: true } satisfies ZipPart]
      })
    ),
    Stream.flatMap((parts) => Stream.fromIterable(parts))
  )

/** One record as the archive writes it. */
const recordLine = (
  { table }: ExportedPage,
  { record, comments, history }: ExportedRecord,
  placeOf: (key: string) => string | undefined
) => ({
  id: record.id,
  createdAt: record.createdAt,
  updatedAt: record.updatedAt,
  fields: fieldsWithPlaces(table, record.fields, placeOf),
  comments: comments.map(({ recordId: _recordId, files, createdAt, ...comment }) => ({
    ...comment,
    createdAt: createdAt.toISOString(),
    files: files.map(({ storageKey, name }) => ({ name, file: placeOf(storageKey) ?? null })),
  })),
  history: history.map(({ recordId: _recordId, createdAt, ...entry }) => ({
    ...entry,
    createdAt: createdAt.toISOString(),
  })),
})

/** One page of records: its files first, so that each record can say where its own are. */
const partsOfPage = (app: App, page: ExportedPage, number: number, places: Places) =>
  Stream.concat(
    fileParts(filesOfPage(app, page), places),
    Stream.fromEffect(
      Effect.map(Ref.get(places), (known) => {
        const placeOf = (key: string) => Option.getOrUndefined(HashMap.get(known, key))?.place
        const suffix = number === 0 ? '' : `-${String(number + 1)}`
        return jsonPart(
          `records/${page.table.name}${suffix}.json`,
          page.records.map((record) => recordLine(page, record, placeOf))
        )
      })
    )
  )

/** Everything the archive holds, in the order it is written. */
const partsOf = ({ app, organization, person, recordsPerFile }: Exporting, places: Places) =>
  Stream.unwrap(
    Effect.gen(function* () {
      const exportedAt = new Date(yield* Clock.currentTimeMillis).toISOString()
      const tables = (app.tables ?? []).filter(({ name }) => belongsToOrganizations(app, name))
      const head = Stream.make(jsonPart('organization.json', { ...organization, exportedAt }))
      const records = Stream.fromIterable(tables).pipe(
        Stream.flatMap((table) =>
          exportedPagesOf(app, table, person, recordsPerFile).pipe(
            Stream.zipWithIndex,
            Stream.flatMap(([page, number]) => partsOfPage(app, page, number, places))
          )
        )
      )
      return head.pipe(
        Stream.concat(Stream.fromEffect(membersPart(organization))),
        Stream.concat(records)
      )
    })
  )

/**
 * An organisation's archive: what to save it as, its bytes as they are read,
 * and, once they were, the names of the files its records name that no store holds.
 */
const archiveOf = Effect.fnUntraced(function* (exporting: Exporting) {
  const places: Places = yield* Ref.make(HashMap.empty<string, MetFile>())
  const { app, organization, person } = exporting
  const holder =
    person.kind === 'owner' ? { userId: person.userId, role: 'owner' as const } : undefined
  const reach = reachOfOrganization(app, { id: organization.id, holder })
  return {
    fileName: exportFileName(organization.name),
    bytes: zipStreamOf(partsOf(exporting, places)).pipe(
      Stream.provideService(OrganizationBoundary, reach),
      Stream.withSpan('auth.organization-export')
    ),
    filesLeftOut: Effect.map(Ref.get(places), (known) =>
      [...HashMap.values(known)].flatMap(({ name, place }) => (place === undefined ? [name] : []))
    ),
  }
})

/**
 * The organisation she owns, to download. `undefined` for one that does not
 * exist, one she is not in, one that closed and one she does not own alike.
 */
export const exportOwnOrganization = Effect.fn('auth.export-own-organization')(function* (
  app: App,
  userId: string,
  organizationId: string
) {
  const membership = yield* ownedOrganization(userId, organizationId)
  if (membership === undefined) return undefined
  return yield* archiveOf({
    app,
    organization: { id: organizationId, name: membership.name },
    person: { kind: 'owner', userId },
    recordsPerFile: RECORDS_PER_FILE,
  })
})

/**
 * Any organisation still holding its records, open or closed, for the
 * operator: every record and every file of it, whoever may read them in the
 * app. `undefined` for one that does not exist or is erased; it fails while a
 * file of it is in a store the settings in force do not reach.
 */
export const exportOrganizationAsOperator = Effect.fn('auth.export-organization-as-operator')(
  function* (app: App, organizationId: string, recordsPerFile: number = RECORDS_PER_FILE) {
    const organizations = yield* OrganizationLifecycleRepository
    const standing = yield* organizations.find(organizationId)
    if (standing === undefined || standing.status === 'erased') return undefined
    const stores = yield* organizations.storesOutOfReach(organizationId)
    if (stores.length > 0) return yield* new OrganizationFilesOutOfReach({ stores })
    return yield* archiveOf({
      app,
      organization: { id: organizationId, name: standing.name ?? organizationId },
      person: { kind: 'operator' },
      recordsPerFile,
    })
  }
)
