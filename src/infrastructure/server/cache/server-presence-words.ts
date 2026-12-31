/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  OWN_WORD_WITHIN_MS,
  newSpell,
  quietLongEnough,
  within,
  type Moment,
  type PresenceRun,
  type Word,
} from './server-presence-state'
import { wakeWaiters } from './server-presence-writes'
import { bumpWholeDatabase } from './write-generations'

/**
 * What a server learns of the words on its channel (`server-presence.ts`):
 * its own going out and coming back, which prove it is heard, and another
 * server's, which withdraws the trust of what it keeps. Each wakes the writes
 * waiting on this server.
 */

/** Whether `word` belongs to the spell in progress. */
const ofThisSpell = (run: PresenceRun, word: Word): boolean => {
  const { first } = run.state.spell
  return first !== undefined && word.began.mono >= first.began.mono
}

/** `word` is known to have gone out: the latest such word is what a write is judged on. */
const proved = (run: PresenceRun, word: Word): void => {
  const { state } = run
  if (state.proven === undefined || word.began.mono >= state.proven.mono) state.proven = word.began
  if (word.back && ofThisSpell(run, word)) state.spell.returned = true
}

/**
 * `word` is known to be out by `at`: its statement answered, or it came back
 * through the listener, whichever is first known (the listener may hear it
 * before its statement's answer is read). A word that went out too long after
 * the one before it began starts another spell, since another server may have
 * stopped hearing this one in between. Decided once per word, before the word
 * can prove anything: a write is never judged on the spell the word ended.
 */
const outBy = (run: PresenceRun, word: Word, at: Moment): void => {
  if (word.out !== undefined) return
  const { state } = run
  word.out = at
  const last = state.lastOut
  const followed = last !== undefined && within(last.began, at, OWN_WORD_WITHIN_MS)
  if (!followed && state.spell.first !== undefined) state.spell = newSpell()
  state.spell.first ??= word
  state.lastOut = word
}

/** This server's own word came back: its listener heard it, and so its heartbeat. */
const ownWordBack = (run: PresenceRun, word: Word): void => {
  word.back = true
  outBy(run, word, run.moment())
  if (word.number !== undefined) run.handles.heartbeat?.returned(word.number)
  proved(run, word)
  wakeWaiters(run)
}

/** The statement of `word` answered: it is out, and this server's words go out again. */
export const wordOut = (run: PresenceRun, word: Word): void => {
  const { state } = run
  state.failing = false
  state.failingSince = undefined
  state.lastFailure = undefined
  outBy(run, word, run.moment())
  // With no listener nothing comes back: the answer is all there is to know.
  if (word.back || run.handles.listener === undefined) proved(run, word)
  wakeWaiters(run)
}

/** Another server spoke: nothing kept before it is trusted after it, and the wait starts over. */
const otherServerHeard = (run: PresenceRun): void => {
  const { state } = run
  bumpWholeDatabase()
  state.quietSince = run.moment()
  if (state.hearing) return
  state.hearing = true
  run.tell(
    '[server-presence] another server of this database is heard: every answer is read from the database while it is there'
  )
}

/** One word heard on the channel: this server's own coming back, or another server's. */
export const heard =
  (run: PresenceRun) =>
  (raw: string): void => {
    const cut = raw.indexOf(':')
    const value = cut === -1 ? undefined : raw.slice(cut + 1)
    const own =
      cut !== -1 && raw.slice(0, cut) === run.id && value !== undefined
        ? run.state.words.get(value)
        : undefined
    if (own === undefined || value === undefined) {
      otherServerHeard(run)
      return
    }
    run.state.words.delete(value)
    ownWordBack(run, own)
  }

/** Say, once, that this server is alone again after it heard another. */
export const tellWhenAloneAgain = (run: PresenceRun): void => {
  const { state } = run
  if (!state.hearing || !quietLongEnough(state.quietSince, run.moment())) return
  state.hearing = false
  run.tell('[server-presence] no other server of this database is heard: answers are kept again')
}
