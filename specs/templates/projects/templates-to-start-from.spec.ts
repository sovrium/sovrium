/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import { scaffoldNotes } from './larkspur'

/**
 * E2E Tests for the projects template: templates to start from (area BLD)
 *
 * Source: docs/user-stories/template-apps/projects/stories.md (US-TEMPLATE-PROJECTS-013)
 * Rows: docs/user-stories/template-apps/projects/stories.md, BLD-01 to BLD-06
 *
 * The criterion of the only row of this area in scope asserts what the template does not do yet
 * and is `test.fixme`, and so is the regression. The in-screen builders are out of scope by
 * product design. Nothing boots: the criterion reads the scaffold.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-PROJECTS-103 — BLD-06 */
async function expectMoreTemplatesExplained(): Promise<void> {
  const notes = (await scaffoldNotes()).template
  expect(notes).toContain('sovrium templates')
}

test.describe('US-TEMPLATE-PROJECTS-013: Templates to start from', () => {
  test.fixme(
    'APP-TEMPLATE-PROJECTS-103: BLD-06 · the template tells, in its own notes, where to find the other templates and how to start from one',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the templates note
      // WHEN: the template part of its notes are read
      // THEN: it names sovrium templates
      await expectMoreTemplatesExplained()
    }
  )

  test.fixme(
    'APP-TEMPLATE-PROJECTS-BLD-REGRESSION: templates to start from, once the template points at them',
    { tag: ['@regression', '@domain:templates'] },
    async () => {
      await test.step('APP-TEMPLATE-PROJECTS-103: the other templates', async () => {
        await expectMoreTemplatesExplained()
      })
    }
  )
})
