/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** What a room asks of the admission a server installed (`own-write-admission.ts`). */
export interface RoomAdmission {
  readonly open: () => boolean
  readonly admit: () => Promise<boolean>
  readonly keepVoice?: () => Promise<(() => void) | undefined>
}

/**
 * The connections of one pool and the transactions holding them. A
 * transaction waits for the admission before its commit, holding its
 * connection, and the server's word that opens the admission needs a
 * connection too. That word must never wait for one a waiting transaction
 * holds, so a transaction begins in one of three ways:
 *
 *  - the server keeps a connection for its words for as long as the
 *    transaction is open, and any number of transactions may hold the rest;
 *  - none could be kept: no more transactions begin than leave one connection
 *    free for the words;
 *  - the pool has a single connection, which a transaction takes from the
 *    words while it holds it (`alone`). It begins only while the admission is
 *    open, and when the admission has shut by its commit it is refused at
 *    once, since no word can go out before it ends.
 */
export interface Room {
  /** How many transactions may hold a connection while the words have none of their own. */
  readonly limit: number
  held: number
  readonly freed: Set<() => void>
  /** The one wait for the admission the transactions kept waiting share. */
  opening: Promise<boolean> | undefined
}

/** How a transaction holds its place in a room. */
export interface Place {
  /** Whether it holds the only connection of its pool. */
  readonly alone: boolean
  /** Give the place back once the transaction has ended. */
  readonly leave: () => void
}

export const roomOf = (connections: number): Room => ({
  limit: Math.max(0, connections - 1),
  held: 0,
  freed: new Set(),
  opening: undefined,
})

/** A transaction of `room` ended: one kept waiting may begin. */
const leave = (room: Room): void => {
  room.held -= 1
  const waiting = [...room.freed]
  room.freed.clear()
  waiting.forEach((wake) => wake())
}

/** Hold a place in `room`, the words' own connection released with it, if any. */
const placeIn = (room: Room, alone: boolean, voice?: () => void): Place => {
  room.held += 1
  const held = { on: true }
  return {
    alone,
    leave: () => {
      if (!held.on) return
      held.on = false
      leave(room)
      voice?.()
    },
  }
}

/**
 * Wait until a pool of one connection may begin a transaction: the admission
 * is open, or a transaction ended. A refusal is the commit's to tell: a
 * transaction that only reads goes on.
 */
const enterAlone = async (room: Room, admission: RoomAdmission): Promise<Place> => {
  if (admission.open()) return placeIn(room, true)
  const opening = (room.opening ??= admission.admit().finally(() => {
    room.opening = undefined
  }))
  const freed = new Promise<'again'>((resolve) => room.freed.add(() => resolve('again')))
  const outcome = await Promise.race([freed, opening.then((open) => (open ? 'again' : 'refused'))])
  return outcome === 'refused' ? placeIn(room, true) : enterAlone(room, admission)
}

/** Wait until a transaction may begin without a connection kept for the words: one stays free for them. */
const enterSpared = async (room: Room): Promise<Place> => {
  if (room.held < room.limit) return placeIn(room, false)
  await new Promise<void>((resolve) => room.freed.add(resolve))
  return enterSpared(room)
}

/**
 * Wait until a transaction may begin in `room`, under the admission installed
 * now, if any; then it holds a connection of it.
 */
export const enter = async (room: Room, admission: RoomAdmission | undefined): Promise<Place> => {
  if (admission === undefined) return placeIn(room, false)
  if (room.limit === 0) return enterAlone(room, admission)
  const voice = await admission.keepVoice?.()
  return voice === undefined ? enterSpared(room) : placeIn(room, false, voice)
}
