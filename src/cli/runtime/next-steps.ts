/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The commands a person copies once a project is written: `cd` into it, then
 * the command that runs it.
 *
 * Each line must paste into a shell as it is. The folder is written relative
 * to where the command ran, quoted when it holds a character the shell reads
 * (a space, a quote, `$`…), and left out when the project is the folder the
 * person is already in.
 */

import { realpathSync } from 'node:fs'
import { basename, dirname, join, relative, resolve } from 'node:path'

/** POSIX shells read none of these characters, so a string made only of them needs no quotes. */
const POSIX_SAFE = /^[A-Za-z0-9._/@%+=:,-]+$/

/** Windows shells read none of these; `%` is left out, `cmd` expands it. */
const WINDOWS_SAFE = /^[A-Za-z0-9._\\/:-]+$/

/**
 * `value` as one shell word for `platform`: bare when it is only safe
 * characters, otherwise single-quoted on POSIX (a `'` written `'\''`) and
 * double-quoted on Windows, where a path cannot hold a `"`.
 */
export const shellQuote = (value: string, platform: NodeJS.Platform = process.platform): string => {
  if (platform === 'win32') return WINDOWS_SAFE.test(value) ? value : `"${value}"`
  return POSIX_SAFE.test(value) ? value : `'${value.replaceAll("'", "'\\''")}'`
}

/** The real path of `path`; a folder not created yet is resolved under its parent's real path. */
const realPathOf = (path: string): string => {
  try {
    return realpathSync(path)
  } catch {
    const parent = dirname(path)
    return parent === path ? path : join(realPathOf(parent), basename(path))
  }
}

/**
 * The folder to `cd` into, or `undefined` when the project is the current one.
 *
 * Real paths on both sides: on macOS a temporary folder is `/var/…` while the
 * working directory reads back as `/private/var/…`, and comparing the two as
 * written would print a `cd` into the folder the person is already in.
 */
const folderToEnter = (targetDir: string, cwd: string): string | undefined => {
  const relativePath = relative(realPathOf(cwd), realPathOf(resolve(cwd, targetDir)))
  return relativePath === '' ? undefined : relativePath
}

/** Which command runs the project: `dev` for a new one, `start` for one holding imported data. */
export type NextRun = 'dev' | 'start'

/** The next-step lines for a project written to `targetDir`: an optional `cd`, then the run. */
export const nextSteps = (
  targetDir: string,
  options: {
    readonly cwd: string
    readonly platform: NodeJS.Platform
    readonly run: NextRun
  }
): readonly string[] => {
  const folder = folderToEnter(targetDir, options.cwd)
  const enter = folder === undefined ? [] : [`cd ${shellQuote(folder, options.platform)}`]
  return [...enter, `sovrium ${options.run}`]
}
