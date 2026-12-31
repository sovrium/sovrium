/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  CORE_STACK_PACKAGES,
  MIN_CORE_STACK_ROWS,
  MIN_DECLARING_DOCS,
  countVersionLines,
  evaluateCoreStack,
  evaluateDoc,
  extractPackageLine,
  extractVersionLine,
  parseCoreStackRows,
  parseOptOut,
  parsePackageNames,
  readManifest,
  report,
  runDocVersionDriftAsync,
  sliceSection,
  versionLineDeclares,
} from './check-doc-version-drift'

const manifest = readManifest(
  JSON.stringify({
    dependencies: { zod: '^4.5.4', '@dnd-kit/core': '^6.3.1', '@dnd-kit/sortable': '^10.0.0' },
    devDependencies: { '@playwright/test': '1.60.0' },
    overrides: { 'deepmerge-ts': '^8.0.0' },
  })
)

describe('readManifest', () => {
  test('flattens every dependency map into one lookup', () => {
    expect(manifest.specs['zod']).toBe('^4.5.4')
    expect(manifest.specs['@playwright/test']).toBe('1.60.0')
    expect(manifest.specs['deepmerge-ts']).toBe('^8.0.0')
  })

  test('an override wins over the same name in dependencies — it is what resolves', () => {
    const m = readManifest(
      JSON.stringify({ dependencies: { ws: '^8.0.0' }, overrides: { ws: '^8.20.1' } })
    )
    expect(m.specs['ws']).toBe('^8.20.1')
  })
})

describe('header extraction', () => {
  test('reads a lone `**Version**:` line', () => {
    expect(extractVersionLine('# T\n\n**Version**: ^4.5.4\n')).toBe('^4.5.4')
  })

  test('two `**Version**:` lines are ambiguous, not a pick-the-first', () => {
    expect(countVersionLines('**Version**: 1\n**Version**: 2\n')).toBe(2)
    expect(extractVersionLine('**Version**: 1\n**Version**: 2\n')).toBeUndefined()
  })

  test('the anchor is the FIELD form — prose about a version is invisible', () => {
    expect(countVersionLines('We are on Version: 4.5.4 today.\n')).toBe(0)
    expect(countVersionLines('| Version | 4.5.4 |\n')).toBe(0)
  })

  test('reads the `**Package**:` companion', () => {
    expect(extractPackageLine('**Package**: `zod`\n')).toBe('`zod`')
  })
})

describe('opt-out grammar', () => {
  test('`none (reason)` opts out and yields its reason', () => {
    expect(parseOptOut('none (Docker image)')).toBe('Docker image')
  })

  test('a bare `none` with no reason is NOT an opt-out — it is a package name', () => {
    expect(parseOptOut('none')).toBeUndefined()
  })

  test('a real package name is not mistaken for an opt-out', () => {
    expect(parseOptOut('`zod`')).toBeUndefined()
  })
})

describe('parsePackageNames', () => {
  test('splits a comma list and strips backticks', () => {
    expect(parsePackageNames('`@dnd-kit/core`, `@dnd-kit/sortable`')).toEqual([
      '@dnd-kit/core',
      '@dnd-kit/sortable',
    ])
  })
})

describe('versionLineDeclares', () => {
  test('a sole package needs only its spec present', () => {
    expect(versionLineDeclares('^4.5.4', 'zod', '^4.5.4', true)).toBe(true)
    expect(versionLineDeclares('^4.5.3', 'zod', '^4.5.4', true)).toBe(false)
  })

  test('several packages must each be ADJACENT to their own spec', () => {
    const line = '@dnd-kit/core ^6.3.1, @dnd-kit/sortable ^10.0.0'
    expect(versionLineDeclares(line, '@dnd-kit/core', '^6.3.1', false)).toBe(true)
    expect(versionLineDeclares(line, '@dnd-kit/sortable', '^10.0.0', false)).toBe(true)
  })

  test("a sibling's spec elsewhere on the line does NOT satisfy a package", () => {
    // Both packages sit at ^6.3.1 upstream; only one says so here.
    const line = '@dnd-kit/core ^6.3.1, @dnd-kit/sortable ^10.0.0'
    expect(versionLineDeclares(line, '@dnd-kit/sortable', '^6.3.1', false)).toBe(false)
  })

  test('the `name@spec` spelling is accepted too', () => {
    expect(versionLineDeclares('zod@^4.5.4, x ^1', 'zod', '^4.5.4', false)).toBe(true)
  })
})

describe('evaluateDoc', () => {
  test('a doc with no `**Version**:` line is out of scope, not a finding', () => {
    expect(evaluateDoc('d.md', '# Just prose\n', manifest).findings).toEqual([])
  })

  test('CANARY — injected drift fails', () => {
    const doc = '**Package**: `zod`\n**Version**: ^4.4.3\n'
    const { findings } = evaluateDoc('validation/zod.md', doc, manifest)
    expect(findings).toHaveLength(1)
    expect(findings[0]?.problem).toContain('^4.5.4')
  })

  test('a matching pair passes', () => {
    expect(
      evaluateDoc('d.md', '**Package**: `zod`\n**Version**: ^4.5.4\n', manifest).findings
    ).toEqual([])
  })

  test('a `**Version**:` with no `**Package**:` fails — an uncheckable claim', () => {
    const { findings } = evaluateDoc('d.md', '**Version**: ^4.5.4\n', manifest)
    expect(findings).toHaveLength(1)
    expect(findings[0]?.problem).toContain('`**Package**:`')
  })

  test('naming a package absent from package.json fails — the doc outlived the dep', () => {
    const { findings } = evaluateDoc(
      'd.md',
      '**Package**: `react-hook-form`\n**Version**: ^7.87.0\n',
      manifest
    )
    expect(findings).toHaveLength(1)
    expect(findings[0]?.problem).toContain('not in package.json')
  })

  test('an opt-out passes and is surfaced, never silently dropped', () => {
    const result = evaluateDoc(
      'd.md',
      '**Package**: none (Docker image)\n**Version**: latest\n',
      manifest
    )
    expect(result.findings).toEqual([])
    expect(result.optOut?.reason).toBe('Docker image')
  })

  test('two `**Version**:` lines in one file fail rather than pick one', () => {
    const { findings } = evaluateDoc('d.md', '**Version**: a\n**Version**: b\n', manifest)
    expect(findings[0]?.problem).toContain('cannot say which is authoritative')
  })
})

describe('Core Stack table', () => {
  const table = [
    '## Core Stack',
    '',
    '| Technology | Version | Purpose |',
    '|---|---|---|',
    '| **Hono** | ^4.13.5 | Web framework |',
    '',
    '## Next Section',
    '',
    '| **Hono** | https://hono.dev/llms.txt | docs |',
  ].join('\n')

  test('sliceSection stops at the next heading, so the llms.txt table is invisible', () => {
    const section = sliceSection(table, 'Core Stack')
    expect(section).toBeDefined()
    expect(section).not.toContain('llms.txt')
    expect(parseCoreStackRows(section as string)).toHaveLength(1)
  })

  test('a matching row passes', () => {
    const m = readManifest(JSON.stringify({ dependencies: { hono: '^4.13.5' } }))
    const result = evaluateCoreStack(table, m)
    expect(result.findings).toEqual([])
    expect(result.rows).toBe(1)
  })

  test('CANARY — a drifted row fails', () => {
    const m = readManifest(JSON.stringify({ dependencies: { hono: '^4.14.0' } }))
    const { findings } = evaluateCoreStack(table, m)
    expect(findings).toHaveLength(1)
    expect(findings[0]?.problem).toContain('^4.14.0')
  })

  test('an UNMAPPED row fails — an unmapped row is an unchecked row', () => {
    const rogue = table.replace('| **Hono** | ^4.13.5 |', '| **Brand New Thing** | ^1.0.0 |')
    const { findings } = evaluateCoreStack(rogue, manifest)
    expect(findings).toHaveLength(1)
    expect(findings[0]?.problem).toContain('CORE_STACK_PACKAGES')
  })

  test('a missing `## Core Stack` heading fails rather than checking nothing', () => {
    const { findings } = evaluateCoreStack('# No table here\n', manifest)
    expect(findings[0]?.problem).toContain('no `## Core Stack` heading')
  })

  test('every mapped package name is either null or resolvable in the real manifest', async () => {
    const real = readManifest(await Bun.file('package.json').text())
    for (const [row, name] of Object.entries(CORE_STACK_PACKAGES)) {
      if (name === null) continue
      expect(`${row} -> ${name}: ${real.specs[name] ?? 'MISSING'}`).not.toContain('MISSING')
    }
  })
})

describe('floors', () => {
  const clean = {
    findings: [],
    optOuts: [],
    declaringDocs: MIN_DECLARING_DOCS,
    coreStackRows: MIN_CORE_STACK_ROWS,
    checkedPackages: 40,
  }

  test('a corpus below the floor fails even with zero findings', () => {
    const outcome = report({ ...clean, declaringDocs: MIN_DECLARING_DOCS - 1 })
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('Corpus floor breached')
  })

  test('a shrunken Core Stack table fails even with zero findings', () => {
    const outcome = report({ ...clean, coreStackRows: MIN_CORE_STACK_ROWS - 1 })
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('Core Stack floor breached')
  })

  test('at the floors with no findings, it passes', () => {
    expect(report(clean).ok).toBe(true)
  })

  test('the finding count is NOT floored — zero findings is the healthy value', () => {
    expect(report({ ...clean, findings: [] }).ok).toBe(true)
    expect(report({ ...clean, findings: [{ where: 'x', problem: 'y' }] }).ok).toBe(false)
  })

  test('opt-outs are always printed, never silently skipped', () => {
    const outcome = report({ ...clean, optOuts: [{ where: 'a.md', reason: 'Docker image' }] })
    expect(outcome.report).toContain('a.md')
    expect(outcome.report).toContain('Docker image')
  })
})

describe('the real tree', () => {
  test('is green', async () => {
    const outcome = await runDocVersionDriftAsync()
    expect(outcome.report).toContain('Walked')
    expect(outcome.ok).toBe(true)
  })
})
