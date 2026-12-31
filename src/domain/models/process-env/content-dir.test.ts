/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { declaredContentDir } from './content-dir'

describe('declaredContentDir', () => {
  test('is the directory SOVRIUM_CONTENT_DIR names', () => {
    expect(declaredContentDir({ SOVRIUM_CONTENT_DIR: '/srv/app' })).toBe('/srv/app')
  })

  test('is undefined when it is unset or empty', () => {
    expect(declaredContentDir({})).toBeUndefined()
    expect(declaredContentDir({ SOVRIUM_CONTENT_DIR: '' })).toBeUndefined()
  })
})
