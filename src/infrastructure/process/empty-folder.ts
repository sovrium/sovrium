/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A new, empty folder for a program to start in.
 *
 * A program may look for its own settings in the folder it starts in (Bun reads
 * a `bunfig.toml` and a `.env` there). One started for a project whose files
 * came from elsewhere is given the project's path and starts here instead, so
 * nothing the project holds decides how that program runs.
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** The folder, readable by its owner only, and how to remove it. */
export interface EmptyFolder {
  readonly path: string
  readonly remove: () => void
}

/** Make one; the caller removes it once the program it started has ended. */
export const makeEmptyFolder = (): EmptyFolder => {
  const path = mkdtempSync(join(tmpdir(), 'sovrium-run-'))
  return { path, remove: () => rmSync(path, { recursive: true, force: true }) }
}
