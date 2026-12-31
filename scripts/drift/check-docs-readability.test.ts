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
import { runCanaries } from '../lib/drift/canaries'
import {
  ARTICLE_MAX_BYTES,
  CANARIES,
  classify,
  compareToBaseline,
  headingFloor,
  isUseCase,
  measure,
  MIN_FILES_WITH_HEADING_SHARE,
  missedTargets,
  readabilityOf,
  recordOf,
  reportFile,
  runDocsReadability,
  SECTION_MAX_BYTES,
  summaryLine,
  targetOf,
  totalsOf,
  USE_CASE_MAX_BYTES,
  worstOffenders,
} from './check-docs-readability'

const scratch = mkdtempSync(join(tmpdir(), 'sovrium-docs-readability-'))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

const filler = (n: number): string => 'x'.repeat(n)
const INTENT = 'Use when the person asks: "add a due date to tasks".'
const EXAMPLE = '```yaml\nname: app\n```'

describe('measure', () => {
  test('bytes are UTF-8 bytes, not characters', () => {
    expect(measure('é').bytes).toBe(2)
  })

  test('sections split on `## ` outside fences; the preamble is a section', () => {
    const text = [
      '# T',
      '',
      'intro',
      '## One',
      'a',
      '```yaml',
      '## not one',
      '```',
      '## Two',
      'b',
    ].join('\n')
    const m = measure(text)
    expect(m.sections.map((s) => s.heading)).toEqual(['(preamble)', 'One', 'Two'])
    expect(m.sections.map((s) => s.line)).toEqual([1, 4, 9])
    expect(m.sections.reduce((sum, s) => sum + s.bytes, 0)).toBe(m.bytes)
    expect(m.hasHeading).toBe(true)
  })

  test('an example is a config or command fence, details blocks included', () => {
    expect(measure('```yaml\na: 1\n```\n```bash\nsovrium dev\n```').examples).toBe(2)
    expect(measure(':::details X\n```json\n{}\n```\n:::').examples).toBe(1)
    expect(measure('```text\nout\n```\n```\nbare\n```').examples).toBe(0)
  })

  test('the intent line is the first prose line after title, description and comments', () => {
    expect(measure(`# T\n\n> d\n\n<!--\nnote\n-->\n${INTENT}\n`).hasIntent).toBe(true)
    expect(measure(`# T\n\nA lede.\n\n${INTENT}\n`).hasIntent).toBe(false)
    expect(measure(`# T\n\n${EXAMPLE}\n\n${INTENT}\n`).hasIntent).toBe(false)
    expect(measure(`# T\n\n## H\n\n${INTENT}\n`).hasIntent).toBe(false)
  })
})

describe('targets', () => {
  test('a use case is held to half an article', () => {
    expect(isUseCase('src/docs/use-cases/overdue-invoices.md')).toBe(true)
    expect(isUseCase('src/docs/guides/a.md')).toBe(false)
    expect(targetOf('bytes', 'src/docs/use-cases/a.md')).toBe(USE_CASE_MAX_BYTES)
    expect(targetOf('bytes', 'src/x/a.docs.md')).toBe(ARTICLE_MAX_BYTES)
  })

  test('a file in the contract shape misses nothing', () => {
    const r = readabilityOf(measure(`# T\n\n> d\n\n${INTENT}\n\n${EXAMPLE}\n`))
    expect(missedTargets('src/x/a.docs.md', r)).toEqual([])
  })

  test('each metric misses on its own', () => {
    const big = readabilityOf(
      measure(`${INTENT}\n${EXAMPLE}\n## A\n${filler(SECTION_MAX_BYTES + 10)}`)
    )
    expect(missedTargets('src/x/a.docs.md', big)).toEqual(['largestSection'])
    expect(missedTargets('src/docs/use-cases/a.md', big)).toEqual(['bytes', 'largestSection'])
    expect(missedTargets('src/x/a.docs.md', readabilityOf(measure('prose')))).toEqual([
      'noExample',
      'noIntent',
    ])
  })
})

describe('canaries', () => {
  test('every canary holds', () => {
    expect(() => runCanaries('test', CANARIES, classify)).not.toThrow()
  })

  test('the set discriminates in both directions', () => {
    expect(CANARIES.some((c) => c.expect === 'flag')).toBe(true)
    expect(CANARIES.some((c) => c.expect === 'silent')).toBe(true)
  })
})

describe('the ratchet', () => {
  const big = reportFile('src/x/a.docs.md', `prose\n${filler(5000)}\n`)
  const bigger = reportFile('src/x/a.docs.md', `prose\n${filler(6000)}\n`)
  const clean = reportFile('src/x/b.docs.md', `${INTENT}\n\n${EXAMPLE}\n`)

  test('a baselined file at its record does not rise', () => {
    expect(compareToBaseline([big], recordOf([big]))).toEqual([])
  })

  test('a baselined file getting worse rises, metric by metric', () => {
    const rises = compareToBaseline([bigger], recordOf([big]))
    expect(rises.map((r) => r.metric).toSorted()).toEqual(['bytes', 'largestSection'])
  })

  test('a file absent from the baseline is held to the targets', () => {
    expect(compareToBaseline([big], {}).map((r) => r.metric)).toContain('noIntent')
    expect(compareToBaseline([clean], {})).toEqual([])
  })

  test('the record holds only files that miss a target', () => {
    expect(Object.keys(recordOf([big, clean]))).toEqual(['src/x/a.docs.md'])
  })

  test('report-only: a rise is reported, never failed', () => {
    const baselinePath = join(scratch, 'baseline.json')
    writeFileSync(baselinePath, JSON.stringify(recordOf([big])), 'utf8')
    const outcome = runDocsReadability({ reports: [bigger], baselinePath })
    expect(outcome.ok).toBe(true)
    expect(outcome.report).toContain('WOULD-FAIL')
  })

  test('--update-baseline refuses while anything rose, lowers otherwise', () => {
    const baselinePath = join(scratch, 'update.json')
    writeFileSync(baselinePath, JSON.stringify(recordOf([big])), 'utf8')
    expect(runDocsReadability({ reports: [bigger], baselinePath, rewriteBaseline: true }).ok).toBe(
      false
    )
    expect(runDocsReadability({ reports: [clean], baselinePath, rewriteBaseline: true }).ok).toBe(
      true
    )
    expect(JSON.parse(readFileSync(baselinePath, 'utf8'))).toEqual({})
  })

  test('the summary names itself report-only and ranks the largest file first', () => {
    expect(summaryLine(totalsOf([big, clean]), 0)).toContain('(REPORT-ONLY)')
    expect(worstOffenders([clean, big]).map((r) => r.file)).toEqual(['src/x/a.docs.md'])
  })
})

const sectioned = (i: number) => reportFile(`src/x/f${i}.docs.md`, `${INTENT}\n## A\nx\n`)
const flat = (i: number) => reportFile(`src/x/b${i}.docs.md`, `${INTENT}\nx\n`)

describe('the heading floor', () => {
  test('holds while files keep their sections', () => {
    const floor = headingFloor(Array.from({ length: 10 }, (_, i) => sectioned(i)))
    expect(floor.actual).toBeGreaterThanOrEqual(floor.min)
  })

  test('tolerates a few files with no section', () => {
    const reports = [...Array.from({ length: 9 }, (_, i) => sectioned(i)), flat(0)]
    const floor = headingFloor(reports)
    expect(floor.actual).toBeGreaterThanOrEqual(floor.min)
  })

  test('fires when the reader finds a heading in too few files', () => {
    const reports = [
      ...Array.from({ length: 5 }, (_, i) => sectioned(i)),
      ...Array.from({ length: 5 }, (_, i) => flat(i)),
    ]
    const floor = headingFloor(reports)
    expect(floor.min).toBe(Math.ceil(10 * MIN_FILES_WITH_HEADING_SHARE))
    expect(floor.actual).toBeLessThan(floor.min)
  })
})

describe('the real manual', () => {
  test('runs green against the committed baseline', () => {
    expect(runDocsReadability().ok).toBe(true)
  })
})
