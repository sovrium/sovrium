/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { validateParsedConfig } from '@/cli/commands/validate'
import {
  DEFAULT_LOAD_SCALES,
  loadScales,
  workspaceApp,
  type WorkspaceOptions,
} from './load-workspace'

/**
 * Every app config a perf shape boots passes `sovrium validate`.
 *
 * WHY HERE. The perf specs run only under `bun run perf:check` or a dispatch of
 * `performance.yml`, and a shape that fails to boot is recorded as a `boot-error`
 * metric, not a red test (the rig is report-only). So a shape that still names a key
 * which left the schema would be refused at boot and the rig would say nothing: its
 * rows would simply be missing from the next measurement. This runs in the unit tier,
 * with no server: `validateParsedConfig` is `sovrium validate`'s own function, and it
 * runs the checks a boot runs.
 *
 * WHAT IT DOES NOT SEE. A config that validates and is refused only by a PostgreSQL
 * boot (the lookup-rollup cycle noted in `load-workspace.ts`), and a changed engine
 * DEFAULT that the harness relies on (whether sign-up is open). The second is why
 * `scripts/harness/load-app.test.ts` pins `allowSignUp: true`.
 */

const SHAPES_DIR = import.meta.dir

/**
 * The `workspaceApp` options the `load-*` shapes boot (`loadShape(…, options)`
 * and `load-dashboard`'s second boot), each alone and all together. A new
 * option belongs here the day it is added.
 */
const WORKSPACE_VARIANTS: readonly WorkspaceOptions[] = [
  {},
  { permissions: true },
  { writeAutomations: true },
  { realFields: true },
  { permissions: true, writeAutomations: true, realFields: true },
]

/**
 * The smallest number of plain app configs the shapes export today
 * (control, crm-readmodel, two big configs, portal-islands, raw-read,
 * children-list-windows, organizations and its app without the key, bucket-files). A
 * discovery that finds fewer has stopped finding them, and would otherwise
 * pass on an empty list.
 */
const MIN_EXPORTED_APPS = 10

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** An exported value that is an app config: a name and something an app declares. */
const isAppConfig = (value: unknown): value is Readonly<Record<string, unknown>> =>
  isRecord(value) &&
  typeof value['name'] === 'string' &&
  ['tables', 'pages', 'auth', 'automations'].some((key) => key in value)

const discoverExportedApps = async (): Promise<
  readonly { readonly label: string; readonly app: unknown }[]
> => {
  const files = readdirSync(SHAPES_DIR)
    .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'))
    .sort()
  const modules = await Promise.all(
    files.map(async (file) => ({
      file,
      exports: (await import(join(SHAPES_DIR, file))) as Record<string, unknown>,
    }))
  )
  return modules.flatMap(({ file, exports }) =>
    Object.entries(exports)
      .filter(([, value]) => isAppConfig(value))
      .map(([name, app]) => ({ label: `${file} ${name}`, app }))
  )
}

const problemsOf = async (app: unknown): Promise<readonly string[]> => {
  const outcome = await validateParsedConfig(app, new Map())
  return outcome.valid ? [] : outcome.errors.map(String)
}

describe('perf shape configs', () => {
  test('every exported app config passes `sovrium validate`', async () => {
    const apps = await discoverExportedApps()
    expect(apps.length).toBeGreaterThanOrEqual(MIN_EXPORTED_APPS)
    const refused = await Promise.all(
      apps.map(async ({ label, app }) => ({ label, problems: await problemsOf(app) }))
    )
    expect(refused.filter(({ problems }) => problems.length > 0)).toEqual([])
  })

  test('every workspace variant the load shapes boot passes `sovrium validate`', async () => {
    const refused = await Promise.all(
      WORKSPACE_VARIANTS.map(async (options) => ({
        options,
        problems: await problemsOf(workspaceApp(options)),
      }))
    )
    expect(refused.filter(({ problems }) => problems.length > 0)).toEqual([])
  })

  test('the check refuses a config the engine refuses (canary)', async () => {
    const app = workspaceApp({})
    const withRemovedKey = {
      ...app,
      tables: app.tables.map((table, index) =>
        index === 0 ? { ...table, aiAccess: true } : table
      ),
    }
    expect((await problemsOf(withRemovedKey)).length).toBeGreaterThan(0)
  })
})

describe('load shape sizes', () => {
  test('the environment names the sizes; else the shape its own; else the default', () => {
    expect(loadScales(undefined, '1000, 100000')).toEqual([1000, 100_000])
    expect(loadScales([1000, 10_000, 100_000], undefined)).toEqual([1000, 10_000, 100_000])
    expect(loadScales([1000, 10_000, 100_000], ' ')).toEqual([1000, 10_000, 100_000])
    expect(loadScales(undefined, 'not,a,size')).toEqual(DEFAULT_LOAD_SCALES)
  })
})
