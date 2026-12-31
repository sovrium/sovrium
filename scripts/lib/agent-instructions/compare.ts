/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** The committed copies against the rendered ones: read by the generator and by the drift check. */

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { GENERATED_DIRS } from './render'

export interface StaleCopy {
  readonly path: string
  readonly reason: string
}

/** One copy against its rendering; `undefined` stands for a file that is not there. PURE. */
export const compareCopy = (
  path: string,
  committed: string | undefined,
  rendered: string | undefined
): readonly StaleCopy[] => {
  if (committed === rendered) return []
  if (committed === undefined) return [{ path, reason: 'missing' }]
  if (rendered === undefined)
    return [{ path, reason: 'in a generated folder, but no source gives it' }]
  const left = committed.split('\n')
  const right = rendered.split('\n')
  const line = right.findIndex((text, index) => text !== left[index])
  return [
    {
      path,
      reason: `differs from its source at line ${(line === -1 ? right.length : line) + 1}`,
    },
  ]
}

/** Every committed copy that is missing, out of date, edited by hand, or an orphan. */
export const staleCopies = (
  root: string,
  rendered: ReadonlyMap<string, string>
): readonly StaleCopy[] => {
  const read = (path: string): string | undefined =>
    existsSync(join(root, path)) ? readFileSync(join(root, path), 'utf8') : undefined
  const orphans = GENERATED_DIRS.filter((dir) => existsSync(join(root, dir)))
    .flatMap((dir) => readdirSync(join(root, dir)).map((name) => `${dir}/${name}`))
    .filter((path) => !rendered.has(path))
  return [
    ...[...rendered].flatMap(([path, text]) => compareCopy(path, read(path), text)),
    ...orphans.flatMap((path) => compareCopy(path, read(path), undefined)),
  ]
}
