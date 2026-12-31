/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * App discovery for the drift checks that read an app's config: the ONE
 * definition of "what is an app directory" that `check-brand-zone-drift.ts`
 * (the template apps) and `check-image-format-drift.ts` (the operator console)
 * share.
 *
 * One definition, because two checks that discovered independently would
 * eventually disagree about what an app is, and the one with the narrower notion
 * would pass by simply not looking.
 *
 * A ROOT that holds a config is read as ONE app (`src/admin/` holds `app.ts`);
 * otherwise its immediate children are (`src/templates/` is a parent of one app per
 * slug). That is decided by looking, not by a flag, so adding a root is adding
 * a path and nothing else. A child directory with no config is not an app and
 * is skipped silently: that is how `.sovrium/` data dirs and shared fixtures
 * stay out.
 */

import { existsSync } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { basename, join, relative, resolve } from 'node:path'

const ROOT = resolve(import.meta.dir, '..', '..', '..')

/** The config file names an app directory may carry, in precedence order. */
export const CONFIG_CANDIDATES: readonly string[] = ['app.ts', 'app.yaml', 'app.yml', 'app.json']

/**
 * One app directory as found on disk, before any parsing. `app` is the name
 * every message keys on; `dir` is where it actually sits.
 */
export interface DiscoveredApp {
  readonly app: string
  readonly dir: string
  readonly configPath?: string
}

/** Where an app's files sit, for a message. Falls back to `apps/<name>` for fixtures. */
export const appDirOf = (input: { readonly app: string; readonly dir?: string }): string =>
  input.dir ?? `apps/${input.app}`

/** Read one directory as a candidate app; `undefined` when it holds no config. */
const readAppDir = (dir: string, name: string): DiscoveredApp | undefined => {
  const candidate = CONFIG_CANDIDATES.find((file) => existsSync(join(dir, file)))
  if (candidate === undefined) return undefined
  return { app: name, dir: relative(ROOT, dir), configPath: relative(ROOT, join(dir, candidate)) }
}

/**
 * Enumerate every app under `roots` (repo-relative), sorted by name. A root
 * that is absent yields zero apps; the CALLER's floor is what stops a vanished
 * root from reading as a clean run.
 */
export const discoverApps = async (roots: readonly string[]): Promise<readonly DiscoveredApp[]> => {
  const found: DiscoveredApp[] = []
  for (const root of roots) {
    const rootFull = join(ROOT, root)
    const asApp = readAppDir(rootFull, basename(root))
    if (asApp !== undefined) {
      found.push(asApp)
      continue
    }
    const entries = await readdir(rootFull, { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const child = readAppDir(join(rootFull, entry.name), entry.name)
      if (child !== undefined) found.push(child)
    }
  }
  return found.sort((a, b) => a.app.localeCompare(b.app))
}
