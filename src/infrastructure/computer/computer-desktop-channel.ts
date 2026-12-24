/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { randomUUID } from 'node:crypto'
import { Effect } from 'effect'
import { ComputerFailure } from '@/application/ports/services/computer-host'
import { computerFailureMessage } from '@/domain/models/app/automations/actions/computer/computer-failure-service'
import { parseComputerEnv } from '@/domain/models/process-env/computer'
import { writeDesktopFrame } from '@/infrastructure/logging/log-format'
import { logWarning } from '@/infrastructure/logging/logger'
import {
  createLineSplitter,
  encodeFolders,
  encodeRequest,
  fitsLine,
  MAX_LINE_BYTES,
  readDesktopLine,
  type DesktopLine,
  type DesktopOp,
  type DesktopReply,
} from './computer-desktop-frames'
import {
  applyGrants,
  awaitGrants,
  clearGrants,
  keptGrants,
  wakeHelloWaiters,
  type GrantsIo,
  type GrantsListener,
  type GrantsState,
} from './computer-desktop-grants'
import {
  answerFirstAccountRequest,
  answerSessionRequest,
  type DesktopSessionIssuer,
  type DesktopSessionsRelease,
} from './computer-desktop-sessions'
import { machineGrantRefusal } from './computer-machine-grant-refusal'

/**
 * The engine's half of the channel to the desktop app ([internal ref] D4): the
 * engine's own stdio, held by the shell that spawned it.
 *
 * The desktop writes on the engine's stdin: `hello` first (the per-spawn key
 * and the operations this desktop build performs), `grants` (the folders it may reach), and one
 * `reply` per request. The engine writes on its stdout: `folders` right after
 * the `hello` it accepts, and one `request` per operation the desktop must do.
 * Before `hello` the engine writes nothing: it has no key to put on a frame. A
 * frame without the key is never acted on: the engine drops it with one
 * protocol warning on stderr (where every log line goes under the desktop
 * marker, `log-format.ts`).
 *
 * A request waits up to 2 seconds for `hello` at first use and up to 10
 * seconds for its reply, and is never sent again: a step's own `retry`
 * decides. When stdin reaches its end the desktop app is gone: every request
 * in flight fails `computer_unavailable`, and the engine stops
 * (`SOVRIUM_SHUTDOWN_ON_STDIN_CLOSE`, `lifecycle.ts`).
 *
 * ONE channel per process, opened when the first `ComputerHost` is built under
 * the desktop marker and kept for the process's life: stdin is the process's,
 * and a `--watch` reload, which rebuilds every layer, must not lose the
 * `hello` the desktop sent once. The grants it keeps: `computer-desktop-grants.ts`.
 */

/** How long a first use waits for the desktop app's `hello`. */
export const HELLO_WAIT_MS = 2000

/** How long a request waits for its reply. */
export const REPLY_WAIT_MS = 10_000

/** A request to the desktop app: done, or the failure the step records. */
export interface DesktopChannel {
  readonly request: (
    op: DesktopOp,
    args: Readonly<Record<string, unknown>>
  ) => Effect.Effect<void, ComputerFailure>
  /**
   * Answer `session_request` frames through `issuer` from now on (the real
   * server boot sets it). The release returned stops serving through `issuer`
   * and either waits for its desktop sessions to be deleted (`end`) or keeps
   * them for the server a `--watch` restart boots next (`handOver`). Served
   * after the desktop app went away, its sessions end at once.
   */
  readonly serveSessions: (issuer: DesktopSessionIssuer) => DesktopSessionsRelease
  /**
   * The folders the person granted and the engine kept, by name: waits for
   * the desktop app's first `grants` frame up to 2 seconds, and is empty
   * until one is read, or after a line that may have carried one was unreadable.
   */
  readonly grants: Effect.Effect<ReadonlyMap<string, string>>
  /** Tell the desktop app the folder names the config uses: now, or right after its `hello`. */
  readonly announceFolders: (names: readonly string[]) => void
  /**
   * Be told each `grants` frame the engine keeps, BEFORE its grants are read
   * by anything: {@link DesktopChannel.grants} waits until every listener's
   * promise settled. Answers the function that stops telling.
   */
  readonly onGrants: (listener: GrantsListener) => () => void
}

/** What the channel reads and writes: the process's streams, or a test's. */
export interface ChannelIo extends GrantsIo {
  readonly onData: (listener: (chunk: Uint8Array) => void) => void
  readonly onEnd: (listener: () => void) => void
  /** Write one encoded frame on the stream the desktop reads. */
  readonly writeFrame: (line: string) => void
}

/** What each operation does, for a refusal naming it. */
const OP_PHRASES: Readonly<Record<DesktopOp, string>> = {
  notify: 'show notifications',
  open: 'open files or addresses',
  clipboard: 'write to the clipboard',
}

const failure = (code: ComputerFailure['code'], detail: string): ComputerFailure =>
  new ComputerFailure({ code, message: computerFailureMessage(code, detail) })

const NO_HELLO = failure(
  'computer_unavailable',
  `the desktop app did not answer: it did not say what it can do within ${String(HELLO_WAIT_MS / 1000)} seconds. Quit and reopen the desktop app if this happens again.`
)

const NO_REPLY = failure(
  'computer_unavailable',
  `the desktop app did not answer within ${String(REPLY_WAIT_MS / 1000)} seconds; the request was not sent again, and the step's retry may try once more.`
)

const GONE = failure('computer_unavailable', 'the desktop app has closed.')

const LINE_LIMIT = `${MAX_LINE_BYTES.toLocaleString('en-US')} bytes`

/** Why a request too long for one line was not sent: the clipboard's says what it left as it was. */
const oversizeRequest = (op: DesktopOp): string =>
  op === 'clipboard'
    ? `the text takes more than the ${LINE_LIMIT} of one message to the desktop app (about 65,000 plain characters, fewer with accented letters, other scripts, emoji, quotes or line breaks); it was not cut, and the clipboard is unchanged.`
    : `the request is over the ${LINE_LIMIT} of one line to the desktop app, so it was not sent; shorten the text.`

/** What the channel knows, mutated only by the reader of its stdin. */
interface ChannelState extends GrantsState {
  key: string | undefined
  ops: ReadonlySet<string>
  /** The folder names the config uses, sent after `hello` and on each change. */
  folders: readonly string[]
  readonly pending: Map<string, (reply: DesktopReply | 'gone') => void>
  /** Who answers `session_request`, set by the server build; none until then. */
  sessions: DesktopSessionIssuer | undefined
}

/** Answer a keyed ask for a session or for the owner's first account, once `hello` was accepted. */
const onCredentialAsk = (
  state: ChannelState,
  io: ChannelIo,
  read: Extract<DesktopLine, { kind: 'session_request' | 'first_account_request' }>
): void => {
  const { key, sessions } = state
  if (key === undefined) return
  Effect.runFork(
    read.kind === 'session_request'
      ? answerSessionRequest(sessions, { key, id: read.id, email: read.email }, io)
      : answerFirstAccountRequest(sessions, { key, id: read.id }, io)
  )
}

/** Act on one stdin line: accept `hello`, settle a reply, or drop it with one warning. */
const onDesktopLine = (state: ChannelState, io: ChannelIo, read: DesktopLine): void => {
  const dropped = (what: string): void =>
    io.warn(`[computer] desktop channel protocol: ${what}; the frame was dropped`)
  switch (read.kind) {
    case 'hello':
      state.key = read.key
      state.ops = new Set(read.ops)
      io.writeFrame(encodeFolders(read.key, state.folders))
      wakeHelloWaiters(state)
      return
    case 'reply': {
      const settle = state.pending.get(read.reply.id)
      if (settle === undefined) return dropped('a reply to no request in flight')
      state.pending.delete(read.reply.id)
      settle(read.reply)
      return
    }
    case 'unkeyed':
      return dropped('a line without this session key')
    case 'malformed':
      return dropped(read.reason)
    case 'grants':
      return applyGrants(state, keptGrants(io, read.folders))
    case 'unreadable-grants':
      dropped(read.reason)
      return clearGrants(state, io, 'a grants frame could not be read')
    case 'session_request':
    case 'first_account_request':
      return onCredentialAsk(state, io, read)
  }
}

/** The desktop app is gone: every request in flight fails, and so does every wait for `hello`. */
const onDesktopGone = (state: ChannelState): void => {
  state.ended = true
  // Its desktop sessions end with it. Under SOVRIUM_SHUTDOWN_ON_STDIN_CLOSE the
  // shutdown also waits for the server's release, which deletes them again.
  if (state.sessions !== undefined) Effect.runFork(state.sessions.endAll)
  for (const settle of state.pending.values()) settle('gone')
  state.pending.clear()
  wakeHelloWaiters(state)
}

/** The key of the accepted hello, waiting for it up to {@link HELLO_WAIT_MS}. */
const awaitHello = (state: ChannelState): Effect.Effect<string, ComputerFailure> =>
  Effect.callback<string, ComputerFailure>((resume) => {
    const settle = (timedOut: boolean): void => {
      if (state.key === undefined && !state.ended && !timedOut) return
      clearTimeout(timer)
      state.helloWaiters.delete(wake)
      if (state.key !== undefined) resume(Effect.succeed(state.key))
      else resume(Effect.fail(state.ended ? GONE : NO_HELLO))
    }
    const wake = (): void => settle(false)
    const waitMs = state.key === undefined && !state.ended ? HELLO_WAIT_MS : 0
    const timer = setTimeout(() => settle(true), waitMs)
    state.helloWaiters.add(wake)
    return Effect.sync(() => {
      clearTimeout(timer)
      state.helloWaiters.delete(wake)
    })
  })

/** Send one request and wait up to {@link REPLY_WAIT_MS} for its reply; never send it again. */
const exchange = (
  state: ChannelState,
  io: ChannelIo,
  key: string,
  request: { readonly op: DesktopOp; readonly args: Readonly<Record<string, unknown>> }
): Effect.Effect<void, ComputerFailure> =>
  Effect.callback<void, ComputerFailure>((resume) => {
    const id = randomUUID()
    const line = encodeRequest(key, id, request.op, request.args)
    if (!fitsLine(line)) {
      resume(Effect.fail(failure('text_too_large', oversizeRequest(request.op))))
      return
    }
    const timer = setTimeout(() => {
      state.pending.delete(id)
      resume(Effect.fail(NO_REPLY))
    }, REPLY_WAIT_MS)
    state.pending.set(id, (reply) => {
      clearTimeout(timer)
      if (reply === 'gone') resume(Effect.fail(GONE))
      else if (reply.ok) resume(Effect.void)
      else resume(Effect.fail(failure(reply.code, reply.message)))
    })
    io.writeFrame(line)
    return Effect.sync(() => {
      clearTimeout(timer)
      state.pending.delete(id)
    })
  })

/** A channel before the desktop app said hello. */
const newChannelState = (): ChannelState => ({
  key: undefined,
  ops: new Set(),
  ended: false,
  grants: undefined,
  folders: [],
  helloWaiters: new Set(),
  grantsListeners: new Set(),
  applying: Promise.resolve(),
  pendingGrants: 0,
  pending: new Map(),
  sessions: undefined,
})

/** Answer `session_request` through `issuer` until the release it answers is run. */
const serveSessionsThrough = (
  state: ChannelState,
  issuer: DesktopSessionIssuer
): DesktopSessionsRelease => {
  state.sessions = issuer
  // The desktop app went away before this server served it: what it handed over ends now.
  if (state.ended) Effect.runFork(issuer.endAll)
  const stopServing = (then: Effect.Effect<void>) =>
    Effect.suspend(() => {
      if (state.sessions === issuer) state.sessions = undefined
      return then
    })
  return { end: stopServing(issuer.endAll), handOver: stopServing(issuer.handOver) }
}

/** The engine's half of one channel over `io`. */
export const openDesktopChannel = (io: ChannelIo): DesktopChannel => {
  const state = newChannelState()
  const splitter = createLineSplitter({
    onLine: (line) => onDesktopLine(state, io, readDesktopLine(line, state.key)),
    onOversize: (bytes) => {
      io.warn(
        `[computer] desktop channel protocol: a line of ${String(bytes)} bytes, over the limit; the frame was dropped`
      )
      clearGrants(state, io, 'a line too long to read may have carried the grants')
    },
  })
  io.onData((chunk) => splitter.feed(chunk))
  io.onEnd(() => {
    if (state.ended) return
    splitter.finish()
    onDesktopGone(state)
  })
  return {
    request: (op, args) =>
      Effect.gen(function* () {
        if (state.ended) return yield* GONE
        const key = yield* awaitHello(state)
        if (!state.ops.has(op)) {
          return yield* failure(
            'computer_unsupported',
            `the desktop app on this computer cannot ${OP_PHRASES[op]} yet.`
          )
        }
        return yield* exchange(state, io, key, { op, args })
      }).pipe(Effect.withSpan('computer.desktop-request', { attributes: { op } })),
    serveSessions: (issuer) => serveSessionsThrough(state, issuer),
    grants: awaitGrants(state),
    announceFolders: (names) => {
      const same =
        names.length === state.folders.length &&
        names.every((name, index) => name === state.folders[index])
      if (same) return
      state.folders = names
      if (state.key !== undefined && !state.ended) io.writeFrame(encodeFolders(state.key, names))
    },
    onGrants: (listener) => {
      state.grantsListeners.add(listener)
      return () => {
        state.grantsListeners.delete(listener)
      }
    },
  }
}

/**
 * The process's one channel. Mutable on purpose and kept across layer
 * rebuilds: see the module header.
 */
const processChannel = new Map<'channel', DesktopChannel>()

/** The folder variables left in the desktop app's environment, warned about once: they bind nothing there. */
const warnIgnoredFolderVariables = (): void => {
  const parsed = parseComputerEnv(process.env)
  if (!parsed.ok) return
  for (const variable of parsed.config.ignoredFolderVariables) {
    logWarning(
      `[computer] ${variable} is ignored under the desktop app: folders are granted in the desktop app under Folders.`
    )
  }
}

/** The process's channel over its stdin and its reserved stdout, opened on first call. */
export const processDesktopChannel = (): DesktopChannel => {
  const existing = processChannel.get('channel')
  if (existing !== undefined) return existing
  warnIgnoredFolderVariables()
  const channel = openDesktopChannel({
    grantRefusal: machineGrantRefusal,
    onData: (listener) => {
      process.stdin.on('data', listener)
    },
    onEnd: (listener) => {
      process.stdin.on('end', listener)
      process.stdin.on('close', listener)
    },
    writeFrame: writeDesktopFrame,
    warn: (message) => logWarning(message),
  })
  processChannel.set('channel', channel)
  return channel
}
