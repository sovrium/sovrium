/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { captureCliCommand, startCliWithConfigFile } from '@/specs/fixtures/cli'
import { expect, test } from '@/specs/fixtures/hermetic'
import { requireSnapshotGate, settleForSnapshot } from '@/specs/fixtures/snapshots'
import { templateConfig, templatePath } from '@/specs/fixtures/templates'
import type { CliServerResult } from '@/specs/fixtures/types'
import type { Page } from '@playwright/test'

/**
 * Committed ARIA baselines for the TEMPLATES' public pages.
 *
 * User Story: US-TEMPLATES-BASELINES
 * Source: templates/<slug>/app.yaml, booted as `sovrium init` scaffolds it
 *
 * ARIA only, as the console's baselines are: a template renders on component types whose pixels
 * the design-system surfaces cover, so what is the template's own is the structure its config
 * composes: the landmarks, headings, links and form labels a visitor reaches on the page `/`
 * serves.
 *
 * A template is booted on a private data directory, seeded from its own `seed/` (when it has one)
 * with a pinned day, and read with the browser clock pinned to that day, so nothing in a baseline
 * depends on when it was taken.
 *
 * Every test is behind the snapshot gate (`SOVRIUM_SNAPSHOTS=1`).
 */

/** The pinned day of the baselines: the seed and the browser clock both use it. */
const BOARD_DAY = '2026-09-24'
const BOARD_CLOCK = new Date('2026-09-24T10:00:00+02:00')

const OWNER_EMAIL = 'owner@template-baselines.example'
const OWNER_PASSWORD = 'Template-Baselines-Password-2026'

interface BootedTemplate {
  readonly server: CliServerResult
  readonly dataDir: string
}

/** Boot one template, seeded when it ships a seed, on its own data directory. */
async function bootTemplate(slug: string): Promise<BootedTemplate> {
  const configPath = templateConfig(slug)
  const dataDir = await mkdtemp(join(tmpdir(), `sovrium-baselines-${slug}-`))
  const env: Record<string, string> = {
    SOVRIUM_DATA_DIR: dataDir,
    DATABASE_URL: `file:${join(dataDir, 'database.db')}`,
    AUTH_SECRET: 'template-baselines-auth-secret-0123456789',
    AUTH_ADMIN_EMAIL: OWNER_EMAIL,
    AUTH_ADMIN_PASSWORD: OWNER_PASSWORD,
    AUTH_ADMIN_NAME: 'Template Owner',
    SOVRIUM_SEED_PASSWORD: OWNER_PASSWORD,
  }
  if (existsSync(templatePath(slug, 'seed'))) {
    const seeded = await captureCliCommand('seed', [configPath, '--today', BOARD_DAY], {
      env,
      timeout: 90_000,
    })
    if (seeded.exitCode !== 0) {
      throw new Error(`sovrium seed ${slug} exited ${seeded.exitCode}:\n${seeded.stderr}`)
    }
  }
  const server = await startCliWithConfigFile(configPath, { port: 0, dataDir, env })
  return { server, dataDir }
}

async function shutdown(booted: BootedTemplate): Promise<void> {
  await booted.server.cleanup()
  await rm(booted.dataDir, { recursive: true, force: true })
}

/**
 * Boot the template, open `/` as an anonymous visitor on the pinned day, and
 * match the page against its ARIA baseline. Named `expect*` on purpose: the
 * progress validator counts a spec as asserting only when its body calls
 * something named `expect…`.
 */
async function expectPublicPageStructure(page: Page, slug: string): Promise<void> {
  const booted = await bootTemplate(slug)
  try {
    await page.clock.setFixedTime(BOARD_CLOCK)
    const response = await page.goto(`${booted.server.url}/`)
    expect(response?.status()).toBe(200)
    // The page's own main region, by the id its skip link targets: a template
    // may nest a second `main` inside it, which a bare role query refuses.
    await expect(page.locator('#main-content')).toBeVisible()
    await settleForSnapshot(page)
    await expect(page.locator('body')).toMatchAriaSnapshot({ name: `${slug}-home.aria.yml` })
  } finally {
    await shutdown(booted)
  }
}

test.describe('US-TEMPLATES-BASELINES: template public-page baselines', () => {
  requireSnapshotGate()
  test.setTimeout(240_000)

  test(
    'APP-TEMPLATE-BASELINES-001: the Hello World page matches its committed accessible-structure baseline',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the hello-world template as scaffolded (no seed)
      // WHEN: an anonymous visitor opens /
      // THEN: the page's accessible structure equals the committed ARIA baseline
      await expectPublicPageStructure(page, 'hello-world')
    }
  )

  test(
    'APP-TEMPLATE-BASELINES-REGRESSION: every public template page matches its structure baseline',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: each public template, booted in turn
      // WHEN: an anonymous visitor opens its /
      // THEN: each page equals its committed ARIA baseline
      await test.step('APP-TEMPLATE-BASELINES-001: hello-world', async () => {
        await expectPublicPageStructure(page, 'hello-world')
      })
    }
  )
})
