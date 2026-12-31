/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { IMPORT_SOURCES_DIR } from '../../scripts/drift/check-import-source-contract-drift'
import { buildZip } from './documents'

/**
 * A Baserow workspace export ZIP, for the specs that import one
 * (`sovrium import <export.zip> --from baserow`).
 *
 * Built at fixture time from the REAL export members pinned under
 * `scripts/baselines/import-sources/baserow/<version>/samples/export-zip-real/`
 * (captured from Baserow Cloud), so no binary sits in the contract tree and
 * the ZIP can never drift from the members the Import Source Contract gate
 * holds. Each pinned member carries a `.real` marker the export did not have
 * (`manifest.real.json`); it is dropped, so the archive's member names are the
 * ones Baserow wrote (`manifest.json`, `database__<uuid>_<sha256>.json`, …).
 *
 * @example
 * ```typescript
 * const zip = await writeBaserowExportZip(dir)
 * const report = await expectReport([zip, '--config', configPath], { cwd: dir })
 * ```
 */

/** The pinned folder the ZIP is built from. */
export const BASEROW_EXPORT_MEMBERS = 'baserow/2.4.1/samples/export-zip-real'

/** The archive member name Baserow wrote, from a pinned file name. */
export const exportMemberName = (pinned: string): string =>
  pinned.replace(/\.real(\.[a-z]+)$/, '$1')

/** The export ZIP's bytes. */
export const buildBaserowExportZip = async (
  root: string = resolve(import.meta.dir, '..', '..')
): Promise<Buffer> => {
  const folder = join(root, IMPORT_SOURCES_DIR, BASEROW_EXPORT_MEMBERS)
  const names = (await readdir(folder)).toSorted()
  if (!names.includes('manifest.real.json')) {
    throw new Error(`baserow-export: ${folder} holds no manifest.real.json`)
  }
  const members = await Promise.all(
    names.map(async (name) => [exportMemberName(name), await readFile(join(folder, name))] as const)
  )
  return buildZip(Object.fromEntries(members))
}

/** Write the export ZIP into `dir` (as `baserow-export.zip` by default) and return its path. */
export const writeBaserowExportZip = async (
  dir: string,
  name = 'baserow-export.zip'
): Promise<string> => {
  const path = join(dir, name)
  await writeFile(path, await buildBaserowExportZip())
  return path
}
