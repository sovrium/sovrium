/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  createLeftOutNumbersCounter,
  LEFT_OUT_NUMBERS_LIMIT,
  leavesOutTooManyNumbers,
  type LeftOutNumbersCounter,
} from './json-left-out-numbers'

/**
 * The same count (`json-left-out-numbers.ts`) over a form post, whose values
 * may each hold JSON: over a URL-encoded body as it arrives, and over the
 * values of one already read.
 */

/* eslint-disable functional/immutable-data, functional/no-expression-statements, functional/no-let, functional/no-loop-statements -- a byte decoder whose state lives in one call's closure: a fold would allocate per byte */

const PERCENT = 0x25
const PLUS = 0x2b
const SPACE = 0x20
const AMPERSAND = 0x26
const EQUALS = 0x3d

/** The value of a hexadecimal digit, or -1. */
const hexValueOf = (byte: number): number => {
  if (byte >= 0x30 && byte <= 0x39) return byte - 0x30
  const lower = byte | 0x20
  return lower >= 0x61 && lower <= 0x66 ? lower - 0x57 : -1
}

/**
 * Undoes the percent escapes of the bytes handed over, split wherever they
 * arrived: `plain` receives a character as sent, `write` one an escape spells
 * or a `%` no two hexadecimal digits follow.
 */
const createEscapeReader = (plain: (byte: number) => void, write: (byte: number) => void) => {
  // How many characters of the escape being read arrived, and its first digit as sent.
  let escaped = 0
  let firstDigit = 0
  const takePlain = (byte: number): void => {
    if (byte === PERCENT) escaped = 1
    else plain(byte)
  }
  return (byte: number): void => {
    if (escaped === 0) {
      takePlain(byte)
    } else if (hexValueOf(byte) < 0) {
      // No escape after all: its characters stand for themselves.
      write(PERCENT)
      if (escaped === 2) write(firstDigit)
      escaped = 0
      takePlain(byte)
    } else if (escaped === 1) {
      firstDigit = byte
      escaped = 2
    } else {
      write(hexValueOf(firstDigit) * 16 + hexValueOf(byte))
      escaped = 0
    }
  }
}

/**
 * A counter over a URL-encoded body: each name and each value is a text of its
 * own, its percent escapes undone as a form reader undoes them (`+` is a
 * space, a `%` no two hexadecimal digits follow stands for itself).
 */
export const createFormLeftOutNumbersCounter = (
  limit: number = LEFT_OUT_NUMBERS_LIMIT
): Pick<LeftOutNumbersCounter, 'take' | 'leftOut' | 'isOver'> => {
  const counter = createLeftOutNumbersCounter(limit)
  let decoded = new Uint8Array(0)
  let written = 0
  let inName = true
  let over = false

  const write = (byte: number): void => {
    decoded[written] = byte
    written += 1
  }
  const flush = (): void => {
    over = counter.take(decoded.subarray(0, written)) || over
    written = 0
  }
  const takePlain = (byte: number): void => {
    if (byte !== AMPERSAND && !(byte === EQUALS && inName)) {
      write(byte === PLUS ? SPACE : byte)
      return
    }
    flush()
    counter.nextText()
    inName = byte === AMPERSAND
  }
  const takeByte = createEscapeReader(takePlain, write)

  return {
    take: (bytes) => {
      // At most two characters of an escape begun in the last part are written ahead of this one.
      decoded = new Uint8Array(bytes.length + 2)
      for (const byte of bytes) {
        takeByte(byte)
        if (over) return true
      }
      flush()
      return over
    },
    leftOut: counter.leftOut,
    isOver: counter.isOver,
  }
}

/** The texts among a form's values: a value, or the values of a repeated field. */
const textsOf = (value: unknown): readonly string[] =>
  typeof value === 'string'
    ? [value]
    : Array.isArray(value)
      ? value.filter((entry): entry is string => typeof entry === 'string')
      : []

/**
 * Whether the values of a form post, once read, leave out more whole numbers
 * than one body may: asked before any of them is parsed as JSON. A file among
 * them is never read.
 */
export const formValuesLeaveOutTooMany = (fields: Readonly<Record<string, unknown>>): boolean => {
  const texts = Object.values(fields).flatMap(textsOf)
  if (texts.length === 1) return leavesOutTooManyNumbers(texts[0] ?? '')
  const counter = createLeftOutNumbersCounter()
  const encoder = new TextEncoder()
  return texts.some((text) => {
    // No object, so nothing to count.
    if (!text.includes('{')) return false
    return counter.takeText(encoder.encode(text))
  })
}
