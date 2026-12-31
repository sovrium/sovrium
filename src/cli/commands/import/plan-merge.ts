/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium import` — how a planned entry meets the config it is written into.
 * A name the config does not hold is added; a name it holds with exactly the
 * same content is a re-run of the same import and changes nothing; a name it
 * holds with other content is a clash, refused before anything is written.
 */

import { CliExit } from '@/cli/runtime/run-command'
import { canonicalJson } from '@/domain/kernel/format/canonical-json'
import type { PlanInput } from './plan'
import type { AddedInto } from '@/domain/models/app/tables/added-identity-service'
import type { ConfigEntry } from '@/domain/models/import/table-mapper-service'

type Json = Readonly<Record<string, unknown>>

/** The object entries of a root key of the config. */
export const listOf = (parsed: unknown, key: string): readonly Json[] => {
  const items = (parsed as Json | undefined)?.[key]
  return Array.isArray(items)
    ? items.filter((item): item is Json => typeof item === 'object' && item !== null)
    : []
}

/** The app the imported tables go in, with the ones the same run adds beside them. */
export const importedInto = (
  { parsed, stored }: Pick<PlanInput, 'parsed' | 'stored'>,
  alongside: readonly ConfigEntry[] = []
): AddedInto => ({
  app: canonicalJson(parsed),
  tables: listOf(parsed, 'tables'),
  stored: stored ?? { kind: 'none' },
  alongside,
})

/** An entry's content, its id aside: ids are renumbered, content is what a clash compares. */
export const withoutId = (entry: Json): string => {
  const { id: _id, ...rest } = entry
  return JSON.stringify(rest)
}

/**
 * Split planned entries into the ones to add and the ones the config already
 * holds unchanged; a name the config holds with OTHER content is a clash.
 */
export const partition = (
  planned: readonly ConfigEntry[],
  existing: readonly Json[],
  identity: (entry: Json) => string
): { readonly add: readonly ConfigEntry[]; readonly clashes: readonly string[] } => {
  const byName = new Map(existing.map((entry) => [String(entry['name']), entry] as const))
  return planned.reduce<{
    readonly add: readonly ConfigEntry[]
    readonly clashes: readonly string[]
  }>(
    (state, entry) => {
      const held = byName.get(String(entry['name']))
      if (held === undefined) return { ...state, add: [...state.add, entry] }
      return identity(held) === identity(entry)
        ? state
        : { ...state, clashes: [...state.clashes, String(entry['name'])] }
    },
    { add: [], clashes: [] }
  )
}

type ClashKind = 'table' | 'automation' | 'form' | 'bucket'

/** What the first line of a clash refusal opens with, whatever clashes. */
const CLASH_OPENING = 'Error: The config already has '

const prefixFor = (kind: ClashKind): string => (kind === 'automation' ? 'n8n-' : 'imported_')

/** The `--prefix` that lets a run stopped by a name already taken finish; nothing for another stop. */
export const clashPrefixOf = (error: unknown): string | undefined => {
  if (!(error instanceof CliExit) || error.stderr?.startsWith(CLASH_OPENING) !== true) {
    return undefined
  }
  return /e\.g\. --prefix (\S+?),/.exec(error.stderr)?.[1]
}

/** The way out of a taken name, by what clashes; `fromFile` when the table is named after its file. */
const wayOut = (kind: ClashKind, fromFile: boolean): string => {
  const never = `  An import never merges into or overwrites an existing ${kind}. `
  if (kind === 'bucket') return `${never}Rename the existing bucket first.`
  const last = `  e.g. --prefix ${prefixFor(kind)}, or rename the existing ${kind} first.`
  return fromFile
    ? `${never}A table takes the name of its file:\n` +
        `  rename the file and import it again, or import under new names with --prefix <p>,\n${last}`
    : `${never}Import under new names with --prefix <p>,\n${last}`
}

/**
 * Refuse the run when a planned entry clashes with one the config holds, in
 * words and, for `--json`, as `{ reason: 'name-taken', kind, names }`.
 */
export const refuseClashes = (
  kind: ClashKind,
  clashes: readonly string[],
  fromFile = false
): void => {
  if (clashes.length === 0) return
  const plural = clashes.length > 1
  throw new CliExit({
    code: 1,
    stderr:
      `${CLASH_OPENING}${plural ? `${kind}s` : `a ${kind}`} named ${clashes.map((name) => `"${name}"`).join(', ')}, ` +
      `so the import changed nothing.\n\n${wayOut(kind, fromFile)}`,
    refused: { reason: 'name-taken', kind, names: clashes },
  })
}
