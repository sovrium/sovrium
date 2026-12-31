/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { withNoLazyFetch } from './git-env'

describe('withNoLazyFetch', () => {
  test('turns lazy fetching off and keeps the rest of the environment', () => {
    expect(withNoLazyFetch({ PATH: '/bin' })).toEqual({ PATH: '/bin', GIT_NO_LAZY_FETCH: '1' })
  })

  test('keeps a value the caller set, so GIT_NO_LAZY_FETCH=0 still fetches', () => {
    expect(withNoLazyFetch({ GIT_NO_LAZY_FETCH: '0' })['GIT_NO_LAZY_FETCH']).toBe('0')
  })
})
