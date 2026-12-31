/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The file a config write or read really opens.
 *
 * One file can be named several ways: through a folder link, or in other
 * letter case on a volume that ignores it (macOS and Windows by default, a
 * Linux folder set so). Every bound of `mcp-config-write.ts` judges the file,
 * so the name a caller chose is resolved here, once, to where it lands, and a
 * candidate stands in for that file however the config graph spells it.
 */

import { lstatSync } from 'node:fs'
import { dirname } from 'node:path'
import { namesComparedAt } from '@/infrastructure/filesystem/name-comparison'
import type { ConfigGraphOverlay } from '@/infrastructure/config'

const identityOf = (path: string) => {
  try {
    return lstatSync(path, { throwIfNoEntry: false })
  } catch {
    return undefined
  }
}

/**
 * Whether two landing paths are one file. Files that exist are compared by
 * device and inode; a file with several hard links is one name of several, and
 * replacing it leaves the others alone, so there the names must match too.
 * Files that do not exist yet are compared by name, as the volume would.
 */
export const isSameFile = (
  one: string,
  other: string,
  compared: (name: string) => string = (name) => name
): boolean => {
  if (one === other) return true
  const [first, second] = [identityOf(one), identityOf(other)]
  if (first === undefined && second === undefined) return compared(one) === compared(other)
  if (first === undefined || second === undefined) return false
  if (first.dev !== second.dev || first.ino !== second.ino) return false
  return first.nlink === 1 || compared(one) === compared(other)
}

/**
 * The overlay a candidate is judged with: `content` in place of the target,
 * whichever way the config graph names it, and every other file left to disk.
 * `target` is a landing path, and so is what the graph is compared by.
 */
export const candidateOverlay = async (
  target: string,
  content: string
): Promise<ConfigGraphOverlay> => {
  const compared = await namesComparedAt(dirname(target))
  return (_named, landing) => (isSameFile(landing, target, compared) ? content : undefined)
}

/**
 * The overlay of a candidate made of several files: each one's bytes in place of
 * its target, every other file left to disk.
 */
export const candidateOverlayOf = async (
  files: ReadonlyArray<{ readonly target: string; readonly content: string }>
): Promise<ConfigGraphOverlay> => {
  const overlays = await Promise.all(
    files.map(({ target, content }) => candidateOverlay(target, content))
  )
  return (named, landing) =>
    overlays.map((overlay) => overlay(named, landing)).find((content) => content !== undefined)
}
