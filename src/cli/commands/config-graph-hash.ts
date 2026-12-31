/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Which version of the configuration files a reload read, or a writer left on
 * disk: `lastReload.graphHash`. The running app and the program that wrote a
 * change each compute it, in their own process, and compare the two.
 */

import { lstat, realpath } from 'node:fs/promises'
import { dirname, relative, resolve } from 'node:path'
import { collectConfigGraphFiles } from '@/infrastructure/config'
import { graphHash } from './config-history-versions'

type Env = Readonly<Record<string, string | undefined>>

const realPathOf = (path: string): Promise<string> => realpath(path).catch(() => resolve(path))

/** The digest of a regular file, read as it streams; `undefined` for anything else. */
const digestOnDisk = async (path: string): Promise<Uint8Array | undefined> => {
  const info = await lstat(path).catch(() => undefined)
  if (info?.isFile() !== true) return undefined
  const hasher = new Bun.CryptoHasher('sha256')
  try {
    for await (const chunk of Bun.file(path).stream()) hasher.update(chunk)
    return hasher.digest()
  } catch {
    return undefined
  }
}

const digestOfBytes = (bytes: Uint8Array): Uint8Array =>
  new Bun.CryptoHasher('sha256').update(bytes).digest()

/**
 * The hash of the config graph's content: the root and every file it links to,
 * each under its path from the root file's real folder, so a folder opened
 * through a link is the same one. The root alone counts when the graph cannot
 * be followed (a linked file missing, or one that does not parse).
 *
 * `captured` holds the bytes already read, by absolute path, hashed instead of
 * the disk's. Without it the files are read one chunk at a time, so a graph of
 * any size has a hash and none of it is kept.
 */
export const hashConfigGraph = async (
  configFile: string,
  {
    captured,
    env,
  }: {
    readonly captured?: ReadonlyMap<string, Uint8Array> | undefined
    /** The environment naming the project folder, when it is not the process's. */
    readonly env?: Env | undefined
  } = {}
): Promise<string> => {
  const root = resolve(configFile)
  const files =
    captured === undefined
      ? await collectConfigGraphFiles(root, env).catch(() => [root])
      : [...captured.keys()]
  const folder = dirname(await realPathOf(root))
  const digested = await Promise.all(
    files.map(async (file): Promise<ReadonlyArray<readonly [string, Uint8Array]>> => {
      const real = await realPathOf(file)
      const bytes = captured?.get(file)
      const digest = bytes === undefined ? await digestOnDisk(real) : digestOfBytes(bytes)
      return digest === undefined ? [] : [[relative(folder, real), digest]]
    })
  )
  // By path, once each: two links to one file are one file.
  const byPath = new Map(digested.flat())
  return graphHash([...byPath].map(([inProject, bytes]) => ({ inProject, bytes })))
}
