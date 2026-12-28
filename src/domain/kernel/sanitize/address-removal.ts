/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Taking one email address out of a stored value: out of every list that holds
 * it, and out of every text that quotes it, as it is, as a link encodes it
 * (once or twice over), or as HTML or JSON writes its signs. Only the whole
 * address counts: a longer one that starts or ends the same way is another
 * person's, and is left as it is. Its case is no matter.
 *
 * JSON kept as text stays JSON: it is read, cleaned as the value it spells, and
 * written back as it was laid out; one whose layout cannot be written back the
 * same has its strings cleaned where they stand.
 *
 * It is found too where a sentence leaves no space around it: after an elision
 * (`d'ann@…`), beside Chinese or Japanese text, and before a full stop the next
 * sentence follows at once (`ann@x.example.Merci`).
 *
 * Left as they are: an address whose letters are written as HTML entities
 * (`&#97;nn@…`), one split over two values, one beside a letter of any other
 * script, and one that only an elision precedes in the whole text or list entry
 * (`d'ann@…` alone is somebody's own address).
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { parseJsonText } from '@/domain/kernel/format/json-text'
import { escapeRegExp } from './escape-regexp'

/** How HTML and JSON write a sign an address may hold, beside the sign and its link encoding. */
const SIGN_ESCAPES: ReadonlyMap<string, readonly string[]> = new Map([
  ['@', ['&#0*64;', '&#x0*40;', '&commat;', '\\\\u0040']],
  ["'", ['&#0*39;', '&#x0*27;', '&apos;', '\\\\u0027']],
  ['+', ['&#0*43;', '&#x0*2b;', '&plus;', '\\\\u002b']],
  ['&', ['&#0*38;', '&#x0*26;', '&amp;', '\\\\u0026']],
])

/** One character of an address, as it is or as any of its writings: a link may encode it twice. */
const spelled = (character: string): string => {
  if (/[A-Za-z0-9._-]/.test(character)) return escapeRegExp(character)
  const encoded = [...new TextEncoder().encode(character)].map(
    (byte) => `%(?:25)?${byte.toString(16).padStart(2, '0')}`
  )
  const escapes = SIGN_ESCAPES.get(character) ?? []
  return `(?:${[escapeRegExp(character), encoded.join(''), ...escapes].join('|')})`
}

/**
 * What an address goes on from: a letter, a digit, a sign it holds as it is or
 * as HTML writes it, or an apostrophe within a word. A quotation mark is not one.
 */
const NOT_WITHIN_ADDRESS =
  "(?<![\\p{L}\\p{N}._+-]|[\\p{L}\\p{N}](?:'|&#0*39;|&#x0*27;|&apos;)|&(?:#0*(?:4[356]|95)|#x0*(?:2[bde]|5f)|plus);)"

/**
 * A separator written as an escape, whose last character would pass for a letter
 * or a digit of the address: a link's `%20` or `%2C`, the `\n` or `\u003c` of a
 * JSON text kept as text. The escape of a character an address holds is not one.
 */
const AFTER_ESCAPED_SEPARATOR =
  '(?<=%(?:25)?(?:0[9ad]|2[02689cf]|3[a-f]|5[bd]|7[b-d])|\\\\[nrt]|\\\\u00(?:0[9ad]|2[0268c]|3[a-f]))'

/**
 * The words French and Italian shorten before a vowel, with their apostrophe as
 * it is, as HTML writes it or as a link encodes it. A closed list: any other
 * letter before an apostrophe is a name (`o'ann@…`), so another person's.
 */
const ELISION =
  "(?:d|l|qu|jusqu|lorsqu|puisqu|quoiqu|un|dell|all|dall|nell|sull|coll|quell|quest|anch)(?:'|&#0*39;|&#x0*27;|&apos;|%(?:25)?27)"

/** What stands before a word of a sentence: a space, as it is or as an escape, or an opening mark. */
const WORD_START = '(?:[\\s(«]|%(?:25)?(?:20|0a)|\\\\[nrt])'

/** A letter of a script that writes a sentence without spaces. */
const UNSPACED = '[\\p{scx=Han}\\p{scx=Hira}\\p{scx=Kana}]'

/**
 * The first letter of a sentence that follows a full stop at once: a capital
 * alone or before small letters, after a domain written in small letters. A
 * label in capitals, one after a domain in capitals, or one before a further
 * label in small letters (`x.example.Co.uk`) goes on with the domain.
 */
const NEXT_SENTENCE =
  '(?<=(?-i:(?<![\\p{L}\\p{N}-])[\\p{Ll}\\p{Lo}\\p{N}-]+)\\.)(?-i:\\p{Lu}(?![\\p{Lu}\\p{N}-]))(?!\\p{L}*\\.(?-i:[\\p{Ll}\\p{N}]))'

const isUnspaced = (character: string | undefined): boolean =>
  character !== undefined && new RegExp(UNSPACED, 'u').test(character)

/**
 * The whole address, wherever it stands: not within a longer one, nor before a
 * letter, a digit, a hyphen or a further domain label. The dot that ends a
 * sentence is no label, and a letter after a backslash belongs to an escape.
 * Text written without spaces may touch it, unless its own edge is in such a script.
 */
const wholeAddress = (address: string): Readonly<RegExp> => {
  const notAnEscape = /^[nrt]/i.test(address) ? '(?<!\\\\)' : ''
  const spelling = [...address].map(spelled).join('')
  const before = [
    NOT_WITHIN_ADDRESS,
    AFTER_ESCAPED_SEPARATOR,
    `(?<=${WORD_START}${ELISION})`,
    // The first word of a text is an elision only when the text goes on after the address.
    `(?<=^${ELISION})(?=${spelling}[.,;:!?)]?\\s)`,
    ...(isUnspaced(address.at(0)) ? [] : [`(?<=${UNSPACED})`]),
  ]
  const after = [
    ...(isUnspaced(address.at(-1))
      ? ['[\\p{L}\\p{N}]']
      : [`(?!${UNSPACED})[\\p{L}\\p{N}]`, `${UNSPACED}[\\p{L}\\p{N}-]*\\.[\\p{L}\\p{N}]`]),
    '[_@-]',
    `\\.(?!${NEXT_SENTENCE})[\\p{L}\\p{N}]`,
  ]
  return new RegExp(`(?:${before.join('|')})${notAnEscape}${spelling}(?!${after.join('|')})`, 'giu')
}

/** The longest run of plain letters and digits in the address: every writing of it holds that run. */
const plainRunOf = (address: string): string =>
  (address.toLowerCase().match(/[a-z0-9]+/g) ?? []).reduce(
    (longest, run) => (run.length > longest.length ? run : longest),
    ''
  )

/** An address as the removal looks for it. */
interface Sought {
  readonly address: string
  readonly run: string
  readonly whole: Readonly<RegExp>
}

/** `address` made ready to look for, or `undefined` for an empty one. */
const soughtOf = (address: string): Sought | undefined => {
  const trimmed = address.trim()
  return trimmed === ''
    ? undefined
    : { address: trimmed.toLowerCase(), run: plainRunOf(trimmed), whole: wholeAddress(trimmed) }
}

const isAddress = (item: unknown, { address }: Sought): boolean =>
  typeof item === 'string' && item.trim().toLowerCase() === address

/** One part of a text that is only a list of addresses, with the separator after it. */
interface ListPart {
  readonly text: string
  readonly separator: string
}

/** The spaces that open `text`, and those that close it: none left to close one of spaces alone. */
const spacesAround = (text: string): { readonly before: string; readonly after: string } => {
  const opened = text.trimStart()
  return {
    before: text.slice(0, text.length - opened.length),
    after: opened.slice(opened.trimEnd().length),
  }
}

/**
 * The parts of a text that is only a list of addresses, or `undefined` for any
 * other text. A separator keeps the spaces around it. It is looked for alone and
 * the spaces are trimmed after: a pattern holding both would read a long stretch
 * of spaces again from each of them.
 */
const addressListOf = (text: string): readonly ListPart[] | undefined => {
  const pieces = text.trim().split(/([,;])/)
  const parts = pieces.flatMap((piece, index) => {
    if (index % 2 !== 0) return []
    const sign = pieces[index + 1]
    const spaces = `${spacesAround(piece).after}${sign}${spacesAround(pieces[index + 2] ?? '').before}`
    return [{ text: piece.trim(), separator: sign === undefined ? '' : spaces }]
  })
  return parts.length > 1 && parts.every((part) => part.text.includes('@') && !/\s/.test(part.text))
    ? parts
    : undefined
}

/** Whether a part of a list holds nothing any more but the marks that stood around the address. */
const isEmptied = (part: string): boolean => !/[\p{L}\p{N}[\]{}]/u.test(part)

/**
 * A list of addresses without one: the parts that are the address go with
 * their separator, those that quote it lose it, and one left with nothing but
 * the marks that stood around it goes too.
 */
const listWithoutAddress = (parts: readonly ListPart[], sought: Sought): string => {
  const kept = parts.flatMap((part) => {
    if (isAddress(part.text, sought)) return []
    const text = part.text.replaceAll(sought.whole, '')
    return text !== part.text && isEmptied(text) ? [] : [{ ...part, text }]
  })
  return kept
    .map((part, index) => (index === kept.length - 1 ? part.text : part.text + part.separator))
    .join('')
}

/** A string of a JSON text, its quotes included. */
const JSON_STRING = /"[^"\\]*(?:\\.[^"\\]*)*"/g

/** Each string of a JSON text cleaned where it stands, and nothing else of it touched. */
const jsonStringsWithoutAddress = (text: string, sought: Sought): string =>
  text.replaceAll(JSON_STRING, (literal) => {
    const held = parseJsonText(literal)
    if (typeof held !== 'string') return literal
    const kept = textWithoutAddress(held, sought)
    return kept === held ? literal : JSON.stringify(kept)
  })

/** The indents a JSON text is written back with: none, on one line, or two spaces. */
const JSON_INDENTS = [0, 2] as const

/** A JSON text cleaned as the value it spells. One nested too deep to walk is cleaned in place. */
const jsonWithoutAddress = (text: string, value: unknown, sought: Sought): string => {
  try {
    const indent = JSON_INDENTS.find((spaces) => JSON.stringify(value, undefined, spaces) === text)
    return indent === undefined
      ? jsonStringsWithoutAddress(text, sought)
      : JSON.stringify(valueWithoutAddress(value, sought), undefined, indent)
  } catch {
    return jsonStringsWithoutAddress(text, sought)
  }
}

function textWithoutAddress(text: string, sought: Sought): string {
  if (!text.toLowerCase().includes(sought.run)) return text
  const value = /^\s*[[{"]/.test(text) ? parseJsonText(text) : undefined
  if (value !== undefined) return jsonWithoutAddress(text, value, sought)
  const list = addressListOf(text)
  return list === undefined ? text.replaceAll(sought.whole, '') : listWithoutAddress(list, sought)
}

function valueWithoutAddress(value: unknown, sought: Sought): unknown {
  if (typeof value === 'string') return textWithoutAddress(value, sought)
  if (Array.isArray(value)) {
    return value
      .filter((item) => !isAddress(item, sought))
      .map((item) => valueWithoutAddress(item, sought))
  }
  if (!isRecord(value)) return value
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      textWithoutAddress(key, sought),
      valueWithoutAddress(item, sought),
    ])
  )
}

/**
 * `value` without `address`. A list loses the entries that are the address; a
 * text loses the address where it quotes it; an object is read key by key.
 * Everything else, and the order of the rest, is kept.
 */
export const withoutAddress = (value: unknown, address: string): unknown => {
  const sought = soughtOf(address)
  return sought === undefined ? value : valueWithoutAddress(value, sought)
}

/**
 * A stored JSON document, as text, without `address`: the very same text when
 * it does not hold it. However deep the document, this answers.
 */
export const jsonTextWithoutAddress = (text: string, address: string): string => {
  const sought = soughtOf(address)
  if (sought === undefined || !text.toLowerCase().includes(sought.run)) return text
  const value = parseJsonText(text)
  if (value === undefined) return textWithoutAddress(text, sought)
  try {
    const cleaned = JSON.stringify(valueWithoutAddress(value, sought))
    return cleaned === JSON.stringify(value) ? text : cleaned
  } catch {
    return jsonStringsWithoutAddress(text, sought)
  }
}
