/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import { scaffoldNotes } from './kestrel'

/**
 * E2E Tests for the website template: backups and restoring (area OPS)
 *
 * Source: docs/user-stories/template-apps/website/stories.md (US-TEMPLATE-WEBSITE-014)
 * Rows: docs/user-stories/template-apps/website/stories.md, OPS-01
 *
 * The criterion of the one row of this area in scope asserts what the template does not do yet and
 * is `test.fixme`, and so is the regression. Nothing here boots the app: the criterion reads the
 * scaffold.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-WEBSITE-081 — OPS-01 */
async function expectScheduledBackupExplained(): Promise<void> {
  const notes = await scaffoldNotes()
  expect(notes).toContain('sovrium backup')
  expect(notes).toContain('sovrium restore')
  expect(notes).toMatch(/every night|schedule/i)
}

test.describe('US-TEMPLATE-WEBSITE-014: Backups and restoring', () => {
  test.fixme(
    'APP-TEMPLATE-WEBSITE-081: OPS-01 · the template tells, in the scaffold notes, how to back the site up every night and restore it with sovrium backup and sovrium restore',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the backup note
      // WHEN: its notes are read
      // THEN: it names sovrium backup, sovrium restore and a nightly schedule
      await expectScheduledBackupExplained()
    }
  )

  test.fixme(
    'APP-TEMPLATE-WEBSITE-OPS-REGRESSION: the scaffold says how the site is backed up and brought back',
    { tag: ['@regression', '@domain:templates'] },
    async () => {
      await test.step('APP-TEMPLATE-WEBSITE-081: nightly backups', async () => {
        await expectScheduledBackupExplained()
      })
    }
  )
})
