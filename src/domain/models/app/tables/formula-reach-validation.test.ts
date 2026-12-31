/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  validateFormulaCalls,
  validateFormulaLanguage,
  validateFormulaReach,
} from './formula-reach-validation'

const notes = (text: string) => ({
  name: 'notes',
  fields: [
    { name: 'title', type: 'single-line-text' },
    { name: 'Items', type: 'single-line-text' },
    { name: 'leak', type: 'formula', formula: text },
  ],
})

const refusal = (text: string): string | undefined => validateFormulaReach(notes(text))?.message

const S3 =
  "Formula field 'leak' of table 'notes' uses SELECT, which a formula cannot use: a formula reads the fields of its own record and calls formula functions."

const s3b = (name: string) =>
  `Formula field 'leak' of table 'notes' names "${name}" in double quotes, which is not a field of table 'notes'; write text between single quotes.`

describe('validateFormulaReach: SELECT', () => {
  test('refuses a sub-query, in any letter case', () => {
    expect(
      refusal('CASE WHEN CURRENT_DATE IS NOT NULL THEN (SELECT MAX("pin") FROM "door_codes") END')
    ).toBe(S3)
    expect(refusal('(select 1)')).toBe(S3)
    expect(refusal('(SeLeCt 1)')).toBe(S3)
  })

  test('reads SELECT inside single-quoted text as text', () => {
    expect(refusal("title || ' select '")).toBeUndefined()
    expect(refusal("'it''s select'")).toBeUndefined()
  })

  test('accepts the legacy unique-values form exactly, in any case and spacing', () => {
    expect(
      refusal(
        "ARRAY_TO_STRING(ARRAY(SELECT DISTINCT unnest FROM unnest(STRING_TO_ARRAY(items, ','))), ',')"
      )
    ).toBeUndefined()
    expect(
      refusal("array ( select  distinct UNNEST from\nunnest ( STRING_TO_ARRAY(title, ',') ) )")
    ).toBeUndefined()
  })

  test('refuses anything else around the legacy form', () => {
    const forms = [
      'ARRAY(SELECT DISTINCT unnest FROM unnest(items), door_codes)',
      'ARRAY(SELECT DISTINCT unnest FROM unnest(items) WHERE unnest > 1)',
      'ARRAY(SELECT DISTINCT unnest FROM unnest(items) LIMIT 1)',
      'ARRAY(SELECT DISTINCT unnest FROM unnest(ARRAY(SELECT pin FROM door_codes)))',
      'ARRAY(SELECT DISTINCT unnest FROM unnest(ARRAY(SELECT DISTINCT unnest FROM unnest(items))))',
      'ARRAY(SELECT DISTINCT unnest FROM unnest(items)) || (SELECT 1)',
      'ARRAY(SELECT DISTINCT pin FROM unnest(items))',
      'ARRAY(SELECT DISTINCT unnest FROM unnest(items)',
    ]
    for (const form of forms) expect(refusal(form), form).toBe(S3)
  })

  test('refuses a SELECT another engine reads as code', () => {
    // An escape string PostgreSQL ends later than SQLite does.
    expect(refusal("E'\\' ' || (SELECT 1) || E'\\''")).toBe(S3)
    // A dollar quote hiding a single quote.
    expect(refusal("$$'$$ || (SELECT 1) || '$$'")).toBe(S3)
    // A comment hiding a single quote.
    expect(refusal("title -- '\n|| (SELECT 1) || '")).toBe(S3)
  })

  test('refuses a field named select read bare (the word itself)', () => {
    expect(refusal('UPPER(select)')).toBe(S3)
  })
})

describe('validateFormulaReach: quoted names', () => {
  test('refuses a double-quoted name that is no field of the table', () => {
    expect(refusal('UPPER("pin")')).toBe(s3b('pin'))
    expect(refusal('"Hello"')).toBe(s3b('Hello'))
  })

  test('accepts a double-quoted field of the table, in any letter case', () => {
    expect(refusal('UPPER("title")')).toBeUndefined()
    expect(refusal('UPPER("TITLE") || "items"')).toBeUndefined()
    expect(refusal('"id" + 1')).toBeUndefined()
  })

  test('refuses a backtick or a bracketed name SQLite reads as a column, naming its quotes', () => {
    expect(refusal('UPPER(`pin`)')).toBe(
      "Formula field 'leak' of table 'notes' names `pin` between backticks, which is not a field of table 'notes'; write text between single quotes."
    )
    expect(refusal('UPPER([pin])')).toBe(
      "Formula field 'leak' of table 'notes' names [pin] between square brackets, which is not a field of table 'notes'; write text between single quotes."
    )
    expect(refusal('UPPER(`Pin Code`) || [pin]')).toBe(
      "Formula field 'leak' of table 'notes' names `Pin Code` between backticks, which is not a field of table 'notes'; write text between single quotes."
    )
  })

  test('names the quotes the formula used first for the name', () => {
    expect(refusal('[pin] || "pin"')).toContain('names [pin] between square brackets,')
    expect(refusal('"pin" || [pin]')).toBe(s3b('pin'))
    expect(refusal('"say ""hi"""')).toBe(s3b('say "hi"'))
  })

  test('keeps an array subscript', () => {
    expect(refusal("ARRAY_TO_STRING((STRING_TO_ARRAY(items, ','))[1:2], ',')")).toBeUndefined()
  })

  test('reads a double quote inside single-quoted text as text', () => {
    expect(refusal('title || \' "pin" \'')).toBeUndefined()
  })

  test('names the formula path', () => {
    expect(validateFormulaReach(notes('UPPER("pin")'))?.path).toEqual(['fields', '2', 'formula'])
  })
})

const printJobs = (text: string) => ({
  name: 'print_jobs',
  fields: [
    { name: 'format', type: 'single-line-text' },
    { name: 'length', type: 'integer' },
    { name: 'title', type: 'single-line-text' },
    { name: 'label', type: 'formula', formula: text },
  ],
})
const call = (text: string): string | undefined => validateFormulaCalls(printJobs(text))?.message
const s3c = (name: string) =>
  `Formula field 'label' of table 'print_jobs' calls ${name}(), which is not a formula function: a formula reads the fields of its own record and calls formula functions.`

describe('validateFormulaCalls', () => {
  test('refuses a call under the name of a field, in any spelling', () => {
    expect(call("format('%s', title)")).toBe(s3c('format'))
    expect(call(`"format"('%s', title)`)).toBe(s3c('format'))
    expect(call("FORMAT\n('%s', title)")).toBe(s3c('format'))
    expect(call("format ('%s', title)")).toBe(s3c('format'))
    expect(call("format/* note */('%s', title)")).toBe(s3c('format'))
    expect(call("format -- note\n('%s', title)")).toBe(s3c('format'))
    expect(call("`format`('%s', title)")).toBe(s3c('format'))
    expect(call("[format]('%s', title)")).toBe(s3c('format'))
  })

  test('refuses a qualified call whatever its last part, printed lower-case with its dots', () => {
    expect(call('pg_catalog.upper(title)')).toBe(s3c('pg_catalog.upper'))
    expect(call('"PG_CATALOG"."UPPER"(title)')).toBe(s3c('pg_catalog.upper'))
    expect(call('pg_catalog . "Upper" (title)')).toBe(s3c('pg_catalog.upper'))
    expect(call('title.length(title)')).toBe(s3c('title.length'))
  })

  test('refuses VALUES and EXISTS read as calls', () => {
    const withValues = {
      name: 'print_jobs',
      fields: [
        { name: 'values', type: 'integer' },
        { name: 'exists', type: 'integer' },
        { name: 'label', type: 'formula', formula: 'VALUES (1)' },
      ],
    }
    expect(validateFormulaCalls(withValues)?.message).toBe(s3c('values'))
    expect(
      validateFormulaCalls({
        ...withValues,
        fields: [
          ...withValues.fields.slice(0, 2),
          { ...withValues.fields[2]!, formula: 'EXISTS (1)' },
        ],
      })?.message
    ).toBe(s3c('exists'))
  })

  test('accepts a formula function, in any letter case, while a field bears its name', () => {
    expect(call("UPPER(format) || ' / ' || LENGTH(format)")).toBeUndefined()
    expect(call('length(title)')).toBeUndefined()
    expect(call('"LENGTH"(title)')).toBeUndefined()
  })

  test('reads a field written without parentheses', () => {
    expect(call('length + 1')).toBeUndefined()
    expect(call("format || ' copies'")).toBeUndefined()
  })

  test('leaves the SQL forms around a parenthesis unchanged', () => {
    expect(call('CASE WHEN length > 1 THEN (length) ELSE (0) END')).toBeUndefined()
    expect(call('length IN (1, 2)')).toBeUndefined()
    expect(call('CAST(length AS numeric(10, 2))')).toBeUndefined()
    expect(call('length * 1e5 + 2.5')).toBeUndefined()
    expect(call('NOT (length > 1) AND (length < 9)')).toBeUndefined()
  })

  test('reads a call inside single-quoted text as text', () => {
    expect(call("title || ' format(1) '")).toBeUndefined()
  })

  test('names the formula path', () => {
    expect(validateFormulaCalls(printJobs('format(title)'))?.path).toEqual([
      'fields',
      '3',
      'formula',
    ])
  })
})

/**
 * The table of the character cases: `md5` stands in for a function outside the
 * vocabulary.
 */
const charactersOf = (text: string) => ({
  name: 'notes',
  fields: [
    { name: 'title', type: 'single-line-text' },
    { name: 'price', type: 'decimal' },
    { name: 'e', type: 'single-line-text' },
    { name: 'created_at', type: 'datetime' },
    { name: 'leak', type: 'formula', formula: text },
  ],
})
const language = (text: string): string | undefined =>
  validateFormulaLanguage(charactersOf(text))?.message
const s3d = (what: string, position: number) =>
  `Formula field 'leak' of table 'notes' holds ${what} at position ${position}, which a formula cannot use outside text between single quotes: outside it, a formula is written in ASCII letters, digits, underscores, plain spaces, tabs, line breaks and the formula's operators.`

describe('validateFormulaLanguage: the characters of the formula language (S3d)', () => {
  test('refuses a non-printing character, naming its code point', () => {
    expect(language('price\u00A0* 2')).toBe(s3d('a non-printing character (U+00A0)', 6))
    expect(language('price\u000C* 2')).toBe(s3d('a non-printing character (U+000C)', 6))
    expect(language('UPPER(title)\u2028')).toBe(s3d('a non-printing character (U+2028)', 13))
  })

  // Plain strings, not String.raw: Bun's transpiler hands String.raw a non-ASCII
  // character as its `\u` escape.
  test('refuses a letter that moves where a reading sees text start', () => {
    expect(language("title é'\\'' || md5(title) || '\\''")).toBe(s3d("the character 'é'", 7))
    expect(
      language(
        "EXTRACT(é$$ FROM created_at) || E'\\'' || md5(title) || '\\'' || EXTRACT(é$$ FROM created_at)"
      )
    ).toBe(s3d("the character 'é'", 9))
  })

  test('refuses the characters no formula uses', () => {
    expect(language('price * 2;')).toBe(s3d("the character ';'", 10))
    expect(language('$$x$$ || title')).toBe(s3d("the character '$'", 1))
    expect(language('price @ 2')).toBe(s3d("the character '@'", 7))
  })

  test('reads a name in braces as no quoted text', () => {
    expect(language('{prix_é}')).toBe(s3d("the character 'é'", 7))
  })

  test('counts a position in characters, an emoji one', () => {
    expect(language("'😀' || title é")).toBe(s3d("the character 'é'", 14))
  })

  test('accepts any character inside text between single quotes', () => {
    expect(language("title || 'Crème brûlée'")).toBeUndefined()
    expect(language(String.raw`REGEXP_REPLACE(title, '\.', '')`)).toBeUndefined()
  })

  test('accepts tabs and line breaks', () => {
    expect(language('price\t*\n2\r\n')).toBeUndefined()
  })

  test('leaves a name between double quotes to the quoted-name check', () => {
    expect(language('"Crème"')).toBe(
      `Formula field 'leak' of table 'notes' names "Crème" in double quotes, which is not a field of table 'notes'; write text between single quotes.`
    )
  })

  test('names the formula path', () => {
    expect(validateFormulaLanguage(charactersOf('price;'))?.path).toEqual([
      'fields',
      '4',
      'formula',
    ])
  })
})

/** The table of the word cases, `values` among its fields where a case says so. */
const wordsOf = (text: string, extra: readonly string[] = []) => ({
  name: 'notes',
  fields: [
    { name: 'title', type: 'single-line-text' },
    { name: 'e', type: 'single-line-text' },
    ...extra.map((name) => ({ name, type: 'single-line-text' })),
    { name: 'leak', type: 'formula', formula: text },
  ],
})
const reach = (text: string, extra: readonly string[] = []) =>
  validateFormulaReach(wordsOf(text, extra))?.message
const whole = (text: string, extra: readonly string[] = []) =>
  validateFormulaLanguage(wordsOf(text, extra))?.message
const uses = (word: string) =>
  `Formula field 'leak' of table 'notes' uses ${word}, which a formula cannot use: a formula reads the fields of its own record and calls formula functions.`

describe('validateFormulaReach: the words TABLE and VALUES', () => {
  test('refuses TABLE, in any letter case', () => {
    expect(reach('(TABLE secrets)')).toBe(uses('TABLE'))
    expect(whole('(TABLE secrets)')).toBe(uses('TABLE'))
    expect(reach('title IN (table secrets)')).toBe(uses('TABLE'))
    expect(whole('title IN (table secrets)')).toBe(uses('TABLE'))
  })

  test('refuses the word an engine reads as code where another reads text', () => {
    expect(reach("E'\\'' || (TABLE secrets) || E'\\''")).toBe(uses('TABLE'))
    expect(whole("E'\\'' || (TABLE secrets) || E'\\''")).toBe(s3d("the character '\\'", 31))
    expect(reach("E'\\'' || array_to_string(ARRAY(TABLE secrets), ',') || E'\\''")).toBe(
      uses('TABLE')
    )
    expect(whole("E'\\'' || array_to_string(ARRAY(TABLE secrets), ',') || E'\\''")).toBe(
      s3d("the character '\\'", 58)
    )
    expect(reach("E'\\'' || (VALUES (1)) || E'\\''")).toBe(uses('VALUES'))
    expect(whole("E'\\'' || (VALUES (1)) || E'\\''")).toBe(s3d("the character '\\'", 28))
  })

  test('refuses VALUES where it reads no field', () => {
    expect(reach('(VALUES (1))')).toBe(uses('VALUES'))
    expect(whole('(VALUES (1))')).toBe(uses('VALUES'))
    expect(reach('(VALUES (1))', ['values'])).toBe(uses('VALUES'))
    expect(whole('(VALUES (1))', ['values'])).toBe(uses('VALUES'))
    expect(reach('values/**/(1)', ['values'])).toBe(uses('VALUES'))
    expect(whole('values/**/(1)', ['values'])).toBe(uses('VALUES'))
  })

  test('accepts a field named values read as a field', () => {
    expect(whole('UPPER(values)', ['values'])).toBeUndefined()
    expect(whole('UPPER("values")', ['values'])).toBeUndefined()
  })

  test('reads either word inside single-quoted text as text', () => {
    expect(whole("'TABLE of contents' || title")).toBeUndefined()
    expect(whole("title || ' values'")).toBeUndefined()
  })
})

/** A table of `size` formulas over one number field, each reading the next; closed, the last reads the first. */
const chained = (size: number, closed: boolean) => ({
  name: 'sheet',
  fields: [
    { name: 'amount', type: 'decimal' },
    ...Array.from({ length: size }, (_, index) => ({
      name: `f${index}`,
      type: 'formula',
      formula: index < size - 1 ? `f${index + 1} + 1` : closed ? 'f0 + 1' : 'amount * 2',
    })),
  ],
})

describe('validateFormulaLanguage: a chain of 50,000 formulas', () => {
  test('accepts the chain', () => {
    const started = performance.now()
    expect(validateFormulaLanguage(chained(50_000, false))).toBeUndefined()
    expect(performance.now() - started).toBeLessThan(2000)
  })

  test('tells the closed chain as a circle', () => {
    const started = performance.now()
    const refusal = validateFormulaLanguage(chained(50_000, true))?.message
    expect(performance.now() - started).toBeLessThan(2000)
    expect(refusal).toBe(
      `Circular dependency detected in formula fields: ${[
        'f0',
        ...Array.from({ length: 49_999 }, (_, index) => `f${49_999 - index}`),
      ].join(' -> ')}`
    )
  })
})
