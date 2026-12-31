/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import { scaffoldNotes } from './birch'

/**
 * E2E Tests for the automations template: starting from a template (area BLD)
 *
 * Source: docs/user-stories/template-apps/automations/stories.md (US-TEMPLATE-AUTOMATIONS-013)
 * Rows: docs/user-stories/template-apps/automations/stories.md, BLD-01 to BLD-06
 *
 * The visual builders (BLD-01 to BLD-04) are out of scope by product design and BLD-05 needs a
 * capability; the one row in scope asserts what the template does not do yet and is `test.fixme`,
 * and so is the regression. Nothing here boots the app: the criterion reads the scaffold.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-AUTOMATIONS-084 — BLD-06 */
async function expectStartingPointsExplained(): Promise<void> {
  const notes = await scaffoldNotes()
  // How to start another app from this one, and where the other starting points are listed
  expect(notes).toContain('sovrium init --from')
  expect(notes).toContain('sovrium templates')
}

test.describe('US-TEMPLATE-AUTOMATIONS-013: Starting from a template', () => {
  test.fixme(
    'APP-TEMPLATE-AUTOMATIONS-084: BLD-06 · the template tells, in the scaffold notes, how to start another app from this one and where the other starting points are listed',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the starting-points note
      // WHEN: its notes are read
      // THEN: it names sovrium init --from and sovrium templates
      await expectStartingPointsExplained()
    }
  )

  test.fixme(
    'APP-TEMPLATE-AUTOMATIONS-BLD-REGRESSION: the scaffold says where another app starts from',
    { tag: ['@regression', '@domain:templates'] },
    async () => {
      await test.step('APP-TEMPLATE-AUTOMATIONS-084: starting points', async () => {
        await expectStartingPointsExplained()
      })
    }
  )
})
