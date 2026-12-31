/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium import --write` beside a TypeScript config, which is never edited:
 * one JSON sidecar per entry, and the import line to paste for each.
 */

import { dirname, join } from 'node:path'
import { formatPageSidecar } from '@/cli/commands/design-system/import-pages-write'
import type { ConfigAdditions } from './plan'

/** The root keys an import adds entries to. */
export const CONFIG_KEYS = [
  'tables',
  'forms',
  'connections',
  'env',
  'automations',
  'pages',
  'buckets',
] as const

/** One of them. */
export type ConfigKey = (typeof CONFIG_KEYS)[number]

const SIDECAR_FOLDERS: Readonly<Record<ConfigKey, readonly [string, string]>> = {
  tables: ['tables', 'table'],
  forms: ['forms', 'form'],
  automations: ['automations', 'automation'],
  connections: ['connections', 'connection'],
  env: ['env', 'env'],
  pages: ['pages', 'page'],
  buckets: ['buckets', 'bucket'],
}

/** `weekly-digest` → `weeklyDigest`: a binding a TypeScript import may use. */
const bindingOf = (name: string): string =>
  name.replace(/[-_]([a-z0-9])/g, (_match, next: string) => next.toUpperCase())

/** Write one sidecar per entry beside a TypeScript config. */
export const writeSidecars = async <A>(
  configPath: string,
  additions: ConfigAdditions,
  write: (path: string, content: string) => Promise<A>
) => {
  const root = dirname(configPath)
  const entries = CONFIG_KEYS.flatMap((key) =>
    additions[key].map((entry) => {
      const [folder, suffix] = SIDECAR_FOLDERS[key]
      const name = String(entry['name'] ?? entry['key'] ?? 'entry')
      const path = `${folder}/${name}.${suffix}.json`
      return { path, entry, line: `import ${bindingOf(name)} from './${path}'` }
    })
  )
  const outcomes = await Promise.all(
    entries.map(async (one) =>
      write(
        join(root, one.path),
        one.path.endsWith('.page.json')
          ? await formatPageSidecar(one.entry)
          : `${JSON.stringify(one.entry, undefined, 2)}\n`
      )
    )
  )
  return {
    sidecars: entries.map((one) => one.path),
    importLines: entries.map((one) => one.line),
    outcomes,
  }
}
