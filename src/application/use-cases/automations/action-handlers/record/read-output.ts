/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What `record/read` and `record/list` hand the run: each record exactly as
 * `GET /api/tables/:table/records/:id` answers the run's caller — string ids
 * and relationship values, the many-to-many lists, `_display`, `createdAt` and
 * `updatedAt`, every field both at the top level and under `fields`. A run
 * nobody started reads as an admin does.
 *
 * The rows arrive already judged by `record-read-scope.ts` (the caller's
 * row-level rule, the columns they may read, the lookups through a link they
 * may not read); this module only shapes them, through the records API's own
 * shaper, so the two surfaces cannot drift apart.
 */

import { Effect } from 'effect'
import {
  AuthRepository,
  type AuthDatabaseError,
} from '@/application/ports/repositories/auth/auth-repository'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { projectionsWithRows } from '@/application/use-cases/ai/status-projection'
import { shapeRecordsForReader } from '@/application/use-cases/tables/read-record-programs'
import { asReaderRow, readingOfRecords } from '@/application/use-cases/tables/rows-as-reader-reads'
import { withSavedLanguage } from '@/domain/models/app/languages/saved-language-service'
import {
  NO_ENCRYPTED_COLUMNS,
  writeOnlyStorageOf,
  type EncryptedColumns,
} from '@/domain/models/app/tables/write-only-field-service'
import { logError } from '@/infrastructure/logging/logger'
import { buildGuestSession, buildSystemSession } from '../../build-guest-session'
import { singleUserFieldNames, withHydratedId } from '../../hydrated-field-reference'
import { withRunSheetSummaries } from '../../run-sheet-summaries'
import { recordReadAttachments } from '../run-written-files'
import { runLinkReader, type RunReadAccess } from './caller-gate'
import type { ActionOutcome, AutomationContext } from '../shared'
import type { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import type {
  AiComputeProjection,
  AiComputeProjectionServices,
} from '@/application/use-cases/ai/status-projection'
import type { LinkReader } from '@/application/use-cases/tables/linked-row-visibility'
import type { FieldDecryptionError } from '@/domain/errors/field-decryption-error'
import type { App } from '@/domain/models/app'

/** The reader of a run nobody started: every field, every link, as an admin reads them. */
const systemReader = (): LinkReader => ({
  session: buildSystemSession(),
  role: 'admin',
  groups: [],
})

/**
 * The reader of a scoped run whose starter cannot be named. Unreachable today —
 * a scoped access implies a hand-started run with a user — but it must fail
 * CLOSED: the rows were judged for the starter, so reading their links and
 * labels as an admin would hand the run what the starter may not see.
 */
const narrowestReader = (): LinkReader => ({
  session: buildGuestSession(),
  role: 'viewer',
  groups: [],
})

/** Who the records API would be answering: the run's starter, or the system. */
const readerOfRun = (
  app: App,
  access: RunReadAccess,
  automation: AutomationContext
): Effect.Effect<LinkReader, never, AuthRepository> =>
  access.kind === 'scoped'
    ? runLinkReader(app, automation).pipe(Effect.map((reader) => reader ?? narrowestReader()))
    : Effect.succeed(systemReader())

/**
 * The rows a step read with each AI field's value and its `_aiCompute` status
 * taken from ONE statement, after the rows: a refinement commits its value
 * and its `refined` status together, so a step never reports `refined` beside
 * an earlier value, and the page's ids come from its own rows rather than a
 * second pass over its filter. A read that fails leaves the statuses out, as
 * for a record with none yet.
 */
export const aiStatusesWithRows = (
  context: { readonly app: App; readonly tableName: string; readonly access: RunReadAccess },
  automation: AutomationContext,
  rows: readonly Readonly<Record<string, unknown>>[]
): Effect.Effect<
  {
    readonly rows: readonly Readonly<Record<string, unknown>>[]
    readonly projections: ReadonlyMap<string, AiComputeProjection>
  },
  never,
  AuthRepository | AiComputeProjectionServices
> =>
  Effect.flatMap(readerOfRun(context.app, context.access, automation), (reader) =>
    projectionsWithRows(context.app, context.tableName, reader, rows)
  ).pipe(Effect.withSpan('automations.ai-statuses-with-rows'))

/**
 * The origin an attachment's `url` or `signedUrl` is built on. A run has no
 * request to take it from, and its output often leaves the app — an email, a
 * webhook call — where a path is not a link, so it is the app's `BASE_URL`
 * when one is set, and a path from the site root otherwise.
 */
const attachmentOrigin = (env: Readonly<Record<string, string | undefined>>): string =>
  env['BASE_URL']?.trim().replace(/\/+$/, '') ?? ''

/** The top-level keys of a shaped record that are not a field of the table. */
const ENVELOPE_KEYS = new Set([
  'id',
  'fields',
  'createdAt',
  'updatedAt',
  'createdBy',
  'updatedBy',
  'deletedBy',
  '_display',
  '_aiCompute',
])

/**
 * A hand-started run's envelope: also its `_writeOnly` presence flags, so a
 * step tests whether a value is stored beside the mask its row holds.
 */
const STARTER_ENVELOPE_KEYS = new Set([...ENVELOPE_KEYS, '_writeOnly'])

/**
 * Narrow a shaped record to the fields a `record/list` asked for, keeping its
 * envelope — the id, the timestamps and the display block — as the records
 * API's `?fields=` keeps them.
 */
const selectFields = (
  record: Readonly<Record<string, unknown>>,
  selected: ReadonlySet<string>,
  envelope: ReadonlySet<string> = ENVELOPE_KEYS
): Readonly<Record<string, unknown>> => {
  const keep = (key: string): boolean => envelope.has(key) || selected.has(key)
  const fields = (record['fields'] ?? {}) as Readonly<Record<string, unknown>>
  return {
    ...Object.fromEntries(Object.entries(record).filter(([key]) => keep(key))),
    fields: Object.fromEntries(Object.entries(fields).filter(([key]) => selected.has(key))),
  }
}

type ShapedRecord = Readonly<Record<string, unknown>>

/**
 * The records narrowed to a `record/list`'s `fields` ({@link selectFields}); a
 * hand-started run's keep their presence flags too. All of them when it lists none.
 */
const selectedRecords = (
  records: readonly ShapedRecord[],
  fields: readonly string[] | undefined,
  access: RunReadAccess
): readonly ShapedRecord[] => {
  if (fields === undefined) return records
  const selected = new Set(fields)
  const envelope = access.kind === 'scoped' ? STARTER_ENVELOPE_KEYS : ENVELOPE_KEYS
  return records.map((record) => selectFields(record, selected, envelope))
}

/** The account ids a set of records holds in the named fields, where the reader kept them. */
const heldUserIds = (
  records: readonly ShapedRecord[],
  names: readonly string[]
): readonly string[] => {
  const held = records.flatMap((record) => {
    const fields = (record['fields'] ?? {}) as ShapedRecord
    return names.flatMap((name) => [record[name], fields[name]])
  })
  return [
    ...new Set(held.filter((value): value is string => typeof value === 'string' && value !== '')),
  ]
}

/**
 * Each single `user` field of the records as the person — `id`, `name`, `email`
 * and the saved `language` — exactly as a record trigger hands it over: the field itself still
 * renders as the account id, its sub-paths read the person. Only a field the
 * reader kept is expanded, so a run that may not read it learns nothing; the
 * people of the whole set are read in one lookup. An id no account holds stays
 * the bare id.
 */
const expandUserFields = (
  app: App,
  tableName: string,
  records: readonly ShapedRecord[]
): Effect.Effect<readonly ShapedRecord[], AuthDatabaseError, AuthRepository> =>
  Effect.gen(function* () {
    const names = singleUserFieldNames(app, tableName)
    const ids = heldUserIds(records, names)
    if (ids.length === 0) return records
    const people = yield* (yield* AuthRepository).findUserContactsByIds(ids)
    const expand = (source: ShapedRecord): ShapedRecord =>
      Object.fromEntries(
        names.flatMap((name) => {
          const id = source[name]
          const person = typeof id === 'string' ? people.get(id) : undefined
          if (person === undefined || typeof id !== 'string') return []
          return [
            [
              name,
              withHydratedId({ id, ...withSavedLanguage(app.languages, person) }, id),
            ] as const,
          ]
        })
      )
    return records.map((record) => {
      const fields = (record['fields'] ?? {}) as ShapedRecord
      return {
        ...record,
        ...expand(record),
        ...(record['fields'] === undefined ? {} : { fields: { ...fields, ...expand(fields) } }),
      }
    })
  })

/**
 * Whether the shaped rows keep their write-only columns. A run nobody started
 * reads write-only values — the one reader they are for — unless a chain a
 * person started called it; a hand-started run keeps the mask its rows already
 * hold in their place (see `readableRows`), never a value. Named positively, so
 * an access kind added later keeps nothing by default.
 */
const keepsWriteOnly = (access: RunReadAccess, automation: AutomationContext): boolean =>
  access.kind === 'scoped' || (access.kind === 'system' && automation.writeOnly?.blind !== true)

/** The write-only columns of `tableName` the run's manual trigger reveals; none for any other run. */
const revealedColumns = (
  stored: EncryptedColumns,
  context: { readonly tableName: string; readonly automation: AutomationContext }
): EncryptedColumns => {
  const reveal = context.automation.writeOnly?.reveal
  if (reveal === undefined) return NO_ENCRYPTED_COLUMNS
  return new Map([...stored].filter(([name]) => reveal.has(`${context.tableName}.${name}`)))
}

/**
 * The rows a system run reads, each write-only value stored encrypted read as
 * its plaintext. Only a run that keeps write-only values AND acts as
 * the system asks: a hand-started run's rows already hold the mask in their
 * place, and every other reader never sees the value at all — except the
 * columns its manual trigger reveals ({@link revealedColumns}), read as stored
 * and so decrypted too. A value that
 * cannot be read fails the step, logged with the table and field it names and
 * never a value: an empty value in its place would carry on silently.
 */
const plaintextForSystemRun = (
  rows: readonly Readonly<Record<string, unknown>>[],
  context: {
    readonly app: App
    readonly tableName: string
    readonly access: RunReadAccess
    readonly automation: AutomationContext
  }
): Effect.Effect<
  readonly Readonly<Record<string, unknown>>[],
  FieldDecryptionError,
  TableRepository
> =>
  Effect.gen(function* () {
    const { app, tableName, access, automation } = context
    if (!keepsWriteOnly(access, automation)) return rows
    const stored = writeOnlyStorageOf(app, tableName)
    const columns = access.kind === 'system' ? stored : revealedColumns(stored, context)
    if (columns.size === 0 || rows.length === 0) return rows
    return yield* (yield* TableRepository).readWriteOnlyPlaintext(tableName, rows, columns)
  }).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() =>
        logError(
          '[automations] a record read could not decrypt a stored value; the step fails',
          cause,
          {
            'sovrium.table.name': context.tableName,
          }
        )
      )
    )
  )

/**
 * The rows shaped as the records API answers the run's reader, each stored
 * value a system run reads decrypted first: one it cannot decrypt fails the
 * step, its message naming the table and the field only.
 */
const shapedForRun = (
  config: Parameters<typeof shapeRecordsForReader>[0],
  rows: readonly Readonly<Record<string, unknown>>[],
  context: Parameters<typeof plaintextForSystemRun>[1] & {
    readonly first?: ReadonlyMap<string, AiComputeProjection>
  }
) =>
  plaintextForSystemRun(rows, context).pipe(
    // Their lookups were judged on the raw rows for the run's reader (`read-scope.ts`).
    Effect.map((plain) => plain.map((stored) => asReaderRow(readingOfRecords(config), stored))),
    Effect.flatMap((judged) => shapeRecordsForReader(config, judged, context.first)),
    // A sheet reaches a run as its summary, as the record trigger hands it over.
    Effect.map((shaped) =>
      shaped.map((record, index) =>
        withRunSheetSummaries(context.app, context.tableName, record, rows[index])
      )
    )
  )

/**
 * {@link expandUserFields}, logging a failure with its cause before the step
 * fails with its fixed message.
 */
const expandUserFieldsLogged = (
  app: App,
  tableName: string,
  records: readonly ShapedRecord[]
): Effect.Effect<readonly ShapedRecord[], AuthDatabaseError, AuthRepository> =>
  expandUserFields(app, tableName, records).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() =>
        logError(
          '[automations] a record read could not expand the people its records name; the step fails',
          cause,
          { 'sovrium.table.name': tableName }
        )
      )
    )
  )

/**
 * Build the canonical read success output, SHARED by `record/read` and
 * `record/list`. Surfaces both `record` (first row or undefined) and `records`
 * (the whole array), so `{{getUser.record.email}}` works for the single-row
 * case AND `{{listActive.records}}` for the set case.
 *
 * Sharing it is what makes the `record.read` split operator split invisible downstream: a
 * config migrating a filtered `read` to a `list` keeps every template it had.
 * Do not give `list` its own envelope. A to-many list `fields` leaves out is never read.
 */
export const buildReadOutput = (
  rows: readonly Readonly<Record<string, unknown>>[],
  context: {
    readonly app: App
    readonly tableName: string
    readonly access: RunReadAccess
    readonly automation: AutomationContext
    /** A `record/list`'s `fields`: the fields each record keeps. */
    readonly fields?: readonly string[]
    /** The `_aiCompute` statuses, read with the rows ({@link aiStatusesWithRows}). */
    readonly first?: ReadonlyMap<string, AiComputeProjection>
  }
): Effect.Effect<
  ActionOutcome,
  never,
  TableRepository | AuthRepository | DataSourceRepository | AiComputeProjectionServices
> =>
  Effect.gen(function* () {
    const { app, tableName, fields } = context
    const reader = yield* readerOfRun(app, context.access, context.automation)
    const env = yield* ProcessEnv
    const config = {
      app,
      tableName,
      session: reader.session,
      userRole: reader.role,
      userGroups: reader.groups ?? [],
      origin: attachmentOrigin(env),
      readsWriteOnly: keepsWriteOnly(context.access, context.automation),
      // An automation acts for the app: it reads a masked value as stored; a read model never.
      readsProtected: context.automation.readsMasked !== true,
      // Each granted record is shaped with the roles granted on it, as the records API shapes it.
      grants: context.access.kind === 'scoped' ? context.access.grants : undefined,
      fields: fields === undefined || fields.length === 0 ? undefined : fields.join(','),
    }
    // One read per relation for the whole set, never one per row.
    const shaped = yield* Effect.result(shapedForRun(config, rows, context))
    if (shaped._tag === 'Failure') {
      return { status: 'failure', error: shaped.failure.message } as const
    }
    // effect-swallow: the step fails with a fixed message naming what could not be read; the cause is logged on the way.
    const expanded = yield* Effect.result(expandUserFieldsLogged(app, tableName, shaped.success))
    if (expanded._tag === 'Failure') {
      return { status: 'failure', error: 'Failed to read the people the records name' } as const
    }
    const records = selectedRecords(expanded.success, fields, context.access)
    // A key the starter's own read handed the run may reach a file step later.
    if (context.access.kind === 'scoped') {
      yield* Effect.sync(() =>
        recordReadAttachments(context.automation.readFiles, {
          scope: { app, tableName },
          records,
        })
      )
    }
    return { status: 'success', output: { record: records[0] ?? undefined, records } } as const
  }).pipe(Effect.withSpan('automations.build-read-output'))
