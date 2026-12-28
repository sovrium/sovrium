/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * How the recorded runs of an automation are read: by which places its
 * passwords came from, and, for a run an earlier version recorded, by whether it
 * may have opened an account with a password nothing names.
 *
 * Judged by the configuration the app runs now and by every one the engine kept
 * of its starts (the boot ledger), whatever the app was called then. They are
 * read once, on the first read that needs them, and again only on a new start:
 * a list of runs costs no read of the ledger.
 */

import { Context, type Effect } from 'effect'
import type { App } from '@/domain/models/app'
import type { StartingPlaces } from '@/domain/models/app/automations/unsaid-starting-data-service'

/** The passwords of an automation, as its configurations name them. */
export interface PasswordSources {
  /** The context paths a password is read from. */
  readonly paths: readonly string[]
  /** The steps that take one, by name, nested ones included, with the props that hold it. */
  readonly takers: ReadonlyMap<string, readonly string[]>
  /** Every step the automation declares, by name; none when it left the configuration. */
  readonly declared: ReadonlySet<string>
  /** Whether the configuration still declares the automation. */
  readonly known: boolean
}

/** How the runs an earlier version recorded of one automation are read. */
export interface PastRuns {
  /** Whether one may have opened an account with a password nothing names. */
  readonly concerned: boolean
  /** The scripts, agents and called automations that may have made that password up. */
  readonly answering: ReadonlySet<string>
  /** Every step a configuration names: one that none does may have been a script. */
  readonly declared: ReadonlySet<string>
  /** Nothing says what its steps were: any of them may have. */
  readonly unknown: boolean
  /** The places of its starting data, as the configurations that judge it use them. */
  readonly places: StartingPlaces
}

/** What the configurations of an app say of the runs in its history. */
export interface RunJudge {
  readonly sourcesOf: (automationName: string) => PasswordSources
  /** The places of the data that starts a run of this version, as its configurations use them. */
  readonly placesOf: (automationName: string) => StartingPlaces
  /** `ranAt` is when the run started (epoch ms); unknown, no kept configuration covers it. */
  readonly pastRunsOf: (automationName: string, ranAt: number | undefined) => PastRuns
  /**
   * Whether a run of `ranAt` may have been started, however far back, by one that held a
   * password: an automation of the app may open an account, or nothing says that none does.
   */
  readonly mayHaveOpened: (ranAt: number | undefined) => boolean
  /** Every automation whose runs started since {@link RunJudge.since} hide nothing. */
  readonly plain: readonly string[]
  /** When the oldest configuration kept started; none when none could be read. */
  readonly since: Date | undefined
  /** Every name the app was started under. */
  readonly appNames: readonly string[]
}

export class RunHistoryJudge extends Context.Service<
  RunHistoryJudge,
  {
    /** The judge of `app`'s runs. One that cannot read the ledger holds every past run concerned. */
    readonly judgeOf: (app: App) => Effect.Effect<RunJudge>
  }
>()('RunHistoryJudge') {}
