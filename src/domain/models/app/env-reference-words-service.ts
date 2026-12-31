/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A configuration place in the words an operator reads, not the path its
 * author wrote: « New order — tell the carrier → action Send dispatch, URL »
 * for `Automation 'notify-carrier' action 'sendDispatch' props.url`.
 *
 * The outermost named entry reads by its declared `label`, else its name made
 * readable; each inner named entry by its kind and its name made readable;
 * then, after a comma, the setting — the first and the last key under the
 * innermost entry, `props` and list positions dropped, once when they are the
 * same key. The outermost entry and the rest are joined by « → ».
 */

/** One step of the way from the app's root to a string that references a variable. */
export interface EnvPathStep {
  /** The object key, or the list key, this step goes through; none for a position in a nested list. */
  readonly key?: string
  /** The list entry this step enters, when it carries a name. */
  readonly entry?: { readonly name: string; readonly label?: string }
}

/** A place, by what it is and in words. */
export interface EnvReferenceWords {
  /** The kind of the innermost named entry, singular and lower case: `webhook`, `action template`. */
  readonly kind: string
  /** The place as an operator reads it. */
  readonly words: string
}

/** The words of a setting written as an initialism, spelled in capitals. */
const ACRONYMS: ReadonlySet<string> = new Set([
  'ai',
  'api',
  'csv',
  'dns',
  'html',
  'http',
  'https',
  'id',
  'ip',
  'json',
  'jwt',
  'mcp',
  'pdf',
  'sms',
  'smtp',
  'sql',
  'sso',
  'ssl',
  'tls',
  'uri',
  'url',
])

/** `webhooks` → `webhook`, `properties` → `property`; anything else as written. */
export const singular = (key: string): string => {
  if (key.endsWith('ies')) return `${key.slice(0, -3)}y`
  if (key.endsWith('s') && !key.endsWith('ss')) return key.slice(0, -1)
  return key
}

/** `sendDispatch`, `send-dispatch`, `send_dispatch` → `send`, `dispatch`. */
const wordsOf = (text: string): readonly string[] =>
  text
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[\s_\-.]+/)
    .filter((word) => word !== '')
    .map((word) => word.toLowerCase())

/** Words as a phrase: the first capitalised, an initialism in capitals. */
const phrase = (words: readonly string[]): string =>
  words
    .map((word, index) => {
      if (ACRONYMS.has(word)) return word.toUpperCase()
      return index === 0 ? `${word.charAt(0).toUpperCase()}${word.slice(1)}` : word
    })
    .join(' ')

/** A name made readable: `notify-carrier` → `Notify carrier`, `tokenUrl` → `Token URL`. */
export const readableName = (name: string): string => phrase(wordsOf(name))

/** A list key as a kind: `actionTemplates` → `action template`, `webhooks` → `webhook`. */
export const kindOfKey = (key: string): string => wordsOf(singular(key)).join(' ')

/** The setting: the first and the last key, once when they are the same, `props` dropped. */
const settingWords = (keys: readonly string[]): string => {
  const kept = keys.filter((key) => key !== 'props')
  const first = kept[0]
  const last = kept.at(-1)
  if (first === undefined || last === undefined) return ''
  return phrase(first === last ? wordsOf(first) : [...wordsOf(first), ...wordsOf(last)])
}

/** The keys the steps go through, in order. */
const keysOf = (steps: readonly EnvPathStep[]): readonly string[] =>
  steps.flatMap((step) => (step.key === undefined ? [] : [step.key]))

/** A place under no named entry (a top-level setting): its setting, its kind the first key. */
const describeUnnamedPlace = (steps: readonly EnvPathStep[]): EnvReferenceWords => {
  const keys = keysOf(steps)
  return {
    kind: kindOfKey(keys[0] ?? 'configuration'),
    words: settingWords(keys) || 'The configuration',
  }
}

/** The outermost entry: its declared label, else its name made readable. */
const outerWordsOf = (step: EnvPathStep | undefined): string =>
  step?.entry?.label ?? readableName(step?.entry?.name ?? '')

/** An inner entry: its kind and its name made readable (`action Send dispatch`). */
const innerWordsOf = (step: EnvPathStep | undefined): string =>
  `${kindOfKey(step?.key ?? '')} ${readableName(step?.entry?.name ?? '')}`

/**
 * A place in words, from the steps that reach it. A place under no named
 * entry (a top-level setting) reads as its setting, its kind the first key.
 */
export const describeReferencePlace = (steps: readonly EnvPathStep[]): EnvReferenceWords => {
  const named = steps.flatMap((step, index) => (step.entry === undefined ? [] : [index]))
  const [outermost, ...inner] = named.map((index) => steps[index])
  const innermostIndex = named.at(-1)
  if (outermost === undefined || innermostIndex === undefined) return describeUnnamedPlace(steps)
  const setting = settingWords(keysOf(steps.slice(innermostIndex + 1)))
  const rest = [inner.map(innerWordsOf).join(' → '), setting]
    .filter((part) => part !== '')
    .join(', ')
  const outer = outerWordsOf(outermost)
  return {
    kind: kindOfKey(steps[innermostIndex]?.key ?? ''),
    words: rest === '' ? outer : `${outer} → ${rest}`,
  }
}
