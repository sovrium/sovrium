/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a reload changed, said in the app's own words: the line an assistant
 * relays to a person who does not read configuration.
 *
 * Compares the app that served before a save with the one serving after it,
 * by the names a person sees (a kind of thing's plural label, a page's name,
 * an automation's name), never a configuration path. Kept within
 * {@link RELOAD_SUMMARY_MAX_BYTES}: a long change names its first parts and
 * says how many more.
 */

/** The most bytes a reload's summary may hold. */
export const RELOAD_SUMMARY_MAX_BYTES = 500

type Node = Readonly<Record<string, unknown>>

const ENCODER = new TextEncoder()

/** The UTF-8 bytes `value` takes. */
const bytesOf = (value: string): number => ENCODER.encode(value).length

const isNode = (value: unknown): value is Node =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const nodes = (app: unknown, key: string): readonly Node[] => {
  const list = isNode(app) ? app[key] : undefined
  return Array.isArray(list) ? list.filter(isNode) : []
}

const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined

/** One named thing of an app: its stable name, how a person reads it, and its shape. */
interface Named {
  readonly name: string
  readonly words: string
  readonly shape: string
}

/** A kind of thing, read by its plural label. */
const tableOf = (table: Node): Named | undefined => {
  const name = text(table['name'])
  return name === undefined
    ? undefined
    : {
        name,
        words: text(table['labelPlural']) ?? text(table['label']) ?? name,
        shape: JSON.stringify(table),
      }
}

/** A page or an automation, read by its title or its name. */
const otherOf = (node: Node): Named | undefined => {
  const name = text(node['name']) ?? text(node['path'])
  return name === undefined
    ? undefined
    : { name, words: text(node['title']) ?? name, shape: JSON.stringify(node) }
}

const namedOf = (app: unknown, key: 'tables' | 'pages' | 'automations'): readonly Named[] =>
  nodes(app, key).flatMap((node) => {
    const named = key === 'tables' ? tableOf(node) : otherOf(node)
    return named === undefined ? [] : [named]
  })

/** The sentences of one part of the app: what was added, removed and changed. */
const sentencesOf = (
  before: unknown,
  after: unknown,
  key: 'tables' | 'pages' | 'automations',
  noun: string
): readonly string[] => {
  const was = new Map(namedOf(before, key).map((named) => [named.name, named]))
  const now = namedOf(after, key)
  const names = new Set(now.map((named) => named.name))
  const added = now.filter((named) => !was.has(named.name)).map((named) => named.words)
  const removed = [...was.values()]
    .filter((named) => !names.has(named.name))
    .map((named) => named.words)
  const changed = now
    .filter((named) => {
      const earlier = was.get(named.name)
      return earlier !== undefined && earlier.shape !== named.shape
    })
    .map((named) => named.words)
  const say = (verb: string, words: readonly string[]): readonly string[] =>
    words.length === 0 ? [] : [`${verb} ${noun} ${words.join(', ')}.`]
  return [...say('Added', added), ...say('Removed', removed), ...say('Changed', changed)]
}

/** Cut `summary` to the byte budget on a word boundary. */
const withinBudget = (summary: string): string => {
  if (bytesOf(summary) <= RELOAD_SUMMARY_MAX_BYTES) return summary
  const words = summary.split(' ')
  const kept = words.reduce<string>(
    (sofar, word) =>
      bytesOf(`${sofar} ${word} …`) <= RELOAD_SUMMARY_MAX_BYTES
        ? sofar === ''
          ? word
          : `${sofar} ${word}`
        : sofar,
    ''
  )
  return `${kept} …`
}

/**
 * What a save changed between the app that served before it and the one
 * serving now, in the app's words; a save changing none of them says the
 * settings changed.
 */
export const summariseReload = (before: unknown, after: unknown): string => {
  const sentences = [
    ...sentencesOf(before, after, 'tables', 'the kinds of things'),
    ...sentencesOf(before, after, 'pages', 'the pages'),
    ...sentencesOf(before, after, 'automations', 'the automations'),
  ]
  return withinBudget(sentences.length === 0 ? 'Changed the app settings.' : sentences.join(' '))
}
