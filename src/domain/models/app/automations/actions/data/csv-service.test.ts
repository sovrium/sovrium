/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  csvReadOptions,
  DEFAULT_CSV_MAX_BYTES,
  DEFAULT_CSV_MAX_ROWS,
  MAX_CSV_MAX_BYTES,
  parseCsvText,
  utf8LengthExceeds,
  type CsvReadOptions,
} from './csv-service'

const OPTIONS: CsvReadOptions = {
  header: true,
  delimiter: ',',
  maxBytes: DEFAULT_CSV_MAX_BYTES,
  maxRows: DEFAULT_CSV_MAX_ROWS,
}

const read = (text: string, options: Partial<CsvReadOptions> = {}) =>
  parseCsvText(text, { ...OPTIONS, ...options })

const value = (text: string, options: Partial<CsvReadOptions> = {}) => {
  const result = read(text, options)
  if (!result.ok) throw new Error(result.reason)
  return result.value
}

const reason = (text: string, options: Partial<CsvReadOptions> = {}): string => {
  const result = read(text, options)
  if (result.ok) throw new Error('expected a refusal')
  return result.reason
}

describe('parseCsvText', () => {
  test('reads quoted values holding the delimiter, line feeds and doubled quotes, across CRLF and a BOM', () => {
    const text = '\uFEFFsku,label,qty\r\nBOLT-6,"Boulon, inox ""A4""",040\r\nNUT-6,"a\nb",80\r\n'
    expect(value(text)).toEqual({
      count: 2,
      columns: ['sku', 'label', 'qty'],
      result: [
        { sku: 'BOLT-6', label: 'Boulon, inox "A4"', qty: '040' },
        { sku: 'NUT-6', label: 'a\nb', qty: '80' },
      ],
    })
  })

  test('reads LF and lone CR line ends, a last line without a line end, and skips blank lines', () => {
    expect(value('a,b\n1,2\r3,4\n\n5,6').result).toEqual([
      { a: '1', b: '2' },
      { a: '3', b: '4' },
      { a: '5', b: '6' },
    ])
  })

  test('keeps a quoted empty value as a row, and a trailing delimiter as an empty value', () => {
    expect(value('a\n""\n').result).toEqual([{ a: '' }])
    expect(value('a,b\n1,\n').result).toEqual([{ a: '1', b: '' }])
  })

  test('answers lists without a header, and pads a short row under one', () => {
    expect(value('1,2\n3\n', { header: false })).toEqual({
      count: 2,
      columns: [],
      result: [['1', '2'], ['3']],
    })
    expect(value('a;b;c\n1;2\n', { delimiter: ';' }).result).toEqual([{ a: '1', b: '2', c: '' }])
    expect(value('a\tb\n1\t2\n', { delimiter: '\t' }).result).toEqual([{ a: '1', b: '2' }])
  })

  test('answers no rows for an empty text or a header alone', () => {
    expect(value('')).toEqual({ result: [], count: 0, columns: [] })
    expect(value('a,b\n')).toEqual({ result: [], count: 0, columns: ['a', 'b'] })
  })

  test('refuses a quote never closed, naming the row it opened on and no value', () => {
    const refused = reason('sku,label\nBOLT-6,"secret-lot\nmore\n')
    expect(refused).toContain('row 2')
    expect(refused).not.toContain('secret')
  })

  test('refuses text after a closing quote', () => {
    expect(reason('a\n"x"y\n')).toContain('row 2, column 1')
  })

  test('refuses a row longer than the header, naming the row', () => {
    const refused = reason('sku,qty\nB,1\nN,2,secret-lot\n')
    expect(refused).toContain('row 3')
    expect(refused).not.toContain('secret')
  })

  test('refuses an empty, repeated or reserved header name, naming the column', () => {
    expect(reason('sku,,qty\n')).toContain('column 2')
    expect(reason('sku,qty,sku\n')).toContain('column 3')
    for (const name of ['__proto__', 'constructor', 'prototype']) {
      expect(reason(`${name},qty\nx,1\n`)).toContain('column 1')
    }
  })

  test('refuses a control character by its code point, quoted or not, and keeps tab, LF and CR', () => {
    expect(reason('sku\nBOLT\u00086\n')).toContain('U+0008')
    expect(reason('sku\n"a\u0000"\n')).toContain('U+0000')
    expect(reason('sku\na\u007f\n')).toContain('U+007F')
    expect(reason('sku\na\u0085\n')).toContain('U+0085')
    expect(value('sku\n"a\tb\r\nc"\n').result).toEqual([{ sku: 'a\tb\r\nc' }])
  })

  test('refuses text past maxBytes, counting bytes rather than characters', () => {
    expect(reason('a\néé\n', { maxBytes: 6 })).toContain('6')
    expect(read('a\nee\n', { maxBytes: 6 }).ok).toBe(true)
  })

  test('refuses more rows than maxRows, the header aside, stopping at the bound', () => {
    expect(reason('sku\nA\nB\nC\nD\n', { maxRows: 3 })).toMatch(/more than 3 rows/)
    expect(value('sku\nA\nB\nC\n', { maxRows: 3 }).count).toBe(3)
    expect(reason('A\nB\n', { header: false, maxRows: 1 })).toContain('1')
  })

  test('refuses a row of more than 1000 columns', () => {
    expect(reason(`${'x,'.repeat(1000)}x\n`, { header: false })).toContain('1000')
    expect(value(`${'x,'.repeat(999)}x\n`, { header: false }).result[0]).toHaveLength(1000)
  })

  test('reads every value as own data: a row never reaches a prototype', () => {
    const [row] = value('toString,hasOwnProperty\na,b\n').result as Record<string, unknown>[]
    expect(Object.getPrototypeOf(row)).toBe(Object.prototype)
    expect(Object.hasOwn(row ?? {}, 'toString')).toBe(true)
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined()
  })

  test('reads 10 MiB of quotes in linear time', () => {
    const quotes = `"${'""'.repeat(5 * 1024 * 1024 - 1)}"`
    const started = performance.now()
    const result = parseCsvText(quotes, { ...OPTIONS, header: false, maxBytes: MAX_CSV_MAX_BYTES })
    expect(result.ok).toBe(true)
    expect(performance.now() - started).toBeLessThan(5000)
    const unclosed = parseCsvText(`"${'""'.repeat(5 * 1024 * 1024 - 1)}`, {
      ...OPTIONS,
      header: false,
      maxBytes: MAX_CSV_MAX_BYTES,
    })
    expect(unclosed.ok).toBe(false)
  })
})

const DEFAULT_STEP_OUTPUT_BYTES = 33_554_432

/** The UTF-8 length of a value's JSON text, as the dispatcher measures a step's output. */
const encoded = (output: unknown): number => new TextEncoder().encode(JSON.stringify(output)).length

describe('parseCsvText under the step output bound', () => {
  test('sizes the output exactly as its JSON text, a short row at the header width', () => {
    const text = 'sku,qty,note\nBOLT-6,040\n"NUT ""6""",80,é\n'
    const whole = encoded(value(text))
    expect(read(text, { maxOutputBytes: whole }).ok).toBe(true)
    expect(reason(text, { maxOutputBytes: whole - 1 })).toBe(
      `row 3 would take the output past ${String(whole - 1)} bytes, more than one step may keep (SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES)`
    )
    const bare = 'a,b\nc\n'
    const bareWhole = encoded(value(bare, { header: false }))
    expect(read(bare, { header: false, maxOutputBytes: bareWhole }).ok).toBe(true)
    expect(read(bare, { header: false, maxOutputBytes: bareWhole - 1 }).ok).toBe(false)
  })

  test('refuses 1 MiB of one-character rows under a 1000-column header within a second, building no row', () => {
    const header = Array.from({ length: 1000 }, (_, i) => `c${String(i)}`).join(',')
    const rows = 'x\n'.repeat(Math.floor((DEFAULT_CSV_MAX_BYTES - header.length - 1) / 2))
    const text = `${header}\n${rows}`
    Bun.gc(true)
    const heapBefore = process.memoryUsage().heapUsed
    const started = performance.now()
    const result = read(text, { maxOutputBytes: DEFAULT_STEP_OUTPUT_BYTES })
    const elapsed = performance.now() - started
    const grown = process.memoryUsage().heapUsed - heapBefore
    expect(result.ok).toBe(false)
    expect(result.ok ? '' : result.reason).toMatch(/^row \d+ would take the output past 33554432/)
    console.log(`csv worst case: ${elapsed.toFixed(1)} ms, heap +${String(grown)} B`)
    expect(elapsed).toBeLessThan(1000)
    expect(grown).toBeLessThan(DEFAULT_STEP_OUTPUT_BYTES)
  })
})

describe('utf8LengthExceeds', () => {
  test('counts UTF-8 bytes, a surrogate pair as four', () => {
    expect(utf8LengthExceeds('é', 1)).toBe(true)
    expect(utf8LengthExceeds('é', 2)).toBe(false)
    expect(utf8LengthExceeds('€', 2)).toBe(true)
    expect(utf8LengthExceeds('😀', 4)).toBe(false)
    expect(utf8LengthExceeds('😀😀', 7)).toBe(true)
  })
})

describe('csvReadOptions', () => {
  const none = { header: undefined, delimiter: undefined, maxBytes: undefined, maxRows: undefined }

  test('fills in the defaults', () => {
    expect(csvReadOptions(none)).toEqual({ ok: true, value: OPTIONS })
  })

  test('refuses a bound out of range, an unknown delimiter and a header that is not a boolean', () => {
    for (const props of [
      { ...none, maxRows: 100_001 },
      { ...none, maxRows: 2.5 },
      { ...none, maxBytes: MAX_CSV_MAX_BYTES + 1 },
      { ...none, maxBytes: 0 },
      { ...none, delimiter: ':' },
      { ...none, header: 'false' },
    ]) {
      expect(csvReadOptions(props).ok).toBe(false)
    }
  })
})
