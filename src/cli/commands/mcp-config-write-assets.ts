/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Which file an `assets` entry may name when a config tool writes it.
 *
 * An asset is a file actions read, so an entry added or changed from a tool
 * names an ordinary file of the project: none below a name starting with a dot,
 * and none in the data directory, judged by the file the path opens
 * (`heldWithin`). It is asked before anything reads that file. An entry the
 * config already holds, unchanged, is left to the person who wrote it, so an
 * edit elsewhere in the config is taken; a config written by hand is not judged
 * here.
 */

import { dirname } from 'node:path'
import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { heldWithin } from '@/infrastructure/filesystem/project-files'

/** The `assets` entries of a config, as written. */
const assetsIn = (parsed: unknown): readonly Readonly<Record<string, unknown>>[] => {
  const assets = isRecord(parsed) ? parsed['assets'] : undefined
  return Array.isArray(assets) ? assets.filter(isRecord) : []
}

/**
 * Why a candidate's assets may not be written; `undefined` when each one is an
 * ordinary file or was there before. `before` is `undefined` when the config on
 * disk does not load: every entry then counts as added.
 */
export const heldAssetRefusal = async (
  project: {
    readonly configPath: string
    readonly env: Readonly<Record<string, string | undefined>>
  },
  before: { readonly parsed: unknown } | undefined,
  candidate: { readonly parsed: unknown }
): Promise<string | undefined> => {
  const known = assetsIn(before?.parsed)
  const paths = assetsIn(candidate.parsed)
    .filter((entry) => !known.some((earlier) => Bun.deepEquals(earlier, entry)))
    .flatMap(({ path }) => (typeof path === 'string' ? [path] : []))
  const held = await Promise.all(
    paths.map((path) => heldWithin(dirname(project.configPath), path, project.env))
  )
  const at = held.findIndex((location) => location !== undefined)
  return at === -1
    ? undefined
    : `Refused: the asset ${paths[at]} is inside ${held[at]}, which this tool never writes and ` +
        `an asset declared from here never names. Copy the file to an ordinary folder of the ` +
        `project and declare that path.`
}
