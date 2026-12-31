/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { LOOPBACK_OPT_IN, makeHome, removeHome, writeCredentials } from './fixtures/cloud-cli'
import { appVarsOf, cloudIntakeApp, seedApp, seedAppVar } from './fixtures/cloud-intake'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for `sovrium env`
 *
 * Source story: docs/user-stories/as-developer/cli/commands/env.md
 * Wire contract: src/domain/models/api/automations/cloud/app-env.ts
 * Stub cloud: specs/cli/commands/fixtures/cloud-intake.ts
 *
 * The host is the stub cloud: its `app_env` table and the three webhooks that
 * write, list and delete an app's variables, each scoped to the caller's own
 * app. Every assertion about a value reads the TABLE — the command itself must
 * never print one, so its output is only ever checked for names.
 */

const DEVELOPER = {
  name: 'Awa Diallo',
  email: 'awa.diallo@example.com',
  password: 'CedarHarbor42!',
} as const

const APP_SLUG = 'atelier-crm'

/** The CRM, declaring the variables it needs: two required, one with a default, one optional, and a platform name. */
const APP_YAML = [
  "name: '@atelier/crm'",
  'env:',
  '  - key: BREVO_API_KEY',
  '    description: Sends the invoice reminders',
  '  - key: HELLOASSO_CLIENT_ID',
  '  - key: HELLOASSO_RETURN_URL',
  '    default: https://atelier-crm.example/merci',
  '  - key: ANALYTICS_SITE_ID',
  '    required: false',
  '  - key: BASE_URL',
  '    required: false',
  'tables:',
  '  - id: 1',
  '    name: clients',
  '    fields:',
  '      - id: 1',
  '        name: name',
  '        type: single-line-text',
  '',
].join('\n')

const BREVO = 'xkeysib-prod-7731'
const HELLOASSO = 'ha-prod-2290'

interface Workspace {
  readonly project: string
  readonly secrets: string
  readonly home: string
  readonly config: string
  /** Write a variables file outside the project and return its path. */
  readonly envFile: (lines: readonly string[], name?: string) => Promise<string>
  readonly cleanup: () => Promise<void>
}

/** A project, a directory for variable files kept outside it, and a throwaway home. */
const makeWorkspace = async (): Promise<Workspace> => {
  const project = await mkdtemp(join(tmpdir(), 'sovrium-env-project-'))
  await writeFile(join(project, 'app.yaml'), APP_YAML)
  const secrets = await mkdtemp(join(tmpdir(), 'sovrium-env-secrets-'))
  const home = await makeHome()
  return {
    project,
    secrets,
    home,
    config: join(project, 'app.yaml'),
    envFile: async (lines, name = 'production.env') => {
      const path = join(secrets, name)
      await writeFile(path, `${lines.join('\n')}\n`)
      return path
    },
    cleanup: async () => {
      await removeHome(home)
      await rm(project, { recursive: true, force: true })
      await rm(secrets, { recursive: true, force: true })
    },
  }
}

/** Sign the developer up, store their key as this machine's sign-in, and give them the CRM app. */
const signedInWithApp = async (
  page: Page,
  signUp: (user: typeof DEVELOPER) => Promise<{ readonly user: { readonly id: string } }>,
  executeQuery: ExecuteQueryFn,
  home: string
): Promise<{ readonly host: string; readonly appId: string; readonly userId: string }> => {
  await page.goto('/')
  const host = new URL(page.url()).origin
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
  const appId = await seedApp(executeQuery, { slug: APP_SLUG, ownerId: user.id, url: host })
  return { host, appId, userId: user.id }
}

const envEnv = (home: string): Record<string, string> => ({ HOME: home, ...LOOPBACK_OPT_IN })

const runEnv = (workspace: Workspace, args: readonly string[]) =>
  captureCliCommand('env', [...args], { env: envEnv(workspace.home), timeout: 60_000 })

const outputOf = (run: { readonly stdout: string; readonly stderr: string }): string =>
  `${run.stdout}${run.stderr}`

/** The line of `output` that names `name`, or an empty string. */
const lineNaming = (output: string, name: string): string =>
  output.split('\n').find((line) => line.includes(name)) ?? ''

const isSecret = (secret: boolean | number): boolean => secret === true || secret === 1

test.describe('US-CLI-COMMANDS-ENV: sovrium env sets, lists and removes a hosted app’s variables, names only', () => {
  test(
    'CLI-ENV-001: sovrium env push <file> --yes sets the variables the config declares on the app, as secrets, printing names and never a value',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: the developer's CRM app holds no variable, and a file of the two
      // it requires sits outside the project
      await startServerWithSchema(cloudIntakeApp())
      const workspace = await makeWorkspace()
      try {
        const { appId } = await signedInWithApp(page, signUp, executeQuery, workspace.home)
        const file = await workspace.envFile([
          '# production values, never committed',
          `BREVO_API_KEY=${BREVO}`,
          `HELLOASSO_CLIENT_ID=${HELLOASSO}`,
        ])

        // WHEN: they push it
        const result = await runEnv(workspace, ['push', file, workspace.config, '--yes'])

        // THEN: both are stored on the app, as secrets
        expect(result.exitCode).toBe(0)
        const stored = await appVarsOf(executeQuery, appId)
        expect(stored.map((row) => [row.name, row.secret_value, isSecret(row.secret)])).toEqual([
          ['BREVO_API_KEY', BREVO, true],
          ['HELLOASSO_CLIENT_ID', HELLOASSO, true],
        ])

        // AND: the output names each one as added — and holds no value
        const output = outputOf(result)
        expect(lineNaming(output, 'BREVO_API_KEY')).toMatch(/added/)
        expect(lineNaming(output, 'HELLOASSO_CLIENT_ID')).toMatch(/added/)
        expect(output).not.toContain(BREVO)
        expect(output).not.toContain(HELLOASSO)
      } finally {
        await workspace.cleanup()
      }
    }
  )

  test(
    'CLI-ENV-002: a push leaves a variable already set unchanged and says so, and --overwrite replaces it',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: the app already holds a Brevo key, and a file with a rotated one
      await startServerWithSchema(cloudIntakeApp())
      const workspace = await makeWorkspace()
      try {
        const { appId } = await signedInWithApp(page, signUp, executeQuery, workspace.home)
        await seedAppVar(executeQuery, { appId, name: 'BREVO_API_KEY', value: BREVO })
        const rotated = 'xkeysib-prod-9904'
        const file = await workspace.envFile([`BREVO_API_KEY=${rotated}`])

        // WHEN: they push it without --overwrite
        const added = await runEnv(workspace, ['push', file, workspace.config, '--yes'])

        // THEN: the stored key is the old one, and the output says how to replace it
        expect(added.exitCode).toBe(0)
        expect((await appVarsOf(executeQuery, appId))[0]?.secret_value).toBe(BREVO)
        expect(lineNaming(outputOf(added), 'BREVO_API_KEY')).toMatch(/unchanged/)
        expect(outputOf(added)).toContain('--overwrite')

        // WHEN: they push it again with --overwrite
        const replaced = await runEnv(workspace, [
          'push',
          file,
          workspace.config,
          '--overwrite',
          '--yes',
        ])

        // THEN: the rotated key is stored, and the output names it as replaced
        expect(replaced.exitCode).toBe(0)
        expect((await appVarsOf(executeQuery, appId))[0]?.secret_value).toBe(rotated)
        expect(lineNaming(outputOf(replaced), 'BREVO_API_KEY')).toMatch(/replaced/)
        expect(outputOf(replaced)).not.toContain(rotated)
      } finally {
        await workspace.cleanup()
      }
    }
  )

  test(
    'CLI-ENV-003: --plain <NAME> sends that variable as a plain value and the others as secrets',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a file holding a public analytics id beside the Brevo key
      await startServerWithSchema(cloudIntakeApp())
      const workspace = await makeWorkspace()
      try {
        const { appId } = await signedInWithApp(page, signUp, executeQuery, workspace.home)
        const file = await workspace.envFile([
          `BREVO_API_KEY=${BREVO}`,
          'ANALYTICS_SITE_ID=atelier-crm-prod',
        ])

        // WHEN: they push it, marking the analytics id plain
        const result = await runEnv(workspace, [
          'push',
          file,
          workspace.config,
          '--plain',
          'ANALYTICS_SITE_ID',
          '--yes',
        ])

        // THEN: the analytics id is stored plain, the key as a secret
        expect(result.exitCode).toBe(0)
        expect(
          (await appVarsOf(executeQuery, appId)).map((row) => ({
            name: row.name,
            value: row.value,
            secret: isSecret(row.secret),
          }))
        ).toEqual([
          { name: 'ANALYTICS_SITE_ID', value: 'atelier-crm-prod', secret: false },
          { name: 'BREVO_API_KEY', value: '', secret: true },
        ])
      } finally {
        await workspace.cleanup()
      }
    }
  )

  test(
    'CLI-ENV-004: a push drops the names the platform sets with a note, ignores and lists the names the config does not declare, and sends neither',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a file copied from a laptop's .env: the Brevo key, the platform's
      // own address and port, and a key from a tool the app no longer uses
      await startServerWithSchema(cloudIntakeApp())
      const workspace = await makeWorkspace()
      try {
        const { appId } = await signedInWithApp(page, signUp, executeQuery, workspace.home)
        const file = await workspace.envFile([
          `BREVO_API_KEY=${BREVO}`,
          'BASE_URL=http://localhost:3000',
          'PORT=3000',
          'LEGACY_MAILCHIMP_KEY=mc-old-1',
        ])

        // WHEN: they push it
        const result = await runEnv(workspace, ['push', file, workspace.config, '--yes'])

        // THEN: only the Brevo key reached the app
        expect(result.exitCode).toBe(0)
        expect((await appVarsOf(executeQuery, appId)).map((row) => row.name)).toEqual([
          'BREVO_API_KEY',
        ])

        // AND: the platform names are named as skipped, even the one the config
        // declares, and the undeclared one as ignored
        const output = outputOf(result)
        expect(lineNaming(output, 'BASE_URL')).toMatch(/platform/)
        expect(lineNaming(output, 'PORT')).toMatch(/platform/)
        expect(lineNaming(output, 'LEGACY_MAILCHIMP_KEY')).toMatch(/not declared|ignored/)
        expect(output).not.toContain('mc-old-1')
      } finally {
        await workspace.cleanup()
      }
    }
  )

  test(
    'CLI-ENV-005: a value that would reach the app altered is refused before anything is sent, naming the variable and not the value',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a file whose HelloAsso id was pasted with a trailing blank and
      // whose Brevo key was wrapped in quotes
      await startServerWithSchema(cloudIntakeApp())
      const workspace = await makeWorkspace()
      try {
        const { appId } = await signedInWithApp(page, signUp, executeQuery, workspace.home)
        const file = await workspace.envFile([
          `BREVO_API_KEY="${BREVO}"`,
          `HELLOASSO_CLIENT_ID=${HELLOASSO} `,
        ])

        // WHEN: they push it
        const result = await runEnv(workspace, ['push', file, workspace.config, '--yes'])

        // THEN: the whole push is refused, naming both variables and why
        expect(result.exitCode).toBe(1)
        const output = outputOf(result)
        expect(lineNaming(output, 'BREVO_API_KEY')).toMatch(/quote/)
        expect(lineNaming(output, 'HELLOASSO_CLIENT_ID')).toMatch(/blank/)
        expect(output).not.toContain(BREVO)
        expect(output).not.toContain(HELLOASSO)

        // AND: nothing reached the app — not even the variables around them
        expect(await appVarsOf(executeQuery, appId)).toEqual([])
      } finally {
        await workspace.cleanup()
      }
    }
  )

  test(
    'CLI-ENV-006: without a terminal, a push is refused unless --yes is given, and nothing is sent',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a CI job about to push the production variables
      await startServerWithSchema(cloudIntakeApp())
      const workspace = await makeWorkspace()
      try {
        const { appId } = await signedInWithApp(page, signUp, executeQuery, workspace.home)
        const file = await workspace.envFile([`BREVO_API_KEY=${BREVO}`])

        // WHEN: it pushes without --yes
        const refused = await runEnv(workspace, ['push', file, workspace.config])

        // THEN: it is refused, naming --yes, and the app holds nothing
        expect(refused.exitCode).toBe(1)
        expect(outputOf(refused)).toContain('--yes')
        expect(await appVarsOf(executeQuery, appId)).toEqual([])

        // CONTROL: the same push with --yes goes through
        const accepted = await runEnv(workspace, ['push', file, workspace.config, '--yes'])
        expect(accepted.exitCode).toBe(0)
        expect((await appVarsOf(executeQuery, appId)).map((row) => row.name)).toEqual([
          'BREVO_API_KEY',
        ])
      } finally {
        await workspace.cleanup()
      }
    }
  )

  test(
    "CLI-ENV-007: --redeploy queues a new deployment of the app's live bundle, with nothing uploaded",
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: the CRM app is live on deployment 1, its bundle already uploaded
      await startServerWithSchema(cloudIntakeApp())
      const workspace = await makeWorkspace()
      try {
        const { appId, userId } = await signedInWithApp(page, signUp, executeQuery, workspace.home)
        const { rows } = await executeQuery(
          "INSERT INTO deployments (app, status, url, object_key, sha256, config_hash, engine_version, idempotency_key, manifest, created_by) VALUES ($1, 'live', $2, $3, $4, $4, '0.36.0', $5, $6, $7) RETURNING id",
          [
            APP_SLUG,
            'https://atelier-crm.cloud.sovrium.com',
            'deployments/atelier-crm/2026-10-09.tar.gz',
            'a3f1c2d4e5b6978877665544332211009988776655443322110099aabbccddee',
            '5d41402abc4b2a76b9719d911017c592ab8f3c21e5f4d2a1b0c9e8d7f6a5b4c3',
            '{"format":"sovrium-bundle"}',
            userId,
          ]
        )
        const live = String((rows[0] as { readonly id: number | string }).id)
        await executeQuery('UPDATE apps SET live_deployment = $1 WHERE id = $2', [live, appId])
        const uploadsBefore = (
          await executeQuery('SELECT key FROM system.file_storage_metadata WHERE bucket = $1', [
            'deployments',
          ])
        ).rows.length
        const file = await workspace.envFile([`HELLOASSO_CLIENT_ID=${HELLOASSO}`])

        // WHEN: the developer pushes a variable and asks for a redeploy
        const result = await runEnv(workspace, [
          'push',
          file,
          workspace.config,
          '--redeploy',
          '--yes',
        ])

        // THEN: a new deployment of the live one's bundle is queued
        expect(result.exitCode).toBe(0)
        const { rows: deployments } = await executeQuery(
          'SELECT id, status, object_key, rollback_of FROM deployments ORDER BY id'
        )
        expect(deployments).toHaveLength(2)
        const redeploy = deployments[1] as {
          readonly id: number | string
          readonly status: string
          readonly object_key: string
          readonly rollback_of: string
        }
        expect(redeploy.status).toBe('queued')
        expect(redeploy.object_key).toBe('deployments/atelier-crm/2026-10-09.tar.gz')
        expect(String(redeploy.rollback_of)).toBe(live)
        expect(outputOf(result)).toContain(String(redeploy.id))

        // AND: nothing was uploaded for it
        const uploadsAfter = await executeQuery(
          'SELECT key FROM system.file_storage_metadata WHERE bucket = $1',
          ['deployments']
        )
        expect(uploadsAfter.rows).toHaveLength(uploadsBefore)
      } finally {
        await workspace.cleanup()
      }
    }
  )

  test(
    'CLI-ENV-008: sovrium env list prints each variable name, kind and source, then the required names that are missing, and never a value',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: the app holds the Brevo key (secret) and the analytics id (plain),
      // and lacks the HelloAsso id the config requires
      await startServerWithSchema(cloudIntakeApp())
      const workspace = await makeWorkspace()
      try {
        const { appId } = await signedInWithApp(page, signUp, executeQuery, workspace.home)
        await seedAppVar(executeQuery, { appId, name: 'BREVO_API_KEY', value: BREVO })
        await seedAppVar(executeQuery, {
          appId,
          name: 'ANALYTICS_SITE_ID',
          value: 'atelier-crm-prod',
          secret: false,
        })

        // WHEN: they list the app's variables
        const listed = await runEnv(workspace, ['list', workspace.config])

        // THEN: each set variable shows its kind and source; the platform name
        // the config declares shows as the platform's; the required one missing
        // is named as missing — and no value appears, the plain one included
        expect(listed.exitCode).toBe(0)
        const output = outputOf(listed)
        expect(lineNaming(output, 'BREVO_API_KEY')).toMatch(/secret.*set|set.*secret/)
        expect(lineNaming(output, 'ANALYTICS_SITE_ID')).toMatch(/plain.*set|set.*plain/)
        expect(lineNaming(output, 'BASE_URL')).toMatch(/platform/)
        expect(lineNaming(output, 'HELLOASSO_CLIENT_ID')).toMatch(/missing/)
        expect(output).not.toContain(BREVO)
        expect(output).not.toContain('atelier-crm-prod')

        // WHEN: a script asks for JSON
        const json = await runEnv(workspace, ['list', workspace.config, '--json'])

        // THEN: the same, as JSON, still without a value
        expect(json.exitCode).toBe(0)
        expect(json.stdout).not.toContain(BREVO)
        const parsed = JSON.parse(json.stdout) as {
          readonly vars: ReadonlyArray<{ readonly name: string; readonly kind?: string }>
          readonly missing: readonly string[]
        }
        expect(parsed.missing).toEqual(['HELLOASSO_CLIENT_ID'])
        expect(parsed.vars).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ name: 'BREVO_API_KEY', kind: 'secret' }),
            expect.objectContaining({ name: 'ANALYTICS_SITE_ID', kind: 'plain' }),
          ])
        )
      } finally {
        await workspace.cleanup()
      }
    }
  )

  test(
    'CLI-ENV-009: sovrium env unset removes a variable with --yes, and warns when the config still requires it',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: the app holds the Brevo key the config requires and an analytics
      // id it does not
      await startServerWithSchema(cloudIntakeApp())
      const workspace = await makeWorkspace()
      try {
        const { appId } = await signedInWithApp(page, signUp, executeQuery, workspace.home)
        await seedAppVar(executeQuery, { appId, name: 'BREVO_API_KEY', value: BREVO })
        await seedAppVar(executeQuery, {
          appId,
          name: 'ANALYTICS_SITE_ID',
          value: 'atelier-crm-prod',
          secret: false,
        })

        // WHEN: they remove the analytics id
        const optional = await runEnv(workspace, [
          'unset',
          'ANALYTICS_SITE_ID',
          workspace.config,
          '--yes',
        ])

        // THEN: it is gone, with no warning — the config does not require it
        expect(optional.exitCode).toBe(0)
        expect((await appVarsOf(executeQuery, appId)).map((row) => row.name)).toEqual([
          'BREVO_API_KEY',
        ])
        expect(outputOf(optional)).not.toMatch(/still requires|required/i)

        // WHEN: they remove the Brevo key
        const required = await runEnv(workspace, [
          'unset',
          'BREVO_API_KEY',
          workspace.config,
          '--yes',
        ])

        // THEN: it is gone, and the command warns the next deployment will lack it
        expect(required.exitCode).toBe(0)
        expect(await appVarsOf(executeQuery, appId)).toEqual([])
        expect(lineNaming(outputOf(required), 'BREVO_API_KEY')).toMatch(/requir/i)
      } finally {
        await workspace.cleanup()
      }
    }
  )

  test(
    'CLI-ENV-010: no command reads a file it was not given: push with no file is refused, and a .env in the project is never read',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: a project holding a .env and a .env.production full of values
      await startServerWithSchema(cloudIntakeApp())
      const workspace = await makeWorkspace()
      try {
        const { appId } = await signedInWithApp(page, signUp, executeQuery, workspace.home)
        await mkdir(join(workspace.project, 'public'), { recursive: true })
        await writeFile(join(workspace.project, '.env'), `BREVO_API_KEY=${BREVO}\n`)
        await writeFile(
          join(workspace.project, '.env.production'),
          `HELLOASSO_CLIENT_ID=${HELLOASSO}\n`
        )

        // WHEN: they push without naming a file
        const result = await runEnv(workspace, ['push', '--yes'])

        // THEN: it is refused, asking for the file — nothing was read or sent
        expect(result.exitCode).toBe(1)
        expect(outputOf(result)).toMatch(/file/i)
        expect(outputOf(result)).not.toContain(BREVO)
        expect(await appVarsOf(executeQuery, appId)).toEqual([])

        // WHEN: they list from inside the project
        const listed = await captureCliCommand('env', ['list', workspace.config], {
          env: envEnv(workspace.home),
          cwd: workspace.project,
          timeout: 60_000,
        })

        // THEN: the project's files did not count as set — both are missing
        expect(listed.exitCode).toBe(0)
        expect(lineNaming(outputOf(listed), 'BREVO_API_KEY')).toMatch(/missing/)
        expect(lineNaming(outputOf(listed), 'HELLOASSO_CLIENT_ID')).toMatch(/missing/)
      } finally {
        await workspace.cleanup()
      }
    }
  )

  test(
    'CLI-ENV-011: --app=<slug> sets the variables on that app, and a bare --app is refused instead of falling back to the config name',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      // GIVEN: the developer's CRM app, which the config name gives, and their
      // shop app, which only --app can name
      await startServerWithSchema(cloudIntakeApp())
      const workspace = await makeWorkspace()
      try {
        const { appId, userId, host } = await signedInWithApp(
          page,
          signUp,
          executeQuery,
          workspace.home
        )
        const shopId = await seedApp(executeQuery, {
          slug: 'atelier-shop',
          ownerId: userId,
          url: host,
        })
        const file = await workspace.envFile([`BREVO_API_KEY=${BREVO}`])

        // WHEN: they push naming the shop as --app=atelier-shop
        const joined = await runEnv(workspace, [
          'push',
          file,
          workspace.config,
          '--yes',
          '--app=atelier-shop',
        ])

        // THEN: the variable lands on the shop, and the CRM holds none
        expect(joined.exitCode).toBe(0)
        expect((await appVarsOf(executeQuery, shopId)).map((row) => row.name)).toEqual([
          'BREVO_API_KEY',
        ])
        expect(await appVarsOf(executeQuery, appId)).toEqual([])

        // WHEN: they write --app and give it no slug
        const bare = await runEnv(workspace, ['push', file, workspace.config, '--yes', '--app'])

        // THEN: it is refused naming --app, and the CRM still holds nothing
        expect(bare.exitCode).toBe(1)
        expect(outputOf(bare)).toContain('--app')
        expect(await appVarsOf(executeQuery, appId)).toEqual([])
      } finally {
        await workspace.cleanup()
      }
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ============================================================================

  test(
    'CLI-ENV-012: sovrium env declared --json lists, with no sign-in and no network, each declared variable by name and the service it serves, the platform names left out, never a value or a default',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the CRM's project on a computer with no Sovrium sign-in, as the desktop app runs it
      const workspace = await makeWorkspace()
      try {
        // WHEN: the desktop app asks which variables the app declares, from the project's folder
        const declared = await captureCliCommand('env', ['declared', '--json'], {
          env: { HOME: workspace.home },
          cwd: workspace.project,
          timeout: 60_000,
        })

        // THEN: it answers without signing in, one entry per declared name, in declaration order
        expect(declared.exitCode).toBe(0)
        const entries = JSON.parse(declared.stdout) as ReadonlyArray<{
          readonly name: string
          readonly service: string
        }>
        expect(entries.map((entry) => entry.name)).toEqual([
          'BREVO_API_KEY',
          'HELLOASSO_CLIENT_ID',
          'HELLOASSO_RETURN_URL',
          'ANALYTICS_SITE_ID',
        ])
        // AND: each names the service it serves: the declaration's description, else its name made readable
        const service = (name: string): string =>
          entries.find((entry) => entry.name === name)?.service ?? ''
        expect(service('BREVO_API_KEY')).toBe('Sends the invoice reminders')
        expect(service('HELLOASSO_CLIENT_ID')).toBe('Helloasso client id')
        // AND: the name the platform sets itself is left out
        expect(declared.stdout).not.toContain('BASE_URL')
        // AND: no value and no default is printed
        expect(`${declared.stdout}${declared.stderr}`).not.toContain(
          'https://atelier-crm.example/merci'
        )
      } finally {
        await workspace.cleanup()
      }
    }
  )

  test(
    'CLI-ENV-REGRESSION: a developer pushes, lists, overwrites, redeploys and unsets their app variables, and every refusal holds',
    { tag: ['@regression', '@domain:cli'] },
    async ({ page, startServerWithSchema, signUp, executeQuery }) => {
      await startServerWithSchema(cloudIntakeApp())
      const workspace = await makeWorkspace()
      try {
        const { appId, userId, host } = await signedInWithApp(
          page,
          signUp,
          executeQuery,
          workspace.home
        )

        await test.step('CLI-ENV-012: List the declared variables locally, names and services only', async () => {
          const declared = await captureCliCommand('env', ['declared', '--json'], {
            env: { HOME: workspace.home },
            cwd: workspace.project,
            timeout: 60_000,
          })
          expect(declared.exitCode).toBe(0)
          const entries = JSON.parse(declared.stdout) as ReadonlyArray<{ readonly name: string }>
          expect(entries.map((entry) => entry.name)).toEqual([
            'BREVO_API_KEY',
            'HELLOASSO_CLIENT_ID',
            'HELLOASSO_RETURN_URL',
            'ANALYTICS_SITE_ID',
          ])
          expect(declared.stdout).not.toContain('BASE_URL')
          expect(declared.stdout).not.toContain('https://atelier-crm.example/merci')
        })

        await test.step('CLI-ENV-010: Refuse a push that names no file', async () => {
          await writeFile(join(workspace.project, '.env'), `BREVO_API_KEY=${BREVO}\n`)
          const result = await runEnv(workspace, ['push', '--yes'])
          expect(result.exitCode).toBe(1)
          expect(await appVarsOf(executeQuery, appId)).toEqual([])
        })

        await test.step('CLI-ENV-006: Refuse a push without --yes when there is no terminal', async () => {
          const file = await workspace.envFile([`BREVO_API_KEY=${BREVO}`])
          const refused = await runEnv(workspace, ['push', file, workspace.config])
          expect(refused.exitCode).toBe(1)
          expect(outputOf(refused)).toContain('--yes')
          expect(await appVarsOf(executeQuery, appId)).toEqual([])
        })

        await test.step('CLI-ENV-005: Refuse a value that would reach the app altered', async () => {
          const file = await workspace.envFile([`BREVO_API_KEY="${BREVO}"`], 'quoted.env')
          const refused = await runEnv(workspace, ['push', file, workspace.config, '--yes'])
          expect(refused.exitCode).toBe(1)
          expect(outputOf(refused)).not.toContain(BREVO)
          expect(await appVarsOf(executeQuery, appId)).toEqual([])
        })

        await test.step('CLI-ENV-001 + CLI-ENV-003 + CLI-ENV-004: Push the declared variables, one plain, dropping the rest', async () => {
          const file = await workspace.envFile([
            `BREVO_API_KEY=${BREVO}`,
            'ANALYTICS_SITE_ID=atelier-crm-prod',
            'PORT=3000',
            'LEGACY_MAILCHIMP_KEY=mc-old-1',
          ])
          const result = await runEnv(workspace, [
            'push',
            file,
            workspace.config,
            '--plain',
            'ANALYTICS_SITE_ID',
            '--yes',
          ])
          expect(result.exitCode).toBe(0)
          expect(
            (await appVarsOf(executeQuery, appId)).map((row) => [row.name, isSecret(row.secret)])
          ).toEqual([
            ['ANALYTICS_SITE_ID', false],
            ['BREVO_API_KEY', true],
          ])
          expect(lineNaming(outputOf(result), 'PORT')).toMatch(/platform/)
          expect(outputOf(result)).not.toContain(BREVO)
        })

        await test.step('CLI-ENV-008: List names, kinds and the missing required names', async () => {
          const listed = await runEnv(workspace, ['list', workspace.config])
          expect(listed.exitCode).toBe(0)
          expect(lineNaming(outputOf(listed), 'HELLOASSO_CLIENT_ID')).toMatch(/missing/)
          expect(outputOf(listed)).not.toContain(BREVO)
        })

        await test.step('CLI-ENV-002: Leave a set variable unchanged, then replace it with --overwrite', async () => {
          const file = await workspace.envFile(['BREVO_API_KEY=xkeysib-prod-9904'], 'rotated.env')
          const kept = await runEnv(workspace, ['push', file, workspace.config, '--yes'])
          expect(lineNaming(outputOf(kept), 'BREVO_API_KEY')).toMatch(/unchanged/)
          const replaced = await runEnv(workspace, [
            'push',
            file,
            workspace.config,
            '--overwrite',
            '--yes',
          ])
          expect(replaced.exitCode).toBe(0)
          expect(
            (await appVarsOf(executeQuery, appId)).find((row) => row.name === 'BREVO_API_KEY')
              ?.secret_value
          ).toBe('xkeysib-prod-9904')
        })

        await test.step('CLI-ENV-007: Redeploy the live bundle with --redeploy', async () => {
          const { rows } = await executeQuery(
            "INSERT INTO deployments (app, status, url, object_key, sha256, config_hash, engine_version, idempotency_key, manifest, created_by) VALUES ($1, 'live', $2, $3, $4, $4, '0.36.0', $5, $6, $7) RETURNING id",
            [
              APP_SLUG,
              'https://atelier-crm.cloud.sovrium.com',
              'deployments/atelier-crm/2026-10-09.tar.gz',
              'a3f1c2d4e5b6978877665544332211009988776655443322110099aabbccddee',
              '5d41402abc4b2a76b9719d911017c592ab8f3c21e5f4d2a1b0c9e8d7f6a5b4c3',
              '{"format":"sovrium-bundle"}',
              userId,
            ]
          )
          const live = String((rows[0] as { readonly id: number | string }).id)
          await executeQuery('UPDATE apps SET live_deployment = $1 WHERE id = $2', [live, appId])
          const file = await workspace.envFile(
            [`HELLOASSO_CLIENT_ID=${HELLOASSO}`],
            'helloasso.env'
          )
          const result = await runEnv(workspace, [
            'push',
            file,
            workspace.config,
            '--redeploy',
            '--yes',
          ])
          expect(result.exitCode).toBe(0)
          const { rows: deployments } = await executeQuery(
            'SELECT rollback_of FROM deployments ORDER BY id'
          )
          expect(deployments).toHaveLength(2)
          expect(String((deployments[1] as { readonly rollback_of: string }).rollback_of)).toBe(
            live
          )
        })

        await test.step('CLI-ENV-009: Unset a variable and warn when the config still requires it', async () => {
          const result = await runEnv(workspace, [
            'unset',
            'BREVO_API_KEY',
            workspace.config,
            '--yes',
          ])
          expect(result.exitCode).toBe(0)
          expect((await appVarsOf(executeQuery, appId)).map((row) => row.name)).not.toContain(
            'BREVO_API_KEY'
          )
          expect(lineNaming(outputOf(result), 'BREVO_API_KEY')).toMatch(/requir/i)
        })

        await test.step('CLI-ENV-011: Name another app with --app=<slug>, and refuse a bare --app', async () => {
          const shopId = await seedApp(executeQuery, {
            slug: 'atelier-shop',
            ownerId: userId,
            url: host,
          })
          const file = await workspace.envFile([`BREVO_API_KEY=${BREVO}`], 'shop.env')
          const joined = await runEnv(workspace, [
            'push',
            file,
            workspace.config,
            '--yes',
            '--app=atelier-shop',
          ])
          expect(joined.exitCode).toBe(0)
          expect((await appVarsOf(executeQuery, shopId)).map((row) => row.name)).toEqual([
            'BREVO_API_KEY',
          ])
          const crmBefore = await appVarsOf(executeQuery, appId)
          const bare = await runEnv(workspace, ['push', file, workspace.config, '--yes', '--app'])
          expect(bare.exitCode).toBe(1)
          expect(outputOf(bare)).toContain('--app')
          expect(await appVarsOf(executeQuery, appId)).toEqual(crmBefore)
        })
      } finally {
        await workspace.cleanup()
      }
    }
  )
})
