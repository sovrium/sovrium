/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import { scaffoldNotes } from './copperleaf'

/**
 * E2E Tests for the inventory template: copies and starting points (area BLD)
 *
 * Source: docs/user-stories/template-apps/inventory/stories.md (US-TEMPLATE-INVENTORY-013)
 * Rows: docs/user-stories/template-apps/inventory/stories.md, BLD-06
 *
 * The visual builders (BLD-01 to BLD-05) are out of scope by product design and
 * have no criterion. The one row in scope is wired: its criterion and the
 * regression read the scaffold, and do not boot the app.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-INVENTORY-103 — BLD-06 */
async function expectStartingPointsExplained(): Promise<void> {
  const notes = await scaffoldNotes()
  // How to start another app from this one, and where the other starting points are listed
  expect(notes).toContain('sovrium init --from')
  expect(notes).toContain('sovrium templates')
}

test.describe('US-TEMPLATE-INVENTORY-013: Copies and starting points', () => {
  test(
    'APP-TEMPLATE-INVENTORY-103: BLD-06 · the template tells, in the scaffold notes, how to start another app from this one and where the other starting points are listed',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the starting-points note
      // WHEN: its notes are read
      // THEN: it names sovrium init --from and sovrium templates
      await expectStartingPointsExplained()
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-BLD-REGRESSION: the scaffold says how to start another app from this one',
    { tag: ['@regression', '@domain:templates'] },
    async () => {
      await test.step('APP-TEMPLATE-INVENTORY-103: starting points', async () => {
        await expectStartingPointsExplained()
      })
    }
  )
})
