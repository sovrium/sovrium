/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { leavesOutTooManyNumbers } from '@/domain/kernel/format/json-left-out-numbers'
import { parseJsonText } from '@/domain/kernel/format/json-text'
import { apiBodyLimitBytes } from '@/presentation/api/middleware/request-body-limit'
import type { ProcessEnvShape } from '@/application/ports/services/process-env'

/**
 * What a page sends on its live connection: a message of a few dozen bytes,
 * held to what an API body is held to all the same, before it is parsed: its
 * length (`API_BODY_LIMIT_BYTES`) and the whole numbers its objects leave out
 * (`domain/kernel/format/json-left-out-numbers.ts`). Past either the
 * connection is closed with the protocol's own code for a message too big.
 */
const MESSAGE_TOO_BIG_CODE = 1009

interface ClosableSocket {
  readonly close: (code?: number, reason?: string) => void
}

const byteLengthOf = (data: unknown): number => {
  if (typeof data === 'string') return Buffer.byteLength(data)
  if (data instanceof ArrayBuffer || ArrayBuffer.isView(data)) return data.byteLength
  return data instanceof Blob ? data.size : 0
}

const isTooBig = (data: unknown, maxBytes: number): boolean =>
  byteLengthOf(data) > maxBytes || (typeof data === 'string' && leavesOutTooManyNumbers(data))

/** A client frame as an object, or nothing when it is no JSON object. */
const parsedFrame = (data: unknown): Readonly<Record<string, unknown>> => {
  const parsed = typeof data === 'string' ? parseJsonText(data) : undefined
  return typeof parsed === 'object' && parsed !== null
    ? (parsed as Readonly<Record<string, unknown>>)
    : {}
}

/** Close `ws` when `data` is over what a message may be: whether it was. */
export const closesOnTooBig =
  (env: ProcessEnvShape) =>
  (data: unknown, ws: ClosableSocket): boolean => {
    if (!isTooBig(data, apiBodyLimitBytes(env))) return false
    ws.close(MESSAGE_TOO_BIG_CODE, 'message-too-big')
    return true
  }

/** Answers each message of a connection: a `ping` by `pong`, and every one handed to `take`. */
export const clientMessages = <S extends ClosableSocket>(
  env: ProcessEnvShape,
  on: {
    readonly pong: (ws: S) => void
    readonly take: (message: Readonly<Record<string, unknown>>) => void
  }
) => {
  const closes = closesOnTooBig(env)
  return ({ data }: { readonly data: unknown }, ws: S): void => {
    if (closes(data, ws)) return
    const message = parsedFrame(data)
    if (message['type'] === 'ping' || data === 'ping') on.pong(ws)
    on.take(message)
  }
}
