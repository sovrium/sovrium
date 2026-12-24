/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { ComputerFailure } from '@/application/ports/services/computer-host'
import {
  computerFailureMessage,
  computerOsName,
} from '@/domain/models/app/automations/actions/computer/computer-failure-service'
import type { ComputerPrintSource, ComputerRun } from '@/application/ports/services/computer-host'

/**
 * The OS adapter behind `ComputerHost` for the operations the ENGINE performs
 * ([internal ref] D3): keeping the machine awake, printing and reading the power and
 * network state. One per operating system with a measured adapter, an
 * "unsupported" one elsewhere, and the E2E recorder (`computer-host-recorder.ts`)
 * standing in for the OS on loopback only. Everything in front of it — the
 * switch, the routing, the run's hold, the codes — stays the Live's.
 */

/** Why a hold is taken: by the step, or again when the run resumes ([internal ref] D3a). */
export type KeepAwakeTakeReason = 'step' | 'resumed'

/** Why a hold is released: the run ended, it waits, or the operator's cap was reached. */
export type KeepAwakeReleaseReason = 'run-ended' | 'waiting' | 'cap'

/** A hold the OS keeps until it is released. */
export interface KeepAwakeHold {
  /** Release it. `run` is absent only on a release made while the engine stops. */
  readonly release: (input: {
    readonly reason: KeepAwakeReleaseReason
    readonly heldMs: number
    readonly run: ComputerRun | undefined
  }) => Effect.Effect<void, ComputerFailure>
}

/** One document for the print queue: where it came from, what it is, and its bytes. */
export interface PrintRequest {
  readonly run: ComputerRun
  readonly source: ComputerPrintSource
  readonly copies: number
  readonly contentType: string
  readonly bytes: Uint8Array
  readonly size: number
  /** Lower-case hexadecimal. */
  readonly sha256: string
}

export interface ComputerOsAdapter {
  /** Take one hold for `run`, released by the OS on its own after `capMs` at the latest. */
  readonly keepAwakeTake: (input: {
    readonly run: ComputerRun
    readonly reason: KeepAwakeTakeReason
    readonly capMs: number
  }) => Effect.Effect<KeepAwakeHold, ComputerFailure>
  /** Put one document in the default printer's queue, with the copies asked, in one call. */
  readonly print: (request: PrintRequest) => Effect.Effect<void, ComputerFailure>
  /**
   * Read the power and network state now: the figures the system gave, and
   * only those (`computerStatusOutput` turns a missing one into unknown or null).
   */
  readonly status: (input: { readonly run: ComputerRun }) => Effect.Effect<unknown, ComputerFailure>
}

/** `computer_unsupported`, saying what `detail` says. */
const unsupported = (detail: string): ComputerFailure =>
  new ComputerFailure({
    code: 'computer_unsupported',
    message: computerFailureMessage('computer_unsupported', detail),
  })

/** `computer_unsupported`, naming what is not supported on `platform`. */
export const unsupportedOn = (platform: string, what: string): ComputerFailure =>
  unsupported(`${what} is not supported on ${computerOsName(platform)} yet.`)

/** The adapter of a system no adapter was measured on: each call fails, naming it. */
export const unsupportedOsAdapter = (platform: string): ComputerOsAdapter => ({
  keepAwakeTake: () =>
    Effect.fail(
      unsupported(`keeping a ${computerOsName(platform)} machine awake is not supported yet.`)
    ),
  print: () => Effect.fail(unsupportedOn(platform, 'printing')),
  status: () => Effect.fail(unsupportedOn(platform, 'reading the power and network state')),
})
