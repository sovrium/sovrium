/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { judgeFormatCensus } from './check-format'

describe('judgeFormatCensus', () => {
  test('a listed tree passes the census with its file count', () => {
    expect(judgeFormatCensus({ exitCode: 0, stdout: 'a.ts\nb.md\n' })).toEqual({ files: 2 })
  })

  test('an EMPTY listing is refused: --check would pass it with exit 0', () => {
    const census = judgeFormatCensus({ exitCode: 0, stdout: '' })
    expect(census.files).toBe(0)
    expect(census.refusal).toContain('matched no file')
  })

  test('a listing that failed is refused, whatever it printed', () => {
    const census = judgeFormatCensus({ exitCode: 2, stdout: 'a.ts\n' })
    expect(census.refusal).toContain('exited 2')
  })

  test('a timeout or spawn failure (exit -1) is refused, never a pass', () => {
    expect(judgeFormatCensus({ exitCode: -1, stdout: '' }).refusal).toBeDefined()
  })
})
