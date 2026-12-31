/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import { scaffoldNotes } from './fieldnote'

/**
 * E2E Tests for the equipment-loans template: copies and starting points (area BLD)
 *
 * Source: docs/user-stories/template-apps/equipment-loans/stories.md (US-TEMPLATE-EQUIPMENT-LOANS-012)
 * Rows: docs/user-stories/template-apps/equipment-loans/stories.md, BLD-04 and BLD-05
 *
 * The in-screen builders (BLD-01 to BLD-03) are out of scope by product design and have no
 * criterion. Each criterion of the two rows in scope asserts what the template does not do yet and
 * is `test.fixme`, and so is the regression. Neither boots the app: both read the scaffold.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-EQUIPMENT-LOANS-075 — BLD-04 */
async function expectEarlierVersionExplained(): Promise<void> {
  const notes = await scaffoldNotes()
  expect(notes).toContain('--watch')
  expect(notes).toMatch(/earlier version/i)
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-076 — BLD-05 */
async function expectStartingPointsExplained(): Promise<void> {
  const notes = await scaffoldNotes()
  expect(notes).toContain('sovrium init --from')
  expect(notes).toContain('sovrium templates')
}

test.describe('US-TEMPLATE-EQUIPMENT-LOANS-012: Copies and starting points', () => {
  test.fixme(
    'APP-TEMPLATE-EQUIPMENT-LOANS-075: BLD-04 · the template tells, in the scaffold notes, how to go back to an earlier version of the app configuration',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the history note
      // WHEN: its notes are read
      // THEN: it names --watch and an earlier version
      await expectEarlierVersionExplained()
    }
  )

  test.fixme(
    'APP-TEMPLATE-EQUIPMENT-LOANS-076: BLD-05 · the template tells, in the scaffold notes, how to start another app from this one and where the other starting points are listed',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the starting-points note
      // WHEN: its notes are read
      // THEN: it names sovrium init --from and sovrium templates
      await expectStartingPointsExplained()
    }
  )

  test.fixme(
    'APP-TEMPLATE-EQUIPMENT-LOANS-BLD-REGRESSION: the scaffold says how to go back and how to start again',
    { tag: ['@regression', '@domain:templates'] },
    async () => {
      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-075: an earlier version', async () => {
        await expectEarlierVersionExplained()
      })

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-076: starting points', async () => {
        await expectStartingPointsExplained()
      })
    }
  )
})
