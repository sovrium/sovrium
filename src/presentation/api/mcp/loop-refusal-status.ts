/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { selfDispatchMark } from '@/application/ports/services/app-self-dispatch'
import { replaceResponse } from '@/presentation/api/runtime/replace-response'
import type { Context, Next } from 'hono'

/**
 * The JSON-RPC error data a tool call refused at the record-event depth limit
 * carries (`answeredToolFailure`): set by the server's own refusal, never by
 * anything the client sent.
 */
export const RECORD_EVENT_DEPTH_LIMIT_CODE = 'RECORD_EVENT_DEPTH_LIMIT'

/** A JSON-RPC message whose `error` is the server's refusal at the depth limit. */
const isLoopRefusal = (message: unknown): boolean => {
  if (message === null || typeof message !== 'object') return false
  const { error } = message as { readonly error?: { readonly data?: unknown } }
  const data = error?.data as { readonly code?: unknown } | undefined
  return data?.code === RECORD_EVENT_DEPTH_LIMIT_CODE
}

/** Whether a JSON-RPC answer, single or batch, holds a tool call refused at the limit. */
export const holdsLoopRefusal = (body: unknown): boolean =>
  Array.isArray(body) ? body.some(isLoopRefusal) : isLoopRefusal(body)

const readJson = async (response: Response): Promise<unknown> => {
  try {
    return await response.clone().json()
  } catch {
    // Not JSON (an SSE stream, an empty 202): nothing to read a refusal from.
    return undefined
  }
}

/**
 * Answer an MCP request with HTTP 409 when a tool call in it was refused at
 * the record-event depth limit, the JSON-RPC body unchanged, so the
 * automation step that sent it fails on the status as it does over the
 * records API.
 *
 * Only for a request the app sent to itself in process (the mark on `env`,
 * which no outside caller can set): an outside response is never read, and
 * keeps the transport's own status. Every other answer keeps its status too.
 */
export const loopRefusalStatus = async (c: Context, next: Next): Promise<void> => {
  await next()
  if (selfDispatchMark(c.env) === undefined) return
  const response = c.res
  if (!(response.headers.get('content-type') ?? '').includes('application/json')) return
  if (!holdsLoopRefusal(await readJson(response))) return
  replaceResponse(c, new Response(response.body, { status: 409, headers: response.headers }))
}
