/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test } from '@/specs/fixtures'
import { LOAD_SERVER_ENV, loadAverage } from './_load-measure'
import { perfDialects, perfRecorder } from './_perf-record'
import { bigConfigApp, bigConfigWithoutCode } from './shapes/load-big-config'

/**
 * Load shape `load-boot`: how long a config as large as the largest business
 * apps takes to boot on an empty database, to boot again on the database it
 * already migrated (a restart), and the same without its 160 code steps.
 * The time is the fixture's, from the call to the server answering.
 * Report-only.
 */

for (const dialect of perfDialects()) {
  test(
    `PERF-LOAD-BOOT-${dialect.toUpperCase()}: boot and restart a very large config`,
    { tag: ['@perf'] },
    async ({ startServerWithSchema }, testInfo) => {
      test.setTimeout(1_800_000)
      const record = perfRecorder(testInfo, 'load-boot', dialect)
      const timeBoot = async (
        scenario: string,
        app: Parameters<typeof startServerWithSchema>[0],
        options: { freshDatabase?: boolean; stopPreviousFirst?: boolean }
      ) => {
        record(scenario, 'loadavg-start', loadAverage())
        const started = performance.now()
        try {
          await startServerWithSchema(app, {
            databaseEngine: dialect,
            env: LOAD_SERVER_ENV,
            serverStartMaxAttempts: 3000,
            ...options,
          })
          record(scenario, 'boot-ms', Math.round(performance.now() - started), 'ms')
        } catch (error) {
          record(scenario, 'boot-error', 1)
          record(scenario, 'boot-ms', Math.round(performance.now() - started), 'ms')
          console.log(`perf load-boot ${scenario}: ${String(error).slice(0, 600)}`)
        }
        record(scenario, 'loadavg-end', loadAverage())
      }
      await timeBoot('first-boot-with-code-steps', bigConfigApp, {})
      await timeBoot('restart-same-database', bigConfigApp, { stopPreviousFirst: true })
      await timeBoot('first-boot-without-code-steps', bigConfigWithoutCode, { freshDatabase: true })
      await timeBoot('restart-without-code-steps', bigConfigWithoutCode, {
        stopPreviousFirst: true,
      })
    }
  )
}
