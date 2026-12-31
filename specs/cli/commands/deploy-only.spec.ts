/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'
import {
  LOOPBACK_OPT_IN,
  makeHome,
  removeHome,
  startCli,
  writeCredentials,
} from './fixtures/cloud-cli'
import { cloudIntakeApp, seedApp } from './fixtures/cloud-intake'
import type { RunningCli } from './fixtures/cloud-cli'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for `sovrium deploy --only <file>`
 *
 * Source story: docs/user-stories/as-developer/cli/commands/deploy-only.md
 * Stub cloud: specs/cli/commands/fixtures/cloud-intake.ts (as deploy.spec.ts)
 *
 * A studio's modular site: `app.yaml` names its two pages by `$ref`. The
 * developer ships the about page alone. The CLI validates the whole project
 * locally, then uploads an archive holding that one file, whose manifest names
 * it under `only`; the cloud rebuilds the configuration from the live release
 * with that file replaced and validates it there (a Sovrium Cloud capability,
 * not exercised here). The stub records the manifest as sent.
 *
 * The criteria are `test.fixme` until `--only` ships, beside the Cloud half
 * (DEC-1540 Amendment A3 point 1).
 */

const DEVELOPER = {
  name: 'Kofi Mensah',
  email: 'kofi.mensah@example.com',
  password: 'HarborLantern9!',
} as const

const APP_SLUG = 'atelier-site'

const APP_YAML = [
  "name: '@atelier/site'",
  'pages:',
  '  - $ref: config/pages/home.yaml',
  '  - $ref: config/pages/about.yaml',
  '',
].join('\n')

const HOME_YAML = [
  'name: home',
  'path: /',
  'components:',
  '  - type: text',
  '    element: h1',
  '    content: Atelier Marceau',
  '',
].join('\n')

const ABOUT_YAML = [
  'name: about',
  'path: /about',
  'components:',
  '  - type: text',
  '    element: h1',
  '    content: Our workshop in Lyon',
  '',
].join('\n')

/** The studio's project: `app.yaml` and its two page files. */
const makeSiteProject = async (): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-deploy-only-'))
  await writeFile(join(dir, 'app.yaml'), APP_YAML)
  await mkdir(join(dir, 'config', 'pages'), { recursive: true })
  await writeFile(join(dir, 'config', 'pages', 'home.yaml'), HOME_YAML)
  await writeFile(join(dir, 'config', 'pages', 'about.yaml'), ABOUT_YAML)
  // A file in the project that no `$ref` reaches
  await writeFile(join(dir, 'config', 'pages', 'draft.yaml'), ABOUT_YAML)
  return dir
}

/** Origin of the server this test booted. */
const originOf = async (page: Page): Promise<string> => {
  await page.goto('/')
  return new URL(page.url()).origin
}

/** Sign the developer up, mint a key, store it as the machine's sign-in, create the app. */
const signInMachine = async (
  page: Page,
  signUp: (user: typeof DEVELOPER) => Promise<{ readonly user: { readonly id: string } }>,
  home: string,
  cloud: { readonly host: string; readonly executeQuery: ExecuteQueryFn }
): Promise<void> => {
  const { host, executeQuery } = cloud
  const { user } = await signUp(DEVELOPER)
  const minted = await page.request.post('/api/auth/api-key/create', { data: { name: 'Laptop' } })
  expect(minted.status()).toBe(200)
  const { key, id } = (await minted.json()) as { readonly key: string; readonly id: string }
  await writeCredentials(home, {
    host,
    apiKey: key,
    keyId: id,
    createdAt: new Date().toISOString(),
  })
  await seedApp(executeQuery, { slug: APP_SLUG, ownerId: user.id, url: host })
}

const deployEnv = (home: string): Record<string, string> => ({ HOME: home, ...LOOPBACK_OPT_IN })

interface RecordedManifest {
  readonly only?: string
  readonly entries?: ReadonlyArray<{ readonly path: string }>
}

const recordedManifests = async (executeQuery: ExecuteQueryFn): Promise<RecordedManifest[]> =>
  (await executeQuery('SELECT manifest FROM deployments ORDER BY id')).rows.map(
    (row) => JSON.parse((row as { readonly manifest: string }).manifest) as RecordedManifest
  )

const uploadedArchives = async (executeQuery: ExecuteQueryFn): Promise<number> =>
  (
    await executeQuery('SELECT key FROM system.file_storage_metadata WHERE bucket = $1', [
      'deployments',
    ])
  ).rows.length

/**
 * CLI-DEPLOY-ONLY-005: `--only` is refused, saying it is not available yet,
 * and nothing is sent; the whole project then deploys as before.
 */
async function expectOnlyRefusedUntilItShips({
  page,
  signUp,
  executeQuery,
}: {
  readonly page: Page
  readonly signUp: Parameters<typeof signInMachine>[1]
  readonly executeQuery: ExecuteQueryFn
}): Promise<void> {
  const host = await originOf(page)
  const home = await makeHome()
  const project = await makeSiteProject()
  await signInMachine(page, signUp, home, { host, executeQuery })
  const config = join(project, 'app.yaml')
  try {
    // WHEN: the developer asks to ship the about page alone
    const onlyAbout = await captureCliCommand(
      'deploy',
      [config, '--app', APP_SLUG, '--only', 'config/pages/about.yaml', '--no-wait'],
      { env: deployEnv(home), timeout: 60_000 }
    )

    // THEN: it is refused, naming the flag and saying it is not available yet
    expect(onlyAbout.exitCode).toBe(1)
    const said = `${onlyAbout.stdout}${onlyAbout.stderr}`
    expect(said).toContain('--only')
    expect(said).toMatch(/not available yet/i)

    // AND: nothing was uploaded or recorded, the whole config included
    expect(await uploadedArchives(executeQuery)).toBe(0)
    expect(await recordedManifests(executeQuery)).toEqual([])

    // WHEN (control): she deploys the whole project instead
    const whole = await captureCliCommand('deploy', [config, '--app', APP_SLUG, '--no-wait'], {
      env: deployEnv(home),
      timeout: 60_000,
    })

    // THEN: the whole deploy is accepted and recorded
    expect(whole.exitCode).toBe(0)
    expect(await recordedManifests(executeQuery)).toHaveLength(1)
  } finally {
    await removeHome(home)
    await rm(project, { recursive: true, force: true })
  }
}

test.describe('US-CLI-COMMANDS-DEPLOY-ONLY: Deploy one file of a modular config', () => {
  // ============================================================================
  // @spec tests — one per acceptance criterion
  // ============================================================================

  test.fixme(
    'CLI-DEPLOY-ONLY-001: sovrium deploy --only uploads an archive holding the named file alone, whose manifest names it, and follows the deployment',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: the developer's cloud app, and the studio's modular project
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makeSiteProject()
      await signInMachine(page, signUp, home, { host, executeQuery })
      let deploy: RunningCli | undefined
      try {
        // WHEN: the developer ships the about page alone
        deploy = startCli(
          'deploy',
          [join(project, 'app.yaml'), '--app', APP_SLUG, '--only', 'config/pages/about.yaml'],
          { env: deployEnv(home) }
        )
        await deploy.waitForOutput(/queued/i)

        // THEN: one deployment is recorded, whose manifest names the file it carries
        await expect.poll(async () => (await recordedManifests(executeQuery)).length).toBe(1)
        const [manifest] = await recordedManifests(executeQuery)
        expect(manifest?.only).toBe('config/pages/about.yaml')
        // AND: the archive lists that file and none of the others
        const paths = (manifest?.entries ?? []).map((entry) => entry.path).join('\n')
        expect(paths).toContain('about.yaml')
        expect(paths).not.toContain('home.yaml')
        expect(paths).not.toContain('draft.yaml')
        expect(await uploadedArchives(executeQuery)).toBe(1)
      } finally {
        deploy?.kill()
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test.fixme(
    'CLI-DEPLOY-ONLY-002: --only naming a file no $ref reaches, a file outside the project, or given with --seed or --from-preview is refused before anything is built or sent, naming why',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: the developer's cloud app, and the studio's modular project
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makeSiteProject()
      await signInMachine(page, signUp, home, { host, executeQuery })
      const config = join(project, 'app.yaml')
      try {
        // WHEN: the developer names a page file the config does not use
        const unused = await captureCliCommand(
          'deploy',
          [config, '--app', APP_SLUG, '--only', 'config/pages/draft.yaml'],
          { env: deployEnv(home), timeout: 60_000 }
        )
        // THEN: it is refused, naming the file and why
        expect(unused.exitCode).toBe(1)
        expect(`${unused.stdout}${unused.stderr}`).toContain('config/pages/draft.yaml')
        expect(`${unused.stdout}${unused.stderr}`).toContain('$ref')

        // WHEN: the developer names a file outside the project
        const outside = await captureCliCommand(
          'deploy',
          [config, '--app', APP_SLUG, '--only', '../elsewhere.yaml'],
          { env: deployEnv(home), timeout: 60_000 }
        )
        // THEN: it is refused, naming the file
        expect(outside.exitCode).toBe(1)
        expect(`${outside.stdout}${outside.stderr}`).toContain('../elsewhere.yaml')

        // WHEN: --only is given with --seed, then with --from-preview
        const withSeed = await captureCliCommand(
          'deploy',
          [config, '--app', APP_SLUG, '--only', 'config/pages/about.yaml', '--seed'],
          { env: deployEnv(home), timeout: 60_000 }
        )
        const withPreview = await captureCliCommand(
          'deploy',
          [config, '--app', APP_SLUG, '--only', 'config/pages/about.yaml', '--from-preview', '7'],
          { env: deployEnv(home), timeout: 60_000 }
        )
        // THEN: each is refused, naming both flags
        expect(withSeed.exitCode).toBe(1)
        expect(`${withSeed.stdout}${withSeed.stderr}`).toMatch(
          /--only[\s\S]*--seed|--seed[\s\S]*--only/
        )
        expect(withPreview.exitCode).toBe(1)
        expect(`${withPreview.stdout}${withPreview.stderr}`).toMatch(
          /--only[\s\S]*--from-preview|--from-preview[\s\S]*--only/
        )
        expect(`${withSeed.stdout}${withSeed.stderr}`).not.toContain('Unknown flag')

        // AND: nothing was uploaded or recorded by any of them
        expect(await uploadedArchives(executeQuery)).toBe(0)
        expect(await recordedManifests(executeQuery)).toEqual([])

        // WHEN (control): the developer ships the about page alone
        const shipped = await captureCliCommand(
          'deploy',
          [config, '--app', APP_SLUG, '--only', 'config/pages/about.yaml', '--no-wait'],
          { env: deployEnv(home), timeout: 60_000 }
        )
        // THEN: it is accepted and recorded
        expect(shipped.exitCode).toBe(0)
        expect(await recordedManifests(executeQuery)).toHaveLength(1)
      } finally {
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  // RED: the archive names the file as it was typed, not as the config spells it
  test.fixme(
    'CLI-DEPLOY-ONLY-003: --only names the file as the config spells it, whether it was typed with dot segments or through a link',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: the developer's cloud app, and the studio's modular project with
      // a link to the about page beside it
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makeSiteProject()
      await symlink('about.yaml', join(project, 'config', 'pages', 'current.yaml'))
      await signInMachine(page, signUp, home, { host, executeQuery })
      const config = join(project, 'app.yaml')
      try {
        // WHEN: she ships the about page typed with dot segments, then through the link
        const dotted = await captureCliCommand(
          'deploy',
          [config, '--app', APP_SLUG, '--only', './config/pages/../pages/about.yaml', '--no-wait'],
          { env: deployEnv(home), timeout: 60_000 }
        )
        const linked = await captureCliCommand(
          'deploy',
          [config, '--app', APP_SLUG, '--only', 'config/pages/current.yaml', '--no-wait'],
          { env: deployEnv(home), timeout: 60_000 }
        )

        // THEN: both deploys are accepted
        expect(dotted.exitCode).toBe(0)
        expect(linked.exitCode).toBe(0)
        // AND: each names the about page as the config's $ref spells it
        const manifests = await recordedManifests(executeQuery)
        expect(manifests).toHaveLength(2)
        for (const manifest of manifests) {
          expect(manifest.only).toBe('config/pages/about.yaml')
          const paths = (manifest.entries ?? []).map((entry) => entry.path)
          expect(paths.some((path) => path.endsWith('/config/pages/about.yaml'))).toBe(true)
          expect(paths.join('\n')).not.toContain('current.yaml')
          expect(paths.join('\n')).not.toContain('..')
        }
      } finally {
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  // RED: a whole deploy carries the resolved config alone, never its files
  test.fixme(
    'CLI-DEPLOY-ONLY-004: a whole deploy carries the config file and every file its $ref entries reach under source/, and none the config does not use',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: the developer's cloud app, and the studio's modular project
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makeSiteProject()
      await signInMachine(page, signUp, home, { host, executeQuery })
      try {
        // WHEN: she deploys the whole project
        const shipped = await captureCliCommand(
          'deploy',
          [join(project, 'app.yaml'), '--app', APP_SLUG, '--no-wait'],
          { env: deployEnv(home), timeout: 60_000 }
        )

        // THEN: the release carries its resolved configuration, as every release does
        expect(shipped.exitCode).toBe(0)
        const [manifest] = await recordedManifests(executeQuery)
        const paths = (manifest?.entries ?? []).map((entry) => entry.path)
        expect(paths).toContain('project/app.json')
        // AND: the config file and both page files, as written, under source/
        expect(paths).toContain('source/app.yaml')
        expect(paths).toContain('source/config/pages/home.yaml')
        expect(paths).toContain('source/config/pages/about.yaml')
        // AND: not the draft no $ref reaches
        expect(paths.join('\n')).not.toContain('draft.yaml')
      } finally {
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  // Interim criterion (DEC-1540 Amendment A4 point 4): it holds until `--only`
  // ships, when CLI-DEPLOY-ONLY-001 replaces it and it is withdrawn with its own
  // regression below (Amendment A6).
  test(
    'CLI-DEPLOY-ONLY-005: until one file can be deployed alone, sovrium deploy refuses --only, saying it is not available yet, and sends nothing',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: the developer's cloud app, and the studio's modular project
      await startServerWithSchema(cloudIntakeApp())

      // WHEN: she asks to ship the about page alone, then the whole project
      // THEN: the first is refused and sends nothing, the second is recorded
      await expectOnlyRefusedUntilItShips({ page, signUp, executeQuery })
    }
  )

  // The interim criterion's own regression: `--only` is refused today, so the
  // file's main regression below cannot carry it. Both go when `--only` ships
  // and CLI-DEPLOY-ONLY-005 is withdrawn (DEC-1540 Amendments A4 and A6).
  test(
    'CLI-DEPLOY-ONLY-REGRESSION-2: until one file can be deployed alone, a developer asking for one file is refused and deploys the whole site instead',
    { tag: ['@regression', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: the developer's cloud app
      await startServerWithSchema(cloudIntakeApp())

      await test.step('CLI-DEPLOY-ONLY-005: --only is refused, and the whole deploy goes through', async () => {
        await expectOnlyRefusedUntilItShips({ page, signUp, executeQuery })
      })
    }
  )

  // ============================================================================
  // @regression test — the file's one workflow
  // ============================================================================

  // REGRESSION-SPLIT: red-rollup CLI-DEPLOY-ONLY-001, CLI-DEPLOY-ONLY-002 — the workflow of `--only` once it ships; the regression above carries the interim refusal until then
  test.fixme(
    'CLI-DEPLOY-ONLY-REGRESSION: a developer ships one page of a modular site, and every refusal holds',
    { tag: ['@regression', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: the developer's cloud app, and the studio's modular project
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makeSiteProject()
      await signInMachine(page, signUp, home, { host, executeQuery })
      const config = join(project, 'app.yaml')
      try {
        await test.step('CLI-DEPLOY-ONLY-002: Refusals before anything is sent', async () => {
          const unused = await captureCliCommand(
            'deploy',
            [config, '--app', APP_SLUG, '--only', 'config/pages/draft.yaml'],
            { env: deployEnv(home), timeout: 60_000 }
          )
          expect(unused.exitCode).toBe(1)
          expect(await uploadedArchives(executeQuery)).toBe(0)
        })

        await test.step('CLI-DEPLOY-ONLY-001: The named file travels alone', async () => {
          const shipped = await captureCliCommand(
            'deploy',
            [config, '--app', APP_SLUG, '--only', 'config/pages/about.yaml', '--no-wait'],
            { env: deployEnv(home), timeout: 60_000 }
          )
          expect(shipped.exitCode).toBe(0)
          const [manifest] = await recordedManifests(executeQuery)
          expect(manifest?.only).toBe('config/pages/about.yaml')
        })
      } finally {
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
      }
    }
  )
})
