/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'

/**
 * A Tailwind class list an author may write into a config.
 *
 * ## Why this exists
 *
 * A class list is the ONE place in AppSchema where an author hands the renderer
 * a string that becomes CSS verbatim. `RESERVED_PROPS` in
 * `src/presentation/rendering/prop-conversion.ts` passes `className` and
 * `style` through raw, and nothing anywhere in `src/` sanitises either — so
 * before this schema, a `className` whose arbitrary value wrapped `url(`
 * around a third-party address was a valid config that made the running app
 * fetch that asset on every render.
 *
 * That class is DESCRIBED rather than written out because the build-time CSS
 * candidate scanner (`scripts/build/generate-css-assets.ts`) harvests
 * class-shaped tokens from comments too, so a literal example would enter
 * `BUILTIN_CSS_CANDIDATES` and ship a dead rule naming that address in every
 * stylesheet.
 *
 * Such a class is not a styling choice; it is an outbound request declared in a
 * styling field. The rule has two halves, read in this order.
 *
 * **Characters, over the whole token, in two passes.** First, a class may not
 * hold a backslash, a semicolon, a brace or a control character (U+0000 to
 * U+001F, U+007F) anywhere. None belongs in a class name. The backslash is the
 * one that lets a CSS escape spell a function name the text check below would
 * not read; the semicolon and the braces are the ones that can add a
 * declaration or a rule. Read first, so a backslash is always reported as a
 * backslash. Second, a double quote is held only around an attribute
 * selector's value (`[data-state="open"]`: right after `=`, right before `]`,
 * letters, digits, `-`, `_`, `.`, `:` or `/` between), in a class holding no
 * single quote; the compiler writes such a class in a single-quoted directive,
 * which it cannot close.
 *
 * **Functions, inside an arbitrary segment, in any letter case:**
 *
 * | Construct                    | What it actually does                                 |
 * | ---------------------------- | ----------------------------------------------------- |
 * | `url(`, `src(`               | Fetches a resource, any origin, on every render       |
 * | `image(`, `image-set(`       | The same, as an image or a resolution-picked set      |
 * | `cross-fade(`                | Blends images it fetches                              |
 * | `element(`                   | Draws another element of the page as an image         |
 * | `attr(`                      | Reads a DOM attribute into rendered content           |
 * | `expression(`                | Legacy IE construct that EXECUTES script              |
 * | `@import`                    | Pulls a remote stylesheet into the document           |
 *
 * One call of `attr(` is admitted: `attr(data-label)`. The engine writes that
 * attribute on a tab trigger, a toggle-group item and a toggle, holding the
 * label the control already shows, so a design can reserve the width of a
 * heavier current label with an invisible copy. It reads nothing the page
 * does not already print.
 *
 * ## What stays legal, deliberately
 *
 * **Arbitrary values in general.** `bg-[oklch(0.5_0.1_250)]` and
 * `text-(length:--sv-density-text)` are the whole reason arbitrary values
 * exist, and the second is how the density tokens (`design.density`) reach a
 * recipe at all. Refusing the bracket syntax wholesale would break the feature
 * this validation ships alongside.
 *
 * **`$var` substitution tokens.** `text-$color` and `max-w-$width` are the
 * documented template surface (`ComponentPropsSchema`), and substitution runs
 * AFTER decode in `prop-conversion.ts`. A `$var` therefore carries no bracket
 * segment at decode time and is invisible to this check.
 *
 * That last point is a REAL and recorded gap, not an oversight: a `$var` whose
 * substituted value contains `url(` escapes this schema, because the value is
 * not present when the config is decoded. Closing it needs a post-substitution
 * check at the `prop-conversion.ts` boundary, which is jalon-2 work and is
 * filed there. What is closed here is the literal case, which is the one an
 * author writes and the one a config review reads.
 *
 * **The empty string.** `className: ''` is how a caller says "no extra
 * classes", and refusing it would make the schema harder to compose than the
 * raw string it replaces.
 *
 * ## Scope: the ARBITRARY SEGMENT, not the whole token
 *
 * The check reads each whitespace-delimited token, finds its first `[` or `(`,
 * and tests everything from there to the end of the token. Anything before
 * that opening delimiter is a Tailwind utility name and cannot carry CSS.
 *
 * Taking the segment to the END of the token rather than to a matching bracket
 * is deliberate: arbitrary values nest parens freely (`bg-[oklch(…)]`), so any
 * balanced-delimiter scan is a parser with its own bugs, and the failure mode
 * of a buggy one is a MISSED construct. Reading to the token boundary cannot
 * miss.
 *
 * The consequence is that `@import` outside a bracket — a bare `@import` token
 * — is not flagged. That is correct rather than tolerated: `@` is Tailwind's
 * container-query variant prefix (`@md:p-4`), a bare `@import` token generates
 * no CSS, and broadening the check to raw tokens would refuse legitimate
 * container-query classes.
 */

/** The remedy of every construct that loads or draws another resource. */
const ASSET_REMEDY =
  'Reference an asset through `design.imagery` or a `design.*` token and use the generated utility instead.'

/**
 * The constructs refused inside an arbitrary value. Order is report order, and
 * each needle is matched against the segment lowered in ASCII only: CSS reads a
 * function name in ASCII letters, without escapes, and the backslash that would
 * spell one otherwise is refused by the character rule before this list is read.
 * `image-set(` covers `-webkit-image-set(`, `cross-fade(` and `element(` their
 * prefixed forms, since the needle is a substring of each.
 */
const FORBIDDEN_CONSTRUCTS: ReadonlyArray<{
  readonly needle: string
  readonly remedy: string
}> = [
  { needle: 'url(', remedy: ASSET_REMEDY },
  { needle: 'src(', remedy: ASSET_REMEDY },
  { needle: 'image(', remedy: ASSET_REMEDY },
  { needle: 'image-set(', remedy: ASSET_REMEDY },
  { needle: 'cross-fade(', remedy: ASSET_REMEDY },
  { needle: 'element(', remedy: ASSET_REMEDY },
  {
    needle: 'attr(',
    remedy:
      "Content belongs in the component's own props (`content`, `children`), not in a class list. The one attribute a class may read is `data-label`, as `attr(data-label)`.",
  },
  {
    needle: 'expression(',
    remedy: 'It executes script from a stylesheet and has no legitimate use in a Sovrium config.',
  },
  {
    needle: '@import',
    remedy:
      'A stylesheet is not something a class list may pull in. Declare the styling through `design` so it is compiled with the app.',
  },
]

/**
 * The one attribute read a class list may make: the label the engine copies
 * onto a control it draws (see the module doc). Matched after ASCII lowering.
 */
const ADMITTED_ATTRIBUTE_READ = 'attr(data-label)'

/** The printable characters no class name holds anywhere, as the refusal names them. */
const REFUSED_CHARACTERS: Readonly<Record<string, string>> = {
  '\\': 'a backslash',
  ';': 'a semicolon',
  '{': 'an opening brace',
  '}': 'a closing brace',
}

/** True for U+0000 to U+001F and U+007F. */
const isControlCharacter = (character: string): boolean => {
  const code = character.codePointAt(0) ?? 0
  return code <= 0x1f || code === 0x7f
}

/** `U+0007`: how a control character is written back in a refusal. */
const codePointName = (character: string): string =>
  `U+${(character.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}`

/** What the refusal calls `character`, or `undefined` when the first pass lets it through. */
const refusedCharacterName = (character: string): string | undefined =>
  REFUSED_CHARACTERS[character] ??
  (isControlCharacter(character) ? `the control character ${codePointName(character)}` : undefined)

/** The tokens of a class list: split on whitespace, empties dropped. */
const tokensOf = (value: string): readonly string[] =>
  value.split(/\s+/).filter((token) => token.length > 0)

/** A token as a refusal quotes it: each control character written as its code point. */
const shownToken = (characters: readonly string[]): string =>
  characters
    .map((character) => (isControlCharacter(character) ? codePointName(character) : character))
    .join('')

/** What an attribute selector's quoted value may hold: letters, digits, `-`, `_`, `.`, `:`, `/`. */
const QUOTED_VALUE_CHARACTER = /^[\p{L}\p{N}\-_.:/]$/u

/**
 * The index of the first double quote of `characters` from `from` on that is
 * not one of an accepted pair, or `-1`. A pair opens right after `=` and
 * closes right before `]`, holding only {@link QUOTED_VALUE_CHARACTER}s; the
 * caller has already refused a token holding a single quote. For a pair that
 * does not close, or holds another character, the opening quote is reported.
 */
const strayDoubleQuote = (characters: readonly string[], from: number): number => {
  const open = characters.indexOf('"', from)
  if (open === -1) return -1
  if (characters[open - 1] !== '=') return open
  const close = characters.indexOf('"', open + 1)
  if (close === -1 || characters[close + 1] !== ']') return open
  const inside = characters.slice(open + 1, close)
  if (!inside.every((character) => QUOTED_VALUE_CHARACTER.test(character))) return open
  return strayDoubleQuote(characters, close + 1)
}

/** The first refusal of a pass over every token, or `true`. */
const firstRefusal = (
  value: string,
  refusalOf: (characters: readonly string[]) => string | undefined
): string | true =>
  tokensOf(value)
    .map((token) => refusalOf(Array.from(token)))
    .find((refusal) => refusal !== undefined) ?? true

/**
 * The first pass: a backslash, a semicolon, a brace or a control character,
 * anywhere in any token. Read before the double quote, so a backslash is
 * always reported as a backslash.
 */
const otherCharacterRefusal = (characters: readonly string[]): string | undefined => {
  const index = characters.findIndex((character) => refusedCharacterName(character) !== undefined)
  if (index === -1) return undefined
  const what = refusedCharacterName(characters[index] ?? '')
  return `\`className\` may not carry a backslash, a semicolon, a brace or a control character (found ${what} at character ${index + 1} of \`${shownToken(characters)}\`). No class name holds one: write the class without it instead.`
}

/**
 * The second pass: a double quote is held only around an attribute selector's
 * value (`[data-state="open"]`), in a token holding no single quote. The
 * position counts characters from 1 inside the token.
 */
const doubleQuoteRefusal = (characters: readonly string[]): string | undefined => {
  const index = characters.includes("'") ? characters.indexOf('"') : strayDoubleQuote(characters, 0)
  if (index === -1) return undefined
  return `\`className\` may hold a double quote only around an attribute selector's value, as in \`[data-state="open"]\`, holding letters, digits, \`-\`, \`_\`, \`.\`, \`:\` or \`/\`, in a class without a single quote (found a double quote at character ${index + 1} of \`${shownToken(characters)}\`). Write the value in single quotes instead.`
}

/** The character rule, both passes in order, returning the first refusal or `true`. */
const characterViolation = (value: string): string | true => {
  const other = firstRefusal(value, otherCharacterRefusal)
  return other === true ? firstRefusal(value, doubleQuoteRefusal) : other
}

/**
 * The arbitrary-value segment of one class token, or `undefined` when it has
 * none. See the module doc for why this runs to the end of the token.
 */
const arbitrarySegment = (token: string): string | undefined => {
  const bracket = token.indexOf('[')
  const paren = token.indexOf('(')
  const first = bracket === -1 ? paren : paren === -1 ? bracket : bracket < paren ? bracket : paren
  return first === -1 ? undefined : token.slice(first)
}

/** Lower case in ASCII only, the letters CSS reads a function name in. */
const asciiLowerCase = (text: string): string =>
  text.replace(/[A-Z]/g, (letter) => letter.toLowerCase())

/**
 * The first refused construct of `value`, as its refusal, or `true`.
 * `ignore` rewrites a token's segment before it is read (a form's widening
 * removes the `url()` calls it admits); the refusal quotes the token as written.
 */
const functionViolation = (value: string, ignore: (segment: string) => string): string | true => {
  const violation = tokensOf(value)
    .flatMap((token) => {
      const segment = arbitrarySegment(token)
      if (segment === undefined) return []
      const lowered = asciiLowerCase(ignore(segment)).replaceAll(ADMITTED_ATTRIBUTE_READ, '')
      const construct = FORBIDDEN_CONSTRUCTS.find((candidate) => lowered.includes(candidate.needle))
      return construct ? [{ token, construct }] : []
    })
    .at(0)

  if (violation === undefined) return true
  return `\`className\` may not carry \`${violation.construct.needle}\` inside an arbitrary value (found in \`${violation.token}\`). ${violation.construct.remedy}`
}

/**
 * The character rule alone, returning its refusal or `true`. Exported for the
 * form class rule, which reads it before its own `url()` widening so a
 * backslash is always reported as a backslash.
 */
export const validateClassCharacters = (value: string): string | true => characterViolation(value)

/**
 * The function rule with a widening: `admitted` removes from a segment the
 * calls a class list may make (a form's `url()` naming a path on this site).
 * Exported for the form class rule; the refusal quotes the token as written.
 */
export const validateClassFunctions = (
  value: string,
  admitted: (segment: string) => string
): string | true => functionViolation(value, admitted)

/**
 * Validate one class list, returning the first refusal or `true`: the
 * character rule first, then the function rule.
 *
 * Exported as a plain predicate because several callers need the SAME message:
 * the schema below, the plain-string class keys that carry the check, and the
 * record-level check on `ComponentPropsSchema`, which validates the
 * `className` / `class` values of a `Schema.Record` it cannot reach with a
 * per-value schema.
 */
export const validateTailwindClassList = (value: string): string | true => {
  const characters = characterViolation(value)
  return characters === true ? functionViolation(value, (segment) => segment) : characters
}

/** The class rule as a check, for a class key that carries its own description. */
export const tailwindClassListCheck = Schema.makeFilter((value: string) =>
  validateTailwindClassList(value)
)

/**
 * A Tailwind class list: space-separated utilities, arbitrary values allowed,
 * characters no class name holds refused, and constructs that load or draw
 * another resource, or execute script, refused inside an arbitrary value.
 */
export const TailwindClassListSchema = Schema.String.pipe(
  Schema.annotate({
    identifier: 'TailwindClassList',
    title: 'Tailwind Class List',
    description:
      'Space-separated Tailwind utilities. Arbitrary values (`bg-[oklch(…)]`, `text-(length:--sv-density-text)`) and `$var` substitution tokens are allowed. A class may not hold a backslash, a semicolon, a brace or a control character, nor a double quote except around the value of an attribute selector (`[data-state="open"]`), and an arbitrary value may not call `url(`, `src(`, `image(`, `image-set(`, `cross-fade(`, `element(`, `attr(` (except `attr(data-label)`), `expression(` or `@import`, in any letter case.',
    examples: ['p-4 md:p-8', 'bg-[oklch(0.5_0.1_250)] text-(length:--sv-density-text)', ''],
  }),
  Schema.check(tailwindClassListCheck)
)

/** @public */
export type TailwindClassList = Schema.Schema.Type<typeof TailwindClassListSchema>
