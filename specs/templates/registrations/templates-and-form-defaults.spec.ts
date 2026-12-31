/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { expect, test } from '@/specs/fixtures/hermetic'
import { scaffoldNotes, scaffoldTemplate } from './riverside'

/**
 * E2E Tests for the registrations template: templates and form defaults (area BLD)
 *
 * Source: docs/user-stories/template-apps/registrations/stories.md (US-TEMPLATE-REGISTRATIONS-011)
 * Rows: docs/user-stories/template-apps/registrations/stories.md, BLD-01 to BLD-03
 *
 * The form builder is out of scope by product design. BLD-03 asserts what the template does, and
 * the regression replays it; BLD-02 is a `host` row (below), and its criterion is `test.fixme`.
 * Nothing here boots the app: the criteria read the scaffold.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/**
 * APP-TEMPLATE-REGISTRATIONS-057 — BLD-02. The row is tagged `host:gallery` (DEC-1564): the
 * catalogue of templates and starting another app from this one are true of every template, so no
 * template wires it and the criterion stays `test.fixme` by rule.
 */
async function expectStartingPointsExplained(): Promise<void> {
  const notes = await scaffoldNotes()
  expect(notes).toContain('sovrium init --from')
  expect(notes).toContain('sovrium templates')
}

/** APP-TEMPLATE-REGISTRATIONS-058 — BLD-03 */
async function expectFormDefaultsShared(): Promise<void> {
  const scaffold = await scaffoldTemplate({ demo: false })
  try {
    // The six forms of the app declare nothing about spam: the honeypot and the
    // answer limit are the engine's, so a new form starts with them
    const formsDir = join(scaffold.dir, 'config', 'forms')
    const forms = (await readdir(formsDir)).filter((name) => name.endsWith('.yaml'))
    expect(forms.toSorted()).toEqual([
      'group-registration.yaml',
      'junior-workshops.yaml',
      'members-evening.yaml',
      'safety-check.yaml',
      'workshop-feedback.yaml',
      'workshop-registration.yaml',
    ])
    for (const form of forms) {
      expect(await readFile(join(formsDir, form), 'utf8'), form).not.toContain('antiSpam')
    }
    // And the app built on it validates
    const validated = await captureCliCommand('validate', [scaffold.configPath], {
      timeout: 60_000,
    })
    expect(validated.exitCode, validated.stderr).toBe(0)
  } finally {
    await scaffold.cleanup()
  }
}

test.describe('US-TEMPLATE-REGISTRATIONS-011: Templates and form defaults', () => {
  test.fixme(
    'APP-TEMPLATE-REGISTRATIONS-057: BLD-02 · the template tells, in the scaffold notes, how to start another form app from this one and where the other starting points are listed',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the starting-points note
      // WHEN: its notes are read
      // THEN: it names sovrium init --from and sovrium templates
      await expectStartingPointsExplained()
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-058: BLD-03 · each of the template’s six forms starts with the honeypot and the answer limit every form carries, declaring nothing about spam',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded
      // WHEN: its forms folder is read and the app validated
      // THEN: none of its six forms declares antiSpam, and the app validates
      await expectFormDefaultsShared()
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-BLD-REGRESSION: a new form starts from a template and from the defaults',
    { tag: ['@regression', '@domain:templates'] },
    async () => {
      // APP-TEMPLATE-REGISTRATIONS-057 stays test.fixme: a host, gallery row no template can wire.

      await test.step('APP-TEMPLATE-REGISTRATIONS-058: form defaults', async () => {
        await expectFormDefaultsShared()
      })
    }
  )
})
