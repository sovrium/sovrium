/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { LOOPBACK_OPT_IN, makeHome, removeHome, startCli } from './fixtures/cloud-cli'
import { cloudIntakeApp, deploymentRecords, seedApp } from './fixtures/cloud-intake'
import type { RunningCli } from './fixtures/cloud-cli'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for `sovrium deploy --ci` and `sovrium init --ci-workflow`
 *
 * Source story: docs/user-stories/as-developer/cli/commands/deploy-ci.md
 * Parent story: docs/user-stories/as-developer/cli/commands/deploy.md
 * Stub cloud: specs/cli/commands/fixtures/cloud-intake.ts (as deploy.spec.ts)
 *
 * A two-person studio deploys its client portal from its own CI runner. The
 * runner has no sign-in file: it holds the key in `SOVRIUM_API_KEY` and the
 * cloud in `SOVRIUM_HOST`, and it reads the command's progress as JSON lines.
 * As in deploy.spec.ts, THE TEST plays the cloud's worker by writing each
 * deployment's `status`, waiting for the command to report one state before
 * writing the next.
 */

const DEVELOPER = {
  name: 'Lucía Ferreira',
  email: 'lucia.ferreira@example.com',
  password: 'QuarryLantern7!',
} as const

const APP_SLUG = 'studio-portal'

const APP_YAML = [
  "name: '@studio/portal'",
  'tables:',
  '  - id: 1',
  '    name: clients',
  '    fields:',
  '      - id: 1',
  '        name: name',
  '        type: single-line-text',
  '',
].join('\n')

/**
 * The blocks of a workflow file that start at a given indentation: its steps
 * (`      - `) or, for GitLab, its jobs (a key at the start of a line).
 */
const blocksOf = (text: string, start: RegExp): readonly string[] =>
  text
    .split('\n')
    .reduce<string[][]>((blocks, line) => {
      if (start.test(line)) blocks.push([line])
      else blocks.at(-1)?.push(line)
      return blocks
    }, [])
    .map((lines) => lines.join('\n'))

/** The studio's project: one `app.yaml`. */
const makeProject = async (): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-deploy-ci-'))
  await writeFile(join(dir, 'app.yaml'), APP_YAML)
  return dir
}

/** Origin of the server this test booted. */
const originOf = async (page: Page): Promise<string> => {
  await page.goto('/')
  return new URL(page.url()).origin
}

/**
 * Sign the developer up, mint the key the CI runner will hold, and create the
 * app on their account, served at the stub cloud itself. No sign-in file is
 * written: the runner has none.
 */
const mintRunnerKey = async (
  page: Page,
  signUp: (user: typeof DEVELOPER) => Promise<{ readonly user: { readonly id: string } }>,
  executeQuery: ExecuteQueryFn,
  host: string
): Promise<string> => {
  const { user } = await signUp(DEVELOPER)
  const minted = await page.request.post('/api/auth/api-key/create', {
    data: { name: 'Studio CI runner' },
  })
  expect(minted.status()).toBe(200)
  const { key } = (await minted.json()) as { readonly key: string }
  await seedApp(executeQuery, { slug: APP_SLUG, ownerId: user.id, url: host })
  return key
}

/** A CI runner's environment: an empty home, the cloud, and the key when it holds one. */
const runnerEnv = (home: string, host: string, key?: string): Record<string, string> => ({
  HOME: home,
  SOVRIUM_HOST: host,
  ...(key === undefined ? {} : { SOVRIUM_API_KEY: key }),
  ...LOOPBACK_OPT_IN,
})

interface CiEvent {
  readonly event: string
  readonly [key: string]: unknown
}

/** Every line of standard output, each read as one JSON object. */
const ciEventsOf = (stdout: string): CiEvent[] =>
  stdout
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as CiEvent)

/** The worker's write: move a deployment to `status`, with an optional report. */
const setStatus = async (
  executeQuery: ExecuteQueryFn,
  id: string | number,
  status: string,
  report?: string
): Promise<void> => {
  const updated = await executeQuery(
    'UPDATE deployments SET status = $1, report = COALESCE($2, report) WHERE id = $3 RETURNING id',
    [status, report ?? null, id]
  )
  expect(updated.rows).toHaveLength(1)
}

/** The first deployment the cloud records, once it has. */
const firstDeployment = async (executeQuery: ExecuteQueryFn) => {
  await expect.poll(async () => (await deploymentRecords(executeQuery)).length).toBe(1)
  const [row] = await deploymentRecords(executeQuery)
  if (row === undefined) throw new Error('no deployment recorded')
  return row
}

const uploadedArchives = async (executeQuery: ExecuteQueryFn): Promise<number> =>
  (
    await executeQuery('SELECT key FROM system.file_storage_metadata WHERE bucket = $1', [
      'deployments',
    ])
  ).rows.length

/** The report a refused release carries, as the cloud's validation wrote it. */
const VALIDATION_REPORT = 'Table "clients": field "city" is used by the form "intake" but missing.'

test.describe("US-CLI-COMMANDS-DEPLOY-CI: Deploy from my team's own CI on every push", () => {
  // ============================================================================
  // @spec tests — one per acceptance criterion
  // ============================================================================

  test(
    'CLI-DEPLOY-CI-001: sovrium deploy --ci signed by SOVRIUM_API_KEY alone prints one JSON line per event through to live, exits 0, and no line holds the key',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: the studio's app on the cloud, and a CI runner holding only the key
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const key = await mintRunnerKey(page, signUp, executeQuery, host)
      const home = await makeHome()
      const project = await makeProject()
      let deploy: RunningCli | undefined
      try {
        // WHEN: the runner deploys the main branch
        deploy = startCli('deploy', [join(project, 'app.yaml'), '--app', APP_SLUG, '--ci'], {
          env: runnerEnv(home, host, key),
        })

        // THEN: the deployment is recorded, and its first state is reported as JSON
        await deploy.waitForOutput(/"status":\s*"queued"/)
        const row = await firstDeployment(executeQuery)

        // WHEN: the cloud's worker moves it through its states to live
        for (const status of ['validating', 'applying'] as const) {
          await setStatus(executeQuery, row.id, status)
          await deploy.waitForOutput(new RegExp(`"status":\\s*"${status}"`))
        }
        await setStatus(executeQuery, row.id, 'live')

        // THEN: the command exits 0 once the app answers
        const finished = await deploy.exited
        expect(finished.exitCode, finished.stderr).toBe(0)
        // AND: every line of standard output is one JSON object, in order
        const events = ciEventsOf(finished.stdout)
        expect(events[0]?.event).toBe('started')
        expect(events.some((event) => event.event === 'uploaded')).toBe(true)
        expect(
          events.filter((event) => event.event === 'state').map((event) => event.status)
        ).toEqual(expect.arrayContaining(['queued', 'validating', 'applying']))
        expect(events.at(-1)).toMatchObject({ event: 'live', deploymentId: String(row.id) })
        // AND: the key appears in no line, on either stream
        expect(`${finished.stdout}${finished.stderr}`).not.toContain(key)
      } finally {
        deploy?.kill()
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-DEPLOY-CI-002: sovrium deploy --ci with no key and no stored sign-in prints an error line naming SOVRIUM_API_KEY, exits 1, and uploads and records nothing',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a cloud, and a CI runner whose secret was never configured
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makeProject()
      try {
        // WHEN: the runner deploys
        const result = await captureCliCommand(
          'deploy',
          [join(project, 'app.yaml'), '--app', APP_SLUG, '--ci'],
          { env: runnerEnv(home, host), timeout: 60_000 }
        )

        // THEN: it fails with one error event naming the variable to set
        expect(result.exitCode).toBe(1)
        const events = ciEventsOf(result.stdout)
        expect(events.at(-1)).toMatchObject({ event: 'error', code: 'not-signed-in' })
        expect(String(events.at(-1)?.message)).toContain('SOVRIUM_API_KEY')
        // AND: nothing was built into the cloud or recorded
        expect(await uploadedArchives(executeQuery)).toBe(0)
        expect(await deploymentRecords(executeQuery)).toEqual([])
      } finally {
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-DEPLOY-CI-003: a deployment the cloud marks failed ends sovrium deploy --ci with a failed line carrying the cloud report, and exit 1',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: the studio's app on the cloud, and a CI runner holding the key
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const key = await mintRunnerKey(page, signUp, executeQuery, host)
      const home = await makeHome()
      const project = await makeProject()
      let deploy: RunningCli | undefined
      try {
        // WHEN: the runner deploys, and the cloud's validation refuses the release
        deploy = startCli('deploy', [join(project, 'app.yaml'), '--app', APP_SLUG, '--ci'], {
          env: runnerEnv(home, host, key),
        })
        await deploy.waitForOutput(/"status":\s*"queued"/)
        const row = await firstDeployment(executeQuery)
        await setStatus(executeQuery, row.id, 'failed', VALIDATION_REPORT)

        // THEN: the step fails, its last line carrying the cloud's report
        const finished = await deploy.exited
        expect(finished.exitCode).toBe(1)
        const last = ciEventsOf(finished.stdout).at(-1)
        expect(last).toMatchObject({ event: 'failed', deploymentId: String(row.id) })
        expect(String(last?.report)).toContain(VALIDATION_REPORT)
      } finally {
        deploy?.kill()
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-DEPLOY-CI-004: sovrium init --ci-workflow github in a project writes a workflow that validates every push, previews other branches, deploys the main branch and reads the key from a secret, and is never overwritten silently',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the studio's existing project
      const project = await makeProject()
      try {
        const before = (await readdir(project)).sort()

        // WHEN: the developer asks for a GitHub workflow
        const written = await captureCliCommand('init', [project, '--ci-workflow', 'github'], {
          timeout: 60_000,
        })

        // THEN: the workflow is written
        expect(written.exitCode, `${written.stdout}${written.stderr}`).toBe(0)
        const workflowPath = join(project, '.github', 'workflows', 'sovrium.yml')
        const workflow = await readFile(workflowPath, 'utf8')
        // AND: it validates every push, previews other branches, deploys the
        // main branch and removes a deleted branch's preview
        expect(workflow).toContain('sovrium validate')
        expect(workflow).toContain('sovrium preview --branch')
        expect(workflow).toContain('sovrium deploy --ci')
        expect(workflow).toContain('--delete')
        // AND: the key is read from the forge's secret, by name only
        expect(workflow).toContain('secrets.SOVRIUM_API_KEY')
        expect(workflow).not.toMatch(/SOVRIUM_API_KEY:\s*['"]?sk_/)
        // AND: nothing else of the project was written or changed
        expect((await readdir(project)).sort()).toEqual([...before, '.github'].sort())
        expect(await readFile(join(project, 'app.yaml'), 'utf8')).toBe(APP_YAML)

        // WHEN: the developer edits the workflow, then runs the command again
        await writeFile(workflowPath, `${workflow}# our own nightly job\n`)
        const again = await captureCliCommand('init', [project, '--ci-workflow', 'github'], {
          timeout: 60_000,
        })
        // THEN: it is refused, naming the file, and their edit is kept
        expect(again.exitCode).toBe(1)
        expect(`${again.stdout}${again.stderr}`).toContain('.github/workflows/sovrium.yml')
        expect(await readFile(workflowPath, 'utf8')).toContain('# our own nightly job')

        // WHEN: a forge the command does not know is named
        await mkdir(join(project, 'other'), { recursive: true })
        const unknown = await captureCliCommand(
          'init',
          [join(project, 'other'), '--ci-workflow', 'bitbucket'],
          { timeout: 60_000 }
        )
        // THEN: it is refused, naming the three it writes
        expect(unknown.exitCode).toBe(1)
        const output = `${unknown.stdout}${unknown.stderr}`
        for (const forge of ['github', 'forgejo', 'gitlab']) expect(output).toContain(forge)
      } finally {
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-DEPLOY-CI-005: sovrium init --ci-workflow github writes a workflow whose key reaches only the deploy step, previews read a separate key, actions are pinned by commit, permissions are read-only, tags deploy nothing and the deploy job runs in production',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the studio's existing project
      const project = await makeProject()
      try {
        // WHEN: the developer asks for a GitHub workflow
        const written = await captureCliCommand('init', [project, '--ci-workflow', 'github'], {
          timeout: 60_000,
        })
        expect(written.exitCode, `${written.stdout}${written.stderr}`).toBe(0)
        const workflow = await readFile(
          join(project, '.github', 'workflows', 'sovrium.yml'),
          'utf8'
        )
        const steps = blocksOf(workflow, /^\s+- (name|uses):/)

        // THEN: no key is set for the whole workflow or job: each sits in the
        // env of the one step that uses it
        workflow
          .split('\n')
          .filter((line) => /SOVRIUM_(PREVIEW_)?API_KEY:/.test(line))
          .forEach((line) =>
            expect(line.length - line.trimStart().length).toBeGreaterThanOrEqual(10)
          )
        const deploy = steps.find((step) => step.includes('sovrium deploy --ci'))
        expect(deploy).toContain('secrets.SOVRIUM_API_KEY')
        expect(deploy).not.toContain('SOVRIUM_PREVIEW_API_KEY')
        const previews = steps.filter((step) => step.includes('sovrium preview --branch'))
        expect(previews.length).toBeGreaterThanOrEqual(2)
        previews.forEach((step) => {
          expect(step).toContain('secrets.SOVRIUM_PREVIEW_API_KEY')
          expect(step).not.toContain('secrets.SOVRIUM_API_KEY')
        })
        // AND: the step that installs Sovrium holds no secret
        const install = steps.find((step) => /install/i.test(step))
        expect(install).toBeDefined()
        expect(install).not.toContain('secrets.')

        // AND: every action is pinned by its full commit
        const uses = workflow.split('\n').filter((line) => /^\s+- uses:|^\s+uses:/.test(line))
        expect(uses.length).toBeGreaterThan(0)
        uses.forEach((line) => expect(line).toMatch(/uses: [\w./-]+@[0-9a-f]{40}\b/))

        // AND: the workflow reads the repository only
        expect(workflow).toMatch(/^permissions:\n\s+contents: read$/m)
        // AND: it runs on branch pushes only, so a tag deploys nothing
        expect(workflow).toMatch(/^ {2}push:\n {4}branches:/m)
        // AND: one run per branch at a time, a newer push cancelling the older
        expect(workflow).toMatch(/^concurrency:/m)
        expect(workflow).toContain('cancel-in-progress: true')
        // AND: the deploy runs in the production environment
        expect(workflow).toContain('environment: production')
      } finally {
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-DEPLOY-CI-006: sovrium init --ci-workflow gitlab writes a workflow whose jobs run on the pinned Sovrium image with no installer, and whose preview removal needs no checkout and names the app',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the studio's existing project
      const project = await makeProject()
      try {
        // WHEN: the developer asks for a GitLab workflow
        const written = await captureCliCommand('init', [project, '--ci-workflow', 'gitlab'], {
          timeout: 60_000,
        })
        expect(written.exitCode, `${written.stdout}${written.stderr}`).toBe(0)
        const workflow = await readFile(join(project, '.gitlab-ci.yml'), 'utf8')
        const jobs = blocksOf(workflow, /^[a-z][a-z-]*:\s*$/)

        // THEN: every job runs on the Sovrium image of a pinned release, and no
        // installer is fetched
        const images = workflow.split('\n').filter((line) => /^\s+(image|name):/.test(line))
        expect(images.some((line) => /ghcr\.io\/sovrium\/sovrium:\d+\.\d+\.\d+/.test(line))).toBe(
          true
        )
        expect(workflow).not.toContain('sovrium.com/install')
        expect(workflow).not.toContain('apt-get')

        // AND: the job removing a branch's preview checks nothing out and names the app
        const removal = jobs.find((job) => job.includes('--delete'))
        expect(removal).toBeDefined()
        expect(removal).toContain('GIT_STRATEGY: none')
        expect(removal).toContain('--app')
      } finally {
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-DEPLOY-CI-007: sovrium init --ci-workflow gitlab writes a deploy job that runs in the environment production and in the resource group production',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the studio's existing project
      const project = await makeProject()
      try {
        // WHEN: the developer asks for a GitLab workflow
        const written = await captureCliCommand('init', [project, '--ci-workflow', 'gitlab'], {
          timeout: 60_000,
        })
        expect(written.exitCode, `${written.stdout}${written.stderr}`).toBe(0)
        const workflow = await readFile(join(project, '.gitlab-ci.yml'), 'utf8')
        const jobs = blocksOf(workflow, /^[a-z][a-z-]*:\s*$/)
        const deploy = jobs.find((job) => job.startsWith('deploy:'))
        expect(deploy).toBeDefined()

        // THEN: the deploy job runs in the environment production, so a
        // production key scoped to that environment reaches it and no other job
        expect(deploy).toMatch(/^ {2}environment:\n {4}name: production$/m)
        // AND: two deploys never run at once
        expect(deploy).toMatch(/^ {2}resource_group: production$/m)

        // AND: no other job runs in production
        const others = jobs.filter((job) => !job.startsWith('deploy:'))
        expect(others.some((job) => /name: production$/m.test(job))).toBe(false)
      } finally {
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  // ============================================================================
  // @regression test — the file's one workflow
  // ============================================================================

  test(
    "CLI-DEPLOY-CI-REGRESSION: a team's CI deploys an app with a key from the environment, and every refusal holds",
    { tag: ['@regression', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      await startServerWithSchema(cloudIntakeApp())
      const host = await originOf(page)
      const home = await makeHome()
      const project = await makeProject()
      try {
        await test.step('CLI-DEPLOY-CI-002: no key, no sign-in: an error line and nothing sent', async () => {
          const result = await captureCliCommand(
            'deploy',
            [join(project, 'app.yaml'), '--app', APP_SLUG, '--ci'],
            { env: runnerEnv(home, host), timeout: 60_000 }
          )
          expect(result.exitCode).toBe(1)
          expect(ciEventsOf(result.stdout).at(-1)).toMatchObject({ event: 'error' })
          expect(await uploadedArchives(executeQuery)).toBe(0)
        })

        const key = await mintRunnerKey(page, signUp, executeQuery, host)

        await test.step('CLI-DEPLOY-CI-003: a failed release ends with its report and exit 1', async () => {
          const deploy = startCli(
            'deploy',
            [join(project, 'app.yaml'), '--app', APP_SLUG, '--ci'],
            {
              env: runnerEnv(home, host, key),
            }
          )
          await deploy.waitForOutput(/"status":\s*"queued"/)
          const row = await firstDeployment(executeQuery)
          await setStatus(executeQuery, row.id, 'failed', VALIDATION_REPORT)
          const finished = await deploy.exited
          expect(finished.exitCode).toBe(1)
          expect(ciEventsOf(finished.stdout).at(-1)).toMatchObject({ event: 'failed' })
        })

        await test.step('CLI-DEPLOY-CI-001: a changed release goes live, as JSON lines, key unprinted', async () => {
          await writeFile(join(project, 'app.yaml'), `${APP_YAML}description: Client portal\n`)
          const deploy = startCli(
            'deploy',
            [join(project, 'app.yaml'), '--app', APP_SLUG, '--ci'],
            {
              env: runnerEnv(home, host, key),
            }
          )
          await deploy.waitForOutput(/"status":\s*"queued"/)
          await expect.poll(async () => (await deploymentRecords(executeQuery)).length).toBe(2)
          const latest = (await deploymentRecords(executeQuery)).at(-1)
          await setStatus(executeQuery, latest?.id ?? '', 'live')
          const finished = await deploy.exited
          expect(finished.exitCode).toBe(0)
          expect(ciEventsOf(finished.stdout).at(-1)).toMatchObject({ event: 'live' })
          expect(`${finished.stdout}${finished.stderr}`).not.toContain(key)
        })

        await test.step('CLI-DEPLOY-CI-004: the workflow is written once, from the secret', async () => {
          const written = await captureCliCommand('init', [project, '--ci-workflow', 'github'])
          expect(written.exitCode).toBe(0)
          const workflow = await readFile(
            join(project, '.github', 'workflows', 'sovrium.yml'),
            'utf8'
          )
          expect(workflow).toContain('secrets.SOVRIUM_API_KEY')
          expect(
            (await captureCliCommand('init', [project, '--ci-workflow', 'github'])).exitCode
          ).toBe(1)
        })

        await test.step('CLI-DEPLOY-CI-005: each key reaches only its step, actions pinned, read-only, production environment', async () => {
          const workflow = await readFile(
            join(project, '.github', 'workflows', 'sovrium.yml'),
            'utf8'
          )
          const steps = blocksOf(workflow, /^\s+- (name|uses):/)
          const deploy = steps.find((step) => step.includes('sovrium deploy --ci'))
          expect(deploy).toContain('secrets.SOVRIUM_API_KEY')
          expect(deploy).not.toContain('SOVRIUM_PREVIEW_API_KEY')
          steps
            .filter((step) => step.includes('sovrium preview --branch'))
            .forEach((step) => expect(step).toContain('secrets.SOVRIUM_PREVIEW_API_KEY'))
          workflow
            .split('\n')
            .filter((line) => /^\s+- uses:|^\s+uses:/.test(line))
            .forEach((line) => expect(line).toMatch(/uses: [\w./-]+@[0-9a-f]{40}\b/))
          expect(workflow).toMatch(/^permissions:\n\s+contents: read$/m)
          expect(workflow).toContain('environment: production')
        })

        await test.step('CLI-DEPLOY-CI-006: GitLab jobs run on the pinned image, the removal needs no checkout and names the app', async () => {
          const written = await captureCliCommand('init', [project, '--ci-workflow', 'gitlab'])
          expect(written.exitCode).toBe(0)
          const workflow = await readFile(join(project, '.gitlab-ci.yml'), 'utf8')
          expect(workflow).toMatch(/ghcr\.io\/sovrium\/sovrium:\d+\.\d+\.\d+/)
          expect(workflow).not.toContain('sovrium.com/install')
          const removal = blocksOf(workflow, /^[a-z][a-z-]*:\s*$/).find((job) =>
            job.includes('--delete')
          )
          expect(removal).toContain('GIT_STRATEGY: none')
          expect(removal).toContain('--app')
        })

        await test.step('CLI-DEPLOY-CI-007: the GitLab deploy job runs in the environment and resource group production', async () => {
          const workflow = await readFile(join(project, '.gitlab-ci.yml'), 'utf8')
          const jobs = blocksOf(workflow, /^[a-z][a-z-]*:\s*$/)
          const deploy = jobs.find((job) => job.startsWith('deploy:'))
          expect(deploy).toMatch(/^ {2}environment:\n {4}name: production$/m)
          expect(deploy).toMatch(/^ {2}resource_group: production$/m)
          const others = jobs.filter((job) => !job.startsWith('deploy:'))
          expect(others.some((job) => /name: production$/m.test(job))).toBe(false)
        })
      } finally {
        await removeHome(home)
        await rm(project, { recursive: true, force: true })
      }
    }
  )
})
