/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { resolveMaxRequestBodySize } from '@/infrastructure/server/request-body-ceiling'

describe('resolveMaxRequestBodySize', () => {
  const MiB = 1024 * 1024

  test('defaults to the 100 MiB upload limit plus 1 MiB of envelope', () => {
    expect(resolveMaxRequestBodySize({}, {})).toBe(105_906_176)
  })

  test('follows STORAGE_MAX_FILE_SIZE above the 25 MiB floor', () => {
    expect(resolveMaxRequestBodySize({}, { STORAGE_MAX_FILE_SIZE: String(40 * MiB) })).toBe(
      41 * MiB
    )
  })

  test('never drops below 25 MiB, so a route answers a file over a small limit', () => {
    expect(
      resolveMaxRequestBodySize(
        {},
        { STORAGE_MAX_FILE_SIZE: String(MiB), API_BODY_LIMIT_BYTES: String(MiB) }
      )
    ).toBe(25 * MiB)
  })

  test('never drops below an API body limit raised above the upload ceiling', () => {
    expect(
      resolveMaxRequestBodySize(
        {},
        { STORAGE_MAX_FILE_SIZE: String(MiB), API_BODY_LIMIT_BYTES: String(30 * MiB) }
      )
    ).toBe(30 * MiB)
  })

  test('makes room for the largest bucket limit', () => {
    expect(
      resolveMaxRequestBodySize(
        {
          buckets: [
            { name: 'small', maxFileSize: MiB },
            { name: 'videos', maxFileSize: 500_000_000 },
          ],
        },
        {}
      )
    ).toBe(500_000_000 + 1_048_576)
  })

  test('keeps the global limit when every bucket declares a smaller one', () => {
    expect(
      resolveMaxRequestBodySize({ buckets: [{ name: 'avatars', maxFileSize: MiB }] }, {})
    ).toBe(105_906_176)
  })

  test('ignores an unusable env value and falls back to the default', () => {
    expect(resolveMaxRequestBodySize({}, { STORAGE_MAX_FILE_SIZE: '10MB' })).toBe(105_906_176)
  })
})
