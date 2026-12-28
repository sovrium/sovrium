/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The step rows a run stored before a wait, once an account is opened after it:
 * a step may have recorded the password before anything told the run what it
 * was. Those rows are then written again with it masked, as the rows of the
 * segment that opened the account are.
 */

import { Effect } from 'effect'
import { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import {
  replacedBetween,
  starredPlaces,
} from '@/domain/models/app/automations/replaced-values-service'
import { logError } from '@/infrastructure/logging/logger'
import { heldPasswords, maskPasswords, type HeldPasswords } from './account-passwords'
import { maskStoredNested } from './nested-step-record'
import { readHidden } from './replaced-in-record'
import type {
  CreateStepInput,
  PersistedStep,
} from '@/application/ports/repositories/automations/automation-run-repository'

/** The `nested` column of `row` once its output reads `output`. */
const nestedOf = (row: PersistedStep, output: unknown, held: HeldPasswords): unknown => {
  const nested =
    row.nested === null ? undefined : maskStoredNested(row.nested, (it) => maskPasswords(it, held))
  const stored = isRecord(nested) ? nested : {}
  if (starredPlaces(output).length === 0) return nested
  const places = [
    ...(readHidden(stored).hidden ?? starredPlaces(row.output)),
    ...replacedBetween(row.output, output).keys(),
  ]
  return { ...stored, hidden: [...new Set(places)] }
}

/** `row` with the passwords of `held` masked, or `undefined` when it holds none. */
const maskedRow = (row: PersistedStep, held: HeldPasswords): CreateStepInput | undefined => {
  const { input, output, error, logs, reads, nested, clientError } = row
  const shown = maskPasswords({ input, output, error, logs, reads, clientError }, held)
  const inside = nestedOf(row, shown.output, held)
  const before = JSON.stringify([input, output, error, logs, reads, clientError, nested])
  const { input: i, output: o, error: e, logs: l, reads: r, clientError: c } = shown
  if (JSON.stringify([i, o, e, l, r, c, inside ?? null]) === before) return undefined
  return {
    actionName: row.actionName,
    stepIndex: row.stepIndex,
    status: row.status,
    input: i ?? undefined,
    output: o ?? undefined,
    logs: l ?? undefined,
    reads: r ?? undefined,
    nested: inside ?? undefined,
    ...(e === null ? {} : { error: e }),
    ...(c === null ? {} : { clientError: c }),
  }
}

/**
 * Mask `passwords`, met since the run went on, in the rows stored before
 * `beforeRow`. A row that cannot be read or written is logged and left: the
 * run's outcome stands, and every reader of the row is shown it masked.
 */
export const maskEarlierRows = (input: {
  readonly runId: string
  readonly beforeRow: number
  readonly passwords: readonly string[]
}): Effect.Effect<void, never, AutomationRunRepository> =>
  Effect.gen(function* () {
    const held = heldPasswords(input.passwords)
    if (held.size === 0) return
    const repo = yield* AutomationRunRepository
    const rows = yield* repo.findStepsByRunId(input.runId)
    const masked = rows
      .filter((row) => row.stepIndex < input.beforeRow)
      .flatMap((row) => maskedRow(row, held) ?? [])
    yield* Effect.forEach(masked, (step) => repo.updateStep({ runId: input.runId, step }))
  }).pipe(
    Effect.tapError((cause) =>
      Effect.sync(() => {
        logError('[automation] failed to mask a password in the steps before a wait', cause)
      })
    ),
    // effect-swallow: logged above; the run's outcome stands, and its readers are shown it masked.
    Effect.ignore,
    Effect.withSpan('automations.mask-earlier-rows')
  )
