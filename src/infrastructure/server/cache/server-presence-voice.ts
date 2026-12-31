/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { ReservedSQL, SQL } from 'bun'

/**
 * Where a server's words go (`server-presence.ts`).
 *
 * A word is one short statement on the request pool, and while nothing else
 * needs them that is all there is to it. A write transaction, though, waits
 * for the server's word before its commit, holding its connection: the word
 * must then never wait for a connection that such a transaction holds. So
 * from before the first write transaction holds a connection until the last
 * one has ended, the server keeps ONE connection of its request pool for its
 * words alone ({@link ServerVoice.keepFor}): whatever the transactions hold,
 * the words leave at once. It also keeps one, until it stops speaking, once a
 * word has answered slowly, so its words do not queue behind the statements
 * already waiting, on a pool of three connections or more: on one of two, a
 * long statement holds the other and no request would be answered until it
 * ended. The connection is one of the pool's own, counted in
 * `DATABASE_POOL_MAX` like the others; it is given back when nothing needs it
 * any more, and closed with the rest of the pool once idle.
 *
 * A pool of one connection has none to spare: its words share it.
 */

/** How long a word may take on the pool before a connection is kept for the next ones. */
export const SLOW_WORD_MS = 100

/** What a voice works through. Injected by the tests; production hands the primary's pool. */
export interface VoiceHandles {
  readonly pool: Pick<SQL, 'notify' | 'reserve'>
  /** How many connections the pool has. */
  readonly connections: number
}

/** A server's voice: how it says a word, and how it gives back what the words went through. */
export interface ServerVoice {
  readonly notify: SQL['notify']
  /**
   * Keep a connection for the words until the function answered is called.
   * Resolves once one is kept, or to `undefined` when the pool has none to
   * spare or none could be had.
   */
  readonly keepFor: () => Promise<(() => void) | undefined>
  /** The server stops speaking: give back the connection kept for the words, unless a transaction needs it. Never rejects. */
  readonly rest: () => Promise<void>
}

/** Give a kept connection back to its pool. Never rejects. */
const giveBack = (connection: ReservedSQL): Promise<void> =>
  Promise.resolve()
    .then(() => connection.release())
    .then(
      () => undefined,
      () => undefined
    )

/** The fewest connections of a pool that keeps one while a transaction is open: one beside the transaction's. */
const FEWEST_BESIDE_A_TRANSACTION = 2

/**
 * The fewest connections of a pool that keeps one for as long as its server
 * speaks: one for a long statement and one for every other request beside it.
 */
const FEWEST_WHILE_SPEAKING = 3

/** What a voice keeps, and why. */
interface Kept {
  connection: ReservedSQL | undefined
  /** The reservation under way, shared by everyone waiting for it. */
  taking: Promise<boolean> | undefined
  /** How many transactions need the words to have a connection of their own. */
  users: number
  /** Whether a word answered slowly since the server last stopped speaking. */
  slow: boolean
  /** The kept connection a word is on its way through, if any. */
  sending: ReservedSQL | undefined
}

/** Whether a connection must be kept for the words. */
const needed = (kept: Kept): boolean => kept.users > 0 || kept.slow

/** Let the kept connection go. */
const letGo = (kept: Kept): Promise<void> => {
  const { connection } = kept
  kept.connection = undefined
  return connection === undefined ? Promise.resolve() : giveBack(connection)
}

/**
 * Make sure a connection is kept; `true` once one is. One that is no longer
 * needed when it arrives is given straight back.
 */
const take = (kept: Kept, handles: VoiceHandles): Promise<boolean> => {
  if (kept.connection !== undefined) return Promise.resolve(true)
  if (handles.connections < FEWEST_BESIDE_A_TRANSACTION) return Promise.resolve(false)
  return (kept.taking ??= handles.pool.reserve().then(
    (connection) => {
      kept.taking = undefined
      if (!needed(kept) || kept.connection !== undefined) {
        void giveBack(connection)
        return kept.connection !== undefined
      }
      kept.connection = connection
      return true
    },
    () => {
      kept.taking = undefined
      return false
    }
  ))
}

/**
 * Say a word through the kept connection. One that fails is not used again:
 * the next words go through the pool, unless a transaction needs them to have
 * a connection of their own, when another is taken.
 */
const notifyKept = async (
  kept: Kept,
  handles: VoiceHandles,
  connection: ReservedSQL,
  word: readonly [string, string | undefined]
): Promise<void> => {
  kept.sending = connection
  try {
    await connection.notify(...word)
  } catch (cause) {
    if (kept.connection === connection) {
      kept.connection = undefined
      kept.slow = false
      void giveBack(connection)
      if (needed(kept)) void take(kept, handles)
    }
    throw cause
  } finally {
    if (kept.sending === connection) kept.sending = undefined
  }
}

export const makeServerVoice = (handles: VoiceHandles): ServerVoice => {
  const kept: Kept = {
    connection: undefined,
    taking: undefined,
    users: 0,
    slow: false,
    sending: undefined,
  }

  const keepFor = async (): Promise<(() => void) | undefined> => {
    if (handles.connections < FEWEST_BESIDE_A_TRANSACTION) return undefined
    kept.users += 1
    const held = { on: true }
    const release = (): void => {
      if (!held.on) return
      held.on = false
      kept.users -= 1
      if (!needed(kept)) void letGo(kept)
    }
    if (await take(kept, handles)) return release
    release()
    return undefined
  }

  const notify: SQL['notify'] = async (channel, payload) => {
    const { connection } = kept
    if (connection !== undefined) return notifyKept(kept, handles, connection, [channel, payload])
    // A word still unanswered after a moment is waiting its turn: the next ones get their own way.
    const slow = setTimeout(() => {
      if (handles.connections < FEWEST_WHILE_SPEAKING) return
      kept.slow = true
      void take(kept, handles)
    }, SLOW_WORD_MS)
    try {
      await handles.pool.notify(channel, payload)
    } finally {
      clearTimeout(slow)
    }
  }

  const rest = async (): Promise<void> => {
    kept.slow = false
    // A word still on its way through the kept connection after it was given up: another takes its place.
    const stuck = kept.connection !== undefined && kept.sending === kept.connection
    if (!stuck && needed(kept)) return
    await letGo(kept)
    if (needed(kept)) void take(kept, handles)
  }

  return { notify, keepFor, rest }
}
