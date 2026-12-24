/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { timingSafeEqual } from 'node:crypto'
import { isAbsolute } from 'node:path'
import { parseJsonRecord } from '@/domain/kernel/format/json-text'
import {
  decodeDesktopFirstAccountRequestFrame,
  decodeDesktopSessionRequestFrame,
} from '@/domain/models/api/config/desktop-session'
import { isComputerFailureCode } from '@/domain/models/app/automations/actions/computer/computer-failure-service'
import { COMPUTER_FOLDER_NAME } from '@/domain/models/process-env/computer'
import type { ComputerFailureCode } from '@/domain/models/app/automations/actions/computer/computer-failure-service'

/**
 * The engine's half of the desktop channel's framing ([internal ref] D4), pure: no
 * process, no clock, so the shared vectors (`desktop/src-tauri/computer-channel-vectors.json`)
 * replay against it in a unit test, as the shell's half replays them in Rust.
 *
 * Desktop → engine frames arrive on stdin, engine → desktop frames leave on
 * stdout, one JSON object per line, at most 65,536 bytes of UTF-8 a line, the
 * newline excluded. Every frame carries the per-spawn key the desktop sends in
 * its `hello`: 64 lower-case hexadecimal characters, compared in constant time.
 */

/** The protocol version every frame carries as `v`. */
export const CHANNEL_VERSION = 1

/** The longest line either side accepts, in bytes of UTF-8, the newline excluded. */
export const MAX_LINE_BYTES = 65_536

/** The operations a desktop app may offer in its `hello` ([internal ref] D3), by their wire names. */
export const DESKTOP_OPS = ['notify', 'open', 'clipboard'] as const
export type DesktopOp = (typeof DESKTOP_OPS)[number]

// ─── Keys ─────────────────────────────────────────────────────────────────────

/** Whether `value` has the shape of a channel key. */
export const isChannelKey = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)

/** Constant-time key comparison; a value that is not a string of the same length never matches. */
export const keyMatches = (expected: string, candidate: unknown): boolean => {
  if (typeof candidate !== 'string' || candidate.length !== expected.length) return false
  return timingSafeEqual(Buffer.from(candidate), Buffer.from(expected))
}

// ─── Splitting a byte stream into lines ───────────────────────────────────────

export interface LineSplitterEvents {
  readonly onLine: (line: string) => void
  /** A line over the limit was dropped whole; `bytes` is how many it held. */
  readonly onOversize: (bytes: number) => void
}

/**
 * Reassemble lines from chunks however the pipe cut them. Bytes are buffered,
 * so a UTF-8 sequence cut across two chunks decodes whole. A line over the
 * limit is dropped, and the reader discards until the next newline without
 * holding the rest, so a megabyte with no newline costs it nothing.
 */
export const createLineSplitter = (
  events: LineSplitterEvents,
  maxLineBytes: number = MAX_LINE_BYTES
): { readonly feed: (chunk: Uint8Array) => void; readonly finish: () => void } => {
  const state: SplitterState = { pending: [], pendingBytes: 0, discarding: false, discarded: 0 }
  return {
    feed: (chunk) => {
      const bytes = Buffer.from(chunk)
      let start = 0
      let newline = bytes.indexOf(0x0a, start)
      while (newline !== -1) {
        finishLine(state, bytes.subarray(start, newline), events, maxLineBytes)
        start = newline + 1
        newline = bytes.indexOf(0x0a, start)
      }
      if (start < bytes.length) keepPart(state, Buffer.from(bytes.subarray(start)), maxLineBytes)
    },
    // A fragment left at the end of the stream is reported like a line.
    finish: () => {
      if (state.discarding) events.onOversize(state.discarded)
      else if (state.pendingBytes > 0) events.onLine(Buffer.concat(state.pending).toString('utf8'))
      resetSplitter(state)
    },
  }
}

/** The bytes of the line being read, or how many of an oversize line were thrown away. */
interface SplitterState {
  pending: readonly Buffer[]
  pendingBytes: number
  discarding: boolean
  discarded: number
}

const resetSplitter = (state: SplitterState): void => {
  state.pending = []
  state.pendingBytes = 0
  state.discarding = false
  state.discarded = 0
}

/** The line ends with `tail`: report it, or report it oversize. */
const finishLine = (
  state: SplitterState,
  tail: Buffer,
  events: LineSplitterEvents,
  maxLineBytes: number
): void => {
  const bytes = state.discarding ? state.discarded + tail.length : state.pendingBytes + tail.length
  if (state.discarding || bytes > maxLineBytes) {
    events.onOversize(bytes)
  } else {
    const line = Buffer.concat([...state.pending, tail]).toString('utf8')
    events.onLine(line.endsWith('\r') ? line.slice(0, -1) : line)
  }
  resetSplitter(state)
}

/** Keep `part` of a line not yet ended, or count it when the line is already too long. */
const keepPart = (state: SplitterState, part: Buffer, maxLineBytes: number): void => {
  if (state.discarding) {
    state.discarded += part.length
    return
  }
  if (state.pendingBytes + part.length > maxLineBytes) {
    const discarded = state.pendingBytes + part.length
    resetSplitter(state)
    state.discarding = true
    state.discarded = discarded
    return
  }
  state.pending = [...state.pending, part]
  state.pendingBytes += part.length
}

// ─── Reading the desktop's frames ─────────────────────────────────────────────

/** A reply to one request: the operation was done, or refused with a code. */
export type DesktopReply =
  | { readonly id: string; readonly ok: true }
  | {
      readonly id: string
      readonly ok: false
      readonly code: ComputerFailureCode
      readonly message: string
    }

/** What one stdin line is, read as the engine reads it. */
export type DesktopLine =
  | {
      readonly kind: 'hello'
      readonly key: string
      readonly os: string
      readonly ops: readonly string[]
    }
  | {
      readonly kind: 'grants'
      readonly folders: readonly { readonly name: string; readonly path: string }[]
    }
  | { readonly kind: 'reply'; readonly reply: DesktopReply }
  /** The desktop asks for a session (`desktop-session.ts`); `email` names the owner it picked. */
  | { readonly kind: 'session_request'; readonly id: string; readonly email?: string }
  /** After `no-owner`, the desktop asks for the address of the owner's first account. */
  | { readonly kind: 'first_account_request'; readonly id: string }
  /** Not a keyed frame of this spawn: another key, none, or nothing a frame can be. */
  | { readonly kind: 'unkeyed' }
  /** Keyed, but not a frame the engine can act on; `reason` says why. */
  | { readonly kind: 'malformed'; readonly reason: string }
  /** A keyed `grants` frame the engine cannot read: its grants are cleared ([internal ref] Revision 2, B). */
  | { readonly kind: 'unreadable-grants'; readonly reason: string }

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const readHello = (value: Readonly<Record<string, unknown>>): DesktopLine => {
  const { k, os, ops } = value
  if (!isChannelKey(k)) return { kind: 'malformed', reason: 'hello.k is not a channel key' }
  if (typeof os !== 'string') return { kind: 'malformed', reason: 'hello.os is not a name' }
  if (!Array.isArray(ops) || !ops.every((op) => typeof op === 'string')) {
    return { kind: 'malformed', reason: 'hello.ops is not a list of operations' }
  }
  return { kind: 'hello', key: k, os, ops }
}

const readGrants = (value: Readonly<Record<string, unknown>>): DesktopLine => {
  const { folders } = value
  const valid =
    Array.isArray(folders) &&
    folders.every(
      (grant) =>
        isRecord(grant) && typeof grant['name'] === 'string' && typeof grant['path'] === 'string'
    )
  return valid
    ? { kind: 'grants', folders: folders as { name: string; path: string }[] }
    : { kind: 'malformed', reason: 'grants.folders is not a list of folders' }
}

const readReply = (value: Readonly<Record<string, unknown>>): DesktopLine => {
  const { id, ok, code, message } = value
  if (typeof id !== 'string' || id === '') {
    return { kind: 'malformed', reason: 'reply.id is not a request id' }
  }
  if (ok === true) return { kind: 'reply', reply: { id, ok: true } }
  if (ok !== false) return { kind: 'malformed', reason: 'reply.ok is not a boolean' }
  if (!isComputerFailureCode(code)) {
    return { kind: 'malformed', reason: 'reply.code is not a code of the family' }
  }
  return {
    kind: 'reply',
    reply: { id, ok: false, code, message: typeof message === 'string' ? message : '' },
  }
}

// The frame is never quoted in the reason: it is a credential request.
const readSessionRequest = (value: Readonly<Record<string, unknown>>): DesktopLine => {
  const frame = decodeDesktopSessionRequestFrame(value)
  if (frame._tag === 'None') {
    return { kind: 'malformed', reason: 'session_request is not a session request frame' }
  }
  const { id, email } = frame.value
  return email === undefined
    ? { kind: 'session_request', id }
    : { kind: 'session_request', id, email }
}

// Never quoted either: it asks for a credential.
const readFirstAccountRequest = (value: Readonly<Record<string, unknown>>): DesktopLine => {
  const frame = decodeDesktopFirstAccountRequestFrame(value)
  return frame._tag === 'None'
    ? { kind: 'malformed', reason: 'first_account_request is not a first-account request frame' }
    : { kind: 'first_account_request', id: frame.value.id }
}

/** Why a grant can bind nothing: a name outside the folder grammar, or a relative path. */
export const grantShapeRefusal = (grant: {
  readonly name: string
  readonly path: string
}): string | undefined => {
  if (!COMPUTER_FOLDER_NAME.test(grant.name)) return 'its name is not a folder name'
  return isAbsolute(grant.path) ? undefined : 'its path is not absolute'
}

const versionRefusal = (value: Readonly<Record<string, unknown>>): DesktopLine | undefined =>
  value['v'] === CHANNEL_VERSION
    ? undefined
    : { kind: 'malformed', reason: `v is ${JSON.stringify(value['v'])}, not 1` }

/** A keyed frame of this session, read by its type. */
const readKeyed = (value: Readonly<Record<string, unknown>>): DesktopLine => {
  switch (value['type']) {
    case 'hello':
      return { kind: 'malformed', reason: 'a second hello' }
    case 'grants':
      return readGrants(value)
    case 'reply':
      return readReply(value)
    case 'session_request':
      return readSessionRequest(value)
    case 'first_account_request':
      return readFirstAccountRequest(value)
    default:
      return { kind: 'malformed', reason: `"${String(value['type'])}" is not a desktop frame type` }
  }
}

/**
 * Classify one stdin line. `key` is the key of the `hello` the engine
 * accepted, `undefined` until then: before it, only a `hello` is a frame.
 */
export const readDesktopLine = (line: string, key: string | undefined): DesktopLine => {
  const value = line.trimStart().startsWith('{') ? parseJsonRecord(line) : undefined
  if (value === undefined || typeof value['type'] !== 'string') return { kind: 'unkeyed' }
  if (key === undefined) {
    return value['type'] === 'hello'
      ? (versionRefusal(value) ?? readHello(value))
      : { kind: 'unkeyed' }
  }
  if (!keyMatches(key, value['k'])) return { kind: 'unkeyed' }
  return grantsToldApart(value['type'], versionRefusal(value) ?? readKeyed(value))
}

/** A keyed `grants` frame that cannot be read is told apart from other malformed frames. */
const grantsToldApart = (type: unknown, read: DesktopLine): DesktopLine =>
  read.kind === 'malformed' && type === 'grants'
    ? { kind: 'unreadable-grants', reason: read.reason }
    : read

// ─── Writing the engine's frames ──────────────────────────────────────────────

/** One request as one line, newline included: `{v,k,type,id,op,args}` in that order. */
export const encodeRequest = (
  key: string,
  id: string,
  op: string,
  args: Readonly<Record<string, unknown>>
): string => `${JSON.stringify({ v: CHANNEL_VERSION, k: key, type: 'request', id, op, args })}\n`

/** The names of the folders this config uses, as one line, newline included. */
export const encodeFolders = (key: string, names: readonly string[]): string =>
  `${JSON.stringify({ v: CHANNEL_VERSION, k: key, type: 'folders', names })}\n`

/** The engine's answer to one `session_request`, as one line, newline included. */
export type DesktopSessionAnswer =
  | {
      readonly ok: true
      readonly cookie: { readonly name: string; readonly value: string }
      readonly expiresAt: string
    }
  | { readonly ok: false; readonly code: 'no-sign-in' | 'no-owner' | 'refused' }

/** One `session` answer as one line, newline included: `{v,k,type,id,ok,…}` in that order. */
export const encodeSessionAnswer = (
  key: string,
  id: string,
  answer: DesktopSessionAnswer
): string => `${JSON.stringify({ v: CHANNEL_VERSION, k: key, type: 'session', id, ...answer })}\n`

/** The engine's answer to one `first_account_request`. */
export type DesktopFirstAccountAnswer =
  | { readonly ok: true; readonly url: string }
  | { readonly ok: false; readonly code: 'no-sign-in' | 'has-owner' | 'refused' }

/** One `first_account` answer as one line, newline included: `{v,k,type,id,ok,…}` in that order. */
export const encodeFirstAccountAnswer = (
  key: string,
  id: string,
  answer: DesktopFirstAccountAnswer
): string =>
  `${JSON.stringify({ v: CHANNEL_VERSION, k: key, type: 'first_account', id, ...answer })}\n`

/** Whether an encoded line (newline included) fits the line limit. */
export const fitsLine = (encoded: string): boolean =>
  Buffer.byteLength(encoded, 'utf8') - 1 <= MAX_LINE_BYTES
