/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isInsideVersion, reportFinding, sourceFileOf } from './history-version-refs'

describe('isInsideVersion', () => {
  test('a relative reference within the version is inside', () => {
    expect(isInsideVersion('./pages.yaml', 'app.yaml')).toBe(true)
    expect(isInsideVersion('../pages.yaml', 'config/app.yaml')).toBe(true)
  })

  test('climbing out, or an absolute path, is outside', () => {
    expect(isInsideVersion('../shared/x.yaml', 'app.yaml')).toBe(false)
    expect(isInsideVersion('/abs/x.yaml', 'app.yaml')).toBe(false)
  })
})

describe('reportFinding', () => {
  const finding = { path: 'pages', message: 'Expected Pages | undefined (at pages)' }

  test('a value read from a file outside the project is not shown', () => {
    expect(reportFinding(finding, '/srv/app', '/srv/shared/pages.yaml')).toBe(
      'pages: expected Pages | undefined, got a value read from ../shared/pages.yaml outside the project (not shown)'
    )
  })

  test('a value read from the project is reported as validate reports it', () => {
    expect(reportFinding(finding, '/srv/app', '/srv/app/config/pages.yaml')).toBe(
      'pages: Expected Pages | undefined (at pages)'
    )
  })

  test('a finding is traced to the $ref source of its longest prefix', () => {
    const sources = new Map([
      ['pages', '/srv/shared/pages.yaml'],
      ['pages[0]', '/srv/app/home.yaml'],
    ])
    expect(sourceFileOf('pages[0].name', sources)).toBe('/srv/app/home.yaml')
    expect(sourceFileOf('pages[1]', sources)).toBe('/srv/shared/pages.yaml')
    expect(sourceFileOf('tables', sources)).toBeUndefined()
  })
})
