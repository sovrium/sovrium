/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * How many whole numbers the objects of a JSON text leave out below their
 * highest key, counted over its bytes as they arrive and before anything
 * parses it.
 *
 * For each object: the whole numbers missing below its highest whole-number
 * key, looking only at keys under 1,000. An object keyed 0 to 19 leaves out
 * none; `{"999":0}` leaves out 999; a key of 1,000 or more, or one that is not
 * a plain whole number (`"0999"`, `"-5"`, `"1e2"`), counts for nothing. A key
 * is read as it reads once its `\u` escapes are undone, and a repeated key is
 * one key. The counts of every object add up over the whole text.
 *
 * The text need not be complete, nor JSON at all: what stands before the first
 * mistake is counted as a parser would have read it, so a text cut short
 * counts as much as the whole. Only UTF-8 is read, as every JSON reader here
 * decodes: a byte order mark or a byte that is no UTF-8 is never a quote, a
 * brace or a digit, so it changes no count, and a UTF-16 text (which no reader
 * here parses) counts nothing.
 *
 * One pass, no recursion, and no allocation per key or per object: the open
 * objects stand in typed arrays that grow by doubling, and hold a few bytes per
 * open object and per key of one. Pure: no clock, no I/O.
 *
 * Its own module rather than a part of `json-text.ts`, which browser code
 * imports: only the server counts.
 */

/* eslint-disable functional/immutable-data, functional/no-expression-statements, functional/no-let, functional/no-loop-statements -- a byte scanner whose state lives in one call's closure: a fold would allocate per byte */

/** The most whole numbers the objects of one body may leave out, added up. */
export const LEFT_OUT_NUMBERS_LIMIT = 2_097_152

/** Keys of this value or more count for nothing. */
const KEY_CEILING = 1000

/**
 * The shortest text that can leave out more than the limit: an object leaves
 * out at most 999 numbers, and opening one takes seven characters (`{"999":`).
 */
const SHORTEST_OVER_LIMIT = Math.floor(LEFT_OUT_NUMBERS_LIMIT / (KEY_CEILING - 1)) * 7

const QUOTE = 0x22
const BACKSLASH = 0x5c
const OPEN_BRACE = 0x7b
const CLOSE_BRACE = 0x7d
const COLON = 0x3a
const DIGIT_ZERO = 0x30
const DIGIT_NINE = 0x39
const LOWER_U = 0x75

/** Where the scanner stands. */
const OUTSIDE = 0
const IN_STRING = 1
const AFTER_BACKSLASH = 2
const IN_UNICODE_ESCAPE = 3

/** What the string being read spells so far, when it is no number under a thousand. */
const NOTHING_YET = -1
const NOT_A_COUNTED_KEY = -2

/** The value of a hexadecimal digit, or -1. */
const hexValueOf = (byte: number): number => {
  if (byte >= DIGIT_ZERO && byte <= DIGIT_NINE) return byte - DIGIT_ZERO
  const lower = byte | 0x20
  return lower >= 0x61 && lower <= 0x66 ? lower - 0x57 : -1
}

/** The whole number `spelt` followed by the character `code`: one under a thousand, plainly written. */
const spellingWith = (spelt: number, code: number): number => {
  if (code < DIGIT_ZERO || code > DIGIT_NINE) return NOT_A_COUNTED_KEY
  if (spelt === NOTHING_YET) return code - DIGIT_ZERO
  // A leading zero is no plain number; a fourth digit makes a thousand or more.
  if (spelt <= 0 || spelt >= KEY_CEILING / 10) return NOT_A_COUNTED_KEY
  return spelt * 10 + (code - DIGIT_ZERO)
}

/** Where the characters from `from` on stop being a string's plain ones: at a quote, a backslash or the end. */
const plainRunEnd = (bytes: Uint8Array, from: number): number => {
  const { length } = bytes
  let index = from
  while (index < length && bytes[index] !== QUOTE && bytes[index] !== BACKSLASH) index += 1
  return index
}

/** Twice the room, what it held kept. */
const grown = <A extends Int16Array | Int32Array>(held: A): A => {
  const wider = new (held.constructor as new (length: number) => A)(held.length * 2)
  wider.set(held)
  return wider
}

/**
 * Which open object holds each key.
 *
 * `keptAt[key]` is the depth of the innermost open object holding `key`. A key
 * an inner object takes over is noted with the depth that held it, and handed
 * back when that object closes: one lookup says whether the current object
 * already holds a key, whatever is nested around it.
 */
const createKeyHolders = () => {
  const keptAt = new Int32Array(KEY_CEILING)
  let noteKeys = new Int16Array(64)
  let noteDepths = new Int32Array(64)
  let notes = 0
  return {
    /** The notes taken so far. */
    noted: (): number => notes,
    /** The object at `depth` holds `key`: `false` when it already did. */
    holds: (key: number, depth: number): boolean => {
      if (keptAt[key] === depth) return false
      if (notes === noteKeys.length) {
        noteKeys = grown(noteKeys)
        noteDepths = grown(noteDepths)
      }
      noteKeys[notes] = key
      noteDepths[notes] = keptAt[key]!
      notes += 1
      keptAt[key] = depth
      return true
    },
    /** Hand back every key noted since there were `from` notes. */
    handBack: (from: number): void => {
      while (notes > from) {
        notes -= 1
        keptAt[noteKeys[notes]!] = noteDepths[notes]!
      }
    },
  }
}

/** The open objects of the text being read, and what they leave out. */
const createOpenObjects = () => {
  const holders = createKeyHolders()
  let highest = new Int16Array(64)
  let kept = new Int16Array(64)
  let notesFrom = new Int32Array(64)
  let depth = 0
  let closedLeftOut = 0
  let openLeftOut = 0

  const close = (): void => {
    if (depth === 0) return
    const leftOut = highest[depth]! + 1 - kept[depth]!
    closedLeftOut += leftOut
    openLeftOut -= leftOut
    holders.handBack(notesFrom[depth]!)
    depth -= 1
  }

  return {
    open: (): void => {
      depth += 1
      if (depth === highest.length) {
        highest = grown(highest)
        kept = grown(kept)
        notesFrom = grown(notesFrom)
      }
      highest[depth] = -1
      kept[depth] = 0
      notesFrom[depth] = holders.noted()
    },
    /** The current object holds `key`. */
    holds: (key: number): void => {
      if (depth === 0 || !holders.holds(key, depth)) return
      const before = highest[depth]!
      kept[depth] = kept[depth]! + 1
      if (key > before) highest[depth] = key
      openLeftOut += Math.max(key, before) - before - 1
    },
    close,
    /** Close every object still open: the text ends here. */
    closeAll: (): void => {
      while (depth > 0) close()
    },
    /** What the closed objects leave out: it only grows. */
    closedLeftOut: (): number => closedLeftOut,
    /** What every object leaves out, one still open included. */
    leftOut: (): number => closedLeftOut + openLeftOut,
  }
}

/** The string being read, its escapes undone, and the whole number it spells. */
const createStringReader = () => {
  let state = OUTSIDE
  let spelt = NOT_A_COUNTED_KEY
  let escapeDigits = 0
  let escapeCode = 0

  const takeAfterBackslash = (byte: number): void => {
    state = byte === LOWER_U ? IN_UNICODE_ESCAPE : IN_STRING
    escapeDigits = 0
    escapeCode = 0
    // Every other escape spells a character that is no digit.
    if (byte !== LOWER_U) spelt = NOT_A_COUNTED_KEY
  }

  const takeEscapeDigit = (byte: number): void => {
    const digit = hexValueOf(byte)
    escapeCode = escapeCode * 16 + Math.max(digit, 0)
    escapeDigits += 1
    if (digit < 0) spelt = NOT_A_COUNTED_KEY
    if (digit >= 0 && escapeDigits < 4) return
    if (digit >= 0) spelt = spellingWith(spelt, escapeCode)
    state = IN_STRING
  }

  return {
    isOutside: (): boolean => state === OUTSIDE,
    /** Whether only its end and its escapes still matter: it spells no key. */
    isSkippable: (): boolean => spelt === NOT_A_COUNTED_KEY && state === IN_STRING,
    begin: (): void => {
      state = IN_STRING
      spelt = NOTHING_YET
    },
    take: (byte: number): void => {
      if (state === AFTER_BACKSLASH) takeAfterBackslash(byte)
      else if (state === IN_UNICODE_ESCAPE) takeEscapeDigit(byte)
      else if (byte === QUOTE) state = OUTSIDE
      else if (byte === BACKSLASH) state = AFTER_BACKSLASH
      else spelt = spellingWith(spelt, byte)
    },
    /** What the last string spelt, forgotten once asked. */
    spelling: (): number => {
      const last = spelt
      spelt = NOT_A_COUNTED_KEY
      return last
    },
    reset: (): void => {
      state = OUTSIDE
      spelt = NOT_A_COUNTED_KEY
    },
  }
}

/** Counts the numbers left out over a text handed over in parts. */
export interface LeftOutNumbersCounter {
  /**
   * Read the next bytes, split wherever they arrived. `true` as soon as the
   * objects already closed leave out more than the limit, whatever follows:
   * nothing more needs to be read.
   */
  readonly take: (bytes: Uint8Array) => boolean
  /** The numbers left out so far, by the objects still open too. */
  readonly leftOut: () => number
  /** Whether the text read so far leaves out more than the limit. */
  readonly isOver: () => boolean
  /** One text ends here and another begins: the count goes on, nothing else is carried over. */
  readonly nextText: () => void
  /** Read one whole text of its own: whether the count is then over the limit. */
  readonly takeText: (text: string | Uint8Array) => boolean
}

/** The parts a text is encoded in, so a long one is never copied whole. */
const TEXT_PART = 16 * 1024

/** A counter at the start of a text. */
export const createLeftOutNumbersCounter = (
  limit: number = LEFT_OUT_NUMBERS_LIMIT
): LeftOutNumbersCounter => {
  const objects = createOpenObjects()
  const string = createStringReader()

  const takeOutside = (byte: number): void => {
    if (byte === QUOTE) string.begin()
    if (byte === OPEN_BRACE) objects.open()
    if (byte === CLOSE_BRACE) objects.close()
    if (byte !== COLON) return
    const spelt = string.spelling()
    if (spelt >= 0) objects.holds(spelt)
  }

  const take = (bytes: Uint8Array): boolean => {
    const { length } = bytes
    let index = 0
    while (index < length) {
      const byte = bytes[index]!
      index += 1
      if (string.isOutside()) {
        takeOutside(byte)
        if (byte === CLOSE_BRACE && objects.closedLeftOut() > limit) return true
      } else {
        string.take(byte)
        if (string.isSkippable()) index = plainRunEnd(bytes, index)
      }
    }
    return objects.closedLeftOut() > limit
  }
  const isOver = (): boolean => objects.leftOut() > limit
  const nextText = (): void => {
    objects.closeAll()
    string.reset()
  }

  return {
    take,
    leftOut: objects.leftOut,
    isOver,
    nextText,
    takeText: (text) => {
      nextText()
      if (typeof text !== 'string') return take(text) || isOver()
      const encoder = new TextEncoder()
      for (let from = 0; from < text.length; from += TEXT_PART) {
        if (take(encoder.encode(text.slice(from, from + TEXT_PART)))) return true
      }
      return isOver()
    },
  }
}

/**
 * Whether the objects of a JSON text a caller sent leave out more whole numbers
 * than the limit: asked before that text is parsed. A text too short to reach
 * the limit is not read.
 */
export const leavesOutTooManyNumbers = (text: string | Uint8Array): boolean =>
  text.length >= SHORTEST_OVER_LIMIT && createLeftOutNumbersCounter().takeText(text)
