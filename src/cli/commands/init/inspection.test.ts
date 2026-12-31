/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { inspectionLine, type InspectionReport } from './inspection'

const report: InspectionReport = {
  host: 'example.com',
  name: 'lead-desk',
  size: 1843,
  sha256: 'a'.repeat(64),
  verdict: 'unverified',
  containsDemoData: false,
  containsCode: [{ automation: 'on-new-lead', step: 'postToSlack' }],
  file: null,
}

describe('inspectionLine', () => {
  test('prints one JSON object on one line, keys in a fixed order', () => {
    const line = inspectionLine(report)
    expect(line.endsWith('\n')).toBe(true)
    expect(line.trimEnd()).not.toContain('\n')
    expect(Object.keys(JSON.parse(line))).toEqual([
      'host',
      'name',
      'size',
      'sha256',
      'verdict',
      'containsDemoData',
      'containsCode',
      'file',
    ])
    expect(JSON.parse(line)).toEqual(report)
  })

  test('escapes every invisible character of a name, which reads back unchanged', () => {
    const name = 'lead\u001b[2K\u202e\u009bdesk\u{e0001}'
    const line = inspectionLine({ ...report, name }).trimEnd()
    expect(line).not.toMatch(/\p{Cc}|\p{Cf}/u)
    expect((JSON.parse(line) as InspectionReport).name).toBe(name)
  })

  test('carries no field beyond the report, whatever the caller passes', () => {
    const wider = {
      ...report,
      secret: 'x',
      containsCode: [{ ...report.containsCode[0]!, extra: 1 }],
    }
    expect(JSON.parse(inspectionLine(wider))).toEqual(report)
  })

  test('keeps an empty containsCode and a null host and file', () => {
    const parsed = JSON.parse(inspectionLine({ ...report, host: null, containsCode: [] }))
    expect(parsed.host).toBeNull()
    expect(parsed.containsCode).toEqual([])
    expect(parsed.file).toBeNull()
  })
})
