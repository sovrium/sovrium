/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The resume cursor a pausing run stores: where it stands, and what it needs to
 * go on that its history does not show. The values its records replaced stand
 * beside the row and the place each belongs to; the secrets and the passwords
 * the run met so far let the next segment go on hiding them in what it records.
 *
 * The cursor is the one place a waiting run keeps any of these. No door of the
 * app serves them, and the row loses them when the run goes on or is cancelled.
 */

import { keptByRow, wholeSecretsOf } from './replaced-in-record'
import { createCalledWriteOnlyValues, type CalledWriteOnlyValues } from './write-only-values'
import type { ExecutedStep } from './types'
import type {
  KeptForResume,
  ResumeCursor,
  ResumeFrame,
} from '@/domain/models/app/automations/run-resume-cursor-service'

/**
 * The shortest secret the next segment hides inside a longer text. A shorter
 * one is hidden by the place its step answered it at, as the run's own secrets
 * are (`redact-secrets.ts`): inside a text it is part of ordinary words.
 */
const QUOTED_SECRET_LENGTH = 6

const distinct = (values: readonly string[]): readonly string[] => [
  ...new Set(values.filter((value) => value !== '')),
]

/** What the run met so far, the segments before this one first, less what it no longer needs. */
interface PausedWith {
  readonly frames: readonly ResumeFrame[]
  /** The step records this segment stores, the first at position `base`. */
  readonly steps: readonly ExecutedStep[]
  readonly base: number
  readonly before: KeptForResume | undefined
  readonly called: CalledWriteOnlyValues | undefined
  readonly passwords: Iterable<string> | undefined
}

const passwordsMet = ({ before, called, passwords }: PausedWith): readonly string[] =>
  distinct([...(before?.passwords ?? []), ...(called?.passwords() ?? []), ...(passwords ?? [])])

const secretsMet = (paused: PausedWith, passwords: readonly string[]): readonly string[] =>
  distinct([
    ...(paused.before?.secrets ?? []),
    ...(paused.called?.values() ?? []),
    ...wholeSecretsOf(paused.steps).filter(
      (secret) => secret.length >= QUOTED_SECRET_LENGTH && !passwords.includes(secret)
    ),
  ])

/** The cursor of a run pausing at `frames`, or `undefined` when it has nothing to store. */
export const cursorOf = (paused: PausedWith): ResumeCursor | undefined => {
  const passwords = passwordsMet(paused)
  const lists = {
    kept: [...(paused.before?.kept ?? []), ...keptByRow(paused.steps, paused.base)],
    secrets: secretsMet(paused, passwords),
    passwords,
  }
  const held = Object.fromEntries(Object.entries(lists).filter(([, list]) => list.length > 0))
  return paused.frames.length === 0 && Object.keys(held).length === 0
    ? undefined
    : { v: 1, frames: paused.frames, ...held }
}

/**
 * The ledger a resumed segment starts with: what the run met before its pause,
 * and the passwords its row lists in the data that started it.
 */
export const resumedLedger = (
  kept: KeptForResume,
  sentPasswords: readonly string[] = []
): CalledWriteOnlyValues => {
  const ledger = createCalledWriteOnlyValues()
  ledger.record(kept.secrets ?? [])
  distinct([...(kept.passwords ?? []), ...sentPasswords]).forEach((password) =>
    ledger.recordPassword(password)
  )
  return ledger
}
