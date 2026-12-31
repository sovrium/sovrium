/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { DEFAULT_PERF_REPORT } from '../lib/perf-budgets'
import { reportPathOf } from './check-perf-budgets'

describe('reportPathOf', () => {
  test('reads --report, else the harness default', () => {
    expect(reportPathOf(['--report', 'x/perf-report.json'])).toBe('x/perf-report.json')
    expect(reportPathOf([])).toBe(DEFAULT_PERF_REPORT)
    expect(reportPathOf(['--report', '--update-baseline'])).toBe(DEFAULT_PERF_REPORT)
  })
})
