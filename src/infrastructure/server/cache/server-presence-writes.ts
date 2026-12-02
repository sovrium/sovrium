/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Duration, Effect } from 'effect'
import { logError } from '@/infrastructure/logging/logger'
import {
  ALONE_AFTER_MS,
  OWN_WORD_WITHIN_MS,
  PRESENCE_EVERY_MS,
  WRITE_WAIT_CEILING_MS,
  WRITE_WAIT_LONGEST_MS,
  WRITE_WAIT_STEP_MS,
  apart,
  quietLongEnough,
  within,
  type Moment,
  type PresenceRun,
  type ServerPresence,
} from './server-presence-state'

/**
 * When a server may take a write (`server-presence.ts`), and the wait of a
 * write that arrives sooner.
 */

/** Whether the others have had the time to hear this spell: asked once, kept for the spell. */
const heardByTheOthers = (run: PresenceRun, now: Moment): boolean => {
  const { state } = run
  const { spell } = state
  if (spell.writes) return true
  const first = spell.first?.out
  if (spell.first === undefined || first === undefined) return false
  const outLongEnough =
    now.mono - first.mono > ALONE_AFTER_MS && now.wall - first.wall > ALONE_AFTER_MS
  // Nobody was heard for the whole wait before this server spoke, nor since,
  // and its own word is back: a server that could be keeping would have been heard first.
  const nobodyKeeps =
    spell.returned &&
    state.quietSince !== undefined &&
    apart(state.quietSince, spell.first.began, ALONE_AFTER_MS)
  spell.writes = outLongEnough || nobodyKeeps
  return spell.writes
}

/** Whether a word of this server known to have gone out began recently enough. */
const spokeJustNow = (run: PresenceRun, now: Moment): boolean => {
  const { proven } = run.state
  return proven !== undefined && within(proven, now, OWN_WORD_WITHIN_MS)
}

/**
 * Whether a write may be taken now: the others have heard this spell, and
 * this server's own word went out recently enough for them to be hearing it
 * still.
 */
export const takesWrites = (run: PresenceRun): boolean => {
  const now = run.moment()
  return heardByTheOthers(run, now) && spokeJustNow(run, now)
}

/** Whether a word should be said now, rather than at the server's next turn. */
const owesAWord = (run: PresenceRun): boolean => {
  const { state } = run
  if (state.saying) return false
  const now = run.moment()
  if (spokeJustNow(run, now)) return false
  return state.lastBegan === undefined || !within(state.lastBegan, now, PRESENCE_EVERY_MS)
}

/** Whether this server's words have failed for the whole of the longest wait. */
const cannotSpeak = (run: PresenceRun): boolean => {
  const { failingSince } = run.state
  return failingSince !== undefined && run.mono() - failingSince >= WRITE_WAIT_CEILING_MS
}

/** Where the presence tells what an operator must read: the error log by default. */
const complainOf = (run: PresenceRun) => run.handles.complain ?? logError

/** Why a write waiting since `since` is refused now, in words an operator reads. */
const whyRefused = (run: PresenceRun, since: number): string => {
  const { state } = run
  if (state.stopped) return 'the server is stopping'
  if (cannotSpeak(run)) {
    const failingFor = Math.round((run.mono() - (state.failingSince ?? run.mono())) / 1000)
    return `this server could not say it is there for ${String(failingFor)} s (${state.lastFailure ?? 'no answer'})`
  }
  return `no word of this server came back within ${String(Math.round((run.mono() - since) / 1000))} s`
}

/** Refuse a write that waited since `since`: told once per streak, with why. */
const refused = (run: PresenceRun, since: number): Effect.Effect<boolean> =>
  Effect.sync(() => {
    const { state } = run
    if (!state.refusalTold) {
      state.refusalTold = true
      const why = whyRefused(run, since)
      complainOf(run)(`[server-presence] a write was refused: ${why}`, { why })
    }
    return false
  })

/**
 * A write a retired presence does not hold back: the pool it speaks through is
 * no longer the server's, so the write leaves through one no word announces,
 * as every statement over that pool already does (`own-write-admission.ts`).
 * Told once.
 */
const admittedUnannounced = (run: PresenceRun): Effect.Effect<boolean> =>
  Effect.sync(() => {
    const { state } = run
    if (!state.retirementTold && !state.stopped) {
      state.retirementTold = true
      run.tell(
        '[server-presence] the database pool this server announced itself through was replaced: its writes are no longer held for the other servers of its database'
      )
    }
    return true
  })

/** A write may be taken now: the refusals told so far are behind it. */
const taken = (run: PresenceRun): Effect.Effect<boolean> =>
  Effect.sync(() => {
    run.state.refusalTold = false
    return true
  })

/** A write's wait for this server's word, looked at every {@link WRITE_WAIT_STEP_MS}. */
export const admitWriteOf = (run: PresenceRun, say: Effect.Effect<void>): Effect.Effect<boolean> =>
  Effect.suspend(() => {
    const { state } = run
    state.askedAt = run.mono()
    if (takesWrites(run)) return taken(run)
    if (run.handles.retired?.() === true) return admittedUnannounced(run)
    const since = run.mono()
    const until = since + WRITE_WAIT_LONGEST_MS
    state.waiting += 1
    state.silent = false
    const wait: Effect.Effect<boolean> = Effect.suspend(() => {
      state.askedAt = run.mono()
      if (takesWrites(run)) return taken(run)
      if (run.handles.retired?.() === true) return admittedUnannounced(run)
      if (state.stopped || cannotSpeak(run) || run.mono() >= until) return refused(run, since)
      // A server that had stopped speaking, or whose last word is too old, says one now.
      const spoken = owesAWord(run) ? say : Effect.void
      return Effect.andThen(
        spoken,
        Effect.andThen(Effect.sleep(Duration.millis(WRITE_WAIT_STEP_MS)), wait)
      )
    })
    return Effect.ensuring(
      wait,
      Effect.sync(() => {
        state.waiting -= 1
      })
    )
  })

/** What the others are told of `run`, once it speaks through `speak`. */
export const presenceOf = (run: PresenceRun, speak: Effect.Effect<void>): ServerPresence => {
  const asked = (): void => {
    run.state.askedAt = run.mono()
  }
  return {
    alone: () => quietLongEnough(run.state.quietSince, run.moment()),
    asked,
    admitWrite: admitWriteOf(run, speak),
    takesWritesNow: () => {
      asked()
      return takesWrites(run)
    },
    holding: () => {
      run.state.waiting += 1
      asked()
      const held = { on: true }
      return () => {
        if (!held.on) return
        held.on = false
        run.state.waiting -= 1
        asked()
      }
    },
  }
}
