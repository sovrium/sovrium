/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Whether the feature that keeps a stored file opens it to a caller: THE one
 * question every road to a file of an engine folder asks (a download, a link, a
 * page's preview, a reference in a record, a run someone starts by hand).
 *
 * - A chat attachment and a comment's file are served by their own routes only.
 * - A signed document, its proof and a mark captured on a record open for
 *   whoever reads the record and the field each was written in, as the records
 *   API judges her, a visitor included; and for an administrator who reads the
 *   request's evidence, its record kept or not. Every other file of that folder
 *   is an administrator's, and so is one whose record or flow is gone.
 * - A browser screenshot in the `system` bucket opens for whoever reads its run.
 *   Any other file an app stored beside them is its bucket's.
 *
 * It comes on top of the bucket's own permission: the caller asks both, and
 * neither widens the other. A file of no feature costs nothing here. Every
 * lookup that fails is logged and opens nothing.
 */

import { Effect } from 'effect'
import { SignatureRequestRepository } from '@/application/ports/repositories/signatures/signature-request-repository'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import {
  isStorageObjectNotFound,
  StorageService,
} from '@/application/ports/services/storage-service'
import { buildSystemSession } from '@/application/use-cases/automations/build-guest-session'
import { findReadableRun } from '@/application/use-cases/automations/run-access'
import { administratorReadsEvidence } from '@/application/use-cases/signatures/read-signature-request'
import { callerReadsRecordField } from '@/application/use-cases/tables/permissions/caller-record-gate'
import { getUserRole } from '@/application/use-cases/tables/user-role'
import { engineKeyForm } from '@/domain/kernel/identity/storage-key'
import { isGuestSession, isSystemSession } from '@/domain/models/app/auth/guest-session'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import {
  isBrowserArtifactKey,
  runIdOfArtifactKey,
} from '@/domain/models/app/automations/actions/browser/browser-artifact-service'
import { engineOwnerOf } from '@/domain/models/app/buckets/engine-file-service'
import {
  signatureFileField,
  signatureFileOf,
  type SignatureFile,
} from '@/domain/models/app/signatures/signature-file-owner-service'
import { findTableByName } from '@/domain/models/app/tables/table-lookup-service'
import { logError } from '@/infrastructure/logging/logger'
import type {
  AuthDatabaseError,
  AuthRepository,
} from '@/application/ports/repositories/auth/auth-repository'
import type {
  AutomationApprovalDatabaseError,
  AutomationApprovalRepository,
} from '@/application/ports/repositories/automations/automation-approval-repository'
import type {
  AutomationRunDatabaseError,
  AutomationRunRepository,
} from '@/application/ports/repositories/automations/automation-run-repository'
import type { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { StorageError } from '@/application/ports/services/storage-service'
import type { DatabaseError } from '@/domain/errors'
import type { App } from '@/domain/models/app'

/** Who asks for a file of an engine folder. */
export interface EngineFileReader {
  readonly app: App
  /** The bucket the file is asked for in. */
  readonly bucket: { readonly name: string }
  /** The signed-in account; `undefined` (or a reserved id) is a visitor. */
  readonly userId: string | undefined
  /** Her account role, when the road already knows it; otherwise it is looked up. */
  readonly role?: string | undefined
  /**
   * How her session was opened, when the road knows it: a run is read by who
   * reads it on that session. Left out, she is asked as on a password's.
   */
  readonly signInMethod?: string | null | undefined
}

/** What asking a feature about one of its files needs. */
export type EngineFileRequirements =
  | AuthRepository
  | AutomationApprovalRepository
  | AutomationRunRepository
  | DataSourceRepository
  | OrganizationBoundary
  | SignatureRequestRepository
  | StorageService
  | TableRepository

/** The account `userId` names, or `undefined` for nobody signed in and the engine's reserved ids. */
const accountOf = (userId: string | undefined): string | undefined =>
  userId === undefined || isGuestSession(userId) || isSystemSession(userId) ? undefined : userId

/** Whether she reads the field of the request's record the file was written in. */
const readsSignedField = (reader: EngineFileReader, file: SignatureFile) =>
  Effect.gen(function* () {
    const { app } = reader
    const { kind, requestId } = file
    if (kind === undefined) return false
    const request = yield* (yield* SignatureRequestRepository).read(requestId)
    if (request === undefined) return false
    const { tableName, recordId } = request
    const field = signatureFileField(app.signatures, request, kind)
    if (field === undefined || findTableByName(app.tables, tableName) === undefined) return false
    const record = yield* (yield* TableRepository).getRecord(
      buildSystemSession(),
      tableName,
      recordId
    )
    if (record === null) return false
    const userId = accountOf(reader.userId)
    return yield* callerReadsRecordField({ app, tableName, userId, record, field })
  })

/** Whether the signing file at `key` opens to her: an administrator first, then her record. */
const signatureFileOpensTo = (reader: EngineFileReader, key: string) =>
  Effect.gen(function* () {
    const { app } = reader
    const file = signatureFileOf(key)
    const userId = accountOf(reader.userId)
    const role = reader.role ?? (userId === undefined ? undefined : yield* getUserRole(userId, app))
    // A key naming no request asks for the evidence of none: an administrator of every one reads it.
    const requestId = file?.requestId ?? key
    if (role !== undefined && (yield* administratorReadsEvidence({ app, role, requestId }))) {
      return true
    }
    return file === undefined ? false : yield* readsSignedField(reader, file)
  })

/**
 * Whether the bucket stores a screenshot a run took at `key`: a picture nobody
 * uploaded, under the key a run gives one. A key it does not hold is none, so
 * an upload may name it. Read whatever organisation the file is of: its run
 * says who reads it.
 */
const isStoredScreenshot = (bucketName: string, key: string) =>
  Effect.gen(function* () {
    const storage = yield* StorageService
    const row = yield* storage.getMetadata(key, bucketName)
    return row.uploadedBy === undefined && isBrowserArtifactKey(key)
  }).pipe(
    withinReach(NEUTRAL_REACH),
    Effect.catchIf(isStorageObjectNotFound, () => Effect.succeed(false))
  )

/**
 * Whether the run that took the screenshot at `key` is one she reads. Both
 * reads are made whatever the answer, as {@link findReadableRun} makes its own.
 */
const screenshotOpensTo = (reader: EngineFileReader, key: string) =>
  Effect.gen(function* () {
    const { app, bucket, userId, signInMethod } = reader
    const runId = runIdOfArtifactKey(engineKeyForm(key))
    const account = accountOf(userId)
    const [taken, readable] = yield* Effect.all(
      [
        isStoredScreenshot(bucket.name, key),
        runId === undefined || account === undefined
          ? Effect.undefined
          : findReadableRun({ runId, userId: account, signInMethod, app }),
      ],
      { concurrency: 2 }
    )
    return !taken || readable !== undefined
  })

/** The feature's own answer, its lookups still able to fail. */
const answerOf = (
  reader: EngineFileReader,
  key: string
): Effect.Effect<
  boolean,
  | AuthDatabaseError
  | AutomationApprovalDatabaseError
  | AutomationRunDatabaseError
  | DatabaseError
  | StorageError,
  EngineFileRequirements
> => {
  switch (engineOwnerOf(reader.bucket.name, key)) {
    case undefined:
      return Effect.succeed(true)
    case 'chat':
    case 'comment':
      return Effect.succeed(false)
    case 'signature':
      return signatureFileOpensTo(reader, key)
    case 'run-screenshot':
      return screenshotOpensTo(reader, key)
  }
}

/**
 * Whether the feature keeping the file stored at `key` opens it to her. A file no feature keeps is `true`: the bucket decides it alone.
 */
export const engineFileOpensTo = (
  reader: EngineFileReader,
  key: string
): Effect.Effect<boolean, never, EngineFileRequirements> =>
  answerOf(reader, key).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() =>
        logError('[buckets] the feature keeping a file could not say who reads it', cause, {
          'sovrium.storage.key': key,
        })
      )
    ),
    // effect-swallow: failing closed, a file whose feature cannot answer opens to nobody; logged just above.
    Effect.orElseSucceed(() => false),
    Effect.withSpan('buckets.engine-file-opens-to')
  )
