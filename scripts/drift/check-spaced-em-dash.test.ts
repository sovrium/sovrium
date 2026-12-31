/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import {
  CANARIES,
  classify,
  compareToBaseline,
  findInAnnotations,
  findInCriterion,
  findInLiterals,
  findInMarkdown,
  formatRises,
  listOccurrences,
  maskCode,
  runSpacedEmDash,
  sourceKindOf,
  takeCensus,
} from './check-spaced-em-dash'

const scratch = mkdtempSync(join(tmpdir(), 'sovrium-spaced-em-dash-'))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

const write = (name: string, text: string): string => {
  const path = join(scratch, name)
  writeFileSync(path, text, 'utf8')
  return path
}

describe('findInMarkdown', () => {
  test('counts one hit per spaced dash, with its line', () => {
    expect(findInMarkdown('# Title\n\nOne — two — three.\n')).toEqual([{ line: 3 }, { line: 3 }])
  })

  test('ignores unspaced dashes and the table placeholder, but not prose in the same row', () => {
    expect(findInMarkdown('2020—2026\n| `KEY` | — | a — b |\n')).toEqual([{ line: 2 }])
  })

  test('normalises entities without shifting lines', () => {
    expect(findInMarkdown('a\nb &mdash; c\n')).toEqual([{ line: 2 }])
  })
})

describe('sourceKindOf: who owns a piece of text', () => {
  test.each([
    ['src/docs/get-started/install.md', 'manual-markdown'],
    ['src/cli/commands/backup.docs.md', 'manual-markdown'],
    ['src/domain/models/app/tables/table.ts', 'annotation'],
    // An article's manifest `description` is printed in the manual's index.
    ['src/docs/sections/storage.ts', 'annotation'],
    ['src/application/use-cases/design/kit.ts', 'written-runtime'],
    ['src/application/use-cases/design/page-draw.ts', 'written-runtime'],
    ['src/domain/models/app/design/design-system-markdown-service.ts', 'written-runtime'],
    ['src/domain/models/app/pages/components/component-types/catalog.ts', 'written-runtime'],
  ] as const)('%s is %s', (path, kind) => {
    expect(sourceKindOf(path)).toBe(kind)
  })

  test.each([
    'src/domain/models/app/tables/table.test.ts',
    'src/domain/models/app/schema.generated.ts',
    'src/cli/commands/backup.ts',
    'src/application/use-cases/design/other.ts',
    'README.md',
  ])('%s is read by no rule here', (path) => {
    expect(sourceKindOf(path)).toBeUndefined()
  })
})

describe('maskCode: code regions are quotes', () => {
  test('blanks fenced blocks and inline spans, keeping length and line breaks', () => {
    const text = 'a `x — y` b\n```text\nError — none\n```\nc — d\n'
    const masked = maskCode(text)
    expect(masked).toHaveLength(text.length)
    expect(masked.split('\n')).toHaveLength(text.split('\n').length)
    expect(masked).not.toContain('x — y')
    expect(masked).not.toContain('Error')
    expect(masked).toContain('c — d')
  })

  test('an unclosed fence runs to the end; a longer closing fence closes it', () => {
    expect(maskCode('```\na — b\n')).not.toContain('—')
    expect(maskCode('~~~\na — b\n~~~~\nc — d\n')).toContain('c — d')
  })

  test('an inline span stops at a blank line', () => {
    expect(maskCode('a ` b\n\nc — d `\n')).toContain('c — d')
  })
})

describe('findInMarkdown: quotes are exempt, prose is not', () => {
  test('a quoted runtime line in a fence or a span is not counted; prose beside it is', () => {
    const text = [
      '```text',
      '⚠ Email sending disabled — SMTP not configured',
      '```',
      'The page says `Expired — start again.` and stops.',
      'Run `sovrium dev` — it watches the file.',
      '',
    ].join('\n')
    expect(findInMarkdown(text)).toEqual([{ line: 5 }])
  })
})

describe('findInLiterals: the bundle generators', () => {
  test('reads every literal, nested ones included, and never a comment', () => {
    const source = [
      '// Tokens — then roles.',
      "const a = 'clean'",
      'const b = `## ${title} — tokens`',
      "const c = `${ok ? 'A — B' : ''}`",
      "const d = 'quoted `x — y` stays'",
      '/* block — comment */',
      '',
    ].join('\n')
    const scan = findInLiterals('gen.ts', source)
    expect(scan.hits).toEqual([{ line: 3 }, { line: 4 }])
    expect(scan.literals).toBeGreaterThanOrEqual(4)
  })
})

describe('findInAnnotations', () => {
  test('reads description, defaultNote and howTo, and nothing else', () => {
    const source = [
      'export const A = Schema.String.annotate({',
      "  description: 'One — two',",
      "  defaultNote: 'None',",
      "  howTo: 'Use it ' +",
      "    '— or do not.',",
      "  title: 'Not — prose',",
      '})',
      '',
    ].join('\n')
    const scan = findInAnnotations('a.ts', source)
    expect(scan.annotations).toBe(3)
    expect(scan.hits).toEqual([{ line: 2 }, { line: 4 }])
  })
})

describe('canaries', () => {
  test('every canary reaches its expected verdict', () => {
    for (const canary of CANARIES) {
      expect({ name: canary.name, flagged: classify(canary.input) }).toEqual({
        name: canary.name,
        flagged: canary.expect === 'flag',
      })
    }
  })
})

describe('the ratchet', () => {
  test('a rise fails and names every line; a fall is slack', () => {
    const { rises, slack } = compareToBaseline(
      { 'a.docs.md': [3, 9], 'b.docs.md': [1] },
      { 'a.docs.md': 1, 'b.docs.md': 4 }
    )
    expect(rises).toEqual([{ file: 'a.docs.md', frozen: 1, now: 2, lines: [3, 9] }])
    expect(slack).toBe(3)
    expect(formatRises(rises)).toContain('a.docs.md:9')
  })

  test('a file absent from the baseline fails on its first dash', () => {
    expect(compareToBaseline({ 'new.docs.md': [5] }, {}).rises).toHaveLength(1)
  })

  test('a planted dash in a bundle generator fails and names the line; a comment does not', () => {
    const generator = write('kit.ts', "export const a = 'clean'\n// a — b\n")
    const baselinePath = join(scratch, 'baseline-written.json')
    const corpus = { markdown: [], annotations: [], written: [generator], root: scratch }

    expect(runSpacedEmDash({ corpus, baselinePath, rewriteBaseline: true }).ok).toBe(true)
    expect(runSpacedEmDash({ corpus, baselinePath }).ok).toBe(true)

    writeFileSync(generator, "export const a = 'clean'\nexport const b = 'a — b'\n", 'utf8')
    const failed = runSpacedEmDash({ corpus, baselinePath })
    expect(failed.ok).toBe(false)
    expect(failed.report).toContain('kit.ts:2')
  })

  test('the run fails on a planted dash and refuses to raise the baseline', () => {
    const docs = join(scratch, 'corpus')
    mkdirSync(docs, { recursive: true })
    const fragment = write('corpus/x.docs.md', 'Clean prose.\n')
    const baselinePath = join(scratch, 'baseline.json')
    const corpus = { markdown: [fragment], annotations: [], root: scratch }

    expect(runSpacedEmDash({ corpus, baselinePath, rewriteBaseline: true }).ok).toBe(true)
    expect(runSpacedEmDash({ corpus, baselinePath }).ok).toBe(true)

    writeFileSync(fragment, 'Clean prose.\nA planted — dash.\n', 'utf8')
    const failed = runSpacedEmDash({ corpus, baselinePath })
    expect(failed.ok).toBe(false)
    expect(failed.report).toContain('x.docs.md:2')
    expect(runSpacedEmDash({ corpus, baselinePath, rewriteBaseline: true }).ok).toBe(false)
  })
})

describe('the criterion source', () => {
  test('quoted product copy and code spans are quotes; the prose around them is not', () => {
    expect(findInCriterion('THEN it says "Session ended — sign in." and stops')).toEqual([])
    expect(findInCriterion('Tab « <app> — Records », log `⚠ AI disabled — unset`')).toEqual([])
    expect(findInCriterion('Titled by page — « <app> — Records » — never the engine')).toHaveLength(
      2
    )
  })

  test('a hit fails with no baseline, naming the story file, row line and spec id', () => {
    mkdirSync(join(scratch, 'stories'), { recursive: true })
    write(
      'stories/s.md',
      '## US-X-001: A story\n\n| Spec ID | Criterion | Status |\n| X-001 | Saves — then closes | ✅ |\n'
    )
    const baselinePath = join(scratch, 'baseline-criteria.json')
    writeFileSync(baselinePath, '{}\n', 'utf8')
    const cell = {
      story: 'US-X-001',
      file: 'stories/s.md',
      kind: 'criterion' as const,
      specId: 'X-001',
      text: 'Saves — then closes',
    }
    const clean = { ...cell, text: 'Saves, then closes' }
    const corpus = (criteria: readonly (typeof cell)[]) => ({
      markdown: [],
      annotations: [],
      criteria,
      root: scratch,
    })

    expect(runSpacedEmDash({ corpus: corpus([clean]), baselinePath }).ok).toBe(true)
    const failed = runSpacedEmDash({ corpus: corpus([cell]), baselinePath })
    expect(failed.ok).toBe(false)
    expect(failed.report).toContain('stories/s.md:4 X-001')
    // The criterion source never enters the ratchet's baseline.
    expect(
      runSpacedEmDash({ corpus: corpus([cell]), baselinePath, rewriteBaseline: true }).report
    ).toContain('0 spaced em dash(es)')
  })
})

describe('listOccurrences', () => {
  test('filters by path prefix and prints file:line', () => {
    const census = takeCensus({
      markdown: [write('l.docs.md', 'a — b\n\nc — d\n')],
      annotations: [],
    })
    const all = listOccurrences(census, [])
    expect(all).toHaveLength(2)
    expect(all[1]).toMatch(/l\.docs\.md:3$/)
    expect(listOccurrences(census, ['nowhere/'])).toEqual([])
  })
})
