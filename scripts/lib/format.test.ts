/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, setDefaultTimeout, test } from 'bun:test'
import { countListedFiles, FormatError, formatText } from './format'

/**
 * Most tests here start the formatter.
 * Bun's default of 5 s runs out on a busy machine.
 */
setDefaultTimeout(30_000)

describe('countListedFiles', () => {
  test('counts one path per non-empty line', () => {
    expect(countListedFiles('a.ts\nb/c.md\n')).toBe(2)
  })

  test('reads an empty listing as zero, which the gate refuses', () => {
    expect(countListedFiles('')).toBe(0)
    expect(countListedFiles('\n  \n')).toBe(0)
  })
})

describe('formatText', () => {
  test('applies the repository config (.prettierrc.json: no semi, single quotes)', () => {
    expect(formatText('const a = {b:1,"c":"x"};\n', 'scripts/x/probe.ts')).toBe(
      "const a = { b: 1, c: 'x' }\n"
    )
  })

  test('picks the language from the path, which need not exist', () => {
    expect(formatText('a:   1\nb: [1,2]\n', 'scripts/x/probe.yaml')).toBe('a: 1\nb: [1, 2]\n')
    expect(formatText('# T\n*  item\n', 'docs/x/probe.md')).toBe('# T\n\n- item\n')
  })

  test('returns an ignored path unchanged, as Prettier does', () => {
    // `vendor/` is in .prettierignore.
    expect(formatText('const   a=1;\n', 'vendor/x/probe.ts')).toBe('const   a=1;\n')
  })

  test("ignore: 'none' formats a path the gate ignores, for generators", () => {
    expect(formatText('const   a=1;\n', 'src/x/probe.generated.ts', { ignore: 'none' })).toBe(
      'const a = 1\n'
    )
  })

  test('a syntax error is a FormatError naming the file, never silently unformatted text', () => {
    expect(() => formatText('const a = (', 'scripts/x/probe.ts')).toThrow(FormatError)
  })
})
