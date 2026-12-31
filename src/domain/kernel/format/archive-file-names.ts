/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** The last segment of a storage key: an archive holds no folder. */
const nameOf = (key: string): string => key.slice(key.lastIndexOf('/') + 1)

/** One name for every spelling a computer opening the archive takes for the same file. */
const folded = (name: string): string => name.normalize('NFC').toLowerCase()

/** `receipt.txt` numbered 2 is `receipt (2).txt`; a name with no extension takes it at its end. */
const numbered = (name: string, n: number): string => {
  const dot = name.lastIndexOf('.')
  const end = dot > 0 ? dot : name.length
  return `${name.slice(0, end)} (${String(n)})${name.slice(end)}`
}

/**
 * The name each of `keys` takes in one archive, in order and all different,
 * capital letters making no difference. The first file of a name keeps it; the
 * next ones are numbered from 2, passing over a number another file of the list
 * is named with, so a stored `receipt (2).txt` keeps its own name.
 *
 * Linear: the number a name has reached is remembered, so a number is tried
 * once however many files share the name.
 */
export const archiveNamesOf = (keys: readonly string[]): readonly string[] => {
  const names = keys.map(nameOf)
  const taken = new Set(names.map(folded))
  const reached = new Map<string, number>()
  const nextFree = (name: string, n: number): number =>
    taken.has(folded(numbered(name, n))) ? nextFree(name, n + 1) : n
  return names.map((name) => {
    const last = reached.get(folded(name))
    const n = last === undefined ? 1 : nextFree(name, last + 1)
    // eslint-disable-next-line functional/no-expression-statements, functional/immutable-data -- this call's own memory of the numbers given; without it, files alike would each count from 2 again
    reached.set(folded(name), n)
    return n === 1 ? name : numbered(name, n)
  })
}
