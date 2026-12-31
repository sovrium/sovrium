/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { parseDotenvText } from './dotenv-text'

describe('parseDotenvText', () => {
  test('reads NAME=value lines in file order, skipping comments and blank lines', () => {
    const read = parseDotenvText('# production\n\nBREVO_API_KEY=xkeysib-1\n  # note\nPORT=3000\n')
    expect(read.problems).toEqual([])
    expect(read.entries).toEqual([
      { name: 'BREVO_API_KEY', value: 'xkeysib-1', line: 3 },
      { name: 'PORT', value: '3000', line: 5 },
    ])
  })

  test('keeps the value byte for byte: quotes, blanks and later = signs included', () => {
    const read = parseDotenvText('A="quoted"\nB=trailing \nC=a=b\nD=\n')
    expect(read.entries.map((entry) => entry.value)).toEqual(['"quoted"', 'trailing ', 'a=b', ''])
  })

  test('drops the carriage return of a Windows line ending', () => {
    expect(parseDotenvText('A=1\r\nB=2\r\n').entries.map((entry) => entry.value)).toEqual([
      '1',
      '2',
    ])
  })

  test('reports a line that is not an assignment by its number, never its content', () => {
    const read = parseDotenvText('export TOKEN=s3cr3t\nNAME = value\n')
    expect(read.problems).toEqual(['line 1 is not NAME=value', 'line 2 is not NAME=value'])
    expect(read.problems.join(' ')).not.toContain('s3cr3t')
  })

  test('reports a name set twice', () => {
    expect(parseDotenvText('A=1\nA=2\n').problems).toEqual(['A is set twice (lines 1 and 2)'])
  })
})
