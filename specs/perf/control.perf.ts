/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { perfDialects, perfMode, perfRecorder } from './_perf-record'
import { measurePageLoad, measureTtfb } from './_perf-scenarios'
import { controlApp } from './shapes/control'

/**
 * Performance check, shape `control`: one page, no data.
 *
 * Read every other shape's timing beside this one. It is the cost of the
 * machine and the HTTP runtime with no data work at all.
 *
 * Driven by `bun run perf:check` (`docs/infrastructure/testing/performance-check.md`);
 * tagged `@perf`, outside `@regression` and outside the full suite.
 */

for (const dialect of perfDialects()) {
  test.describe(`PERF control [${dialect}]`, () => {
    test(
      `PERF-CONTROL-${dialect.toUpperCase()}: the control page`,
      { tag: ['@perf'] },
      async ({ startServerWithSchema, page }, testInfo) => {
        test.setTimeout(180_000)
        const record = perfRecorder(testInfo, 'control', dialect)
        await startServerWithSchema(controlApp, {
          databaseEngine: dialect,
          env: { SOVRIUM_DB_QUERY_HEADER: 'on' },
        })

        if (perfMode() === 'counts') {
          await measurePageLoad(page, '/', 'load', record)
        } else {
          await measureTtfb(page, '/', 'load', record)
        }
        await expect(page.getByRole('heading', { name: 'Hello world' })).toBeVisible()
      }
    )
  })
}
