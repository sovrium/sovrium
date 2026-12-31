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
import { INES, scaffoldNotes, scaffoldTemplate, sessionAs, useSeededTemplate } from './wrenfield'

/**
 * E2E Tests for the backend template: starting, developing and deploying (area BLD)
 *
 * Source: docs/user-stories/template-apps/backend/stories.md (US-TEMPLATE-BACKEND-012)
 * Rows: docs/user-stories/template-apps/backend/stories.md, BLD-01 to BLD-09
 *
 * A criterion asserts what the template does; one marked `test.fixme` asserts what it does not do
 * yet, and the regression replays the others. The screen builders are out of scope by product
 * design.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-BACKEND-075 — BLD-05 */
async function expectListedAndScaffolded(): Promise<void> {
  const listed = await captureCliCommand('templates', [], { timeout: 60_000 })
  expect(listed.exitCode, listed.stderr).toBe(0)
  expect(listed.stdout).toContain('backend')
  const withDemo = await scaffoldTemplate({ demo: true })
  const empty = await scaffoldTemplate({ demo: false })
  try {
    expect(existsSync(join(withDemo.dir, 'seed', 'notes.yaml'))).toBe(true)
    expect(existsSync(join(empty.dir, 'seed'))).toBe(false)
  } finally {
    await withDemo.cleanup()
    await empty.cleanup()
  }
}

/** APP-TEMPLATE-BACKEND-076 — BLD-09 */
async function expectSelfHostedWithItsConsole(url: string): Promise<void> {
  // The console ships with the app it runs beside, for the admin alone
  const anonymous = await fetch(`${url}/_admin`, { redirect: 'manual' })
  expect(anonymous.status).not.toBe(200)
  expect((await (await sessionAs(url, INES)).get('/_admin')).status()).toBe(200)
  // The scaffold tells a container how to listen
  expect((await scaffoldNotes()).env).toContain('0.0.0.0 in a container')
}

/** APP-TEMPLATE-BACKEND-078 — BLD-07 */
async function expectLocalDevExplained(): Promise<void> {
  expect((await scaffoldNotes()).template).toContain('sovrium dev')
}

/** APP-TEMPLATE-BACKEND-079 — BLD-08 */
async function expectDeployExplained(): Promise<void> {
  expect((await scaffoldNotes()).template).toContain('sovrium deploy')
}

test.describe('US-TEMPLATE-BACKEND-012: Starting, developing and deploying', () => {
  const app = useSeededTemplate()

  test(
    'APP-TEMPLATE-BACKEND-075: BLD-05 · sovrium templates lists the template, which scaffolds with its demo or empty',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: the catalogue of templates
      // WHEN: supabase is listed, then scaffolded with and without its demo
      // THEN: the demo brings its seed, the empty one has none
      await expectListedAndScaffolded()
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-076: BLD-09 · the self-hosted app ships its console for the admin, and the scaffold says how a container listens',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the booted copy and its scaffold
      // WHEN: /_admin is opened signed out and as Ines, and .env.example read
      // THEN: refused, then served; the bind host for a container is named
      await expectSelfHostedWithItsConsole(app.url())
    }
  )

  test.fixme(
    'APP-TEMPLATE-BACKEND-078: BLD-07 · the template tells, in its own notes, how to run the backend on the developer machine with fresh data',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the local note
      // WHEN: the template part of its notes are read
      // THEN: it names sovrium dev
      await expectLocalDevExplained()
    }
  )

  test.fixme(
    'APP-TEMPLATE-BACKEND-079: BLD-08 · the template tells, in its own notes, how to deploy it from the team CI',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the deploy note
      // WHEN: the template part of its notes are read
      // THEN: it names sovrium deploy
      await expectDeployExplained()
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-BLD-REGRESSION: the template starts, and runs where it is hosted',
    { tag: ['@regression', '@domain:templates'] },
    async () => {
      test.setTimeout(180_000)

      await test.step('APP-TEMPLATE-BACKEND-075: listed and scaffolded', async () => {
        await expectListedAndScaffolded()
      })

      await test.step('APP-TEMPLATE-BACKEND-076: self-hosted with its console', async () => {
        await expectSelfHostedWithItsConsole(app.url())
      })
      // Not replayed here, `test.fixme` above: APP-TEMPLATE-BACKEND-078, 079
    }
  )
})
