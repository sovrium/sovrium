/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The typing half of an app connection (`app-connection-handlers.ts`): who
 * types under the first record the connection follows, under
 * `auth.presence.typing`, and the client frames it reads.
 */

import { typingNameOfProgram } from '@/application/use-cases/auth/user-presence-programs'
import { parseJsonText } from '@/domain/kernel/format/json-text'
import { logError } from '@/infrastructure/logging/logger'
import { runOnRequest } from '@/presentation/api/runtime/run-effect'
import { recordActivityOf, type WatchedRecord } from './app-connection-follow'
import type { App } from '@/domain/models/app'
import type { RequestRealtime } from '@/presentation/api/runtime/request-realtime'
import type { Context } from 'hono'

/** Who a typing frame names, and whether she may send one. */
export interface TypingOwner {
  /** The channel her typing frames are published on. */
  readonly realtime: Pick<RequestRealtime, 'channels'>
  readonly app: App
  readonly userId: string
  /** Whether her role is shown presence (`auth.presence.visibleTo`). */
  readonly sees: boolean
  /** Her display name, as her typing frames name her. */
  readonly name: string | undefined
}

/** How long a typing indicator lasts after the last keystroke, and how often it is re-sent. */
const TYPING_EXPIRY_MS = 5000
const TYPING_THROTTLE_MS = 2000

/**
 * The typing half of a connection: a `typing` frame on the record it follows,
 * re-sent at most every two seconds while she types, and withdrawn when she
 * stops, sends, or leaves — or on its own five seconds after her last keystroke.
 */
export const typingRelay = (owner: TypingOwner, watched: () => WatchedRecord | undefined) => {
  const state: { timer?: ReturnType<typeof setTimeout>; sentAt: number } = { sentAt: 0 }
  const enabled = owner.app.auth?.presence?.typing === true && owner.sees
  const publish = (typing: boolean): void => {
    const record = watched()
    if (record === undefined) return
    const { pagePath } = record
    owner.realtime.channels.publish(recordActivityOf(owner.app.name, record), {
      type: 'typing',
      userId: owner.userId,
      ...(owner.name !== undefined && { name: owner.name }),
      pagePath,
      typing,
    })
  }
  const stop = (): void => {
    if (state.timer === undefined) return
    clearTimeout(state.timer)
    state.timer = undefined
    state.sentAt = 0
    publish(false)
  }
  const type = (): void => {
    if (state.timer !== undefined) clearTimeout(state.timer)
    state.timer = setTimeout(stop, TYPING_EXPIRY_MS)
    const now = Date.now()
    if (now - state.sentAt < TYPING_THROTTLE_MS) return
    state.sentAt = now
    publish(true)
  }
  return {
    receive: (message: { readonly type?: unknown; readonly typing?: unknown }): void => {
      if (!enabled || message.type !== 'typing' || watched() === undefined) return
      if (message.typing === true) type()
      else stop()
    },
    stop,
  }
}

/**
 * The name her typing frames carry, read once when the connection opens and
 * only when it can send them: typing is on and she is shown presence. A name
 * that cannot be read names nobody.
 */
export const typingNameOf = async (
  c: Context,
  app: App,
  input: { readonly userId: string; readonly sees: boolean }
): Promise<string | undefined> => {
  if (app.auth?.presence?.typing !== true || !input.sees) return undefined
  const read = await runOnRequest(c, typingNameOfProgram(input.userId))
  if (read._tag === 'Failure') {
    logError('[presence] a typing name could not be read; her frames name nobody', read.failure)
    return undefined
  }
  return read.success
}

/** Read a client frame as an object, or nothing. */
export const parseClientFrame = (data: unknown): Readonly<Record<string, unknown>> => {
  if (typeof data !== 'string') return {}
  const parsed = parseJsonText(data)
  return typeof parsed === 'object' && parsed !== null
    ? (parsed as Readonly<Record<string, unknown>>)
    : {}
}
