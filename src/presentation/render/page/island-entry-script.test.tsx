/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { RELOAD_GUARD_KEY } from '../../islands/runtime/stale-chunk-reload'
import { IslandEntryScript } from './island-entry-script'
import type { Page } from '@/domain/models/app/pages'

/**
 * The page entry's inline recovery restates the stale-chunk reload's guard key:
 * the two reloads share one per tab. A key that drifted would let one update
 * cost the reader two reloads, the second dropping the notice the first carried.
 */
describe('the page entry recovery', () => {
  test('spends the reload guard the islands spend', () => {
    const page = {
      name: 'orders',
      path: '/orders',
      components: [{ type: 'dropdown-menu', menuItems: [] }],
    } as unknown as Page
    const html = renderToStaticMarkup(
      <IslandEntryScript
        page={page}
        islandEntryFile="island-entry.js"
      />
    )
    expect(html).toContain(`k="${RELOAD_GUARD_KEY}"`)
  })
})
