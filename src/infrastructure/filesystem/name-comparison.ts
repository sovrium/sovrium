/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * How the names of files and folders compare, for the code that judges a path
 * by where it leads.
 *
 * Letter case is asked of the volume, never of the platform: a macOS volume may
 * respect it and a Linux folder may not. Where it is respected, two spellings
 * are two files and each is judged as itself.
 */

import { lstat, readdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'

/** The code points HFS+ leaves out when it compares names: joiners, directional marks, the BOM. */
const LEFT_OUT_OF_NAMES = /[\u{200C}-\u{200F}\u{202A}-\u{202E}\u{206A}-\u{206F}\u{FEFF}]/gu

/** A name as a volume that ignores letter case compares it: `ß` is `SS`, `ſ` is `S`. */
export const foldCase = (name: string): string =>
  name.replace(LEFT_OUT_OF_NAMES, '').normalize('NFC').toUpperCase().normalize('NFC')

/** `name` with every plain letter in its other case; itself when it holds none. */
const inOtherCase = (name: string): string =>
  name.replace(/[a-z]/gi, (letter) =>
    letter === letter.toLowerCase() ? letter.toUpperCase() : letter.toLowerCase()
  )

/** Whether the entry `name` of `folder` also answers to its other letter case. */
const answersToOtherCase = async (folder: string, name: string): Promise<boolean> =>
  lstat(join(folder, inOtherCase(name))).then(
    () => true,
    () => false
  )

/**
 * Whether names in `folder` are compared without their letter case, asked by
 * looking an entry up under its other case. Nothing is written. A folder that
 * is missing or holds no name with a letter is judged by its own name in its
 * parent; when nothing up to the root can say, the answer is yes, the one that
 * refuses more.
 */
export const ignoresLetterCase = async (folder: string): Promise<boolean> => {
  const names = await readdir(folder).catch((): readonly string[] => [])
  const name = names.find((entry) => inOtherCase(entry) !== entry)
  // Both spellings listed: two entries, so the case is respected.
  if (name !== undefined) {
    return !names.includes(inOtherCase(name)) && (await answersToOtherCase(folder, name))
  }
  const parent = dirname(folder)
  return parent === folder ? true : ignoresLetterCase(parent)
}

/** How names compare where `path` lands: folded when the volume ignores letter case. */
export const namesComparedAt = async (
  ...folders: readonly string[]
): Promise<(name: string) => string> => {
  const ignored = await Promise.all(folders.map(async (folder) => ignoresLetterCase(folder)))
  return ignored.includes(true) ? foldCase : (name) => name
}

/**
 * Whether `name`, one step of a path, starts with a dot, the marks a volume may
 * leave out of a name aside. Such a file belongs to a tool or to the system.
 */
export const isHiddenName = (name: string): boolean => {
  const compared = name.replace(LEFT_OUT_OF_NAMES, '')
  return compared.startsWith('.') && compared !== '.' && compared !== '..'
}
