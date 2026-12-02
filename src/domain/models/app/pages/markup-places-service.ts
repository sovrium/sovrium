/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The places of an author's HTML where a filled value is NOT text: a value the
 * engine fills is written there empty, and `sovrium validate` warns about it.
 *
 * A filled value is safe without knowing the language it lands in only where
 * the browser reads it as text: element text, a quoted or unquoted attribute
 * value, the head of an address under the address check. Everywhere else it
 * would be read as something else, so these are the places this module finds:
 *
 *  - the body of a `<script>` or a `<style>` element;
 *  - a `style` attribute, an event handler (`on…`), an `srcdoc`;
 *  - a tag name and an attribute name;
 *  - the `to`, `from`, `by` and `values` of an SVG `<set>`, `<animate>`,
 *    `<animateMotion>` or `<animateTransform>`.
 *
 * The scan reads the author's TEMPLATE, before any value is filled, the way an
 * HTML5 tokenizer does: comments (the abrupt `<!-->` and `<!--->` included),
 * bogus comments (`<!…>`, `<?…>`, `</` and a non-letter), tags whose attributes
 * follow the tokenizer's own states (a name may begin with `=`, no space is
 * needed after a quoted value, a quoted value may hold `<` and `>`), and the
 * elements whose body is not markup (`script`, `style`, `xmp`, `iframe`,
 * `noembed`, `noframes`, `noscript`, `textarea`, `title`, `plaintext`).
 *
 * Where the same text could be read two ways, the scan does not guess. The body
 * of such an element inside possible SVG or MathML content, or of a
 * `<noscript>` (read as text with scripting on, as markup with it off), or a
 * CDATA section in possible foreign content, is read both ways; when the two
 * readings end the element at different places, everything from it to the end
 * of the template is a place where a value is written empty. So is a script
 * whose body opens a comment and then a `<script`, which the browser may carry
 * past the first `</script>`. Over-matching only writes a value empty more
 * often; under-matching would write it where it is read as code.
 *
 * A value directly after a `<` or `</` the author wrote as text (`<$v>`) would
 * open a tag of its own, so that place is a tag name too. And two places are
 * found for the fill alone, without a warning (`markupPlacesOf`): a comment,
 * where a value that ends or begins on `-` or `!` would close it next to the
 * author's own characters, and an unquoted attribute value, which a value
 * written empty would hand to the author's next attribute.
 */

/** A place a filled value is written empty: its span in the template, and what it is. */
export interface MarkupPlace {
  readonly start: number
  readonly end: number
  /** What the place is, as a warning names it (`<script> element`, `event handler (onclick)`). */
  readonly place: string
}

/**
 * The attribute part of a tag, as the tokenizer reads it: separators (spaces
 * and `/`), and attributes whose name may begin with `=` and whose value is
 * double-quoted, single-quoted (each to its closing quote, `<` and `>`
 * included) or unquoted (to a space or `>`).
 */
const ATTRIBUTE_PART =
  /(?<sep>[\t\n\f\r /]+)|(?<name>[^\t\n\f\r />][^\t\n\f\r />=]*)(?:(?<eq>[\t\n\f\r ]*=[\t\n\f\r ]*)(?<value>"[^"]*"?|'[^']*'?|[^\t\n\f\r >]*))?/g

/**
 * One lexical unit of the data state, in source order: a comment, an element
 * whose body is not markup (its start tag and body up to its end tag), a bogus
 * comment, or a tag. Text is what lies between units. Each unit consumes its
 * whole construct, so a scan never resumes inside one. The attribute part of
 * each tag is {@link ATTRIBUTE_PART} repeated (spelled out three times, as a
 * static literal must be). No alternative can fail after its attributes, so a
 * template the browser would read to its end costs one pass.
 */
const UNIT =
  /<!--(?:>|->|[\s\S]*?(?:--!?>|$))|<(?<raw>script|style|xmp|iframe|noembed|noframes|noscript|textarea|title)(?=[\t\n\f\r />])(?<rawAttrs>(?:[\t\n\f\r /]|[^\t\n\f\r />][^\t\n\f\r />=]*(?:[\t\n\f\r ]*=[\t\n\f\r ]*(?:"[^"]*"?|'[^']*'?|[^\t\n\f\r >]*))?)*)(?:>(?<body>[\s\S]*?)(?=<\/\k<raw>[\t\n\f\r />]|$))?|<(?<plain>plaintext)(?=[\t\n\f\r />])(?<plainAttrs>(?:[\t\n\f\r /]|[^\t\n\f\r />][^\t\n\f\r />=]*(?:[\t\n\f\r ]*=[\t\n\f\r ]*(?:"[^"]*"?|'[^']*'?|[^\t\n\f\r >]*))?)*)(?:>(?<plainBody>[\s\S]*))?|<[!?][^>]*>?|<\/(?![a-zA-Z])[^>]*>?|<(?<slash>\/?)(?<name>[a-zA-Z][^\t\n\f\r />]*)(?<attrs>(?:[\t\n\f\r /]|[^\t\n\f\r />][^\t\n\f\r />=]*(?:[\t\n\f\r ]*=[\t\n\f\r ]*(?:"[^"]*"?|'[^']*'?|[^\t\n\f\r >]*))?)*)/gi

/**
 * A `<` or `</` the browser reads as text because a token follows it: the
 * value written there would begin a tag name, so the token is one.
 */
const OPENS_ON_TOKEN = /<\/?(?=\$)/g

/** The would-be tag name a token after an author's `<` begins, up to where a name ends. */
const NAME_RUN = /^[^\t\n\f\r />]*/

/** Where SVG or MathML may begin: from there on, an element's body may be read as markup. */
const FOREIGN_START = /<(?:svg|math)[\t\n\f\r />]/i

/** A script body the browser may carry past its first `</script>`: a comment, then a `<script`. */
const DOUBLE_ESCAPED_SCRIPT = /<!--[\s\S]*<script[\t\n\f\r />]/i

/** The SVG animation elements whose value attributes set another attribute. */
const ANIMATION_ELEMENTS: ReadonlySet<string> = new Set([
  'set',
  'animate',
  'animatemotion',
  'animatetransform',
])

/** The value attributes of {@link ANIMATION_ELEMENTS}. */
const ANIMATION_VALUES: ReadonlySet<string> = new Set(['to', 'from', 'by', 'values'])

/** The labels a warning names a place by. */
export const PLACE_LABELS = {
  tagName: 'tag name',
  attributeName: 'attribute name',
  styleAttribute: 'style attribute',
  srcdoc: 'srcdoc attribute',
  cdata: 'CDATA section',
} as const

/** The places the fill alone reads: a value is written there, for the place. */
export const FILL_PLACES = {
  comment: 'comment',
  unquoted: 'unquoted attribute value',
} as const

const isFillPlace = (place: MarkupPlace): boolean =>
  place.place === FILL_PLACES.comment || place.place === FILL_PLACES.unquoted

/** The label of an element's body: `<script> element`. */
export const elementPlace = (element: string): string => `<${element}> element`

/** The label of an event handler: `event handler (onclick)`. */
export const handlerPlace = (attribute: string): string => `event handler (${attribute})`

/** The label of an SVG animation value: `SVG animation value (to)`. */
const animationPlace = (attribute: string): string => `SVG animation value (${attribute})`

interface Scan {
  readonly markup: string
  /** Where SVG or MathML may first begin; `Infinity` when nowhere. */
  readonly foreignAt: number
}

/** What one unit contributes: its places, and where an ambiguity writes everything empty. */
interface UnitPlaces {
  readonly places: readonly MarkupPlace[]
  readonly emptyFrom?: number
  readonly emptyPlace?: string
}

const placeOf = (start: number, end: number, place: string): MarkupPlace => ({ start, end, place })

/** The place a value of attribute `name` on `element` lands in, when it is not text. */
const valuePlaceOf = (element: string, name: string): string | undefined => {
  if (name === 'style') return PLACE_LABELS.styleAttribute
  if (name.startsWith('on')) return handlerPlace(name)
  if (name === 'srcdoc') return PLACE_LABELS.srcdoc
  return ANIMATION_ELEMENTS.has(element) && ANIMATION_VALUES.has(name)
    ? animationPlace(name)
    : undefined
}

/** The places of a tag's attribute part `attrs`, which begins at `at`, on `element`. */
const attributePlaces = (element: string, attrs: string, at: number): readonly MarkupPlace[] =>
  [...attrs.matchAll(ATTRIBUTE_PART)].flatMap((part) => {
    const { name, eq, value } = part.groups ?? {}
    if (name === undefined) return []
    const nameStart = at + part.index
    const named = placeOf(nameStart, nameStart + name.length, PLACE_LABELS.attributeName)
    if (value === undefined) return [named]
    const valueStart = nameStart + name.length + (eq?.length ?? 0)
    const quoted = value.startsWith('"') || value.startsWith("'")
    const unquoted = quoted
      ? []
      : [placeOf(valueStart, valueStart + value.length, FILL_PLACES.unquoted)]
    const place = valuePlaceOf(element, name.toLowerCase())
    return place === undefined
      ? [named, ...unquoted]
      : [named, ...unquoted, valuePlace(value, valueStart, place)]
  })

/** The place of an attribute value written at `at`: inside its quotes, when it has them. */
const valuePlace = (value: string, at: number, place: string): MarkupPlace => {
  const quote = value.startsWith('"') || value.startsWith("'") ? 1 : 0
  const closed = quote === 1 && value.length > 1 && value.endsWith(value.charAt(0)) ? 1 : 0
  return placeOf(at + quote, at + value.length - closed, place)
}

/** The places of a tag: its name, at `at`, and its attributes, which follow it. */
const tagPlaces = (name: string, attrs: string, at: number): readonly MarkupPlace[] => [
  placeOf(at, at + name.length, PLACE_LABELS.tagName),
  ...attributePlaces(name.toLowerCase(), attrs, at + name.length),
]

/** One unit of {@link UNIT}: its text, where it begins in the whole template, its groups. */
interface Unit {
  readonly text: string
  readonly index: number
  readonly groups: Readonly<Record<string, string | undefined>>
}

/** The units of `scan.markup` from `from` on, each at its place in the whole template. */
const unitsFrom = (scan: Scan, from: number): readonly Unit[] =>
  [...scan.markup.slice(from).matchAll(UNIT)].map((unit) => ({
    text: unit[0],
    index: unit.index + from,
    groups: unit.groups ?? {},
  }))

/**
 * The body of `element`, from `bodyStart` to `bodyEnd`, read as MARKUP: its
 * places when that reading ends the element at `bodyEnd` too, `undefined` when
 * it ends it elsewhere (the two readings then disagree on what follows).
 */
const bodyAsMarkup = (
  scan: Scan,
  element: string,
  body: { readonly start: number; readonly end: number }
): readonly MarkupPlace[] | undefined => {
  const units = unitsFrom(scan, body.start)
  const end = units.findIndex(
    (unit) => unit.groups['slash'] === '/' && unit.groups['name']?.toLowerCase() === element
  )
  if (end === -1 ? body.end !== scan.markup.length : units[end]?.index !== body.end) {
    return undefined
  }
  const inside = end === -1 ? units : units.slice(0, end)
  const read = placesOfUnits(scan, inside)
  return read.emptyFrom === undefined ? read.places : undefined
}

/** Whether `element`'s body may also be read as markup, starting at `at`. */
const readTwoWays = (scan: Scan, element: string, at: number): boolean =>
  element === 'noscript' || at > scan.foreignAt

/** The places of an element whose body is not markup: its tag, and what its body is. */
const rawElementPlaces = (
  scan: Scan,
  unit: Unit,
  part: { readonly element: string; readonly attrs: string; readonly body: string | undefined }
): UnitPlaces => {
  const { element, attrs, body } = part
  const tag = tagPlaces(element, attrs, unit.index + 1)
  if (body === undefined) return { places: tag }
  const start = unit.index + unit.text.length - body.length
  const span = { start, end: start + body.length }
  const code = element === 'script' || element === 'style'
  const own = code ? [placeOf(span.start, span.end, elementPlace(element))] : []
  if (element === 'script' && DOUBLE_ESCAPED_SCRIPT.test(body)) {
    return { places: tag, emptyFrom: start, emptyPlace: elementPlace(element) }
  }
  if (!readTwoWays(scan, element, unit.index) || !body.includes('<')) {
    return { places: [...tag, ...own] }
  }
  const asMarkup = bodyAsMarkup(scan, element, span)
  return asMarkup === undefined
    ? { places: tag, emptyFrom: start, emptyPlace: elementPlace(element) }
    : { places: [...tag, ...own, ...asMarkup] }
}

/**
 * A bogus comment: nothing, unless it opens a CDATA section where SVG or
 * MathML may be open, which the browser then reads to `]]>`; when that is not
 * where the bogus comment ends, everything from it is written empty.
 */
const bogusPlaces = (scan: Scan, unit: Unit): UnitPlaces => {
  const places = [commentPlace(unit)]
  if (!unit.text.startsWith('<![CDATA[') || unit.index < scan.foreignAt) return { places }
  const close = scan.markup.indexOf(']]>', unit.index)
  return close !== -1 && close + 3 === unit.index + unit.text.length
    ? { places }
    : { places, emptyFrom: unit.index, emptyPlace: PLACE_LABELS.cdata }
}

/** A comment or a bogus comment, whole: a value in it is written for it. */
const commentPlace = (unit: Unit): MarkupPlace =>
  placeOf(unit.index, unit.index + unit.text.length, FILL_PLACES.comment)

/** The places one unit contributes. */
const unitPlaces = (scan: Scan, unit: Unit): UnitPlaces => {
  const { groups } = unit
  const { raw, plain, name } = groups
  if (raw !== undefined) {
    return rawElementPlaces(scan, unit, {
      element: raw.toLowerCase(),
      attrs: groups['rawAttrs'] ?? '',
      body: groups['body'],
    })
  }
  if (plain !== undefined) {
    return rawElementPlaces(scan, unit, {
      element: 'plaintext',
      attrs: groups['plainAttrs'] ?? '',
      body: groups['plainBody'],
    })
  }
  if (name !== undefined) {
    return {
      places: tagPlaces(
        name,
        groups['attrs'] ?? '',
        unit.index + 1 + (groups['slash'] ?? '').length
      ),
    }
  }
  return unit.text.startsWith('<!--') ? { places: [commentPlace(unit)] } : bogusPlaces(scan, unit)
}

/** The places of `units`, and the first point from which everything is written empty. */
const placesOfUnits = (scan: Scan, units: readonly Unit[]): UnitPlaces =>
  units
    .map((unit) => unitPlaces(scan, unit))
    .reduce<UnitPlaces>(
      (all, one) => ({
        places: [...all.places, ...one.places],
        ...(all.emptyFrom !== undefined
          ? { emptyFrom: all.emptyFrom, emptyPlace: all.emptyPlace }
          : one.emptyFrom !== undefined
            ? { emptyFrom: one.emptyFrom, emptyPlace: one.emptyPlace }
            : {}),
      }),
      { places: [] }
    )

/** Where a tag's own text lies: a tag, or the start tag of an element whose body is not markup. */
const tagSpanOf = (unit: Unit): { readonly start: number; readonly end: number } | undefined => {
  const { groups } = unit
  if (groups['name'] !== undefined) return { start: unit.index, end: unit.index + unit.text.length }
  if (groups['raw'] === undefined && groups['plain'] === undefined) return undefined
  const body = groups['body'] ?? groups['plainBody'] ?? ''
  return { start: unit.index, end: unit.index + unit.text.length - body.length }
}

/** The tag names a token after an author's text `<` or `</` begins, outside every tag. */
const tokenTagNames = (markup: string, units: readonly Unit[]): readonly MarkupPlace[] => {
  const tags = units.flatMap((unit) => tagSpanOf(unit) ?? [])
  return [...markup.matchAll(OPENS_ON_TOKEN)].flatMap((open) => {
    const start = open.index + open[0].length
    if (tags.some((tag) => tag.start <= open.index && open.index < tag.end)) return []
    const name = NAME_RUN.exec(markup.slice(start))?.[0] ?? ''
    return [placeOf(start, start + name.length, PLACE_LABELS.tagName)]
  })
}

/**
 * Every place of `markup`, an author's HTML template, that a fill reads: where
 * a value is written empty (see the module note) and the {@link FILL_PLACES},
 * in source order. A place from which the template can be read two ways runs
 * to its end.
 */
export const markupPlacesOf = (markup: string): readonly MarkupPlace[] => {
  const foreign = markup.search(FOREIGN_START)
  const scan: Scan = { markup, foreignAt: foreign === -1 ? Infinity : foreign }
  const units = unitsFrom(scan, 0)
  const read = placesOfUnits(scan, units)
  const { emptyFrom, emptyPlace } = read
  const places = [...read.places, ...tokenTagNames(markup, units)].toSorted(
    (a, b) => a.start - b.start
  )
  return emptyFrom === undefined
    ? places
    : [
        ...places.filter((place) => place.start < emptyFrom),
        placeOf(emptyFrom, markup.length, emptyPlace ?? PLACE_LABELS.tagName),
      ]
}

/**
 * Every place of `markup`, an author's HTML template, where a filled value is
 * written empty (see the module note), in source order.
 */
export const emptyValuePlacesOf = (markup: string): readonly MarkupPlace[] =>
  markupPlacesOf(markup).filter((place) => !isFillPlace(place))
