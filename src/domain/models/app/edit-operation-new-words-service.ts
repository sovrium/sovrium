/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The words an operation adds to an app, written in the way the app writes its
 * own: in place, or under a key with the same word in each language it speaks.
 */

import { arrayOf, isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { readYaml } from '@/domain/kernel/config-parsing/yaml-open-path'
import { storedNameOf } from '@/domain/kernel/matching/business-name-match'
import { appLanguagesOf, wordReaderIn, type AppLanguage } from './edit-operation-app-words-service'
import { firstNamed } from './edit-operation-new-detail-service'

type Node = Readonly<Record<string, unknown>>

/** A name to write, as the app writes it, and the document holding its words. */
interface NewWord {
  readonly doc: Node
  readonly written: string
}

const isKey = (written: unknown): boolean =>
  typeof written === 'string' && written.startsWith('$t:')

/** The words of each language, by its code; none for an app that translates nothing. */
const translationsOf = (doc: Node): Node => {
  const words = isRecord(doc['languages']) ? doc['languages']['translations'] : undefined
  return isRecord(words) ? words : {}
}

/** `base`, else the first of `base-2`, `base-3`… no key of the app opens with. */
const freeBase = (doc: Node, base: string): string => {
  const keys = Object.values(translationsOf(doc)).flatMap((words) =>
    isRecord(words) ? Object.keys(words) : []
  )
  const isTaken = (name: string): boolean =>
    keys.some((key) => key === name || key.startsWith(`${name}.`))
  const others = Array.from({ length: keys.length + 1 }, (_, index) => `${base}-${index + 2}`)
  return [base, ...others].find((name) => !isTaken(name)) ?? base
}

/** Whether most of the names `beside` are written under a key. */
export const isWrittenByKey = (doc: Node, beside: readonly unknown[]): boolean =>
  Object.keys(translationsOf(doc)).length > 0 && beside.filter(isKey).length * 2 > beside.length

/**
 * The document with the words of `names` under `base.<name>` in every language,
 * and each one as the page writes it.
 */
export const withNewKeys = (
  doc: Node,
  wanted: string,
  names: Readonly<Record<string, (language: AppLanguage) => string>>
): { readonly doc: Node; readonly written: Readonly<Record<string, string>> } => {
  const base = freeBase(doc, wanted)
  const languages = appLanguagesOf(doc)
  const translations = Object.fromEntries(
    Object.entries(translationsOf(doc)).map(([code, words]) => {
      const language = languages.find((each) => each.code === code)
      return [
        code,
        !isRecord(words) || language === undefined
          ? words
          : {
              ...words,
              ...Object.fromEntries(
                Object.entries(names).map(([name, word]) => [`${base}.${name}`, word(language)])
              ),
            },
      ]
    })
  )
  return {
    doc: { ...doc, languages: { ...(doc['languages'] as Node), translations } },
    written: Object.fromEntries(Object.keys(names).map((name) => [name, `$t:${base}.${name}`])),
  }
}

/**
 * The document with `word` under a key named as the ones `beside` it are
 * (`kind.letter` beside `kind.email`), in every language, and the word as the
 * app writes it: one of its keys when that one already says it.
 */
export const withKeyBeside = (doc: Node, beside: readonly unknown[], word: string): NewWord => {
  const like = String(beside.find(isKey) ?? '').slice('$t:'.length)
  const wanted = `${like.slice(0, like.lastIndexOf('.') + 1)}${(storedNameOf(word) ?? 'choice').replaceAll('_', '-')}`
  const own = wordReaderIn(doc, appLanguagesOf(doc)[0])
  const names = [wanted, ...Array.from({ length: 50 }, (_, index) => `${wanted}-${index + 2}`)]
  const saying = (key: string): string | undefined => own(`$t:${key}`)
  const key = names.find((name) => [undefined, word].includes(saying(name))) ?? wanted
  if (saying(key) === word) return { doc, written: `$t:${key}` }
  const translations = Object.fromEntries(
    Object.entries(translationsOf(doc)).map(([code, words]) => [
      code,
      isRecord(words) ? { ...words, [key]: word } : words,
    ])
  )
  return {
    doc: { ...doc, languages: { ...(doc['languages'] as Node), translations } },
    written: `$t:${key}`,
  }
}

/** What `written` says in one language: its own word there, else the one it was given. */
export const wordIn = (doc: Node, written: string, shown: string) => {
  const isOwn = isKey(written)
  return (language: AppLanguage | undefined): string =>
    isOwn ? (wordReaderIn(doc, language)(written) ?? shown) : shown
}

/** Every name the app shows for a kind of thing or a detail, as its file writes it. */
const labelsOf = (doc: Node): readonly unknown[] =>
  arrayOf(doc['tables']).flatMap((table) =>
    isRecord(table)
      ? [table, ...arrayOf(table['fields']).filter(isRecord)].flatMap(
          (part) => part['labelPlural'] ?? part['label'] ?? []
        )
      : []
  )

/** What an answer says of names written as they were said, in an app that keeps its own under keys: nothing in any other. */
export const newLabelsWords = (text: string): string => {
  const doc = readYaml(text)
  return isRecord(doc) && isWrittenByKey(doc, labelsOf(doc)) ? untranslatedWords(doc) : ''
}

/** " Français shows the same words until they are translated.", or nothing in an app of one language. */
export const untranslatedWords = (doc: Node): string => {
  const others = appLanguagesOf(doc).filter(({ isDefault }) => !isDefault)
  return others.length === 0
    ? ''
    : ` ${firstNamed(others.map(({ label }) => label))} ${others.length === 1 ? 'shows' : 'show'} the same words until they are translated.`
}
