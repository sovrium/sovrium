/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What an import changes in a YAML or JSON config: each new entry in the file
 * the layout gives it, named where the list of its key is written
 * (`config-parts-write.ts`), a `$ref` for each library connection, and the
 * files whose tables it adds to. Planned and judged here, written by
 * `write.ts`; a dry run plans it too, so both answer the same.
 */

import { refuse } from '@/cli/commands/app-prelude'
import { overlayOf, planAddedParts, type IncludeIn } from '@/cli/commands/config-parts-write'
import { indented, judgeConfig } from '@/cli/commands/library/add-config'
import { arrayOf, type Raw } from '@/domain/kernel/config-parsing/plain-object'
import { fragmentRefs, fragmentWrites, type PlannedFragment } from './write-library'
import { CONFIG_KEYS, type ConfigKey } from './write-sidecars'
import type { ConfigAdditions } from './plan'
import type { FileWrite } from '@/cli/commands/mcp-config-write-commit'

/** The items a key gains; `connections` mixes entries and library `$ref`s, by name. */
const itemsOf = (
  key: ConfigKey,
  additions: ConfigAdditions,
  { fragments, includeIn }: { readonly fragments: Refs; readonly includeIn: IncludeIn }
): readonly unknown[] => {
  if (key !== 'connections' || fragments.length === 0) return additions[key]
  const entries = additions[key].map((entry) => ({ name: String(entry['name'] ?? ''), entry }))
  const wired = fragments.map(({ name, path }) => ({ name, entry: includeIn(key, path) }))
  return [...entries, ...wired]
    .toSorted((left, right) => left.name.localeCompare(right.name))
    .map(({ entry }) => entry)
}

type Refs = ReturnType<typeof fragmentRefs>

/** The app with every addition at the end of its key's list. */
const withAdditions = (
  app: Raw,
  additions: ConfigAdditions,
  wiring: { readonly fragments: Refs; readonly includeIn: IncludeIn }
): Raw => ({
  ...app,
  ...Object.fromEntries(
    CONFIG_KEYS.map((key) => [key, itemsOf(key, additions, wiring)] as const)
      .filter(([, items]) => items.length > 0)
      .map(([key, items]) => [key, [...arrayOf(app[key]), ...items]])
  ),
})

/** What lands with the additions: the library fragments, and the files whose tables an import adds to. */
export interface ConfigParts {
  readonly fragments: readonly PlannedFragment[]
  readonly texts: ReadonlyMap<string, string>
}

/**
 * Every file a YAML or JSON config gains or changes, the library fragments
 * included, judged together before any lands; none when nothing changes.
 */
export const plannedConfigWrites = async (
  configPath: string,
  additions: ConfigAdditions,
  { fragments, texts }: ConfigParts
): Promise<readonly FileWrite[]> => {
  const refs = fragmentRefs(fragments)
  const library = await fragmentWrites(fragments)
  const isAdding = refs.length > 0 || CONFIG_KEYS.some((key) => additions[key].length > 0)
  if (!isAdding && texts.size === 0) return library
  const parts = await planAddedParts({
    configPath,
    edited: texts,
    add: (app, includeIn) => withAdditions(app, additions, { fragments: refs, includeIn }),
  })
  const writes = [...library, ...parts]
  const judged = await judgeConfig(configPath, overlayOf(writes))
  return judged.errors.length === 0
    ? writes
    : refuse(
        `Error: The patched config does not validate, so nothing was written.\n\n${indented(judged.errors)}`
      )
}
