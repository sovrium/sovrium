/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { expect, test } from '@/specs/fixtures/hermetic'
import { scaffoldNotes, scaffoldTemplate } from './harbor'

/**
 * E2E Tests for the hiring template: copies, templates and versions (area BLD)
 *
 * Source: docs/user-stories/template-apps/hiring/stories.md (US-TEMPLATE-HIRING-012)
 * Rows: docs/user-stories/template-apps/hiring/stories.md, BLD-01 to BLD-04
 *
 * The form editor (BLD-01) is out of scope by product design and has no
 * criterion. Each criterion asserts what the template does, and the regression
 * folds each one. None boots the app: each reads the scaffold.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-HIRING-095 — BLD-02 */
async function expectListedAndScaffolded(): Promise<void> {
  // The template is listed among the starting points
  const listed = await captureCliCommand('templates', [], { timeout: 60_000 })
  expect(listed.exitCode, listed.stderr).toBe(0)
  expect(listed.stdout).toContain('hiring')

  // And scaffolds with its demo, or without it
  for (const demo of [true, false]) {
    const scaffold = await scaffoldTemplate({ demo })
    try {
      expect(existsSync(join(scaffold.dir, 'app.yaml'))).toBe(true)
      expect(existsSync(join(scaffold.dir, 'config', 'forms', 'application.yaml'))).toBe(true)
      expect(existsSync(join(scaffold.dir, 'seed')), `demo: ${demo}`).toBe(demo)
    } finally {
      await scaffold.cleanup()
    }
  }
}

/** APP-TEMPLATE-HIRING-096 — BLD-03 */
async function expectCopyingAFormExplained(): Promise<void> {
  const notes = await scaffoldNotes()
  // How to make another form from one of the template's own
  expect(notes).toContain('config/forms/reference.yaml')
  expect(notes).toContain('config/tables/reference_responses.yaml')
}

/** APP-TEMPLATE-HIRING-097 — BLD-04 */
async function expectEarlierVersionExplained(): Promise<void> {
  const notes = await scaffoldNotes()
  // How to go back to an earlier version of a form, from the history the watcher keeps
  expect(notes).toContain('sovrium start app.yaml --watch')
  expect(notes).toContain('.sovrium/history/')
}

test.describe('US-TEMPLATE-HIRING-012: Copies, templates and versions', () => {
  test(
    'APP-TEMPLATE-HIRING-095: BLD-02 · the template is listed by sovrium templates and scaffolds with or without its demo',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the binary's templates
      // WHEN: they are listed, and fillout is scaffolded with and without its demo
      // THEN: fillout is listed, and only the demo scaffold carries a seed
      await expectListedAndScaffolded()
    }
  )

  test(
    'APP-TEMPLATE-HIRING-096: BLD-03 · the template tells, in the scaffold notes, how to make another form by copying one of its own',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the copying note
      // WHEN: its notes are read
      // THEN: it names the reference form and its table as the files to copy
      await expectCopyingAFormExplained()
    }
  )

  test(
    'APP-TEMPLATE-HIRING-097: BLD-04 · the template tells, in the scaffold notes, how to go back to an earlier version of a form from the history the watcher keeps',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the history note
      // WHEN: its notes are read
      // THEN: sovrium start app.yaml --watch, and .sovrium/history/
      await expectEarlierVersionExplained()
    }
  )

  test(
    'APP-TEMPLATE-HIRING-BLD-REGRESSION: the template is a starting point to copy from',
    { tag: ['@regression', '@domain:templates'] },
    async () => {
      await test.step('APP-TEMPLATE-HIRING-096: copying a form explained', async () => {
        await expectCopyingAFormExplained()
      })

      await test.step('APP-TEMPLATE-HIRING-097: an earlier version explained', async () => {
        await expectEarlierVersionExplained()
      })

      await test.step('APP-TEMPLATE-HIRING-095: listed and scaffolded', async () => {
        await expectListedAndScaffolded()
      })
    }
  )
})
