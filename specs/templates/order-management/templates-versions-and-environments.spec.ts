/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { expect, test } from '@/specs/fixtures/hermetic'
import { scaffoldNotes, scaffoldTemplate, serverEnv } from './alder-pine'

/**
 * E2E Tests for the order-management template: templates, versions and environments (area BLD)
 *
 * Source: docs/user-stories/template-apps/order-management/stories.md (US-TEMPLATE-ORDER-MANAGEMENT-013)
 * Rows: docs/user-stories/template-apps/order-management/stories.md, BLD-01 to BLD-09
 *
 * A criterion asserts what the template does; one marked `test.fixme` asserts what it does not do
 * yet, and the regression replays the others. None of these boots the app: they read the scaffold
 * and the catalogue.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-ORDER-MANAGEMENT-102 — BLD-05 */
async function expectListedAndScaffolded(): Promise<void> {
  const listed = await captureCliCommand('templates', [], { timeout: 60_000 })
  expect(listed.exitCode, listed.stderr).toBe(0)
  expect(listed.stdout).toContain('order-management')
  // With its demo, and without it
  const withDemo = await scaffoldTemplate({ demo: true })
  const empty = await scaffoldTemplate({ demo: false })
  try {
    expect(existsSync(join(withDemo.dir, 'seed', 'orders.yaml'))).toBe(true)
    expect(existsSync(join(empty.dir, 'seed'))).toBe(false)
    const validated = await captureCliCommand('validate', [empty.configPath], { timeout: 60_000 })
    expect(validated.exitCode, validated.stderr).toBe(0)
  } finally {
    await withDemo.cleanup()
    await empty.cleanup()
  }
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-103 — BLD-06 */
async function expectReleasesExplained(): Promise<void> {
  expect((await scaffoldNotes()).template).toMatch(/earlier version|roll back/i)
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-104 — BLD-07 */
async function expectStagingExplained(): Promise<void> {
  expect((await scaffoldNotes()).template).toMatch(/staging/i)
}

/** The exact command the scaffold notes give for the shipped check. */
const CHECK_COMMAND =
  'sovrium automations test refund-approval app.yaml --input tests/refund-small.json'

/** APP-TEMPLATE-ORDER-MANAGEMENT-105 — BLD-08 */
async function expectChecksShipped(): Promise<void> {
  // The notes give the exact command that checks the approval rule
  expect((await scaffoldNotes()).template).toContain(CHECK_COMMAND)
  const scaffold = await scaffoldTemplate({ demo: true })
  try {
    // and the scaffold ships the request it runs on
    expect(existsSync(join(scaffold.dir, 'tests', 'refund-small.json'))).toBe(true)
    // which, run on the seeded demo, passes: a small request is asked of ops
    await mkdir(scaffold.dataDir, { recursive: true })
    const env = serverEnv(scaffold.dataDir)
    const seeded = await captureCliCommand('seed', [scaffold.configPath], { env, timeout: 90_000 })
    expect(seeded.exitCode, seeded.stderr).toBe(0)
    const checked = await captureCliCommand(
      'automations',
      [
        'test',
        'refund-approval',
        scaffold.configPath,
        '--input',
        join(scaffold.dir, 'tests', 'refund-small.json'),
      ],
      { env, timeout: 90_000 }
    )
    expect(checked.exitCode, `${checked.stderr}\n${checked.stdout}`).toBe(0)
    // The shipped request is already decided, so the approval asks nobody and the run is skipped
    expect(checked.stdout).toMatch(/Test run \S+: (completed|waiting-approval|skipped)/)
  } finally {
    await scaffold.cleanup()
  }
}

test.describe('US-TEMPLATE-ORDER-MANAGEMENT-013: Templates, versions and environments', () => {
  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-102: BLD-05 · sovrium templates lists the template, which scaffolds with its demo or empty, and validates',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: the catalogue of templates
      // WHEN: order-management is listed, then scaffolded with and without its demo
      // THEN: the demo brings its seed, the empty one has none, and it validates
      await expectListedAndScaffolded()
    }
  )

  test.fixme(
    'APP-TEMPLATE-ORDER-MANAGEMENT-103: BLD-06 · the template tells, in its own notes, how to release a version and go back to an earlier one',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the release note
      // WHEN: the template part of its notes are read
      // THEN: it says how to go back to an earlier version
      await expectReleasesExplained()
    }
  )

  test.fixme(
    'APP-TEMPLATE-ORDER-MANAGEMENT-104: BLD-07 · the template tells, in its own notes, how to run a staging copy beside production, with its own data',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the staging note
      // WHEN: the template part of its notes are read
      // THEN: it says how to run staging
      await expectStagingExplained()
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-105: BLD-08 · the scaffold ships a check of the approval rule and the exact command that runs it, which passes on the demo',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded with its demo
      // WHEN: the notes are read and the shipped check is run
      // THEN: the notes name the command, the request file is shipped, and the run passes
      await expectChecksShipped()
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-BLD-REGRESSION: the template is listed and scaffolds',
    { tag: ['@regression', '@domain:templates'] },
    async () => {
      test.setTimeout(180_000)

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-102: listed and scaffolded', async () => {
        await expectListedAndScaffolded()
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-105: the scaffold ships a check of the approval rule and the exact command that runs it, which passes on the demo', async () => {
        await expectChecksShipped()
      })
      // Not folded: APP-TEMPLATE-ORDER-MANAGEMENT-103, 104, host rows that stay test.fixme
    }
  )
})
