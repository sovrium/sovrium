/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { CARRIED_TOAST_KEY } from '../../design/carried-toast'
import { RELOAD_GUARD_KEY } from '../runtime/stale-chunk-reload'
import { CARRIED_TOAST, RELOAD_GUARD } from './menu-row-run'

/**
 * The menu row runner restates two session-storage keys rather than importing
 * their modules (an import would cost the menus a chunk each). A key that
 * drifted would carry a notice nobody reads, or spend a second reload.
 */
describe('the keys the menu row runner restates', () => {
  test('the carried toast is the one every page reads', () => {
    expect(CARRIED_TOAST).toBe(CARRIED_TOAST_KEY)
  })

  test('the reload guard is the one the islands spend', () => {
    expect(RELOAD_GUARD).toBe(RELOAD_GUARD_KEY)
  })
})
