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
 *
 * It comes on top of the bucket's own permission: the caller asks both, and
 * neither widens the other. A file of no feature costs nothing here. Every
 * lookup that fails is logged and opens nothing.
 */

import { Effect } from 'effect'
import { SignatureRequestRepository } from '@/application/ports/repositories/signatures/signature-request-repository'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { buildSystemSession } from '@/application/use-cases/automations/build-guest-session'
import { administratorReadsEvidence } from '@/application/use-cases/signatures/read-signature-request'
import { callerReadsRecordField } from '@/application/use-cases/tables/permissions/caller-record-gate'
import { getUserRole } from '@/application/use-cases/tables/user-role'
import { engineFolderOf } from '@/domain/kernel/identity/storage-key'
import { isGuestSession, isSystemSession } from '@/domain/models/app/auth/guest-session'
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
import type { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { DatabaseError } from '@/domain/errors'
import type { App } from '@/domain/models/app'

/** Who asks for a file of an engine folder. */
export interface EngineFileReader {
  readonly app: App
  /** The signed-in account; `undefined` (or a reserved id) is a visitor. */
  readonly userId: string | undefined
  /** Her account role, when the road already knows it; otherwise it is looked up. */
  readonly role?: string | undefined
}

/** What asking a feature about one of its files needs. */
export type EngineFileRequirements =
  | AuthRepository
  | DataSourceRepository
  | OrganizationBoundary
  | SignatureRequestRepository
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

/** The feature's own answer, its lookups still able to fail. */
const answerOf = (
  reader: EngineFileReader,
  key: string
): Effect.Effect<boolean, AuthDatabaseError | DatabaseError, EngineFileRequirements> => {
  switch (engineFolderOf(key)) {
    case undefined:
      return Effect.succeed(true)
    case 'chat':
    case 'comment':
      return Effect.succeed(false)
    case 'signature':
      return signatureFileOpensTo(reader, key)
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
