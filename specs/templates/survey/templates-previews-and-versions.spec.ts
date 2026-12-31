/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import { scaffoldNotes } from './northlight'

/**
 * E2E Tests for the survey template: templates, previews and versions (area BLD)
 *
 * Source: docs/user-stories/template-apps/survey/stories.md (US-TEMPLATE-SURVEY-011)
 * Rows: docs/user-stories/template-apps/survey/stories.md, BLD-01 to BLD-04
 *
 * The form builder (BLD-01) is out of scope by product design. Each criterion of the three rows in
 * scope asserts what the template does not do yet and is `test.fixme`, and so is the regression.
 * None boots the app: each reads the scaffold notes.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-SURVEY-075 — BLD-02 */
async function expectStartingPointsExplained(): Promise<void> {
  const notes = await scaffoldNotes()
  expect(notes).toContain('sovrium templates')
  expect(notes).toContain('sovrium init --template')
}

/** APP-TEMPLATE-SURVEY-076 — BLD-03 */
async function expectPhonePreviewExplained(): Promise<void> {
  const notes = await scaffoldNotes()
  // How to look at the survey as a phone shows it, while editing
  expect(notes).toContain('at phone width')
  expect(notes).toContain('/forms/research-survey')
}

/** APP-TEMPLATE-SURVEY-077 — BLD-04 */
async function expectHistoryExplained(): Promise<void> {
  const notes = await scaffoldNotes()
  expect(notes).toContain('.sovrium/history/')
}

test.describe('US-TEMPLATE-SURVEY-011: Templates, previews and versions', () => {
  test.fixme(
    'APP-TEMPLATE-SURVEY-075: BLD-02 · the template tells, in the scaffold notes, where the other form templates are listed and how to start from one',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the starting-points note
      // WHEN: its notes are read
      // THEN: sovrium templates and sovrium init --template
      await expectStartingPointsExplained()
    }
  )

  test.fixme(
    'APP-TEMPLATE-SURVEY-076: BLD-03 · the template tells, in the scaffold notes, how to look at the survey at phone width while editing it',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the preview note
      // WHEN: its notes are read
      // THEN: the survey's address, at phone width
      await expectPhonePreviewExplained()
    }
  )

  test.fixme(
    'APP-TEMPLATE-SURVEY-077: BLD-04 · the template tells, in the scaffold notes, how to go back to an earlier version of the survey from the history the watcher keeps',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the history note
      // WHEN: its notes are read
      // THEN: .sovrium/history/
      await expectHistoryExplained()
    }
  )

  test.fixme(
    'APP-TEMPLATE-SURVEY-BLD-REGRESSION: the scaffold says where to start, how to preview and how to go back',
    { tag: ['@regression', '@domain:templates'] },
    async () => {
      await test.step('APP-TEMPLATE-SURVEY-075: starting points', async () => {
        await expectStartingPointsExplained()
      })

      await test.step('APP-TEMPLATE-SURVEY-076: a phone preview', async () => {
        await expectPhonePreviewExplained()
      })

      await test.step('APP-TEMPLATE-SURVEY-077: the history', async () => {
        await expectHistoryExplained()
      })
    }
  )
})
