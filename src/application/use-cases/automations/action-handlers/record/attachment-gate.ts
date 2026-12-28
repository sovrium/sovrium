/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The attachment-reference rule on an automation's record writes.
 *
 * A record step that writes a storage key into an attachment column is held to
 * the rule a write through the records API is held to
 * (`judgeAttachmentReferences`): the key must name a file catalogued in the
 * column's own bucket, and the writer must be allowed to download it. The
 * writer is the person the step writes as — the triggering person under
 * `runAs: 'triggering-user'`, the starter of a run started by hand. A step that
 * writes as nobody may reference only a file its own run stored in the
 * column's bucket (`run-written-files.ts`): any key that existed before the
 * run is refused, with the same message.
 *
 * A refused reference fails the step with the records API's one message, and
 * nothing is written: the check runs before any row is touched. On an update,
 * a key the record already holds in the same field is no new reference.
 *
 * An inline `{ name, content }` value is stored as a file, as the records API
 * stores one ({@link admitAttachments}): in the column's bucket, recorded as
 * uploaded by the person the step writes as (by nobody when it writes as the
 * app), held to the bucket's and the column's upload rules, and the column
 * then holds the key. A value the rules refuse fails the step.
 *
 * A file the run made for nobody in particular (a job serving every
 * organisation) becomes the file of the organisation whose record takes it
 * ({@link fileUnderRecordOrganization}): read, exported, closed and erased with it.
 */

import { Effect } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { StorageService, type StorageError } from '@/application/ports/services/storage-service'
import {
  attachmentFieldsOf,
  bucketForField,
} from '@/application/use-cases/buckets/attachment-fields'
import { uploadInlineAttachmentContent } from '@/application/use-cases/buckets/upload-inline-attachments'
import {
  judgeAttachmentReferences,
  type AttachmentReferenceRequirements,
  type AttachmentWriter,
} from '@/application/use-cases/buckets/validate-attachment-references'
import { readHeldAttachmentRows } from '@/application/use-cases/tables/held-attachment-rows'
import { SYSTEM_USER_ID } from '@/domain/models/app/auth/guest-session'
import { belongsToOrganizations } from '@/domain/models/app/auth/organizations-service'
import { toGrantingRole } from '@/domain/models/app/auth/roles/granting-role-service'
import { extractAttachmentReferences } from '@/domain/models/app/buckets/attachment-reference-service'
import { logError } from '@/infrastructure/logging/logger'
import { buildSystemSession } from '../../build-guest-session'
import {
  createRunWrittenFiles,
  recordInlineStored,
  type RunWrittenFiles,
} from '../run-written-files'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { FilesNamedBy } from '@/application/use-cases/buckets/files-named-by'
import type { CallerWriteRequest } from '@/application/use-cases/tables/permissions/caller-write-authority'
import type { App } from '@/domain/models/app'

/**
 * Who a step writing as `actorId` is judged as: the app for the durable system
 * actor — admitted only the files `written` records — otherwise that person
 * with their resolved role, judged against the roles `app` declares (a name it
 * no longer declares grants nothing). A role that cannot be read is no role at
 * all, which can only narrow what they may reference.
 */
const writerFor = (
  app: App,
  actorId: string,
  // A run with no ledger stored nothing: a fresh empty one per call, so no write can ever reach it.
  written: RunWrittenFiles = createRunWrittenFiles()
): Effect.Effect<AttachmentWriter, never, AuthRepository> =>
  actorId === SYSTEM_USER_ID
    ? Effect.succeed({ authenticated: true, app: { wroteThisRun: written.hasRunBytes } })
    : Effect.gen(function* () {
        const auth = yield* AuthRepository
        // effect-swallow: an unreadable role reads as no role, which narrows the writer's reach.
        const role = yield* auth.getUserRole(actorId).pipe(Effect.orElseSucceed(() => undefined))
        return role === undefined
          ? { authenticated: true, userId: actorId }
          : { authenticated: true, role: toGrantingRole(role, app), userId: actorId }
      })

/** The values a write request carries, or none for a delete. */
const valuesOf = (request: CallerWriteRequest): Readonly<Record<string, unknown>> | undefined =>
  request.op === 'create' ? request.fields : request.op === 'update' ? request.change : undefined

/** The writes a step is about to make, and who makes them. */
interface StepWrites {
  readonly app: App
  readonly actorId: string
  readonly requests: readonly CallerWriteRequest[]
  /** The files the step's run stored so far; absent, a nobody-writer may name none. */
  readonly written?: RunWrittenFiles | undefined
}

type Refused = { readonly status: 'failure'; readonly error: string }

/**
 * The failed outcome for a step whose writes reference a file the rule
 * refuses, or `undefined` when every reference is admissible. A catalog that
 * cannot be read fails the step too: an unjudged reference is never written.
 */
export const attachmentRefusal = (
  input: StepWrites
): Effect.Effect<Refused | undefined, never, AttachmentReferenceRequirements> =>
  Effect.flatMap(writerFor(input.app, input.actorId, input.written), (writer) =>
    refusalFor(input, writer)
  ).pipe(Effect.withSpan('automations.attachment-refusal'))

/** {@link attachmentRefusal}, once the writer the step is judged as is known. */
const refusalFor = (
  input: StepWrites,
  writer: AttachmentWriter
): Effect.Effect<Refused | undefined, never, AttachmentReferenceRequirements> =>
  Effect.gen(function* () {
    const rows = yield* Effect.forEach(
      input.requests.flatMap((request) => {
        const fields = valuesOf(request)
        // A step writing as nobody reads nothing: it keeps to its own run's files, no key is held.
        const recordIds =
          request.op === 'update' && input.actorId !== SYSTEM_USER_ID ? [request.recordId] : []
        return fields === undefined ? [] : [{ tableName: request.tableName, fields, recordIds }]
      }),
      ({ tableName, fields, recordIds }) =>
        // An update's record: a file a field of it already holds is no new reference.
        readHeldAttachmentRows({
          session: buildSystemSession(),
          app: input.app,
          tableName,
          recordIds,
          fields,
          // The person the step writes as: what her read serves her is what is held.
          servedTo: { userId: input.actorId },
        }).pipe(Effect.map((held) => ({ tableName, fields, held })))
    )
    const failures = yield* judgeAttachmentReferences({ app: input.app, writer, rows })
    const error = failures.find((failure) => failure !== undefined)?.message
    return error === undefined ? undefined : ({ status: 'failure', error } as const)
  })

/**
 * File `keys` under the organisation the step works in, when it attaches them
 * to a record of a customer table: a file of nobody becomes that customer's.
 * A shared table takes a file and leaves it nobody's.
 */
export const fileUnderRecordOrganization = (input: {
  readonly app: App
  readonly tableName: string
  readonly keys: readonly string[]
}): Effect.Effect<void, StorageError, StorageService | OrganizationBoundary> =>
  Effect.gen(function* () {
    if (input.keys.length === 0 || !belongsToOrganizations(input.app, input.tableName)) return
    yield* (yield* StorageService).fileUnderOrganization(input.keys)
  }).pipe(Effect.withSpan('automations.file-under-record-organization'))

/** The keys of the run's own files that `requests` attach to records of `tableName`. */
const ownKeysAttached = (input: {
  readonly app: App
  readonly tableName: string
  readonly requests: readonly CallerWriteRequest[]
  readonly written?: RunWrittenFiles | undefined
}): readonly string[] => {
  const { app, tableName, written } = input
  if (written === undefined) return []
  const scope = { app, tableName }
  return input.requests.flatMap((request) => {
    const fields = valuesOf(request) ?? {}
    return attachmentFieldsOf(scope).flatMap(({ name }) =>
      extractAttachmentReferences(fields[name]).filter((key) =>
        written.has(bucketForField(scope, name), key)
      )
    )
  })
}

/** A step's write once its attachments are judged: what to write and for whom, or why it fails. */
export type AttachmentAdmission =
  | Refused
  | {
      readonly status: 'admitted'
      readonly values: Record<string, unknown>
      /** Whom the files were judged for: the write is asked again for the same one. */
      readonly filesNamedBy: FilesNamedBy
    }

/**
 * Judge the references a step's write carries ({@link attachmentRefusal}),
 * file the run's own files among them under the record's organisation, then
 * store its inline `{ name, content }` values in their columns' buckets.
 * `values` is the payload `requests` write; what comes back in its place holds
 * each stored file's key where the inline value stood.
 */
export const admitAttachments = (
  input: StepWrites & {
    readonly tableName: string
    readonly values: Readonly<Record<string, unknown>>
  }
): Effect.Effect<AttachmentAdmission, never, AttachmentReferenceRequirements> =>
  Effect.gen(function* () {
    const judgedAs = yield* writerFor(input.app, input.actorId, input.written)
    const refused = yield* refusalFor(input, judgedAs)
    if (refused !== undefined) return refused
    const { app, tableName } = input
    const filed = yield* Effect.result(
      fileUnderRecordOrganization({ app, tableName, keys: ownKeysAttached(input) })
    )
    if (filed._tag === 'Failure') {
      logError('[automations] a file could not be filed with its record', filed.failure)
      return { status: 'failure', error: 'the storage catalog could not be written' } as const
    }
    const filesNamedBy = { asks: 'writer', writer: judgedAs } as const
    const writer = input.actorId === SYSTEM_USER_ID ? {} : { writerId: input.actorId }
    const scope = { app: input.app, tableName: input.tableName, ...writer }
    return yield* uploadInlineAttachmentContent({ scope, fields: { ...input.values } }).pipe(
      // A file stored from an inline value is this run's: a later step may attach it again.
      Effect.tap((stored) =>
        Effect.sync(() =>
          recordInlineStored(input.written, { scope, supplied: input.values, stored })
        )
      ),
      Effect.map((values): AttachmentAdmission => ({ status: 'admitted', values, filesNamedBy })),
      Effect.catch((error) =>
        Effect.succeed<AttachmentAdmission>({ status: 'failure', error: error.message })
      )
    )
  }).pipe(Effect.withSpan('automations.admit-attachments'))
