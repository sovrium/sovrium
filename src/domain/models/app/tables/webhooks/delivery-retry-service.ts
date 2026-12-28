/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { parseJsonRecord } from '@/domain/kernel/format/json-text'
import { withoutFieldsReadByNoOne } from '@/domain/models/app/tables/field-read-filter-service'
import type { App } from '@/domain/models/app'

/** The envelope a manual retry sends: the stored one, with a fresh timestamp. */
export interface RetryEnvelope {
  readonly event: string
  readonly table: string
  readonly timestamp: string
  /** The customer organisation of the record, when the message named one. */
  readonly organization?: string
  readonly data: { readonly record: Readonly<Record<string, unknown>> }
}

/**
 * The stored payload as an object. The delivery log holds it as JSON text, and
 * both engines hand that text back, so it is parsed here; anything that does
 * not parse to an object reads as no payload at all.
 */
const storedEnvelopeOf = (stored: unknown): Readonly<Record<string, unknown>> => {
  if (isRecord(stored)) return stored
  if (typeof stored !== 'string') return {}
  return parseJsonRecord(stored) ?? {}
}

/**
 * Rebuild the envelope a manual retry re-sends from a delivery-log row: its
 * event, table and record as they were sent, under a fresh `timestamp`.
 *
 * A field no role or group may read is dropped from the record again, so a
 * row logged before that rule existed never sends one on retry.
 */
export const rebuildRetryPayload = (input: {
  readonly app: App
  readonly tableName: string
  readonly event: string
  readonly stored: unknown
  readonly timestamp: string
}): RetryEnvelope => {
  const { data, event, table, organization } = storedEnvelopeOf(input.stored)
  const record = isRecord(data) && isRecord(data['record']) ? data['record'] : {}
  return {
    event: typeof event === 'string' ? event : input.event,
    table: typeof table === 'string' ? table : input.tableName,
    timestamp: input.timestamp,
    ...(typeof organization === 'string' ? { organization } : {}),
    data: { record: withoutFieldsReadByNoOne(input.app, input.tableName, record) },
  }
}
