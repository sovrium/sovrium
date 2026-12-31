/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeSafe } from '@/domain/kernel/config-parsing/decode'
import {
  DESIGN_SYSTEM_IMPORT_REPORT_FORMAT,
  designSystemImportReportSchema,
} from './design-import-report'

const decode = decodeSafe(designSystemImportReportSchema)

const DRY_RUN_REPORT = {
  format: DESIGN_SYSTEM_IMPORT_REPORT_FORMAT,
  version: 1,
  source: { path: 'tokens.json', format: 'claude-design', forced: false },
  modes: ['light', 'dark'],
  changes: [
    { path: 'design.colors.primary', before: '#1d4ed8', after: '#14171b' },
    { path: 'design.spacing.4', after: '1rem' },
  ],
  unmapped: [
    {
      token: 'high-contrast',
      kind: 'mode',
      reason: 'Only the light and dark modes map onto `design`.',
    },
  ],
  components: { imported: false, found: 0 },
}

describe('designSystemImportReportSchema', () => {
  test('decodes a dry-run report', () => {
    expect(decode(DRY_RUN_REPORT).success).toBe(true)
  })

  test('decodes a write report for a TypeScript config', () => {
    expect(
      decode({
        ...DRY_RUN_REPORT,
        written: {
          sidecar: 'design.json',
          importLine: "import design from './design.json'",
          propertyLine: 'design,',
        },
      }).success
    ).toBe(true)
  })

  test('refuses a report claiming components were imported', () => {
    expect(decode({ ...DRY_RUN_REPORT, components: { imported: true, found: 3 } }).success).toBe(
      false
    )
  })

  test('refuses a change outside the design key', () => {
    expect(
      decode({ ...DRY_RUN_REPORT, changes: [{ path: 'tables.0.name', after: 'x' }] }).success
    ).toBe(false)
  })

  test('decodes a report read from a DESIGN.md', () => {
    expect(
      decode({
        ...DRY_RUN_REPORT,
        source: { path: 'DESIGN.md', format: 'design-md', forced: false },
      }).success
    ).toBe(true)
  })

  test('refuses an unknown source format', () => {
    expect(
      decode({ ...DRY_RUN_REPORT, source: { path: 'a.json', format: 'sketch', forced: true } })
        .success
    ).toBe(false)
  })

  test('refuses a key the contract does not name', () => {
    expect(decode({ ...DRY_RUN_REPORT, removed: [] }).success).toBe(false)
  })
})
