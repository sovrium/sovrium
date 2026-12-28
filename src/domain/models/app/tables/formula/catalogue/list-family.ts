/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The reference implementations of the list, regular-expression, record and
 * attachment families that take values only. The list
 * functions over `current` (`map`, `filter`, `some`, `every`, `find`,
 * `findIndex`), `LOOKUP`, `let` and the random draws need the evaluator or the
 * engine, and come with them.
 *
 * A regular expression runs on the kernel's linear matcher, after the shared
 * shape check, over at most 32 KB of text, its steps charged to the meter.
 */

import { parseSentJsonOr } from '@/domain/kernel/format/sent-json-text'
import { golden, implementation, type CatalogueImplementation } from './catalogue-implementation'
import { replaceMatches, runFormulaPattern, type Replaced } from './formula-pattern-service'
import {
  codePointCount,
  textStepsOf,
  UNMETERED,
  withinTextCap,
  type FormulaMeter,
} from './formula-text-service'
import {
  BLANK,
  bool,
  error,
  firstError,
  isBlank,
  list,
  num,
  textPointsOf,
  textUnitsOf,
  toNumber,
  toText,
  tooLong,
  txt,
  wrongType,
  type FormulaValue,
} from './formula-value'
import { compareValues } from './logical-family'
import type { PatternMatch } from '@/domain/kernel/matching/linear-pattern'

const ERR = error('ERROR()')

/** The first argument as a list (a blank reads as no element), the rest as given. */
const overList =
  (
    compute: (
      items: readonly FormulaValue[],
      rest: readonly FormulaValue[],
      meter: FormulaMeter
    ) => FormulaValue
  ) =>
  ([first = BLANK, ...rest]: readonly FormulaValue[], meter = UNMETERED): FormulaValue => {
    const failed = firstError([first, ...rest])
    if (failed !== undefined) return failed
    if (first.kind === 'blank') return compute([], rest, meter)
    return first.kind === 'list' ? compute(first.value, rest, meter) : wrongType()
  }

/** A list built from `items`, each element it holds charged before it is built. */
const producedList = (
  items: () => readonly FormulaValue[],
  count: number,
  meter: FormulaMeter
): FormulaValue => (meter.take(count) ? list(items()) : wrongType())

/** A list's texts joined by `separator`, judged against the cap and charged before they are joined. */
const joinedList = (
  items: readonly FormulaValue[],
  separator: string,
  meter: FormulaMeter
): FormulaValue => {
  const gaps = Math.max(items.length - 1, 0)
  const points =
    items.reduce((total, item) => total + textPointsOf(item), 0) + gaps * codePointCount(separator)
  if (!withinTextCap(points)) return tooLong()
  const units =
    items.reduce((total, item) => total + textUnitsOf(item), 0) + gaps * separator.length
  return meter.take(textStepsOf(units)) ? txt(items.map(toText).join(separator)) : wrongType()
}

/**
 * A value's key for deduplication: its kind and its value, so two values are
 * the same exactly when they are of one kind and hold one value (an error by
 * its cause and code, a list by its elements' keys).
 */
const keyOf = (value: FormulaValue): string => KEYS[value.kind](value as never)

/** The key of each kind of value. */
const KEYS: {
  readonly [Kind in FormulaValue['kind']]: (value: Extract<FormulaValue, { kind: Kind }>) => string
} = {
  blank: () => 'b',
  error: (value) => `e${value.cause}|${'code' in value ? String(value.code) : ''}`,
  number: (value) => `n${numberKey(value.value)}`,
  boolean: (value) => (value.value ? 'T' : 'F'),
  datetime: (value) => `i${value.value}`,
  text: (value) => `t${value.value}`,
  date: (value) => `d${value.value}`,
  list: (value) => `l${value.value.length}[${value.value.map(keyOf).join('\u0000')}]`,
}

/** A number's key: `-0` and `0` are one value, as JSON wrote them. */
const numberKey = (value: number): string => (Object.is(value, -0) ? '0' : String(value))

/** The first of each value, in order: one pass, each value looked up by its key in a set. */
const unique = (items: readonly FormulaValue[]): readonly FormulaValue[] => {
  const seen = new Set<string>()
  return items.filter((item) => {
    const key = keyOf(item)
    if (seen.has(key)) return false
    // eslint-disable-next-line functional/immutable-data, functional/no-expression-statements -- the pass's own set of keys, local to one call
    seen.add(key)
    return true
  })
}

/**
 * A list whose elements are picked from a list already counted (a slice, the
 * non-empty ones, the flattened ones): its elements charged before the list
 * is made.
 */
const chargedList = (items: readonly FormulaValue[], meter: FormulaMeter): FormulaValue =>
  meter.take(items.length) ? list(items) : wrongType()

const flatten = (items: readonly FormulaValue[]): readonly FormulaValue[] =>
  items.flatMap((item) => (item.kind === 'list' ? flatten(item.value) : [item]))

/** `ARRAYSLICE(l, start[, end])`: 1-based, end included (Airtable). */
const slice1 = overList((items, [start = BLANK, end = BLANK], meter) => {
  const from = toNumber(start)
  const to = isBlank(end) ? items.length : toNumber(end)
  if (from === undefined || to === undefined) return wrongType()
  const first = from < 0 ? items.length + from : from - 1
  const last = to < 0 ? items.length + to + 1 : to
  return chargedList(items.slice(Math.max(0, first), last), meter)
})

/** `slice(l, start[, end])`: 0-based, end excluded (Notion). */
const slice0 = overList((items, [start = BLANK, end = BLANK], meter) => {
  const from = toNumber(start)
  const to = isBlank(end) ? items.length : toNumber(end)
  return from === undefined || to === undefined
    ? wrongType()
    : chargedList(items.slice(Math.trunc(from), Math.trunc(to)), meter)
})

const at = overList((items, [index = BLANK]) => {
  const position = toNumber(index)
  if (position === undefined) return wrongType()
  return items.at(Math.trunc(position)) ?? BLANK
})

/**
 * `INDEX(l, n[, column])` over a list: its `n`th element, counted from 1; a
 * column other than 1 or past the end is blank, a position under 1 the wrong
 * type. A sheet reads a range through `INDEX` itself, one cell only.
 */
const indexFromOne = overList((items, [row = BLANK, column = BLANK]) => {
  const position = toNumber(row)
  const across = isBlank(column) ? 1 : toNumber(column)
  if (position === undefined || across === undefined) return wrongType()
  const n = Math.trunc(position)
  if (n < 1 || Math.trunc(across) < 1) return wrongType()
  return Math.trunc(across) === 1 ? (items[n - 1] ?? BLANK) : BLANK
})

const sortValues = overList((items, _, meter) =>
  producedList(
    () => items.toSorted((left, right) => compareValues(left, right) ?? 0),
    items.length,
    meter
  )
)

/**
 * A pattern function: its pattern run on the linear matcher under the meter.
 * A pattern that cannot run, or too long a text, is the wrong type; a meter
 * that refuses gives the same error, never a partial value.
 */
const regexOver =
  (
    compute: (
      text: string,
      matches: readonly PatternMatch[],
      rest: readonly string[],
      meter: FormulaMeter
    ) => FormulaValue
  ) =>
  (args: readonly FormulaValue[], meter = UNMETERED): FormulaValue => {
    const failed = firstError(args)
    if (failed !== undefined) return failed
    if (args.some(isBlank)) return BLANK
    const [text = '', source = '', ...rest] = args.map(toText)
    const matches = runFormulaPattern(text, source, meter)
    return typeof matches === 'string' ? wrongType() : compute(text, matches, rest, meter)
  }

/** A replacement's value: its text, too long past the cap, the wrong type once the meter refused. */
const replacedValue = (replaced: Replaced): FormulaValue => {
  if (replaced === 'tooLong') return tooLong()
  return replaced === 'over' ? wrongType() : txt(replaced.text)
}

/** Marks a file value that is no JSON. */
const NOT_JSON = Symbol('not-json')

const fileField =
  (key: string, read: (value: unknown) => FormulaValue) =>
  ([file = BLANK]: readonly FormulaValue[]): FormulaValue => {
    if (file.kind !== 'text') return file.kind === 'blank' ? BLANK : wrongType()
    // Text that is no JSON, or the JSON `null`, is no file; any other JSON value is read.
    const parsed = parseSentJsonOr(file.value, NOT_JSON)
    if (parsed === NOT_JSON || parsed === null) return wrongType()
    const value = (parsed as Readonly<Record<string, unknown>>)[key]
    return value === undefined ? BLANK : read(value)
  }

const asText = (value: unknown): FormulaValue => (typeof value === 'string' ? txt(value) : BLANK)
const asNumber = (value: unknown): FormulaValue => (typeof value === 'number' ? num(value) : BLANK)

export const LIST_FAMILY: readonly CatalogueImplementation[] = [
  implementation(
    'ARRAYJOIN',
    overList((items, [separator = BLANK], meter) =>
      joinedList(items, isBlank(separator) ? ', ' : toText(separator), meter)
    ),
    [
      golden([['a', 'b'], '/'], 'a/b'),
      golden([['a', 'b']], 'a, b'),
      golden([BLANK], ''),
      golden([ERR], ERR),
    ]
  ),
  implementation(
    'ARRAYUNIQUE',
    overList((items, _, meter) => {
      const kept = unique(items)
      return producedList(() => kept, kept.length, meter)
    }),
    [golden([['a', 'b', 'a']], ['a', 'b']), golden([BLANK], [])]
  ),
  implementation(
    'ARRAYCOMPACT',
    overList((items, _, meter) =>
      chargedList(
        items.filter((item) => !isBlank(item) && !(item.kind === 'text' && item.value === '')),
        meter
      )
    ),
    [golden([['a', BLANK, '', 'b']], ['a', 'b']), golden([BLANK], [])]
  ),
  implementation(
    'ARRAYFLATTEN',
    overList((items, _, meter) => chargedList(flatten(items), meter)),
    [golden([[['a', ['b']], 'c']], ['a', 'b', 'c']), golden([BLANK], [])]
  ),
  implementation('ARRAYSLICE', slice1, [
    golden([['a', 'b', 'c', 'd'], 2, 3], ['b', 'c']),
    golden([['a', 'b'], 2], ['b']),
    golden([BLANK, 1], []),
  ]),
  implementation('slice', slice0, [
    golden([['a', 'b', 'c'], 1, 2], ['b']),
    golden([['a', 'b'], 1], ['b']),
    golden([BLANK, 0], []),
  ]),
  implementation('at', at, [
    golden([BLANK, 0], BLANK),
    golden([['a', 'b'], 0], 'a'),
    golden([['a', 'b'], -1], 'b'),
    golden([['a'], 5], BLANK),
  ]),
  implementation('INDEX', indexFromOne, [
    golden([BLANK, 1], BLANK),
    golden([['a', 'b'], 1], 'a'),
    golden([['a', 'b'], 2.9], 'b'),
    golden([['a'], 5], BLANK),
    golden([['a'], 0], wrongType()),
    golden([['a'], 1, 2], BLANK),
  ]),
  implementation(
    'first',
    overList((items) => items[0] ?? BLANK),
    [golden([['a', 'b']], 'a'), golden([[]], BLANK), golden([BLANK], BLANK)]
  ),
  implementation(
    'last',
    overList((items) => items.at(-1) ?? BLANK),
    [golden([['a', 'b']], 'b'), golden([[]], BLANK), golden([BLANK], BLANK)]
  ),
  implementation('sort', sortValues, [
    golden([['c', 'a', 'b']], ['a', 'b', 'c']),
    golden([[3, 1]], [1, 3]),
    golden([BLANK], []),
  ]),
  implementation(
    'reverse',
    overList((items, _, meter) => producedList(() => items.toReversed(), items.length, meter)),
    [golden([['a', 'b']], ['b', 'a']), golden([BLANK], [])]
  ),
  implementation(
    'includes',
    overList((items, [needle = BLANK]) =>
      bool(items.some((item) => compareValues(item, needle) === 0))
    ),
    [
      golden([['red', 'blue'], 'blue'], true),
      golden([['red'], 'Red'], false),
      golden([BLANK, 'x'], false),
    ]
  ),
  implementation(
    'MULTI_DROPDOWN_ICONTAINS',
    overList((items, [needle = BLANK]) =>
      bool(items.some((item) => toText(item).toLowerCase() === toText(needle).toLowerCase()))
    ),
    [golden([['Red'], 'red'], true), golden([BLANK, 'x'], false)]
  ),
  implementation(
    'COUNTCHOICE',
    overList((items) => num(items.length)),
    [golden([['a', 'b']], 2), golden([BLANK], 0)]
  ),
  implementation(
    'FILE_COUNT',
    overList((items) => num(items.length)),
    [golden([['{}', '{}']], 2), golden([BLANK], 0)]
  ),

  implementation(
    'REGEX_MATCH',
    regexOver((_text, matches) => bool(matches.length > 0)),
    [
      golden(['ana@example.com', '^[^@]+@[^@]+$'], true),
      golden(['abc', '^b'], false),
      golden(['aa', '(a+)+'], true),
      golden(['aa', String.raw`(a)\1`], wrongType()),
      golden([BLANK, 'a'], BLANK),
    ]
  ),
  implementation(
    'REGEX_EXTRACT',
    regexOver((_text, [first]) => txt(first?.captures[0] ?? '')),
    [
      golden(['Order 42 shipped', '[0-9]+'], '42'),
      golden(['none', '[0-9]+'], ''),
      golden([BLANK, 'a'], BLANK),
    ]
  ),
  implementation(
    'REGEX_REPLACE',
    regexOver((text, matches, [fresh = ''], meter) =>
      replacedValue(replaceMatches(text, matches, fresh, meter))
    ),
    [golden(['a1b22', '[0-9]+', '#'], 'a#b#'), golden([BLANK, 'a', 'b'], BLANK)]
  ),
  implementation(
    'REGEX_REPLACE_FIRST',
    regexOver((text, matches, [fresh = ''], meter) =>
      replacedValue(replaceMatches(text, matches.slice(0, 1), fresh, meter))
    ),
    [golden(['a1b22', '[0-9]+', '#'], 'a#b22'), golden([BLANK, 'a', 'b'], BLANK)]
  ),

  implementation('NAME', fileField('name', asText), [
    golden(['{"name":"Ana Ruiz"}'], 'Ana Ruiz'),
    golden([BLANK], BLANK),
  ]),
  implementation('GET_FILE_VISIBLE_NAME', fileField('name', asText), [
    golden(['{"name":"menu.pdf"}'], 'menu.pdf'),
    golden([BLANK], BLANK),
  ]),
  implementation('GET_FILE_MIME_TYPE', fileField('mimeType', asText), [
    golden(['{"mimeType":"image/png"}'], 'image/png'),
    golden([BLANK], BLANK),
  ]),
  implementation('GET_FILE_SIZE', fileField('size', asNumber), [
    golden([BLANK], BLANK),
    golden(['{"size":2048}'], 2048),
    golden(['{}'], BLANK),
  ]),
  implementation(
    'IS_IMAGE',
    fileField('mimeType', (value) => bool(typeof value === 'string' && value.startsWith('image/'))),
    [
      golden(['{"mimeType":"image/png"}'], true),
      golden(['{"mimeType":"text/plain"}'], false),
      golden([BLANK], BLANK),
    ]
  ),
  implementation('GET_IMAGE_WIDTH', fileField('width', asNumber), [
    golden(['{"width":640}'], 640),
    golden([BLANK], BLANK),
  ]),
  implementation('GET_IMAGE_HEIGHT', fileField('height', asNumber), [
    golden(['{"height":480}'], 480),
    golden([BLANK], BLANK),
  ]),
]
