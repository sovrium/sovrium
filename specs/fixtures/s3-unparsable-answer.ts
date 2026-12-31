/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Say WHAT answered when the S3 client cannot parse an answer.
 *
 * An `@aws-sdk` XML parse error carries only `node_modules` frames in its stack, so
 * nothing says which request it was or what came back. The SDK keeps the body it could
 * not parse as `$responseBodyText` and the raw answer as `$response`; this turns them
 * into a message naming the command, the endpoint, the status and the start of the
 * body, so the failure carries its own diagnosis.
 *
 * An error the SDK parsed (a real S3 error code, a network failure) is
 * returned untouched: only an unparsable answer is described.
 */

/** How much of an unparsable body the message keeps. */
const BODY_SHOWN = 400

const statusOf = (error: object): number | undefined => {
  const response = (error as { readonly $response?: { readonly statusCode?: unknown } }).$response
  return typeof response?.statusCode === 'number' ? response.statusCode : undefined
}

/** The error to throw in place of `error`: described when its answer did not parse, else itself. */
export const describeUnparsableS3Answer = (
  error: unknown,
  request: { readonly commandName: string | undefined; readonly endpoint: string }
): unknown => {
  if (error === null || typeof error !== 'object') return error
  const body = (error as { readonly $responseBodyText?: unknown }).$responseBodyText
  if (typeof body !== 'string') return error
  const status = statusOf(error)
  const shown = body.length > BODY_SHOWN ? `${body.slice(0, BODY_SHOWN)}…` : body
  const original = error instanceof Error ? error.message : String(error)
  return new Error(
    `${request.commandName ?? 'an S3 command'} to ${request.endpoint} got an answer the S3 ` +
      `client could not parse (${status === undefined ? 'no status' : `HTTP ${status}`}, ` +
      `${body.length} byte(s)): ${original}\n--- body ---\n${shown === '' ? '(empty)' : shown}`,
    { cause: error }
  )
}
