/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { randomBytes } from 'node:crypto'
import { Duration } from 'effect'
import { logInfo } from '@/infrastructure/logging/logger'
import { HEARTBEAT_EVERY_MS, type WordHeartbeat } from './foreign-writes-postgres'
import type { SQL } from 'bun'
import type { Effect } from 'effect'

/**
 * What a server's presence among the servers of its database is made of: its
 * channel and its waits, the handles it works through, and what it knows
 * (`server-presence.ts` tells what it does with them).
 */

/**
 * The channel the servers of one database say they are there on. It is the
 * write listener's second channel, and named after its first: the word heard
 * on it is that listener's heartbeat.
 */
export const SERVERS_CHANNEL = 'sovrium_writes_servers'

/** How often a server says it is there: the pace of the heartbeat its word carries. */
export const PRESENCE_EVERY_MS = HEARTBEAT_EVERY_MS

/** How long a server must have heard no other before it counts as alone. */
export const ALONE_AFTER_MS = 750

/**
 * How recently this server must have begun a word that is known to have gone
 * out for a write to be taken: the others then go on reading from the database
 * for at least one more word of this server ({@link PRESENCE_EVERY_MS}).
 */
export const OWN_WORD_WITHIN_MS = ALONE_AFTER_MS - PRESENCE_EVERY_MS

/** How long this server's words must have failed for a waiting write to be refused. */
export const WRITE_WAIT_CEILING_MS = 10_000

/** The longest a write waits, whatever the reason: the deadline a request runs under by default. */
export const WRITE_WAIT_LONGEST_MS = 30_000

/** How long a word may stay unanswered before what it went through is given back and another is said. */
export const WORD_GIVEN_UP_AFTER_MS = 10_000

/** How long after a failed subscription the next one is tried. */
export const RESUBSCRIBE_AFTER_MS = 30_000

/** How long a subscription may take before it counts as failed. */
export const STATEMENT_TIMEOUT = Duration.seconds(1)

/** How many words are remembered until they come back: far more than one window holds. */
export const WORDS_REMEMBERED = 64

/** What the presence works through. Injected by the tests; production hands the server's own. */
export interface ServerPresenceHandles {
  /** Where the other servers are heard: the listener's connection. None: this server only speaks. */
  readonly listener?: Pick<SQL, 'listen'> | undefined
  /** Where this server says it is there: the primary's pool, or a connection kept for its words. */
  readonly pool: Pick<SQL, 'notify'>
  /** Give back what the words went through: run when the server stops speaking. Never rejects. */
  readonly rest?: (() => Promise<void>) | undefined
  /** The heartbeat this server's words carry for its write listener, when it has one. */
  readonly heartbeat?: WordHeartbeat | undefined
  /**
   * How long nothing must have asked this server anything before it stops
   * speaking. `undefined`: it never stops. Read only by a listening server.
   */
  readonly quietAfterMs?: number | undefined
  /** The monotonic clock, in milliseconds. */
  readonly now?: () => number
  /** The wall clock, in milliseconds; `Date.now` by default. */
  readonly wallNow?: () => number
  /** This server's id; random by default. */
  readonly id?: string
  /** Whether the server is stopping, as far as the caller knows: a failure is then not told. */
  readonly stopping?: (() => boolean) | undefined
  /**
   * Whether the pool the words go through is no longer the one the server's
   * writes are sent over: closed, or replaced by another. The writes then
   * leave through a pool no word announces, so this presence holds none of
   * them back. Absent: never.
   */
  readonly retired?: (() => boolean) | undefined
  /** Where a failure is told, with its cause; the error log by default. */
  readonly complain?: ((message: string, cause: unknown) => void) | undefined
  /** Where the two lines an operator reads go; the log by default. */
  readonly tell?: (message: string) => void
}

/** A moment on both clocks. */
export interface Moment {
  readonly mono: number
  readonly wall: number
}

/** One word this server says. */
export interface Word {
  /** When it began to be said: taken before its statement, so it went out no earlier. */
  readonly began: Moment
  /** The heartbeat number it carries for the listener, when there is one. */
  readonly number: number | undefined
  /** When its statement answered; `undefined` until it has. */
  out: Moment | undefined
  /** Whether it came back through the listener. */
  back: boolean
}

/**
 * One stretch of speaking: words that followed one another closely enough for
 * no other server to have stopped hearing this one in between. A silence, or
 * a word that went out later than {@link OWN_WORD_WITHIN_MS} after the one
 * before it began, starts another.
 */
export interface Spell {
  /** Its first word, once that word is out. */
  first: Word | undefined
  /** Whether a word of this spell came back through the listener. */
  returned: boolean
  /** Whether the others have had the time to hear it: once true, for the rest of the spell. */
  writes: boolean
}

/** What the presence knows. */
export interface PresenceState {
  /** Since when nothing was heard from another server; `undefined` while not listening. */
  quietSince: Moment | undefined
  subscribed: boolean
  retryAt: number
  /** Whether the last failure was told: once per streak. */
  failing: boolean
  /** Whether another server is being heard, as last told in the log. */
  hearing: boolean
  /** When something last asked this server anything, on the monotonic clock. */
  askedAt: number
  /** Whether this server stopped speaking because nobody calls it. */
  silent: boolean
  spell: Spell
  /** The words not back yet, by the value drawn for each. */
  readonly words: Map<string, Word>
  /** Whether a word is being said: one at a time. */
  saying: boolean
  /** When the last word began to be said, out or not. */
  lastBegan: Moment | undefined
  /** The last word that went out. */
  lastOut: Word | undefined
  /** When the latest word known to have gone out began: back through the listener, or answered when there is none. */
  proven: Moment | undefined
  /** Since when no word could be said, on the monotonic clock; `undefined` while they go out. */
  failingSince: number | undefined
  /** Why the last word could not be said, while they fail. */
  lastFailure: string | undefined
  /** Whether a refused write, or the pool's retirement, was told: once per streak. */
  refusalTold: boolean
  retirementTold: boolean
  /** How many writes are waiting to be taken or on their way: a server with one is being called. */
  waiting: number
  /** Whether the server is stopping: nothing is said or told from then on. */
  stopped: boolean
  /**
   * The writes waiting for this server's next news (a word out, back or
   * failed, a turn, the stop): each is woken once, inline, and looks again.
   */
  wakers: Set<() => void>
}

/** Whether `later` is at least `ms` after `earlier`, on both clocks. */
export const apart = (earlier: Moment, later: Moment, ms: number): boolean =>
  later.mono - earlier.mono >= ms && later.wall - earlier.wall >= ms

/** Whether `later` is no earlier than `earlier` and at most `ms` after it, on both clocks. */
export const within = (earlier: Moment, later: Moment, ms: number): boolean =>
  later.mono - earlier.mono >= 0 &&
  later.mono - earlier.mono <= ms &&
  later.wall - earlier.wall >= 0 &&
  later.wall - earlier.wall <= ms

/** Whether a whole {@link ALONE_AFTER_MS} passed since `since`, on both clocks. */
export const quietLongEnough = (since: Moment | undefined, now: Moment): boolean =>
  since !== undefined && apart(since, now, ALONE_AFTER_MS)

/** Whether this server may count as the only one on its database. */
export interface ServerPresence {
  readonly alone: () => boolean
  /** Note that something asked this server a thing: it speaks, or goes on speaking. */
  readonly asked: () => void
  /**
   * Wait until this server may take a write, then answer `true`; `false` when
   * its words failed for {@link WRITE_WAIT_CEILING_MS}, or the wait reached
   * {@link WRITE_WAIT_LONGEST_MS}. At once, and `true`, while it is speaking.
   */
  readonly admitWrite: Effect.Effect<boolean>
  /** Whether a write may be taken at this instant, with nothing to wait for. */
  readonly takesWritesNow: () => boolean
  /** A write is on its way: the server speaks until the function answered is called. */
  readonly holding: () => () => void
}

/** What the listening and the speaking of one server share. */
export interface PresenceRun {
  readonly handles: ServerPresenceHandles
  readonly id: string
  readonly state: PresenceState
  readonly mono: () => number
  readonly moment: () => Moment
  readonly tell: (message: string) => void
  /** How to remove the registration made, if any. */
  readonly unlisteners: { list: readonly (() => Promise<void>)[] }
}

export const newSpell = (): Spell => ({ first: undefined, returned: false, writes: false })

/** A presence's run, before its first word. */
export const newRun = (handles: ServerPresenceHandles): PresenceRun => {
  const mono = handles.now ?? (() => performance.now())
  const wall = handles.wallNow ?? (() => Date.now())
  return {
    handles,
    id: handles.id ?? `${String(process.pid)}_${randomBytes(8).toString('hex')}`,
    state: {
      quietSince: undefined,
      subscribed: false,
      retryAt: 0,
      failing: false,
      hearing: false,
      askedAt: mono(),
      silent: false,
      spell: newSpell(),
      words: new Map(),
      saying: false,
      lastBegan: undefined,
      lastOut: undefined,
      proven: undefined,
      failingSince: undefined,
      lastFailure: undefined,
      refusalTold: false,
      retirementTold: false,
      waiting: 0,
      stopped: false,
      wakers: new Set(),
    },
    mono,
    moment: () => ({ mono: mono(), wall: wall() }),
    tell: handles.tell ?? ((message) => logInfo(message)),
    unlisteners: { list: [] },
  }
}
