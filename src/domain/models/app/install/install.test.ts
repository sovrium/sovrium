/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { InstallSchema } from './install'

const decode = Schema.decodeUnknownSync(InstallSchema)

describe('InstallSchema', () => {
  test('decodes an installable app with an offline shell', () => {
    expect(decode({ shortName: 'Studio', display: 'standalone', offline: true })).toEqual({
      shortName: 'Studio',
      display: 'standalone',
      offline: true,
    })
  })

  test('decodes an empty block, every key having a default', () => {
    expect(decode({})).toEqual({})
  })

  test('refuses an unknown display and an empty or overlong short name', () => {
    expect(() => decode({ display: 'fullscreen-ish' })).toThrow()
    expect(() => decode({ shortName: '' })).toThrow()
    expect(() => decode({ shortName: 'A short name that is far too long to fit' })).toThrow()
  })
})
