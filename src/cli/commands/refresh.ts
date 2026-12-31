/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium refresh [config] [--view <id>]`: recompute the materialized views the
 * config declares (or the one named) on the database `DATABASE_URL` names, and
 * exit. A view PostgreSQL refuses to recompute keeps the rows it held; the
 * command names it and exits 1. On SQLite a materialized view is a plain view,
 * always current, so there is nothing to recompute.
 */

import { defineFlags, flag } from '@/cli/runtime/flag-schema'
import { withFlagsAsync } from '@/cli/runtime/run-command'
import { materializedViewsOf } from '@/domain/models/app/tables/views/refresh-service'
import { parseDatabaseDialectConfig } from '@/domain/models/process-env/database/database-dialect'
import { printLine } from '@/infrastructure/logging/cli-output'
import { discoverConfigFile, refreshMaterializedViews, refuse, requireApp } from './app-prelude'

/** The flags `sovrium refresh` reads. */
export const refreshFlags = defineFlags({ view: flag.value('--view') })

/** Handle `sovrium refresh`. Exits 1 when a view is unknown or could not be recomputed. */
export const handleRefreshCommand = withFlagsAsync(refreshFlags, async ({ configFile, flags }) => {
  const file = configFile ?? (await discoverConfigFile())
  const { app } = await requireApp(file)
  const declared = materializedViewsOf(app)
  const views =
    flags.view === undefined ? declared : declared.filter((view) => view.viewId === flags.view)
  if (flags.view !== undefined && views.length === 0) {
    return refuse(`No materialized view "${flags.view}" is declared in ${file}.`)
  }
  if (views.length === 0) {
    printLine(`${file} declares no materialized view: there is nothing to refresh.`)
    return
  }
  if (parseDatabaseDialectConfig(process.env).dialect !== 'postgres') {
    for (const view of views) {
      printLine(
        `The materialized view "${view.viewId}" is always current on SQLite, where it is a plain view: there is nothing to refresh.`
      )
    }
    return
  }
  const outcomes = await refreshMaterializedViews(views)
  for (const outcome of outcomes.filter((entry) => entry.failure === undefined)) {
    printLine(`Refreshed the materialized view "${outcome.viewId}".`)
  }
  const failed = outcomes.filter((entry) => entry.failure !== undefined)
  if (failed.length > 0) {
    return refuse(failed.map((entry) => entry.failure).join('\n'))
  }
})
