/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, type Effect } from 'effect'
import type { ReleaseFinding } from '@/domain/kernel/identity/release-finding'

/**
 * EngineReleases — the engine this server runs, and what its release checks
 * found: the newest release, and the published security advisories covering the
 * running version.
 *
 * TOTAL, and READING IS NOT CHECKING. `lastFinding` answers what the server
 * holds in memory, so a console read, a tool call or a weekly summary never
 * starts a check and never waits on one. Only the server's own schedule runs
 * `checkWhenDue`, which asks at most once every 24 hours and does nothing at
 * all where releases are not checked.
 */
export class EngineReleases extends Context.Service<
  EngineReleases,
  {
    /** The version of the running engine, without a leading `v`. */
    readonly engineVersion: string
    /** How a reader upgrades this kind of install, printed and never run. */
    readonly upgradeCommand: string
    /**
     * What the last check found, or what an earlier one found when the last
     * one failed. An alert or an update kept from an earlier start is known as
     * soon as this service exists. `undefined` when nothing is known: checks
     * are off (a kept result is then not shown either), or the first one is
     * still running.
     */
    readonly lastFinding: Effect.Effect<ReleaseFinding | undefined>
    /** Ask for the newest release and the advisories, unless the last check is under a day old. */
    readonly checkWhenDue: Effect.Effect<void>
  }
>()('EngineReleases') {}
