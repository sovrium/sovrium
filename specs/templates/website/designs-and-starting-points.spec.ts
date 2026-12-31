/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import { scaffoldNotes } from './kestrel'

/**
 * E2E Tests for the website template: designs and starting points (area BLD)
 *
 * Source: docs/user-stories/template-apps/website/stories.md (US-TEMPLATE-WEBSITE-013)
 * Rows: docs/user-stories/template-apps/website/stories.md, BLD-01 to BLD-06
 *
 * The visual builders are out of scope by product design; each criterion of the rows in scope
 * asserts what the template does not do yet and is `test.fixme`, and so is the regression. Nothing
 * here boots the app: the criteria read the scaffold.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-WEBSITE-079 — BLD-05 */
async function expectFigmaImportExplained(): Promise<void> {
  const notes = await scaffoldNotes()
  expect(notes).toContain('Figma')
  expect(notes).toContain('sovrium import')
}

/** APP-TEMPLATE-WEBSITE-080 — BLD-06 */
async function expectStartingPointsExplained(): Promise<void> {
  const notes = await scaffoldNotes()
  expect(notes).toContain('sovrium init --from')
  expect(notes).toContain('sovrium templates')
}

test.describe('US-TEMPLATE-WEBSITE-013: Designs and starting points', () => {
  test.fixme(
    'APP-TEMPLATE-WEBSITE-079: BLD-05 · the template tells, in the scaffold notes, how to bring a Figma design into the site with sovrium import',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the Figma note
      // WHEN: its notes are read
      // THEN: it names Figma and sovrium import
      await expectFigmaImportExplained()
    }
  )

  test.fixme(
    'APP-TEMPLATE-WEBSITE-080: BLD-06 · the template tells, in the scaffold notes, how to start another site from this one and where the other starting points are listed',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the starting-points note
      // WHEN: its notes are read
      // THEN: it names sovrium init --from and sovrium templates
      await expectStartingPointsExplained()
    }
  )

  test.fixme(
    'APP-TEMPLATE-WEBSITE-BLD-REGRESSION: the scaffold says where a design and another site start from',
    { tag: ['@regression', '@domain:templates'] },
    async () => {
      await test.step('APP-TEMPLATE-WEBSITE-079: a Figma design', async () => {
        await expectFigmaImportExplained()
      })

      await test.step('APP-TEMPLATE-WEBSITE-080: starting points', async () => {
        await expectStartingPointsExplained()
      })
    }
  )
})
