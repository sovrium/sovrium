/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a record write owes its table's webhooks, and the two calls every write
 * orchestration makes to pay it: {@link withRecordWebhooks} around the write,
 * {@link deliverRecordWebhooks} once the write's record automations are
 * dispatched.
 *
 * The planner turns each committed row change of the written table into one
 * delivery per enabled webhook listening to its event, with the body built
 * NOW — after the webhook's `payload` options — because a delete's row and an
 * update's previous values cannot be rebuilt later. It is pure, so the
 * repository can run it inside the write's transaction (see
 * `record-webhook-dispatcher.ts`).
 *
 * The record a payload carries is the record as the records API reads it —
 * `{ id, ...fields, createdAt, updatedAt }` — for a create, an update and a
 * restore, and the row as it stood for a delete; an update's previous values
 * are the row as it stood, its rich text cleaned as a read serves it. Ids and
 * relationship values read as strings. A
 * field no role or group may read is left out of all of them.
 */

import { Effect } from 'effect'
import { asRefinementRequester } from '@/application/ports/contracts/refinement-requester'
import {
  RecordWebhookDispatcher,
  RecordWebhookReceipt,
  type DeliveryMode,
  type OutboxPlanner,
  type PlannedDelivery,
  type RecordWebhookEvent,
} from '@/application/ports/services/record-webhook-dispatcher'
import { incomingOne, withRefinementMarks } from '@/application/use-cases/ai/refinement-marks'
import { parseSentJson } from '@/domain/kernel/format/sent-json-text'
import {
  belongsToOrganizations,
  ORGANIZATION_COLUMN,
} from '@/domain/models/app/auth/organizations-service'
import { serializeDriverRow } from '@/domain/models/app/tables/driver-value-service'
import { withoutFieldsReadByNoOne } from '@/domain/models/app/tables/field-read-filter-service'
import { isUserReferenceFieldType } from '@/domain/models/app/tables/field-type-classifier-service'
import {
  sheetSummariesOfRow,
  withSheetsAsSummaries,
} from '@/domain/models/app/tables/fields/field-types/advanced/sheet-document-read-service'
import { sheetFieldKeysOf } from '@/domain/models/app/tables/fields/field-types/advanced/sheet-document-service'
import { withoutOrganization } from '@/domain/models/app/tables/hidden-engine-column-service'
import {
  relationshipFieldNames,
  withStringRecordId,
  withStringRelationshipValues,
} from '@/domain/models/app/tables/record-id-service'
import {
  cleanStoredRichTextRow,
  transformRecord,
} from '@/domain/models/app/tables/record-transformer-service'
import { findTableByName } from '@/domain/models/app/tables/table-lookup-service'
import { customizeWebhookData, type Webhook } from '@/domain/models/app/tables/webhooks'
import type { CommittedRowChange } from '@/application/ports/services/record-change-feed'
import type { App } from '@/domain/models/app'
import type { Table } from '@/domain/models/app/tables'

/**
 * Which event a committed insert is: a new record, or one brought back from
 * the trash (the repositories report a restore as the insert it reads as on
 * the live stream).
 */
export type WebhookWriteKind = 'write' | 'restore'

type Row = Readonly<Record<string, unknown>>

/** The authorship columns a table may carry without declaring them. */
const AUTHORSHIP_COLUMNS: readonly string[] = ['created_by', 'updated_by', 'deleted_by']

const eventOf = (change: CommittedRowChange, kind: WebhookWriteKind): RecordWebhookEvent => {
  if (change.event === 'insert') return kind === 'restore' ? 'restore' : 'create'
  return change.event
}

/** The user ids one stored value names: a single id, a list, or a JSON list. */
const userIdsIn = (value: unknown): readonly string[] => {
  if (typeof value === 'number') return [String(value)]
  if (Array.isArray(value)) return value.flatMap(userIdsIn)
  if (typeof value !== 'string' || value === '') return []
  if (!value.startsWith('[')) return [value]
  const list = parseSentJson(value)
  return list === undefined ? [value] : userIdsIn(list)
}

/**
 * The users a row change names — in the row as written and as it stood — so
 * erasing one of them removes every delivery about her.
 */
export const subjectsOf = (table: Table, change: CommittedRowChange): readonly string[] => {
  const columns = [
    ...table.fields.filter((field) => isUserReferenceFieldType(field.type)).map((f) => f.name),
    ...AUTHORSHIP_COLUMNS,
  ]
  const rows = [change.row, change.previous].filter((row): row is Row => row !== undefined)
  return [...new Set(rows.flatMap((row) => columns.flatMap((column) => userIdsIn(row[column]))))]
}

const withStringIds = (table: Table, row: Row): Readonly<Record<string, unknown>> => ({
  ...withStringRelationshipValues(withStringRecordId(row), relationshipFieldNames(table)),
})

/** The record a delivery about `change` carries, and the previous values an update compares. */
const recordsOf = (
  app: App,
  table: Table,
  change: CommittedRowChange
): {
  readonly record: Readonly<Record<string, unknown>>
  readonly previousRecord: Readonly<Record<string, unknown>> | undefined
} => {
  // The row as it stood carries its rich text cleaned, as a read serves it.
  const asStored = (row: Row): Readonly<Record<string, unknown>> =>
    withStringIds(
      table,
      withoutOrganization(
        serializeDriverRow(cleanStoredRichTextRow(row, { app, tableName: table.name }), {
          app,
          tableName: table.name,
        }),
        { app, tableName: table.name }
      )
    )
  // A sheet leaves in a payload as its summary: never a cell, never the server's log of edits.
  const sheets = sheetFieldKeysOf(table.fields)
  const previousRecord =
    change.previous === undefined
      ? undefined
      : withSheetsAsSummaries(asStored(change.previous), sheets)
  if (change.row === undefined) return { record: previousRecord ?? {}, previousRecord: undefined }
  const read = transformRecord(change.row, { app, tableName: table.name })
  return {
    record: withStringIds(table, {
      id: read.id,
      ...read.fields,
      ...sheetSummariesOfRow(change.row, sheets),
      createdAt: read.createdAt,
      updatedAt: read.updatedAt,
    }),
    previousRecord,
  }
}

const isListening = (webhook: Webhook, event: RecordWebhookEvent): boolean =>
  webhook.enabled !== false && webhook.events.includes(event)

/** The customer organisation the changed record belongs to, when each has one. */
const organizationOf = (app: App, table: Table, change: CommittedRowChange): string | undefined => {
  if (!belongsToOrganizations(app, table.name)) return undefined
  const id = (change.row ?? change.previous)?.[ORGANIZATION_COLUMN]
  return typeof id === 'string' ? id : undefined
}

/** The deliveries one row change owes the webhooks of its table. */
const plannedFor = (
  app: App,
  table: Table,
  change: CommittedRowChange,
  kind: WebhookWriteKind
): readonly PlannedDelivery[] => {
  const event = eventOf(change, kind)
  const listening = (table.webhooks ?? []).filter((webhook) => isListening(webhook, event))
  if (listening.length === 0) return []
  const read = recordsOf(app, table, change)
  // A field no role may read never leaves in a payload: dropped before the
  // webhook's own `includeFields`/`excludeFields`, from the previous values too.
  const record = withoutFieldsReadByNoOne(app, table.name, read.record)
  const previousRecord =
    read.previousRecord === undefined
      ? undefined
      : withoutFieldsReadByNoOne(app, table.name, read.previousRecord)
  const subjects = subjectsOf(table, change)
  const timestamp = new Date().toISOString()
  const organizationId = organizationOf(app, table, change)
  return listening.map((webhook) => ({
    id: crypto.randomUUID(),
    tableName: table.name,
    webhookName: webhook.name,
    event,
    recordId: change.recordId,
    payload: {
      event: `record.${event}`,
      table: table.name,
      timestamp,
      ...(organizationId === undefined ? {} : { organization: organizationId }),
      data: customizeWebhookData({
        record: { ...record },
        payload: webhook.payload,
        event,
        ...(event === 'update' && previousRecord !== undefined
          ? { previousRecord: { ...previousRecord } }
          : {}),
      }),
    },
    subjects,
    ...(organizationId === undefined ? {} : { organizationId }),
  }))
}

/**
 * The planner for a write into `tableName`: the deliveries its committed rows
 * owe, as the write commits. A row the write changed in ANOTHER table — a
 * cascade, a cleared link — fires nothing here, as it starts no record
 * automation either.
 */
export const planRecordWebhooks =
  (app: App, tableName: string, kind: WebhookWriteKind): OutboxPlanner =>
  (changes) => {
    const table = findTableByName(app.tables, tableName)
    if (table === undefined || (table.webhooks ?? []).length === 0) return []
    return changes
      .filter((change) => change.tableName === tableName)
      .flatMap((change) => plannedFor(app, table, change, kind))
  }

/**
 * Run a write into `tableName` with the deliveries it owes recorded in its own
 * transaction. Resolves to the write's answer and the ids it recorded.
 */
export const withRecordWebhooks =
  (app: App, tableName: string, kind: WebhookWriteKind = 'write') =>
  <A, E, R>(write: Effect.Effect<A, E, R>) =>
    RecordWebhookDispatcher.use((dispatcher) =>
      dispatcher.enqueue(planRecordWebhooks(app, tableName, kind), write)
    ).pipe(Effect.withSpan('tables.with-record-webhooks', { attributes: { tableName } }))

/**
 * Attempt the deliveries a committed write recorded. Never fails. A road that
 * names its `mode` gets it; otherwise the caller's {@link RecordWebhookReceipt}
 * decides whether the write waits, and hears the delivery ids.
 */
export const deliverRecordWebhooks = (
  app: App,
  deliveryIds: readonly string[],
  mode?: DeliveryMode
): Effect.Effect<void, never, RecordWebhookDispatcher> =>
  deliveryIds.length === 0
    ? Effect.void
    : Effect.gen(function* () {
        const receipt = mode === undefined ? yield* RecordWebhookReceipt : undefined
        if (receipt !== undefined) yield* Effect.sync(() => receipt.recorded(deliveryIds))
        const chosen = mode ?? receipt?.mode ?? 'background'
        yield* RecordWebhookDispatcher.use((dispatcher) =>
          dispatcher.deliver({ app, deliveryIds, mode: chosen })
        )
      }).pipe(Effect.withSpan('tables.deliver-record-webhooks'))

/**
 * A single-record create or update, as its orchestration runs it: made for
 * `requesterId`, marking in its own transaction the AI fields it hands a new
 * first draft `pending`, the ones its caller wrote (`written.incoming`) `skipped` and
 * the reviewed ones whose proposal it accepts (`accepted`) `refined`, and
 * recording the deliveries it owes.
 */
export const asRecordWrite =
  (
    app: App,
    tableName: string,
    requesterId: string | undefined,
    written: {
      readonly incoming: Readonly<Record<string, unknown>>
      readonly accepted?: ReadonlySet<string>
    }
  ) =>
  <A, E, R>(write: Effect.Effect<A, E, R>) => {
    const accepted = written.accepted ?? new Set<string>()
    return asRefinementRequester(requesterId)(write).pipe(
      withRefinementMarks(app, tableName, incomingOne(written.incoming), () => accepted),
      withRecordWebhooks(app, tableName)
    )
  }
