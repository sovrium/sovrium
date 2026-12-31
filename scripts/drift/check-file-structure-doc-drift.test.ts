/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What keeps the file-structure gate honest.
 *
 * The characteristic failure here is not a wrong verdict but a VACUOUS one: the
 * renderer returns an empty block, the generator writes it, the gate compares
 * empty against empty and reports the map is in sync. Every assertion below
 * exists because it is the one the empty case would pass.
 *
 * The in-file canaries already prove the comparison discriminates in both
 * directions, and the floors prove the walk happened. These cover what neither
 * can: the SHAPE the renderers produce, and the refusal behaviour of
 * {@link spliceBlock}, whose failure mode is a document with two trees in it.
 */

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { DIRECTORY_POLICY } from '../../eslint/layout-policy'
import {
  BlockError,
  acceptsCell,
  collectDirectories,
  policyDirectory,
  purposeFor,
  renderSuffixTable,
  renderTree,
  spliceBlock,
  syncTargets,
} from '../build/generate-file-structure-doc'
import {
  detectStaleBlock,
  firstDifference,
  formatFileStructureReport,
  runFileStructureDocDrift,
} from './check-file-structure-doc-drift'

describe('the directory corpus', () => {
  test('covers both trees and is sorted', () => {
    const dirs = collectDirectories()
    expect(dirs).toContain('src')
    expect(dirs).toContain('scripts')
    expect(dirs).toContain('src/domain/errors')
    expect([...dirs].sort()).toEqual([...dirs])
  })

  test('holds no duplicate, so a directory is never rendered twice', () => {
    const dirs = collectDirectories()
    expect(new Set(dirs).size).toBe(dirs.length)
  })

  test('every directory but the two roots has its parent present', () => {
    // The tree is rendered by indenting a sorted list of paths, so a directory
    // whose parent is missing renders as a child of whatever precedes it — a
    // tree that reads as correct and describes the wrong nesting.
    const dirs = new Set(collectDirectories())
    const orphans = [...dirs].filter((dir) => {
      const parent = dir.split('/').slice(0, -1).join('/')
      return parent.length > 0 && !dirs.has(parent)
    })
    expect(orphans).toEqual([])
  })

  test('a collapsed DATA tree shows its children and nothing below them', () => {
    // `src/templates/` (ADR-035 A4): one line per template, never the inner
    // shape of a template's own config.
    const dirs = collectDirectories()
    expect(dirs).toContain('src/templates')
    expect(dirs).toContain('src/templates/crm')
    expect(dirs.filter((dir) => dir.startsWith('src/templates/crm/'))).toEqual([])
  })
})

describe('purpose lookup', () => {
  test('takes the directory part of a policy glob', () => {
    expect(policyDirectory('src/domain/errors/*.ts')).toBe('src/domain/errors')
    expect(policyDirectory('src/presentation/render/**/*.{ts,tsx,js}')).toBe(
      'src/presentation/render/**'
    )
  })

  test('the MOST SPECIFIC row wins', () => {
    // `api/runtime` is claimed by its own tier row and by the captured slug row
    // `src/presentation/api/*`. A reader wants the sentence written about the
    // tier, not the one written about slugs in general.
    expect(purposeFor('src/presentation/api/runtime')).toContain('TIER')
  })

  test('a directory no row claims has no purpose', () => {
    expect(purposeFor('src/domain/models/app/tables/field-types')).toBeUndefined()
  })

  test('a `target` row never annotates a directory', () => {
    const invented = [
      {
        root: 'src' as const,
        glob: 'src/domain/errors/*.ts',
        purpose: 'A TARGET PURPOSE',
        require: [],
        forbid: [],
        maxLines: 400,
        status: 'target' as const,
      },
    ]
    expect(purposeFor('src/domain/errors', invented)).toBeUndefined()
  })
})

describe('rendering the tree', () => {
  const dirs = ['src', 'src/domain', 'src/domain/errors', 'src/domain/kernel/url']

  test('indents by depth and fences as text', () => {
    const tree = renderTree(dirs)
    const lines = tree.split('\n')
    expect(lines[0]).toBe('```text')
    expect(lines.at(-1)).toBe('```')
    expect(lines[1]).toStartWith('src/')
    expect(lines[2]).toStartWith('  domain/')
  })

  test('renders one line per directory', () => {
    expect(renderTree(dirs).split('\n')).toHaveLength(dirs.length + 2)
  })

  test('does not repeat a purpose a parent already shows', () => {
    // `scripts/lib/**` claims `lib/`, `lib/drift/` and `lib/effect/`. Stamping
    // one sentence on three lines reads as three decisions rather than one.
    const tree = renderTree(['scripts', 'scripts/lib', 'scripts/lib/drift', 'scripts/lib/effect'])
    const annotated = tree.split('\n').filter((line) => line.includes('#'))
    expect(annotated).toHaveLength(1)
  })
})

describe('rendering the suffix table', () => {
  const table = renderSuffixTable()

  test('one row per policy row, plus a header and a separator', () => {
    const rows = table.split('\n').filter((line) => line.startsWith('| '))
    expect(rows).toHaveLength(DIRECTORY_POLICY.length + 1)
  })

  test('names its own generator, so a hand-editor is told where to go', () => {
    expect(table).toContain('scripts/build/generate-file-structure-doc.ts')
  })

  test('a require list SUPPRESSES the forbid list', () => {
    // `suffixes()` in check-layout.ts consults `forbid` only when `require` is
    // empty, so a table printing both describes a stricter policy than the one
    // that runs. `src/*.ts` is the worked case: `forbid: ['*']` is how the row
    // says "nothing else", not a second opinion about index.ts.
    expect(
      acceptsCell({
        root: 'src',
        glob: 'src/*.ts',
        purpose: 'x',
        require: ['index.ts'],
        forbid: ['*'],
        maxLines: 400,
        status: 'current',
      })
    ).toBe('`index.ts`')
  })

  test('an empty require list surfaces the forbids', () => {
    expect(
      acceptsCell({
        root: 'src',
        glob: 'x/*.ts',
        purpose: 'x',
        require: [],
        forbid: ['*-live.ts'],
        maxLines: 400,
        status: 'current',
      })
    ).toBe('any kebab name, never `*-live.ts`')
  })

  test('a row governing nothing says so', () => {
    expect(
      acceptsCell({
        root: 'src',
        glob: 'x/*.ts',
        purpose: 'x',
        require: [],
        forbid: [],
        maxLines: 400,
        status: 'current',
      })
    ).toBe('any kebab name')
  })
})

describe('splicing a generated block', () => {
  const doc = [
    'prose',
    '<!-- generated:begin b -->',
    'old',
    '<!-- generated:end b -->',
    'more',
  ].join('\n')

  test('frames the body with a blank line on each side', () => {
    // Prettier separates an HTML comment from an adjacent block, so a body
    // butted up against its marker is rewritten by `bun run quality`'s format
    // step — and the gate then fails against the formatter's version on the next
    // run. Two tools writing the same bytes differently is a gate that can never
    // be green. Verified as a fixed point: generate, format, generate, format,
    // and both are clean.
    expect(spliceBlock(doc, 'b', 'new')).toContain('<!-- generated:begin b -->\n\nnew\n\n')
  })

  test('replaces only the body', () => {
    const next = spliceBlock(doc, 'b', 'new')
    expect(next).toContain('prose')
    expect(next).toContain('more')
    expect(next).toContain('new')
    expect(next).not.toContain('old')
  })

  test('is idempotent', () => {
    expect(spliceBlock(spliceBlock(doc, 'b', 'new'), 'b', 'new')).toBe(spliceBlock(doc, 'b', 'new'))
  })

  test('REFUSES a missing block rather than appending one', () => {
    // Appending would leave the stale block in place: two trees in one
    // document, the second correct and neither labelled.
    expect(() => spliceBlock('prose only', 'b', 'new')).toThrow(BlockError)
  })

  test('REFUSES duplicated markers', () => {
    expect(() => spliceBlock(`${doc}\n${doc}`, 'b', 'new')).toThrow(/more than once/)
  })

  test('REFUSES an inverted pair', () => {
    const inverted = ['<!-- generated:end b -->', '<!-- generated:begin b -->'].join('\n')
    expect(() => spliceBlock(inverted, 'b', 'new')).toThrow(/precedes its begin/)
  })
})

describe('detection', () => {
  test('byte equality is in sync', () => {
    expect(detectStaleBlock('p', 'b', 'a\nb', 'a\nb')).toEqual([])
  })

  test('a trailing newline is a difference', () => {
    expect(detectStaleBlock('p', 'b', 'a\n', 'a')).toHaveLength(1)
  })

  test('names the first differing line', () => {
    expect(firstDifference('a\nb\nc', 'a\nX\nc')).toBe(2)
    expect(firstDifference('a\nb', 'a\nb\nc')).toBe(3)
    expect(firstDifference('a', 'a')).toBe(0)
  })
})

describe('the report', () => {
  test('carries the verbatim fix command', () => {
    const report = formatFileStructureReport([
      { path: 'p', block: 'b', firstDifferingLine: 4, committedLines: 10, renderedLines: 11 },
    ])
    expect(report).toContain('bun run scripts/build/generate-file-structure-doc.ts')
    expect(report).toContain('line 4')
  })

  test('never opens with a mark — the printer supplies the word', () => {
    expect(formatFileStructureReport([])).not.toStartWith('✗')
    expect(
      formatFileStructureReport([
        { path: 'p', block: 'b', firstDifferingLine: 1, committedLines: 1, renderedLines: 2 },
      ])
    ).not.toStartWith('✗')
  })
})

describe('the committed tree', () => {
  test('both generated blocks are in sync', () => {
    // The gate itself, over the real repository. It runs every floor and every
    // canary on the way, so a red here is either genuine drift or a broken
    // instrument — and the two are distinguishable from the message.
    expect(runFileStructureDocDrift().ok).toBe(true)
  })
})

const withRoot = (run: (root: string) => void): void => {
  const root = mkdtempSync(join(tmpdir(), 'sovrium-file-structure-sync-'))
  try {
    run(root)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

describe('syncTargets — the write path a freeze reuses', () => {
  // `check-config-compatibility.ts --freeze` adds a `config-corpus/<version>/`
  // directory and then calls this, so the freeze repairs the map it made stale.
  test('rewrites a stale target and reports it', () => {
    withRoot((root) => {
      writeFileSync(join(root, 'doc.md'), 'old')
      expect(syncTargets(new Map([['doc.md', 'new']]), { root })).toEqual(['doc.md'])
      expect(readFileSync(join(root, 'doc.md'), 'utf8')).toBe('new')
    })
  })

  test('leaves a current target untouched and reports nothing', () => {
    withRoot((root) => {
      writeFileSync(join(root, 'doc.md'), 'same')
      expect(syncTargets(new Map([['doc.md', 'same']]), { root })).toEqual([])
    })
  })

  test('with write: false, reports the stale target without writing it', () => {
    withRoot((root) => {
      writeFileSync(join(root, 'doc.md'), 'old')
      expect(syncTargets(new Map([['doc.md', 'new']]), { root, write: false })).toEqual(['doc.md'])
      expect(readFileSync(join(root, 'doc.md'), 'utf8')).toBe('old')
    })
  })
})
