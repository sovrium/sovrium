/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The reference implementations of the text family.
 * Positions are 1-based and counted in characters (code points), as PostgreSQL's
 * `strpos`; `FIND` is case-sensitive and gives 0 when absent, `SEARCH` ignores
 * case and gives blank when absent; a text result over 32 KB is an error.
 */

import { golden, implementation, type CatalogueImplementation } from './catalogue-implementation'
import {
  codePointCount,
  occurrencesOf,
  pointsBefore,
  reversedText,
  slicePoints,
  textStepsOf,
  unitAfterPoints,
  unitOfLastPoints,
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

const ERR = error('ERROR()')
const TOO_LONG = tooLong()

/** The most elements a list a formula computes may hold. */
const LIST_CAP = 100_000

/**
 * Charges a text of `units` code units before it is built; `false` once the
 * meter refuses, the caller then answers at once and builds nothing.
 */
const produces = (meter: FormulaMeter, units: number): boolean => meter.take(textStepsOf(units))

/** What an implementation answers once its meter refused: never stored, the batch is refused. */
const GAVE_UP = wrongType()

type Compute = (
  texts: readonly string[],
  numbers: readonly (number | undefined)[],
  meter: FormulaMeter
) => FormulaValue

/** The arguments as texts and numbers by position: blank in, blank out; an error passes. */
const reading =
  (compute: Compute) =>
  (args: readonly FormulaValue[], meter: FormulaMeter = UNMETERED): FormulaValue => {
    const failed = firstError(args)
    if (failed !== undefined) return failed
    if (args.some(isBlank)) return BLANK
    return compute(args.map(toText), args.map(toNumber), meter)
  }

/** A count argument: a whole number of 0 or more, else the wrong type. */
const count = (value: number | undefined): number | undefined =>
  value === undefined || value < 0 ? undefined : Math.trunc(value)

/** `text[from, to)` in code units, charged before it is cut. */
const cut = (text: string, from: number, to: number, meter: FormulaMeter): FormulaValue =>
  produces(meter, to - from) ? txt(text.slice(from, to)) : GAVE_UP

const left = reading(([text = ''], [, n], meter) => {
  const take = count(n ?? 1)
  return take === undefined ? wrongType() : cut(text, 0, unitAfterPoints(text, take), meter)
})

const right = reading(([text = ''], [, n], meter) => {
  const take = count(n ?? 1)
  return take === undefined
    ? wrongType()
    : cut(text, unitOfLastPoints(text, take), text.length, meter)
})

/** `MID(t, start, n)` and `SUBSTRING(t, start[, n])`: 1-based, in characters. */
const mid = reading(([text = ''], [, start, n], meter) => {
  const from = start === undefined ? undefined : Math.trunc(start)
  const take = n === undefined ? Number.POSITIVE_INFINITY : count(n)
  if (from === undefined || take === undefined) return wrongType()
  const first = Math.max(from, 1)
  const span = Math.max(from + take - first, 0)
  const begin = unitAfterPoints(text, first - 1)
  return cut(text, begin, unitAfterPoints(text, span, begin), meter)
})

/**
 * Where `needle` starts in `hay` from the 1-based code point `from`, or 0:
 * the engine's own search on UTF-16 text, linear in the two texts, the match
 * given in code points by counting those before it.
 */
const position = (hay: string, needle: string, from: number): number => {
  if (needle === '') return from
  const at = hay.indexOf(needle, unitAfterPoints(hay, from - 1))
  return at === -1 ? 0 : pointsBefore(hay, at) + 1
}

const startOf = (from: number | undefined): number => Math.max(1, Math.trunc(from ?? 1))

const find = reading(([needle = '', hay = ''], [, , from]) =>
  num(position(hay, needle, startOf(from)))
)

/** `SEARCH`: case ignored, each text lowered once. */
const search = reading(([needle = '', hay = ''], [, , from]) => {
  const at = position(hay.toLowerCase(), needle.toLowerCase(), startOf(from))
  return at === 0 ? BLANK : num(at)
})

/**
 * `text` with every non-overlapping `old` replaced by `fresh`: the
 * occurrences counted first, in one linear pass, so the result's length is
 * judged against the cap and charged before it is joined.
 */
const replacedEvery = (
  text: string,
  old: string,
  fresh: string,
  meter: FormulaMeter
): FormulaValue => {
  if (old === '') return produces(meter, text.length) ? txt(text) : GAVE_UP
  const times = occurrencesOf(text, old)
  const points = codePointCount(text) + times * (codePointCount(fresh) - codePointCount(old))
  if (!withinTextCap(points)) return TOO_LONG
  const units = text.length + times * (fresh.length - old.length)
  return produces(meter, units) ? txt(text.split(old).join(fresh)) : GAVE_UP
}

/** `REPLACE(t, start, n, new)`: `n` code points from `start` replaced, judged before it is joined. */
const replaceSpan = (args: readonly FormulaValue[], meter: FormulaMeter): FormulaValue =>
  reading(([text = ''], [, start, n]) => {
    const fresh = toText(args[3] ?? BLANK)
    const from = start === undefined ? undefined : Math.trunc(start) - 1
    const take = count(n)
    if (from === undefined || from < 0 || take === undefined) return wrongType()
    const head = unitAfterPoints(text, from)
    const tail = unitAfterPoints(text, take, head)
    const points =
      pointsBefore(text, head) + codePointCount(fresh) + codePointCount(text.slice(tail))
    if (!withinTextCap(points)) return TOO_LONG
    const units = head + fresh.length + (text.length - tail)
    return produces(meter, units)
      ? txt(`${text.slice(0, head)}${fresh}${text.slice(tail)}`)
      : GAVE_UP
  })(args.slice(0, 3), meter)

/** `REPLACE(t, old, new)` replaces every `old`; `REPLACE(t, start, n, new)` a span. */
const replace = (args: readonly FormulaValue[], meter: FormulaMeter = UNMETERED): FormulaValue =>
  args.length === 4
    ? replaceSpan(args, meter)
    : reading(([text = '', old = '', fresh = ''], _, metered) =>
        replacedEvery(text, old, fresh, metered)
      )(args, meter)

/** The `which`-th occurrence of `old` replaced, found by walking the occurrences. */
const replacedNth = (
  { text, old, fresh }: { readonly text: string; readonly old: string; readonly fresh: string },
  which: number,
  meter: FormulaMeter
): FormulaValue => {
  const at = nthIndexOf(text, old, which)
  if (at === -1) return produces(meter, text.length) ? txt(text) : GAVE_UP
  const points = codePointCount(text) + codePointCount(fresh) - codePointCount(old)
  if (!withinTextCap(points)) return TOO_LONG
  return produces(meter, text.length + fresh.length - old.length)
    ? txt(`${text.slice(0, at)}${fresh}${text.slice(at + old.length)}`)
    : GAVE_UP
}

/** The code unit the `which`-th non-overlapping `part` starts at, or -1, walking the occurrences once. */
const nthIndexOf = (text: string, part: string, which: number): number => {
  /* eslint-disable functional/no-let, functional/no-loop-statements, functional/no-expression-statements -- as many turns as occurrences, never a recursion that deep */
  let at = text.indexOf(part)
  for (let left = which; at !== -1 && left > 1; left -= 1) at = text.indexOf(part, at + part.length)
  /* eslint-enable functional/no-let, functional/no-loop-statements, functional/no-expression-statements -- the walk ends here */
  return at
}

/** `SUBSTITUTE(t, old, new[, nth])`: every occurrence, or only the nth. */
const substitute = reading(([text = '', old = '', fresh = ''], [, , , nth], meter) => {
  if (old === '') return produces(meter, text.length) ? txt(text) : GAVE_UP
  if (nth === undefined) return replacedEvery(text, old, fresh, meter)
  const which = Math.trunc(nth)
  return which < 1 ? wrongType() : replacedNth({ text, old, fresh }, which, meter)
})

/** `REPT(t, n)`: judged against the cap before it is repeated. */
const repeat = reading(([text = ''], [, n], meter) => {
  const times = count(n)
  if (times === undefined) return wrongType()
  if (text === '' || times === 0) return txt('')
  if (!withinTextCap(codePointCount(text) * times)) return TOO_LONG
  return produces(meter, text.length * times) ? txt(text.repeat(times)) : GAVE_UP
})

/** The texts `values` join, with `separator` between, judged against the cap and charged before they are joined. */
const joined = (texts: readonly string[], separator: string, meter: FormulaMeter): FormulaValue => {
  const gaps = Math.max(texts.length - 1, 0)
  const points =
    texts.reduce((total, each) => total + codePointCount(each), 0) +
    gaps * codePointCount(separator)
  if (!withinTextCap(points)) return TOO_LONG
  const units = texts.reduce((total, each) => total + each.length, 0) + gaps * separator.length
  return produces(meter, units) ? txt(texts.join(separator)) : GAVE_UP
}

/** `TEXTJOIN(sep, skipEmpty, …)`. */
const textJoin = (
  [separator = BLANK, skip = BLANK, ...rest]: readonly FormulaValue[],
  meter: FormulaMeter = UNMETERED
): FormulaValue => {
  const failed = firstError([separator, skip, ...rest])
  if (failed !== undefined) return failed
  const values = rest.flatMap((value) => (value.kind === 'list' ? value.value : [value]))
  const skipEmpty = skip.kind === 'boolean' ? skip.value : (toNumber(skip) ?? 0) !== 0
  const kept = values.filter((value) => !skipEmpty || textUnitsOf(value) !== 0)
  if (!withinTextCap(kept.reduce((total, value) => total + textPointsOf(value), 0))) {
    return TOO_LONG
  }
  return joined(kept.map(toText), toText(separator), meter)
}

/** `CONCAT(…)`: a blank is empty text, a list is its values joined. */
const concat = (args: readonly FormulaValue[], meter: FormulaMeter = UNMETERED): FormulaValue => {
  const failed = firstError(args)
  if (failed !== undefined) return failed
  if (!withinTextCap(args.reduce((total, value) => total + textPointsOf(value), 0))) {
    return TOO_LONG
  }
  return joined(args.map(toText), '', meter)
}

/** `LEN(x)`: characters of a text, elements of a list. */
const length = ([argument = BLANK]: readonly FormulaValue[]): FormulaValue => {
  if (argument.kind === 'list') return num(argument.value.length)
  return argument.kind === 'blank' || argument.kind === 'error'
    ? argument
    : num(textPointsOf(argument))
}

/**
 * Pad `text` to `n` characters with `fill`, before or after; a longer text is
 * cut, as PostgreSQL's LPAD does. A target past the cap is the size error at
 * once, allocating nothing.
 */
const pad = (before: boolean) =>
  reading(([text = '', , fill = ' '], [, n], meter) => {
    const target = count(n)
    if (target === undefined) return wrongType()
    if (!withinTextCap(target)) return TOO_LONG
    const points = codePointCount(text)
    if (points >= target) return cut(text, 0, unitAfterPoints(text, target), meter)
    return fill === '' ? txt(text) : padded({ text, fill, missing: target - points, before }, meter)
  })

/** `text` with `missing` code points of `fill` repeated before or after it, charged before it is built. */
const padded = (
  {
    text,
    fill,
    missing,
    before,
  }: {
    readonly text: string
    readonly fill: string
    readonly missing: number
    readonly before: boolean
  },
  meter: FormulaMeter
): FormulaValue => {
  const repeated = fill.repeat(Math.ceil(missing / codePointCount(fill)))
  if (!produces(meter, text.length + repeated.length)) return GAVE_UP
  const padding = slicePoints(repeated, 0, missing)
  return txt(before ? `${padding}${text}` : `${text}${padding}`)
}

/** The code unit the `which`-th part of `text` starts at, split on a non-empty `separator`; -1 past the last. */
const partStart = (text: string, separator: string, which: number): number => {
  if (which === 1) return 0
  const before = nthIndexOf(text, separator, which - 1)
  return before === -1 ? -1 : before + separator.length
}

/** `SPLIT_PART(t, sep, n)`: the `n`th part, found by walking the separators. */
const splitPart = reading(([text = '', separator = ''], [, , n], meter) => {
  const which = n === undefined ? undefined : Math.trunc(n)
  if (which === undefined || which < 1) return wrongType()
  if (separator === '') return which === 1 ? cut(text, 0, text.length, meter) : txt('')
  const from = partStart(text, separator, which)
  if (from === -1) return txt('')
  const end = text.indexOf(separator, from)
  return cut(text, from, end === -1 ? text.length : end, meter)
})

/** `SPLIT(t[, sep])`: a list of texts, split on a comma by default (Zapier); at most 100,000 of them. */
const split = reading(([text = '', separator = ','], _, meter) => {
  const parts = separator === '' ? text.length : occurrencesOf(text, separator) + 1
  if (parts > LIST_CAP) return TOO_LONG
  return meter.take(parts) ? list(text.split(separator).map(txt)) : GAVE_UP
})

/** `CHR(n)`: the character of a code point; under 1, past U+10FFFF or a surrogate is the wrong type. */
const character = reading((_, [code], meter) => {
  const point = code === undefined ? undefined : Math.trunc(code)
  if (point === undefined || point < 1 || point > 0x10_ff_ff) return wrongType()
  if (point >= 0xd8_00 && point <= 0xdf_ff) return wrongType()
  return produces(meter, 2) ? txt(String.fromCodePoint(point)) : GAVE_UP
})

/** An encoding of the URI functions: a text holding a lone surrogate is the wrong type, never a throw. */
const encoding = (encode: (text: string) => string) =>
  reading(([text = ''], _, meter) => {
    if (!text.isWellFormed()) return wrongType()
    if (!produces(meter, text.length * 9)) return GAVE_UP
    return txt(encode(text))
  })

/** A text transformed whole (case, trim): the size error past the cap, judged before it is built. */
const whole = (transform: (text: string) => string) =>
  reading(([text = ''], _, meter) => {
    if (!withinTextCap(codePointCount(text))) return TOO_LONG
    return produces(meter, text.length) ? txt(transform(text)) : GAVE_UP
  })

const T_OF = ([argument = BLANK]: readonly FormulaValue[]): FormulaValue =>
  argument.kind === 'text' ? argument : txt('')

export const TEXT_FAMILY: readonly CatalogueImplementation[] = [
  implementation('CONCAT', concat, [
    golden(['Inès', ' ', BLANK, 'Moreau'], 'Inès Moreau'),
    golden([7.5, ' h'], '7.5 h'),
    golden([true], 'true'),
    golden(['a', ERR], ERR),
  ]),
  implementation('LEN', length, [
    golden(['café'], 4),
    golden([['a', 'b']], 2),
    golden([BLANK], BLANK),
  ]),
  implementation('LEFT', left, [
    golden(['Lyon', 2], 'Ly'),
    golden(['Lyon'], 'L'),
    golden([BLANK, 2], BLANK),
    golden(['Lyon', -1], wrongType()),
  ]),
  implementation('RIGHT', right, [
    golden(['Lyon', 2], 'on'),
    golden(['Lyon', 0], ''),
    golden([BLANK], BLANK),
  ]),
  implementation('MID', mid, [
    golden(['Sovrium', 2, 3], 'ovr'),
    golden(['ab', 5, 2], ''),
    golden([BLANK, 1, 1], BLANK),
  ]),
  implementation('SUBSTRING', mid, [
    golden(['FR-221', 4], '221'),
    golden(['FR-221', 1, 2], 'FR'),
    golden([BLANK, 1], BLANK),
  ]),
  implementation('FIND', find, [
    golden(['Brown', 'The Brown Fox'], 5),
    golden(['brown', 'The Brown Fox'], 0),
    golden(['o', 'foo', 3], 3),
    golden([BLANK, 'x'], BLANK),
  ]),
  implementation('SEARCH', search, [
    golden(['brown', 'The Brown Fox'], 5),
    golden(['cat', 'dog'], BLANK),
    golden([BLANK, 'x'], BLANK),
  ]),
  implementation('REPLACE', replace, [
    golden(['a-b-c', '-', '/'], 'a/b/c'),
    golden(['Sovrium', 1, 3, 'Lib'], 'Librium'),
    golden([BLANK, '-', '/'], BLANK),
  ]),
  implementation('SUBSTITUTE', substitute, [
    golden(['a-b-c', '-', '/'], 'a/b/c'),
    golden(['a-b-c', '-', '/', 2], 'a-b/c'),
    golden([BLANK, '-', '/'], BLANK),
  ]),
  implementation('REPT', repeat, [
    golden(['-*', 3], '-*-*-*'),
    golden(['-*', 20_000], TOO_LONG),
    golden([BLANK, 2], BLANK),
  ]),
  implementation(
    'TRIM',
    whole((text) => text.trim()),
    [golden(['  a b  '], 'a b'), golden([BLANK], BLANK)]
  ),
  implementation(
    'UPPER',
    whole((text) => text.toUpperCase()),
    [golden(['lyon'], 'LYON'), golden([BLANK], BLANK)]
  ),
  implementation(
    'LOWER',
    whole((text) => text.toLowerCase()),
    [golden(['LYON'], 'lyon'), golden([BLANK], BLANK)]
  ),
  implementation('T', T_OF, [golden(['a'], 'a'), golden([1], ''), golden([BLANK], '')]),
  implementation(
    'TOTEXT',
    whole((text) => text),
    [golden([12.5], '12.5'), golden([false], 'false'), golden([BLANK], BLANK)]
  ),
  implementation('TEXTJOIN', textJoin, [
    golden([', ', true, 'a', '', 'b'], 'a, b'),
    golden(['/', false, 'a', BLANK, 'b'], 'a//b'),
    golden(['/', true, ERR], ERR),
  ]),
  implementation('ENCODE_URL_COMPONENT', encoding(encodeURIComponent), [
    golden(['menu du jour?'], 'menu%20du%20jour%3F'),
    golden([BLANK], BLANK),
  ]),
  implementation('ENCODE_URI', encoding(encodeURI), [
    golden(['a b/c'], 'a%20b/c'),
    golden([BLANK], BLANK),
  ]),
  implementation(
    'CONTAINS',
    reading(([text = '', part = '']) => bool(text.includes(part))),
    [
      golden(['Café crème', 'crème'], true),
      golden(['Café', 'CAFÉ'], false),
      golden([BLANK, 'x'], BLANK),
    ]
  ),
  implementation(
    'ICONTAINS',
    reading(([text = '', part = '']) => bool(text.toLowerCase().includes(part.toLowerCase()))),
    [golden(['Café crème', 'CAFÉ'], true), golden([BLANK, 'x'], BLANK)]
  ),
  implementation('REVERSE', whole(reversedText), [golden(['abc'], 'cba'), golden([BLANK], BLANK)]),
  implementation('SPLIT_PART', splitPart, [
    golden(['a,b,c', ',', 2], 'b'),
    golden(['a,b', ',', 5], ''),
    golden([BLANK, ',', 1], BLANK),
  ]),
  implementation('SPLIT', split, [
    golden(['a,b'], ['a', 'b']),
    golden(['a b', ' '], ['a', 'b']),
    golden([BLANK], BLANK),
  ]),
  implementation('PADSTART', pad(true), [
    golden(['7', 3, '0'], '007'),
    golden(['1234', 3, '0'], '123'),
    golden([BLANK, 3, '0'], BLANK),
  ]),
  implementation('PADEND', pad(false), [
    golden(['7', 3, '0'], '700'),
    golden([BLANK, 3, '0'], BLANK),
  ]),
  implementation('LPAD', pad(true), [
    golden(['42', 6, '*'], '****42'),
    golden(['42', 4], '  42'),
    golden([BLANK, 4], BLANK),
  ]),
  implementation(
    'STRPOS',
    reading(([hay = '', needle = '']) => num(position(hay, needle, 1))),
    [golden(['FR-221', '-'], 3), golden(['FR', 'x'], 0), golden([BLANK, '-'], BLANK)]
  ),
  implementation('CHR', character, [
    golden([65], 'A'),
    golden([BLANK], BLANK),
    golden([0], wrongType()),
    golden([1_114_112], wrongType()),
    golden([55_296], wrongType()),
    golden([57_343], wrongType()),
    golden([55_295], '\uD7FF'),
    golden([65_536], '\u{10000}'),
  ]),
  implementation(
    'ASCII',
    reading(([text = '']) => num(text.codePointAt(0) ?? 0)),
    [golden(['A'], 65), golden([''], 0), golden([BLANK], BLANK)]
  ),
]
