/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The notes every `sovrium init` road writes into a project: the portable
 * brief and its pointer, `.mcp.json` (`portable-notes.ts`), and the business
 * brief `PRODUCT.md` (`product-record.ts`), all add-only.
 */

import { basename, join } from 'node:path'
import { writePortableNotes } from './portable-notes'
import {
  configFileIn,
  embeddedManifestOf,
  rawConfigOf,
  writeProductRecord,
  type ProjectRoad,
} from './product-record'

/**
 * The name the brief opens with: the `--name` given, else the one the config
 * states as data, else the folder's. An `app.ts` is never run to learn it.
 */
const briefNameOf = async (
  targetDir: string,
  configFile: string | undefined,
  nameHint: string | undefined
): Promise<string> => {
  if (nameHint !== undefined && nameHint !== '') return nameHint
  const raw = configFile === undefined ? {} : await rawConfigOf(join(targetDir, configFile))
  return typeof raw['name'] === 'string' ? raw['name'] : basename(targetDir)
}

/**
 * Write the portable notes: `AGENTS.md` (with a template's tagline), the
 * `CLAUDE.md` that imports it, `.mcp.json`, and the business brief `PRODUCT.md`.
 */
export const writeProjectNotes = async (
  targetDir: string,
  road: ProjectRoad,
  nameHint: string | undefined
): Promise<readonly string[]> => {
  const configFile = await configFileIn(targetDir)
  const manifest =
    road.kind === 'scaffolded' && road.templateName !== undefined
      ? await embeddedManifestOf(road.templateName)
      : undefined
  const notes = await writePortableNotes(
    targetDir,
    await briefNameOf(targetDir, configFile, nameHint),
    {
      configFile: configFile ?? 'app.yaml',
      ...(manifest === undefined ? {} : { tagline: manifest.tagline }),
    }
  )
  return [...notes, ...(await writeProductRecord(targetDir, configFile, road))]
}
