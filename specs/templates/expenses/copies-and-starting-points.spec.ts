/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import { scaffoldNotes } from './harbourline'

/**
 * E2E Tests for the expenses template: copies and starting points (area BLD)
 *
 * Source: docs/user-stories/template-apps/expenses/stories.md (US-TEMPLATE-EXPENSES-013)
 * Rows: docs/user-stories/template-apps/expenses/stories.md, BLD-04
 *
 * The in-screen builders (BLD-01 to BLD-03) are out of scope by product design and have no
 * criterion. The criterion of the one row in scope asserts what the template does not do yet and
 * is `test.fixme`, and so is the regression. It does not boot the app: it reads the scaffold.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-EXPENSES-071 — BLD-04 */
async function expectStartingPointsExplained(): Promise<void> {
  const notes = await scaffoldNotes()
  // How to start another app from this one, and where the other starting points are listed
  expect(notes).toContain('sovrium init --from')
  expect(notes).toContain('sovrium templates')
}

test.describe('US-TEMPLATE-EXPENSES-013: Copies and starting points', () => {
  test.fixme(
    'APP-TEMPLATE-EXPENSES-071: BLD-04 · the template tells, in the scaffold notes, how to start another app from this one and where the other starting points are listed',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the starting-points note
      // WHEN: its notes are read
      // THEN: it names sovrium init --from and sovrium templates
      await expectStartingPointsExplained()
    }
  )

  test.fixme(
    'APP-TEMPLATE-EXPENSES-BLD-REGRESSION: the scaffold says how to start another app from this one',
    { tag: ['@regression', '@domain:templates'] },
    async () => {
      await test.step('APP-TEMPLATE-EXPENSES-071: starting points', async () => {
        await expectStartingPointsExplained()
      })
    }
  )
})
