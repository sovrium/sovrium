/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The page address a browser step reports, with every secret value painted
 * over.
 *
 * A step's `url` and each `trace[].url` are the addresses the site produced,
 * and a site may carry a value the run typed into the page into its own
 * address (a search form sending its query in the URL). A failure message, or
 * a request held for approval, names such an address too. So every secret
 * value is replaced by `***` in those fields, in every spelling an address
 * gives it: each character as written or percent-encoded (in either case),
 * a space also as `+`, and any mix of these, since a browser encodes a path,
 * a query and a form each differently. Only these fields change; the output
 * keeps its shape. Pure.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { escapeRegExp } from '@/domain/kernel/sanitize/escape-regexp'

type RawRecord = Readonly<Record<string, unknown>>

const MASK = '***'

/** One hexadecimal digit, in either case. */
const hexDigit = (digit: string): string =>
  /[a-f]/i.test(digit) ? `[${digit.toLowerCase()}${digit.toUpperCase()}]` : digit

/** The percent-encoding of one character: `%XX` per UTF-8 byte. */
const percentEncoded = (character: string): string =>
  [...new TextEncoder().encode(character)]
    .map((byte) => {
      const hex = byte.toString(16).padStart(2, '0')
      return `%${hexDigit(hex.charAt(0))}${hexDigit(hex.charAt(1))}`
    })
    .join('')

/** Every spelling one character takes in an address. */
const characterPattern = (character: string): string => {
  const spellings = [escapeRegExp(character), percentEncoded(character)]
  return `(?:${[...spellings, ...(character === ' ' ? ['\\+'] : [])].join('|')})`
}

/** A pattern matching `value` in every spelling an address gives it, mixed ones included. */
export const addressPatternOf = (value: string): Readonly<RegExp> =>
  // eslint-disable-next-line sovrium/no-dynamic-regexp -- every character is escaped (escapeRegExp) or a fixed `%XX` / `+` alternative, and the pattern holds no quantifier, so it cannot backtrack
  new RegExp([...value].map(characterPattern).join(''), 'g')

/** A masker for `secrets`: the longest is masked first, so a secret is masked whole. */
const maskerOf = (secrets: readonly string[]): ((text: string) => string) => {
  const patterns = [...new Set(secrets.filter((secret) => secret !== ''))]
    .toSorted((a, b) => b.length - a.length)
    .map(addressPatternOf)
  return (text) => patterns.reduce((masked, pattern) => masked.replace(pattern, MASK), text)
}

/** `address` with every spelling of every one of `secrets` replaced. */
export const maskAddress = (address: string, secrets: readonly string[]): string =>
  maskerOf(secrets)(address)

/** The fields of an output or a trace entry that may name a page address. */
const ADDRESS_FIELDS = ['url', 'error'] as const

/** The lists of `METHOD address` lines an agent's output and trace keep of held requests. */
const REQUEST_LISTS = ['held', 'heldBack'] as const

const maskedEntry = (entry: RawRecord, mask: (text: string) => string): RawRecord => {
  const fields = ADDRESS_FIELDS.flatMap((field) => {
    const value = entry[field]
    return typeof value === 'string' ? [[field, mask(value)] as const] : []
  })
  const lists = REQUEST_LISTS.flatMap((field) => {
    const value = entry[field]
    return Array.isArray(value)
      ? [[field, value.map((line: unknown) => (typeof line === 'string' ? mask(line) : line))]]
      : []
  })
  const masked = [...fields, ...lists]
  return masked.length === 0 ? entry : { ...entry, ...Object.fromEntries(masked) }
}

/**
 * A browser step's output with `secrets` masked in its `url`, `error` and
 * held requests, and in those of every `trace` entry; any other value is
 * handed back as it is.
 */
export const maskBrowserAddresses = <T>(output: T, secrets: readonly string[]): T => {
  if (!isRecord(output) || secrets.length === 0) return output
  const mask = maskerOf(secrets)
  const top = maskedEntry(output, mask)
  const { trace } = top
  if (!Array.isArray(trace)) return top as T
  return {
    ...top,
    trace: trace.map((entry: unknown) => (isRecord(entry) ? maskedEntry(entry, mask) : entry)),
  } as T
}
