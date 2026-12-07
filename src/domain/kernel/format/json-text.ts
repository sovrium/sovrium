/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Reading JSON from text the caller does not trust: a request body, a stored
 * cell, a header, a file, a model's reply.
 *
 * `JSON.parse` throws on text that is not JSON, so every reader wrapped it in
 * its own `try` with its own fallback. These are that `try`, once. They never
 * throw: text that is not JSON reads as `undefined` (or the fallback the
 * caller names). `JSON.parse` never produces `undefined`, so `undefined`
 * always means "not JSON", while `null` is the JSON value `null`.
 *
 * When the SHAPE matters, decode with Effect Schema instead:
 * `Schema.decodeUnknownOption(Schema.fromJsonString(S))(text)`. That is not
 * wrapped here on purpose: this module imports nothing, so an island can use
 * it without shipping the Schema runtime.
 *
 * Pure: no clock, no randomness, no I/O. Browser-safe (`TextDecoder` only).
 */

/** Text to read: a string, or UTF-8 bytes (decoded as `new TextDecoder().decode` does). */
export type JsonText = string | Uint8Array

const textOf = (text: JsonText): string =>
  typeof text === 'string' ? text : new TextDecoder().decode(text)

/**
 * The value `text` spells as JSON, or `undefined` when it is not JSON.
 *
 * ```ts
 * parseJsonText('{"a":1}') // { a: 1 }
 * parseJsonText('null')    // null
 * parseJsonText('{oops')   // undefined
 * ```
 */
export const parseJsonText = (text: JsonText): unknown => {
  try {
    return JSON.parse(textOf(text)) as unknown
  } catch {
    return undefined
  }
}

/**
 * The value `text` spells as JSON, or `fallback` when it is not JSON. Unlike
 * `parseJsonText(text) ?? fallback`, a text that spells `null` reads as `null`.
 */
export const parseJsonOr = (text: JsonText, fallback: unknown): unknown => {
  try {
    return JSON.parse(textOf(text)) as unknown
  } catch {
    return fallback
  }
}

/**
 * The JSON object `text` spells, or `undefined` when it is not JSON or spells
 * anything but an object (an array, a string, a number, `null`, a boolean).
 */
export const parseJsonRecord = (text: JsonText): Readonly<Record<string, unknown>> | undefined => {
  const parsed = parseJsonText(text)
  return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
    ? (parsed as Readonly<Record<string, unknown>>)
    : undefined
}

/**
 * Text that may hold a prototype key. `JSON.parse` decodes `\u` escapes, so
 * any escape makes the walk run (the rule `Tool.unsafeSecureJsonParse` uses).
 */
const SUSPECT = /"__proto__"\s*:|"constructor"\s*:|\\u/

/** Whether a parsed value holds an own `__proto__`, or a `constructor` carrying a `prototype`. */
const holdsPrototypeKey = (node: unknown): boolean => {
  if (node === null || typeof node !== 'object') return false
  if (Object.hasOwn(node, '__proto__')) return true
  const constructor: unknown = Object.hasOwn(node, 'constructor')
    ? (node as Readonly<Record<string, unknown>>)['constructor']
    : undefined
  if (
    typeof constructor === 'object' &&
    constructor !== null &&
    Object.hasOwn(constructor, 'prototype')
  ) {
    return true
  }
  return Object.values(node).some(holdsPrototypeKey)
}

/**
 * Like {@link parseJsonText}, and also `undefined` when the value holds an
 * own `__proto__` key, or a `constructor` object with a `prototype`, at any
 * depth: for a value that is later merged into another object
 * (`Object.assign`, a deep merge), where such a key would reach a prototype.
 * The same refusal as Effect's `Tool.unsafeSecureJsonParse`, without the throw.
 * A document too deep to walk is refused too.
 */
export const parseJsonWithoutPrototypeKeys = (text: JsonText): unknown => {
  const source = textOf(text)
  try {
    const parsed = JSON.parse(source) as unknown
    return SUSPECT.test(source) && holdsPrototypeKey(parsed) ? undefined : parsed
  } catch {
    return undefined
  }
}
