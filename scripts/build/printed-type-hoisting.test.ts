/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit coverage for the repeated-shape hoisting in the config-type emitter.
 *
 * These are the pure halves of the emitter, in `printed-type-hoisting.ts`; the
 * compiler-API half in `build-types.ts` needs a full `ts.createProgram` over the
 * repository and is exercised by running the emitter itself (and end-to-end by
 * `CLI-PACKAGING-TYPES-*`).
 */

import { describe, expect, test } from 'bun:test'
import {
  dedentPrintedType,
  extendPrintedType,
  hoistPrintedType,
  normalizePrintedIndentation,
  printedTypeOccurrenceMatcher,
  readPrintedTypeBlock,
  splitPrintedMembers,
} from './printed-type-hoisting'

/** The shape printed at one `design.components.<type>` key, at nesting depth `depth`. */
const styleBlock = (depth: number): string => {
  const pad = (level: number) => ' '.repeat(depth + level * 4)
  return [
    '{',
    `${pad(1)}readonly replace?: boolean | undefined;`,
    `${pad(1)}readonly parts?: {`,
    `${pad(2)}readonly [x: string]: string;`,
    `${pad(1)}} | undefined;`,
    `${pad(0)}}`,
  ].join('')
}

/** `styleBlock(depth)` plus one member of its own, appended the way the printer writes it. */
const extendedStyleBlock = (depth: number): string => {
  const pad = (level: number) => ' '.repeat(depth + level * 4)
  return [
    '{',
    `${pad(1)}readonly replace?: boolean | undefined;`,
    `${pad(1)}readonly parts?: {`,
    `${pad(2)}readonly [x: string]: string;`,
    `${pad(1)}} | undefined;`,
    `${pad(1)}readonly elements?: {`,
    `${pad(2)}readonly h1?: string | undefined;`,
    `${pad(1)}} | undefined;`,
    `${pad(0)}}`,
  ].join('')
}

/** Three keys at `depth`: two hold the base shape, the quoted middle one extends it. */
const mixedComponentsAt = (depth: number): string =>
  `{    readonly container?: ${styleBlock(depth)} | undefined;    readonly "text-like"?: ${extendedStyleBlock(depth)} | undefined;    readonly button?: ${styleBlock(depth)} | undefined;}`

/** An object type printed at `depth` whose keys all hold `styleBlock(depth + 4)`. */
const componentsAt = (depth: number, keys: readonly string[]): string => {
  const pad = ' '.repeat(depth + 4)
  return `{${keys
    .map((key) =>
      key.includes('-')
        ? `${pad}readonly "${key}"?: ${styleBlock(depth + 4)} | undefined;`
        : `${pad}readonly ${key}?: ${styleBlock(depth + 4)} | undefined;`
    )
    .join('')}${' '.repeat(depth)}}`
}

describe('normalizePrintedIndentation', () => {
  test('collapses indentation runs but keeps token separators', () => {
    expect(normalizePrintedIndentation('{    readonly a?: string;    }')).toBe(
      '{ readonly a?: string; }'
    )
  })

  test('makes the same shape at two depths compare equal', () => {
    expect(normalizePrintedIndentation(styleBlock(4))).toBe(
      normalizePrintedIndentation(styleBlock(16))
    )
  })
})

describe('readPrintedTypeBlock', () => {
  test('reads the balanced block that follows the marker', () => {
    const text = `{    readonly button?: ${styleBlock(4)} | undefined;}`
    expect(readPrintedTypeBlock(text, 'readonly button?: ')).toBe(styleBlock(4))
  })

  test('returns undefined when the marker is absent', () => {
    expect(readPrintedTypeBlock('{ readonly a?: string; }', 'readonly zz?: ')).toBeUndefined()
  })

  test('returns undefined when the marker is not followed by an object type', () => {
    expect(readPrintedTypeBlock('{ readonly a?: string; }', 'readonly a?: ')).toBeUndefined()
  })
})

describe('dedentPrintedType', () => {
  test('moves a nested block to column zero', () => {
    expect(dedentPrintedType(styleBlock(16))).toBe(dedentPrintedType(styleBlock(4)))
  })

  test('leaves an already top-level block alone', () => {
    const flat = '{ readonly a?: string; }'
    expect(dedentPrintedType(flat)).toBe(flat)
  })
})

describe('printedTypeOccurrenceMatcher', () => {
  test('matches the same shape at a deeper indentation', () => {
    const matcher = printedTypeOccurrenceMatcher(styleBlock(4))
    expect(styleBlock(20).match(matcher)).toHaveLength(1)
  })

  test('does not match a structurally different shape', () => {
    const matcher = printedTypeOccurrenceMatcher(styleBlock(4))
    const different = styleBlock(4).replace(
      'readonly replace?: boolean',
      'readonly replace?: string'
    )
    expect(different.match(matcher)).toBeNull()
  })

  test('treats regex metacharacters in the block as literals', () => {
    const block = '{    readonly kind?: "a" | "b";    }'
    expect('x' + block + 'y').toMatch(printedTypeOccurrenceMatcher(block))
  })
})

describe('hoistPrintedType', () => {
  const keys = ['container', 'button', 'filter-bar'] as const

  test('collapses every occurrence across every text to one name', () => {
    const app = `{    readonly design?: {        readonly components?: ${componentsAt(8, keys)} | undefined;    } | undefined;}`
    const design = `{    readonly components?: ${componentsAt(4, keys)} | undefined;}`

    const result = hoistPrintedType([app, design], keys, 'ComponentStyle')

    // Two texts x three keys.
    expect(result.replacements).toBe(6)
    expect(result.bytesSaved).toBeGreaterThan(0)
    expect(result.texts[0]).toContain('readonly button?: ComponentStyle | undefined')
    expect(result.texts[1]).toContain('readonly "filter-bar"?: ComponentStyle | undefined')
    expect(result.texts.join('')).not.toContain('readonly replace?: boolean')
    // The hoisted body is the shape at column zero, whatever depth it was mined from.
    expect(result.body).toBe(dedentPrintedType(styleBlock(4)))
    expect(normalizePrintedIndentation(result.body)).toContain('readonly replace?: boolean')
  })

  test('names a key the source wrote as a single-quoted literal', () => {
    const design = `{    readonly components?: {        readonly container?: ${styleBlock(8)} | undefined;        readonly 'consent-banner'?: ${styleBlock(8)} | undefined;    } | undefined;}`
    const result = hoistPrintedType([design], ['container', 'consent-banner'], 'ComponentStyle')
    expect(result.texts[0]).toContain("readonly 'consent-banner'?: ComponentStyle | undefined")
  })

  test('shrinks the payload by the repeated bytes', () => {
    const design = `{    readonly components?: ${componentsAt(4, keys)} | undefined;}`
    const result = hoistPrintedType([design], keys, 'ComponentStyle')
    const before = design.length
    const after = (result.texts[0] ?? '').length + result.body.length
    expect(after).toBeLessThan(before)
  })

  test('REFUSES when one key prints a different shape', () => {
    // `filter-bar` gains a field the other two do not have — the keys no longer
    // share one type, so a single alias would silently misdescribe one of them.
    const divergent = `{    readonly container?: ${styleBlock(4)} | undefined;    readonly button?: ${styleBlock(4)} | undefined;    readonly "filter-bar"?: {        readonly replace?: boolean | undefined;        readonly extra?: number | undefined;    } | undefined;}`

    expect(() => hoistPrintedType([divergent, divergent], keys, 'ComponentStyle')).toThrow(
      /1 of 3 keys print a DIFFERENT shape/
    )
  })

  test('REFUSES when the shape occurs only once — a name would cost bytes', () => {
    const single = `{    readonly button?: ${styleBlock(4)} | undefined;}`
    expect(() => hoistPrintedType([single], ['button'], 'ComponentStyle')).toThrow(
      /only 1 occurrence/
    )
  })

  test('REFUSES when no key holds an object type', () => {
    expect(() => hoistPrintedType(['{ readonly a?: string; }'], keys, 'ComponentStyle')).toThrow(
      /no object type follows/
    )
  })

  test('a key whose shape EXTENDS the others prints as `Name & { … }`', () => {
    const result = hoistPrintedType(
      [mixedComponentsAt(4), mixedComponentsAt(8)],
      ['container', 'text-like', 'button'],
      'ComponentStyle'
    )

    expect(result.replacements).toBe(4)
    expect(result.extendedKeys).toEqual(['text-like'])
    const extended = normalizePrintedIndentation(result.texts[0] ?? '')
    expect(extended).toContain(
      'readonly "text-like"?: ComponentStyle & { readonly elements?: { readonly h1?: string | undefined; } | undefined; } | undefined;'
    )
    // The base members are not printed a second time.
    expect(result.texts.join('')).not.toContain('readonly replace?: boolean')
  })

  test('the canonical block is the MAJORITY shape, even when the first key extends it', () => {
    const text = `{    readonly first?: ${extendedStyleBlock(4)} | undefined;    readonly button?: ${styleBlock(4)} | undefined;    readonly link?: ${styleBlock(4)} | undefined;}`
    const result = hoistPrintedType([text], ['first', 'button', 'link'], 'ComponentStyle')

    expect(result.body).toBe(dedentPrintedType(styleBlock(4)))
    expect(result.extendedKeys).toEqual(['first'])
  })

  test('REFUSES a key that drops a base member, even if it adds one', () => {
    const lossy = `{        readonly replace?: boolean | undefined;        readonly elements?: string | undefined;    }`
    const text = `{    readonly a?: ${styleBlock(4)} | undefined;    readonly b?: ${styleBlock(4)} | undefined;    readonly c?: ${lossy} | undefined;}`
    expect(() => hoistPrintedType([text], ['a', 'b', 'c'], 'ComponentStyle')).toThrow(
      /1 of 3 keys print a DIFFERENT shape \(c\)/
    )
  })
})

describe('splitPrintedMembers', () => {
  test('splits on the top-level `;` only, keeping nested blocks whole', () => {
    const split = splitPrintedMembers(styleBlock(4))
    expect(split?.members.map((m) => normalizePrintedIndentation(m).trim())).toEqual([
      'readonly replace?: boolean | undefined;',
      'readonly parts?: { readonly [x: string]: string; } | undefined;',
    ])
    expect(split?.tail).toBe('    ')
  })

  test('is not fooled by braces or semicolons inside a string literal type', () => {
    const split = splitPrintedMembers('{ readonly a?: "{;}" | undefined; readonly b: 1; }')
    expect(split?.members).toHaveLength(2)
  })

  test('returns undefined for an unbalanced or non-object text', () => {
    expect(splitPrintedMembers('string')).toBeUndefined()
    expect(splitPrintedMembers('{ readonly a: { b: 1; }')).toBeUndefined()
  })
})

describe('extendPrintedType', () => {
  test('writes only the members beyond the canonical ones', () => {
    expect(
      normalizePrintedIndentation(
        extendPrintedType(extendedStyleBlock(4), styleBlock(4), 'ComponentStyle') ?? ''
      )
    ).toBe(
      'ComponentStyle & { readonly elements?: { readonly h1?: string | undefined; } | undefined; }'
    )
  })

  test('tolerates the canonical members at a different depth', () => {
    expect(extendPrintedType(extendedStyleBlock(12), styleBlock(4), 'X')).toStartWith('X & {')
  })

  test('returns undefined for an exact match — that is pass 1’s job', () => {
    expect(extendPrintedType(styleBlock(4), styleBlock(4), 'X')).toBeUndefined()
  })

  test('returns undefined when a canonical member is missing or retyped', () => {
    const retyped = extendedStyleBlock(4).replace(
      'readonly replace?: boolean',
      'readonly replace?: string'
    )
    expect(extendPrintedType(retyped, styleBlock(4), 'X')).toBeUndefined()
  })
})
