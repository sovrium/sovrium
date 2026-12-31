/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import { scaffoldNotes } from './meridian'

/**
 * E2E Tests for the staff-requests template: copies and previews (area BLD)
 *
 * Source: docs/user-stories/template-apps/staff-requests/stories.md (US-TEMPLATE-STAFF-REQUESTS-011)
 * Rows: docs/user-stories/template-apps/staff-requests/stories.md, BLD-02 and BLD-03
 *
 * The form editor (BLD-01) is out of scope by product design and has no criterion. Each criterion
 * of the two rows in scope asserts what the template does not do yet and is `test.fixme`, and so
 * is the regression. Neither boots the app: both read the scaffold.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-STAFF-REQUESTS-049 — BLD-02 */
async function expectDuplicateFormExplained(): Promise<void> {
  const notes = await scaffoldNotes()
  expect(notes).toMatch(/duplicate a form|copy a form/i)
  expect(notes).toContain('config/forms/')
}

/** APP-TEMPLATE-STAFF-REQUESTS-050 — BLD-03 */
async function expectPhonePreviewExplained(): Promise<void> {
  const notes = await scaffoldNotes()
  expect(notes).toContain('sovrium dev')
  expect(notes).toMatch(/phone/i)
}

test.describe('US-TEMPLATE-STAFF-REQUESTS-011: Copies and previews', () => {
  test.fixme(
    'APP-TEMPLATE-STAFF-REQUESTS-049: BLD-02 · the template tells, in the scaffold notes, how to duplicate a form into a new one',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the duplicate note
      // WHEN: its notes are read
      // THEN: it says how to copy a file of config/forms/
      await expectDuplicateFormExplained()
    }
  )

  test.fixme(
    'APP-TEMPLATE-STAFF-REQUESTS-050: BLD-03 · the template tells, in the scaffold notes, how to preview the forms on a computer and on a phone with sovrium dev',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the preview note
      // WHEN: its notes are read
      // THEN: it names sovrium dev and a phone
      await expectPhonePreviewExplained()
    }
  )

  test.fixme(
    'APP-TEMPLATE-STAFF-REQUESTS-BLD-REGRESSION: the scaffold says how to copy and preview a form',
    { tag: ['@regression', '@domain:templates'] },
    async () => {
      await test.step('APP-TEMPLATE-STAFF-REQUESTS-049: a duplicate form', async () => {
        await expectDuplicateFormExplained()
      })

      await test.step('APP-TEMPLATE-STAFF-REQUESTS-050: a phone preview', async () => {
        await expectPhonePreviewExplained()
      })
    }
  )
})
