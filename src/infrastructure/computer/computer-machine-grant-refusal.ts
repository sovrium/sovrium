/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Why this machine drops a folder the desktop app granted ([internal ref] D5): the
 * domain rule (`computerGrantRefusal`) over places resolved through their
 * links, read from this process's environment and home. And why a bound
 * folder may not be used NOW: a folder replaced by a link since it was granted
 * or bound is judged again by where it leads, at each use.
 */

import { realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { isDesktopEnv } from '@/domain/models/process-env/browser'
import {
  computerGrantRefusal,
  computerServerBindingRefusal,
} from '@/domain/models/process-env/computer'
import { parseDataDir } from '@/domain/models/process-env/data-dir'
import { parseProjectDirJail } from '@/domain/models/process-env/desktop'

/** A place resolved through its links, or as written when it is not there. */
const resolvedPlace = (place: string): string => {
  try {
    return realpathSync(place)
  } catch {
    return resolve(place)
  }
}

/** Why this machine drops a granted folder ([internal ref] D5), every place resolved through its links. */
export const machineGrantRefusal = (path: string): string | undefined => {
  const projectDir = parseProjectDirJail(process.env)
  return computerGrantRefusal(resolvedPlace(path), {
    home: resolvedPlace(homedir()),
    dataDir: resolvedPlace(parseDataDir(process.env)),
    projectDir: projectDir === undefined ? undefined : resolvedPlace(projectDir),
    platform: process.platform,
  })
}

/**
 * Why the folder whose root resolves to `root` (through its links, now) may not
 * be used, or `undefined`: the refusals that admitted its binding, asked again
 * of where it leads. Under the desktop app, those of a grant; on a server,
 * those of a folder variable. A granted folder later replaced by a link to the
 * home folder, the disk or the app's own data is refused, never followed.
 */
export const machineRootRefusal = (root: string): string | undefined =>
  isDesktopEnv(process.env)
    ? machineGrantRefusal(root)
    : computerServerBindingRefusal(root, resolvedPlace(parseDataDir(process.env)))
