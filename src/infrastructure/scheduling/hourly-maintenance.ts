/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * When the server's hourly maintenance runs.
 *
 * Three jobs run once an hour: the form-draft expiry, the automation-failure
 * roll-up and the account-erasure purge. Run at minute 0 everywhere, every
 * instance on a host would wake together on the hour. Each instance instead
 * runs all three at one minute of the hour, derived from its app's name: the
 * same on every start of an app, spread across apps. The minute is logged once
 * at boot, naming only the jobs that have something to do for this app, so an
 * operator knows when to expect the hourly summary; an app with none of them
 * gets no line.
 */

import { Effect } from 'effect'
import { logInfo } from '@/infrastructure/logging/logger'
import type { App } from '@/domain/models/app'

/**
 * What the hourly maintenance does, as the boot line names it, each with the
 * part of the config that gives it something to do.
 */
const HOURLY_MAINTENANCE_JOBS: ReadonlyArray<{
  readonly label: string
  readonly applies: (app: App) => boolean
}> = [
  {
    label: 'form drafts',
    applies: (app) => (app.forms ?? []).some((form) => form.saveAndResume?.enabled === true),
  },
  { label: 'failure roll-up', applies: (app) => (app.automations ?? []).length > 0 },
  { label: 'account purge', applies: (app) => app.auth !== undefined },
]

/** The hourly jobs, by name, that have something to do for this app. */
export const hourlyMaintenanceJobs = (app: App): readonly string[] =>
  HOURLY_MAINTENANCE_JOBS.filter((job) => job.applies(app)).map((job) => job.label)

/**
 * The minute of the hour, 0 to 59, at which an app's hourly maintenance runs:
 * a stable hash (32-bit FNV-1a) of its name, modulo 60.
 */
export const hourlyMaintenanceMinute = (appName: string): number =>
  [...new TextEncoder().encode(appName)].reduce(
    (hash, byte) => Math.imul(hash ^ byte, 0x01_00_01_93) >>> 0,
    0x81_1c_9d_c5
  ) % 60

/** The cron expression of an app's hourly jobs: once an hour, at its minute. */
export const hourlyCronExpression = (appName: string): string =>
  `${String(hourlyMaintenanceMinute(appName))} * * * *`

/**
 * The boot line naming the minute and the jobs that apply, or undefined when
 * no hourly job applies to the app.
 */
export const describeHourlyMaintenance = (app: App): string | undefined => {
  const jobs = hourlyMaintenanceJobs(app)
  return jobs.length === 0
    ? undefined
    : `[scheduler] hourly maintenance runs at minute ${String(hourlyMaintenanceMinute(app.name))} of each hour (${jobs.join(', ')})`
}

/** Log, once at boot, the minute at which the app's hourly maintenance runs, if it has any. */
export const logHourlyMaintenance = (app: App): Effect.Effect<void> =>
  Effect.sync(() => {
    const line = describeHourlyMaintenance(app)
    if (line !== undefined) logInfo(line)
  })
