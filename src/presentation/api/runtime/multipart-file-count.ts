/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * How many files of a multipart post each of its fields takes, judged as each
 * file part starts: the part past a field's number, or under a name the route
 * takes no file for, stops the read before a byte of it is kept.
 */

/** Why a file part stops the read as it starts. */
export type FileCountStop =
  /** A file under a name the route takes none for. The name is not carried: an answer never repeats it. */
  | { readonly kind: 'undeclared-file' }
  /** One file more than `field` takes. */
  | { readonly kind: 'field-full'; readonly field: string; readonly takes: number }

/**
 * The field and position an indexed name stands for: `photos[0]`, as a page's
 * script names the files of one field. `undefined` for a plain name.
 */
export const parseIndexedKey = (
  key: string
): { readonly field: string; readonly index: number } | undefined => {
  const match = /^([a-zA-Z_][a-zA-Z0-9_]*)\[(\d+)\]$/.exec(key)
  const [, field, index] = match ?? []
  return field === undefined || index === undefined
    ? undefined
    : { field, index: parseInt(index, 10) }
}

/** The field a file part's name stands for: `photos` for `photos[0]` as for `photos`. */
export const fieldOfPart = (name: string): string => parseIndexedKey(name)?.field ?? name

/** The count of one post's file parts against `perField`: asked as each part starts. */
export const createFileCount = (
  perField: ReadonlyMap<string, number>
): ((name: string) => FileCountStop | undefined) => {
  const taken = new Map<string, number>()
  return (name) => {
    const field = fieldOfPart(name)
    const takes = perField.get(field)
    if (takes === undefined) return { kind: 'undeclared-file' }
    const count = (taken.get(field) ?? 0) + 1
    taken.set(field, count)
    return count > takes ? { kind: 'field-full', field, takes } : undefined
  }
}
