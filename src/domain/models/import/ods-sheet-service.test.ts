/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readOdsSheet } from './ods-sheet-service'

const text = (value: string) =>
  `<table:table-cell office:value-type="string"><text:p>${value}</text:p></table:table-cell>`

const content = (rows: string) =>
  `<office:document-content><office:body><office:spreadsheet><table:table table:name="S">${rows}</table:table></office:spreadsheet></office:body></office:document-content>`

const HEADER = `<table:table-row>${text('Spent on')}${text('Amount')}${text('Category')}</table:table-row>`
const ROW = `<table:table-row><table:table-cell office:value-type="date" office:date-value="2026-10-14"><text:p>14/10</text:p></table:table-cell><table:table-cell office:value-type="currency" office:currency="EUR" office:value="89.5"><text:p>89,50</text:p></table:table-cell>${text('R&amp;D')}</table:table-row>`

/** A sheet of `rows` rows opened and never closed. */
const unclosedSheet = (rows: number): string =>
  content(HEADER + `<table:table-row>${text('x')}`.repeat(rows))

/**
 * The CPU time one scan of `xml` costs this process, in ms.
 *
 * CPU time rather than wall time: on a loaded machine the scheduler takes the
 * CPU away mid-scan, and the wall clock counts the wait while CPU time does
 * not. That wait is what a busy machine adds, and it lands unevenly, more of it
 * on the longer scan.
 */
const timeScan = (xml: string): number => {
  const started = process.cpuUsage()
  readOdsSheet(xml)
  const spent = process.cpuUsage(started)
  return (spent.user + spent.system) / 1000
}

/**
 * The fastest scan of each sheet over `rounds` rounds, the sheets taken in turn
 * within each round.
 *
 * Taking the sheets in turn puts what load still reaches CPU time (a cache
 * shared with other processes, a collection) on both sizes alike instead of
 * on one of them, and the minimum keeps the round it left alone: load only
 * ever adds time, so the fastest scan is the closest to the scan's own cost.
 */
const fastestScans = (sheets: readonly string[], rounds: number): readonly number[] =>
  Array.from({ length: rounds }, () => sheets.map(timeScan)).reduce(
    (fastest, round) => fastest.map((best, index) => Math.min(best, round[index] ?? best)),
    sheets.map(() => Number.POSITIVE_INFINITY)
  )

/** The end of the sheet before, and a sheet of that name after it. */
const named = (name: string, rows: string) =>
  `</table:table><table:table table:name="${name}">${rows}`

describe('readOdsSheet', () => {
  test('value types, a date and a euro column declared, entities decoded', () => {
    const sheet = readOdsSheet(content(HEADER + ROW))
    expect(sheet).toEqual({
      ok: true,
      grid: [
        ['Spent on', 'Amount', 'Category'],
        ['2026-10-14', '€89.5', 'R&D'],
      ],
      declared: [{ kind: 'date' }, { kind: 'currency', options: { symbol: '€' } }, undefined],
      otherSheets: [],
    })
  })

  test('repeated cells expand, and padding to the sheet edge costs nothing', () => {
    const repeated = `<table:table-row><table:table-cell table:number-columns-repeated="2" office:value-type="string"><text:p>x</text:p></table:table-cell><table:table-cell table:number-columns-repeated="1000000"/></table:table-row>`
    const padding =
      '<table:table-row table:number-rows-repeated="1048000"><table:table-cell table:number-columns-repeated="1024"/></table:table-row>'
    const sheet = readOdsSheet(content(`${HEADER}${repeated}${padding}`))
    expect(sheet.ok && sheet.grid).toEqual([
      ['Spent on', 'Amount', 'Category'],
      ['x', 'x', undefined],
    ])
  })

  test('a sheet expanding past ten million cells is refused before it is expanded', () => {
    const bomb =
      '<table:table-row table:number-rows-repeated="200000"><table:table-cell table:number-columns-repeated="100" office:value-type="float" office:value="1"/></table:table-row>'
    const started = performance.now()
    const sheet = readOdsSheet(content(HEADER + bomb))
    expect(sheet.ok).toBe(false)
    expect(performance.now() - started).toBeLessThan(1000)
  })

  test('a header far wider than its rows counts rows times the widest row, before padding', () => {
    const wide = `<table:table-row>${Array.from({ length: 1000 }, (_, n) => text(`c${String(n)}`)).join('')}</table:table-row>`
    const rows = `<table:table-row table:number-rows-repeated="10001">${text('x')}</table:table-row>`
    const started = performance.now()
    expect(readOdsSheet(content(wide + rows))).toEqual({
      ok: false,
      refusal: 'its rows times its widest row pass 10,000,000 cells',
    })
    expect(performance.now() - started).toBeLessThan(1000)
  })

  test('a row past 1,000 columns is refused for its width', () => {
    const wide = `<table:table-row>${text('x')}<table:table-cell table:number-columns-repeated="1000" office:value-type="float" office:value="1"/></table:table-row>`
    expect(readOdsSheet(content(HEADER + wide))).toEqual({
      ok: false,
      refusal: 'a row holds more than 1,000 columns',
    })
  })

  test('50,000 rows opened and never closed are scanned in linear time', () => {
    const unclosed = `<table:table-row>${text('x')}`.repeat(50_000)
    const started = performance.now()
    const sheet = readOdsSheet(content(HEADER + unclosed))
    expect(performance.now() - started).toBeLessThan(1000)
    expect(sheet.ok && sheet.grid.length).toBe(50_001)
  })

  test('four times the unclosed rows cost about four times the CPU, not sixteen', () => {
    // The property: the scan is linear in the rows. Quadrupling the rows
    // quadruples a linear scan and multiplies a quadratic one by sixteen. The
    // bound sits at nine: well clear of what a linear scan reads on a loaded
    // machine (the larger sheet also pays for more collection), with a
    // quadratic scan's sixteen still almost twice it. The step is four rather
    // than two because a doubling (two against four) leaves a margin a busy
    // machine can eat.
    //
    // The parser exposes no count of its work, so time stays the measure: CPU
    // time (`timeScan`), the fastest of five rounds taken in turn
    // (`fastestScans`), which is what keeps machine load out of it. The 2 ms
    // floor keeps a near-zero small scan from inflating the ratio.
    const [small, large] = [4000, 16_000].map(unclosedSheet)
    // One unmeasured scan of each first, so neither carries the parser's warm-up.
    timeScan(small ?? '')
    timeScan(large ?? '')
    const [smallMs = 0, largeMs = 0] = fastestScans([small ?? '', large ?? ''], 5)
    expect(largeMs / Math.max(smallMs, 2)).toBeLessThan(9)
  })

  test('a cell reads its text nodes only, a line break as a line feed and an escaped tag as text', () => {
    const cell = `<text:p>a<text:span>b</text:span><text:line-break/>c<text:s/>d &lt;e&gt;</text:p>`
    const sheet = readOdsSheet(
      content(
        `<table:table-row>${text('H')}</table:table-row><table:table-row><table:table-cell office:value-type="string">${cell}</table:table-cell></table:table-row>`
      )
    )
    expect(sheet).toMatchObject({ ok: true, grid: [['H'], ['ab\ncd <e>']] })
  })

  test('each other sheet holding a cell that is not empty is named, in file order', () => {
    const blank =
      '<table:table-row table:number-rows-repeated="1048576"><table:table-cell table:number-columns-repeated="16384"/></table:table-row>'
    const sheet = readOdsSheet(
      content(
        HEADER +
          named('Quotes &amp; orders', `<table:table-row>${text('Q-1')}</table:table-row>`) +
          named('Blank', blank) +
          named('Spaces', `<table:table-row>${text(' ')}</table:table-row>`) +
          named("'file:///home/me/prices.ods'#$Sheet1", ROW) +
          `</table:table><table:table table:name="Self-closed"/><table:table table:name="Totals">` +
          '<table:table-row table:number-rows-repeated="1000000"><table:table-cell table:number-columns-repeated="16384" office:value-type="float" office:value="0"/></table:table-row>'
      )
    )
    expect(sheet).toMatchObject({ ok: true, otherSheets: ['Quotes & orders', 'Totals'] })
  })

  test('a DOCTYPE or no sheet is refused', () => {
    expect(readOdsSheet(`<!DOCTYPE x>${content(HEADER)}`).ok).toBe(false)
    expect(readOdsSheet('<office:document-content/>').ok).toBe(false)
  })
})
