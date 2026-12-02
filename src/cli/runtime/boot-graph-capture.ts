/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { lstat, readFile, realpath, stat } from 'node:fs/promises'
import { resolve as resolvePath } from 'node:path'
import { collectConfigGraphFiles } from '@/infrastructure/config'

/** Above this the boot captures nothing: the history would not record it. */
const CAPTURE_CEILING_BYTES = 5 * 1024 * 1024

/**
 * The bytes a boot read, for its config history version. A holder, not a
 * value: the boot releases `bytes` once its version is written, so a server
 * does not carry its config's bytes for as long as it runs.
 */
export interface BootCapture {
  /** The graph's bytes by absolute path; `undefined` once released or never captured. */
  bytes: ReadonlyMap<string, Uint8Array> | undefined
  /** The graph is larger than the history records, so nothing was read. */
  readonly tooLarge: boolean
}

/** The real path of a graph file (a link followed), as a boot would read it. */
const realFile = async (absolute: string): Promise<string> => {
  const info = await lstat(absolute).catch(() => undefined)
  return info?.isSymbolicLink() === true ? realpath(absolute) : absolute
}

/** Read one regular file's bytes; `undefined` for anything else. */
const readRegular = async (path: string): Promise<Uint8Array | undefined> => {
  const target = await lstat(path).catch(() => undefined)
  if (target?.isFile() !== true) return undefined
  const bytes = await readFile(path).catch(() => undefined)
  return bytes === undefined ? undefined : new Uint8Array(bytes)
}

/**
 * The bytes of the graph's regular files, without running a TypeScript root
 * (it is scanned, not imported); `undefined` when the graph cannot be walked.
 * The sizes are summed with `stat` first: above 5 MiB no file is read, and the
 * capture says it is too large.
 *
 * @public
 */
export const captureGraphBytes = async (configFile: string): Promise<BootCapture | undefined> => {
  const files = await collectConfigGraphFiles(configFile).catch(() => undefined)
  if (files === undefined) return undefined
  const located = await Promise.all(
    files.map(async (file) => {
      const absolute = resolvePath(file)
      const real = await realFile(absolute)
      const size = (await stat(real).catch(() => undefined))?.size ?? 0
      return { absolute, real, size }
    })
  )
  if (located.reduce((total, { size }) => total + size, 0) > CAPTURE_CEILING_BYTES) {
    return { bytes: undefined, tooLarge: true }
  }
  const read = await Promise.all(
    located.map(async ({ absolute, real }) => {
      const bytes = await readRegular(real)
      return bytes === undefined ? [] : [[absolute, bytes] as const]
    })
  )
  return { bytes: new Map(read.flat()), tooLarge: false }
}
