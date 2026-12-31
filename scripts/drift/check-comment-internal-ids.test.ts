/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import { REAL_TREE_TEST_TIMEOUT_MS } from '../lib/real-tree-test-budget'
import {
  compareToBaseline,
  countCommentText,
  countSourceComments,
  runCommentInternalIds,
} from './check-comment-internal-ids'

const dir = mkdtempSync(join(tmpdir(), 'sovrium-comment-ids-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

/** Write a first baseline for one file and return the key it was recorded under. */
const freeze = (file: string, baselinePath: string): string => {
  // No baseline file yet: the first write is a freeze, not a lowering.
  rmSync(baselinePath, { force: true })
  runCommentInternalIds({ files: [file], baselinePath, rewriteBaseline: true })
  const [key] = Object.keys(JSON.parse(readFileSync(baselinePath, 'utf8')) as object)
  if (key === undefined) throw new Error('the freeze recorded no file')
  return key
}

const source = (name: string, text: string): string => {
  const path = join(dir, name)
  writeFileSync(path, text)
  return path
}

describe('countCommentText', () => {
  test('counts each family', () => {
    expect(
      countCommentText('// see APP-FORMS-209 and US-FORMS-I18N; landed in W6, batch 8, 2026-09-16')
    ).toEqual({ 'internal-id': 2, 'planning-label': 2, history: 1 })
  })

  test('a decision record and a growth decision are ids', () => {
    expect(countCommentText(['// per DEC-999 and GD', '999'].join('-'))['internal-id']).toBe(2)
  })

  test('history narration, but not the passive or the purpose clause', () => {
    expect(countCommentText('// This route used to be the dashboard.').history).toBe(1)
    expect(
      countCommentText('// The palette was renamed and formerly lived elsewhere.').history
    ).toBe(2)
    expect(countCommentText('// The key is used to sign payloads.').history).toBe(0)
    expect(countCommentText('// the role — used to enforce access').history).toBe(0)
    expect(countCommentText('// the token is no longer valid').history).toBe(0)
  })

  test('ordinary capitalised prose is not a label', () => {
    expect(countCommentText('// AES-256-GCM, W3C, YYYY-MM-DD, X-Sovrium-Config')).toEqual({
      'internal-id': 0,
      'planning-label': 0,
      history: 0,
    })
  })
})

describe('countSourceComments', () => {
  test('reads comments only, never a string that looks like one', () => {
    const text = "export const a = '// APP-FORMS-209'\n// asserted by APP-FORMS-210\n"
    expect(countSourceComments('probe.ts', text)['internal-id']).toBe(1)
  })

  test('reads both line and block comments in TSX', () => {
    const text = '/** W4 */\nexport const A = () => <div>{/* APP-X-Y-001 */}</div> // batch 2\n'
    const counts = countSourceComments('probe.tsx', text)
    expect(counts['internal-id']).toBe(1)
    expect(counts['planning-label']).toBe(2)
  })
})

describe('compareToBaseline', () => {
  test('a rise fails, a fall is slack, a new file with a reference rises from zero', () => {
    const { rises, slack } = compareToBaseline(
      { 'src/a.ts': 3, 'src/b.ts': 1, 'src/new.ts': 1 },
      { 'src/a.ts': 2, 'src/b.ts': 4, 'src/gone.ts': 2 }
    )
    expect(rises).toEqual([
      { file: 'src/a.ts', frozen: 2, now: 3 },
      { file: 'src/new.ts', frozen: 0, now: 1 },
    ])
    expect(slack).toBe(3 + 2)
  })
})

describe('runCommentInternalIds', () => {
  test(
    'passes on the real tree',
    () => {
      const outcome = runCommentInternalIds()
      expect(outcome.report).toBe('')
      expect(outcome.ok).toBe(true)
      expect(outcome.total).toBeGreaterThanOrEqual(0)
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )

  test('POSITIVE CONTROL — a file above its baseline fails, and the update refuses', () => {
    const file = source('rising.ts', '// APP-FORMS-209 APP-FORMS-210\nexport const a = 1\n')
    const baselinePath = join(dir, 'baseline.json')
    const key = freeze(file, baselinePath)
    writeFileSync(baselinePath, JSON.stringify({ [key]: 1 }))

    const outcome = runCommentInternalIds({ files: [file], baselinePath })
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain(': 1 -> 2')

    const update = runCommentInternalIds({ files: [file], baselinePath, rewriteBaseline: true })
    expect(update.ok).toBe(false)
    expect(JSON.parse(readFileSync(baselinePath, 'utf8'))).toEqual({ [key]: 1 })
  })

  test('a fall is green, and the update lowers the baseline', () => {
    const file = source('falling.ts', '// APP-FORMS-209\nexport const a = 1\n')
    const baselinePath = join(dir, 'baseline-fall.json')
    const key = freeze(file, baselinePath)
    writeFileSync(baselinePath, JSON.stringify({ [key]: 5 }))

    expect(runCommentInternalIds({ files: [file], baselinePath }).ok).toBe(true)
    runCommentInternalIds({ files: [file], baselinePath, rewriteBaseline: true })
    expect(JSON.parse(readFileSync(baselinePath, 'utf8'))).toEqual({ [key]: 1 })
  })
})
