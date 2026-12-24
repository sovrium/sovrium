/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'

/**
 * A decoded config read by dotted CONFIG path, the vocabulary the schema tool
 * and every finding speak: `tables` is the list of tables, `tables.invoices`
 * the table NAMED `invoices` (an entry of a list is addressed by its `name`,
 * else its `id`, else its position), `tables.invoices.fields` its fields.
 *
 * And the index of a node, for an answer too large to give whole: each child
 * by the segment that addresses it, with a few words saying what it holds.
 *
 * Pure: the config is passed in.
 */

/** What a dotted path named in a config, or the segment that named nothing. */
export type ConfigPathResult =
  | { readonly found: true; readonly value: unknown }
  | {
      readonly found: false
      readonly segment: string
      /** The dotted path that DID resolve before it; `''` is the root. */
      readonly resolved: string
      /** The segments that resolve where the walk stopped. */
      readonly available: ReadonlyArray<string>
    }

/** The segment addressing one entry of a list: its `name`, else its `id`, else its position. */
const entrySegment = (entry: unknown, index: number): string => {
  if (isRecord(entry)) {
    const { name, id } = entry
    if (typeof name === 'string' && name !== '') return name
    if (typeof id === 'string' || typeof id === 'number') return String(id)
  }
  return String(index)
}

/** The children of a node, each with the segment that addresses it. */
const childrenOf = (value: unknown): ReadonlyArray<readonly [string, unknown]> => {
  if (Array.isArray(value))
    return (value as ReadonlyArray<unknown>).map((entry, index) => [
      entrySegment(entry, index),
      entry,
    ])
  if (isRecord(value)) return Object.entries(value)
  return []
}

/** The child `segment` addresses: a key, or a list entry by name, id or position. */
const childNamed = (value: unknown, segment: string): { readonly value: unknown } | undefined => {
  if (Array.isArray(value)) {
    const entries = value as ReadonlyArray<unknown>
    const named = entries.findIndex((entry, index) => entrySegment(entry, index) === segment)
    const byId = entries.findIndex((entry) => isRecord(entry) && String(entry['id']) === segment)
    const position = /^\d+$/u.test(segment) ? Number(segment) : -1
    const index = [named, byId, position].find(
      (candidate) => candidate >= 0 && candidate < entries.length
    )
    return index === undefined ? undefined : { value: entries[index] }
  }
  if (isRecord(value) && Object.hasOwn(value, segment)) return { value: value[segment] }
  return undefined
}

/** The node a dotted path names in `config`; a blank path names the whole config. */
export const resolveConfigPath = (config: unknown, path: string | undefined): ConfigPathResult => {
  const segments = (path ?? '')
    .split('.')
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0)
  const walk = (value: unknown, index: number, resolved: string): ConfigPathResult => {
    const segment = segments[index]
    if (segment === undefined) return { found: true, value }
    const child = childNamed(value, segment)
    if (child === undefined)
      return {
        found: false,
        segment,
        resolved,
        available: childrenOf(value).map(([name]) => name),
      }
    return walk(child.value, index + 1, resolved === '' ? segment : `${resolved}.${segment}`)
  }
  return walk(config, 0, '')
}

/** A few words on what a value holds: the value itself when short, else its size. */
export const summariseConfigValue = (value: unknown): string => {
  if (Array.isArray(value)) return `list of ${String(value.length)}`
  if (isRecord(value)) {
    const keys = Object.keys(value)
    return `${String(keys.length)} key${keys.length === 1 ? '' : 's'}: ${keys.slice(0, 6).join(', ')}${keys.length > 6 ? ', …' : ''}`
  }
  const text = JSON.stringify(value) ?? 'null'
  const characters = [...text]
  return characters.length <= 60 ? text : `${characters.slice(0, 59).join('')}…`
}

/** The children of a config node by segment, each summarised. */
export const configChildren = (
  value: unknown
): ReadonlyArray<{ readonly segment: string; readonly description: string }> =>
  childrenOf(value).map(([segment, child]) => ({
    segment,
    description: summariseConfigValue(child),
  }))
