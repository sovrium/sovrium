/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@/specs/fixtures/hermetic'
import { scaffoldNotes, scaffoldTemplate } from './brightwell'

/**
 * E2E Tests for the client-intake template: templates and starting points (area BLD)
 *
 * Source: docs/user-stories/template-apps/client-intake/stories.md (US-TEMPLATE-CLIENT-INTAKE-013)
 * Rows: docs/user-stories/template-apps/client-intake/stories.md, BLD-01 to BLD-05
 *
 * The builders (BLD-01, BLD-03, BLD-05) are out of scope by product design. For the two rows in
 * scope, each criterion asserts what the scaffold holds, and the regression replays them all.
 * Neither boots the app: both read the scaffold.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-CLIENT-INTAKE-094 — BLD-02 */
async function expectStartingPointsExplained(): Promise<void> {
  const notes = await scaffoldNotes()
  // Where the other form templates are listed, and how to start from one
  expect(notes).toContain('sovrium templates')
  expect(notes).toContain('sovrium init --template')
}

/** APP-TEMPLATE-CLIENT-INTAKE-095 — BLD-04 */
async function expectSecondDocumentToSign(): Promise<void> {
  const scaffold = await scaffoldTemplate({ demo: false })
  try {
    // A privacy notice to sign, beside the treatment consent
    const flow = await readFile(
      join(scaffold.dir, 'config', 'signatures', 'privacy_notice.yaml'),
      'utf8'
    ).catch(() => '')
    expect(flow).toContain('statement:')
    expect(flow).toContain('privacy')
  } finally {
    await scaffold.cleanup()
  }
}

test.describe('US-TEMPLATE-CLIENT-INTAKE-013: Templates and starting points', () => {
  test(
    'APP-TEMPLATE-CLIENT-INTAKE-094: BLD-02 · the template tells, in the scaffold notes, where the other form templates are listed and how to start from one',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the starting-points note
      // WHEN: its notes are read
      // THEN: sovrium templates and sovrium init --template
      await expectStartingPointsExplained()
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-095: BLD-04 · the template ships a second document to sign, a privacy notice, beside the treatment consent',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, which declares the privacy notice flow
      // WHEN: its signatures are read
      // THEN: a privacy notice with its statement
      await expectSecondDocumentToSign()
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-BLD-REGRESSION: the scaffold points at other starting points and documents to sign',
    { tag: ['@regression', '@domain:templates'] },
    async () => {
      await test.step('APP-TEMPLATE-CLIENT-INTAKE-094: starting points', async () => {
        await expectStartingPointsExplained()
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-095: a second document to sign', async () => {
        await expectSecondDocumentToSign()
      })
    }
  )
})
