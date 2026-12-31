/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The change card of an operation that has no card of its own: the parts it
 * changed or removed, then every choice that left one of them, and whether a new record
 * now starts with none. Written from the structured answer, in the window's
 * language, as every card (`assist-words.ts`).
 */

import { singularOf } from '@/domain/kernel/matching/business-name-match'
import type { BuilderLocale } from './assist-provider'
import type { AppPart } from '@/domain/models/api/config'

/** A list in the language's words: "a, b and c". */
export const joined = (and: string) => (words: readonly string[]) =>
  words.length <= 1
    ? (words[0] ?? '')
    : `${words.slice(0, -1).join(', ')} ${and} ${words[words.length - 1] ?? ''}`

interface ChangePhrases {
  readonly changed: (names: readonly string[]) => string
  readonly removed: (names: readonly string[]) => string
  readonly gone: (detail: string, choices: readonly string[]) => string
  /** `named` is the detail as the card names it, with its kind of thing where two are called so. */
  readonly startsWithNone: (part: AppPart, named: string) => string
}

const CHANGED: Readonly<Record<BuilderLocale, ChangePhrases>> = {
  en: {
    changed: (names) => `Changed ${joined('and')(names)}.`,
    removed: (names) => `Removed ${joined('and')(names)}.`,
    gone: (detail, choices) => `${detail} no longer offers ${joined('or')(choices)}.`,
    startsWithNone: ({ name, entity }) =>
      `A new ${entity === undefined ? 'record' : singularOf(entity).toLowerCase()} now starts with no ${name}.`,
  },
  fr: {
    changed: (names) => `Modifié : ${joined('et')(names)}.`,
    removed: (names) => `Supprimé : ${joined('et')(names)}.`,
    gone: (detail, choices) => `${detail} ne propose plus ${joined('ni')(choices)}.`,
    startsWithNone: (_part, named) => `Une nouvelle fiche commence maintenant sans ${named}.`,
  },
}

/** What a change took from the choices of one part it names. */
const goneWords = (phrases: ChangePhrases, part: AppPart, name: string): readonly string[] => [
  ...(part.gone === undefined ? [] : [phrases.gone(name, part.gone)]),
  ...(part.startsWithNone === true ? [phrases.startsWithNone(part, name)] : []),
]

/** A part by its name, or "Phone (Clients)" when the card names a detail called so of another kind of thing too. */
const nameAmong =
  (changed: readonly AppPart[]) =>
  ({ kind, name, entity }: AppPart): string =>
    entity !== undefined &&
    changed.some(
      (other) => other.kind === kind && other.name === name && (other.entity ?? entity) !== entity
    )
      ? `${name} (${entity})`
      : name

/** The card naming `changed` by one operation, each part and each sentence said once; empty when nothing changed. */
export const otherCard = (
  locale: BuilderLocale,
  operation: string,
  changed: readonly AppPart[]
): string => {
  if (changed.length === 0) return ''
  const phrases = CHANGED[locale]
  const nameOf = nameAmong(changed)
  const names = [...new Set(changed.map(nameOf))]
  const gone = new Set(changed.flatMap((part) => goneWords(phrases, part, nameOf(part))))
  return [phrases[operation === 'remove' ? 'removed' : 'changed'](names), ...gone].join(' ')
}
