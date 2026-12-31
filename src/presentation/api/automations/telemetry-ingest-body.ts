/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { gunzipSync, inflateSync } from 'node:zlib'
import {
  createLeftOutNumbersCounter,
  leavesOutTooManyNumbers,
} from '@/domain/kernel/format/json-left-out-numbers'
import { parseJsonText } from '@/domain/kernel/format/json-text'
import { decodeOtlpLogsRequest } from '@/domain/models/app/automations/trigger/otlp-logs-ingest-service'
import {
  parseSentryEnvelope,
  type SentryEnvelope,
} from '@/domain/models/app/automations/trigger/sentry-envelope-ingest-service'
import { parsePositiveIntEnv } from '@/domain/models/process-env/positive-int-env'
import { readAtMost } from '@/presentation/api/runtime/request-body'
import type { ProcessEnvShape } from '@/application/ports/services/process-env'
import type { OtlpExportLogsRequest } from '@/domain/models/api/automations/ingest'

/**
 * The body of a telemetry protocol request, read only once its sender is
 * known (`telemetry-ingest-handler.ts`), and never past the API body limit.
 *
 * Two sizes are capped, against the same limit:
 *
 * - the bytes on the wire, counted AS THEY ARRIVE, so a body sent without a
 *   `Content-Length` (chunked) is refused at the limit rather than held whole
 *   in memory first. The door ahead of every route leaves this body to its
 *   route (`bodyIsTheFile`), since what it holds shows only once decoded;
 * - the decoded bytes, which zlib stops producing at the limit, so a small
 *   gzip of zeros that would inflate to gigabytes is refused after allocating
 *   no more than the limit.
 *
 * What is then read as JSON is held to the whole numbers its objects may leave
 * out (`domain/kernel/format/json-left-out-numbers.ts`), counted before the
 * parse: past them the body is refused as too large.
 */

/**
 * The ingest body limit when `API_BODY_LIMIT_BYTES` is unset (25 MiB) — larger
 * than the 1 MiB every other `/api/*` route gets, since an envelope carries
 * attachments.
 */
const DEFAULT_BODY_LIMIT_BYTES = 25 * 1024 * 1024

/** `API_BODY_LIMIT_BYTES`, or 25 MiB. */
export const ingestBodyLimitBytes = (env: ProcessEnvShape): number =>
  parsePositiveIntEnv(env['API_BODY_LIMIT_BYTES']) ?? DEFAULT_BODY_LIMIT_BYTES

const ACCEPTED_ENCODINGS: ReadonlySet<string> = new Set([
  '',
  'identity',
  'gzip',
  'x-gzip',
  'deflate',
])

/** Why a body is refused: each maps to one HTTP answer. */
export type IngestBodyRefusal = 'unsupported-encoding' | 'too-large' | 'malformed'

export type IngestBody = { readonly bytes: Uint8Array } | { readonly refusal: IngestBodyRefusal }

/** What a decoded body held for its protocol, or why it is refused. */
export type IngestPayload<A> =
  { readonly payload: A } | { readonly refusal: Exclude<IngestBodyRefusal, 'unsupported-encoding'> }

const payloadOf = <A>(payload: A | undefined): IngestPayload<A> =>
  payload === undefined ? { refusal: 'malformed' } : { payload }

/** The Sentry envelope `bytes` hold: each of its JSON texts counted before it is parsed. */
export const readSentryPayload = (bytes: Uint8Array): IngestPayload<SentryEnvelope> => {
  const counter = createLeftOutNumbersCounter()
  const envelope = parseSentryEnvelope(bytes, counter)
  return counter.isOver() ? { refusal: 'too-large' } : payloadOf(envelope)
}

/** The OTLP logs request `bytes` hold, counted before it is parsed. */
export const readOtlpLogsPayload = (bytes: Uint8Array): IngestPayload<OtlpExportLogsRequest> =>
  leavesOutTooManyNumbers(bytes)
    ? { refusal: 'too-large' }
    : payloadOf(decodeOtlpLogsRequest(parseJsonText(bytes)))

/** Decode `bytes` by their content encoding, never producing more than `limit` bytes. */
export const decodeIngestBytes = (
  bytes: Uint8Array,
  encoding: string,
  limit: number
): IngestBody => {
  try {
    if (encoding === 'gzip' || encoding === 'x-gzip') {
      return { bytes: gunzipSync(bytes, { maxOutputLength: limit }) }
    }
    if (encoding === 'deflate') return { bytes: inflateSync(bytes, { maxOutputLength: limit }) }
    return { bytes }
  } catch (error) {
    // zlib refuses an output past `maxOutputLength` with a RangeError; any
    // other failure is a body that does not decompress.
    return { refusal: error instanceof RangeError ? 'too-large' : 'malformed' }
  }
}

/** The decoded body of `request`, or why it is refused. */
export const readIngestBody = async (request: Request, limit: number): Promise<IngestBody> => {
  const encoding = (request.headers.get('content-encoding') ?? '').trim().toLowerCase()
  if (!ACCEPTED_ENCODINGS.has(encoding)) return { refusal: 'unsupported-encoding' }
  if (Number(request.headers.get('content-length') ?? '0') > limit) return { refusal: 'too-large' }
  const raw = await readAtMost(request.body, limit)
  if (raw === undefined) return { refusal: 'too-large' }
  return decodeIngestBytes(raw, encoding, limit)
}
