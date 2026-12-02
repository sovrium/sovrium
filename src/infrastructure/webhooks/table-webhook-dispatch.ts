/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql } from 'drizzle-orm'
import { redactHeadersNamed } from '@/domain/kernel/sanitize/http-header-redaction'
import { buildEnvLookup } from '@/domain/models/app/env-reference-service'
import { type CustomizedWebhookData, type Webhook } from '@/domain/models/app/tables/webhooks'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { buildAuthHeaders } from './auth-headers'
import { deliverWebhook } from './dispatcher'
import type { TestDeliveryResult } from '@/application/ports/services/webhook-delivery-log'
import type { EnvVar } from '@/domain/models/app/env'
import type { DatabaseService } from '@/infrastructure/database/drizzle/layer'

/**
 * The app's `env` declarations. Webhook credentials resolve `$env` against the
 * lookup built from them, so only DECLARED variables are readable — the same
 * rule as every other `$env` in the configuration.
 */
export type AppEnv = ReadonlyArray<EnvVar> | undefined

/** The lookup a webhook's `$env` credentials resolve against. */
type EnvLookup = Readonly<Record<string, string>>

/** Build the declared-variables lookup for one dispatch, read at send time. */
export const envLookupFor = (appEnv: AppEnv): EnvLookup => buildEnvLookup(appEnv, process.env)

/**
 * The payload delivered to a table webhook. Mirrors the standard webhook
 * envelope: an `event` discriminator (`record.<event>`), the originating
 * `table` name, an ISO `timestamp`, and a `data` block carrying the record.
 *
 * The `data` block is shaped by the webhook's `payload` customization config:
 * it always carries `record`, and may additionally carry `previousValues` and
 * `changedFields` on update events when `includePreviousValues` is enabled.
 */
export type TableWebhookPayload = {
  readonly event: string
  readonly table: string
  readonly timestamp: string
  readonly data: CustomizedWebhookData
}

interface LogDeliveryInput {
  readonly webhookName: string
  readonly tableName: string
  readonly event: string
  readonly url: string
  readonly payload: TableWebhookPayload
  readonly requestHeaders: Record<string, string>
  readonly status: 'success' | 'failed'
  readonly httpStatus: number | undefined
  readonly error: string | undefined
  readonly responseBody: string | undefined
  readonly durationMs: number
  readonly requestedAt: string
  readonly completedAt: string
  readonly isTest?: boolean
  /** Total delivery attempts made (initial + retries). Defaults to 1. */
  readonly attemptCount?: number
  /** Retry backoff strategy in effect (NULL when no retry policy applied). */
  readonly retryStrategy?: string | undefined
  /** The outbox delivery this row settles (NULL for a test or a manual retry of an older row). */
  readonly deliveryId?: string | undefined
}

/**
 * Append a row to `public._webhook_deliveries`. Best-effort — a logging
 * failure must never mask a successful record mutation, so the caller wraps
 * this in a swallowing catch.
 *
 * Returns the inserted row id so callers (e.g. the manual-retry handler) can
 * reference the freshly created delivery log entry.
 */
/**
 * Resolve the nullable `_webhook_deliveries` columns from a delivery input.
 *
 * SQL NULL is represented by the JS `null` literal in Drizzle's `sql`
 * template — `undefined` does not bind as a parameter value — so each
 * optional field is coalesced to `null` here (`unicorn/no-null` disabled).
 */
const toNullableParams = (input: LogDeliveryInput) => ({
  httpStatus: input.httpStatus ?? null,
  error: input.error ?? null,
  responseBody: input.responseBody ?? null,
  retryStrategy: input.retryStrategy ?? null,
  deliveryId: input.deliveryId ?? null,
  attemptCount: Math.max(1, input.attemptCount ?? 1),
  isTest: input.isTest ?? false,
})

export const logDelivery = async (
  { client, dialect }: DatabaseService,
  input: LogDeliveryInput
): Promise<number | undefined> => {
  const { webhookName, tableName, event, url, payload, requestHeaders } = input
  const { status, durationMs, requestedAt, completedAt } = input
  const p = toNullableParams(input)
  // Dialect-aware: bare `_webhook_deliveries` (no `public.` qualifier) works
  // on both dialects — PG's `public` is the default search-path schema.
  // The PG-only `::jsonb` and `::timestamptz` casts are dropped: Drizzle's
  // parameter binding handles the type-coercion under PG, and the SQLite
  // mirror stores `payload`/`request_headers` as `text(mode:'json')` and
  // `requested_at`/`completed_at` as INTEGER `timestamp_ms`. The plain bound
  // values land in both schemas without an explicit cast — and the casts
  // crash SQLite at the `::` parser token.
  // `executeRawOn` runs `.execute()` on PostgreSQL and `.all()` on SQLite, which
  // has no `.execute()`: the log is written on both engines.
  const result = await executeRawOn(
    dialect.kind,
    client,
    sql`
    INSERT INTO _webhook_deliveries
      (webhook_name, table_name, event, url, payload, request_headers, status,
       http_status, attempt_count, retry_strategy, error, response_body,
       duration_ms, requested_at, completed_at, is_test, delivery_id)
    VALUES (
      ${webhookName},
      ${tableName},
      ${event},
      ${url},
      ${JSON.stringify(payload)},
      ${JSON.stringify(requestHeaders)},
      ${status},
      ${p.httpStatus},
      ${p.attemptCount},
      ${p.retryStrategy},
      ${p.error},
      ${p.responseBody},
      ${Math.round(durationMs)},
      ${requestedAt},
      ${completedAt},
      ${p.isTest},
      ${p.deliveryId}
    )
    RETURNING id
  `
  )
  const id = result[0]?.['id']
  return typeof id === 'number' ? id : undefined
}

/** Base headers always sent with a delivery, before any auth headers. */
const BASE_HEADERS: Readonly<Record<string, string>> = {
  'Content-Type': 'application/json',
  'User-Agent': 'Sovrium-Webhook/1.0',
}

/**
 * Hard timeout for a single table-webhook delivery attempt, in milliseconds.
 *
 * Shorter than the 30s default so an unreachable or non-responsive upstream
 * fails fast enough for the retry policy to run several attempts in short
 * order. It also bounds how long a record write that asked to wait for its
 * deliveries waits (`record-webhook-dispatcher-live.ts`).
 */
export const DELIVERY_TIMEOUT_MS = 3000

/** The result-derived fields persisted to a delivery-log row. */
export interface DeliveryOutcomeFields {
  readonly requestHeaders: Record<string, string>
  readonly status: 'success' | 'failed'
  readonly httpStatus: number | undefined
  readonly error: string | undefined
  readonly responseBody: string | undefined
  readonly durationMs: number
  /** The receiver's `Retry-After` header, as sent; never logged, read by the retry loop. */
  readonly retryAfter?: string | undefined
}

/**
 * Interpret a {@link deliverWebhook} result envelope into the subset of
 * delivery-log fields it determines. `expectedHeaders` is the fallback header
 * set used when the transport did not echo the actual headers sent.
 */
const outcomeFromResult = (
  result: Readonly<Record<string, unknown>>,
  expectedHeaders: Readonly<Record<string, string>>
): DeliveryOutcomeFields => {
  const ok = result['success'] === true
  const sentHeaders = result['requestHeaders']
  return {
    requestHeaders:
      sentHeaders && typeof sentHeaders === 'object'
        ? (sentHeaders as Record<string, string>)
        : expectedHeaders,
    status: ok ? 'success' : 'failed',
    httpStatus: typeof result['statusCode'] === 'number' ? result['statusCode'] : undefined,
    error: ok ? undefined : String(result['error'] ?? `http_${result['statusCode']}`),
    responseBody: typeof result['responseBody'] === 'string' ? result['responseBody'] : undefined,
    durationMs: typeof result['duration'] === 'number' ? result['duration'] : 0,
    retryAfter: typeof result['retryAfter'] === 'string' ? result['retryAfter'] : undefined,
  }
}

/**
 * Describe a webhook transport failure with a stable, human-readable reason.
 *
 * Folds the various low-level failure shapes — `AbortError` from the hard
 * timeout, DNS/connection failures from `fetch` — into a message that names
 * the failure class (`timeout`, `connection`) so delivery-log consumers can
 * categorise it without inspecting framework-specific error text.
 */
const describeTransportError = (err: unknown): string => {
  const raw = err instanceof Error ? err.message : String(err)
  // The hard timeout aborts the request via AbortController; Bun surfaces
  // this as an AbortError whose message does not mention "timeout".
  if (err instanceof Error && err.name === 'AbortError') {
    return `Webhook delivery timeout after ${DELIVERY_TIMEOUT_MS}ms`
  }
  if (/abort/i.test(raw)) return `Webhook delivery timeout: ${raw}`
  // DNS / TCP failures (`fetch failed`, `Unable to connect`, ECONN*, etc.)
  // are normalised to mention "connection" so consumers can categorise them.
  if (/fetch failed|unable to connect|econn|enotfound|ehostunreach|enetunreach/i.test(raw)) {
    return `Webhook delivery connection error: ${raw}`
  }
  return raw
}

/**
 * Perform a single webhook delivery over the wire (no logging).
 *
 * Auth headers are recomputed per attempt over the exact body string, and
 * come back in the outcome's `requestHeaders` with their values redacted.
 * Transport failures (SSRF guard, timeout, connection refused) are folded
 * into a synthetic failure envelope so the outcome path stays branch-free.
 */
export const attemptDelivery = async (
  webhook: Webhook,
  payload: TableWebhookPayload,
  envLookup: EnvLookup,
  deliveryId: string
): Promise<DeliveryOutcomeFields> => {
  const body = JSON.stringify(payload)
  const credentials = await buildAuthHeaders(webhook, body, envLookup)
  // The delivery id rides beside the auth headers: the same on every attempt
  // of one delivery, so a receiver deduplicates on it.
  const authHeaders = { ...credentials, 'X-Sovrium-Delivery-Id': deliveryId }
  // The header set we expect to send — base headers plus any auth headers.
  // `deliverWebhook` echoes the actual set back; we fall back to this if it
  // does not (e.g. transport failure before headers are assembled).
  const expectedHeaders = { ...BASE_HEADERS, 'X-Webhook-Event': payload.event, ...authHeaders }
  const result = await deliverWebhook(webhook.url, payload.event, payload, {
    extraHeaders: authHeaders,
    timeoutMs: DELIVERY_TIMEOUT_MS,
  }).catch((err: unknown) => ({
    success: false,
    error: describeTransportError(err),
  }))
  const outcome = outcomeFromResult(result, expectedHeaders)
  // Every header the webhook's `auth` produced is logged by name only, whatever
  // that name is: the receiver got the value, the delivery log never holds it.
  return {
    ...outcome,
    requestHeaders: redactHeadersNamed(outcome.requestHeaders, Object.keys(credentials)),
  }
}

/**
 * Deliver a webhook for a pre-built payload and record the attempt in
 * `_webhook_deliveries`. Used by the manual delivery-retry handler — delivers
 * the exact payload exactly once over the wire and persists a single
 * delivery-log row.
 *
 * Returns the inserted delivery-log row id (when logging succeeds) so the
 * retry handler can surface it.
 *
 * @public
 */
export const deliverAndLog = async (
  database: DatabaseService,
  input: {
    readonly webhook: Webhook
    readonly tableName: string
    readonly payload: TableWebhookPayload
    readonly appEnv: AppEnv
    /** The outbox delivery being re-sent: its id rides on the retry, as on every attempt. */
    readonly outboxDeliveryId: string | undefined
  }
): Promise<{ readonly deliveryId: number | undefined; readonly success: boolean }> => {
  const { webhook, tableName, payload } = input
  const requestedAt = new Date().toISOString()
  const outboxDeliveryId = input.outboxDeliveryId ?? crypto.randomUUID()
  const outcome = await attemptDelivery(
    webhook,
    payload,
    envLookupFor(input.appEnv),
    outboxDeliveryId
  )
  const deliveryId = await logDelivery(database, {
    webhookName: webhook.name,
    tableName,
    event: payload.event,
    url: webhook.url,
    payload,
    requestedAt,
    completedAt: new Date().toISOString(),
    deliveryId: input.outboxDeliveryId,
    ...outcome,
  })
  return { deliveryId, success: outcome.status === 'success' }
}

/**
 * The envelope delivered by a webhook test (ping). Mirrors
 * {@link TableWebhookPayload} but carries the `webhook.test` event type and a
 * top-level `test: true` flag so a receiver can identify and discard it.
 */
export interface TableWebhookTestPayload extends TableWebhookPayload {
  readonly test: true
}

/**
 * Deliver a one-off test payload to a webhook and record it in
 * `_webhook_deliveries` as a test delivery (`is_test = true`).
 *
 * The payload uses the `webhook.test` event type and carries `test: true` at
 * the top level so the receiver can identify it. The webhook's `auth` config
 * is honoured (signature/key/bearer headers are applied) so the test
 * exercises the exact delivery path a real event would take. Unlike record
 * events, the test delivery makes a single attempt with no retry.
 *
 * @public
 */
export const deliverTestWebhook = async (
  database: DatabaseService,
  input: {
    readonly webhook: Webhook
    readonly tableName: string
    readonly sampleRecord: Record<string, unknown>
    readonly appEnv: AppEnv
  }
): Promise<TestDeliveryResult> => {
  const { webhook, tableName, sampleRecord } = input
  const payload: TableWebhookTestPayload = {
    event: 'webhook.test',
    table: tableName,
    timestamp: new Date().toISOString(),
    test: true,
    data: { record: sampleRecord },
  }
  const requestedAt = new Date().toISOString()
  // A test send is a delivery of its own: a fresh id, never an outbox row's.
  const outcome = await attemptDelivery(
    webhook,
    payload,
    envLookupFor(input.appEnv),
    crypto.randomUUID()
  )
  await logDelivery(database, {
    webhookName: webhook.name,
    tableName,
    event: 'webhook.test',
    url: webhook.url,
    payload,
    requestedAt,
    completedAt: new Date().toISOString(),
    isTest: true,
    ...outcome,
  })
  return {
    success: outcome.status === 'success',
    httpStatus: outcome.httpStatus ?? 0,
    duration: Math.round(outcome.durationMs),
    error: outcome.error,
  }
}
