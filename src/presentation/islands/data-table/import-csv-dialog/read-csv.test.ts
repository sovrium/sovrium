/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { parseCsvPreview } from './read-csv'

describe('parseCsvPreview', () => {
  test('reads the separator off the headings, outside quotation marks', () => {
    expect(parseCsvPreview('Name;Amount\nAna;12,5').rows).toEqual([['Ana', '12,5']])
    expect(parseCsvPreview('"Name, first, last";Amount\nAna;1').headers).toEqual([
      'Name, first, last',
      'Amount',
    ])
    expect(parseCsvPreview('Name\tJob\n\tFitter\n\t\n').rows).toEqual([['', 'Fitter']])
  })

  test('reads a cell in quotation marks as one value', () => {
    const { rows } = parseCsvPreview(
      'Name,Job,Notes\r\n"Fontaine, Claire","Buyer, ""North""","Met\nCall back"\r\n"",Fitter,\r\n'
    )
    expect(rows).toEqual([
      ['Fontaine, Claire', 'Buyer, "North"', 'Met\nCall back'],
      ['', 'Fitter', ''],
    ])
  })

  test('keeps a quotation mark that opens no such cell, and loses no row to it', () => {
    expect(parseCsvPreview('Name,Size\nScreen,27"\n"Big" Bob,"30\nAl,1').rows).toEqual([
      ['Screen', '27"'],
      ['"Big" Bob', '"30'],
      ['Al', '1'],
    ])
  })

  test('leaves blank lines out and keeps rows of empty cells', () => {
    expect(parseCsvPreview('Name,Job\n\n  \n,\nAna,Buyer').rows).toEqual([
      ['', ''],
      ['Ana', 'Buyer'],
    ])
    expect(parseCsvPreview('Name,Job').rows).toEqual([])
    expect(parseCsvPreview('')).toEqual({ headers: [], rows: [], separator: ',' })
  })

  test("drops the ' that marks a text starting like a formula, and no other", () => {
    expect(parseCsvPreview("Phone,Town\n'+33 6 12,'s-Hertogenbosch\n'-5,''=x").rows).toEqual([
      ['+33 6 12', "'s-Hertogenbosch"],
      ['-5', "''=x"],
    ])
  })
})
